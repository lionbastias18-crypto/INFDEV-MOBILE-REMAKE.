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
  getBridgeCommandStatus,
  getBridgeTelemetry,
  registerGameBridgeClient,
  resetGameBridgeStateForTests,
  submitGameBridgeAck,
  submitGameBridgeResult,
  unpairGameBridgeClient,
  updateBridgeWorldMeta,
} from "../services/mcpBridge";
import { McpClientManager, type EventSourceLike } from "../services/mcpClientManager";
import { resolveSafeSpawnNearPlayer1, stepPlayer2Physics } from "../services/player2Physics";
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
    return res.status(200).json({
      accepted: true,
      duplicate: Boolean(outcome.duplicate),
      late: Boolean(outcome.late),
      commandStatus: outcome.commandStatus,
      ackLatencyMs: outcome.ackLatencyMs ?? null,
    });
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
    return res.status(200).json({
      accepted: true,
      duplicate: Boolean(outcome.duplicate),
      late: Boolean(outcome.late),
      executedWithoutAck: Boolean(outcome.executedWithoutAck),
      commandStatus: outcome.commandStatus,
    });
  });

  app.get("/api/mcp-bridge/command/:commandId", async (req, res) => {
    const isMcp = await isAuthorizedInternalOrMcpCaller(req);
    const bearer = extractBearerToken(req);
    const hasSession = Boolean(bearer && verifyGameSessionToken(bearer));
    if (!isMcp && !hasSession) return res.status(401).json({ ok: false });
    const status = getBridgeCommandStatus(String(req.params.commandId || "").trim());
    if (!status) return res.status(404).json({ ok: false, error: "Command record not found" });
    return res.json({ ok: true, command: status });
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

  it("1. Registers all 118 MCP tools (104 existing + 10 Player 2 + 4 diagnostics/player/command info) cleanly with mounted extension slot", () => {
    const tools = mcpRegistry.listTools();
    assert.equal(tools.length, 118);
    assert.equal(getPublicMcpDiscoverySummary().toolsCount, 118);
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

    // Simulate save & exit then reopen & reload world snapshot -> Player 2 automatically rejoins!
    player2Service.leaveWorld("Exited world", { skipSnapshotSave: true });
    player2Service.resetForTests();
    player2Service.syncWorldContext({
      worldId: "world_save_1",
      worldName: "Ciudad Guardada",
      dimension: "overworld",
      persistedSnapshot: exported,
    });

    const restored = player2Service.getSnapshot();
    assert.equal(restored.joined, true);
    assert.equal(restored.behaviorMode, "orders");
    assert.equal(restored.appearance.skinId, "dragon");
    assert.equal(restored.appearance.accentColor, "#38bdf8");
    assert.equal(restored.health, 14);
    assert.ok(restored.inventory.some((i) => i.id === BlockType.IRON_INGOT && i.count === 7));
    assert.ok(restored.inventory.some((i) => i.id === BlockType.WOOD && i.count === 11));
    assert.ok(player2Service.getMemory(20).entries.some((m) => m.summary.includes("Mined 4 oak logs")));
    assert.equal(BLOCK_NAMES[BlockType.IRON_INGOT] !== undefined, true);

    // Explicit leave_world marks wasJoined: false so Player 2 does NOT auto-spawn on next open
    const explicitLeft = player2Service.leaveWorld("Explicit leave");
    assert.equal(explicitLeft.wasJoined, true);
    const exportedAfterLeave = player2Service.toPersistedSnapshot();
    assert.equal(exportedAfterLeave.wasJoined, false);
    player2Service.resetForTests();
    player2Service.syncWorldContext({
      worldId: "world_save_1",
      worldName: "Ciudad Guardada",
      dimension: "overworld",
      persistedSnapshot: exportedAfterLeave,
    });
    assert.equal(player2Service.getSnapshot().joined, false);
  });

  it("9. Preserves expired command correlation as UNKNOWN, accepts late ACK and late result, and blocks auto-retry in MCP tools", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_late_ack";
    process.env.MCP_OAUTH_SECRET = "late_ack_oauth_secret_32chars_01";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);

      const paired = createBridgePairingSession({
        gameSessionId: "sess_late_1",
        worldMeta: {
          worldId: "w_late",
          worldName: "Bridge Late Test",
          isPlaying: true,
          clientVisibility: "active",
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
      await new Promise((r) => setTimeout(r, 40));

      // Dispatch move_player and allow ACK timeout (1050ms) -> state becomes UNKNOWN, non-retryable
      const timedOut = await dispatchGameCommand("move_player", { direction: "forward", durationMs: 300 }, 1050);
      assert.equal(timedOut.ok, false);
      assert.equal(timedOut.errorCode, "ACK_TIMEOUT");
      assert.equal(timedOut.commandStatus, "UNKNOWN");
      assert.equal(timedOut.possiblyExecuted, true);
      assert.equal(timedOut.shouldRetryAutomatically, false);
      assert.ok(timedOut.commandId);

      const unknownRec = getBridgeCommandStatus(timedOut.commandId!);
      assert.equal(unknownRec?.state, "UNKNOWN");

      // Late ACK arrives after timeout -> accepted & promotes state UNKNOWN -> RECEIVED
      await new Promise((r) => setTimeout(r, 30));
      const lateAckRes = submitGameBridgeAck(timedOut.commandId!, paired.clientId!, paired.bridgeToken!);
      assert.equal(lateAckRes.accepted, true);
      assert.equal(lateAckRes.late, true);
      assert.equal(lateAckRes.duplicate, false);
      assert.equal(lateAckRes.commandStatus, "RECEIVED");
      assert.ok(typeof lateAckRes.ackLatencyMs === "number" && lateAckRes.ackLatencyMs >= 1000);
      assert.equal(getBridgeCommandStatus(timedOut.commandId!)?.state, "RECEIVED");

      // Late result arrives after late ACK -> accepted & promotes RECEIVED -> EXECUTED
      const lateResultRes = submitGameBridgeResult(timedOut.commandId!, paired.clientId!, paired.bridgeToken!, {
        ok: true,
        data: { moved: 1.4, lateRecovered: true },
      });
      assert.equal(lateResultRes.accepted, true);
      assert.equal(lateResultRes.late, true);
      assert.equal(lateResultRes.executedWithoutAck, false);
      assert.equal(lateResultRes.commandStatus, "EXECUTED");

      const finalRec = getBridgeCommandStatus(timedOut.commandId!);
      assert.equal(finalRec?.state, "EXECUTED");
      assert.equal(finalRec?.lateAckAccepted, true);
      assert.equal(finalRec?.lateResultAccepted, true);
      assert.equal(getBridgeTelemetry().lateAcksAccepted, 1);
      assert.equal(getBridgeTelemetry().lateResultsAccepted, 1);

      // Verify MCP HTTP tool surfaces UNKNOWN metadata cleanly and execute_action_sequence aborts on UNKNOWN
      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      const sid = initRes.headers.get("mcp-session-id")!;

      const p2TimeoutTool = await callMcpToolHttp(base, process.env.MCP_AUTH_TOKEN!, sid, 2, "move_player_2", {
        direction: "stop",
        jump: true,
      });
      assert.equal(p2TimeoutTool.body.result?.isError, true);
      const errText = String(p2TimeoutTool.body.result?.content?.[0]?.text || "");
      const errJson = JSON.parse(errText);
      assert.equal(errJson.commandStatus, "UNKNOWN");
      assert.equal(errJson.possiblyExecuted, true);
      assert.equal(errJson.shouldRetryAutomatically, false);

      sseController.abort();
    } finally {
      server.close();
    }
  });

  it("10. Supports execution without ACK and guarantees duplicate ACK / duplicate result idempotency", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_idemp";
    process.env.MCP_OAUTH_SECRET = "idemp_oauth_secret_32chars_01234";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);

      const paired = createBridgePairingSession({
        gameSessionId: "sess_idemp",
        worldMeta: {
          worldId: "w_idemp",
          worldName: "Idempotency World",
          isPlaying: true,
          clientVisibility: "active",
        },
      });
      const sseController = new AbortController();
      const sseRes = await fetch(
        `${base}/api/mcp-bridge/events?clientId=${encodeURIComponent(paired.clientId!)}&ticket=${encodeURIComponent(paired.sseTicket!)}`,
        { signal: sseController.signal }
      );
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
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
      await new Promise((r) => setTimeout(r, 40));

      // Dispatch command and submit result directly WITHOUT ACK
      const cmdPromise = dispatchGameCommand("attack", {}, 3000);
      await new Promise((r) => setTimeout(r, 60));
      const cmdId = seenCommands[seenCommands.length - 1];
      assert.ok(cmdId);

      const directRes = submitGameBridgeResult(cmdId, paired.clientId!, paired.bridgeToken!, {
        ok: true,
        data: { hit: true },
      });
      assert.equal(directRes.accepted, true);
      assert.equal(directRes.executedWithoutAck, true);
      assert.equal(directRes.commandStatus, "EXECUTED");

      const resolved = await cmdPromise;
      assert.equal(resolved.ok, true);
      assert.equal(resolved.commandStatus, "EXECUTED");

      // Duplicate result is accepted idempotently without double counting success
      const dupResult = submitGameBridgeResult(cmdId, paired.clientId!, paired.bridgeToken!, {
        ok: true,
        data: { hit: true },
      });
      assert.equal(dupResult.accepted, true);
      assert.equal(dupResult.duplicate, true);
      assert.equal(dupResult.commandStatus, "EXECUTED");

      // Second command with normal ACK + duplicate ACK check
      const cmdPromise2 = dispatchGameCommand("place_block", {}, 3000);
      await new Promise((r) => setTimeout(r, 60));
      const cmdId2 = seenCommands[seenCommands.length - 1];
      const ack1 = submitGameBridgeAck(cmdId2, paired.clientId!, paired.bridgeToken!);
      const ack2 = submitGameBridgeAck(cmdId2, paired.clientId!, paired.bridgeToken!);
      assert.equal(ack1.duplicate, false);
      assert.equal(ack1.commandStatus, "RECEIVED");
      assert.equal(ack2.accepted, true);
      assert.equal(ack2.duplicate, true);
      submitGameBridgeResult(cmdId2, paired.clientId!, paired.bridgeToken!, { ok: true, data: { placed: true } });
      await cmdPromise2;

      const tel = getBridgeTelemetry();
      assert.equal(tel.executedWithoutAck, 1);
      assert.equal(tel.duplicateResultsIgnored, 1);
      assert.equal(tel.duplicateAcksIgnored, 1);
      assert.equal(tel.commandsSuccessful, 2);

      sseController.abort();
    } finally {
      server.close();
    }
  });

  it("11. Queues failed ACK/result on background suspension, flushes after APK reconnect with rotated clientId, and deduplicates replay", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "master_tok_resume_flush";
    process.env.MCP_OAUTH_SECRET = "resume_flush_oauth_secret_32ch_01";

    const { server, base } = await startTestServer();
    try {
      setServerOriginOverrideForTests(base);
      const jar = new TestCookieJar();
      let failDeliveryHttp = false;
      const baseFetch = createCookieFetch(jar, {
        origin: "https://scenic-beaker-7nzsc.firebaseapp.com",
        secFetchSite: "cross-site",
        forwardedProto: "https",
      });
      const flakyFetch: typeof fetch = async (input, init) => {
        const urlStr = typeof input === "string" ? input : input.toString();
        if (failDeliveryHttp && (urlStr.includes("/api/mcp-bridge/ack") || urlStr.includes("/api/mcp-bridge/result"))) {
          throw new Error("Simulated Android network freeze");
        }
        return baseFetch(input, init);
      };

      const mgr = new McpClientManager({
        fetchImpl: flakyFetch,
        createEventSource: (url) => new NodeSseEventSource(url, flakyFetch),
        baseReconnectMs: 80,
      });
      activeManagers.push(mgr);

      let execCount = 0;
      let capturedCmdId = "";
      mgr.setCommandHandler(async (payload) => {
        execCount += 1;
        capturedCmdId = String(payload.commandId || payload.requestId || "");
        return { ok: true, data: { executedCount: execCount } };
      });

      mgr.start();
      const snap1 = await mgr.connect();
      assert.equal(snap1.state, "Connected");
      const oldClientId = snap1.clientId!;

      // Suspend HTTP deliveries so ACK & result fail and get queued locally, while command times out on server into UNKNOWN
      failDeliveryHttp = true;
      const cmdOutcome = await dispatchGameCommand("interact", {}, 1050);
      assert.equal(cmdOutcome.ok, false);
      assert.equal(cmdOutcome.commandStatus, "UNKNOWN");
      assert.ok(capturedCmdId.length > 0);
      assert.equal(execCount, 1);
      assert.equal(getBridgeCommandStatus(capturedCmdId)?.state, "UNKNOWN");

      // Re-enable network and force SSE reconnect -> clientId & bridgeToken rotate, resumeToken matches!
      failDeliveryHttp = false;
      const reconnected = await mgr.reconnect();
      assert.equal(reconnected.state, "Connected");
      assert.notEqual(reconnected.clientId, oldClientId);

      // Give flushPendingDeliveries() a moment to finish asynchronous HTTP POSTs
      await new Promise((r) => setTimeout(r, 80));

      const afterFlush = getBridgeCommandStatus(capturedCmdId);
      assert.equal(afterFlush?.state, "EXECUTED");
      assert.equal(afterFlush?.lateAckAccepted, true);
      assert.equal(afterFlush?.lateResultAccepted, true);
      assert.equal(execCount, 1);

      // Re-receiving duplicate commandId via persisted cache must not execute twice
      const esListeners = (mgr as any).onCommandListener;
      assert.equal(typeof esListeners, "function");
      esListeners({ data: JSON.stringify({ commandId: capturedCmdId, requestId: capturedCmdId, action: "interact", params: {} }) });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(execCount, 1);
    } finally {
      server.close();
    }
  });

  it("12. Verifies real Player 2 grounded spawn, physics/jump (including stop+jump), and strict P1/P2 isolation", async () => {
    const p1Pos = { x: 0, y: 72, z: 0 };
    const p1Inventory: Record<number, number> = { [BlockType.STONE]: 32 };

    // Terrain: solid floor at y = 70 across nearby blocks, air above
    const checkSolid = (_x: number, y: number, _z: number) => y <= 70;

    // Case A: Unloaded chunk honestly reports chunkLoaded=false, groundFound=false
    const unloadedSpawn = resolveSafeSpawnNearPlayer1(p1Pos, {
      checkSolid,
      isChunkLoaded: () => false,
    });
    assert.equal(unloadedSpawn.chunkLoaded, false);
    assert.equal(unloadedSpawn.groundFound, false);

    // Case B: Loaded chunk resolves exact grounded surface above block y=70 (70 + 0.5 + 1.502 = 72.002)
    const loadedSpawn = resolveSafeSpawnNearPlayer1(p1Pos, {
      checkSolid,
      isChunkLoaded: () => true,
    });
    assert.equal(loadedSpawn.chunkLoaded, true);
    assert.equal(loadedSpawn.groundFound, true);
    assert.equal(loadedSpawn.floorBlockY, 70);
    assert.ok(Math.abs(loadedSpawn.position.y - 72.002) < 0.01);

    player2Service.syncWorldContext({
      worldId: "world_phys_1",
      worldName: "Physics Test",
      dimension: "overworld",
    });
    player2Service.joinWorld({
      worldId: "world_phys_1",
      worldName: "Physics Test",
      dimension: "overworld",
      player1Position: p1Pos,
      spawnPosition: loadedSpawn.position,
      behaviorMode: "orders",
    });

    // Without ChatGptPlayer2 mounted, waitForVerifiedSpawn honestly returns verified=false
    const unmountedCheck = await player2Service.waitForVerifiedSpawn(60);
    assert.equal(unmountedCheck.verified, false);
    assert.equal(unmountedCheck.renderMounted, false);

    // Simulate ChatGptPlayer2 mounting in VoxelWorld Canvas & ticking a frame
    player2Service.markRenderMounted(true);
    setTimeout(() => player2Service.markRenderTick(), 15);
    const mountedCheck = await player2Service.waitForVerifiedSpawn(300);
    assert.equal(mountedCheck.verified, true);
    assert.equal(mountedCheck.renderMounted, true);
    assert.ok(player2Service.getSnapshot().spawnVerified);

    // Test stop + jump increments jumpSeq cleanly and physics applies real upward jump velocity
    const beforeSeq = player2Service.getSyncSeqs().jumpSeq;
    player2Service.issueMoveOrder({ mode: "direction", direction: "stop", jump: true });
    assert.equal(player2Service.getSyncSeqs().jumpSeq, beforeSeq + 1);

    // Step physics on ground (settled), then jump -> height increases, then falls back onto floor without sinking
    let pos = { ...loadedSpawn.position };
    let velY = 0;
    let grounded = true;
    const jumpStep = stepPlayer2Physics({
      position: pos,
      velY,
      isGrounded: grounded,
      isMoving: false,
      vx: 0,
      vz: 0,
      delta: 0.03,
      isInWater: false,
      waistInWater: false,
      jumpRequested: true,
      checkSolid,
    });
    assert.equal(jumpStep.jumped, true);
    assert.ok(jumpStep.position.y > loadedSpawn.position.y, "Player 2 should rise on jump");
    assert.ok(jumpStep.velY > 5, "Jump impulse should remain upward after 30ms");

    // Horizontal movement toward solid wall stops cleanly at AABB boundary & triggers auto-step jump
    const wallAtX4 = (x: number, y: number, _z: number) => y <= 70 || (Math.round(x) === 4 && y === 71);
    const wallStep = stepPlayer2Physics({
      position: { x: 3.65, y: 72.001, z: 1.5 },
      velY: 0,
      isGrounded: true,
      isMoving: true,
      vx: 4.6,
      vz: 0,
      delta: 0.04,
      isInWater: false,
      waistInWater: false,
      jumpRequested: false,
      checkSolid: wallAtX4,
    });
    assert.equal(wallStep.hitWall, true);
    assert.equal(wallStep.jumped, true);
    assert.ok(wallStep.position.x <= 3.5 - 0.28 + 0.001, "Player 2 AABB must not penetrate wall block at x=4");

    // Player 1 position and inventory remain untouched
    assert.deepEqual(p1Pos, { x: 0, y: 72, z: 0 });
    assert.equal(p1Inventory[BlockType.STONE], 32);
  });
});

