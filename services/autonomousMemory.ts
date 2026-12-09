// Autonomous Memory 2.7 — Structured, bounded, persistent memory for Infdev Mobile
// Designed for 4GB RAM Android tablets: strict ring-buffer limits, batch checkpoints & throttled persistence.

export type StructureConfidence = "confirmed" | "estimated";
export type GoalLifecycleStatus =
  | "pending"
  | "active"
  | "completed"
  | "failed"
  | "timeout"
  | "cancelled"
  | "paused";

export interface ObjectiveProgressCheckpoint {
  goalId: string;
  completedActions: number;
  totalPlannedActions: number;
  lastConfirmedActionIndex: number;
  lastActionLabel: string;
  lastCoord?: { x: number; y: number; z: number };
  updatedAt: number;
}

export interface MemoryGoalRecord {
  id: string;
  title: string;
  mode: "local" | "gemini" | "hybrid";
  status: GoalLifecycleStatus;
  priority: number;
  createdAt: number;
  updatedAt?: number;
  completedAt?: number;
  durationMs?: number;
  summary?: string;
  lastProgress?: ObjectiveProgressCheckpoint;
}

export interface MemoryConfirmedActionRecord {
  id: string;
  goalId: string;
  index: number;
  tool: string;
  label: string;
  coord?: { x: number; y: number; z: number };
  timestamp: number;
}

export interface MemoryBatchCheckpoint {
  batchId: string;
  goalId: string;
  startIndex: number;
  endIndex: number;
  totalPlanned: number;
  nextCursor: number;
  completedCount: number;
  batchSize: number;
  status: "pending" | "running" | "paused" | "completed" | "failed" | "timeout" | "cancelled";
  lastError?: string;
  updatedAt: number;
}

export interface MemoryFailedTaskRecord {
  id: string;
  taskTitle: string;
  reason: string;
  attempts: number;
  status?: "failed" | "timeout" | "cancelled";
  timestamp: number;
}

export interface MemoryWorkingSolution {
  pattern: string;
  action: string;
  successCount: number;
  lastUsedAt: number;
}

export interface MemoryExploredPlace {
  key: string;
  x: number;
  y: number;
  z: number;
  dimension: string;
  biome: string;
  label: string;
  visitedAt: number;
}

export interface MemoryExploredRoute {
  id: string;
  from: { x: number; z: number };
  to: { x: number; z: number };
  dimension: string;
  waypoints: Array<{ x: number; y: number; z: number }>;
  label: string;
  safe: boolean;
  updatedAt: number;
}

export interface MemoryInterestingPlace {
  key: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  dimension: string;
  biome: string;
  label: string;
  discoveredAt: number;
}

export interface MemoryObstacleSolution {
  obstacle: string;
  solution: string;
  coord?: { x: number; y: number; z: number };
  outcome: "ok" | "fail";
  count: number;
  updatedAt: number;
}

export interface MemoryRecoveryEntry {
  reason: string;
  strategy: string;
  verified: boolean;
  coord?: { x: number; y: number; z: number };
  timestamp: number;
}

export interface MemoryFoundResource {
  name: string;
  id?: number;
  x: number;
  y: number;
  z: number;
  dimension: string;
  quantityHint: number;
  foundAt: number;
}

export interface MemoryDiscoveredStructure {
  kind: string;
  confidence: StructureConfidence;
  x: number;
  y: number;
  z: number;
  dimension: string;
  notes: string;
  discoveredAt: number;
}

export interface MemoryDangerZone {
  reason: string;
  severity: "low" | "medium" | "high";
  x: number;
  y: number;
  z: number;
  radius: number;
  dimension: string;
  recordedAt: number;
}

export interface MemoryExperience {
  source: "local" | "gemini" | "coordinator";
  action: string;
  outcome: "ok" | "fail" | "recover";
  detail: string;
  timestamp: number;
}

export interface MemoryErrorRecord {
  code: string;
  message: string;
  source: "local" | "gemini" | "coordinator" | "mcp";
  timestamp: number;
}

export interface BehaviorPreferences {
  preferredStyle: "balanced" | "miner" | "explorer" | "builder";
  avoidWater: boolean;
  avoidLava: boolean;
  autoClimbSteps: boolean;
  cautiousAtNight: boolean;
  speedScale: number;
}

