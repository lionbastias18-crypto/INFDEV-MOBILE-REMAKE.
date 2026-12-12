import { BlockType, CustomModeRules, MinigameConfig, OfficialGameMode } from "../types";

export interface OfficialModeDefinition {
  id: OfficialGameMode;
  nameEs: string;
  nameEn: string;
  shortEs: string;
  shortEn: string;
  descEs: string;
  descEn: string;
  icon: string;
  accentHex: string;
  defaultRules: CustomModeRules;
}

export const DEFAULT_CUSTOM_MODE_RULES: CustomModeRules = {
  allowFly: false,
  allowBreak: true,
  allowPlace: true,
  invulnerable: false,
  keepInventory: false,
  infiniteItems: false,
  hungerEnabled: true,
  pvpEnabled: true,
  mobSpawning: true,
  dayNightSpeed: 1,
  gravityScale: 1,
  moveSpeedMultiplier: 1,
  damageMultiplier: 1,
  dropMultiplier: 1,
};

export function normalizeGameMode(raw?: unknown): OfficialGameMode {
  const s = String(raw || "survival").toLowerCase().trim();
  if (s === "creative" || s === "creativo") return "creative";
  if (s === "hardcore" || s === "extremo") return "hardcore";
  if (s === "adventure" || s === "aventura") return "adventure";
  if (s === "spectator" || s === "espectador") return "spectator";
  if (s === "minigames" || s === "minijuegos") return "minigames";
  if (s === "custom" || s === "personalizado") return "custom";
  return "survival";
}

export const OFFICIAL_GAME_MODES: Record<OfficialGameMode, OfficialModeDefinition> = {
  survival: {
    id: "survival",
    nameEs: "Supervivencia",
    nameEn: "Survival",
    shortEs: "SUPERV.",
    shortEn: "SURVIVAL",
    descEs: "Recolecta recursos, fabrica herramientas, gestiona hambre y sobrevive a criaturas.",
    descEn: "Gather resources, craft gear, manage hunger and survive hostile creatures.",
    icon: "fa-heart",
    accentHex: "#ef4444",
    defaultRules: { ...DEFAULT_CUSTOM_MODE_RULES },
  },
  creative: {
    id: "creative",
    nameEs: "Creativo",
    nameEn: "Creative",
    shortEs: "CREATIVO",
    shortEn: "CREATIVE",
    descEs: "Bloques ilimitados, vuelo libre, invulnerabilidad y construcción instantánea.",
    descEn: "Unlimited blocks, free flight, invulnerability and instant building.",
    icon: "fa-cubes",
    accentHex: "#10b981",
    defaultRules: {
      ...DEFAULT_CUSTOM_MODE_RULES,
      allowFly: true,
      invulnerable: true,
      infiniteItems: true,
      hungerEnabled: false,
      keepInventory: true,
    },
  },
  hardcore: {
    id: "hardcore",
    nameEs: "Hardcore",
    nameEn: "Hardcore",
    shortEs: "HARDCORE",
    shortEn: "HARDCORE",
    descEs: "Dificultad máxima (1.5x daño) y una sola vida: al morir el mundo pasa a Espectador.",
    descEn: "Maximum danger (1.5x damage) and single life: death locks world to Spectator.",
    icon: "fa-skull-crossbones",
    accentHex: "#dc2626",
    defaultRules: {
      ...DEFAULT_CUSTOM_MODE_RULES,
      damageMultiplier: 1.5,
      keepInventory: false,
    },
  },
  adventure: {
    id: "adventure",
    nameEs: "Aventura",
    nameEn: "Adventure",
    shortEs: "AVENTURA",
    shortEn: "ADVENTURE",
    descEs: "Explora estructuras e interactúa con puertas, cofres y botones sin romper el terreno protegido.",
    descEn: "Explore worlds and interact with doors, chests and mechanisms without breaking terrain.",
    icon: "fa-compass",
    accentHex: "#f59e0b",
    defaultRules: {
      ...DEFAULT_CUSTOM_MODE_RULES,
      allowBreak: false,
      allowPlace: false,
    },
  },
  spectator: {
    id: "spectator",
    nameEs: "Espectador",
    nameEn: "Spectator",
    shortEs: "ESPECT.",
    shortEn: "SPECTATOR",
    descEs: "Vuelo libre fantasma para observar mundos sin colisiones, daño ni alteraciones.",
    descEn: "Ghostly free-flight camera to observe worlds with zero collision or damage.",
    icon: "fa-eye",
    accentHex: "#38bdf8",
    defaultRules: {
      ...DEFAULT_CUSTOM_MODE_RULES,
      allowFly: true,
      allowBreak: false,
      allowPlace: false,
      invulnerable: true,
      hungerEnabled: false,
      mobSpawning: false,
    },
  },
  minigames: {
    id: "minigames",
    nameEs: "Minijuegos",
    nameEn: "Minigames",
    shortEs: "MINIJUEGO",
    shortEn: "MINIGAME",
    descEs: "Arenas interactivas con retos cronometrados: Parkour Aéreo, Spleef, Duelo de Objetivos y Tesoro.",
    descEn: "Interactive timed arena challenges: Sky Parkour, Spleef, Target Blitz & Treasure Rush.",
    icon: "fa-trophy",
    accentHex: "#a855f7",
    defaultRules: {
      ...DEFAULT_CUSTOM_MODE_RULES,
      allowBreak: true,
      allowPlace: false,
      hungerEnabled: false,
      keepInventory: true,
    },
  },
  custom: {
    id: "custom",
    nameEs: "Personalizado",
    nameEn: "Custom",
    shortEs: "CUSTOM",
    shortEn: "CUSTOM",
    descEs: "Configura gravedad, velocidad, vuelo, inventario, daño, botín y ciclo día/noche a medida.",
    descEn: "Tune gravity, speed, flight, inventory, damage, drops and day/night speed freely.",
    icon: "fa-sliders",
    accentHex: "#ec4899",
    defaultRules: { ...DEFAULT_CUSTOM_MODE_RULES },
  },
};

