import crypto from "crypto";
import type { Response } from "express";
import { mcpSessionMemory } from "./mcpSessionMemory";
import { multiplayerRegistry } from "./multiplayerAuthority";
import { isSingleSessionLockEnabled, timingSafeEqualStrings } from "./serverSecurity";

export type McpGameCommandAction =
  | "get_player_state"
  | "move_player"
  | "look_around"
  | "attack"
  | "place_block"
  | "interact"
  | "observe_environment"
  | "get_inventory"
  | "select_item"
  | "get_nearby_entities"
  | "get_block_at"
  | "break_block"
  | "get_survival_status"
  | "craft_item"
  | "control_autonomous_agent"
  | "get_autonomous_agent_status"
  | "pause_autonomous_agent"
  | "resume_autonomous_agent"
  | "stop_autonomous_agent"
  | "set_autonomous_agent_goal"
  | "get_autonomous_agent_tasks"
  | "get_autonomous_agent_memory"
  | "get_autonomous_agent_telemetry"
  | "get_autonomous_agent_decision"
  | "break_block_at"
  | "place_block_at"
  | "inspect_block"
  | "get_block_neighbors"
  | "break_blocks_area"
  | "place_blocks_sequence"
  | "mine_block_direction"
  | "get_reachable_positions"
  | "interact_with_block_at"
  | "verify_block_action"
  | "open_furnace"
  | "put_furnace_input"
  | "put_furnace_fuel"
  | "collect_furnace_output"
  | "get_furnace_status"
  | "cook_item"
  | "open_chest"
  | "close_chest"
  | "get_chest_contents"
  | "deposit_item"
  | "withdraw_item"
  | "transfer_items"
  | "find_nearby_chests"
  | "get_crafting_recipes"
  | "craft_from_inventory"
  | "organize_inventory"
  | "find_item_storage"
  | "get_world_state"
  | "get_dimension_info"
  | "get_active_players"
  | "get_player_info"
  | "get_game_events"
  | "get_system_compatibility"
  | "join_world"
  | "leave_world"
  | "get_player_2_status"
  | "get_player_2_position"
  | "move_player_2"
  | "follow_player_1"
  | "set_player_2_behavior"
  | "get_player_2_inventory"
  | "player_2_interact"
  | "get_player_2_memory";

export interface BridgeTimeoutBudget {
  ackTimeoutMs: number;
  executionTimeoutMs: number;
  totalTimeoutMs: number;
}

export const BRIDGE_TIMEOUT_REASON_KEYS = [
  "ACK_TIMEOUT",
  "EXECUTION_TIMEOUT",
  "CLIENT_BACKGROUND_SUSPENDED",
  "NO_ACTIVE_CLIENT",
  "SSE_WRITE_FAILED",
  "HANDLER_NOT_READY",
  "CANCELLED_INFLIGHT",
] as const;

export type BridgeTimeoutReasonKey = (typeof BRIDGE_TIMEOUT_REASON_KEYS)[number];

export function getAdaptiveBridgeTimeouts(
  action: McpGameCommandAction,
  overrideTotalMs?: number
): BridgeTimeoutBudget {
  let base: BridgeTimeoutBudget;
  switch (action) {
    case "get_world_state":
    case "get_dimension_info":
    case "get_active_players":
    case "get_player_info":
    case "get_player_state":
    case "get_player_2_status":
    case "get_player_2_position":
    case "get_player_2_inventory":
    case "get_player_2_memory":
    case "get_inventory":
    case "get_survival_status":
    case "get_block_at":
    case "inspect_block":
    case "get_block_neighbors":
    case "get_furnace_status":
    case "get_chest_contents":
    case "get_game_events":
    case "get_system_compatibility":
    case "get_autonomous_agent_status":
    case "get_autonomous_agent_tasks":
    case "get_autonomous_agent_memory":
    case "get_autonomous_agent_telemetry":
    case "get_autonomous_agent_decision":
      base = { ackTimeoutMs: 2500, executionTimeoutMs: 3500, totalTimeoutMs: 6000 };
      break;
    case "break_blocks_area":
    case "place_blocks_sequence":
    case "mine_block_direction":
    case "cook_item":
      base = { ackTimeoutMs: 5000, executionTimeoutMs: 35000, totalTimeoutMs: 45000 };
      break;
    case "join_world":
      base = { ackTimeoutMs: 4000, executionTimeoutMs: 8500, totalTimeoutMs: 12500 };
      break;
    case "craft_item":
    case "craft_from_inventory":
    case "organize_inventory":
    case "find_nearby_chests":
    case "find_item_storage":
    case "observe_environment":
    case "get_reachable_positions":
      base = { ackTimeoutMs: 3500, executionTimeoutMs: 8500, totalTimeoutMs: 12000 };
      break;
    default:
      base = { ackTimeoutMs: 3500, executionTimeoutMs: 7500, totalTimeoutMs: 11000 };
      break;
  }

  if (typeof overrideTotalMs === "number" && Number.isFinite(overrideTotalMs)) {
    const safeTotal = Math.max(1000, Math.min(60000, Math.round(overrideTotalMs)));
    const ackCap =
      safeTotal <= 2000
        ? safeTotal
        : Math.max(500, Math.min(base.ackTimeoutMs, Math.round(safeTotal * 0.65)));
    const execCap = Math.max(500, Math.min(45000, safeTotal));
    return {
      ackTimeoutMs: Math.min(safeTotal, ackCap),
      executionTimeoutMs: execCap,
      totalTimeoutMs: safeTotal,
    };
  }
  return base;
}

export function getRecommendedBridgeTimeoutMs(action: McpGameCommandAction): number {
  return getAdaptiveBridgeTimeouts(action).totalTimeoutMs;
}

export type BridgeClientVisibility = "active" | "background_suspended" | "multiwindow_blur";

export type BridgeCommandState =
  | "DISPATCHED"
  | "RECEIVED"
  | "EXECUTING"
  | "EXECUTED"
  | "FAILED"
  | "UNKNOWN";

export interface BridgeCommandProgress {
  current?: number;
  total?: number;
  message?: string;
  updatedAt: number;
}

export interface McpGameBridgeResult {
  ok: boolean;
  data?: any;
  error?: string;
  errorCode?: string;
  commandId?: string;
  commandStatus?: BridgeCommandState;
  possiblyExecuted?: boolean;
  shouldRetryAutomatically?: boolean;
  ackLatencyMs?: number | null;
  executionLatencyMs?: number | null;
}

export interface CommandLifecycleRecord {
  commandId: string;
  requestId: string;
  clientId: string;
  gameSessionId: string;
  resumeToken: string;
  deviceGrantId?: string;
  action: McpGameCommandAction;
  state: BridgeCommandState;
  dispatchedAt: number;
  receivedAt: number | null;
  executingAt: number | null;
  completedAt: number | null;
  timedOutAt: number | null;
  expiresAt: number;
  ackTimeoutMs: number;
  executionTimeoutMs: number;
  totalTimeoutMs: number;
  ackLatencyMs: number | null;
  executionLatencyMs: number | null;
  totalLatencyMs: number | null;
  duplicateAckCount: number;
  duplicateResultCount: number;
  lateAckAccepted: boolean;
  lateResultAccepted: boolean;
  executedWithoutAck: boolean;
  progress?: BridgeCommandProgress | null;
  timeoutReason?: string;
  resultOk: boolean | null;
  error?: string;
  errorCode?: string;
}

export interface BridgeWorldMetadata {
  worldId: string | null;
  worldName: string | null;
  dimension: string | null;
  gameMode: string | null;
  isPlaying: boolean;
  clientVisibility?: BridgeClientVisibility;
}

export interface BridgeEventEntry {
  timestamp: number;
  type: string;
  detail: string;
}

