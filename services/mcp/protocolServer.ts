import { mcpAudit } from "./auditAndConfirm";
import { createBuiltinMcpTools, registerBuiltinResourcesAndPrompts } from "./builtinTools";
import { registerPreservedLegacyAssets } from "./legacyAdapter";
import { registerPlayer2Tools } from "./player2Tools";
import { registerProjectExpansionTools } from "./projectExpansionTools";
import { mcpSessions } from "./sessionManager";
import { mcpRegistry } from "./toolRegistry";
import {
  DEFAULT_MCP_PROTOCOL_VERSION,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
  MCP_LOG_LEVEL_SEVERITY,
  McpAuthContext,
  McpLogLevel,
  McpProtocolVersion,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  ToolScope,
} from "./types";

export const MCP_PROTOCOL_SERVER_INFO = {
  name: "infdev-mcp",
  title: "INFDEV MCP Server",
  version: "3.0.0",
};

const ALL_SCOPES_SET = new Set<ToolScope>([
  "mcp:read",
  "mcp:write",
  "mcp:external",
  "mcp:admin",
  "game:command",
]);

let registryBootstrapped = false;

export function ensureMcpRegistryBootstrapped() {
  if (registryBootstrapped) return;
  registryBootstrapped = true;
  // Register preserved project/game-bridge tools first, then built-in ChatGPT/MCP tools, expansion tools, and Player 2 tools
  registerPreservedLegacyAssets();
  mcpRegistry.registerTools(createBuiltinMcpTools(), { allowReplace: true });
  registerProjectExpansionTools();
  registerPlayer2Tools();
  registerBuiltinResourcesAndPrompts();
}

export function resetAndBootstrapMcpForTests() {
  registryBootstrapped = false;
  mcpRegistry.clearForTests();
  mcpSessions.resetForTests();
  mcpAudit.resetForTests();
  ensureMcpRegistryBootstrapped();
}

export interface HandleMcpContext {
  sessionId?: string;
  transport: "streamable-http" | "sse" | "stdio";
  auth?: McpAuthContext;
  onNotification?: (notification: JsonRpcNotification) => void;
}

export interface HandleMcpOutcome {
  response: JsonRpcResponse | null;
  sessionId?: string;
  protocolVersion?: McpProtocolVersion;
}

function defaultAuthContext(transport: HandleMcpContext["transport"]): McpAuthContext {
  return {
    authenticated: true,
    authMethod: transport === "stdio" ? "stdio_local" : "loopback",
    subject: transport === "stdio" ? "local_stdio_user" : "internal_caller",
    scopes: new Set<ToolScope>(ALL_SCOPES_SET),
  };
}

function jsonRpcError(id: string | number | null, code: number, message: string, data?: any): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function formatToolSuccess(id: string | number | null, data: any): JsonRpcResponse {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  const result: Record<string, any> = {
    content: [{ type: "text", text }],
  };
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    result.structuredContent = data;
  }
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

function formatToolError(
  id: string | number | null,
  message: string,
  errorCode?: string,
  details?: Record<string, any>
): JsonRpcResponse {
  const payload = {
    ok: false,
    error: message,
    ...(errorCode ? { errorCode } : {}),
    ...(details || {}),
  };
  return {
    jsonrpc: "2.0",
    id,
    result: {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    },
  };
}

