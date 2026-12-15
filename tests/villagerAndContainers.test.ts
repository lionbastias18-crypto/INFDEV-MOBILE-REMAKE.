import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BlockType, EntityData, EntityType, Vector3D } from '../types';
import {
  HARD_VILLAGE_TETHER_RADIUS,
  MAX_VILLAGE_WANDER_RADIUS,
  VillagerNavigationEnv,
  applyPersistedStateToEntity,
  buildVillagerPersistedState,
  computeVillageResidentAnchors,
  evaluateVillagerRoutineAndSteering,
  persistedStateToEntity,
  sanitizeVillagerStates,
} from '../services/villagerSystem';
import {
  EMPTY_FURNACE_STATE,
  MAX_CONTAINER_STACK,
  canFurnaceSmelt,
  collectFurnaceOutput,
  computeChestLootIfUnopened,
  extractChestContentsOnBreak,
  extractFurnaceContentsOnBreak,
  getFuelBurnPower,
  getSmeltingResult,
  isFurnaceFuel,
  loadFurnaceFuel,
  loadFurnaceInput,
  quickStackMatchingToChest,
  takeFurnaceFuel,
  takeFurnaceInput,
  tickAllFurnaces,
  transferChestToInventory,
  transferInventoryToChest,
} from '../services/containerEngine';
import { mergeSingleWorldSafe, repairWorldRecord } from '../services/storageEngine';
import { FurnaceStateSnapshot, World } from '../services/worldPersistence';

