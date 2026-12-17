import {
  BlockType,
  EntityData,
  EntityType,
  Vector3D,
  VillagerPersistedState,
  VillagerProfession,
  VillagerRoutineState,
} from '../types';
import { resolveVillagerTradeState, sanitizeVillagerTradeOffers } from './villagerTrading';

export interface VillageStructureLayout {
  centerCx: number;
  centerCz: number;
  rcx: number;
  rcz: number;
  ox: number;
  oz: number;
  villageY: number;
  isDesert?: boolean;
  isFrozen?: boolean;
  isAbandonedFrozen?: boolean;
}

export interface VillagerAnchorBundle {
  profession: VillagerProfession;
  villageCenter: Vector3D;
  homePos: Vector3D;
  workPos: Vector3D;
  plazaPos: Vector3D;
  doorPos: Vector3D;
  bedPos: Vector3D;
  bedKey: string;
}

export interface VillagerNavigationEnv {
  getBlockAt: (x: number, y: number, z: number) => BlockType;
  isSolid: (x: number, y: number, z: number) => boolean;
}

export interface VillagerNavigationInput {
  pos: Vector3D;
  rot: number;
  sunSin: number;
  sunCos: number;
  panicTimer: number;
  panicDir: number;
  anchors: VillagerAnchorBundle;
  hasClaimedBed: boolean;
  claimedBedPos?: Vector3D | null;
  playerPos?: Vector3D | null;
  playerDist: number;
  otherVillagers?: Array<{ id: string; pos: Vector3D }>;
  selfId: string;
  blockedTimer: number;
  wallSlideSign: 1 | -1;
  elapsedSec: number;
}

export interface VillagerNavigationDecision {
  routine: VillagerRoutineState;
  targetRot: number;
  speed: number;
  wantsSleep: boolean;
  shouldWakeUp: boolean;
  navTarget: Vector3D | null;
  isSteeredAwayFromHazard: boolean;
  needsDoorOpenAroundTarget: boolean;
  forceReturnToVillage: boolean;
}

const VALID_PROFESSIONS: ReadonlySet<VillagerProfession> = new Set([
  'farmer',
  'blacksmith',
  'librarian',
  'cleric',
  'villager',
]);

const VALID_ROUTINES: ReadonlySet<VillagerRoutineState> = new Set([
  'working',
  'socializing',
  'returning_home',
  'sleeping',
  'wandering_village',
  'fleeing',
]);

export const MAX_VILLAGE_WANDER_RADIUS = 25;
export const HARD_VILLAGE_TETHER_RADIUS = 30;
export const MAX_HOME_RETURN_SPEED = 1.62;

function isFiniteVec3(v: unknown): v is Vector3D {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.x === 'number' &&
    Number.isFinite(o.x) &&
    typeof o.y === 'number' &&
    Number.isFinite(o.y) &&
    typeof o.z === 'number' &&
    Number.isFinite(o.z)
  );
}

function cloneVec3(v: Vector3D): Vector3D {
  return { x: Number(v.x.toFixed(3)), y: Number(v.y.toFixed(3)), z: Number(v.z.toFixed(3)) };
}

