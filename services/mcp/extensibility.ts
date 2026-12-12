import { McpToolDefinition, ToolCategory } from "./types";

/**
 * INFDEV MOBILE — REMAKE Extensibility Architecture (Bridge Preparation Only)
 *
 * Reserves clean namespaces, versioned module contracts, and memory-bounded payload
 * budgets for future INFDEV MOBILE REMAKE gameplay & Player 2 integrations without
 * modifying game internals or registering unimplemented game tools prematurely.
 */

export type InfdevExtensionNamespace =
  | "infdev.world"
  | "infdev.building"
  | "infdev.inventory"
  | "infdev.entities"
  | "infdev.players"
  | "infdev.multiplayer"
  | "infdev.admin"
  | "infdev.diagnostics"
  | "infdev.player2";

export interface InfdevExtensionSlot {
  namespace: InfdevExtensionNamespace;
  category: ToolCategory;
  title: string;
  description: string;
  targetGameVersion: string;
  status: "reserved" | "bridge_ready" | "mounted";
  maxPayloadBytes: number;
  requiresLiveGameBridge: boolean;
  plannedCapabilities: string[];
  mountedModuleVersion?: string;
  mountedToolsCount: number;
}

export interface InfdevExtensionModule {
  namespace: InfdevExtensionNamespace;
  version: string;
  minProtocolVersion: "2024-11-05" | "2025-03-26" | "2025-06-18";
  requiresLiveGameBridge: boolean;
  tools: McpToolDefinition[];
  onMount?: () => Promise<void> | void;
  onUnmount?: () => Promise<void> | void;
}

export interface InfdevBridgeEnvelope<TPayload = Record<string, unknown>> {
  envelopeVersion: "1.0";
  namespace: InfdevExtensionNamespace;
  action: string;
  sessionId: string;
  requestId: string;
  timestamp: number;
  payload: TPayload;
}

export const ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES = 64 * 1024;

const DEFAULT_SLOTS: InfdevExtensionSlot[] = [
  {
    namespace: "infdev.world",
    category: "world",
    title: "World & Biomes Extension Slot",
    description: "Reserved contract for INFDEV MOBILE REMAKE world streaming, weather, time, and chunk metadata adapters.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["world_snapshot", "biome_query", "chunk_budget_status", "waypoint_sync"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.building",
    category: "building",
    title: "Building & Blueprints Extension Slot",
    description: "Reserved contract for bounded voxel construction, blueprint placement, and structural validation.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["blueprint_validate", "bounded_build_batch", "structure_undo"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.inventory",
    category: "inventory",
    title: "Inventory, Chests & Furnaces Extension Slot",
    description: "Reserved contract for INFDEV MOBILE REMAKE container sync, smelting status, and recipe lookup.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["container_snapshot", "recipe_resolve", "furnace_telemetry"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.entities",
    category: "entities",
    title: "Entities, Villagers & Golems Extension Slot",
    description: "Reserved contract for observing nearby villagers, iron golems, passive mobs, and hostile threats.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["entity_radar", "villager_job_inspect", "golem_patrol_state"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.players",
    category: "player",
    title: "Players Telemetry & State Extension Slot",
    description: "Reserved contract for reading player coordinates, survival vitals, and camera pose on demand.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["player_vitals", "player_pose", "active_effects"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.multiplayer",
    category: "multiplayer",
    title: "Multiplayer & Realms Extension Slot",
    description: "Reserved contract for Realm membership diagnostics, peer presence, and isolated session routing.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["realm_presence", "peer_latency", "session_permissions"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.admin",
    category: "admin",
    title: "Admin & Moderation Extension Slot",
    description: "Reserved contract for confirmation-gated world rules, safe backups, and administrative controls.",
    targetGameVersion: "remake-1.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["rule_audit", "backup_trigger", "moderation_action"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.diagnostics",
    category: "diagnostics",
    title: "Engine & Tablet Diagnostics Extension Slot",
    description: "Reserved contract for 4 GB RAM Android tablet frame-budget, chunk memory, and WebGL diagnostics.",
    targetGameVersion: "remake-1.x",
    status: "bridge_ready",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: false,
    plannedCapabilities: ["tablet_memory_profile", "chunk_mesh_budget", "bridge_roundtrip"],
    mountedToolsCount: 0,
  },
  {
    namespace: "infdev.player2",
    category: "player2",
    title: "ChatGPT Player 2 Companion Extension Slot",
    description: "Reserved contract for future ChatGPT-controlled Player 2 companion with independent action queue and safety bounds.",
    targetGameVersion: "remake-2.x",
    status: "reserved",
    maxPayloadBytes: ANDROID_4GB_MAX_BRIDGE_PAYLOAD_BYTES,
    requiresLiveGameBridge: true,
    plannedCapabilities: ["p2_spawn_despawn", "p2_follow_or_assist", "p2_bounded_task_queue"],
    mountedToolsCount: 0,
  },
];

