import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  CHRISTMAS_ITEMS_CATALOG,
  CHRISTMAS_MISSIONS,
} from "../services/christmasEvent.ts";
import {
  ALL_CHRISTMAS_MISSIONS,
  CHRISTMAS_ACTIVITIES,
  CHRISTMAS_EXPANSION_MISSIONS,
  CHRISTMAS_NPCS,
  HIDDEN_GIFTS_WORLD,
  NORTH_POLE_BASE_Y,
  POLAR_ZONES,
  WORKSHOP_TOY_RECIPES,
  createInitialChristmasExpansionState,
  generateNorthPoleWorldLayout,
  getExpansionMissionStatValue,
  getZoneAtPosition,
  rollTieredGiftReward,
} from "../services/christmasExpansion.ts";
import {
  WORLD_AUDIT_CATALOG,
  normalizeDimension,
  normalizeWorldType,
  resolveWorldIsolationPolicy,
} from "../services/worldAudit.ts";
import { WORLD_TEMPLATES, buildConfiguredWorld } from "../services/worldsManager.ts";
import { BlockType } from "../types.ts";

test("World audit covers all canonical world types, dimensions, game modes, and minigames", () => {
  assert.deepEqual(
    WORLD_AUDIT_CATALOG.filter((e) => e.kind === "worldType").map((w) => w.id),
    ["normal", "flat", "edge_farlands", "infdev", "debug"]
  );
  assert.equal(WORLD_AUDIT_CATALOG.filter((e) => e.kind === "dimension").length, 3);
  assert.equal(WORLD_AUDIT_CATALOG.filter((e) => e.kind === "gameMode").length, 7);
  assert.equal(WORLD_AUDIT_CATALOG.filter((e) => e.kind === "minigame").length, 4);
  assert.ok(WORLD_AUDIT_CATALOG.some((e) => e.kind === "template" && e.id === "north_pole_event"));

  assert.equal(normalizeWorldType("plano"), "flat");
  assert.equal(normalizeWorldType("plano_infinito"), "flat");
  assert.equal(normalizeWorldType("infdev_mobile"), "infdev");
  assert.equal(normalizeWorldType("debug"), "debug");
  assert.equal(normalizeDimension("nether"), "nether");
  assert.equal(normalizeDimension("end"), "end");
  assert.equal(normalizeDimension("unknown"), "overworld");
});

test("World isolation policy strictly isolates minigames, debug, nether, and end from bleed-through", () => {
  const mg = resolveWorldIsolationPolicy({
    worldType: "normal",
    gameMode: "minigames",
    dimension: "overworld",
    christmasEventActive: true,
  });
  assert.equal(mg.isMinigameArena, true);
  assert.equal(mg.allowNormalTerrain, false);
  assert.equal(mg.allowOverworldStructures, false);
  assert.equal(mg.allowStarterPyramid, false);
  assert.equal(mg.allowVillages, false);
  assert.equal(mg.allowNightMobs, false);
  assert.equal(mg.allowFarLandsGlitch, false);
  assert.equal(mg.allowWeatherPrecipitation, false);
  assert.equal(mg.allowChristmasDecor, "none");

  const dbg = resolveWorldIsolationPolicy({
    worldType: "debug",
    gameMode: "creative",
    dimension: "overworld",
    christmasEventActive: true,
  });
  assert.equal(dbg.isDebugShowcase, true);
  assert.equal(dbg.allowNormalTerrain, false);
  assert.equal(dbg.allowFarLandsGlitch, false);
  assert.equal(dbg.allowWeatherPrecipitation, false);
  assert.equal(dbg.allowChristmasDecor, "none");

  const nether = resolveWorldIsolationPolicy({
    worldType: "normal",
    gameMode: "survival",
    dimension: "nether",
    christmasEventActive: true,
  });
  assert.equal(nether.allowChristmasDecor, "none");
  assert.equal(nether.allowOverworldStructures, false);
  assert.equal(nether.allowFarLandsGlitch, false);

  const np = resolveWorldIsolationPolicy({
    worldType: "flat",
    gameMode: "adventure",
    dimension: "overworld",
    templateId: "north_pole_event",
    christmasEventActive: false,
  });
  assert.equal(np.isNorthPoleWorld, true);
  assert.equal(np.allowChristmasDecor, "full");
  assert.equal(np.allowStarterPyramid, false);

  const normal = resolveWorldIsolationPolicy({
    worldType: "normal",
    gameMode: "survival",
    dimension: "overworld",
    christmasEventActive: true,
  });
  assert.equal(normal.allowNormalTerrain, true);
  assert.equal(normal.allowStarterPyramid, true);
  assert.equal(normal.allowChristmasDecor, "seasonal");
});