export interface AutonomousMemory25Snapshot {
  version: "2.5" | "2.7";
  updatedAt: number;
  completedGoals: MemoryGoalRecord[];
  pendingGoals: MemoryGoalRecord[];
  activeObjectives: MemoryGoalRecord[];
  confirmedActions: MemoryConfirmedActionRecord[];
  pendingBatchedActions: MemoryBatchCheckpoint[];
  failedTasks: MemoryFailedTaskRecord[];
  workingSolutions: MemoryWorkingSolution[];
  exploredPlaces: MemoryExploredPlace[];
  exploredRoutes: MemoryExploredRoute[];
  interestingPlaces: MemoryInterestingPlace[];
  foundResources: MemoryFoundResource[];
  discoveredStructures: MemoryDiscoveredStructure[];
  dangerousZones: MemoryDangerZone[];
  obstaclesAndSolutions: MemoryObstacleSolution[];
  recoveries: MemoryRecoveryEntry[];
  behaviorPreferences: BehaviorPreferences;
  experiences: MemoryExperience[];
  recentErrors: MemoryErrorRecord[];
}

const STORAGE_KEY = "infdev_autonomous_memory_27_v1";
const LEGACY_STORAGE_KEY = "infdev_autonomous_memory_25_v1";

const CAPS = {
  completedGoals: 30,
  pendingGoals: 16,
  activeObjectives: 12,
  confirmedActions: 60,
  pendingBatchedActions: 20,
  failedTasks: 24,
  workingSolutions: 24,
  exploredPlaces: 56,
  exploredRoutes: 20,
  interestingPlaces: 32,
  foundResources: 40,
  discoveredStructures: 20,
  dangerousZones: 28,
  obstaclesAndSolutions: 30,
  recoveries: 30,
  experiences: 36,
  recentErrors: 20,
};

function createDefaultSnapshot(): AutonomousMemory25Snapshot {
  return {
    version: "2.7",
    updatedAt: Date.now(),
    completedGoals: [],
    pendingGoals: [],
    activeObjectives: [],
    confirmedActions: [],
    pendingBatchedActions: [],
    failedTasks: [],
    workingSolutions: [
      {
        pattern: "1_block_step_ahead",
        action: "jump_forward_step",
        successCount: 1,
        lastUsedAt: Date.now(),
      },
      {
        pattern: "wall_blocked_ahead",
        action: "probe_left_right_and_turn",
        successCount: 1,
        lastUsedAt: Date.now(),
      },
      {
        pattern: "trapped_in_hole",
        action: "pillar_step_up",
        successCount: 1,
        lastUsedAt: Date.now(),
      },
    ],
    exploredPlaces: [],
    exploredRoutes: [],
    interestingPlaces: [],
    foundResources: [],
    discoveredStructures: [],
    dangerousZones: [],
    obstaclesAndSolutions: [],
    recoveries: [],
    behaviorPreferences: {
      preferredStyle: "balanced",
      avoidWater: true,
      avoidLava: true,
      autoClimbSteps: true,
      cautiousAtNight: true,
      speedScale: 0.9,
    },
    experiences: [],
    recentErrors: [],
  };
}

function hasLocalStorage(): boolean {
  try {
    return typeof globalThis !== "undefined" && typeof (globalThis as any).localStorage !== "undefined";
  } catch {
    return false;
  }
}

class AutonomousMemoryStore {
  private data: AutonomousMemory25Snapshot = createDefaultSnapshot();
  private loaded = false;
  private lastSaveMs = 0;

