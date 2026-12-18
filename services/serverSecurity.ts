import crypto from "crypto";
import type { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { mcpAudit } from "./mcp/auditAndConfirm";
import { verifySelfOAuthAccessToken } from "./mcp/oauthProvider";
import type { McpAuthContext, ToolScope } from "./mcp/types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const GAME_SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 2000;
const MAX_RATE_BUCKETS = 4000;

// In-memory fallback signing key ensures session tokens remain unpredictable even before env config
const EPHEMERAL_FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString("hex");

function getGameSessionSecret(): string {
  return (
    process.env.GAME_SESSION_SECRET?.trim() ||
    process.env.MCP_OAUTH_SECRET?.trim() ||
    EPHEMERAL_FALLBACK_SESSION_SECRET
  );
}

export function getMcpAuthToken(): string {
  return process.env.MCP_AUTH_TOKEN?.trim() || "";
}

export function hasPersistentOAuthSecret(): boolean {
  return Boolean(process.env.MCP_OAUTH_SECRET?.trim() || process.env.GAME_SESSION_SECRET?.trim());
}

export function getAuth0Domain(): string {
  const raw = (process.env.AUTH0_DOMAIN || process.env.MCP_AUTH0_DOMAIN || "").trim();
  if (!raw) return "";
  const cleaned = raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!cleaned || /[\s/@?#\\]/.test(cleaned)) return "";
  return cleaned;
}

export function getAuth0Audience(): string {
  return (process.env.AUTH0_AUDIENCE || process.env.MCP_AUTH0_AUDIENCE || "").trim();
}

export function getAuth0ClientId(): string {
  return (process.env.AUTH0_CLIENT_ID || process.env.MCP_AUTH0_CLIENT_ID || "").trim();
}

export function isAuth0Configured(): boolean {
  return Boolean(getAuth0Domain());
}

export type McpOAuthProviderSetting = "auto" | "self" | "auth0" | "dual" | "bearer";
export type ResolvedMcpOAuthMode =
  | "self"
  | "auth0"
  | "dual"
  | "bearer"
  | "unconfigured"
  | "invalid";

export interface McpOAuthConfigStatus {
  configuredSetting: string;
  mode: ResolvedMcpOAuthMode;
  selfOAuthEnabled: boolean;
  auth0Enabled: boolean;
  staticBearerEnabled: boolean;
  oauthConfigured: boolean;
  error?: string;
}

const VALID_MCP_OAUTH_PROVIDER_SETTINGS = new Set<string>([
  "auto",
  "self",
  "auth0",
  "dual",
  "bearer",
]);

export function resolveMcpOAuthConfig(): McpOAuthConfigStatus {
  const raw = (process.env.MCP_OAUTH_PROVIDER || "").trim().toLowerCase();
  const setting = raw === "" ? "auto" : raw;

  if (!VALID_MCP_OAUTH_PROVIDER_SETTINGS.has(setting)) {
    return {
      configuredSetting: raw,
      mode: "invalid",
      selfOAuthEnabled: false,
      auth0Enabled: false,
      staticBearerEnabled: false,
      oauthConfigured: false,
      error: `Invalid MCP_OAUTH_PROVIDER="${raw}". Allowed values: auto, self, auth0, dual, bearer.`,
    };
  }

  const hasToken = Boolean(getMcpAuthToken());
  const hasPairing = Boolean(getMcpPairingCode());
  const hasSelfCreds = hasToken || hasPairing;
  const hasAuth0 = Boolean(getAuth0Domain());

  if (setting === "auto") {
    // Self-hosted OAuth for ChatGPT takes precedence whenever MCP_AUTH_TOKEN or MCP_PAIRING_CODE
    // is configured, ensuring setting AUTH0_DOMAIN never silently breaks ChatGPT PKCE + DCR.
    if (hasSelfCreds) {
      return {
        configuredSetting: "auto",
        mode: "self",
        selfOAuthEnabled: true,
        auth0Enabled: false,
        staticBearerEnabled: hasToken,
        oauthConfigured: true,
      };
    }
    if (hasAuth0) {
      return {
        configuredSetting: "auto",
        mode: "auth0",
        selfOAuthEnabled: false,
        auth0Enabled: true,
        staticBearerEnabled: false,
        oauthConfigured: true,
      };
    }
    return {
      configuredSetting: "auto",
      mode: "unconfigured",
      selfOAuthEnabled: false,
      auth0Enabled: false,
      staticBearerEnabled: false,
      oauthConfigured: false,
      error: "MCP authentication is not configured. Set MCP_AUTH_TOKEN, MCP_PAIRING_CODE, or AUTH0_DOMAIN.",
    };
  }

  if (setting === "self") {
    if (!hasSelfCreds) {
      return {
        configuredSetting: "self",
        mode: "unconfigured",
        selfOAuthEnabled: false,
        auth0Enabled: false,
        staticBearerEnabled: false,
        oauthConfigured: false,
        error: "MCP_OAUTH_PROVIDER=self requires MCP_AUTH_TOKEN or MCP_PAIRING_CODE.",
      };
    }
    return {
      configuredSetting: "self",
      mode: "self",
      selfOAuthEnabled: true,
      auth0Enabled: false,
      staticBearerEnabled: hasToken,
      oauthConfigured: true,
    };
  }

  if (setting === "auth0") {
    if (!hasAuth0) {
      return {
        configuredSetting: "auth0",
        mode: "unconfigured",
        selfOAuthEnabled: false,
        auth0Enabled: false,
        staticBearerEnabled: false,
        oauthConfigured: false,
        error: "MCP_OAUTH_PROVIDER=auth0 requires AUTH0_DOMAIN.",
      };
    }
    return {
      configuredSetting: "auth0",
      mode: "auth0",
      selfOAuthEnabled: false,
      auth0Enabled: true,
      staticBearerEnabled: hasToken,
      oauthConfigured: true,
    };
  }

  if (setting === "dual") {
    if (!hasSelfCreds || !hasAuth0) {
      return {
        configuredSetting: "dual",
        mode: "unconfigured",
        selfOAuthEnabled: false,
        auth0Enabled: false,
        staticBearerEnabled: false,
        oauthConfigured: false,
        error: "MCP_OAUTH_PROVIDER=dual requires both (MCP_AUTH_TOKEN or MCP_PAIRING_CODE) and AUTH0_DOMAIN.",
      };
    }
    return {
      configuredSetting: "dual",
      mode: "dual",
      selfOAuthEnabled: true,
      auth0Enabled: true,
      staticBearerEnabled: hasToken,
      oauthConfigured: true,
    };
  }

  // setting === "bearer"
  if (!hasToken) {
    return {
      configuredSetting: "bearer",
      mode: "unconfigured",
      selfOAuthEnabled: false,
      auth0Enabled: false,
      staticBearerEnabled: false,
      oauthConfigured: false,
      error: "MCP_OAUTH_PROVIDER=bearer requires MCP_AUTH_TOKEN.",
    };
  }
  return {
    configuredSetting: "bearer",
    mode: "bearer",
    selfOAuthEnabled: false,
    auth0Enabled: false,
    staticBearerEnabled: true,
    oauthConfigured: false,
  };
}

export function getPublicBaseUrl(req: Request): string {
  const rawProto = String((req.headers["x-forwarded-proto"] as string) || req.protocol || "https")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === "http" ? "http" : "https";

  const rawHost = String((req.headers["x-forwarded-host"] as string) || req.headers.host || "localhost:3000")
    .split(",")[0]
    .trim();
  const safeHost = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/.test(rawHost)
    ? rawHost
    : "localhost:3000";

  return `${proto}://${safeHost}`.replace(/\/+$/, "");
}

export function getMcpPairingCode(): string {
  return process.env.MCP_PAIRING_CODE?.trim() || "";
}

export function getMcpAllowedEmail(): string {
  return (process.env.MCP_ALLOWED_EMAIL || "").trim().toLowerCase();
}

export function isGeminiGoogleAuthRequired(): boolean {
  return process.env.GEMINI_REQUIRE_GOOGLE_AUTH === "true";
}

export function getGeminiMaxRpm(): number {
  const raw = Number(process.env.GEMINI_MAX_RPM || 60);
  if (!Number.isFinite(raw)) return 60;
  return Math.max(10, Math.min(600, Math.floor(raw)));
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || process.env.RENDER === "true";
}

export function isSingleSessionLockEnabled(): boolean {
  if (process.env.MCP_SINGLE_SESSION_LOCK === "true") return true;
  if (process.env.MCP_SINGLE_SESSION_LOCK === "false") return false;
  return isProductionRuntime();
}

export function getAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS || "";
  const set = new Set<string>();
  for (const item of raw.split(",")) {
    const trimmed = item.trim().replace(/\/+$/, "");
    if (trimmed) set.add(trimmed);
  }
  return set;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function extractBearerToken(req: Request): string {
  const raw = String(req.headers.authorization || "").trim();
  if (!raw) return "";
  const match = /^Bearer\s+(.+)$/i.exec(raw);
  return match ? match[1].trim() : "";
}

export function getClientIp(req: Request): string {
  return String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 128);
}

export function isDirectLoopbackRequest(req: Request): boolean {
  if (req.headers["x-forwarded-for"] || req.headers["forwarded"] || req.headers["x-real-ip"]) {
    return false;
  }
  const remote = req.socket?.remoteAddress || "";
  return remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
}

const OFFICIAL_CAPACITOR_ORIGINS = new Set<string>([
  "https://scenic-beaker-7nzsc.firebaseapp.com",
  "capacitor://localhost",
  "ionic://localhost",
  "http://localhost",
  "https://localhost",
]);

function isTrustedOriginForRequest(originHeader: string, req: Request): boolean {
  if (!originHeader) return true;
  if (OFFICIAL_CAPACITOR_ORIGINS.has(originHeader)) {
    return true;
  }
  const allowedOrigins = getAllowedOrigins();
  if (allowedOrigins.has(originHeader)) {
    return true;
  }
  let originHost = "";
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return false;
  }
  const forwardedHost = typeof req.headers["x-forwarded-host"] === "string"
    ? req.headers["x-forwarded-host"].split(",")[0].trim().toLowerCase()
    : "";
  const hostHeader = typeof req.headers.host === "string" ? req.headers.host.trim().toLowerCase() : "";
  return Boolean((forwardedHost && originHost === forwardedHost) || (hostHeader && originHost === hostHeader));
}

