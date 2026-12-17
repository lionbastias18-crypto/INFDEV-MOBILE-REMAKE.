export type McpProtocolVersion = "2025-06-18" | "2025-03-26" | "2024-11-05";

export const SUPPORTED_MCP_PROTOCOL_VERSIONS: readonly McpProtocolVersion[] = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export const DEFAULT_MCP_PROTOCOL_VERSION: McpProtocolVersion = "2025-06-18";

export type McpLogLevel =
  | "debug"
  | "info"
  | "notice"
  | "warning"
  | "error"
  | "critical"
  | "alert"
  | "emergency";

export const MCP_LOG_LEVEL_SEVERITY: Record<McpLogLevel, number> = {
  debug: 0,
  info: 1,
  notice: 2,
  warning: 3,
  error: 4,
  critical: 5,
  alert: 6,
  emergency: 7,
};

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, any>;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: any;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: any;
  error?: JsonRpcErrorObject;
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, any>;
}

export type ToolCategory =
  | "protocol"
  | "diagnostics"
  | "security"
  | "external"
  | "project"
  | "autonomous"
  | "player"
  | "world"
  | "building"
  | "inventory"
  | "entities"
  | "multiplayer"
  | "addons"
  | "admin"
  | "player2";

export type ToolScope =
  | "mcp:read"
  | "mcp:write"
  | "mcp:external"
  | "mcp:admin"
  | "game:command";

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface JsonSchemaProperty {
  type?: "string" | "number" | "integer" | "boolean" | "object" | "array" | "null";
  description?: string;
  enum?: readonly (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
  additionalProperties?: boolean;
  default?: any;
}

export interface ToolInputSchema {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
  additionalProperties?: boolean;
}

export interface McpAuthContext {
  authenticated: boolean;
  authMethod: "bearer_token" | "oauth_jwt" | "auth0_jwt" | "stdio_local" | "loopback";
  subject: string;
  scopes: Set<ToolScope>;
  email?: string;
  clientId?: string;
}

export interface ToolExecutionContext {
  sessionId: string;
  requestId: string | number | null;
  protocolVersion: McpProtocolVersion;
  auth: McpAuthContext;
  signal: AbortSignal;
  progressToken?: string | number;
  confirmationToken?: string;
  sendProgress: (progress: number, total?: number, message?: string) => Promise<void>;
  log: (level: McpLogLevel, logger: string, data: any) => Promise<void>;
  callTool: (name: string, args: Record<string, any>) => Promise<ToolHandlerResult>;
}

export interface ToolContentBlock {
  type: "text" | "resource";
  text?: string;
  resource?: {
    uri: string;
    mimeType?: string;
    text: string;
  };
}

export interface ToolHandlerResult {
  ok: boolean;
  data?: any;
  error?: string;
  errorCode?: string;
  errorDetails?: Record<string, any>;
  summaryText?: string;
  isProtocolInvalidParams?: boolean;
}

export interface McpToolDefinition {
  name: string;
  version: string;
  category: ToolCategory;
  description: string;
  inputSchema: ToolInputSchema;
  outputSchema?: Record<string, any>;
  annotations?: ToolAnnotations;
  requiredScopes?: ToolScope[];
  requiresConfirmation?: boolean;
  confirmationReason?: string;
  timeoutMs?: number;
  rateLimit?: {
    maxPerMinute: number;
  };
  dependsOn?: string[];
  conflictsWith?: string[];
  deprecated?: boolean;
  replacedBy?: string;
  tags?: string[];
  supportedTransports?: ("streamable-http" | "sse" | "stdio")[];
  validate?: (args: Record<string, any>) => { ok: boolean; value?: Record<string, any>; error?: string };
  execute: (args: Record<string, any>, ctx: ToolExecutionContext) => Promise<ToolHandlerResult>;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  subscribable?: boolean;
  requiredScopes?: ToolScope[];
  read: (ctx: { sessionId: string; auth: McpAuthContext }) => Promise<{ text: string; mimeType?: string }>;
}

export interface McpResourceTemplateDefinition {
  uriTemplate: string;
  name: string;
  description: string;
  mimeType: string;
  requiredScopes?: ToolScope[];
  matchAndRead: (
    uri: string,
    ctx: { sessionId: string; auth: McpAuthContext }
  ) => Promise<{ matched: boolean; text?: string; mimeType?: string; error?: string }>;
  completeParam?: (paramName: string, prefix: string) => Promise<string[]>;
}

export interface McpPromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface McpPromptDefinition {
  name: string;
  description: string;
  arguments: McpPromptArgument[];
  getMessages: (
    args: Record<string, string>,
    ctx: { sessionId: string; auth: McpAuthContext }
  ) => Promise<{
    description?: string;
    messages: Array<{
      role: "user" | "assistant";
      content: { type: "text"; text: string };
    }>;
  }>;
  completeArgument?: (argName: string, prefix: string) => Promise<string[]>;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  sessionId: string;
  subject: string;
  authMethod: string;
  eventType:
    | "session_created"
    | "session_closed"
    | "tool_call"
    | "tool_denied"
    | "confirmation_requested"
    | "confirmation_approved"
    | "confirmation_rejected"
    | "resource_read"
    | "external_request"
    | "auth_failed"
    | "rate_limited";
  target: string;
  ok: boolean;
  durationMs?: number;
  detail: string;
}

export interface PendingConfirmationRecord {
  token: string;
  sessionId: string;
  subject: string;
  toolName: string;
  argsHash: string;
  reason: string;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
  approved: boolean;
}