export function normalizeAngleDiff(angle: number): number {
  let d = angle;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Computes deterministic village anchors (home, door, bed, workstation, fountain plaza)
 * matching the exact buildings generated in VoxelWorld.tsx for each village quarter.
 */
export function computeVillageResidentAnchors(
  village: VillageStructureLayout,
  slotIndex: number
): VillagerAnchorBundle {
  const vY = village.villageY + 0.5;
  const ox = village.ox;
  const oz = village.oz;
  const villageCenter: Vector3D = { x: ox + 7.5, y: vY, z: oz + 7.5 };

  // Plaza standing points safely around the central fountain rim (x=6..9, z=6..9)
  const plazaSpots: Vector3D[] = [
    { x: ox + 4.5, y: vY, z: oz + 7.5 },
    { x: ox + 10.5, y: vY, z: oz + 7.5 },
    { x: ox + 7.5, y: vY, z: oz + 4.5 },
    { x: ox + 7.5, y: vY, z: oz + 10.5 },
    { x: ox + 4.5, y: vY, z: oz + 4.5 },
    { x: ox + 10.5, y: vY, z: oz + 10.5 },
  ];

  // Center Plaza Cleric / Mason
  if (village.rcx === 0 && village.rcz === 0) {
    return {
      profession: 'cleric',
      villageCenter,
      homePos: { x: ox + 2.5, y: vY, z: oz - 7.5 }, // North-West cottage
      doorPos: { x: ox + 5.5, y: vY, z: oz - 7.0 },
      bedPos: { x: ox + 2.5, y: vY, z: oz - 8.0 },
      bedKey: `${ox + 2},${village.villageY + 1},${oz - 8}`,
      workPos: { x: ox + 4.5, y: vY, z: oz + 7.5 },
      plazaPos: plazaSpots[0],
    };
  }

  // West Quarter: Farmer + West Cottage (lx=5..9, lz=1..5) + Farm (lx=5..9, lz=10..14)
  if (village.rcx === -1 && village.rcz === 0) {
    const wx = ox - 16;
    const isPrimary = slotIndex === 0;
    return {
      profession: 'farmer',
      villageCenter,
      homePos: { x: wx + 7.0, y: vY, z: oz + 3.0 },
      doorPos: { x: wx + 7.0, y: vY, z: oz + 5.6 },
      bedPos: { x: wx + 6.5, y: vY, z: oz + 2.0 },
      bedKey: `${wx + 6},${village.villageY + 1},${oz + 2}`,
      workPos: isPrimary
        ? { x: wx + 6.0, y: vY, z: oz + 9.5 } // Farm gate & crafting table outside water canal
        : { x: wx + 8.5, y: vY, z: oz + 9.5 },
      plazaPos: plazaSpots[isPrimary ? 1 : 2],
    };
  }

  // East Quarter: Librarian (Library lx=6..10, lz=1..5) & Blacksmith (Blacksmith lx=6..10, lz=10..14)
  if (village.rcx === 1 && village.rcz === 0) {
    const ex = ox + 16;
    if (slotIndex === 0) {
      return {
        profession: 'librarian',
        villageCenter,
        homePos: { x: ex + 8.0, y: vY, z: oz + 3.0 },
        doorPos: { x: ex + 8.0, y: vY, z: oz + 5.6 },
        bedPos: { x: ex + 7.0, y: vY, z: oz + 2.5 },
        bedKey: `${ex + 7},${village.villageY + 1},${oz + 2}`,
        workPos: { x: ex + 8.0, y: vY, z: oz + 3.0 }, // Near cartography table inside/door of library
        plazaPos: plazaSpots[3],
      };
    }
    return {
      profession: 'blacksmith',
      villageCenter,
      homePos: { x: ox + 12.0, y: vY, z: oz - 7.0 }, // North-East cottage safe indoor center
      doorPos: { x: ox + 9.4, y: vY, z: oz - 7.0 }, // North-East cottage doorway
      bedPos: { x: ox + 11.5, y: vY, z: oz - 8.0 },
      bedKey: `${ox + 11},${village.villageY + 1},${oz - 8}`,
      // Stand safely inside blacksmith crafting/furnace side (lx=7..8, lz=11), far from lava corner (lx=9, lz=13)
      workPos: { x: ex + 7.5, y: vY, z: oz + 11.2 },
      plazaPos: plazaSpots[4],
    };
  }

  // North Quarter: Two Residential Cottages (lx=1..5, lz=7..11 and lx=10..14, lz=7..11)
  const nz = oz - 16;
  const idx = Math.abs(slotIndex) % 2;
  if (idx === 0) {
    return {
      profession: 'villager',
      villageCenter,
      homePos: { x: ox + 3.0, y: vY, z: nz + 9.0 },
      doorPos: { x: ox + 5.6, y: vY, z: nz + 9.0 },
      bedPos: { x: ox + 2.5, y: vY, z: nz + 8.0 },
      bedKey: `${ox + 2},${village.villageY + 1},${nz + 8}`,
      workPos: { x: ox + 7.5, y: vY, z: nz + 11.5 },
      plazaPos: plazaSpots[5],
    };
  }
  return {
    profession: 'villager',
    villageCenter,
    homePos: { x: ox + 12.0, y: vY, z: nz + 9.0 },
    doorPos: { x: ox + 9.4, y: vY, z: nz + 9.0 },
    bedPos: { x: ox + 11.5, y: vY, z: nz + 8.0 },
    bedKey: `${ox + 11},${village.villageY + 1},${nz + 8}`,
    workPos: { x: ox + 7.5, y: vY, z: nz + 13.5 },
    plazaPos: plazaSpots[0],
  };
}

/**
 * Resolves fallback anchors for spawn-egg or legacy villagers that lack pre-populated village anchors.
 */
export function resolveVillagerAnchors(entity: EntityData): VillagerAnchorBundle {
  const pos = entity.pos;
  const home = isFiniteVec3(entity.homePos) ? entity.homePos : pos;
  const center = isFiniteVec3(entity.villageCenter) ? entity.villageCenter : home;
  const work = isFiniteVec3(entity.workPos) ? entity.workPos : center;
  const plaza = isFiniteVec3(entity.plazaPos) ? entity.plazaPos : center;
  const door = isFiniteVec3(entity.doorPos) ? entity.doorPos : home;
  const bed = isFiniteVec3(entity.bedPos) ? entity.bedPos : home;
  const profession: VillagerProfession = VALID_PROFESSIONS.has(entity.profession as VillagerProfession)
    ? (entity.profession as VillagerProfession)
    : 'villager';
  return {
    profession,
    villageCenter: center,
    homePos: home,
    workPos: work,
    plazaPos: plaza,
    doorPos: door,
    bedPos: bed,
    bedKey: typeof entity.bedKey === 'string' ? entity.bedKey : '',
  };
}

export function isHazardBlockForVillager(blk: BlockType): boolean {
  return (
    blk === BlockType.WATER ||
    blk === BlockType.LAVA ||
    blk === BlockType.FIRE ||
    blk === BlockType.CACTUS ||
    blk === BlockType.PORTAL ||
    blk === BlockType.END_PORTAL
  );
}

/**
 * Probes whether a candidate step heading `angle` is walkable, avoids water/lava/cliffs,
 * and respects solid 2-block-high walls (allowing 1-block step-ups).
 */
export function isVillagerDirectionWalkable(
  pos: Vector3D,
  angle: number,
  env: VillagerNavigationEnv,
  lookAheadDist = 0.95
): { safe: boolean; hasHazard: boolean; needsStepUp: boolean; hasDoorAhead: boolean } {
  const probeDistances = [0.65, lookAheadDist];
  const baseY = Math.floor(pos.y + 0.15);
  let needsStepUp = false;
  let hasDoorAhead = false;

  for (let i = 0; i < probeDistances.length; i++) {
    const d = probeDistances[i];
    const wx = Math.round(pos.x + Math.sin(angle) * d);
    const wz = Math.round(pos.z + Math.cos(angle) * d);

    const feetBlk = env.getBlockAt(wx, baseY, wz);
    const headBlk = env.getBlockAt(wx, baseY + 1, wz);
    const floorBlk = env.getBlockAt(wx, baseY - 1, wz);
    const subFloorBlk = env.getBlockAt(wx, baseY - 2, wz);

    if (feetBlk === BlockType.DOOR || headBlk === BlockType.DOOR) {
      hasDoorAhead = true;
    }

    if (
      isHazardBlockForVillager(feetBlk) ||
      isHazardBlockForVillager(headBlk) ||
      isHazardBlockForVillager(floorBlk) ||
      isHazardBlockForVillager(subFloorBlk)
    ) {
      return { safe: false, hasHazard: true, needsStepUp: false, hasDoorAhead };
    }

    // Check 2-block drop-off without solid landing below
    const floorSolid = env.isSolid(wx, baseY - 1, wz);
    const oneDownSolid = env.isSolid(wx, baseY - 2, wz);
    const twoDownSolid = env.isSolid(wx, baseY - 3, wz);
    if (!floorSolid && !oneDownSolid && !twoDownSolid) {
      return { safe: false, hasHazard: false, needsStepUp: false, hasDoorAhead };
    }

    // Check obstruction at feet / head height (doors are passable because villagers open them)
    const feetBlocked = feetBlk !== BlockType.DOOR && env.isSolid(wx, baseY, wz);
    const headBlocked = headBlk !== BlockType.DOOR && env.isSolid(wx, baseY + 1, wz);
    if (feetBlocked || headBlocked) {
      // Can step up 1 block if feet+1 and feet+2 are clear (and feet+2 above current pos is clear)
      const stepClear1 = env.getBlockAt(wx, baseY + 1, wz) === BlockType.DOOR || !env.isSolid(wx, baseY + 1, wz);
      const stepClear2 = env.getBlockAt(wx, baseY + 2, wz) === BlockType.DOOR || !env.isSolid(wx, baseY + 2, wz);
      const headCeilingClear = !env.isSolid(Math.round(pos.x), baseY + 2, Math.round(pos.z));
      if (feetBlocked && stepClear1 && stepClear2 && headCeilingClear) {
        needsStepUp = true;
      } else {
        return { safe: false, hasHazard: false, needsStepUp: false, hasDoorAhead };
      }
    }
  }

  return { safe: true, hasHazard: false, needsStepUp, hasDoorAhead };
}

const STEER_OFFSETS = [0, 0.55, -0.55, 1.05, -1.05, 1.55, -1.55, 2.2, -2.2, Math.PI];

/**
 * Chooses a safe movement angle toward `desiredAngle`, smoothly sliding around obstacles,
 * cottage walls, water canals, lava, and cliff edges instead of stalling indefinitely.
 */
export function chooseSteeredVillagerHeading(
  pos: Vector3D,
  desiredAngle: number,
  env: VillagerNavigationEnv,
  blockedTimer: number,
  wallSlideSign: 1 | -1
): { angle: number; obstructed: boolean; hasHazardAhead: boolean; hasDoorAhead: boolean } {
  const primaryCheck = isVillagerDirectionWalkable(pos, desiredAngle, env, 0.95);
  if (primaryCheck.safe && blockedTimer < 0.35) {
    return {
      angle: desiredAngle,
      obstructed: false,
      hasHazardAhead: false,
      hasDoorAhead: primaryCheck.hasDoorAhead,
    };
  }

  // Alternate preference left/right based on persistent wallSlideSign to prevent oscillating
  const orderedOffsets =
    wallSlideSign > 0
      ? STEER_OFFSETS
      : [0, -0.55, 0.55, -1.05, 1.05, -1.55, 1.55, -2.2, 2.2, Math.PI];

  for (let i = 1; i < orderedOffsets.length; i++) {
    const candidate = desiredAngle + orderedOffsets[i];
    const probe = isVillagerDirectionWalkable(pos, candidate, env, 0.95);
    if (probe.safe) {
      return {
        angle: candidate,
        obstructed: true,
        hasHazardAhead: primaryCheck.hasHazard,
        hasDoorAhead: probe.hasDoorAhead || primaryCheck.hasDoorAhead,
      };
    }
  }

  // Fallback: turn briskly along tangent away from obstruction
  return {
    angle: desiredAngle + wallSlideSign * (Math.PI * 0.65),
    obstructed: true,
    hasHazardAhead: primaryCheck.hasHazard,
    hasDoorAhead: primaryCheck.hasDoorAhead,
  };
}

/**
 * Evaluates autonomous villager daily routine, village tethering, obstacle/hazard steering,
 * work/socialize/return_home/sleep state transitions.
 */
export function evaluateVillagerRoutineAndSteering(
  input: VillagerNavigationInput,
  env: VillagerNavigationEnv
): VillagerNavigationDecision {
  const {
    pos,
    rot,
    sunSin,
    sunCos,
    panicTimer,
    panicDir,
    anchors,
    hasClaimedBed,
    claimedBedPos,
    playerPos,
    playerDist,
    otherVillagers,
    selfId,
    blockedTimer,
    wallSlideSign,
    elapsedSec,
  } = input;

  const wantsSleep = sunSin < -0.02 && panicTimer <= 0;
  const shouldWakeUp = sunSin > 0.04 || panicTimer > 0;
  const distFromCenter = Math.hypot(pos.x - anchors.villageCenter.x, pos.z - anchors.villageCenter.z);
  const forceReturnToVillage = distFromCenter > MAX_VILLAGE_WANDER_RADIUS;

  // 1. Panic fleeing if attacked — stay steered away from hazards and try returning inward if far out
  if (panicTimer > 0) {
    const fleeTargetAngle =
      distFromCenter > HARD_VILLAGE_TETHER_RADIUS
        ? Math.atan2(anchors.villageCenter.x - pos.x, anchors.villageCenter.z - pos.z)
        : panicDir;
    const steered = chooseSteeredVillagerHeading(pos, fleeTargetAngle, env, blockedTimer, wallSlideSign);
    return {
      routine: 'fleeing',
      targetRot: steered.angle,
      speed: 2.35,
      wantsSleep: false,
      shouldWakeUp: true,
      navTarget: distFromCenter > HARD_VILLAGE_TETHER_RADIUS ? anchors.villageCenter : null,
      isSteeredAwayFromHazard: steered.obstructed,
      needsDoorOpenAroundTarget: steered.hasDoorAhead,
      forceReturnToVillage: distFromCenter > HARD_VILLAGE_TETHER_RADIUS,
    };
  }

  // 2. Hard tether: if pushed or displaced beyond the village perimeter, head straight back in
  if (distFromCenter > HARD_VILLAGE_TETHER_RADIUS && !wantsSleep) {
    const returnTarget = anchors.plazaPos || anchors.villageCenter;
    const desired = Math.atan2(returnTarget.x - pos.x, returnTarget.z - pos.z);
    const steered = chooseSteeredVillagerHeading(pos, desired, env, blockedTimer, wallSlideSign);
    return {
      routine: 'returning_home',
      targetRot: steered.angle,
      speed: MAX_HOME_RETURN_SPEED,
      wantsSleep: false,
      shouldWakeUp,
      navTarget: returnTarget,
      isSteeredAwayFromHazard: steered.obstructed,
      needsDoorOpenAroundTarget: steered.hasDoorAhead,
      forceReturnToVillage: true,
    };
  }

  // 3. Night / Dusk Return Home & Sleep
  const isDusk = sunSin <= 0.14 && sunCos < 0.25 && sunSin >= -0.02;
  if (wantsSleep || isDusk) {
    const sleepTarget = (hasClaimedBed && claimedBedPos) ? claimedBedPos : anchors.bedPos || anchors.homePos;
    const distToSleep = Math.hypot(sleepTarget.x - pos.x, sleepTarget.z - pos.z);
    const distToDoor = Math.hypot(anchors.doorPos.x - pos.x, anchors.doorPos.z - pos.z);
    // Approach cottage door first if still far outside, so villager enters smoothly via doorway
    const useDoorFirst = distToSleep > 4.2 && distToDoor > 1.35 && distToSleep > distToDoor;
    const navTarget = useDoorFirst ? anchors.doorPos : sleepTarget;

    if (!wantsSleep && distToSleep <= 2.4) {
      // Dusk idle inside cottage waiting for nightfall
      return {
        routine: 'returning_home',
        targetRot: Math.atan2(sleepTarget.x - pos.x, sleepTarget.z - pos.z),
        speed: 0,
        wantsSleep: false,
        shouldWakeUp,
        navTarget: sleepTarget,
        isSteeredAwayFromHazard: false,
        needsDoorOpenAroundTarget: true,
        forceReturnToVillage,
      };
    }

    const desired = Math.atan2(navTarget.x - pos.x, navTarget.z - pos.z);
    const steered = chooseSteeredVillagerHeading(pos, desired, env, blockedTimer, wallSlideSign);
    return {
      routine: 'returning_home',
      targetRot: steered.angle,
      speed: distToSleep < 0.75 ? 0 : 1.52,
      wantsSleep,
      shouldWakeUp,
      navTarget,
      isSteeredAwayFromHazard: steered.obstructed,
      needsDoorOpenAroundTarget: true,
      forceReturnToVillage,
    };
  }

  // 4. Daytime Schedule:
  //    - Morning / Early Afternoon (sunCos >= -0.25): Work at assigned village station
  //    - Mid/Late Afternoon (sunCos < -0.25 && sunSin > 0.14): Socialize at Fountain Plaza
  const phaseShift = ((selfId.charCodeAt(selfId.length - 1) || 0) % 5) * 0.06;
  const isSocialHour = sunSin > 0.14 && sunCos < -0.18 + phaseShift;

  if (isSocialHour) {
    const plaza = anchors.plazaPos || anchors.villageCenter;
    const distPlaza = Math.hypot(plaza.x - pos.x, plaza.z - pos.z);
    if (distPlaza > 3.2) {
      const desired = Math.atan2(plaza.x - pos.x, plaza.z - pos.z);
      const steered = chooseSteeredVillagerHeading(pos, desired, env, blockedTimer, wallSlideSign);
      return {
        routine: 'socializing',
        targetRot: steered.angle,
        speed: 1.28,
        wantsSleep: false,
        shouldWakeUp,
        navTarget: plaza,
        isSteeredAwayFromHazard: steered.obstructed,
        needsDoorOpenAroundTarget: steered.hasDoorAhead || distFromCenter > 8,
        forceReturnToVillage,
      };
    }

    // Look toward nearest fellow villager or player while socializing in plaza
    let gazeAngle = rot;
    let nearestOtherDist = 6.0;
    if (otherVillagers && otherVillagers.length > 0) {
      for (let i = 0; i < otherVillagers.length; i++) {
        const ov = otherVillagers[i];
        if (ov.id === selfId) continue;
        const d = Math.hypot(ov.pos.x - pos.x, ov.pos.z - pos.z);
        if (d < nearestOtherDist && d > 0.2) {
          nearestOtherDist = d;
          gazeAngle = Math.atan2(ov.pos.x - pos.x, ov.pos.z - pos.z);
        }
      }
    }
    if (playerPos && playerDist < 4.5 && nearestOtherDist >= 5.5) {
      gazeAngle = Math.atan2(playerPos.x - pos.x, playerPos.z - pos.z);
    }

    // Periodic gentle stroll within plaza
    const cycle = Math.sin(elapsedSec * 0.45 + (selfId.length * 1.7));
    if (cycle > 0.72 && distPlaza > 0.9) {
      const desired = Math.atan2(plaza.x - pos.x, plaza.z - pos.z);
      const steered = chooseSteeredVillagerHeading(pos, desired, env, blockedTimer, wallSlideSign);
      return {
        routine: 'socializing',
        targetRot: steered.angle,
        speed: 0.95,
        wantsSleep: false,
        shouldWakeUp,
        navTarget: plaza,
        isSteeredAwayFromHazard: steered.obstructed,
        needsDoorOpenAroundTarget: steered.hasDoorAhead,
        forceReturnToVillage,
      };
    }

    return {
      routine: 'socializing',
      targetRot: gazeAngle,
      speed: 0,
      wantsSleep: false,
      shouldWakeUp,
      navTarget: plaza,
      isSteeredAwayFromHazard: false,
      needsDoorOpenAroundTarget: false,
      forceReturnToVillage,
    };
  }

  // Working routine (morning & general daytime)
  const workSpot = anchors.workPos || anchors.homePos;
  const distWork = Math.hypot(workSpot.x - pos.x, workSpot.z - pos.z);
  const distDoor = Math.hypot(anchors.doorPos.x - pos.x, anchors.doorPos.z - pos.z);

  // Brief greeting ONLY if nearby and already at/near work area (prevents freezing villagers mid-commute)
  if (playerPos && playerDist < 3.6 && distWork < 4.5 && distFromCenter < MAX_VILLAGE_WANDER_RADIUS) {
    return {
      routine: 'working',
      targetRot: Math.atan2(playerPos.x - pos.x, playerPos.z - pos.z),
      speed: 0,
      wantsSleep: false,
      shouldWakeUp,
      navTarget: workSpot,
      isSteeredAwayFromHazard: false,
      needsDoorOpenAroundTarget: false,
      forceReturnToVillage,
    };
  }

  if (distWork > 2.4 || forceReturnToVillage) {
    // Route via cottage door if stepping out of home cottage toward work spot
    const distHome = Math.hypot(anchors.homePos.x - pos.x, anchors.homePos.z - pos.z);
    const exitingDoor = distHome < 3.0 && distDoor > 1.1 && distWork > 4.0;
    const navTarget = exitingDoor ? anchors.doorPos : workSpot;
    const desired = Math.atan2(navTarget.x - pos.x, navTarget.z - pos.z);
    const steered = chooseSteeredVillagerHeading(pos, desired, env, blockedTimer, wallSlideSign);
    return {
      routine: forceReturnToVillage ? 'returning_home' : 'working',
      targetRot: steered.angle,
      speed: forceReturnToVillage ? MAX_HOME_RETURN_SPEED : 1.24,
      wantsSleep: false,
      shouldWakeUp,
      navTarget,
      isSteeredAwayFromHazard: steered.obstructed,
      needsDoorOpenAroundTarget: steered.hasDoorAhead || exitingDoor,
      forceReturnToVillage,
    };
  }

  // Local work patrol around workstation (always guarded inside village radius & away from hazards)
  const patrolPulse = Math.sin(elapsedSec * 0.5 + (selfId.charCodeAt(0) || 1));
  if (patrolPulse > 0.55) {
    const patrolAngle = normalizeAngleDiff(rot + Math.sin(elapsedSec * 0.31) * 0.8);
    // Keep patrol biased back toward workSpot if drifting > 3.5 blocks from workSpot
    const heading =
      distWork > 2.0 ? Math.atan2(workSpot.x - pos.x, workSpot.z - pos.z) : patrolAngle;
    const steered = chooseSteeredVillagerHeading(pos, heading, env, blockedTimer, wallSlideSign);
    return {
      routine: 'working',
      targetRot: steered.angle,
      speed: 0.92,
      wantsSleep: false,
      shouldWakeUp,
      navTarget: workSpot,
      isSteeredAwayFromHazard: steered.obstructed,
      needsDoorOpenAroundTarget: steered.hasDoorAhead,
      forceReturnToVillage,
    };
  }

  return {
    routine: 'working',
    targetRot: Math.atan2(workSpot.x - pos.x, workSpot.z - pos.z),
    speed: 0,
    wantsSleep: false,
    shouldWakeUp,
    navTarget: workSpot,
    isSteeredAwayFromHazard: false,
    needsDoorOpenAroundTarget: false,
    forceReturnToVillage,
  };
}

export function buildVillagerPersistedState(
  entity: EntityData,
  routineOverride?: VillagerRoutineState,
  now = Date.now()
): VillagerPersistedState | null {
  if (!entity || entity.type !== EntityType.VILLAGER || !isFiniteVec3(entity.pos)) return null;
  const anchors = resolveVillagerAnchors(entity);
  const tradeState = resolveVillagerTradeState({ ...entity, profession: anchors.profession });
  return {
    id: entity.id,
    pos: cloneVec3(entity.pos),
    rot: Number((Number.isFinite(entity.rot) ? entity.rot : 0).toFixed(4)),
    profession: anchors.profession,
    routine:
      routineOverride && VALID_ROUTINES.has(routineOverride)
        ? routineOverride
        : entity.routine && VALID_ROUTINES.has(entity.routine)
          ? entity.routine
          : 'wandering_village',
    villageCenter: cloneVec3(anchors.villageCenter),
    homePos: cloneVec3(anchors.homePos),
    workPos: cloneVec3(anchors.workPos),
    plazaPos: cloneVec3(anchors.plazaPos),
    doorPos: cloneVec3(anchors.doorPos),
    bedPos: cloneVec3(anchors.bedPos),
    bedKey: anchors.bedKey || '',
    tradeLevel: tradeState.tradeLevel,
    tradeXp: tradeState.tradeXp,
    tradeOffers: tradeState.tradeOffers,
    updatedAt: now,
  };
}

export function sanitizeVillagerStates(raw: unknown): Record<string, VillagerPersistedState> {
  const out: Record<string, VillagerPersistedState> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || !entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (!isFiniteVec3(e.pos)) continue;
    const safePos = {
      x: e.pos.x,
      y: Math.max(1, Math.min(250, e.pos.y)),
      z: e.pos.z,
    };
    const safeHome = isFiniteVec3(e.homePos) ? e.homePos : safePos;
    const safeCenter = isFiniteVec3(e.villageCenter) ? e.villageCenter : safeHome;
    const safeWork = isFiniteVec3(e.workPos) ? e.workPos : safeCenter;
    const safePlaza = isFiniteVec3(e.plazaPos) ? e.plazaPos : safeCenter;
    const profession: VillagerProfession = VALID_PROFESSIONS.has(e.profession as VillagerProfession)
      ? (e.profession as VillagerProfession)
      : 'villager';
    const routine: VillagerRoutineState = VALID_ROUTINES.has(e.routine as VillagerRoutineState)
      ? (e.routine as VillagerRoutineState)
      : 'wandering_village';
    const tradeXp = typeof e.tradeXp === 'number' && Number.isFinite(e.tradeXp) ? Math.max(0, Math.floor(e.tradeXp)) : 0;
    const tradeLevel = typeof e.tradeLevel === 'number' && Number.isFinite(e.tradeLevel)
      ? Math.max(1, Math.min(5, Math.floor(e.tradeLevel)))
      : 1;
    const tradeOffers = sanitizeVillagerTradeOffers(e.tradeOffers, profession);
    out[id] = {
      id,
      pos: cloneVec3(safePos),
      rot: typeof e.rot === 'number' && Number.isFinite(e.rot) ? e.rot : 0,
      profession,
      routine,
      villageCenter: cloneVec3(safeCenter),
      homePos: cloneVec3(safeHome),
      workPos: cloneVec3(safeWork),
      plazaPos: cloneVec3(safePlaza),
      ...(isFiniteVec3(e.doorPos) ? { doorPos: cloneVec3(e.doorPos) } : {}),
      ...(isFiniteVec3(e.bedPos) ? { bedPos: cloneVec3(e.bedPos) } : {}),
      ...(typeof e.bedKey === 'string' && e.bedKey ? { bedKey: e.bedKey } : {}),
      tradeLevel,
      tradeXp,
      tradeOffers,
      updatedAt: typeof e.updatedAt === 'number' && Number.isFinite(e.updatedAt) ? e.updatedAt : Date.now(),
    };
  }
  return out;
}

