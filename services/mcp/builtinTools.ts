import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getBridgeCommandStatus, getBridgeStatus, getBridgeTelemetry, hasActiveBridgeClient } from "../mcpBridge";
import { callRunningGame } from "../mcpCore";
import { multiplayerRegistry } from "../multiplayerAuthority";
import { getAuth0Audience, resolveMcpOAuthConfig } from "../serverSecurity";
import { mcpAudit } from "./auditAndConfirm";
import {
  getUnifiedConnectionDetectorReport,
  recordMcpProbeResult,
  recoverConnectionDetectorState,
} from "./connectionDetector";
import { infdevExtensions } from "./extensibility";
import {
  executeGoogleSearch,
  getHttpAllowlist,
  normalizeHtmlDocument,
  safeOutboundFetch,
} from "./externalIntegrations";
import { mcpSessions } from "./sessionManager";
import { mcpRegistry } from "./toolRegistry";
import {
  DEFAULT_MCP_PROTOCOL_VERSION,
  McpToolDefinition,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  ToolCategory,
} from "./types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");

function getConfiguredSearchProvider(): "google_custom_search" | "serper" | "unconfigured" {
  if (process.env.GOOGLE_CSE_API_KEY?.trim() && process.env.GOOGLE_CSE_CX?.trim()) {
    return "google_custom_search";
  }
  if (process.env.SERPER_API_KEY?.trim()) {
    return "serper";
  }
  return "unconfigured";
}

function getAndroidMemoryHint() {
  const mem = process.memoryUsage();
  const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
  const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
  const pressureLevel = rssMb > 512 ? "elevated" : "optimal";
  return {
    rssMb,
    heapUsedMb,
    pressureLevel,
    targetClientProfile: "4GB RAM Android Tablet / Mobile",
    pollingFree: true,
    maxBridgePayloadBytes: 64 * 1024,
  };
}

