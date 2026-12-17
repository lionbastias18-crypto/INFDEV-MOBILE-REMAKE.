import {
  ChunkPresetId,
  CustomModeRules,
  EquippedArmorState,
  MinigameConfig,
  OfficialGameMode,
  Player2PersistedSnapshot,
  Vector3D,
  VillagerPersistedState,
  WorldDifficulty,
  WorldDropData,
  WorldTemplateId,
  WorldWaypoint,
} from "../types";
import type { EnchantmentId } from "./enchantments";
import { idbSaveWorlds, repairWorldRecord } from "./storageEngine";

export interface Profile {
  username: string;
  pin: string; // PIN or simple password
  recoveryCode?: string;
  createdAt?: number;
}

export interface ChestSlotItem {
  id: number;
  count: number;
}

export interface FurnaceStateSnapshot {
  input: number | null;
  inputCount: number;
  fuel: number | null;
  fuelCount: number;
  output: number | null;
  outputCount: number;
  progress: number;
  burnLeft: number;
  burnMax: number;
  xpPending?: number;
  updatedAt?: number;
}

export interface World {
  id: string;
  name: string;
  creator: string; // Creator's username, email, ID or "Invitado" (Guest)
  creatorName?: string; // Display name
  createdAt: number;
  updatedAt?: number;
  revision?: number;
  dirtyLocal?: boolean;
  playerPos: Vector3D;
  gameMode: OfficialGameMode;
  worldType: "flat" | "normal" | "edge_farlands" | "infdev" | "debug";
  seed?: number;
  edits: Record<string, number>; // Key: "x,y,z" or "nether:x,y,z", Value: BlockType (0 for air)
  blockColors?: Record<string, string>; // Key: "x,y,z", Value: "#RRGGBB" custom block color
  survivalInventory?: Record<number, number>;
  chestInventories?: Record<string, Record<number, number>>;
  chestSlots?: Record<string, (ChestSlotItem | null)[]>;
  furnaceStates?: Record<string, FurnaceStateSnapshot>;
  villagerStates?: Record<string, VillagerPersistedState>;
  worldDrops?: WorldDropData[];
  toolEnchantments?: Record<number, EnchantmentId[]>;
  equippedArmor?: EquippedArmorState;
  waypoints?: WorldWaypoint[];
  difficulty?: WorldDifficulty;
  dayNightCycle?: boolean;
  weatherMode?: "dynamic" | "clear" | "rain" | "snow" | "thunderstorm";
  chunkPreset?: ChunkPresetId;
  activeAddons?: string[];
  templateId?: WorldTemplateId;
  biomeProfile?: "default" | "lush" | "frozen" | "arid" | "volcanic" | "alpine";
  boundaryRadius?: number;
  customModeRules?: CustomModeRules;
  minigameConfig?: MinigameConfig;
  hardcoreDead?: boolean;
  player2Snapshot?: Player2PersistedSnapshot | null;
}

const PROFILES_KEY = "infdev_profiles_v1";
const WORLDS_KEY = "infdev_worlds_v1";
const WORLDS_BACKUP_KEY = "infdev_worlds_backup_v1";
const SESSION_KEY = "infdev_session_v1";

export function loadProfiles(): Profile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.error("Error loading profiles", e);
    return [];
  }
}

export function saveProfiles(profiles: Profile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch (e) {
    console.error("Error saving profiles", e);
  }
}

export function loadWorlds(): World[] {
  try {
    const raw = localStorage.getItem(WORLDS_KEY) || localStorage.getItem(WORLDS_BACKUP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: World[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const { world } = repairWorldRecord(parsed[i], i);
      if (world && world.worldType !== "debug") out.push(world);
    }
    return out;
  } catch (e) {
    console.error("Error loading worlds", e);
    return [];
  }
}

/**
 * Saves worlds safely without destructive truncation.
 * Primary large-capacity copy always goes to IndexedDB; localStorage stores as many recent worlds as fit quota cleanly.
 */
export function saveWorlds(worlds: World[]): void {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  pendingSaveWorldsRef = null;

  const cleanWorlds = worlds.filter((w) => w && w.id && w.worldType !== "debug");
  const sorted = [...cleanWorlds].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );

  // Always write full archive to IndexedDB first (no 5MB limit)
  void idbSaveWorlds(sorted);

  if (typeof localStorage === "undefined") return;

  try {
    const json = JSON.stringify(sorted);
    localStorage.setItem(WORLDS_KEY, json);
    try {
      // Keep an emergency rolling copy of the most recently active world
      if (sorted[0]) {
        localStorage.setItem(WORLDS_BACKUP_KEY, JSON.stringify([sorted[0]]));
      }
    } catch {}
  } catch (e) {
    // QuotaExceededError fallback: store recent worlds in localStorage while preserving ALL in IndexedDB
    console.warn("[Storage] localStorage quota hit; preserving full world list in IndexedDB.", e);
    for (let cap = Math.min(sorted.length, 25); cap >= 1; cap = Math.floor(cap / 2)) {
      try {
        localStorage.setItem(WORLDS_KEY, JSON.stringify(sorted.slice(0, cap)));
        break;
      } catch {}
    }
    if (sorted[0]) {
      try {
        localStorage.setItem(
          `infdev_world_emergency_${sorted[0].id}`,
          JSON.stringify(sorted[0])
        );
      } catch {}
    }
  }
}

let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSaveWorldsRef: World[] | null = null;

export function scheduleSaveWorlds(worlds: World[], delayMs = 450): void {
  pendingSaveWorldsRef = worlds;
  if (pendingSaveTimer) return;
  pendingSaveTimer = setTimeout(() => {
    const snap = pendingSaveWorldsRef;
    pendingSaveTimer = null;
    pendingSaveWorldsRef = null;
    if (snap) {
      saveWorlds(snap);
    }
  }, delayMs);
}

export function flushScheduledWorldSave(): void {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  if (pendingSaveWorldsRef) {
    const snap = pendingSaveWorldsRef;
    pendingSaveWorldsRef = null;
    saveWorlds(snap);
  }
}

export function getActiveSession(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch (e) {
    return null;
  }
}

export function setActiveSession(username: string | null): void {
  try {
    if (username) {
      localStorage.setItem(SESSION_KEY, username);
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch (e) {}
}

export function createDefaultWorldForUser(creator: string): World {
  const now = Date.now();
  return {
    id: `world_${now}_${Math.floor(Math.random() * 10000)}`,
    name: "Mi Mundo",
    creator: creator,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    playerPos: { x: 0, y: 80, z: 0 },
    gameMode: "survival",
    worldType: "normal",
    difficulty: "normal",
    dayNightCycle: true,
    weatherMode: "dynamic",
    chunkPreset: "balanced",
    activeAddons: [],
    templateId: "classic_wild",
    biomeProfile: "default",
    boundaryRadius: 1200,
    edits: {},
    blockColors: {},
    survivalInventory: {},
    chestInventories: {},
    furnaceStates: {},
    waypoints: [],
    worldDrops: [],
    toolEnchantments: {},
    equippedArmor: { helmet: null, chestplate: null, leggings: null, boots: null },
  };
}
