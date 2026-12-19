import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";
import {
  getUnifiedConnectionDetectorReport,
  recordMcpToolOutcome,
  recoverConnectionDetectorState,
  resetConnectionDetectorForTests,
} from "../services/mcp/connectionDetector";
import {
  handleOAuthAuthorizeGet,
  handleOAuthAuthorizePost,
  handleOAuthRegister,
  handleOAuthRevoke,
  handleOAuthToken,
  handleWellKnownAuthorizationServer,
  resetSelfOAuthStateForTests,
  verifySelfOAuthAccessToken,
} from "../services/mcp/oauthProvider";
import { handleMcpJsonRpc, resetAndBootstrapMcpForTests } from "../services/mcp/protocolServer";
import { mcpSessions } from "../services/mcp/sessionManager";
import { mcpRegistry } from "../services/mcp/toolRegistry";
import type { McpAuthContext } from "../services/mcp/types";
import {
  consumeBridgeSseTicket,
  createBridgePairingSession,
  dispatchGameCommand,
  getRecommendedBridgeTimeoutMs,
  registerGameBridgeClient,
  resetGameBridgeStateForTests,
} from "../services/mcpBridge";
import { multiplayerRegistry } from "../services/multiplayerAuthority";
import { CANONICAL_PLAYER_2_ID } from "../services/player2Service";
import { resetGameBridgeSecurityForTests } from "../services/serverSecurity";

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function makeAdminAuth(subject = "test-user"): McpAuthContext {
  return {
    authenticated: true,
    authMethod: "bearer_token",
    subject,
    scopes: new Set(["mcp:read", "mcp:write", "mcp:admin", "mcp:external", "game:command"]),
  };
}

function makeTestExecCtx(auth: McpAuthContext, requestId: string) {
  return {
    sessionId: "s_test",
    requestId,
    auth,
    protocolVersion: "2025-03-26" as const,
    signal: new AbortController().signal,
    sendProgress: async () => {},
    log: async () => {},
    callTool: async () => ({ ok: false, error: "unused" }),
  };
}

function createFakeSseResponse(): {
  res: any;
  chunks: string[];
  close: () => void;
} {
  const chunks: string[] = [];
  const res = {
    writableEnded: false,
    destroyed: false,
    headers: new Map<string, string>(),
    setHeader(k: string, v: string) {
      this.headers.set(k.toLowerCase(), String(v));
    },
    flushHeaders() {},
    write(chunk: string) {
      if (this.writableEnded || this.destroyed) return false;
      chunks.push(String(chunk));
      return true;
    },
    end() {
      this.writableEnded = true;
    },
  };
  return {
    res,
    chunks,
    close() {
      res.destroyed = true;
      res.writableEnded = true;
    },
  };
}

