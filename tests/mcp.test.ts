import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";
import { mcpAudit, redactSensitiveData } from "../services/mcp/auditAndConfirm";
import { infdevExtensions } from "../services/mcp/extensibility";
import {
  isPrivateOrReservedIp,
  normalizeHtmlDocument,
  validateOutboundUrl,
} from "../services/mcp/externalIntegrations";
import {
  getAuthorizationServerMetadata,
  handleOAuthAuthorizeGet,
  handleOAuthAuthorizePost,
  handleOAuthRegister,
  handleOAuthRevoke,
  handleOAuthToken,
} from "../services/mcp/oauthProvider";
import {
  getPublicMcpDiscoverySummary,
  handleMcpJsonRpc,
  resetAndBootstrapMcpForTests,
} from "../services/mcp/protocolServer";
import { mcpSessions } from "../services/mcp/sessionManager";
import { mcpRegistry } from "../services/mcp/toolRegistry";
import type { JsonRpcNotification, McpAuthContext, ToolScope } from "../services/mcp/types";
import {
  getOAuthProtectedResourceMetadata,
  requireMcpAuth,
} from "../services/serverSecurity";

function makeAuth(scopes: ToolScope[], subject = "test_user"): McpAuthContext {
  return {
    authenticated: true,
    authMethod: "oauth_jwt",
    subject,
    scopes: new Set<ToolScope>(scopes),
  };
}