function makeFlatNavEnv(
  groundY = 60,
  overrides: Record<string, BlockType> = {}
): VillagerNavigationEnv {
  const key = (x: number, y: number, z: number) => `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
  const getBlockAt = (x: number, y: number, z: number): BlockType => {
    const k = key(x, y, z);
    if (k in overrides) return overrides[k];
    if (y <= groundY) return BlockType.GRASS;
    return BlockType.AIR;
  };
  const isSolid = (x: number, y: number, z: number): boolean => {
    const blk = getBlockAt(x, y, z);
    return (
      blk !== BlockType.AIR &&
      blk !== BlockType.WATER &&
      blk !== BlockType.LAVA &&
      blk !== BlockType.FIRE &&
      blk !== BlockType.DOOR
    );
  };
  return { getBlockAt, isSolid };
}

describe('1. Village & Villager Routines, Navigation, Tethering & Persistence', () => {
  it('computes deterministic anchors aligned with village quarters & blacksmith safety', () => {
    const base = { centerCx: 1, centerCz: 1, ox: 16, oz: 16, villageY: 60 };
    const cleric = computeVillageResidentAnchors({ ...base, rcx: 0, rcz: 0 }, 0);
    const farmer = computeVillageResidentAnchors({ ...base, rcx: -1, rcz: 0 }, 0);
    const librarian = computeVillageResidentAnchors({ ...base, rcx: 1, rcz: 0 }, 0);
    const blacksmith = computeVillageResidentAnchors({ ...base, rcx: 1, rcz: 0 }, 1);
    const north0 = computeVillageResidentAnchors({ ...base, rcx: 0, rcz: -1 }, 0);

    assert.equal(cleric.profession, 'cleric');
    assert.equal(farmer.profession, 'farmer');
    assert.equal(librarian.profession, 'librarian');
    assert.equal(blacksmith.profession, 'blacksmith');
    assert.equal(north0.profession, 'villager');

    // Blacksmith workPos must be inside blacksmith safe work side, not on the lava corner (ex+9, oz+13)
    const ex = base.ox + 16;
    const lavaDist = Math.hypot(blacksmith.workPos.x - (ex + 9), blacksmith.workPos.z - (base.oz + 13));
    assert.ok(lavaDist > 1.8, `Expected blacksmith workPos clear of lava corner, got dist=${lavaDist}`);

    // Home/bed must align with North-East cottage (ox + 10..14, oz - 9..-5)
    assert.ok(blacksmith.homePos.x >= base.ox + 10 && blacksmith.homePos.x <= base.ox + 14);
    assert.ok(blacksmith.homePos.z >= base.oz - 9 && blacksmith.homePos.z <= base.oz - 5);
    assert.ok(blacksmith.bedKey.length > 0);
  });

  it('transitions cleanly through morning work, afternoon plaza, dusk return_home, and night sleeping', () => {
    const anchors = computeVillageResidentAnchors(
      { centerCx: 1, centerCz: 1, rcx: -1, rcz: 0, ox: 16, oz: 16, villageY: 60 },
      0
    );
    const env = makeFlatNavEnv(60);

    // Morning (sunSin > 0.25, sunCos >= 0) -> working toward farm workPos
    const morning = evaluateVillagerRoutineAndSteering(
      {
        pos: { ...anchors.villageCenter },
        rot: 0,
        sunSin: 0.7,
        sunCos: 0.5,
        panicTimer: 0,
        panicDir: 0,
        anchors,
        hasClaimedBed: false,
        playerPos: null,
        playerDist: 99,
        selfId: 'v1',
        blockedTimer: 0,
        wallSlideSign: 1,
        elapsedSec: 10,
      },
      env
    );
    assert.equal(morning.routine, 'working');
    assert.ok(morning.speed > 0);

    // Afternoon (sunSin > 0.05, sunCos < 0) -> socializing toward plaza
    const afternoon = evaluateVillagerRoutineAndSteering(
      {
        pos: { ...anchors.workPos },
        rot: 0,
        sunSin: 0.65,
        sunCos: -0.45,
        panicTimer: 0,
        panicDir: 0,
        anchors,
        hasClaimedBed: false,
        playerPos: null,
        playerDist: 99,
        selfId: 'v1',
        blockedTimer: 0,
        wallSlideSign: 1,
        elapsedSec: 25,
      },
      env
    );
    assert.equal(afternoon.routine, 'socializing');

    // Dusk / Night (sunSin < -0.02) -> returning_home and requests door opening near home door
    const dusk = evaluateVillagerRoutineAndSteering(
      {
        pos: { x: anchors.doorPos.x, y: anchors.doorPos.y, z: anchors.doorPos.z + 1.1 },
        rot: 0,
        sunSin: -0.15,
        sunCos: -0.8,
        panicTimer: 0,
        panicDir: 0,
        anchors,
        hasClaimedBed: true,
        claimedBedPos: anchors.bedPos,
        playerPos: null,
        playerDist: 99,
        selfId: 'v1',
        blockedTimer: 0,
        wallSlideSign: 1,
        elapsedSec: 40,
      },
      env
    );
    assert.equal(dusk.routine, 'returning_home');
    assert.equal(dusk.wantsSleep, true);
    assert.equal(dusk.needsDoorOpenAroundTarget, true);
  });

  it('steers villagers around walls, water, and lava and enforces village tethering across 300 ticks', () => {
    const anchors = computeVillageResidentAnchors(
      { centerCx: 1, centerCz: 1, rcx: 0, rcz: 0, ox: 16, oz: 16, villageY: 60 },
      0
    );

    // Put water lake right in front (+Z) of villager and solid stone wall to +X
    const overrides: Record<string, BlockType> = {};
    for (let x = 18; x <= 28; x++) {
      overrides[`${x},60,26`] = BlockType.WATER;
      overrides[`${x},60,27`] = BlockType.WATER;
    }
    overrides['25,61,24'] = BlockType.STONE;
    overrides['25,62,24'] = BlockType.STONE;
    const env = makeFlatNavEnv(60, overrides);

    // Villager far outside village center (> MAX_VILLAGE_WANDER_RADIUS) must pull back inward
    const pos: Vector3D = {
      x: anchors.villageCenter.x + HARD_VILLAGE_TETHER_RADIUS + 4,
      y: 60.5,
      z: anchors.villageCenter.z,
    };
    const pullBack = evaluateVillagerRoutineAndSteering(
      {
        pos,
        rot: Math.PI / 2,
        sunSin: 0.5,
        sunCos: 0.4,
        panicTimer: 0,
        panicDir: 0,
        anchors,
        hasClaimedBed: false,
        playerPos: null,
        playerDist: 99,
        selfId: 'v_tether',
        blockedTimer: 0,
        wallSlideSign: 1,
        elapsedSec: 12,
      },
      env
    );
    assert.equal(pullBack.forceReturnToVillage, true);
    // Heading must point roughly toward -X (negative sin(targetRot)) back to villageCenter
    assert.ok(Math.sin(pullBack.targetRot) < -0.5, `Expected return toward -X, got sin=${Math.sin(pullBack.targetRot)}`);

    // Multi-tick movement simulation inside village: stays bounded & out of water
    const simPos: Vector3D = { x: 23.5, y: 60.5, z: 24.0 };
    let rot = 0;
    for (let step = 0; step < 300; step++) {
      const dec = evaluateVillagerRoutineAndSteering(
        {
          pos: simPos,
          rot,
          sunSin: 0.45,
          sunCos: step < 150 ? 0.5 : -0.5,
          panicTimer: 0,
          panicDir: 0,
          anchors,
          hasClaimedBed: false,
          playerPos: null,
          playerDist: 99,
          selfId: 'v_sim',
          blockedTimer: 0,
          wallSlideSign: 1,
          elapsedSec: step * 0.25,
        },
        env
      );
      rot = dec.targetRot;
      const nx = simPos.x + Math.sin(rot) * dec.speed * 0.15;
      const nz = simPos.z + Math.cos(rot) * dec.speed * 0.15;
      if (!env.isSolid(Math.round(nx), 61, Math.round(nz))) {
        simPos.x = nx;
        simPos.z = nz;
      }
      const distCenter = Math.hypot(simPos.x - anchors.villageCenter.x, simPos.z - anchors.villageCenter.z);
      assert.ok(
        distCenter <= HARD_VILLAGE_TETHER_RADIUS,
        `Villager escaped village perimeter at step ${step}: dist=${distCenter}`
      );
      const standingBlk = env.getBlockAt(Math.round(simPos.x), 60, Math.round(simPos.z));
      assert.notEqual(standingBlk, BlockType.WATER, `Villager stepped into water hazard at step ${step}`);
    }
    assert.ok(MAX_VILLAGE_WANDER_RADIUS < HARD_VILLAGE_TETHER_RADIUS);
  });

  it('persists and restores villager states, routines, and bed/home bindings across save/load & merge', () => {
    const anchors = computeVillageResidentAnchors(
      { centerCx: 1, centerCz: 1, rcx: 1, rcz: 0, ox: 16, oz: 16, villageY: 60 },
      0
    );
    const entity: EntityData = {
      id: 'passive_2,1,0',
      type: EntityType.VILLAGER,
      pos: { x: 40.5, y: 60.5, z: 18.2 },
      rot: 1.5,
      profession: anchors.profession,
      routine: 'sleeping',
      villageCenter: anchors.villageCenter,
      homePos: anchors.homePos,
      workPos: anchors.workPos,
      plazaPos: anchors.plazaPos,
      doorPos: anchors.doorPos,
      bedPos: anchors.bedPos,
      bedKey: anchors.bedKey,
    };

    const persisted = buildVillagerPersistedState(entity, undefined, 123456);
    const sanitized = sanitizeVillagerStates({
      [entity.id]: persisted,
      corrupted_entry: { id: '' } as any,
    });
    assert.ok(sanitized[entity.id]);
    assert.equal(sanitized.corrupted_entry, undefined);

    const { world } = repairWorldRecord({
      id: 'w_villager_test',
      name: 'Aldea Test',
      creator: 'tester',
      createdAt: 1000,
      gameMode: 'survival',
      worldType: 'normal',
      edits: {},
      villagerStates: sanitized,
    });
    assert.ok(world);
    assert.equal(world.villagerStates?.[entity.id]?.routine, 'sleeping');
    assert.equal(world.villagerStates?.[entity.id]?.bedKey, anchors.bedKey);

    // Roundtrip entity restoration & merge safety
    const restoredSpawn = persistedStateToEntity(world.villagerStates![entity.id]);
    assert.equal(restoredSpawn.profession, 'librarian');
    assert.deepEqual(restoredSpawn.homePos, persisted.homePos);

    const freshTemplateEntity: EntityData = {
      id: entity.id,
      type: EntityType.VILLAGER,
      pos: { x: 0, y: 60, z: 0 },
      rot: 0,
    };
    const mergedEntity = applyPersistedStateToEntity(freshTemplateEntity, world.villagerStates![entity.id]);
    assert.equal(mergedEntity.pos.x, 40.5);
    assert.equal(mergedEntity.bedKey, anchors.bedKey);

    const cloudOlder: World = { ...world, updatedAt: 500, villagerStates: {} };
    const mergedWorld = mergeSingleWorldSafe(
      { ...world, updatedAt: 1500 },
      cloudOlder
    );
    assert.ok(mergedWorld.villagerStates?.[entity.id]);
  });
});

describe('2. Furnace Smelting, Recipes, Fuel, Zero-Duplication & Coordinate Persistence', () => {
  it('smelts recipes end-to-end, enforces fuel & stack caps, and refunds lava buckets', () => {
    assert.equal(getSmeltingResult(BlockType.RAW_IRON), BlockType.IRON_INGOT);
    assert.equal(getSmeltingResult(BlockType.RAW_PORK), BlockType.COOKED_PORK);
    assert.equal(getSmeltingResult(BlockType.COBBLESTONE), BlockType.STONE);
    assert.equal(getSmeltingResult(BlockType.SAND), BlockType.GLASS);
    assert.equal(getSmeltingResult(BlockType.DIRT), null);
    assert.equal(isFurnaceFuel(BlockType.COAL), true);
    assert.equal(getFuelBurnPower(BlockType.BUCKET_LAVA), 20);
    assert.equal(isFurnaceFuel(BlockType.STONE), false);

    let inv: Record<number, number> = {
      [BlockType.RAW_IRON]: 3,
      [BlockType.RAW_GOLD]: 1,
      [BlockType.BUCKET_LAVA]: 1,
    };
    const fKey = 'overworld:12,61,8';

    // Load 2 raw iron + lava bucket
    const loadIn = loadFurnaceInput(inv, EMPTY_FURNACE_STATE, BlockType.RAW_IRON, 2, false);
    assert.equal(loadIn.ok, true);
    inv = loadIn.nextInv;
    assert.equal(inv[BlockType.RAW_IRON], 1);

    // Attempting to load RAW_GOLD while RAW_IRON occupies input must be rejected
    const mismatchIn = loadFurnaceInput(inv, loadIn.nextFurnace, BlockType.RAW_GOLD, 1, false);
    assert.equal(mismatchIn.ok, false);
    assert.equal(mismatchIn.reason, 'slot_occupied');

    const loadFuel = loadFurnaceFuel(inv, loadIn.nextFurnace, BlockType.BUCKET_LAVA, 1, false);
    assert.equal(loadFuel.ok, true);
    inv = loadFuel.nextInv;
    assert.equal(inv[BlockType.BUCKET_LAVA], undefined);

    let furnaceMap: Record<string, FurnaceStateSnapshot> = { [fKey]: loadFuel.nextFurnace };
    assert.equal(canFurnaceSmelt(furnaceMap[fKey]), true);

    // Tick until both ingots complete (1 tick lights fuel + 4 ticks per ingot = 9 ticks total)
    let emptyBucketsEarned = 0;
    for (let t = 0; t < 12; t++) {
      const tick = tickAllFurnaces(furnaceMap, 1000 + t * 650);
      furnaceMap = tick.nextMap;
      emptyBucketsEarned += tick.emptyBucketsEarned;
      if (!canFurnaceSmelt(furnaceMap[fKey])) break;
    }

    assert.equal(emptyBucketsEarned, 1, 'Lava bucket fuel consumption must yield 1 empty bucket');
    assert.equal(furnaceMap[fKey].output, BlockType.IRON_INGOT);
    assert.equal(furnaceMap[fKey].outputCount, 2);
    assert.equal(furnaceMap[fKey].inputCount, 0);
    assert.equal(furnaceMap[fKey].progress, 0);

    // Collect output atomically, and verify double-collect yields 0 (no duplication)
    const collect1 = collectFurnaceOutput(inv, furnaceMap[fKey]);
    assert.equal(collect1.ok, true);
    assert.equal(collect1.collected, 2);
    assert.equal(collect1.nextInv[BlockType.IRON_INGOT], 2);

    const collect2 = collectFurnaceOutput(collect1.nextInv, collect1.nextFurnace);
    assert.equal(collect2.ok, false);
    assert.equal(collect2.collected, 0);
    assert.equal(collect2.nextInv[BlockType.IRON_INGOT], 2);

    // Taking back input / fuel returns exact counts
    const withInput = loadFurnaceInput(collect2.nextInv, collect2.nextFurnace, BlockType.RAW_IRON, 1, false);
    const takenBack = takeFurnaceInput(withInput.nextInv, withInput.nextFurnace);
    assert.equal(takenBack.taken, 1);
    assert.equal(takenBack.nextInv[BlockType.RAW_IRON], 1);

    const withFuel = loadFurnaceFuel(
      { ...takenBack.nextInv, [BlockType.COAL]: 4 },
      takenBack.nextFurnace,
      BlockType.COAL,
      4,
      false
    );
    const fuelBack = takeFurnaceFuel(withFuel.nextInv, withFuel.nextFurnace);
    assert.equal(fuelBack.taken, 4);
    assert.equal(fuelBack.nextInv[BlockType.COAL], 4);
    assert.equal(MAX_CONTAINER_STACK, 64);
  });

  it('persists partial smelting progress across save/reload and recovers items when broken', () => {
    const fKey = 'overworld:-5,61,14';
    const inv: Record<number, number> = { [BlockType.COBBLESTONE]: 4, [BlockType.COAL]: 2 };
    const r1 = loadFurnaceInput(inv, EMPTY_FURNACE_STATE, BlockType.COBBLESTONE, 4, false);
    const r2 = loadFurnaceFuel(r1.nextInv, r1.nextFurnace, BlockType.COAL, 2, false);
    // Ignite + 2 progress ticks (50% smelted)
    let map: Record<string, FurnaceStateSnapshot> = { [fKey]: r2.nextFurnace };
    map = tickAllFurnaces(map).nextMap;
    map = tickAllFurnaces(map).nextMap;
    map = tickAllFurnaces(map).nextMap;
    assert.equal(map[fKey].progress, 50);

    const { world: saved } = repairWorldRecord({
      id: 'w_furnace_persist',
      name: 'Horno',
      creator: 'u1',
      createdAt: 1000,
      gameMode: 'survival',
      worldType: 'normal',
      edits: {},
      furnaceStates: map,
    });
    assert.ok(saved);
    assert.equal(saved.furnaceStates?.[fKey]?.progress, 50);
    assert.equal(saved.furnaceStates?.[fKey]?.burnLeft, 8);
    assert.equal(saved.furnaceStates?.[fKey]?.inputCount, 4);

    // Breaking the furnace recovers input + remaining fuel + any cooked output
    const broken = extractFurnaceContentsOnBreak(saved.furnaceStates!, fKey);
    assert.equal(broken.recoveredItems[BlockType.COBBLESTONE], 4);
    assert.equal(broken.recoveredItems[BlockType.COAL], 1);
    assert.equal(broken.nextFurnaces[fKey], undefined);
  });
});

describe('3. Chest Containers, Item Conservation, Persistence & 3D Interaction Fix', () => {
  it('initializes village chests with deterministic loot and player-placed chests as empty', () => {
    const villageChestKey = 'overworld:25,61,19';
    const playerChestKey = 'overworld:10,61,10';
    const edits = { '10,61,10': BlockType.CHEST };

    const villageLoot = computeChestLootIfUnopened(villageChestKey, edits);
    assert.ok((villageLoot[BlockType.BREAD] || 0) >= 1);
    assert.ok((villageLoot[BlockType.COAL] || 0) >= 2);
    assert.deepEqual(villageLoot, computeChestLootIfUnopened(villageChestKey, edits));

    const playerChestLoot = computeChestLootIfUnopened(playerChestKey, edits);
    assert.deepEqual(playerChestLoot, {});
  });

  it('conserves exact item totals across store, retrieve, quick-stack, and chest breaking', () => {
    const chestKey = 'overworld:2,61,3';
    let inv: Record<number, number> = {
      [BlockType.DIAMOND_ORE]: 5,
      [BlockType.IRON_INGOT]: 12,
      [BlockType.DIRT]: 20,
    };
    let chest: Record<number, number> = {
      [BlockType.IRON_INGOT]: 4,
    };

    const totalBefore =
      (inv[BlockType.DIAMOND_ORE] || 0) +
      (inv[BlockType.IRON_INGOT] || 0) +
      (inv[BlockType.DIRT] || 0) +
      (chest[BlockType.IRON_INGOT] || 0);

    // Deposit more than owned -> capped cleanly at owned (5), zero negative/phantom items
    const store1 = transferInventoryToChest(inv, chest, BlockType.DIAMOND_ORE, 99, false);
    assert.equal(store1.moved, 5);
    inv = store1.nextInv;
    chest = store1.nextChest;
    assert.equal(inv[BlockType.DIAMOND_ORE], undefined);
    assert.equal(chest[BlockType.DIAMOND_ORE], 5);

    // Quick-stack matching items (IRON_INGOT matches chest)
    const qs = quickStackMatchingToChest(inv, chest);
    assert.equal(qs.movedTypesCount, 1);
    assert.equal(qs.totalMoved, 12);
    inv = qs.nextInv;
    chest = qs.nextChest;
    assert.equal(inv[BlockType.IRON_INGOT], undefined);
    assert.equal(chest[BlockType.IRON_INGOT], 16);

    // Withdraw 7 iron ingots back into inventory
    const take1 = transferChestToInventory(inv, chest, BlockType.IRON_INGOT, 7);
    assert.equal(take1.moved, 7);
    inv = take1.nextInv;
    chest = take1.nextChest;
    assert.equal(inv[BlockType.IRON_INGOT], 7);
    assert.equal(chest[BlockType.IRON_INGOT], 9);

    const totalAfter =
      (inv[BlockType.DIAMOND_ORE] || 0) +
      (inv[BlockType.IRON_INGOT] || 0) +
      (inv[BlockType.DIRT] || 0) +
      (chest[BlockType.IRON_INGOT] || 0) +
      (chest[BlockType.DIAMOND_ORE] || 0);
    assert.equal(totalAfter, totalBefore, 'Total item conservation failed (duplication/loss detected)');

    // Persist on World & verify chest breakdown
    const { world } = repairWorldRecord({
      id: 'w_chest_test',
      name: 'Cofre',
      creator: 'u1',
      createdAt: 1000,
      gameMode: 'survival',
      worldType: 'normal',
      edits: {},
      chestInventories: { [chestKey]: chest },
    });
    assert.ok(world);
    assert.equal(world.chestInventories?.[chestKey]?.[BlockType.DIAMOND_ORE], 5);

    const broken = extractChestContentsOnBreak(world.chestInventories!, chestKey);
    assert.equal(broken.recoveredItems[BlockType.DIAMOND_ORE], 5);
    assert.equal(broken.recoveredItems[BlockType.IRON_INGOT], 9);
    assert.equal(broken.nextChests[chestKey], undefined);
  });

  it('defers Survival break-mode progressive hold for interactive blocks so tapping chests/furnaces opens them', () => {
    const voxelSource = fs.readFileSync(path.join(process.cwd(), 'components/VoxelWorld.tsx'), 'utf8');
    assert.match(
      voxelSource,
      /if\s*\(\s*!isInteractiveBlock\(tappedBlk\)\s*\)/,
      'handleInteraction must defer progressive hold when tapping interactive blocks in Survival break mode'
    );
  });
});
