import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import type { Request, Response } from "express";
import {
  checkRateLimit,
  getAuth0Domain,
  getClientIp,
  getMcpAuthToken,
  getMcpPairingCode,
  getOAuthProtectedResourceMetadata,
  getPublicBaseUrl,
  resolveMcpOAuthConfig,
  timingSafeEqualStrings,
} from "../serverSecurity";
import { ToolScope } from "./types";

const EPHEMERAL_OAUTH_SIGNING_KEY = crypto.randomBytes(32).toString("hex");
const MAX_CLIENTS = 128;
const MAX_AUTH_CODES = 128;
const MAX_REFRESH_TOKENS = 512;
const MAX_SEEN_REFRESH_HASHES = 1024;
const MAX_REVOKED_FAMILIES = 256;
const MAX_REVOKED_JTIS = 512;

const AUTH_CODE_TTL_MS = 180_000;
const DEFAULT_ACCESS_TOKEN_TTL_SEC = 4 * 3600;
const DEFAULT_REFRESH_TOKEN_TTL_DAYS = 30;

const SUPPORTED_SCOPES: ToolScope[] = [
  "mcp:read",
  "mcp:write",
  "mcp:external",
  "mcp:admin",
  "game:command",
];

type TokenEndpointAuthMethod = "none" | "client_secret_post" | "client_secret_basic";

interface RegisteredOAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenEndpointAuthMethod: TokenEndpointAuthMethod;
  clientSecretHash?: string;
  createdAt: number;
}

interface PendingAuthCode {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  subject: string;
  resource?: string;
  expiresAt: number;
}

interface RefreshTokenRecord {
  tokenHash: string;
  familyId: string;
  generation: number;
  clientId: string;
  subject: string;
  scope: string;
  expiresAt: number;
}

interface SealedRefreshPayload {
  v: 2;
  jti: string;
  fam: string;
  gen: number;
  cid: string;
  sub: string;
  scope: string;
  iat: number;
  exp: number;
}

interface SealedClientPayload {
  v: 1;
  cid: string;
  n: string;
  r: string[];
  m: TokenEndpointAuthMethod;
  sh?: string;
  iat: number;
}

export interface VerifiedSelfOAuthToken {
  sub: string;
  clientId: string;
  scopes: Set<ToolScope>;
  jti: string;
  exp: number;
}

const registeredClients = new Map<string, RegisteredOAuthClient>();
const authCodes = new Map<string, PendingAuthCode>();
const refreshTokens = new Map<string, RefreshTokenRecord>();
const seenRefreshHashes = new Map<string, number>();
const familyGenerations = new Map<string, number>();
const revokedFamilies = new Map<string, number>();
const revokedJtis = new Map<string, number>();

let stateLoadedFromDisk = false;
let diskPersistenceEnabled = true;

// Lightweight detector telemetry (never stores tokens, secrets, codes, or pairing values)
let lastRegisterAt: number | null = null;
let lastAuthorizeStartedAt: number | null = null;
let lastTokenIssuedAt: number | null = null;
let lastAuthErrorAt: number | null = null;
let lastAuthError: string | null = null;

function recordOAuthErrorSignal(code: string): void {
  lastAuthErrorAt = Date.now();
  lastAuthError = String(code || "oauth_error").slice(0, 80);
}

function normalizeUrlNoTrailingSlash(raw: string): string {
  return String(raw || "").trim().replace(/\/+$/, "");
}

function isAllowedResourceUri(rawResource: string, baseUrl: string): boolean {
  if (!rawResource || !rawResource.trim()) return true;
  const normalized = normalizeUrlNoTrailingSlash(rawResource);
  const expectedMcp = normalizeUrlNoTrailingSlash(`${baseUrl}/mcp`);
  const expectedBase = normalizeUrlNoTrailingSlash(baseUrl);
  return normalized === expectedMcp || normalized === expectedBase;
}

function applyOAuthCors(res: Response): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
}

export function getOAuthDetectorSignals() {
  pruneMaps();
  return {
    lastRegisterAt,
    lastAuthorizeStartedAt,
    lastTokenIssuedAt,
    lastAuthErrorAt,
    lastAuthError,
    pendingAuthCodesCount: authCodes.size,
    registeredClientsCount: registeredClients.size,
    activeRefreshTokensCount: refreshTokens.size,
  };
}

export function pruneExpiredOAuthArtifacts(): number {
  ensureStateLoaded();
  const before =
    authCodes.size + refreshTokens.size + seenRefreshHashes.size + revokedFamilies.size + revokedJtis.size;
  pruneMaps();
  const after =
    authCodes.size + refreshTokens.size + seenRefreshHashes.size + revokedFamilies.size + revokedJtis.size;
  return Math.max(0, before - after);
}

function getStateFilePath(): string {
  const configured = process.env.MCP_OAUTH_STATE_FILE?.trim();
  if (configured) return configured;
  return path.join(os.tmpdir(), "infdev-mcp-oauth-state.json");
}

function getOAuthSigningSecret(): string {
  return (
    process.env.MCP_OAUTH_SECRET?.trim() ||
    process.env.GAME_SESSION_SECRET?.trim() ||
    EPHEMERAL_OAUTH_SIGNING_KEY
  );
}

function deriveSubkey(purpose: string): Buffer {
  return crypto
    .createHmac("sha256", getOAuthSigningSecret())
    .update(`infdev-oauth:${purpose}`)
    .digest();
}

export function getAccessTokenTtlSec(): number {
  const raw = Number(process.env.MCP_OAUTH_ACCESS_TTL_SEC || DEFAULT_ACCESS_TOKEN_TTL_SEC);
  if (!Number.isFinite(raw)) return DEFAULT_ACCESS_TOKEN_TTL_SEC;
  return Math.max(300, Math.min(86_400, Math.floor(raw)));
}

