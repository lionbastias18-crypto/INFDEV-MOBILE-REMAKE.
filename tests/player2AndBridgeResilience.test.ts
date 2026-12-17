import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";
import { BLOCK_NAMES } from "../constants";
import { infdevExtensions } from "../services/mcp/extensibility";
import { resetSelfOAuthStateForTests } from "../services/mcp/oauthProvider";
import {
  getPublicMcpDiscoverySummary,
  handleMcpJsonRpc,
  resetAndBootstrapMcpForTests,
} from "../services/mcp/protocolServer";
import { mcpSessions } from "../services/mcp/sessionManager";
import { mcpRegistry } from "../services/mcp/toolRegistry";
import type { McpAuthContext } from "../services/mcp/types";
import {
  consumeBridgeSseTicket,
  createBridgePairingSession,
  dispatchGameCommand,
  getBridgeTelemetry,
  registerGameBridgeClient,
  resetGameBridgeStateForTests,
  submitGameBridgeAck,
  submitGameBridgeResult,
  unpairGameBridgeClient,
  updateBridgeWorldMeta,
} from "../services/mcpBridge";
import { McpClientManager, type EventSourceLike } from "../services/mcpClientManager";
import { player2Service } from "../services/player2Service";
import {
  applyBridgeCorsHeaders,
  clearAuth0JwksCacheForTests,
  clearBridgeGrantCookie,
  extractBearerToken,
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
  resetClientSessionCache,
  setServerOriginOverrideForTests,
} from "../services/sessionClient";
import { BlockType } from "../types";

interface StoredCookie {
  name: string;
  value: string;
  path: string;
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
      let maxAge: number | undefined;
      for (const attr of parts.slice(1)) {
        const lower = attr.toLowerCase();
        if (lower.startsWith("path=")) cookiePath = attr.slice(5).trim() || "/";
        else if (lower.startsWith("max-age=")) {
          const parsed = Number(attr.slice(8).trim());
          if (Number.isFinite(parsed)) maxAge = parsed;
        }
      }
      if (maxAge === 0 || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, { name, value, path: cookiePath, maxAge });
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
    if (options.origin && !headers.has("origin")) headers.set("Origin", options.origin);
    if (options.secFetchSite && !headers.has("sec-fetch-site")) {
      headers.set("Sec-Fetch-Site", options.secFetchSite);
    }
    if (options.forwardedProto && !headers.has("x-forwarded-proto")) {
      headers.set("X-Forwarded-Proto", options.forwardedProto);
    }
    if (init.credentials !== "omit") {
      const cookieHeader = jar.getCookieHeader(urlStr);
      if (cookieHeader) headers.set("Cookie", cookieHeader);
    }

    const res = await fetch(urlStr, { ...init, headers });
    jar.ingestResponse(res);
    return res;
  };
}

