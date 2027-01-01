import { OfficialGameMode, WorldTemplateId } from "../types";
import { normalizeGameMode } from "./gameModes";

export type CanonicalWorldType = "normal" | "flat" | "edge_farlands" | "infdev" | "debug";
export type WorldTypeAlias = CanonicalWorldType | "plano" | "plano_infinito" | "infdev_mobile";
export type WorldDimension = "overworld" | "nether" | "end";
export type ChristmasIntegrationLevel = "full" | "seasonal" | "none";

export interface WorldIsolationPolicy {
  canonicalWorldType: CanonicalWorldType;
  normalizedGameMode: OfficialGameMode;
  dimension: WorldDimension;
  isMinigameArena: boolean;
  isDebugShowcase: boolean;
  isFlatWorld: boolean;
  isInfdevWorld: boolean;
  isFarLandsWorld: boolean;
  isNorthPoleWorld: boolean;
  allowNormalTerrain: boolean;
  allowOverworldStructures: boolean;
  allowStarterPyramid: boolean;
  allowVillages: boolean;
  allowNightMobs: boolean;
  allowFarLandsGlitch: boolean;
  allowWeatherPrecipitation: boolean;
  allowChristmasDecor: ChristmasIntegrationLevel;
}

export function normalizeWorldType(raw?: string | null): CanonicalWorldType {
  const s = String(raw || "normal").toLowerCase().trim();
  if (s === "flat" || s === "plano" || s === "plano_infinito") return "flat";
  if (s === "edge_farlands") return "edge_farlands";
  if (s === "infdev" || s === "infdev_mobile") return "infdev";
  if (s === "debug") return "debug";
  return "normal";
}

export function normalizeDimension(raw?: string | null): WorldDimension {
  const s = String(raw || "overworld").toLowerCase().trim();
  if (s === "nether") return "nether";
  if (s === "end") return "end";
  return "overworld";
}

export function resolveWorldIsolationPolicy(params: {
  worldType?: string | null;
  gameMode?: string | null;
  dimension?: string | null;
  templateId?: WorldTemplateId | string | null;
  christmasEventActive?: boolean;
}): WorldIsolationPolicy {
  const canonicalWorldType = normalizeWorldType(params.worldType);
  const normalizedGameMode = normalizeGameMode(params.gameMode);
  const dimension = normalizeDimension(params.dimension);
  const isMinigameArena = normalizedGameMode === "minigames";
  const isDebugShowcase = canonicalWorldType === "debug";
  const isFlatWorld = canonicalWorldType === "flat";
  const isInfdevWorld = canonicalWorldType === "infdev";
  const isFarLandsWorld = canonicalWorldType === "edge_farlands";
  const isNorthPoleWorld =
    !isMinigameArena &&
    !isDebugShowcase &&
    dimension === "overworld" &&
    (params.templateId === "north_pole_event" || params.templateId === "winter_village");

  const allowNormalTerrain = !isMinigameArena && !isDebugShowcase;
  const allowOverworldStructures =
    allowNormalTerrain && dimension === "overworld";
  const allowStarterPyramid =
    allowOverworldStructures &&
    !isFlatWorld &&
    !isInfdevWorld &&
    !isFarLandsWorld &&
    !isNorthPoleWorld;
  const allowVillages = allowOverworldStructures && !isFarLandsWorld;
  const allowNightMobs =
    !isMinigameArena &&
    !isDebugShowcase &&
    normalizedGameMode !== "spectator" &&
    normalizedGameMode !== "creative";
  const allowFarLandsGlitch =
    !isMinigameArena &&
    !isDebugShowcase &&
    dimension === "overworld";
  const allowWeatherPrecipitation =
    !isMinigameArena &&
    !isDebugShowcase &&
    dimension === "overworld";

  let allowChristmasDecor: ChristmasIntegrationLevel = "none";
  if (isNorthPoleWorld) {
    allowChristmasDecor = "full";
  } else if (
    params.christmasEventActive !== false &&
    allowOverworldStructures &&
    !isFarLandsWorld
  ) {
    allowChristmasDecor = "seasonal";
  }

  return {
    canonicalWorldType,
    normalizedGameMode,
    dimension,
    isMinigameArena,
    isDebugShowcase,
    isFlatWorld,
    isInfdevWorld,
    isFarLandsWorld,
    isNorthPoleWorld,
    allowNormalTerrain,
    allowOverworldStructures,
    allowStarterPyramid,
    allowVillages,
    allowNightMobs,
    allowFarLandsGlitch,
    allowWeatherPrecipitation,
    allowChristmasDecor,
  };
}

export interface WorldAuditCatalogEntry {
  id: string;
  kind: "worldType" | "dimension" | "gameMode" | "minigame" | "template";
  nameEs: string;
  skyAndLighting: string;
  terrainSummary: string;
  christmasSupport: ChristmasIntegrationLevel;
  persistence: string;
}