export function getRefreshTokenTtlMs(): number {
  const rawDays = Number(process.env.MCP_OAUTH_REFRESH_TTL_DAYS || DEFAULT_REFRESH_TOKEN_TTL_DAYS);
  const clampedDays = Number.isFinite(rawDays)
    ? Math.max(1, Math.min(90, Math.floor(rawDays)))
    : DEFAULT_REFRESH_TOKEN_TTL_DAYS;
  return clampedDays * 24 * 3600 * 1000;
}

function persistStateToDisk(): void {
  if (!diskPersistenceEnabled) return;
  try {
    const filePath = getStateFilePath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const snapshot = {
      version: 2,
      updatedAt: Date.now(),
      clients: Array.from(registeredClients.values()).slice(-MAX_CLIENTS),
      refreshTokens: Array.from(refreshTokens.values()).slice(-MAX_REFRESH_TOKENS),
      seenRefreshHashes: Array.from(seenRefreshHashes.entries()).slice(-MAX_SEEN_REFRESH_HASHES),
      familyGenerations: Array.from(familyGenerations.entries()).slice(-MAX_REFRESH_TOKENS),
      revokedFamilies: Array.from(revokedFamilies.entries()).slice(-MAX_REVOKED_FAMILIES),
      revokedJtis: Array.from(revokedJtis.entries()).slice(-MAX_REVOKED_JTIS),
    };
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Non-fatal in read-only or restricted environments; sealed tokens remain recoverable via MCP_OAUTH_SECRET
  }
}

function ensureStateLoaded(): void {
  if (stateLoadedFromDisk || !diskPersistenceEnabled) return;
  stateLoadedFromDisk = true;
  try {
    const filePath = getStateFilePath();
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Record<string, any>;
    const now = Date.now();

    if (Array.isArray(parsed.clients)) {
      for (const c of parsed.clients) {
        if (c && typeof c.clientId === "string" && Array.isArray(c.redirectUris)) {
          registeredClients.set(c.clientId, {
            clientId: c.clientId,
            clientName: typeof c.clientName === "string" ? c.clientName : "ChatGPT MCP Client",
            redirectUris: c.redirectUris.filter((u: unknown): u is string => typeof u === "string"),
            grantTypes: ["authorization_code", "refresh_token"],
            tokenEndpointAuthMethod: c.tokenEndpointAuthMethod === "client_secret_post" ? "client_secret_post" : "none",
            ...(typeof c.clientSecretHash === "string" ? { clientSecretHash: c.clientSecretHash } : {}),
            createdAt: typeof c.createdAt === "number" ? c.createdAt : now,
          });
        }
      }
    }

    if (Array.isArray(parsed.refreshTokens)) {
      for (const rt of parsed.refreshTokens) {
        if (rt && typeof rt.tokenHash === "string" && typeof rt.expiresAt === "number" && rt.expiresAt > now) {
          refreshTokens.set(rt.tokenHash, {
            tokenHash: rt.tokenHash,
            familyId: typeof rt.familyId === "string" ? rt.familyId : "legacy",
            generation: typeof rt.generation === "number" ? rt.generation : 1,
            clientId: String(rt.clientId || ""),
            subject: String(rt.subject || "oauth_admin_owner"),
            scope: String(rt.scope || "mcp:read"),
            expiresAt: rt.expiresAt,
          });
        }
      }
    }

    if (Array.isArray(parsed.seenRefreshHashes)) {
      for (const entry of parsed.seenRefreshHashes) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number" && entry[1] > now) {
          seenRefreshHashes.set(entry[0], entry[1]);
        }
      }
    }

    if (Array.isArray(parsed.familyGenerations)) {
      for (const entry of parsed.familyGenerations) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number") {
          familyGenerations.set(entry[0], entry[1]);
        }
      }
    }

    if (Array.isArray(parsed.revokedFamilies)) {
      for (const entry of parsed.revokedFamilies) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number" && entry[1] > now) {
          revokedFamilies.set(entry[0], entry[1]);
        }
      }
    }

    if (Array.isArray(parsed.revokedJtis)) {
      for (const entry of parsed.revokedJtis) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number" && entry[1] > now) {
          revokedJtis.set(entry[0], entry[1]);
        }
      }
    }
  } catch {
    // Ignore corrupt temp snapshot cleanly
  }
}

export function isSelfOAuthEnabled(): boolean {
  return resolveMcpOAuthConfig().selfOAuthEnabled;
}

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidPkceChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9_-]{43,128}$/.test(challenge);
}

