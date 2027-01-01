import {
  BlockType,
  ChunkPresetId,
  CustomModeRules,
  MinigameConfig,
  OfficialGameMode,
  WorldDifficulty,
  WorldTemplateId,
} from "../types";
import { World } from "./worldPersistence";
import { createWorldBackup, repairWorldRecord, verifyWorldIntegrity } from "./storageEngine";
import { generateMinigameArenaEdits, OFFICIAL_GAME_MODES } from "./gameModes";
import { generateNorthPoleWorldLayout, NORTH_POLE_BASE_Y } from "./christmasExpansion";

export interface WorldTemplateDef {
  id: WorldTemplateId;
  nameEs: string;
  nameEn: string;
  descEs: string;
  descEn: string;
  worldType: World["worldType"];
  biomeProfile: NonNullable<World["biomeProfile"]>;
  suggestedMode: OfficialGameMode;
  icon: string;
  accentHex: string;
}

export const WORLD_TEMPLATES: WorldTemplateDef[] = [
  {
    id: "classic_wild",
    nameEs: "Mundo Salvaje",
    nameEn: "Wild Overworld",
    descEs: "Biomas variados, cuevas profundas, océanos, ríos y aldeas.",
    descEn: "Balanced biomes, deep caves, oceans, rivers and villages.",
    worldType: "normal",
    biomeProfile: "default",
    suggestedMode: "survival",
    icon: "fa-mountain",
    accentHex: "#10b981",
  },
  {
    id: "survival_island",
    nameEs: "Isla Supervivencia",
    nameEn: "Survival Island",
    descEs: "Kit inicial en isla con cofre, antorchas y árboles de roble.",
    descEn: "Starter island camp with chest, torches and oak timber.",
    worldType: "normal",
    biomeProfile: "lush",
    suggestedMode: "survival",
    icon: "fa-umbrella-beach",
    accentHex: "#06b6d4",
  },
  {
    id: "alpine_peaks",
    nameEs: "Picos Alpinos",
    nameEn: "Alpine Peaks",
    descEs: "Cordilleras heladas, pinos nevados y refugio de montaña.",
    descEn: "High frozen ridges, pine forests and mountain lodge.",
    worldType: "normal",
    biomeProfile: "alpine",
    suggestedMode: "adventure",
    icon: "fa-snowflake",
    accentHex: "#60a5fa",
  },
  {
    id: "creative_flat",
    nameEs: "Lienzo Constructivo",
    nameEn: "Builder Flat",
    descEs: "Terreno plano infinito perfecto para arquitectura y redstone.",
    descEn: "Infinite flat canvas ideal for architecture and large builds.",
    worldType: "flat",
    biomeProfile: "default",
    suggestedMode: "creative",
    icon: "fa-layer-group",
    accentHex: "#84cc16",
  },
  {
    id: "desert_canyon",
    nameEs: "Cañón Árido",
    nameEn: "Desert Canyon",
    descEs: "Dunas, templos de arenisca, oasis y minerales expuestos.",
    descEn: "Warm dunes, sandstone ruins, oasis and exposed ores.",
    worldType: "normal",
    biomeProfile: "arid",
    suggestedMode: "survival",
    icon: "fa-sun",
    accentHex: "#f59e0b",
  },
  {
    id: "winter_village",
    nameEs: "Villa Invernal",
    nameEn: "Winter Village",
    descEs: "Cabañas iluminadas con faroles de hielo y nieve eterna.",
    descEn: "Lit winter cabins with ice lanterns and snowfall.",
    worldType: "normal",
    biomeProfile: "frozen",
    suggestedMode: "survival",
    icon: "fa-igloo",
    accentHex: "#38bdf8",
  },
  {
    id: "north_pole_event",
    nameEs: "Polo Norte — Navidad 2026",
    nameEn: "North Pole — Christmas 2026",
    descEs: "Mundo navideño completo con 12 zonas, aldea, taller de Papá Noel, lago helado, auroras y 7 NPCs.",
    descEn: "Full Christmas world with 12 polar zones, village, Santa's workshop, frozen lake, auroras and 7 NPCs.",
    worldType: "flat",
    biomeProfile: "frozen",
    suggestedMode: "adventure",
    icon: "fa-holly-berry",
    accentHex: "#ef4444",
  },
  {
    id: "infdev_2010",
    nameEs: "Clásico InfDev 2010",
    nameEn: "Classic InfDev 2010",
    descEs: "Monolitos nostálgicos, generaciones retro y Far Lands lejanas.",
    descEn: "Nostalgic monoliths, retro noise hills and distant Far Lands.",
    worldType: "infdev",
    biomeProfile: "default",
    suggestedMode: "survival",
    icon: "fa-history",
    accentHex: "#a855f7",
  },
];

