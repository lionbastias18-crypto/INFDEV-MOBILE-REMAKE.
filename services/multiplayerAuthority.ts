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

interface TrackedPlayerState {
  playerId: string;
  worldId: string;
  lastSeq: number;
  pos: Vector3D;
  dimension: "overworld" | "nether" | "end";
  lastSeenAt: number;
  windowStartMs: number;
  windowActionCount: number;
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
      worldId: packet.worldId,
      lastSeq: packet.seq,
      pos: { x: packet.pos.x, y: packet.pos.y, z: packet.pos.z },
      dimension: nextDim,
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
        worldId: packet.worldId,
        lastSeq: packet.seq,
        pos: packet.playerPos || { x: packet.x, y: packet.y, z: packet.z },
        dimension: "overworld",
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
