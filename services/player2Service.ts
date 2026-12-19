import { BLOCK_NAMES, isFoodItem } from "../constants";
import {
  BlockType,
  CharacterSkinId,
  CustomCharacterConfig,
  Player2AppearanceConfig,
  Player2BehaviorMode,
  Player2MemoryEntry,
  Player2PersistedSnapshot,
  Vector3D,
} from "../types";

export type Player2CommandType =
  | {
      type: "move";
      mode: "direction" | "coordinates";
      direction?: "forward" | "backward" | "left" | "right" | "stop";
      target?: Vector3D;
      distanceBlocks?: number;
      speed: number;
      jump?: boolean;
      requestedAt: number;
    }
  | {
      type: "follow";
      distance: number;
      sprint: boolean;
      requestedAt: number;
    };

export const CANONICAL_PLAYER_2_ID = "chatgpt_player_2";

export interface Player2RuntimeSnapshot {
  id: string;
  playerId: string;
  sessionId: string;
  entityType: "player";
  role: "player_2";
  isLocal: true;
  isCompanion: true;
  connected: boolean;
  joined: boolean;
  worldId: string | null;
  worldName: string | null;
  dimension: "overworld" | "nether" | "end";
  behaviorMode: Player2BehaviorMode;
  position: Vector3D;
  rotation: { yawDeg: number; pitchDeg: number };
  velocity: Vector3D;
  isGrounded: boolean;
  isMoving: boolean;
  isFollowingPlayer1: boolean;
  followDistance: number;
  health: number;
  maxHealth: number;
  food: number;
  isAlive: boolean;
  appearance: Player2AppearanceConfig;
  heldItem: { id: number; name: string; count: number };
  inventory: Array<{ id: number; name: string; count: number; selected: boolean }>;
  activeOrder: string | null;
  memoryCount: number;
  joinedAt: number | null;
  lastUpdatedAt: number;
  lastActionAt: number | null;
  renderMounted: boolean;
  renderTicks: number;
  lastRenderTickAt: number | null;
  lastSyncedAt: number | null;
  spawnVerified: boolean;
  entityVisible: boolean;
  presenceState: "present" | "spawning" | "desynced" | "absent";
}

export interface Player2WorldBindingResult {
  ok: boolean;
  error?: string;
  action?: string;
  data?: any;
}

const DEFAULT_APPEARANCE: Player2AppearanceConfig = {
  name: "ChatGPT",
  skinId: "cyber",
  accentColor: "#10b981",
};

const DEFAULT_STARTER_INVENTORY: Record<number, number> = {
  [BlockType.WOOD]: 16,
  [BlockType.COBBLESTONE]: 16,
  [BlockType.TORCH]: 8,
  [BlockType.BREAD]: 4,
  [BlockType.IRON_PICKAXE]: 1,
};

const MAX_MEMORY_ENTRIES = 100;
const WORLD_P2_STORAGE_PREFIX = "infdev_p2_world_snapshot_v1:";
const P2_SESSION_STORAGE_KEY = "infdev_p2_persistent_session_id_v1";

