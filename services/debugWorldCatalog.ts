import { BlockType } from '../types';
import { BLOCK_COLORS, BLOCK_NAMES } from '../constants';

export type DebugBlockCategoryId =
  | 'Natural'
  | 'Building'
  | 'Decorative'
  | 'Functional'
  | 'Special'
  | 'Biomes'
  | 'Christmas'
  | 'Experimental';

export interface DebugBlockCategoryMeta {
  id: DebugBlockCategoryId;
  labelEs: string;
  labelEn: string;
  accentHex: string;
  platformBlock: BlockType;
  borderBlock: BlockType;
  originX: number;
  originZ: number;
}

export interface DebugBlockPlacement {
  blockType: BlockType;
  enumName: string;
  displayName: string;
  colorHex: string;
  category: DebugBlockCategoryId;
  x: number;
  y: number;
  z: number;
  indexInCategory: number;
}

export const DEBUG_FLOOR_Y = 56;
export const DEBUG_PEDESTAL_Y = DEBUG_FLOOR_Y + 1;
export const DEBUG_BLOCK_Y = DEBUG_FLOOR_Y + 2;

export const DEBUG_CATEGORIES: readonly DebugBlockCategoryMeta[] = [
  {
    id: 'Natural',
    labelEs: 'Natural',
    labelEn: 'Natural',
    accentHex: '#22c55e',
    platformBlock: BlockType.STONE,
    borderBlock: BlockType.GRASS,
    originX: -48,
    originZ: -32,
  },
  {
    id: 'Building',
    labelEs: 'Construcción',
    labelEn: 'Building',
    accentHex: '#f59e0b',
    platformBlock: BlockType.STONE,
    borderBlock: BlockType.WOOD,
    originX: -12,
    originZ: -32,
  },
  {
    id: 'Decorative',
    labelEs: 'Decoración',
    labelEn: 'Decorative',
    accentHex: '#ec4899',
    platformBlock: BlockType.STONE,
    borderBlock: BlockType.WOOL,
    originX: 24,
    originZ: -32,
  },
  {
    id: 'Functional',
    labelEs: 'Funcional',
    labelEn: 'Functional',
    accentHex: '#38bdf8',
    platformBlock: BlockType.STONE,
    borderBlock: BlockType.COPPER_BLOCK,
    originX: -48,
    originZ: 4,
  },
  {
    id: 'Special',
    labelEs: 'Especial',
    labelEn: 'Special',
    accentHex: '#a855f7',
    platformBlock: BlockType.OBSIDIAN,
    borderBlock: BlockType.GLOWSTONE,
    originX: -12,
    originZ: 4,
  },
  {
    id: 'Biomes',
    labelEs: 'Biomas',
    labelEn: 'Biomes',
    accentHex: '#14b8a6',
    platformBlock: BlockType.STONE,
    borderBlock: BlockType.CHERRY_WOOD,
    originX: 24,
    originZ: 4,
  },
  {
    id: 'Christmas',
    labelEs: 'Navidad',
    labelEn: 'Christmas',
    accentHex: '#ef4444',
    platformBlock: BlockType.PACKED_ICE,
    borderBlock: BlockType.SNOW_BRICK,
    originX: -30,
    originZ: 40,
  },
  {
    id: 'Experimental',
    labelEs: 'Experimental / Otros',
    labelEn: 'Experimental / Other',
    accentHex: '#eab308',
    platformBlock: BlockType.CONCRETE,
    borderBlock: BlockType.GOLD_ORE,
    originX: 12,
    originZ: 40,
  },
];

