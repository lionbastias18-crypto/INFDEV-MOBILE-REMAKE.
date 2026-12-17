import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";
import { McpClientManager, type EventSourceLike } from "../services/mcpClientManager";
import {
  consumeBridgeSseTicket,
  createBridgePairingSession,
  getBridgeStatus,
  getBridgeTelemetry,
  registerGameBridgeClient,
  resetGameBridgeStateForTests,
  submitGameBridgeResult,
  unpairGameBridgeClient,
  updateBridgeWorldMeta,
} from "../services/mcpBridge";
import { resetSelfOAuthStateForTests } from "../services/mcp/oauthProvider";
import {
  getPublicMcpDiscoverySummary,
  handleMcpJsonRpc,
  resetAndBootstrapMcpForTests,
} from "../services/mcp/protocolServer";
import { mcpSessions } from "../services/mcp/sessionManager";
import type { McpAuthContext } from "../services/mcp/types";
import {
  applyBridgeCorsHeaders,
  checkRateLimit,
  clearAuth0JwksCacheForTests,
  clearBridgeGrantCookie,
  extractBearerToken,
  getClientIp,
  getMcpAllowedEmail,
  getMcpPairingCode,
  isAuthorizedInternalOrMcpCaller,
  issueBridgeGrantCookieValue,
  issueGameSession,
  MCP_BRIDGE_GRANT_COOKIE,
  requireGameSession,
  requireMcpAuth,
  resetGameBridgeSecurityForTests,
  resolveMcpOAuthConfig,
  revokeBridgeGrantFromRequest,
  setBridgeGrantCookie,
  timingSafeEqualStrings,
  verifyBrowserSameOrigin,
  verifyBridgeGrantFromRequest,
  verifyFirebaseIdToken,
  verifyGameSessionToken,
} from "../services/serverSecurity";
import {
  clearRuntimePairingCode,
  getRuntimePairingCode,
  getSessionDiagnostics,
  resetClientSessionCache,
  setServerOriginOverrideForTests,
} from "../services/sessionClient";

interface StoredCookie {
  name: string;
  value: string;
  path: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string;
  partitioned: boolean;
  maxAge?: number;
}

class TestCookieJar {
  public cookies = new Map<string, StoredCookie>();

  public ingestResponse(res: Response): void {
    const rawList: string[] =
      typeof (res.headers as any).getSetCookie === "function"
        ? (res.headers as any).getSetCookie()
        : res.headers.get("set-cookie")
          ? [res.headers.get("set-cookie")!]
          : [];

    for (const line of rawList) {
      const parts = line.split(";").map((p) => p.trim());
      if (!parts[0]) continue;
      const eq = parts[0].indexOf("=");
      if (eq === -1) continue;
      const name = parts[0].slice(0, eq).trim();
      const rawValue = parts[0].slice(eq + 1).trim();
      let value = rawValue;
      try {
        value = decodeURIComponent(rawValue);
      } catch {}

      let cookiePath = "/";
      let httpOnly = false;
      let secure = false;
      let sameSite = "";
      let partitioned = false;
      let maxAge: number | undefined;

      for (const attr of parts.slice(1)) {
        const lower = attr.toLowerCase();
        if (lower === "httponly") httpOnly = true;
        else if (lower === "secure") secure = true;
        else if (lower === "partitioned") partitioned = true;
        else if (lower.startsWith("path=")) cookiePath = attr.slice(5).trim() || "/";
        else if (lower.startsWith("samesite=")) sameSite = attr.slice(9).trim();
        else if (lower.startsWith("max-age=")) {
          const parsed = Number(attr.slice(8).trim());
          if (Number.isFinite(parsed)) maxAge = parsed;
        }
      }

      if (maxAge === 0 || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, {
          name,
          value,
          path: cookiePath,
          httpOnly,
          secure,
          sameSite,
          partitioned,
          maxAge,
        });
      }
    }
  }

  public getCookieHeader(targetUrl: string): string {
    let pathname = "/";
    try {
      pathname = new URL(targetUrl).pathname;
    } catch {}
    const pairs: string[] = [];
    for (const c of this.cookies.values()) {
      if (pathname.startsWith(c.path)) {
        pairs.push(`${c.name}=${encodeURIComponent(c.value)}`);
      }
    }
    return pairs.join("; ");
  }

  public clear(): void {
    this.cookies.clear();
  }
}

