import type {
  ChunkPresetId,
  CustomModeRules,
  MinigameConfig,
  OfficialGameMode,
  RecoveryReport,
  WorldBackupSnapshot,
  WorldDifficulty,
  WorldTemplateId,
} from "../types";
import type { ChestSlotItem, World, FurnaceStateSnapshot } from "./worldPersistence";
import { sanitizeVillagerStates } from "./villagerSystem";

const DB_NAME = "infdev_remake_idb_v1";
const DB_VERSION = 1;
const STORE_WORLDS = "worlds";
const STORE_BACKUPS = "world_backups";
const STORE_QUARANTINE = "recovery_vault";
const STORE_KV = "kv_store";

export interface QuarantinedRecord {
  id: string;
  sourceKey: string;
  rawSnippet: string;
  error: string;
  capturedAt: number;
}

const LEGACY_WORLD_KEYS = [
  "infdev_worlds_v1",
  "infdev_worlds_backup_v1",
  "infdev_worlds_emergency_v1",
  "alpha_worlds_v1",
  "minecraft_worlds_v1",
  "minecraft_worlds",
  "worlds",
];

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openIDB(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(STORE_WORLDS)) {
          database.createObjectStore(STORE_WORLDS, { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains(STORE_BACKUPS)) {
          const store = database.createObjectStore(STORE_BACKUPS, { keyPath: "backupId" });
          store.createIndex("worldId", "worldId", { unique: false });
        }
        if (!database.objectStoreNames.contains(STORE_QUARANTINE)) {
          database.createObjectStore(STORE_QUARANTINE, { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains(STORE_KV)) {
          database.createObjectStore(STORE_KV, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function txRun<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | null> {
  return openIDB().then((database) => {
    if (!database) return null;
    return new Promise((resolve) => {
      try {
        const tx = database.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = executor(store);
        let result: T | null = null;
        if (req) {
          req.onsuccess = () => {
            result = req.result ?? null;
          };
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

function getAllFromStore<T>(storeName: string): Promise<T[]> {
  return openIDB().then((database) => {
    if (!database) return [];
    return new Promise((resolve) => {
      try {
        const tx = database.transaction(storeName, "readonly");
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  });
}

export function normalizeGameModeValue(raw: unknown): OfficialGameMode {
  const s = String(raw || "survival").toLowerCase().trim();
  if (s === "creative" || s === "creativo") return "creative";
  if (s === "hardcore" || s === "extremo") return "hardcore";
  if (s === "adventure" || s === "aventura") return "adventure";
  if (s === "spectator" || s === "espectador") return "spectator";
  if (s === "minigames" || s === "minijuegos") return "minigames";
  if (s === "custom" || s === "personalizado") return "custom";
  return "survival";
}

export function normalizeWorldTypeValue(
  raw: unknown
): "flat" | "normal" | "edge_farlands" | "infdev" | "debug" {
  const s = String(raw || "normal").toLowerCase().trim();
  if (s === "flat" || s === "plano") return "flat";
  if (s === "edge_farlands" || s === "farlands") return "edge_farlands";
  if (s === "infdev") return "infdev";
  if (s === "debug") return "debug";
  return "normal";
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function sanitizeInventory(raw: unknown): Record<number, number> {
  const clean: Record<number, number> = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    const qty = Number(v);
    if (Number.isInteger(id) && id > 0 && Number.isFinite(qty) && qty > 0) {
      clean[id] = Math.floor(qty);
    }
  }
  return clean;
}

export function sanitizeChests(raw: unknown): Record<string, Record<number, number>> {
  const out: Record<string, Record<number, number>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [chestKey, bag] of Object.entries(raw as Record<string, unknown>)) {
    if (!chestKey) continue;
    const cleanedBag = sanitizeInventory(bag);
    out[chestKey] = cleanedBag;
  }
  return out;
}

export function sanitizeChestSlotsMap(raw: unknown): Record<string, (ChestSlotItem | null)[]> {
  const out: Record<string, (ChestSlotItem | null)[]> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [chestKey, slotArr] of Object.entries(raw as Record<string, unknown>)) {
    if (!chestKey || !Array.isArray(slotArr)) continue;
    const cleanArr: (ChestSlotItem | null)[] = Array.from({ length: 27 }, () => null);
    for (let i = 0; i < Math.min(27, slotArr.length); i++) {
      const slot = slotArr[i] as any;
      if (!slot || typeof slot !== "object") continue;
      const id = Number(slot.id);
      const count = Math.floor(Number(slot.count));
      if (Number.isInteger(id) && id > 0 && Number.isFinite(count) && count > 0) {
        cleanArr[i] = { id, count: Math.min(64, count) };
      }
    }
    out[chestKey] = cleanArr;
  }
  return out;
}

export function sanitizeFurnaces(raw: unknown): Record<string, FurnaceStateSnapshot> {
  const out: Record<string, FurnaceStateSnapshot> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [fKey, fVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!fKey || !fVal || typeof fVal !== "object") continue;
    const f = fVal as any;
    out[fKey] = {
      input: isFiniteNumber(f.input) ? f.input : null,
      inputCount: isFiniteNumber(f.inputCount) ? Math.max(0, Math.floor(f.inputCount)) : 0,
      fuel: isFiniteNumber(f.fuel) ? f.fuel : null,
      fuelCount: isFiniteNumber(f.fuelCount) ? Math.max(0, Math.floor(f.fuelCount)) : 0,
      output: isFiniteNumber(f.output) ? f.output : null,
      outputCount: isFiniteNumber(f.outputCount) ? Math.max(0, Math.floor(f.outputCount)) : 0,
      progress: isFiniteNumber(f.progress) ? Math.max(0, Math.min(100, f.progress)) : 0,
      burnLeft: isFiniteNumber(f.burnLeft) ? Math.max(0, f.burnLeft) : 0,
      burnMax: isFiniteNumber(f.burnMax) ? Math.max(0, f.burnMax) : 0,
      xpPending: isFiniteNumber(f.xpPending) ? Math.max(0, Math.floor(f.xpPending)) : 0,
      updatedAt: isFiniteNumber(f.updatedAt) ? f.updatedAt : Date.now(),
    };
  }
  return out;
}

export function sanitizeEdits(raw: unknown): Record<string, number> {
  const clean: Record<string, number> = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const [coordKey, blk] of Object.entries(raw as Record<string, unknown>)) {
    if (!coordKey || typeof coordKey !== "string") continue;
    const num = Number(blk);
    if (Number.isInteger(num) && num >= 0 && num <= 512) {
      clean[coordKey] = num;
    }
  }
  return clean;
}

export function sanitizeBlockColors(raw: unknown): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const [coordKey, hex] of Object.entries(raw as Record<string, unknown>)) {
    if (coordKey && typeof hex === "string" && /^#[0-9a-fA-F]{3,8}$/.test(hex.trim())) {
      clean[coordKey] = hex.trim();
    }
  }
  return clean;
}

export function repairWorldRecord(
  raw: any,
  fallbackIndex = 0
): { world: World | null; fixedIssues: string[] } {
  if (!raw || typeof raw !== "object") {
    return { world: null, fixedIssues: ["invalid_world_object"] };
  }
  const fixedIssues: string[] = [];
  const now = Date.now();

  let id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "";
  if (!id) {
    id = `recovered_world_${now}_${fallbackIndex}`;
    fixedIssues.push("missing_id_regenerated");
  }

  let name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "";
  if (!name) {
    name = `Mundo Recuperado #${fallbackIndex + 1}`;
    fixedIssues.push("missing_name_restored");
  }

  const worldType = normalizeWorldTypeValue(raw.worldType);
  const gameMode = normalizeGameModeValue(raw.gameMode);

  const fallbackY = worldType === "flat" ? 58 : worldType === "infdev" ? 70 : 80;
  const rawPos = raw.playerPos;
  const px = isFiniteNumber(rawPos?.x) ? rawPos.x : 0;
  const py = isFiniteNumber(rawPos?.y) ? Math.max(2, Math.min(240, rawPos.y)) : fallbackY;
  const pz = isFiniteNumber(rawPos?.z) ? rawPos.z : 0;
  if (!rawPos || !isFiniteNumber(rawPos.x) || !isFiniteNumber(rawPos.y) || !isFiniteNumber(rawPos.z)) {
    fixedIssues.push("sanitized_player_pos");
  }

  const createdAt = isFiniteNumber(raw.createdAt) && raw.createdAt > 0 ? raw.createdAt : now - fallbackIndex * 1000;
  const updatedAt = isFiniteNumber(raw.updatedAt) && raw.updatedAt >= createdAt ? raw.updatedAt : createdAt;

  const edits = sanitizeEdits(raw.edits);
  const blockColors = sanitizeBlockColors(raw.blockColors);
  const survivalInventory = sanitizeInventory(raw.survivalInventory);
  const chestInventories = sanitizeChests(raw.chestInventories);
  const chestSlots = sanitizeChestSlotsMap(raw.chestSlots);
  const furnaceStates = sanitizeFurnaces(raw.furnaceStates);
  const villagerStates = sanitizeVillagerStates(raw.villagerStates);

  const armor = raw.equippedArmor && typeof raw.equippedArmor === "object"
    ? {
        helmet: isFiniteNumber(raw.equippedArmor.helmet) ? raw.equippedArmor.helmet : null,
        chestplate: isFiniteNumber(raw.equippedArmor.chestplate) ? raw.equippedArmor.chestplate : null,
        leggings: isFiniteNumber(raw.equippedArmor.leggings) ? raw.equippedArmor.leggings : null,
        boots: isFiniteNumber(raw.equippedArmor.boots) ? raw.equippedArmor.boots : null,
      }
    : { helmet: null, chestplate: null, leggings: null, boots: null };

  const worldDrops = Array.isArray(raw.worldDrops)
    ? raw.worldDrops
        .filter((d: any) => d && (isFiniteNumber(d.itemType) || isFiniteNumber(d.blockType)))
        .slice(0, 128)
    : [];

  const waypoints = Array.isArray(raw.waypoints)
    ? raw.waypoints.filter((w: any) => w && typeof w.name === "string" && isFiniteNumber(w.x))
    : [];

  const toolEnchantments: Record<number, any[]> = {};
  if (raw.toolEnchantments && typeof raw.toolEnchantments === "object") {
    for (const [k, list] of Object.entries(raw.toolEnchantments)) {
      const idNum = Number(k);
      if (Number.isInteger(idNum) && Array.isArray(list) && list.length > 0) {
        toolEnchantments[idNum] = list;
      }
    }
  }

  const repaired: World = {
    id,
    name,
    creator: typeof raw.creator === "string" && raw.creator.trim() ? raw.creator : "Invitado",
    creatorName: typeof raw.creatorName === "string" && raw.creatorName.trim() ? raw.creatorName : (typeof raw.creator === "string" ? raw.creator : "Jugador"),
    createdAt,
    updatedAt,
    revision: isFiniteNumber(raw.revision) ? raw.revision : 1,
    dirtyLocal: Boolean(raw.dirtyLocal),
    playerPos: { x: px, y: py, z: pz },
    gameMode,
    worldType,
    seed: isFiniteNumber(raw.seed) ? Math.floor(raw.seed) : Math.abs(id.split("").reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) | 0, 1337)),
    edits,
    blockColors,
    survivalInventory,
    chestInventories,
    chestSlots,
    furnaceStates,
    villagerStates,
    worldDrops,
    toolEnchantments,
    equippedArmor: armor,
    waypoints,
    difficulty: (["peaceful", "easy", "normal", "hard"].includes(raw.difficulty) ? raw.difficulty : "normal") as WorldDifficulty,
    dayNightCycle: typeof raw.dayNightCycle === "boolean" ? raw.dayNightCycle : true,
    weatherMode: ["dynamic", "clear", "rain", "snow", "thunderstorm"].includes(raw.weatherMode) ? raw.weatherMode : "dynamic",
    chunkPreset: (["very_low", "low", "balanced", "high", "very_high", "custom"].includes(raw.chunkPreset) ? raw.chunkPreset : "balanced") as ChunkPresetId,
    activeAddons: Array.isArray(raw.activeAddons) ? raw.activeAddons.filter((a: any) => typeof a === "string") : [],
    templateId: (typeof raw.templateId === "string" ? raw.templateId : "classic_wild") as WorldTemplateId,
    biomeProfile: ["default", "lush", "frozen", "arid", "volcanic", "alpine"].includes(raw.biomeProfile) ? raw.biomeProfile : "default",
    boundaryRadius: isFiniteNumber(raw.boundaryRadius) ? Math.max(64, Math.min(2500, raw.boundaryRadius)) : 1200,
    customModeRules: raw.customModeRules && typeof raw.customModeRules === "object" ? (raw.customModeRules as CustomModeRules) : undefined,
    minigameConfig: raw.minigameConfig && typeof raw.minigameConfig === "object" ? (raw.minigameConfig as MinigameConfig) : undefined,
    hardcoreDead: Boolean(raw.hardcoreDead),
  };

  return { world: repaired, fixedIssues };
}

export function verifyWorldIntegrity(world: World): {
  valid: boolean;
  issues: string[];
  repaired: World;
  fixedCount: number;
} {
  const { world: repaired, fixedIssues } = repairWorldRecord(world);
  const safeWorld = repaired || world;
  const issues = [...fixedIssues];
  if (Object.keys(safeWorld.edits || {}).length !== Object.keys(world.edits || {}).length) {
    issues.push("corrupt_block_edits_pruned");
  }
  return {
    valid: issues.length === 0,
    issues,
    repaired: safeWorld,
    fixedCount: issues.length,
  };
}

function worldRichnessScore(w: World): number {
  const editsCount = Object.keys(w.edits || {}).length;
  const invCount = Object.values(w.survivalInventory || {}).reduce((s, n) => s + (n || 0), 0);
  const chestCount = Object.keys(w.chestInventories || {}).length * 10;
  const wpCount = (w.waypoints || []).length * 5;
  return editsCount * 2 + invCount + chestCount + wpCount;
}

/**
 * Merges two versions of the SAME world (local vs cloud) without destroying unsynced progress.
 */
export function mergeSingleWorldSafe(localW: World | undefined, cloudW: World | undefined): World {
  if (!localW && cloudW) return cloudW;
  if (localW && !cloudW) return localW;
  if (!localW || !cloudW) {
    throw new Error("mergeSingleWorldSafe requires at least one world");
  }

  const localUpdated = localW.updatedAt || localW.createdAt || 0;
  const cloudUpdated = cloudW.updatedAt || cloudW.createdAt || 0;
  const localRev = localW.revision || 0;
  const cloudRev = cloudW.revision || 0;

  const preferLocal =
    Boolean(localW.dirtyLocal) ||
    localUpdated > cloudUpdated ||
    (localUpdated === cloudUpdated && (localRev > cloudRev || worldRichnessScore(localW) >= worldRichnessScore(cloudW)));

  const primary = preferLocal ? localW : cloudW;
  const secondary = preferLocal ? cloudW : localW;

  // Union block edits & colors keeping primary value on shared keys so recent removals or builds survive
  const mergedEdits = { ...(secondary.edits || {}), ...(primary.edits || {}) };
  const mergedColors = { ...(secondary.blockColors || {}), ...(primary.blockColors || {}) };
  const mergedChests = { ...(secondary.chestInventories || {}), ...(primary.chestInventories || {}) };
  const mergedChestSlots = { ...(secondary.chestSlots || {}), ...(primary.chestSlots || {}) };
  const mergedFurnaces = { ...(secondary.furnaceStates || {}), ...(primary.furnaceStates || {}) };
  const mergedVillagers = { ...(secondary.villagerStates || {}), ...(primary.villagerStates || {}) };

  const wpMap = new Map<string, any>();
  for (const w of secondary.waypoints || []) {
    if (w?.id) wpMap.set(w.id, w);
  }
  for (const w of primary.waypoints || []) {
    if (w?.id) wpMap.set(w.id, w);
  }

  const inv = Object.keys(primary.survivalInventory || {}).length > 0
    ? primary.survivalInventory
    : secondary.survivalInventory;

  return {
    ...secondary,
    ...primary,
    updatedAt: Math.max(localUpdated, cloudUpdated, Date.now()),
    revision: Math.max(localRev, cloudRev) + (preferLocal && localW.dirtyLocal ? 1 : 0),
    edits: mergedEdits,
    blockColors: mergedColors,
    chestInventories: mergedChests,
    chestSlots: mergedChestSlots,
    furnaceStates: mergedFurnaces,
    villagerStates: mergedVillagers,
    waypoints: Array.from(wpMap.values()),
    survivalInventory: inv || {},
    toolEnchantments:
      Object.keys(primary.toolEnchantments || {}).length > 0
        ? primary.toolEnchantments
        : secondary.toolEnchantments || {},
    equippedArmor: primary.equippedArmor || secondary.equippedArmor,
    worldDrops:
      Array.isArray(primary.worldDrops) && primary.worldDrops.length > 0
        ? primary.worldDrops
        : secondary.worldDrops || [],
    dirtyLocal: Boolean(localW.dirtyLocal),
  };
}

export function mergeWorldsSafe(localWorlds: World[], cloudWorlds: World[]): World[] {
  const byId = new Map<string, World>();
  for (const lw of localWorlds) {
    if (!lw?.id) continue;
    const repaired = repairWorldRecord(lw).world;
    if (repaired) byId.set(repaired.id, repaired);
  }
  for (const cw of cloudWorlds) {
    if (!cw?.id) continue;
    const repairedCloud = repairWorldRecord(cw).world;
    if (!repairedCloud) continue;
    const existingLocal = byId.get(repairedCloud.id);
    if (!existingLocal) {
      byId.set(repairedCloud.id, repairedCloud);
    } else {
      byId.set(repairedCloud.id, mergeSingleWorldSafe(existingLocal, repairedCloud));
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );
}

export async function idbSaveWorlds(worlds: World[]): Promise<void> {
  const database = await openIDB();
  if (!database) return;
  try {
    const tx = database.transaction(STORE_WORLDS, "readwrite");
    const store = tx.objectStore(STORE_WORLDS);
    store.clear();
    for (const w of worlds) {
      if (w?.id && w.worldType !== "debug") {
        store.put(w);
      }
    }
  } catch {}
}

export async function idbLoadWorlds(): Promise<World[]> {
  const rawList = await getAllFromStore<any>(STORE_WORLDS);
  const out: World[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const { world } = repairWorldRecord(rawList[i], i);
    if (world && world.worldType !== "debug") out.push(world);
  }
  return out;
}

export async function createWorldBackup(
  world: World,
  reason: WorldBackupSnapshot["reason"] = "auto"
): Promise<WorldBackupSnapshot | null> {
  if (!world || world.worldType === "debug") return null;
  const serialized = JSON.stringify(world);
  const snapshot: WorldBackupSnapshot = {
    backupId: `bkp_${world.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    worldId: world.id,
    worldName: world.name,
    reason,
    createdAt: Date.now(),
    sizeBytes: serialized.length,
    editCount: Object.keys(world.edits || {}).length,
    worldData: JSON.parse(serialized),
  };

  await txRun(STORE_BACKUPS, "readwrite", (store) => store.put(snapshot));

  // Keep a lightweight single latest rolling backup in localStorage as fallback
  try {
    localStorage.setItem(
      "infdev_worlds_backup_v1",
      JSON.stringify([snapshot.worldData])
    );
  } catch {}

  // Trim automatic backups to newest 5 per world (preserve manual/recovery)
  try {
    const all = await getAllFromStore<WorldBackupSnapshot>(STORE_BACKUPS);
    const sameWorldAuto = all
      .filter((b) => b.worldId === world.id && b.reason === "auto")
      .sort((a, b) => b.createdAt - a.createdAt);
    if (sameWorldAuto.length > 5) {
      for (const old of sameWorldAuto.slice(5)) {
        await txRun(STORE_BACKUPS, "readwrite", (s) => s.delete(old.backupId));
      }
    }
  } catch {}

  return snapshot;
}

export async function listWorldBackups(worldId?: string): Promise<WorldBackupSnapshot[]> {
  const all = await getAllFromStore<WorldBackupSnapshot>(STORE_BACKUPS);
  return all
    .filter((b) => !worldId || b.worldId === worldId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function restoreWorldFromBackup(backupId: string): Promise<World | null> {
  const all = await getAllFromStore<WorldBackupSnapshot>(STORE_BACKUPS);
  const match = all.find((b) => b.backupId === backupId);
  if (!match) return null;
  const { world } = repairWorldRecord({
    ...match.worldData,
    updatedAt: Date.now(),
    revision: ((match.worldData?.revision as number) || 1) + 1,
    dirtyLocal: true,
  });
  return world;
}

export async function deleteWorldBackup(backupId: string): Promise<void> {
  await txRun(STORE_BACKUPS, "readwrite", (s) => s.delete(backupId));
}

export async function listQuarantinedRecords(): Promise<QuarantinedRecord[]> {
  const list = await getAllFromStore<QuarantinedRecord>(STORE_QUARANTINE);
  return list.sort((a, b) => b.capturedAt - a.capturedAt);
}

function tryRecoverJsonArrayObjects(raw: string): { items: any[]; partialError: string | null } {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return { items: parsed, partialError: null };
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.worlds)) {
      return { items: parsed.worlds, partialError: null };
    }
    if (parsed && typeof parsed === "object" && parsed.id) {
      return { items: [parsed], partialError: null };
    }
    return { items: [], partialError: "unexpected_root_shape" };
  } catch (err: any) {
    // Attempt salvage of truncated JSON array objects by extracting balanced {...} world chunks
    const recovered: any[] = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let startIdx = -1;

    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (ch === "{") {
        if (depth === 0) startIdx = i;
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0 && startIdx !== -1) {
          const slice = raw.slice(startIdx, i + 1);
          try {
            const obj = JSON.parse(slice);
            if (obj && typeof obj === "object" && (obj.id || obj.name || obj.edits)) {
              recovered.push(obj);
            }
          } catch {}
          startIdx = -1;
        }
      }
    }
    return { items: recovered, partialError: err?.message || "truncated_json" };
  }
}

/**
 * Full startup data recovery & migration across localStorage, legacy keys, backups, and IndexedDB.
 */
export async function runFullDataRecovery(): Promise<{
  worlds: World[];
  report: RecoveryReport;
}> {
  const scannedSources: string[] = [];
  const issuesFixed: string[] = [];
  const recoveredEconomyFields: string[] = [];
  let quarantinedEntries = 0;
  let repairedWorldsCount = 0;

  const collected = new Map<string, World>();

  const absorbCandidate = (rawWorld: any, idx: number, sourceName: string) => {
    const { world, fixedIssues } = repairWorldRecord(rawWorld, idx);
    if (!world || world.worldType === "debug") return;
    if (fixedIssues.length > 0) {
      repairedWorldsCount++;
      fixedIssues.forEach((f) => {
        const tag = `${sourceName}:${f}`;
        if (!issuesFixed.includes(tag)) issuesFixed.push(tag);
      });
    }
    const prev = collected.get(world.id);
    collected.set(world.id, prev ? mergeSingleWorldSafe(prev, world) : world);
  };

  // 1. Scan IndexedDB worlds
  try {
    const idbWorlds = await idbLoadWorlds();
    if (idbWorlds.length > 0) scannedSources.push("IndexedDB:worlds");
    idbWorlds.forEach((w, i) => absorbCandidate(w, i, "idb"));
  } catch {}

  // 2. Scan IndexedDB latest backup per world if primary missing
  try {
    const backups = await listWorldBackups();
    if (backups.length > 0) scannedSources.push("IndexedDB:backups");
    for (let i = 0; i < backups.length; i++) {
      const b = backups[i];
      if (b?.worldData && !collected.has(b.worldId)) {
        absorbCandidate(b.worldData, i, "idb_backup");
      }
    }
  } catch {}

  // 3. Scan localStorage primary + backup + legacy keys
  if (typeof localStorage !== "undefined") {
    for (const key of LEGACY_WORLD_KEYS) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        scannedSources.push(`localStorage:${key}`);
        const { items, partialError } = tryRecoverJsonArrayObjects(raw);
        if (partialError) {
          issuesFixed.push(`salvaged_corrupt_json:${key}`);
          if (items.length === 0) {
            quarantinedEntries++;
            await txRun(STORE_QUARANTINE, "readwrite", (s) =>
              s.put({
                id: `q_${key}_${Date.now()}`,
                sourceKey: key,
                rawSnippet: raw.slice(0, 4096),
                error: partialError,
                capturedAt: Date.now(),
              })
            );
          }
        }
        items.forEach((item, idx) => absorbCandidate(item, idx, key));
      } catch {}
    }

    // 4. Scan any emergency per-world keys `infdev_world_emergency_*`
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (k.startsWith("infdev_world_emergency_") || k.startsWith("infdev_recovery_")) {
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          scannedSources.push(`localStorage:${k}`);
          const { items } = tryRecoverJsonArrayObjects(raw);
          items.forEach((item, idx) => absorbCandidate(item, idx, k));
        }
      }
    } catch {}

    // 5. Ensure economy/account mirror keys aren't wiped by empty defaults
    const econMirrorKeys = [
      "minecraft_indef_coins",
      "minecraft_owned_shop_items",
      "minecraft_vip_active",
      "minecraft_mvp_active",
      "alpha_candy_coins",
      "alpha_owned_holiday_items",
      "alpha_saved_outfits",
    ];
    for (const ek of econMirrorKeys) {
      try {
        const v = localStorage.getItem(ek);
        const snapRaw =
          localStorage.getItem(`${ek}_backup`) ||
          (ek === "minecraft_indef_coins"
            ? localStorage.getItem("minecraft_gold_coins") ||
              localStorage.getItem("legacy_indef_coins")
            : null);
        if ((!v || v === "0" || v === "[]" || v === "false") && snapRaw && snapRaw !== "0" && snapRaw !== "[]" && snapRaw !== "false") {
          localStorage.setItem(ek, snapRaw);
          recoveredEconomyFields.push(ek);
        } else if (v && v !== "0" && v !== "[]" && v !== "false") {
          localStorage.setItem(`${ek}_backup`, v);
        }
      } catch {}
    }
  }

  const finalWorlds = Array.from(collected.values()).sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );
  const restoredEditsCount = finalWorlds.reduce(
    (sum, w) => sum + Object.keys(w.edits || {}).length,
    0
  );

  // Sync merged result back into IndexedDB
  await idbSaveWorlds(finalWorlds);

  const report: RecoveryReport = {
    timestamp: Date.now(),
    scannedSources,
    recoveredWorlds: finalWorlds.length,
    repairedWorlds: repairedWorldsCount,
    restoredEditsCount,
    quarantinedEntries,
    recoveredEconomyFields,
    issuesFixed,
  };

  try {
    localStorage.setItem("infdev_last_recovery_report", JSON.stringify(report));
  } catch {}

  return { worlds: finalWorlds, report };
}

export async function idbSaveKv(key: string, value: any): Promise<void> {
  await txRun(STORE_KV, "readwrite", (s) => s.put({ key, value, updatedAt: Date.now() }));
}

export async function idbLoadKv<T = any>(key: string): Promise<T | null> {
  const row = await txRun<{ key: string; value: T }>(STORE_KV, "readonly", (s) => s.get(key));
  return row ? row.value : null;
}

export function getLastRecoveryReport(): RecoveryReport | null {
  try {
    const raw = localStorage.getItem("infdev_last_recovery_report");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
