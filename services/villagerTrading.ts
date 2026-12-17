import { BlockType, EntityData, VillagerPersistedState, VillagerProfession, VillagerTradeOffer } from '../types';

export interface VillagerRankMeta {
  level: number;
  titleEs: string;
  titleEn: string;
  minXp: number;
  badgeColor: string;
}

export const VILLAGER_RANKS: readonly VillagerRankMeta[] = [
  { level: 1, titleEs: 'Novato', titleEn: 'Novice', minXp: 0, badgeColor: '#a1a1aa' },
  { level: 2, titleEs: 'Aprendiz', titleEn: 'Apprentice', minXp: 15, badgeColor: '#84cc16' },
  { level: 3, titleEs: 'Oficial', titleEn: 'Journeyman', minXp: 45, badgeColor: '#eab308' },
  { level: 4, titleEs: 'Experto', titleEn: 'Expert', minXp: 95, badgeColor: '#10b981' },
  { level: 5, titleEs: 'Maestro', titleEn: 'Master', minXp: 175, badgeColor: '#38bdf8' },
];

export interface VillagerProfessionDisplay {
  profession: VillagerProfession;
  labelEs: string;
  labelEn: string;
  accentHex: string;
  robeColor: string;
  icon: string;
}

export const VILLAGER_PROFESSION_META: Record<VillagerProfession, VillagerProfessionDisplay> = {
  farmer: {
    profession: 'farmer',
    labelEs: 'Granjero',
    labelEn: 'Farmer',
    accentHex: '#eab308',
    robeColor: '#854d0e',
    icon: 'fa-wheat-awn',
  },
  blacksmith: {
    profession: 'blacksmith',
    labelEs: 'Herrero',
    labelEn: 'Blacksmith',
    accentHex: '#94a3b8',
    robeColor: '#334155',
    icon: 'fa-hammer',
  },
  librarian: {
    profession: 'librarian',
    labelEs: 'Bibliotecario',
    labelEn: 'Librarian',
    accentHex: '#a855f7',
    robeColor: '#e2e8f0',
    icon: 'fa-book',
  },
  cleric: {
    profession: 'cleric',
    labelEs: 'Clérigo',
    labelEn: 'Cleric',
    accentHex: '#c084fc',
    robeColor: '#6b21a8',
    icon: 'fa-flask',
  },
  villager: {
    profession: 'villager',
    labelEs: 'Comerciante',
    labelEn: 'Merchant',
    accentHex: '#10b981',
    robeColor: '#78350f',
    icon: 'fa-gem',
  },
};

export function getVillagerLevelFromXp(xp: number): number {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  let lvl = 1;
  for (const r of VILLAGER_RANKS) {
    if (safeXp >= r.minXp) lvl = r.level;
  }
  return lvl;
}

export function getVillagerRankMeta(levelOrXp: number, isXp = false): VillagerRankMeta {
  const lvl = isXp ? getVillagerLevelFromXp(levelOrXp) : Math.max(1, Math.min(5, Math.floor(levelOrXp || 1)));
  return VILLAGER_RANKS.find((r) => r.level === lvl) || VILLAGER_RANKS[0];
}

export function getNextVillagerRankThreshold(level: number): number | null {
  const next = VILLAGER_RANKS.find((r) => r.level === level + 1);
  return next ? next.minXp : null;
}

function makeOffer(
  id: string,
  minLevel: number,
  costItem: BlockType,
  costCount: number,
  rewardItem: BlockType,
  rewardCount: number,
  maxUses: number,
  xpReward: number
): VillagerTradeOffer {
  return {
    id,
    minLevel,
    costItem,
    costCount,
    rewardItem,
    rewardCount,
    maxUses,
    uses: 0,
    xpReward,
  };
}