function createCookieFetch(
  jar: TestCookieJar,
  options: {
    origin?: string;
    secFetchSite?: string;
    forwardedProto?: string;
    onRequest?: (url: string, init?: RequestInit) => void;
  } = {}
): typeof fetch {
  return async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const urlStr = typeof input === "string" ? input : input.toString();
    options.onRequest?.(urlStr, init);

    const headers = new Headers(init.headers || {});
    if (options.origin && !headers.has("origin")) {
      headers.set("Origin", options.origin);
    }
    if (options.secFetchSite && !headers.has("sec-fetch-site")) {
      headers.set("Sec-Fetch-Site", options.secFetchSite);
    }
    if (options.forwardedProto && !headers.has("x-forwarded-proto")) {
      headers.set("X-Forwarded-Proto", options.forwardedProto);
    }
    if (init.credentials !== "omit") {
      const cookieHeader = jar.getCookieHeader(urlStr);
      if (cookieHeader) {
        headers.set("Cookie", cookieHeader);
      }
    }

    const res = await fetch(urlStr, { ...init, headers });
    jar.ingestResponse(res);
    return res;
  };
}

class NodeSseEventSource implements EventSourceLike {
  public readyState = 0; // 0 CONNECTING, 1 OPEN, 2 CLOSED
  public onerror: ((ev: any) => any) | null = null;
  private listeners = new Map<string, Set<(ev: any) => void>>();
  private abortController = new AbortController();

  constructor(url: string, fetchImpl: typeof fetch) {
    void this.connect(url, fetchImpl);
  }