export function resolveEffectiveRules(
  gameMode: OfficialGameMode,
  customRules?: CustomModeRules,
  hardcoreDead = false
): CustomModeRules {
  if (gameMode === "hardcore" && hardcoreDead) {
    return { ...OFFICIAL_GAME_MODES.spectator.defaultRules };
  }
  const base = OFFICIAL_GAME_MODES[gameMode]?.defaultRules || DEFAULT_CUSTOM_MODE_RULES;
  if (gameMode === "custom" && customRules) {
    return { ...base, ...customRules };
  }
  return base;
}

export function canAdventureInteractOrBreak(
  blockType: BlockType,
  heldTool: BlockType,
  action: "break" | "place"
): boolean {
  if (action === "place") {
    return (
      blockType === BlockType.TORCH ||
      blockType === BlockType.LEAVES ||
      blockType === BlockType.SNOW_LAYER ||
      blockType === BlockType.CHEST
    );
  }
  // In adventure mode, only brittle blocks or tool-matched soft flora can be broken
  const softFlora =
    blockType === BlockType.FLOWER_RED ||
    blockType === BlockType.FLOWER_YELLOW ||
    blockType === BlockType.AUTUMN_FLOWER ||
    blockType === BlockType.MUSHROOM_RED ||
    blockType === BlockType.MUSHROOM_BROWN ||
    blockType === BlockType.SUGAR_CANE ||
    blockType === BlockType.BAMBOO ||
    blockType === BlockType.TORCH;
  if (softFlora) return true;
  if (
    (blockType === BlockType.LEAVES || blockType === BlockType.PINE_LEAVES || blockType === BlockType.CHERRY_LEAVES) &&
    (heldTool === BlockType.AXE || heldTool === BlockType.STONE_AXE || heldTool === BlockType.IRON_AXE || heldTool === BlockType.DIAMOND_AXE)
  ) {
    return true;
  }
  return false;
}

export function generateMinigameArenaEdits(
  config: MinigameConfig,
  originY = 82
): {
  edits: Record<string, number>;
  spawnPos: { x: number; y: number; z: number };
  goalBlockCoords: string[];
} {
  const edits: Record<string, number> = {};
  const goalBlockCoords: string[] = [];

  if (config.type === "spleef") {
    // Ice/Snow layered spleef arena over sky void/basin
    for (let x = -7; x <= 7; x++) {
      for (let z = -7; z <= 7; z++) {
        edits[`${x},${originY - 1},${z}`] = BlockType.SNOW;
        if (Math.abs(x) === 7 || Math.abs(z) === 7) {
          edits[`${x},${originY},${z}`] = BlockType.BLUE_ICE;
        }
        edits[`${x},${originY - 8},${z}`] = BlockType.WATER;
      }
    }
    return { edits, spawnPos: { x: 0, y: originY + 1, z: 0 }, goalBlockCoords };
  }

  if (config.type === "target_arena") {
    for (let x = -8; x <= 8; x++) {
      for (let z = -8; z <= 8; z++) {
        edits[`${x},${originY - 1},${z}`] = BlockType.CONCRETE;
        if (Math.abs(x) === 8 || Math.abs(z) === 8) {
          edits[`${x},${originY},${z}`] = BlockType.STONE;
        }
      }
    }
    const targetSpots: Array<[number, number, number]> = [
      [5, originY + 1, 0],
      [-5, originY + 1, 0],
      [0, originY + 2, 5],
      [0, originY + 2, -5],
      [4, originY + 3, 4],
      [-4, originY + 3, -4],
    ];
    for (const [tx, ty, tz] of targetSpots) {
      edits[`${tx},${ty},${tz}`] = BlockType.GLOWSTONE;
      goalBlockCoords.push(`${tx},${ty},${tz}`);
    }
    return { edits, spawnPos: { x: 0, y: originY + 1, z: 0 }, goalBlockCoords };
  }

  if (config.type === "treasure_rush") {
    for (let x = -6; x <= 6; x++) {
      for (let z = -6; z <= 6; z++) {
        edits[`${x},${originY - 1},${z}`] = BlockType.SANDSTONE;
      }
    }
    const goldCoords: Array<[number, number, number]> = [
      [3, originY, 3],
      [-3, originY, 3],
      [3, originY, -3],
      [-3, originY, -3],
      [0, originY + 1, 5],
      [0, originY + 1, -5],
    ];
    for (const [gx, gy, gz] of goldCoords) {
      edits[`${gx},${gy},${gz}`] = BlockType.GOLD_ORE;
      goalBlockCoords.push(`${gx},${gy},${gz}`);
    }
    return { edits, spawnPos: { x: 0, y: originY + 1, z: 0 }, goalBlockCoords };
  }

  // Default: Parkour Skycourse
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      edits[`${x},${originY - 1},${z}`] = BlockType.CONCRETE;
    }
  }
  const steps = 10;
  for (let s = 1; s <= steps; s++) {
    const px = s * 3;
    const py = originY + Math.floor(s * 0.7);
    const pz = Math.round(Math.sin(s * 0.9) * 3);
    edits[`${px},${py},${pz}`] = s === steps ? BlockType.GLOWSTONE : BlockType.BLUE_ICE;
    if (s === steps) {
      goalBlockCoords.push(`${px},${py},${pz}`);
    }
  }
  return { edits, spawnPos: { x: 0, y: originY + 1, z: 0 }, goalBlockCoords };
}