export interface BridgeTelemetry {
  uptimeSec: number;
  connected: boolean;
  clientId: string | null;
  clientVisibility: BridgeClientVisibility | "disconnected";
  connectedAt: number | null;
  lastHeartbeatAt: number | null;
  lastSyncAt: number | null;
  commandsDispatched: number;
  commandsAcked: number;
  commandsAckedRejected: number;
  commandsExecuting: number;
  commandsSuccessful: number;
  commandsFailed: number;
  commandsTimedOut: number;
  commandsExpired: number;
  lateAcksAccepted: number;
  lateResultsAccepted: number;
  executedWithoutAck: number;
  duplicateAcksIgnored: number;
  duplicateResultsIgnored: number;
  averageLatencyMs: number;
  averageAckLatencyMs: number;
  httpErrors: Record<string, number>;
  timeoutReasons: Record<BridgeTimeoutReasonKey, number>;
  recentEvents: BridgeEventEntry[];
  recentCommands: Array<{
    commandId: string;
    action: McpGameCommandAction;
    state: BridgeCommandState;
    dispatchedAt: number;
    receivedAt: number | null;
    executingAt: number | null;
    completedAt: number | null;
    ackLatencyMs: number | null;
    executionLatencyMs: number | null;
    totalLatencyMs: number | null;
    lateAckAccepted: boolean;
    lateResultAccepted: boolean;
    executedWithoutAck: boolean;
    progress?: BridgeCommandProgress | null;
    timeoutReason?: string;
    errorCode?: string;
  }>;
  pendingCommandsCount: number;
  trackedCommandRecordsCount: number;
  world: BridgeWorldMetadata | null;
}

interface ActiveGameClient {
  clientId: string;
  bridgeToken: string;
  resumeToken: string;
  gameSessionId: string;
  deviceGrantId?: string;
  res: Response;
  keepAliveTimer: ReturnType<typeof setInterval>;
  connectedAt: number;
  lastAckAt: number | null;
  lastHeartbeatAt: number | null;
  clientVisibility: BridgeClientVisibility;
  worldMeta: BridgeWorldMetadata;
}

interface PendingSseTicket {
  clientId: string;
  ticket: string;
  bridgeToken: string;
  resumeToken: string;
  gameSessionId: string;
  deviceGrantId?: string;
  worldMeta: BridgeWorldMetadata;
  expiresAt: number;
}

interface PendingCommand {
  requestId: string;
  commandId: string;
  clientId: string;
  action: McpGameCommandAction;
  resolve: (result: McpGameBridgeResult) => void;
  ackTimeoutId: ReturnType<typeof setTimeout> | null;
  execTimeoutId: ReturnType<typeof setTimeout> | null;
  bgFastFailTimer: ReturnType<typeof setTimeout> | null;
  cleanupAbort?: () => void;
  dispatchedAt: number;
  ackedAt: number | null;
  ackTimeoutMs: number;
  executionTimeoutMs: number;
  totalTimeoutMs: number;
}

const inflightJoinPromises = new Map<string, Promise<McpGameBridgeResult>>();

const SSE_TICKET_TTL_MS = 30_000;
const MAX_PENDING_TICKETS = 32;
const MAX_BRIDGE_EVENTS = 40;
const MAX_COMMAND_RECORDS = 400;
const COMMAND_RECORD_RETENTION_MS = 10 * 60_000;

let activeClient: ActiveGameClient | null = null;
const pendingCommands = new Map<string, PendingCommand>();
const pendingSseTickets = new Map<string, PendingSseTicket>();
const recentBridgeEvents: BridgeEventEntry[] = [];
const commandRecords = new Map<string, CommandLifecycleRecord>();
const bridgeStartTime = Date.now();

let totalCommandsDispatched = 0;
let totalCommandsAcked = 0;
let totalAcksRejected = 0;
let totalCommandsSuccessful = 0;
let totalCommandsFailed = 0;
let totalCommandsTimedOut = 0;
let totalLateAcksAccepted = 0;
let totalLateResultsAccepted = 0;
let totalExecutedWithoutAck = 0;
let totalDuplicateAcksIgnored = 0;
let totalDuplicateResultsIgnored = 0;
let totalLatencySumMs = 0;
let totalAckLatencySumMs = 0;
let lastCommandAt: number | null = null;
let lastSuccessfulCommandAt: number | null = null;
let lastSyncAt: number | null = null;
let lastHeartbeatAtGlobal: number | null = null;

function createEmptyTimeoutReasons(): Record<BridgeTimeoutReasonKey, number> {
  return {
    ACK_TIMEOUT: 0,
    EXECUTION_TIMEOUT: 0,
    CLIENT_BACKGROUND_SUSPENDED: 0,
    NO_ACTIVE_CLIENT: 0,
    SSE_WRITE_FAILED: 0,
    HANDLER_NOT_READY: 0,
    CANCELLED_INFLIGHT: 0,
  };
}

let timeoutReasons: Record<BridgeTimeoutReasonKey, number> = createEmptyTimeoutReasons();
let bridgeHttpErrors: Record<string, number> = {};

function clearPendingTimers(pending: PendingCommand): void {
  if (pending.ackTimeoutId) {
    clearTimeout(pending.ackTimeoutId);
    pending.ackTimeoutId = null;
  }
  if (pending.execTimeoutId) {
    clearTimeout(pending.execTimeoutId);
    pending.execTimeoutId = null;
  }
  if (pending.bgFastFailTimer) {
    clearTimeout(pending.bgFastFailTimer);
    pending.bgFastFailTimer = null;
  }
}

export function recordBridgeHttpError(
  kind: "ack" | "result" | "progress",
  status: number | string,
  reason?: string
): void {
  const key = `${kind}:${String(status)}`;
  bridgeHttpErrors[key] = (bridgeHttpErrors[key] || 0) + 1;
  if (kind === "ack") {
    totalAcksRejected++;
  }
  if (reason) {
    recordBridgeEvent(`http_err_${kind}`, `${status} ${String(reason).slice(0, 100)}`);
  }
}

function recordTimeoutReason(code: string | undefined): void {
  if (!code) return;
  if ((BRIDGE_TIMEOUT_REASON_KEYS as readonly string[]).includes(code)) {
    timeoutReasons[code as BridgeTimeoutReasonKey] += 1;
  }
}

function pruneCommandRecords(now = Date.now()): void {
  for (const [id, rec] of commandRecords.entries()) {
    if (rec.expiresAt <= now && !pendingCommands.has(id)) {
      commandRecords.delete(id);
    }
  }
  while (commandRecords.size > MAX_COMMAND_RECORDS) {
    const oldest = commandRecords.keys().next().value;
    if (!oldest) break;
    commandRecords.delete(oldest);
  }
}

export function getBridgeCommandStatus(commandId: string): CommandLifecycleRecord | null {
  pruneCommandRecords();
  const rec = commandRecords.get(String(commandId || "").trim());
  return rec ? { ...rec } : null;
}

function isCallerAuthorizedForRecord(
  record: CommandLifecycleRecord,
  clientId: string,
  active: ActiveGameClient
): boolean {
  if (record.clientId === clientId && clientId === active.clientId) return true;
  if (clientId !== active.clientId) return false;
  if (record.resumeToken && active.resumeToken && timingSafeEqualStrings(record.resumeToken, active.resumeToken)) {
    return true;
  }
  if (record.deviceGrantId && active.deviceGrantId && timingSafeEqualStrings(record.deviceGrantId, active.deviceGrantId)) {
    return true;
  }
  if (record.gameSessionId && active.gameSessionId && record.gameSessionId === active.gameSessionId) {
    return true;
  }
  return false;
}

export function recordBridgeEvent(type: string, detail: string): void {
  recentBridgeEvents.unshift({
    timestamp: Date.now(),
    type,
    detail: String(detail || "").slice(0, 160),
  });
  if (recentBridgeEvents.length > MAX_BRIDGE_EVENTS) {
    recentBridgeEvents.pop();
  }
}

export function hasActiveBridgeClient(): boolean {
  return activeClient !== null && !activeClient.res.writableEnded && !activeClient.res.destroyed;
}

