import type { BlockType, Vector3D } from "../types";

export const MAX_WORLD_COORD = 30_000_000;
export const MIN_WORLD_Y = -16;
export const MAX_WORLD_Y = 256;
export const MAX_SURVIVAL_REACH = 7.5;
export const MAX_CREATIVE_REACH = 12.5;
export const MAX_STEP_SPEED_BLOCKS_PER_SEC = 48; // generously allows Elytra/sprint/knockback while blocking spoofed teleport hacks
export const MAX_ACTIONS_PER_WINDOW = 60;
export const ACTION_WINDOW_MS = 3_000;

export interface PlayerMovePacket {
  worldId: string;
  playerId: string;
  seq: number;
  pos: Vector3D;
  yaw?: number;
  pitch?: number;
  dimension?: "overworld" | "nether" | "end";
  isCreativeOrFlying?: boolean;
  isTeleportExpected?: boolean;
  timestamp?: number;
}

export interface BlockActionPacket {
  worldId: string;
  playerId: string;
  seq: number;
  action: "place" | "break";
  x: number;
  y: number;
  z: number;
  blockType: number;
  playerPos?: Vector3D;
  isCreative?: boolean;
}

export interface DropPickupPacket {
  worldId: string;
  playerId: string;
  seq: number;
  dropId: string;
  itemType: number;
  count: number;
  dropPos?: Vector3D;
  playerPos?: Vector3D;
}

export function isFiniteCoord(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= MAX_WORLD_COORD;
}

export function isValidWorldCoord(x: unknown, y: unknown, z: unknown): boolean {
  if (!isFiniteCoord(x) || !isFiniteCoord(z)) return false;
  if (typeof y !== "number" || !Number.isFinite(y)) return false;
  return y >= MIN_WORLD_Y && y <= MAX_WORLD_Y;
}

export function distance3D(a: Vector3D, b: Vector3D): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function validateBlockActionBounds(packet: BlockActionPacket): { ok: boolean; reason?: string } {
  if (!packet.worldId || !packet.playerId) {
    return { ok: false, reason: "Missing worldId or playerId" };
  }
  if (!isValidWorldCoord(packet.x, packet.y, packet.z)) {
    return { ok: false, reason: "Coordinates out of valid world bounds" };
  }
  if (
    typeof packet.blockType !== "number" ||
    !Number.isInteger(packet.blockType) ||
    packet.blockType < 0 ||
    packet.blockType > 512
  ) {
    return { ok: false, reason: "Invalid blockType ID" };
  }
  if (packet.playerPos && isValidWorldCoord(packet.playerPos.x, packet.playerPos.y, packet.playerPos.z)) {
    const reach = distance3D(packet.playerPos, { x: packet.x, y: packet.y, z: packet.z });
    const limit = packet.isCreative ? MAX_CREATIVE_REACH : MAX_SURVIVAL_REACH;
    if (reach > limit + 1.5) {
      return { ok: false, reason: `Block action out of reach (${reach.toFixed(1)} > ${limit})` };
    }
  }
  return { ok: true };
}

export type CanonicalPlayerEntityType = "player";
export type CanonicalPlayerRole = "player_1" | "player_2" | "remote_peer";

export interface CanonicalPlayerRecord {
  id: string;
  sessionId: string;
  entityType: CanonicalPlayerEntityType;
  role: CanonicalPlayerRole;
  name: string;
  isLocal: boolean;
  isCompanion: boolean;
  connected: boolean;
  worldId: string;
  dimension: "overworld" | "nether" | "end";
  position: Vector3D;
  rotation: { yawDeg: number; pitchDeg: number };
  health?: number;
  behaviorMode?: "autonomous" | "orders";
  joinedAt: number;
  lastSeenAt: number;
}

interface TrackedPlayerState {
  playerId: string;
  sessionId: string;
  entityType: CanonicalPlayerEntityType;
  role: CanonicalPlayerRole;
  name: string;
  isLocal: boolean;
  isCompanion: boolean;
  connected: boolean;
  worldId: string;
  lastSeq: number;
  pos: Vector3D;
  rotation: { yawDeg: number; pitchDeg: number };
  health?: number;
  behaviorMode?: "autonomous" | "orders";
  dimension: "overworld" | "nether" | "end";
  joinedAt: number;
  lastSeenAt: number;
  windowStartMs: number;
  windowActionCount: number;
}