export function verifyBrowserSameOrigin(req: Request): { ok: boolean; reason?: string } {
  const originHeader = typeof req.headers.origin === "string" ? req.headers.origin.trim().replace(/\/+$/, "") : "";
  const secFetchSite = typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"].trim().toLowerCase() : "";

  if (originHeader) {
    if (isTrustedOriginForRequest(originHeader, req)) {
      return { ok: true };
    }
    return { ok: false, reason: "Origin mismatch" };
  }

  if (secFetchSite === "cross-site") {
    return { ok: false, reason: "Cross-site requests are not allowed" };
  }

  return { ok: true };
}

export function applyCorsHeadersIfAllowlisted(req: Request, res: Response, methods: string, headers: string): void {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim().replace(/\/+$/, "") : "";
  if (!origin) return;
  const allowed = getAllowedOrigins();
  if (allowed.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", methods);
    res.setHeader("Access-Control-Allow-Headers", headers);
  }
}

export function applyBridgeCorsHeaders(req: Request, res: Response, methods: string, headers: string): boolean {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim().replace(/\/+$/, "") : "";
  if (!origin) return true;
  if (!isTrustedOriginForRequest(origin, req)) {
    return false;
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", methods);
  res.setHeader("Access-Control-Allow-Headers", headers);
  return true;
}

// --- Sliding-window in-memory rate limiter ---
interface RateBucket {
  timestamps: number[];
  lastSeen: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(
  namespace: string,
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucketKey = `${namespace}:${key}`;
  const cutoff = now - windowMs;

  if (rateBuckets.size >= MAX_RATE_BUCKETS && !rateBuckets.has(bucketKey)) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.lastSeen < cutoff) {
        rateBuckets.delete(k);
      }
      if (rateBuckets.size < MAX_RATE_BUCKETS * 0.8) break;
    }
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
  }

  let bucket = rateBuckets.get(bucketKey);
  if (!bucket) {
    bucket = { timestamps: [], lastSeen: now };
    rateBuckets.set(bucketKey, bucket);
  }

  while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
    bucket.timestamps.shift();
  }
  bucket.lastSeen = now;

  if (bucket.timestamps.length >= maxRequests) {
    const oldestInWindow = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  return { allowed: true, retryAfterSec: 0 };
}

