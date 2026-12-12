import crypto from "crypto";
import type { AuditLogEntry, PendingConfirmationRecord } from "./types";

const MAX_AUDIT_ENTRIES = 250;
const MAX_PENDING_CONFIRMATIONS = 100;
const CONFIRMATION_TTL_MS = 3 * 60 * 1000;

const SECRET_KEY_PATTERN = /(token|secret|password|apikey|api_key|authorization|bearer|cookie|credential|private_key)/i;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.length > 260) {
      return `${value.slice(0, 240)}...[truncated]`;
    }
    return value.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]");
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveData(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value).slice(0, 30)) {
    if (SECRET_KEY_PATTERN.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactSensitiveData(v, depth + 1);
    }
  }
  return out;
}

class McpAuditAndConfirmationService {
  private entries: AuditLogEntry[] = [];
  private confirmations = new Map<string, PendingConfirmationRecord>();

  recordAudit(entry: Omit<AuditLogEntry, "id" | "timestamp">): AuditLogEntry {
    const full: AuditLogEntry = {
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      timestamp: Date.now(),
      ...entry,
      detail: String(redactSensitiveData(entry.detail)).slice(0, 240),
    };
    this.entries.unshift(full);
    if (this.entries.length > MAX_AUDIT_ENTRIES) {
      this.entries.length = MAX_AUDIT_ENTRIES;
    }
    return full;
  }

  queryAudit(options: { sessionId?: string; eventType?: AuditLogEntry["eventType"]; limit?: number } = {}): AuditLogEntry[] {
    const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 30)));
    const filtered = this.entries.filter((e) => {
      if (options.sessionId && e.sessionId !== options.sessionId) return false;
      if (options.eventType && e.eventType !== options.eventType) return false;
      return true;
    });
    return filtered.slice(0, limit);
  }

  getAuditStats() {
    let failures = 0;
    let denied = 0;
    for (const e of this.entries) {
      if (!e.ok) failures++;
      if (e.eventType === "tool_denied" || e.eventType === "auth_failed") denied++;
    }
    return {
      totalBuffered: this.entries.length,
      maxCapacity: MAX_AUDIT_ENTRIES,
      recentFailures: failures,
      recentDenials: denied,
    };
  }

  hashArguments(toolName: string, args: Record<string, any>): string {
    const canonical = stableStringify({ toolName, args });
    return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
  }

  private pruneConfirmations(now = Date.now()) {
    for (const [token, rec] of this.confirmations.entries()) {
      if (rec.expiresAt <= now || rec.consumed) {
        this.confirmations.delete(token);
      }
    }
    while (this.confirmations.size >= MAX_PENDING_CONFIRMATIONS) {
      const oldest = this.confirmations.keys().next().value;
      if (!oldest) break;
      this.confirmations.delete(oldest);
    }
  }

  createConfirmationChallenge(options: {
    sessionId: string;
    subject: string;
    toolName: string;
    args: Record<string, any>;
    reason: string;
  }): PendingConfirmationRecord {
    const now = Date.now();
    this.pruneConfirmations(now);
    const token = `cfm_${crypto.randomBytes(20).toString("hex")}`;
    const record: PendingConfirmationRecord = {
      token,
      sessionId: options.sessionId,
      subject: options.subject,
      toolName: options.toolName,
      argsHash: this.hashArguments(options.toolName, options.args),
      reason: options.reason.slice(0, 200),
      createdAt: now,
      expiresAt: now + CONFIRMATION_TTL_MS,
      consumed: false,
      approved: false,
    };
    this.confirmations.set(token, record);
    this.recordAudit({
      sessionId: options.sessionId,
      subject: options.subject,
      authMethod: "session",
      eventType: "confirmation_requested",
      target: options.toolName,
      ok: true,
      detail: `Confirmation required: ${record.reason}`,
    });
    return record;
  }

  approveConfirmation(token: string, sessionId: string, subject: string): { ok: boolean; error?: string; record?: PendingConfirmationRecord } {
    this.pruneConfirmations();
    const rec = this.confirmations.get(token);
    if (!rec) {
      return { ok: false, error: "Confirmation token not found or expired." };
    }
    if (rec.sessionId !== sessionId || rec.subject !== subject) {
      this.recordAudit({
        sessionId,
        subject,
        authMethod: "session",
        eventType: "confirmation_rejected",
        target: rec.toolName,
        ok: false,
        detail: "Session/subject mismatch when approving confirmation token",
      });
      return { ok: false, error: "Confirmation token does not belong to this session." };
    }
    if (Date.now() > rec.expiresAt) {
      this.confirmations.delete(token);
      return { ok: false, error: "Confirmation token expired." };
    }
    rec.approved = true;
    this.recordAudit({
      sessionId,
      subject,
      authMethod: "session",
      eventType: "confirmation_approved",
      target: rec.toolName,
      ok: true,
      detail: "Sensitive tool execution approved",
    });
    return { ok: true, record: rec };
  }

  consumeIfApproved(options: {
    token: string;
    sessionId: string;
    subject: string;
    toolName: string;
    args: Record<string, any>;
  }): { valid: boolean; reason?: string } {
    const rec = this.confirmations.get(options.token);
    if (!rec) return { valid: false, reason: "Confirmation token not found or expired." };
    if (rec.consumed) return { valid: false, reason: "Confirmation token was already used." };
    if (Date.now() > rec.expiresAt) {
      this.confirmations.delete(options.token);
      return { valid: false, reason: "Confirmation token expired." };
    }
    if (rec.sessionId !== options.sessionId || rec.subject !== options.subject) {
      return { valid: false, reason: "Confirmation token belongs to another session." };
    }
    if (!rec.approved) {
      return { valid: false, reason: "Confirmation token has not been approved yet via mcp_confirm_action." };
    }
    const expectedHash = this.hashArguments(options.toolName, options.args);
    if (rec.toolName !== options.toolName || rec.argsHash !== expectedHash) {
      return { valid: false, reason: "Confirmation token arguments do not match this invocation." };
    }
    rec.consumed = true;
    this.confirmations.delete(options.token);
    return { valid: true };
  }

  listPendingForSession(sessionId: string, subject: string) {
    this.pruneConfirmations();
    const out: Array<{
      token: string;
      toolName: string;
      reason: string;
      approved: boolean;
      expiresInSec: number;
    }> = [];
    const now = Date.now();
    for (const rec of this.confirmations.values()) {
      if (rec.sessionId === sessionId && rec.subject === subject && !rec.consumed && rec.expiresAt > now) {
        out.push({
          token: rec.token,
          toolName: rec.toolName,
          reason: rec.reason,
          approved: rec.approved,
          expiresInSec: Math.max(0, Math.ceil((rec.expiresAt - now) / 1000)),
        });
      }
    }
    return out;
  }

  resetForTests() {
    this.entries = [];
    this.confirmations.clear();
  }
}

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== "object") {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => stableStringify(item)).join(",")}]`;
  }
  const keys = Object.keys(val as Record<string, unknown>)
    .filter((k) => k !== "confirmationToken")
    .sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((val as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}

export const mcpAudit = new McpAuditAndConfirmationService();