export const WORLD_AUDIT_CATALOG: readonly WorldAuditCatalogEntry[] = [
  { id: "normal", kind: "worldType", nameEs: "Overworld Normal", skyAndLighting: "Ciclo día/noche + clima dinámico", terrainSummary: "Biomas variados, cuevas, océanos, aldeas, pirámides", christmasSupport: "seasonal", persistence: "IndexedDB + localStorage + Firestore" },
  { id: "flat", kind: "worldType", nameEs: "Plano (flat / plano / plano_infinito)", skyAndLighting: "Ciclo día/noche + clima", terrainSummary: "Terreno plano Y=55 sin pirámide inicial forzada", christmasSupport: "seasonal", persistence: "IndexedDB + localStorage + Firestore" },
  { id: "edge_farlands", kind: "worldType", nameEs: "Far Lands (edge_farlands)", skyAndLighting: "Atmósfera corrupta + glitch en borde", terrainSummary: "Murallas/rejilla procedural de altura Y~95", christmasSupport: "none", persistence: "IndexedDB + localStorage + Firestore" },
  { id: "infdev", kind: "worldType", nameEs: "InfDev 2010 (infdev / infdev_mobile)", skyAndLighting: "Ciclo día/noche clásico", terrainSummary: "Colinas senoidales clásicas retro sin pirámide forzada", christmasSupport: "seasonal", persistence: "IndexedDB + localStorage + Firestore" },
  { id: "debug", kind: "worldType", nameEs: "Mundo Debug (Catálogo)", skyAndLighting: "Iluminación limpia sin clima", terrainSummary: "Plataforma de exhibición Y=56 por categorías", christmasSupport: "none", persistence: "No persistido (exhibición segura)" },
  { id: "overworld", kind: "dimension", nameEs: "Dimensión Overworld", skyAndLighting: "Sol, luna, estrellas, nubes, auroras polares", terrainSummary: "Superficie y cuevas principales", christmasSupport: "seasonal", persistence: "Persistido por clave coord" },
  { id: "nether", kind: "dimension", nameEs: "Dimensión Nether", skyAndLighting: "Luz cálida rojiza y techo bedrock", terrainSummary: "Cavernas 3D, netherrack, lava, nylium", christmasSupport: "none", persistence: "Prefijo nether: en edits" },
  { id: "end", kind: "dimension", nameEs: "Dimensión End", skyAndLighting: "Cielo oscuro vacío", terrainSummary: "Isla central end_stone, torres de obsidiana, endermen", christmasSupport: "none", persistence: "Prefijo end: en edits" },
  { id: "survival", kind: "gameMode", nameEs: "Supervivencia", skyAndLighting: "Normal", terrainSummary: "Daño, hambre, drops y recolección", christmasSupport: "seasonal", persistence: "Completo" },
  { id: "creative", kind: "gameMode", nameEs: "Creativo", skyAndLighting: "Normal", terrainSummary: "Vuelo, bloques infinitos, sin daño", christmasSupport: "seasonal", persistence: "Completo" },
  { id: "hardcore", kind: "gameMode", nameEs: "Hardcore", skyAndLighting: "Normal", terrainSummary: "1.5x daño, una vida -> Espectador al morir", christmasSupport: "seasonal", persistence: "Completo" },
  { id: "adventure", kind: "gameMode", nameEs: "Aventura", skyAndLighting: "Normal", terrainSummary: "Terreno protegido; interacción con cofres/puertas/NPC", christmasSupport: "full", persistence: "Completo" },
  { id: "spectator", kind: "gameMode", nameEs: "Espectador", skyAndLighting: "Normal", terrainSummary: "Vuelo fantasma sin colisiones", christmasSupport: "seasonal", persistence: "Completo" },
  { id: "minigames", kind: "gameMode", nameEs: "Minijuegos (Arena Aislada)", skyAndLighting: "Cielo limpio sin clima ni Overworld debajo", terrainSummary: "Chunks de vacío puro; solo plataforma de arena Y=88", christmasSupport: "none", persistence: "Arena + puntuación" },
  { id: "custom", kind: "gameMode", nameEs: "Personalizado", skyAndLighting: "Configurable", terrainSummary: "Reglas de gravedad, velocidad, vuelo, daño y botín", christmasSupport: "seasonal", persistence: "Completo" },
  { id: "parkour", kind: "minigame", nameEs: "Parkour Aéreo", skyAndLighting: "Cielo limpio", terrainSummary: "Plataformas flotantes con baliza final", christmasSupport: "none", persistence: "Puntuación" },
  { id: "spleef", kind: "minigame", nameEs: "Spleef", skyAndLighting: "Cielo limpio", terrainSummary: "Arena de nieve sobre cuenca de agua aislada", christmasSupport: "none", persistence: "Puntuación" },
  { id: "target_arena", kind: "minigame", nameEs: "Duelo de Objetivos", skyAndLighting: "Cielo limpio", terrainSummary: "Arena de concreto con blancos glowstone", christmasSupport: "none", persistence: "Puntuación" },
  { id: "treasure_rush", kind: "minigame", nameEs: "Tesoro Express", skyAndLighting: "Cielo limpio", terrainSummary: "Arena arenisca con menas de oro", christmasSupport: "none", persistence: "Puntuación" },
  { id: "north_pole_event", kind: "template", nameEs: "Polo Norte (Mega Navidad)", skyAndLighting: "Auroras boreales + nevadas dinámicas + luces", terrainSummary: "12 zonas polares, aldea, taller de Santa, lago, cuevas y NPCs", christmasSupport: "full", persistence: "Completo + progreso navideño" },
];