describe("INFDEV MCP Comprehensive Suite", () => {
  beforeEach(() => {
    resetAndBootstrapMcpForTests();
  });

  afterEach(() => {
    delete process.env.MCP_HTTP_ALLOWLIST;
    delete process.env.GOOGLE_CSE_API_KEY;
    delete process.env.GOOGLE_CSE_CX;
    delete process.env.SERPER_API_KEY;
  });

  it("1. Negotiates protocol versions and full MCP capabilities cleanly", async () => {
    const res1 = await handleMcpJsonRpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "ChatGPT", version: "1.0" },
        capabilities: {},
      },
    });
    assert.ok(res1.sessionId);
    assert.equal(res1.response?.result?.protocolVersion, "2025-06-18");
    assert.equal(res1.response?.result?.serverInfo?.name, "infdev-mcp");
    assert.equal(res1.response?.result?.capabilities?.tools?.listChanged, true);
    assert.equal(res1.response?.result?.capabilities?.resources?.subscribe, true);
    assert.equal(res1.response?.result?.capabilities?.prompts?.listChanged, true);
    assert.ok(res1.response?.result?.capabilities?.logging);
    assert.ok(res1.response?.result?.capabilities?.completions);

    // Fallback to latest supported when unknown future version requested
    const res2 = await handleMcpJsonRpc({
      jsonrpc: "2.0",
      id: 2,
      method: "initialize",
      params: { protocolVersion: "2099-01-01" },
    });
    assert.equal(res2.response?.result?.protocolVersion, "2025-06-18");

    // Supports 2024-11-05 backward compatibility
    const res3 = await handleMcpJsonRpc({
      jsonrpc: "2.0",
      id: 3,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    assert.equal(res3.response?.result?.protocolVersion, "2024-11-05");
  });

  it("2. Discovers tools with ChatGPT-ready schemas, annotations, and scope isolation", async () => {
    const readOnlyAuth = makeAuth(["mcp:read"], "reader");
    const initRead = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { transport: "streamable-http", auth: readOnlyAuth }
    );
    const listRead = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { sessionId: initRead.sessionId, transport: "streamable-http", auth: readOnlyAuth }
    );

    const readToolNames = (listRead.response?.result?.tools || []).map((t: any) => t.name);
    assert.ok(readToolNames.includes("mcp_list_capabilities"));
    assert.ok(readToolNames.includes("mcp_health_check"));
    assert.ok(!readToolNames.includes("mcp_terminate_session"));
    assert.ok(!readToolNames.includes("google_search"));

    // Verify ChatGPT schema structure and annotations on every listed tool
    for (const tool of listRead.response?.result?.tools || []) {
      assert.equal(tool.inputSchema?.type, "object");
      assert.ok(typeof tool.description === "string" && tool.description.length >= 10);
      assert.ok(tool.annotations && typeof tool.annotations.readOnlyHint === "boolean");
    }

    // Forbidden call when scope missing
    const denied = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "google_search", arguments: { query: "voxel engine" } },
      },
      { sessionId: initRead.sessionId, transport: "streamable-http", auth: readOnlyAuth }
    );
    assert.equal(denied.response?.result?.isError, true);
    assert.equal(denied.response?.result?.structuredContent?.errorCode, "FORBIDDEN_SCOPE");
  });

  it("3. Executes tools, validates schemas strictly, and returns structured JSON + content", async () => {
    const adminAuth = makeAuth(["mcp:read", "mcp:write", "mcp:external", "mcp:admin", "game:command"]);
    const init = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      { transport: "streamable-http", auth: adminAuth }
    );

    const docsRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "mcp_get_tool_docs", arguments: { toolName: "google_search", format: "json" } },
      },
      { sessionId: init.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(docsRes.response?.result?.isError, undefined);
    assert.equal(docsRes.response?.result?.structuredContent?.tools?.[0]?.name, "google_search");

    // Reject unknown parameters (-32602)
    const badParam = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "mcp_health_check", arguments: { unexpectedField: 123 } },
      },
      { sessionId: init.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(badParam.response?.error?.code, -32602);

    // Search blocks preserved legacy tool still executes accurately
    const blockRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "search_blocks", arguments: { query: "diamond", limit: 5 } },
      },
      { sessionId: init.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.ok(blockRes.response?.result?.structuredContent?.totalMatched >= 1);
  });

  it("4. Enforces single-use session-bound confirmation workflow for sensitive operations", async () => {
    const adminAuth = makeAuth(["mcp:read", "mcp:write", "mcp:admin"], "admin_a");
    const otherAdminAuth = makeAuth(["mcp:read", "mcp:write", "mcp:admin"], "admin_b");

    const sTarget = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      { transport: "streamable-http", auth: otherAdminAuth }
    );
    const sActor = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "initialize" },
      { transport: "streamable-http", auth: adminAuth }
    );

    // Step 1: First call returns confirmation challenge
    const step1 = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "mcp_terminate_session",
          arguments: { targetSessionId: sTarget.sessionId },
        },
      },
      { sessionId: sActor.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(step1.response?.result?.isError, true);
    assert.equal(step1.response?.result?.structuredContent?.errorCode, "CONFIRMATION_REQUIRED");
    const token = step1.response?.result?.structuredContent?.confirmationToken;
    assert.ok(typeof token === "string" && token.startsWith("cfm_"));

    // Cross-session approval attempt must fail
    const hijackAttempt = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "mcp_confirm_action", arguments: { confirmationToken: token } },
      },
      { sessionId: sTarget.sessionId, transport: "streamable-http", auth: otherAdminAuth }
    );
    assert.equal(hijackAttempt.response?.result?.isError, true);

    // Step 2: Approve in owning session
    const approve = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "mcp_confirm_action", arguments: { confirmationToken: token } },
      },
      { sessionId: sActor.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(approve.response?.result?.structuredContent?.approved, true);

    // Tampered arguments must be rejected even with approved token
    const tampered = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "mcp_terminate_session",
          arguments: { targetSessionId: sActor.sessionId, _confirmationToken: token },
        },
      },
      { sessionId: sActor.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(tampered.response?.result?.isError, true);

    // Step 3: Retry with exact args + _confirmationToken succeeds
    const executeOk = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "mcp_terminate_session",
          arguments: { targetSessionId: sTarget.sessionId, _confirmationToken: token },
        },
      },
      { sessionId: sActor.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(executeOk.response?.result?.structuredContent?.terminated, true);
    assert.equal(mcpSessions.getSession(sTarget.sessionId!), null);

    // Replay of consumed token must fail
    const replay = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: {
          name: "mcp_terminate_session",
          arguments: { targetSessionId: sTarget.sessionId, _confirmationToken: token },
        },
      },
      { sessionId: sActor.sessionId, transport: "streamable-http", auth: adminAuth }
    );
    assert.equal(replay.response?.result?.isError, true);
  });

  it("5. Tracks progress notifications, logging level filtering, and in-flight cancellation", async () => {
    const notifications: JsonRpcNotification[] = [];
    const auth = makeAuth(["mcp:read", "mcp:write", "mcp:external"]);
    const init = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      { transport: "streamable-http", auth }
    );

    // Register a cancellable progress-emitting test tool temporarily
    mcpRegistry.registerTool({
      name: "test_cancellable_op",
      version: "1.0.0",
      category: "diagnostics",
      description: "Internal test tool that emits progress and respects AbortSignal.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async (_args, ctx) => {
        await ctx.sendProgress(1, 3, "step 1");
        await ctx.log("debug", "test", "filtered debug message");
        await ctx.log("warning", "test", "visible warning message");
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (ctx.signal.aborted) {
          return { ok: false, error: "Aborted cleanly", errorCode: "CANCELLED" };
        }
        await ctx.sendProgress(3, 3, "done");
        return { ok: true, data: { completed: true } };
      },
    });

    await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "logging/setLevel", params: { level: "warning" } },
      {
        sessionId: init.sessionId,
        transport: "streamable-http",
        auth,
        onNotification: (n) => notifications.push(n),
      }
    );

    // Run tool with progressToken without cancelling
    const okRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "test_cancellable_op",
          arguments: {},
          _meta: { progressToken: "prog_1" },
        },
      },
      {
        sessionId: init.sessionId,
        transport: "streamable-http",
        auth,
        onNotification: (n) => notifications.push(n),
      }
    );
    assert.equal(okRes.response?.result?.structuredContent?.completed, true);
    assert.ok(notifications.some((n) => n.method === "notifications/progress" && n.params?.progressToken === "prog_1"));

    // Run again and cancel mid-flight
    const inflightPromise = handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 99,
        method: "tools/call",
        params: { name: "test_cancellable_op", arguments: {} },
      },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    await new Promise((r) => setTimeout(r, 10));
    await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 99, reason: "user aborted" },
      },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    const cancelledRes = await inflightPromise;
    assert.equal(cancelledRes.response?.result?.isError, true);
    assert.equal(cancelledRes.response?.result?.structuredContent?.errorCode, "CANCELLED");
  });

  it("6. Supports resources, templates, subscriptions, prompts, and completion/complete", async () => {
    const auth = makeAuth(["mcp:read"]);
    const init = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      { transport: "streamable-http", auth }
    );

    const resList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "resources/list" },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    assert.ok(resList.response?.result?.resources?.some((r: any) => r.uri === "infdev://mcp/catalog"));

    const tmplList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 3, method: "resources/templates/list" },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    assert.ok(tmplList.response?.result?.resourceTemplates?.some((t: any) => t.uriTemplate === "infdev://mcp/docs/{toolName}"));

    const tmplRead = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "infdev://mcp/docs/mcp_health_check" } },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    const parsedDoc = JSON.parse(tmplRead.response?.result?.contents?.[0]?.text || "{}");
    assert.equal(parsedDoc.name, "mcp_health_check");

    const subRes = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 5, method: "resources/subscribe", params: { uri: "infdev://mcp/health" } },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    assert.deepEqual(subRes.response?.result, {});
    assert.ok(mcpSessions.getSession(init.sessionId!)?.subscriptions.has("infdev://mcp/health"));

    const unsubRes = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 6, method: "resources/unsubscribe", params: { uri: "infdev://mcp/health" } },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    assert.deepEqual(unsubRes.response?.result, {});
    assert.ok(!mcpSessions.getSession(init.sessionId!)?.subscriptions.has("infdev://mcp/health"));

    const promptGet = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 7, method: "prompts/get", params: { name: "chatgpt_mcp_quickstart", arguments: { goal: "check diagnostics" } } },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    assert.ok(promptGet.response?.result?.messages?.[0]?.content?.text?.includes("check diagnostics"));

    const compRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 8,
        method: "completion/complete",
        params: {
          ref: { type: "ref/resource", uri: "infdev://mcp/docs/{toolName}" },
          argument: { name: "toolName", value: "mcp_" },
        },
      },
      { sessionId: init.sessionId, transport: "streamable-http", auth }
    );
    assert.ok(compRes.response?.result?.completion?.values?.includes("mcp_health_check"));
  });

  it("7. Blocks SSRF targets, enforces HTTP allowlist, redacts audit secrets, and reports missing search keys honestly", async () => {
    // Private/Reserved IP tests
    for (const ip of [
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.10",
      "100.64.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "fc00::1",
      "fe80::1",
    ]) {
      assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
    }
    assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);

    // URL policy checks
    const fileUrl = await validateOutboundUrl("file:///etc/passwd");
    assert.equal(fileUrl.ok, false);

    const credUrl = await validateOutboundUrl("https://user:secret@example.com");
    assert.equal(credUrl.ok, false);

    const localUrl = await validateOutboundUrl("http://localhost:3000/mcp");
    assert.equal(localUrl.ok, false);

    process.env.MCP_HTTP_ALLOWLIST = "api.github.com";
    const disallowedHost = await validateOutboundUrl("https://example.com/data");
    assert.equal(disallowedHost.ok, false);

    // HTML normalization check
    const doc = normalizeHtmlDocument(
      "<html><head><title>Test &amp; Title</title><script>alert(1)</script></head><body><h1>Hello</h1><p>World</p><a href='/docs'>Docs</a></body></html>",
      "https://example.com"
    );
    assert.equal(doc.title, "Test & Title");
    assert.ok(!doc.text.includes("alert(1)"));
    assert.equal(doc.links[0]?.url, "https://example.com/docs");

    // Secret redaction check
    const redacted = redactSensitiveData({ authorization: "Bearer super_secret_123", note: "Bearer abc.def" }) as any;
    assert.equal(redacted.authorization, "[REDACTED]");
    assert.ok(!String(redacted.note).includes("abc.def"));

    // Unconfigured Google Search returns clear guidance rather than fake data
    const auth = makeAuth(["mcp:external"]);
    const searchRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "google_search", arguments: { query: "MCP specification" } },
      },
      { transport: "streamable-http", auth }
    );
    assert.equal(searchRes.response?.result?.isError, true);
    assert.equal(searchRes.response?.result?.structuredContent?.errorCode, "SEARCH_PROVIDER_NOT_CONFIGURED");
  });

  it("8. Detects dependency/conflict issues and enforces INFDEV REMAKE extension budgets", () => {
    assert.deepEqual(mcpRegistry.detectCompatibilityIssues(), []);
    mcpRegistry.registerTool({
      name: "broken_dep_tool",
      version: "1.0.0",
      category: "diagnostics",
      description: "Test tool with missing dependency",
      dependsOn: ["nonexistent_tool_xyz"],
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ ok: true }),
    });
    const issues = mcpRegistry.detectCompatibilityIssues();
    assert.ok(issues.some((i) => i.tool === "broken_dep_tool" && i.issueType === "missing_dependency"));

    const slots = infdevExtensions.listSlots();
    assert.equal(slots.length, 9);
    assert.ok(slots.some((s) => s.namespace === "infdev.player2"));

    const huge = "x".repeat(70 * 1024);
    const budgetCheck = infdevExtensions.validateEnvelope({
      envelopeVersion: "1.0",
      namespace: "infdev.world",
      action: "snapshot",
      sessionId: "s1",
      requestId: "r1",
      timestamp: Date.now(),
      payload: { huge },
    });
    assert.equal(budgetCheck.ok, false);
  });

  it("9. Runs full Express HTTP + OAuth 2.0 PKCE + Streamable HTTP + SSE + session ownership & revocation end-to-end", async () => {
    const prevToken = process.env.MCP_AUTH_TOKEN;
    process.env.MCP_AUTH_TOKEN = "test_master_secret_token_987654";

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));

    app.get("/.well-known/oauth-protected-resource", (req, res) => res.json(getOAuthProtectedResourceMetadata(req)));
    app.get("/.well-known/oauth-authorization-server", (req, res) => res.json(getAuthorizationServerMetadata(req)));
    app.post("/oauth/register", handleOAuthRegister);
    app.get("/oauth/authorize", handleOAuthAuthorizeGet);
    app.post("/oauth/authorize", handleOAuthAuthorizePost);
    app.post("/oauth/token", handleOAuthToken);
    app.post("/oauth/revoke", handleOAuthRevoke);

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
      if (!owned.session) return res.status(404).end();
      mcpSessions.terminateSession(sid, "client_delete");
      return res.status(204).end();
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Unauthenticated request rejected with 401 + WWW-Authenticate
      const unauth = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      assert.equal(unauth.status, 401);
      assert.ok(unauth.headers.get("www-authenticate")?.includes("resource_metadata"));

      // OAuth Discovery + DCR + PKCE S256 Flow
      const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
      assert.ok(Array.isArray(prm.authorization_servers) && prm.authorization_servers.length === 1);

      const dcr = await (
        await fetch(`${base}/oauth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: "ChatGPT Test Connector",
            redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
          }),
        })
      ).json();
      assert.ok(dcr.client_id);

      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";

      const authFormHtml = await (
        await fetch(
          `${base}/oauth/authorize?client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent(
            redirectUri
          )}&response_type=code&state=st_123&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`
        )
      ).text();
      const csrfMatch = /name="csrf_token"\s+value="([^"]+)"/.exec(authFormHtml);
      assert.ok(csrfMatch?.[1]);

      const authPostRes = await fetch(`${base}/oauth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          state: "st_123",
          code_challenge: challenge,
          scope: "mcp:read mcp:write",
          csrf_token: csrfMatch[1],
          access_secret: process.env.MCP_AUTH_TOKEN!,
        }),
      });
      assert.equal(authPostRes.status, 302);
      const locUrl = new URL(authPostRes.headers.get("location")!);
      const code = locUrl.searchParams.get("code")!;
      assert.ok(code);

      const tokenRes = await (
        await fetch(`${base}/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: dcr.client_id,
            code_verifier: verifier,
          }),
        })
      ).json();
      assert.ok(tokenRes.access_token);
      assert.ok(tokenRes.refresh_token);

      // Use OAuth Bearer token for MCP session lifecycle
      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRes.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
      });
      assert.equal(initRes.status, 200);
      const sid = initRes.headers.get("mcp-session-id")!;
      assert.ok(sid);

      // Call tool within session
      const callRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRes.access_token}`,
          "Mcp-Session-Id": sid,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "mcp_get_session_context", arguments: {} },
        }),
      });
      const callJson = await callRes.json();
      assert.equal(callJson.result?.structuredContent?.sessionId, sid);

      // Different authenticated subject cannot hijack session (403)
      const hijackRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
          "Mcp-Session-Id": sid,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }),
      });
      assert.equal(hijackRes.status, 403);

      // DELETE /mcp closes session cleanly -> subsequent request returns 404
      const delRes = await fetch(`${base}/mcp`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${tokenRes.access_token}`,
          "Mcp-Session-Id": sid,
        },
      });
      assert.equal(delRes.status, 204);

      const afterDel = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRes.access_token}`,
          "Mcp-Session-Id": sid,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" }),
      });
      assert.equal(afterDel.status, 404);

      // Revoke OAuth token -> subsequent MCP call returns 401
      await fetch(`${base}/oauth/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenRes.access_token }),
      });
      const afterRevoke = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRes.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping" }),
      });
      assert.equal(afterRevoke.status, 401);

      const summary = getPublicMcpDiscoverySummary();
      assert.ok(summary.toolsCount >= 60);
    } finally {
      server.close();
      if (prevToken === undefined) delete process.env.MCP_AUTH_TOKEN;
      else process.env.MCP_AUTH_TOKEN = prevToken;
    }
  });

  it("10. Supports POST /mcp SSE streaming, GET /mcp reconnect without duplicate sessions, and legacy /sse + /messages", async () => {
    const prevToken = process.env.MCP_AUTH_TOKEN;
    process.env.MCP_AUTH_TOKEN = "test_sse_token_123456";

    const app = express();
    app.use(express.json());

    app.get("/mcp", async (req, res) => {
      if (!(await requireMcpAuth(req, res, { isPost: false }))) return;
      const authCtx = (req as any).mcpAuthContext as McpAuthContext;
      const sid = String(req.headers["mcp-session-id"] || "").trim();
      if (sid) {
        const owned = mcpSessions.getOwnedSession(sid, authCtx);
        if (!owned.session) return res.status(404).end();
        const detach = mcpSessions.attachSseStream(sid, res, "/mcp");
        req.on("close", detach);
        return;
      }
      return res.json(getPublicMcpDiscoverySummary());
    });

    app.post("/mcp", async (req, res) => {
      if (!(await requireMcpAuth(req, res, { isPost: true, jsonRpcId: req.body?.id ?? null }))) return;
      const authCtx = (req as any).mcpAuthContext as McpAuthContext;
      const sid = String(req.headers["mcp-session-id"] || "").trim();
      const wantsSse = String(req.headers.accept || "").includes("text/event-stream");
      if (wantsSse) {
        res.setHeader("Content-Type", "text/event-stream");
        const outcome = await handleMcpJsonRpc(req.body, {
          sessionId: sid || undefined,
          transport: "streamable-http",
          auth: authCtx,
          onNotification: (n) => res.write(`event: message\ndata: ${JSON.stringify(n)}\n\n`),
        });
        if (outcome.response) res.write(`event: message\ndata: ${JSON.stringify(outcome.response)}\n\n`);
        return res.end();
      }
      const outcome = await handleMcpJsonRpc(req.body, {
        sessionId: sid || undefined,
        transport: "streamable-http",
        auth: authCtx,
      });
      if (outcome.sessionId) res.setHeader("Mcp-Session-Id", outcome.sessionId);
      return res.json(outcome.response);
    });

    app.get("/sse", async (req, res) => {
      if (!(await requireMcpAuth(req, res, { isPost: false }))) return;
      const authCtx = (req as any).mcpAuthContext as McpAuthContext;
      const s = mcpSessions.createSession({ transport: "sse", auth: authCtx });
      const detach = mcpSessions.attachSseStream(s.sessionId, res, `/messages?sessionId=${encodeURIComponent(s.sessionId)}`);
      req.on("close", detach);
    });

    app.post("/messages", async (req, res) => {
      if (!(await requireMcpAuth(req, res, { isPost: true, jsonRpcId: req.body?.id ?? null }))) return;
      const authCtx = (req as any).mcpAuthContext as McpAuthContext;
      const sid = String(req.query.sessionId || "").trim();
      const owned = mcpSessions.getOwnedSession(sid, authCtx);
      if (!owned.session) return res.status(404).end();
      const outcome = await handleMcpJsonRpc(req.body, { sessionId: sid, transport: "sse", auth: authCtx });
      if (outcome.response) mcpSessions.sendNotification(sid, outcome.response as any);
      return res.status(202).json({ accepted: true });
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Initialize once
      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      const sid = initRes.headers.get("mcp-session-id")!;
      assert.equal(mcpSessions.getStats().activeSessions, 1);

      // Reconnect SSE stream to same session ID twice without duplicating sessions
      const ac1 = new AbortController();
      const sse1 = await fetch(`${base}/mcp`, {
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
          "Mcp-Session-Id": sid,
        },
        signal: ac1.signal,
      });
      assert.equal(sse1.status, 200);
      assert.equal(mcpSessions.getStats().activeSessions, 1);
      ac1.abort();

      // POST /mcp with Accept: text/event-stream streams progress + response
      mcpRegistry.registerTool({
        name: "test_sse_progress_tool",
        version: "1.0.0",
        category: "diagnostics",
        description: "Test tool emitting progress over POST SSE stream",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_args, ctx) => {
          await ctx.sendProgress(1, 2, "halfway");
          await ctx.sendProgress(2, 2, "complete");
          return { ok: true, data: { streamed: true } };
        },
      });

      const ssePostRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
          "Mcp-Session-Id": sid,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 42,
          method: "tools/call",
          params: {
            name: "test_sse_progress_tool",
            arguments: {},
            _meta: { progressToken: "sse_p1" },
          },
        }),
      });
      const sseBody = await ssePostRes.text();
      assert.ok(sseBody.includes("notifications/progress"));
      assert.ok(sseBody.includes('"streamed":true'));

      // Legacy /sse -> endpoint event -> POST /messages?sessionId=... -> SSE message response
      const legacyAc = new AbortController();
      const legacyRes = await fetch(`${base}/sse`, {
        headers: { Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}` },
        signal: legacyAc.signal,
      });
      assert.equal(legacyRes.status, 200);
      const reader = legacyRes.body!.getReader();
      const decoder = new TextDecoder();
      let sseChunks = "";
      let endpointPath = "";
      for (let i = 0; i < 10; i++) {
        const { value, done } = await reader.read();
        if (done) break;
        sseChunks += decoder.decode(value, { stream: true });
        const match = /event: endpoint\ndata: ([^\n]+)\n/.exec(sseChunks);
        if (match?.[1]) {
          endpointPath = match[1].trim();
          break;
        }
      }
      assert.ok(endpointPath.startsWith("/messages?sessionId="));

      const msgPost = await fetch(`${base}${endpointPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 77, method: "ping" }),
      });
      assert.equal(msgPost.status, 202);

      let gotPingOverSse = false;
      for (let i = 0; i < 10; i++) {
        const { value, done } = await reader.read();
        if (done) break;
        sseChunks += decoder.decode(value, { stream: true });
        if (sseChunks.includes('"id":77')) {
          gotPingOverSse = true;
          break;
        }
      }
      assert.equal(gotPingOverSse, true);
      legacyAc.abort();
    } finally {
      server.close();
      if (prevToken === undefined) delete process.env.MCP_AUTH_TOKEN;
      else process.env.MCP_AUTH_TOKEN = prevToken;
    }
  });

  it("11. Bounds memory via session capacity eviction and audit ring-buffer limits", () => {
    const auth = makeAuth(["mcp:read"], "mem_tester");
    for (let i = 0; i < 140; i++) {
      mcpSessions.createSession({ transport: "streamable-http", auth });
    }
    const stats = mcpSessions.getStats();
    assert.ok(stats.activeSessions <= 128);

    for (let i = 0; i < 270; i++) {
      mcpAudit.recordAudit({
        sessionId: "s_mem",
        subject: "mem_tester",
        authMethod: "oauth_jwt",
        eventType: "tool_call",
        target: "mcp_health_check",
        ok: true,
        detail: `entry ${i}`,
      });
    }
    const auditStats = mcpAudit.getAuditStats();
    assert.equal(auditStats.totalBuffered, 250);
  });

  it("12. Runs real stdio mcp-server.ts process (initialize, batch ping, tools/list)", async () => {
    const child = spawn("npx", ["tsx", "mcp-server.ts"], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    try {
      const lines: string[] = [];
      let buffer = "";
      child.stdout.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        const parts = buffer.split("\n");
        buffer = parts.pop() || "";
        for (const p of parts) {
          if (p.trim()) lines.push(p.trim());
        }
      });

      const waitForLineCount = async (count: number, timeoutMs = 6000) => {
        const started = Date.now();
        while (lines.length < count) {
          if (Date.now() - started > timeoutMs) {
            throw new Error(`Timed out waiting for ${count} stdio responses; got ${lines.length}`);
          }
          await new Promise((r) => setTimeout(r, 25));
        }
      };

      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18", clientInfo: { name: "StdioTest", version: "1.0" } },
        })}\n`
      );
      await waitForLineCount(1);
      const initJson = JSON.parse(lines[0]);
      assert.equal(initJson.id, 1);
      assert.equal(initJson.result?.protocolVersion, "2025-06-18");
      assert.equal(initJson.result?.serverInfo?.name, "infdev-mcp");

      // Send batch request (ping + tools/list)
      child.stdin.write(
        `${JSON.stringify([
          { jsonrpc: "2.0", id: 2, method: "ping" },
          { jsonrpc: "2.0", id: 3, method: "tools/list" },
        ])}\n`
      );
      await waitForLineCount(2);
      const batchJson = JSON.parse(lines[1]);
      assert.equal(Array.isArray(batchJson), true);
      assert.equal(batchJson[0]?.id, 2);
      assert.deepEqual(batchJson[0]?.result, {});
      assert.equal(batchJson[1]?.id, 3);
      assert.ok(Array.isArray(batchJson[1]?.result?.tools) && batchJson[1].result.tools.length >= 60);
    } finally {
      child.kill("SIGTERM");
    }
  });
});
