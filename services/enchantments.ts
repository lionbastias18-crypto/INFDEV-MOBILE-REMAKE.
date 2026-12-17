import { BlockType } from '../types';
import { getBlockDrops } from '../constants';

/**
 * STRICTLY ONLY the 5 requested enchantments:
 * - silk_touch (Silk Touch) — mutually exclusive with fortune_1 and fortune_2
 * - efficiency_1 (Efficiency I)
 * - efficiency_3 (Efficiency III)
 * - fortune_1 (Fortune I) — mutually exclusive with silk_touch
 * - fortune_2 (Fortune II) — mutually exclusive with silk_touch
 */
export type EnchantmentId =
  | 'silk_touch'
  | 'efficiency_1'
  | 'efficiency_3'
  | 'fortune_1'
  | 'fortune_2';

export interface EnchantmentMeta {
  id: EnchantmentId;
  nameEs: string;
  nameEn: string;
  shortEs: string;
  shortEn: string;
  descEs: string;
  descEn: string;
  badgeColor: string;
  group: 'touch_fortune' | 'efficiency';
  bookBlockType: BlockType;
  costLapisOrCoins: number;
}

export const ALLOWED_ENCHANTMENTS: readonly EnchantmentId[] = [
  'silk_touch',
  'efficiency_1',
  'efficiency_3',
  'fortune_1',
  'fortune_2',
];

export const ENCHANTMENTS_META: Record<EnchantmentId, EnchantmentMeta> = {
  silk_touch: {
    id: 'silk_touch',
    nameEs: 'Toque de Seda',
    nameEn: 'Silk Touch',
    shortEs: 'Seda',
    shortEn: 'Silk',
    descEs: 'Obtiene bloques intactos (menas, piedra, hielo, vidrio y césped). Incompatible con Fortuna.',
    descEn: 'Drops intact blocks (ores, stone, ice, glass, grass). Incompatible with Fortune.',
    badgeColor: '#38bdf8',
    group: 'touch_fortune',
    bookBlockType: BlockType.BOOK_SILK_TOUCH,
    costLapisOrCoins: 1,
  },
  efficiency_1: {
    id: 'efficiency_1',
    nameEs: 'Eficiencia I',
    nameEn: 'Efficiency I',
    shortEs: 'Efic I',
    shortEn: 'Eff I',
    descEs: 'Aumenta la velocidad de minado progresivo (+35%).',
    descEn: 'Increases progressive mining speed (+35%).',
    badgeColor: '#a855f7',
    group: 'efficiency',
    bookBlockType: BlockType.BOOK_EFFICIENCY_1,
    costLapisOrCoins: 1,
  },
  efficiency_3: {
    id: 'efficiency_3',
    nameEs: 'Eficiencia III',
    nameEn: 'Efficiency III',
    shortEs: 'Efic III',
    shortEn: 'Eff III',
    descEs: 'Acelera drásticamente el minado progresivo (+85%).',
    descEn: 'Dramatically accelerates progressive mining speed (+85%).',
    badgeColor: '#c084fc',
    group: 'efficiency',
    bookBlockType: BlockType.BOOK_EFFICIENCY_3,
    costLapisOrCoins: 2,
  },
  fortune_1: {
    id: 'fortune_1',
    nameEs: 'Fortuna I',
    nameEn: 'Fortune I',
    shortEs: 'Fort I',
    shortEn: 'Fort I',
    descEs: 'Incrementa las recompensas al picar minerales y cultivos. Incompatible con Toque de Seda.',
    descEn: 'Boosts drops from ores and foliage. Incompatible with Silk Touch.',
    badgeColor: '#f59e0b',
    group: 'touch_fortune',
    bookBlockType: BlockType.BOOK_FORTUNE_1,
    costLapisOrCoins: 1,
  },
  fortune_2: {
    id: 'fortune_2',
    nameEs: 'Fortuna II',
    nameEn: 'Fortune II',
    shortEs: 'Fort II',
    shortEn: 'Fort II',
    descEs: 'Multiplica notablemente el botín de menas y cristales. Incompatible con Toque de Seda.',
    descEn: 'Significantly increases ore and crystal yields. Incompatible with Silk Touch.',
    badgeColor: '#fbbf24',
    group: 'touch_fortune',
    bookBlockType: BlockType.BOOK_FORTUNE_2,
    costLapisOrCoins: 2,
  },
};

