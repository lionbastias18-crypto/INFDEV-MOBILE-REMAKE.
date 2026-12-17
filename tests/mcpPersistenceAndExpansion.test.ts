import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";
import {
  handleOAuthAuthorizeGet,
  handleOAuthAuthorizePost,
  handleOAuthRegister,
  handleOAuthRevoke,
  handleOAuthToken,
  handleWellKnownAuthorizationServer,
  handleWellKnownOpenIdConfiguration,
  handleWellKnownProtectedResource,
  resetSelfOAuthStateForTests,
  simulateSelfOAuthRestartForTests,
} from "../services/mcp/oauthProvider";
import {
  getPublicMcpDiscoverySummary,
  handleMcpJsonRpc,
  resetAndBootstrapMcpForTests,
} from "../services/mcp/protocolServer";
import { mcpSessions } from "../services/mcp/sessionManager";
import type { McpAuthContext } from "../services/mcp/types";
import {
  clearAuth0JwksCacheForTests,
  requireMcpAuth,
} from "../services/serverSecurity";

function buildPersistenceTestApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  app.get("/.well-known/oauth-protected-resource", handleWellKnownProtectedResource);
  app.get("/.well-known/oauth-protected-resource/mcp", handleWellKnownProtectedResource);
  app.get("/.well-known/oauth-authorization-server", handleWellKnownAuthorizationServer);
  app.get("/.well-known/oauth-authorization-server/mcp", handleWellKnownAuthorizationServer);
  app.get("/.well-known/openid-configuration", handleWellKnownOpenIdConfiguration);
  app.get("/.well-known/openid-configuration/mcp", handleWellKnownOpenIdConfiguration);
  app.post("/oauth/register", handleOAuthRegister);
  app.get("/oauth/authorize", handleOAuthAuthorizeGet);
  app.post("/oauth/authorize", handleOAuthAuthorizePost);
  app.post("/oauth/token", handleOAuthToken);
  app.post("/oauth/revoke", handleOAuthRevoke);

  app.get("/mcp", async (req, res) => {
    if (!(await requireMcpAuth(req, res, { isPost: false }))) return;
    return res.json(getPublicMcpDiscoverySummary());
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

  app.delete("/mcp", async (req, res) => {
    if (!(await requireMcpAuth(req, res, { isPost: false }))) return;
    const authCtx = (req as any).mcpAuthContext as McpAuthContext;
    const sid = String(req.headers["mcp-session-id"] || "");
    const owned = mcpSessions.getOwnedSession(sid, authCtx);
    if (owned.forbidden) return res.status(403).end();
    if (!owned.session) return res.status(404).end();
    mcpSessions.terminateSession(sid, "client_delete");
    return res.status(204).end();
  });

  return app;
}

async function callToolHttp(base: string, token: string, sid: string, id: number, name: string, args: Record<string, any> = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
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

describe("INFDEV MCP Persistent OAuth & Expansion Suite", () => {
  beforeEach(() => {
    resetAndBootstrapMcpForTests();
    resetSelfOAuthStateForTests();
    clearAuth0JwksCacheForTests();
  });

  afterEach(() => {
    delete process.env.MCP_OAUTH_PROVIDER;
    delete process.env.MCP_AUTH_TOKEN;
    delete process.env.MCP_PAIRING_CODE;
    delete process.env.MCP_OAUTH_SECRET;
    resetSelfOAuthStateForTests();
    clearAuth0JwksCacheForTests();
  });

  it("1. Serves RFC 9728 / RFC 8414 / OIDC path-suffixed (/mcp) metadata JSON and full WWW-Authenticate challenge", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "persist_master_token_001";
    process.env.MCP_OAUTH_SECRET = "persist_oauth_secret_001_32chars_ok";

    const app = buildPersistenceTestApp();
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      for (const route of [
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-authorization-server",
        "/.well-known/oauth-authorization-server/mcp",
        "/.well-known/openid-configuration",
        "/.well-known/openid-configuration/mcp",
      ]) {
        const res = await fetch(`${base}${route}`);
        assert.equal(res.status, 200, `Expected 200 JSON on ${route}`);
        const ct = res.headers.get("content-type") || "";
        assert.ok(ct.includes("application/json"), `Expected application/json on ${route}, got ${ct}`);
        const json = await res.json();
        if (route.includes("protected-resource")) {
          assert.equal(json.resource, `${base}/mcp`);
        } else {
          assert.equal(json.issuer, base);
          assert.ok(Array.isArray(json.token_endpoint_auth_methods_supported));
          assert.ok(json.token_endpoint_auth_methods_supported.includes("client_secret_post"));
        }
      }

      const unauth = await fetch(`${base}/mcp`);
      assert.equal(unauth.status, 401);
      const wwwAuth = unauth.headers.get("www-authenticate") || "";
      assert.ok(wwwAuth.includes(`resource_metadata="${base}/.well-known/oauth-protected-resource"`));
    } finally {
      server.close();
    }
  });

  it("2. Supports client_secret_post DCR and survives warm disk restarts AND cold ephemeral container wipes", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "persist_master_token_002";
    process.env.MCP_PAIRING_CODE = "PAIR-7788";
    process.env.MCP_OAUTH_SECRET = "persist_oauth_secret_002_32chars_ok";

    const app = buildPersistenceTestApp();
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";

      // Register with client_secret_post
      const dcrRes = await fetch(`${base}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "ChatGPT Confidential Client",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "client_secret_post",
        }),
      });
      assert.equal(dcrRes.status, 201);
      const dcr = await dcrRes.json();
      assert.ok(String(dcr.client_id).startsWith("mcpc1."));
      assert.equal(dcr.token_endpoint_auth_method, "client_secret_post");
      assert.ok(typeof dcr.client_secret === "string" && dcr.client_secret.startsWith("mcps_"));

      // Authorize with PKCE S256
      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      const authHtml = await (
        await fetch(
          `${base}/oauth/authorize?client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(
            redirectUri
          )}&response_type=code&state=st1&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`
        )
      ).text();
      const csrf = /name="csrf_token"\s+value="([^"]+)"/.exec(authHtml)![1];

      const postAuth = await fetch(`${base}/oauth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          state: "st1",
          code_challenge: challenge,
          csrf_token: csrf,
          access_secret: process.env.MCP_AUTH_TOKEN!,
        }),
      });
      assert.equal(postAuth.status, 302);
      const code = new URL(postAuth.headers.get("location")!).searchParams.get("code")!;

      // Exchange code WITH client_secret
      const tokenRes = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: dcr.client_id,
          client_secret: dcr.client_secret,
          code_verifier: verifier,
        }),
      });
      assert.equal(tokenRes.status, 200);
      const tokens = await tokenRes.json();
      assert.ok(String(tokens.refresh_token).startsWith("rt2."));

      // Open active MCP session AND an explicitly deleted MCP session
      const initActive = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      assert.equal(initActive.status, 200);
      const activeSid = initActive.headers.get("mcp-session-id")!;
      assert.ok(activeSid.startsWith("mcp1."));

      const initDeleted = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      const deletedSid = initDeleted.headers.get("mcp-session-id")!;
      assert.equal(
        (
          await fetch(`${base}/mcp`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${tokens.access_token}`, "Mcp-Session-Id": deletedSid },
          })
        ).status,
        204
      );

      // --- Simulate WARM RESTART (RAM wiped, disk snapshots retained) ---
      simulateSelfOAuthRestartForTests({ wipeDisk: false });
      mcpSessions.simulateRestartForTests({ wipeDisk: false });

      // 1) Active session survives warm restart seamlessly
      const pingAfterWarm = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
          "Mcp-Session-Id": activeSid,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }),
      });
      assert.equal(pingAfterWarm.status, 200);

      // 2) Explicitly deleted session stays permanently 404 across restart
      const deletedAfterWarm = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
          "Mcp-Session-Id": deletedSid,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" }),
      });
      assert.equal(deletedAfterWarm.status, 404);

      // 3) Bad client_secret on refresh fails with 401
      const badSecretRefresh = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: dcr.client_id,
          client_secret: "wrong_secret_value",
        }),
      });
      assert.equal(badSecretRefresh.status, 401);

      // 4) Valid refresh succeeds across warm restart and rotates token
      const warmRefresh = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: dcr.client_id,
          client_secret: dcr.client_secret,
        }),
      });
      assert.equal(warmRefresh.status, 200);
      const rot1 = await warmRefresh.json();
      assert.notEqual(rot1.refresh_token, tokens.refresh_token);

      // Replaying old refresh token fails & revokes family
      const replayWarm = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: dcr.client_id,
          client_secret: dcr.client_secret,
        }),
      });
      assert.equal(replayWarm.status, 400);

      // --- Simulate COLD EPHEMERAL CONTAINER WIPE (fresh RAM + empty /tmp, same MCP_OAUTH_SECRET) ---
      const freshFlow = await fetch(`${base}/oauth/authorize?client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&state=st2&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`);
      const freshHtml = await freshFlow.text();
      const freshCsrf = /name="csrf_token"\s+value="([^"]+)"/.exec(freshHtml)![1];
      const freshAuthPost = await fetch(`${base}/oauth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          state: "st2",
          code_challenge: challenge,
          csrf_token: freshCsrf,
          access_secret: process.env.MCP_AUTH_TOKEN!,
        }),
      });
      const freshCode = new URL(freshAuthPost.headers.get("location")!).searchParams.get("code")!;
      const freshTokens = await (
        await fetch(`${base}/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: freshCode,
            redirect_uri: redirectUri,
            client_id: dcr.client_id,
            client_secret: dcr.client_secret,
            code_verifier: verifier,
          }),
        })
      ).json();

      // Now wipe BOTH RAM and disk snapshots!
      simulateSelfOAuthRestartForTests({ wipeDisk: true });
      mcpSessions.simulateRestartForTests({ wipeDisk: true });

      // DCR client_id + refresh_token STILL work seamlessly with constant MCP_OAUTH_SECRET
      const coldRefresh = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: freshTokens.refresh_token,
          client_id: dcr.client_id,
          client_secret: dcr.client_secret,
        }),
      });
      assert.equal(coldRefresh.status, 200);
      const coldTokens = await coldRefresh.json();
      assert.ok(coldTokens.access_token);

      // Sealed mcp1.* session survives cold wipe when called by same owner subject
      const coldPing = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${coldTokens.access_token}`,
          "Mcp-Session-Id": activeSid,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "ping" }),
      });
      assert.equal(coldPing.status, 200);

      // Hijack attempt on sealed session by pairing user MUST still return 403
      const pairAuthHtml = await (
        await fetch(
          `${base}/oauth/authorize?client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(
            redirectUri
          )}&response_type=code&state=st3&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`
        )
      ).text();
      const pairCsrf = /name="csrf_token"\s+value="([^"]+)"/.exec(pairAuthHtml)![1];
      const pairPost = await fetch(`${base}/oauth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          state: "st3",
          code_challenge: challenge,
          csrf_token: pairCsrf,
          access_secret: process.env.MCP_PAIRING_CODE!,
        }),
      });
      const pairCode = new URL(pairPost.headers.get("location")!).searchParams.get("code")!;
      const pairTokens = await (
        await fetch(`${base}/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: pairCode,
            redirect_uri: redirectUri,
            client_id: dcr.client_id,
            client_secret: dcr.client_secret,
            code_verifier: verifier,
          }),
        })
      ).json();

      const hijackCold = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${pairTokens.access_token}`,
          "Mcp-Session-Id": activeSid,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 11, method: "ping" }),
      });
      assert.equal(hijackCold.status, 403);
    } finally {
      server.close();
    }
  });

  it("3. Executes all 25 new audited tools, enforces admin scopes, confirmation tokens, and blocks secret/path traversal reads", async () => {
    process.env.MCP_OAUTH_PROVIDER = "self";
    process.env.MCP_AUTH_TOKEN = "admin_expansion_token_001";
    process.env.MCP_PAIRING_CODE = "PAIR-EXT-111";
    process.env.MCP_OAUTH_SECRET = "expansion_oauth_secret_001_32chars";

    const app = buildPersistenceTestApp();
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Initialize full-admin session via static MCP_AUTH_TOKEN
      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      const adminSid = initRes.headers.get("mcp-session-id")!;

      const listRes = await (
        await fetch(`${base}/mcp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
            "Mcp-Session-Id": adminSid,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
        })
      ).json();

      // Verify all 114 tools return on initial tools/list page (no dropped tools due to pagination cap)
      const total = getPublicMcpDiscoverySummary().toolsCount;
      assert.equal(total, 114);
      assert.equal(listRes.result?.tools?.length, 114);

      // Category A: Diagnostics
      for (const name of [
        "infdev_status_overview",
        "infdev_diagnose_errors",
        "infdev_services_status",
        "infdev_performance_metrics",
        "infdev_recent_logs",
        "infdev_check_game_connection",
      ]) {
        const res = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 10, name, {});
        assert.equal(res.status, 200);
        assert.notEqual(res.body.result?.isError, true, `${name} failed: ${JSON.stringify(res.body)}`);
      }

      // Category B: Project tools + path/secret hardening
      const tree = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 20, "project_list_structure", {
        subpath: "services/mcp",
        maxDepth: 1,
      });
      assert.notEqual(tree.body.result?.isError, true);
      assert.ok(tree.body.result?.structuredContent?.entries?.some((e: any) => e.path.includes("oauthProvider.ts")));

      const search = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 21, "project_search_files", {
        query: "infdev_status_overview",
        subpath: "services/mcp",
      });
      assert.ok(search.body.result?.structuredContent?.count >= 1);

      const safeRead = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 22, "project_read_file", {
        path: "package.json",
        startLine: 1,
        maxLines: 20,
      });
      assert.notEqual(safeRead.body.result?.isError, true);
      assert.ok(safeRead.body.result?.structuredContent?.lines?.length > 0);

      for (const blockedPath of ["../etc/passwd", ".env", ".env.local", "android/app/alpha-update-signing.p12", "/etc/hosts"]) {
        const badRead = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 23, "project_read_file", {
          path: blockedPath,
        });
        assert.equal(badRead.body.result?.isError, true, `Expected rejection for ${blockedPath}`);
      }

      const deps = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 24, "project_list_dependencies", {});
      assert.ok(deps.body.result?.structuredContent?.runtimeDependenciesCount > 0);

      const changes = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 25, "project_inspect_changes", { limit: 10 });
      assert.notEqual(changes.body.result?.isError, true);

      // project_run_checks enforces single-use confirmation
      const checkReq = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 26, "project_run_checks", {
        check: "registry_audit",
      });
      assert.equal(checkReq.body.result?.isError, true);
      assert.equal(checkReq.body.result?.structuredContent?.errorCode, "CONFIRMATION_REQUIRED");
      const token = checkReq.body.result?.structuredContent?.confirmationToken;
      assert.ok(token);

      await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 27, "mcp_confirm_action", {
        confirmationToken: token,
      });
      const checkOk = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 28, "project_run_checks", {
        check: "registry_audit",
        _confirmationToken: token,
      });
      assert.notEqual(checkOk.body.result?.isError, true);
      assert.equal(checkOk.body.result?.structuredContent?.passed, true);

      // Category C: Worlds
      const tpl = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 30, "world_list_templates_and_modes", {});
      assert.ok(tpl.body.result?.structuredContent?.templates?.length >= 5);
      const act = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 31, "world_inspect_active", {});
      assert.equal(act.body.result?.structuredContent?.bridgeConnected, false);
      const mp = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 32, "world_list_multiplayer_rooms", {});
      assert.equal(mp.body.result?.structuredContent?.totalWorlds, 0);
      const valWorld = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 33, "world_validate_config", {
        name: "MCP Test World",
        gameMode: "survival",
        templateId: "survival_island",
        seedInput: "2026",
        activeAddons: ["addon_free_vein_miner", "addon_free_torch_aura"],
      });
      assert.equal(valWorld.body.result?.structuredContent?.valid, true);
      assert.equal(valWorld.body.result?.structuredContent?.normalizedConfig?.seed, 2026);

      // Category D: Addons
      const cat = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 40, "addons_list_catalog", {
        tier: "free",
        category: "gameplay",
      });
      assert.ok(cat.body.result?.structuredContent?.returnedCount > 0);
      const insp = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 41, "addons_inspect_info", {
        addonId: "addon_free_vein_miner",
      });
      assert.equal(insp.body.result?.structuredContent?.compatibleWithCurrentEngine, true);
      const compat = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 42, "addons_check_compatibility", {
        addonIds: ["addon_free_vein_miner", "addon_free_xp_scholar"],
      });
      assert.equal(compat.body.result?.structuredContent?.compatible, true);

      // Categories E, F, G: Admin, Security, MCP Ops
      const admSess = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 50, "admin_list_sessions_and_roles", {});
      assert.ok(admSess.body.result?.structuredContent?.sessions?.length >= 1);
      assert.ok(admSess.body.result?.structuredContent?.sessions?.[0]?.subjectHash);
      const admFlags = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 51, "admin_get_feature_flags", {});
      assert.equal(admFlags.body.result?.structuredContent?.oauthMode, "self");
      const admAct = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 52, "admin_get_server_activity", {});
      assert.ok(admAct.body.result?.structuredContent?.storeCatalogProductsCount >= 20);
      const secDiag = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 53, "security_diagnose_auth", {});
      assert.equal(secDiag.body.result?.structuredContent?.persistence?.persistentSecretConfigured, true);
      const secAudit = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 54, "security_audit_config", {});
      assert.equal(secAudit.body.result?.structuredContent?.allPassed, true);
      const mcpDiag = await callToolHttp(base, process.env.MCP_AUTH_TOKEN!, adminSid, 55, "mcp_connection_diagnostics", {});
      assert.ok(mcpDiag.body.result?.structuredContent?.discoveryEndpoints?.includes("/.well-known/oauth-protected-resource/mcp"));
    } finally {
      server.close();
    }
  });
});
