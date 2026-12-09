export interface PlayerProgressionState {
  xp: number;
  level: number;
  blocksMined: number;
  blocksPlaced: number;
  itemsCrafted: number;
  mobsDefeated: number;
  biomesDiscovered: string[];
  claimedRewardLevels: number[];
  updatedAt: number;
}

export interface ExplorerRankInfo {
  level: number;
  titleEs: string;
  titleEn: string;
  badgeColor: string;
  icon: string;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progressPct: number;
}

export interface LevelRewardDef {
  level: number;
  indefs: number;
  candyCoins: number;
  titleEs: string;
  titleEn: string;
}

export const LEVEL_MILESTONE_REWARDS: readonly LevelRewardDef[] = [
  { level: 2, indefs: 40, candyCoins: 15, titleEs: 'Primeros Pasos', titleEn: 'First Steps' },
  { level: 3, indefs: 60, candyCoins: 20, titleEs: 'Explorador Curioso', titleEn: 'Curious Explorer' },
  { level: 5, indefs: 100, candyCoins: 35, titleEs: 'Minero Veterano', titleEn: 'Veteran Miner' },
  { level: 8, indefs: 150, candyCoins: 50, titleEs: 'Arquitecto Alpha', titleEn: 'Alpha Architect' },
  { level: 10, indefs: 220, candyCoins: 75, titleEs: 'Maestro de Biomas', titleEn: 'Biome Master' },
  { level: 15, indefs: 320, candyCoins: 100, titleEs: 'Leyenda del Voxel', titleEn: 'Voxel Legend' },
  { level: 20, indefs: 500, candyCoins: 150, titleEs: 'Conquistador Supremo', titleEn: 'Supreme Conqueror' },
];

export function createInitialProgression(): PlayerProgressionState {
  return {
    xp: 0,
    level: 1,
    blocksMined: 0,
    blocksPlaced: 0,
    itemsCrafted: 0,
    mobsDefeated: 0,
    biomesDiscovered: ['plains'],
    claimedRewardLevels: [],
    updatedAt: Date.now(),
  };
}

export function getXpRequiredForLevel(level: number): number {
  const safeLvl = Math.max(1, Math.floor(level));
  // Gentle quadratic curve: Lvl 1->2 = 100 XP, Lvl 2->3 = 160 XP, Lvl 5->6 = 340 XP
  return 100 + (safeLvl - 1) * 60;
}

export function computeLevelFromTotalXp(totalXp: number): {
  level: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progressPct: number;
} {
  let rem = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (level < 100) {
    const req = getXpRequiredForLevel(level);
    if (rem < req) {
      return {
        level,
        xpIntoLevel: rem,
        xpForNextLevel: req,
        progressPct: Math.min(100, Math.round((rem / req) * 100)),
      };
    }
    rem -= req;
    level += 1;
  }
  return { level: 100, xpIntoLevel: rem, xpForNextLevel: 6040, progressPct: 100 };
}

export function getExplorerRankInfo(totalXp: number): ExplorerRankInfo {
  const calc = computeLevelFromTotalXp(totalXp);
  const { level } = calc;
  if (level >= 20) {
    return { ...calc, titleEs: 'Leyenda Inmortal', titleEn: 'Immortal Legend', badgeColor: '#f59e0b', icon: 'fa-crown' };
  }
  if (level >= 15) {
    return { ...calc, titleEs: 'Maestro del Voxel', titleEn: 'Voxel Master', badgeColor: '#a855f7', icon: 'fa-gem' };
  }
  if (level >= 10) {
    return { ...calc, titleEs: 'Arquitecto Alpha', titleEn: 'Alpha Architect', badgeColor: '#06b6d4', icon: 'fa-compass-drafting' };
  }
  if (level >= 5) {
    return { ...calc, titleEs: 'Minero Intrépido', titleEn: 'Intrepid Miner', badgeColor: '#10b981', icon: 'fa-hammer' };
  }
  if (level >= 2) {
    return { ...calc, titleEs: 'Viajero del Mundo', titleEn: 'World Traveler', badgeColor: '#38bdf8', icon: 'fa-compass' };
  }
  return { ...calc, titleEs: 'Aprendiz Novato', titleEn: 'Novice Apprentice', badgeColor: '#94a3b8', icon: 'fa-seedling' };
}

export function awardProgressionXp(
  state: PlayerProgressionState,
  deltaXp: number,
  statUpdates?: Partial<{
    blocksMined: number;
    blocksPlaced: number;
    itemsCrafted: number;
    mobsDefeated: number;
    discoveredBiome: string;
  }>
): { nextState: PlayerProgressionState; leveledUpTo: number | null } {
  const safeDelta = Math.max(0, Math.floor(deltaXp));
  const nextXp = Math.max(0, state.xp + safeDelta);
  const calc = computeLevelFromTotalXp(nextXp);
  const biomes = statUpdates?.discoveredBiome && !state.biomesDiscovered.includes(statUpdates.discoveredBiome)
    ? [...state.biomesDiscovered, statUpdates.discoveredBiome].slice(0, 32)
    : state.biomesDiscovered;

  const leveledUpTo = calc.level > state.level ? calc.level : null;
  const nextState: PlayerProgressionState = {
    ...state,
    xp: nextXp,
    level: calc.level,
    blocksMined: state.blocksMined + (statUpdates?.blocksMined || 0),
    blocksPlaced: state.blocksPlaced + (statUpdates?.blocksPlaced || 0),
    itemsCrafted: state.itemsCrafted + (statUpdates?.itemsCrafted || 0),
    mobsDefeated: state.mobsDefeated + (statUpdates?.mobsDefeated || 0),
    biomesDiscovered: biomes,
    updatedAt: Date.now(),
  };
  return { nextState, leveledUpTo };
}

export function mergeProgressionStates(
  a: PlayerProgressionState,
  b: PlayerProgressionState
): PlayerProgressionState {
  const xp = Math.max(a.xp || 0, b.xp || 0);
  const calc = computeLevelFromTotalXp(xp);
  const claimedSet = new Set<number>([...(a.claimedRewardLevels || []), ...(b.claimedRewardLevels || [])]);
  const biomesSet = new Set<string>([...(a.biomesDiscovered || []), ...(b.biomesDiscovered || [])]);
  return {
    xp,
    level: calc.level,
    blocksMined: Math.max(a.blocksMined || 0, b.blocksMined || 0),
    blocksPlaced: Math.max(a.blocksPlaced || 0, b.blocksPlaced || 0),
    itemsCrafted: Math.max(a.itemsCrafted || 0, b.itemsCrafted || 0),
    mobsDefeated: Math.max(a.mobsDefeated || 0, b.mobsDefeated || 0),
    biomesDiscovered: Array.from(biomesSet).slice(0, 32),
    claimedRewardLevels: Array.from(claimedSet).sort((x, y) => x - y),
    updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0),
  };
}