  private ensureLoaded() {
    if (this.loaded) return;
    this.loaded = true;
    if (!hasLocalStorage()) return;
    try {
      const raw =
        (globalThis as any).localStorage.getItem(STORAGE_KEY) ||
        (globalThis as any).localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<AutonomousMemory25Snapshot>;
      const def = createDefaultSnapshot();
      this.data = {
        version: "2.7",
        updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
        completedGoals: Array.isArray(parsed.completedGoals) ? parsed.completedGoals.slice(-CAPS.completedGoals) : [],
        pendingGoals: Array.isArray(parsed.pendingGoals) ? parsed.pendingGoals.slice(-CAPS.pendingGoals) : [],
        activeObjectives: Array.isArray(parsed.activeObjectives) ? parsed.activeObjectives.slice(-CAPS.activeObjectives) : [],
        confirmedActions: Array.isArray(parsed.confirmedActions) ? parsed.confirmedActions.slice(-CAPS.confirmedActions) : [],
        pendingBatchedActions: Array.isArray(parsed.pendingBatchedActions)
          ? parsed.pendingBatchedActions.slice(-CAPS.pendingBatchedActions)
          : [],
        failedTasks: Array.isArray(parsed.failedTasks) ? parsed.failedTasks.slice(-CAPS.failedTasks) : [],
        workingSolutions:
          Array.isArray(parsed.workingSolutions) && parsed.workingSolutions.length > 0
            ? parsed.workingSolutions.slice(-CAPS.workingSolutions)
            : def.workingSolutions,
        exploredPlaces: Array.isArray(parsed.exploredPlaces) ? parsed.exploredPlaces.slice(-CAPS.exploredPlaces) : [],
        exploredRoutes: Array.isArray(parsed.exploredRoutes) ? parsed.exploredRoutes.slice(-CAPS.exploredRoutes) : [],
        interestingPlaces: Array.isArray(parsed.interestingPlaces)
          ? parsed.interestingPlaces.slice(-CAPS.interestingPlaces)
          : [],
        foundResources: Array.isArray(parsed.foundResources) ? parsed.foundResources.slice(-CAPS.foundResources) : [],
        discoveredStructures: Array.isArray(parsed.discoveredStructures)
          ? parsed.discoveredStructures.slice(-CAPS.discoveredStructures)
          : [],
        dangerousZones: Array.isArray(parsed.dangerousZones) ? parsed.dangerousZones.slice(-CAPS.dangerousZones) : [],
        obstaclesAndSolutions: Array.isArray(parsed.obstaclesAndSolutions)
          ? parsed.obstaclesAndSolutions.slice(-CAPS.obstaclesAndSolutions)
          : [],
        recoveries: Array.isArray(parsed.recoveries) ? parsed.recoveries.slice(-CAPS.recoveries) : [],
        behaviorPreferences: {
          ...def.behaviorPreferences,
          ...(parsed.behaviorPreferences || {}),
        },
        experiences: Array.isArray(parsed.experiences) ? parsed.experiences.slice(-CAPS.experiences) : [],
        recentErrors: Array.isArray(parsed.recentErrors) ? parsed.recentErrors.slice(-CAPS.recentErrors) : [],
      };
    } catch {
      this.data = createDefaultSnapshot();
    }
  }