export function createBuiltinMcpTools(): McpToolDefinition[] {
  return [
    {
      name: "mcp_list_capabilities",
      version: "1.0.0",
      category: "protocol",
      description:
        "Discovers all registered INFDEV MCP tools, categories, versions, permission scopes, dependencies, and compatibility status for ChatGPT.",
      annotations: {
        title: "List MCP Capabilities",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          category: {
            type: "string",
            description: "Optional tool category filter (e.g. 'protocol', 'external', 'security', 'diagnostics', 'project').",
          },
          includeSchemas: {
            type: "boolean",
            description: "Include full parameter inputSchemas in the response (default false for compact ChatGPT context).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const category = typeof args.category === "string" ? (args.category as ToolCategory) : undefined;
        const includeSchemas = Boolean(args.includeSchemas);
        const tools = mcpRegistry.listTools({ category, auth: ctx.auth });
        const issues = mcpRegistry.detectCompatibilityIssues();

        return {
          ok: true,
          summaryText: `Listed ${tools.length} accessible MCP tool(s)`,
          data: {
            protocolVersion: ctx.protocolVersion,
            supportedProtocolVersions: SUPPORTED_MCP_PROTOCOL_VERSIONS,
            categories: mcpRegistry.getCategorySummary(),
            totalAccessibleTools: tools.length,
            compatibilityIssues: issues,
            tools: tools.map((t) => ({
              name: t.name,
              version: t.version,
              category: t.category,
              description: t.description,
              requiredScopes: t.requiredScopes || ["mcp:read"],
              requiresConfirmation: Boolean(t.requiresConfirmation),
              annotations: t.annotations || {},
              ...(includeSchemas ? { inputSchema: t.inputSchema } : {}),
            })),
          },
        };
      },
    },
    {
      name: "mcp_get_tool_docs",
      version: "1.0.0",
      category: "protocol",
      description:
        "Generates live structured or Markdown documentation for registered MCP tools, including parameters, scopes, and confirmation rules.",
      annotations: {
        title: "Get Tool Documentation",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          toolName: {
            type: "string",
            description: "Optional exact tool name to inspect.",
          },
          category: {
            type: "string",
            description: "Optional tool category filter.",
          },
          format: {
            type: "string",
            enum: ["json", "markdown"],
            description: "Output format: 'json' (default) or 'markdown'.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const format = args.format === "markdown" ? "markdown" : "json";
        const docs = mcpRegistry.generateToolDocs({
          toolName: typeof args.toolName === "string" ? args.toolName : undefined,
          category: typeof args.category === "string" ? (args.category as ToolCategory) : undefined,
          format,
        });
        if (Array.isArray(docs) && args.toolName && docs.length === 0) {
          return {
            ok: false,
            error: `Tool "${args.toolName}" was not found in the registry.`,
            errorCode: "TOOL_NOT_FOUND",
          };
        }
        return {
          ok: true,
          summaryText: format === "markdown" ? "Generated Markdown tool documentation" : `Generated JSON docs for ${Array.isArray(docs) ? docs.length : 1} tool(s)`,
          data: format === "markdown" ? { format: "markdown", markdown: docs } : { format: "json", tools: docs },
        };
      },
    },
    {
      name: "mcp_check_compatibility",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Runs live compatibility checks across MCP protocol versions, tool dependencies/conflicts, ChatGPT connector requirements, and Android tablet memory limits.",
      annotations: {
        title: "Check MCP Compatibility",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async (_args, ctx) => {
        const issues = mcpRegistry.detectCompatibilityIssues();
        const mem = getAndroidMemoryHint();
        const bridge = getBridgeStatus();
        const oauthCfg = resolveMcpOAuthConfig();
        return {
          ok: true,
          summaryText: issues.length === 0 ? "All MCP compatibility checks passed" : `Detected ${issues.length} compatibility issue(s)`,
          data: {
            compatible: issues.length === 0,
            negotiatedProtocolVersion: ctx.protocolVersion,
            defaultProtocolVersion: DEFAULT_MCP_PROTOCOL_VERSION,
            supportedProtocolVersions: SUPPORTED_MCP_PROTOCOL_VERSIONS,
            chatgptCompatibility: {
              streamableHttp: true,
              sseTransport: true,
              stdioTransport: true,
              oauthProtectedResourceMetadata: oauthCfg.oauthConfigured,
              oauthMode: oauthCfg.mode,
              selfHostedOAuthPkce: oauthCfg.selfOAuthEnabled,
              auth0OAuthJwt: oauthCfg.auth0Enabled,
              staticBearerEnabled: oauthCfg.staticBearerEnabled,
              structuredContent: true,
              toolAnnotations: true,
            },
            issues,
            androidOptimization: mem,
            gameBridgeConnected: bridge.connected,
          },
        };
      },
    },
    {
      name: "mcp_health_check",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Lightweight health check reporting uptime, active MCP sessions, external search/HTTP provider readiness, and 4GB RAM tablet memory footprint without exposing secrets.",
      annotations: {
        title: "MCP Health Check",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const sessionStats = mcpSessions.getStats();
        const bridgeTel = getBridgeTelemetry();
        const auditStats = mcpAudit.getAuditStats();
        const searchProvider = getConfiguredSearchProvider();
        const allowlist = getHttpAllowlist();
        const oauthCfg = resolveMcpOAuthConfig();

        return {
          ok: true,
          summaryText: `Healthy (uptime ${Math.round(process.uptime())}s, ${sessionStats.activeSessions} MCP session(s))`,
          data: {
            status: "healthy",
            uptimeSec: Math.round(process.uptime()),
            nodeVersion: process.version,
            sessions: sessionStats,
            audit: auditStats,
            memory: getAndroidMemoryHint(),
            integrations: {
              googleSearchProvider: searchProvider,
              httpAllowlistMode: allowlist.length > 0 ? "restricted_allowlist" : "public_ssrf_guarded",
              geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.API_KEY),
              oauthMode: oauthCfg.mode,
              selfOAuthEnabled: oauthCfg.selfOAuthEnabled,
              auth0Enabled: oauthCfg.auth0Enabled,
              staticBearerEnabled: oauthCfg.staticBearerEnabled,
              auth0AudienceConfigured: Boolean(getAuth0Audience()),
            },
            gameBridge: {
              connected: bridgeTel.connected,
              commandsDispatched: bridgeTel.commandsDispatched,
              averageLatencyMs: bridgeTel.averageLatencyMs,
            },
          },
        };
      },
    },
    {
      name: "get_connection_detector_status",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Returns unified real-time connection state ('connected' | 'disconnected' | 'authorizing' | 'error') for ChatGPT/MCP, Game Bridge, and OAuth SELF without false positives.",
      annotations: {
        title: "Get Connection Detector Status",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          runProbe: {
            type: "boolean",
            description: "When true, runs a live lightweight probe against the Game Bridge when connected and updates responsiveness tracking.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        let probe: { executed: boolean; ok: boolean; latencyMs: number; error?: string } | null = null;
        if (Boolean(args.runProbe)) {
          const startedAt = Date.now();
          if (hasActiveBridgeClient()) {
            const res = await callRunningGame("get_world_state", {}, 5000, { signal: ctx.signal });
            const latencyMs = Date.now() - startedAt;
            recordMcpProbeResult(res.ok, latencyMs, res.ok ? undefined : res.error || res.errorCode);
            probe = {
              executed: true,
              ok: res.ok,
              latencyMs,
              ...(res.ok ? {} : { error: res.error || res.errorCode || "probe_failed" }),
            };
          } else {
            const latencyMs = Date.now() - startedAt;
            probe = {
              executed: false,
              ok: false,
              latencyMs,
              error: "No active Game Bridge client connected",
            };
          }
        }
        const report = getUnifiedConnectionDetectorReport();
        return {
          ok: true,
          summaryText: `Detector overall=${report.overallState} (chatgpt=${report.chatgpt.state}, bridge=${report.gameBridge.state}, oauth=${report.oauth.state})`,
          data: {
            ...report,
            ...(probe ? { probe } : {}),
          },
        };
      },
    },
    {
      name: "diagnose_game_bridge",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Inspects detailed Game Bridge health, ACK/execution latencies, pending and UNKNOWN commands, detector state, and optionally triggers safe state recovery.",
      annotations: {
        title: "Diagnose Game Bridge",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          attemptRecovery: {
            type: "boolean",
            description: "When true, prunes idle MCP sessions and expired OAuth artifacts and resets consecutive failure streak.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const recovery = Boolean(args.attemptRecovery) ? recoverConnectionDetectorState() : null;
        const status = getBridgeStatus();
        const telemetry = getBridgeTelemetry();
        const detector = recovery ? recovery.report : getUnifiedConnectionDetectorReport();
        const recentCommands = telemetry.recentCommands || [];
        const unknownOrFailed = recentCommands.filter((c) => c.state === "UNKNOWN" || c.state === "FAILED");
        const pending = recentCommands.filter((c) => c.state === "DISPATCHED" || c.state === "RECEIVED");

        return {
          ok: true,
          summaryText: `Game Bridge state=${detector.gameBridge.state}, pending=${status.pendingCount}, unknownOrFailed=${unknownOrFailed.length}`,
          data: {
            gameBridgeDetector: detector.gameBridge,
            overallState: detector.overallState,
            bridgeStatus: status,
            telemetry: {
              lastHeartbeatAt: telemetry.lastHeartbeatAt,
              lastSyncAt: telemetry.lastSyncAt,
              commandsDispatched: telemetry.commandsDispatched,
              commandsAcked: telemetry.commandsAcked,
              commandsAckedRejected: telemetry.commandsAckedRejected,
              commandsExecuting: telemetry.commandsExecuting,
              commandsSuccessful: telemetry.commandsSuccessful,
              commandsFailed: telemetry.commandsFailed,
              commandsTimedOut: telemetry.commandsTimedOut,
              commandsExpired: telemetry.commandsExpired,
              lateAcksAccepted: telemetry.lateAcksAccepted,
              lateResultsAccepted: telemetry.lateResultsAccepted,
              executedWithoutAck: telemetry.executedWithoutAck,
              duplicateAcksIgnored: telemetry.duplicateAcksIgnored,
              duplicateResultsIgnored: telemetry.duplicateResultsIgnored,
              averageAckLatencyMs: telemetry.averageAckLatencyMs,
              averageLatencyMs: telemetry.averageLatencyMs,
              httpErrors: telemetry.httpErrors,
              timeoutReasons: telemetry.timeoutReasons,
            },
            pendingCommands: pending.slice(0, 15),
            recentUnknownOrFailedCommands: unknownOrFailed.slice(0, 15),
            connectedPlayers: multiplayerRegistry.getAllConnectedPlayers(),
            recommendedActions: detector.recommendedActions,
            ...(recovery
              ? {
                  recovery: {
                    prunedSessions: recovery.prunedSessions,
                    prunedOAuthArtifacts: recovery.prunedOAuthArtifacts,
                    clearedToolErrorStreak: recovery.clearedToolErrorStreak,
                  },
                }
              : {}),
          },
        };
      },
    },
    {
      name: "get_command_status",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Checks the real lifecycle state of a previously dispatched Game Bridge command (DISPATCHED, RECEIVED, EXECUTING, EXECUTED, FAILED, or UNKNOWN) including ACK/execution latencies, progress, late/duplicate acceptance, and timeout reason.",
      annotations: {
        title: "Get Command Status",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      timeoutMs: 5000,
      inputSchema: {
        type: "object",
        properties: {
          commandId: {
            type: "string",
            minLength: 1,
            maxLength: 128,
            description: "Exact commandId or requestId returned by a Game Bridge command.",
          },
        },
        required: ["commandId"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const commandId = String(args.commandId || "").trim();
        if (!commandId) {
          return {
            ok: false,
            error: "commandId must be a non-empty string",
            isProtocolInvalidParams: true,
          };
        }
        const record = getBridgeCommandStatus(commandId);
        if (!record) {
          return {
            ok: false,
            errorCode: "COMMAND_NOT_FOUND",
            error: `Command "${commandId}" was not found or its retention window has expired.`,
          };
        }
        return {
          ok: true,
          summaryText: `Command ${commandId} (${record.action}): state=${record.state}${record.timeoutReason ? ` reason=${record.timeoutReason}` : ""}`,
          data: {
            commandId: record.commandId,
            requestId: record.requestId,
            action: record.action,
            state: record.state,
            dispatchedAt: record.dispatchedAt,
            receivedAt: record.receivedAt,
            executingAt: record.executingAt,
            completedAt: record.completedAt,
            timedOutAt: record.timedOutAt,
            ackTimeoutMs: record.ackTimeoutMs,
            executionTimeoutMs: record.executionTimeoutMs,
            totalTimeoutMs: record.totalTimeoutMs,
            ackLatencyMs: record.ackLatencyMs,
            executionLatencyMs: record.executionLatencyMs,
            totalLatencyMs: record.totalLatencyMs,
            duplicateAckCount: record.duplicateAckCount,
            duplicateResultCount: record.duplicateResultCount,
            lateAckAccepted: record.lateAckAccepted,
            lateResultAccepted: record.lateResultAccepted,
            executedWithoutAck: record.executedWithoutAck,
            progress: record.progress ?? null,
            resultOk: record.resultOk,
            ...(record.timeoutReason ? { timeoutReason: record.timeoutReason } : {}),
            ...(record.errorCode ? { errorCode: record.errorCode } : {}),
            ...(record.error ? { error: record.error } : {}),
            possiblyExecuted: record.state === "UNKNOWN" || record.state === "RECEIVED" || record.state === "EXECUTING",
            shouldRetryAutomatically: false,
          },
        };
      },
    },
    {
      name: "get_player_info",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Looks up canonical player metadata (Player 1, ChatGPT Player 2, or remote peer) by exact playerId or sessionId with strict validation.",
      annotations: {
        title: "Get Player Info",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      timeoutMs: 7000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: {
            type: "string",
            minLength: 1,
            maxLength: 128,
            description: "Exact playerId or sessionId (for example 'chatgpt_player_2' or Player 1 ID).",
          },
        },
        required: ["playerId"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const playerId = String(args.playerId || "").trim();
        if (!playerId) {
          return {
            ok: false,
            error: "playerId must be a non-empty string",
            isProtocolInvalidParams: true,
          };
        }
        if (hasActiveBridgeClient()) {
          const live = await callRunningGame("get_player_info", { playerId }, 5000, { signal: ctx.signal });
          if (live.ok && live.data) {
            return {
              ok: true,
              summaryText: `Loaded live info for player "${playerId}"`,
              data: { source: "live_bridge", ...(live.data as Record<string, any>) },
            };
          }
          if (live.errorCode === "PLAYER_NOT_FOUND") {
            return {
              ok: false,
              error: live.error || `Player "${playerId}" was not found`,
              errorCode: "PLAYER_NOT_FOUND",
            };
          }
        }
        const cached = multiplayerRegistry.getPlayerById(playerId);
        if (cached) {
          return {
            ok: true,
            summaryText: `Loaded cached registry info for player "${playerId}"`,
            data: { source: "registry_cache", player: cached },
          };
        }
        return {
          ok: false,
          error: `Player "${playerId}" was not found in active world or registry`,
          errorCode: "PLAYER_NOT_FOUND",
        };
      },
    },
    {
      name: "mcp_get_session_context",
      version: "1.0.0",
      category: "security",
      description:
        "Returns the isolated MCP session context: sessionId, transport, negotiated protocol version, granted permission scopes, log level, and resource subscriptions.",
      annotations: {
        title: "Get Session Context",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async (_args, ctx) => {
        const session = mcpSessions.getSession(ctx.sessionId);
        return {
          ok: true,
          summaryText: `Session ${ctx.sessionId} (${ctx.auth.authMethod})`,
          data: {
            sessionId: ctx.sessionId,
            protocolVersion: ctx.protocolVersion,
            transport: session?.transport || "unknown",
            authMethod: ctx.auth.authMethod,
            subject: ctx.auth.subject,
            grantedScopes: Array.from(ctx.auth.scopes),
            logLevel: session?.logLevel || "info",
            subscriptions: session ? Array.from(session.subscriptions) : [],
            requestCount: session?.requestCount || 0,
            toolCallCount: session?.toolCallCount || 0,
            clientInfo: session?.clientInfo || null,
          },
        };
      },
    },
    {
      name: "mcp_get_audit_log",
      version: "1.0.0",
      category: "security",
      description:
        "Inspects recent bounded MCP audit events for the current isolated session (or globally when caller holds mcp:admin scope). Secrets are automatically redacted.",
      annotations: {
        title: "Get Security Audit Log",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description: "Maximum audit entries to return (1-50, default 20).",
          },
          includeAllSessions: {
            type: "boolean",
            description: "When true (requires mcp:admin scope), includes events across all sessions.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const limit = typeof args.limit === "number" ? args.limit : 20;
        const includeAll = Boolean(args.includeAllSessions);
        if (includeAll && !ctx.auth.scopes.has("mcp:admin")) {
          return {
            ok: false,
            error: "Viewing cross-session audit logs requires the 'mcp:admin' scope.",
            errorCode: "FORBIDDEN_SCOPE",
          };
        }
        const entries = mcpAudit.queryAudit({
          sessionId: includeAll ? undefined : ctx.sessionId,
          limit,
        });
        return {
          ok: true,
          summaryText: `Returned ${entries.length} audit entry(ies)`,
          data: {
            scope: includeAll ? "global" : "session_isolated",
            count: entries.length,
            entries,
          },
        };
      },
    },
    {
      name: "mcp_list_pending_confirmations",
      version: "1.0.0",
      category: "security",
      description:
        "Lists pending sensitive-operation confirmation challenges bound to the current MCP session.",
      annotations: {
        title: "List Pending Confirmations",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async (_args, ctx) => {
        const pending = mcpAudit.listPendingForSession(ctx.sessionId, ctx.auth.subject);
        return {
          ok: true,
          summaryText: `${pending.length} pending confirmation(s)`,
          data: { pending },
        };
      },
    },
    {
      name: "mcp_confirm_action",
      version: "1.0.0",
      category: "security",
      description:
        "Approves a single-use sensitive operation confirmation challenge (token 'cfm_...') bound to the current session so the target tool can proceed.",
      annotations: {
        title: "Confirm Sensitive Action",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write"],
      inputSchema: {
        type: "object",
        properties: {
          confirmationToken: {
            type: "string",
            minLength: 10,
            maxLength: 120,
            description: "The confirmationToken returned by a sensitive tool.",
          },
        },
        required: ["confirmationToken"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const token = String(args.confirmationToken || "").trim();
        const res = mcpAudit.approveConfirmation(token, ctx.sessionId, ctx.auth.subject);
        if (!res.ok || !res.record) {
          return {
            ok: false,
            error: res.error || "Confirmation failed",
            errorCode: "CONFIRMATION_INVALID",
          };
        }
        return {
          ok: true,
          summaryText: `Approved confirmation for ${res.record.toolName}`,
          data: {
            approved: true,
            confirmationToken: res.record.token,
            toolName: res.record.toolName,
            nextStep: `Retry "${res.record.toolName}" with identical arguments plus _confirmationToken="${res.record.token}".`,
          },
        };
      },
    },
    {
      name: "mcp_terminate_session",
      version: "1.0.0",
      category: "admin",
      description:
        "Terminates an active MCP session by sessionId, aborting in-flight requests and closing attached SSE streams. Requires admin scope and single-use confirmation.",
      annotations: {
        title: "Terminate MCP Session",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:admin"],
      requiresConfirmation: true,
      confirmationReason: "Terminating an MCP session immediately disconnects active SSE streams and cancels in-flight tool calls.",
      inputSchema: {
        type: "object",
        properties: {
          targetSessionId: {
            type: "string",
            minLength: 4,
            maxLength: 512,
            description: "Target MCP session ID to terminate.",
          },
        },
        required: ["targetSessionId"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const sid = String(args.targetSessionId || "").trim();
        const terminated = mcpSessions.terminateSession(sid, "admin_terminated");
        if (!terminated) {
          return {
            ok: false,
            error: `Session "${sid}" not found or already closed.`,
            errorCode: "SESSION_NOT_FOUND",
          };
        }
        return {
          ok: true,
          summaryText: `Terminated session ${sid}`,
          data: { terminated: true, targetSessionId: sid },
        };
      },
    },
    {
      name: "mcp_get_extension_slots",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Lists the prepared INFDEV MOBILE REMAKE extensibility slots (world, building, inventory, entities, players, multiplayer, admin, diagnostics, player2) and their bridge payload contracts.",
      annotations: {
        title: "Inspect INFDEV Extension Slots",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const slots = infdevExtensions.listSlots();
        return {
          ok: true,
          summaryText: `${slots.length} INFDEV REMAKE extensibility slots ready`,
          data: {
            architectureStatus: "prepared_for_future_modules",
            slots,
          },
        };
      },
    },
    {
      name: "google_search",
      version: "1.0.0",
      category: "external",
      description:
        "Performs real-time Google web search via a configured authorized search provider (Google Custom Search JSON API or Serper API) and returns normalized MCP search results.",
      annotations: {
        title: "Google Web Search",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      requiredScopes: ["mcp:external"],
      timeoutMs: 12_000,
      rateLimit: { maxPerMinute: 20 },
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            minLength: 2,
            maxLength: 240,
            description: "Search query string.",
          },
          num: {
            type: "integer",
            minimum: 1,
            maximum: 10,
            description: "Number of results to return (1-10, default 5).",
          },
          language: {
            type: "string",
            minLength: 2,
            maxLength: 5,
            description: "Optional ISO language code (e.g. 'es', 'en').",
          },
          country: {
            type: "string",
            minLength: 2,
            maxLength: 4,
            description: "Optional country boost code (e.g. 'us', 'es', 'mx').",
          },
          safeSearch: {
            type: "string",
            enum: ["active", "off"],
            description: "SafeSearch setting (default 'active').",
          },
          siteSearch: {
            type: "string",
            maxLength: 100,
            description: "Optional domain restriction (e.g. 'modelcontextprotocol.io').",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        await ctx.sendProgress(1, 2, "Executing external Google search");
        const result = await executeGoogleSearch({
          query: String(args.query),
          num: typeof args.num === "number" ? args.num : 5,
          language: typeof args.language === "string" ? args.language : undefined,
          country: typeof args.country === "string" ? args.country : undefined,
          safeSearch: args.safeSearch === "off" ? "off" : "active",
          siteSearch: typeof args.siteSearch === "string" ? args.siteSearch : undefined,
          signal: ctx.signal,
          sessionId: ctx.sessionId,
          subject: ctx.auth.subject,
        });
        await ctx.sendProgress(2, 2, "Search completed");
        return result;
      },
    },
    {
      name: "http_fetch",
      version: "1.0.0",
      category: "external",
      description:
        "Executes an authorized, SSRF-protected outbound HTTP GET/HEAD request (blocking loopback/private/cloud-metadata IPs and enforcing allowlists & size caps), returning normalized JSON or text.",
      annotations: {
        title: "Authorized HTTP Fetch",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      requiredScopes: ["mcp:external"],
      timeoutMs: 16_000,
      rateLimit: { maxPerMinute: 25 },
      inputSchema: {
        type: "object",
        properties: {
          url: {
            type: "string",
            minLength: 8,
            maxLength: 1000,
            description: "Target http/https URL.",
          },
          method: {
            type: "string",
            enum: ["GET", "HEAD"],
            description: "HTTP method ('GET' or 'HEAD', default 'GET').",
          },
          headers: {
            type: "object",
            description: "Optional safe non-credential request headers.",
          },
          timeoutMs: {
            type: "integer",
            minimum: 1000,
            maximum: 15000,
            description: "Timeout in milliseconds (1000-15000, default 8000).",
          },
          maxChars: {
            type: "integer",
            minimum: 200,
            maximum: 32000,
            description: "Maximum response characters returned to ChatGPT (default 12000).",
          },
        },
        required: ["url"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        await ctx.sendProgress(1, 2, "Validating URL and fetching external resource");
        const res = await safeOutboundFetch({
          url: String(args.url),
          method: args.method === "HEAD" ? "HEAD" : "GET",
          headers: args.headers && typeof args.headers === "object" ? args.headers : undefined,
          timeoutMs: typeof args.timeoutMs === "number" ? args.timeoutMs : 8000,
          signal: ctx.signal,
          sessionId: ctx.sessionId,
          subject: ctx.auth.subject,
        });
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || "External fetch failed",
            errorCode: "EXTERNAL_FETCH_BLOCKED_OR_FAILED",
          };
        }
        const maxChars = typeof args.maxChars === "number" ? args.maxChars : 12000;
        const bodyRaw = res.bodyText || "";
        let parsedJson: unknown = undefined;
        if ((res.contentType || "").includes("json")) {
          try {
            parsedJson = JSON.parse(bodyRaw);
          } catch {}
        }
        await ctx.sendProgress(2, 2, "Response normalized");
        return {
          ok: true,
          summaryText: `HTTP ${res.status} from ${res.finalUrl} (${res.byteLength} bytes)`,
          data: {
            status: res.status,
            finalUrl: res.finalUrl,
            contentType: res.contentType,
            headers: res.headers,
            byteLength: res.byteLength,
            truncated: Boolean(res.truncated || bodyRaw.length > maxChars),
            ...(parsedJson !== undefined
              ? { json: parsedJson }
              : { bodyText: bodyRaw.slice(0, maxChars) }),
          },
        };
      },
    },
    {
      name: "extract_web_page",
      version: "1.0.0",
      category: "external",
      description:
        "Fetches an authorized public web page with full SSRF protections and extracts clean title, meta description, readable text, and top links normalized for ChatGPT.",
      annotations: {
        title: "Extract Normalized Web Page",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      requiredScopes: ["mcp:external"],
      timeoutMs: 16_000,
      rateLimit: { maxPerMinute: 20 },
      inputSchema: {
        type: "object",
        properties: {
          url: {
            type: "string",
            minLength: 8,
            maxLength: 1000,
            description: "Target public http/https page URL.",
          },
          maxChars: {
            type: "integer",
            minimum: 500,
            maximum: 24000,
            description: "Maximum extracted text length (500-24000, default 8000).",
          },
        },
        required: ["url"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        await ctx.sendProgress(1, 2, "Downloading web page safely");
        const res = await safeOutboundFetch({
          url: String(args.url),
          method: "GET",
          signal: ctx.signal,
          sessionId: ctx.sessionId,
          subject: ctx.auth.subject,
        });
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || "Failed to fetch web page",
            errorCode: "EXTERNAL_FETCH_BLOCKED_OR_FAILED",
          };
        }
        const maxChars = typeof args.maxChars === "number" ? args.maxChars : 8000;
        const ct = (res.contentType || "").toLowerCase();
        const raw = res.bodyText || "";

        if (ct.includes("html")) {
          const extracted = normalizeHtmlDocument(raw, res.finalUrl || String(args.url), maxChars);
          await ctx.sendProgress(2, 2, "Extracted readable page content");
          return {
            ok: true,
            summaryText: `Extracted "${extracted.title || res.finalUrl}" (${extracted.text.length} chars)`,
            data: {
              url: res.finalUrl,
              status: res.status,
              contentType: res.contentType,
              ...extracted,
            },
          };
        }

        await ctx.sendProgress(2, 2, "Normalized text/JSON document");
        return {
          ok: true,
          summaryText: `Fetched non-HTML document (${res.contentType})`,
          data: {
            url: res.finalUrl,
            status: res.status,
            contentType: res.contentType,
            title: "",
            description: "",
            text: raw.slice(0, maxChars),
            truncated: raw.length > maxChars,
            links: [],
          },
        };
      },
    },
  ];
}

function readJsonSafe(relPath: string): Record<string, any> | null {
  try {
    const full = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(full)) return null;
    return JSON.parse(fs.readFileSync(full, "utf8"));
  } catch {
    return null;
  }
}

export function registerBuiltinResourcesAndPrompts() {
  mcpRegistry.registerResource({
    uri: "infdev://mcp/catalog",
    name: "INFDEV MCP Tool Catalog",
    description: "Dynamic JSON catalog of all active MCP tools, versions, categories, scopes, and annotations.",
    mimeType: "application/json",
    subscribable: true,
    read: async ({ auth }) => ({
      mimeType: "application/json",
      text: JSON.stringify(
        {
          generatedAt: Date.now(),
          tools: mcpRegistry.generateToolDocs({ format: "json" }),
          accessibleCount: mcpRegistry.listTools({ auth }).length,
        },
        null,
        2
      ),
    }),
  });

  mcpRegistry.registerResource({
    uri: "infdev://mcp/health",
    name: "INFDEV MCP Health & Diagnostics",
    description: "Live server health, session stats, Android memory footprint, and external integration status.",
    mimeType: "application/json",
    subscribable: true,
    read: async () => ({
      mimeType: "application/json",
      text: JSON.stringify(
        {
          status: "healthy",
          uptimeSec: Math.round(process.uptime()),
          sessions: mcpSessions.getStats(),
          audit: mcpAudit.getAuditStats(),
          memory: getAndroidMemoryHint(),
          searchProvider: getConfiguredSearchProvider(),
        },
        null,
        2
      ),
    }),
  });

  mcpRegistry.registerResource({
    uri: "infdev://mcp/extensions",
    name: "INFDEV MOBILE REMAKE Extension Contracts",
    description: "Reserved extension slots and bridge payload limits for future INFDEV MOBILE REMAKE modules.",
    mimeType: "application/json",
    subscribable: true,
    read: async () => ({
      mimeType: "application/json",
      text: JSON.stringify(infdevExtensions.listSlots(), null, 2),
    }),
  });

  mcpRegistry.registerResource({
    uri: "voxel://project/metadata",
    name: "Project Metadata",
    description: "App metadata, capabilities, and available scripts.",
    mimeType: "application/json",
    subscribable: false,
    read: async () => ({
      mimeType: "application/json",
      text: JSON.stringify(readJsonSafe("metadata.json") || {}, null, 2),
    }),
  });

  mcpRegistry.registerResource({
    uri: "voxel://glama/claim",
    name: "Glama Connector Verification",
    description: "Glama.ai connector schema and claim verification payload.",
    mimeType: "application/json",
    subscribable: false,
    read: async () => ({
      mimeType: "application/json",
      text: JSON.stringify(readJsonSafe("public/.well-known/glama.json") || {}, null, 2),
    }),
  });

  // Resource Templates + Autocompletion
  mcpRegistry.registerResourceTemplate({
    uriTemplate: "infdev://mcp/docs/{toolName}",
    name: "Per-Tool MCP Documentation",
    description: "Returns detailed JSON schema and documentation for a single MCP tool by name.",
    mimeType: "application/json",
    matchAndRead: async (uri) => {
      const prefix = "infdev://mcp/docs/";
      if (!uri.startsWith(prefix)) return { matched: false };
      const toolName = decodeURIComponent(uri.slice(prefix.length)).trim();
      const tool = mcpRegistry.getTool(toolName);
      if (!tool) {
        return { matched: true, error: `Tool "${toolName}" not found` };
      }
      const docs = mcpRegistry.generateToolDocs({ toolName, format: "json" });
      return {
        matched: true,
        mimeType: "application/json",
        text: JSON.stringify(Array.isArray(docs) ? docs[0] : docs, null, 2),
      };
    },
    completeParam: async (paramName, prefix) => {
      if (paramName !== "toolName") return [];
      const p = prefix.toLowerCase();
      return mcpRegistry
        .listTools()
        .map((t) => t.name)
        .filter((name) => name.toLowerCase().startsWith(p))
        .slice(0, 20);
    },
  });

  // Built-in Prompts
  mcpRegistry.registerPrompt({
    name: "chatgpt_mcp_quickstart",
    description: "Guides ChatGPT through discovering capabilities, checking health, and safely executing tools.",
    arguments: [
      {
        name: "goal",
        description: "What task you want ChatGPT to perform with INFDEV MCP",
        required: false,
      },
    ],
    getMessages: async (args) => {
      const goal = String(args.goal || "inspect server capabilities and health").slice(0, 200);
      return {
        description: "ChatGPT INFDEV MCP operational workflow",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Use INFDEV MCP to accomplish: "${goal}". Start by calling mcp_list_capabilities and mcp_health_check, keep payloads concise, respect confirmation prompts if triggered, and report results clearly.`,
            },
          },
        ],
      };
    },
    completeArgument: async (argName, prefix) => {
      if (argName !== "goal") return [];
      const suggestions = [
        "inspect server capabilities and health",
        "search the web with google_search",
        "audit security logs and session context",
        "inspect INFDEV REMAKE extension slots",
      ];
      return suggestions.filter((s) => s.toLowerCase().startsWith(prefix.toLowerCase()));
    },
  });

  mcpRegistry.registerPrompt({
    name: "external_research_workflow",
    description: "Structured web research workflow using google_search and extract_web_page.",
    arguments: [
      {
        name: "topic",
        description: "Topic to search and summarize",
        required: true,
      },
    ],
    getMessages: async (args) => {
      const topic = String(args.topic || "MCP protocol").slice(0, 200);
      return {
        description: `External research prompt for ${topic}`,
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Research "${topic}" using google_search first. For the most relevant URLs returned, call extract_web_page to read normalized content, and synthesize a concise answer with source URLs.`,
            },
          },
        ],
      };
    },
  });
}
