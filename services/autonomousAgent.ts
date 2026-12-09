// Local Autonomous AI Agent 2.7 for Infdev Mobile
// Operates 100% locally without external API calls, under the authority of AutonomousCoordinator 2.7.
// Features verified Euclidean navigation, anti-oscillation stuckCount, multi-strategy recovery
// (jump, flank, safe-break, pillar step-up), and continuous chunk/POI exploration.

import { BlockType } from "../types";
import { autonomousCoordinator, type AutonomousTargetCoord } from "./autonomousCoordinator";
import { autonomousMemory } from "./autonomousMemory";

export type AutonomousState =
  | "IDLE"
  | "EXPLORING"
  | "TURNING"
  | "NAVIGATING"
  | "CLIMBING"
  | "AVOIDING"
  | "STUCK"
  | "RECOVERING"
  | "PAUSED";

export interface AutonomousAgentStatus {
  active: boolean;
  paused: boolean;
  state: AutonomousState;
  stepsTaken: number;
  stuckCount: number;
  recoveryCount: number;
  lastAction: string;
  currentYaw: number;
  speedScale: number;
  obstacleDetected: string | null;
  targetCoord: AutonomousTargetCoord | null;
  startedAt: number | null;
}

export interface LocalBlockProbe {
  id: number;
  name?: string;
  solid: boolean;
  liquid: boolean;
  hazard: boolean;
  worldBreakable?: boolean;
}

export interface AutonomousGameBindings {
  getPlayerState: () => {
    position: { x: number; y: number; z: number };
    camera: { yawDeg: number; pitchDeg: number };
    isAlive: boolean;
    dimension: string;
    health?: number;
    movement?: {
      isGrounded?: boolean;
      isInWater?: boolean;
      isFlying?: boolean;
    };
  } | null;
  setMoveVector: (x: number, y: number) => void;
  setLookOffset: (dx: number, dy: number) => void;
  setJumping: (jumping: boolean) => void;
  isPlaying: () => boolean;
  getBlockAt?: (x: number, y: number, z: number) => LocalBlockProbe | null;
  // Optional 2.7 physical recovery & exploration hooks
  breakBlock?: (target: { x: number; y: number; z: number }) => { ok: boolean; action?: string; message?: string };
  placeBlockAt?: (opts: { x: number; y: number; z: number; blockId?: number; blockName?: string }) => {
    ok: boolean;
    action?: string;
    message?: string;
  };
  observeEnvironment?: (opts?: { radius?: number; maxBlocks?: number }) => {
    terrain?: { groundY?: number; biome?: string };
    resourcesAndNotableBlocks?: Array<{ id: number; name: string; position: { x: number; y: number; z: number } }>;
    nearbyStructures?: Array<{ type: string; name: string; position: { x: number; y: number; z: number }; estimated?: boolean }>;
    interactiveObjects?: Array<{ id: number; name: string; position: { x: number; y: number; z: number } }>;
  } | null;
}

type StatusListener = (status: AutonomousAgentStatus) => void;

type ProbeVerdict =
  | { kind: "clear" }
  | { kind: "step_up"; label: string }
  | { kind: "wall"; label: string; blockPos?: { x: number; y: number; z: number }; blockId?: number }
  | { kind: "hazard"; label: string }
  | { kind: "dropoff"; label: string }
  | { kind: "water"; label: string };

const LOOK_SPEED = 0.004;

// Protected blocks that autonomous recovery must NEVER break blindly
const PROTECTED_RECOVERY_BREAK_IDS = new Set<number>([
  BlockType.AIR,
  BlockType.BEDROCK,
  BlockType.WATER,
  BlockType.LAVA,
  BlockType.CHEST,
  BlockType.FURNACE,
  BlockType.CRAFTING_TABLE,
  BlockType.CARTOGRAPHY_TABLE,
  BlockType.DOOR,
  BlockType.BED,
  BlockType.BED_HEAD,
  BlockType.PORTAL,
  BlockType.END_PORTAL,
  BlockType.END_PORTAL_FRAME,
  BlockType.END_PORTAL_FRAME_LIT,
]);