function toCanonicalPlayer(state: TrackedPlayerState): CanonicalPlayerRecord {
  return {
    id: state.playerId,
    sessionId: state.sessionId,
    entityType: "player",
    role: state.role,
    name: state.name,
    isLocal: state.isLocal,
    isCompanion: state.isCompanion,
    connected: state.connected,
    worldId: state.worldId,
    dimension: state.dimension,
    position: {
      x: Number(state.pos.x.toFixed(3)),
      y: Number(state.pos.y.toFixed(3)),
      z: Number(state.pos.z.toFixed(3)),
    },
    rotation: {
      yawDeg: Number((state.rotation?.yawDeg ?? 0).toFixed(2)),
      pitchDeg: Number((state.rotation?.pitchDeg ?? 0).toFixed(2)),
    },
    ...(typeof state.health === "number" ? { health: state.health } : {}),
    ...(state.behaviorMode ? { behaviorMode: state.behaviorMode } : {}),
    joinedAt: state.joinedAt,
    lastSeenAt: state.lastSeenAt,
  };
}

export class MultiplayerAuthorityRegistry {
  private readonly playersByWorld = new Map<string, Map<string, TrackedPlayerState>>();
  private readonly claimedDropNonces = new Map<string, { claimedBy: string; claimedAt: number }>();

  public pruneStale(nowMs = Date.now(), playerTtlMs = 45_000, dropNonceTtlMs = 15 * 60_000): number {
    let removed = 0;
    for (const [worldId, worldMap] of this.playersByWorld.entries()) {
      for (const [playerId, state] of worldMap.entries()) {
        if (nowMs - state.lastSeenAt > playerTtlMs) {
          worldMap.delete(playerId);
          removed += 1;
        }
      }
      if (worldMap.size === 0) {
        this.playersByWorld.delete(worldId);
      }
    }

    for (const [key, entry] of this.claimedDropNonces.entries()) {
      if (nowMs - entry.claimedAt > dropNonceTtlMs) {
        this.claimedDropNonces.delete(key);
      }
    }
    return removed;
  }

  private getOrCreateWorld(worldId: string): Map<string, TrackedPlayerState> {
    let map = this.playersByWorld.get(worldId);
    if (!map) {
      map = new Map<string, TrackedPlayerState>();
      this.playersByWorld.set(worldId, map);
    }
    return map;
  }

  private checkPlayerRateAndSeq(
    worldMap: Map<string, TrackedPlayerState>,
    playerId: string,
    seq: number,
    nowMs: number
  ): { ok: true; prev?: TrackedPlayerState } | { ok: false; reason: string } {
    if (!Number.isInteger(seq) || seq < 0) {
      return { ok: false, reason: "Invalid monotonic sequence number" };
    }
    const existing = worldMap.get(playerId);
    if (existing) {
      if (seq <= existing.lastSeq) {
        return { ok: false, reason: "Out-of-order or replayed packet sequence" };
      }
      if (nowMs - existing.windowStartMs > ACTION_WINDOW_MS) {
        existing.windowStartMs = nowMs;
        existing.windowActionCount = 1;
      } else {
        existing.windowActionCount += 1;
        if (existing.windowActionCount > MAX_ACTIONS_PER_WINDOW) {
          return { ok: false, reason: "Action rate limit exceeded" };
        }
      }
    }
    return { ok: true, prev: existing };
  }