  private async connect(url: string, fetchImpl: typeof fetch) {
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "text/event-stream" },
        signal: this.abortController.signal,
      });

      if (!res.ok || !res.body) {
        this.readyState = 2;
        this.onerror?.(new Error(`SSE HTTP ${res.status}`));
        return;
      }

      this.readyState = 1;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let splitIdx = buffer.indexOf("\n\n");
        while (splitIdx !== -1) {
          const block = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          this.dispatchBlock(block);
          splitIdx = buffer.indexOf("\n\n");
        }
      }

      if (this.readyState !== 2) {
        this.readyState = 2;
        this.onerror?.(new Error("SSE stream ended"));
      }
    } catch (err) {
      if (this.readyState !== 2 && !this.abortController.signal.aborted) {
        this.readyState = 2;
        this.onerror?.(err);
      }
    }
  }

  private dispatchBlock(block: string) {
    let eventName = "message";
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (!rawLine || rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith("data:")) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const data = dataLines.join("\n");
    const cbs = this.listeners.get(eventName);
    if (!cbs) return;
    for (const cb of [...cbs]) {
      cb({ type: eventName, data });
    }
  }

  public addEventListener(type: string, listener: (ev: any) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(type: string, listener: (ev: any) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public close(): void {
    this.readyState = 2;
    this.abortController.abort();
  }
}

function buildBridgeIntegrationApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  app.use(["/healthz", "/api"], (req, res, next) => {
    const corsOk = applyBridgeCorsHeaders(
      req,
      res,
      "GET, POST, OPTIONS",
      "Content-Type, Authorization, X-Firebase-Id-Token"
    );
    if (req.method === "OPTIONS") {
      if (!corsOk) return res.status(403).json({ ok: false, error: "Forbidden CORS origin" });
      return res.status(204).end();
    }
    return next();
  });

  app.get("/healthz", (_req, res) => {
    const summary = getPublicMcpDiscoverySummary();
    const oauthCfg = resolveMcpOAuthConfig();
    return res.status(200).json({
      ok: oauthCfg.mode !== "invalid",
      status: oauthCfg.mode === "invalid" ? "misconfigured" : "healthy",
      uptimeSec: Math.round(process.uptime()),
      toolsCount: summary.toolsCount,
      oauthConfigured: oauthCfg.oauthConfigured,
      oauthMode: oauthCfg.mode,
    });
  });

  app.post("/api/game-session", (req, res) => {
    const originCheck = verifyBrowserSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ ok: false, error: originCheck.reason || "Forbidden origin" });
    }
    const issued = issueGameSession(req);
    return res.json({
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      pairingRequired: issued.pairingRequired,
    });
  });

  app.get("/api/mcp-bridge/status", async (req, res) => {
    const isMcpOrLoopback = await isAuthorizedInternalOrMcpCaller(req);
    const bearer = extractBearerToken(req);
    const hasGameSession = Boolean(bearer && verifyGameSessionToken(bearer));
    if (!isMcpOrLoopback && !hasGameSession) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
    const grant = verifyBridgeGrantFromRequest(req);
    const pairingRequired = Boolean(getMcpPairingCode() || getMcpAllowedEmail());
    return res.json({
      ...getBridgeStatus(),
      pairingRequired,
      pairingGrantValid: Boolean(grant),
      pairingGrantExpiresAt: grant?.expiresAt ?? null,
    });
  });

  app.post("/api/mcp-bridge/pair", async (req, res) => {
    const originCheck = verifyBrowserSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ ok: false, error: originCheck.reason || "Forbidden origin" });
    }
    const session = requireGameSession(req, res);
    if (!session) return;

    const ip = getClientIp(req);
    const rl = checkRateLimit("mcp-pair", `${ip}:${session.sessionId}`, 50, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ ok: false, error: "Too many bridge pairing requests" });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const pairingCode = typeof body.pairingCode === "string" ? body.pairingCode.trim() : "";
    const resumeToken = typeof body.resumeToken === "string" ? body.resumeToken.trim() : undefined;

    const requiredPairingCode = getMcpPairingCode();
    const allowedEmail = getMcpAllowedEmail();
    const existingGrant = verifyBridgeGrantFromRequest(req);
    let pairingOverride = false;
    let pairingMethod: "open" | "pairing_code" | "firebase_email" | "persistent_grant" = "open";

    if (requiredPairingCode || allowedEmail) {
      let authorized = false;

      if (requiredPairingCode && pairingCode && timingSafeEqualStrings(pairingCode, requiredPairingCode)) {
        authorized = true;
        pairingOverride = true;
        pairingMethod = "pairing_code";
      }

      if (!authorized && allowedEmail) {
        const firebaseToken = String(req.headers["x-firebase-id-token"] || body.firebaseIdToken || "").trim();
        const verified = await verifyFirebaseIdToken(firebaseToken);
        if (verified && verified.emailVerified && verified.email === allowedEmail) {
          authorized = true;
          pairingOverride = true;
          pairingMethod = "firebase_email";
        }
      }

      if (!authorized && existingGrant) {
        authorized = true;
        pairingOverride = true;
        pairingMethod = "persistent_grant";
      }

      if (!authorized) {
        clearBridgeGrantCookie(req, res);
        return res.status(403).json({
          ok: false,
          pairingRequired: true,
          authRequired: true,
          error: pairingCode
            ? "Código de emparejamiento MCP incorrecto o no autorizado."
            : "Pairing authorization required",
        });
      }
    } else if (existingGrant) {
      pairingMethod = "persistent_grant";
    }

    const issuedNewGrant = existingGrant ? null : issueBridgeGrantCookieValue();
    const activeGrant = existingGrant || issuedNewGrant!;
    const paired = createBridgePairingSession({
      gameSessionId: session.sessionId,
      resumeToken,
      deviceGrantId: activeGrant.grantId,
      overrideLock: pairingOverride,
      worldMeta: {
        worldId: typeof body.worldId === "string" ? body.worldId : null,
        worldName: typeof body.worldName === "string" ? body.worldName : null,
        dimension: typeof body.dimension === "string" ? body.dimension : null,
        gameMode: typeof body.gameMode === "string" ? body.gameMode : null,
        isPlaying: body.isPlaying === true || Boolean(body.worldId),
      },
    });

    if (!paired.ok) {
      return res.status(paired.status || 409).json({ ok: false, error: paired.error || "Pairing rejected" });
    }

    if (!existingGrant || pairingMethod === "pairing_code" || pairingMethod === "firebase_email") {
      const freshGrant = issuedNewGrant ?? issueBridgeGrantCookieValue();
      setBridgeGrantCookie(req, res, freshGrant.token, freshGrant.maxAgeSec);
    }

    return res.json({
      ok: true,
      clientId: paired.clientId,
      sseTicket: paired.sseTicket,
      bridgeToken: paired.bridgeToken,
      resumeToken: paired.resumeToken,
      expiresInMs: paired.expiresInMs,
      pairingMethod,
      pairingPersistent: true,
    });
  });

  app.get("/api/mcp-bridge/events", (req, res) => {
    const clientId = typeof req.query.clientId === "string" ? req.query.clientId.trim() : "";
    const ticket = typeof req.query.ticket === "string" ? req.query.ticket.trim() : "";
    if (!clientId || !ticket) {
      return res.status(401).json({ ok: false, error: "Missing bridge clientId or SSE ticket" });
    }
    const paired = consumeBridgeSseTicket(clientId, ticket);
    if (!paired) {
      return res.status(401).json({ ok: false, error: "Invalid or expired SSE ticket" });
    }
    const cleanup = registerGameBridgeClient(paired.clientId, res, {
      bridgeToken: paired.bridgeToken,
      resumeToken: paired.resumeToken,
      gameSessionId: paired.gameSessionId,
      deviceGrantId: paired.deviceGrantId,
      worldMeta: paired.worldMeta,
    });
    req.on("close", cleanup);
  });

  app.post("/api/mcp-bridge/meta", (req, res) => {
    const bridgeToken = extractBearerToken(req);
    const { clientId, ...meta } = req.body || {};
    if (!bridgeToken || !clientId) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
    const updated = updateBridgeWorldMeta(clientId, bridgeToken, meta);
    return res.status(updated ? 200 : 404).json({ ok: updated });
  });

  app.post("/api/mcp-bridge/result", (req, res) => {
    const bridgeToken = extractBearerToken(req);
    if (!bridgeToken) return res.status(401).json({ ok: false, error: "Unauthorized" });
    const { requestId, clientId, ok, data, error } = req.body || {};
    const outcome = submitGameBridgeResult(requestId, clientId, bridgeToken, {
      ok: Boolean(ok),
      data,
      error,
    });
    if (!outcome.accepted) {
      return res.status(outcome.reason === "unauthorized" ? 401 : 404).json({ accepted: false });
    }
    return res.status(200).json({ accepted: true });
  });

  app.post("/api/mcp-bridge/unpair", (req, res) => {
    const bearer = extractBearerToken(req);
    const clientId = typeof req.body?.clientId === "string" ? req.body.clientId.trim() : "";
    if (req.body?.clearGrantOnly === true) {
      const originCheck = verifyBrowserSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ ok: false });
      const session = requireGameSession(req, res);
      if (!session) return;
      revokeBridgeGrantFromRequest(req);
      clearBridgeGrantCookie(req, res);
      return res.status(200).json({ ok: true, grantCleared: true });
    }
    if (!bearer || !clientId) return res.status(401).json({ ok: false, error: "Unauthorized" });
    const unpaired = unpairGameBridgeClient(clientId, bearer);
    if (unpaired) {
      revokeBridgeGrantFromRequest(req);
      clearBridgeGrantCookie(req, res);
    }
    return res.status(unpaired ? 200 : 404).json({ ok: unpaired });
  });

  app.get("/api/mcp-bridge/telemetry", async (req, res) => {
    const isMcpOrLoopback = await isAuthorizedInternalOrMcpCaller(req);
    const bearer = extractBearerToken(req);
    const hasGameSession = Boolean(bearer && verifyGameSessionToken(bearer));
    if (!isMcpOrLoopback && !hasGameSession) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
    return res.json({
      ...getBridgeTelemetry(),
      toolsCount: getPublicMcpDiscoverySummary().toolsCount,
      oauthMode: resolveMcpOAuthConfig().mode,
    });
  });

  app.post("/mcp", async (req, res) => {
    if (!(await requireMcpAuth(req, res, { isPost: true, jsonRpcId: req.body?.id ?? null }))) return;
    const authCtx = (req as any).mcpAuthContext as McpAuthContext;
    const headerSid = typeof req.headers["mcp-session-id"] === "string" ? req.headers["mcp-session-id"].trim() : "";
    if (headerSid && req.body?.method !== "initialize") {
      const owned = mcpSessions.getOwnedSession(headerSid, authCtx);
      if (owned.forbidden) return res.status(403).json({ error: "Forbidden session" });
      if (!owned.session) return res.status(404).json({ error: "Session not found" });
    }
    const outcome = await handleMcpJsonRpc(req.body, {
      sessionId: headerSid || undefined,
      transport: "streamable-http",
      auth: authCtx,
    });
    if (outcome.sessionId) res.setHeader("Mcp-Session-Id", outcome.sessionId);
    if (outcome.protocolVersion) res.setHeader("MCP-Protocol-Version", outcome.protocolVersion);
    if (!outcome.response) return res.status(202).end();
    return res.json(outcome.response);
  });

  return app;
}

