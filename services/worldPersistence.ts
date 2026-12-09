import { EquippedArmorState, Vector3D, WorldDropData, WorldWaypoint } from "../types";
import type { EnchantmentId } from "./enchantments";

export interface Profile {
  username: string;
  pin: string; // PIN or simple password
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
  updatedAt?: number;
}

export interface World {
  id: string;
  name: string;
  creator: string; // Creator's username, email, ID or "Invitado" (Guest)
  creatorName?: string; // Display name
  createdAt: number;
  playerPos: Vector3D;
  gameMode: "creative" | "survival" | "adventure" | "spectator";
  worldType: "flat" | "normal" | "edge_farlands" | "infdev" | "debug";
  seed?: number;
  edits: Record<string, number>; // Key: "x,y,z", Value: BlockType (0 for air)
  blockColors?: Record<string, string>; // Key: "x,y,z", Value: "#RRGGBB" custom block color
  survivalInventory?: Record<number, number>;
  chestInventories?: Record<string, Record<number, number>>;
  furnaceStates?: Record<string, FurnaceStateSnapshot>;
  worldDrops?: WorldDropData[];
  toolEnchantments?: Record<number, EnchantmentId[]>;
  equippedArmor?: EquippedArmorState;
  waypoints?: WorldWaypoint[];
}

const PROFILES_KEY = "infdev_profiles_v1";
const WORLDS_KEY = "infdev_worlds_v1";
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
    const raw = localStorage.getItem(WORLDS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.error("Error loading worlds", e);
    return [];
  }
}

export function saveWorlds(worlds: World[]): void {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  pendingSaveWorldsRef = null;
  try {
    // Sort descending by createdAt (most recent first) and keep at most 70
    const sorted = [...worlds].sort((a, b) => b.createdAt - a.createdAt);
    const limited = sorted.slice(0, 70);
    localStorage.setItem(WORLDS_KEY, JSON.stringify(limited));
  } catch (e) {
    console.error("Error saving worlds", e);
  }
}

let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSaveWorldsRef: World[] | null = null;

export function scheduleSaveWorlds(worlds: World[], delayMs = 650): void {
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
  return {
    id: `world_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
    name: "Mi Mundo",
    creator: creator,
    createdAt: Date.now(),
    playerPos: { x: 0, y: 80, z: 0 },
    gameMode: "survival",
    worldType: "normal",
    edits: {},
    survivalInventory: {},
    chestInventories: {},
  };
}