export function resetGameBridgeStateForTests(options: { keepStats?: boolean } = {}): void {
  if (activeClient) {
    const prev = activeClient;
    activeClient = null;
    clearInterval(prev.keepAliveTimer);
    rejectPendingForClient(prev.clientId, "Bridge reset for tests", "BRIDGE_RESET");
    try {
      if (!prev.res.writableEnded) {
        prev.res.end();
      }
    } catch {}
  }
  for (const [reqId, pending] of pendingCommands.entries()) {
    clearPendingTimers(pending);
    pending.cleanupAbort?.();
    pendingCommands.delete(reqId);
    pending.resolve({ ok: false, errorCode: "BRIDGE_RESET", error: "Bridge reset for tests" });
  }
  pendingSseTickets.clear();
  commandRecords.clear();
  inflightJoinPromises.clear();
  mcpSessionMemory.reset();
  if (!options.keepStats) {
    recentBridgeEvents.length = 0;
    totalCommandsDispatched = 0;
    totalCommandsAcked = 0;
    totalAcksRejected = 0;
    totalCommandsSuccessful = 0;
    totalCommandsFailed = 0;
    totalCommandsTimedOut = 0;
    totalLateAcksAccepted = 0;
    totalLateResultsAccepted = 0;
    totalExecutedWithoutAck = 0;
    totalDuplicateAcksIgnored = 0;
    totalDuplicateResultsIgnored = 0;
    totalLatencySumMs = 0;
    totalAckLatencySumMs = 0;
    lastCommandAt = null;
    lastSuccessfulCommandAt = null;
    lastSyncAt = null;
    lastHeartbeatAtGlobal = null;
    timeoutReasons = createEmptyTimeoutReasons();
    bridgeHttpErrors = {};
  }
}

export function getBridgeTelemetry(): BridgeTelemetry & {
  paired: boolean;
  activeClients: number;
  worldId: string | null;
  protocol: string;
} {
  pruneCommandRecords();
  const connected = hasActiveBridgeClient();
  const uptimeSec = Math.floor((Date.now() - bridgeStartTime) / 1000);
  const totalCompleted = totalCommandsSuccessful + totalCommandsFailed;
  const averageLatencyMs = totalCompleted > 0 ? Math.round(totalLatencySumMs / totalCompleted) : 0;
  const averageAckLatencyMs = totalCommandsAcked > 0 ? Math.round(totalAckLatencySumMs / totalCommandsAcked) : 0;
  const world = connected && activeClient ? activeClient.worldMeta : null;
  let commandsExecuting = 0;
  let commandsExpired = 0;
  for (const r of commandRecords.values()) {
    if (r.state === "EXECUTING") commandsExecuting += 1;
    if (r.state === "UNKNOWN") commandsExpired += 1;
  }
  const recentCommands = Array.from(commandRecords.values())
    .slice(-20)
    .reverse()
    .map((r) => ({
      commandId: r.commandId,
      action: r.action,
      state: r.state,
      dispatchedAt: r.dispatchedAt,
      receivedAt: r.receivedAt,
      executingAt: r.executingAt,
      completedAt: r.completedAt,
      ackLatencyMs: r.ackLatencyMs,
      executionLatencyMs: r.executionLatencyMs,
      totalLatencyMs: r.totalLatencyMs,
      lateAckAccepted: r.lateAckAccepted,
      lateResultAccepted: r.lateResultAccepted,
      executedWithoutAck: r.executedWithoutAck,
      ...(r.progress ? { progress: r.progress } : {}),
      ...(r.timeoutReason ? { timeoutReason: r.timeoutReason } : {}),
      ...(r.errorCode ? { errorCode: r.errorCode } : {}),
    }));

  return {
    uptimeSec,
    connected,
    paired: connected,
    activeClients: connected ? 1 : 0,
    clientId: connected && activeClient ? activeClient.clientId : null,
    clientVisibility: connected && activeClient ? activeClient.clientVisibility : "disconnected",
    connectedAt: connected && activeClient ? activeClient.connectedAt : null,
    lastHeartbeatAt: connected && activeClient ? (activeClient.lastHeartbeatAt ?? lastHeartbeatAtGlobal) : lastHeartbeatAtGlobal,
    lastSyncAt,
    commandsDispatched: totalCommandsDispatched,
    commandsAcked: totalCommandsAcked,
    commandsAckedRejected: totalAcksRejected,
    commandsExecuting,
    commandsSuccessful: totalCommandsSuccessful,
    commandsFailed: totalCommandsFailed,
    commandsTimedOut: totalCommandsTimedOut,
    commandsExpired,
    lateAcksAccepted: totalLateAcksAccepted,
    lateResultsAccepted: totalLateResultsAccepted,
    executedWithoutAck: totalExecutedWithoutAck,
    duplicateAcksIgnored: totalDuplicateAcksIgnored,
    duplicateResultsIgnored: totalDuplicateResultsIgnored,
    averageLatencyMs,
    averageAckLatencyMs,
    httpErrors: { ...bridgeHttpErrors },
    timeoutReasons: { ...timeoutReasons },
    recentEvents: recentBridgeEvents.slice(0, 25),
    recentCommands,
    pendingCommandsCount: pendingCommands.size,
    trackedCommandRecordsCount: commandRecords.size,
    world,
    worldId: world?.worldId || null,
    protocol: "mcp/2025-06-18",
  };
}

export function updateBridgeWorldMeta(
  clientId: string,
  bridgeToken: string,
  meta: Partial<BridgeWorldMetadata>
): boolean {
  if (!activeClient || activeClient.clientId !== clientId) return false;
  if (!bridgeToken || !timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) return false;

  const validVisibility =
    meta.clientVisibility === "active" ||
    meta.clientVisibility === "background_suspended" ||
    meta.clientVisibility === "multiwindow_blur"
      ? meta.clientVisibility
      : undefined;

  if (validVisibility) {
    activeClient.clientVisibility = validVisibility;
  }

  activeClient.worldMeta = {
    ...activeClient.worldMeta,
    ...(meta.worldId !== undefined ? { worldId: meta.worldId ? String(meta.worldId).slice(0, 80) : null } : {}),
    ...(meta.worldName !== undefined ? { worldName: meta.worldName ? String(meta.worldName).slice(0, 80) : null } : {}),
    ...(meta.dimension !== undefined ? { dimension: meta.dimension ? String(meta.dimension).slice(0, 32) : null } : {}),
    ...(meta.gameMode !== undefined ? { gameMode: meta.gameMode ? String(meta.gameMode).slice(0, 32) : null } : {}),
    ...(meta.isPlaying !== undefined ? { isPlaying: Boolean(meta.isPlaying) } : {}),
    clientVisibility: activeClient.clientVisibility,
  };
  recordBridgeEvent(
    "meta_updated",
    `Dim: ${activeClient.worldMeta.dimension || "overworld"}, World: ${activeClient.worldMeta.worldName || "menu"}, Vis: ${activeClient.clientVisibility}`
  );
  return true;
}

export function getBridgeStatus(): {
  connected: boolean;
  paired: boolean;
  activeClients: number;
  disconnected: boolean;
  sseStatus: "open" | "disconnected";
  clientId: string | null;
  clientVisibility: BridgeClientVisibility | "disconnected";
  connectedAt: number | null;
  lastAckAt: number | null;
  pendingCount: number;
  lastCommandAt: number | null;
  lastSuccessfulCommandAt: number | null;
  worldLoaded: boolean;
  isPlaying: boolean;
  worldId: string | null;
  world: BridgeWorldMetadata | null;
} {
  const connected = hasActiveBridgeClient();
  const world = connected && activeClient ? activeClient.worldMeta : null;
  return {
    connected,
    paired: connected,
    activeClients: connected ? 1 : 0,
    disconnected: !connected,
    sseStatus: connected ? "open" : "disconnected",
    clientId: connected && activeClient ? activeClient.clientId : null,
    clientVisibility: connected && activeClient ? activeClient.clientVisibility : "disconnected",
    connectedAt: connected && activeClient ? activeClient.connectedAt : null,
    lastAckAt: connected && activeClient ? activeClient.lastAckAt : null,
    pendingCount: pendingCommands.size,
    lastCommandAt,
    lastSuccessfulCommandAt,
    worldLoaded: Boolean(connected && world?.worldId),
    isPlaying: Boolean(connected && world?.isPlaying),
    worldId: world?.worldId || null,
    world,
  };
}