export function parseSeedInput(raw: string): number {
  const clean = raw.trim();
  if (!clean) {
    return Math.floor(Math.random() * 2147483646) + 1;
  }
  const asNum = Number(clean);
  if (Number.isInteger(asNum) && Number.isFinite(asNum)) {
    return Math.abs(asNum) || 1337;
  }
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) || 1337;
}

export function buildConfiguredWorld(params: {
  name: string;
  creator: string;
  creatorName: string;
  gameMode: OfficialGameMode;
  worldType: World["worldType"];
  seedInput?: string;
  templateId?: WorldTemplateId;
  biomeProfile?: NonNullable<World["biomeProfile"]>;
  difficulty?: WorldDifficulty;
  dayNightCycle?: boolean;
  weatherMode?: NonNullable<World["weatherMode"]>;
  chunkPreset?: ChunkPresetId;
  activeAddons?: string[];
  boundaryRadius?: number;
  customModeRules?: CustomModeRules;
  minigameConfig?: MinigameConfig;
  initialInventory?: Record<number, number>;
}): World {
  const now = Date.now();
  const tpl = WORLD_TEMPLATES.find((t) => t.id === params.templateId);
  const isNorthPole = params.templateId === "north_pole_event";
  const effectiveType: World["worldType"] = isNorthPole
    ? "flat"
    : params.worldType || tpl?.worldType || "normal";
  const effectiveBiomeProfile: NonNullable<World["biomeProfile"]> = isNorthPole
    ? "frozen"
    : params.biomeProfile || tpl?.biomeProfile || "default";
  const baseY = effectiveType === "flat" ? (isNorthPole ? NORTH_POLE_BASE_Y : 58) : effectiveType === "infdev" ? 70 : 80;
  let spawnPos = { x: 0, y: baseY, z: 0 };
  const edits: Record<string, number> = {};
  const chestInventories: Record<string, Record<number, number>> = {};
  let extraWaypoints: World["waypoints"] = [];

  if (isNorthPole) {
    const np = generateNorthPoleWorldLayout(NORTH_POLE_BASE_Y);
    Object.assign(edits, np.edits);
    Object.assign(chestInventories, np.chestInventories);
    extraWaypoints = np.waypoints;
    spawnPos = np.spawnPos;
  } else if (params.templateId === "survival_island") {
    edits["2,79,2"] = BlockType.CRAFTING_TABLE;
    edits["3,79,2"] = BlockType.CHEST;
    edits["2,80,3"] = BlockType.TORCH;
    chestInventories["overworld:3,79,2"] = {
      [BlockType.WOOD]: 16,
      [BlockType.TORCH]: 8,
      [BlockType.APPLE]: 4,
      [BlockType.WOOD_PICKAXE]: 1,
    };
  } else if (params.templateId === "winter_village") {
    edits["2,80,2"] = BlockType.ICE_LANTERN;
    edits["-2,80,2"] = BlockType.ICE_LANTERN;
    edits["2,80,-2"] = BlockType.FURNACE;
  }

  if (params.gameMode === "minigames") {
    const mg = params.minigameConfig || {
      type: "parkour",
      timeLimitSec: 120,
      targetScore: 100,
    };
    const arena = generateMinigameArenaEdits(mg, 88);
    Object.assign(edits, arena.edits);
    spawnPos = arena.spawnPos;
  }

  return {
    id: `world_${now}_${Math.floor(Math.random() * 10000)}`,
    name: params.name.trim() || (isNorthPole ? "Polo Norte 2026" : "Mi Mundo"),
    creator: params.creator,
    creatorName: params.creatorName,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    dirtyLocal: true,
    playerPos: spawnPos,
    gameMode: params.gameMode,
    worldType: effectiveType,
    seed: parseSeedInput(params.seedInput || ""),
    edits,
    blockColors: {},
    survivalInventory: params.initialInventory || {},
    chestInventories,
    furnaceStates: {},
    worldDrops: [],
    toolEnchantments: {},
    equippedArmor: { helmet: null, chestplate: null, leggings: null, boots: null },
    waypoints: [
      {
        id: `wp_spawn_${now}`,
        name: isNorthPole ? "Aldea Navideña (Spawn)" : "Origen (Spawn)",
        x: spawnPos.x,
        y: spawnPos.y,
        z: spawnPos.z,
        dimension: "overworld",
        color: isNorthPole ? "#ef4444" : OFFICIAL_GAME_MODES[params.gameMode]?.accentHex || "#10b981",
        createdAt: now,
      },
      ...extraWaypoints,
    ],
    difficulty: params.difficulty || (params.gameMode === "hardcore" ? "hard" : "normal"),
    dayNightCycle: params.dayNightCycle ?? true,
    weatherMode: isNorthPole ? "snow" : params.weatherMode || "dynamic",
    chunkPreset: params.chunkPreset || "balanced",
    activeAddons: params.activeAddons || [],
    templateId: params.templateId || "classic_wild",
    biomeProfile: effectiveBiomeProfile,
    boundaryRadius: params.boundaryRadius || 1200,
    customModeRules: params.customModeRules,
    minigameConfig: params.minigameConfig,
    hardcoreDead: false,
  };
}