export function applyPersistedStateToEntity(entity: EntityData, persisted: VillagerPersistedState): EntityData {
  const tradeState = resolveVillagerTradeState(persisted);
  return {
    ...entity,
    pos: { ...persisted.pos },
    rot: persisted.rot,
    profession: persisted.profession,
    routine: persisted.routine,
    villageCenter: { ...persisted.villageCenter },
    homePos: { ...persisted.homePos },
    workPos: { ...persisted.workPos },
    plazaPos: { ...persisted.plazaPos },
    ...(persisted.doorPos ? { doorPos: { ...persisted.doorPos } } : {}),
    ...(persisted.bedPos ? { bedPos: { ...persisted.bedPos } } : {}),
    ...(persisted.bedKey ? { bedKey: persisted.bedKey } : {}),
    tradeLevel: tradeState.tradeLevel,
    tradeXp: tradeState.tradeXp,
    tradeOffers: tradeState.tradeOffers,
  };
}

export function persistedStateToEntity(persisted: VillagerPersistedState): EntityData {
  const tradeState = resolveVillagerTradeState(persisted);
  return {
    id: persisted.id,
    type: EntityType.VILLAGER,
    pos: { ...persisted.pos },
    rot: persisted.rot,
    profession: persisted.profession,
    routine: persisted.routine,
    villageCenter: { ...persisted.villageCenter },
    homePos: { ...persisted.homePos },
    workPos: { ...persisted.workPos },
    plazaPos: { ...persisted.plazaPos },
    ...(persisted.doorPos ? { doorPos: { ...persisted.doorPos } } : {}),
    ...(persisted.bedPos ? { bedPos: { ...persisted.bedPos } } : {}),
    ...(persisted.bedKey ? { bedKey: persisted.bedKey } : {}),
    tradeLevel: tradeState.tradeLevel,
    tradeXp: tradeState.tradeXp,
    tradeOffers: tradeState.tradeOffers,
  };
}
