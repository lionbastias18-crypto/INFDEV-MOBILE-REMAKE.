import { checkRateLimit } from "../serverSecurity";
import { mcpAudit } from "./auditAndConfirm";
import { recordMcpToolOutcome } from "./connectionDetector";
import {
  JsonSchemaProperty,
  McpAuthContext,
  McpPromptDefinition,
  McpResourceDefinition,
  McpResourceTemplateDefinition,
  McpToolDefinition,
  ToolCategory,
  ToolExecutionContext,
  ToolHandlerResult,
  ToolInputSchema,
  ToolScope,
} from "./types";

const MAX_TOOL_TIMEOUT_MS = 120_000;
const DEFAULT_TOOL_TIMEOUT_MS = 15_000;

export function validateValueAgainstSchema(
  value: unknown,
  schema: JsonSchemaProperty,
  pathLabel: string
): { ok: boolean; error?: string } {
  if (schema.enum && !schema.enum.includes(value as any)) {
    return {
      ok: false,
      error: `${pathLabel} must be one of: ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`,
    };
  }

  switch (schema.type) {
    case "string": {
      if (typeof value !== "string") {
        return { ok: false, error: `${pathLabel} must be a string` };
      }
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return { ok: false, error: `${pathLabel} must have length >= ${schema.minLength}` };
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return { ok: false, error: `${pathLabel} must have length <= ${schema.maxLength}` };
      }
      if (schema.pattern !== undefined) {
        const re = new RegExp(schema.pattern);
        if (!re.test(value)) {
          return { ok: false, error: `${pathLabel} does not match expected pattern` };
        }
      }
      return { ok: true };
    }
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { ok: false, error: `${pathLabel} must be a finite ${schema.type}` };
      }
      if (schema.type === "integer" && !Number.isInteger(value)) {
        return { ok: false, error: `${pathLabel} must be an integer` };
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        return { ok: false, error: `${pathLabel} must be >= ${schema.minimum}` };
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        return { ok: false, error: `${pathLabel} must be <= ${schema.maximum}` };
      }
      return { ok: true };
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        return { ok: false, error: `${pathLabel} must be a boolean` };
      }
      return { ok: true };
    }
    case "array": {
      if (!Array.isArray(value)) {
        return { ok: false, error: `${pathLabel} must be an array` };
      }
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        return { ok: false, error: `${pathLabel} must contain at least ${schema.minItems} item(s)` };
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        return { ok: false, error: `${pathLabel} must contain at most ${schema.maxItems} item(s)` };
      }
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const itemCheck = validateValueAgainstSchema(value[i], schema.items, `${pathLabel}[${i}]`);
          if (!itemCheck.ok) return itemCheck;
        }
      }
      return { ok: true };
    }
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { ok: false, error: `${pathLabel} must be an object` };
      }
      const obj = value as Record<string, unknown>;
      const props = schema.properties || {};
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(obj)) {
          if (!Object.prototype.hasOwnProperty.call(props, key)) {
            return { ok: false, error: `Unexpected parameter: ${pathLabel}.${key}` };
          }
        }
      }
      if (schema.required) {
        for (const reqKey of schema.required) {
          if (obj[reqKey] === undefined) {
            return { ok: false, error: `Missing required parameter: ${pathLabel}.${reqKey}` };
          }
        }
      }
      for (const [key, propSchema] of Object.entries(props)) {
        if (obj[key] !== undefined) {
          const check = validateValueAgainstSchema(obj[key], propSchema, `${pathLabel}.${key}`);
          if (!check.ok) return check;
        }
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

export function validateToolInput(
  args: Record<string, any>,
  schema: ToolInputSchema
): { ok: boolean; error?: string } {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "Tool arguments must be an object" };
  }
  const props = schema.properties || {};
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) {
        return { ok: false, error: `Unexpected parameter: ${key}` };
      }
    }
  }
  if (schema.required) {
    for (const reqKey of schema.required) {
      if (args[reqKey] === undefined) {
        return { ok: false, error: `Missing required parameter: ${reqKey}` };
      }
    }
  }
  for (const [key, propSchema] of Object.entries(props)) {
    if (args[key] !== undefined) {
      const check = validateValueAgainstSchema(args[key], propSchema, key);
      if (!check.ok) return check;
    }
  }
  return { ok: true };
}

