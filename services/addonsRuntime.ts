import { ADDONS_CATALOG, isAddonCompatible } from "./addonsCatalog";
import { AddonManifest, BlockType, InstalledAddonState } from "../types";

export interface ActiveAddonEffects {
  activeIds: string[];
  veinMiner: boolean;
  treecapitator: boolean;
  dropMagnetMultiplier: number;
  handLightBoost: boolean;
  hudRadar: boolean;
  fallDamageMultiplier: number;
  speedMultiplier: number;
  aquaLungs: boolean;
  xpMultiplier: number;
  friendlyFaunaBoost: boolean;
  smeltSpeedMultiplier: number;
  nightClarity: boolean;
  extraReachBlocks: number;
  crystalWater: boolean;
  ambientNatureAudio: boolean;
  waypointBeacons: boolean;
  botanicalBonus: boolean;
  combatSparks: boolean;
  survivorAlmanac: boolean;
  proFootsteps: boolean;
  // Paid addon powers
  jetpackThrusters: boolean;
  fortuneOreMultiplier: number;
  phoenixRegen: boolean;
  cinematicAtmosphere: boolean;
  titanHammer3x1: boolean;
  incomingDamageMultiplier: number;
  doubleJump: boolean;
  miningSpeedMultiplier: number;
  vampiricHealOnKill: number;
  guardianGolemBoost: boolean;
  geoOreScanner: boolean;
  keepInventoryAddon: boolean;
  symphonicAudio: boolean;
  indefDiamondBonus: boolean;
  arcticSpeedStride: boolean;
  blazeSolarAura: boolean;
  bestiaryHud: boolean;
  extraWaypointsCap: number;
}

export function resolveAddonDependencies(
  addonId: string,
  installed: Record<string, InstalledAddonState>,
  catalog: AddonManifest[] = ADDONS_CATALOG
): { ok: boolean; missingDeps: string[]; conflicts: string[] } {
  const def = catalog.find((a) => a.id === addonId);
  if (!def) return { ok: false, missingDeps: [], conflicts: ["unknown_addon"] };
  const missingDeps: string[] = [];
  const conflicts: string[] = [];

  for (const dep of def.dependencies || []) {
    if (!installed[dep]) missingDeps.push(dep);
  }
  for (const c of def.conflictsWith || []) {
    if (installed[c]?.enabledGlobal) conflicts.push(c);
  }
  return {
    ok: missingDeps.length === 0 && conflicts.length === 0,
    missingDeps,
    conflicts,
  };
}

