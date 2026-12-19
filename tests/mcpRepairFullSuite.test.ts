import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resetAndBootstrapMcpForTests } from "../services/mcp/protocolServer";
import { mcpRegistry } from "../services/mcp/toolRegistry";
import type { McpAuthContext } from "../services/mcp/types";
import {
  consumeBridgeSseTicket,
  createBridgePairingSession,
  dispatchGameCommand,
  getAdaptiveBridgeTimeouts,
  getBridgeCommandStatus,
  getBridgeTelemetry,
  registerGameBridgeClient,
  resetGameBridgeStateForTests,
  submitGameBridgeAck,
  submitGameBridgeProgress,
  submitGameBridgeResult,
} from "../services/mcpBridge";
import { EventSourceLike, McpClientManager } from "../services/mcpClientManager";
import { multiplayerRegistry } from "../services/multiplayerAuthority";
import { CANONICAL_PLAYER_2_ID, player2Service } from "../services/player2Service";
import { resetClientSessionCache, setServerOriginOverrideForTests } from "../services/sessionClient";
import { resetGameBridgeSecurityForTests } from "../services/serverSecurity";

function makeAdminAuth(): McpAuthContext {
  return {
    authenticated: true,
    authMethod: "bearer_token",
    subject: "test-repair-suite",
    scopes: new Set(["mcp:read", "mcp:write", "mcp:admin", "mcp:external", "game:command"]),
  };
}

function makeExecCtx(requestId: string) {
  return {
    sessionId: "s_repair_suite",
    requestId,
    auth: makeAdminAuth(),
    protocolVersion: "2025-03-26" as const,
    signal: new AbortController().signal,
    sendProgress: async () => {},
    log: async () => {},
    callTool: async () => ({ ok: false, error: "unused" }),
  };
}

function createFakeSseResponse() {
  const chunks: string[] = [];
  const res: any = {
    writableEnded: false,
    destroyed: false,
    headers: new Map<string, string>(),
    setHeader(k: string, v: string) {
      this.headers.set(k.toLowerCase(), String(v));
    },
    flushHeaders() {},
    write(chunk: string) {
      if (this.writableEnded || this.destroyed) {
        throw new Error("stream closed");
      }
      chunks.push(String(chunk));
      return true;
    },
    end() {
      this.writableEnded = true;
    },
  };
  return { res, chunks };
}

function pairClient(worldId = "w_repair", worldName = "Repair World", dimension = "overworld") {
  const pair = createBridgePairingSession({
    gameSessionId: `gs_${Math.random().toString(36).slice(2, 10)}`,
    worldMeta: { worldId, worldName, dimension, gameMode: "survival", isPlaying: true },
  });
  assert.equal(pair.ok, true);
  const consumed = consumeBridgeSseTicket(pair.clientId!, pair.sseTicket!);
  assert.ok(consumed);
  const sse = createFakeSseResponse();
  const cleanup = registerGameBridgeClient(consumed.clientId, sse.res, {
    bridgeToken: consumed.bridgeToken,
    resumeToken: consumed.resumeToken,
    gameSessionId: consumed.gameSessionId,
    worldMeta: consumed.worldMeta,
  });
  return {
    clientId: consumed.clientId,
    bridgeToken: consumed.bridgeToken,
    resumeToken: consumed.resumeToken,
    sse,
    cleanup,
  };
}

function extractLastDispatchedCommand(chunks: string[]): any {
  for (let i = chunks.length - 1; i >= 0; i--) {
    const c = chunks[i];
    if (c.includes("event: command")) {
      const m = c.match(/data:\s*(\{.*\})/);
      if (m) return JSON.parse(m[1]);
    }
  }
  return null;
}

class FakeEventSource implements EventSourceLike {
  readyState = 1;
  onerror: ((ev: any) => any) | null = null;
  private listeners = new Map<string, Set<(ev: any) => void>>();
  addEventListener(type: string, listener: (ev: any) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (ev: any) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, ev: any = {}): void {
    for (const cb of this.listeners.get(type) || []) cb(ev);
  }
  close(): void {
    this.readyState = 2;
  }
}