// --- Ephemeral Server-Issued Game Session Tokens ---
export interface GameSessionRecord {
  sessionId: string;
  issuedAt: number;
  expiresAt: number;
  ip: string;
}

const activeSessions = new Map<string, GameSessionRecord>();

function signSessionPayload(payloadB64: string): string {
  return crypto
    .createHmac("sha256", getGameSessionSecret())
    .update(payloadB64)
    .digest("base64url");
}

function pruneExpiredSessions(now = Date.now()) {
  for (const [sid, rec] of activeSessions.entries()) {
    if (rec.expiresAt <= now) {
      activeSessions.delete(sid);
    }
  }
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldest = activeSessions.keys().next().value;
    if (!oldest) break;
    activeSessions.delete(oldest);
  }
}

export function issueGameSession(req: Request): {
  token: string;
  sessionId: string;
  expiresAt: number;
  pairingRequired: boolean;
} {
  const now = Date.now();
  pruneExpiredSessions(now);

  const sessionId = crypto.randomUUID();
  const expiresAt = now + GAME_SESSION_TTL_MS;
  activeSessions.set(sessionId, {
    sessionId,
    issuedAt: now,
    expiresAt,
    ip: getClientIp(req),
  });

  const payloadB64 = Buffer.from(
    JSON.stringify({ sid: sessionId, iat: now, exp: expiresAt }),
    "utf8"
  ).toString("base64url");
  const sig = signSessionPayload(payloadB64);

  return {
    token: `${payloadB64}.${sig}`,
    sessionId,
    expiresAt,
    pairingRequired: Boolean(getMcpPairingCode() || getMcpAllowedEmail()),
  };
}

