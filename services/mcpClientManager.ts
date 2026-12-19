import {
  authorizedFetch,
  clearRuntimePairingCode,
  ensureGameSessionToken,
  getDisplayMcpEndpointUrl,
  getRuntimePairingCode,
  getServerBaseUrl,
  resetClientSessionCache,
  resolveApiUrl,
  setRuntimePairingCode,
} from "./sessionClient";

export type McpConnectionState =
  | "Connected"
  | "Connecting"
  | "Disconnected"
  | "Reconnecting"
  | "Authentication Required"
  | "Connection Error";

export type BridgeClientVisibilityState = "active" | "background_suspended" | "multiwindow_blur";

export interface McpBridgeWorldMeta {
  worldId: string | null;
  worldName: string | null;
  dimension: string | null;
  gameMode: string | null;
  isPlaying: boolean;
  clientVisibility?: BridgeClientVisibilityState;
}

export interface McpBridgeCommandPayload {
  requestId?: string;
  commandId?: string;
  action?: string;
  params?: Record<string, any>;
}

export interface McpBridgeCommandResponse {
  ok: boolean;
  data?: any;
  error?: string;
  errorCode?: string;
}

export interface McpClientSnapshot {
  state: McpConnectionState;
  lastError: string | null;
  pairingRequired: boolean;
  paired: boolean;
  serverOrigin: string;
  mcpEndpoint: string;
  clientId: string | null;
  connectedAt: number | null;
  lastHeartbeatAt: number | null;
  reconnectAttempt: number;
  pairingMethod: string | null;
  worldId: string | null;
  isPlaying: boolean;
}

export interface EventSourceLike {
  readyState: number;
  onerror: ((ev: any) => any) | null;
  addEventListener(type: string, listener: (ev: any) => void): void;
  removeEventListener(type: string, listener: (ev: any) => void): void;
  close(): void;
}

export interface McpClientManagerDeps {
  fetchImpl?: typeof fetch;
  createEventSource?: (url: string) => EventSourceLike;
  isOnline?: () => boolean;
  isHidden?: () => boolean;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
  heartbeatTimeoutMs?: number;
}

const PAIRED_HINT_KEY = "infdev_mcp_paired_hint_v1";
const SEEN_COMMANDS_STORAGE_KEY = "infdev_mcp_seen_cmds_v1";
const PENDING_DELIVERIES_STORAGE_KEY = "infdev_mcp_pending_deliveries_v1";
const HEARTBEAT_WATCHDOG_DEFAULT_MS = 45_000;
const MAX_SEEN_COMMAND_IDS = 200;
const MAX_PENDING_DELIVERIES = 50;
const PENDING_DELIVERY_TTL_MS = 5 * 60_000;
const IMMEDIATE_RETRY_DELAYS_MS = [150, 400, 900];
const MAX_QUEUED_DELIVERY_ATTEMPTS = 8;

export type ClientDeliveryOutcome =
  | "ok"
  | "reject_auth"
  | "reject_bad_request"
  | "not_found"
  | "retry"
  | "drop";

export interface McpClientDiagnostics {
  state: McpConnectionState;
  paired: boolean;
  clientId: string | null;
  connectedAt: number | null;
  lastHeartbeatAt: number | null;
  lastSyncAt: number | null;
  lastCommandReceivedAt: number | null;
  pendingDeliveriesCount: number;
  executingCount: number;
  seenCommandsCount: number;
  acksSent: number;
  acksAccepted: number;
  acksRejected: number;
  acksDuplicate: number;
  acksLate: number;
  resultsSent: number;
  resultsAccepted: number;
  resultsRejected: number;
  resultsDuplicate: number;
  resultsLate: number;
  retriesAttempted: number;
  duplicateCommandsReAcked: number;
  httpErrors: Record<string, number>;
  lastRejectionReason: string | null;
  lastRejectionStatus: number | null;
  lastRejectionAt: number | null;
  lastRejectionCommandId: string | null;
}

interface PendingDeliveryItem {
  kind: "ack" | "result";
  commandId: string;
  result?: McpBridgeCommandResponse;
  queuedAt: number;
  attempts: number;
  nextAttemptAt?: number;
  lastStatus?: number;
  lastReason?: string;
}

