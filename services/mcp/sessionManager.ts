import crypto from "crypto";
import type { Response } from "express";
import { mcpAudit } from "./auditAndConfirm";
import {
  DEFAULT_MCP_PROTOCOL_VERSION,
  JsonRpcNotification,
  MCP_LOG_LEVEL_SEVERITY,
  McpAuthContext,
  McpLogLevel,
  McpProtocolVersion,
} from "./types";

const MAX_MCP_SESSIONS = 128;
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const MAX_SUBSCRIPTIONS_PER_SESSION = 32;
const MAX_ACTIVE_INFLIGHT_PER_SESSION = 8;

export interface McpSessionRecord {
  sessionId: string;
  transport: "streamable-http" | "sse" | "stdio";
  protocolVersion: McpProtocolVersion;
  ownerSubject: string;
  authMethod: McpAuthContext["authMethod"];
  clientInfo?: { name?: string; version?: string };
  clientCapabilities?: Record<string, any>;
  initialized: boolean;
  logLevel: McpLogLevel;
  subscriptions: Set<string>;
  inflightRequests: Map<string, AbortController>;
  sseStreams: Set<{
    res: Response;
    keepAlive: ReturnType<typeof setInterval>;
    closed: boolean;
  }>;
  stdioEmitter?: (notification: JsonRpcNotification) => void;
  createdAt: number;
  lastActivityAt: number;
  requestCount: number;
  toolCallCount: number;
}

class McpSessionManager {
  private sessions = new Map<string, McpSessionRecord>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  private ensureSweepScheduled() {
    if (this.cleanupTimer || this.sessions.size === 0) return;
    // Lightweight passive sweep only while sessions exist; unref() so stdio/tests exit cleanly
    this.cleanupTimer = setInterval(() => {
      this.pruneIdleSessions();
      if (this.sessions.size === 0 && this.cleanupTimer) {
        clearInterval(this.cleanupTimer);
        this.cleanupTimer = null;
      }
    }, 60_000);
    if (typeof this.cleanupTimer.unref === "function") {
      this.cleanupTimer.unref();
    }
  }

  pruneIdleSessions(now = Date.now()): number {
    let removed = 0;
    for (const [sid, session] of this.sessions.entries()) {
      if (session.transport === "stdio") continue;
      if (session.sseStreams.size === 0 && now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
        this.terminateSession(sid, "idle_timeout");
        removed++;
      }
    }
    while (this.sessions.size > MAX_MCP_SESSIONS) {
      let oldestSid: string | null = null;
      let oldestTime = Infinity;
      for (const [sid, rec] of this.sessions.entries()) {
        if (rec.transport === "stdio") continue;
        if (rec.lastActivityAt < oldestTime) {
          oldestTime = rec.lastActivityAt;
          oldestSid = sid;
        }
      }
      if (!oldestSid) break;
      this.terminateSession(oldestSid, "capacity_eviction");
      removed++;
    }
    return removed;
  }

  createSession(options: {
    sessionId?: string;
    transport: "streamable-http" | "sse" | "stdio";
    protocolVersion?: McpProtocolVersion;
    auth: McpAuthContext;
    clientInfo?: { name?: string; version?: string };
    clientCapabilities?: Record<string, any>;
    stdioEmitter?: (notification: JsonRpcNotification) => void;
  }): McpSessionRecord {
    const now = Date.now();
    this.pruneIdleSessions(now);

    const sessionId = options.sessionId || `mcp_${crypto.randomUUID()}`;
    const existing = this.sessions.get(sessionId);
    if (existing) {
      // Reconnection without duplicating session records
      existing.lastActivityAt = now;
      if (options.protocolVersion) existing.protocolVersion = options.protocolVersion;
      if (options.clientInfo) existing.clientInfo = options.clientInfo;
      if (options.clientCapabilities) existing.clientCapabilities = options.clientCapabilities;
      if (options.stdioEmitter) existing.stdioEmitter = options.stdioEmitter;
      return existing;
    }

    const record: McpSessionRecord = {
      sessionId,
      transport: options.transport,
      protocolVersion: options.protocolVersion || DEFAULT_MCP_PROTOCOL_VERSION,
      ownerSubject: options.auth.subject,
      authMethod: options.auth.authMethod,
      clientInfo: options.clientInfo,
      clientCapabilities: options.clientCapabilities,
      initialized: false,
      logLevel: "info",
      subscriptions: new Set<string>(),
      inflightRequests: new Map<string, AbortController>(),
      sseStreams: new Set(),
      stdioEmitter: options.stdioEmitter,
      createdAt: now,
      lastActivityAt: now,
      requestCount: 0,
      toolCallCount: 0,
    };

    this.sessions.set(sessionId, record);
    this.pruneIdleSessions(now);
    this.ensureSweepScheduled();

    mcpAudit.recordAudit({
      sessionId,
      subject: options.auth.subject,
      authMethod: options.auth.authMethod,
      eventType: "session_created",
      target: options.transport,
      ok: true,
      detail: `Client=${options.clientInfo?.name || "unknown"} proto=${record.protocolVersion}`,
    });

    return record;
  }