function isAllowedRedirectUri(rawUri: string): boolean {
  try {
    const u = new URL(rawUri);
    if (u.username || u.password) return false;
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function parseScopes(rawScope?: string): ToolScope[] {
  if (!rawScope || !rawScope.trim()) {
    return ["mcp:read", "mcp:write", "mcp:external", "game:command"];
  }
  const requested = rawScope
    .trim()
    .split(/\s+/)
    .filter((s): s is ToolScope => SUPPORTED_SCOPES.includes(s as ToolScope));
  return requested.length > 0 ? requested : ["mcp:read"];
}

function signTokenParts(headerB64: string, payloadB64: string): string {
  return crypto
    .createHmac("sha256", getOAuthSigningSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");
}

// Seal DCR client registrations with HMAC so cold container restarts keep client_id valid
function sealClientRegistration(client: RegisteredOAuthClient): string {
  const payload: SealedClientPayload = {
    v: 1,
    cid: client.clientId,
    n: client.clientName.slice(0, 80),
    r: client.redirectUris.slice(0, 8),
    m: client.tokenEndpointAuthMethod,
    ...(client.clientSecretHash ? { sh: client.clientSecretHash } : {}),
    iat: client.createdAt,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", deriveSubkey("dcr-client-seal-v1"))
    .update(payloadB64)
    .digest("base64url");
  return `mcpc1.${payloadB64}.${sig}`;
}

function unsealClientRegistration(clientId: string): RegisteredOAuthClient | null {
  if (!clientId.startsWith("mcpc1.")) return null;
  const parts = clientId.split(".");
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac("sha256", deriveSubkey("dcr-client-seal-v1"))
    .update(payloadB64)
    .digest("base64url");
  if (!timingSafeEqualStrings(sigB64, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SealedClientPayload;
    if (payload.v !== 1 || !Array.isArray(payload.r) || payload.r.length === 0) return null;
    const validUris = payload.r.filter((u) => typeof u === "string" && isAllowedRedirectUri(u));
    if (validUris.length === 0) return null;
    const method: TokenEndpointAuthMethod =
      payload.m === "client_secret_post" || payload.m === "client_secret_basic"
        ? payload.m
        : "none";
    if (
      (method === "client_secret_post" || method === "client_secret_basic") &&
      (!payload.sh || typeof payload.sh !== "string")
    ) {
      return null;
    }

    return {
      clientId,
      clientName: typeof payload.n === "string" && payload.n.trim() ? payload.n.trim() : "ChatGPT MCP Client",
      redirectUris: validUris,
      grantTypes: ["authorization_code", "refresh_token"],
      tokenEndpointAuthMethod: method,
      ...(payload.sh ? { clientSecretHash: payload.sh } : {}),
      createdAt: typeof payload.iat === "number" ? payload.iat : Date.now(),
    };
  } catch {
    return null;
  }
}

function resolveRegisteredClient(clientId: string): RegisteredOAuthClient | undefined {
  ensureStateLoaded();
  const existing = registeredClients.get(clientId);
  if (existing) return existing;
  const recovered = unsealClientRegistration(clientId);
  if (recovered) {
    registeredClients.set(clientId, recovered);
    return recovered;
  }
  return undefined;
}

function sealRefreshToken(payload: Omit<SealedRefreshPayload, "v">): string {
  const full: SealedRefreshPayload = { v: 2, ...payload };
  const key = deriveSubkey("refresh-seal-v2");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(full), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `rt2.${iv.toString("base64url")}.${encrypted.toString("base64url")}.${tag.toString("base64url")}`;
}

function unsealRefreshToken(rawToken: string): SealedRefreshPayload | null {
  if (!rawToken.startsWith("rt2.")) return null;
  const parts = rawToken.split(".");
  if (parts.length !== 4) return null;
  const [, ivB64, encB64, tagB64] = parts;
  if (!ivB64 || !encB64 || !tagB64) return null;
  try {
    const key = deriveSubkey("refresh-seal-v2");
    const iv = Buffer.from(ivB64, "base64url");
    const encrypted = Buffer.from(encB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const payload = JSON.parse(decrypted.toString("utf8")) as SealedRefreshPayload;
    if (
      payload.v !== 2 ||
      typeof payload.jti !== "string" ||
      typeof payload.fam !== "string" ||
      typeof payload.gen !== "number" ||
      typeof payload.cid !== "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.scope !== "string" ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function hashSha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function extractClientCredentialsFromRequest(
  req: Request,
  body: Record<string, any>
): { clientId: string; clientSecret: string; authScheme: "body" | "basic" | "none" } {
  const bodyClientId = typeof body.client_id === "string" ? body.client_id.trim() : "";
  const bodySecret = typeof body.client_secret === "string" ? body.client_secret.trim() : "";
  const authHeader = String(req.headers.authorization || "").trim();

  if (/^Basic\s+/i.test(authHeader)) {
    try {
      const decoded = Buffer.from(authHeader.replace(/^Basic\s+/i, ""), "base64").toString("utf8");
      const sep = decoded.indexOf(":");
      if (sep !== -1) {
        const basicId = decodeURIComponent(decoded.slice(0, sep)).trim();
        const basicSecret = decodeURIComponent(decoded.slice(sep + 1));
        return {
          clientId: bodyClientId || basicId,
          clientSecret: bodySecret || basicSecret,
          authScheme: "basic",
        };
      }
    } catch {
      return { clientId: bodyClientId, clientSecret: "", authScheme: "basic" };
    }
  }

  return {
    clientId: bodyClientId,
    clientSecret: bodySecret,
    authScheme: bodySecret ? "body" : "none",
  };
}

function issueAccessToken(options: {
  issuer: string;
  audience: string;
  subject: string;
  clientId: string;
  scope: string;
}): { accessToken: string; expiresIn: number; jti: string } {
  const ttlSec = getAccessTokenTtlSec();
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + ttlSec;
  const jti = `jti_${crypto.randomUUID()}`;
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" }), "utf8").toString("base64url");
  const payloadB64 = Buffer.from(
    JSON.stringify({
      token_provider: "infdev_self_oauth",
      iss: options.issuer,
      aud: options.audience,
      sub: options.subject,
      client_id: options.clientId,
      scope: options.scope,
      iat: nowSec,
      exp,
      jti,
    }),
    "utf8"
  ).toString("base64url");
  const sig = signTokenParts(headerB64, payloadB64);
  return {
    accessToken: `${headerB64}.${payloadB64}.${sig}`,
    expiresIn: ttlSec,
    jti,
  };
}

export function verifySelfOAuthAccessToken(
  token: string,
  options?: { expectedIssuer?: string; expectedAudience?: string }
): VerifiedSelfOAuthToken | null {
  ensureStateLoaded();
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const expectedSig = signTokenParts(headerB64, payloadB64);
  if (!timingSafeEqualStrings(sigB64, expectedSig)) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== "HS256" || header.typ !== "JWT") return null;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Record<string, any>;
    if (payload.token_provider !== "infdev_self_oauth") return null;
    if (typeof payload.iss !== "string" || !payload.iss.trim()) return null;
    if (typeof payload.aud !== "string" || !payload.aud.trim()) return null;
    if (
      options?.expectedIssuer &&
      normalizeUrlNoTrailingSlash(payload.iss) !== normalizeUrlNoTrailingSlash(options.expectedIssuer)
    ) {
      return null;
    }
    if (
      options?.expectedAudience &&
      normalizeUrlNoTrailingSlash(payload.aud) !== normalizeUrlNoTrailingSlash(options.expectedAudience)
    ) {
      return null;
    }
    if (typeof payload.sub !== "string" || !payload.sub.trim()) return null;
    if (typeof payload.jti !== "string" || !payload.jti.trim()) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat) || payload.iat > nowSec + 60) return null;
    if (revokedJtis.has(payload.jti)) return null;

    const scopes = new Set<ToolScope>(parseScopes(typeof payload.scope === "string" ? payload.scope : undefined));
    return {
      sub: payload.sub,
      clientId: String(payload.client_id || "unknown"),
      scopes,
      jti: payload.jti,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export function revokeAccessToken(
  token: string,
  options?: { expectedIssuer?: string; expectedAudience?: string }
): boolean {
  ensureStateLoaded();
  const verified = verifySelfOAuthAccessToken(token, options);
  if (!verified || !verified.jti) return false;
  if (revokedJtis.size >= MAX_REVOKED_JTIS) {
    const oldest = revokedJtis.keys().next().value;
    if (oldest) revokedJtis.delete(oldest);
  }
  revokedJtis.set(verified.jti, verified.exp * 1000);
  persistStateToDisk();
  return true;
}

export function getAuthorizationServerMetadata(req: Request) {
  const baseUrl = normalizeUrlNoTrailingSlash(getPublicBaseUrl(req));
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    revocation_endpoint: `${baseUrl}/oauth/revoke`,
    scopes_supported: SUPPORTED_SCOPES,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    service_documentation: `${baseUrl}/mcp`,
  };
}

export function handleWellKnownProtectedResource(req: Request, res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const cfg = resolveMcpOAuthConfig();
  if (!cfg.oauthConfigured) {
    return res.status(404).json({ error: "OAuth protected resource metadata not configured" });
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  return res.json(getOAuthProtectedResourceMetadata(req));
}

export function handleWellKnownAuthorizationServer(req: Request, res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const cfg = resolveMcpOAuthConfig();
  if (cfg.selfOAuthEnabled) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.json(getAuthorizationServerMetadata(req));
  }
  if (cfg.auth0Enabled) {
    const domain = getAuth0Domain();
    if (domain) {
      return res.redirect(307, `https://${domain}/.well-known/oauth-authorization-server`);
    }
  }
  return res.status(404).json({ error: "OAuth authorization server not configured" });
}

export function handleWellKnownOpenIdConfiguration(req: Request, res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const cfg = resolveMcpOAuthConfig();
  if (cfg.selfOAuthEnabled) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.json(getAuthorizationServerMetadata(req));
  }
  if (cfg.auth0Enabled) {
    const domain = getAuth0Domain();
    if (domain) {
      return res.redirect(307, `https://${domain}/.well-known/openid-configuration`);
    }
  }
  return res.status(404).json({ error: "OAuth OpenID configuration not configured" });
}

function createCsrfToken(clientId: string, state: string): string {
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(12).toString("hex");
  const sig = crypto
    .createHmac("sha256", deriveSubkey("oauth-csrf-v1"))
    .update(`${ts}:${nonce}:${clientId}:${state}`)
    .digest("base64url");
  return `${ts}.${nonce}.${sig}`;
}

function verifyCsrfToken(token: string, clientId: string, state: string): boolean {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return false;
  const [ts, nonce, sig] = parts;
  const age = Date.now() - Number(ts);
  if (!Number.isFinite(age) || age < 0 || age > 10 * 60_000) return false;
  const expected = crypto
    .createHmac("sha256", deriveSubkey("oauth-csrf-v1"))
    .update(`${ts}:${nonce}:${clientId}:${state}`)
    .digest("base64url");
  return timingSafeEqualStrings(sig, expected);
}

function pruneMaps() {
  ensureStateLoaded();
  const now = Date.now();
  for (const [code, rec] of authCodes.entries()) {
    if (rec.expiresAt <= now) authCodes.delete(code);
  }
  for (const [hash, rec] of refreshTokens.entries()) {
    if (rec.expiresAt <= now) refreshTokens.delete(hash);
  }
  for (const [hash, expMs] of seenRefreshHashes.entries()) {
    if (expMs <= now) seenRefreshHashes.delete(hash);
  }
  for (const [fam, expMs] of revokedFamilies.entries()) {
    if (expMs <= now) {
      revokedFamilies.delete(fam);
      familyGenerations.delete(fam);
    }
  }
  for (const [jti, expMs] of revokedJtis.entries()) {
    if (expMs <= now) revokedJtis.delete(jti);
  }
  while (registeredClients.size > MAX_CLIENTS) {
    const oldest = registeredClients.keys().next().value;
    if (!oldest) break;
    registeredClients.delete(oldest);
  }
  while (authCodes.size > MAX_AUTH_CODES) {
    const oldest = authCodes.keys().next().value;
    if (!oldest) break;
    authCodes.delete(oldest);
  }
  while (refreshTokens.size > MAX_REFRESH_TOKENS) {
    const oldest = refreshTokens.keys().next().value;
    if (!oldest) break;
    refreshTokens.delete(oldest);
  }
  while (seenRefreshHashes.size > MAX_SEEN_REFRESH_HASHES) {
    const oldest = seenRefreshHashes.keys().next().value;
    if (!oldest) break;
    seenRefreshHashes.delete(oldest);
  }
  while (revokedFamilies.size > MAX_REVOKED_FAMILIES) {
    const oldest = revokedFamilies.keys().next().value;
    if (!oldest) break;
    revokedFamilies.delete(oldest);
  }
}

export function handleOAuthRegister(req: Request, res: Response) {
  applyOAuthCors(res);
  if (!isSelfOAuthEnabled()) {
    recordOAuthErrorSignal("server_unavailable");
    return res.status(503).json({
      error: "server_unavailable",
      error_description: "Configure MCP_AUTH_TOKEN or MCP_PAIRING_CODE to enable self-hosted OAuth registration.",
    });
  }
  const ip = getClientIp(req);
  const rl = checkRateLimit("oauth-register", ip, 20, 60_000);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    return res.status(429).json({ error: "too_many_requests" });
  }

  pruneMaps();
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const rawRedirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  const validUris = rawRedirectUris.filter(
    (u: unknown): u is string => typeof u === "string" && isAllowedRedirectUri(u)
  );
  if (validUris.length === 0) {
    recordOAuthErrorSignal("invalid_redirect_uri");
    return res.status(400).json({
      error: "invalid_redirect_uri",
      error_description: "At least one valid HTTPS (or localhost) redirect_uri is required.",
    });
  }

  const requestedAuthMethod = typeof body.token_endpoint_auth_method === "string"
    ? body.token_endpoint_auth_method.trim()
    : "none";
  if (
    requestedAuthMethod !== "none" &&
    requestedAuthMethod !== "client_secret_post" &&
    requestedAuthMethod !== "client_secret_basic"
  ) {
    recordOAuthErrorSignal("invalid_client_metadata");
    return res.status(400).json({
      error: "invalid_client_metadata",
      error_description:
        "Unsupported token_endpoint_auth_method; supported: none, client_secret_post, client_secret_basic.",
    });
  }

  const authMethod: TokenEndpointAuthMethod = requestedAuthMethod;
  const needsSecret = authMethod === "client_secret_post" || authMethod === "client_secret_basic";
  const clientSecret = needsSecret ? `mcps_${crypto.randomBytes(24).toString("hex")}` : undefined;
  const clientSecretHash = clientSecret ? hashSha256(clientSecret) : undefined;

  const clientName = typeof body.client_name === "string" && body.client_name.trim()
    ? body.client_name.trim().slice(0, 80)
    : "ChatGPT MCP Client";
  const createdAt = Date.now();
  const draftClient: RegisteredOAuthClient = {
    clientId: `cid_${crypto.randomBytes(8).toString("hex")}`,
    clientName,
    redirectUris: validUris.slice(0, 8),
    grantTypes: ["authorization_code", "refresh_token"],
    tokenEndpointAuthMethod: authMethod,
    ...(clientSecretHash ? { clientSecretHash } : {}),
    createdAt,
  };
  const sealedClientId = sealClientRegistration(draftClient);
  const clientRecord: RegisteredOAuthClient = {
    ...draftClient,
    clientId: sealedClientId,
  };

  registeredClients.set(sealedClientId, clientRecord);
  lastRegisterAt = createdAt;
  persistStateToDisk();

  return res.status(201).json({
    client_id: sealedClientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_name: clientName,
    redirect_uris: clientRecord.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
    scope: SUPPORTED_SCOPES.filter((s) => s !== "mcp:admin").join(" "),
  });
}

export function handleOAuthAuthorizeGet(req: Request, res: Response) {
  if (!isSelfOAuthEnabled()) {
    return res.status(503).send("OAuth is not configured on this server.");
  }
  const clientId = String(req.query.client_id || "").trim();
  const redirectUri = String(req.query.redirect_uri || "").trim();
  const responseType = String(req.query.response_type || "").trim();
  const state = String(req.query.state || "").trim();
  const codeChallenge = String(req.query.code_challenge || "").trim();
  const codeChallengeMethod = String(req.query.code_challenge_method || "S256").trim();
  const resourceParam = typeof req.query.resource === "string" ? req.query.resource.trim() : "";
  const scopeList = parseScopes(typeof req.query.scope === "string" ? req.query.scope : undefined);
  const baseUrl = normalizeUrlNoTrailingSlash(getPublicBaseUrl(req));

  if (state.length > 512) {
    recordOAuthErrorSignal("invalid_state");
    return res.status(400).send("Authorization state exceeds maximum length.");
  }

  const client = resolveRegisteredClient(clientId);
  if (!client || !client.redirectUris.includes(redirectUri)) {
    recordOAuthErrorSignal("invalid_client_or_redirect");
    return res.status(400).send("Unknown client_id or unregistered redirect_uri.");
  }
  if (responseType !== "code") {
    recordOAuthErrorSignal("unsupported_response_type");
    const errUrl = new URL(redirectUri);
    errUrl.searchParams.set("error", "unsupported_response_type");
    if (state) errUrl.searchParams.set("state", state);
    return res.redirect(302, errUrl.toString());
  }
  if (!isValidPkceChallenge(codeChallenge) || codeChallengeMethod !== "S256") {
    recordOAuthErrorSignal("invalid_pkce");
    const errUrl = new URL(redirectUri);
    errUrl.searchParams.set("error", "invalid_request");
    errUrl.searchParams.set("error_description", "PKCE S256 code_challenge is required.");
    if (state) errUrl.searchParams.set("state", state);
    return res.redirect(302, errUrl.toString());
  }
  if (resourceParam && !isAllowedResourceUri(resourceParam, baseUrl)) {
    recordOAuthErrorSignal("invalid_target");
    const errUrl = new URL(redirectUri);
    errUrl.searchParams.set("error", "invalid_target");
    if (state) errUrl.searchParams.set("state", state);
    return res.redirect(302, errUrl.toString());
  }

  lastAuthorizeStartedAt = Date.now();
  const csrfToken = createCsrfToken(clientId, state);
  const scopeStr = scopeList.join(" ");

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  return res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize INFDEV MCP</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; max-width: 420px; width: 100%; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.4); }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0 0 16px; font-size: 14px; color: #94a3b8; line-height: 1.5; }
    label { display: block; font-size: 13px; margin-bottom: 6px; color: #cbd5e1; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 14px; margin-bottom: 14px; }
    .scopes { background: #0f172a; border-radius: 8px; padding: 10px 12px; margin-bottom: 16px; font-size: 13px; color: #93c5fd; }
    button { width: 100%; padding: 11px; border-radius: 8px; border: none; background: #10b981; color: #06281e; font-weight: 700; font-size: 14px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize INFDEV MCP</h1>
    <p>Client <strong>${escapeHtml(client.clientName)}</strong> requests access to your INFDEV MCP server.</p>
    <div class="scopes">Scopes: ${escapeHtml(scopeStr)}</div>
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
      <input type="hidden" name="scope" value="${escapeHtml(scopeStr)}" />
      <input type="hidden" name="resource" value="${escapeHtml(resourceParam)}" />
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
      <label for="secret">Server Access Token or Pairing Code</label>
      <input id="secret" name="access_secret" type="password" autocomplete="off" required placeholder="MCP_AUTH_TOKEN or MCP_PAIRING_CODE" />
      <button type="submit">Approve &amp; Connect</button>
    </form>
  </div>
</body>
</html>`);
}

export function handleOAuthAuthorizePost(req: Request, res: Response) {
  if (!isSelfOAuthEnabled()) {
    return res.status(503).send("OAuth is not configured on this server.");
  }
  const ip = getClientIp(req);
  const rl = checkRateLimit("oauth-auth-post", ip, 15, 60_000);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    return res.status(429).send("Too many authorization attempts.");
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const clientId = String(body.client_id || "").trim();
  const redirectUri = String(body.redirect_uri || "").trim();
  const state = String(body.state || "").trim();
  const codeChallenge = String(body.code_challenge || "").trim();
  const csrfToken = String(body.csrf_token || "").trim();
  const accessSecret = String(body.access_secret || "").trim();
  const resourceParam = typeof body.resource === "string" ? body.resource.trim() : "";
  const requestedScopes = parseScopes(typeof body.scope === "string" ? body.scope : undefined);
  const baseUrl = normalizeUrlNoTrailingSlash(getPublicBaseUrl(req));

  if (!verifyCsrfToken(csrfToken, clientId, state)) {
    recordOAuthErrorSignal("invalid_csrf");
    return res.status(403).send("Invalid or expired authorization form token.");
  }

  const client = resolveRegisteredClient(clientId);
  if (!client || !client.redirectUris.includes(redirectUri) || !isValidPkceChallenge(codeChallenge)) {
    recordOAuthErrorSignal("invalid_authorize_post");
    return res.status(400).send("Invalid OAuth authorization request.");
  }
  if (resourceParam && !isAllowedResourceUri(resourceParam, baseUrl)) {
    recordOAuthErrorSignal("invalid_target");
    return res.status(400).send("Invalid resource parameter.");
  }

  const configuredToken = getMcpAuthToken();
  const configuredPairing = getMcpPairingCode();
  const isTokenValid = Boolean(configuredToken && accessSecret && timingSafeEqualStrings(accessSecret, configuredToken));
  const isPairingValid = Boolean(configuredPairing && accessSecret && timingSafeEqualStrings(accessSecret, configuredPairing));

  if (!isTokenValid && !isPairingValid) {
    recordOAuthErrorSignal("invalid_access_secret");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res
      .status(401)
      .send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>Authorization Failed</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}.card{background:#1e293b;border:1px solid #ef4444;border-radius:12px;max-width:420px;width:100%;padding:24px}h1{margin:0 0 8px;font-size:18px;color:#fca5a5}p{margin:0 0 16px;font-size:14px;color:#cbd5e1}a{display:inline-block;padding:10px 14px;border-radius:8px;background:#334155;color:#f8fafc;text-decoration:none;font-size:13px}</style></head><body><div class="card"><h1>Authorization Denied</h1><p>Invalid server access token or pairing code. Please try again.</p><a href="javascript:history.back()">Back to Authorization</a></div></body></html>`);
  }

  // Pairing-code users never receive mcp:admin even if requested in the form payload
  const grantedScopes = isTokenValid
    ? requestedScopes
    : requestedScopes.filter((s) => s !== "mcp:admin");
  const effectiveScopeStr = (grantedScopes.length > 0 ? grantedScopes : (["mcp:read"] as ToolScope[])).join(" ");

  pruneMaps();
  const code = `ac_${crypto.randomBytes(24).toString("hex")}`;
  authCodes.set(code, {
    code,
    clientId,
    redirectUri,
    codeChallenge,
    scope: effectiveScopeStr,
    subject: isTokenValid ? "oauth_admin_owner" : "oauth_paired_user",
    ...(resourceParam ? { resource: normalizeUrlNoTrailingSlash(resourceParam) } : {}),
    expiresAt: Date.now() + AUTH_CODE_TTL_MS,
  });

  const redirectTarget = new URL(redirectUri);
  redirectTarget.searchParams.set("code", code);
  if (state) redirectTarget.searchParams.set("state", state);
  return res.redirect(302, redirectTarget.toString());
}

function revokeRefreshFamily(familyId: string, expiresAtMs: number): void {
  revokedFamilies.set(familyId, expiresAtMs);
  for (const [hash, rec] of refreshTokens.entries()) {
    if (rec.familyId === familyId) {
      refreshTokens.delete(hash);
    }
  }
  persistStateToDisk();
}

export function handleOAuthToken(req: Request, res: Response) {
  applyOAuthCors(res);
  if (!isSelfOAuthEnabled()) {
    recordOAuthErrorSignal("server_unavailable");
    return res.status(503).json({ error: "server_unavailable" });
  }
  const ip = getClientIp(req);
  const rl = checkRateLimit("oauth-token", ip, 30, 60_000);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    return res.status(429).json({ error: "too_many_requests" });
  }

  pruneMaps();
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const grantType = String(body.grant_type || "").trim();
  const baseUrl = normalizeUrlNoTrailingSlash(getPublicBaseUrl(req));
  const audience = `${baseUrl}/mcp`;
  const clientCreds = extractClientCredentialsFromRequest(req, body);
  const resourceParam = typeof body.resource === "string" ? body.resource.trim() : "";

  if (resourceParam && !isAllowedResourceUri(resourceParam, baseUrl)) {
    recordOAuthErrorSignal("invalid_target");
    return res.status(400).json({ error: "invalid_target", error_description: "Resource URI does not match this MCP server" });
  }

  if (grantType === "authorization_code") {
    const code = String(body.code || "").trim();
    const redirectUri = String(body.redirect_uri || "").trim();
    const clientId = clientCreds.clientId;
    const codeVerifier = String(body.code_verifier || "").trim();

    const rec = authCodes.get(code);
    authCodes.delete(code); // single-use
    if (!rec || Date.now() > rec.expiresAt) {
      recordOAuthErrorSignal("invalid_grant_code");
      return res.status(400).json({ error: "invalid_grant", error_description: "Authorization code invalid or expired" });
    }
    if (rec.clientId !== clientId || rec.redirectUri !== redirectUri) {
      recordOAuthErrorSignal("invalid_grant_client_mismatch");
      return res.status(400).json({ error: "invalid_grant", error_description: "client_id or redirect_uri mismatch" });
    }

    const client = resolveRegisteredClient(rec.clientId);
    if (
      client?.tokenEndpointAuthMethod === "client_secret_post" ||
      client?.tokenEndpointAuthMethod === "client_secret_basic"
    ) {
      const providedSecret = clientCreds.clientSecret;
      if (!providedSecret || !client.clientSecretHash || !timingSafeEqualStrings(hashSha256(providedSecret), client.clientSecretHash)) {
        recordOAuthErrorSignal("invalid_client");
        return res.status(401).json({ error: "invalid_client", error_description: "Invalid client_secret" });
      }
    }

    const computedChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier, "utf8")
      .digest("base64url");
    if (!codeVerifier || !timingSafeEqualStrings(computedChallenge, rec.codeChallenge)) {
      recordOAuthErrorSignal("invalid_pkce_verifier");
      return res.status(400).json({ error: "invalid_grant", error_description: "PKCE code_verifier verification failed" });
    }

    const issued = issueAccessToken({
      issuer: baseUrl,
      audience,
      subject: rec.subject,
      clientId: rec.clientId,
      scope: rec.scope,
    });

    const nowMs = Date.now();
    const expiresAt = nowMs + getRefreshTokenTtlMs();
    const familyId = `rf_${crypto.randomBytes(12).toString("hex")}`;
    const generation = 1;
    const refreshRaw = sealRefreshToken({
      jti: `rtj_${crypto.randomUUID()}`,
      fam: familyId,
      gen: generation,
      cid: rec.clientId,
      sub: rec.subject,
      scope: rec.scope,
      iat: nowMs,
      exp: expiresAt,
    });
    const refreshHash = hashSha256(refreshRaw);
    refreshTokens.set(refreshHash, {
      tokenHash: refreshHash,
      familyId,
      generation,
      clientId: rec.clientId,
      subject: rec.subject,
      scope: rec.scope,
      expiresAt,
    });
    familyGenerations.set(familyId, generation);
    lastTokenIssuedAt = nowMs;
    lastAuthError = null;
    lastAuthErrorAt = null;
    persistStateToDisk();

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      access_token: issued.accessToken,
      token_type: "Bearer",
      expires_in: issued.expiresIn,
      refresh_token: refreshRaw,
      scope: rec.scope,
    });
  }

  if (grantType === "refresh_token") {
    const rawRefresh = String(body.refresh_token || "").trim();
    const clientId = clientCreds.clientId;
    if (!rawRefresh) {
      recordOAuthErrorSignal("missing_refresh_token");
      return res.status(400).json({ error: "invalid_request", error_description: "refresh_token is required" });
    }

    const nowMs = Date.now();
    const refreshHash = hashSha256(rawRefresh);
    const rec = refreshTokens.get(refreshHash);
    const unsealed = unsealRefreshToken(rawRefresh);

    // Determine effective grant record BEFORE mutating token store
    let effectiveClientId = "";
    let effectiveSubject = "";
    let effectiveScope = "";
    let effectiveFamily = "";
    let effectiveGeneration = 1;
    let effectiveExpiresAt = 0;

    if (rec) {
      if (nowMs > rec.expiresAt || revokedFamilies.has(rec.familyId)) {
        refreshTokens.delete(refreshHash);
        seenRefreshHashes.set(refreshHash, rec.expiresAt);
        persistStateToDisk();
        recordOAuthErrorSignal("refresh_expired_or_revoked");
        return res.status(400).json({ error: "invalid_grant", error_description: "Refresh token expired or revoked" });
      }
      effectiveClientId = rec.clientId;
      effectiveSubject = rec.subject;
      effectiveScope = rec.scope;
      effectiveFamily = rec.familyId;
      effectiveGeneration = rec.generation;
      effectiveExpiresAt = rec.expiresAt;
    } else if (unsealed) {
      if (nowMs > unsealed.exp) {
        recordOAuthErrorSignal("refresh_expired");
        return res.status(400).json({ error: "invalid_grant", error_description: "Refresh token expired" });
      }
      const knownGen = familyGenerations.get(unsealed.fam) || 0;
      if (
        revokedFamilies.has(unsealed.fam) ||
        seenRefreshHashes.has(refreshHash) ||
        (knownGen > 0 && unsealed.gen <= knownGen)
      ) {
        // Replay detected: revoke the entire family immediately
        revokeRefreshFamily(unsealed.fam, unsealed.exp);
        recordOAuthErrorSignal("refresh_replay_detected");
        return res.status(400).json({ error: "invalid_grant", error_description: "Refresh token replay detected or revoked" });
      }
      // Valid encrypted token issued under current MCP_OAUTH_SECRET recovered across ephemeral restart
      effectiveClientId = unsealed.cid;
      effectiveSubject = unsealed.sub;
      effectiveScope = unsealed.scope;
      effectiveFamily = unsealed.fam;
      effectiveGeneration = unsealed.gen;
      effectiveExpiresAt = unsealed.exp;
    } else {
      recordOAuthErrorSignal("invalid_refresh_token");
      return res.status(400).json({ error: "invalid_grant", error_description: "Refresh token invalid or expired" });
    }

    if (clientId && effectiveClientId !== clientId) {
      recordOAuthErrorSignal("refresh_client_mismatch");
      return res.status(400).json({ error: "invalid_grant", error_description: "client_id mismatch" });
    }

    const client = resolveRegisteredClient(effectiveClientId);
    if (
      client?.tokenEndpointAuthMethod === "client_secret_post" ||
      client?.tokenEndpointAuthMethod === "client_secret_basic"
    ) {
      const providedSecret = clientCreds.clientSecret;
      if (!providedSecret || !client.clientSecretHash || !timingSafeEqualStrings(hashSha256(providedSecret), client.clientSecretHash)) {
        recordOAuthErrorSignal("invalid_client");
        return res.status(401).json({ error: "invalid_client", error_description: "Invalid client_secret" });
      }
    }

    // Consume current refresh token only after client verification passes
    if (rec) {
      refreshTokens.delete(refreshHash);
    }
    seenRefreshHashes.set(refreshHash, effectiveExpiresAt);

    const issued = issueAccessToken({
      issuer: baseUrl,
      audience,
      subject: effectiveSubject,
      clientId: effectiveClientId,
      scope: effectiveScope,
    });

    const nextGeneration = effectiveGeneration + 1;
    const nextExpiresAt = Math.max(effectiveExpiresAt, nowMs + getRefreshTokenTtlMs());
    const nextRefresh = sealRefreshToken({
      jti: `rtj_${crypto.randomUUID()}`,
      fam: effectiveFamily,
      gen: nextGeneration,
      cid: effectiveClientId,
      sub: effectiveSubject,
      scope: effectiveScope,
      iat: nowMs,
      exp: nextExpiresAt,
    });
    const nextHash = hashSha256(nextRefresh);
    refreshTokens.set(nextHash, {
      tokenHash: nextHash,
      familyId: effectiveFamily,
      generation: nextGeneration,
      clientId: effectiveClientId,
      subject: effectiveSubject,
      scope: effectiveScope,
      expiresAt: nextExpiresAt,
    });
    familyGenerations.set(effectiveFamily, nextGeneration);
    lastTokenIssuedAt = nowMs;
    lastAuthError = null;
    lastAuthErrorAt = null;
    persistStateToDisk();

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      access_token: issued.accessToken,
      token_type: "Bearer",
      expires_in: issued.expiresIn,
      refresh_token: nextRefresh,
      scope: effectiveScope,
    });
  }

  recordOAuthErrorSignal("unsupported_grant_type");
  return res.status(400).json({ error: "unsupported_grant_type" });
}