function normalizeDeg(deg: number): number {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

export function computeEuclideanDistance(
  a: { x: number; y?: number; z: number },
  b: { x: number; y?: number; z: number }
): { horizontal: number; vertical: number; euclidean3d: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dy = a.y !== undefined && b.y !== undefined ? b.y - a.y : 0;
  return {
    horizontal: Math.hypot(dx, dz),
    vertical: dy,
    euclidean3d: Math.hypot(dx, dy, dz),
  };
}

class AutonomousAgentController {
  private active = false;
  private paused = false;
  private state: AutonomousState = "IDLE";
  private stepsTaken = 0;
  private stuckCount = 0;
  private recoveryCount = 0;
  private consecutiveExploreSteps = 0;
  private lastAction = "Inactivo";
  private lastYaw = 0;
  private speedScale = 0.92;
  private obstacleDetected: string | null = null;
  private targetCoord: AutonomousTargetCoord | null = null;
  private startedAt: number | null = null;
  private bindings: AutonomousGameBindings | null = null;

  private stepTimer: ReturnType<typeof setTimeout> | null = null;
  private subStepTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<StatusListener>();

  // Anti-repetition & stuck tracking
  private lastTurnSign = 1;
  private recentHeadings: number[] = [];
  private recentCellHistory: string[] = [];
  private routeWaypoints: Array<{ x: number; y: number; z: number }> = [];
  private routeOrigin: { x: number; z: number } | null = null;
  private stuckAnchorPos: { x: number; y: number; z: number } | null = null;
  private blockedHeadingCooldownUntil = new Map<number, number>();
  private lastPosSnapshot: { x: number; y: number; z: number } | null = null;
  private lastDimension = "overworld";

  constructor() {
    autonomousCoordinator.registerLocalHooks({
      onPause: (reason) => this.pause(reason),
      onResume: () => this.resume(),
      onStop: (reason) => this.stop(reason),
      onStart: () => {
        if (this.bindings && !this.active) {
          return this.start(this.bindings);
        }
        return this.active;
      },
      onNavigationTarget: (target) => {
        this.targetCoord = target;
        if (target && this.lastPosSnapshot) {
          this.routeOrigin = { x: this.lastPosSnapshot.x, z: this.lastPosSnapshot.z };
          this.routeWaypoints = [];
        }
        if (this.active && !this.paused && target) {
          this.state = "NAVIGATING";
          this.lastAction = `Navegando a (${Math.round(target.x)}, ${Math.round(target.z)})`;
          this.notify();
        }
      },
    });
  }

  public subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getStatus(): AutonomousAgentStatus {
    return {
      active: this.active,
      paused: this.paused,
      state: this.state,
      stepsTaken: this.stepsTaken,
      stuckCount: this.stuckCount,
      recoveryCount: this.recoveryCount,
      lastAction: this.lastAction,
      currentYaw: this.lastYaw,
      speedScale: this.speedScale,
      obstacleDetected: this.obstacleDetected,
      targetCoord: this.targetCoord ? { ...this.targetCoord } : null,
      startedAt: this.startedAt,
    };
  }

  private syncCoordinator(snap?: { position: { x: number; y: number; z: number }; dimension: string } | null) {
    autonomousCoordinator.updateLocalSnapshot({
      active: this.active,
      paused: this.paused,
      state: this.state,
      stepsTaken: this.stepsTaken,
      stuckCount: this.stuckCount,
      recoveryCount: this.recoveryCount,
      lastAction: this.lastAction,
      currentYaw: this.lastYaw,
      speedScale: this.speedScale,
      startedAt: this.startedAt,
      position: snap?.position || this.lastPosSnapshot,
      dimension: snap?.dimension || this.lastDimension,
      obstacleDetected: this.obstacleDetected,
    });
  }

  private notify(snap?: { position: { x: number; y: number; z: number }; dimension: string } | null) {
    this.syncCoordinator(snap);
    const status = this.getStatus();
    for (const l of this.listeners) {
      try {
        l(status);
      } catch {}
    }
  }

  public start(bindings: AutonomousGameBindings): boolean {
    if (!bindings.isPlaying()) return false;
    const initial = bindings.getPlayerState();
    if (!initial || !initial.isAlive) return false;

    this.bindings = bindings;
    if (this.active && this.paused) {
      return this.resume();
    }
    if (this.active) return false;

    this.active = true;
    this.paused = false;
    this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
    this.stepsTaken = 0;
    this.stuckCount = 0;
    this.recoveryCount = 0;
    this.consecutiveExploreSteps = 0;
    this.recentCellHistory = [];
    this.stuckAnchorPos = null;
    this.startedAt = Date.now();
    this.lastYaw = initial.camera.yawDeg;
    this.lastPosSnapshot = { ...initial.position };
    this.lastDimension = initial.dimension || "overworld";
    this.routeOrigin = { x: initial.position.x, z: initial.position.z };
    this.routeWaypoints = [];
    this.obstacleDetected = null;
    this.speedScale = autonomousMemory.getSnapshot().behaviorPreferences.speedScale || 0.92;
    this.lastAction = "Autonomía Local 2.7 iniciada";

    autonomousCoordinator.startSession("local");
    this.notify(initial);
    this.scheduleNext(240);
    return true;
  }

  public pause(reason = "Pausado por el usuario"): void {
    if (!this.active && this.state === "IDLE") return;
    if (this.paused) return;

    this.paused = true;
    this.clearAllTimers();
    this.releaseMotors();
    this.state = "PAUSED";
    this.lastAction = reason;
    this.notify();
  }

  public resume(): boolean {
    if (!this.active || !this.bindings) return false;
    if (!this.bindings.isPlaying()) return false;
    const snap = this.bindings.getPlayerState();
    if (!snap || !snap.isAlive) return false;

    this.paused = false;
    this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
    this.lastYaw = snap.camera.yawDeg;
    this.lastAction = "Reanudando Autonomía Local 2.7";
    this.notify(snap);
    this.scheduleNext(220);
    return true;
  }

  public stop(reason = "Detenido por el usuario"): void {
    if (!this.active && this.state === "IDLE" && !this.paused) return;

    this.active = false;
    this.paused = false;
    this.clearAllTimers();
    this.releaseMotors();

    this.state = "IDLE";
    this.obstacleDetected = null;
    this.lastAction = reason;
    this.notify();
  }

  public notifyManualInput(): void {
    if (this.active && !this.paused) {
      autonomousCoordinator.notifyManualInput();
      this.pause("Pausado: control manual activo");
    }
  }

  public setNavigationTarget(target: AutonomousTargetCoord | null): void {
    this.targetCoord = target;
    if (target && this.lastPosSnapshot) {
      this.routeOrigin = { x: this.lastPosSnapshot.x, z: this.lastPosSnapshot.z };
      this.routeWaypoints = [];
    }
    if (this.active && !this.paused && target) {
      this.state = "NAVIGATING";
      this.lastAction = `Rumbo a (${Math.round(target.x)}, ${Math.round(target.z)})`;
      this.notify();
    }
  }

  private releaseMotors() {
    if (this.bindings) {
      try {
        this.bindings.setMoveVector(0, 0);
        this.bindings.setJumping(false);
      } catch {}
    }
    autonomousCoordinator.releaseMovementLease("local_agent");
  }

  private clearAllTimers() {
    if (this.stepTimer) {
      clearTimeout(this.stepTimer);
      this.stepTimer = null;
    }
    if (this.subStepTimer) {
      clearTimeout(this.subStepTimer);
      this.subStepTimer = null;
    }
  }

  private scheduleNext(delayMs: number) {
    if (!this.active || this.paused) return;
    this.clearAllTimers();
    this.stepTimer = setTimeout(() => {
      this.stepTimer = null;
      this.tick();
    }, Math.max(40, delayMs));
  }

  private applyYawTurn(yawDeltaDeg: number) {
    if (!this.bindings) return;
    const bounded = Math.max(-135, Math.min(135, yawDeltaDeg));
    const yawDeltaRad = (bounded * Math.PI) / 180;
    this.bindings.setLookOffset(yawDeltaRad / LOOK_SPEED, 0);
  }

  private recordCellAndCheckOscillation(pos: { x: number; y: number; z: number }): boolean {
    const key = `${Math.round(pos.x)},${Math.round(pos.y)},${Math.round(pos.z)}`;
    this.recentCellHistory.push(key);
    if (this.recentCellHistory.length > 8) this.recentCellHistory.shift();
    if (this.recentCellHistory.length < 5) return false;
    const hits = this.recentCellHistory.filter((k) => k === key).length;
    const uniqueCells = new Set(this.recentCellHistory).size;
    return hits >= 3 || uniqueCells <= 2;
  }

  private updateStuckOnProgress(
    startPos: { x: number; y: number; z: number },
    endPos: { x: number; y: number; z: number },
    yawDeg: number
  ): { isStuck: boolean; distMoved: number; dy: number } {
    const distMoved = Math.hypot(endPos.x - startPos.x, endPos.z - startPos.z);
    const dy = endPos.y - startPos.y;
    const oscillating = this.recordCellAndCheckOscillation(endPos);

    if (distMoved < 0.14 && Math.abs(dy) < 0.25) {
      this.stuckCount += 1;
      if (!this.stuckAnchorPos) this.stuckAnchorPos = { ...startPos };
      this.markHeadingBlocked(yawDeg);
      return { isStuck: true, distMoved, dy };
    }

    if (oscillating) {
      this.stuckCount += 1;
      if (!this.stuckAnchorPos) this.stuckAnchorPos = { ...startPos };
      return { isStuck: true, distMoved, dy };
    }

    // Only reset stuckCount after real sustained progress away from stuck anchor
    if (this.stuckAnchorPos) {
      const escapedAnchorDist = Math.hypot(endPos.x - this.stuckAnchorPos.x, endPos.z - this.stuckAnchorPos.z);
      const climbedFromAnchor = endPos.y - this.stuckAnchorPos.y;
      if (escapedAnchorDist >= 0.65 || climbedFromAnchor >= 0.75) {
        this.stuckCount = 0;
        this.stuckAnchorPos = null;
      }
    } else if (distMoved >= 0.35 || Math.abs(dy) >= 0.5) {
      this.stuckCount = 0;
    }

    return { isStuck: false, distMoved, dy };
  }

  private probeDirection(
    pos: { x: number; y: number; z: number },
    yawDeg: number,
    distAhead = 1.25
  ): ProbeVerdict {
    if (!this.bindings?.getBlockAt) {
      return { kind: "clear" };
    }
    const yawRad = (yawDeg * Math.PI) / 180;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const tx = Math.round(pos.x + fwdX * distAhead);
    const tz = Math.round(pos.z + fwdZ * distAhead);
    const feetY = Math.round(pos.y - 1.45);

    const floorBelow = this.bindings.getBlockAt(tx, feetY - 1, tz);
    const deepFloor = this.bindings.getBlockAt(tx, feetY - 2, tz);
    const deepFloor3 = this.bindings.getBlockAt(tx, feetY - 3, tz);
    const atFeet = this.bindings.getBlockAt(tx, feetY, tz);
    const atBody = this.bindings.getBlockAt(tx, feetY + 1, tz);
    const atHead = this.bindings.getBlockAt(tx, feetY + 2, tz);

    if (atFeet?.hazard || floorBelow?.hazard || deepFloor?.hazard || atBody?.hazard) {
      return { kind: "hazard", label: atFeet?.name || floorBelow?.name || "Peligro térmico/bloque" };
    }
    const prefs = autonomousMemory.getSnapshot().behaviorPreferences;
    if (prefs.avoidWater && (atFeet?.liquid || floorBelow?.liquid)) {
      return { kind: "water", label: floorBelow?.name || "Agua" };
    }

    if (atFeet?.solid) {
      if (!atBody?.solid && !atHead?.solid) {
        return { kind: "step_up", label: `Escalón (${atFeet.name || "bloque"})` };
      }
      const breakTarget = atBody?.solid
        ? { x: tx, y: feetY + 1, z: tz, id: atBody.id }
        : { x: tx, y: feetY, z: tz, id: atFeet.id };
      return {
        kind: "wall",
        label: `Muro (${atBody?.name || atFeet.name || "sólido"})`,
        blockPos: { x: breakTarget.x, y: breakTarget.y, z: breakTarget.z },
        blockId: breakTarget.id,
      };
    }

    if (atBody?.solid) {
      return {
        kind: "wall",
        label: `Obstáculo alto (${atBody.name || "sólido"})`,
        blockPos: { x: tx, y: feetY + 1, z: tz },
        blockId: atBody.id,
      };
    }

    if (floorBelow && !floorBelow.solid && deepFloor && !deepFloor.solid && deepFloor3 && !deepFloor3.solid) {
      return { kind: "dropoff", label: "Desnivel profundo (>=3b)" };
    }

    return { kind: "clear" };
  }

  private pickBestClearAngle(pos: { x: number; y: number; z: number }, currentYawDeg: number, dimension: string): number {
    const candidateOffsets = [45, -45, 90, -90, 125, -125, 160];
    const now = Date.now();
    let bestOffset = this.lastTurnSign * 65;
    let bestScore = -999;

    for (const off of candidateOffsets) {
      const candidateYaw = ((currentYawDeg + off) % 360 + 360) % 360;
      const bucket = Math.round(candidateYaw / 45) % 8;
      const cooldownUntil = this.blockedHeadingCooldownUntil.get(bucket) || 0;

      const probe = this.probeDirection(pos, candidateYaw, 1.35);
      let score = 0;
      if (probe.kind === "clear") score += 42;
      else if (probe.kind === "step_up") score += 24;
      else if (probe.kind === "water") score -= 25;
      else if (probe.kind === "dropoff") score -= 35;
      else if (probe.kind === "wall") score -= 45;
      else if (probe.kind === "hazard") score -= 90;

      if (cooldownUntil > now) score -= 30;
      if (this.recentHeadings.includes(bucket)) score -= 8;

      const yawRad = (candidateYaw * Math.PI) / 180;
      const checkPt = { x: pos.x - Math.sin(yawRad) * 6, z: pos.z - Math.cos(yawRad) * 6 };
      if (autonomousMemory.isPositionNearDanger(checkPt, dimension)) score -= 60;
      if (autonomousMemory.hasVisitedAreaRecently(checkPt, dimension, 8, 30000)) score -= 14;

      score += Math.random() * 4;
      if (score > bestScore) {
        bestScore = score;
        bestOffset = off;
      }
    }

    this.lastTurnSign = bestOffset >= 0 ? 1 : -1;
    return bestOffset;
  }

  private markHeadingBlocked(yawDeg: number) {
    const bucket = Math.round((((yawDeg % 360) + 360) % 360) / 45) % 8;
    this.blockedHeadingCooldownUntil.set(bucket, Date.now() + 9000);
  }

  private recordHeading(yawDeg: number) {
    const bucket = Math.round((((yawDeg % 360) + 360) % 360) / 45) % 8;
    this.recentHeadings.push(bucket);
    if (this.recentHeadings.length > 6) this.recentHeadings.shift();
  }

  private sampleExplorationEnvironment(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (!this.bindings?.observeEnvironment) return;
    const obs = this.bindings.observeEnvironment({ radius: 7, maxBlocks: 16 });
    if (!obs) return;

    const biome = obs.terrain?.biome || "overworld";
    const dim = snap.dimension || "overworld";
    autonomousMemory.recordExploredPlace(snap.position, dim, biome, `explore_${biome}`);

    if (snap.position.y < 42) {
      autonomousMemory.recordInterestingPlace("cave", snap.position, dim, biome, `Cueva subterránea Y=${Math.round(snap.position.y)}`);
    }

    if (Array.isArray(obs.resourcesAndNotableBlocks)) {
      for (const r of obs.resourcesAndNotableBlocks.slice(0, 6)) {
        autonomousMemory.recordResource(r.name, r.position, dim, 1, r.id);
      }
    }

    if (Array.isArray(obs.interactiveObjects)) {
      for (const obj of obs.interactiveObjects.slice(0, 4)) {
        autonomousMemory.recordInterestingPlace("utility", obj.position, dim, biome, obj.name);
      }
    }

    if (Array.isArray(obs.nearbyStructures)) {
      for (const s of obs.nearbyStructures.slice(0, 3)) {
        autonomousMemory.recordStructure(
          s.type || s.name,
          s.estimated ? "estimated" : "confirmed",
          s.position,
          dim,
          s.name
        );
      }
    }
  }

  private tick() {
    if (!this.active || this.paused || !this.bindings) return;

    if (!this.bindings.isPlaying()) {
      this.stop("Sesión de juego pausada o terminada");
      return;
    }

    const snap = this.bindings.getPlayerState();
    if (!snap || !snap.isAlive) {
      this.stop("Jugador no disponible o caído");
      return;
    }

    this.lastYaw = snap.camera.yawDeg;
    this.lastPosSnapshot = { ...snap.position };
    this.lastDimension = snap.dimension || "overworld";

    if (!autonomousCoordinator.canLocalAgentAct()) {
      this.releaseMotors();
      this.lastAction = "Esperando autorización del coordinador";
      this.notify(snap);
      this.scheduleNext(300);
      return;
    }

    if (typeof snap.health === "number" && snap.health <= 6) {
      this.speedScale = 0.65;
      autonomousCoordinator.recordDecision("local", "survival_danger", "cautious_move", "Salud baja: reduciendo velocidad");
    }

    const activeTask = autonomousCoordinator.getActiveTask();
    if (activeTask && activeTask.type === "navigate" && activeTask.target) {
      this.targetCoord = activeTask.target;
    }

    // Periodic environment scan during exploration without fixed step limit
    if (this.stepsTaken > 0 && this.stepsTaken % 4 === 0) {
      this.sampleExplorationEnvironment(snap);
    }

    switch (this.state) {
      case "PAUSED":
        return;

      case "NAVIGATING":
        this.handleNavigatingState(snap);
        break;

      case "IDLE":
        this.handleIdleState(snap);
        break;

      case "EXPLORING":
        this.executeDirectionalStep(snap, "forward");
        break;

      case "CLIMBING":
        this.handleClimbingState(snap);
        break;

      case "AVOIDING":
        this.handleAvoidingState(snap);
        break;

      case "TURNING":
        this.handleTurningState(snap);
        break;

      case "STUCK":
        this.state = "RECOVERING";
        this.lastAction = "Ejecutando recuperación avanzada 2.7";
        this.notify(snap);
        this.scheduleNext(140);
        break;

      case "RECOVERING":
        this.handleRecoveringState(snap);
        break;

      default:
        this.state = "IDLE";
        this.scheduleNext(320);
        break;
    }
  }

  private handleIdleState(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (this.targetCoord) {
      this.state = "NAVIGATING";
      this.scheduleNext(100);
      return;
    }

    const probe = this.probeDirection(snap.position, snap.camera.yawDeg, 1.3);
    if (probe.kind === "hazard" || probe.kind === "dropoff" || probe.kind === "water") {
      this.obstacleDetected = probe.label;
      this.state = "AVOIDING";
      this.lastAction = `Evitando ${probe.label}`;
      if (probe.kind === "hazard" || probe.kind === "dropoff") {
        autonomousMemory.recordDangerZone(
          probe.label,
          snap.position,
          probe.kind === "hazard" ? "high" : "medium",
          snap.dimension
        );
      }
      this.notify(snap);
      this.scheduleNext(140);
      return;
    }

    if (probe.kind === "step_up") {
      this.obstacleDetected = probe.label;
      this.state = "CLIMBING";
      this.lastAction = `Subiendo ${probe.label}`;
      this.notify(snap);
      this.scheduleNext(120);
      return;
    }

    if (probe.kind === "wall") {
      this.obstacleDetected = probe.label;
      this.markHeadingBlocked(snap.camera.yawDeg);
      this.state = "TURNING";
      this.lastAction = `Camino bloqueado (${probe.label}), buscando salida`;
      this.notify(snap);
      this.scheduleNext(150);
      return;
    }

    this.obstacleDetected = null;
    if (this.consecutiveExploreSteps >= 5 || Math.random() < 0.18) {
      this.state = "TURNING";
      this.lastAction = "Ajustando rumbo hacia zona no explorada";
      this.notify(snap);
      this.scheduleNext(160);
    } else {
      this.state = "EXPLORING";
      this.executeDirectionalStep(snap, "forward");
    }
  }

  private handleNavigatingState(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (!this.targetCoord) {
      this.state = "IDLE";
      this.scheduleNext(180);
      return;
    }

    const metrics = computeEuclideanDistance(snap.position, this.targetCoord);
    const tol = Math.max(0.8, this.targetCoord.tolerance ?? 2.0);
    const yOk = this.targetCoord.y === undefined || Math.abs(metrics.vertical) <= Math.max(2.5, tol + 1.0);

    // Record breadcrumb waypoint
    const lastWp = this.routeWaypoints[this.routeWaypoints.length - 1];
    if (!lastWp || Math.hypot(snap.position.x - lastWp.x, snap.position.z - lastWp.z) >= 8) {
      this.routeWaypoints.push({ ...snap.position });
      if (this.routeWaypoints.length > 12) this.routeWaypoints.shift();
    }

    // ONLY declare arrival when verified real coordinates match Euclidean distance within tolerance
    if (metrics.horizontal <= tol && yOk) {
      const doneLabel = `Llegada verificada (${metrics.horizontal.toFixed(2)}b <= ${tol.toFixed(1)}b) a (${Math.round(this.targetCoord.x)}, ${Math.round(this.targetCoord.z)})`;
      if (this.routeOrigin) {
        autonomousMemory.recordExploredRoute(
          this.routeOrigin,
          { x: this.targetCoord.x, z: this.targetCoord.z },
          snap.dimension || "overworld",
          this.routeWaypoints,
          this.targetCoord.label || "navigation_route",
          true
        );
      }
      this.targetCoord = null;
      this.routeOrigin = null;
      this.routeWaypoints = [];
      this.stuckCount = 0;
      this.stuckAnchorPos = null;
      this.state = "IDLE";
      this.lastAction = doneLabel;
      autonomousCoordinator.completeActiveTask(doneLabel);
      this.notify(snap);
      this.scheduleNext(260);
      return;
    }

    // Align camera toward (targetCoord.x, targetCoord.z)
    const dx = this.targetCoord.x - snap.position.x;
    const dz = this.targetCoord.z - snap.position.z;
    const desiredYawDeg = (Math.atan2(-dx, -dz) * 180) / Math.PI;
    const yawTurn = normalizeDeg(snap.camera.yawDeg - desiredYawDeg);
    if (Math.abs(yawTurn) > 10) {
      const stepTurn = Math.max(-75, Math.min(75, yawTurn));
      this.applyYawTurn(stepTurn);
      this.lastAction = `Alineando hacia (${Math.round(this.targetCoord.x)}, ${Math.round(this.targetCoord.z)}) (${metrics.horizontal.toFixed(1)}b)`;
      this.notify(snap);
      this.scheduleNext(160);
      return;
    }

    const probe = this.probeDirection(snap.position, snap.camera.yawDeg, 1.3);
    if (probe.kind === "step_up") {
      this.obstacleDetected = probe.label;
      this.handleClimbingState(snap);
      return;
    }
    if (probe.kind === "hazard" || probe.kind === "dropoff" || probe.kind === "wall") {
      this.obstacleDetected = probe.label;
      const bestOff = this.pickBestClearAngle(snap.position, snap.camera.yawDeg, snap.dimension);
      if (probe.kind === "wall" && this.stuckCount >= 2) {
        this.state = "RECOVERING";
        this.scheduleNext(120);
        return;
      }
      this.applyYawTurn(Math.max(-65, Math.min(65, bestOff)));
      this.lastAction = `Rodeando ${probe.label} (faltan ${metrics.horizontal.toFixed(1)}b)`;
      this.notify(snap);
      this.executeDirectionalStep(snap, bestOff >= 0 ? "right" : "left", 420);
      return;
    }

    const stepMs = Math.max(260, Math.min(820, Math.round((metrics.horizontal / 5.5) * 1000)));
    this.speedScale = metrics.horizontal < 3.5 ? 0.65 : 0.95;
    this.executeDirectionalStep(snap, "forward", stepMs);
  }

  private executeDirectionalStep(
    snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>,
    direction: "forward" | "backward" | "left" | "right",
    requestedDurationMs = 720
  ) {
    if (!this.bindings || !this.active || this.paused) return;
    if (!autonomousCoordinator.acquireMovementLease("local_agent", requestedDurationMs + 500)) {
      this.state = "PAUSED";
      this.scheduleNext(280);
      return;
    }

    const startPos = { ...snap.position };
    const durationMs = Math.max(200, Math.min(950, requestedDurationMs));

    const speed = Math.max(0.4, Math.min(1.0, this.speedScale));
    let vx = 0;
    let vy = 0;
    if (direction === "forward") vy = speed;
    else if (direction === "backward") vy = -speed;
    else if (direction === "left") vx = -speed;
    else if (direction === "right") vx = speed;

    this.bindings.setMoveVector(vx, vy);
    this.recordHeading(snap.camera.yawDeg);
    this.lastAction =
      direction === "forward"
        ? `Avanzando (${Math.round(speed * 100)}%)`
        : `Moviendo (${direction})`;
    this.notify(snap);

    this.subStepTimer = setTimeout(() => {
      this.subStepTimer = null;
      if (!this.active || this.paused || !this.bindings) {
        this.releaseMotors();
        return;
      }

      this.bindings.setMoveVector(0, 0);
      autonomousCoordinator.releaseMovementLease("local_agent");

      const endSnap = this.bindings.getPlayerState();
      const endPos = endSnap?.position ?? startPos;
      const check = this.updateStuckOnProgress(startPos, endPos, endSnap?.camera.yawDeg ?? snap.camera.yawDeg);

      if (check.isStuck) {
        this.consecutiveExploreSteps = 0;
        if (this.stuckCount >= 2) {
          this.state = "STUCK";
          this.lastAction = `Atasco real detectado (stuck=${this.stuckCount}, Δ=${check.distMoved.toFixed(2)}b)`;
          autonomousCoordinator.recordDecision(
            "local",
            autonomousCoordinator.isManualGoalLocked() ? "manual_goal" : "stuck_recovery",
            "stuck_detected",
            this.lastAction
          );
        } else {
          this.state = "CLIMBING";
          this.lastAction = "Obstáculo detectado, probando salto";
        }
      } else {
        this.stepsTaken += 1;
        this.consecutiveExploreSteps += 1;
        this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
        this.lastAction = `Avance real +${check.distMoved.toFixed(2)}b${Math.abs(check.dy) > 0.35 ? ` ΔY:${check.dy.toFixed(1)}` : ""} (#${this.stepsTaken})`;
        autonomousCoordinator.recordDecision(
          "local",
          autonomousCoordinator.isManualGoalLocked()
            ? "manual_goal"
            : this.targetCoord
              ? "task_execution"
              : "autonomous_exploration",
          "step_ok",
          this.lastAction
        );
      }

      this.notify(endSnap);
      this.scheduleNext(240);
    }, durationMs);
  }

  private handleClimbingState(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (!this.bindings || !this.active || this.paused) return;
    if (!autonomousCoordinator.acquireMovementLease("local_agent", 1000)) return;

    const startPos = { ...snap.position };
    this.bindings.setMoveVector(0, Math.max(0.75, this.speedScale));
    this.bindings.setJumping(true);
    this.lastAction = "Salto inteligente sobre desnivel";
    this.notify(snap);

    this.subStepTimer = setTimeout(() => {
      this.subStepTimer = null;
      if (!this.active || this.paused || !this.bindings) {
        this.releaseMotors();
        return;
      }
      this.bindings.setJumping(false);
      this.bindings.setMoveVector(0, 0);
      autonomousCoordinator.releaseMovementLease("local_agent");

      const endSnap = this.bindings.getPlayerState();
      const endPos = endSnap?.position ?? startPos;
      const moved = Math.hypot(endPos.x - startPos.x, endPos.z - startPos.z);
      const climbed = endPos.y - startPos.y;

      if (moved > 0.28 || climbed > 0.45) {
        this.stuckCount = 0;
        this.stuckAnchorPos = null;
        this.stepsTaken += 1;
        this.obstacleDetected = null;
        autonomousMemory.recordObstacleSolution("1_block_step_ahead", "jump_forward_step", "ok", endPos);
        this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
        this.lastAction = `Escalón superado (+${moved.toFixed(2)}b, ΔY:${climbed.toFixed(1)})`;
      } else {
        this.stuckCount += 1;
        this.state = this.stuckCount >= 2 ? "RECOVERING" : "TURNING";
        this.lastAction = "Salto insuficiente, iniciando recuperación";
      }

      this.notify(endSnap);
      this.scheduleNext(250);
    }, 520);
  }

  private handleAvoidingState(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (!this.bindings || !this.active || this.paused) return;
    if (!autonomousCoordinator.acquireMovementLease("local_agent", 900)) return;

    this.speedScale = 0.65;
    this.bindings.setMoveVector(0, -0.7);
    this.lastAction = `Retrocediendo de ${this.obstacleDetected || "riesgo"}`;
    this.notify(snap);

    this.subStepTimer = setTimeout(() => {
      this.subStepTimer = null;
      if (!this.active || this.paused || !this.bindings) {
        this.releaseMotors();
        return;
      }
      this.bindings.setMoveVector(0, 0);
      autonomousCoordinator.releaseMovementLease("local_agent");

      const endSnap = this.bindings.getPlayerState() || snap;
      const bestAngle = this.pickBestClearAngle(endSnap.position, endSnap.camera.yawDeg, endSnap.dimension);
      this.applyYawTurn(bestAngle);
      this.recoveryCount += 1;
      autonomousCoordinator.recordRecovery(
        `Evasión de ${this.obstacleDetected || "riesgo"} (${bestAngle}°)`,
        "avoid_backoff",
        true,
        endSnap.position
      );
      this.obstacleDetected = null;
      this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
      this.speedScale = 0.88;
      this.lastAction = `Ruta segura elegida (${bestAngle > 0 ? "+" : ""}${bestAngle}°)`;
      this.notify(endSnap);
      this.scheduleNext(260);
    }, 360);
  }

  private handleTurningState(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (!this.bindings || !this.active || this.paused) return;

    const angleDeg = this.pickBestClearAngle(snap.position, snap.camera.yawDeg, snap.dimension);
    this.applyYawTurn(angleDeg);
    this.consecutiveExploreSteps = 0;
    this.obstacleDetected = null;
    this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
    this.lastAction = `Giro inteligente ${angleDeg > 0 ? "+" : ""}${angleDeg}°`;
    this.notify(snap);
    this.scheduleNext(260);
  }

  private handleRecoveringState(snap: NonNullable<ReturnType<AutonomousGameBindings["getPlayerState"]>>) {
    if (!this.bindings || !this.active || this.paused) return;
    if (!autonomousCoordinator.acquireMovementLease("local_agent", 1300)) return;

    this.recoveryCount += 1;
    const beforePos = { ...snap.position };
    const probe = this.probeDirection(snap.position, snap.camera.yawDeg, 1.25);

    // Strategy A: Safe block break when blocked by non-protected solid wall and hook is available
    if (
      probe.kind === "wall" &&
      probe.blockPos &&
      this.bindings.breakBlock &&
      probe.blockId !== undefined &&
      !PROTECTED_RECOVERY_BREAK_IDS.has(probe.blockId)
    ) {
      const brk = this.bindings.breakBlock(probe.blockPos);
      if (brk.ok) {
        this.bindings.setMoveVector(0, 0.75);
        this.lastAction = `Desatasco: bloque seguro picado en (${probe.blockPos.x},${probe.blockPos.y},${probe.blockPos.z})`;
        this.notify(snap);

        this.subStepTimer = setTimeout(() => {
          this.subStepTimer = null;
          if (!this.active || this.paused || !this.bindings) {
            this.releaseMotors();
            return;
          }
          this.bindings.setMoveVector(0, 0);
          autonomousCoordinator.releaseMovementLease("local_agent");
          const afterSnap = this.bindings.getPlayerState() || snap;
          const delta = Math.hypot(afterSnap.position.x - beforePos.x, afterSnap.position.z - beforePos.z);
          const verified = delta >= 0.25;
          if (verified) {
            this.stuckCount = 0;
            this.stuckAnchorPos = null;
            this.obstacleDetected = null;
          }
          autonomousMemory.recordObstacleSolution("wall_blocked_ahead", "safe_break_and_step", verified ? "ok" : "fail", afterSnap.position);
          autonomousCoordinator.recordRecovery(`Rotura segura de obstáculo (Δ=${delta.toFixed(2)}b)`, "safe_break", verified, afterSnap.position);
          this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
          this.notify(afterSnap);
          this.scheduleNext(280);
        }, 420);
        return;
      }
    }

    // Strategy B: Pillar / staircase step-up when vertical rise is needed or stuck inside pit
    const needsElevation =
      (this.targetCoord?.y !== undefined && this.targetCoord.y - snap.position.y >= 1.5) || this.stuckCount >= 3;
    if (needsElevation && this.bindings.placeBlockAt) {
      const feetY = Math.round(snap.position.y - 1.45);
      const px = Math.round(snap.position.x);
      const pz = Math.round(snap.position.z);
      const headClear = !this.bindings.getBlockAt?.(px, feetY + 2, pz)?.solid;
      if (headClear) {
        this.bindings.setJumping(true);
        this.lastAction = "Desatasco vertical: salto y bloque de apoyo";
        this.notify(snap);

        this.subStepTimer = setTimeout(() => {
          this.subStepTimer = null;
          if (!this.active || this.paused || !this.bindings) {
            this.releaseMotors();
            return;
          }
          const placed = this.bindings.placeBlockAt?.({ x: px, y: feetY, z: pz });
          this.bindings.setJumping(false);
          autonomousCoordinator.releaseMovementLease("local_agent");
          const afterSnap = this.bindings.getPlayerState() || snap;
          const climbed = afterSnap.position.y - beforePos.y;
          const verified = Boolean(placed?.ok) || climbed >= 0.6;
          if (verified) {
            this.stuckCount = 0;
            this.stuckAnchorPos = null;
            this.obstacleDetected = null;
          }
          autonomousMemory.recordObstacleSolution("trapped_in_hole", "pillar_step_up", verified ? "ok" : "fail", afterSnap.position);
          autonomousCoordinator.recordRecovery(`Elevación vertical (ΔY=${climbed.toFixed(2)}b)`, "pillar_step_up", verified, afterSnap.position);
          this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
          this.notify(afterSnap);
          this.scheduleNext(300);
        }, 280);
        return;
      }
    }

    // Strategy C: Strafe + jump flank when first stuck
    if (this.stuckCount <= 2) {
      const strafeDir = this.lastTurnSign > 0 ? 0.75 : -0.75;
      this.bindings.setMoveVector(strafeDir, 0.7);
      this.bindings.setJumping(true);
      this.lastAction = "Desatasco: flanqueo + salto lateral";
      this.notify(snap);

      this.subStepTimer = setTimeout(() => {
        this.subStepTimer = null;
        if (!this.active || this.paused || !this.bindings) {
          this.releaseMotors();
          return;
        }
        this.bindings.setJumping(false);
        this.bindings.setMoveVector(0, 0);
        autonomousCoordinator.releaseMovementLease("local_agent");
        const afterSnap = this.bindings.getPlayerState() || snap;
        const delta = Math.hypot(afterSnap.position.x - beforePos.x, afterSnap.position.z - beforePos.z);
        const climbed = afterSnap.position.y - beforePos.y;
        const verified = delta >= 0.3 || climbed >= 0.45;
        if (verified) {
          this.stuckCount = 0;
          this.stuckAnchorPos = null;
          this.obstacleDetected = null;
        }
        autonomousCoordinator.recordRecovery(`Flanqueo lateral (Δ=${delta.toFixed(2)}b)`, "strafe_jump", verified, afterSnap.position);
        this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
        this.notify(afterSnap);
        this.scheduleNext(280);
      }, 460);
      return;
    }

    // Strategy D: Back up and find alternative path via widest clear angle
    this.bindings.setMoveVector(0, -0.8);
    this.lastAction = "Desatasco 2.7: retroceso y ruta alternativa";
    this.notify(snap);

    this.subStepTimer = setTimeout(() => {
      this.subStepTimer = null;
      if (!this.active || this.paused || !this.bindings) {
        this.releaseMotors();
        return;
      }
      this.bindings.setMoveVector(0, 0);
      autonomousCoordinator.releaseMovementLease("local_agent");

      const afterSnap = this.bindings.getPlayerState() || snap;
      const escapeAngle = this.pickBestClearAngle(afterSnap.position, afterSnap.camera.yawDeg, afterSnap.dimension);
      const wideAngle = Math.abs(escapeAngle) < 85 ? (escapeAngle >= 0 ? 105 : -105) : escapeAngle;
      this.applyYawTurn(wideAngle);

      const delta = Math.hypot(afterSnap.position.x - beforePos.x, afterSnap.position.z - beforePos.z);
      const verified = delta >= 0.25;
      if (verified) {
        this.stuckCount = 0;
        this.stuckAnchorPos = null;
      }
      this.consecutiveExploreSteps = 0;
      this.obstacleDetected = null;
      autonomousCoordinator.recordRecovery(`Ruta alternativa ${wideAngle}° (Δ=${delta.toFixed(2)}b)`, "back_up_wide_turn", verified, afterSnap.position);
      autonomousMemory.recordObstacleSolution("wall_blocked_ahead", `escape_turn_${wideAngle}`, verified ? "ok" : "fail", afterSnap.position);

      this.state = this.targetCoord ? "NAVIGATING" : "IDLE";
      this.lastAction = `Ruta alternativa (${wideAngle > 0 ? "+" : ""}${wideAngle}°)`;
      this.notify(afterSnap);
      this.scheduleNext(320);
    }, 440);
  }
}

export const autonomousAgent = new AutonomousAgentController();