  public save(force = false): void {
    this.ensureLoaded();
    this.data.updatedAt = Date.now();
    if (!hasLocalStorage()) return;
    const now = Date.now();
    // Throttle disk writes to at most every 1500ms unless forced (low overhead on tablets)
    if (!force && now - this.lastSaveMs < 1500) return;
    this.lastSaveMs = now;
    try {
      (globalThis as any).localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {}
  }

  public reset(): AutonomousMemory25Snapshot {
    this.data = createDefaultSnapshot();
    this.loaded = true;
    this.save(true);
    return this.getSnapshot();
  }

  public getSnapshot(limit?: number): AutonomousMemory25Snapshot {
    this.ensureLoaded();
    const cap = typeof limit === "number" && limit > 0 ? Math.min(60, Math.floor(limit)) : undefined;
    const sliceTail = <T>(arr: T[]) => (cap ? arr.slice(-cap) : [...arr]);
    return {
      version: "2.7",
      updatedAt: this.data.updatedAt,
      completedGoals: sliceTail(this.data.completedGoals),
      pendingGoals: sliceTail(this.data.pendingGoals),
      activeObjectives: sliceTail(this.data.activeObjectives),
      confirmedActions: sliceTail(this.data.confirmedActions),
      pendingBatchedActions: sliceTail(this.data.pendingBatchedActions),
      failedTasks: sliceTail(this.data.failedTasks),
      workingSolutions: sliceTail(this.data.workingSolutions),
      exploredPlaces: sliceTail(this.data.exploredPlaces),
      exploredRoutes: sliceTail(this.data.exploredRoutes),
      interestingPlaces: sliceTail(this.data.interestingPlaces),
      foundResources: sliceTail(this.data.foundResources),
      discoveredStructures: sliceTail(this.data.discoveredStructures),
      dangerousZones: sliceTail(this.data.dangerousZones),
      obstaclesAndSolutions: sliceTail(this.data.obstaclesAndSolutions),
      recoveries: sliceTail(this.data.recoveries),
      behaviorPreferences: { ...this.data.behaviorPreferences },
      experiences: sliceTail(this.data.experiences),
      recentErrors: sliceTail(this.data.recentErrors),
    };
  }

  public updatePreferences(patch: Partial<BehaviorPreferences>): BehaviorPreferences {
    this.ensureLoaded();
    this.data.behaviorPreferences = {
      ...this.data.behaviorPreferences,
      ...patch,
      speedScale:
        typeof patch.speedScale === "number"
          ? Math.max(0.3, Math.min(1.0, Number(patch.speedScale.toFixed(2))))
          : this.data.behaviorPreferences.speedScale,
    };
    this.save();
    return { ...this.data.behaviorPreferences };
  }

  public recordGoalPending(goal: MemoryGoalRecord): void {
    this.ensureLoaded();
    const entry: MemoryGoalRecord = { ...goal, updatedAt: Date.now() };
    this.data.pendingGoals = [...this.data.pendingGoals.filter((g) => g.id !== goal.id), entry].slice(
      -CAPS.pendingGoals
    );
    if (goal.status === "active" || goal.status === "paused" || goal.status === "pending") {
      this.data.activeObjectives = [...this.data.activeObjectives.filter((g) => g.id !== goal.id), entry].slice(
        -CAPS.activeObjectives
      );
    }
    this.save();
  }

  public recordGoalProgress(goalId: string, progress: ObjectiveProgressCheckpoint): void {
    this.ensureLoaded();
    const updateGoal = (list: MemoryGoalRecord[]) =>
      list.map((g) =>
        g.id === goalId ? { ...g, updatedAt: Date.now(), lastProgress: { ...progress } } : g
      );
    this.data.pendingGoals = updateGoal(this.data.pendingGoals);
    this.data.activeObjectives = updateGoal(this.data.activeObjectives);
    this.save();
  }

  public recordGoalStatus(goalId: string, status: GoalLifecycleStatus, summary?: string): void {
    this.ensureLoaded();
    const now = Date.now();
    const match =
      this.data.activeObjectives.find((g) => g.id === goalId) ||
      this.data.pendingGoals.find((g) => g.id === goalId);

    if (status === "completed") {
      if (match) {
        this.recordGoalCompletion({ ...match, status: "completed", completedAt: now, summary });
      }
      return;
    }

    if (status === "cancelled" || status === "failed") {
      this.data.activeObjectives = this.data.activeObjectives.filter((g) => g.id !== goalId);
      this.data.pendingGoals = this.data.pendingGoals.filter((g) => g.id !== goalId);
      if (match) {
        this.recordFailure(match.title, summary || status, 1, goalId, status);
      }
      this.save(true);
      return;
    }

    // paused, active, pending, timeout keep active objective tracked so manual goals are never dropped
    const patchList = (list: MemoryGoalRecord[]) =>
      list.map((g) => (g.id === goalId ? { ...g, status, updatedAt: now, ...(summary ? { summary } : {}) } : g));
    this.data.activeObjectives = patchList(this.data.activeObjectives);
    this.data.pendingGoals = patchList(this.data.pendingGoals);
    this.save();
  }

  public recordGoalCompletion(goal: MemoryGoalRecord): void {
    this.ensureLoaded();
    this.data.pendingGoals = this.data.pendingGoals.filter((g) => g.id !== goal.id);
    this.data.activeObjectives = this.data.activeObjectives.filter((g) => g.id !== goal.id);
    this.data.completedGoals = [
      ...this.data.completedGoals.filter((g) => g.id !== goal.id),
      { ...goal, status: "completed" as const, completedAt: goal.completedAt || Date.now(), updatedAt: Date.now() },
    ].slice(-CAPS.completedGoals);
    this.save(true);
  }

  public recordConfirmedAction(entry: {
    id: string;
    goalId: string;
    index: number;
    tool: string;
    label: string;
    coord?: { x: number; y: number; z: number };
    totalPlannedActions?: number;
  }): boolean {
    this.ensureLoaded();
    const duplicate = this.data.confirmedActions.some(
      (a) => a.id === entry.id || (a.goalId === entry.goalId && a.index === entry.index)
    );
    if (duplicate) return false;

    const record: MemoryConfirmedActionRecord = {
      id: entry.id.slice(0, 80),
      goalId: entry.goalId.slice(0, 80),
      index: entry.index,
      tool: entry.tool.slice(0, 48),
      label: entry.label.slice(0, 100),
      ...(entry.coord ? { coord: { ...entry.coord } } : {}),
      timestamp: Date.now(),
    };
    this.data.confirmedActions.push(record);
    if (this.data.confirmedActions.length > CAPS.confirmedActions) {
      this.data.confirmedActions.shift();
    }

    this.recordGoalProgress(entry.goalId, {
      goalId: entry.goalId,
      completedActions: entry.index + 1,
      totalPlannedActions: entry.totalPlannedActions ?? entry.index + 1,
      lastConfirmedActionIndex: entry.index,
      lastActionLabel: entry.label.slice(0, 100),
      lastCoord: entry.coord,
      updatedAt: record.timestamp,
    });
    return true;
  }

  public hasConfirmedAction(goalId: string, index: number, actionId?: string): boolean {
    this.ensureLoaded();
    return this.data.confirmedActions.some(
      (a) => (actionId && a.id === actionId) || (a.goalId === goalId && a.index === index)
    );
  }

  public saveBatchCheckpoint(checkpoint: MemoryBatchCheckpoint, forcePersist = true): void {
    this.ensureLoaded();
    const idx = this.data.pendingBatchedActions.findIndex((b) => b.batchId === checkpoint.batchId);
    const clean: MemoryBatchCheckpoint = {
      ...checkpoint,
      updatedAt: Date.now(),
    };
    if (idx >= 0) {
      this.data.pendingBatchedActions[idx] = clean;
    } else {
      this.data.pendingBatchedActions.push(clean);
      if (this.data.pendingBatchedActions.length > CAPS.pendingBatchedActions) {
        this.data.pendingBatchedActions.shift();
      }
    }
    this.save(forcePersist);
  }

  public getBatchCheckpoint(batchOrGoalId: string): MemoryBatchCheckpoint | null {
    this.ensureLoaded();
    const found = this.data.pendingBatchedActions.find(
      (b) => b.batchId === batchOrGoalId || b.goalId === batchOrGoalId
    );
    return found ? { ...found } : null;
  }

  public recordFailure(
    taskTitle: string,
    reason: string,
    attempts = 1,
    id = `fail_${Date.now()}`,
    status: "failed" | "timeout" | "cancelled" = "failed"
  ): void {
    this.ensureLoaded();
    this.data.failedTasks.push({
      id,
      taskTitle: taskTitle.slice(0, 100),
      reason: reason.slice(0, 180),
      attempts,
      status,
      timestamp: Date.now(),
    });
    if (this.data.failedTasks.length > CAPS.failedTasks) {
      this.data.failedTasks.shift();
    }
    this.save();
  }

  public recordWorkingSolution(pattern: string, action: string): void {
    this.ensureLoaded();
    const cleanPattern = pattern.slice(0, 64);
    const cleanAction = action.slice(0, 80);
    const existing = this.data.workingSolutions.find(
      (s) => s.pattern === cleanPattern && s.action === cleanAction
    );
    if (existing) {
      existing.successCount += 1;
      existing.lastUsedAt = Date.now();
    } else {
      this.data.workingSolutions.push({
        pattern: cleanPattern,
        action: cleanAction,
        successCount: 1,
        lastUsedAt: Date.now(),
      });
      if (this.data.workingSolutions.length > CAPS.workingSolutions) {
        this.data.workingSolutions.shift();
      }
    }
    this.save();
  }

  public recordObstacleSolution(
    obstacle: string,
    solution: string,
    outcome: "ok" | "fail",
    coord?: { x: number; y: number; z: number }
  ): void {
    this.ensureLoaded();
    const cleanObs = obstacle.slice(0, 64);
    const cleanSol = solution.slice(0, 80);
    const existing = this.data.obstaclesAndSolutions.find(
      (o) => o.obstacle === cleanObs && o.solution === cleanSol
    );
    if (existing) {
      existing.count += 1;
      existing.outcome = outcome;
      if (coord) existing.coord = { ...coord };
      existing.updatedAt = Date.now();
    } else {
      this.data.obstaclesAndSolutions.push({
        obstacle: cleanObs,
        solution: cleanSol,
        coord: coord ? { ...coord } : undefined,
        outcome,
        count: 1,
        updatedAt: Date.now(),
      });
      if (this.data.obstaclesAndSolutions.length > CAPS.obstaclesAndSolutions) {
        this.data.obstaclesAndSolutions.shift();
      }
    }
    if (outcome === "ok") {
      this.recordWorkingSolution(cleanObs, cleanSol);
    }
    this.save();
  }

  public recordRecoveryEntry(
    reason: string,
    strategy: string,
    verified: boolean,
    coord?: { x: number; y: number; z: number }
  ): void {
    this.ensureLoaded();
    this.data.recoveries.push({
      reason: reason.slice(0, 80),
      strategy: strategy.slice(0, 64),
      verified,
      coord: coord ? { ...coord } : undefined,
      timestamp: Date.now(),
    });
    if (this.data.recoveries.length > CAPS.recoveries) {
      this.data.recoveries.shift();
    }
    this.save();
  }

  public recordExploredPlace(pos: { x: number; y: number; z: number }, dimension = "overworld", biome = "overworld", label = "explored"): void {
    this.ensureLoaded();
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return;
    const rx = Math.round(pos.x);
    const ry = Math.round(pos.y);
    const rz = Math.round(pos.z);

    // Deduplicate places within 12 blocks horizontally in the same dimension
    const nearby = this.data.exploredPlaces.find(
      (p) => p.dimension === dimension && Math.hypot(p.x - rx, p.z - rz) < 12
    );
    if (nearby) {
      nearby.visitedAt = Date.now();
      if (label && label !== "explored") nearby.label = label.slice(0, 48);
      if (biome && biome !== "overworld") nearby.biome = biome.slice(0, 32);
      this.save();
      return;
    }

    const key = `${dimension}:${Math.floor(rx / 16)},${Math.floor(rz / 16)}`;
    this.data.exploredPlaces.push({
      key,
      x: rx,
      y: ry,
      z: rz,
      dimension,
      biome: biome.slice(0, 32),
      label: label.slice(0, 48),
      visitedAt: Date.now(),
    });
    if (this.data.exploredPlaces.length > CAPS.exploredPlaces) {
      this.data.exploredPlaces.shift();
    }
    this.save();
  }

  public recordInterestingPlace(
    kind: string,
    pos: { x: number; y: number; z: number },
    dimension = "overworld",
    biome = "overworld",
    label = ""
  ): void {
    this.ensureLoaded();
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return;
    const rx = Math.round(pos.x);
    const ry = Math.round(pos.y);
    const rz = Math.round(pos.z);
    const existing = this.data.interestingPlaces.find(
      (p) => p.dimension === dimension && p.kind === kind && Math.hypot(p.x - rx, p.z - rz) < 16
    );
    if (existing) {
      existing.discoveredAt = Date.now();
      if (label) existing.label = label.slice(0, 64);
      this.save();
      return;
    }
    const key = `${dimension}:${kind}:${Math.floor(rx / 16)},${Math.floor(rz / 16)}`;
    this.data.interestingPlaces.push({
      key,
      kind: kind.slice(0, 32),
      x: rx,
      y: ry,
      z: rz,
      dimension,
      biome: biome.slice(0, 32),
      label: (label || kind).slice(0, 64),
      discoveredAt: Date.now(),
    });
    if (this.data.interestingPlaces.length > CAPS.interestingPlaces) {
      this.data.interestingPlaces.shift();
    }
    this.save();
  }

  public recordExploredRoute(
    from: { x: number; z: number },
    to: { x: number; z: number },
    dimension = "overworld",
    waypoints: Array<{ x: number; y: number; z: number }> = [],
    label = "route",
    safe = true
  ): void {
    this.ensureLoaded();
    const rf = { x: Math.round(from.x), z: Math.round(from.z) };
    const rt = { x: Math.round(to.x), z: Math.round(to.z) };
    const id = `${dimension}:${rf.x},${rf.z}->${rt.x},${rt.z}`;
    const trimmedWaypoints = waypoints.slice(-12).map((w) => ({
      x: Math.round(w.x),
      y: Math.round(w.y),
      z: Math.round(w.z),
    }));
    const idx = this.data.exploredRoutes.findIndex((r) => r.id === id);
    const entry: MemoryExploredRoute = {
      id,
      from: rf,
      to: rt,
      dimension,
      waypoints: trimmedWaypoints,
      label: label.slice(0, 64),
      safe,
      updatedAt: Date.now(),
    };
    if (idx >= 0) {
      this.data.exploredRoutes[idx] = entry;
    } else {
      this.data.exploredRoutes.push(entry);
      if (this.data.exploredRoutes.length > CAPS.exploredRoutes) {
        this.data.exploredRoutes.shift();
      }
    }
    this.save();
  }

  public getExploredZoneCoverage(dimension = "overworld") {
    this.ensureLoaded();
    const chunks = new Set<string>();
    const biomes = new Set<string>();
    for (const p of this.data.exploredPlaces) {
      if (p.dimension !== dimension) continue;
      chunks.add(p.key);
      if (p.biome) biomes.add(p.biome);
    }
    return {
      placesCount: this.data.exploredPlaces.filter((p) => p.dimension === dimension).length,
      uniqueChunkSectors: chunks.size,
      biomesDiscovered: Array.from(biomes),
      interestingPlacesCount: this.data.interestingPlaces.filter((p) => p.dimension === dimension).length,
      routesCount: this.data.exploredRoutes.filter((r) => r.dimension === dimension).length,
    };
  }

  public hasVisitedAreaRecently(pos: { x: number; z: number }, dimension = "overworld", radius = 8, withinMs = 25000): boolean {
    this.ensureLoaded();
    const cutoff = Date.now() - withinMs;
    return this.data.exploredPlaces.some(
      (p) => p.dimension === dimension && p.visitedAt >= cutoff && Math.hypot(p.x - pos.x, p.z - pos.z) <= radius
    );
  }

  public findNearestKnownPlace(
    pos: { x: number; z: number },
    dimension = "overworld",
    labelContains?: string
  ): MemoryExploredPlace | null {
    this.ensureLoaded();
    let best: MemoryExploredPlace | null = null;
    let bestDist = Infinity;
    const q = labelContains?.toLowerCase();
    for (const p of this.data.exploredPlaces) {
      if (p.dimension !== dimension) continue;
      if (q && !p.label.toLowerCase().includes(q) && !p.biome.toLowerCase().includes(q)) continue;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best ? { ...best } : null;
  }

  public recordResource(
    name: string,
    pos: { x: number; y: number; z: number },
    dimension = "overworld",
    quantityHint = 1,
    id?: number
  ): void {
    this.ensureLoaded();
    const rx = Math.round(pos.x);
    const ry = Math.round(pos.y);
    const rz = Math.round(pos.z);
    const existing = this.data.foundResources.find(
      (r) => r.dimension === dimension && r.name === name && Math.hypot(r.x - rx, r.z - rz) < 6
    );
    if (existing) {
      existing.quantityHint = Math.max(existing.quantityHint, quantityHint);
      existing.foundAt = Date.now();
    } else {
      this.data.foundResources.push({
        name: name.slice(0, 40),
        id,
        x: rx,
        y: ry,
        z: rz,
        dimension,
        quantityHint: Math.max(1, Math.round(quantityHint)),
        foundAt: Date.now(),
      });
      if (this.data.foundResources.length > CAPS.foundResources) {
        this.data.foundResources.shift();
      }
    }
    this.save();
  }

  public recordStructure(
    kind: string,
    confidence: StructureConfidence,
    pos: { x: number; y: number; z: number },
    dimension = "overworld",
    notes = ""
  ): void {
    this.ensureLoaded();
    const rx = Math.round(pos.x);
    const ry = Math.round(pos.y);
    const rz = Math.round(pos.z);
    const existing = this.data.discoveredStructures.find(
      (s) => s.dimension === dimension && s.kind === kind && Math.hypot(s.x - rx, s.z - rz) < 16
    );
    if (existing) {
      if (confidence === "confirmed") existing.confidence = "confirmed";
      if (notes) existing.notes = notes.slice(0, 120);
      existing.discoveredAt = Date.now();
    } else {
      this.data.discoveredStructures.push({
        kind: kind.slice(0, 48),
        confidence,
        x: rx,
        y: ry,
        z: rz,
        dimension,
        notes: notes.slice(0, 120),
        discoveredAt: Date.now(),
      });
      if (this.data.discoveredStructures.length > CAPS.discoveredStructures) {
        this.data.discoveredStructures.shift();
      }
    }
    this.recordInterestingPlace(kind, pos, dimension, dimension, notes || kind);
    this.save();
  }

  public recordDangerZone(
    reason: string,
    pos: { x: number; y: number; z: number },
    severity: "low" | "medium" | "high" = "medium",
    dimension = "overworld",
    radius = 5
  ): void {
    this.ensureLoaded();
    const rx = Math.round(pos.x);
    const ry = Math.round(pos.y);
    const rz = Math.round(pos.z);
    const existing = this.data.dangerousZones.find(
      (d) => d.dimension === dimension && Math.hypot(d.x - rx, d.z - rz) <= Math.max(4, d.radius)
    );
    if (existing) {
      existing.reason = reason.slice(0, 80);
      existing.severity = severity;
      existing.recordedAt = Date.now();
    } else {
      this.data.dangerousZones.push({
        reason: reason.slice(0, 80),
        severity,
        x: rx,
        y: ry,
        z: rz,
        radius: Math.max(2, Math.min(16, Math.round(radius))),
        dimension,
        recordedAt: Date.now(),
      });
      if (this.data.dangerousZones.length > CAPS.dangerousZones) {
        this.data.dangerousZones.shift();
      }
    }
    this.save();
  }

  public isPositionNearDanger(pos: { x: number; z: number }, dimension = "overworld", extraMargin = 1): MemoryDangerZone | null {
    this.ensureLoaded();
    // Ignore stale hazard zones older than 10 minutes
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const d of this.data.dangerousZones) {
      if (d.dimension !== dimension || d.recordedAt < cutoff) continue;
      if (Math.hypot(d.x - pos.x, d.z - pos.z) <= d.radius + extraMargin) {
        return { ...d };
      }
    }
    return null;
  }

  public recordExperience(
    source: MemoryExperience["source"],
    action: string,
    outcome: MemoryExperience["outcome"],
    detail: string
  ): void {
    this.ensureLoaded();
    this.data.experiences.push({
      source,
      action: action.slice(0, 64),
      outcome,
      detail: detail.slice(0, 140),
      timestamp: Date.now(),
    });
    if (this.data.experiences.length > CAPS.experiences) {
      this.data.experiences.shift();
    }
    this.save();
  }

  public recordError(code: string, message: string, source: MemoryErrorRecord["source"]): void {
    this.ensureLoaded();
    this.data.recentErrors.push({
      code: code.slice(0, 48),
      message: message.slice(0, 180),
      source,
      timestamp: Date.now(),
    });
    if (this.data.recentErrors.length > CAPS.recentErrors) {
      this.data.recentErrors.shift();
    }
    this.save();
  }

  public getCompactPromptContext() {
    this.ensureLoaded();
    return {
      exploredCount: this.data.exploredPlaces.length,
      activeObjectivesCount: this.data.activeObjectives.length,
      confirmedActionsCount: this.data.confirmedActions.length,
      recentResources: this.data.foundResources.slice(-5).map((r) => `${r.name}@(${r.x},${r.y},${r.z})`),
      dangerZones: this.data.dangerousZones.slice(-4).map((d) => `${d.reason}@(${d.x},${d.z})`),
      confirmedStructures: this.data.discoveredStructures
        .filter((s) => s.confidence === "confirmed")
        .slice(-3)
        .map((s) => `${s.kind}@(${s.x},${s.y},${s.z})`),
      interestingPlaces: this.data.interestingPlaces.slice(-4).map((p) => `${p.kind}@(${p.x},${p.y},${p.z})`),
      recentFailures: this.data.failedTasks.slice(-3).map((f) => `${f.taskTitle}:${f.reason}`),
      preferences: this.data.behaviorPreferences,
    };
  }
}

export const autonomousMemory = new AutonomousMemoryStore();