class InfdevExtensionRegistry {
  private slots = new Map<InfdevExtensionNamespace, InfdevExtensionSlot>();
  private mountedModules = new Map<InfdevExtensionNamespace, InfdevExtensionModule>();

  constructor() {
    for (const slot of DEFAULT_SLOTS) {
      this.slots.set(slot.namespace, { ...slot });
    }
  }

  listSlots(): InfdevExtensionSlot[] {
    return Array.from(this.slots.values());
  }

  getSlot(namespace: InfdevExtensionNamespace): InfdevExtensionSlot | undefined {
    return this.slots.get(namespace);
  }

  validateEnvelope(envelope: InfdevBridgeEnvelope): { ok: boolean; error?: string; byteSize: number } {
    if (!envelope || envelope.envelopeVersion !== "1.0") {
      return { ok: false, error: "Unsupported bridge envelope version", byteSize: 0 };
    }
    if (!this.slots.has(envelope.namespace)) {
      return { ok: false, error: `Unknown extension namespace: ${String(envelope.namespace)}`, byteSize: 0 };
    }
    const serialized = JSON.stringify(envelope);
    const byteSize = Buffer.byteLength(serialized, "utf8");
    const limit = this.slots.get(envelope.namespace)!.maxPayloadBytes;
    if (byteSize > limit) {
      return {
        ok: false,
        error: `Payload exceeds ${limit} bytes budget for ${envelope.namespace} (${byteSize} bytes)`,
        byteSize,
      };
    }
    return { ok: true, byteSize };
  }

  async mountModule(
    module: InfdevExtensionModule,
    registerFn: (tools: McpToolDefinition[]) => void
  ): Promise<{ ok: boolean; error?: string }> {
    const slot = this.slots.get(module.namespace);
    if (!slot) {
      return { ok: false, error: `Unregistered extension slot: ${module.namespace}` };
    }
    if (module.onMount) {
      await module.onMount();
    }
    registerFn(module.tools);
    this.mountedModules.set(module.namespace, module);
    slot.status = "mounted";
    slot.mountedModuleVersion = module.version;
    slot.mountedToolsCount = module.tools.length;
    return { ok: true };
  }

  async unmountModule(
    namespace: InfdevExtensionNamespace,
    unregisterFn: (toolName: string) => void
  ): Promise<boolean> {
    const mod = this.mountedModules.get(namespace);
    const slot = this.slots.get(namespace);
    if (!mod || !slot) return false;
    for (const t of mod.tools) {
      unregisterFn(t.name);
    }
    if (mod.onUnmount) {
      await mod.onUnmount();
    }
    this.mountedModules.delete(namespace);
    slot.status = "reserved";
    slot.mountedModuleVersion = undefined;
    slot.mountedToolsCount = 0;
    return true;
  }
}

export const infdevExtensions = new InfdevExtensionRegistry();