export function isEnchantmentAllowed(id: string): id is EnchantmentId {
  return (ALLOWED_ENCHANTMENTS as readonly string[]).includes(id);
}

export function isEnchantableTool(blockType: BlockType): boolean {
  return (
    blockType === BlockType.PICKAXE ||
    blockType === BlockType.AXE ||
    blockType === BlockType.SHOVEL ||
    blockType === BlockType.WOOD_PICKAXE ||
    blockType === BlockType.WOOD_SHOVEL ||
    blockType === BlockType.STONE_AXE ||
    blockType === BlockType.IRON_PICKAXE ||
    blockType === BlockType.IRON_AXE ||
    blockType === BlockType.IRON_SHOVEL ||
    blockType === BlockType.GOLD_PICKAXE ||
    blockType === BlockType.GOLD_AXE ||
    blockType === BlockType.GOLD_SHOVEL ||
    blockType === BlockType.DIAMOND_PICKAXE ||
    blockType === BlockType.DIAMOND_AXE ||
    blockType === BlockType.DIAMOND_SHOVEL ||
    blockType === BlockType.FROST_PICKAXE ||
    blockType === BlockType.EVERGREEN_AXE ||
    blockType === BlockType.SNOW_SHOVEL
  );
}

export function normalizeEnchantmentsList(list: readonly string[] | undefined): EnchantmentId[] {
  if (!Array.isArray(list)) return [];
  const filtered: EnchantmentId[] = [];
  for (const raw of list) {
    if (!isEnchantmentAllowed(raw)) continue;
    if (!filtered.includes(raw)) filtered.push(raw);
  }
  // Enforce mutual exclusion even on legacy/corrupted payloads
  if (filtered.includes('silk_touch')) {
    return filtered.filter((e) => e !== 'fortune_1' && e !== 'fortune_2');
  }
  if (filtered.includes('fortune_2')) {
    return filtered.filter((e) => e !== 'fortune_1');
  }
  if (filtered.includes('efficiency_3')) {
    return filtered.filter((e) => e !== 'efficiency_1');
  }
  return filtered;
}

export function canApplyEnchantment(
  currentEnchants: readonly EnchantmentId[] | undefined,
  nextEnchant: EnchantmentId
): { ok: boolean; reasonEs?: string; reasonEn?: string } {
  const normalized = normalizeEnchantmentsList(currentEnchants);
  if (!isEnchantmentAllowed(nextEnchant)) {
    return {
      ok: false,
      reasonEs: 'Encantamiento no soportado.',
      reasonEn: 'Unsupported enchantment.',
    };
  }
  if (normalized.includes(nextEnchant)) {
    return {
      ok: false,
      reasonEs: 'La herramienta ya tiene este encantamiento.',
      reasonEn: 'Tool already has this enchantment.',
    };
  }
  if (nextEnchant === 'silk_touch' && (normalized.includes('fortune_1') || normalized.includes('fortune_2'))) {
    return {
      ok: false,
      reasonEs: 'Toque de Seda es incompatible con Fortuna.',
      reasonEn: 'Silk Touch is incompatible with Fortune.',
    };
  }
  if ((nextEnchant === 'fortune_1' || nextEnchant === 'fortune_2') && normalized.includes('silk_touch')) {
    return {
      ok: false,
      reasonEs: 'Fortuna es incompatible con Toque de Seda.',
      reasonEn: 'Fortune is incompatible with Silk Touch.',
    };
  }
  return { ok: true };
}

export function applyEnchantmentToTool(
  currentEnchants: readonly EnchantmentId[] | undefined,
  nextEnchant: EnchantmentId
): { ok: boolean; enchantments: EnchantmentId[]; errorEs?: string; errorEn?: string } {
  const check = canApplyEnchantment(currentEnchants, nextEnchant);
  if (!check.ok) {
    return {
      ok: false,
      enchantments: normalizeEnchantmentsList(currentEnchants),
      errorEs: check.reasonEs,
      errorEn: check.reasonEn,
    };
  }
  const base = normalizeEnchantmentsList(currentEnchants);
  let next = [...base];
  if (nextEnchant === 'efficiency_3') {
    next = next.filter((e) => e !== 'efficiency_1');
  } else if (nextEnchant === 'efficiency_1' && next.includes('efficiency_3')) {
    next = next.filter((e) => e !== 'efficiency_3');
  } else if (nextEnchant === 'fortune_2') {
    next = next.filter((e) => e !== 'fortune_1');
  } else if (nextEnchant === 'fortune_1' && next.includes('fortune_2')) {
    next = next.filter((e) => e !== 'fortune_2');
  }
  next.push(nextEnchant);
  return { ok: true, enchantments: next };
}