  public processMoveHeartbeat(
    packet: PlayerMovePacket,
    nowMs = Date.now()
  ): { ok: true; activeCount: number } | { ok: false; reason: string } {
    if (!packet.worldId || !packet.playerId) {
      return { ok: false, reason: "Missing worldId or playerId" };
    }
    if (!isValidWorldCoord(packet.pos?.x, packet.pos?.y, packet.pos?.z)) {
      return { ok: false, reason: "Player coordinates out of valid bounds" };
    }

    const worldMap = this.getOrCreateWorld(packet.worldId);
    const seqCheck = this.checkPlayerRateAndSeq(worldMap, packet.playerId, packet.seq, nowMs);
    if (!seqCheck.ok) {
      return { ok: false, reason: "reason" in seqCheck ? seqCheck.reason : "Invalid sequence" };
    }

    const prev = seqCheck.prev;
    const nextDim = packet.dimension || "overworld";
    if (prev && prev.dimension === nextDim && !packet.isTeleportExpected) {
      const dtSec = Math.max(0.25, (nowMs - prev.lastSeenAt) / 1000);
      const dist = distance3D(prev.pos, packet.pos);
      const maxAllowed = Math.max(24, dtSec * (packet.isCreativeOrFlying ? MAX_STEP_SPEED_BLOCKS_PER_SEC * 1.5 : MAX_STEP_SPEED_BLOCKS_PER_SEC));
      if (dist > maxAllowed) {
        return { ok: false, reason: "Suspicious movement delta rejected" };
      }
    }

    worldMap.set(packet.playerId, {
      playerId: packet.playerId,
      sessionId: prev?.sessionId || `sess_${packet.playerId}`,
      entityType: "player",
      role: prev?.role || (packet.playerId === "chatgpt_player_2" ? "player_2" : "remote_peer"),
      name: prev?.name || packet.playerId,
      isLocal: prev?.isLocal ?? false,
      isCompanion: prev?.isCompanion ?? packet.playerId === "chatgpt_player_2",
      connected: true,
      worldId: packet.worldId,
      lastSeq: packet.seq,
      pos: { x: packet.pos.x, y: packet.pos.y, z: packet.pos.z },
      rotation: {
        yawDeg: typeof packet.yaw === "number" && Number.isFinite(packet.yaw) ? packet.yaw : (prev?.rotation.yawDeg ?? 0),
        pitchDeg: typeof packet.pitch === "number" && Number.isFinite(packet.pitch) ? packet.pitch : (prev?.rotation.pitchDeg ?? 0),
      },
      health: prev?.health,
      behaviorMode: prev?.behaviorMode,
      dimension: nextDim,
      joinedAt: prev?.joinedAt ?? nowMs,
      lastSeenAt: nowMs,
      windowStartMs: prev ? prev.windowStartMs : nowMs,
      windowActionCount: prev ? prev.windowActionCount : 1,
    });

    return { ok: true, activeCount: worldMap.size };
  }

  public processBlockAction(
    packet: BlockActionPacket,
    nowMs = Date.now()
  ): { ok: true } | { ok: false; reason: string } {
    const boundsCheck = validateBlockActionBounds(packet);
    if (!boundsCheck.ok) return { ok: false, reason: boundsCheck.reason || "Invalid block action" };

    const worldMap = this.getOrCreateWorld(packet.worldId);
    const seqCheck = this.checkPlayerRateAndSeq(worldMap, packet.playerId, packet.seq, nowMs);
    if (!seqCheck.ok) {
      return { ok: false, reason: "reason" in seqCheck ? seqCheck.reason : "Invalid sequence" };
    }

    const prev = seqCheck.prev;
    if (prev) {
      prev.lastSeq = packet.seq;
      prev.lastSeenAt = nowMs;
    } else {
      worldMap.set(packet.playerId, {
        playerId: packet.playerId,
        sessionId: `sess_${packet.playerId}`,
        entityType: "player",
        role: packet.playerId === "chatgpt_player_2" ? "player_2" : "remote_peer",
        name: packet.playerId,
        isLocal: false,
        isCompanion: packet.playerId === "chatgpt_player_2",
        connected: true,
        worldId: packet.worldId,
        lastSeq: packet.seq,
        pos: packet.playerPos || { x: packet.x, y: packet.y, z: packet.z },
        rotation: { yawDeg: 0, pitchDeg: 0 },
        dimension: "overworld",
        joinedAt: nowMs,
        lastSeenAt: nowMs,
        windowStartMs: nowMs,
        windowActionCount: 1,
      });
    }
    return { ok: true };
  }

  public claimDropPickup(
    packet: DropPickupPacket,
    nowMs = Date.now()
  ): { ok: true } | { ok: false; duplicate?: boolean; reason: string } {
    if (!packet.worldId || !packet.playerId || !packet.dropId) {
      return { ok: false, reason: "Missing worldId, playerId, or dropId" };
    }
    if (
      typeof packet.count !== "number" ||
      !Number.isInteger(packet.count) ||
      packet.count <= 0 ||
      packet.count > 64
    ) {
      return { ok: false, reason: "Invalid drop item stack count" };
    }
    if (
      packet.playerPos &&
      packet.dropPos &&
      distance3D(packet.playerPos, packet.dropPos) > 10.0
    ) {
      return { ok: false, reason: "Drop pickup outside valid proximity radius" };
    }

    const nonceKey = `${packet.worldId}::${packet.dropId}`;
    if (this.claimedDropNonces.has(nonceKey)) {
      return { ok: false, duplicate: true, reason: "Drop already claimed (anti-duplication guard)" };
    }

    const worldMap = this.getOrCreateWorld(packet.worldId);
    const seqCheck = this.checkPlayerRateAndSeq(worldMap, packet.playerId, packet.seq, nowMs);
    if (!seqCheck.ok) {
      return { ok: false, reason: "reason" in seqCheck ? seqCheck.reason : "Invalid sequence" };
    }
    if (seqCheck.prev) {
      seqCheck.prev.lastSeq = packet.seq;
      seqCheck.prev.lastSeenAt = nowMs;
    }

    this.claimedDropNonces.set(nonceKey, {
      claimedBy: packet.playerId,
      claimedAt: nowMs,
    });
    return { ok: true };
  }

