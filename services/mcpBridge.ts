import crypto from "crypto";
import type { Response } from "express";
import { mcpSessionMemory } from "./mcpSessionMemory";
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

export type BridgeClientVisibility = "active" | "background_suspended" | "multiwindow_blur";

export interface McpGameBridgeResult {
  ok: boolean;
  data?: any;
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
  commandsDispatched: number;
  commandsAcked: number;
  commandsSuccessful: number;
  commandsFailed: number;
  commandsTimedOut: number;
  averageLatencyMs: number;
  recentEvents: BridgeEventEntry[];
  pendingCommandsCount: number;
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
  timeoutId: ReturnType<typeof setTimeout>;
  bgFastFailTimer: ReturnType<typeof setTimeout> | null;
  dispatchedAt: number;
  ackedAt: number | null;
}

const SSE_TICKET_TTL_MS = 30_000;
const MAX_PENDING_TICKETS = 32;
const MAX_BRIDGE_EVENTS = 40;
const MAX_COMPLETED_COMMAND_CACHE = 250;

let activeClient: ActiveGameClient | null = null;
const pendingCommands = new Map<string, PendingCommand>();
const pendingSseTickets = new Map<string, PendingSseTicket>();
const recentBridgeEvents: BridgeEventEntry[] = [];
const completedCommandResults = new Map<string, { at: number; ok: boolean }>();
const bridgeStartTime = Date.now();

let totalCommandsDispatched = 0;
let totalCommandsAcked = 0;
let totalCommandsSuccessful = 0;
let totalCommandsFailed = 0;
let totalCommandsTimedOut = 0;
let totalLatencySumMs = 0;
let lastCommandAt: number | null = null;
let lastSuccessfulCommandAt: number | null = null;

function rememberCompletedCommand(commandId: string, ok: boolean): void {
  completedCommandResults.set(commandId, { at: Date.now(), ok });
  while (completedCommandResults.size > MAX_COMPLETED_COMMAND_CACHE) {
    const oldest = completedCommandResults.keys().next().value;
    if (!oldest) break;
    completedCommandResults.delete(oldest);
  }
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
    clearTimeout(pending.timeoutId);
    if (pending.bgFastFailTimer) clearTimeout(pending.bgFastFailTimer);
    pendingCommands.delete(reqId);
    pending.resolve({ ok: false, errorCode: "BRIDGE_RESET", error: "Bridge reset for tests" });
  }
  pendingSseTickets.clear();
  completedCommandResults.clear();
  mcpSessionMemory.reset();
  if (!options.keepStats) {
    recentBridgeEvents.length = 0;
    totalCommandsDispatched = 0;
    totalCommandsAcked = 0;
    totalCommandsSuccessful = 0;
    totalCommandsFailed = 0;
    totalCommandsTimedOut = 0;
    totalLatencySumMs = 0;
    lastCommandAt = null;
    lastSuccessfulCommandAt = null;
  }
}

