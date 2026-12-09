export interface SessionActionRecord {
  tool: string;
  ok: boolean;
  summary: string;
  timestamp: number;
}

export interface SessionLocationRecord {
  x: number;
  y: number;
  z: number;
  dimension: string;
  timestamp: number;
}

export interface SessionResourceRecord {
  name: string;
  id: number;
  x: number;
  y: number;
  z: number;
  distance: number;
  lastSeenAt: number;
}

export interface SessionObstacleRecord {
  description: string;
  x: number;
  y: number;
  z: number;
  timestamp: number;
}

export interface SessionMemorySnapshot {
  sessionKey: string | null;
  worldId: string | null;
  startedAt: number | null;
  lastKnownPosition: { x: number; y: number; z: number; dimension: string } | null;
  locationsVisited: SessionLocationRecord[];
  observedResources: SessionResourceRecord[];
  knownObstacles: SessionObstacleRecord[];
  recentActions: SessionActionRecord[];
  currentObjective: string | null;
  lastFailedAction: { tool: string; error: string; timestamp: number } | null;
}

const MAX_LOCATIONS = 32;
const MAX_RESOURCES = 30;
const MAX_OBSTACLES = 20;
const MAX_ACTIONS = 32;

class McpSessionMemory {
  private sessionKey: string | null = null;
  private worldId: string | null = null;
  private startedAt: number | null = null;
  private lastKnownPosition: { x: number; y: number; z: number; dimension: string } | null = null;
  private locationsVisited: SessionLocationRecord[] = [];
  private observedResources = new Map<number, SessionResourceRecord>();
  private knownObstacles: SessionObstacleRecord[] = [];
  private recentActions: SessionActionRecord[] = [];
  private currentObjective: string | null = null;
  private lastFailedAction: { tool: string; error: string; timestamp: number } | null = null;

  ensureSession(sessionKey: string | null, worldId?: string | null) {
    const cleanKey = sessionKey || null;
    const cleanWorld = worldId ?? this.worldId;
    if (cleanKey !== this.sessionKey || (worldId !== undefined && worldId !== this.worldId)) {
      this.reset();
      this.sessionKey = cleanKey;
      this.worldId = cleanWorld || null;
      this.startedAt = cleanKey ? Date.now() : null;
    }
  }

  reset() {
    this.sessionKey = null;
    this.worldId = null;
    this.startedAt = null;
    this.lastKnownPosition = null;
    this.locationsVisited = [];
    this.observedResources.clear();
    this.knownObstacles = [];
    this.recentActions = [];
    this.currentObjective = null;
    this.lastFailedAction = null;
  }

  recordPosition(pos: { x: number; y: number; z: number } | null | undefined, dimension = "overworld") {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return;
    const x = Number(pos.x.toFixed(2));
    const y = Number(pos.y.toFixed(2));
    const z = Number(pos.z.toFixed(2));
    this.lastKnownPosition = { x, y, z, dimension };

    const last = this.locationsVisited[this.locationsVisited.length - 1];
    const farEnough =
      !last ||
      last.dimension !== dimension ||
      Math.hypot(x - last.x, z - last.z) >= 4.0;
    if (farEnough) {
      this.locationsVisited.push({ x, y, z, dimension, timestamp: Date.now() });
      if (this.locationsVisited.length > MAX_LOCATIONS) {
        this.locationsVisited.shift();
      }
    }
  }

  recordObservedResources(resources: Array<{ id: number; name: string; position: { x: number; y: number; z: number }; distance: number }>) {
    if (!Array.isArray(resources)) return;
    const now = Date.now();
    for (const r of resources) {
      if (!r || typeof r.id !== "number" || !r.position) continue;
      if (this.observedResources.size >= MAX_RESOURCES && !this.observedResources.has(r.id)) {
        const oldestKey = this.observedResources.keys().next().value;
        if (oldestKey !== undefined) this.observedResources.delete(oldestKey);
      }
      this.observedResources.set(r.id, {
        id: r.id,
        name: String(r.name || r.id),
        x: r.position.x,
        y: r.position.y,
        z: r.position.z,
        distance: r.distance,
        lastSeenAt: now,
      });
    }
  }

  recordObstacle(description: string, pos: { x: number; y: number; z: number }) {
    const cleanDesc = description.slice(0, 100);
    const exists = this.knownObstacles.some(
      (o) => o.x === pos.x && o.y === pos.y && o.z === pos.z && o.description === cleanDesc
    );
    if (exists) return;
    this.knownObstacles.push({
      description: cleanDesc,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      z: Math.round(pos.z),
      timestamp: Date.now(),
    });
    if (this.knownObstacles.length > MAX_OBSTACLES) {
      this.knownObstacles.shift();
    }
  }

  recordAction(tool: string, ok: boolean, summary: string) {
    const now = Date.now();
    this.recentActions.push({
      tool,
      ok,
      summary: summary.slice(0, 140),
      timestamp: now,
    });
    if (this.recentActions.length > MAX_ACTIONS) {
      this.recentActions.shift();
    }
    if (!ok) {
      this.lastFailedAction = {
        tool,
        error: summary.slice(0, 180),
        timestamp: now,
      };
    }
  }

  setObjective(objective: string | null) {
    this.currentObjective = objective ? objective.slice(0, 140) : null;
  }

  getSnapshot(): SessionMemorySnapshot {
    return {
      sessionKey: this.sessionKey,
      worldId: this.worldId,
      startedAt: this.startedAt,
      lastKnownPosition: this.lastKnownPosition,
      locationsVisited: [...this.locationsVisited],
      observedResources: Array.from(this.observedResources.values()),
      knownObstacles: [...this.knownObstacles],
      recentActions: [...this.recentActions],
      currentObjective: this.currentObjective,
      lastFailedAction: this.lastFailedAction,
    };
  }
}

export const mcpSessionMemory = new McpSessionMemory();