function negotiateProtocolVersion(requested?: string): McpProtocolVersion {
  if (requested && (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
    return requested as McpProtocolVersion;
  }
  return DEFAULT_MCP_PROTOCOL_VERSION;
}

export async function handleMcpJsonRpc(
  req: JsonRpcRequest,
  ctx: HandleMcpContext = { transport: "streamable-http" }
): Promise<HandleMcpOutcome> {
  ensureMcpRegistryBootstrapped();

  const auth = ctx.auth || defaultAuthContext(ctx.transport);
  const hasId = req && req.id !== undefined && req.id !== null;
  const id = req?.id ?? null;

  if (!req || typeof req !== "object" || typeof req.method !== "string") {
    return {
      response: jsonRpcError(id, -32600, "Invalid JSON-RPC request"),
      sessionId: ctx.sessionId,
    };
  }

  // Handle notifications first
  if (req.method === "notifications/initialized") {
    if (ctx.sessionId) mcpSessions.markInitialized(ctx.sessionId);
    return {
      response: hasId ? { jsonrpc: "2.0", id, result: {} } : null,
      sessionId: ctx.sessionId,
    };
  }

  if (req.method === "notifications/cancelled") {
    const targetReqId = req.params?.requestId;
    const reason = typeof req.params?.reason === "string" ? req.params.reason : "Cancelled by client";
    if (ctx.sessionId && (typeof targetReqId === "string" || typeof targetReqId === "number")) {
      mcpSessions.cancelInflight(ctx.sessionId, targetReqId, reason);
    }
    return {
      response: hasId ? { jsonrpc: "2.0", id, result: {} } : null,
      sessionId: ctx.sessionId,
    };
  }

  if (req.method.startsWith("notifications/")) {
    return {
      response: hasId ? { jsonrpc: "2.0", id, result: {} } : null,
      sessionId: ctx.sessionId,
    };
  }

  // Initialize creates or refreshes session
  if (req.method === "initialize") {
    const requestedVersion =
      typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : undefined;
    const protocolVersion = negotiateProtocolVersion(requestedVersion);
    const session = mcpSessions.createSession({
      sessionId: ctx.sessionId,
      transport: ctx.transport,
      protocolVersion,
      auth,
      clientInfo: req.params?.clientInfo && typeof req.params.clientInfo === "object" ? req.params.clientInfo : undefined,
      clientCapabilities:
        req.params?.capabilities && typeof req.params.capabilities === "object"
          ? req.params.capabilities
          : undefined,
      stdioEmitter: ctx.transport === "stdio" ? ctx.onNotification : undefined,
    });

    return {
      sessionId: session.sessionId,
      protocolVersion,
      response: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: true },
            resources: { subscribe: true, listChanged: true },
            prompts: { listChanged: true },
            logging: {},
            completions: {},
          },
          serverInfo: MCP_PROTOCOL_SERVER_INFO,
          instructions:
            "INFDEV MCP Server: Start with mcp_list_capabilities or mcp_health_check. Use google_search / http_fetch / extract_web_page for external research, and follow confirmation prompts when executing sensitive actions.",
        },
      },
    };
  }

  // Ensure a session exists (for stateless callers or stdio callers without prior initialize)
  let session = ctx.sessionId ? mcpSessions.getSession(ctx.sessionId) : null;
  if (!session) {
    session = mcpSessions.createSession({
      sessionId: ctx.sessionId,
      transport: ctx.transport,
      protocolVersion: DEFAULT_MCP_PROTOCOL_VERSION,
      auth,
      stdioEmitter: ctx.transport === "stdio" ? ctx.onNotification : undefined,
    });
  } else if (session.ownerSubject !== auth.subject) {
    return {
      response: jsonRpcError(id, -32001, "Session ownership mismatch"),
      sessionId: session.sessionId,
      protocolVersion: session.protocolVersion,
    };
  }

  mcpSessions.touchSession(session.sessionId, req.method === "tools/call");

  switch (req.method) {
    case "ping": {
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: {} },
      };
    }

    case "logging/setLevel": {
      const level = String(req.params?.level || "").trim() as McpLogLevel;
      if (!Object.prototype.hasOwnProperty.call(MCP_LOG_LEVEL_SEVERITY, level)) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, `Invalid log level "${level}". Expected RFC 5424 level (debug..emergency).`),
        };
      }
      mcpSessions.setLogLevel(session.sessionId, level);
      const notify: JsonRpcNotification = {
        jsonrpc: "2.0",
        method: "notifications/message",
        params: { level, logger: "infdev-mcp", data: `Log level set to ${level}` },
      };
      ctx.onNotification?.(notify);
      mcpSessions.sendNotification(session.sessionId, notify);
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: {} },
      };
    }

    case "tools/list": {
      const accessible = mcpRegistry.listTools({ auth, includeDeprecated: true });
      const cursorStr = typeof req.params?.cursor === "string" ? req.params.cursor : "";
      const offset = cursorStr ? Math.max(0, parseInt(cursorStr, 10) || 0) : 0;
      const pageSize = 250;
      const slice = accessible.slice(offset, offset + pageSize);
      const nextCursor = offset + pageSize < accessible.length ? String(offset + pageSize) : undefined;

      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: {
          jsonrpc: "2.0",
          id,
          result: {
            tools: slice.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
              ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}),
              ...(t.annotations ? { annotations: t.annotations } : {}),
            })),
            ...(nextCursor ? { nextCursor } : {}),
          },
        },
      };
    }

    case "tools/call": {
      const name = String(req.params?.name || "").trim();
      const rawArgs = req.params?.arguments;
      if (!name) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, "Tool name is required"),
        };
      }
      if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, "Tool arguments must be an object"),
        };
      }

      const progressToken = req.params?._meta?.progressToken;
      const controller = mcpSessions.registerInflight(session.sessionId, id);

      const emitNotification = (notification: JsonRpcNotification) => {
        ctx.onNotification?.(notification);
        mcpSessions.sendNotification(session!.sessionId, notification);
      };

      try {
        const execOutcome = await mcpRegistry.executeTool(name, (rawArgs || {}) as Record<string, any>, {
          sessionId: session.sessionId,
          requestId: id,
          protocolVersion: session.protocolVersion,
          auth,
          signal: controller.signal,
          progressToken,
          sendProgress: async (progress, total, message) => {
            if (progressToken === undefined || progressToken === null) return;
            emitNotification({
              jsonrpc: "2.0",
              method: "notifications/progress",
              params: {
                progressToken,
                progress,
                ...(total !== undefined ? { total } : {}),
                ...(message ? { message } : {}),
              },
            });
          },
          log: async (level, logger, data) => {
            emitNotification({
              jsonrpc: "2.0",
              method: "notifications/message",
              params: { level, logger, data },
            });
          },
          callTool: async (nestedName, nestedArgs) =>
            mcpRegistry.executeTool(nestedName, nestedArgs, {
              sessionId: session!.sessionId,
              requestId: id,
              protocolVersion: session!.protocolVersion,
              auth,
              signal: controller.signal,
              sendProgress: async () => {},
              log: async () => {},
              callTool: async () => ({ ok: false, error: "Nested tool recursion limit reached" }),
            }),
        });

        if (execOutcome.isProtocolInvalidParams) {
          return {
            sessionId: session.sessionId,
            protocolVersion: session.protocolVersion,
            response: jsonRpcError(id, -32602, execOutcome.error || "Invalid tool parameters"),
          };
        }

        if (!execOutcome.ok) {
          return {
            sessionId: session.sessionId,
            protocolVersion: session.protocolVersion,
            response: formatToolError(
              id,
              execOutcome.error || "Tool execution failed",
              execOutcome.errorCode,
              execOutcome.errorDetails
            ),
          };
        }

        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: formatToolSuccess(id, execOutcome.data),
        };
      } finally {
        mcpSessions.clearInflight(session.sessionId, id);
      }
    }

    case "resources/list": {
      const resources = mcpRegistry
        .listResources()
        .filter((r) => mcpRegistry.hasRequiredScopes(auth, r.requiredScopes))
        .map((r) => ({
          uri: r.uri,
          name: r.name,
          description: r.description,
          mimeType: r.mimeType,
        }));
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: { resources } },
      };
    }

    case "resources/templates/list": {
      const templates = mcpRegistry
        .listResourceTemplates()
        .filter((t) => mcpRegistry.hasRequiredScopes(auth, t.requiredScopes))
        .map((t) => ({
          uriTemplate: t.uriTemplate,
          name: t.name,
          description: t.description,
          mimeType: t.mimeType,
        }));
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: { resourceTemplates: templates } },
      };
    }

    case "resources/read": {
      const uri = String(req.params?.uri || "").trim();
      if (!uri) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, "Resource uri is required"),
        };
      }
      const res = await mcpRegistry.readResourceByUri(uri, { sessionId: session.sessionId, auth });
      if (res.forbidden) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32001, res.error || "Forbidden resource"),
        };
      }
      if (!res.found) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32002, res.error || `Resource not found: ${uri}`),
        };
      }
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri, mimeType: res.mimeType || "application/json", text: res.text || "" }],
          },
        },
      };
    }

    case "resources/subscribe": {
      const uri = String(req.params?.uri || "").trim();
      const resource = mcpRegistry.getResource(uri);
      if (!resource) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32002, `Resource not found: ${uri}`),
        };
      }
      if (!resource.subscribable) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, `Resource "${uri}" does not support subscriptions`),
        };
      }
      mcpSessions.subscribeResource(session.sessionId, uri);
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: {} },
      };
    }

    case "resources/unsubscribe": {
      const uri = String(req.params?.uri || "").trim();
      mcpSessions.unsubscribeResource(session.sessionId, uri);
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: {} },
      };
    }

    case "prompts/list": {
      const prompts = mcpRegistry.listPrompts().map((p) => ({
        name: p.name,
        description: p.description,
        arguments: p.arguments,
      }));
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: { jsonrpc: "2.0", id, result: { prompts } },
      };
    }

    case "prompts/get": {
      const name = String(req.params?.name || "").trim();
      const prompt = mcpRegistry.getPrompt(name);
      if (!prompt) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, `Prompt not found: ${name}`),
        };
      }
      const args = (req.params?.arguments && typeof req.params.arguments === "object"
        ? req.params.arguments
        : {}) as Record<string, string>;
      for (const argSpec of prompt.arguments) {
        if (argSpec.required && (!args[argSpec.name] || !String(args[argSpec.name]).trim())) {
          return {
            sessionId: session.sessionId,
            protocolVersion: session.protocolVersion,
            response: jsonRpcError(id, -32602, `Missing required prompt argument: ${argSpec.name}`),
          };
        }
      }
      const promptRes = await prompt.getMessages(args, { sessionId: session.sessionId, auth });
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: {
          jsonrpc: "2.0",
          id,
          result: promptRes,
        },
      };
    }

    case "completion/complete": {
      const ref = req.params?.ref;
      const arg = req.params?.argument;
      const argName = typeof arg?.name === "string" ? arg.name : "";
      const prefix = typeof arg?.value === "string" ? arg.value : "";

      if (!ref || typeof ref !== "object" || !argName) {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, "completion/complete requires ref and argument.name"),
        };
      }

      let values: string[] = [];
      if (ref.type === "ref/prompt" && typeof ref.name === "string") {
        const prompt = mcpRegistry.getPrompt(ref.name);
        if (prompt?.completeArgument) {
          values = await prompt.completeArgument(argName, prefix);
        }
      } else if (ref.type === "ref/resource" && typeof ref.uri === "string") {
        for (const tmpl of mcpRegistry.listResourceTemplates()) {
          if (tmpl.uriTemplate === ref.uri && tmpl.completeParam) {
            values = await tmpl.completeParam(argName, prefix);
            break;
          }
        }
      } else {
        return {
          sessionId: session.sessionId,
          protocolVersion: session.protocolVersion,
          response: jsonRpcError(id, -32602, "Unsupported completion ref type"),
        };
      }

      const capped = values.slice(0, 20);
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: {
          jsonrpc: "2.0",
          id,
          result: {
            completion: {
              values: capped,
              total: values.length,
              hasMore: values.length > capped.length,
            },
          },
        },
      };
    }

    default:
      return {
        sessionId: session.sessionId,
        protocolVersion: session.protocolVersion,
        response: jsonRpcError(id, -32601, `Method not found: ${req.method}`),
      };
  }
}

export function getPublicMcpDiscoverySummary() {
  ensureMcpRegistryBootstrapped();
  return {
    protocol: "mcp",
    supportedProtocolVersions: SUPPORTED_MCP_PROTOCOL_VERSIONS,
    transports: ["streamable-http", "sse", "stdio"],
    serverInfo: MCP_PROTOCOL_SERVER_INFO,
    toolsCount: mcpRegistry.listTools().length,
    categories: mcpRegistry.getCategorySummary(),
    resourcesCount: mcpRegistry.listResources().length,
    resourceTemplatesCount: mcpRegistry.listResourceTemplates().length,
    promptsCount: mcpRegistry.listPrompts().length,
  };
}