test("Original Christmas catalog (76 items) and original missions (6) are preserved intact", () => {
  assert.equal(CHRISTMAS_ITEMS_CATALOG.length, 76);
  assert.equal(CHRISTMAS_MISSIONS.length, 6);
  assert.equal(CHRISTMAS_EXPANSION_MISSIONS.length, 10);
  assert.equal(ALL_CHRISTMAS_MISSIONS.length, 16);

  const origIds = new Set(CHRISTMAS_MISSIONS.map((m) => m.id));
  const allIds = new Set(ALL_CHRISTMAS_MISSIONS.map((m) => m.id));
  assert.equal(allIds.size, 16, "All 16 mission IDs must be unique");
  for (const id of origIds) {
    assert.ok(allIds.has(id), `Original mission ${id} must remain present`);
  }
});

test("North Pole expansion defines 12 zones, 7 NPCs, 12 hidden gifts, 6 workshop recipes, and 6 activities", () => {
  assert.equal(NORTH_POLE_BASE_Y, 56, "Must align flush with VoxelWorld flat ground (h=55, walkable y=56)");
  assert.equal(POLAR_ZONES.length, 12);
  assert.equal(CHRISTMAS_NPCS.length, 7);
  assert.equal(HIDDEN_GIFTS_WORLD.length, 12);
  assert.equal(WORKSHOP_TOY_RECIPES.length, 6);
  assert.equal(CHRISTMAS_ACTIVITIES.length, 6);

  const village = getZoneAtPosition(0, 0);
  assert.equal(village?.id, "christmas_village");

  const secret = POLAR_ZONES.find((z) => z.isSecret);
  assert.ok(secret, "Must include a secret workshop zone");

  // All hidden gift rarities represented
  const rarities = new Set(HIDDEN_GIFTS_WORLD.map((g) => g.rarity));
  assert.deepEqual([...rarities].sort(), ["common", "epic", "legendary", "rare"]);

  // Tiered gift rolls respect rarity and avoid owned duplicates
  const allIds = CHRISTMAS_ITEMS_CATALOG.map((i) => i.id);
  for (const rarity of ["common", "rare", "epic", "legendary"] as const) {
    const r = rollTieredGiftReward(rarity, allIds, 0.2);
    assert.equal(r.rarity, rarity);
    assert.equal(r.bonusItemId, null, "Must never duplicate already-owned item");
    assert.ok(r.candyCoins > 0);
  }
  const freshRoll = rollTieredGiftReward("legendary", [], 0.1);
  assert.ok(freshRoll.bonusItemId !== null, "Fresh legendary gift should grant an unowned bonus item");
});

test("Expansion mission stat mapping reads both base and expansion counters", () => {
  const exp = createInitialChristmasExpansionState();
  exp.discoveredZones.push("christmas_village", "ice_caves");
  exp.collectedHiddenGiftIds.push("gift_plaza_tree");
  exp.talkedNpcIds.push("npc_santa");
  exp.treeLit = true;
  exp.snowmenBuilt = 2;
  exp.workshopToysCrafted = 3;
  exp.deliveriesCompleted = 1;
  exp.sleighRacesCompleted = 4;
  exp.skatingLapsCompleted = 2;

  assert.equal(getExpansionMissionStatValue("polarZonesVisited", {}, exp), 2);
  assert.equal(getExpansionMissionStatValue("iceCavesVisited", {}, exp), 1);
  assert.equal(getExpansionMissionStatValue("hiddenGiftsFound", {}, exp), 1);
  assert.equal(getExpansionMissionStatValue("npcsTalkedCount", {}, exp), 1);
  assert.equal(getExpansionMissionStatValue("treeLitCount", {}, exp), 1);
  assert.equal(getExpansionMissionStatValue("snowmenBuilt", {}, exp), 2);
  assert.equal(getExpansionMissionStatValue("workshopToysCrafted", {}, exp), 3);
  assert.equal(getExpansionMissionStatValue("deliveriesCompleted", {}, exp), 1);
  assert.equal(getExpansionMissionStatValue("sleighRacesCompleted", {}, exp), 4);
  assert.equal(getExpansionMissionStatValue("skatingLapsCompleted", {}, exp), 2);
  assert.equal(getExpansionMissionStatValue("customBaseKey", { customBaseKey: 9 }, exp), 9);
});