export function getToolMiningSpeedMultiplier(enchantments: readonly EnchantmentId[] | undefined): number {
  const list = normalizeEnchantmentsList(enchantments);
  if (list.includes('efficiency_3')) return 1.85;
  if (list.includes('efficiency_1')) return 1.35;
  return 1.0;
}

export function getBaseBlockBreakDurationMs(blockType: BlockType, heldTool: BlockType): number {
  let baseMs = 560;
  switch (blockType) {
    case BlockType.LEAVES:
    case BlockType.PINE_LEAVES:
    case BlockType.AUTUMN_LEAVES:
    case BlockType.CHERRY_LEAVES:
    case BlockType.DARK_LEAVES:
    case BlockType.FLOWER_RED:
    case BlockType.FLOWER_YELLOW:
    case BlockType.AUTUMN_FLOWER:
    case BlockType.MUSHROOM_RED:
    case BlockType.MUSHROOM_BROWN:
    case BlockType.SUGAR_CANE:
    case BlockType.BAMBOO:
    case BlockType.VINES:
    case BlockType.SNOW_LAYER:
      baseMs = 240;
      break;
    case BlockType.SNOW:
    case BlockType.DIRT:
    case BlockType.GRASS:
    case BlockType.AUTUMN_GRASS:
    case BlockType.DARK_GRASS:
    case BlockType.SAND:
    case BlockType.GRAVEL:
    case BlockType.SOUL_SAND:
    case BlockType.MOSS:
    case BlockType.GLASS:
    case BlockType.ICE:
      baseMs = 460;
      break;
    case BlockType.WOOD:
    case BlockType.CHERRY_WOOD:
    case BlockType.GREY_WOOD:
    case BlockType.LOG:
    case BlockType.CHERRY_LOG:
    case BlockType.GREY_LOG:
    case BlockType.DARK_LOG:
    case BlockType.PINE_LOG:
    case BlockType.CRAFTING_TABLE:
    case BlockType.CHEST:
    case BlockType.BOOKSHELF:
    case BlockType.DOOR:
    case BlockType.BED:
    case BlockType.BED_HEAD:
      baseMs = 680;
      break;
    case BlockType.PACKED_ICE:
    case BlockType.STONE:
    case BlockType.COBBLESTONE:
    case BlockType.SANDSTONE:
    case BlockType.CHISELED_SANDSTONE:
    case BlockType.COAL_ORE:
    case BlockType.IRON_ORE:
    case BlockType.COPPER_ORE:
    case BlockType.FURNACE:
    case BlockType.ICE_LANTERN:
      baseMs = 920;
      break;
    case BlockType.BLUE_ICE:
    case BlockType.GOLD_ORE:
    case BlockType.REDSTONE_ORE:
    case BlockType.DIAMOND_ORE:
    case BlockType.NETHER_QUARTZ_ORE:
    case BlockType.END_STONE:
      baseMs = 1220;
      break;
    case BlockType.EMERALD_ORE:
      baseMs = 1320;
      break;
    case BlockType.OBSIDIAN:
      baseMs = 2600;
      break;
    default:
      baseMs = 620;
      break;
  }

  // Tool synergy multiplier
  let toolSpeed = 1.0;
  const isPick =
    heldTool === BlockType.WOOD_PICKAXE ||
    heldTool === BlockType.PICKAXE ||
    heldTool === BlockType.IRON_PICKAXE ||
    heldTool === BlockType.GOLD_PICKAXE ||
    heldTool === BlockType.DIAMOND_PICKAXE ||
    heldTool === BlockType.FROST_PICKAXE;
  const isAxe =
    heldTool === BlockType.AXE ||
    heldTool === BlockType.STONE_AXE ||
    heldTool === BlockType.IRON_AXE ||
    heldTool === BlockType.GOLD_AXE ||
    heldTool === BlockType.DIAMOND_AXE ||
    heldTool === BlockType.EVERGREEN_AXE;
  const isShovel =
    heldTool === BlockType.WOOD_SHOVEL ||
    heldTool === BlockType.SHOVEL ||
    heldTool === BlockType.IRON_SHOVEL ||
    heldTool === BlockType.GOLD_SHOVEL ||
    heldTool === BlockType.DIAMOND_SHOVEL ||
    heldTool === BlockType.SNOW_SHOVEL;

  const isRockOrOreOrIce =
    blockType === BlockType.STONE ||
    blockType === BlockType.COBBLESTONE ||
    blockType === BlockType.SANDSTONE ||
    blockType === BlockType.COAL_ORE ||
    blockType === BlockType.IRON_ORE ||
    blockType === BlockType.GOLD_ORE ||
    blockType === BlockType.REDSTONE_ORE ||
    blockType === BlockType.DIAMOND_ORE ||
    blockType === BlockType.EMERALD_ORE ||
    blockType === BlockType.COPPER_ORE ||
    blockType === BlockType.OBSIDIAN ||
    blockType === BlockType.ICE ||
    blockType === BlockType.PACKED_ICE ||
    blockType === BlockType.BLUE_ICE ||
    blockType === BlockType.ICE_LANTERN ||
    blockType === BlockType.FURNACE;

  const isWoodBlock =
    blockType === BlockType.LOG ||
    blockType === BlockType.WOOD ||
    blockType === BlockType.PINE_LOG ||
    blockType === BlockType.CHERRY_LOG ||
    blockType === BlockType.CHERRY_WOOD ||
    blockType === BlockType.GREY_LOG ||
    blockType === BlockType.GREY_WOOD ||
    blockType === BlockType.DARK_LOG ||
    blockType === BlockType.CRAFTING_TABLE ||
    blockType === BlockType.CHEST ||
    blockType === BlockType.BOOKSHELF;

  const isSoftSoil =
    blockType === BlockType.DIRT ||
    blockType === BlockType.GRASS ||
    blockType === BlockType.SAND ||
    blockType === BlockType.GRAVEL ||
    blockType === BlockType.SNOW ||
    blockType === BlockType.SNOW_LAYER ||
    blockType === BlockType.SOUL_SAND;

  if (isPick && isRockOrOreOrIce) {
    if (heldTool === BlockType.DIAMOND_PICKAXE || heldTool === BlockType.FROST_PICKAXE) toolSpeed = 2.0;
    else if (heldTool === BlockType.GOLD_PICKAXE) toolSpeed = 2.15;
    else if (heldTool === BlockType.IRON_PICKAXE) toolSpeed = 1.75;
    else if (heldTool === BlockType.PICKAXE) toolSpeed = 1.5;
    else toolSpeed = 1.25;
  } else if (isAxe && isWoodBlock) {
    if (heldTool === BlockType.DIAMOND_AXE || heldTool === BlockType.EVERGREEN_AXE) toolSpeed = 2.0;
    else if (heldTool === BlockType.GOLD_AXE) toolSpeed = 2.1;
    else if (heldTool === BlockType.IRON_AXE) toolSpeed = 1.75;
    else if (heldTool === BlockType.STONE_AXE) toolSpeed = 1.5;
    else toolSpeed = 1.3;
  } else if (isShovel && isSoftSoil) {
    if (heldTool === BlockType.DIAMOND_SHOVEL || heldTool === BlockType.SNOW_SHOVEL) toolSpeed = 2.0;
    else if (heldTool === BlockType.GOLD_SHOVEL) toolSpeed = 2.1;
    else if (heldTool === BlockType.IRON_SHOVEL) toolSpeed = 1.75;
    else if (heldTool === BlockType.SHOVEL) toolSpeed = 1.5;
    else toolSpeed = 1.3;
  }

  return Math.max(140, Math.round(baseMs / toolSpeed));
}