function rejectPendingForClient(clientId: string, reason: string, errorCode = "CLIENT_DISCONNECTED") {
  const now = Date.now();
  for (const [reqId, pending] of pendingCommands.entries()) {
    if (pending.clientId === clientId) {
      clearPendingTimers(pending);
      pending.cleanupAbort?.();
      pendingCommands.delete(reqId);
      const rec = commandRecords.get(pending.commandId);
      if (rec && rec.state !== "EXECUTED" && rec.state !== "FAILED") {
        rec.state = "UNKNOWN";
        rec.timedOutAt = rec.timedOutAt ?? now;
        rec.errorCode = errorCode;
        rec.timeoutReason = errorCode;
        rec.error = reason;
      }
      recordTimeoutReason(errorCode);
      pending.resolve({
        ok: false,
        commandId: pending.commandId,
        commandStatus: "UNKNOWN",
        possiblyExecuted: true,
        shouldRetryAutomatically: false,
        ackLatencyMs: rec?.ackLatencyMs ?? null,
        errorCode,
        error: `${reason} (commandId=${pending.commandId}, estado=UNKNOWN; puede haberse ejecutado antes de la desconexión)`,
      });
    }
  }
}

function pruneExpiredTickets(now = Date.now()) {
  for (const [key, item] of pendingSseTickets.entries()) {
    if (item.expiresAt <= now) {
      pendingSseTickets.delete(key);
    }
  }
  while (pendingSseTickets.size >= MAX_PENDING_TICKETS) {
    const oldest = pendingSseTickets.keys().next().value;
    if (!oldest) break;
    pendingSseTickets.delete(oldest);
  }
}

export interface BridgePairingResult {
  ok: boolean;
  status?: number;
  error?: string;
  clientId?: string;
  sseTicket?: string;
  bridgeToken?: string;
  resumeToken?: string;
  expiresInMs?: number;
}

export function createBridgePairingSession(options: {
  gameSessionId: string;
  resumeToken?: string;
  deviceGrantId?: string;
  overrideLock?: boolean;
  worldMeta?: Partial<BridgeWorldMetadata>;
}): BridgePairingResult {
  const now = Date.now();
  pruneExpiredTickets(now);

  const incomingResume = typeof options.resumeToken === "string" ? options.resumeToken.trim() : "";

  if (hasActiveBridgeClient() && activeClient) {
    const sameGameSession = activeClient.gameSessionId === options.gameSessionId;
    const sameResumeToken =
      Boolean(incomingResume) && timingSafeEqualStrings(incomingResume, activeClient.resumeToken);
    const sameDeviceGrant =
      Boolean(options.deviceGrantId && activeClient.deviceGrantId) &&
      timingSafeEqualStrings(options.deviceGrantId!, activeClient.deviceGrantId!);

    if (
      isSingleSessionLockEnabled() &&
      !options.overrideLock &&
      !sameGameSession &&
      !sameResumeToken &&
      !sameDeviceGrant
    ) {
      if (activeClient.res.destroyed || activeClient.res.writableEnded) {
        activeClient = null;
      } else {
        return {
          ok: false,
          status: 409,
          error: "Another active game session is already paired with the MCP bridge.",
        };
      }
    }
  }

  const clientId = `bridge_${crypto.randomUUID()}`;
  const sseTicket = crypto.randomBytes(32).toString("hex");
  const bridgeToken = crypto.randomBytes(32).toString("hex");
  const resumeToken =
    incomingResume && incomingResume.length >= 24 && incomingResume.length <= 128
      ? incomingResume
      : crypto.randomBytes(24).toString("hex");

  const cleanWorld: BridgeWorldMetadata = {
    worldId: options.worldMeta?.worldId ? String(options.worldMeta.worldId).slice(0, 80) : null,
    worldName: options.worldMeta?.worldName ? String(options.worldMeta.worldName).slice(0, 80) : null,
    dimension: options.worldMeta?.dimension ? String(options.worldMeta.dimension).slice(0, 32) : null,
    gameMode: options.worldMeta?.gameMode ? String(options.worldMeta.gameMode).slice(0, 32) : null,
    isPlaying: Boolean(options.worldMeta?.isPlaying ?? options.worldMeta?.worldId),
    clientVisibility:
      options.worldMeta?.clientVisibility === "background_suspended" ||
      options.worldMeta?.clientVisibility === "multiwindow_blur"
        ? options.worldMeta.clientVisibility
        : "active",
  };

  pendingSseTickets.set(clientId, {
    clientId,
    ticket: sseTicket,
    bridgeToken,
    resumeToken,
    gameSessionId: options.gameSessionId,
    ...(options.deviceGrantId ? { deviceGrantId: options.deviceGrantId } : {}),
    worldMeta: cleanWorld,
    expiresAt: now + SSE_TICKET_TTL_MS,
  });

  return {
    ok: true,
    clientId,
    sseTicket,
    bridgeToken,
    resumeToken,
    expiresInMs: SSE_TICKET_TTL_MS,
  };
}

export function consumeBridgeSseTicket(
  clientId: string,
  ticket: string
): Omit<PendingSseTicket, "ticket" | "expiresAt"> | null {
  pruneExpiredTickets();
  if (!clientId || !ticket) return null;
  const entry = pendingSseTickets.get(clientId);
  if (!entry) return null;
  // Single-use ticket: always delete upon lookup attempt
  pendingSseTickets.delete(clientId);
  if (Date.now() > entry.expiresAt) return null;
  if (!timingSafeEqualStrings(ticket, entry.ticket)) return null;

  return {
    clientId: entry.clientId,
    bridgeToken: entry.bridgeToken,
    resumeToken: entry.resumeToken,
    gameSessionId: entry.gameSessionId,
    ...(entry.deviceGrantId ? { deviceGrantId: entry.deviceGrantId } : {}),
    worldMeta: entry.worldMeta,
  };
}