const CATEGORY_SETS: Record<DebugBlockCategoryId, ReadonlySet<BlockType>> = {
  Natural: new Set<BlockType>([
    BlockType.GRASS,
    BlockType.DIRT,
    BlockType.STONE,
    BlockType.LOG,
    BlockType.LEAVES,
    BlockType.BEDROCK,
    BlockType.WATER,
    BlockType.LAVA,
    BlockType.SAND,
    BlockType.GRAVEL,
    BlockType.OBSIDIAN,
    BlockType.COAL_ORE,
    BlockType.IRON_ORE,
    BlockType.GOLD_ORE,
    BlockType.REDSTONE_ORE,
    BlockType.DIAMOND_ORE,
    BlockType.COPPER_ORE,
    BlockType.SULFUR,
    BlockType.COBBLESTONE,
    BlockType.COAL,
    BlockType.CHARCOAL,
    BlockType.RAW_IRON,
    BlockType.IRON_INGOT,
    BlockType.RAW_GOLD,
    BlockType.GOLD_INGOT,
    BlockType.RAW_COPPER,
    BlockType.COPPER_INGOT,
    BlockType.EMERALD,
    BlockType.EMERALD_ORE,
  ]),
  Building: new Set<BlockType>([
    BlockType.WOOD,
    BlockType.TERRACOTTA_WHITE,
    BlockType.TERRACOTTA_ORANGE,
    BlockType.TERRACOTTA_RED,
    BlockType.TERRACOTTA_YELLOW,
    BlockType.TERRACOTTA_BROWN,
    BlockType.TERRACOTTA_LIGHT_GRAY,
    BlockType.TERRACOTTA_BLUE,
    BlockType.COPPER_BLOCK,
    BlockType.OXIDIZED_COPPER,
    BlockType.WOOL,
    BlockType.WOOL_STAIRS,
    BlockType.CONCRETE,
    BlockType.CONCRETE_STAIRS,
    BlockType.RED_WOOL,
    BlockType.YELLOW_WOOL,
    BlockType.SANDSTONE,
    BlockType.CHISELED_SANDSTONE,
    BlockType.GLASS,
    BlockType.BOOKSHELF,
    BlockType.STICK,
    BlockType.PAPER,
    BlockType.SUGAR,
  ]),
  Decorative: new Set<BlockType>([
    BlockType.MUSHROOM_RED,
    BlockType.MUSHROOM_BROWN,
    BlockType.CACTUS,
    BlockType.FLOWER_RED,
    BlockType.FLOWER_YELLOW,
    BlockType.AUTUMN_FLOWER,
    BlockType.CUSHION,
    BlockType.SUGAR_CANE,
    BlockType.BAMBOO,
    BlockType.VINES,
    BlockType.CHICKEN_EGG,
    BlockType.FROG_EGGS,
  ]),
  Functional: new Set<BlockType>([
    BlockType.BUCKET_EMPTY,
    BlockType.BUCKET_WATER,
    BlockType.BUCKET_LAVA,
    BlockType.BUCKET_MILK,
    BlockType.BED,
    BlockType.TORCH,
    BlockType.DOOR,
    BlockType.CRAFTING_TABLE,
    BlockType.FURNACE,
    BlockType.CHEST,
    BlockType.CARTOGRAPHY_TABLE,
    BlockType.JUKEBOX,
    BlockType.FLINT_AND_STEEL,
    BlockType.MAP,
    BlockType.LOCATOR_MAP,
    BlockType.REDSTONE,
    BlockType.FIRE,
    BlockType.SWORD,
    BlockType.PICKAXE,
    BlockType.AXE,
    BlockType.SHOVEL,
    BlockType.WOOD_SWORD,
    BlockType.WOOD_PICKAXE,
    BlockType.WOOD_SHOVEL,
    BlockType.STONE_SWORD,
    BlockType.STONE_AXE,
    BlockType.IRON_PICKAXE,
    BlockType.IRON_AXE,
    BlockType.IRON_SHOVEL,
    BlockType.GOLD_SWORD,
    BlockType.GOLD_PICKAXE,
    BlockType.GOLD_AXE,
    BlockType.GOLD_SHOVEL,
    BlockType.DIAMOND_SWORD,
    BlockType.DIAMOND_PICKAXE,
    BlockType.DIAMOND_AXE,
    BlockType.DIAMOND_SHOVEL,
    BlockType.APPLE,
    BlockType.WHEAT,
    BlockType.BREAD,
    BlockType.RAW_PORK,
    BlockType.COOKED_PORK,
    BlockType.RAW_MUTTON,
    BlockType.COOKED_MUTTON,
    BlockType.RAW_CHICKEN,
    BlockType.COOKED_CHICKEN,
    BlockType.ROTTEN_FLESH,
    BlockType.LEATHER,
  ]),
  Special: new Set<BlockType>([
    BlockType.PORTAL,
    BlockType.END_PORTAL_FRAME,
    BlockType.END_PORTAL_FRAME_LIT,
    BlockType.END_PORTAL,
    BlockType.ENDER_PEARL,
    BlockType.ENDER_EYE,
    BlockType.MUSIC_DISC_CAT,
    BlockType.MUSIC_DISC_CHIRP,
    BlockType.MUSIC_DISC_BLOCKS,
    BlockType.MUSIC_DISC_MELLOHI,
    BlockType.BOOK_SILK_TOUCH,
    BlockType.BOOK_EFFICIENCY_1,
    BlockType.BOOK_EFFICIENCY_3,
    BlockType.BOOK_FORTUNE_1,
    BlockType.BOOK_FORTUNE_2,
    BlockType.SPAWN_EGG_PIG,
    BlockType.SPAWN_EGG_SHEEP,
    BlockType.SPAWN_EGG_CHICKEN,
    BlockType.SPAWN_EGG_FROG,
    BlockType.SPAWN_EGG_CAT,
    BlockType.SPAWN_EGG_WOLF,
    BlockType.SPAWN_EGG_VILLAGER,
    BlockType.SPAWN_EGG_IRON_GOLEM,
    BlockType.SPAWN_EGG_ZOMBIE,
    BlockType.SPAWN_EGG_CREEPER,
    BlockType.SPAWN_EGG_SKELETON,
    BlockType.SPAWN_EGG_SNOW_SKELETON,
    BlockType.SPAWN_EGG_SWAMP_SKELETON,
    BlockType.SPAWN_EGG_ENDERMAN,
    BlockType.SPAWN_EGG_HOGLIN,
    BlockType.SPAWN_EGG_ZOMBIFIED_PIGLIN,
    BlockType.SPAWN_EGG_FROZEN_ZOMBIE,
  ]),
  Biomes: new Set<BlockType>([
    BlockType.AUTUMN_GRASS,
    BlockType.AUTUMN_LEAVES,
    BlockType.GREY_LOG,
    BlockType.GREY_WOOD,
    BlockType.NETHERRACK,
    BlockType.SOUL_SAND,
    BlockType.GLOWSTONE,
    BlockType.NETHER_QUARTZ_ORE,
    BlockType.NETHER_BRICKS,
    BlockType.CRIMSON_NYLIUM,
    BlockType.WARPED_NYLIUM,
    BlockType.MOSS,
    BlockType.CHERRY_LOG,
    BlockType.CHERRY_LEAVES,
    BlockType.CHERRY_WOOD,
    BlockType.DARK_LOG,
    BlockType.DARK_LEAVES,
    BlockType.DARK_GRASS,
    BlockType.END_STONE,
    BlockType.SNOW,
    BlockType.SNOW_LAYER,
    BlockType.ICE,
    BlockType.PACKED_ICE,
    BlockType.BLUE_ICE,
    BlockType.PINE_LOG,
    BlockType.PINE_LEAVES,
  ]),
  Christmas: new Set<BlockType>([
    BlockType.ICE_LANTERN,
    BlockType.FROST_SHARD,
    BlockType.ICE_SKATES,
    BlockType.FROST_HELMET,
    BlockType.FROST_CHESTPLATE,
    BlockType.FROST_LEGGINGS,
    BlockType.FROST_BOOTS,
    BlockType.CANDY_HELMET,
    BlockType.CANDY_CHESTPLATE,
    BlockType.CANDY_LEGGINGS,
    BlockType.CANDY_BOOTS,
    BlockType.CANDY_CANE_SWORD,
    BlockType.FROST_PICKAXE,
    BlockType.EVERGREEN_AXE,
    BlockType.SNOW_SHOVEL,
    BlockType.GINGERBREAD_COOKIE,
    BlockType.HOT_COCOA,
    BlockType.XMAS_TREE_DECOR,
    BlockType.XMAS_WREATH,
    BlockType.XMAS_LIGHTS,
    BlockType.XMAS_STOCKING,
    BlockType.XMAS_SNOWMAN_DECOR,
    BlockType.XMAS_SNOW_GLOBE,
    BlockType.XMAS_NUTCRACKER,
    BlockType.XMAS_GARLAND,
    BlockType.XMAS_CANDY_LANTERN,
    BlockType.XMAS_STAR_TOPPER,
    BlockType.XMAS_GIFT_BOX,
    BlockType.XMAS_BELL_ORNAMENT,
    BlockType.CANDY_COIN_TOKEN,
    BlockType.FROST_CRYSTAL_CLUSTER,
    BlockType.XMAS_GIFT_GOLD,
    BlockType.FROST_CRYSTAL,
    BlockType.CANDY_CANE,
    BlockType.FROST_ICE,
    BlockType.SNOW_BRICK,
  ]),
  Experimental: new Set<BlockType>([]),
};