const SILK_TOUCH_PRESERVED_BLOCKS = new Set<BlockType>([
  BlockType.STONE,
  BlockType.GRASS,
  BlockType.AUTUMN_GRASS,
  BlockType.DARK_GRASS,
  BlockType.GLASS,
  BlockType.ICE,
  BlockType.PACKED_ICE,
  BlockType.BLUE_ICE,
  BlockType.COAL_ORE,
  BlockType.IRON_ORE,
  BlockType.GOLD_ORE,
  BlockType.DIAMOND_ORE,
  BlockType.EMERALD_ORE,
  BlockType.REDSTONE_ORE,
  BlockType.COPPER_ORE,
  BlockType.NETHER_QUARTZ_ORE,
  BlockType.BOOKSHELF,
  BlockType.GLOWSTONE,
  BlockType.PINE_LEAVES,
  BlockType.LEAVES,
  BlockType.CHERRY_LEAVES,
  BlockType.DARK_LEAVES,
  BlockType.AUTUMN_LEAVES,
  BlockType.FROST_CRYSTAL_CLUSTER,
]);

const FORTUNE_SCALABLE_RESOURCES = new Set<BlockType>([
  BlockType.COAL,
  BlockType.RAW_IRON,
  BlockType.RAW_GOLD,
  BlockType.RAW_COPPER,
  BlockType.DIAMOND_ORE,
  BlockType.EMERALD,
  BlockType.REDSTONE,
  BlockType.WHEAT,
  BlockType.APPLE,
  BlockType.FROST_SHARD,
  BlockType.SNOW,
]);