async function startOAuthTestServer() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.get("/.well-known/oauth-authorization-server", handleWellKnownAuthorizationServer);
  app.post("/oauth/register", handleOAuthRegister);
  app.get("/oauth/authorize", handleOAuthAuthorizeGet);
  app.post("/oauth/authorize", handleOAuthAuthorizePost);
  app.post("/oauth/token", handleOAuthToken);
  app.post("/oauth/revoke", handleOAuthRevoke);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("INFDEV MCP unified diagnostics, OAuth SELF, player registry & cancellation", () => {
  const prevEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ["MCP_OAUTH_PROVIDER", "MCP_OAUTH_SECRET", "MCP_AUTH_TOKEN", "APP_URL"]) {
      prevEnv[k] = process.env[k];
    }
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_OAUTH_SECRET = "test-secret-oauth-key-0123456789abcdef";
    process.env.MCP_AUTH_TOKEN = "test-mcp-auth-token-0123456789abcdef";
    delete process.env.APP_URL;

    resetSelfOAuthStateForTests();
    resetConnectionDetectorForTests();
    resetGameBridgeStateForTests();
    resetGameBridgeSecurityForTests();
    multiplayerRegistry.resetForTests();
    mcpSessions.resetForTests();
    resetAndBootstrapMcpForTests();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("supports client_secret_basic, RFC 8707 resource validation, trailing-slash normalization, CORS & HTML 401 retry", async () => {
    const srv = await startOAuthTestServer();
    try {
      process.env.APP_URL = `${srv.baseUrl}/`; // deliberate trailing slash

      // 1. Metadata advertises all 3 auth methods & normalized issuer
      const metaRes = await fetch(`${srv.baseUrl}/.well-known/oauth-authorization-server`);
      assert.equal(metaRes.status, 200);
      const meta = (await metaRes.json()) as any;
      assert.equal(meta.issuer, srv.baseUrl);
      assert.ok(meta.token_endpoint_auth_methods_supported.includes("none"));
      assert.ok(meta.token_endpoint_auth_methods_supported.includes("client_secret_post"));
      assert.ok(meta.token_endpoint_auth_methods_supported.includes("client_secret_basic"));

      // 2. Dynamic Client Registration returns CORS header
      const regRes = await fetch(`${srv.baseUrl}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "ChatGPT Connector Test",
          redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
          token_endpoint_auth_method: "client_secret_basic",
        }),
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.headers.get("access-control-allow-origin"), "*");
      const reg = (await regRes.json()) as any;
      assert.ok(reg.client_id);
      assert.ok(reg.client_secret);

      const { verifier, challenge } = createPkcePair();
      const targetResource = `${srv.baseUrl}/mcp`;

      // 3. Fetch authorize GET form to obtain valid CSRF token
      const authGetUrl = new URL(`${srv.baseUrl}/oauth/authorize`);
      authGetUrl.searchParams.set("response_type", "code");
      authGetUrl.searchParams.set("client_id", reg.client_id);
      authGetUrl.searchParams.set("redirect_uri", "https://chatgpt.com/connector_platform_oauth_redirect");
      authGetUrl.searchParams.set("state", "st_1");
      authGetUrl.searchParams.set("code_challenge", challenge);
      authGetUrl.searchParams.set("code_challenge_method", "S256");
      authGetUrl.searchParams.set("scope", "mcp:read mcp:write");
      authGetUrl.searchParams.set("resource", targetResource);
      const authFormRes = await fetch(authGetUrl.toString());
      assert.equal(authFormRes.status, 200);
      const authFormHtml = await authFormRes.text();
      const csrfMatch = authFormHtml.match(/name="csrf_token"\s+value="([^"]+)"/);
      assert.ok(csrfMatch && csrfMatch[1]);
      const csrfToken = csrfMatch[1];

      // Invalid secret on /oauth/authorize POST renders HTML 401 retry page
      const badAuthRes = await fetch(`${srv.baseUrl}/oauth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          client_id: reg.client_id,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          state: "st_1",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "mcp:read mcp:write",
          resource: targetResource,
          csrf_token: csrfToken,
          access_secret: "wrong-token-value",
        }),
      });
      assert.equal(badAuthRes.status, 401);
      assert.match(badAuthRes.headers.get("content-type") || "", /text\/html/i);
      const badHtml = await badAuthRes.text();
      assert.match(badHtml, /Authorization Denied/i);

      // 4. Valid secret returns authorization code redirect
      const okAuthRes = await fetch(`${srv.baseUrl}/oauth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          client_id: reg.client_id,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          state: "st_1",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "mcp:read mcp:write",
          resource: targetResource,
          csrf_token: csrfToken,
          access_secret: process.env.MCP_AUTH_TOKEN!,
        }),
      });
      assert.equal(okAuthRes.status, 302);
      const loc = new URL(okAuthRes.headers.get("location")!);
      const code = loc.searchParams.get("code")!;
      assert.ok(code);

      const basicHeader =
        "Basic " + Buffer.from(`${encodeURIComponent(reg.client_id)}:${encodeURIComponent(reg.client_secret)}`).toString("base64");

      // 5. Mismatched RFC 8707 resource is rejected
      const mismatchRes = await fetch(`${srv.baseUrl}/oauth/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: basicHeader,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          code_verifier: verifier,
          resource: "https://evil.example/mcp",
        }),
      });
      assert.equal(mismatchRes.status, 400);
      assert.equal(mismatchRes.headers.get("access-control-allow-origin"), "*");

      // 6. Correct Authorization: Basic exchange succeeds & verifies even with trailing slash issuer/audience
      const tokenRes = await fetch(`${srv.baseUrl}/oauth/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: basicHeader,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          code_verifier: verifier,
          resource: targetResource,
        }),
      });
      assert.equal(tokenRes.status, 200);
      assert.equal(tokenRes.headers.get("access-control-allow-origin"), "*");
      const tok = (await tokenRes.json()) as any;
      assert.ok(tok.access_token);

      const verified = verifySelfOAuthAccessToken(tok.access_token, {
        expectedIssuer: `${srv.baseUrl}/`,
        expectedAudience: `${targetResource}/`,
      });
      assert.ok(verified);
      assert.equal(verified!.clientId, reg.client_id);
    } finally {
      await srv.close();
    }
  });

  it("prevents false positive 'connected' state and transitions cleanly through disconnected -> authorizing -> connected -> error -> recovered", () => {
    // Initially disconnected
    let report = getUnifiedConnectionDetectorReport();
    assert.equal(report.chatgpt.state, "disconnected");
    assert.equal(report.gameBridge.state, "disconnected");

    // Creating a remote MCP session WITHOUT any successful tool call must stay 'authorizing' (no false positive!)
    const created = mcpSessions.createSession({
      transport: "streamable-http",
      auth: makeAdminAuth("chatgpt-client"),
    });
    assert.ok(created.sessionId);
    report = getUnifiedConnectionDetectorReport();
    assert.equal(report.chatgpt.state, "authorizing");
    assert.equal(report.chatgpt.details.toolResponsivenessVerified, false);

    // After a verified successful tool outcome -> connected
    recordMcpToolOutcome({
      toolName: "mcp_health_check",
      ok: true,
      durationMs: 12,
    });
    report = getUnifiedConnectionDetectorReport();
    assert.equal(report.chatgpt.state, "connected");
    assert.equal(report.chatgpt.details.toolResponsivenessVerified, true);

    // Non-infra validation error must NOT flip to error
    recordMcpToolOutcome({
      toolName: "get_player_info",
      ok: false,
      durationMs: 3,
      errorCode: "INVALID_PARAMS",
    });
    recordMcpToolOutcome({
      toolName: "get_player_info",
      ok: false,
      durationMs: 3,
      errorCode: "FORBIDDEN_SCOPE",
    });
    recordMcpToolOutcome({
      toolName: "get_player_info",
      ok: false,
      durationMs: 3,
      errorCode: "CONFIRMATION_REQUIRED",
    });
    assert.equal(getUnifiedConnectionDetectorReport().chatgpt.state, "connected");

    // 3 consecutive real failures -> error
    for (let i = 0; i < 3; i++) {
      recordMcpToolOutcome({
        toolName: "get_world_state",
        ok: false,
        durationMs: 25,
        error: "bridge_timeout",
        errorCode: "TIMEOUT",
      });
    }
    report = getUnifiedConnectionDetectorReport();
    assert.equal(report.chatgpt.state, "error");

    // Recovery clears error streak
    const recovered = recoverConnectionDetectorState();
    assert.equal(recovered.clearedToolErrorStreak, true);
    assert.equal(recovered.report.chatgpt.state, "connected");
  });

  it("unifies Player 1 and Player 2 in multiplayerRegistry without duplicates and validates playerId strictly", async () => {
    const worldId = "world_unified_1";
    multiplayerRegistry.registerOrUpdatePlayer({
      worldId,
      id: "p1_user",
      sessionId: "sess_p1",
      role: "player_1",
      name: "Lion",
      isLocal: true,
      isCompanion: false,
      connected: true,
      dimension: "overworld",
      position: { x: 1, y: 64, z: 2 },
    });
    multiplayerRegistry.registerOrUpdatePlayer({
      worldId,
      id: CANONICAL_PLAYER_2_ID,
      sessionId: "p2sess_abc",
      role: "player_2",
      name: "ChatGPT",
      isLocal: true,
      isCompanion: true,
      connected: true,
      dimension: "overworld",
      position: { x: 4, y: 64, z: 2 },
    });
    // Register Player 2 again with an updated session/position -> must deduplicate, not duplicate!
    multiplayerRegistry.registerOrUpdatePlayer({
      worldId,
      id: CANONICAL_PLAYER_2_ID,
      sessionId: "p2sess_xyz",
      role: "player_2",
      name: "ChatGPT",
      isLocal: true,
      isCompanion: true,
      connected: true,
      dimension: "overworld",
      position: { x: 6, y: 64, z: 3 },
    });

    const players = multiplayerRegistry.listPlayersInWorld(worldId);
    assert.equal(players.length, 2);
    const p2 = multiplayerRegistry.getPlayerById("p2sess_xyz");
    assert.ok(p2);
    assert.equal(p2!.id, CANONICAL_PLAYER_2_ID);
    assert.equal(p2!.position.x, 6);

    const auth = makeAdminAuth();
    // New tools registered
    assert.ok(mcpRegistry.getTool("get_connection_detector_status"));
    assert.ok(mcpRegistry.getTool("diagnose_game_bridge"));
    assert.ok(mcpRegistry.getTool("get_player_info"));

    // get_player_info succeeds via registry cache when bridge offline
    const okInfo = await mcpRegistry.executeTool(
      "get_player_info",
      { playerId: CANONICAL_PLAYER_2_ID },
      makeTestExecCtx(auth, "req_1")
    );
    assert.equal(okInfo.ok, true);
    assert.equal(okInfo.data.player.id, CANONICAL_PLAYER_2_ID);

    // get_player_info rejects unknown ID cleanly
    const badInfo = await mcpRegistry.executeTool(
      "get_player_info",
      { playerId: "ghost_999" },
      makeTestExecCtx(auth, "req_2")
    );
    assert.equal(badInfo.ok, false);
    assert.equal(badInfo.errorCode, "PLAYER_NOT_FOUND");

    // Player 2 tools reject mismatched playerId
    const mismatch = await mcpRegistry.executeTool(
      "get_player_2_status",
      { playerId: "wrong_player" },
      makeTestExecCtx(auth, "req_3")
    );
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.errorCode, "INVALID_PLAYER_ID");
  });

  it("applies tiered bridge timeouts and handles AbortSignal cancellation safely as UNKNOWN", async () => {
    assert.equal(getRecommendedBridgeTimeoutMs("get_world_state"), 6000);
    assert.equal(getRecommendedBridgeTimeoutMs("get_player_info"), 6000);
    assert.equal(getRecommendedBridgeTimeoutMs("join_world"), 12500);
    assert.equal(getRecommendedBridgeTimeoutMs("break_blocks_area"), 45000);

    const paired = createBridgePairingSession({
      gameSessionId: "gs_cancel_test",
      overrideLock: true,
      worldMeta: { worldId: "w_cancel", worldName: "CancelTest", isPlaying: true },
    });
    assert.equal(paired.ok, true);
    const consumed = consumeBridgeSseTicket(paired.clientId!, paired.sseTicket!);
    assert.ok(consumed);
    const fakeSse = createFakeSseResponse();
    const detach = registerGameBridgeClient(paired.clientId!, fakeSse.res, {
      bridgeToken: consumed!.bridgeToken,
      resumeToken: consumed!.resumeToken,
      gameSessionId: consumed!.gameSessionId,
      worldMeta: consumed!.worldMeta,
    });

    try {
      // Pre-aborted signal -> CANCELLED, never dispatched
      const preAborted = new AbortController();
      preAborted.abort("user_cancelled");
      const preRes = await dispatchGameCommand("get_world_state", {}, 5000, { signal: preAborted.signal });
      assert.equal(preRes.ok, false);
      assert.equal(preRes.errorCode, "CANCELLED");
      assert.equal(preRes.possiblyExecuted, false);

      // In-flight abort -> CANCELLED_INFLIGHT, UNKNOWN, no auto-retry
      const inflightCtrl = new AbortController();
      const promise = dispatchGameCommand("move_player_2", { direction: "forward" }, 5000, {
        signal: inflightCtrl.signal,
      });
      setTimeout(() => inflightCtrl.abort("client_cancel"), 20);
      const res = await promise;
      assert.equal(res.ok, false);
      assert.equal(res.errorCode, "CANCELLED_INFLIGHT");
      assert.equal(res.commandStatus, "UNKNOWN");
      assert.equal(res.possiblyExecuted, true);
      assert.equal(res.shouldRetryAutomatically, false);

      // Also verify handleMcpJsonRpc exposes new tools via tools/list
      const init = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } },
        },
        { transport: "streamable-http", auth: makeAdminAuth() }
      );
      const list = await handleMcpJsonRpc(
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        { sessionId: init.sessionId, transport: "streamable-http", auth: makeAdminAuth() }
      );
      const names = (list.response?.result?.tools || []).map((t: any) => t.name);
      assert.ok(names.includes("get_connection_detector_status"));
      assert.ok(names.includes("diagnose_game_bridge"));
      assert.ok(names.includes("get_player_info"));
    } finally {
      detach();
      fakeSse.close();
    }
  });
});