async function startTestServer() {
  const app = buildBridgeIntegrationApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return { server, base: `http://127.0.0.1:${addr.port}` };
}

describe("INFDEV Mobile APK <-> Render MCP Bridge Client Connection Suite", () => {
  const activeManagers: McpClientManager[] = [];

  beforeEach(() => {
    resetAndBootstrapMcpForTests();
    resetSelfOAuthStateForTests();
    clearAuth0JwksCacheForTests();
    resetGameBridgeStateForTests();
    resetGameBridgeSecurityForTests();
    resetClientSessionCache();
    clearRuntimePairingCode();
    setServerOriginOverrideForTests(null);
  });

  afterEach(() => {
    while (activeManagers.length > 0) {
      activeManagers.pop()?.stop();
    }
    resetGameBridgeStateForTests();
    resetGameBridgeSecurityForTests();
    resetClientSessionCache();
    clearRuntimePairingCode();
    setServerOriginOverrideForTests(null);
    delete process.env.MCP_OAUTH_PROVIDER;
    delete process.env.MCP_AUTH_TOKEN;
    delete process.env.MCP_PAIRING_CODE;
    delete process.env.MCP_OAUTH_SECRET;
    delete process.env.MCP_SINGLE_SESSION_LOCK;
    resetSelfOAuthStateForTests();
  });

  function createManagedClient(
    cookieFetch: typeof fetch,
    overrides: Partial<{
      isOnline: () => boolean;
      isHidden: () => boolean;
      baseReconnectMs: number;
      maxReconnectMs: number;
      heartbeatTimeoutMs: number;
    }> = {}
  ): McpClientManager {
    const mgr = new McpClientManager({
      fetchImpl: cookieFetch,
      createEventSource: (url) => new NodeSseEventSource(url, cookieFetch),
      baseReconnectMs: overrides.baseReconnectMs ?? 60,
      maxReconnectMs: overrides.maxReconnectMs ?? 200,
      heartbeatTimeoutMs: overrides.heartbeatTimeoutMs ?? 30_000,
      isOnline: overrides.isOnline ?? (() => true),
      isHidden: overrides.isHidden ?? (() => false),
    });
    activeManagers.push(mgr);
    return mgr;
  }

  it("1. Completes first connection on open server, sees 114 tools and self OAuth, and tracks states", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_1";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_01";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      const states: string[] = [];
      const mgr = createManagedClient(cFetch);
      mgr.subscribe((snap) => {
        if (states[states.length - 1] !== snap.state) states.push(snap.state);
      });

      const healthRes = await cFetch(`${base}/healthz`);
      const healthJson = await healthRes.json();
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.toolsCount, 114);
      assert.equal(healthJson.oauthMode, "self");

      mgr.start();
      const snap = await mgr.connect();
      assert.equal(snap.state, "Connected");
      assert.equal(snap.paired, true);
      assert.ok(snap.clientId?.startsWith("bridge_"));
      assert.ok(states.includes("Connecting"));
      assert.equal(states[states.length - 1], "Connected");
      assert.equal(getSessionDiagnostics().runtimePairingCode, "");
    } finally {
      server.close();
    }
  });

  it("2. Enforces MCP_PAIRING_CODE, rejects invalid codes cleanly, and clears in-memory code after submit", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_2";
    process.env.MCP_PAIRING_CODE = "PAIR-INFDEV-2026";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_02";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      const mgr = createManagedClient(cFetch);
      mgr.start();
      const unauthSnap = await mgr.connect();
      assert.equal(unauthSnap.state, "Authentication Required");
      assert.equal(unauthSnap.pairingRequired, true);
      assert.equal(unauthSnap.paired, false);

      const badSnap = await mgr.pairWithCode("WRONG-CODE-999");
      assert.equal(badSnap.state, "Authentication Required");
      assert.equal(badSnap.paired, false);
      assert.equal(getRuntimePairingCode(), "");

      const goodSnap = await mgr.pairWithCode("PAIR-INFDEV-2026");
      assert.equal(goodSnap.state, "Connected");
      assert.equal(goodSnap.paired, true);
      assert.equal(goodSnap.pairingRequired, false);
      assert.equal(goodSnap.pairingMethod, "pairing_code");
      assert.equal(getRuntimePairingCode(), "");
      assert.equal(getSessionDiagnostics().pairingCodeConfigured, false);

      const grantCookie = jar.cookies.get(MCP_BRIDGE_GRANT_COOKIE);
      assert.ok(grantCookie);
      assert.equal(grantCookie.httpOnly, true);
      assert.equal(grantCookie.secure, true);
      assert.equal(grantCookie.sameSite, "None");
      assert.equal(grantCookie.partitioned, true);
      assert.equal(grantCookie.path, "/api/mcp-bridge");

      const statusRes = await cFetch(`${base}/api/mcp-bridge/status`, {
        headers: { Authorization: `Bearer ${await (await cFetch(`${base}/api/game-session`, { method: "POST" })).json().then((d) => d.token)}` },
      });
      const statusJson = await statusRes.json();
      assert.equal(statusJson.connected, true);
      assert.equal(statusJson.pairingRequired, true);
      assert.equal(statusJson.pairingGrantValid, true);
    } finally {
      server.close();
    }
  });

  it("3. Allows Capacitor APK cross-site CORS with credentials and blocks untrusted third-party origins", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_3";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_03";

    const { server, base } = await startTestServer();
    try {
      const apkPreflight = await fetch(`${base}/api/mcp-bridge/pair`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
          "Access-Control-Request-Method": "POST",
        },
      });
      assert.equal(apkPreflight.status, 204);
      assert.equal(
        apkPreflight.headers.get("access-control-allow-origin"),
        "https://scenic-beaker-7nzsc.firebaseapp.com"
      );
      assert.equal(apkPreflight.headers.get("access-control-allow-credentials"), "true");

      const evilPreflight = await fetch(`${base}/api/mcp-bridge/pair`, {
        method: "OPTIONS",
        headers: { Origin: "https://evil-attacker.example" },
      });
      assert.equal(evilPreflight.status, 403);

      const evilSession = await fetch(`${base}/api/game-session`, {
        method: "POST",
        headers: { Origin: "https://evil-attacker.example", "Sec-Fetch-Site": "cross-site" },
      });
      assert.equal(evilSession.status, 403);
    } finally {
      server.close();
    }
  });

  it("4. Survives APK restart and Render server restart via HttpOnly grant cookie without re-entering pairing code", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_4";
    process.env.MCP_PAIRING_CODE = "PAIR-PERSIST-42";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_04";
    process.env.MCP_SINGLE_SESSION_LOCK = "true";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      // Step A: Pair first APK session
      const client1 = createManagedClient(cFetch);
      const paired1 = await client1.pairWithCode("PAIR-PERSIST-42");
      assert.equal(paired1.state, "Connected");

      // Step B: Simulate rapid APK reopen while old SSE socket hasn't dropped yet (single-session lock active)
      resetClientSessionCache();
      clearRuntimePairingCode();
      const clientQuickReopen = createManagedClient(cFetch);
      clientQuickReopen.start();
      const reopenSnap = await clientQuickReopen.connect();
      assert.equal(reopenSnap.state, "Connected");
      assert.equal(reopenSnap.pairingMethod, "persistent_grant");
      assert.notEqual(reopenSnap.clientId, paired1.clientId);
      client1.stop();
      clientQuickReopen.stop();

      // Step C: Simulate full APK close + Render server cold restart (wiping server RAM session cache + bridge)
      resetClientSessionCache();
      clearRuntimePairingCode();
      resetGameBridgeStateForTests();
      resetGameBridgeSecurityForTests({ clearRevokedGrants: false });

      const clientAfterRestart = createManagedClient(cFetch);
      clientAfterRestart.start();
      const recovered = await clientAfterRestart.connect();
      assert.equal(recovered.state, "Connected");
      assert.equal(recovered.paired, true);
      assert.equal(recovered.pairingMethod, "persistent_grant");

      // Step D: Rotating MCP_PAIRING_CODE invalidates old persistent grants (policy fingerprint binding)
      process.env.MCP_PAIRING_CODE = "PAIR-ROTATED-99";
      clientAfterRestart.stop();
      resetClientSessionCache();
      resetGameBridgeStateForTests();
      const clientAfterRotation = createManagedClient(cFetch);
      clientAfterRotation.start();
      const invalidatedSnap = await clientAfterRotation.connect();
      assert.equal(invalidatedSnap.state, "Authentication Required");
    } finally {
      server.close();
    }
  });

  it("5. Deduplicates concurrent connects, handles offline Disconnected, and auto-recovers after SSE drop", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_5";
    process.env.MCP_PAIRING_CODE = "PAIR-RECOVER-55";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_05";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      let pairCalls = 0;
      let onlineFlag = true;
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
        onRequest: (url) => {
          if (url.includes("/api/mcp-bridge/pair")) pairCalls++;
        },
      });

      const observedStates: string[] = [];
      const mgr = createManagedClient(cFetch, {
        isOnline: () => onlineFlag,
        baseReconnectMs: 40,
        maxReconnectMs: 120,
      });
      mgr.subscribe((snap) => {
        if (observedStates[observedStates.length - 1] !== snap.state) {
          observedStates.push(snap.state);
        }
      });

      const firstPair = await mgr.pairWithCode("PAIR-RECOVER-55");
      assert.equal(firstPair.state, "Connected");
      const firstClientId = firstPair.clientId!;

      // Concurrent reconnect calls must deduplicate into one single pairing call
      pairCalls = 0;
      mgr.updateWorldMetadata({ worldId: "w_dup", worldName: "Dedup World" });
      await Promise.all([
        mgr.connect({ forceNewPair: true }),
        mgr.connect({ forceNewPair: true }),
      ]);
      assert.equal(pairCalls, 1);

      // Simulate abrupt SSE drop from server side -> Reconnecting -> auto-recovers Connected
      const activeCid = mgr.getSnapshot().clientId!;
      assert.notEqual(activeCid, firstClientId);
      resetGameBridgeStateForTests({ keepStats: true });

      const startedWait = Date.now();
      while (Date.now() - startedWait < 3000) {
        const cur = mgr.getSnapshot();
        if (cur.state === "Connected" && cur.clientId && cur.clientId !== activeCid) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      const recoveredSnap = mgr.getSnapshot();
      assert.equal(recoveredSnap.state, "Connected");
      assert.notEqual(recoveredSnap.clientId, activeCid);
      assert.ok(observedStates.includes("Reconnecting") || observedStates.includes("Connection Error"));

      // Simulate device going offline -> Disconnected
      onlineFlag = false;
      resetGameBridgeStateForTests({ keepStats: true });
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(mgr.getSnapshot().state, "Disconnected");

      // Back online -> connect recovers cleanly without pairing code
      onlineFlag = true;
      const onlineAgain = await mgr.connect();
      assert.equal(onlineAgain.state, "Connected");
    } finally {
      server.close();
    }
  });

  it("6. Revokes persistent HttpOnly grant on explicit unpair and requires code on next launch", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_6";
    process.env.MCP_PAIRING_CODE = "PAIR-UNPAIR-66";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_06";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      const mgr = createManagedClient(cFetch);
      const paired = await mgr.pairWithCode("PAIR-UNPAIR-66");
      assert.equal(paired.state, "Connected");
      assert.ok(jar.cookies.has(MCP_BRIDGE_GRANT_COOKIE));

      await mgr.unpair();
      assert.equal(mgr.getSnapshot().state, "Disconnected");
      assert.equal(mgr.getSnapshot().paired, false);
      assert.equal(jar.cookies.has(MCP_BRIDGE_GRANT_COOKIE), false);

      // Reopening app after explicit unlink must require Authentication Required
      const mgr2 = createManagedClient(cFetch);
      mgr2.start();
      const nextSnap = await mgr2.connect();
      assert.equal(nextSnap.state, "Authentication Required");
    } finally {
      server.close();
    }
  });

  it("7. Updates world metadata over /meta without dropping SSE and executes live ChatGPT MCP tools/call end-to-end", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "bridge_master_tok_7";
    process.env.MCP_PAIRING_CODE = "PAIR-MCP-104";
    process.env.MCP_OAUTH_SECRET = "bridge_test_oauth_secret_32chars_07";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      const mgr = createManagedClient(cFetch);
      let currentWorldState = {
        worldName: "Menú Principal",
        dimension: "overworld",
        gameMode: "survival",
        isPlaying: false,
      };
      let dispatchedCommands = 0;

      mgr.setCommandHandler(async (payload) => {
        dispatchedCommands++;
        if (payload.action === "get_world_state") {
          return {
            ok: true,
            data: {
              ...currentWorldState,
              dayTime: 1200,
              weather: "clear",
            },
          };
        }
        return { ok: true, data: { action: payload.action } };
      });

      const paired = await mgr.pairWithCode("PAIR-MCP-104");
      assert.equal(paired.state, "Connected");
      const stableClientId = paired.clientId;

      // Transition from menu to active world via /meta WITHOUT dropping SSE connection
      currentWorldState = {
        worldName: "Aldea Esmeralda",
        dimension: "nether",
        gameMode: "survival",
        isPlaying: true,
      };
      mgr.updateWorldMetadata({
        worldId: "w_esmeralda_1",
        worldName: "Aldea Esmeralda",
        dimension: "nether",
        gameMode: "survival",
        isPlaying: true,
      });
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(mgr.getSnapshot().clientId, stableClientId);
      assert.equal(mgr.getSnapshot().state, "Connected");

      // ChatGPT MCP server initializes and executes tools over POST /mcp
      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18", clientInfo: { name: "ChatGPT", version: "1.0" } },
        }),
      });
      assert.equal(initRes.status, 200);
      const mcpSid = initRes.headers.get("mcp-session-id")!;
      assert.ok(mcpSid);

      const listJson = await (
        await fetch(`${base}/mcp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
            "Mcp-Session-Id": mcpSid,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
        })
      ).json();
      assert.equal(listJson.result?.tools?.length, 114);

      const activeWorldCheck = await (
        await fetch(`${base}/mcp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
            "Mcp-Session-Id": mcpSid,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "world_inspect_active", arguments: {} },
          }),
        })
      ).json();
      assert.equal(activeWorldCheck.result?.structuredContent?.bridgeConnected, true);
      assert.equal(activeWorldCheck.result?.structuredContent?.world?.worldName, "Aldea Esmeralda");
      assert.equal(activeWorldCheck.result?.structuredContent?.world?.dimension, "nether");

      const liveGameRes = await (
        await fetch(`${base}/mcp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
            "Mcp-Session-Id": mcpSid,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 4,
            method: "tools/call",
            params: { name: "get_world_state", arguments: {} },
          }),
        })
      ).json();
      assert.notEqual(liveGameRes.result?.isError, true);
      assert.equal(liveGameRes.result?.structuredContent?.worldName, "Aldea Esmeralda");
      assert.equal(liveGameRes.result?.structuredContent?.dimension, "nether");
      assert.equal(dispatchedCommands, 1);
    } finally {
      server.close();
    }
  });
});