export function buildDefaultOffersForProfession(profession: VillagerProfession): VillagerTradeOffer[] {
  switch (profession) {
    case 'farmer':
      return [
        makeOffer('farmer_sell_wheat', 1, BlockType.WHEAT, 8, BlockType.EMERALD, 1, 12, 6),
        makeOffer('farmer_buy_bread', 1, BlockType.EMERALD, 1, BlockType.BREAD, 4, 16, 5),
        makeOffer('farmer_buy_apples', 2, BlockType.EMERALD, 1, BlockType.APPLE, 4, 12, 8),
        makeOffer('farmer_sell_sugar_cane', 2, BlockType.SUGAR_CANE, 10, BlockType.EMERALD, 1, 12, 8),
        makeOffer('farmer_buy_cooked_pork', 3, BlockType.EMERALD, 2, BlockType.COOKED_PORK, 4, 10, 12),
        makeOffer('farmer_buy_cocoa', 4, BlockType.EMERALD, 3, BlockType.HOT_COCOA, 2, 8, 16),
        makeOffer('farmer_buy_cookies', 5, BlockType.EMERALD, 3, BlockType.GINGERBREAD_COOKIE, 4, 8, 22),
      ];
    case 'blacksmith':
      return [
        makeOffer('smith_sell_coal', 1, BlockType.COAL, 8, BlockType.EMERALD, 1, 12, 6),
        makeOffer('smith_buy_iron_pick', 1, BlockType.EMERALD, 3, BlockType.IRON_PICKAXE, 1, 6, 8),
        makeOffer('smith_sell_iron', 2, BlockType.IRON_INGOT, 3, BlockType.EMERALD, 2, 12, 10),
        makeOffer('smith_buy_iron_sword', 2, BlockType.EMERALD, 3, BlockType.SWORD, 1, 6, 10),
        makeOffer('smith_sell_gold', 3, BlockType.GOLD_INGOT, 3, BlockType.EMERALD, 2, 10, 14),
        makeOffer('smith_buy_diamond_pick', 4, BlockType.EMERALD, 6, BlockType.DIAMOND_PICKAXE, 1, 4, 22),
        makeOffer('smith_buy_diamond_sword', 5, BlockType.EMERALD, 5, BlockType.DIAMOND_SWORD, 1, 4, 28),
      ];
    case 'librarian':
      return [
        makeOffer('lib_sell_paper', 1, BlockType.PAPER, 10, BlockType.EMERALD, 1, 14, 6),
        makeOffer('lib_buy_bookshelf', 1, BlockType.EMERALD, 2, BlockType.BOOKSHELF, 1, 10, 7),
        makeOffer('lib_buy_eff1', 2, BlockType.EMERALD, 4, BlockType.BOOK_EFFICIENCY_1, 1, 6, 12),
        makeOffer('lib_buy_fortune1', 3, BlockType.EMERALD, 5, BlockType.BOOK_FORTUNE_1, 1, 5, 16),
        makeOffer('lib_buy_silk', 4, BlockType.EMERALD, 7, BlockType.BOOK_SILK_TOUCH, 1, 4, 22),
        makeOffer('lib_buy_eff3', 5, BlockType.EMERALD, 8, BlockType.BOOK_EFFICIENCY_3, 1, 4, 26),
        makeOffer('lib_buy_fortune2', 5, BlockType.EMERALD, 9, BlockType.BOOK_FORTUNE_2, 1, 3, 30),
      ];
    case 'cleric':
      return [
        makeOffer('cleric_sell_flesh', 1, BlockType.ROTTEN_FLESH, 8, BlockType.EMERALD, 1, 14, 6),
        makeOffer('cleric_buy_redstone', 1, BlockType.EMERALD, 1, BlockType.REDSTONE, 4, 12, 6),
        makeOffer('cleric_sell_copper', 2, BlockType.COPPER_INGOT, 4, BlockType.EMERALD, 2, 12, 10),
        makeOffer('cleric_buy_glowstone', 2, BlockType.EMERALD, 2, BlockType.GLOWSTONE, 3, 10, 12),
        makeOffer('cleric_buy_ender_pearl', 3, BlockType.EMERALD, 4, BlockType.ENDER_PEARL, 1, 8, 16),
        makeOffer('cleric_buy_ender_eye', 4, BlockType.EMERALD, 6, BlockType.ENDER_EYE, 1, 5, 24),
        makeOffer('cleric_buy_obsidian', 5, BlockType.EMERALD, 5, BlockType.OBSIDIAN, 4, 6, 26),
      ];
    case 'villager':
    default:
      return [
        makeOffer('vil_sell_wood', 1, BlockType.WOOD, 12, BlockType.EMERALD, 1, 14, 6),
        makeOffer('vil_buy_torches', 1, BlockType.EMERALD, 1, BlockType.TORCH, 8, 16, 5),
        makeOffer('vil_sell_cobble', 2, BlockType.COBBLESTONE, 16, BlockType.EMERALD, 1, 12, 8),
        makeOffer('vil_buy_bed', 2, BlockType.EMERALD, 2, BlockType.BED, 1, 6, 10),
        makeOffer('vil_buy_chest', 3, BlockType.EMERALD, 2, BlockType.CHEST, 2, 8, 14),
        makeOffer('vil_buy_bucket_milk', 4, BlockType.EMERALD, 3, BlockType.BUCKET_MILK, 1, 6, 18),
        makeOffer('vil_buy_diamond_axe', 5, BlockType.EMERALD, 6, BlockType.DIAMOND_AXE, 1, 4, 24),
      ];
  }
}

export function sanitizeVillagerTradeOffers(
  rawOffers: unknown,
  profession: VillagerProfession
): VillagerTradeOffer[] {
  const defaults = buildDefaultOffersForProfession(profession);
  if (!Array.isArray(rawOffers) || rawOffers.length === 0) {
    return defaults;
  }
  const usageMap = new Map<string, number>();
  for (const item of rawOffers) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id === 'string' && typeof o.uses === 'number' && Number.isFinite(o.uses)) {
      usageMap.set(o.id, Math.max(0, Math.floor(o.uses)));
    }
  }
  return defaults.map((def) => ({
    ...def,
    uses: Math.min(def.maxUses, usageMap.get(def.id) ?? 0),
  }));
}