test("North Pole world template generates flush voxel village, cabins, chests, lake, tree, and waypoints", () => {
  const tpl = WORLD_TEMPLATES.find((t) => t.id === "north_pole_event");
  assert.ok(tpl, "WORLD_TEMPLATES must include north_pole_event");
  assert.equal(tpl.worldType, "flat");
  assert.equal(tpl.biomeProfile, "frozen");

  const layout = generateNorthPoleWorldLayout(NORTH_POLE_BASE_Y);
  const editKeys = Object.keys(layout.edits);
  assert.ok(editKeys.length > 500, `Expected rich North Pole voxel edits, got ${editKeys.length}`);
  assert.ok(Object.keys(layout.chestInventories).length >= 1, "Must include stocked cabin/warehouse chests");
  assert.ok(layout.waypoints.length >= 6, "Must include polar zone waypoints");
  assert.ok(layout.spawnPos.y >= NORTH_POLE_BASE_Y + 1 && layout.spawnPos.y <= NORTH_POLE_BASE_Y + 2);

  const values = new Set(Object.values(layout.edits));
  assert.ok(values.has(BlockType.PINE_LEAVES) || values.has(BlockType.LEAVES), "Must contain giant tree foliage");
  assert.ok(values.has(BlockType.PACKED_ICE) || values.has(BlockType.ICE), "Must contain frozen lake ice");
  assert.ok(values.has(BlockType.CRAFTING_TABLE), "Must contain workshop crafting table");

  const world = buildConfiguredWorld({
    name: "Test Polo Norte",
    creator: "test",
    creatorName: "Tester",
    gameMode: "adventure",
    worldType: "flat",
    templateId: "north_pole_event",
  });
  assert.equal(world.worldType, "flat");
  assert.equal(world.biomeProfile, "frozen");
  assert.equal(world.weatherMode, "snow");
  assert.ok(Object.keys(world.edits).length > 500);
});

test("VoxelWorld and App enforce structural isolation guards in source code", () => {
  const voxelSrc = fs.readFileSync(path.resolve("components/VoxelWorld.tsx"), "utf8");
  assert.ok(voxelSrc.includes("const isMinigameWorld = normalizeGameMode(gameMode) === 'minigames';"));
  assert.ok(voxelSrc.includes("} else if (isMinigameWorld) {"));
  assert.ok(voxelSrc.includes("if (isFlatWorld || isDebugWorld || isMinigameWorld) return chunkEntities;"));
  assert.ok(voxelSrc.includes("normalizeGameMode(activeGameMode) === 'minigames' ||"));
  assert.ok(voxelSrc.includes("const isStarterPyramid = !isFlatWorld && !isInfdevWorld && worldType === 'normal'"));
  assert.ok(voxelSrc.includes("isFrozenFlatWorld ? BlockType.SNOW : BlockType.GRASS"));
  assert.ok(voxelSrc.includes("worldPolicy.allowChristmasDecor !== 'none' && christmasExpansion"));
  assert.ok(voxelSrc.includes("<ChristmasWorldScene"));

  const appSrc = fs.readFileSync(path.resolve("App.tsx"), "utf8");
  assert.ok(appSrc.includes(".allowFarLandsGlitch && maxAbsCoord >= 1500"));
  assert.ok(appSrc.includes("currentWorld?.minigameConfig?.type || \"none\""));
  assert.ok(appSrc.includes("ALL_CHRISTMAS_MISSIONS.map"));
  assert.ok(appSrc.includes("<ChristmasExpansionTabs"));
  assert.ok(appSrc.includes("<ChristmasActivityHudBanner"));
  assert.ok(appSrc.includes("<ChristmasNpcDialogCard"));
});