export function registerGameBridgeClient(
  clientId: string,
  res: Response,
  authContext: {
    bridgeToken: string;
    resumeToken: string;
    gameSessionId: string;
    deviceGrantId?: string;
    worldMeta?: Partial<BridgeWorldMetadata>;
  }
): () => void {
  const cleanId = String(clientId || "").trim().slice(0, 80) || crypto.randomUUID();
  const initialVis: BridgeClientVisibility =
    authContext.worldMeta?.clientVisibility === "background_suspended" ||
    authContext.worldMeta?.clientVisibility === "multiwindow_blur"
      ? authContext.worldMeta.clientVisibility
      : "active";
  const cleanWorld: BridgeWorldMetadata = {
    worldId: authContext.worldMeta?.worldId ? String(authContext.worldMeta.worldId).slice(0, 80) : null,
    worldName: authContext.worldMeta?.worldName ? String(authContext.worldMeta.worldName).slice(0, 80) : null,
    dimension: authContext.worldMeta?.dimension ? String(authContext.worldMeta.dimension).slice(0, 32) : null,
    gameMode: authContext.worldMeta?.gameMode ? String(authContext.worldMeta.gameMode).slice(0, 32) : null,
    isPlaying: Boolean(authContext.worldMeta?.isPlaying ?? authContext.worldMeta?.worldId),
    clientVisibility: initialVis,
  };

  // Enforce single active game client at a time to prevent split/duplicate game commands
  if (activeClient) {
    const prev = activeClient;
    activeClient = null;
    clearInterval(prev.keepAliveTimer);
    rejectPendingForClient(prev.clientId, "Replaced by a newer paired game session", "REPLACED_SESSION");
    try {
      if (!prev.res.writableEnded) {
        prev.res.end();
      }
    } catch {}
  }

  // Reset session memory when a new client or world connects
  mcpSessionMemory.ensureSession(cleanId, cleanWorld.worldId);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const connectedAt = Date.now();
  lastHeartbeatAtGlobal = connectedAt;
  lastSyncAt = connectedAt;

  const keepAliveTimer = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(keepAliveTimer);
      if (activeClient && activeClient.res === res) {
        activeClient = null;
        recordTimeoutReason("SSE_WRITE_FAILED");
        recordBridgeEvent("sse_heartbeat_closed", `Client ${cleanId.slice(0, 14)} closed`);
        rejectPendingForClient(cleanId, "SSE channel closed during heartbeat", "SSE_WRITE_FAILED");
      }
      return;
    }
    try {
      const hbNow = Date.now();
      res.write(`: keep-alive\n\n`);
      res.write(`event: heartbeat\ndata: ${JSON.stringify({ timestamp: hbNow, pendingCount: pendingCommands.size })}\n\n`);
      if (activeClient && activeClient.res === res) {
        activeClient.lastHeartbeatAt = hbNow;
      }
      lastHeartbeatAtGlobal = hbNow;
    } catch {
      clearInterval(keepAliveTimer);
      if (activeClient && activeClient.res === res) {
        activeClient = null;
        recordTimeoutReason("SSE_WRITE_FAILED");
        recordBridgeEvent("sse_heartbeat_fail", `Client ${cleanId.slice(0, 14)} heartbeat write failed`);
        rejectPendingForClient(cleanId, "SSE write failed during heartbeat", "SSE_WRITE_FAILED");
      }
    }
  }, 15000);

  activeClient = {
    clientId: cleanId,
    bridgeToken: authContext.bridgeToken,
    resumeToken: authContext.resumeToken,
    gameSessionId: authContext.gameSessionId,
    ...(authContext.deviceGrantId ? { deviceGrantId: authContext.deviceGrantId } : {}),
    res,
    keepAliveTimer,
    connectedAt,
    lastAckAt: null,
    lastHeartbeatAt: connectedAt,
    clientVisibility: initialVis,
    worldMeta: cleanWorld,
  };

  recordBridgeEvent("sse_connected", `Client ${cleanId.slice(0, 14)} connected (${cleanWorld.worldName || "world"})`);

  try {
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId: cleanId, timestamp: connectedAt })}\n\n`);
  } catch {
    recordTimeoutReason("SSE_WRITE_FAILED");
  }

  return () => {
    clearInterval(keepAliveTimer);
    if (activeClient && activeClient.res === res) {
      const worldId = activeClient.worldMeta.worldId;
      activeClient = null;
      if (worldId) {
        for (const p of multiplayerRegistry.listPlayersInWorld(worldId)) {
          if (p.isLocal) {
            multiplayerRegistry.disconnectPlayer(worldId, p.id);
          }
        }
      }
      recordBridgeEvent("sse_disconnected", `Client ${cleanId.slice(0, 14)} disconnected`);
      rejectPendingForClient(cleanId, "Game session disconnected", "CLIENT_DISCONNECTED");
      mcpSessionMemory.reset();
    }
  };
}

export function unpairGameBridgeClient(clientId: string, bridgeToken: string): boolean {
  if (!activeClient || activeClient.clientId !== clientId) return false;
  if (!timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) return false;

  const target = activeClient;
  activeClient = null;
  clearInterval(target.keepAliveTimer);
  rejectPendingForClient(clientId, "Game session unpaired", "CLIENT_UNPAIRED");
  mcpSessionMemory.reset();
  try {
    if (!target.res.writableEnded) {
      target.res.end();
    }
  } catch {}
  return true;
}

function syncPlayerRegistryFromBridgeResult(action: McpGameCommandAction, data: any): void {
  const worldId = activeClient?.worldMeta.worldId || (typeof data?.worldId === "string" ? data.worldId : null);
  if (!worldId || !data || typeof data !== "object") return;

  const normDim = (raw: unknown): "overworld" | "nether" | "end" =>
    raw === "nether" || raw === "end" ? raw : "overworld";

  if (action === "get_active_players") {
    const lp = data.localPlayer;
    if (lp && lp.id && (lp.pos || lp.position)) {
      multiplayerRegistry.registerOrUpdatePlayer({
        worldId,
        id: String(lp.id),
        sessionId: typeof lp.sessionId === "string" ? lp.sessionId : undefined,
        role: "player_1",
        name: String(lp.name || "Player 1"),
        isLocal: true,
        isCompanion: false,
        connected: true,
        dimension: normDim(lp.dimension),
        position: lp.position || lp.pos,
        rotation: lp.rotation,
        health: typeof lp.health === "number" ? lp.health : undefined,
      });
    }
    const p2 = data.player2;
    if (p2 && (p2.id || p2.playerId) && (p2.pos || p2.position)) {
      multiplayerRegistry.registerOrUpdatePlayer({
        worldId,
        id: String(p2.id || p2.playerId || "chatgpt_player_2"),
        sessionId: typeof p2.sessionId === "string" ? p2.sessionId : undefined,
        role: "player_2",
        name: String(p2.name || p2.appearance?.name || "ChatGPT"),
        isLocal: true,
        isCompanion: true,
        connected: true,
        dimension: normDim(p2.dimension),
        position: p2.position || p2.pos,
        rotation: p2.rotation,
        health: typeof p2.health === "number" ? p2.health : undefined,
        behaviorMode: p2.behaviorMode === "orders" ? "orders" : "autonomous",
      });
    } else if (p2 === null) {
      multiplayerRegistry.disconnectPlayer(worldId, "chatgpt_player_2");
    }
    if (Array.isArray(data.remotePeers)) {
      for (const peer of data.remotePeers) {
        if (peer && peer.id && (peer.pos || peer.position)) {
          multiplayerRegistry.registerOrUpdatePlayer({
            worldId,
            id: String(peer.id),
            sessionId: typeof peer.sessionId === "string" ? peer.sessionId : undefined,
            role: "remote_peer",
            name: String(peer.name || peer.id),
            isLocal: false,
            isCompanion: false,
            connected: true,
            dimension: normDim(peer.dimension),
            position: peer.position || peer.pos,
            rotation: peer.rotation,
          });
        }
      }
    }
    return;
  }

  if (action === "get_player_info" && data.player && data.player.id && data.player.position) {
    const p = data.player;
    const role = p.role === "player_1" || p.role === "player_2" ? p.role : "remote_peer";
    multiplayerRegistry.registerOrUpdatePlayer({
      worldId,
      id: String(p.id),
      sessionId: typeof p.sessionId === "string" ? p.sessionId : undefined,
      role,
      name: String(p.name || p.id),
      isLocal: Boolean(p.isLocal),
      isCompanion: Boolean(p.isCompanion),
      connected: p.connected !== false,
      dimension: normDim(p.dimension),
      position: p.position,
      rotation: p.rotation,
      health: typeof p.health === "number" ? p.health : undefined,
      behaviorMode: p.behaviorMode === "orders" ? "orders" : p.behaviorMode === "autonomous" ? "autonomous" : undefined,
    });
    return;
  }

  if (action === "leave_world") {
    const targetId = String(data.player2?.id || data.player2?.playerId || "chatgpt_player_2");
    multiplayerRegistry.disconnectPlayer(worldId, targetId);
    return;
  }

  if (
    action === "join_world" ||
    action === "get_player_2_status" ||
    action === "get_player_2_position" ||
    action === "move_player_2" ||
    action === "follow_player_1" ||
    action === "set_player_2_behavior"
  ) {
    const p2 = data.player2 && typeof data.player2 === "object" ? data.player2 : data;
    const targetWorldId = typeof p2.worldId === "string" && p2.worldId ? p2.worldId : worldId;
    if (p2.joined === false) {
      multiplayerRegistry.disconnectPlayer(targetWorldId, String(p2.id || p2.playerId || "chatgpt_player_2"));
      return;
    }
    if (p2.position && typeof p2.position.x === "number") {
      multiplayerRegistry.registerOrUpdatePlayer({
        worldId: targetWorldId,
        id: String(p2.id || p2.playerId || "chatgpt_player_2"),
        sessionId: typeof p2.sessionId === "string" ? p2.sessionId : undefined,
        role: "player_2",
        name: String(p2.appearance?.name || p2.name || "ChatGPT"),
        isLocal: true,
        isCompanion: true,
        connected: true,
        dimension: normDim(p2.dimension),
        position: p2.position,
        rotation: p2.rotation,
        health: typeof p2.health === "number" ? p2.health : undefined,
        behaviorMode: p2.behaviorMode === "orders" ? "orders" : "autonomous",
      });
    }
  }
}

function recordMemoryFromBridgeResult(action: McpGameCommandAction, result: McpGameBridgeResult) {
  const data = result.data;
  if (result.ok && data && typeof data === "object") {
    syncPlayerRegistryFromBridgeResult(action, data);
    if (data.position && typeof data.position.x === "number") {
      mcpSessionMemory.recordPosition(data.position, data.dimension || "overworld");
    } else if (data.endPos && typeof data.endPos.x === "number") {
      mcpSessionMemory.recordPosition(data.endPos, data.dimension || "overworld");
    } else if (data.playerPosition && typeof data.playerPosition.x === "number") {
      mcpSessionMemory.recordPosition(data.playerPosition, data.dimension || "overworld");
    }

    if (action === "observe_environment") {
      if (Array.isArray(data.resourcesAndNotableBlocks)) {
        mcpSessionMemory.recordObservedResources(data.resourcesAndNotableBlocks);
      }
      if (Array.isArray(data.obstacles)) {
        for (const obs of data.obstacles.slice(0, 4)) {
          if (obs?.position) {
            mcpSessionMemory.recordObstacle(String(obs.name || "Obstacle"), obs.position);
          }
        }
      }
    }
  }

  // Record action summary for gameplay actions and failures
  const trackedActions = new Set<McpGameCommandAction>([
    "move_player",
    "look_around",
    "attack",
    "place_block",
    "interact",
    "select_item",
    "break_block",
    "craft_item",
    "observe_environment",
    "control_autonomous_agent",
    "pause_autonomous_agent",
    "resume_autonomous_agent",
    "stop_autonomous_agent",
    "set_autonomous_agent_goal",
    "break_block_at",
    "place_block_at",
    "break_blocks_area",
    "place_blocks_sequence",
    "mine_block_direction",
    "interact_with_block_at",
    "open_furnace",
    "put_furnace_input",
    "put_furnace_fuel",
    "collect_furnace_output",
    "cook_item",
    "open_chest",
    "close_chest",
    "deposit_item",
    "withdraw_item",
    "transfer_items",
    "craft_from_inventory",
    "organize_inventory",
    "join_world",
    "leave_world",
    "move_player_2",
    "follow_player_1",
    "set_player_2_behavior",
    "player_2_interact",
  ]);
  if (!result.ok || trackedActions.has(action)) {
    const summary = result.ok
      ? String(data?.message || data?.direction || data?.recipeId || data?.selectedItem?.name || data?.behaviorMode || "ok")
      : String(result.error || "failed");
    mcpSessionMemory.recordAction(action, result.ok, summary);
  }
}

export function submitGameBridgeAck(
  commandOrRequestId: string,
  clientId: string,
  bridgeToken: string
): {
  accepted: boolean;
  duplicate?: boolean;
  late?: boolean;
  commandStatus?: BridgeCommandState;
  ackLatencyMs?: number | null;
  reason?: "unauthorized" | "not_found";
} {
  if (!activeClient || activeClient.clientId !== clientId) {
    recordBridgeHttpError("ack", 401, "unauthorized_client");
    return { accepted: false, reason: "unauthorized" };
  }
  if (!bridgeToken || !timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) {
    recordBridgeHttpError("ack", 401, "unauthorized_token");
    return { accepted: false, reason: "unauthorized" };
  }

  pruneCommandRecords();
  const record = commandRecords.get(commandOrRequestId);
  const pending = pendingCommands.get(commandOrRequestId);

  if (!record) {
    recordBridgeHttpError("ack", 404, "command_not_found");
    return { accepted: false, reason: "not_found" };
  }
  if (!isCallerAuthorizedForRecord(record, clientId, activeClient)) {
    recordBridgeHttpError("ack", 401, "unauthorized_record");
    return { accepted: false, reason: "unauthorized" };
  }

  const now = Date.now();
  lastSyncAt = now;
  if (record.receivedAt !== null) {
    record.duplicateAckCount += 1;
    totalDuplicateAcksIgnored += 1;
    return {
      accepted: true,
      duplicate: true,
      late: false,
      commandStatus: record.state,
      ackLatencyMs: record.ackLatencyMs,
    };
  }

  const isLate = record.state === "UNKNOWN" || Boolean(record.timedOutAt) || !pending;
  record.receivedAt = now;
  record.ackLatencyMs = Math.max(0, now - record.dispatchedAt);
  totalAckLatencySumMs += record.ackLatencyMs;
  totalCommandsAcked++;
  activeClient.lastAckAt = now;

  if (activeClient.clientVisibility === "background_suspended") {
    activeClient.clientVisibility = "active";
    activeClient.worldMeta.clientVisibility = "active";
  }

  if (pending) {
    pending.ackedAt = now;
    if (pending.ackTimeoutId) {
      clearTimeout(pending.ackTimeoutId);
      pending.ackTimeoutId = null;
    }
    if (pending.bgFastFailTimer) {
      clearTimeout(pending.bgFastFailTimer);
      pending.bgFastFailTimer = null;
    }
    // Start Stage 2 execution timeout bounded by totalTimeoutMs
    if (!pending.execTimeoutId) {
      const elapsed = Math.max(0, now - pending.dispatchedAt);
      const remainingTotal = Math.max(250, pending.totalTimeoutMs - elapsed);
      const execBudget = Math.max(250, Math.min(pending.executionTimeoutMs, remainingTotal));
      pending.execTimeoutId = setTimeout(() => {
        const cur = pendingCommands.get(pending.requestId);
        if (!cur) return;
        clearPendingTimers(cur);
        cur.cleanupAbort?.();
        pendingCommands.delete(pending.requestId);
        totalCommandsTimedOut++;
        recordTimeoutReason("EXECUTION_TIMEOUT");

        const rec = commandRecords.get(pending.requestId);
        const tNow = Date.now();
        if (rec && rec.state !== "EXECUTED" && rec.state !== "FAILED") {
          rec.state = "UNKNOWN";
          rec.timedOutAt = tNow;
          rec.errorCode = "EXECUTION_TIMEOUT";
          rec.timeoutReason = "EXECUTION_TIMEOUT";
          rec.expiresAt = tNow + COMMAND_RECORD_RETENTION_MS;
        }
        recordBridgeEvent("cmd_exec_timeout_unknown", `${cur.action} (${execBudget}ms, EXECUTION_TIMEOUT -> UNKNOWN)`);
        const timeoutRes: McpGameBridgeResult = {
          ok: false,
          commandId: cur.commandId,
          commandStatus: "UNKNOWN",
          possiblyExecuted: true,
          shouldRetryAutomatically: false,
          ackLatencyMs: rec?.ackLatencyMs ?? null,
          executionLatencyMs: null,
          errorCode: "EXECUTION_TIMEOUT",
          error: `Estado UNKNOWN: el cliente recibió "${cur.action}" (${cur.commandId}), pero venció la confirmación de ejecución (${execBudget}ms). La acción pudo haberse ejecutado; resultado pendiente de confirmación. NO repitas automáticamente movimientos, saltos ni acciones.`,
        };
        if (rec) rec.error = timeoutRes.error;
        mcpSessionMemory.recordAction(cur.action, false, timeoutRes.error!);
        cur.resolve(timeoutRes);
      }, execBudget);
    }
  }

  if (record.state === "DISPATCHED" || record.state === "UNKNOWN") {
    record.state = "RECEIVED";
  }

  if (isLate) {
    record.lateAckAccepted = true;
    totalLateAcksAccepted++;
    recordBridgeEvent("cmd_late_ack", `${record.action} (${record.ackLatencyMs}ms, late)`);
  } else {
    recordBridgeEvent("cmd_ack", `${record.action} (${record.ackLatencyMs}ms)`);
  }

  return {
    accepted: true,
    duplicate: false,
    late: isLate,
    commandStatus: record.state,
    ackLatencyMs: record.ackLatencyMs,
  };
}

export function submitGameBridgeProgress(
  commandId: string,
  clientId: string,
  bridgeToken: string,
  progress: { current?: number; total?: number; message?: string }
): { accepted: boolean; commandStatus?: BridgeCommandState; reason?: "unauthorized" | "not_found" } {
  if (!activeClient || activeClient.clientId !== clientId) {
    recordBridgeHttpError("progress", 401, "unauthorized_client");
    return { accepted: false, reason: "unauthorized" };
  }
  if (!bridgeToken || !timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) {
    recordBridgeHttpError("progress", 401, "unauthorized_token");
    return { accepted: false, reason: "unauthorized" };
  }
  pruneCommandRecords();
  const record = commandRecords.get(commandId);
  if (!record) {
    return { accepted: false, reason: "not_found" };
  }
  if (!isCallerAuthorizedForRecord(record, clientId, activeClient)) {
    recordBridgeHttpError("progress", 401, "unauthorized_record");
    return { accepted: false, reason: "unauthorized" };
  }
  if (record.state === "EXECUTED" || record.state === "FAILED") {
    return { accepted: true, commandStatus: record.state };
  }
  const now = Date.now();
  lastSyncAt = now;
  if (record.receivedAt === null) {
    record.receivedAt = now;
    record.ackLatencyMs = Math.max(0, now - record.dispatchedAt);
  }
  if (record.executingAt === null) {
    record.executingAt = now;
  }
  if (record.state === "DISPATCHED" || record.state === "RECEIVED" || record.state === "UNKNOWN") {
    record.state = "EXECUTING";
  }
  record.progress = {
    ...(typeof progress.current === "number" && Number.isFinite(progress.current) ? { current: progress.current } : {}),
    ...(typeof progress.total === "number" && Number.isFinite(progress.total) ? { total: progress.total } : {}),
    ...(typeof progress.message === "string" ? { message: progress.message.slice(0, 160) } : {}),
    updatedAt: now,
  };
  record.expiresAt = now + COMMAND_RECORD_RETENTION_MS;
  return { accepted: true, commandStatus: record.state };
}

export function submitGameBridgeResult(
  requestId: string,
  clientId: string,
  bridgeToken: string,
  result: McpGameBridgeResult
): {
  accepted: boolean;
  duplicate?: boolean;
  late?: boolean;
  executedWithoutAck?: boolean;
  commandStatus?: BridgeCommandState;
  reason?: "unauthorized" | "not_found";
} {
  if (!activeClient || activeClient.clientId !== clientId) {
    recordBridgeHttpError("result", 401, "unauthorized_client");
    return { accepted: false, reason: "unauthorized" };
  }
  if (!bridgeToken || !timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) {
    recordBridgeHttpError("result", 401, "unauthorized_token");
    return { accepted: false, reason: "unauthorized" };
  }

  pruneCommandRecords();
  const record = commandRecords.get(requestId);
  const pending = pendingCommands.get(requestId);

  if (!record) {
    recordBridgeHttpError("result", 404, "command_not_found");
    return { accepted: false, reason: "not_found" };
  }
  if (!isCallerAuthorizedForRecord(record, clientId, activeClient)) {
    recordBridgeHttpError("result", 401, "unauthorized_record");
    return { accepted: false, reason: "unauthorized" };
  }

  if (record.state === "EXECUTED" || record.state === "FAILED") {
    record.duplicateResultCount += 1;
    totalDuplicateResultsIgnored += 1;
    return {
      accepted: true,
      duplicate: true,
      late: false,
      commandStatus: record.state,
    };
  }

  const now = Date.now();
  lastSyncAt = now;
  const isLate = record.state === "UNKNOWN" || Boolean(record.timedOutAt) || !pending;
  const executedWithoutAck = record.receivedAt === null;

  if (pending) {
    clearPendingTimers(pending);
    pending.cleanupAbort?.();
    pendingCommands.delete(requestId);
  }

  record.completedAt = now;
  record.totalLatencyMs = Math.max(0, now - record.dispatchedAt);
  record.executionLatencyMs = record.receivedAt !== null ? Math.max(0, now - record.receivedAt) : null;
  record.resultOk = Boolean(result.ok);
  record.error = result.error;
  record.errorCode = result.errorCode;
  record.state = result.ok ? "EXECUTED" : "FAILED";
  record.expiresAt = now + COMMAND_RECORD_RETENTION_MS;

  if (result.errorCode === "HANDLER_NOT_READY") {
    recordTimeoutReason("HANDLER_NOT_READY");
  }

  if (isLate) {
    record.lateResultAccepted = true;
    totalLateResultsAccepted++;
  }
  if (executedWithoutAck) {
    record.executedWithoutAck = true;
    totalExecutedWithoutAck++;
  }

  totalLatencySumMs += record.totalLatencyMs;
  if (result.ok) {
    totalCommandsSuccessful++;
    lastSuccessfulCommandAt = now;
    recordBridgeEvent(
      isLate ? "cmd_late_ok" : "cmd_ok",
      `${record.action} (${record.totalLatencyMs}ms${executedWithoutAck ? ", no_ack" : ""})`
    );
  } else {
    totalCommandsFailed++;
    recordBridgeEvent(
      isLate ? "cmd_late_err" : "cmd_err",
      `${record.action}: ${result.error || "failed"}`
    );
  }

  const enrichedResult: McpGameBridgeResult = {
    ...result,
    commandId: record.commandId,
    commandStatus: record.state,
    ackLatencyMs: record.ackLatencyMs,
    executionLatencyMs: record.executionLatencyMs,
  };

  recordMemoryFromBridgeResult(record.action, enrichedResult);
  if (pending) {
    pending.resolve(enrichedResult);
  }

  return {
    accepted: true,
    duplicate: false,
    late: isLate,
    executedWithoutAck,
    commandStatus: record.state,
  };
}

export function dispatchGameCommand(
  action: McpGameCommandAction,
  params: Record<string, any> = {},
  timeoutMs?: number,
  options?: { signal?: AbortSignal }
): Promise<McpGameBridgeResult> {
  if (!activeClient || activeClient.res.writableEnded || activeClient.res.destroyed) {
    recordTimeoutReason("NO_ACTIVE_CLIENT");
    return Promise.resolve({
      ok: false,
      errorCode: "NO_ACTIVE_CLIENT",
      error: "No active game session connected. Open the game and enter a world first.",
    });
  }

  if (options?.signal?.aborted) {
    return Promise.resolve({
      ok: false,
      errorCode: "CANCELLED",
      commandStatus: "FAILED",
      possiblyExecuted: false,
      shouldRetryAutomatically: false,
      error: `Command "${action}" was cancelled before dispatch.`,
    });
  }

  // Deduplicate concurrent identical join_world requests so retries never spawn Player 2 twice
  const dedupKey = action === "join_world" ? `${activeClient.clientId}:join_world` : null;
  if (dedupKey) {
    const existingInflight = inflightJoinPromises.get(dedupKey);
    if (existingInflight) {
      return existingInflight;
    }
  }

  pruneCommandRecords();
  const client = activeClient;
  const now = Date.now();
  const requestId = crypto.randomUUID();
  const commandId = requestId;
  const budget = getAdaptiveBridgeTimeouts(action, timeoutMs);
  const { ackTimeoutMs, executionTimeoutMs, totalTimeoutMs } = budget;
  lastCommandAt = now;
  totalCommandsDispatched++;
  recordBridgeEvent("cmd_dispatch", `${action} (ack=${ackTimeoutMs}ms exec=${executionTimeoutMs}ms total=${totalTimeoutMs}ms)`);

  const lifecycleRecord: CommandLifecycleRecord = {
    commandId,
    requestId,
    clientId: client.clientId,
    gameSessionId: client.gameSessionId,
    resumeToken: client.resumeToken,
    ...(client.deviceGrantId ? { deviceGrantId: client.deviceGrantId } : {}),
    action,
    state: "DISPATCHED",
    dispatchedAt: now,
    receivedAt: null,
    executingAt: null,
    completedAt: null,
    timedOutAt: null,
    expiresAt: now + COMMAND_RECORD_RETENTION_MS,
    ackTimeoutMs,
    executionTimeoutMs,
    totalTimeoutMs,
    ackLatencyMs: null,
    executionLatencyMs: null,
    totalLatencyMs: null,
    duplicateAckCount: 0,
    duplicateResultCount: 0,
    lateAckAccepted: false,
    lateResultAccepted: false,
    executedWithoutAck: false,
    progress: null,
    resultOk: null,
  };
  commandRecords.set(commandId, lifecycleRecord);

  const execPromise = new Promise<McpGameBridgeResult>((resolve) => {
    // Stage 1 timer: ACK reception timeout
    const ackTimeoutId = setTimeout(() => {
      const current = pendingCommands.get(requestId);
      if (!current || current.ackedAt !== null) return;
      clearPendingTimers(current);
      current.cleanupAbort?.();
      pendingCommands.delete(requestId);
      totalCommandsTimedOut++;
      recordTimeoutReason("ACK_TIMEOUT");

      const rec = commandRecords.get(requestId);
      const tNow = Date.now();
      if (rec && rec.state !== "EXECUTED" && rec.state !== "FAILED") {
        rec.state = "UNKNOWN";
        rec.timedOutAt = tNow;
        rec.errorCode = "ACK_TIMEOUT";
        rec.timeoutReason = "ACK_TIMEOUT";
        rec.expiresAt = tNow + COMMAND_RECORD_RETENTION_MS;
      }

      recordBridgeEvent("cmd_timeout_unknown", `${action} (${ackTimeoutMs}ms, ACK_TIMEOUT -> UNKNOWN)`);
      const timeoutRes: McpGameBridgeResult = {
        ok: false,
        commandId,
        commandStatus: "UNKNOWN",
        possiblyExecuted: true,
        shouldRetryAutomatically: false,
        ackLatencyMs: rec?.ackLatencyMs ?? null,
        executionLatencyMs: null,
        errorCode: "ACK_TIMEOUT",
        error: `Estado UNKNOWN: no llegó ACK ni resultado a tiempo para "${action}" (${commandId}, ${ackTimeoutMs}ms). No implica que fallara: la acción pudo haberse ejecutado y la confirmación sigue pendiente. NO repitas automáticamente movimientos, saltos ni acciones.`,
      };
      if (rec) rec.error = timeoutRes.error;
      mcpSessionMemory.recordAction(action, false, timeoutRes.error!);
      resolve(timeoutRes);
    }, ackTimeoutMs);

    let bgFastFailTimer: ReturnType<typeof setTimeout> | null = null;
    if (client.clientVisibility === "background_suspended" && totalTimeoutMs > 1300) {
      bgFastFailTimer = setTimeout(() => {
        const current = pendingCommands.get(requestId);
        if (!current || current.ackedAt !== null) return;
        clearPendingTimers(current);
        current.cleanupAbort?.();
        pendingCommands.delete(requestId);
        totalCommandsTimedOut++;
        recordTimeoutReason("CLIENT_BACKGROUND_SUSPENDED");

        const rec = commandRecords.get(requestId);
        const tNow = Date.now();
        if (rec && rec.state !== "EXECUTED" && rec.state !== "FAILED") {
          rec.state = "UNKNOWN";
          rec.timedOutAt = tNow;
          rec.errorCode = "CLIENT_BACKGROUND_SUSPENDED";
          rec.timeoutReason = "CLIENT_BACKGROUND_SUSPENDED";
          rec.expiresAt = tNow + COMMAND_RECORD_RETENTION_MS;
        }

        recordBridgeEvent("cmd_bg_suspended", `${action} (fast-fail 1200ms -> UNKNOWN)`);
        const bgRes: McpGameBridgeResult = {
          ok: false,
          commandId,
          commandStatus: "UNKNOWN",
          possiblyExecuted: true,
          shouldRetryAutomatically: false,
          ackLatencyMs: rec?.ackLatencyMs ?? null,
          executionLatencyMs: null,
          errorCode: "CLIENT_BACKGROUND_SUSPENDED",
          error: `Estado UNKNOWN: INFDEV estaba suspendido en segundo plano por Android al enviar "${action}" (${commandId}). La acción podría procesarse al reanudar la app; resultado pendiente de confirmación.`,
        };
        if (rec) rec.error = bgRes.error;
        mcpSessionMemory.recordAction(action, false, bgRes.error!);
        resolve(bgRes);
      }, 1200);
    }

    const onAbort = () => {
      const current = pendingCommands.get(requestId);
      if (!current) return;
      clearPendingTimers(current);
      pendingCommands.delete(requestId);
      recordTimeoutReason("CANCELLED_INFLIGHT");
      const rec = commandRecords.get(requestId);
      const tNow = Date.now();
      if (rec && rec.state !== "EXECUTED" && rec.state !== "FAILED") {
        rec.state = "UNKNOWN";
        rec.timedOutAt = tNow;
        rec.errorCode = "CANCELLED_INFLIGHT";
        rec.timeoutReason = "CANCELLED_INFLIGHT";
        rec.error = `Solicitud cancelada después de enviar "${action}" (${commandId}); resultado pendiente.`;
      }
      recordBridgeEvent("cmd_cancelled_inflight", `${action} (${commandId})`);
      resolve({
        ok: false,
        commandId,
        commandStatus: "UNKNOWN",
        possiblyExecuted: true,
        shouldRetryAutomatically: false,
        ackLatencyMs: rec?.ackLatencyMs ?? null,
        executionLatencyMs: null,
        errorCode: "CANCELLED_INFLIGHT",
        error: `Estado UNKNOWN: la espera de "${action}" (${commandId}) fue cancelada tras el envío; la acción pudo haberse ejecutado.`,
      });
    };

    const cleanupAbort = options?.signal
      ? () => options.signal!.removeEventListener("abort", onAbort)
      : undefined;
    if (options?.signal) {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    pendingCommands.set(requestId, {
      requestId,
      commandId,
      clientId: client.clientId,
      action,
      resolve,
      ackTimeoutId,
      execTimeoutId: null,
      bgFastFailTimer,
      cleanupAbort,
      dispatchedAt: now,
      ackedAt: null,
      ackTimeoutMs,
      executionTimeoutMs,
      totalTimeoutMs,
    });

    try {
      const payload = JSON.stringify({
        requestId,
        commandId,
        action,
        params,
        ackTimeoutMs,
        executionTimeoutMs,
        totalTimeoutMs,
      });
      client.res.write(`event: command\ndata: ${payload}\n\n`);
    } catch (err) {
      const pending = pendingCommands.get(requestId);
      if (pending) clearPendingTimers(pending);
      else clearTimeout(ackTimeoutId);
      if (bgFastFailTimer) clearTimeout(bgFastFailTimer);
      cleanupAbort?.();
      pendingCommands.delete(requestId);
      totalCommandsFailed++;
      recordTimeoutReason("SSE_WRITE_FAILED");
      const errMsg = err instanceof Error ? err.message : "Failed to send command to game client";
      lifecycleRecord.state = "FAILED";
      lifecycleRecord.completedAt = Date.now();
      lifecycleRecord.errorCode = "SSE_WRITE_FAILED";
      lifecycleRecord.timeoutReason = "SSE_WRITE_FAILED";
      lifecycleRecord.error = errMsg;
      recordBridgeEvent("cmd_send_fail", `${action}: ${errMsg}`);
      resolve({
        ok: false,
        commandId,
        commandStatus: "FAILED",
        possiblyExecuted: false,
        shouldRetryAutomatically: false,
        errorCode: "SSE_WRITE_FAILED",
        error: errMsg,
      });
    }
  });

  if (dedupKey) {
    inflightJoinPromises.set(dedupKey, execPromise);
    execPromise.finally(() => {
      if (inflightJoinPromises.get(dedupKey) === execPromise) {
        inflightJoinPromises.delete(dedupKey);
      }
    });
  }

  return execPromise;
}