export function resolveVillagerTradeState(
  villager: Pick<EntityData | VillagerPersistedState, 'profession' | 'tradeLevel' | 'tradeXp' | 'tradeOffers'>
): {
  profession: VillagerProfession;
  tradeXp: number;
  tradeLevel: number;
  tradeOffers: VillagerTradeOffer[];
} {
  const profession: VillagerProfession =
    villager.profession && villager.profession in VILLAGER_PROFESSION_META
      ? villager.profession
      : 'villager';
  const tradeXp = Math.max(0, Math.floor(Number(villager.tradeXp) || 0));
  const computedLevel = getVillagerLevelFromXp(tradeXp);
  const explicitLevel = Math.max(1, Math.min(5, Math.floor(Number(villager.tradeLevel) || 1)));
  const tradeLevel = Math.max(computedLevel, explicitLevel);
  const tradeOffers = sanitizeVillagerTradeOffers(villager.tradeOffers, profession);
  return { profession, tradeXp, tradeLevel, tradeOffers };
}

export interface ExecuteVillagerTradeParams {
  inventory: Record<number, number>;
  isCreative?: boolean;
  villager: EntityData;
  offerId: string;
}

export interface ExecuteVillagerTradeResult {
  ok: boolean;
  reason?: 'invalid_offer' | 'offer_locked' | 'out_of_stock' | 'insufficient_items';
  nextInventory: Record<number, number>;
  nextVillager: EntityData;
  leveledUp: boolean;
  previousLevel: number;
  nextLevel: number;
  playerXpGained: number;
}

export function executeVillagerTrade(params: ExecuteVillagerTradeParams): ExecuteVillagerTradeResult {
  const { inventory, isCreative = false, villager, offerId } = params;
  const resolved = resolveVillagerTradeState(villager);
  const targetOffer = resolved.tradeOffers.find((o) => o.id === offerId);
  if (!targetOffer) {
    return {
      ok: false,
      reason: 'invalid_offer',
      nextInventory: inventory,
      nextVillager: villager,
      leveledUp: false,
      previousLevel: resolved.tradeLevel,
      nextLevel: resolved.tradeLevel,
      playerXpGained: 0,
    };
  }
  if (targetOffer.minLevel > resolved.tradeLevel) {
    return {
      ok: false,
      reason: 'offer_locked',
      nextInventory: inventory,
      nextVillager: villager,
      leveledUp: false,
      previousLevel: resolved.tradeLevel,
      nextLevel: resolved.tradeLevel,
      playerXpGained: 0,
    };
  }
  if (targetOffer.uses >= targetOffer.maxUses) {
    return {
      ok: false,
      reason: 'out_of_stock',
      nextInventory: inventory,
      nextVillager: villager,
      leveledUp: false,
      previousLevel: resolved.tradeLevel,
      nextLevel: resolved.tradeLevel,
      playerXpGained: 0,
    };
  }

  const ownedCost = Math.max(0, Math.floor(inventory[targetOffer.costItem] || 0));
  if (!isCreative && ownedCost < targetOffer.costCount) {
    return {
      ok: false,
      reason: 'insufficient_items',
      nextInventory: inventory,
      nextVillager: villager,
      leveledUp: false,
      previousLevel: resolved.tradeLevel,
      nextLevel: resolved.tradeLevel,
      playerXpGained: 0,
    };
  }

  const nextInventory: Record<number, number> = { ...inventory };
  if (!isCreative) {
    const remaining = ownedCost - targetOffer.costCount;
    if (remaining <= 0) delete nextInventory[targetOffer.costItem];
    else nextInventory[targetOffer.costItem] = remaining;
  }
  nextInventory[targetOffer.rewardItem] =
    (nextInventory[targetOffer.rewardItem] || 0) + targetOffer.rewardCount;

  const nextOffers = resolved.tradeOffers.map((o) =>
    o.id === offerId ? { ...o, uses: Math.min(o.maxUses, o.uses + 1) } : o
  );
  const nextTradeXp = resolved.tradeXp + targetOffer.xpReward;
  const computedLevel = getVillagerLevelFromXp(nextTradeXp);
  const nextLevel = Math.max(resolved.tradeLevel, computedLevel);
  const leveledUp = nextLevel > resolved.tradeLevel;

  const nextVillager: EntityData = {
    ...villager,
    profession: resolved.profession,
    tradeXp: nextTradeXp,
    tradeLevel: nextLevel,
    tradeOffers: nextOffers,
  };

  return {
    ok: true,
    nextInventory,
    nextVillager,
    leveledUp,
    previousLevel: resolved.tradeLevel,
    nextLevel,
    playerXpGained: Math.max(4, Math.round(targetOffer.xpReward * 0.75)),
  };
}

export function restockVillagerOffers(villager: EntityData): EntityData {
  const resolved = resolveVillagerTradeState(villager);
  return {
    ...villager,
    profession: resolved.profession,
    tradeXp: resolved.tradeXp,
    tradeLevel: resolved.tradeLevel,
    tradeOffers: resolved.tradeOffers.map((o) => ({ ...o, uses: 0 })),
  };
}