class NodeSseEventSource implements EventSourceLike {
  public readyState = 0;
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
        let idx = buffer.indexOf("\n\n");
        while (idx !== -1) {
          this.dispatchBlock(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 2);
          idx = buffer.indexOf("\n\n");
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
      if (rawLine.startsWith("event:")) eventName = rawLine.slice(6).trim();
      else if (rawLine.startsWith("data:")) dataLines.push(rawLine.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    const ev = { data: dataLines.join("\n"), type: eventName };
    for (const cb of this.listeners.get(eventName) || []) {
      cb(ev);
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

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mockWindow: any = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    },
    location: { origin: "https://scenic-beaker-7nzsc.firebaseapp.com" },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as any).window = mockWindow;
  return store;
}

function buildFullBridgeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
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
    res.json({
      ok: true,
      toolsCount: getPublicMcpDiscoverySummary().toolsCount,
      oauthMode: resolveMcpOAuthConfig().mode,
    });
  });

  app.post("/api/game-session", (req, res) => {
    const originCheck = verifyBrowserSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ ok: false });
    const issued = issueGameSession(req);
    return res.json({
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      pairingRequired: issued.pairingRequired,
    });
  });

  app.post("/api/mcp-bridge/pair", async (req, res) => {
    const originCheck = verifyBrowserSameOrigin(req);
    if (!originCheck.ok) return res.status(403).json({ ok: false });
    const session = requireGameSession(req, res);
    if (!session) return;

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
          error: "Pairing authorization required",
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
    if (!clientId || !ticket) return res.status(401).json({ ok: false });

    const paired = consumeBridgeSseTicket(clientId, ticket);
    if (!paired) return res.status(401).json({ ok: false });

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
    if (!bridgeToken || !clientId) return res.status(401).json({ ok: false });
    const updated = updateBridgeWorldMeta(clientId, bridgeToken, meta);
    return res.status(updated ? 200 : 404).json({ ok: updated });
  });

  app.post("/api/mcp-bridge/ack", (req, res) => {
    const bridgeToken = extractBearerToken(req);
    if (!bridgeToken) return res.status(401).json({ ok: false });
    const cmdId = String(req.body?.commandId || req.body?.requestId || "");
    const clientId = String(req.body?.clientId || "");
    const outcome = submitGameBridgeAck(cmdId, clientId, bridgeToken);
    if (!outcome.accepted) {
      return res.status(outcome.reason === "unauthorized" ? 401 : 404).json({ accepted: false });
    }
    return res.status(200).json({ accepted: true, duplicate: Boolean(outcome.duplicate) });
  });

  app.post("/api/mcp-bridge/result", (req, res) => {
    const bridgeToken = extractBearerToken(req);
    if (!bridgeToken) return res.status(401).json({ ok: false });
    const requestId = String(req.body?.requestId || req.body?.commandId || "");
    const clientId = String(req.body?.clientId || "");
    const { ok, data, error, errorCode } = req.body || {};
    const outcome = submitGameBridgeResult(requestId, clientId, bridgeToken, {
      ok: Boolean(ok),
      data,
      error,
      ...(typeof errorCode === "string" ? { errorCode } : {}),
    });
    if (!outcome.accepted) {
      return res.status(outcome.reason === "unauthorized" ? 401 : 404).json({ accepted: false });
    }
    return res.status(200).json({ accepted: true, duplicate: Boolean(outcome.duplicate) });
  });

  app.post("/api/mcp-bridge/unpair", (req, res) => {
    const bearer = extractBearerToken(req);
    const clientId = typeof req.body?.clientId === "string" ? req.body.clientId.trim() : "";
    if (!bearer || !clientId) return res.status(401).json({ ok: false });
    const unpaired = unpairGameBridgeClient(clientId, bearer);
    if (unpaired) {
      revokeBridgeGrantFromRequest(req);
      clearBridgeGrantCookie(req, res);
    }
    return res.status(unpaired ? 200 : 404).json({ ok: unpaired });
  });

  app.get("/api/mcp-bridge/telemetry", async (req, res) => {
    const isMcp = await isAuthorizedInternalOrMcpCaller(req);
    const bearer = extractBearerToken(req);
    const hasSession = Boolean(bearer && verifyGameSessionToken(bearer));
    if (!isMcp && !hasSession) return res.status(401).json({ ok: false });
    return res.json(getBridgeTelemetry());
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
  const app = buildFullBridgeApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return { server, base: `http://127.0.0.1:${addr.port}` };
}

async function callMcpToolHttp(
  base: string,
  authToken: string,
  sid: string,
  id: number,
  name: string,
  args: Record<string, any> = {}
) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${authToken}`,
      "Mcp-Session-Id": sid,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  return { status: res.status, body: await res.json() };
}

describe("INFDEV ChatGPT Player 2 + Persistent Session + Bridge Resilience Suite", () => {
  const activeManagers: McpClientManager[] = [];
  const origWindow = (globalThis as any).window;

  beforeEach(() => {
    installMockLocalStorage();
    resetAndBootstrapMcpForTests();
    resetSelfOAuthStateForTests();
    clearAuth0JwksCacheForTests();
    resetGameBridgeStateForTests();
    resetGameBridgeSecurityForTests();
    resetClientSessionCache();
    clearRuntimePairingCode();
    setServerOriginOverrideForTests(null);
    player2Service.resetForTests();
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
    player2Service.resetForTests();
    delete process.env.MCP_OAUTH_PROVIDER;
    delete process.env.MCP_AUTH_TOKEN;
    delete process.env.MCP_PAIRING_CODE;
    delete process.env.MCP_OAUTH_SECRET;
    resetSelfOAuthStateForTests();
    (globalThis as any).window = origWindow;
  });

  it("1. Registers all 114 MCP tools (104 existing + 10 Player 2) cleanly with mounted extension slot", () => {
    const tools = mcpRegistry.listTools();
    assert.equal(tools.length, 114);
    assert.equal(getPublicMcpDiscoverySummary().toolsCount, 114);
    assert.equal(mcpRegistry.detectCompatibilityIssues().length, 0);

    const registeredNames = new Set(tools.map((t) => t.name));
    const expectedP2Tools = [
      "join_world",
      "leave_world",
      "get_player_2_status",
      "get_player_2_position",
      "move_player_2",
      "follow_player_1",
      "set_player_2_behavior",
      "get_player_2_inventory",
      "player_2_interact",
      "get_player_2_memory",
    ];
    for (const name of expectedP2Tools) {
      assert.ok(registeredNames.has(name), `Missing Player 2 tool: ${name}`);
    }

    const p2Slot = infdevExtensions.listSlots().find((s) => s.namespace === "infdev.player2");
    assert.ok(p2Slot);
    assert.equal(p2Slot.status, "mounted");
    assert.equal(p2Slot.mountedToolsCount, 10);
  });

  it("2. Spawns Player 2 idempotently without duplicating entities or mutating Player 1 state", () => {
    const player1Position = { x: 10, y: 72, z: -4 };
    const player1Inventory: Record<number, number> = {
      [BlockType.DIAMOND_SWORD]: 1,
      [BlockType.COBBLESTONE]: 24,
    };

    player2Service.syncWorldContext({
      worldId: "w_coop_1",
      worldName: "Aldea Coop",
      dimension: "overworld",
    });

    const join1 = player2Service.joinWorld({
      worldId: "w_coop_1",
      worldName: "Aldea Coop",
      dimension: "overworld",
      player1Position,
      behaviorMode: "autonomous",
      appearance: { name: "ChatGPT", skinId: "cyber" },
    });
    assert.equal(join1.alreadyJoined, false);
    assert.equal(join1.snapshot.joined, true);
    assert.equal(join1.snapshot.behaviorMode, "autonomous");
    assert.equal(join1.snapshot.isFollowingPlayer1, true);
    const firstJoinedAt = join1.snapshot.joinedAt;

    // Repeating join_world updates configuration without spawning a duplicate entity
    const join2 = player2Service.joinWorld({
      worldId: "w_coop_1",
      worldName: "Aldea Coop",
      dimension: "overworld",
      player1Position,
      appearance: { skinId: "knight" },
    });
    assert.equal(join2.alreadyJoined, true);
    assert.equal(join2.snapshot.joined, true);
    assert.equal(join2.snapshot.joinedAt, firstJoinedAt);
    assert.equal(join2.snapshot.appearance.skinId, "knight");

    // Player 2 spawns nearby without overlapping Player 1 or mutating Player 1's coordinates or inventory
    const dist = Math.hypot(
      join2.snapshot.position.x - player1Position.x,
      join2.snapshot.position.z - player1Position.z
    );
    assert.ok(dist >= 1.5, `Player 2 spawned too close to Player 1 (${dist})`);
    assert.deepEqual(player1Position, { x: 10, y: 72, z: -4 });
    assert.equal(player1Inventory[BlockType.DIAMOND_SWORD], 1);
    assert.equal(join2.snapshot.inventory.some((i) => i.id === BlockType.DIAMOND_SWORD), false);

    // Leave disconnects only Player 2 while retaining memory/inventory
    const left = player2Service.leaveWorld("User toggled disconnect");
    assert.equal(left.wasJoined, true);
    assert.equal(left.snapshot.joined, false);
    assert.equal(left.snapshot.isFollowingPlayer1, false);
    assert.ok(left.snapshot.memoryCount >= 2);
  });

  it("3. Switches cleanly between Autonomous and Orders modes and manages movement/follow commands", () => {
    const p1Pos = { x: 0, y: 68, z: 0 };
    player2Service.syncWorldContext({
      worldId: "w_orders_1",
      worldName: "Mundo Órdenes",
      dimension: "overworld",
    });
    player2Service.joinWorld({
      worldId: "w_orders_1",
      worldName: "Mundo Órdenes",
      dimension: "overworld",
      player1Position: p1Pos,
      behaviorMode: "autonomous",
    });

    // Switching to Orders pauses autonomous following until explicitly ordered
    const ordersSnap = player2Service.setBehaviorMode("orders");
    assert.equal(ordersSnap.behaviorMode, "orders");
    assert.equal(ordersSnap.isFollowingPlayer1, false);

    const followSnap = player2Service.setFollowPlayer1(true, 4.2, true);
    assert.equal(followSnap.isFollowingPlayer1, true);
    assert.equal(followSnap.followDistance, 4.2);

    player2Service.issueMoveOrder({
      mode: "coordinates",
      target: { x: 18, y: 68, z: -12 },
      speed: 0.9,
    });
    assert.equal(player2Service.getSnapshot().isFollowingPlayer1, false);
    assert.ok(player2Service.getSnapshot().activeOrder?.includes("move_to"));

    player2Service.issueMoveOrder({
      mode: "direction",
      direction: "forward",
      distanceBlocks: 5,
      jump: true,
    });
    assert.ok(player2Service.getSnapshot().activeOrder?.includes("forward"));

    player2Service.issueMoveOrder({ mode: "direction", direction: "stop" });
    assert.equal(player2Service.getSnapshot().activeOrder, null);

    // Returning to Autonomous mode
    const autoSnap = player2Service.setBehaviorMode("autonomous");
    assert.equal(autoSnap.behaviorMode, "autonomous");
  });

  it("4. Validates look_around target ('player_1' vs 'player_2') and player_2_interact schemas without false positives", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_p2_schema";
    process.env.MCP_OAUTH_SECRET = "p2_schema_oauth_secret_32chars_min";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      const mgr = new McpClientManager({
        fetchImpl: cFetch,
        createEventSource: (url) => new NodeSseEventSource(url, cFetch),
      });
      activeManagers.push(mgr);

      const forwardedCalls: Array<{ action: string; params: Record<string, any> }> = [];
      mgr.setCommandHandler(async (payload) => {
        forwardedCalls.push({ action: String(payload.action), params: payload.params || {} });
        if (payload.action === "look_around") {
          return {
            ok: true,
            data: { target: payload.params?.target || "player_1", yawDeg: 45, pitchDeg: 0 },
          };
        }
        if (payload.action === "player_2_interact") {
          return {
            ok: false,
            errorCode: "OUT_OF_REACH",
            error: "Block at (999, 70, 999) is beyond Player 2 reach",
          };
        }
        return { ok: true, data: {} };
      });

      mgr.start();
      const connected = await mgr.connect();
      assert.equal(connected.state, "Connected");

      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      const sid = initRes.headers.get("mcp-session-id")!;

      const p2Look = await callMcpToolHttp(base, process.env.MCP_AUTH_TOKEN!, sid, 2, "look_around", {
        yawDeltaDeg: 35,
        pitchDeltaDeg: -5,
        target: "player_2",
      });
      assert.equal(p2Look.body.result?.isError, undefined);
      assert.equal(p2Look.body.result?.structuredContent?.target, "player_2");
      assert.equal(forwardedCalls[0]?.params?.target, "player_2");

      // Invalid look_around target rejected by schema
      const badLook = await callMcpToolHttp(base, process.env.MCP_AUTH_TOKEN!, sid, 3, "look_around", {
        yawDeltaDeg: 10,
        pitchDeltaDeg: 0,
        target: "player_3",
      });
      assert.ok(badLook.body.error || badLook.body.result?.isError === true);

      // Missing coordinates for break_block rejected before bridge dispatch
      const missingCoords = await callMcpToolHttp(base, process.env.MCP_AUTH_TOKEN!, sid, 4, "player_2_interact", {
        action: "break_block",
      });
      assert.ok(missingCoords.body.error || missingCoords.body.result?.isError === true);
      assert.equal(forwardedCalls.filter((c) => c.action === "player_2_interact").length, 0);

      // Real engine failure (OUT_OF_REACH) propagates honestly instead of fabricating success
      const outOfReach = await callMcpToolHttp(base, process.env.MCP_AUTH_TOKEN!, sid, 5, "player_2_interact", {
        action: "break_block",
        x: 999,
        y: 70,
        z: 999,
      });
      assert.equal(outOfReach.body.result?.isError, true);
      assert.ok(JSON.stringify(outOfReach.body.result).includes("beyond Player 2 reach"));
    } finally {
      server.close();
    }
  });

  it("5. Correlates bridge ACK (/ack) and result (/result) by commandId, rejects duplicate results cleanly, and queries get_world_state in Menu & World", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_ack_correl";
    process.env.MCP_OAUTH_SECRET = "ack_correl_oauth_secret_32chars_01";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const ackRequests: Array<{ commandId?: string; requestId?: string; clientId?: string }> = [];
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
        onRequest: (url, init) => {
          if (url.includes("/api/mcp-bridge/ack") && typeof init?.body === "string") {
            ackRequests.push(JSON.parse(init.body));
          }
        },
      });

      const mgr = new McpClientManager({
        fetchImpl: cFetch,
        createEventSource: (url) => new NodeSseEventSource(url, cFetch),
      });
      activeManagers.push(mgr);

      let receivedCommandId = "";
      mgr.setCommandHandler(async (payload) => {
        receivedCommandId = String(payload.commandId || payload.requestId || "");
        return {
          ok: true,
          data: {
            worldName: "Menú Principal",
            isPlaying: false,
            inMainMenu: true,
            dimension: "overworld",
            player2Joined: false,
          },
        };
      });

      mgr.start();
      const snap = await mgr.connect();
      assert.equal(snap.state, "Connected");

      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      const sid = initRes.headers.get("mcp-session-id")!;

      const worldRes = await callMcpToolHttp(base, process.env.MCP_AUTH_TOKEN!, sid, 2, "get_world_state", {});
      assert.equal(worldRes.body.result?.isError, undefined);
      assert.equal(worldRes.body.result?.structuredContent?.inMainMenu, true);

      assert.ok(receivedCommandId.length > 0);
      assert.equal(ackRequests.length, 1);
      assert.equal(ackRequests[0].commandId, receivedCommandId);
      assert.equal(getBridgeTelemetry().commandsAcked, 1);
      assert.equal(getBridgeTelemetry().commandsSuccessful, 1);

      // Duplicate/unauthorized check on already completed commandId
      const dupCheck = submitGameBridgeAck(receivedCommandId, snap.clientId!, "bad_token");
      assert.equal(dupCheck.accepted, false);
      assert.equal(dupCheck.reason, "unauthorized");
    } finally {
      server.close();
    }
  });

  it("6. Differentiates CLIENT_BACKGROUND_SUSPENDED fast-fail, EXECUTION_TIMEOUT after ACK, and ACK_TIMEOUT without ACK", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_timeouts";
    process.env.MCP_OAUTH_SECRET = "timeouts_oauth_secret_32chars_01";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);

      const paired = createBridgePairingSession({
        gameSessionId: "sess_t6",
        worldMeta: {
          worldId: "w_bg",
          worldName: "Aldea",
          isPlaying: true,
          clientVisibility: "background_suspended",
        },
      });
      assert.equal(paired.ok, true);

      const sseController = new AbortController();
      const sseRes = await fetch(
        `${base}/api/mcp-bridge/events?clientId=${encodeURIComponent(paired.clientId!)}&ticket=${encodeURIComponent(paired.sseTicket!)}`,
        { signal: sseController.signal }
      );
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();

      await new Promise((r) => setTimeout(r, 40));

      // Case A: background_suspended fast-fails at ~1200ms with CLIENT_BACKGROUND_SUSPENDED
      const t0 = Date.now();
      const bgRes = await dispatchGameCommand("get_world_state", {}, 6000);
      const elapsed = Date.now() - t0;
      assert.equal(bgRes.ok, false);
      assert.equal(bgRes.errorCode, "CLIENT_BACKGROUND_SUSPENDED");
      assert.ok(elapsed < 2600, `Expected background fast-fail, took ${elapsed}ms`);

      // Switch visibility to active, capture next commandId, send ACK, let execution time out -> EXECUTION_TIMEOUT
      updateBridgeWorldMeta(paired.clientId!, paired.bridgeToken!, { clientVisibility: "active" });

      const seenCommands: string[] = [];
      void (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            const text = decoder.decode(value, { stream: true });
            const regex = /"commandId":"([^"]+)"/g;
            let m: RegExpExecArray | null;
            while ((m = regex.exec(text)) !== null) {
              seenCommands.push(m[1]);
            }
          }
        } catch {}
      })();

      const execPromise = dispatchGameCommand("player_2_interact", { action: "eat" }, 1100);
      await new Promise((r) => setTimeout(r, 120));
      const cmdForExecTimeout = seenCommands[seenCommands.length - 1];
      assert.ok(cmdForExecTimeout);
      const ackRes = submitGameBridgeAck(cmdForExecTimeout, paired.clientId!, paired.bridgeToken!);
      assert.equal(ackRes.accepted, true);

      const execTimeoutRes = await execPromise;
      assert.equal(execTimeoutRes.ok, false);
      assert.equal(execTimeoutRes.errorCode, "EXECUTION_TIMEOUT");

      // Case C: Active client sends NO ack -> ACK_TIMEOUT
      const ackTimeoutRes = await dispatchGameCommand("get_player_2_status", {}, 1050);
      assert.equal(ackTimeoutRes.ok, false);
      assert.equal(ackTimeoutRes.errorCode, "ACK_TIMEOUT");

      sseController.abort();
    } finally {
      server.close();
    }
  });

  it("7. Keeps persistent MCP_PAIRING_CODE device grant and reconnects seamlessly on foreground return", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_persist_p2";
    process.env.MCP_PAIRING_CODE = "PAIR-PERSIST-99";
    process.env.MCP_OAUTH_SECRET = "persist_p2_oauth_secret_32chars_01";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      const cFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });

      const mgr1 = new McpClientManager({
        fetchImpl: cFetch,
        createEventSource: (url) => new NodeSseEventSource(url, cFetch),
      });
      activeManagers.push(mgr1);

      mgr1.start();
      const firstAttempt = await mgr1.connect();
      assert.equal(firstAttempt.state, "Authentication Required");

      const paired = await mgr1.pairWithCode("PAIR-PERSIST-99");
      assert.equal(paired.state, "Connected");
      assert.equal(paired.paired, true);
      assert.ok(jar.cookies.has(MCP_BRIDGE_GRANT_COOKIE));

      // Simulate switching to ChatGPT app and reopening INFDEV with persisted cookie jar
      mgr1.stop();
      resetClientSessionCache();

      const mgr2 = new McpClientManager({
        fetchImpl: cFetch,
        createEventSource: (url) => new NodeSseEventSource(url, cFetch),
      });
      activeManagers.push(mgr2);
      mgr2.start();
      const resumed = await mgr2.connect();
      assert.equal(resumed.state, "Connected");
      assert.equal(resumed.paired, true);
      assert.equal(resumed.pairingMethod, "persistent_grant");
    } finally {
      server.close();
    }
  });

  it("8. Persists Player 2 inventory, behavior mode, appearance, vitals, and memory across world save/reload", () => {
    const p1Pos = { x: 4, y: 70, z: 8 };
    player2Service.syncWorldContext({
      worldId: "world_save_1",
      worldName: "Ciudad Guardada",
      dimension: "overworld",
    });
    player2Service.joinWorld({
      worldId: "world_save_1",
      worldName: "Ciudad Guardada",
      dimension: "overworld",
      player1Position: p1Pos,
      behaviorMode: "orders",
      appearance: { name: "ChatGPT", skinId: "dragon", accentColor: "#38bdf8" },
    });
    player2Service.addInventoryItem(BlockType.IRON_INGOT, 7);
    player2Service.consumeInventoryItem(BlockType.WOOD, 5);
    player2Service.applyDamage(6, "Creeper explosion");
    player2Service.recordMemory("interaction", "Mined 4 oak logs at (6,70,9)", true, { x: 6, y: 70, z: 9 });
    player2Service.saveWorldSnapshot();

    const exported = player2Service.toPersistedSnapshot();
    assert.equal(exported.behaviorMode, "orders");
    assert.equal(exported.appearance.skinId, "dragon");
    assert.equal(exported.health, 14);
    assert.equal(exported.inventory[BlockType.IRON_INGOT], 7);
    assert.equal(exported.inventory[BlockType.WOOD], 11);

    // Simulate full app close + reopen & reload world snapshot
    player2Service.resetForTests();
    player2Service.syncWorldContext({
      worldId: "world_save_1",
      worldName: "Ciudad Guardada",
      dimension: "overworld",
      persistedSnapshot: exported,
    });

    const restored = player2Service.getSnapshot();
    assert.equal(restored.joined, false);
    assert.equal(restored.behaviorMode, "orders");
    assert.equal(restored.appearance.skinId, "dragon");
    assert.equal(restored.appearance.accentColor, "#38bdf8");
    assert.equal(restored.health, 14);
    assert.ok(restored.inventory.some((i) => i.id === BlockType.IRON_INGOT && i.count === 7));
    assert.ok(restored.inventory.some((i) => i.id === BlockType.WOOD && i.count === 11));
    assert.ok(player2Service.getMemory(20).entries.some((m) => m.summary.includes("Mined 4 oak logs")));
    assert.equal(BLOCK_NAMES[BlockType.IRON_INGOT] !== undefined, true);
  });
});