function createOrLoadPlayer2SessionId(): string {
  if (typeof window !== "undefined") {
    try {
      const existing = window.localStorage?.getItem(P2_SESSION_STORAGE_KEY)?.trim();
      if (existing && existing.length >= 8 && existing.length <= 128) {
        return existing;
      }
      const next = `p2sess_${typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`}`;
      window.localStorage?.setItem(P2_SESSION_STORAGE_KEY, next);
      return next;
    } catch {}
  }
  const fallbackRand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `p2sess_${fallbackRand}`;
}

export class Player2Service {
  private readonly playerId = CANONICAL_PLAYER_2_ID;
  private sessionId = createOrLoadPlayer2SessionId();
  private joined = false;
  private worldId: string | null = null;
  private worldName: string | null = null;
  private dimension: "overworld" | "nether" | "end" = "overworld";
  private behaviorMode: Player2BehaviorMode = "autonomous";
  private position: Vector3D = { x: 2.5, y: 80, z: 2.5 };
  private yawDeg = 0;
  private pitchDeg = 0;
  private velocity: Vector3D = { x: 0, y: 0, z: 0 };
  private isGrounded = true;
  private isMoving = false;
  private isFollowingPlayer1 = false;
  private followDistance = 3.0;
  private followSprint = false;
  private health = 20;
  private maxHealth = 20;
  private food = 20;
  private appearance: Player2AppearanceConfig = { ...DEFAULT_APPEARANCE };
  private inventory: Record<number, number> = { ...DEFAULT_STARTER_INVENTORY };
  private selectedItemId: BlockType = BlockType.WOOD;
  private activeOrder: Player2CommandType | null = null;
  private activeOrderLabel: string | null = null;
  private memory: Player2MemoryEntry[] = [];
  private joinedAt: number | null = null;
  private lastUpdatedAt = Date.now();
  private lastActionAt: number | null = null;
  private attackSwingSeq = 0;
  private teleportSeq = 0;
  private lookSeq = 0;
  private jumpSeq = 0;
  private renderMounted = false;
  private renderTicks = 0;
  private lastRenderTickAt: number | null = null;
  private lastSyncedAt: number | null = null;
  private spawnVerified = false;
  private listeners = new Set<(snap: Player2RuntimeSnapshot) => void>();
  private renderTickWaiters = new Set<() => void>();

  public subscribe(listener: (snap: Player2RuntimeSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {}
    }
  }

  private pushMemory(
    type: Player2MemoryEntry["type"],
    summary: string,
    ok: boolean,
    pos?: Vector3D
  ): void {
    const entry: Player2MemoryEntry = {
      id: `p2m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      type,
      summary: String(summary || "").slice(0, 220),
      ok,
      ...(pos
        ? {
            position: {
              x: Number(pos.x.toFixed(2)),
              y: Number(pos.y.toFixed(2)),
              z: Number(pos.z.toFixed(2)),
            },
          }
        : {}),
    };
    this.memory.push(entry);
    if (this.memory.length > MAX_MEMORY_ENTRIES) {
      this.memory.splice(0, this.memory.length - MAX_MEMORY_ENTRIES);
    }
  }

  public recordMemory(
    type: Player2MemoryEntry["type"],
    summary: string,
    ok = true,
    pos?: Vector3D
  ): void {
    this.pushMemory(type, summary, ok, pos || this.position);
    this.lastUpdatedAt = Date.now();
    this.emit();
  }

  public getAttackSwingSeq(): number {
    return this.attackSwingSeq;
  }

  public getSyncSeqs(): { teleportSeq: number; lookSeq: number; jumpSeq: number } {
    return {
      teleportSeq: this.teleportSeq,
      lookSeq: this.lookSeq,
      jumpSeq: this.jumpSeq,
    };
  }

  public markRenderMounted(mounted: boolean): void {
    this.renderMounted = mounted;
    if (!mounted) {
      this.renderTicks = 0;
      this.spawnVerified = false;
    }
  }

  public markRenderTick(): void {
    this.renderTicks += 1;
    this.lastRenderTickAt = Date.now();
    const verifiedNow = Boolean(this.joined && this.renderMounted);
    if (verifiedNow && !this.spawnVerified) {
      this.spawnVerified = true;
      this.emit();
    } else {
      this.spawnVerified = verifiedNow;
    }
    if (this.renderTickWaiters.size > 0) {
      for (const resolve of Array.from(this.renderTickWaiters)) {
        try {
          resolve();
        } catch {}
      }
      this.renderTickWaiters.clear();
    }
  }

  public waitForVerifiedSpawn(timeoutMs = 1000): Promise<{
    verified: boolean;
    renderMounted: boolean;
    renderTicks: number;
  }> {
    if (!this.joined) {
      return Promise.resolve({
        verified: false,
        renderMounted: this.renderMounted,
        renderTicks: this.renderTicks,
      });
    }
    const joinedAt = this.joinedAt ?? 0;
    if (this.renderMounted && this.lastRenderTickAt !== null && this.lastRenderTickAt >= joinedAt) {
      this.spawnVerified = true;
      return Promise.resolve({
        verified: true,
        renderMounted: true,
        renderTicks: this.renderTicks,
      });
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.renderTickWaiters.delete(onTick);
        const ok = Boolean(
          this.joined &&
            this.renderMounted &&
            this.lastRenderTickAt !== null &&
            this.lastRenderTickAt >= joinedAt
        );
        if (ok) this.spawnVerified = true;
        resolve({
          verified: ok,
          renderMounted: this.renderMounted,
          renderTicks: this.renderTicks,
        });
      };
      const onTick = () => {
        if (this.joined && this.renderMounted && (this.lastRenderTickAt ?? 0) >= joinedAt) {
          done();
        }
      };
      this.renderTickWaiters.add(onTick);
      const timer = setTimeout(done, Math.max(50, timeoutMs));
    });
  }

  public triggerAttackSwing(): void {
    this.attackSwingSeq += 1;
    this.lastActionAt = Date.now();
    this.lastUpdatedAt = Date.now();
    this.emit();
  }

  public getSnapshot(): Player2RuntimeSnapshot {
    const invEntries = Object.entries(this.inventory)
      .map(([k, count]) => {
        const id = Number(k);
        return {
          id,
          name: BLOCK_NAMES[id] || String(id),
          count: Math.max(0, Math.floor(Number(count) || 0)),
          selected: id === this.selectedItemId,
        };
      })
      .filter((item) => item.id > 0 && item.count > 0)
      .sort((a, b) => a.id - b.id);

    const heldCount = this.inventory[this.selectedItemId] ?? 0;

    const now = Date.now();
    const tickAgeMs = this.lastRenderTickAt !== null ? now - this.lastRenderTickAt : Infinity;
    const joinedAgeMs = this.joinedAt !== null ? now - this.joinedAt : 0;
    const spawnOk = Boolean(this.joined && this.spawnVerified && this.renderMounted);
    const presenceState: Player2RuntimeSnapshot["presenceState"] = !this.joined
      ? "absent"
      : spawnOk && tickAgeMs <= 5000
      ? "present"
      : this.joined && ((!this.renderMounted && joinedAgeMs > 3000) || (this.lastRenderTickAt !== null && tickAgeMs > 5000))
      ? "desynced"
      : "spawning";
    const entityVisible = Boolean(this.joined && this.renderMounted && this.spawnVerified && tickAgeMs <= 5000);

    return {
      id: this.playerId,
      playerId: this.playerId,
      sessionId: this.sessionId,
      entityType: "player",
      role: "player_2",
      isLocal: true,
      isCompanion: true,
      connected: this.joined,
      joined: this.joined,
      worldId: this.worldId,
      worldName: this.worldName,
      dimension: this.dimension,
      behaviorMode: this.behaviorMode,
      position: {
        x: Number(this.position.x.toFixed(3)),
        y: Number(this.position.y.toFixed(3)),
        z: Number(this.position.z.toFixed(3)),
      },
      rotation: {
        yawDeg: Number(this.yawDeg.toFixed(2)),
        pitchDeg: Number(this.pitchDeg.toFixed(2)),
      },
      velocity: {
        x: Number(this.velocity.x.toFixed(3)),
        y: Number(this.velocity.y.toFixed(3)),
        z: Number(this.velocity.z.toFixed(3)),
      },
      isGrounded: this.isGrounded,
      isMoving: this.isMoving,
      isFollowingPlayer1: this.isFollowingPlayer1,
      followDistance: this.followDistance,
      health: Number(this.health.toFixed(2)),
      maxHealth: this.maxHealth,
      food: Number(this.food.toFixed(2)),
      isAlive: this.health > 0,
      appearance: {
        ...this.appearance,
        ...(this.appearance.customSkin ? { customSkin: { ...this.appearance.customSkin } } : {}),
      },
      heldItem: {
        id: this.selectedItemId,
        name: BLOCK_NAMES[this.selectedItemId] || String(this.selectedItemId),
        count: heldCount,
      },
      inventory: invEntries,
      activeOrder: this.activeOrderLabel,
      memoryCount: this.memory.length,
      joinedAt: this.joinedAt,
      lastUpdatedAt: this.lastUpdatedAt,
      lastActionAt: this.lastActionAt,
      renderMounted: this.renderMounted,
      renderTicks: this.renderTicks,
      lastRenderTickAt: this.lastRenderTickAt,
      lastSyncedAt: this.lastSyncedAt,
      spawnVerified: this.joined && this.spawnVerified,
      entityVisible,
      presenceState,
    };
  }

  public getMemory(limit = 25): { total: number; entries: Player2MemoryEntry[] } {
    const safeLimit = Math.max(1, Math.min(MAX_MEMORY_ENTRIES, Math.floor(limit)));
    return {
      total: this.memory.length,
      entries: this.memory.slice(-safeLimit).reverse(),
    };
  }

  public getActiveOrder(): Player2CommandType | null {
    return this.activeOrder;
  }

  public isFollowSprintEnabled(): boolean {
    return this.followSprint;
  }

  public syncWorldContext(opts: {
    worldId: string | null;
    worldName: string | null;
    dimension: "overworld" | "nether" | "end";
    persistedSnapshot?: Player2PersistedSnapshot | null;
  }): void {
    const prevWorldId = this.worldId;
    this.worldId = opts.worldId;
    this.worldName = opts.worldName;
    this.dimension = opts.dimension;

    if (!opts.worldId) {
      if (this.joined) {
        this.leaveWorld("Exited active world", { skipSnapshotSave: true });
      }
      return;
    }

    if (prevWorldId !== opts.worldId) {
      const saved = opts.persistedSnapshot || this.loadSavedWorldSnapshot(opts.worldId);
      if (saved) {
        this.restorePersistedSnapshot(saved);
        if (saved.wasJoined) {
          this.joined = true;
          this.joinedAt = Date.now();
          this.spawnVerified = false;
          this.isFollowingPlayer1 = this.behaviorMode === "autonomous";
          this.teleportSeq += 1;
          this.lookSeq += 1;
        } else {
          this.joined = false;
        }
      } else {
        this.joined = false;
      }
    }
    this.lastUpdatedAt = Date.now();
    this.lastSyncedAt = this.lastUpdatedAt;
    this.emit();
  }

  public syncDimension(
    dimension: "overworld" | "nether" | "end",
    nearPosition?: Vector3D
  ): boolean {
    if (this.dimension === dimension) return false;
    const prevDim = this.dimension;
    this.dimension = dimension;
    if (this.joined && nearPosition && Number.isFinite(nearPosition.x) && Number.isFinite(nearPosition.y) && Number.isFinite(nearPosition.z)) {
      this.position = {
        x: Number((nearPosition.x + 2.2).toFixed(3)),
        y: Number(nearPosition.y.toFixed(3)),
        z: Number((nearPosition.z + 1.4).toFixed(3)),
      };
      this.velocity = { x: 0, y: 0, z: 0 };
      this.activeOrder = null;
      this.activeOrderLabel = null;
      this.teleportSeq += 1;
    }
    if (this.joined) {
      this.spawnVerified = false;
      this.joinedAt = Date.now();
      this.pushMemory("lifecycle", `Dimension synced ${prevDim} -> ${dimension}`, true, this.position);
      this.saveWorldSnapshot();
    }
    this.lastUpdatedAt = Date.now();
    this.lastSyncedAt = this.lastUpdatedAt;
    this.emit();
    return true;
  }

  public joinWorld(opts: {
    worldId: string;
    worldName: string;
    dimension: "overworld" | "nether" | "end";
    player1Position: Vector3D;
    spawnPosition?: Vector3D;
    behaviorMode?: Player2BehaviorMode;
    appearance?: Partial<Player2AppearanceConfig>;
    followPlayer1?: boolean;
  }): { alreadyJoined: boolean; snapshot: Player2RuntimeSnapshot } {
    const sameWorld = this.joined && this.worldId === opts.worldId;
    if (opts.appearance) {
      this.setAppearance(opts.appearance, false);
    }
    if (opts.behaviorMode) {
      this.behaviorMode = opts.behaviorMode;
    }

    if (sameWorld) {
      if (opts.followPlayer1 !== undefined) {
        this.isFollowingPlayer1 = Boolean(opts.followPlayer1);
      }
      if (this.dimension !== opts.dimension) {
        this.dimension = opts.dimension;
        if (opts.spawnPosition) {
          this.position = {
            x: Number(opts.spawnPosition.x.toFixed(3)),
            y: Number(opts.spawnPosition.y.toFixed(3)),
            z: Number(opts.spawnPosition.z.toFixed(3)),
          };
        } else {
          this.position = {
            x: Number((opts.player1Position.x + 2.5).toFixed(3)),
            y: Number(opts.player1Position.y.toFixed(3)),
            z: Number((opts.player1Position.z + 1.5).toFixed(3)),
          };
        }
        this.velocity = { x: 0, y: 0, z: 0 };
        this.teleportSeq += 1;
        this.spawnVerified = false;
        this.joinedAt = Date.now();
      }
      this.worldName = opts.worldName;
      this.lastUpdatedAt = Date.now();
      this.lastSyncedAt = this.lastUpdatedAt;
      this.emit();
      return { alreadyJoined: true, snapshot: this.getSnapshot() };
    }

    const saved = this.loadSavedWorldSnapshot(opts.worldId);
    if (saved) {
      this.restorePersistedSnapshot(saved);
      if (opts.behaviorMode) this.behaviorMode = opts.behaviorMode;
      if (opts.appearance) this.setAppearance(opts.appearance, false);
    } else {
      this.inventory = { ...DEFAULT_STARTER_INVENTORY };
      this.selectedItemId = BlockType.WOOD;
      this.health = 20;
      this.maxHealth = 20;
      this.food = 20;
    }

    // Spawn at resolved safe ground offset (or fallback 2.5 blocks from Player 1)
    const distFromSaved = saved
      ? Math.hypot(
          saved.position.x - opts.player1Position.x,
          saved.position.y - opts.player1Position.y,
          saved.position.z - opts.player1Position.z
        )
      : Infinity;
    if (!saved || distFromSaved > 96 || distFromSaved < 1.2) {
      if (opts.spawnPosition) {
        this.position = {
          x: Number(opts.spawnPosition.x.toFixed(3)),
          y: Number(opts.spawnPosition.y.toFixed(3)),
          z: Number(opts.spawnPosition.z.toFixed(3)),
        };
      } else {
        this.position = {
          x: Number((opts.player1Position.x + 2.5).toFixed(3)),
          y: Number(opts.player1Position.y.toFixed(3)),
          z: Number((opts.player1Position.z + 1.5).toFixed(3)),
        };
      }
    }

    this.joined = true;
    this.worldId = opts.worldId;
    this.worldName = opts.worldName;
    this.dimension = opts.dimension;
    this.velocity = { x: 0, y: 0, z: 0 };
    this.isGrounded = true;
    this.isMoving = false;
    this.isFollowingPlayer1 = opts.followPlayer1 ?? this.behaviorMode === "autonomous";
    this.activeOrder = null;
    this.activeOrderLabel = null;
    this.joinedAt = Date.now();
    this.spawnVerified = false;
    this.teleportSeq += 1;
    this.lookSeq += 1;
    this.lastUpdatedAt = Date.now();
    this.lastActionAt = this.lastUpdatedAt;

    this.pushMemory(
      "lifecycle",
      `ChatGPT joined "${opts.worldName}" in ${this.behaviorMode} mode`,
      true,
      this.position
    );
    this.saveWorldSnapshot();
    this.emit();
    return { alreadyJoined: false, snapshot: this.getSnapshot() };
  }

  public leaveWorld(
    reason = "Disconnected Player 2",
    opts?: { skipSnapshotSave?: boolean }
  ): { wasJoined: boolean; snapshot: Player2RuntimeSnapshot } {
    const wasJoined = this.joined;
    this.joined = false;
    this.spawnVerified = false;
    this.isMoving = false;
    this.isFollowingPlayer1 = false;
    this.velocity = { x: 0, y: 0, z: 0 };
    this.activeOrder = null;
    this.activeOrderLabel = null;
    this.lastUpdatedAt = Date.now();
    if (wasJoined) {
      this.pushMemory("lifecycle", reason, true, this.position);
      if (!opts?.skipSnapshotSave) {
        this.saveWorldSnapshot();
      }
    }
    this.emit();
    return { wasJoined, snapshot: this.getSnapshot() };
  }

  public setBehaviorMode(mode: Player2BehaviorMode): Player2RuntimeSnapshot {
    const prev = this.behaviorMode;
    this.behaviorMode = mode;
    if (mode === "orders") {
      this.isFollowingPlayer1 = false;
      this.activeOrder = null;
      this.activeOrderLabel = null;
      this.isMoving = false;
      this.velocity.x = 0;
      this.velocity.z = 0;
    } else if (prev !== "autonomous" && this.joined) {
      this.activeOrder = null;
      this.activeOrderLabel = null;
    }
    this.lastUpdatedAt = Date.now();
    this.lastActionAt = this.lastUpdatedAt;
    this.pushMemory("mode", `Behavior mode changed to "${mode}"`, true, this.position);
    this.saveWorldSnapshot();
    this.emit();
    return this.getSnapshot();
  }

  public setAppearance(
    patch: Partial<Player2AppearanceConfig>,
    emitAndSave = true
  ): Player2AppearanceConfig {
    this.appearance = {
      ...this.appearance,
      ...(typeof patch.name === "string" && patch.name.trim()
        ? { name: patch.name.trim().slice(0, 24) }
        : {}),
      ...(patch.skinId ? { skinId: patch.skinId } : {}),
      ...(typeof patch.accentColor === "string" && /^#[0-9a-fA-F]{6}$/.test(patch.accentColor)
        ? { accentColor: patch.accentColor }
        : {}),
      ...(patch.customSkin ? { customSkin: { ...patch.customSkin } } : {}),
    };
    this.lastUpdatedAt = Date.now();
    if (emitAndSave) {
      this.saveWorldSnapshot();
      this.emit();
    }
    return { ...this.appearance };
  }

  public setFollowPlayer1(enabled: boolean, distance = 3.0, sprint = false): Player2RuntimeSnapshot {
    this.isFollowingPlayer1 = Boolean(enabled);
    this.followDistance = Math.max(1.8, Math.min(12, Number(distance) || 3.0));
    this.followSprint = Boolean(sprint);
    if (enabled) {
      this.activeOrder = {
        type: "follow",
        distance: this.followDistance,
        sprint: this.followSprint,
        requestedAt: Date.now(),
      };
      this.activeOrderLabel = `follow_player_1 (${this.followDistance.toFixed(1)}m)`;
    } else {
      if (this.activeOrder?.type === "follow") {
        this.activeOrder = null;
        this.activeOrderLabel = null;
      }
      this.isMoving = false;
      this.velocity.x = 0;
      this.velocity.z = 0;
    }
    this.lastUpdatedAt = Date.now();
    this.lastActionAt = this.lastUpdatedAt;
    this.pushMemory(
      "movement",
      enabled ? `Following Player 1 at ${this.followDistance.toFixed(1)} blocks` : "Stopped following Player 1",
      true,
      this.position
    );
    this.emit();
    return this.getSnapshot();
  }

  public issueMoveOrder(order: {
    mode: "direction" | "coordinates";
    direction?: "forward" | "backward" | "left" | "right" | "stop";
    target?: Vector3D;
    distanceBlocks?: number;
    speed?: number;
    jump?: boolean;
  }): void {
    const wantJump = Boolean(order.jump);
    if (wantJump) {
      this.jumpSeq += 1;
    }

    if (order.mode === "direction" && order.direction === "stop") {
      this.activeOrder = null;
      this.activeOrderLabel = null;
      this.isFollowingPlayer1 = false;
      this.isMoving = false;
      this.velocity.x = 0;
      this.velocity.z = 0;
      this.lastActionAt = Date.now();
      this.lastUpdatedAt = Date.now();
      this.pushMemory(
        "movement",
        wantJump ? "Player 2 stopped & jumped" : "Player 2 stopped movement",
        true,
        this.position
      );
      this.emit();
      return;
    }

    const speed = Math.max(0.2, Math.min(1.2, Number(order.speed ?? 1.0)));
    this.isFollowingPlayer1 = false;
    this.activeOrder = {
      type: "move",
      mode: order.mode,
      direction: order.direction,
      target: order.target ? { ...order.target } : undefined,
      distanceBlocks: order.distanceBlocks,
      speed,
      jump: wantJump,
      requestedAt: Date.now(),
    };
    this.activeOrderLabel =
      order.mode === "coordinates" && order.target
        ? `move_to (${order.target.x.toFixed(1)}, ${order.target.y.toFixed(1)}, ${order.target.z.toFixed(1)})`
        : `move ${order.direction || "forward"}`;
    this.lastActionAt = Date.now();
    this.lastUpdatedAt = Date.now();
    this.emit();
  }

  public clearActiveOrder(): void {
    this.activeOrder = null;
    this.activeOrderLabel = null;
    this.isMoving = false;
    this.velocity.x = 0;
    this.velocity.z = 0;
    this.lastUpdatedAt = Date.now();
    this.emit();
  }

  public applyLookDelta(yawDeltaDeg: number, pitchDeltaDeg: number): {
    before: { yawDeg: number; pitchDeg: number };
    after: { yawDeg: number; pitchDeg: number };
  } {
    const before = { yawDeg: Number(this.yawDeg.toFixed(2)), pitchDeg: Number(this.pitchDeg.toFixed(2)) };
    const nextYaw = ((this.yawDeg + yawDeltaDeg + 180) % 360 + 360) % 360 - 180;
    const nextPitch = Math.max(-75, Math.min(75, this.pitchDeg + pitchDeltaDeg));
    this.yawDeg = nextYaw;
    this.pitchDeg = nextPitch;
    this.lookSeq += 1;
    this.lastUpdatedAt = Date.now();
    this.lastActionAt = this.lastUpdatedAt;
    const after = { yawDeg: Number(this.yawDeg.toFixed(2)), pitchDeg: Number(this.pitchDeg.toFixed(2)) };
    this.pushMemory("movement", `Turned view yaw=${after.yawDeg}°, pitch=${after.pitchDeg}°`, true, this.position);
    this.emit();
    return { before, after };
  }

  public setTransformFromEngine(update: {
    position: Vector3D;
    velocity?: Vector3D;
    yawDeg?: number;
    pitchDeg?: number;
    isGrounded?: boolean;
    isMoving?: boolean;
    emitReact?: boolean;
  }): void {
    this.position = {
      x: update.position.x,
      y: update.position.y,
      z: update.position.z,
    };
    if (update.velocity) {
      this.velocity = { ...update.velocity };
    }
    if (typeof update.yawDeg === "number" && Number.isFinite(update.yawDeg)) {
      this.yawDeg = update.yawDeg;
    }
    if (typeof update.pitchDeg === "number" && Number.isFinite(update.pitchDeg)) {
      this.pitchDeg = Math.max(-75, Math.min(75, update.pitchDeg));
    }
    if (typeof update.isGrounded === "boolean") {
      this.isGrounded = update.isGrounded;
    }
    if (typeof update.isMoving === "boolean") {
      this.isMoving = update.isMoving;
    }
    this.lastUpdatedAt = Date.now();
    if (update.emitReact) {
      this.emit();
    }
  }

  public addInventoryItem(blockId: BlockType, amount = 1): number {
    if (!blockId || blockId <= 0 || amount <= 0) return 0;
    const current = this.inventory[blockId] || 0;
    const next = current + Math.floor(amount);
    this.inventory[blockId] = next;
    this.lastUpdatedAt = Date.now();
    this.emit();
    return next;
  }

  public consumeInventoryItem(blockId: BlockType, amount = 1): boolean {
    if (!blockId || blockId <= 0 || amount <= 0) return false;
    const current = this.inventory[blockId] || 0;
    if (current < amount) return false;
    const next = current - Math.floor(amount);
    if (next <= 0) {
      delete this.inventory[blockId];
      if (this.selectedItemId === blockId) {
        const firstRemaining = Object.keys(this.inventory).map(Number).find((n) => (this.inventory[n] || 0) > 0);
        this.selectedItemId = firstRemaining || BlockType.AIR;
      }
    } else {
      this.inventory[blockId] = next;
    }
    this.lastUpdatedAt = Date.now();
    this.emit();
    return true;
  }

  public selectInventoryItem(blockId: BlockType): boolean {
    if ((this.inventory[blockId] || 0) <= 0) return false;
    this.selectedItemId = blockId;
    this.lastUpdatedAt = Date.now();
    this.emit();
    return true;
  }

  public eatFoodFromInventory(): { ok: boolean; itemName?: string; food?: number; health?: number } {
    for (const key of Object.keys(this.inventory)) {
      const id = Number(key) as BlockType;
      if ((this.inventory[id] || 0) > 0 && isFoodItem(id)) {
        this.consumeInventoryItem(id, 1);
        this.food = Math.min(20, this.food + 6);
        this.health = Math.min(this.maxHealth, this.health + 4);
        this.lastActionAt = Date.now();
        this.pushMemory("interaction", `Ate ${BLOCK_NAMES[id] || id} (HP=${this.health})`, true, this.position);
        this.emit();
        return {
          ok: true,
          itemName: BLOCK_NAMES[id] || String(id),
          food: this.food,
          health: this.health,
        };
      }
    }
    return { ok: false };
  }

  public applyDamage(amount: number, source = "environment"): number {
    const safeAmt = Math.max(0, Number(amount) || 0);
    this.health = Math.max(0, this.health - safeAmt);
    this.lastUpdatedAt = Date.now();
    if (safeAmt >= 1) {
      this.pushMemory("combat", `Took ${safeAmt.toFixed(1)} damage from ${source}`, true, this.position);
    }
    this.emit();
    return this.health;
  }

  public respawnNear(pos: Vector3D): void {
    this.position = {
      x: Number((pos.x + 2.5).toFixed(3)),
      y: Number(pos.y.toFixed(3)),
      z: Number((pos.z + 1.5).toFixed(3)),
    };
    this.velocity = { x: 0, y: 0, z: 0 };
    this.health = this.maxHealth;
    this.food = 20;
    this.teleportSeq += 1;
    this.lastUpdatedAt = Date.now();
    this.pushMemory("lifecycle", "Player 2 respawned near Player 1", true, this.position);
    this.emit();
  }

  public resolveBlockIdFromInventory(opts: { blockId?: number; blockName?: string }): BlockType | null {
    if (typeof opts.blockId === "number" && Number.isFinite(opts.blockId) && opts.blockId > 0) {
      return opts.blockId as BlockType;
    }
    if (typeof opts.blockName === "string" && opts.blockName.trim()) {
      const q = opts.blockName.trim().toLowerCase();
      for (const [k, v] of Object.entries(BlockType)) {
        if (typeof v !== "number") continue;
        const bName = (BLOCK_NAMES[v] || "").toLowerCase();
        if (bName === q || k.toLowerCase() === q) {
          return v as BlockType;
        }
      }
      for (const [k, v] of Object.entries(BlockType)) {
        if (typeof v !== "number") continue;
        const bName = (BLOCK_NAMES[v] || "").toLowerCase();
        if (bName.includes(q) || k.toLowerCase().includes(q)) {
          return v as BlockType;
        }
      }
      return null;
    }
    return this.selectedItemId > 0 ? this.selectedItemId : BlockType.WOOD;
  }

  public toPersistedSnapshot(): Player2PersistedSnapshot {
    return {
      playerId: this.playerId,
      sessionId: this.sessionId,
      entityType: "player",
      wasJoined: this.joined,
      behaviorMode: this.behaviorMode,
      appearance: {
        ...this.appearance,
        ...(this.appearance.customSkin ? { customSkin: { ...this.appearance.customSkin } } : {}),
      },
      position: { ...this.position },
      yawDeg: this.yawDeg,
      pitchDeg: this.pitchDeg,
      health: this.health,
      maxHealth: this.maxHealth,
      food: this.food,
      inventory: { ...this.inventory },
      selectedItemId: this.selectedItemId,
      memory: this.memory.slice(-MAX_MEMORY_ENTRIES),
      updatedAt: Date.now(),
    };
  }

  public restorePersistedSnapshot(snap: Player2PersistedSnapshot): void {
    if (!snap || typeof snap !== "object") return;
    if (typeof snap.sessionId === "string" && snap.sessionId.trim().length >= 8) {
      this.sessionId = snap.sessionId.trim().slice(0, 128);
      if (typeof window !== "undefined") {
        try {
          window.localStorage?.setItem(P2_SESSION_STORAGE_KEY, this.sessionId);
        } catch {}
      }
    }
    if (snap.behaviorMode === "autonomous" || snap.behaviorMode === "orders") {
      this.behaviorMode = snap.behaviorMode;
    }
    if (snap.appearance && typeof snap.appearance === "object") {
      this.setAppearance(snap.appearance, false);
    }
    if (snap.position && typeof snap.position.x === "number" && typeof snap.position.y === "number" && typeof snap.position.z === "number") {
      this.position = { ...snap.position };
    }
    if (typeof snap.yawDeg === "number" && Number.isFinite(snap.yawDeg)) {
      this.yawDeg = snap.yawDeg;
    }
    if (typeof snap.pitchDeg === "number" && Number.isFinite(snap.pitchDeg)) {
      this.pitchDeg = Math.max(-75, Math.min(75, snap.pitchDeg));
    }
    if (typeof snap.health === "number" && Number.isFinite(snap.health)) {
      this.health = Math.max(0, Math.min(this.maxHealth, snap.health));
    }
    if (typeof snap.food === "number" && Number.isFinite(snap.food)) {
      this.food = Math.max(0, Math.min(20, snap.food));
    }
    if (snap.inventory && typeof snap.inventory === "object") {
      const cleanInv: Record<number, number> = {};
      for (const [k, v] of Object.entries(snap.inventory)) {
        const id = Number(k);
        const qty = Math.floor(Number(v) || 0);
        if (id > 0 && qty > 0) cleanInv[id] = qty;
      }
      if (Object.keys(cleanInv).length > 0) {
        this.inventory = cleanInv;
      }
    }
    if (typeof snap.selectedItemId === "number" && snap.selectedItemId > 0) {
      this.selectedItemId = snap.selectedItemId;
    }
    if (Array.isArray(snap.memory)) {
      this.memory = snap.memory.slice(-MAX_MEMORY_ENTRIES);
    }
    this.lastUpdatedAt = Date.now();
  }

  public saveWorldSnapshot(): void {
    if (typeof window === "undefined" || !this.worldId) return;
    try {
      window.localStorage?.setItem(
        `${WORLD_P2_STORAGE_PREFIX}${this.worldId}`,
        JSON.stringify(this.toPersistedSnapshot())
      );
    } catch {}
  }

  private loadSavedWorldSnapshot(worldId: string): Player2PersistedSnapshot | null {
    if (typeof window === "undefined" || !worldId) return null;
    try {
      const raw = window.localStorage?.getItem(`${WORLD_P2_STORAGE_PREFIX}${worldId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Player2PersistedSnapshot) : null;
    } catch {
      return null;
    }
  }

  public resetForTests(): void {
    this.joined = false;
    this.worldId = null;
    this.worldName = null;
    this.dimension = "overworld";
    this.behaviorMode = "autonomous";
    this.position = { x: 2.5, y: 80, z: 2.5 };
    this.yawDeg = 0;
    this.pitchDeg = 0;
    this.velocity = { x: 0, y: 0, z: 0 };
    this.isGrounded = true;
    this.isMoving = false;
    this.isFollowingPlayer1 = false;
    this.followDistance = 3.0;
    this.followSprint = false;
    this.health = 20;
    this.maxHealth = 20;
    this.food = 20;
    this.appearance = { ...DEFAULT_APPEARANCE };
    this.inventory = { ...DEFAULT_STARTER_INVENTORY };
    this.selectedItemId = BlockType.WOOD;
    this.activeOrder = null;
    this.activeOrderLabel = null;
    this.memory = [];
    this.joinedAt = null;
    this.lastUpdatedAt = Date.now();
    this.lastActionAt = null;
    this.attackSwingSeq = 0;
    this.teleportSeq = 0;
    this.lookSeq = 0;
    this.jumpSeq = 0;
    this.renderMounted = false;
    this.renderTicks = 0;
    this.lastRenderTickAt = null;
    this.lastSyncedAt = null;
    this.spawnVerified = false;
    this.renderTickWaiters.clear();
    this.emit();
  }
}

export const player2Service = new Player2Service();