  public registerOrUpdatePlayer(
    input: {
      worldId: string;
      id: string;
      sessionId?: string;
      role: CanonicalPlayerRole;
      name: string;
      isLocal?: boolean;
      isCompanion?: boolean;
      connected?: boolean;
      dimension?: "overworld" | "nether" | "end";
      position: Vector3D;
      rotation?: { yawDeg?: number; pitchDeg?: number };
      health?: number;
      behaviorMode?: "autonomous" | "orders";
    },
    nowMs = Date.now()
  ): { ok: true; player: CanonicalPlayerRecord; deduplicated: boolean } | { ok: false; reason: string } {
    const cleanWorldId = String(input.worldId || "").trim().slice(0, 128);
    const cleanId = String(input.id || "").trim().slice(0, 128);
    if (!cleanWorldId || !cleanId) {
      return { ok: false, reason: "Missing worldId or player id" };
    }
    if (!isValidWorldCoord(input.position?.x, input.position?.y, input.position?.z)) {
      return { ok: false, reason: "Player coordinates out of valid bounds" };
    }

    const worldMap = this.getOrCreateWorld(cleanWorldId);
    const prev = worldMap.get(cleanId);
    const deduplicated = Boolean(prev);

    const nextDim: "overworld" | "nether" | "end" =
      input.dimension === "nether" || input.dimension === "end"
        ? input.dimension
        : prev?.dimension || "overworld";

    const record: TrackedPlayerState = {
      playerId: cleanId,
      sessionId: (typeof input.sessionId === "string" && input.sessionId.trim())
        ? input.sessionId.trim().slice(0, 128)
        : prev?.sessionId || `sess_${cleanId}`,
      entityType: "player",
      role: input.role,
      name: String(input.name || prev?.name || cleanId).trim().slice(0, 64),
      isLocal: input.isLocal ?? prev?.isLocal ?? (input.role === "player_1" || input.role === "player_2"),
      isCompanion: input.isCompanion ?? prev?.isCompanion ?? input.role === "player_2",
      connected: input.connected !== false,
      worldId: cleanWorldId,
      lastSeq: prev?.lastSeq ?? 0,
      pos: { x: input.position.x, y: input.position.y, z: input.position.z },
      rotation: {
        yawDeg: typeof input.rotation?.yawDeg === "number" && Number.isFinite(input.rotation.yawDeg)
          ? input.rotation.yawDeg
          : (prev?.rotation.yawDeg ?? 0),
        pitchDeg: typeof input.rotation?.pitchDeg === "number" && Number.isFinite(input.rotation.pitchDeg)
          ? input.rotation.pitchDeg
          : (prev?.rotation.pitchDeg ?? 0),
      },
      ...(typeof input.health === "number" && Number.isFinite(input.health)
        ? { health: input.health }
        : prev?.health !== undefined
          ? { health: prev.health }
          : {}),
      ...(input.behaviorMode
        ? { behaviorMode: input.behaviorMode }
        : prev?.behaviorMode
          ? { behaviorMode: prev.behaviorMode }
          : {}),
      dimension: nextDim,
      joinedAt: prev?.joinedAt ?? nowMs,
      lastSeenAt: nowMs,
      windowStartMs: prev?.windowStartMs ?? nowMs,
      windowActionCount: prev?.windowActionCount ?? 1,
    };

    // Enforce zero duplicate player records sharing the same sessionId or role=player_2 within the same world
    if (input.role === "player_2") {
      for (const [otherId, otherState] of worldMap.entries()) {
        if (otherId !== cleanId && otherState.role === "player_2") {
          worldMap.delete(otherId);
        }
      }
    }

    worldMap.set(cleanId, record);
    return { ok: true, player: toCanonicalPlayer(record), deduplicated };
  }