export function handleOAuthRevoke(req: Request, res: Response) {
  applyOAuthCors(res);
  if (!isSelfOAuthEnabled()) {
    return res.status(503).json({ error: "server_unavailable" });
  }
  ensureStateLoaded();
  const token = String(req.body?.token || "").trim();
  const baseUrl = normalizeUrlNoTrailingSlash(getPublicBaseUrl(req));
  if (token) {
    revokeAccessToken(token, {
      expectedIssuer: baseUrl,
      expectedAudience: `${baseUrl}/mcp`,
    });
    const hash = hashSha256(token);
    const existing = refreshTokens.get(hash);
    if (existing) {
      revokeRefreshFamily(existing.familyId, existing.expiresAt);
    } else {
      const unsealed = unsealRefreshToken(token);
      if (unsealed) {
        revokeRefreshFamily(unsealed.fam, unsealed.exp);
      }
    }
    refreshTokens.delete(hash);
    persistStateToDisk();
  }
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({ revoked: true });
}

export function getSelfOAuthRuntimeStatus() {
  ensureStateLoaded();
  const filePath = getStateFilePath();
  const persistentSecretConfigured = Boolean(
    process.env.MCP_OAUTH_SECRET?.trim() || process.env.GAME_SESSION_SECRET?.trim()
  );
  return {
    provider: "self",
    persistentSecretConfigured,
    usingEphemeralKey: !persistentSecretConfigured,
    diskPersistenceEnabled,
    stateFileExists: fs.existsSync(filePath),
    accessTokenTtlSec: getAccessTokenTtlSec(),
    refreshTokenTtlDays: Math.round(getRefreshTokenTtlMs() / (24 * 3600 * 1000)),
    registeredClientsCount: registeredClients.size,
    activeRefreshTokensCount: refreshTokens.size,
    revokedFamiliesCount: revokedFamilies.size,
    revokedJtisCount: revokedJtis.size,
  };
}

export function registerOAuthClientForTests(clientId: string, redirectUri: string) {
  registeredClients.set(clientId, {
    clientId,
    clientName: "Test Client",
    redirectUris: [redirectUri],
    grantTypes: ["authorization_code", "refresh_token"],
    tokenEndpointAuthMethod: "none",
    createdAt: Date.now(),
  });
  persistStateToDisk();
}

export function simulateSelfOAuthRestartForTests(options: { wipeDisk?: boolean } = {}): void {
  registeredClients.clear();
  authCodes.clear();
  refreshTokens.clear();
  seenRefreshHashes.clear();
  familyGenerations.clear();
  revokedFamilies.clear();
  revokedJtis.clear();
  stateLoadedFromDisk = false;
  if (options.wipeDisk) {
    lastRegisterAt = null;
    lastAuthorizeStartedAt = null;
    lastTokenIssuedAt = null;
    lastAuthErrorAt = null;
    lastAuthError = null;
    try {
      const fp = getStateFilePath();
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {}
  }
}

export function resetSelfOAuthStateForTests(): void {
  simulateSelfOAuthRestartForTests({ wipeDisk: true });
}