  getSession(sessionId: string): McpSessionRecord | null {
    if (!sessionId) return null;
    const rec = this.sessions.get(sessionId);
    if (!rec) return null;
    if (rec.transport !== "stdio" && rec.sseStreams.size === 0 && Date.now() - rec.lastActivityAt > SESSION_IDLE_TTL_MS) {
      this.terminateSession(sessionId, "idle_timeout");
      return null;
    }
    return rec;
  }

  getOwnedSession(sessionId: string, auth: McpAuthContext): { session: McpSessionRecord | null; forbidden: boolean } {
    const rec = this.getSession(sessionId);
    if (!rec) return { session: null, forbidden: false };
    if (rec.ownerSubject !== auth.subject) {
      return { session: null, forbidden: true };
    }
    rec.lastActivityAt = Date.now();
    return { session: rec, forbidden: false };
  }

  touchSession(sessionId: string, isToolCall = false) {
    const rec = this.sessions.get(sessionId);
    if (!rec) return;
    rec.lastActivityAt = Date.now();
    rec.requestCount += 1;
    if (isToolCall) rec.toolCallCount += 1;
  }

  markInitialized(sessionId: string) {
    const rec = this.sessions.get(sessionId);
    if (rec) {
      rec.initialized = true;
      rec.lastActivityAt = Date.now();
    }
  }