export function getPickaxeTierLevel(heldTool: BlockType): number {
  if (heldTool === BlockType.DIAMOND_PICKAXE || heldTool === BlockType.FROST_PICKAXE) return 4;
  if (heldTool === BlockType.IRON_PICKAXE) return 3;
  if (heldTool === BlockType.PICKAXE || heldTool === BlockType.GOLD_PICKAXE) return 2;
  if (heldTool === BlockType.WOOD_PICKAXE) return 1;
  return 0;
}

export function getRequiredPickaxeTier(blockType: BlockType): number {
  if (blockType === BlockType.OBSIDIAN) return 4;
  if (
    blockType === BlockType.GOLD_ORE ||
    blockType === BlockType.REDSTONE_ORE ||
    blockType === BlockType.DIAMOND_ORE ||
    blockType === BlockType.EMERALD_ORE
  ) {
    return 3;
  }
  if (blockType === BlockType.IRON_ORE || blockType === BlockType.COPPER_ORE) {
    return 2;
  }
  if (
    blockType === BlockType.STONE ||
    blockType === BlockType.COBBLESTONE ||
    blockType === BlockType.SANDSTONE ||
    blockType === BlockType.CHISELED_SANDSTONE ||
    blockType === BlockType.COAL_ORE ||
    blockType === BlockType.FURNACE ||
    blockType === BlockType.NETHER_QUARTZ_ORE ||
    blockType === BlockType.NETHER_BRICKS ||
    blockType === BlockType.END_STONE
  ) {
    return 1;
  }
  return 0;
}

export function canToolHarvestBlockDrops(blockType: BlockType, heldTool: BlockType): boolean {
  const reqTier = getRequiredPickaxeTier(blockType);
  if (reqTier <= 0) return true;
  return getPickaxeTierLevel(heldTool) >= reqTier;
}

export function getEnchantedBlockDrops(
  brokenBlock: BlockType,
  enchantments: readonly EnchantmentId[] | undefined,
  rng: () => number = Math.random
): { type: BlockType; count: number }[] {
  const active = normalizeEnchantmentsList(enchantments);
  if (active.includes('silk_touch') && SILK_TOUCH_PRESERVED_BLOCKS.has(brokenBlock)) {
    return [{ type: brokenBlock, count: 1 }];
  }

  // ICE normally shatters unless mined with Silk Touch
  if (brokenBlock === BlockType.ICE) {
    return [];
  }

  const baseDrops = getBlockDrops(brokenBlock);
  const fortuneLevel = active.includes('fortune_2') ? 2 : active.includes('fortune_1') ? 1 : 0;
  if (fortuneLevel === 0) {
    return baseDrops;
  }

  return baseDrops.map((entry) => {
    if (!FORTUNE_SCALABLE_RESOURCES.has(entry.type)) {
      return entry;
    }
    const r = rng();
    let multiplier = 1;
    if (fortuneLevel === 1) {
      if (r < 0.35) multiplier = 2;
    } else if (fortuneLevel === 2) {
      if (r < 0.28) multiplier = 3;
      else if (r < 0.65) multiplier = 2;
    }
    return {
      type: entry.type,
      count: entry.count * multiplier,
    };
  });
}