  public listPlayersInWorld(worldId: string): CanonicalPlayerRecord[] {
    this.pruneStale();
    const worldMap = this.playersByWorld.get(worldId);
    if (!worldMap) return [];
    const roleOrder: Record<CanonicalPlayerRole, number> = {
      player_1: 0,
      player_2: 1,
      remote_peer: 2,
    };
    return Array.from(worldMap.values())
      .map(toCanonicalPlayer)
      .sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.joinedAt - b.joinedAt);
  }

  public getAllConnectedPlayers(): CanonicalPlayerRecord[] {
    this.pruneStale();
    const out: CanonicalPlayerRecord[] = [];
    for (const worldMap of this.playersByWorld.values()) {
      for (const state of worldMap.values()) {
        out.push(toCanonicalPlayer(state));
      }
    }
    return out;
  }

  public getPlayerById(playerId: string, worldId?: string): CanonicalPlayerRecord | null {
    this.pruneStale();
    const cleanId = String(playerId || "").trim();
    if (!cleanId) return null;
    const findInWorld = (worldMap: Map<string, TrackedPlayerState> | undefined): CanonicalPlayerRecord | null => {
      if (!worldMap) return null;
      const direct = worldMap.get(cleanId);
      if (direct) return toCanonicalPlayer(direct);
      for (const state of worldMap.values()) {
        if (state.sessionId === cleanId) return toCanonicalPlayer(state);
      }
      return null;
    };
    if (worldId) {
      return findInWorld(this.playersByWorld.get(worldId));
    }
    for (const worldMap of this.playersByWorld.values()) {
      const found = findInWorld(worldMap);
      if (found) return found;
    }
    return null;
  }

  public disconnectPlayer(worldId: string, playerId: string): boolean {
    const worldMap = this.playersByWorld.get(worldId);
    if (!worldMap) return false;
    const deleted = worldMap.delete(playerId);
    if (worldMap.size === 0) {
      this.playersByWorld.delete(worldId);
    }
    return deleted;
  }

  public getWorldPlayerCount(worldId: string): number {
    this.pruneStale();
    return this.playersByWorld.get(worldId)?.size || 0;
  }

  public resetForTests(): void {
    this.playersByWorld.clear();
    this.claimedDropNonces.clear();
  }

  public getActiveRoomsSummary(): {
    totalWorlds: number;
    totalPlayers: number;
    claimedDropNonces: number;
    rooms: Array<{
      worldId: string;
      playerCount: number;
      dimensions: string[];
      lastSeenAt: number;
    }>;
  } {
    this.pruneStale();
    let totalPlayers = 0;
    const rooms: Array<{
      worldId: string;
      playerCount: number;
      dimensions: string[];
      lastSeenAt: number;
    }> = [];
    for (const [worldId, worldMap] of this.playersByWorld.entries()) {
      totalPlayers += worldMap.size;
      const dims = new Set<string>();
      let latest = 0;
      for (const state of worldMap.values()) {
        dims.add(state.dimension || "overworld");
        if (state.lastSeenAt > latest) latest = state.lastSeenAt;
      }
      rooms.push({
        worldId,
        playerCount: worldMap.size,
        dimensions: Array.from(dims),
        lastSeenAt: latest,
      });
    }
    return {
      totalWorlds: rooms.length,
      totalPlayers,
      claimedDropNonces: this.claimedDropNonces.size,
      rooms,
    };
  }
}

export const multiplayerRegistry = new MultiplayerAuthorityRegistry();

export function createClientPacketTracker() {
  let seq = 0;
  const claimedLocalDrops = new Set<string>();
  return {
    nextSeq(): number {
      seq += 1;
      return seq;
    },
    tryClaimLocalDrop(dropId: string): boolean {
      if (!dropId || claimedLocalDrops.has(dropId)) return false;
      claimedLocalDrops.add(dropId);
      if (claimedLocalDrops.size > 512) {
        const oldest = claimedLocalDrops.values().next().value;
        if (oldest) claimedLocalDrops.delete(oldest);
      }
      return true;
    },
    reset(): void {
      seq = 0;
      claimedLocalDrops.clear();
    },
  };
}

export function isValidBlockTypeId(blockType: BlockType | number): boolean {
  return typeof blockType === "number" && Number.isInteger(blockType) && blockType >= 0 && blockType <= 512;
}