function readPairedHint(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage?.getItem(PAIRED_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function writePairedHint(paired: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (paired) {
      window.localStorage?.setItem(PAIRED_HINT_KEY, "1");
    } else {
      window.localStorage?.removeItem(PAIRED_HINT_KEY);
    }
  } catch {}
}

function parseRetryAfterMs(headerVal: string | null | undefined, fallbackMs = 500): number {
  if (!headerVal) return fallbackMs;
  const trimmed = headerVal.trim();
  const numericSec = Number(trimmed);
  if (Number.isFinite(numericSec) && numericSec >= 0) {
    return Math.min(5000, Math.max(50, Math.round(numericSec * 1000)));
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.min(5000, Math.max(50, parsedDate - Date.now()));
  }
  return fallbackMs;
}

export class McpClientManager {
  private snapshot: McpClientSnapshot;
  private listeners = new Set<(snap: McpClientSnapshot) => void>();
  private commandHandler:
    | ((payload: McpBridgeCommandPayload) => Promise<McpBridgeCommandResponse>)
    | null = null;

  private worldMeta: McpBridgeWorldMeta = {
    worldId: null,
    worldName: null,
    dimension: "overworld",
    gameMode: "survival",
    isPlaying: false,
    clientVisibility: "active",
  };

  private started = false;
  private manuallyDisconnected = false;
  private activeClientId = "";
  private activeBridgeToken = "";
  private resumeToken = "";
  private activeEs: EventSourceLike | null = null;
  private onConnectedListener: ((ev: any) => void) | null = null;
  private onHeartbeatListener: ((ev: any) => void) | null = null;
  private onCommandListener: ((ev: any) => void) | null = null;
  private seenCommandIds = new Set<string>();
  private executingCommandIds = new Set<string>();
  private pendingDeliveries: PendingDeliveryItem[] = [];
  private pendingDeliveriesHydrated = false;
  private flushingDeliveries = false;

  private acksSent = 0;
  private acksAccepted = 0;
  private acksRejected = 0;
  private acksDuplicate = 0;
  private acksLate = 0;
  private resultsSent = 0;
  private resultsAccepted = 0;
  private resultsRejected = 0;
  private resultsDuplicate = 0;
  private resultsLate = 0;
  private retriesAttempted = 0;
  private duplicateCommandsReAcked = 0;
  private httpErrors: Record<string, number> = {};
  private lastRejectionReason: string | null = null;
  private lastRejectionStatus: number | null = null;
  private lastRejectionAt: number | null = null;
  private lastRejectionCommandId: string | null = null;
  private lastSyncAt: number | null = null;
  private lastCommandReceivedAt: number | null = null;

  private inflightConnect: Promise<McpClientSnapshot> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lifecycleBound = false;

  private readonly fetchImpl: typeof fetch;
  private readonly createEventSource: (url: string) => EventSourceLike;
  private readonly isOnlineFn: () => boolean;
  private readonly isHiddenFn: () => boolean;
  private readonly baseReconnectMs: number;
  private readonly maxReconnectMs: number;
  private readonly heartbeatTimeoutMs: number;

  constructor(deps: McpClientManagerDeps = {}) {
    this.fetchImpl = deps.fetchImpl || fetch;
    this.createEventSource =
      deps.createEventSource ||
      ((url: string) => new EventSource(url, { withCredentials: true }));
    this.isOnlineFn =
      deps.isOnline ||
      (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
    this.isHiddenFn =
      deps.isHidden ||
      (() => (typeof document === "undefined" ? false : document.visibilityState === "hidden"));
    this.baseReconnectMs = Math.max(50, deps.baseReconnectMs ?? 1500);
    this.maxReconnectMs = Math.max(this.baseReconnectMs, deps.maxReconnectMs ?? 20_000);
    this.heartbeatTimeoutMs = Math.max(2000, deps.heartbeatTimeoutMs ?? HEARTBEAT_WATCHDOG_DEFAULT_MS);

    this.snapshot = {
      state: "Disconnected",
      lastError: null,
      pairingRequired: false,
      paired: readPairedHint(),
      serverOrigin: getServerBaseUrl() || "same-origin",
      mcpEndpoint: getDisplayMcpEndpointUrl(),
      clientId: null,
      connectedAt: null,
      lastHeartbeatAt: null,
      reconnectAttempt: 0,
      pairingMethod: null,
      worldId: null,
      isPlaying: false,
    };
  }

  public getSnapshot(): McpClientSnapshot {
    return { ...this.snapshot };
  }

  public subscribe(listener: (snap: McpClientSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setCommandHandler(
    handler: ((payload: McpBridgeCommandPayload) => Promise<McpBridgeCommandResponse>) | null
  ): void {
    this.commandHandler = handler;
  }

  private updateSnapshot(patch: Partial<McpClientSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      serverOrigin: getServerBaseUrl() || (typeof window !== "undefined" ? window.location.origin : "same-origin"),
      mcpEndpoint: getDisplayMcpEndpointUrl(),
      worldId: this.worldMeta.worldId,
      isPlaying: this.worldMeta.isPlaying,
    };
    const copy = this.getSnapshot();
    for (const cb of this.listeners) {
      try {
        cb(copy);
      } catch {}
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeActiveEventSource(): void {
    if (this.activeEs) {
      try {
        if (this.onConnectedListener) {
          this.activeEs.removeEventListener("connected", this.onConnectedListener);
        }
        if (this.onHeartbeatListener) {
          this.activeEs.removeEventListener("heartbeat", this.onHeartbeatListener);
        }
        if (this.onCommandListener) {
          this.activeEs.removeEventListener("command", this.onCommandListener);
        }
        this.activeEs.onerror = null;
        this.activeEs.close();
      } catch {}
      this.activeEs = null;
    }
    this.onConnectedListener = null;
    this.onHeartbeatListener = null;
    this.onCommandListener = null;
  }

  private startWatchdog(): void {
    if (this.watchdogTimer) return;
    const intervalMs = Math.max(2000, Math.min(15_000, Math.floor(this.heartbeatTimeoutMs / 3)));
    this.watchdogTimer = setInterval(() => {
      if (!this.started || this.manuallyDisconnected) return;
      if (!this.isOnlineFn()) {
        if (this.snapshot.state !== "Disconnected") {
          this.closeActiveEventSource();
          this.clearReconnectTimer();
          this.updateSnapshot({
            state: "Disconnected",
            lastError: "Sin conexión a Internet",
          });
        }
        return;
      }
      if (this.snapshot.state === "Connected" && this.snapshot.lastHeartbeatAt) {
        const silentMs = Date.now() - this.snapshot.lastHeartbeatAt;
        if (silentMs > this.heartbeatTimeoutMs && !this.isHiddenFn()) {
          this.closeActiveEventSource();
          this.updateSnapshot({
            state: "Connection Error",
            lastError: "La conexión en tiempo real dejó de responder. Reconectando...",
          });
          this.scheduleReconnect(false);
        }
      }
    }, intervalMs);
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private onOnline = () => {
    if (!this.started || this.manuallyDisconnected) return;
    if (this.snapshot.state === "Authentication Required") return;
    if (this.snapshot.state !== "Connected") {
      this.clearReconnectTimer();
      this.updateSnapshot({ reconnectAttempt: 0, lastError: null });
      void this.connect();
    }
  };

  private onOffline = () => {
    if (!this.started) return;
    this.clearReconnectTimer();
    this.closeActiveEventSource();
    this.updateSnapshot({
      state: "Disconnected",
      lastError: "Sin conexión a la red",
    });
  };

  private onBackgroundSuspend = () => {
    if (!this.started || this.manuallyDisconnected) return;
    if (this.worldMeta.clientVisibility !== "background_suspended") {
      this.worldMeta = { ...this.worldMeta, clientVisibility: "background_suspended" };
      if (this.snapshot.state === "Connected" && this.activeClientId && this.activeBridgeToken) {
        void this.pushWorldMeta(true);
      }
    }
  };

  private onMultiWindowBlur = () => {
    if (!this.started || this.manuallyDisconnected) return;
    if (this.worldMeta.clientVisibility !== "multiwindow_blur") {
      this.worldMeta = { ...this.worldMeta, clientVisibility: "multiwindow_blur" };
      if (this.snapshot.state === "Connected" && this.activeClientId && this.activeBridgeToken) {
        void this.pushWorldMeta(true);
      }
    }
  };

  private onForegroundResume = () => {
    if (!this.started || this.manuallyDisconnected) return;
    if (this.isHiddenFn()) return;
    if (this.worldMeta.clientVisibility !== "active") {
      this.worldMeta = { ...this.worldMeta, clientVisibility: "active" };
      if (this.snapshot.state === "Connected" && this.activeClientId && this.activeBridgeToken) {
        void this.pushWorldMeta();
      }
    }
    if (this.snapshot.state === "Connected" && this.activeClientId && this.activeBridgeToken) {
      void this.flushPendingDeliveries(true);
    }
    if (this.snapshot.state === "Authentication Required") return;
    if (!this.isOnlineFn()) {
      this.updateSnapshot({ state: "Disconnected", lastError: "Sin conexión a la red" });
      return;
    }
    const esClosed = !this.activeEs || this.activeEs.readyState === 2;
    const heartbeatStale =
      this.snapshot.lastHeartbeatAt !== null &&
      Date.now() - this.snapshot.lastHeartbeatAt > this.heartbeatTimeoutMs;
    if (this.snapshot.state !== "Connected" || esClosed || heartbeatStale) {
      if (heartbeatStale) {
        this.closeActiveEventSource();
      }
      this.clearReconnectTimer();
      this.updateSnapshot({ reconnectAttempt: 0 });
      void this.connect();
    }
  };

  private bindLifecycleListeners(): void {
    if (this.lifecycleBound || typeof window === "undefined") return;
    this.lifecycleBound = true;
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    window.addEventListener("app-foreground", this.onForegroundResume);
    window.addEventListener("app-background", this.onBackgroundSuspend);
    window.addEventListener("app-multiwindow-blur", this.onMultiWindowBlur);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onForegroundResume);
    }
  }

  private unbindLifecycleListeners(): void {
    if (!this.lifecycleBound || typeof window === "undefined") return;
    this.lifecycleBound = false;
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    window.removeEventListener("app-foreground", this.onForegroundResume);
    window.removeEventListener("app-background", this.onBackgroundSuspend);
    window.removeEventListener("app-multiwindow-blur", this.onMultiWindowBlur);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onForegroundResume);
    }
  }

  public start(): void {
    this.started = true;
    this.manuallyDisconnected = false;
    this.bindLifecycleListeners();
    this.startWatchdog();
    if (!this.isOnlineFn()) {
      this.updateSnapshot({ state: "Disconnected", lastError: "Sin conexión a la red" });
      return;
    }
    if (this.snapshot.state !== "Connected") {
      void this.connect();
    }
  }

  public stop(): void {
    this.started = false;
    this.clearReconnectTimer();
    this.stopWatchdog();
    this.unbindLifecycleListeners();
    this.closeActiveEventSource();
    this.activeClientId = "";
    this.activeBridgeToken = "";
    this.updateSnapshot({
      state: "Disconnected",
      clientId: null,
    });
  }

  public async pairWithCode(rawCode: string): Promise<McpClientSnapshot> {
    const clean = String(rawCode || "").trim();
    if (!clean) {
      this.updateSnapshot({
        state: "Authentication Required",
        pairingRequired: true,
        lastError: "Ingresa un código MCP_PAIRING_CODE válido.",
      });
      return this.getSnapshot();
    }

    this.started = true;
    this.manuallyDisconnected = false;
    this.bindLifecycleListeners();
    this.startWatchdog();
    this.clearReconnectTimer();

    // Wait for any previous pairing call cleanly before running with the new code
    if (this.inflightConnect) {
      try {
        await this.inflightConnect;
      } catch {}
    }

    setRuntimePairingCode(clean);
    this.closeActiveEventSource();
    return this.connect({ explicitPairingCode: clean, forceNewPair: true });
  }

  public async reconnect(): Promise<McpClientSnapshot> {
    this.started = true;
    this.manuallyDisconnected = false;
    this.bindLifecycleListeners();
    this.startWatchdog();
    this.clearReconnectTimer();
    this.updateSnapshot({ reconnectAttempt: 0, lastError: null });
    this.closeActiveEventSource();
    return this.connect({ forceNewPair: true });
  }

  public async unpair(): Promise<void> {
    this.manuallyDisconnected = true;
    this.clearReconnectTimer();
    clearRuntimePairingCode();
    writePairedHint(false);

    const cid = this.activeClientId;
    const btok = this.activeBridgeToken;
    this.activeClientId = "";
    this.activeBridgeToken = "";
    this.resumeToken = "";

    try {
      let grantCleared = false;
      if (cid && btok) {
        const res = await this.fetchImpl(resolveApiUrl("/api/mcp-bridge/unpair"), {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${btok}`,
          },
          body: JSON.stringify({ clientId: cid }),
        });
        grantCleared = res.ok;
      }
      if (!grantCleared) {
        await authorizedFetch(
          "/api/mcp-bridge/unpair",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ clearGrantOnly: true }),
          },
          this.fetchImpl
        );
      }
    } catch {
      // Ignore network errors while unlinking
    } finally {
      this.closeActiveEventSource();
    }

    this.updateSnapshot({
      state: "Disconnected",
      paired: false,
      clientId: null,
      connectedAt: null,
      lastHeartbeatAt: null,
      reconnectAttempt: 0,
      pairingMethod: null,
      lastError: null,
    });
  }

  public updateWorldMetadata(meta: Partial<McpBridgeWorldMeta>): void {
    const nextMeta: McpBridgeWorldMeta = {
      worldId: meta.worldId !== undefined ? meta.worldId : this.worldMeta.worldId,
      worldName: meta.worldName !== undefined ? meta.worldName : this.worldMeta.worldName,
      dimension: meta.dimension !== undefined ? meta.dimension : this.worldMeta.dimension,
      gameMode: meta.gameMode !== undefined ? meta.gameMode : this.worldMeta.gameMode,
      isPlaying: meta.isPlaying !== undefined ? Boolean(meta.isPlaying) : this.worldMeta.isPlaying,
      clientVisibility: meta.clientVisibility ?? this.worldMeta.clientVisibility ?? "active",
    };

    const changed =
      nextMeta.worldId !== this.worldMeta.worldId ||
      nextMeta.worldName !== this.worldMeta.worldName ||
      nextMeta.dimension !== this.worldMeta.dimension ||
      nextMeta.gameMode !== this.worldMeta.gameMode ||
      nextMeta.isPlaying !== this.worldMeta.isPlaying ||
      nextMeta.clientVisibility !== this.worldMeta.clientVisibility;

    this.worldMeta = nextMeta;
    if (!changed) return;

    this.updateSnapshot({});
    if (this.snapshot.state === "Connected" && this.activeClientId && this.activeBridgeToken) {
      void this.pushWorldMeta();
    }
  }

  private async pushWorldMeta(keepalive = false): Promise<void> {
    if (!this.activeClientId || !this.activeBridgeToken) return;
    try {
      await this.fetchImpl(resolveApiUrl("/api/mcp-bridge/meta"), {
        method: "POST",
        credentials: "include",
        ...(keepalive ? { keepalive: true } : {}),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.activeBridgeToken}`,
        },
        body: JSON.stringify({
          clientId: this.activeClientId,
          ...this.worldMeta,
        }),
      });
    } catch {
      // Non-fatal metadata update
    }
  }

  private scheduleReconnect(useConnectionErrorAfterThreshold = true): void {
    if (!this.started || this.manuallyDisconnected || this.reconnectTimer) return;
    if (!this.isOnlineFn()) {
      this.updateSnapshot({ state: "Disconnected", lastError: "Sin conexión a la red" });
      return;
    }

    const attempt = this.snapshot.reconnectAttempt + 1;
    const delayMs = Math.min(
      this.maxReconnectMs,
      Math.round(this.baseReconnectMs * Math.pow(1.6, Math.min(attempt - 1, 6)))
    );

    const nextState: McpConnectionState =
      useConnectionErrorAfterThreshold && attempt > 4 ? "Connection Error" : "Reconnecting";

    this.updateSnapshot({
      state: nextState,
      reconnectAttempt: attempt,
    });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.started && !this.manuallyDisconnected) {
        void this.connect({ isRetry: true });
      }
    }, delayMs);
  }

  private hydrateSeenCommandIds(): void {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage?.getItem(SEEN_COMMANDS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const id of parsed.slice(-MAX_SEEN_COMMAND_IDS)) {
          if (typeof id === "string" && id) this.seenCommandIds.add(id);
        }
      }
    } catch {}
  }

  private persistSeenCommandIds(): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage?.setItem(
        SEEN_COMMANDS_STORAGE_KEY,
        JSON.stringify(Array.from(this.seenCommandIds).slice(-MAX_SEEN_COMMAND_IDS))
      );
    } catch {}
  }

  private rememberSeenCommandId(cmdId: string): boolean {
    if (this.seenCommandIds.size === 0) {
      this.hydrateSeenCommandIds();
    }
    if (this.seenCommandIds.has(cmdId)) return false;
    this.seenCommandIds.add(cmdId);
    while (this.seenCommandIds.size > MAX_SEEN_COMMAND_IDS) {
      const oldest = this.seenCommandIds.values().next().value;
      if (!oldest) break;
      this.seenCommandIds.delete(oldest);
    }
    this.persistSeenCommandIds();
    return true;
  }

  public getDiagnostics(): McpClientDiagnostics {
    this.hydratePendingDeliveries();
    const now = Date.now();
    this.pendingDeliveries = this.pendingDeliveries.filter(
      (x) => now - x.queuedAt < PENDING_DELIVERY_TTL_MS
    );
    return {
      state: this.snapshot.state,
      paired: this.snapshot.paired,
      clientId: this.snapshot.clientId,
      connectedAt: this.snapshot.connectedAt,
      lastHeartbeatAt: this.snapshot.lastHeartbeatAt,
      lastSyncAt: this.lastSyncAt,
      lastCommandReceivedAt: this.lastCommandReceivedAt,
      pendingDeliveriesCount: this.pendingDeliveries.length,
      executingCount: this.executingCommandIds.size,
      seenCommandsCount: this.seenCommandIds.size,
      acksSent: this.acksSent,
      acksAccepted: this.acksAccepted,
      acksRejected: this.acksRejected,
      acksDuplicate: this.acksDuplicate,
      acksLate: this.acksLate,
      resultsSent: this.resultsSent,
      resultsAccepted: this.resultsAccepted,
      resultsRejected: this.resultsRejected,
      resultsDuplicate: this.resultsDuplicate,
      resultsLate: this.resultsLate,
      retriesAttempted: this.retriesAttempted,
      duplicateCommandsReAcked: this.duplicateCommandsReAcked,
      httpErrors: { ...this.httpErrors },
      lastRejectionReason: this.lastRejectionReason,
      lastRejectionStatus: this.lastRejectionStatus,
      lastRejectionAt: this.lastRejectionAt,
      lastRejectionCommandId: this.lastRejectionCommandId,
    };
  }

  public clearSeenCommandCacheForTests(): void {
    this.seenCommandIds.clear();
    this.executingCommandIds.clear();
    this.pendingDeliveries = [];
    this.pendingDeliveriesHydrated = true;
    this.acksSent = 0;
    this.acksAccepted = 0;
    this.acksRejected = 0;
    this.acksDuplicate = 0;
    this.acksLate = 0;
    this.resultsSent = 0;
    this.resultsAccepted = 0;
    this.resultsRejected = 0;
    this.resultsDuplicate = 0;
    this.resultsLate = 0;
    this.retriesAttempted = 0;
    this.duplicateCommandsReAcked = 0;
    this.httpErrors = {};
    this.lastRejectionReason = null;
    this.lastRejectionStatus = null;
    this.lastRejectionAt = null;
    this.lastRejectionCommandId = null;
    this.lastSyncAt = null;
    this.lastCommandReceivedAt = null;
    if (typeof window !== "undefined") {
      try {
        window.localStorage?.removeItem(SEEN_COMMANDS_STORAGE_KEY);
        window.localStorage?.removeItem(PENDING_DELIVERIES_STORAGE_KEY);
      } catch {}
    }
  }

  private recordHttpError(status: number | string, commandId: string, reason: string): void {
    const key = String(status);
    this.httpErrors[key] = (this.httpErrors[key] || 0) + 1;
    this.lastRejectionStatus = typeof status === "number" ? status : null;
    this.lastRejectionReason = String(reason || `HTTP ${key}`).slice(0, 200);
    this.lastRejectionAt = Date.now();
    this.lastRejectionCommandId = commandId || null;
  }

  private hydratePendingDeliveries(): void {
    if (this.pendingDeliveriesHydrated) return;
    this.pendingDeliveriesHydrated = true;
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage?.getItem(PENDING_DELIVERIES_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      const valid: PendingDeliveryItem[] = [];
      for (const entry of parsed.slice(-MAX_PENDING_DELIVERIES)) {
        if (!entry || (entry.kind !== "ack" && entry.kind !== "result")) continue;
        if (typeof entry.commandId !== "string" || !entry.commandId) continue;
        const queuedAt = typeof entry.queuedAt === "number" ? entry.queuedAt : now;
        if (now - queuedAt >= PENDING_DELIVERY_TTL_MS) continue;
        valid.push({
          kind: entry.kind,
          commandId: entry.commandId,
          ...(entry.kind === "result" && entry.result && typeof entry.result === "object"
            ? { result: entry.result as McpBridgeCommandResponse }
            : {}),
          queuedAt,
          attempts: typeof entry.attempts === "number" ? entry.attempts : 0,
          ...(typeof entry.nextAttemptAt === "number" ? { nextAttemptAt: entry.nextAttemptAt } : {}),
          ...(typeof entry.lastStatus === "number" ? { lastStatus: entry.lastStatus } : {}),
          ...(typeof entry.lastReason === "string" ? { lastReason: entry.lastReason } : {}),
        });
      }
      this.pendingDeliveries = valid;
    } catch {}
  }

  private persistPendingDeliveries(): void {
    if (typeof window === "undefined") return;
    try {
      const trimmed = this.pendingDeliveries.slice(-MAX_PENDING_DELIVERIES);
      if (trimmed.length === 0) {
        window.localStorage?.removeItem(PENDING_DELIVERIES_STORAGE_KEY);
      } else {
        window.localStorage?.setItem(PENDING_DELIVERIES_STORAGE_KEY, JSON.stringify(trimmed));
      }
    } catch {}
  }

  private queuePendingDelivery(item: PendingDeliveryItem): void {
    this.hydratePendingDeliveries();
    const now = Date.now();
    this.pendingDeliveries = this.pendingDeliveries.filter(
      (x) =>
        now - x.queuedAt < PENDING_DELIVERY_TTL_MS &&
        !(x.kind === item.kind && x.commandId === item.commandId)
    );
    this.pendingDeliveries.push(item);
    while (this.pendingDeliveries.length > MAX_PENDING_DELIVERIES) {
      this.pendingDeliveries.shift();
    }
    this.persistPendingDeliveries();
  }

  private dequeuePendingDelivery(kind: "ack" | "result", commandId: string): void {
    const before = this.pendingDeliveries.length;
    this.pendingDeliveries = this.pendingDeliveries.filter(
      (x) => !(x.kind === kind && x.commandId === commandId)
    );
    if (this.pendingDeliveries.length !== before) {
      this.persistPendingDeliveries();
    }
  }

  public async flushPendingDeliveries(ignoreBackoff = false): Promise<void> {
    this.hydratePendingDeliveries();
    if (this.flushingDeliveries) return;
    if (!this.activeClientId || !this.activeBridgeToken || this.pendingDeliveries.length === 0) return;
    this.flushingDeliveries = true;
    try {
      const now = Date.now();
      const snapshotQueue = this.pendingDeliveries.filter((x) => now - x.queuedAt < PENDING_DELIVERY_TTL_MS);
      const remaining: PendingDeliveryItem[] = [];
      for (const item of snapshotQueue) {
        if (!this.activeClientId || !this.activeBridgeToken) {
          remaining.push(item);
          continue;
        }
        if (item.attempts >= MAX_QUEUED_DELIVERY_ATTEMPTS) {
          this.recordHttpError(item.lastStatus ?? "max_retries", item.commandId, item.lastReason || "Max delivery retries exceeded");
          continue;
        }
        if (!ignoreBackoff && item.nextAttemptAt && Date.now() < item.nextAttemptAt) {
          remaining.push(item);
          continue;
        }
        this.retriesAttempted += 1;
        if (item.kind === "ack") {
          const res = await this.sendAckHttp(item.commandId, this.activeClientId, this.activeBridgeToken);
          if (res.outcome === "retry") {
            const backoffMs = res.retryAfterMs ?? Math.min(4000, 250 * Math.pow(2, item.attempts));
            remaining.push({
              ...item,
              attempts: item.attempts + 1,
              nextAttemptAt: Date.now() + backoffMs,
              lastStatus: res.status,
              lastReason: res.reason,
            });
          }
        } else if (item.result) {
          const res = await this.sendResultHttp(item.commandId, this.activeClientId, this.activeBridgeToken, item.result);
          if (res.outcome === "retry") {
            const backoffMs = res.retryAfterMs ?? Math.min(4000, 250 * Math.pow(2, item.attempts));
            remaining.push({
              ...item,
              attempts: item.attempts + 1,
              nextAttemptAt: Date.now() + backoffMs,
              lastStatus: res.status,
              lastReason: res.reason,
            });
          }
        }
      }
      this.pendingDeliveries = remaining;
      this.persistPendingDeliveries();
    } finally {
      this.flushingDeliveries = false;
    }
  }

  private async sendAckHttp(
    commandId: string,
    clientId: string,
    bridgeToken: string
  ): Promise<{ outcome: ClientDeliveryOutcome; status?: number; reason?: string; retryAfterMs?: number }> {
    if (!commandId || !clientId || !bridgeToken) {
      return { outcome: "drop", reason: "missing_required_fields" };
    }
    this.acksSent += 1;
    try {
      const res = await this.fetchImpl(resolveApiUrl("/api/mcp-bridge/ack"), {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bridgeToken}`,
        },
        body: JSON.stringify({ commandId, requestId: commandId, clientId }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        if (body && body.accepted === false) {
          const reason = String(body.error || "ack_rejected_by_server");
          this.acksRejected += 1;
          this.recordHttpError(res.status, commandId, reason);
          return { outcome: "reject_bad_request", status: res.status, reason };
        }
        this.acksAccepted += 1;
        if (body?.duplicate) this.acksDuplicate += 1;
        if (body?.late) this.acksLate += 1;
        this.lastSyncAt = Date.now();
        return { outcome: "ok", status: res.status };
      }
      const errMsg = String(body?.error || `HTTP ${res.status}`);
      if (res.status === 401 || res.status === 403) {
        this.acksRejected += 1;
        this.recordHttpError(res.status, commandId, errMsg);
        return { outcome: "reject_auth", status: res.status, reason: errMsg };
      }
      if (res.status === 400) {
        this.acksRejected += 1;
        this.recordHttpError(res.status, commandId, errMsg);
        return { outcome: "reject_bad_request", status: res.status, reason: errMsg };
      }
      if (res.status === 404) {
        this.acksRejected += 1;
        this.recordHttpError(res.status, commandId, errMsg);
        return { outcome: "not_found", status: res.status, reason: errMsg };
      }
      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers?.get?.("Retry-After"), 500);
        this.recordHttpError(res.status, commandId, errMsg);
        return { outcome: "retry", status: res.status, reason: errMsg, retryAfterMs };
      }
      this.recordHttpError(res.status, commandId, errMsg);
      return { outcome: "retry", status: res.status, reason: errMsg };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "network_error";
      this.recordHttpError("network", commandId, msg);
      return { outcome: "retry", reason: msg };
    }
  }

  private async sendResultHttp(
    requestId: string,
    clientId: string,
    bridgeToken: string,
    result: McpBridgeCommandResponse
  ): Promise<{ outcome: ClientDeliveryOutcome; status?: number; reason?: string; retryAfterMs?: number }> {
    if (!requestId || !clientId || !bridgeToken) {
      return { outcome: "drop", reason: "missing_required_fields" };
    }
    this.resultsSent += 1;
    try {
      const res = await this.fetchImpl(resolveApiUrl("/api/mcp-bridge/result"), {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bridgeToken}`,
        },
        body: JSON.stringify({ requestId, commandId: requestId, clientId, ...result }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        if (body && body.accepted === false) {
          const reason = String(body.error || "result_rejected_by_server");
          this.resultsRejected += 1;
          this.recordHttpError(res.status, requestId, reason);
          return { outcome: "reject_bad_request", status: res.status, reason };
        }
        this.resultsAccepted += 1;
        if (body?.duplicate) this.resultsDuplicate += 1;
        if (body?.late) this.resultsLate += 1;
        this.lastSyncAt = Date.now();
        return { outcome: "ok", status: res.status };
      }
      const errMsg = String(body?.error || `HTTP ${res.status}`);
      if (res.status === 401 || res.status === 403) {
        this.resultsRejected += 1;
        this.recordHttpError(res.status, requestId, errMsg);
        return { outcome: "reject_auth", status: res.status, reason: errMsg };
      }
      if (res.status === 400) {
        this.resultsRejected += 1;
        this.recordHttpError(res.status, requestId, errMsg);
        return { outcome: "reject_bad_request", status: res.status, reason: errMsg };
      }
      if (res.status === 404) {
        this.resultsRejected += 1;
        this.recordHttpError(res.status, requestId, errMsg);
        return { outcome: "not_found", status: res.status, reason: errMsg };
      }
      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers?.get?.("Retry-After"), 500);
        this.recordHttpError(res.status, requestId, errMsg);
        return { outcome: "retry", status: res.status, reason: errMsg, retryAfterMs };
      }
      this.recordHttpError(res.status, requestId, errMsg);
      return { outcome: "retry", status: res.status, reason: errMsg };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "network_error";
      this.recordHttpError("network", requestId, msg);
      return { outcome: "retry", reason: msg };
    }
  }

  public async reportCommandProgress(
    commandId: string,
    progress: { current?: number; total?: number; message?: string }
  ): Promise<boolean> {
    if (!commandId || !this.activeClientId || !this.activeBridgeToken) return false;
    try {
      const res = await this.fetchImpl(resolveApiUrl("/api/mcp-bridge/progress"), {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.activeBridgeToken}`,
        },
        body: JSON.stringify({
          commandId,
          clientId: this.activeClientId,
          ...(typeof progress.current === "number" ? { current: progress.current } : {}),
          ...(typeof progress.total === "number" ? { total: progress.total } : {}),
          ...(typeof progress.message === "string" ? { message: progress.message.slice(0, 160) } : {}),
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private delayMs(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async postBridgeAck(
    commandId: string,
    clientId: string,
    bridgeToken: string
  ): Promise<ClientDeliveryOutcome> {
    let curClientId = clientId;
    let curToken = bridgeToken;
    for (let attempt = 0; attempt <= IMMEDIATE_RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) {
        if (!this.pendingDeliveries.some((x) => x.kind === "ack" && x.commandId === commandId)) {
          // Already flushed and cleared by a reconnect
          return "ok";
        }
        if (this.activeClientId && this.activeClientId !== curClientId) {
          // Reconnect rotated clientId; let flushPendingDeliveries handle it cleanly
          return "retry";
        }
        this.retriesAttempted += 1;
        curClientId = this.activeClientId || curClientId;
        curToken = this.activeBridgeToken || curToken;
      }
      const res = await this.sendAckHttp(commandId, curClientId, curToken);
      if (res.outcome !== "retry") {
        this.dequeuePendingDelivery("ack", commandId);
        return res.outcome;
      }
      this.queuePendingDelivery({
        kind: "ack",
        commandId,
        queuedAt: Date.now(),
        attempts: attempt + 1,
        nextAttemptAt: Date.now() + (res.retryAfterMs ?? (IMMEDIATE_RETRY_DELAYS_MS[attempt] ?? 1200)),
        lastStatus: res.status,
        lastReason: res.reason,
      });
      if (attempt < IMMEDIATE_RETRY_DELAYS_MS.length) {
        const waitMs = res.retryAfterMs ?? IMMEDIATE_RETRY_DELAYS_MS[attempt];
        await this.delayMs(waitMs);
      }
    }
    return "retry";
  }

  private async postBridgeResult(
    requestId: string,
    clientId: string,
    bridgeToken: string,
    result: McpBridgeCommandResponse
  ): Promise<ClientDeliveryOutcome> {
    let curClientId = clientId;
    let curToken = bridgeToken;
    for (let attempt = 0; attempt <= IMMEDIATE_RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) {
        if (!this.pendingDeliveries.some((x) => x.kind === "result" && x.commandId === requestId)) {
          return "ok";
        }
        if (this.activeClientId && this.activeClientId !== curClientId) {
          return "retry";
        }
        this.retriesAttempted += 1;
        curClientId = this.activeClientId || curClientId;
        curToken = this.activeBridgeToken || curToken;
      }
      const res = await this.sendResultHttp(requestId, curClientId, curToken, result);
      if (res.outcome !== "retry") {
        this.dequeuePendingDelivery("result", requestId);
        return res.outcome;
      }
      this.queuePendingDelivery({
        kind: "result",
        commandId: requestId,
        result,
        queuedAt: Date.now(),
        attempts: attempt + 1,
        nextAttemptAt: Date.now() + (res.retryAfterMs ?? (IMMEDIATE_RETRY_DELAYS_MS[attempt] ?? 1200)),
        lastStatus: res.status,
        lastReason: res.reason,
      });
      if (attempt < IMMEDIATE_RETRY_DELAYS_MS.length) {
        const waitMs = res.retryAfterMs ?? IMMEDIATE_RETRY_DELAYS_MS[attempt];
        await this.delayMs(waitMs);
      }
    }
    return "retry";
  }

  public async connect(options?: {
    explicitPairingCode?: string;
    forceNewPair?: boolean;
    isRetry?: boolean;
  }): Promise<McpClientSnapshot> {
    if (!this.started && !options?.forceNewPair) {
      return this.getSnapshot();
    }
    if (this.manuallyDisconnected && !options?.forceNewPair) {
      return this.getSnapshot();
    }
    if (!this.isOnlineFn()) {
      this.updateSnapshot({ state: "Disconnected", lastError: "Sin conexión a la red" });
      return this.getSnapshot();
    }
    if (
      !options?.forceNewPair &&
      this.snapshot.state === "Connected" &&
      this.activeEs &&
      this.activeEs.readyState !== 2
    ) {
      return this.getSnapshot();
    }
    if (this.inflightConnect) {
      return this.inflightConnect;
    }

    this.inflightConnect = this.runConnectFlow(options).finally(() => {
      this.inflightConnect = null;
    });
    return this.inflightConnect;
  }

  private async runConnectFlow(options?: {
    explicitPairingCode?: string;
    forceNewPair?: boolean;
    isRetry?: boolean;
  }): Promise<McpClientSnapshot> {
    this.updateSnapshot({
      state: options?.isRetry ? "Reconnecting" : "Connecting",
      ...(options?.explicitPairingCode ? { lastError: null } : {}),
    });

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15_000) : null;

    try {
      const token = await ensureGameSessionToken(false, this.fetchImpl);
      if (!token) {
        this.updateSnapshot({
          state: "Connection Error",
          lastError: "No se pudo inicializar la sesión con el servidor MCP.",
        });
        this.scheduleReconnect(true);
        return this.getSnapshot();
      }

      const codeToSend = options?.explicitPairingCode || getRuntimePairingCode() || undefined;
      const pairRes = await authorizedFetch(
        "/api/mcp-bridge/pair",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...this.worldMeta,
            resumeToken: this.resumeToken || undefined,
            ...(codeToSend ? { pairingCode: codeToSend } : {}),
          }),
          ...(controller ? { signal: controller.signal } : {}),
        },
        this.fetchImpl
      );

      // Clear temporary pairing code from memory immediately after single submission attempt
      if (codeToSend) {
        clearRuntimePairingCode();
      }

      const pairData = await pairRes.json().catch(() => null);

      if (pairRes.status === 401 || pairRes.status === 403 || pairData?.pairingRequired || pairData?.authRequired) {
        if (pairRes.status === 401) {
          resetClientSessionCache();
        }
        writePairedHint(false);
        this.closeActiveEventSource();
        this.activeClientId = "";
        this.activeBridgeToken = "";
        this.updateSnapshot({
          state: "Authentication Required",
          pairingRequired: true,
          paired: false,
          clientId: null,
          reconnectAttempt: 0,
          lastError:
            pairData?.error ||
            "Autenticación requerida: introduce tu MCP_PAIRING_CODE para vincular este dispositivo.",
        });
        return this.getSnapshot();
      }

      if (!pairRes.ok || !pairData?.ok || !pairData?.clientId || !pairData?.sseTicket || !pairData?.bridgeToken) {
        this.updateSnapshot({
          state: "Connection Error",
          lastError: pairData?.error || `Error del servidor MCP (HTTP ${pairRes.status})`,
        });
        if (pairRes.status !== 409) {
          this.scheduleReconnect(true);
        }
        return this.getSnapshot();
      }

      const nextClientId = String(pairData.clientId);
      const nextBridgeToken = String(pairData.bridgeToken);
      if (typeof pairData.resumeToken === "string" && pairData.resumeToken) {
        this.resumeToken = pairData.resumeToken;
      }
      this.activeClientId = nextClientId;
      this.activeBridgeToken = nextBridgeToken;

      const qs = new URLSearchParams({
        clientId: nextClientId,
        ticket: String(pairData.sseTicket),
      });
      const eventsUrl = resolveApiUrl(`/api/mcp-bridge/events?${qs.toString()}`);

      this.closeActiveEventSource();
      const es = this.createEventSource(eventsUrl);
      this.activeEs = es;

      const connectedPromise = new Promise<McpClientSnapshot>((resolve) => {
        let settled = false;
        const sseOpenTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          if (this.activeEs === es) {
            this.closeActiveEventSource();
            this.updateSnapshot({
              state: "Connection Error",
              lastError: "Tiempo de espera agotado abriendo el canal en tiempo real MCP.",
            });
            this.scheduleReconnect(true);
          }
          resolve(this.getSnapshot());
        }, 12_000);

        const finishResolve = () => {
          if (settled) return;
          settled = true;
          clearTimeout(sseOpenTimer);
          resolve(this.getSnapshot());
        };

        this.onConnectedListener = () => {
          if (this.activeEs !== es) return;
          const now = Date.now();
          writePairedHint(true);
          this.updateSnapshot({
            state: "Connected",
            paired: true,
            pairingRequired: false,
            clientId: nextClientId,
            connectedAt: now,
            lastHeartbeatAt: now,
            reconnectAttempt: 0,
            pairingMethod: typeof pairData.pairingMethod === "string" ? pairData.pairingMethod : null,
            lastError: null,
          });
          void this.pushWorldMeta();
          void this.flushPendingDeliveries(true);
          finishResolve();
        };

        this.onHeartbeatListener = () => {
          if (this.activeEs !== es) return;
          this.updateSnapshot({ lastHeartbeatAt: Date.now() });
        };

        this.onCommandListener = (ev: any) => {
          if (this.activeEs !== es) return;
          const now = Date.now();
          this.lastCommandReceivedAt = now;
          this.updateSnapshot({ lastHeartbeatAt: now });
          let parsed: McpBridgeCommandPayload | null = null;
          try {
            parsed = JSON.parse(String(ev?.data || "{}"));
          } catch {
            return;
          }
          const reqId = String(parsed?.commandId || parsed?.requestId || "");
          if (!reqId) return;
          if (!this.rememberSeenCommandId(reqId)) {
            // Re-send idempotent reception ACK without re-executing the command handler
            this.duplicateCommandsReAcked += 1;
            void this.postBridgeAck(reqId, this.activeClientId || nextClientId, this.activeBridgeToken || nextBridgeToken);
            return;
          }
          // Immediate reception ACK before executing command handler
          void this.postBridgeAck(reqId, nextClientId, nextBridgeToken);
          const normalizedPayload: McpBridgeCommandPayload = {
            ...parsed,
            requestId: reqId,
            commandId: reqId,
          };
          if (!this.commandHandler) {
            void this.postBridgeResult(reqId, nextClientId, nextBridgeToken, {
              ok: false,
              errorCode: "HANDLER_NOT_READY",
              error: "Game command handler not ready",
            });
            return;
          }
          this.executingCommandIds.add(reqId);
          void this.commandHandler(normalizedPayload)
            .then((res) => {
              this.executingCommandIds.delete(reqId);
              return this.postBridgeResult(
                reqId,
                this.activeClientId || nextClientId,
                this.activeBridgeToken || nextBridgeToken,
                res
              );
            })
            .catch((err) => {
              this.executingCommandIds.delete(reqId);
              return this.postBridgeResult(
                reqId,
                this.activeClientId || nextClientId,
                this.activeBridgeToken || nextBridgeToken,
                {
                  ok: false,
                  errorCode: "EXECUTION_ERROR",
                  error: err instanceof Error ? err.message : "Command execution error",
                }
              );
            });
        };

        es.addEventListener("connected", this.onConnectedListener);
        es.addEventListener("heartbeat", this.onHeartbeatListener);
        es.addEventListener("command", this.onCommandListener);

        es.onerror = () => {
          if (this.activeEs !== es) return;
          this.closeActiveEventSource();
          if (!this.started || this.manuallyDisconnected) {
            this.updateSnapshot({ state: "Disconnected" });
            finishResolve();
            return;
          }
          if (!this.isOnlineFn()) {
            this.updateSnapshot({
              state: "Disconnected",
              lastError: "Sin conexión a la red",
            });
            finishResolve();
            return;
          }
          this.updateSnapshot({
            state: "Connection Error",
            lastError: "Canal SSE interrumpido. Intentando reconexión...",
          });
          this.scheduleReconnect(true);
          finishResolve();
        };
      });

      return await connectedPromise;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.name === "AbortError"
            ? "Tiempo de espera agotado conectando con el servidor MCP."
            : err.message
          : "Error de red conectando con el servidor MCP.";
      this.updateSnapshot({
        state: "Connection Error",
        lastError: message,
      });
      this.scheduleReconnect(true);
      return this.getSnapshot();
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }
}

export const mcpClientManager = new McpClientManager();