  setLogLevel(sessionId: string, level: McpLogLevel): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;
    rec.logLevel = level;
    rec.lastActivityAt = Date.now();
    return true;
  }

  subscribeResource(sessionId: string, uri: string): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;
    if (rec.subscriptions.size >= MAX_SUBSCRIPTIONS_PER_SESSION && !rec.subscriptions.has(uri)) {
      const oldest = rec.subscriptions.values().next().value;
      if (oldest) rec.subscriptions.delete(oldest);
    }
    rec.subscriptions.add(uri);
    rec.lastActivityAt = Date.now();
    return true;
  }

  unsubscribeResource(sessionId: string, uri: string): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;
    rec.lastActivityAt = Date.now();
    return rec.subscriptions.delete(uri);
  }

  registerInflight(sessionId: string, requestId: string | number | null): AbortController {
    const controller = new AbortController();
    const rec = this.sessions.get(sessionId);
    if (!rec || requestId === null || requestId === undefined) return controller;
    const key = String(requestId);
    if (rec.inflightRequests.size >= MAX_ACTIVE_INFLIGHT_PER_SESSION) {
      const oldestKey = rec.inflightRequests.keys().next().value;
      if (oldestKey) {
        rec.inflightRequests.get(oldestKey)?.abort("superseded");
        rec.inflightRequests.delete(oldestKey);
      }
    }
    rec.inflightRequests.set(key, controller);
    return controller;
  }

  clearInflight(sessionId: string, requestId: string | number | null) {
    if (requestId === null || requestId === undefined) return;
    const rec = this.sessions.get(sessionId);
    rec?.inflightRequests.delete(String(requestId));
  }

  cancelInflight(sessionId: string, requestId: string | number, reason = "Cancelled by client"): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;
    const key = String(requestId);
    const controller = rec.inflightRequests.get(key);
    if (!controller) return false;
    controller.abort(reason);
    rec.inflightRequests.delete(key);
    return true;
  }

  attachSseStream(sessionId: string, res: Response, endpointHint?: string): () => void {
    const rec = this.sessions.get(sessionId);
    if (!rec) {
      return () => {};
    }

    // Prevent stale/duplicate SSE streams on low-RAM Android reconnection (keep at most 2 per session)
    if (rec.sseStreams.size >= 2) {
      const oldest = rec.sseStreams.values().next().value;
      if (oldest) {
        this.detachStreamEntry(rec, oldest);
      }
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.setHeader("Mcp-Session-Id", sessionId);

    if (endpointHint) {
      try {
        res.write(`event: endpoint\ndata: ${endpointHint}\n\n`);
      } catch {}
    }

    const keepAlive = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        this.detachStreamEntry(rec, entry);
        return;
      }
      try {
        res.write(`: keep-alive\n\n`);
      } catch {
        this.detachStreamEntry(rec, entry);
      }
    }, 15_000);
    if (typeof keepAlive.unref === "function") {
      keepAlive.unref();
    }

    const entry = { res, keepAlive, closed: false };
    rec.sseStreams.add(entry);
    rec.lastActivityAt = Date.now();

    return () => {
      this.detachStreamEntry(rec, entry);
    };
  }

  private detachStreamEntry(
    rec: McpSessionRecord,
    entry: { res: Response; keepAlive: ReturnType<typeof setInterval>; closed: boolean }
  ) {
    if (entry.closed) return;
    entry.closed = true;
    clearInterval(entry.keepAlive);
    rec.sseStreams.delete(entry);
    try {
      if (!entry.res.writableEnded) {
        entry.res.end();
      }
    } catch {}
  }

  sendNotification(sessionId: string, notification: JsonRpcNotification): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;

    if (notification.method === "notifications/message") {
      const level = (notification.params?.level as McpLogLevel) || "info";
      if ((MCP_LOG_LEVEL_SEVERITY[level] ?? 1) < (MCP_LOG_LEVEL_SEVERITY[rec.logLevel] ?? 1)) {
        return false;
      }
    }

    let delivered = false;
    if (rec.stdioEmitter) {
      try {
        rec.stdioEmitter(notification);
        delivered = true;
      } catch {}
    }

    const payload = `event: message\ndata: ${JSON.stringify(notification)}\n\n`;
    for (const stream of Array.from(rec.sseStreams)) {
      if (stream.res.writableEnded || stream.res.destroyed) {
        this.detachStreamEntry(rec, stream);
        continue;
      }
      try {
        stream.res.write(payload);
        delivered = true;
      } catch {
        this.detachStreamEntry(rec, stream);
      }
    }
    return delivered;
  }

  notifyResourceUpdated(uri: string) {
    for (const session of this.sessions.values()) {
      if (session.subscriptions.has(uri)) {
        this.sendNotification(session.sessionId, {
          jsonrpc: "2.0",
          method: "notifications/resources/updated",
          params: { uri },
        });
      }
    }
  }

  broadcastNotification(method: string, params?: Record<string, any>) {
    for (const session of this.sessions.values()) {
      this.sendNotification(session.sessionId, {
        jsonrpc: "2.0",
        method,
        ...(params ? { params } : {}),
      });
    }
  }

  terminateSession(sessionId: string, reason = "client_terminated"): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;

    for (const controller of rec.inflightRequests.values()) {
      try {
        controller.abort(reason);
      } catch {}
    }
    rec.inflightRequests.clear();

    for (const stream of Array.from(rec.sseStreams)) {
      this.detachStreamEntry(rec, stream);
    }

    rec.subscriptions.clear();
    this.sessions.delete(sessionId);

    if (this.sessions.size === 0 && this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }

    mcpAudit.recordAudit({
      sessionId,
      subject: rec.ownerSubject,
      authMethod: rec.authMethod,
      eventType: "session_closed",
      target: rec.transport,
      ok: true,
      detail: `Reason=${reason} requests=${rec.requestCount} tools=${rec.toolCallCount}`,
    });

    return true;
  }

  getStats() {
    let activeSseStreams = 0;
    let totalInflight = 0;
    for (const s of this.sessions.values()) {
      activeSseStreams += s.sseStreams.size;
      totalInflight += s.inflightRequests.size;
    }
    return {
      activeSessions: this.sessions.size,
      maxSessions: MAX_MCP_SESSIONS,
      activeSseStreams,
      totalInflightRequests: totalInflight,
    };
  }

  resetForTests() {
    for (const sid of Array.from(this.sessions.keys())) {
      this.terminateSession(sid, "test_reset");
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

export const mcpSessions = new McpSessionManager();