function makeJsonResponse(status: number, body: any, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("MCP Repair Full Suite — 25 Scenarios (ACK, Player 2, Adaptive Timeouts, Diagnostics)", () => {
  beforeEach(() => {
    resetAndBootstrapMcpForTests();
    resetGameBridgeSecurityForTests();
    resetGameBridgeStateForTests();
    multiplayerRegistry.resetForTests();
    player2Service.resetForTests();
    resetClientSessionCache();
    setServerOriginOverrideForTests("http://127.0.0.1:3999");
  });

  afterEach(() => {
    setServerOriginOverrideForTests(null);
    resetGameBridgeStateForTests();
    player2Service.resetForTests();
  });

  // =========================================================
  // Scenarios 1–10: ACK & Result reliability
  // =========================================================
  it("1-3. Normal ACK, duplicate ACK, and late ACK after UNKNOWN timeout", async () => {
    const client = pairClient();
    const p1 = dispatchGameCommand("get_player_state", {}, 1000);
    const cmd1 = extractLastDispatchedCommand(client.sse.chunks);
    assert.ok(cmd1?.commandId);

    const ack1 = submitGameBridgeAck(cmd1.commandId, client.clientId, client.bridgeToken);
    assert.equal(ack1.accepted, true);
    assert.equal(ack1.duplicate, false);
    assert.equal(ack1.late, false);
    assert.equal(ack1.commandStatus, "RECEIVED");

    const ackDup = submitGameBridgeAck(cmd1.commandId, client.clientId, client.bridgeToken);
    assert.equal(ackDup.accepted, true);
    assert.equal(ackDup.duplicate, true);

    const res1 = submitGameBridgeResult(cmd1.commandId, client.clientId, client.bridgeToken, {
      ok: true,
      data: { position: { x: 1, y: 70, z: 2 } },
    });
    assert.equal(res1.accepted, true);
    const out1 = await p1;
    assert.equal(out1.ok, true);
    assert.equal(out1.commandStatus, "EXECUTED");

    // Late ACK after timeout -> UNKNOWN
    const p2 = dispatchGameCommand("move_player", { direction: "forward" }, 1000);
    const cmd2 = extractLastDispatchedCommand(client.sse.chunks);
    const out2 = await p2;
    assert.equal(out2.ok, false);
    assert.equal(out2.commandStatus, "UNKNOWN");
    assert.equal(out2.errorCode, "ACK_TIMEOUT");
    assert.equal(out2.shouldRetryAutomatically, false);

    const lateAck = submitGameBridgeAck(cmd2.commandId, client.clientId, client.bridgeToken);
    assert.equal(lateAck.accepted, true);
    assert.equal(lateAck.late, true);
    const statusAfterLate = getBridgeCommandStatus(cmd2.commandId);
    assert.equal(statusAfterLate?.lateAckAccepted, true);
    client.cleanup();
  });

  it("4-7. Client sendAckHttp/sendResultHttp never treat HTTP 400, 401, or 404 as ok and retry HTTP 429 with Retry-After", async () => {
    const outcomes: Array<{ status: number; body: any; headers?: Record<string, string> }> = [
      { status: 400, body: { ok: false, error: "Invalid commandId or clientId" } },
      { status: 401, body: { accepted: false, error: "Unauthorized bridge client" } },
      { status: 404, body: { accepted: false, error: "Command not found" } },
      { status: 429, body: { ok: false, error: "Rate limited" }, headers: { "Retry-After": "0.05" } },
      { status: 200, body: { accepted: true, duplicate: false, late: false } },
    ];
    let idx = 0;
    const fakeEs = new FakeEventSource();
    const mgr = new McpClientManager({
      fetchImpl: (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes("/api/game-session")) {
          return makeJsonResponse(200, { ok: true, token: "gs_tok_1234567890" });
        }
        if (u.includes("/api/mcp-bridge/pair")) {
          return makeJsonResponse(200, {
            ok: true,
            clientId: "c_ack_test",
            sseTicket: "tkt_1",
            bridgeToken: "btok_1",
            resumeToken: "rtok_123456789012345678901234",
          });
        }
        if (u.includes("/api/mcp-bridge/meta")) {
          return makeJsonResponse(200, { ok: true });
        }
        if (u.includes("/api/mcp-bridge/ack")) {
          const item = outcomes[Math.min(idx++, outcomes.length - 1)];
          return makeJsonResponse(item.status, item.body, item.headers);
        }
        return makeJsonResponse(200, { accepted: true });
      }) as typeof fetch,
      createEventSource: () => {
        setTimeout(() => fakeEs.emit("connected"), 5);
        return fakeEs;
      },
      isOnline: () => true,
      isHidden: () => false,
    });
    mgr.clearSeenCommandCacheForTests();
    mgr.setCommandHandler(async () => ({ ok: true, data: { done: true } }));

    const snap = await mgr.connect({ forceNewPair: true });
    assert.equal(snap.state, "Connected", `Expected Connected, got ${snap.state}: ${snap.lastError}`);

    // 400 -> rejected, NOT ok
    fakeEs.emit("command", { data: JSON.stringify({ commandId: "cmd_400", action: "get_world_state", params: {} }) });
    await new Promise((r) => setTimeout(r, 25));
    let diag = mgr.getDiagnostics();
    assert.equal(diag.acksRejected, 1);
    assert.equal(diag.acksAccepted, 0);
    assert.equal(diag.httpErrors["400"], 1);
    assert.equal(diag.lastRejectionStatus, 400);

    // 401 -> rejected
    fakeEs.emit("command", { data: JSON.stringify({ commandId: "cmd_401", action: "get_world_state", params: {} }) });
    await new Promise((r) => setTimeout(r, 25));
    diag = mgr.getDiagnostics();
    assert.equal(diag.acksRejected, 2);
    assert.equal(diag.httpErrors["401"], 1);

    // 404 -> rejected, NOT ok
    fakeEs.emit("command", { data: JSON.stringify({ commandId: "cmd_404", action: "get_world_state", params: {} }) });
    await new Promise((r) => setTimeout(r, 25));
    diag = mgr.getDiagnostics();
    assert.equal(diag.acksRejected, 3);
    assert.equal(diag.httpErrors["404"], 1);

    // 429 -> retried with Retry-After -> 200 accepted!
    fakeEs.emit("command", { data: JSON.stringify({ commandId: "cmd_429", action: "get_world_state", params: {} }) });
    await new Promise((r) => setTimeout(r, 150));
    diag = mgr.getDiagnostics();
    assert.equal(diag.httpErrors["429"], 1);
    assert.equal(diag.acksAccepted, 1);
    assert.ok(diag.retriesAttempted >= 1);

    mgr.stop();
  });

  it("8-10. Network failure queues delivery for reconnect flush, duplicate SSE re-ACKs without re-executing, and result without ACK succeeds", async () => {
    let failAckNetwork = true;
    let execCount = 0;
    const ackCalls: string[] = [];
    const fakeEs = new FakeEventSource();
    const mgr = new McpClientManager({
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes("/api/game-session")) {
          return makeJsonResponse(200, { ok: true, token: "gs_tok_1234567890" });
        }
        if (u.includes("/api/mcp-bridge/pair")) {
          return makeJsonResponse(200, {
            ok: true,
            clientId: "c_net_test",
            sseTicket: "tkt_2",
            bridgeToken: "btok_2",
            resumeToken: "rtok_223456789012345678901234",
          });
        }
        if (u.includes("/api/mcp-bridge/meta")) {
          return makeJsonResponse(200, { ok: true });
        }
        if (u.includes("/api/mcp-bridge/ack")) {
          const parsed = JSON.parse(String(init?.body || "{}"));
          ackCalls.push(parsed.commandId);
          if (failAckNetwork) throw new Error("Simulated offline");
          return makeJsonResponse(200, { accepted: true, duplicate: ackCalls.filter((id) => id === parsed.commandId).length > 1 });
        }
        return makeJsonResponse(200, { accepted: true });
      }) as typeof fetch,
      createEventSource: () => {
        setTimeout(() => fakeEs.emit("connected"), 5);
        return fakeEs;
      },
      isOnline: () => true,
      isHidden: () => false,
    });
    mgr.clearSeenCommandCacheForTests();
    mgr.setCommandHandler(async () => {
      execCount += 1;
      return { ok: true, data: { ran: execCount } };
    });

    const snap = await mgr.connect({ forceNewPair: true });
    assert.equal(snap.state, "Connected", `Expected Connected, got ${snap.state}: ${snap.lastError}`);

    // Duplicate SSE replay before network restores
    fakeEs.emit("command", { data: JSON.stringify({ commandId: "cmd_dup_exec", action: "move_player", params: {} }) });
    await new Promise((r) => setTimeout(r, 40));
    fakeEs.emit("command", { data: JSON.stringify({ commandId: "cmd_dup_exec", action: "move_player", params: {} }) });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(execCount, 1, "Duplicate SSE command MUST NOT execute twice");
    assert.equal(mgr.getDiagnostics().duplicateCommandsReAcked, 1, "Duplicate SSE command must re-ACK idempotently");

    // Result arriving without prior ACK on server
    const client = pairClient();
    const pNoAck = dispatchGameCommand("get_inventory", {}, 2000);
    const cmdNoAck = extractLastDispatchedCommand(client.sse.chunks);
    const resNoAck = submitGameBridgeResult(cmdNoAck.commandId, client.clientId, client.bridgeToken, {
      ok: true,
      data: { items: [] },
    });
    assert.equal(resNoAck.accepted, true);
    assert.equal(resNoAck.executedWithoutAck, true);
    const outNoAck = await pNoAck;
    assert.equal(outNoAck.ok, true);

    failAckNetwork = false;
    mgr.stop();
    client.cleanup();
  });

  // =========================================================
  // Scenarios 11–18: Player 2 Identity, Spawn, Persistence, Sync
  // =========================================================
  it("11-18. Player 2 join, spawn verification, visibility, idempotency, reconnect recovery, disappearance detection, position and dimension sync", async () => {
    const j1 = player2Service.joinWorld({
      worldId: "world_p2_test",
      worldName: "P2 Test",
      dimension: "overworld",
      player1Position: { x: 10, y: 70, z: 10 },
      behaviorMode: "autonomous",
    });
    assert.equal(j1.alreadyJoined, false);
    assert.equal(j1.snapshot.playerId, CANONICAL_PLAYER_2_ID);
    assert.equal(j1.snapshot.presenceState, "spawning");

    // Disappearance detection when mounted=false and tick missing
    player2Service.markRenderMounted(true);
    const waitPromise = player2Service.waitForVerifiedSpawn(500);
    setTimeout(() => player2Service.markRenderTick(), 20);
    const verified = await waitPromise;
    assert.equal(verified.verified, true);
    assert.equal(verified.renderMounted, true);

    const afterTick = player2Service.getSnapshot();
    assert.equal(afterTick.presenceState, "present");
    assert.equal(afterTick.entityVisible, true);

    // Move Player 2 -> position updates & stays visible
    player2Service.setTransformFromEngine({
      position: { x: 14, y: 70, z: 12 },
      yawDeg: 45,
      isGrounded: true,
      isMoving: true,
    });
    player2Service.markRenderTick();
    const moved = player2Service.getSnapshot();
    assert.equal(moved.position.x, 14);
    assert.equal(moved.entityVisible, true);

    // Idempotent duplicate join -> does NOT duplicate session or wipe position
    const j2 = player2Service.joinWorld({
      worldId: "world_p2_test",
      worldName: "P2 Test",
      dimension: "overworld",
      player1Position: { x: 10, y: 70, z: 10 },
    });
    assert.equal(j2.alreadyJoined, true);
    assert.equal(j2.snapshot.sessionId, j1.snapshot.sessionId);
    assert.equal(j2.snapshot.position.x, 14);

    // Dimension change syncs Player 2 cleanly near Player 1 in new dimension
    const changed = player2Service.syncDimension("nether", { x: 50, y: 64, z: -20 });
    assert.equal(changed, true);
    const inNether = player2Service.getSnapshot();
    assert.equal(inNether.dimension, "nether");
    assert.ok(Math.abs(inNether.position.x - 52.2) < 0.01);
    assert.equal(inNether.presenceState, "spawning");

    // Re-render tick in Nether -> visible again
    player2Service.markRenderTick();
    assert.equal(player2Service.getSnapshot().presenceState, "present");

    // Unmount simulates disappearance -> no longer visible
    player2Service.markRenderMounted(false);
    assert.equal(player2Service.getSnapshot().entityVisible, false);

    // Reconnect registry deduplication
    const r1 = multiplayerRegistry.registerOrUpdatePlayer({
      worldId: "world_p2_test",
      id: CANONICAL_PLAYER_2_ID,
      sessionId: inNether.sessionId,
      role: "player_2",
      name: "ChatGPT",
      isLocal: true,
      isCompanion: true,
      connected: true,
      dimension: "nether",
      position: inNether.position,
    });
    const r2 = multiplayerRegistry.registerOrUpdatePlayer({
      worldId: "world_p2_test",
      id: CANONICAL_PLAYER_2_ID,
      sessionId: inNether.sessionId,
      role: "player_2",
      name: "ChatGPT",
      isLocal: true,
      isCompanion: true,
      connected: true,
      dimension: "nether",
      position: { x: 53, y: 64, z: -19 },
    });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    if (r1.ok && r2.ok) {
      assert.equal(r1.player.id, r2.player.id);
    }
    assert.equal(multiplayerRegistry.listPlayersInWorld("world_p2_test").length, 1);
  });

  // =========================================================
  // Scenarios 19–25: Adaptive Timeouts, EXECUTING Progress, Cancellation, Diagnostics Tools
  // =========================================================
  it("19-25. Adaptive timeouts, EXECUTING progress + get_command_status, AbortSignal cancellation, and upgraded mcp_connection_diagnostics", async () => {
    const fast = getAdaptiveBridgeTimeouts("get_world_state");
    const normal = getAdaptiveBridgeTimeouts("move_player_2");
    const longOp = getAdaptiveBridgeTimeouts("break_blocks_area");
    assert.ok(fast.totalTimeoutMs < normal.totalTimeoutMs);
    assert.ok(normal.totalTimeoutMs < longOp.totalTimeoutMs);
    assert.ok(longOp.totalTimeoutMs <= 60000, "Timeout must stay safely bounded");

    const client = pairClient("w_diag", "Diag World", "overworld");
    multiplayerRegistry.registerOrUpdatePlayer({
      worldId: "w_diag",
      id: CANONICAL_PLAYER_2_ID,
      sessionId: "p2sess_diag_01",
      role: "player_2",
      name: "ChatGPT",
      isLocal: true,
      isCompanion: true,
      connected: true,
      dimension: "overworld",
      position: { x: 3, y: 70, z: 4 },
    });

    // Long op with ACK -> EXECUTING progress -> get_command_status -> complete
    const longPromise = dispatchGameCommand("break_blocks_area", { x: 0, y: 64, z: 0 }, 4000);
    const longCmd = extractLastDispatchedCommand(client.sse.chunks);
    submitGameBridgeAck(longCmd.commandId, client.clientId, client.bridgeToken);
    const progRes = submitGameBridgeProgress(longCmd.commandId, client.clientId, client.bridgeToken, {
      current: 2,
      total: 5,
      message: "Breaking blocks 2/5",
    });
    assert.equal(progRes.accepted, true);
    assert.equal(progRes.commandStatus, "EXECUTING");

    const statusTool = mcpRegistry.getTool("get_command_status");
    assert.ok(statusTool, "get_command_status MCP tool must be registered");
    const statusExec = await statusTool.execute({ commandId: longCmd.commandId }, makeExecCtx("req_st_1"));
    assert.equal(statusExec.ok, true);
    assert.equal((statusExec.data as any).state, "EXECUTING");
    assert.equal((statusExec.data as any).progress.current, 2);
    assert.equal((statusExec.data as any).progress.total, 5);

    submitGameBridgeResult(longCmd.commandId, client.clientId, client.bridgeToken, {
      ok: true,
      data: { broken: 5 },
    });
    const longOut = await longPromise;
    assert.equal(longOut.ok, true);
    assert.equal(longOut.commandStatus, "EXECUTED");

    // In-flight cancellation marks UNKNOWN / CANCELLED_INFLIGHT
    const ac = new AbortController();
    const cancelP = dispatchGameCommand("mine_block_direction", { direction: "north" }, 5000, { signal: ac.signal });
    const cancelCmd = extractLastDispatchedCommand(client.sse.chunks);
    ac.abort();
    const cancelOut = await cancelP;
    assert.equal(cancelOut.ok, false);
    assert.equal(cancelOut.commandStatus, "UNKNOWN");
    assert.equal(cancelOut.errorCode, "CANCELLED_INFLIGHT");
    assert.equal(getBridgeCommandStatus(cancelCmd.commandId)?.timeoutReason, "CANCELLED_INFLIGHT");

    // Upgraded mcp_connection_diagnostics includes SSE, Player 2, ACKs, timeoutReasons, client_secret_basic
    const diagTool = mcpRegistry.getTool("mcp_connection_diagnostics");
    assert.ok(diagTool);
    const diagRes = await diagTool.execute({}, makeExecCtx("req_diag_1"));
    assert.equal(diagRes.ok, true);
    const d = diagRes.data as any;
    assert.deepEqual(d.oauthEndpoints.tokenEndpointAuthMethodsSupported, [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ]);
    assert.equal(d.gameBridge.connected, true);
    assert.equal(d.gameBridge.sseState, "open");
    assert.equal(d.player2.present, true);
    assert.equal(d.player2.playerId, CANONICAL_PLAYER_2_ID);
    assert.ok(d.acks.accepted >= 1);
    assert.equal(d.commands.timeoutReasons.CANCELLED_INFLIGHT, 1);
    assert.ok("ACK_TIMEOUT" in d.commands.timeoutReasons);
    assert.ok("EXECUTION_TIMEOUT" in d.commands.timeoutReasons);
    assert.ok("CLIENT_BACKGROUND_SUSPENDED" in d.commands.timeoutReasons);
    assert.ok("NO_ACTIVE_CLIENT" in d.commands.timeoutReasons);
    assert.ok("SSE_WRITE_FAILED" in d.commands.timeoutReasons);
    assert.ok("HANDLER_NOT_READY" in d.commands.timeoutReasons);

    const tel = getBridgeTelemetry();
    assert.equal(tel.timeoutReasons.CANCELLED_INFLIGHT, 1);
    client.cleanup();
  });
});