export function getBridgeTelemetry(): BridgeTelemetry & {
  paired: boolean;
  activeClients: number;
  worldId: string | null;
  protocol: string;
} {
  const connected = hasActiveBridgeClient();
  const uptimeSec = Math.floor((Date.now() - bridgeStartTime) / 1000);
  const totalCompleted = totalCommandsSuccessful + totalCommandsFailed;
  const averageLatencyMs = totalCompleted > 0 ? Math.round(totalLatencySumMs / totalCompleted) : 0;
  const world = connected && activeClient ? activeClient.worldMeta : null;

  return {
    uptimeSec,
    connected,
    paired: connected,
    activeClients: connected ? 1 : 0,
    clientId: connected && activeClient ? activeClient.clientId : null,
    clientVisibility: connected && activeClient ? activeClient.clientVisibility : "disconnected",
    connectedAt: connected && activeClient ? activeClient.connectedAt : null,
    commandsDispatched: totalCommandsDispatched,
    commandsAcked: totalCommandsAcked,
    commandsSuccessful: totalCommandsSuccessful,
    commandsFailed: totalCommandsFailed,
    commandsTimedOut: totalCommandsTimedOut,
    averageLatencyMs,
    recentEvents: recentBridgeEvents.slice(0, 25),
    pendingCommandsCount: pendingCommands.size,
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
  for (const [reqId, pending] of pendingCommands.entries()) {
    if (pending.clientId === clientId) {
      clearTimeout(pending.timeoutId);
      if (pending.bgFastFailTimer) clearTimeout(pending.bgFastFailTimer);
      pendingCommands.delete(reqId);
      pending.resolve({ ok: false, errorCode, error: reason });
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

  const keepAliveTimer = setInterval(() => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(`: keep-alive\n\n`);
      res.write(`event: heartbeat\ndata: ${JSON.stringify({ timestamp: Date.now(), pendingCount: pendingCommands.size })}\n\n`);
    } catch {}
  }, 15000);

  activeClient = {
    clientId: cleanId,
    bridgeToken: authContext.bridgeToken,
    resumeToken: authContext.resumeToken,
    gameSessionId: authContext.gameSessionId,
    ...(authContext.deviceGrantId ? { deviceGrantId: authContext.deviceGrantId } : {}),
    res,
    keepAliveTimer,
    connectedAt: Date.now(),
    lastAckAt: null,
    clientVisibility: initialVis,
    worldMeta: cleanWorld,
  };

  recordBridgeEvent("sse_connected", `Client ${cleanId.slice(0, 14)} connected (${cleanWorld.worldName || "world"})`);

  try {
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId: cleanId })}\n\n`);
  } catch {}

  return () => {
    clearInterval(keepAliveTimer);
    if (activeClient && activeClient.res === res) {
      activeClient = null;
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

function recordMemoryFromBridgeResult(action: McpGameCommandAction, result: McpGameBridgeResult) {
  const data = result.data;
  if (result.ok && data && typeof data === "object") {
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
): { accepted: boolean; duplicate?: boolean; reason?: "unauthorized" | "not_found" } {
  if (!activeClient || activeClient.clientId !== clientId) {
    return { accepted: false, reason: "unauthorized" };
  }
  if (!bridgeToken || !timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) {
    return { accepted: false, reason: "unauthorized" };
  }

  const pending = pendingCommands.get(commandOrRequestId);
  if (!pending) {
    if (completedCommandResults.has(commandOrRequestId)) {
      return { accepted: true, duplicate: true };
    }
    return { accepted: false, reason: "not_found" };
  }
  if (pending.clientId !== clientId) return { accepted: false, reason: "unauthorized" };

  if (pending.ackedAt !== null) {
    return { accepted: true, duplicate: true };
  }

  const now = Date.now();
  pending.ackedAt = now;
  activeClient.lastAckAt = now;
  if (activeClient.clientVisibility === "background_suspended") {
    activeClient.clientVisibility = "active";
    activeClient.worldMeta.clientVisibility = "active";
  }
  if (pending.bgFastFailTimer) {
    clearTimeout(pending.bgFastFailTimer);
    pending.bgFastFailTimer = null;
  }
  totalCommandsAcked++;
  recordBridgeEvent("cmd_ack", `${pending.action} (${now - pending.dispatchedAt}ms)`);
  return { accepted: true };
}

export function submitGameBridgeResult(
  requestId: string,
  clientId: string,
  bridgeToken: string,
  result: McpGameBridgeResult
): { accepted: boolean; duplicate?: boolean; reason?: "unauthorized" | "not_found" } {
  if (!activeClient || activeClient.clientId !== clientId) {
    return { accepted: false, reason: "unauthorized" };
  }
  if (!bridgeToken || !timingSafeEqualStrings(bridgeToken, activeClient.bridgeToken)) {
    return { accepted: false, reason: "unauthorized" };
  }

  const pending = pendingCommands.get(requestId);
  if (!pending) {
    if (completedCommandResults.has(requestId)) {
      return { accepted: true, duplicate: true };
    }
    return { accepted: false, reason: "not_found" };
  }
  if (pending.clientId !== clientId) return { accepted: false, reason: "unauthorized" };

  clearTimeout(pending.timeoutId);
  if (pending.bgFastFailTimer) clearTimeout(pending.bgFastFailTimer);
  pendingCommands.delete(requestId);
  rememberCompletedCommand(requestId, Boolean(result.ok));

  const latency = Date.now() - (pending.dispatchedAt || Date.now());
  totalLatencySumMs += latency;
  if (result.ok) {
    totalCommandsSuccessful++;
    lastSuccessfulCommandAt = Date.now();
    recordBridgeEvent("cmd_ok", `${pending.action} (${latency}ms)`);
  } else {
    totalCommandsFailed++;
    recordBridgeEvent("cmd_err", `${pending.action}: ${result.error || "failed"}`);
  }
  recordMemoryFromBridgeResult(pending.action, result);
  pending.resolve(result);
  return { accepted: true };
}

export function dispatchGameCommand(
  action: McpGameCommandAction,
  params: Record<string, any> = {},
  timeoutMs = 6000
): Promise<McpGameBridgeResult> {
  if (!activeClient || activeClient.res.writableEnded || activeClient.res.destroyed) {
    return Promise.resolve({
      ok: false,
      errorCode: "NO_ACTIVE_CLIENT",
      error: "No active game session connected. Open the game and enter a world first.",
    });
  }

  const client = activeClient;
  const requestId = crypto.randomUUID();
  const commandId = requestId;
  const safeTimeout = Math.max(1000, Math.min(25000, timeoutMs));
  lastCommandAt = Date.now();
  totalCommandsDispatched++;
  recordBridgeEvent("cmd_dispatch", action);

  return new Promise((resolve) => {
    const timeoutId = setTimeout(() => {
      const current = pendingCommands.get(requestId);
      if (!current) return;
      if (current.bgFastFailTimer) clearTimeout(current.bgFastFailTimer);
      pendingCommands.delete(requestId);
      totalCommandsTimedOut++;
      const acked = current.ackedAt !== null;
      const errorCode = acked ? "EXECUTION_TIMEOUT" : "ACK_TIMEOUT";
      recordBridgeEvent("cmd_timeout", `${action} (${safeTimeout}ms, ${errorCode})`);
      const timeoutRes: McpGameBridgeResult = {
        ok: false,
        errorCode,
        error: acked
          ? `Timed out waiting for game engine result for "${action}" after acknowledgment (${safeTimeout}ms)`
          : `Timed out waiting for INFDEV client acknowledgment for "${action}" (${safeTimeout}ms) — app may be paused in background`,
      };
      mcpSessionMemory.recordAction(action, false, timeoutRes.error!);
      resolve(timeoutRes);
    }, safeTimeout);

    let bgFastFailTimer: ReturnType<typeof setTimeout> | null = null;
    if (client.clientVisibility === "background_suspended" && safeTimeout > 1300) {
      bgFastFailTimer = setTimeout(() => {
        const current = pendingCommands.get(requestId);
        if (!current || current.ackedAt !== null) return;
        clearTimeout(current.timeoutId);
        pendingCommands.delete(requestId);
        totalCommandsTimedOut++;
        recordBridgeEvent("cmd_bg_suspended", `${action} (fast-fail 1200ms)`);
        const bgRes: McpGameBridgeResult = {
          ok: false,
          errorCode: "CLIENT_BACKGROUND_SUSPENDED",
          error: `INFDEV está suspendido en segundo plano por Android mientras cambias a otra app (comando "${action}"). Vuelve a abrir INFDEV o usa pantalla dividida.`,
        };
        mcpSessionMemory.recordAction(action, false, bgRes.error!);
        resolve(bgRes);
      }, 1200);
    }

    pendingCommands.set(requestId, {
      requestId,
      commandId,
      clientId: client.clientId,
      action,
      resolve,
      timeoutId,
      bgFastFailTimer,
      dispatchedAt: Date.now(),
      ackedAt: null,
    });

    try {
      const payload = JSON.stringify({ requestId, commandId, action, params });
      client.res.write(`event: command\ndata: ${payload}\n\n`);
    } catch (err) {
      clearTimeout(timeoutId);
      if (bgFastFailTimer) clearTimeout(bgFastFailTimer);
      pendingCommands.delete(requestId);
      totalCommandsFailed++;
      recordBridgeEvent("cmd_send_fail", `${action}: ${err instanceof Error ? err.message : "send failed"}`);
      resolve({
        ok: false,
        errorCode: "SSE_WRITE_FAILED",
        error: err instanceof Error ? err.message : "Failed to send command to game client",
      });
    }
  });
}