export function classifyDebugBlock(blockType: BlockType, enumName: string): DebugBlockCategoryId {
  for (const cat of DEBUG_CATEGORIES) {
    if (cat.id !== 'Experimental' && CATEGORY_SETS[cat.id].has(blockType)) {
      return cat.id;
    }
  }
  const upper = enumName.toUpperCase();
  if (upper.startsWith('XMAS_') || upper.startsWith('FROST_') || upper.startsWith('CANDY_')) {
    return 'Christmas';
  }
  if (upper.startsWith('SPAWN_EGG_') || upper.startsWith('BOOK_')) {
    return 'Special';
  }
  return 'Experimental';
}

export interface DebugWorldLayout {
  placements: DebugBlockPlacement[];
  byCoordKey: Map<string, DebugBlockPlacement>;
  byCategory: Record<DebugBlockCategoryId, DebugBlockPlacement[]>;
  categoryTeleports: Array<{
    id: DebugBlockCategoryId;
    labelEs: string;
    labelEn: string;
    accentHex: string;
    count: number;
    x: number;
    y: number;
    z: number;
  }>;
  totalBlocks: number;
}

let cachedDebugLayout: DebugWorldLayout | null = null;

export function getDebugWorldLayout(): DebugWorldLayout {
  if (cachedDebugLayout) return cachedDebugLayout;

  // Dynamically enumerate ALL enum entries (no hardcoded block lists, zero duplicates)
  const seenIds = new Set<number>();
  const enumEntries: Array<{ blockType: BlockType; enumName: string }> = [];

  for (const [key, val] of Object.entries(BlockType)) {
    if (typeof val !== 'number') continue;
    if (val === BlockType.AIR || val === BlockType.BED_HEAD) continue;
    if (seenIds.has(val)) continue;
    seenIds.add(val);
    enumEntries.push({ blockType: val as BlockType, enumName: key });
  }
  enumEntries.sort((a, b) => a.blockType - b.blockType);

  const byCategory: Record<DebugBlockCategoryId, DebugBlockPlacement[]> = {
    Natural: [],
    Building: [],
    Decorative: [],
    Functional: [],
    Special: [],
    Biomes: [],
    Christmas: [],
    Experimental: [],
  };

  const placements: DebugBlockPlacement[] = [];
  const byCoordKey = new Map<string, DebugBlockPlacement>();
  const grouped = new Map<DebugBlockCategoryId, Array<{ blockType: BlockType; enumName: string }>>();
  for (const cat of DEBUG_CATEGORIES) grouped.set(cat.id, []);

  for (const entry of enumEntries) {
    const cat = classifyDebugBlock(entry.blockType, entry.enumName);
    grouped.get(cat)!.push(entry);
  }

  const COLUMNS_PER_SECTION = 8;
  const SPACING = 3; // 2-block walkable aisle around every displayed block

  const categoryTeleports: DebugWorldLayout['categoryTeleports'] = [];

  for (const catMeta of DEBUG_CATEGORIES) {
    const list = grouped.get(catMeta.id) || [];
    list.forEach((entry, idx) => {
      const col = idx % COLUMNS_PER_SECTION;
      const row = Math.floor(idx / COLUMNS_PER_SECTION);
      const x = catMeta.originX + col * SPACING;
      const z = catMeta.originZ + row * SPACING;
      const y = DEBUG_BLOCK_Y;

      const placement: DebugBlockPlacement = {
        blockType: entry.blockType,
        enumName: entry.enumName,
        displayName: BLOCK_NAMES[entry.blockType] || entry.enumName,
        colorHex: BLOCK_COLORS[entry.blockType] || '#94a3b8',
        category: catMeta.id,
        x,
        y,
        z,
        indexInCategory: idx,
      };
      placements.push(placement);
      byCategory[catMeta.id].push(placement);
      byCoordKey.set(`${x},${y},${z}`, placement);
      byCoordKey.set(`${x},${DEBUG_PEDESTAL_Y},${z}`, placement);
    });

    categoryTeleports.push({
      id: catMeta.id,
      labelEs: catMeta.labelEs,
      labelEn: catMeta.labelEn,
      accentHex: catMeta.accentHex,
      count: list.length,
      x: catMeta.originX + 4,
      y: DEBUG_PEDESTAL_Y + 1,
      z: catMeta.originZ - 3,
    });
  }

  cachedDebugLayout = {
    placements,
    byCoordKey,
    byCategory,
    categoryTeleports,
    totalBlocks: placements.length,
  };
  return cachedDebugLayout;
}