export function computeActiveAddonEffects(
  worldActiveAddons: string[] | undefined,
  installedMap: Record<string, InstalledAddonState>,
  catalog: AddonManifest[] = ADDONS_CATALOG
): ActiveAddonEffects {
  // Combine globally enabled installed addons + per-world enabled addons (only if installed/compatible)
  const effectiveSet = new Set<string>();
  const worldList = Array.isArray(worldActiveAddons) ? worldActiveAddons : [];

  for (const id of worldList) {
    const def = catalog.find((a) => a.id === id);
    const inst = installedMap[id];
    if (def && inst && isAddonCompatible(def) && (def.tier === "free" || inst.purchased)) {
      effectiveSet.add(id);
    }
  }
  for (const [id, inst] of Object.entries(installedMap)) {
    if (!inst?.enabledGlobal) continue;
    const def = catalog.find((a) => a.id === id);
    if (def && isAddonCompatible(def) && (def.tier === "free" || inst.purchased)) {
      effectiveSet.add(id);
    }
  }

  const has = (id: string) => effectiveSet.has(id);

  let xpMult = 1;
  if (has("addon_free_xp_scholar")) xpMult *= 1.25;
  if (has("addon_paid_xp_master_x2")) xpMult *= 2.0;

  let reach = 0;
  if (has("addon_free_builder_reach")) reach += 1.5;
  if (has("addon_paid_architect_grid")) reach += 3.0;

  return {
    activeIds: Array.from(effectiveSet),
    veinMiner: has("addon_free_vein_miner"),
    treecapitator: has("addon_free_treecapitator"),
    dropMagnetMultiplier: has("addon_free_drop_magnet") ? 2.2 : 1.0,
    handLightBoost: has("addon_free_torch_aura") || has("addon_paid_blaze_lantern_core"),
    hudRadar: has("addon_free_hud_radar"),
    fallDamageMultiplier: has("addon_free_feather_step") ? 0.6 : 1.0,
    speedMultiplier: has("addon_free_sprint_boost") ? 1.15 : 1.0,
    aquaLungs: has("addon_free_aqua_lungs"),
    xpMultiplier: xpMult,
    friendlyFaunaBoost: has("addon_free_friendly_fauna"),
    smeltSpeedMultiplier: has("addon_free_fast_smelt_hint") ? 1.35 : 1.0,
    nightClarity: has("addon_free_night_clarity"),
    extraReachBlocks: reach,
    crystalWater: has("addon_free_crystal_clear_water"),
    ambientNatureAudio: has("addon_free_ambient_nature"),
    waypointBeacons: has("addon_free_waypoint_beacons"),
    botanicalBonus: has("addon_free_auto_replant"),
    combatSparks: has("addon_free_combat_spark"),
    survivorAlmanac: has("addon_free_starter_compass"),
    proFootsteps: has("addon_free_acoustic_footsteps"),
    jetpackThrusters: has("addon_paid_jetpack_thrusters"),
    fortuneOreMultiplier: has("addon_paid_fortune_overdrive") ? 2 : 1,
    phoenixRegen: has("addon_paid_phoenix_regen"),
    cinematicAtmosphere: has("addon_paid_vibrant_cinematic"),
    titanHammer3x1: has("addon_paid_titan_hammer"),
    incomingDamageMultiplier: has("addon_paid_obsidian_bulwark") ? 0.7 : 1.0,
    doubleJump: has("addon_paid_double_jump_ninja"),
    miningSpeedMultiplier: has("addon_paid_golden_pickaxe_haste") ? 1.4 : 1.0,
    vampiricHealOnKill: has("addon_paid_vampiric_blade") ? 2 : 0,
    guardianGolemBoost: has("addon_paid_guardian_golem_pack"),
    geoOreScanner: has("addon_paid_quantum_xray_ores"),
    keepInventoryAddon: has("addon_paid_ender_pocket"),
    symphonicAudio: has("addon_paid_orchestral_pack"),
    indefDiamondBonus: has("addon_paid_indef_miner_bonus"),
    arcticSpeedStride: has("addon_paid_frost_walker_glide"),
    blazeSolarAura: has("addon_paid_blaze_lantern_core"),
    bestiaryHud: has("addon_paid_creature_whisperer"),
    extraWaypointsCap: has("addon_paid_ultra_beacon_kit") ? 25 : 10,
  };
}

export const EMPTY_ADDON_EFFECTS: ActiveAddonEffects = computeActiveAddonEffects(undefined, {});

export function isOreBlockForVeinMiner(b: BlockType): boolean {
  return (
    b === BlockType.COAL_ORE ||
    b === BlockType.IRON_ORE ||
    b === BlockType.GOLD_ORE ||
    b === BlockType.REDSTONE_ORE ||
    b === BlockType.DIAMOND_ORE ||
    b === BlockType.COPPER_ORE ||
    b === BlockType.SULFUR ||
    b === BlockType.NETHER_QUARTZ_ORE
  );
}

export function isLogBlockForTimber(b: BlockType): boolean {
  return (
    b === BlockType.LOG ||
    b === BlockType.CHERRY_LOG ||
    b === BlockType.DARK_LOG ||
    b === BlockType.PINE_LOG ||
    b === BlockType.GREY_LOG
  );
}