export function duplicateWorldRecord(source: World, suffix = "Copia"): World {
  const now = Date.now();
  const cloned: World = JSON.parse(JSON.stringify(source));
  return {
    ...cloned,
    id: `world_${now}_${Math.floor(Math.random() * 10000)}`,
    name: `${source.name} (${suffix})`,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    dirtyLocal: true,
  };
}

export function renameWorldRecord(source: World, nextName: string): World {
  const clean = nextName.trim();
  if (!clean) return source;
  return {
    ...source,
    name: clean,
    updatedAt: Date.now(),
    revision: (source.revision || 1) + 1,
    dirtyLocal: true,
  };
}

export function exportWorldAsJsonString(world: World): string {
  const integrity = verifyWorldIntegrity(world);
  return JSON.stringify(
    {
      format: "infdev_mobile_remake_world_v2",
      exportedAt: Date.now(),
      world: integrity.repaired,
    },
    null,
    2
  );
}

export async function parseAndImportWorldJson(
  rawJson: string,
  creator: string,
  creatorName: string
): Promise<{ world: World; repairedIssues: string[] }> {
  const parsed = JSON.parse(rawJson);
  const candidate = parsed?.world && typeof parsed.world === "object" ? parsed.world : parsed;
  if (!candidate || typeof candidate !== "object" || (!candidate.name && !candidate.edits)) {
    throw new Error("Formato de mundo inválido / Invalid world JSON");
  }
  const now = Date.now();
  const { world: repaired, fixedIssues } = repairWorldRecord({
    ...candidate,
    id: `world_${now}_imp_${Math.floor(Math.random() * 9999)}`,
    name: String(candidate.name || "Mundo Importado").includes("(Importado)")
      ? String(candidate.name)
      : `${String(candidate.name || "Mundo")} (Importado)`,
    creator,
    creatorName,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    dirtyLocal: true,
  });
  if (!repaired) {
    throw new Error("No se pudo reconstruir el mundo importado");
  }
  await createWorldBackup(repaired, "pre_import");
  return { world: repaired, repairedIssues: fixedIssues };
}