export interface ToolCompatibilityIssue {
  tool: string;
  issueType: "missing_dependency" | "conflict" | "invalid_schema" | "duplicate_override";
  detail: string;
}

class McpRegistry {
  private tools = new Map<string, McpToolDefinition>();
  private resources = new Map<string, McpResourceDefinition>();
  private resourceTemplates = new Map<string, McpResourceTemplateDefinition>();
  private prompts = new Map<string, McpPromptDefinition>();
  private registrationEvents: string[] = [];

  registerTool(def: McpToolDefinition, options: { allowReplace?: boolean } = {}): void {
    if (!def.name || !/^[a-zA-Z0-9_.-]{2,64}$/.test(def.name)) {
      throw new Error(`Invalid MCP tool name: "${def.name}"`);
    }
    if (!def.inputSchema || def.inputSchema.type !== "object") {
      throw new Error(`Tool "${def.name}" must define an object inputSchema`);
    }
    if (this.tools.has(def.name) && !options.allowReplace) {
      this.registrationEvents.push(`duplicate_override:${def.name}`);
    }
    this.tools.set(def.name, def);
  }

  registerTools(defs: McpToolDefinition[], options: { allowReplace?: boolean } = {}): void {
    for (const d of defs) {
      this.registerTool(d, options);
    }
  }

  unregisterTool(name: string): boolean {
    return this.tools.delete(name);
  }

  getTool(name: string): McpToolDefinition | undefined {
    return this.tools.get(name);
  }

  listTools(options: { category?: ToolCategory; auth?: McpAuthContext; includeDeprecated?: boolean } = {}): McpToolDefinition[] {
    const out: McpToolDefinition[] = [];
    for (const tool of this.tools.values()) {
      if (options.category && tool.category !== options.category) continue;
      if (options.includeDeprecated === false && tool.deprecated) continue;
      if (options.auth && !this.hasRequiredScopes(options.auth, tool.requiredScopes)) continue;
      out.push(tool);
    }
    return out;
  }

  hasRequiredScopes(auth: McpAuthContext, required?: ToolScope[]): boolean {
    if (!required || required.length === 0) return true;
    return required.every((scope) => auth.scopes.has(scope));
  }

  detectCompatibilityIssues(): ToolCompatibilityIssue[] {
    const issues: ToolCompatibilityIssue[] = [];
    const seen = new Set(this.tools.keys());

    for (const tool of this.tools.values()) {
      if (tool.dependsOn) {
        for (const dep of tool.dependsOn) {
          if (!seen.has(dep)) {
            issues.push({
              tool: tool.name,
              issueType: "missing_dependency",
              detail: `Depends on unregistered tool "${dep}"`,
            });
          }
        }
      }
      if (tool.conflictsWith) {
        for (const conflict of tool.conflictsWith) {
          if (seen.has(conflict)) {
            issues.push({
              tool: tool.name,
              issueType: "conflict",
              detail: `Declared conflict with active tool "${conflict}"`,
            });
          }
        }
      }
      if (!tool.description || tool.description.trim().length < 10) {
        issues.push({
          tool: tool.name,
          issueType: "invalid_schema",
          detail: "Description is too short for reliable AI discovery",
        });
      }
    }

    return issues;
  }

