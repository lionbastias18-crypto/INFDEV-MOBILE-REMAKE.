import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import type { Response } from "express";
import { mcpAudit } from "./auditAndConfirm";
import {
  DEFAULT_MCP_PROTOCOL_VERSION,
  JsonRpcNotification,
  MCP_LOG_LEVEL_SEVERITY,
  McpAuthContext,
  McpLogLevel,
  McpProtocolVersion,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from "./types";

const MAX_MCP_SESSIONS = 128;
const MAX_REVOKED_SESSIONS = 512;
const SESSION_IDLE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours to align with OAuth access token window
const MAX_SUBSCRIPTIONS_PER_SESSION = 32;
const MAX_ACTIVE_INFLIGHT_PER_SESSION = 8;

const EPHEMERAL_SESSION_SIGNING_KEY = crypto.randomBytes(32).toString("hex");

function getSessionSigningSecret(): string {
  return (
    process.env.MCP_OAUTH_SECRET?.trim() ||
    process.env.GAME_SESSION_SECRET?.trim() ||
    EPHEMERAL_SESSION_SIGNING_KEY
  );
}

function getSessionStateFilePath(): string {
  const configured = process.env.MCP_SESSIONS_STATE_FILE?.trim();
  if (configured) return configured;
  return path.join(os.tmpdir(), "infdev-mcp-sessions-state.json");
}

function sha256Hex(val: string): string {
  return crypto.createHash("sha256").update(val, "utf8").digest("hex");
}

interface SealedSessionPayload {
  v: 1;
  u: string;
  t: "streamable-http" | "sse";
  p: McpProtocolVersion;
  sh: string;
  am: McpAuthContext["authMethod"];
  c: number;
  e: number;
}

function sealSessionId(options: {
  transport: "streamable-http" | "sse";
  protocolVersion: McpProtocolVersion;
  auth: McpAuthContext;
  createdAt: number;
}): string {
  const payload: SealedSessionPayload = {
    v: 1,
    u: crypto.randomUUID().slice(0, 12),
    t: options.transport,
    p: options.protocolVersion,
    sh: sha256Hex(options.auth.subject).slice(0, 32),
    am: options.auth.authMethod,
    c: options.createdAt,
    e: options.createdAt + 24 * 3600 * 1000,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", `${getSessionSigningSecret()}:mcp-session-v1`)
    .update(payloadB64)
    .digest("base64url");
  return `mcp1.${payloadB64}.${sig}`;
}

function unsealSessionId(sessionId: string): SealedSessionPayload | null {
  if (!sessionId.startsWith("mcp1.")) return null;
  const parts = sessionId.split(".");
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expected = crypto
    .createHmac("sha256", `${getSessionSigningSecret()}:mcp-session-v1`)
    .update(payloadB64)
    .digest("base64url");
  const a = Buffer.from(sigB64, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SealedSessionPayload;
    if (
      parsed.v !== 1 ||
      typeof parsed.u !== "string" ||
      typeof parsed.sh !== "string" ||
      typeof parsed.c !== "number" ||
      typeof parsed.e !== "number"
    ) {
      return null;
    }
    if (Date.now() > parsed.e) return null;
    const proto = (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(parsed.p)
      ? parsed.p
      : DEFAULT_MCP_PROTOCOL_VERSION;
    return {
      ...parsed,
      p: proto,
      t: parsed.t === "sse" ? "sse" : "streamable-http",
    };
  } catch {
    return null;
  }
}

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
  recoveredFromRestart?: boolean;
}

interface PersistedSessionDto {
  sessionId: string;
  transport: "streamable-http" | "sse";
  protocolVersion: McpProtocolVersion;
  ownerSubject: string;
  authMethod: McpAuthContext["authMethod"];
  clientInfo?: { name?: string; version?: string };
  clientCapabilities?: Record<string, any>;
  initialized: boolean;
  logLevel: McpLogLevel;
  subscriptions: string[];
  createdAt: number;
  lastActivityAt: number;
  requestCount: number;
  toolCallCount: number;
}

class McpSessionManager {
  private sessions = new Map<string, McpSessionRecord>();
  private revokedSessionIds = new Map<string, number>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private loadedFromDisk = false;
  private persistDirty = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  private ensureLoadedFromDisk() {
    if (this.loadedFromDisk) return;
    this.loadedFromDisk = true;
    try {
      const filePath = getSessionStateFilePath();
      if (!fs.existsSync(filePath)) return;
      const raw = fs.readFileSync(filePath, "utf8");
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as {
        sessions?: PersistedSessionDto[];
        revoked?: Array<[string, number]>;
      };
      const now = Date.now();
      if (Array.isArray(parsed.revoked)) {
        for (const item of parsed.revoked) {
          if (Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "number" && item[1] > now) {
            this.revokedSessionIds.set(item[0], item[1]);
          }
        }
      }
      if (Array.isArray(parsed.sessions)) {
        for (const s of parsed.sessions) {
          if (!s || typeof s.sessionId !== "string" || this.revokedSessionIds.has(s.sessionId)) continue;
          if (now - s.lastActivityAt > SESSION_IDLE_TTL_MS) continue;
          this.sessions.set(s.sessionId, {
            sessionId: s.sessionId,
            transport: s.transport === "sse" ? "sse" : "streamable-http",
            protocolVersion: (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(s.protocolVersion)
              ? s.protocolVersion
              : DEFAULT_MCP_PROTOCOL_VERSION,
            ownerSubject: String(s.ownerSubject || "unknown"),
            authMethod: s.authMethod || "oauth_jwt",
            clientInfo: s.clientInfo,
            clientCapabilities: s.clientCapabilities,
            initialized: Boolean(s.initialized),
            logLevel: s.logLevel || "info",
            subscriptions: new Set(Array.isArray(s.subscriptions) ? s.subscriptions : []),
            inflightRequests: new Map(),
            sseStreams: new Set(),
            createdAt: typeof s.createdAt === "number" ? s.createdAt : now,
            lastActivityAt: typeof s.lastActivityAt === "number" ? s.lastActivityAt : now,
            requestCount: typeof s.requestCount === "number" ? s.requestCount : 0,
            toolCallCount: typeof s.toolCallCount === "number" ? s.toolCallCount : 0,
            recoveredFromRestart: true,
          });
        }
      }
    } catch {
      // Ignore corrupt session snapshot
    }
  }

  private flushPersistNow() {
    try {
      const filePath = getSessionStateFilePath();
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const persistable: PersistedSessionDto[] = [];
      for (const s of this.sessions.values()) {
        if (s.transport === "stdio") continue;
        persistable.push({
          sessionId: s.sessionId,
          transport: s.transport,
          protocolVersion: s.protocolVersion,
          ownerSubject: s.ownerSubject,
          authMethod: s.authMethod,
          clientInfo: s.clientInfo,
          clientCapabilities: s.clientCapabilities,
          initialized: s.initialized,
          logLevel: s.logLevel,
          subscriptions: Array.from(s.subscriptions),
          createdAt: s.createdAt,
          lastActivityAt: s.lastActivityAt,
          requestCount: s.requestCount,
          toolCallCount: s.toolCallCount,
        });
      }
      const snapshot = {
        version: 1,
        updatedAt: Date.now(),
        sessions: persistable.slice(-MAX_MCP_SESSIONS),
        revoked: Array.from(this.revokedSessionIds.entries()).slice(-MAX_REVOKED_SESSIONS),
      };
      const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } catch {
      // Non-fatal in read-only filesystems
    } finally {
      this.persistDirty = false;
    }
  }

  private schedulePersist(immediate = false) {
    if (immediate) {
      if (this.persistTimer) {
        clearTimeout(this.persistTimer);
        this.persistTimer = null;
      }
      this.flushPersistNow();
      return;
    }
    this.persistDirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      if (this.persistDirty) this.flushPersistNow();
    }, 250);
    if (typeof this.persistTimer.unref === "function") {
      this.persistTimer.unref();
    }
  }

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
    this.ensureLoadedFromDisk();
    let removed = 0;
    for (const [sid, session] of this.sessions.entries()) {
      if (session.transport === "stdio") continue;
      if (session.sseStreams.size === 0 && now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
        this.terminateSession(sid, "idle_timeout");
        removed++;
      }
    }
    for (const [sid, exp] of this.revokedSessionIds.entries()) {
      if (exp <= now) this.revokedSessionIds.delete(sid);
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
    this.ensureLoadedFromDisk();
    const now = Date.now();
    this.pruneIdleSessions(now);

    const protocolVersion = options.protocolVersion || DEFAULT_MCP_PROTOCOL_VERSION;
    const sessionId =
      options.sessionId ||
      (options.transport === "stdio"
        ? `mcp_${crypto.randomUUID()}`
        : sealSessionId({
            transport: options.transport,
            protocolVersion,
            auth: options.auth,
            createdAt: now,
          }));

    const existing = this.sessions.get(sessionId);
    if (existing) {
      existing.lastActivityAt = now;
      if (options.protocolVersion) existing.protocolVersion = options.protocolVersion;
      if (options.clientInfo) existing.clientInfo = options.clientInfo;
      if (options.clientCapabilities) existing.clientCapabilities = options.clientCapabilities;
      if (options.stdioEmitter) existing.stdioEmitter = options.stdioEmitter;
      if (existing.transport !== "stdio") this.schedulePersist();
      return existing;
    }

    const record: McpSessionRecord = {
      sessionId,
      transport: options.transport,
      protocolVersion,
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
    this.revokedSessionIds.delete(sessionId);
    this.pruneIdleSessions(now);
    this.ensureSweepScheduled();
    if (record.transport !== "stdio") {
      this.schedulePersist(true);
    }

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
    this.ensureLoadedFromDisk();
    if (this.revokedSessionIds.has(sessionId)) {
      return null;
    }
    const rec = this.sessions.get(sessionId);
    if (!rec) return null;
    if (rec.transport !== "stdio" && rec.sseStreams.size === 0 && Date.now() - rec.lastActivityAt > SESSION_IDLE_TTL_MS) {
      this.terminateSession(sessionId, "idle_timeout");
      return null;
    }
    return rec;
  }

  getOwnedSession(sessionId: string, auth: McpAuthContext): { session: McpSessionRecord | null; forbidden: boolean } {
    this.ensureLoadedFromDisk();
    if (!sessionId || this.revokedSessionIds.has(sessionId)) {
      return { session: null, forbidden: false };
    }

    const rec = this.getSession(sessionId);
    if (rec) {
      if (rec.ownerSubject !== auth.subject) {
        return { session: null, forbidden: true };
      }
      rec.lastActivityAt = Date.now();
      return { session: rec, forbidden: false };
    }

    // Stateless cold container recovery for valid sealed mcp1.* session IDs
    const sealed = unsealSessionId(sessionId);
    if (!sealed) {
      return { session: null, forbidden: false };
    }

    const callerSubHash = sha256Hex(auth.subject).slice(0, 32);
    const a = Buffer.from(callerSubHash, "utf8");
    const b = Buffer.from(sealed.sh, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { session: null, forbidden: true };
    }

    const now = Date.now();
    const recovered: McpSessionRecord = {
      sessionId,
      transport: sealed.t,
      protocolVersion: sealed.p,
      ownerSubject: auth.subject,
      authMethod: auth.authMethod,
      initialized: true,
      logLevel: "info",
      subscriptions: new Set<string>(),
      inflightRequests: new Map<string, AbortController>(),
      sseStreams: new Set(),
      createdAt: sealed.c,
      lastActivityAt: now,
      requestCount: 0,
      toolCallCount: 0,
      recoveredFromRestart: true,
    };
    this.sessions.set(sessionId, recovered);
    this.ensureSweepScheduled();
    this.schedulePersist(true);
    return { session: recovered, forbidden: false };
  }

  touchSession(sessionId: string, isToolCall = false) {
    const rec = this.sessions.get(sessionId);
    if (!rec) return;
    rec.lastActivityAt = Date.now();
    rec.requestCount += 1;
    if (isToolCall) rec.toolCallCount += 1;
    if (rec.transport !== "stdio") {
      this.schedulePersist();
    }
  }

  markInitialized(sessionId: string) {
    const rec = this.sessions.get(sessionId);
    if (rec) {
      rec.initialized = true;
      rec.lastActivityAt = Date.now();
      if (rec.transport !== "stdio") this.schedulePersist();
    }
  }

  setLogLevel(sessionId: string, level: McpLogLevel): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;
    rec.logLevel = level;
    rec.lastActivityAt = Date.now();
    if (rec.transport !== "stdio") this.schedulePersist();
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
    if (rec.transport !== "stdio") this.schedulePersist();
    return true;
  }

  unsubscribeResource(sessionId: string, uri: string): boolean {
    const rec = this.sessions.get(sessionId);
    if (!rec) return false;
    rec.lastActivityAt = Date.now();
    const deleted = rec.subscriptions.delete(uri);
    if (rec.transport !== "stdio") this.schedulePersist();
    return deleted;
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
    this.ensureLoadedFromDisk();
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

    if (reason !== "test_reset") {
      if (this.revokedSessionIds.size >= MAX_REVOKED_SESSIONS) {
        const oldest = this.revokedSessionIds.keys().next().value;
        if (oldest) this.revokedSessionIds.delete(oldest);
      }
      this.revokedSessionIds.set(sessionId, Date.now() + 24 * 3600 * 1000);
      if (rec.transport !== "stdio") {
        this.schedulePersist(true);
      }
    }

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

  listSessionSummaries(): Array<{
    sessionId: string;
    transport: McpSessionRecord["transport"];
    protocolVersion: McpProtocolVersion;
    authMethod: McpAuthContext["authMethod"];
    subjectHash: string;
    initialized: boolean;
    sseStreamsCount: number;
    requestCount: number;
    toolCallCount: number;
    createdAt: number;
    lastActivityAt: number;
    recoveredFromRestart: boolean;
  }> {
    this.ensureLoadedFromDisk();
    const out = [];
    for (const s of this.sessions.values()) {
      out.push({
        sessionId: s.sessionId,
        transport: s.transport,
        protocolVersion: s.protocolVersion,
        authMethod: s.authMethod,
        subjectHash: sha256Hex(s.ownerSubject).slice(0, 12),
        initialized: s.initialized,
        sseStreamsCount: s.sseStreams.size,
        requestCount: s.requestCount,
        toolCallCount: s.toolCallCount,
        createdAt: s.createdAt,
        lastActivityAt: s.lastActivityAt,
        recoveredFromRestart: Boolean(s.recoveredFromRestart),
      });
    }
    return out;
  }

  getStats() {
    this.ensureLoadedFromDisk();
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
      revokedSessionsTracked: this.revokedSessionIds.size,
      idleTtlSec: Math.round(SESSION_IDLE_TTL_MS / 1000),
      stateFileExists: fs.existsSync(getSessionStateFilePath()),
    };
  }

  simulateRestartForTests(options: { wipeDisk?: boolean } = {}) {
    for (const rec of this.sessions.values()) {
      for (const stream of Array.from(rec.sseStreams)) {
        this.detachStreamEntry(rec, stream);
      }
      for (const c of rec.inflightRequests.values()) {
        try {
          c.abort("restart");
        } catch {}
      }
    }
    this.sessions.clear();
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.loadedFromDisk = false;
    if (options.wipeDisk) {
      this.revokedSessionIds.clear();
      try {
        const fp = getSessionStateFilePath();
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {}
    }
  }

  resetForTests() {
    for (const sid of Array.from(this.sessions.keys())) {
      this.terminateSession(sid, "test_reset");
    }
    this.revokedSessionIds.clear();
    this.simulateRestartForTests({ wipeDisk: true });
  }
}

export const mcpSessions = new McpSessionManager();