export function verifyGameSessionToken(token: string): GameSessionRecord | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expectedSig = signSessionPayload(payloadB64);
  if (!timingSafeEqualStrings(sig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      sid?: string;
      iat?: number;
      exp?: number;
    };
    if (!parsed?.sid || typeof parsed.exp !== "number") return null;
    const now = Date.now();
    if (now > parsed.exp || parsed.exp - now > GAME_SESSION_TTL_MS + 60_000) {
      activeSessions.delete(parsed.sid);
      return null;
    }
    let record = activeSessions.get(parsed.sid);
    if (!record) {
      pruneExpiredSessions(now);
      record = {
        sessionId: parsed.sid,
        issuedAt: typeof parsed.iat === "number" ? parsed.iat : now,
        expiresAt: parsed.exp,
        ip: "recovered",
      };
      activeSessions.set(parsed.sid, record);
    } else if (now > record.expiresAt) {
      activeSessions.delete(parsed.sid);
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

// --- Persistent HttpOnly Bridge Pairing Grant (survives APK restarts & Render cold starts) ---
export const MCP_BRIDGE_GRANT_COOKIE = "infdev_mcp_bridge_grant";
const BRIDGE_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_REVOKED_BRIDGE_GRANTS = 2000;
const revokedBridgeGrantIds = new Set<string>();

function computePairingPolicyFingerprint(): string {
  return crypto
    .createHash("sha256")
    .update(`${getMcpPairingCode()}|${getMcpAllowedEmail()}`)
    .digest("hex")
    .slice(0, 16);
}

function signBridgeGrantPayload(payloadB64: string): string {
  return crypto
    .createHmac("sha256", `${getGameSessionSecret()}:mcp-bridge-grant-v1`)
    .update(payloadB64)
    .digest("base64url");
}

function parseCookieHeader(req: Request, cookieName: string): string {
  const raw = String(req.headers.cookie || "");
  if (!raw) return "";
  const parts = raw.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === cookieName) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return "";
}

export function issueBridgeGrantCookieValue(): { grantId: string; token: string; expiresAt: number; maxAgeSec: number } {
  const now = Date.now();
  const expiresAt = now + BRIDGE_GRANT_TTL_MS;
  const grantId = `bg_${crypto.randomUUID()}`;
  const payload = {
    v: 1,
    gid: grantId,
    pfp: computePairingPolicyFingerprint(),
    iat: now,
    exp: expiresAt,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signBridgeGrantPayload(payloadB64);
  return {
    grantId,
    token: `bg1.${payloadB64}.${sig}`,
    expiresAt,
    maxAgeSec: Math.floor(BRIDGE_GRANT_TTL_MS / 1000),
  };
}

export function verifyBridgeGrantFromRequest(req: Request): { grantId: string; expiresAt: number } | null {
  const token = parseCookieHeader(req, MCP_BRIDGE_GRANT_COOKIE);
  if (!token || !token.startsWith("bg1.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = signBridgeGrantPayload(payloadB64);
  if (!timingSafeEqualStrings(sigB64, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      v?: number;
      gid?: string;
      pfp?: string;
      exp?: number;
    };
    if (
      parsed.v !== 1 ||
      typeof parsed.gid !== "string" ||
      !parsed.gid ||
      typeof parsed.pfp !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    if (revokedBridgeGrantIds.has(parsed.gid)) return null;
    if (!timingSafeEqualStrings(parsed.pfp, computePairingPolicyFingerprint())) return null;
    return { grantId: parsed.gid, expiresAt: parsed.exp };
  } catch {
    return null;
  }
}

export function revokeBridgeGrantFromRequest(req: Request): void {
  const verified = verifyBridgeGrantFromRequest(req);
  if (!verified) return;
  if (revokedBridgeGrantIds.size >= MAX_REVOKED_BRIDGE_GRANTS) {
    const oldest = revokedBridgeGrantIds.keys().next().value;
    if (oldest) revokedBridgeGrantIds.delete(oldest);
  }
  revokedBridgeGrantIds.add(verified.grantId);
}

export function resetGameBridgeSecurityForTests(options: { clearRevokedGrants?: boolean; clearRateLimits?: boolean } = {}): void {
  activeSessions.clear();
  if (options.clearRevokedGrants !== false) {
    revokedBridgeGrantIds.clear();
  }
  if (options.clearRateLimits !== false) {
    rateBuckets.clear();
  }
}

function appendSetCookie(res: Response, cookieLine: string): void {
  const existing = res.getHeader("Set-Cookie");
  if (!existing) {
    res.setHeader("Set-Cookie", cookieLine);
  } else if (Array.isArray(existing)) {
    res.setHeader("Set-Cookie", [...existing.map(String), cookieLine]);
  } else {
    res.setHeader("Set-Cookie", [String(existing), cookieLine]);
  }
}

function isHttpsRequest(req: Request): boolean {
  const fwdProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (fwdProto === "https") return true;
  if (fwdProto === "http") return false;
  return Boolean(req.secure);
}

export function setBridgeGrantCookie(req: Request, res: Response, token: string, maxAgeSec: number): void {
  const https = isHttpsRequest(req);
  const attrs = [
    `${MCP_BRIDGE_GRANT_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/api/mcp-bridge",
    `Max-Age=${Math.max(60, Math.floor(maxAgeSec))}`,
    "HttpOnly",
    ...(https ? ["Secure", "SameSite=None", "Partitioned"] : ["SameSite=Lax"]),
  ];
  appendSetCookie(res, attrs.join("; "));
}

export function clearBridgeGrantCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const attrs = [
    `${MCP_BRIDGE_GRANT_COOKIE}=`,
    "Path=/api/mcp-bridge",
    "Max-Age=0",
    "HttpOnly",
    ...(https ? ["Secure", "SameSite=None", "Partitioned"] : ["SameSite=Lax"]),
  ];
  appendSetCookie(res, attrs.join("; "));
}

export function requireGameSession(req: Request, res: Response): GameSessionRecord | null {
  const token = extractBearerToken(req);
  const session = verifyGameSessionToken(token);
  if (!session) {
    res.status(401).json({
      ok: false,
      error: "Sesión de juego inválida o expirada. Recarga la sesión desde el cliente.",
    });
    return null;
  }
  return session;
}

export interface VerifiedAuth0User {
  sub: string;
  iss: string;
  aud: string | string[];
  scope?: string;
  email?: string;
  clientId?: string;
  payload: Record<string, any>;
}

interface Auth0JwkKey {
  kty: string;
  use?: string;
  kid?: string;
  alg?: string;
  n?: string;
  e?: string;
  x5c?: string[];
}

interface CachedAuth0Jwks {
  domain: string;
  keys: Map<string, crypto.KeyObject | string>;
  expiresAt: number;
}

let cachedAuth0Jwks: CachedAuth0Jwks | null = null;

export function clearAuth0JwksCacheForTests(): void {
  cachedAuth0Jwks = null;
}

function convertJwkToPublicKey(jwk: Auth0JwkKey): crypto.KeyObject | string | null {
  try {
    if (jwk.kty === "RSA" && jwk.n && jwk.e) {
      return crypto.createPublicKey({
        key: {
          kty: "RSA",
          n: jwk.n,
          e: jwk.e,
        },
        format: "jwk",
      });
    }
  } catch {}
  if (Array.isArray(jwk.x5c) && jwk.x5c.length > 0 && typeof jwk.x5c[0] === "string") {
    const rawCert = jwk.x5c[0].replace(/[\r\n\s]/g, "");
    const lines = rawCert.match(/.{1,64}/g);
    if (lines) {
      return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----`;
    }
  }
  return null;
}

async function getAuth0PublicKeys(domain: string, forceRefresh = false): Promise<Map<string, crypto.KeyObject | string>> {
  if (
    !forceRefresh &&
    cachedAuth0Jwks &&
    cachedAuth0Jwks.domain === domain &&
    Date.now() < cachedAuth0Jwks.expiresAt &&
    cachedAuth0Jwks.keys.size > 0
  ) {
    return cachedAuth0Jwks.keys;
  }
  const jwksUrl = `https://${domain}/.well-known/jwks.json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(jwksUrl, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch JWKS from ${jwksUrl}: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { keys?: Auth0JwkKey[] };
    const keyMap = new Map<string, crypto.KeyObject | string>();
    if (Array.isArray(data.keys)) {
      for (const jwk of data.keys) {
        if (!jwk.kid) continue;
        const key = convertJwkToPublicKey(jwk);
        if (key) {
          keyMap.set(jwk.kid, key);
        }
      }
    }
    const cc = res.headers.get("cache-control") || "";
    const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
    const maxAgeSec = maxAgeMatch ? Math.max(300, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
    cachedAuth0Jwks = {
      domain,
      keys: keyMap,
      expiresAt: Date.now() + maxAgeSec * 1000,
    };
    return keyMap;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyAuth0JwtToken(
  token: string,
  expectedFallbackAudience?: string
): Promise<VerifiedAuth0User | null> {
  const domain = getAuth0Domain();
  if (!domain || !token || typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
      alg?: string;
      kid?: string;
      typ?: string;
    };
    if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid.trim()) return null;

    let keyMap = await getAuth0PublicKeys(domain);
    let key = keyMap.get(header.kid);
    if (!key) {
      keyMap = await getAuth0PublicKeys(domain, true);
      key = keyMap.get(header.kid);
      if (!key) return null;
    }

    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, "base64url");
    if (!verifier.verify(key, signature)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Record<string, any>;
    // Never accept tokens minted by self-hosted INFDEV OAuth
    if (payload.token_provider === "infdev_self_oauth") {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const CLOCK_SKEW_SEC = 60;

    if (typeof payload.sub !== "string" || !payload.sub.trim()) {
      return null;
    }
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp + CLOCK_SKEW_SEC <= nowSec) {
      return null;
    }
    if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_SEC > nowSec) {
      return null;
    }
    if (typeof payload.iat === "number" && payload.iat - CLOCK_SKEW_SEC > nowSec + 300) {
      return null;
    }

    const expectedIssSlash = `https://${domain}/`;
    const expectedIssNoSlash = `https://${domain}`;
    if (payload.iss !== expectedIssSlash && payload.iss !== expectedIssNoSlash) {
      return null;
    }

    const configuredAudience = getAuth0Audience();
    const requiredAudience = configuredAudience || expectedFallbackAudience;
    if (!requiredAudience) {
      return null;
    }
    const aud = payload.aud;
    const matchesAudience = Array.isArray(aud)
      ? aud.includes(requiredAudience)
      : aud === requiredAudience;
    if (!matchesAudience) {
      return null;
    }

    const allowedEmail = getMcpAllowedEmail();
    if (allowedEmail) {
      const tokenEmail = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
      if (!tokenEmail || tokenEmail !== allowedEmail) {
        return null;
      }
    }

    return {
      sub: String(payload.sub || ""),
      iss: String(payload.iss || ""),
      aud: payload.aud,
      scope: typeof payload.scope === "string" ? payload.scope : undefined,
      email: typeof payload.email === "string" ? payload.email.toLowerCase() : undefined,
      clientId: typeof payload.azp === "string" ? payload.azp : (typeof payload.client_id === "string" ? payload.client_id : undefined),
      payload,
    };
  } catch {
    return null;
  }
}

export function getOAuthProtectedResourceMetadata(req: Request): Record<string, any> {
  const cfg = resolveMcpOAuthConfig();
  const domain = getAuth0Domain();
  const rawAudience = getAuth0Audience();
  const baseUrl = getPublicBaseUrl(req);
  const selfResourceUri = `${baseUrl}/mcp`;

  let resourceUri = selfResourceUri;
  let authServers: string[] = [];

  if (cfg.mode === "self") {
    resourceUri = selfResourceUri;
    authServers = [baseUrl];
  } else if (cfg.mode === "auth0" && domain) {
    resourceUri = rawAudience || selfResourceUri;
    authServers = [`https://${domain}/`];
  } else if (cfg.mode === "dual" && domain) {
    resourceUri = selfResourceUri;
    authServers = [baseUrl, `https://${domain}/`];
  }

  return {
    resource: resourceUri,
    authorization_servers: authServers,
    scopes_supported: ["mcp:read", "mcp:write", "mcp:external", "mcp:admin", "game:command"],
    bearer_methods_supported: ["header"],
    resource_documentation: `${baseUrl}/mcp`,
    resource_name: "INFDEV MCP Server",
    supported_encodings: ["application/json", "text/event-stream"],
  };
}

const ALL_MCP_SCOPES: ToolScope[] = [
  "mcp:read",
  "mcp:write",
  "mcp:external",
  "mcp:admin",
  "game:command",
];

function parseAuth0Scopes(scopeStr?: string, permissions?: unknown): Set<ToolScope> {
  const rawTokens: string[] = [];
  if (typeof scopeStr === "string" && scopeStr.trim()) {
    rawTokens.push(...scopeStr.trim().split(/\s+/));
  }
  if (Array.isArray(permissions)) {
    for (const p of permissions) {
      if (typeof p === "string" && p.trim()) {
        rawTokens.push(p.trim());
      }
    }
  }

  if (rawTokens.length === 0) {
    return new Set<ToolScope>(["mcp:read", "mcp:write", "mcp:external", "game:command"]);
  }

  const allowed = new Set<ToolScope>();
  for (const s of rawTokens) {
    if ((ALL_MCP_SCOPES as string[]).includes(s)) {
      allowed.add(s as ToolScope);
    }
  }
  return allowed.size > 0 ? allowed : new Set<ToolScope>(["mcp:read"]);
}

export async function resolveMcpAuthContext(req: Request): Promise<McpAuthContext | null> {
  const cfg = resolveMcpOAuthConfig();
  if (cfg.mode === "unconfigured" || cfg.mode === "invalid") {
    return null;
  }

  const configuredToken = getMcpAuthToken();
  const provided = extractBearerToken(req);
  if (!provided) {
    return null;
  }

  if (cfg.staticBearerEnabled && configuredToken && timingSafeEqualStrings(provided, configuredToken)) {
    return {
      authenticated: true,
      authMethod: "bearer_token",
      subject: "token_owner",
      scopes: new Set<ToolScope>(ALL_MCP_SCOPES),
    };
  }

  const baseUrl = getPublicBaseUrl(req);

  if (cfg.selfOAuthEnabled) {
    const selfUser = verifySelfOAuthAccessToken(provided, {
      expectedIssuer: baseUrl,
      expectedAudience: `${baseUrl}/mcp`,
    });
    if (selfUser) {
      return {
        authenticated: true,
        authMethod: "oauth_jwt",
        subject: selfUser.sub,
        clientId: selfUser.clientId,
        scopes: selfUser.scopes,
      };
    }
  }

  if (cfg.auth0Enabled) {
    const verifiedUser = await verifyAuth0JwtToken(provided, `${baseUrl}/mcp`);
    if (verifiedUser) {
      (req as any).auth0User = verifiedUser;
      return {
        authenticated: true,
        authMethod: "auth0_jwt",
        subject: verifiedUser.sub || verifiedUser.email || "auth0_user",
        email: verifiedUser.email,
        clientId: verifiedUser.clientId,
        scopes: parseAuth0Scopes(verifiedUser.scope, verifiedUser.payload?.permissions),
      };
    }
  }

  return null;
}

export async function requireMcpAuth(
  req: Request,
  res: Response,
  options: { jsonRpcId?: string | number | null; isPost?: boolean } = {}
): Promise<boolean> {
  const cfg = resolveMcpOAuthConfig();
  const ip = getClientIp(req);

  // If no auth mechanism is configured or MCP_OAUTH_PROVIDER is invalid, fail closed
  if (cfg.mode === "unconfigured" || cfg.mode === "invalid") {
    const errMsg = cfg.error || "MCP authentication is not configured on the server.";
    if (options.isPost) {
      res.status(503).json({
        jsonrpc: "2.0",
        id: options.jsonRpcId ?? null,
        error: {
          code: -32001,
          message: errMsg,
        },
      });
    } else {
      res.status(503).json({
        ok: false,
        error: errMsg,
      });
    }
    return false;
  }

  const authCtx = await resolveMcpAuthContext(req);
  if (authCtx) {
    (req as any).mcpAuthContext = authCtx;
    return true;
  }

  // Failed authentication
  const rl = checkRateLimit("mcp-auth-fail", ip, 30, 60_000);
  mcpAudit.recordAudit({
    sessionId: String(req.headers["mcp-session-id"] || "unauthenticated"),
    subject: ip,
    authMethod: "none",
    eventType: rl.allowed ? "auth_failed" : "rate_limited",
    target: req.path,
    ok: false,
    detail: rl.allowed ? "Invalid or missing MCP Bearer credential" : "Auth failure rate limit exceeded",
  });

  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    res.status(429).json({ ok: false, error: "Too many failed authentication attempts." });
    return false;
  }

  const baseUrl = getPublicBaseUrl(req);
  const resourceMetadataUrl = `${baseUrl}/.well-known/oauth-protected-resource`;
  const authChallenge = cfg.oauthConfigured
    ? `Bearer realm="INFDEV-MCP", error="invalid_token", error_description="Valid Bearer token or OAuth 2.0 JWT required", resource_metadata="${resourceMetadataUrl}"`
    : `Bearer realm="INFDEV-MCP", error="invalid_token", error_description="Valid Bearer MCP_AUTH_TOKEN required"`;
  res.setHeader("WWW-Authenticate", authChallenge);
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID");

  if (options.isPost) {
    res.status(401).json({
      jsonrpc: "2.0",
      id: options.jsonRpcId ?? null,
      error: {
        code: -32001,
        message: "Unauthorized: valid Bearer token or OAuth 2.0 JWT required.",
      },
    });
  } else {
    res.status(401).json({
      ok: false,
      error: "Unauthorized: valid Bearer token or OAuth 2.0 JWT required.",
      ...(cfg.oauthConfigured ? { resource_metadata: resourceMetadataUrl } : {}),
    });
  }
  return false;
}

export async function isAuthorizedInternalOrMcpCaller(req: Request): Promise<boolean> {
  if (resolveMcpOAuthConfig().mode === "invalid") return false;
  const ctx = await resolveMcpAuthContext(req);
  if (ctx) return true;
  if (!getMcpAuthToken() && !isProductionRuntime() && isDirectLoopbackRequest(req)) {
    return true;
  }
  return false;
}

// --- Optional Firebase ID Token cryptographic verification (using Google public x509 certs) ---
let cachedFirebaseProjectId: string | null = null;
function getFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  if (cachedFirebaseProjectId !== null) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.join(ROOT_DIR, "firebase-applet-config.json");
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      if (typeof cfg?.projectId === "string" && cfg.projectId.trim()) {
        cachedFirebaseProjectId = cfg.projectId.trim();
        return cachedFirebaseProjectId;
      }
    }
  } catch {}
  cachedFirebaseProjectId = "";
  return "";
}

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
      { signal: controller.signal }
    );
    if (!res.ok) {
      throw new Error(`Cert fetch failed with HTTP ${res.status}`);
    }
    const json = (await res.json()) as Record<string, string>;
    const cc = res.headers.get("cache-control") || "";
    const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
    const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
    cachedCerts = json;
    cachedCertsExpiresAt = Date.now() + maxAgeSec * 1000;
    return cachedCerts;
  } finally {
    clearTimeout(timer);
  }
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!idToken || typeof idToken !== "string") return null;
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const segments = idToken.split(".");
  if (segments.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = segments;

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== "RS256" || !header.kid) return null;

    const certs = await getFirebasePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, "base64url");
    if (!verifier.verify(pem, signature)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!payload.sub || typeof payload.sub !== "string" || payload.sub.length > 128) return null;
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === "string" ? payload.email.toLowerCase() : null,
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}