  async executeTool(
    toolName: string,
    rawArgs: Record<string, any>,
    ctx: ToolExecutionContext
  ): Promise<ToolHandlerResult> {
    const tool = this.tools.get(toolName);
    if (!tool) {
      return {
        ok: false,
        error: `Unknown tool: ${toolName}`,
        isProtocolInvalidParams: true,
      };
    }

    if (!this.hasRequiredScopes(ctx.auth, tool.requiredScopes)) {
      mcpAudit.recordAudit({
        sessionId: ctx.sessionId,
        subject: ctx.auth.subject,
        authMethod: ctx.auth.authMethod,
        eventType: "tool_denied",
        target: toolName,
        ok: false,
        detail: `Missing required scope(s): ${(tool.requiredScopes || []).join(", ")}`,
      });
      return {
        ok: false,
        error: `Permission denied for "${toolName}". Required scopes: ${(tool.requiredScopes || []).join(", ")}`,
        errorCode: "FORBIDDEN_SCOPE",
      };
    }

    // Extract optional confirmationToken meta-argument cleanly without breaking additionalProperties:false schemas
    const argsCopy = { ...(rawArgs || {}) };
    const providedConfirmationToken =
      typeof ctx.confirmationToken === "string" && ctx.confirmationToken
        ? ctx.confirmationToken
        : typeof argsCopy._confirmationToken === "string"
          ? argsCopy._confirmationToken
          : undefined;
    if (Object.prototype.hasOwnProperty.call(argsCopy, "_confirmationToken")) {
      delete argsCopy._confirmationToken;
    }

    const schemaCheck = validateToolInput(argsCopy, tool.inputSchema);
    if (!schemaCheck.ok) {
      return {
        ok: false,
        error: schemaCheck.error || `Invalid parameters for ${toolName}`,
        isProtocolInvalidParams: true,
      };
    }

    let normalizedArgs = argsCopy;
    if (tool.validate) {
      const customCheck = tool.validate(argsCopy);
      if (!customCheck.ok) {
        return {
          ok: false,
          error: customCheck.error || `Invalid parameters for ${toolName}`,
          isProtocolInvalidParams: true,
        };
      }
      if (customCheck.value) {
        normalizedArgs = customCheck.value;
      }
    }

    if (tool.dependsOn && tool.dependsOn.length > 0) {
      const missingDeps = tool.dependsOn.filter((dep) => !this.tools.has(dep));
      if (missingDeps.length > 0) {
        return {
          ok: false,
          error: `Tool "${toolName}" cannot run because required dependencies are unavailable: ${missingDeps.join(", ")}`,
          errorCode: "MISSING_DEPENDENCY",
        };
      }
    }

    if (tool.rateLimit) {
      const rl = checkRateLimit(
        `mcp-tool:${tool.name}`,
        ctx.sessionId,
        tool.rateLimit.maxPerMinute,
        60_000
      );
      if (!rl.allowed) {
        mcpAudit.recordAudit({
          sessionId: ctx.sessionId,
          subject: ctx.auth.subject,
          authMethod: ctx.auth.authMethod,
          eventType: "rate_limited",
          target: toolName,
          ok: false,
          detail: `Exceeded ${tool.rateLimit.maxPerMinute}/min; retryAfter=${rl.retryAfterSec}s`,
        });
        return {
          ok: false,
          error: `Rate limit reached for "${toolName}". Retry in ${rl.retryAfterSec}s.`,
          errorCode: "RATE_LIMITED",
          errorDetails: { retryAfterSec: rl.retryAfterSec },
        };
      }
    }

    if (tool.requiresConfirmation) {
      if (!providedConfirmationToken) {
        const challenge = mcpAudit.createConfirmationChallenge({
          sessionId: ctx.sessionId,
          subject: ctx.auth.subject,
          toolName,
          args: normalizedArgs,
          reason: tool.confirmationReason || `Sensitive operation "${toolName}" requires explicit confirmation.`,
        });
        return {
          ok: false,
          error: `Confirmation required before executing "${toolName}". Call mcp_confirm_action with confirmationToken="${challenge.token}", then retry with _confirmationToken.`,
          errorCode: "CONFIRMATION_REQUIRED",
          errorDetails: {
            confirmationRequired: true,
            confirmationToken: challenge.token,
            reason: challenge.reason,
            expiresAt: challenge.expiresAt,
          },
        };
      }

      const verify = mcpAudit.consumeIfApproved({
        token: providedConfirmationToken,
        sessionId: ctx.sessionId,
        subject: ctx.auth.subject,
        toolName,
        args: normalizedArgs,
      });
      if (!verify.valid) {
        return {
          ok: false,
          error: verify.reason || "Invalid or unapproved confirmation token",
          errorCode: "CONFIRMATION_INVALID",
        };
      }
    }

    if (ctx.signal.aborted) {
      return {
        ok: false,
        error: `Operation "${toolName}" was cancelled before execution.`,
        errorCode: "CANCELLED",
      };
    }

    const startedAt = Date.now();
    const timeoutMs = Math.max(
      1000,
      Math.min(MAX_TOOL_TIMEOUT_MS, tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS)
    );

    const execController = new AbortController();
    const onParentAbort = () => execController.abort(ctx.signal.reason || "cancelled");
    ctx.signal.addEventListener("abort", onParentAbort, { once: true });

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeoutPromise = new Promise<ToolHandlerResult>((resolve) => {
        timer = setTimeout(() => {
          execController.abort("timeout");
          resolve({
            ok: false,
            error: `Tool "${toolName}" timed out after ${timeoutMs}ms`,
            errorCode: "TIMEOUT",
          });
        }, timeoutMs);
      });

      const scopedCtx: ToolExecutionContext = {
        ...ctx,
        signal: execController.signal,
      };

      const outcome = await Promise.race([tool.execute(normalizedArgs, scopedCtx), timeoutPromise]);
      const durationMs = Date.now() - startedAt;

      recordMcpToolOutcome({
        toolName,
        ok: outcome.ok,
        durationMs,
        error: outcome.ok ? undefined : outcome.error,
        errorCode: outcome.ok ? undefined : outcome.errorCode,
      });

      mcpAudit.recordAudit({
        sessionId: ctx.sessionId,
        subject: ctx.auth.subject,
        authMethod: ctx.auth.authMethod,
        eventType: "tool_call",
        target: toolName,
        ok: outcome.ok,
        durationMs,
        detail: outcome.ok
          ? outcome.summaryText || "ok"
          : outcome.error || "failed",
      });

      return outcome;
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const message = err instanceof Error ? err.message : String(err || "Tool execution failed");
      const errorCode = execController.signal.aborted ? "CANCELLED_OR_TIMEOUT" : "TOOL_EXECUTION_ERROR";
      recordMcpToolOutcome({
        toolName,
        ok: false,
        durationMs,
        error: message,
        errorCode,
      });
      mcpAudit.recordAudit({
        sessionId: ctx.sessionId,
        subject: ctx.auth.subject,
        authMethod: ctx.auth.authMethod,
        eventType: "tool_call",
        target: toolName,
        ok: false,
        durationMs,
        detail: message,
      });
      return {
        ok: false,
        error: message,
        errorCode,
      };
    } finally {
      if (timer) clearTimeout(timer);
      ctx.signal.removeEventListener("abort", onParentAbort);
    }
  }

  registerResource(def: McpResourceDefinition): void {
    this.resources.set(def.uri, def);
  }

  getResource(uri: string): McpResourceDefinition | undefined {
    return this.resources.get(uri);
  }

  listResources(): McpResourceDefinition[] {
    return Array.from(this.resources.values());
  }

  registerResourceTemplate(def: McpResourceTemplateDefinition): void {
    this.resourceTemplates.set(def.uriTemplate, def);
  }

  listResourceTemplates(): McpResourceTemplateDefinition[] {
    return Array.from(this.resourceTemplates.values());
  }

  async readResourceByUri(
    uri: string,
    ctx: { sessionId: string; auth: McpAuthContext }
  ): Promise<{ found: boolean; text?: string; mimeType?: string; error?: string; forbidden?: boolean }> {
    const exact = this.resources.get(uri);
    if (exact) {
      if (!this.hasRequiredScopes(ctx.auth, exact.requiredScopes)) {
        return { found: true, forbidden: true, error: "Insufficient scope to read resource" };
      }
      const res = await exact.read(ctx);
      mcpAudit.recordAudit({
        sessionId: ctx.sessionId,
        subject: ctx.auth.subject,
        authMethod: ctx.auth.authMethod,
        eventType: "resource_read",
        target: uri,
        ok: true,
        detail: `mime=${res.mimeType || exact.mimeType}`,
      });
      return { found: true, text: res.text, mimeType: res.mimeType || exact.mimeType };
    }

    for (const tmpl of this.resourceTemplates.values()) {
      if (!this.hasRequiredScopes(ctx.auth, tmpl.requiredScopes)) continue;
      const attempt = await tmpl.matchAndRead(uri, ctx);
      if (attempt.matched) {
        if (attempt.error) {
          return { found: false, error: attempt.error };
        }
        mcpAudit.recordAudit({
          sessionId: ctx.sessionId,
          subject: ctx.auth.subject,
          authMethod: ctx.auth.authMethod,
          eventType: "resource_read",
          target: uri,
          ok: true,
          detail: `template=${tmpl.uriTemplate}`,
        });
        return { found: true, text: attempt.text || "", mimeType: attempt.mimeType || tmpl.mimeType };
      }
    }

    return { found: false, error: `Resource not found: ${uri}` };
  }

  registerPrompt(def: McpPromptDefinition): void {
    this.prompts.set(def.name, def);
  }

  getPrompt(name: string): McpPromptDefinition | undefined {
    return this.prompts.get(name);
  }

  listPrompts(): McpPromptDefinition[] {
    return Array.from(this.prompts.values());
  }

  getCategorySummary(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const tool of this.tools.values()) {
      counts[tool.category] = (counts[tool.category] || 0) + 1;
    }
    return counts;
  }

  generateToolDocs(options: { category?: ToolCategory; toolName?: string; format?: "json" | "markdown" } = {}) {
    let selected = this.listTools({ category: options.category });
    if (options.toolName) {
      selected = selected.filter((t) => t.name === options.toolName);
    }

    const entries = selected.map((t) => ({
      name: t.name,
      version: t.version,
      category: t.category,
      description: t.description,
      requiredScopes: t.requiredScopes || ["mcp:read"],
      requiresConfirmation: Boolean(t.requiresConfirmation),
      timeoutMs: t.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS,
      annotations: t.annotations || {},
      dependsOn: t.dependsOn || [],
      conflictsWith: t.conflictsWith || [],
      deprecated: Boolean(t.deprecated),
      parameters: t.inputSchema.properties,
      requiredParameters: t.inputSchema.required || [],
    }));

    if (options.format === "markdown") {
      const lines = ["# INFDEV MCP Tool Catalog", ""];
      for (const e of entries) {
        lines.push(`## \`${e.name}\` (v${e.version} · ${e.category})`);
        lines.push(e.description);
        lines.push(`- Scopes: \`${e.requiredScopes.join("`, `")}\``);
        if (e.requiresConfirmation) lines.push("- Requires explicit confirmation token");
        const paramKeys = Object.keys(e.parameters || {});
        if (paramKeys.length > 0) {
          lines.push("- Parameters:");
          for (const pk of paramKeys) {
            const p = (e.parameters as Record<string, JsonSchemaProperty>)[pk];
            const reqMark = e.requiredParameters.includes(pk) ? " (required)" : "";
            lines.push(`  - \`${pk}\` (${p.type || "any"}${reqMark}): ${p.description || ""}`);
          }
        }
        lines.push("");
      }
      return lines.join("\n");
    }

    return entries;
  }

  clearForTests() {
    this.tools.clear();
    this.resources.clear();
    this.resourceTemplates.clear();
    this.prompts.clear();
    this.registrationEvents = [];
  }
}

export const mcpRegistry = new McpRegistry();
