
import React, { useMemo, useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Stars, Html } from '@react-three/drei';
import * as THREE from 'three';
import { CHUNK_SIZE, WORLD_HEIGHT, BLOCK_COLORS, VIEW_DISTANCE, BLOCK_NAMES, SPAWN_EGG_BY_BLOCK, SPAWN_EGG_LIST, FOOD_STATS, isNonPlaceableItem, getBlockDrops } from '../constants';
import { BlockType, EntityType, EntityData, Vector3D, NoiseConfig, PerformanceConfig, CharacterSkinId, CustomCharacterConfig, ActivePlayerInfo, GeminiAgentConfig, GeminiAgentTelemetry, RealmEditorConfig, RealmBatchEditPayload, WorldDropData, EquippedArmorState, PlayerAnimSyncState, OfficialGameMode, ChunkPresetId, TextureProfileId, WorldDifficulty, CustomModeRules, MinigameConfig, VillagerPersistedState } from '../types';
import { playPlaceSound, playBreakSound, playStepSound, resumeAudio, playSleepSound, playHurtSound, playZombieSound, playCreeperSizzle, playExplosionSound, playBowShootSound, updateAmbientEnvironment, playJukeboxMusic, stopJukeboxMusic, stopAllJukeboxMusic, playCatSound, playAttackSwingSound, playMiningTickSound, playIceSkateSound, playDropPickupSound, playCandyCoinSound, setAudioListenerPose, playCreatureSound } from '../services/audioService';
import { CharacterModel, FirstPersonHand, CHARACTER_SKINS, resolveCharacterSkin } from './CharacterModel';
import { applyCharacterProceduralPose } from '../services/characterAnimator';
import GeminiAutonomousAgent, { AutonomousAgentCombatState, HitEntityOptions } from './GeminiAutonomousAgent';
import ChatGptPlayer2 from './ChatGptPlayer2';
import { player2Service } from '../services/player2Service';
import { resolveSafeSpawnNearPlayer1, type SafeSpawnResolution } from '../services/player2Physics';
import { gameState } from '../store';
import { createNoise2D, createNoise3D } from 'simplex-noise';
import { isSoftwareWebGL } from '../utils/webglUtils';
import { EnchantmentId, getBaseBlockBreakDurationMs, getToolMiningSpeedMultiplier, getEnchantedBlockDrops, canToolHarvestBlockDrops } from '../services/enchantments';
import { isChristmasEventActive } from '../services/christmasEvent';
import {
  ActiveChristmasActivity,
  ChristmasExpansionState,
  ChristmasNpcDef,
  HiddenGiftNode,
  PolarZoneId,
} from '../services/christmasExpansion';
import { ChristmasWorldScene } from './ChristmasWorldScene';
import { resolveWorldIsolationPolicy } from '../services/worldAudit';
import { DEBUG_CATEGORIES, DEBUG_FLOOR_Y, DEBUG_PEDESTAL_Y, DEBUG_BLOCK_Y, getDebugWorldLayout } from '../services/debugWorldCatalog';
import { getBreakCrackTexture, TextureCache } from '../textures';
import { ActiveAddonEffects, EMPTY_ADDON_EFFECTS, isLogBlockForTimber, isOreBlockForVeinMiner } from '../services/addonsRuntime';
import { canAdventureInteractOrBreak, normalizeGameMode } from '../services/gameModes';
import { getTextureProfileConfig } from '../services/textureProfiles';
import {
  computeThermalAdjustment,
  createInitialThermalState,
  ThermalGovernorState,
} from '../services/deviceCapabilities';
import {
  resolveMultiWindowRenderBudget,
} from '../services/multitaskingRuntime';
import {
  applyPersistedStateToEntity,
  buildVillagerPersistedState,
  computeVillageResidentAnchors,
  evaluateVillagerRoutineAndSteering,
  persistedStateToEntity,
  resolveVillagerAnchors,
  VillagerAnchorBundle,
  VillagerNavigationEnv,
} from '../services/villagerSystem';

// High-performance bounded height cache (numeric keys avoid template string churn)
const worldHeightCache = new Map<number, { h: number; biome: string }>();
const worldHeightFallbackCache = new Map<string, { h: number; biome: string }>();

// Per-chunk highest non-air Y layer so Chunk meshing and torch scanning skip empty sky above terrain
const chunkMaxYCache = new WeakMap<Uint8Array, number>();
const getChunkMaxY = (data: Uint8Array): number => {
  const cached = chunkMaxYCache.get(data);
  if (cached !== undefined) return cached;
  let maxY = 0;
  const xMult = CHUNK_SIZE * WORLD_HEIGHT;
  for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
    const yOff = y * CHUNK_SIZE;
    let found = false;
    for (let x = 0; x < CHUNK_SIZE && !found; x++) {
      const base = x * xMult + yOff;
      for (let z = 0; z < CHUNK_SIZE; z++) {
        if (data[base + z] !== 0) {
          found = true;
          break;
        }
      }
    }
    if (found) {
      maxY = y;
      break;
    }
  }
  chunkMaxYCache.set(data, maxY);
  return maxY;
};

const bumpChunkMaxY = (data: Uint8Array | undefined, y: number) => {
  if (!data) return;
  const cur = chunkMaxYCache.get(data);
  if (cur !== undefined && y > cur) {
    chunkMaxYCache.set(data, Math.min(WORLD_HEIGHT - 1, y));
  }
};

export const clearNoiseCaches = () => {
    worldHeightCache.clear();
    worldHeightFallbackCache.clear();
};

// Reusable scratch math objects to eliminate per-frame GC allocations
const CHUNK_DUMMY = new THREE.Object3D();
const EMPTY_OPEN_DOORS: Record<string, boolean> = {};
const EMPTY_DOOR_AXES: Record<string, boolean> = {};
const PLAYER_FWD_SCRATCH = new THREE.Vector3();
const PLAYER_RIGHT_SCRATCH = new THREE.Vector3();
const PLAYER_DIR_SCRATCH = new THREE.Vector3();
const ANIMAL_BOW_DIR = new THREE.Vector3();
const PLAYER_BOX_POOL = Array.from({ length: 128 }, () => ({
  minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0
}));

const detectSoftwareGL = isSoftwareWebGL;

// Seeded RNG for noise
const lcg = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};

const createNoise = (seed: number) => {
    const rng = lcg(seed);
    const simplex = createNoise2D(rng);

    return (x: number, z: number) => {
        // Fractal Brownian Motion (fBm) with gentle, walkable frequencies
        let total = 0;
        let frequency = 0.0075; // Smooth, broad rolling hills rather than sharp spikes
        let amplitude = 1.0;
        let maxValue = 0;
        for(let i = 0; i < 4; i++) {
            // simplex noise returns -1 to 1, map to 0 to 1
            const n = (simplex(x * frequency, z * frequency) + 1) * 0.5;
            total += n * amplitude;
            maxValue += amplitude;
            amplitude *= 0.4;
            frequency *= 2.0;
        }
        
        // Normalize to [0, 1]
        let normalized = total / (maxValue || 1);
        
        // Gentle power curve to avoid steep, impassable cliffs
        const shift = Math.pow(normalized, 1.25); 
        
        // Scale to [0, 10] range
        let finalVal = shift * 10;
        if (finalVal < 0) finalVal = 0;
        return finalVal;
    };
};

const create3DNoise = (seed: number) => {
    const rng = lcg(seed);
    const simplex = createNoise3D(rng);
    return (x: number, y: number, z: number) => {
        return simplex(x, y, z);
    };
};

export const DEFAULT_NOISE_CONFIG: NoiseConfig = {
  simplex3DEnabled: true,
  simplex3DThreshold: 0.28,
  simplex3DScaleX: 0.035,
  simplex3DScaleY: 0.05,
  simplex3DScaleZ: 0.035,

  ridgedEnabled: true,
  ridgedFreq: 0.012,
  ridgedAmp: 8.0,
  ridgedWeight: 0.4,

  fbmEnabled: true,
  fbmOctaves: 5,
  fbmFreq: 0.015,
  fbmAmp: 1.0,
  fbmLacunarity: 2.1,
  fbmGain: 0.45,

  tempEnabled: true,
  tempFreq: 0.008,
};

let activeNoiseConfig: NoiseConfig = DEFAULT_NOISE_CONFIG;

const createBase2DNoise = (seed: number) => {
    const rng = lcg(seed);
    return createNoise2D(rng);
};

const calculateRidgedNoise = (x: number, z: number, ridgedNoiseFun?: (x: number, z: number) => number) => {
    const config = activeNoiseConfig || DEFAULT_NOISE_CONFIG;
    if (!config.ridgedEnabled) return 0.0;

    const fn = ridgedNoiseFun || getNoiseForWorld(activeWorldId).ridgedNoiseFun;
    const freq = config.ridgedFreq ?? 0.012;
    const amp = config.ridgedAmp ?? 8.0;
    const n = fn(x * freq, z * freq);
    
    // Ridged noise: 1.0 - abs(noise) creates sharp crests/ridges
    const ridgedVal = 1.0 - Math.abs(n);
    return ridgedVal * ridgedVal * amp;
};

const calculateFbmNoise = (x: number, z: number, fbmNoiseFun?: (x: number, z: number) => number) => {
    const config = activeNoiseConfig || DEFAULT_NOISE_CONFIG;
    if (!config.fbmEnabled) return 0.0;

    const fn = fbmNoiseFun || getNoiseForWorld(activeWorldId).fbmNoiseFun;
    let total = 0;
    let freq = config.fbmFreq ?? 0.015;
    let amp = config.fbmAmp ?? 1.0;
    const lacunarity = config.fbmLacunarity ?? 2.1;
    const gain = config.fbmGain ?? 0.45;
    let maxValue = 0;

    const octaves = Math.max(1, Math.min(8, config.fbmOctaves ?? 5));
    for (let i = 0; i < octaves; i++) {
        const n = fn(x * freq, z * freq);
        total += n * amp;
        maxValue += amp;
        amp *= gain;
        freq *= lacunarity;
    }
    
    return (total / (maxValue || 1)) * 10.0; // scale to a reasonable height variation
};

const calculateTemperatureNoise = (x: number, z: number, tempNoiseFun?: (x: number, z: number) => number) => {
    const config = activeNoiseConfig || DEFAULT_NOISE_CONFIG;
    if (!config.tempEnabled) return 0.5;

    const fn = tempNoiseFun || getNoiseForWorld(activeWorldId).tempNoiseFun;
    const freq = config.tempFreq ?? 0.008;
    const n = fn(x * freq, z * freq);
    return (n + 1) * 0.5; // map to [0, 1]
};

const caveNoise = (x: number, y: number, z: number, cave3DOverride?: (x: number, y: number, z: number) => number) => {
    // Underground caves below Y=54 (includes surface cave mouths around 48-54)
    if (y > 54) return 0.0;

    const config = activeNoiseConfig || DEFAULT_NOISE_CONFIG;
    if (!config.simplex3DEnabled) {
        return 0.0;
    }

    const cave3D = cave3DOverride || getNoiseForWorld(activeWorldId).cave3D;

    // 1. Winding tunnel networks
    const scaleX = config.simplex3DScaleX ?? 0.035;
    const scaleY = config.simplex3DScaleY ?? 0.05;
    const scaleZ = config.simplex3DScaleZ ?? 0.035;
    const n = cave3D(x * scaleX, y * scaleY, z * scaleZ);
    const depthFactor = Math.min(1.0, (54 - y) / 12);
    const threshold = (config.simplex3DThreshold ?? 0.28) * depthFactor;

    if (Math.abs(n) < threshold) {
        return 1.0;
    }

    // 2. Secondary interconnected worm corridors (mid-depth exploration tunnels)
    if (y >= 16 && y <= 50) {
        const wormA = cave3D(x * 0.028 + 31.7, y * 0.042, z * 0.028 - 19.3);
        const wormB = cave3D(x * 0.026 - 11.1, y * 0.038 + 5.2, z * 0.026 + 43.9);
        if (Math.abs(wormA) < 0.105 && Math.abs(wormB) < 0.14) {
            return 1.0;
        }
    }

    // 3. Deeper vaulted caverns/chambers
    if (y < 34) {
        const nCavern = cave3D(x * 0.02, y * 0.03, z * 0.02);
        if (nCavern > 0.39 * (1.08 + (y / 34) * 0.14)) {
            return 1.0;
        }
    }

    return 0.0;
};

let activeWorldId = 'temp';
let activeWorldSeed = 0;
let activeWorldType = 'normal';
let activeGameMode = 'survival';
let activeBiomeProfile = 'default';
let activeTemplateId: string | null = null;
let activeDimension = 'overworld';
let activeUserRole = 'user';
let activeBiomeConfig: { surface: number; underground: number; flora: number } | null = null;
let activeWorldDifficulty: WorldDifficulty = 'normal';
let activeCustomModeRules: CustomModeRules | null = null;

const getDifficultyDamageMultiplier = (diff: WorldDifficulty, customRules?: CustomModeRules | null): number => {
  if (diff === 'peaceful') return 0;
  let mult = diff === 'easy' ? 0.65 : diff === 'hard' ? 1.45 : 1.0;
  if (gameState.normalizedMode() === 'hardcore') mult *= 1.35;
  if (customRules && typeof customRules.damageMultiplier === 'number') {
    mult *= Math.max(0, customRules.damageMultiplier);
  }
  return mult;
};

const isSurvivalOrAdventureOrCustomDamage = (gm: string): boolean => {
  const m = normalizeGameMode(gm);
  return m === 'survival' || m === 'hardcore' || m === 'adventure' || m === 'minigames' || m === 'custom';
};

const isInventoryDropMode = (gm: string): boolean => {
  const m = normalizeGameMode(gm);
  return m === 'survival' || m === 'hardcore' || m === 'minigames' || m === 'custom';
};

const worldSeeds = new Map<string, { 
    noise: (x: number, z: number) => number; 
    biomeNoiseFun: (x: number, z: number) => number; 
    cave3D: (x: number, y: number, z: number) => number;
    ridgedNoiseFun: (x: number, z: number) => number;
    fbmNoiseFun: (x: number, z: number) => number;
    tempNoiseFun: (x: number, z: number) => number;
    seed: number 
}>();

const getSeededRandom = (seed: number, x: number, z: number, offset: number) => {
  const s = Math.sin(x * 12.9898 + z * 78.233 + offset + seed) * 43758.5453123;
  return s - Math.floor(s);
};

const getNoiseForWorld = (worldId: string) => {
  const cacheKey = `${worldId}:${activeWorldSeed || 0}`;
  const existing = worldSeeds.get(cacheKey);
  if (existing) return existing;

  // Prefer deterministic numeric seed when provided, falling back to worldId hash
  let seed = 0;
  if (activeWorldSeed && Number.isFinite(activeWorldSeed) && activeWorldSeed > 0) {
    seed = Math.abs(Math.floor(activeWorldSeed)) % 100000;
  } else {
    let hash = 0;
    for (let i = 0; i < worldId.length; i++) {
      hash = (hash << 5) - hash + worldId.charCodeAt(i);
      hash |= 0;
    }
    seed = Math.abs(hash) % 100000;
  }
  
  const wNoise = createNoise(seed);
  const wBiomeNoise = createNoise(seed + 500);
  const wCave3D = create3DNoise(seed + 1000);
  const wRidged = createBase2DNoise(seed + 1500);
  const wFbm = createBase2DNoise(seed + 2000);
  const wTemp = createBase2DNoise(seed + 2500);
  
  const res = { 
    noise: wNoise, 
    biomeNoiseFun: wBiomeNoise, 
    cave3D: wCave3D, 
    ridgedNoiseFun: wRidged,
    fbmNoiseFun: wFbm,
    tempNoiseFun: wTemp,
    seed 
  };
  worldSeeds.set(cacheKey, res);
  return res;
};

const computeBiomeHeights = (baseNoise: number, fbm: number, ridged: number) => {
    return {
        desert: 5 + baseNoise * 0.7 + fbm * 0.03 + ridged * 0.01,
        mesa: 6 + baseNoise * 1.0 + fbm * 0.05 + ridged * 0.02,
        plains: 5 + baseNoise * 0.6 + fbm * 0.04 + ridged * 0.02,
        autumn: 6 + baseNoise * 0.9 + fbm * 0.06 + ridged * 0.02,
        mountains: 10 + baseNoise * 1.8 + fbm * 0.15 + ridged * 0.1,
    };
};

const _getWorldHeight = (x: number, z: number) => {
    if (normalizeGameMode(activeGameMode) === 'minigames') {
        return { h: 0, biome: 'void' };
    }
    if (activeWorldType === 'debug') {
        return { h: DEBUG_FLOOR_Y, biome: 'plains' };
    }
    if (activeWorldType === 'flat' || activeWorldType === 'plano' || activeWorldType === 'plano_infinito') {
        return { h: 55, biome: activeBiomeProfile === 'frozen' || activeTemplateId === 'north_pole_event' ? 'snow' : 'plains' };
    }
    if (activeWorldType === 'infdev' || activeWorldType === 'infdev_mobile') {
        const hInfdev = 61 + Math.round(
            Math.sin(x * 0.032) * 5.5 +
            Math.cos(z * 0.032) * 5.5 +
            Math.sin((x + z) * 0.07) * 2
        );
        let h = Math.floor(hInfdev);
        if (h < 46) h = 46;
        if (h >= WORLD_HEIGHT - 3) h = WORLD_HEIGHT - 4;
        return { h, biome: 'infdev_hills' };
    }

    // Check for custom editable biome region (large region X: 400 to 800, Z: 400 to 800)
    const isAuthorizedForEditableBiome = activeUserRole === 'owner' || activeUserRole === 'staff' || activeUserRole === 'mod';
    if (isAuthorizedForEditableBiome && x >= 400 && x <= 800 && z >= 400 && z <= 800) {
        const { noise } = getNoiseForWorld(activeWorldId);
        let n = noise(x * 0.005, z * 0.005) * 8.0;
        let h = Math.floor(62 + n);
        if (h < 50) h = 50;
        if (h >= WORLD_HEIGHT - 3) h = WORLD_HEIGHT - 4;
        return { h, biome: 'editable' };
    }

    const absX = Math.abs(x);
    const absZ = Math.abs(z);
    if (absX >= 1500 || absZ >= 1500 || activeWorldType === 'edge_farlands') {
        const noiseX = activeWorldType === 'edge_farlands' ? x + 15000 : x;
        const noiseZ = activeWorldType === 'edge_farlands' ? z + 15000 : z;
        const hFar = 95 + Math.floor(
            Math.sin(noiseX * 0.03) * 12 + 
            Math.cos(noiseZ * 0.03) * 12 +
            (activeWorldType === 'edge_farlands' ? Math.sin(noiseX * 0.15) * 6 + Math.cos(noiseZ * 0.15) * 6 : 0)
        );
        let h = Math.floor(hFar);
        if (h < 50) h = 50;
        if (h >= WORLD_HEIGHT - 3) h = WORLD_HEIGHT - 4;
        return { h, biome: 'mountains' };
    }

    const worldConf = getNoiseForWorld(activeWorldId);
    const { noise, biomeNoiseFun, ridgedNoiseFun, fbmNoiseFun, tempNoiseFun } = worldConf;
    // bNoise helps distinguish biomes. It ranges from ~0 to 10.
    const bNoise = biomeNoiseFun(x * 0.75, z * 0.75);
    
    // 1. Temperature Noise (if enabled) influences biome distribution
    const config = activeNoiseConfig || DEFAULT_NOISE_CONFIG;
    let biome = 'plains';
    let n = 0;

    // Evaluate column base noises ONCE per (x, z) instead of 5x redundantly
    const baseNoise = noise(x, z);
    const fbm = config.fbmEnabled ? calculateFbmNoise(x, z, fbmNoiseFun) : 0;
    const ridged = config.ridgedEnabled ? calculateRidgedNoise(x, z, ridgedNoiseFun) : 0;
    const bh = computeBiomeHeights(baseNoise, fbm, ridged);

    if (config.tempEnabled) {
        const tempVal = calculateTemperatureNoise(x, z, tempNoiseFun);
        
        // Define smooth weight zones for Temperature
        let wCold = 0;
        let wHot = 0;
        let wTemperate = 0;

        if (tempVal <= 0.30) {
            wCold = 1.0;
        } else if (tempVal >= 0.40 && tempVal <= 0.60) {
            wTemperate = 1.0;
        } else if (tempVal >= 0.70) {
            wHot = 1.0;
        } else if (tempVal > 0.30 && tempVal < 0.40) {
            const t = (tempVal - 0.30) / 0.10;
            wCold = 1.0 - t;
            wTemperate = t;
        } else { // tempVal > 0.60 && tempVal < 0.70
            const t = (tempVal - 0.60) / 0.10;
            wTemperate = 1.0 - t;
            wHot = t;
        }

        // Biome blending within each zone
        let cold_mountains = 0;
        let cold_plains = 0;
        if (bNoise <= 1.8) {
            cold_mountains = 1.0;
        } else if (bNoise >= 2.8) {
            cold_plains = 1.0;
        } else {
            const t = (bNoise - 1.8) / 1.0;
            cold_mountains = 1.0 - t;
            cold_plains = t;
        }
        const coldHeight = bh.mountains * cold_mountains + bh.plains * cold_plains;

        let hot_desert = 0;
        let hot_mesa = 0;
        if (bNoise <= 3.5) {
            hot_desert = 1.0;
        } else if (bNoise >= 4.5) {
            hot_mesa = 1.0;
        } else {
            const t = (bNoise - 3.5) / 1.0;
            hot_desert = 1.0 - t;
            hot_mesa = t;
        }
        const hotHeight = bh.desert * hot_desert + bh.mesa * hot_mesa;

        let temp_plains = 0;
        let temp_autumn = 0;
        let temp_mountains = 0;
        if (bNoise <= 4.0) {
            temp_plains = 1.0;
        } else if (bNoise > 4.0 && bNoise < 5.0) {
            const t = (bNoise - 4.0) / 1.0;
            temp_plains = 1.0 - t;
            temp_autumn = t;
        } else if (bNoise >= 5.0 && bNoise <= 8.5) {
            temp_autumn = 1.0;
        } else if (bNoise > 8.5 && bNoise < 9.2) {
            const t = (bNoise - 8.5) / 0.7;
            temp_autumn = 1.0 - t;
            temp_mountains = t;
        } else {
            temp_mountains = 1.0;
        }
        const temperateHeight = bh.plains * temp_plains + bh.autumn * temp_autumn + bh.mountains * temp_mountains;

        // Smoothly combine the zones
        n = coldHeight * wCold + hotHeight * wHot + temperateHeight * wTemperate;

        // Determine dominant biome for metadata
        if (wCold > 0.5) {
            biome = cold_mountains > cold_plains ? 'mountains' : 'plains';
        } else if (wHot > 0.5) {
            biome = hot_desert > hot_mesa ? 'desert' : 'mesa';
        } else {
            if (temp_plains > temp_autumn && temp_plains > temp_mountains) {
                biome = 'plains';
            } else if (temp_autumn > temp_plains && temp_autumn > temp_mountains) {
                biome = 'autumn';
            } else {
                biome = 'mountains';
            }
        }
    } else {
        // Standard non-temperature biome selection with smooth transitions
        let std_desert = 0;
        let std_mesa = 0;
        let std_plains = 0;
        let std_autumn = 0;
        let std_mountains = 0;

        if (bNoise <= 3.0) {
            std_desert = 1.0;
        } else if (bNoise > 3.0 && bNoise < 4.0) {
            const t = (bNoise - 3.0) / 1.0;
            std_desert = 1.0 - t;
            std_mesa = t;
        } else if (bNoise >= 4.0 && bNoise <= 5.5) {
            std_mesa = 1.0;
        } else if (bNoise > 5.5 && bNoise < 6.5) {
            const t = (bNoise - 5.5) / 1.0;
            std_mesa = 1.0 - t;
            std_plains = t;
        } else if (bNoise >= 6.5 && bNoise <= 8.0) {
            std_plains = 1.0;
        } else if (bNoise > 8.0 && bNoise < 9.0) {
            const t = (bNoise - 8.0) / 1.0;
            std_plains = 1.0 - t;
            std_autumn = t;
        } else if (bNoise >= 9.0 && bNoise <= 9.3) {
            std_autumn = 1.0;
        } else {
            std_mountains = 1.0;
        }

        n = bh.desert * std_desert + 
            bh.mesa * std_mesa + 
            bh.plains * std_plains + 
            bh.autumn * std_autumn + 
            bh.mountains * std_mountains;

        if (std_desert > 0.5) biome = 'desert';
        else if (std_mesa > 0.5) biome = 'mesa';
        else if (std_plains > 0.5) biome = 'plains';
        else if (std_autumn > 0.5) biome = 'autumn';
        else biome = 'mountains';
    }
    
    let continuousH = n + 50;

    // --- BIOME RE-MAPPING & LAKES / SEAS GENERATION ---
    if (activeDimension !== 'nether' && activeWorldType !== 'flat' && activeWorldType !== 'plano' && activeWorldType !== 'plano_infinito') {
      const worldConf = getNoiseForWorld(activeWorldId);
      const bNoiseVal = worldConf.fbmNoiseFun(x * 0.0045 + 12.3, z * 0.0045 - 7.1); // true [-1, 1] wide biome bands
      if (bNoiseVal < -0.58) {
        biome = 'desert';
      } else if (bNoiseVal < -0.34) {
        biome = 'swamp';
        continuousH = 54.6 + Math.sin(x * 0.05) * 1.2 + Math.cos(z * 0.06) * 0.8; // wet swamp pools & reeds
      } else if (bNoiseVal < -0.14) {
        biome = 'jungle';
      } else if (bNoiseVal < 0.02) {
        biome = 'bamboo_jungle';
      } else if (bNoiseVal < 0.22) {
        biome = 'cherry';
      } else if (bNoiseVal < 0.42) {
        biome = 'dark';
      }

      // Permanent Frozen Biome: uncommon medium connected regional zones (~11-14% of overworld), never overriding immediate spawn (0,0)
      if (x * x + z * z > 1156) {
        const frozenRegion = worldConf.tempNoiseFun(x * 0.0042 - 19.4, z * 0.0042 + 27.8);
        const frozenDetail = worldConf.fbmNoiseFun(x * 0.012 + 5.2, z * 0.012 - 8.7) * 0.16;
        const frozenSignal = frozenRegion + frozenDetail;
        if (frozenSignal > 0.36) {
          biome = 'snow';
          const edgeBlend = Math.min(1, (frozenSignal - 0.36) / 0.14);
          continuousH += edgeBlend * (2.2 + Math.max(0, worldConf.ridgedNoiseFun(x * 0.011, z * 0.011)) * 4.2);
        }
      }

      // Smoothly limit land elevations so landscapes remain scenic and walkable
      if (biome !== 'mountains') {
        if (continuousH > 68) {
          continuousH = 68 + (continuousH - 68) * 0.25;
        }
      } else {
        if (continuousH > 82) {
          continuousH = 82 + (continuousH - 82) * 0.25;
        }
      }

      // Keep immediate spawn plaza around (0, 0) dry while allowing nearby lakes & coasts beyond 18 blocks
      const distOriginSq = x * x + z * z;
      const spawnSafe =
        distOriginSq <= 324
          ? 0
          : distOriginSq >= 1444
            ? 1
            : (Math.sqrt(distOriginSq) - 18) / 20;

      if (spawnSafe > 0) {
        // 1. Seas & Oceans (broad continental basins below SEA_LEVEL = 56)
        const oceanNoise = worldConf.tempNoiseFun(x * 0.0042 + 17.5, z * 0.0042 - 31.2);
        if (oceanNoise < -0.10) {
          const tCoast = Math.min(1, (-0.10 - oceanNoise) / 0.36);
          const seaTarget = 56.5 - Math.pow(tCoast, 1.15) * 15.5; // slopes from beach (56) down to seabed (41)
          const blend = Math.min(1, tCoast * 1.35) * spawnSafe;
          continuousH = continuousH * (1 - blend) + Math.min(continuousH, seaTarget) * blend;
        }

        // 2. Inland Lakes (natural freshwater basins in plains, forests, jungle, cherry, autumn, snow)
        if (biome !== 'mountains') {
          const lakeNoise =
            worldConf.fbmNoiseFun(x * 0.016 - 43.1, z * 0.016 + 29.7) +
            worldConf.ridgedNoiseFun(x * 0.03 + 7, z * 0.03 - 9) * 0.12;
          if (lakeNoise < -0.28) {
            const tLake = Math.min(1, (-0.28 - lakeNoise) / 0.28);
            continuousH -= tLake * 7.2 * spawnSafe;
          }
        }
      }
    }

    let h = Math.floor(continuousH);
    if (h < 40) h = 40;
    if (h >= WORLD_HEIGHT - 3) h = WORLD_HEIGHT - 4;

    return { h, biome };
};

const getWorldHeight = (x: number, z: number) => {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    if (ix >= -65000 && ix <= 65000 && iz >= -65000 && iz <= 65000) {
      const numKey = (ix + 65536) * 131072 + (iz + 65536);
      const cached = worldHeightCache.get(numKey);
      if (cached) return cached;
      if (worldHeightCache.size > 60000) {
        worldHeightCache.clear();
      }
      const res = _getWorldHeight(ix, iz);
      worldHeightCache.set(numKey, res);
      return res;
    }
    const cacheKey = `${ix},${iz}`;
    const cached = worldHeightFallbackCache.get(cacheKey);
    if (cached) return cached;
    if (worldHeightFallbackCache.size > 20000) {
      worldHeightFallbackCache.clear();
    }
    const res = _getWorldHeight(ix, iz);
    worldHeightFallbackCache.set(cacheKey, res);
    return res;
};

interface VillageLayoutInfo {
  centerCx: number;
  centerCz: number;
  rcx: number;
  rcz: number;
  ox: number;
  oz: number;
  villageY: number;
  isDesert: boolean;
  isFrozen?: boolean;
  isAbandonedFrozen?: boolean;
}

const getVillageLayoutInfo = (
  cx: number,
  cz: number,
  seed: number,
  isFlatWorld: boolean,
  activeDimension: string
): VillageLayoutInfo | null => {
  if (activeDimension !== 'overworld') return null;

  const vgx = Math.floor(cx / 3);
  const vgz = Math.floor(cz / 3);
  const centerCx = vgx * 3 + 1;
  const centerCz = vgz * 3 + 1;
  const rcx = cx - centerCx;
  const rcz = cz - centerCz;

  // Keep corner chunks untouched natural terrain; only generate village in + shape (center + 4 cardinal chunks)
  if (Math.abs(rcx) === 1 && Math.abs(rcz) === 1) return null;

  const isStarterCell = vgx === 0 && vgz === 0;
  const rVillage = getSeededRandom(seed + 77, centerCx, centerCz, 151);
  if (!isStarterCell && rVillage >= 0.36) return null;

  const ox = centerCx * CHUNK_SIZE;
  const oz = centerCz * CHUNK_SIZE;

  if (isFlatWorld) {
    return { centerCx, centerCz, rcx, rcz, ox, oz, villageY: 55, isDesert: false, isFrozen: false, isAbandonedFrozen: false };
  }

  const hCenter = getWorldHeight(ox + 8, oz + 8).h;
  const hWest = getWorldHeight(ox - 8, oz + 8).h;
  const hEast = getWorldHeight(ox + 24, oz + 8).h;
  const hNorth = getWorldHeight(ox + 8, oz - 8).h;
  const hSouth = getWorldHeight(ox + 8, oz + 20).h;

  const minH = Math.min(hCenter, hWest, hEast, hNorth, hSouth);
  const maxH = Math.max(hCenter, hWest, hEast, hNorth, hSouth);
  if (!isStarterCell && (minH < 57 || maxH - minH > 18)) return null;

  const rawVillageY = Math.round((hCenter * 2 + hWest + hEast + hNorth + hSouth) / 6);
  const villageY = isStarterCell ? Math.max(58, rawVillageY) : rawVillageY;
  const centerBiome = getWorldHeight(ox + 8, oz + 8).biome;
  const isDesert = centerBiome === 'desert';
  const isFrozen = centerBiome === 'snow';
  const isAbandonedFrozen = isFrozen && getSeededRandom(seed + 909, centerCx, centerCz, 55) < 0.24;

  return { centerCx, centerCz, rcx, rcz, ox, oz, villageY, isDesert, isFrozen, isAbandonedFrozen };
};

export interface StrongholdLayoutInfo {
  scx: number;
  scz: number;
  portalX: number;
  portalY: number;
  portalZ: number;
}

export const getStrongholdLayoutInfo = (
  cx: number,
  cz: number,
  seed: number,
  _isFlatWorld: boolean,
  activeDim: string
): StrongholdLayoutInfo | null => {
  if (activeDim !== 'overworld') return null;
  const cellX = Math.floor(cx / 18);
  const cellZ = Math.floor(cz / 18);
  const isStarterCell = cellX === 0 && cellZ === 0;
  const scx = isStarterCell ? 2 : cellX * 18 + Math.floor(getSeededRandom(seed, cellX, cellZ, 901) * 10) + 4;
  const scz = isStarterCell ? 2 : cellZ * 18 + Math.floor(getSeededRandom(seed, cellX, cellZ, 902) * 10) + 4;
  if (cx === scx && cz === scz) {
    return {
      scx,
      scz,
      portalX: scx * CHUNK_SIZE + 8,
      portalY: 25,
      portalZ: scz * CHUNK_SIZE + 8,
    };
  }
  return null;
};

export const locateNearestStronghold = (
  px: number,
  pz: number,
  seed: number
): { wx: number; wy: number; wz: number; distance: number } => {
  const pcx = Math.floor(px / CHUNK_SIZE);
  const pcz = Math.floor(pz / CHUNK_SIZE);
  const currentCellX = Math.floor(pcx / 18);
  const currentCellZ = Math.floor(pcz / 18);

  let nearest = { wx: 8, wy: 25, wz: 8, distance: Infinity };

  for (let dcx = -2; dcx <= 2; dcx++) {
    for (let dcz = -2; dcz <= 2; dcz++) {
      const cellX = currentCellX + dcx;
      const cellZ = currentCellZ + dcz;
      const isStarterCell = cellX === 0 && cellZ === 0;
      const scx = isStarterCell ? 2 : cellX * 18 + Math.floor(getSeededRandom(seed, cellX, cellZ, 901) * 10) + 4;
      const scz = isStarterCell ? 2 : cellZ * 18 + Math.floor(getSeededRandom(seed, cellX, cellZ, 902) * 10) + 4;
      const wx = scx * CHUNK_SIZE + 8;
      const wz = scz * CHUNK_SIZE + 8;
      const dist = Math.hypot(wx - px, wz - pz);
      if (dist < nearest.distance) {
        nearest = { wx, wy: 25, wz, distance: dist };
      }
    }
  }
  return nearest;
};

export interface McpActionResult {
  ok: boolean;
  action: string;
  message: string;
  [key: string]: any;
}

export interface McpPlayerStateSnapshot {
  position: { x: number; y: number; z: number; displayY: number };
  health: number;
  exactHealth: number;
  maxHealth: number;
  food: number;
  isAlive: boolean;
  gameMode: string;
  dimension: 'overworld' | 'nether' | 'end';
  selectedBlock: { id: number; name: string; count: number | null };
  movement: {
    isMoving: boolean;
    moveVector: { x: number; y: number };
    isJumping: boolean;
    isGrounded: boolean;
    isInWater: boolean;
    isFlying: boolean;
    isSleeping: boolean;
  };
  camera: {
    yawDeg: number;
    pitchDeg: number;
  };
  aimedTarget: {
    hitBlockId: number;
    hitBlockName: string;
    hitPos: { x: number; y: number; z: number };
    placePos: { x: number; y: number; z: number };
    interactive: boolean;
  } | null;
}

export interface McpBlockInfo {
  x: number;
  y: number;
  z: number;
  inBounds: boolean;
  chunkLoaded: boolean;
  beyondWorldBorder: boolean;
  id: number;
  name: string;
  solid: boolean;
  interactable: boolean;
  breakable: boolean;
  worldBreakable: boolean;
  liquid: boolean;
  hazard: boolean;
  hardnessMode: 'instant_engine_rule';
  properties?: Record<string, any>;
}

export interface McpEntityInfo {
  id: string;
  type: string;
  classification: 'hostile' | 'passive' | 'neutral' | 'projectile';
  position: { x: number; y: number; z: number };
  distance: number;
  horizontalDistance: number;
  direction: {
    compass: string;
    relative: string;
  };
  health: number;
  maxHealth: number;
  behavior: string;
  interactable: false;
}

export interface McpEnvironmentObservation {
  playerPosition: { x: number; y: number; z: number; displayY: number };
  dimension: 'overworld' | 'nether' | 'end';
  gameMode: string;
  radius: number;
  terrain: {
    groundY: number;
    biome: string;
    elevationAround: {
      north: number;
      south: number;
      east: number;
      west: number;
    };
  };
  crosshairTarget: {
    hitBlockId: number;
    hitBlockName: string;
    hitPos: { x: number; y: number; z: number };
    placePos: { x: number; y: number; z: number };
    distance: number;
    interactive: boolean;
  } | null;
  interactiveObjects: Array<{
    id: number;
    name: string;
    position: { x: number; y: number; z: number };
    distance: number;
    direction: string;
  }>;
  resourcesAndNotableBlocks: Array<{
    id: number;
    name: string;
    position: { x: number; y: number; z: number };
    distance: number;
    direction: string;
  }>;
  obstacles: Array<{
    id: number;
    name: string;
    position: { x: number; y: number; z: number };
    distance: number;
    direction: string;
  }>;
  waterAndHazards: Array<{
    kind: 'water' | 'lava' | 'fire' | 'cactus' | 'void_edge' | 'portal';
    name: string;
    position: { x: number; y: number; z: number };
    distance: number;
    direction: string;
  }>;
  nearbyEntities: McpEntityInfo[];
  nearbyDrops?: Array<{
    id: string;
    blockType: number;
    name: string;
    count: number;
    position: { x: number; y: number; z: number };
    distance: number;
  }>;
  nearbyStructures: Array<{
    type: 'village' | 'stronghold';
    name: string;
    position: { x: number; y: number; z: number };
    distance: number;
    direction: string;
    estimated?: boolean;
  }>;
}

export interface McpSurvivalStatus {
  health: number;
  exactHealth: number;
  maxHealth: number;
  food: number;
  maxFood: number;
  air: number;
  maxAir: number;
  armor: null;
  armorSupported: false;
  aquaticPerk: boolean;
  isRegenerating: boolean;
  isAlive: boolean;
  isInWater: boolean;
  isUnderwater: boolean;
  isFalling: boolean;
  isGrounded: boolean;
  isFlying: boolean;
  isSleeping: boolean;
  velocityY: number;
  gameMode: string;
  dimension: 'overworld' | 'nether' | 'end';
  environmentalDangers: Array<{
    kind: string;
    detail: string;
    distance?: number;
  }>;
  warnings: string[];
}

export interface VoxelActionsBridge {
  triggerAttack?: () => McpActionResult;
  triggerPlace?: () => McpActionResult;
  triggerInteract?: () => McpActionResult;
  getPlayerState?: () => McpPlayerStateSnapshot | null;
  setIsJumping?: (v: boolean) => void;
  setIsZooming?: (v: boolean) => void;
  getBlockAt?: (x: number, y: number, z: number) => McpBlockInfo | null;
  breakBlock?: (target?: { x?: number; y?: number; z?: number }) => McpActionResult;
  placeBlockAt?: (opts: {
    x: number;
    y: number;
    z: number;
    blockId?: number;
    blockName?: string;
    allowReplaceFluid?: boolean;
  }) => McpActionResult;
  getBlockNeighbors?: (
    x: number,
    y: number,
    z: number,
    includeDiagonals?: boolean
  ) => {
    center: McpBlockInfo;
    neighbors: Array<{ offset: { dx: number; dy: number; dz: number }; relation: string; block: McpBlockInfo }>;
  } | null;
  interactAt?: (x: number, y: number, z: number, maxReach?: number) => McpActionResult;
  findNearbyBlocks?: (
    blockIds: BlockType[],
    radius?: number,
    maxCount?: number
  ) => Array<{ id: BlockType; name: string; position: { x: number; y: number; z: number }; distance: number; key: string }>;
  getReachablePositions?: (
    radius?: number,
    maxCount?: number
  ) => Array<{
    x: number;
    y: number;
    z: number;
    relation: string;
    canStand: boolean;
    canStepUp: boolean;
    dropDistance: number;
    hazard: boolean;
  }>;
  getNearbyEntities?: (opts?: { radius?: number; maxCount?: number }) => { radius: number; count: number; entities: McpEntityInfo[] } | null;
  observeEnvironment?: (opts?: { radius?: number; maxBlocks?: number; maxEntities?: number }) => McpEnvironmentObservation | null;
  getSurvivalStatus?: () => McpSurvivalStatus | null;
  hasNearbyBlock?: (blockType: BlockType, radius?: number) => boolean;
  getNearbyDrops?: (opts?: { radius?: number; maxCount?: number }) => Array<{ id: string; blockType: number; name: string; count: number; position: Vector3D; distance: number }>;
  pickupNearbyDrops?: (opts?: { radius?: number }) => { ok: boolean; pickedCount: number; items: Array<{ blockType: number; name: string; count: number }> };
  p2BreakBlockAt?: (opts: { x: number; y: number; z: number }) => McpActionResult;
  p2PlaceBlockAt?: (opts: {
    x: number;
    y: number;
    z: number;
    blockId?: number;
    blockName?: string;
    allowReplaceFluid?: boolean;
  }) => McpActionResult;
  p2InteractAt?: (opts: { x: number; y: number; z: number }) => McpActionResult;
  p2AttackEntity?: (opts?: { entityId?: string }) => McpActionResult;
  p2LookAround?: (opts: { yawDeltaDeg?: number; pitchDeltaDeg?: number }) => {
    ok: boolean;
    target: 'player_2';
    before: { yawDeg: number; pitchDeg: number };
    after: { yawDeg: number; pitchDeg: number };
  };
  p2ResolveSpawnPosition?: () => SafeSpawnResolution;
}

interface VoxelWorldProps {
  currentBlock: BlockType;
  playerPos: Vector3D;
  onBlockChange: (pos: Vector3D) => void;
  moveVector: { x: number; y: number };
  lookOffsetRef: React.MutableRefObject<{ x: number, y: number }>;
  interactionMode: 'break' | 'place';
  isJumping: boolean;
  perspective?: 'first' | 'second' | 'third';
  fov?: number;
  isZooming?: boolean;
  ultraOptimization?: boolean;
  worldId?: string;
  initialEdits?: Record<string, number>;
  onBlockEdit?: (x: number, y: number, z: number, blockType: BlockType, oldBlockType?: BlockType, isSystemUpdate?: boolean, skipInventoryDrop?: boolean) => void;
  gameMode?: OfficialGameMode | string;
  worldType?: 'flat' | 'normal' | 'edge_farlands' | 'plano' | 'plano_infinito' | 'infdev' | 'infdev_mobile' | 'debug';
  seed?: number;
  difficulty?: WorldDifficulty;
  dayNightCycle?: boolean;
  boundaryRadius?: number;
  customModeRules?: CustomModeRules | null;
  minigameConfig?: MinigameConfig | null;
  hardcoreDead?: boolean;
  onHardcoreDeath?: () => void;
  addonEffects?: ActiveAddonEffects;
  chunkPreset?: ChunkPresetId;
  textureProfile?: TextureProfileId;
  onSelectBlock?: (block: BlockType) => void;
  onOpenCraftingTable?: () => void;
  onOpenFurnace?: (furnaceKey?: string) => void;
  onOpenCartographyTable?: () => void;
  onOpenChest?: (chestKey?: string) => void;
  onOpenVillagerTrade?: (villager: EntityData) => void;
  villagerTradeSync?: {
    id: string;
    tradeLevel: number;
    tradeXp: number;
    tradeOffers: EntityData['tradeOffers'];
  } | null;
  isHudAttackHeld?: boolean;
  onUseMap?: () => void;
  survivalInventory?: Record<number, number>;
  onUpdateSurvivalInventory?: React.Dispatch<React.SetStateAction<Record<number, number>>>;
  weather?: 'clear' | 'rain' | 'snow' | 'thunderstorm' | 'snow_rain';
  dimension?: 'overworld' | 'nether' | 'end';
  onPortalTeleport?: (targetDim?: 'nether' | 'end' | 'overworld', customPos?: Vector3D) => void;
  activePlayers?: ActivePlayerInfo[];
  autoJumpEnabled?: boolean;
  voxelActionsRef?: React.MutableRefObject<VoxelActionsBridge | null>;
  userRole?: string;
  biomeConfig?: { surface: number; underground: number; flora: number } | null;
  noiseConfig?: NoiseConfig;
  perfConfig?: PerformanceConfig;
  attackTrigger?: number;
  placeTrigger?: number;
  buildBrush?: 'single' | 'line3' | 'wall3x2';
  characterSkin?: CharacterSkinId;
  customSkin?: CustomCharacterConfig;
  playerPoseRef?: React.MutableRefObject<{ yaw: number; pitch: number }>;
  externalMoveVectorRef?: React.MutableRefObject<{ x: number; y: number }>;
  geminiAgentConfig?: GeminiAgentConfig;
  geminiAgentPosRef?: React.MutableRefObject<Vector3D>;
  geminiAgentBagRef?: React.MutableRefObject<Record<number, number>>;
  geminiAgentMemoryResetTrigger?: number;
  geminiAgentChatPrompt?: { id: number; text: string } | null;
  onGeminiAgentSpeak?: (msg: string) => void;
  onGeminiAgentTelemetry?: (telemetry: GeminiAgentTelemetry) => void;
  lang?: 'es' | 'en';
  initialBlockColors?: Record<string, string>;
  onBatchWorldEdit?: (payload: RealmBatchEditPayload) => void;
  realmEditorConfig?: RealmEditorConfig;
  realmActionRequest?: { seq: number; action: 'place_front' | 'paint_aimed' | 'undo' } | null;
  onRealmUndoChange?: (canUndo: boolean) => void;
  virtualRotationDeg?: 0 | 90 | -90;
  toolEnchantments?: Record<number, EnchantmentId[]>;
  equippedArmor?: EquippedArmorState;
  ownedHolidayItems?: string[];
  initialWorldDrops?: WorldDropData[];
  onWorldDropsChange?: (drops: WorldDropData[]) => void;
  onPickupWorldDrop?: (drop: WorldDropData) => void;
  onFindCandyCoins?: (amount: number, label: string) => void;
  onFrozenZombieDefeated?: () => void;
  onVisitFrozenBiome?: () => void;
  onAimedBlockChange?: (info: { blockType: BlockType; x: number; y: number; z: number } | null) => void;
  isSprinting?: boolean;
  isCrouching?: boolean;
  celebrateTrigger?: number;
  interactTrigger?: number;
  localAnimStateRef?: React.MutableRefObject<PlayerAnimSyncState>;
  isAppBackgrounded?: boolean;
  isMultiWindowActive?: boolean;
  isCompactPopupWindow?: boolean;
  ramTierGb?: number;
  onPerfTelemetry?: (telemetry: {
    fps: number;
    tier: 'high' | 'balanced' | 'low';
    activeChunks: number;
    cachedChunks: number;
    heapMb: number | null;
    thermalLevel?: 0 | 1 | 2 | 3;
    resolutionScale?: number;
    targetFps?: 30 | 45 | 60;
  }) => void;
  initialVillagerStates?: Record<string, VillagerPersistedState>;
  onVillagerStatesChange?: (states: Record<string, VillagerPersistedState>) => void;
  templateId?: string | null;
  biomeProfile?: string | null;
  christmasExpansion?: ChristmasExpansionState;
  activeChristmasActivity?: ActiveChristmasActivity | null;
  onCollectHiddenGift?: (gift: HiddenGiftNode) => void;
  onInteractChristmasNpc?: (npc: ChristmasNpcDef) => void;
  onDiscoverPolarZone?: (zoneId: PolarZoneId) => void;
  onActivityCheckpointHit?: (checkpointIndex: number) => void;
}

// Exact physical collision bounds aligned cleanly with each entity model so NO part of any mob penetrates blocks
export const getEntityCollisionBounds = (
  type: EntityType
): { halfW: number; halfFront: number; halfBack: number; height: number } => {
  switch (type) {
    case EntityType.CHICKEN:
      return { halfW: 0.25, halfFront: 0.35, halfBack: 0.28, height: 0.66 };
    case EntityType.FROG:
      return { halfW: 0.24, halfFront: 0.20, halfBack: 0.19, height: 0.34 };
    case EntityType.CAT:
      return { halfW: 0.24, halfFront: 0.38, halfBack: 0.56, height: 0.60 };
    case EntityType.WOLF:
      return { halfW: 0.26, halfFront: 0.56, halfBack: 0.54, height: 0.72 };
    case EntityType.PIG:
      return { halfW: 0.34, halfFront: 0.80, halfBack: 0.53, height: 0.84 };
    case EntityType.SHEEP:
      return { halfW: 0.36, halfFront: 0.75, halfBack: 0.56, height: 0.92 };
    case EntityType.VILLAGER:
      return { halfW: 0.34, halfFront: 0.34, halfBack: 0.24, height: 1.75 };
    case EntityType.ZOMBIE:
    case EntityType.FROZEN_ZOMBIE:
      return { halfW: 0.36, halfFront: 0.46, halfBack: 0.24, height: 1.62 };
    case EntityType.SKELETON:
    case EntityType.SNOW_SKELETON:
    case EntityType.SWAMP_SKELETON:
      return { halfW: 0.28, halfFront: 0.44, halfBack: 0.24, height: 1.66 };
    case EntityType.CREEPER:
      return { halfW: 0.28, halfFront: 0.26, halfBack: 0.24, height: 1.38 };
    case EntityType.ZOMBIFIED_PIGLIN:
      return { halfW: 0.35, halfFront: 0.52, halfBack: 0.24, height: 1.62 };
    case EntityType.HOGLIN:
      return { halfW: 0.48, halfFront: 1.15, halfBack: 0.66, height: 1.16 };
    case EntityType.IRON_GOLEM:
      return { halfW: 0.76, halfFront: 0.40, halfBack: 0.34, height: 2.44 };
    case EntityType.ENDERMAN:
      return { halfW: 0.28, halfFront: 0.28, halfBack: 0.24, height: 3.06 };
    default:
      return { halfW: 0.35, halfFront: 0.35, halfBack: 0.35, height: 1.8 };
  }
};

// Pre-allocated AABB box pool for zero-GC entity voxel collision sweeps
const ENTITY_BOX_POOL = Array.from({ length: 64 }, () => ({
  minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0
}));

// Universal hitbox dimensions kept strictly within each entity's physical bounds so hitboxes never clip through walls or floors
export const getEntityHitbox = (type: EntityType): { width: number; height: number; depth: number; centerY: number; centerZ: number } => {
  switch (type) {
    case EntityType.CHICKEN:
      return { width: 0.48, height: 0.64, depth: 0.60, centerY: 0.33, centerZ: 0.03 };
    case EntityType.FROG:
      return { width: 0.46, height: 0.32, depth: 0.38, centerY: 0.17, centerZ: 0.0 };
    case EntityType.CAT:
      return { width: 0.44, height: 0.58, depth: 0.88, centerY: 0.30, centerZ: -0.08 };
    case EntityType.WOLF:
      return { width: 0.48, height: 0.70, depth: 1.04, centerY: 0.36, centerZ: 0.01 };
    case EntityType.PIG:
      return { width: 0.66, height: 0.82, depth: 1.28, centerY: 0.42, centerZ: 0.13 };
    case EntityType.SHEEP:
      return { width: 0.70, height: 0.90, depth: 1.26, centerY: 0.46, centerZ: 0.10 };
    case EntityType.VILLAGER:
      return { width: 0.66, height: 1.72, depth: 0.56, centerY: 0.87, centerZ: 0.04 };
    case EntityType.ZOMBIE:
    case EntityType.FROZEN_ZOMBIE:
      return { width: 0.70, height: 1.60, depth: 0.68, centerY: 0.81, centerZ: 0.10 };
    case EntityType.SKELETON:
    case EntityType.SNOW_SKELETON:
    case EntityType.SWAMP_SKELETON:
      return { width: 0.54, height: 1.64, depth: 0.66, centerY: 0.83, centerZ: 0.09 };
    case EntityType.CREEPER:
      return { width: 0.54, height: 1.36, depth: 0.48, centerY: 0.69, centerZ: 0.0 };
    case EntityType.ZOMBIFIED_PIGLIN:
      return { width: 0.68, height: 1.60, depth: 0.74, centerY: 0.81, centerZ: 0.12 };
    case EntityType.HOGLIN:
      return { width: 0.94, height: 1.14, depth: 1.76, centerY: 0.58, centerZ: 0.24 };
    case EntityType.IRON_GOLEM:
      return { width: 1.48, height: 2.40, depth: 0.72, centerY: 1.21, centerZ: 0.03 };
    case EntityType.ENDERMAN:
      return { width: 0.54, height: 3.04, depth: 0.50, centerY: 1.53, centerZ: 0.0 };
    default:
      return { width: 0.68, height: 1.76, depth: 0.68, centerY: 0.89, centerZ: 0.0 };
  }
};

export const getMaxEntityHealth = (type: EntityType): number => {
  switch (type) {
    case EntityType.CHICKEN:
      return 6;
    case EntityType.FROG:
      return 8;
    case EntityType.PIG:
    case EntityType.SHEEP:
      return 10;
    case EntityType.CAT:
      return 12;
    case EntityType.WOLF:
      return 16;
    case EntityType.FROZEN_ZOMBIE:
      return 24;
    case EntityType.VILLAGER:
      return 26;
    case EntityType.IRON_GOLEM:
      return 80;
    case EntityType.HOGLIN:
      return 36;
    case EntityType.ENDERMAN:
      return 40;
    default:
      return 20;
  }
};

export const getArmorDefensePoints = (armor?: EquippedArmorState): number => {
  if (!armor) return 0;
  let pts = 0;
  if (armor.helmet === BlockType.FROST_HELMET || armor.helmet === BlockType.CANDY_HELMET) pts += 3;
  if (armor.chestplate === BlockType.FROST_CHESTPLATE) pts += 6;
  else if (armor.chestplate === BlockType.CANDY_CHESTPLATE) pts += 7;
  if (armor.leggings === BlockType.FROST_LEGGINGS || armor.leggings === BlockType.CANDY_LEGGINGS) pts += 5;
  if (armor.boots === BlockType.FROST_BOOTS || armor.boots === BlockType.CANDY_BOOTS) pts += 3;
  else if (armor.boots === BlockType.ICE_SKATES) pts += 1;
  return pts;
};

export const applyArmorMitigation = (rawDamage: number, armor?: EquippedArmorState): number => {
  const pts = getArmorDefensePoints(armor);
  if (pts <= 0) return rawDamage;
  const reduction = Math.min(0.72, pts * 0.036);
  return Math.max(1, Math.round(rawDamage * (1 - reduction)));
};

// Global registry mapping entity ID to its handleHit callback for melee assist
const globalEntityHitHandlers = new Map<string, (opts?: HitEntityOptions) => void>();
// Lightweight live entity telemetry registry for MCP entity inspection (zero per-frame allocations)
const globalEntityMeta = new Map<string, {
  getHealth: () => number;
  maxHealth: number;
  getBehavior: () => string;
}>();
// Global registry tracking bed occupancy (`${x},${y},${z}` -> villagerId) & villager wake callbacks
const globalBedClaims = new Map<string, string>();
const globalVillagerWakeCallbacks = new Map<string, () => void>();

// Animal: Componente controlador de todo tipo de entidades (Pasivas y Hostiles), optimizado al maximo
const Animal = React.memo<{ 
  data: EntityData; 
  checkSolid: (x: number, y: number, z: number) => boolean;
  playerPosRef: React.MutableRefObject<Vector3D>;
  removeEntity: (id: string) => void;
  spawnArrow?: (pos: { x: number, y: number, z: number }, dir: THREE.Vector3) => void;
  chunksRef: React.MutableRefObject<Record<string, Uint8Array>>;
  setChunks: React.Dispatch<React.SetStateAction<Record<string, Uint8Array>>>;
  editsRef: React.MutableRefObject<Record<string, number>>;
  particlesRef: React.MutableRefObject<any[]>;
  gameTimeRef: React.MutableRefObject<number>;
  currentBlockRef: React.MutableRefObject<BlockType>;
  perfConfig?: PerformanceConfig;
  onBlockEditRef?: React.MutableRefObject<any>;
  entitiesRef?: React.MutableRefObject<any>;
  weatherRef?: React.MutableRefObject<'clear' | 'rain' | 'snow' | 'thunderstorm' | 'snow_rain'>;
  companionCombatRef?: React.MutableRefObject<AutonomousAgentCombatState>;
  onUpdateSurvivalInventoryRef?: React.MutableRefObject<React.Dispatch<React.SetStateAction<Record<number, number>>> | undefined>;
  onNotify?: (msg: string) => void;
  openDoorsRef?: React.MutableRefObject<Record<string, boolean>>;
  setOpenDoors?: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onSpawnWorldDropsRef?: React.MutableRefObject<((items: Array<{ type: BlockType; count: number }>, origin: Vector3D) => void) | null>;
  equippedArmorRef?: React.MutableRefObject<EquippedArmorState | undefined>;
  onFrozenZombieDefeatedRef?: React.MutableRefObject<(() => void) | undefined>;
  interactionModeRef?: React.MutableRefObject<'break' | 'place'>;
  onInteractVillagerRef?: React.MutableRefObject<((villager: EntityData) => void) | undefined>;
}>(({ data, checkSolid, playerPosRef, removeEntity, spawnArrow, chunksRef, setChunks, editsRef, particlesRef, gameTimeRef, currentBlockRef, perfConfig, onBlockEditRef, entitiesRef, weatherRef, companionCombatRef, onUpdateSurvivalInventoryRef, onNotify, openDoorsRef, setOpenDoors, onSpawnWorldDropsRef, equippedArmorRef, onFrozenZombieDefeatedRef, interactionModeRef, onInteractVillagerRef }) => {
  const meshRef = useRef<THREE.Group>(null);
  const velocityY = useRef(0);
  const knockbackRef = useRef({ x: 0, y: 0, z: 0 });
  
  // Game limits & configurations
  const [flashRed, setFlashRed] = useState(false);
  const [fusePulse, setFusePulse] = useState(false);
  const [isBurning, setIsBurning] = useState(false);
  const [isVillagerSleeping, setIsVillagerSleeping] = useState(false);
  const isBurningRef = useRef(false);
  const isVillagerSleepingRef = useRef(false);
  const entityHealth = useRef(getMaxEntityHealth(data.type));

  // Timers and state refs
  const lastSoundPlayRef = useRef(0);
  const fuseTimerRef = useRef(0);
  const fuseActiveRef = useRef(false);
  const skCooldownRef = useRef(Math.random() * 2);
  const attackCooldownRef = useRef(0);
  const burnDamageTimerRef = useRef(0);
  const burnParticleTimerRef = useRef(0);
  const waterDamageTimerRef = useRef(0);
  const waterParticleTimerRef = useRef(0);
  const endermanFleeCdRef = useRef(0);
  const accumDeltaRef = useRef(0);
  const aiFrameSkipRef = useRef(Math.floor(Math.random() * 3));
  const shelteredCacheRef = useRef<{ ts: number; val: boolean }>({ ts: -1, val: false });
  const golemScanCacheRef = useRef<{ ts: number; targetId: string | null }>({ ts: -1, targetId: null });
  const wanderModeRef = useRef<'idle' | 'walk' | 'graze'>(Math.random() < 0.6 ? 'walk' : 'idle');
  const wanderTimerRef = useRef(1.2 + Math.random() * 2.5);
  const panicTimerRef = useRef(0);
  const panicDirRef = useRef(data.rot);
  const bounds = useMemo(() => getEntityCollisionBounds(data.type), [data.type]);
  const hitbox = useMemo(() => getEntityHitbox(data.type), [data.type]);

  // Villager sleeping & door navigation refs
  const villagerBodyRef = useRef<THREE.Group>(null);
  const claimedBedRef = useRef<{
    hx: number;
    hy: number;
    hz: number;
    fx: number;
    fz: number;
    isPair: boolean;
    rotY: number;
    midX: number;
    midZ: number;
    headKey: string;
    footKey: string;
  } | null>(null);
  const bedSearchCdRef = useRef(Math.random() * 0.8);
  const sleepParticleCdRef = useRef(0.4 + Math.random() * 0.6);
  const bedBlockedTimerRef = useRef(0);
  const doorWaypointRef = useRef<{ x: number; z: number } | null>(null);
  const villagerBlockedTimerRef = useRef(0);
  const villagerWallSlideSignRef = useRef<1 | -1>(Math.random() < 0.5 ? 1 : -1);
  const villagerSocialScanRef = useRef<{ ts: number; peers: Array<{ id: string; pos: Vector3D }> }>({ ts: -1, peers: [] });
  const villagerAnchorsRef = useRef<VillagerAnchorBundle | null>(null);
  const villagerNavEnvRef = useRef<VillagerNavigationEnv>({
    getBlockAt: () => BlockType.AIR,
    isSolid: () => false,
  });
  const villagerClaimedBedPosRef = useRef<Vector3D>({ x: 0, y: 0, z: 0 });

  // Procedural 60fps limb/head/tail animation refs (zero React re-renders)
  const headGroupRef = useRef<THREE.Group>(null);
  const limbFLRef = useRef<THREE.Group>(null);
  const limbFRRef = useRef<THREE.Group>(null);
  const limbBLRef = useRef<THREE.Group>(null);
  const limbBRRef = useRef<THREE.Group>(null);
  const armLRef = useRef<THREE.Group>(null);
  const armRRef = useRef<THREE.Group>(null);
  const tailRef = useRef<THREE.Group>(null);
  const animPhaseRef = useRef(Math.random() * Math.PI * 2);
  const animAmpRef = useRef(0);
  
  const checkSolidRef = useRef(checkSolid);
  checkSolidRef.current = checkSolid;

  const releaseClaimedBed = useCallback(() => {
    const bed = claimedBedRef.current;
    if (bed) {
      if (globalBedClaims.get(bed.headKey) === data.id) globalBedClaims.delete(bed.headKey);
      if (bed.footKey && globalBedClaims.get(bed.footKey) === data.id) globalBedClaims.delete(bed.footKey);
      claimedBedRef.current = null;
    }
    doorWaypointRef.current = null;
    bedBlockedTimerRef.current = 0;
  }, [data.id]);

  const wakeVillager = useCallback((resetY = true) => {
    const wasSleeping = isVillagerSleepingRef.current;
    if (wasSleeping) {
      isVillagerSleepingRef.current = false;
      setIsVillagerSleeping(false);
      if (resetY && claimedBedRef.current) {
        data.pos.y = Math.floor(claimedBedRef.current.hy) + 0.5;
      }
      if (villagerBodyRef.current) {
        villagerBodyRef.current.rotation.set(0, 0, 0);
        villagerBodyRef.current.position.set(0, 0, 0);
      }
    }
    releaseClaimedBed();
  }, [data.pos, releaseClaimedBed]);

  const dropMobLoot = (wasBurning: boolean) => {
    const gm = (gameState as any).gameMode;
    const isSurvival = gm === 'survival' || gm === 'supervivencia';
    if (!isSurvival) return;

    const drops: Array<{ type: BlockType; count: number }> = [];
    switch (data.type) {
      case EntityType.PIG:
        drops.push({ type: wasBurning ? BlockType.COOKED_PORK : BlockType.RAW_PORK, count: 1 + (Math.random() < 0.6 ? 1 : 0) });
        break;
      case EntityType.SHEEP:
        drops.push({ type: BlockType.WOOL, count: 1 });
        drops.push({ type: wasBurning ? BlockType.COOKED_MUTTON : BlockType.RAW_MUTTON, count: 1 + (Math.random() < 0.5 ? 1 : 0) });
        break;
      case EntityType.CHICKEN:
        drops.push({ type: wasBurning ? BlockType.COOKED_CHICKEN : BlockType.RAW_CHICKEN, count: 1 });
        if (Math.random() < 0.35) drops.push({ type: BlockType.CHICKEN_EGG, count: 1 });
        break;
      case EntityType.HOGLIN:
        drops.push({ type: wasBurning ? BlockType.COOKED_PORK : BlockType.RAW_PORK, count: 2 });
        break;
      case EntityType.ZOMBIE:
        drops.push({ type: BlockType.ROTTEN_FLESH, count: 1 + (Math.random() < 0.45 ? 1 : 0) });
        if (Math.random() < 0.14) drops.push({ type: BlockType.IRON_INGOT, count: 1 });
        break;
      case EntityType.FROZEN_ZOMBIE:
        drops.push({ type: BlockType.FROST_SHARD, count: 1 + (Math.random() < 0.55 ? 1 : 0) });
        drops.push({ type: BlockType.ROTTEN_FLESH, count: 1 });
        if (Math.random() < 0.18) drops.push({ type: BlockType.ICE_SKATES, count: 1 });
        if (
          isSurvival &&
          activeWorldType !== 'debug' &&
          activeDimension === 'overworld' &&
          normalizeGameMode(activeGameMode) !== 'minigames' &&
          isChristmasEventActive() &&
          Math.random() < 0.22
        ) {
          drops.push({ type: BlockType.XMAS_GIFT_BOX, count: 1 });
        }
        break;
      case EntityType.SKELETON:
      case EntityType.SNOW_SKELETON:
      case EntityType.SWAMP_SKELETON:
        drops.push({ type: BlockType.STICK, count: 1 + (Math.random() < 0.5 ? 1 : 0) });
        if (Math.random() < 0.4) drops.push({ type: BlockType.COAL, count: 1 });
        break;
      case EntityType.CREEPER:
        drops.push({ type: BlockType.SULFUR, count: 1 + (Math.random() < 0.5 ? 1 : 0) });
        break;
      case EntityType.IRON_GOLEM:
        drops.push({ type: BlockType.IRON_INGOT, count: 2 + (Math.random() < 0.6 ? 1 : 0) });
        break;
      case EntityType.ZOMBIFIED_PIGLIN:
        drops.push({ type: BlockType.ROTTEN_FLESH, count: 1 });
        if (Math.random() < 0.5) drops.push({ type: BlockType.GOLD_INGOT, count: 1 });
        break;
      case EntityType.ENDERMAN:
        drops.push({ type: BlockType.ENDER_PEARL, count: 1 + (Math.random() < 0.5 ? 1 : 0) });
        break;
      default:
        break;
    }

    if (drops.length === 0) return;
    if (onSpawnWorldDropsRef?.current) {
      onSpawnWorldDropsRef.current(drops, { x: data.pos.x, y: data.pos.y + 0.5, z: data.pos.z });
    } else if (onUpdateSurvivalInventoryRef?.current) {
      onUpdateSurvivalInventoryRef.current((prev: Record<number, number>) => {
        const next = { ...prev };
        for (const d of drops) {
          next[d.type] = (next[d.type] || 0) + d.count;
        }
        return next;
      });
    }
    if (onNotify) {
      const label = drops.map((d) => `${d.count}x ${BLOCK_NAMES[d.type] || 'Objeto'}`).join(' · ');
      onNotify(`❄️ Botín soltado: ${label}`);
    }
  };

  // Hurt handler when player or companion hits the entity
  const handleHit = (opts?: HitEntityOptions) => {
    if (entityHealth.current <= 0) return;

    // Red flash highlight
    setFlashRed(true);
    setTimeout(() => setFlashRed(false), 200);

    // Play spatial creature hurt sound
    playCreatureSound(data.type, 'hurt', data.pos);

    // Neutral mobs retaliate when struck by non-creative players or AI companion
    const gm = normalizeGameMode((gameState as any).gameMode);
    const isPlayerImmune = gm === 'creative' || gm === 'spectator' || Boolean(activeCustomModeRules?.invulnerable);
    if ((opts?.isCompanion || !isPlayerImmune) && (data.type === EntityType.ZOMBIFIED_PIGLIN || data.type === EntityType.ENDERMAN)) {
      (data as any).isAngry = true;
    }

    // Damage calculation based on explicit attacker damage or player's held tool tier
    let damage = 4;
    if (typeof opts?.damage === 'number') {
      damage = opts.damage;
    } else {
      const held = currentBlockRef.current;
      switch (held) {
        case BlockType.DIAMOND_SWORD: damage = 20; break;
        case BlockType.SWORD: damage = 15; break; // Espada de Hierro
        case BlockType.GOLD_SWORD: damage = 14; break;
        case BlockType.STONE_SWORD: damage = 11; break;
        case BlockType.WOOD_SWORD: damage = 8; break;
        case BlockType.DIAMOND_AXE: damage = 16; break;
        case BlockType.IRON_AXE: damage = 12; break;
        case BlockType.GOLD_AXE: damage = 11; break;
        case BlockType.STONE_AXE: damage = 9; break;
        case BlockType.AXE: damage = 7; break; // Hacha de Madera
        case BlockType.DIAMOND_PICKAXE: damage = 12; break;
        case BlockType.IRON_PICKAXE: damage = 10; break;
        case BlockType.GOLD_PICKAXE: damage = 9; break;
        case BlockType.PICKAXE: damage = 8; break; // Pico de Piedra
        case BlockType.WOOD_PICKAXE: damage = 6; break;
        case BlockType.DIAMOND_SHOVEL: damage = 10; break;
        case BlockType.IRON_SHOVEL: damage = 8; break;
        case BlockType.GOLD_SHOVEL: damage = 7; break;
        case BlockType.SHOVEL: damage = 6; break; // Pala de Piedra
        case BlockType.WOOD_SHOVEL: damage = 5; break;
        default: damage = 4;
      }
    }
    
    entityHealth.current -= damage;

    // Passive animals flee in panic away from the attacker when struck
    if (data.type === EntityType.VILLAGER) {
      wakeVillager(true);
    }
    const isPassiveAnimal =
      data.type === EntityType.PIG ||
      data.type === EntityType.SHEEP ||
      data.type === EntityType.CHICKEN ||
      data.type === EntityType.CAT ||
      data.type === EntityType.FROG ||
      data.type === EntityType.VILLAGER;
    const originPos = opts?.attackerPos || playerPosRef.current;
    if (originPos) {
      const dx = data.pos.x - originPos.x;
      const dz = data.pos.z - originPos.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (isPassiveAnimal && len > 0.01) {
        panicTimerRef.current = 3.6;
        panicDirRef.current = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.45;
      }
      if (len > 0.01) {
        const kbFactor = data.type === EntityType.IRON_GOLEM ? 0.35 : 1.0;
        knockbackRef.current.x = (dx / len) * 7.5 * kbFactor;
        knockbackRef.current.z = (dz / len) * 7.5 * kbFactor;
        knockbackRef.current.y = 3.8 * kbFactor; // pop outwards
      }
    }

    // Death hook
    if (entityHealth.current <= 0) {
      dropMobLoot(isBurningRef.current);
      if (data.type === EntityType.FROZEN_ZOMBIE) {
        onFrozenZombieDefeatedRef?.current?.();
      }
      // Spawn standard smoke clouds at death spot
      const deathSmoke = [];
      const baseId = Date.now() + Math.random();
      for (let i = 0; i < 12; i++) {
        deathSmoke.push({
          id: baseId + i,
          x: data.pos.x + (Math.random() - 0.5) * 0.5,
          y: data.pos.y + 0.4 + (Math.random() - 0.5) * 0.5,
          z: data.pos.z + (Math.random() - 0.5) * 0.5,
          vx: (Math.random() - 0.5) * 1.5,
          vy: Math.random() * 1.5 + 0.5,
          vz: (Math.random() - 0.5) * 1.5,
          color: '#ffffff',
          size: 0.15 + Math.random() * 0.12,
          life: 0.6
        });
      }

      if (data.type === EntityType.ENDERMAN) {
        for (let i = 0; i < 16; i++) {
          deathSmoke.push({
            id: baseId + 100 + i,
            x: data.pos.x + (Math.random() - 0.5) * 0.6,
            y: data.pos.y + 0.8 + (Math.random() - 0.5) * 0.6,
            z: data.pos.z + (Math.random() - 0.5) * 0.6,
            vx: (Math.random() - 0.5) * 1.8,
            vy: Math.random() * 1.8 + 0.4,
            vz: (Math.random() - 0.5) * 1.8,
            color: '#a855f7',
            size: 0.18 + Math.random() * 0.08,
            life: 0.75
          });
        }
      }

      particlesRef.current.push(...deathSmoke);

      // Remove from map
      if (data.type === EntityType.VILLAGER) {
        releaseClaimedBed();
      }
      removeEntity(data.id);
    }
  };

  // Register in global hit handlers, live entity metadata & villager wake callbacks
  useEffect(() => {
    globalEntityHitHandlers.set(data.id, handleHit);
    globalEntityMeta.set(data.id, {
      getHealth: () => entityHealth.current,
      maxHealth: getMaxEntityHealth(data.type),
      getBehavior: () => {
        if (fuseActiveRef.current) return 'primed_explode';
        if (isVillagerSleepingRef.current) return 'sleeping';
        if (panicTimerRef.current > 0) return 'fleeing';
        return wanderModeRef.current;
      },
    });
    if (data.type === EntityType.VILLAGER) {
      globalVillagerWakeCallbacks.set(data.id, () => wakeVillager(true));
    }
    return () => {
      globalEntityHitHandlers.delete(data.id);
      globalEntityMeta.delete(data.id);
      if (data.type === EntityType.VILLAGER) {
        globalVillagerWakeCallbacks.delete(data.id);
        releaseClaimedBed();
      }
    };
  }, [data.id, data.type, wakeVillager, releaseClaimedBed]);

  // Creeper TNT blast logic
  const explodeCreeper = () => {
    playExplosionSound(data.pos);
    
    const ex = data.pos.x;
    const ey = data.pos.y;
    const ez = data.pos.z;

    // 1. Break blocks in a spherical 2.8 radius column smoothly
    const r = 3;
    const affectedCoords: { wx: number, wy: number, wz: number }[] = [];

    for (let x = -r; x <= r; x++) {
      for (let y = -r; y <= r; y++) {
        for (let z = -r; z <= r; z++) {
          if (x*x + y*y + z*z <= r*r) {
            const wx = Math.round(ex + x);
            const wy = Math.round(ey + y);
            const wz = Math.round(ez + z);

            const cx = Math.floor(wx / CHUNK_SIZE);
            const cz = Math.floor(wz / CHUNK_SIZE);
            const k = `${cx},${cz}`;

            if (chunksRef.current[k]) {
              const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              if (wy >= 0 && wy < WORLD_HEIGHT) {
                const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
                const block = chunksRef.current[k][idx];

                if (block !== BlockType.AIR && block !== BlockType.BEDROCK) {
                  affectedCoords.push({ wx, wy, wz });
                }
              }
            }
          }
        }
      }
    }

    if (affectedCoords.length > 0) {
      const currentChunks = chunksRef.current;
      const mutated: Record<string, Uint8Array> = {};
      affectedCoords.forEach(({ wx, wy, wz }) => {
        const cx = Math.floor(wx / CHUNK_SIZE);
        const cz = Math.floor(wz / CHUNK_SIZE);
        const k = `${cx},${cz}`;
        const base = mutated[k] || currentChunks[k];
        if (base) {
          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
          const oldBlock = base[idx];
          if (!mutated[k]) {
            mutated[k] = new Uint8Array(base);
          }
          mutated[k][idx] = BlockType.AIR;

          if (editsRef.current) {
            editsRef.current[`${wx},${wy},${wz}`] = BlockType.AIR;
          }
          if (onBlockEditRef?.current && oldBlock !== BlockType.AIR) {
            onBlockEditRef.current(wx, wy, wz, BlockType.AIR, oldBlock, true);
          }
        }
      });

      const mutatedKeys = Object.keys(mutated);
      if (mutatedKeys.length > 0) {
        for (let i = 0; i < mutatedKeys.length; i++) {
          const mk = mutatedKeys[i];
          chunksRef.current[mk] = mutated[mk];
        }
        setChunks(prev => ({ ...prev, ...mutated }));
      }

      // Spawn extensive block debris particles
      const exParticles: any[] = [];
      const baseId = Date.now() + Math.random();
      affectedCoords.slice(0, 18).forEach((coord, i) => {
        exParticles.push({
          id: baseId + i,
          x: coord.wx,
          y: coord.wy,
          z: coord.wz,
          vx: (Math.random() - 0.5) * 4.2,
          vy: Math.random() * 3.5 + 1.5,
          vz: (Math.random() - 0.5) * 4.2,
          color: '#555555',
          size: 0.12 + Math.random() * 0.14,
          life: 0.9
        });
      });
      particlesRef.current.push(...exParticles);
    }

    // 2. Blow damage to player & AI companion
    const playerPos = playerPosRef.current;
    if (playerPos) {
      const dist = Math.sqrt(
        Math.pow(ex - playerPos.x, 2) +
        Math.pow(ey - playerPos.y, 2) +
        Math.pow(ez - playerPos.z, 2)
      );

      if (dist < 4.8) {
        const gm = normalizeGameMode((gameState as any).gameMode);
        const isPlayerImmune = gm === 'creative' || gm === 'spectator' || Boolean(activeCustomModeRules?.invulnerable) || activeWorldDifficulty === 'peaceful';
        if (!isPlayerImmune) {
          const diffMult = getDifficultyDamageMultiplier(activeWorldDifficulty, activeCustomModeRules);
          const rawDamage = Math.max(2, Math.round((4.8 - dist) * 3.2 * diffMult));
          const damage = applyArmorMitigation(rawDamage, equippedArmorRef?.current);
          gameState.setHealth(Math.max(0, gameState.health - damage));
          playHurtSound();
        }
      }
    }

    const compState = companionCombatRef?.current;
    if (compState && compState.alive) {
      const cDist = Math.sqrt(
        Math.pow(ex - compState.pos.x, 2) +
        Math.pow(ey - (compState.pos.y - 1.5), 2) +
        Math.pow(ez - compState.pos.z, 2)
      );
      if (cDist < 4.8) {
        const cDmg = Math.max(2, Math.round((4.8 - cDist) * 3.2));
        compState.damage(cDmg, ex, ez, 'Creeper');
      }
    }

    removeEntity(data.id);
  };

  // Skeleton archery bow fire
  const shootBow = (targetPos?: Vector3D, targetIsCompanion = false) => {
    if (!spawnArrow) return;
    const headPos = { x: data.pos.x, y: data.pos.y + 1.2, z: data.pos.z };
    playBowShootSound(headPos);
    const aimTarget = targetPos || playerPosRef.current;
    if (!aimTarget) return;

    // Standard normalized vectors pointing to target (reusing scratch vector)
    ANIMAL_BOW_DIR.set(
      aimTarget.x - headPos.x,
      aimTarget.y + (targetIsCompanion ? -0.1 : 0.35) - headPos.y,
      aimTarget.z - headPos.z
    ).normalize();

    spawnArrow(headPos, ANIMAL_BOW_DIR);
  };

  useFrame((state, delta) => {
    if (!meshRef.current) return;
    
    const pPos = playerPosRef.current;
    if (!pPos || !checkSolidRef.current) return;

    const rawDelta = Math.min(delta, 0.1);
    const gm = (gameState as any).gameMode;
    const isPlayerImmune = gm === 'creative' || gm === 'creativo' || gm === 'spectator' || gm === 'espectador';
    const compCombat = companionCombatRef?.current;
    const canTargetCompanion = Boolean(compCombat && compCombat.alive);
    const compPos = compCombat?.pos;

    // --- Entity Distance Culling & LOD Throttling ---
    const ddx = data.pos.x - pPos.x;
    const ddz = data.pos.z - pPos.z;
    const distSq = ddx * ddx + ddz * ddz;
    const cdx = canTargetCompanion && compPos ? data.pos.x - compPos.x : 9999;
    const cdz = canTargetCompanion && compPos ? data.pos.z - compPos.z : 9999;
    const compDistSq = cdx * cdx + cdz * cdz;
    const simBlocks = (perfConfig?.simulationDistance ?? 2) * CHUNK_SIZE;
    const compSimRadius = 24;
    const nearCompanionSim = canTargetCompanion && compDistSq <= compSimRadius * compSimRadius;
    const isHostileAny =
      data.type === EntityType.ZOMBIE ||
      data.type === EntityType.FROZEN_ZOMBIE ||
      data.type === EntityType.SKELETON ||
      data.type === EntityType.SNOW_SKELETON ||
      data.type === EntityType.SWAMP_SKELETON ||
      data.type === EntityType.CREEPER ||
      data.type === EntityType.ENDERMAN ||
      data.type === EntityType.HOGLIN ||
      data.type === EntityType.ZOMBIFIED_PIGLIN;
    const burnsInSun =
      data.type === EntityType.ZOMBIE ||
      data.type === EntityType.SKELETON ||
      data.type === EntityType.SNOW_SKELETON ||
      data.type === EntityType.SWAMP_SKELETON;

    if (distSq > simBlocks * simBlocks && !nearCompanionSim) {
      meshRef.current.visible = false;
      // Auto despawn far away hostile mobs to save performance (unless near companion)
      const despawnLim = simBlocks + 32;
      if (isHostileAny && distSq > despawnLim * despawnLim && (!canTargetCompanion || compDistSq > despawnLim * despawnLim)) {
        removeEntity(data.id);
      }
      return;
    }
    meshRef.current.visible = true;

    // Distant mobs (>12 blocks) simulate every 3rd frame; very distant (>18 blocks) every 4th frame
    accumDeltaRef.current += rawDelta;
    const minEntDistSq = Math.min(distSq, compDistSq);
    if (minEntDistSq > 144 && data.type !== EntityType.ARROW) {
      const skipMod = minEntDistSq > 324 ? 4 : 3;
      aiFrameSkipRef.current = (aiFrameSkipRef.current + 1) % skipMod;
      if (aiFrameSkipRef.current !== 0) return;
    }
    const minDelta = Math.min(accumDeltaRef.current, 0.14);
    accumDeltaRef.current = 0;

    const dist = Math.sqrt(distSq);
    const compDist = canTargetCompanion ? Math.sqrt(compDistSq) : Infinity;

    // Pick closest valid combat target (non-immune player or living AI companion)
    let combatTargetPos: Vector3D | null = null;
    let combatTargetDist = Infinity;
    let combatTargetingCompanion = false;
    if (!isPlayerImmune && canTargetCompanion && compPos) {
      if (compDist < dist) {
        combatTargetPos = compPos;
        combatTargetDist = compDist;
        combatTargetingCompanion = true;
      } else {
        combatTargetPos = pPos;
        combatTargetDist = dist;
      }
    } else if (!isPlayerImmune) {
      combatTargetPos = pPos;
      combatTargetDist = dist;
    } else if (canTargetCompanion && compPos) {
      combatTargetPos = compPos;
      combatTargetDist = compDist;
      combatTargetingCompanion = true;
    }

    const getBlockAtWorld = (bx: number, by: number, bz: number): BlockType => {
      if (!chunksRef?.current || by < 0 || by >= WORLD_HEIGHT) return BlockType.AIR;
      const chunk = chunksRef.current[`${Math.floor(bx / CHUNK_SIZE)},${Math.floor(bz / CHUNK_SIZE)}`];
      if (!chunk) return BlockType.AIR;
      const lx = ((bx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((bz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      return chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (by * CHUNK_SIZE) + lz] as BlockType;
    };

    const isShelteredFromSky = (bx: number, posY: number, bz: number): boolean => {
      const nowPerf = performance.now();
      if (nowPerf - shelteredCacheRef.current.ts < 350) {
        return shelteredCacheRef.current.val;
      }
      const startY = Math.max(0, Math.round(posY + 1.2));
      const endY = Math.min(WORLD_HEIGHT - 1, Math.round(posY + 18));
      let sheltered = false;
      for (let y = startY; y <= endY; y++) {
        if (checkSolidRef.current(bx, y, bz)) {
          sheltered = true;
          break;
        }
      }
      shelteredCacheRef.current.ts = nowPerf;
      shelteredCacheRef.current.val = sheltered;
      return sheltered;
    };

    const curWeather = weatherRef?.current || 'clear';
    const isRainingNow = curWeather === 'rain' || curWeather === 'thunderstorm' || curWeather === 'snow_rain';
    const curBx = Math.round(data.pos.x);
    const curBz = Math.round(data.pos.z);
    const inWaterRightNow =
      getBlockAtWorld(curBx, Math.round(data.pos.y + 0.15), curBz) === BlockType.WATER ||
      getBlockAtWorld(curBx, Math.round(data.pos.y + 0.85), curBz) === BlockType.WATER;

    const isDay = Math.sin(gameTimeRef.current) > 0;
    const shouldBurnInSun =
      burnsInSun &&
      isDay &&
      !inWaterRightNow &&
      !isRainingNow &&
      !isShelteredFromSky(curBx, data.pos.y, curBz);

    if (shouldBurnInSun) {
      if (!isBurningRef.current) {
        isBurningRef.current = true;
        setIsBurning(true);
      }

      burnParticleTimerRef.current += minDelta;
      if (burnParticleTimerRef.current >= 0.16) {
        burnParticleTimerRef.current = 0;
        const baseId = Date.now() + Math.random();
        particlesRef.current.push(
          {
            id: baseId,
            x: data.pos.x + (Math.random() - 0.5) * 0.45,
            y: data.pos.y + 0.4 + Math.random() * 1.1,
            z: data.pos.z + (Math.random() - 0.5) * 0.45,
            vx: (Math.random() - 0.5) * 0.35,
            vy: 1.4 + Math.random() * 0.9,
            vz: (Math.random() - 0.5) * 0.35,
            color: Math.random() < 0.5 ? '#ff6d00' : '#ffab00',
            size: 0.12 + Math.random() * 0.08,
            life: 0.55
          },
          {
            id: baseId + 0.1,
            x: data.pos.x + (Math.random() - 0.5) * 0.4,
            y: data.pos.y + 1.1 + Math.random() * 0.5,
            z: data.pos.z + (Math.random() - 0.5) * 0.4,
            vx: (Math.random() - 0.5) * 0.25,
            vy: 1.7 + Math.random() * 0.7,
            vz: (Math.random() - 0.5) * 0.25,
            color: '#374151',
            size: 0.11,
            life: 0.65
          }
        );
      }

      burnDamageTimerRef.current += minDelta;
      if (burnDamageTimerRef.current >= 0.85) {
        burnDamageTimerRef.current = 0;
        entityHealth.current -= 4;
        setFlashRed(true);
        setTimeout(() => setFlashRed(false), 180);
        playHurtSound();
        if (entityHealth.current <= 0) {
          dropMobLoot(true);
          const ashParticles: any[] = [];
          const baseId = Date.now() + Math.random();
          for (let i = 0; i < 12; i++) {
            ashParticles.push({
              id: baseId + i,
              x: data.pos.x + (Math.random() - 0.5) * 0.5,
              y: data.pos.y + 0.5 + Math.random() * 0.9,
              z: data.pos.z + (Math.random() - 0.5) * 0.5,
              vx: (Math.random() - 0.5) * 1.4,
              vy: Math.random() * 1.6 + 0.6,
              vz: (Math.random() - 0.5) * 1.4,
              color: i % 2 === 0 ? '#ff6d00' : '#e5e7eb',
              size: 0.14,
              life: 0.6
            });
          }
          particlesRef.current.push(...ashParticles);
          removeEntity(data.id);
          return;
        }
      }
    } else if (isBurningRef.current) {
      isBurningRef.current = false;
      setIsBurning(false);
    }

    // --- Arrow projectile engine ---
    if (data.type === EntityType.ARROW) {
      const vx = (data as any).vx || 0;
      const vy = (data as any).vy || 0;
      const vz = (data as any).vz || 0;

      // Realistic gravity
      const nextVy = vy - 9.8 * minDelta;
      (data as any).vy = nextVy;

      const nextX = data.pos.x + vx * minDelta;
      const nextY = data.pos.y + nextVy * minDelta;
      const nextZ = data.pos.z + vz * minDelta;

      // Collision checks with blocks (only 1 check per tick)
      if (checkSolidRef.current(Math.round(nextX), Math.round(nextY), Math.round(nextZ))) {
        removeEntity(data.id);
        return;
      }

      // Check player hits (arrows pass harmlessly through Creative/Spectator players)
      if (!isPlayerImmune) {
        const d3d = Math.sqrt(
          Math.pow(nextX - pPos.x, 2) +
          Math.pow(nextY - pPos.y, 2) +
          Math.pow(nextZ - pPos.z, 2)
        );

        if (d3d < 1.25) {
          const dmg = applyArmorMitigation(2, equippedArmorRef?.current);
          gameState.setHealth(Math.max(0, gameState.health - dmg));
          playHurtSound();
          removeEntity(data.id);
          return;
        }
      }

      // Check AI companion hits
      if (canTargetCompanion && compPos && compCombat) {
        const cd3d = Math.sqrt(
          Math.pow(nextX - compPos.x, 2) +
          Math.pow(nextY - (compPos.y - 0.5), 2) +
          Math.pow(nextZ - compPos.z, 2)
        );
        if (cd3d < 1.15) {
          compCombat.damage(2, data.pos.x - vx, data.pos.z - vz, 'Esqueleto');
          removeEntity(data.id);
          return;
        }
      }

      // Projectile max life
      const remainingLife = ((data as any).life || 5.0) - minDelta;
      (data as any).life = remainingLife;
      if (remainingLife <= 0) {
        removeEntity(data.id);
        return;
      }

      data.pos.x = nextX;
      data.pos.y = nextY;
      data.pos.z = nextZ;

      meshRef.current.position.set(nextX, nextY, nextZ);

      // Point towards trajectory
      const spd = Math.sqrt(vx * vx + vz * vz);
      meshRef.current.rotation.y = Math.atan2(vx, vz);
      meshRef.current.rotation.x = -Math.atan2(nextVy, spd);
      return;
    }

    // --- Grounded & Gravity and Knockback physics for all mobs/animals ---
    if (knockbackRef.current.x !== 0 || knockbackRef.current.z !== 0 || knockbackRef.current.y !== 0) {
      knockbackRef.current.x *= 0.84;
      knockbackRef.current.z *= 0.84;
      knockbackRef.current.y -= 15.0 * minDelta;
      if (Math.abs(knockbackRef.current.x) < 0.1) knockbackRef.current.x = 0;
      if (Math.abs(knockbackRef.current.z) < 0.1) knockbackRef.current.z = 0;
      if (knockbackRef.current.y < -15.0) knockbackRef.current.y = -15.0;
    }

    // AI Chasing vs Natural Wandering / Grazing / Panic
    let speed =
      data.type === EntityType.PIG || data.type === EntityType.SHEEP || data.type === EntityType.VILLAGER || data.type === EntityType.CHICKEN
        ? 0.95
        : data.type === EntityType.CAT || data.type === EntityType.WOLF || data.type === EntityType.FROG
          ? 1.3
          : 1.15;
    let targetRot = data.rot;
    let isAggro = false;
    const isGrazingAnimal =
      data.type === EntityType.PIG || data.type === EntityType.SHEEP || data.type === EntityType.CHICKEN;

    if (panicTimerRef.current > 0) {
      panicTimerRef.current = Math.max(0, panicTimerRef.current - minDelta);
      isAggro = true;
      targetRot = panicDirRef.current + Math.sin(state.clock.elapsedTime * 5.2) * 0.25;
      speed = data.type === EntityType.CHICKEN ? 2.4 : 2.15;
      if (Math.abs(velocityY.current) < 0.05 && Math.random() < 0.04) {
        velocityY.current = 4.2;
      }
    }

    // --- Chicken egg laying logic ---
    if (data.type === EntityType.CHICKEN) {
      if (!(data as any).lastEgg) {
        (data as any).lastEgg = state.clock.elapsedTime + Math.random() * 15;
      }
      if (state.clock.elapsedTime - (data as any).lastEgg > 25) {
        (data as any).lastEgg = state.clock.elapsedTime;
        const wx = Math.round(data.pos.x);
        const wy = Math.round(data.pos.y - 0.5);
        const wz = Math.round(data.pos.z);
        const cx = Math.floor(wx / CHUNK_SIZE);
        const cz = Math.floor(wz / CHUNK_SIZE);
        const k = `${cx},${cz}`;
        if (chunksRef.current[k]) {
          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          if (wy >= 0 && wy < WORLD_HEIGHT) {
            const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
            if (chunksRef.current[k][idx] === BlockType.AIR) {
              const fresh = new Uint8Array(chunksRef.current[k]);
              fresh[idx] = BlockType.CHICKEN_EGG;
              chunksRef.current[k] = fresh;
              setChunks(prev => ({ ...prev, [k]: fresh }));
              if (editsRef.current) {
                editsRef.current[`${wx},${wy},${wz}`] = BlockType.CHICKEN_EGG;
              }
              if (onBlockEditRef?.current) {
                onBlockEditRef.current(wx, wy, wz, BlockType.CHICKEN_EGG, undefined, true);
              }
            }
          }
        }
      }
    }

    // --- Frog jumping logic ---
    if (data.type === EntityType.FROG) {
      if (Math.random() < 0.026 && Math.abs(velocityY.current) < 0.05) {
        velocityY.current = 5.4;
        data.rot += (Math.random() - 0.5) * 1.4;
      }
    }

    // --- Wolf follow & loyal companion logic ---
    if (data.type === EntityType.WOLF) {
      if (dist < 11) {
        isAggro = true;
        targetRot = Math.atan2(pPos.x - data.pos.x, pPos.z - data.pos.z);
        speed = dist < 2.6 ? 0 : dist > 6 ? 1.85 : 1.35;
      }
    }

    // --- Cat playful orbit / idle near player ---
    if (data.type === EntityType.CAT && panicTimerRef.current <= 0 && dist < 8) {
      if (dist > 3.2) {
        isAggro = true;
        targetRot = Math.atan2(pPos.x - data.pos.x, pPos.z - data.pos.z);
        speed = 1.45;
      }
    }

    // --- Villager structured autonomous routines, obstacle-aware navigation & night sleeping ---
    let villagerNavigatingToBed = false;
    let villagerControlled = false;
    if (data.type === EntityType.VILLAGER) {
      const sunSin = Math.sin(gameTimeRef.current);
      const sunCos = Math.cos(gameTimeRef.current);
      villagerNavEnvRef.current.getBlockAt = getBlockAtWorld;
      villagerNavEnvRef.current.isSolid = checkSolidRef.current;

      if (!villagerAnchorsRef.current) {
        villagerAnchorsRef.current = resolveVillagerAnchors(data);
      }
      const anchors = villagerAnchorsRef.current;

      const isClaimedBedValid = (bed: NonNullable<typeof claimedBedRef.current>): boolean => {
        const hBlk = getBlockAtWorld(bed.hx, bed.hy, bed.hz);
        if (bed.isPair) {
          if (hBlk !== BlockType.BED_HEAD) return false;
          if (getBlockAtWorld(bed.fx, bed.hy, bed.fz) !== BlockType.BED) return false;
        } else if (hBlk !== BlockType.BED) {
          return false;
        }
        if (checkSolidRef.current(bed.hx, bed.hy + 1, bed.hz)) return false;
        return true;
      };

      const openNearbyDoors = (centerX: number, centerY: number, centerZ: number, radius = 1) => {
        if (!setOpenDoors || !openDoorsRef?.current) return;
        const cyRound = Math.round(centerY);
        const cxRound = Math.round(centerX);
        const czRound = Math.round(centerZ);
        let doorToOpenKey: string | null = null;
        for (let ox = -radius; ox <= radius && !doorToOpenKey; ox++) {
          for (let oz = -radius; oz <= radius && !doorToOpenKey; oz++) {
            for (let oy = 0; oy <= 1; oy++) {
              const bx = cxRound + ox;
              const by = cyRound + oy;
              const bz = czRound + oz;
              if (getBlockAtWorld(bx, by, bz) === BlockType.DOOR) {
                const baseY = getBlockAtWorld(bx, by - 1, bz) === BlockType.DOOR ? by - 1 : by;
                const dKey = `${bx},${baseY},${bz}`;
                if (!openDoorsRef.current[dKey]) {
                  doorToOpenKey = dKey;
                  break;
                }
              }
            }
          }
        }
        if (doorToOpenKey) {
          const openKey = doorToOpenKey;
          openDoorsRef.current[openKey] = true;
          setOpenDoors(prev => (prev[openKey] ? prev : { ...prev, [openKey]: true }));
        }
      };

      // Refresh nearby villager list for plaza socialization every ~0.65s without allocations
      const nowMs = performance.now();
      if (entitiesRef?.current && nowMs - villagerSocialScanRef.current.ts > 650) {
        villagerSocialScanRef.current.ts = nowMs;
        const peers = villagerSocialScanRef.current.peers;
        peers.length = 0;
        const loadedChunks = entitiesRef.current;
        for (const ck in loadedChunks) {
          const list = loadedChunks[ck];
          if (!Array.isArray(list)) continue;
          for (let idx = 0; idx < list.length; idx++) {
            const other = list[idx];
            if (other && other.type === EntityType.VILLAGER && other.id !== data.id) {
              peers.push({ id: other.id, pos: other.pos });
            }
          }
        }
      }

      if (isVillagerSleepingRef.current) {
        const bed = claimedBedRef.current;
        const shouldWake = sunSin > 0.04 || panicTimerRef.current > 0;
        if (!bed || shouldWake || !isClaimedBedValid(bed)) {
          wakeVillager(true);
          openNearbyDoors(data.pos.x, data.pos.y, data.pos.z, 2);
        } else {
          data.routine = 'sleeping';
          data.pos.x = bed.midX;
          data.pos.y = bed.hy + 0.0625;
          data.pos.z = bed.midZ;
          velocityY.current = 0;
          knockbackRef.current.x = 0;
          knockbackRef.current.y = 0;
          knockbackRef.current.z = 0;

          meshRef.current.position.set(bed.midX, bed.hy + 0.0625, bed.midZ);
          meshRef.current.rotation.set(0, bed.rotY, 0);
          meshRef.current.scale.set(1, 1, 1);

          if (villagerBodyRef.current) {
            const breathe = Math.sin(state.clock.elapsedTime * 2.1 + data.pos.x) * 0.015;
            villagerBodyRef.current.rotation.set(-Math.PI / 2, 0, 0);
            villagerBodyRef.current.position.set(0, 0.21 + breathe, bed.isPair ? 0.78 : 0.46);
            villagerBodyRef.current.scale.set(1, bed.isPair ? 1 : 0.72, 1);
          }

          sleepParticleCdRef.current -= minDelta;
          if (sleepParticleCdRef.current <= 0) {
            sleepParticleCdRef.current = 1.15 + Math.random() * 0.55;
            const headOff = bed.isPair ? 0.68 : 0.24;
            particlesRef.current.push({
              id: Date.now() + Math.random(),
              x: bed.midX - Math.sin(bed.rotY) * headOff + (Math.random() - 0.5) * 0.18,
              y: bed.hy + 0.52,
              z: bed.midZ - Math.cos(bed.rotY) * headOff + (Math.random() - 0.5) * 0.18,
              vx: (Math.random() - 0.5) * 0.12,
              vy: 0.45 + Math.random() * 0.22,
              vz: (Math.random() - 0.5) * 0.12,
              color: Math.random() < 0.5 ? '#93c5fd' : '#e0f2fe',
              size: 0.095,
              life: 0.9,
            });
          }
          return;
        }
      } else if (villagerBodyRef.current && (villagerBodyRef.current.rotation.x !== 0 || villagerBodyRef.current.position.y !== 0 || villagerBodyRef.current.scale.y !== 1)) {
        villagerBodyRef.current.rotation.set(0, 0, 0);
        villagerBodyRef.current.position.set(0, 0, 0);
        villagerBodyRef.current.scale.set(1, 1, 1);
      }

      const prelimWantsSleep = sunSin < -0.02 && panicTimerRef.current <= 0;
      if (prelimWantsSleep) {
        if (claimedBedRef.current && !isClaimedBedValid(claimedBedRef.current)) {
          releaseClaimedBed();
        }
        if (!claimedBedRef.current) {
          bedSearchCdRef.current -= minDelta;
          if (bedSearchCdRef.current <= 0) {
            bedSearchCdRef.current = 0.8 + Math.random() * 0.45;
            // Search around assigned homePos/bedPos first, or current pos
            const searchOriginX = Math.round(
              Math.hypot(anchors.bedPos.x - data.pos.x, anchors.bedPos.z - data.pos.z) <= 20
                ? anchors.bedPos.x
                : data.pos.x
            );
            const searchOriginZ = Math.round(
              Math.hypot(anchors.bedPos.x - data.pos.x, anchors.bedPos.z - data.pos.z) <= 20
                ? anchors.bedPos.z
                : data.pos.z
            );
            const vby = Math.round(data.pos.y);
            let bestScore = Infinity;
            let bestBed: NonNullable<typeof claimedBedRef.current> | null = null;
            const minScanY = Math.max(1, vby - 6);
            const maxScanY = Math.min(WORLD_HEIGHT - 2, vby + 6);

            for (let dx = -18; dx <= 18; dx++) {
              const bx = searchOriginX + dx;
              for (let dz = -18; dz <= 18; dz++) {
                const bz = searchOriginZ + dz;
                const hDistSq = dx * dx + dz * dz;
                if (hDistSq > 18 * 18) continue;
                for (let by = minScanY; by <= maxScanY; by++) {
                  const blk = getBlockAtWorld(bx, by, bz);
                  if (blk !== BlockType.BED_HEAD && blk !== BlockType.BED) continue;
                  if (checkSolidRef.current(bx, by + 1, bz)) continue;

                  if (blk === BlockType.BED_HEAD) {
                    let fx = bx;
                    let fz = bz + 1;
                    let rotY = 0;
                    if (getBlockAtWorld(bx, by, bz + 1) === BlockType.BED) {
                      fx = bx; fz = bz + 1; rotY = 0;
                    } else if (getBlockAtWorld(bx, by, bz - 1) === BlockType.BED) {
                      fx = bx; fz = bz - 1; rotY = Math.PI;
                    } else if (getBlockAtWorld(bx + 1, by, bz) === BlockType.BED) {
                      fx = bx + 1; fz = bz; rotY = Math.PI / 2;
                    } else if (getBlockAtWorld(bx - 1, by, bz) === BlockType.BED) {
                      fx = bx - 1; fz = bz; rotY = -Math.PI / 2;
                    } else {
                      continue;
                    }
                    const headKey = `${bx},${by},${bz}`;
                    const footKey = `${fx},${by},${fz}`;
                    const hClaim = globalBedClaims.get(headKey);
                    const fClaim = globalBedClaims.get(footKey);
                    if ((hClaim && hClaim !== data.id) || (fClaim && fClaim !== data.id)) continue;

                    const isHomeBed =
                      (anchors.bedKey && headKey === anchors.bedKey) ||
                      (Math.abs(bx - anchors.bedPos.x) <= 2.2 && Math.abs(bz - anchors.bedPos.z) <= 2.2);
                    const score = hDistSq + Math.abs(by - vby) * 6 - (isHomeBed ? 450 : 0);
                    if (score < bestScore) {
                      bestScore = score;
                      bestBed = {
                        hx: bx, hy: by, hz: bz,
                        fx, fz, isPair: true, rotY,
                        midX: (bx + fx) * 0.5,
                        midZ: (bz + fz) * 0.5,
                        headKey, footKey,
                      };
                    }
                  } else {
                    const hasHead =
                      getBlockAtWorld(bx, by, bz - 1) === BlockType.BED_HEAD ||
                      getBlockAtWorld(bx, by, bz + 1) === BlockType.BED_HEAD ||
                      getBlockAtWorld(bx - 1, by, bz) === BlockType.BED_HEAD ||
                      getBlockAtWorld(bx + 1, by, bz) === BlockType.BED_HEAD;
                    if (hasHead) continue;
                    const headKey = `${bx},${by},${bz}`;
                    const claim = globalBedClaims.get(headKey);
                    if (claim && claim !== data.id) continue;
                    const score = hDistSq + Math.abs(by - vby) * 6 + 4;
                    if (score < bestScore) {
                      bestScore = score;
                      bestBed = {
                        hx: bx, hy: by, hz: bz,
                        fx: bx, fz: bz, isPair: false, rotY: 0,
                        midX: bx, midZ: bz,
                        headKey, footKey: '',
                      };
                    }
                  }
                }
              }
            }

            if (bestBed) {
              globalBedClaims.set(bestBed.headKey, data.id);
              if (bestBed.footKey) globalBedClaims.set(bestBed.footKey, data.id);
              claimedBedRef.current = bestBed;
              doorWaypointRef.current = null;
              bedBlockedTimerRef.current = 0;
            }
          }
        }
      } else if (claimedBedRef.current) {
        releaseClaimedBed();
      }

      if (claimedBedRef.current && prelimWantsSleep) {
        const bed = claimedBedRef.current;
        const bdx = bed.midX - data.pos.x;
        const bdz = bed.midZ - data.pos.z;
        const bDist = Math.hypot(bdx, bdz);
        const vDiff = Math.abs(data.pos.y - bed.hy);
        if (bDist < 1.35 && vDiff < 1.5) {
          data.routine = 'sleeping';
          data.pos.x = bed.midX;
          data.pos.y = bed.hy + 0.0625;
          data.pos.z = bed.midZ;
          velocityY.current = 0;
          isVillagerSleepingRef.current = true;
          setIsVillagerSleeping(true);
          meshRef.current.position.set(bed.midX, bed.hy + 0.0625, bed.midZ);
          meshRef.current.rotation.set(0, bed.rotY, 0);
          return;
        }
        villagerClaimedBedPosRef.current.x = bed.midX;
        villagerClaimedBedPosRef.current.y = bed.hy;
        villagerClaimedBedPosRef.current.z = bed.midZ;
      }

      const decision = evaluateVillagerRoutineAndSteering(
        {
          pos: data.pos,
          rot: data.rot,
          sunSin,
          sunCos,
          panicTimer: panicTimerRef.current,
          panicDir: panicDirRef.current,
          anchors,
          hasClaimedBed: Boolean(claimedBedRef.current && prelimWantsSleep),
          claimedBedPos: claimedBedRef.current && prelimWantsSleep ? villagerClaimedBedPosRef.current : null,
          playerPos: pPos,
          playerDist: dist,
          otherVillagers: villagerSocialScanRef.current.peers,
          selfId: data.id,
          blockedTimer: villagerBlockedTimerRef.current,
          wallSlideSign: villagerWallSlideSignRef.current,
          elapsedSec: state.clock.elapsedTime,
        },
        villagerNavEnvRef.current
      );

      data.routine = decision.routine;

      if (decision.needsDoorOpenAroundTarget) {
        openNearbyDoors(data.pos.x, data.pos.y, data.pos.z, 1);
      }

      if (decision.wantsSleep && claimedBedRef.current) {
        villagerNavigatingToBed = true;
        if (doorWaypointRef.current) {
          const wDist = Math.hypot(doorWaypointRef.current.x - data.pos.x, doorWaypointRef.current.z - data.pos.z);
          const bedDist = Math.hypot(claimedBedRef.current.midX - data.pos.x, claimedBedRef.current.midZ - data.pos.z);
          if (wDist < 0.85 || bedDist < 2.2) {
            doorWaypointRef.current = null;
          } else if (decision.speed > 0) {
            targetRot = Math.atan2(doorWaypointRef.current.x - data.pos.x, doorWaypointRef.current.z - data.pos.z);
          }
        }
      }

      if (decision.routine !== 'wandering_village' || decision.isSteeredAwayFromHazard || decision.forceReturnToVillage) {
        villagerControlled = true;
        if (!(villagerNavigatingToBed && doorWaypointRef.current && decision.speed > 0)) {
          targetRot = decision.targetRot;
        }
        speed = decision.speed;
      } else {
        // Gentle village wander with hazard steering
        targetRot = decision.targetRot;
        speed = decision.speed;
      }
    }

    // --- Enderman teleport, water-fearing & attack logic (targets non-immune player or AI companion) ---
    let endermanWetPanic = false;
    if (data.type === EntityType.ENDERMAN) {
      endermanFleeCdRef.current = Math.max(0, endermanFleeCdRef.current - minDelta);

      const teleportEndermanToDryLand = (minRadius = 4, maxRadius = 11, preferSheltered = false, anchorPos?: Vector3D): boolean => {
        const targetOrigin = anchorPos || combatTargetPos || pPos;
        for (let attempt = 0; attempt < 18; attempt++) {
          const angle = Math.random() * Math.PI * 2;
          const rDist = minRadius + Math.random() * (maxRadius - minRadius);
          const originX = preferSheltered ? data.pos.x : targetOrigin.x;
          const originZ = preferSheltered ? data.pos.z : targetOrigin.z;
          const tx = Math.round(originX + Math.cos(angle) * rDist);
          const tz = Math.round(originZ + Math.sin(angle) * rDist);
          const tInfo = getWorldHeight(tx, tz);
          if (tInfo.h < 56) continue;
          const groundBlockY = Math.round(tInfo.h);
          const ty = tInfo.h + 0.5;
          if (ty <= 0 || ty + 3.2 >= WORLD_HEIGHT) continue;

          // Ensure dry solid ground, no water at or around feet, and full 3.2-block vertical clearance
          const groundBlk = getBlockAtWorld(tx, groundBlockY, tz);
          if (groundBlk === BlockType.WATER || groundBlk === BlockType.LAVA || groundBlk === BlockType.AIR) continue;
          const hasDryClearance =
            !checkSolidRef.current(tx, groundBlockY + 1, tz) &&
            !checkSolidRef.current(tx, groundBlockY + 2, tz) &&
            !checkSolidRef.current(tx, groundBlockY + 3, tz) &&
            !checkSolidRef.current(tx, groundBlockY + 4, tz) &&
            getBlockAtWorld(tx, groundBlockY + 1, tz) !== BlockType.WATER &&
            getBlockAtWorld(tx, groundBlockY + 2, tz) !== BlockType.WATER &&
            getBlockAtWorld(tx + 1, groundBlockY + 1, tz) !== BlockType.WATER &&
            getBlockAtWorld(tx - 1, groundBlockY + 1, tz) !== BlockType.WATER &&
            getBlockAtWorld(tx, groundBlockY + 1, tz + 1) !== BlockType.WATER &&
            getBlockAtWorld(tx, groundBlockY + 1, tz - 1) !== BlockType.WATER;

          if (!hasDryClearance) continue;
          if (preferSheltered && attempt < 10 && !isShelteredFromSky(tx, ty, tz)) continue;

          const tpParticles: any[] = [];
          const baseId = Date.now() + Math.random();
          for (let i = 0; i < 10; i++) {
            tpParticles.push(
              {
                id: baseId + i,
                x: data.pos.x + (Math.random() - 0.5),
                y: data.pos.y + 1.2 + (Math.random() - 0.5),
                z: data.pos.z + (Math.random() - 0.5),
                vx: (Math.random() - 0.5) * 1.5,
                vy: Math.random() * 1.5,
                vz: (Math.random() - 0.5) * 1.5,
                color: '#d500f9',
                size: 0.12,
                life: 0.55
              },
              {
                id: baseId + 100 + i,
                x: tx + (Math.random() - 0.5),
                y: ty + 1.2 + (Math.random() - 0.5),
                z: tz + (Math.random() - 0.5),
                vx: (Math.random() - 0.5) * 1.5,
                vy: Math.random() * 1.5,
                vz: (Math.random() - 0.5) * 1.5,
                color: '#d500f9',
                size: 0.12,
                life: 0.6
              }
            );
          }
          particlesRef.current.push(...tpParticles);
          data.pos.x = tx;
          data.pos.y = ty;
          data.pos.z = tz;
          velocityY.current = 0;
          return true;
        }
        return false;
      };

      const isTouchWater =
        inWaterRightNow ||
        getBlockAtWorld(curBx, Math.round(data.pos.y - 0.15), curBz) === BlockType.WATER ||
        getBlockAtWorld(curBx, Math.round(data.pos.y + 1.6), curBz) === BlockType.WATER;
      const isWetByRain = isRainingNow && !isShelteredFromSky(curBx, data.pos.y, curBz);

      if (isTouchWater || isWetByRain) {
        endermanWetPanic = true;
        (data as any).isAngry = false;
        isAggro = false;
        speed = 2.6;

        // Tremble & panic hop away from water
        if (velocityY.current <= 0.05) {
          velocityY.current = 4.6;
        }

        waterParticleTimerRef.current += minDelta;
        if (waterParticleTimerRef.current >= 0.14) {
          waterParticleTimerRef.current = 0;
          const pid = Date.now() + Math.random();
          particlesRef.current.push(
            {
              id: pid,
              x: data.pos.x + (Math.random() - 0.5) * 0.6,
              y: data.pos.y + 0.6 + Math.random() * 1.8,
              z: data.pos.z + (Math.random() - 0.5) * 0.6,
              vx: (Math.random() - 0.5) * 1.4,
              vy: 1.5 + Math.random(),
              vz: (Math.random() - 0.5) * 1.4,
              color: '#d500f9',
              size: 0.13,
              life: 0.5
            },
            {
              id: pid + 0.2,
              x: data.pos.x + (Math.random() - 0.5) * 0.5,
              y: data.pos.y + 0.2 + Math.random() * 0.5,
              z: data.pos.z + (Math.random() - 0.5) * 0.5,
              vx: (Math.random() - 0.5) * 1.2,
              vy: 1.0 + Math.random() * 0.6,
              vz: (Math.random() - 0.5) * 1.2,
              color: '#38bdf8',
              size: 0.11,
              life: 0.45
            }
          );
        }

        waterDamageTimerRef.current += minDelta;
        if (waterDamageTimerRef.current >= 0.55) {
          waterDamageTimerRef.current = 0;
          entityHealth.current -= 4;
          setFlashRed(true);
          setTimeout(() => setFlashRed(false), 180);
          playHurtSound();

          if (entityHealth.current <= 0) {
            removeEntity(data.id);
            return;
          }
          // Immediately teleport onto dry land (or under cover if raining)
          teleportEndermanToDryLand(4, 13, isWetByRain);
        }
      } else {
        if (!combatTargetPos) {
          (data as any).isAngry = false;
        } else {
          const isAngry = combatTargetDist < 11 && ((data as any).isAngry || Math.random() < 0.03);
          if (isAngry) {
            (data as any).isAngry = true;
            isAggro = true;
            targetRot = Math.atan2(combatTargetPos.x - data.pos.x, combatTargetPos.z - data.pos.z);
            speed = 2.05;

            if (!(data as any).lastTeleport) (data as any).lastTeleport = state.clock.elapsedTime;
            if (state.clock.elapsedTime - (data as any).lastTeleport > 5.5 && Math.random() < 0.28) {
              (data as any).lastTeleport = state.clock.elapsedTime;
              teleportEndermanToDryLand(4, 8.5, false, combatTargetPos);
            }
          }
        }

        // Proactive water aversion: scan ahead for lakes/rivers/water blocks and turn away BEFORE stepping in
        const scanYaw = isAggro ? targetRot : data.rot;
        const fwdX = Math.sin(scanYaw);
        const fwdZ = Math.cos(scanYaw);
        let seesWaterAhead = false;
        for (let step = 1; step <= 3; step++) {
          const sx = Math.round(data.pos.x + fwdX * step);
          const sz = Math.round(data.pos.z + fwdZ * step);
          const syFloor = Math.round(data.pos.y - 0.5);
          const syBody = Math.round(data.pos.y + 0.3);
          if (
            getBlockAtWorld(sx, syFloor, sz) === BlockType.WATER ||
            getBlockAtWorld(sx, syBody, sz) === BlockType.WATER
          ) {
            seesWaterAhead = true;
            break;
          }
        }

        if (seesWaterAhead) {
          if (isAggro && endermanFleeCdRef.current <= 0) {
            // Do not walk into water to reach target — freeze at shore or teleport onto dry ground
            speed = 0;
            endermanFleeCdRef.current = 1.6;
            teleportEndermanToDryLand(4, 9, false, combatTargetPos || undefined);
          } else {
            // Turn sharply away from the water while wandering
            data.rot += Math.PI * 0.85;
            targetRot = data.rot;
            speed = 0.2;
          }
        }
      }
    }

    // --- Zombified Piglin neutral/hostile logic (targets non-immune player or AI companion) ---
    if (data.type === EntityType.ZOMBIFIED_PIGLIN) {
      if (!combatTargetPos) {
        (data as any).isAngry = false;
      } else {
        const isAngry = (data as any).isAngry;
        if (isAngry && combatTargetDist < 16) {
          isAggro = true;
          targetRot = Math.atan2(combatTargetPos.x - data.pos.x, combatTargetPos.z - data.pos.z);
          speed = 1.85;
        }
      }
    }

    // --- Iron Golem defender logic ---
    if (data.type === EntityType.IRON_GOLEM && entitiesRef?.current) {
      const nowPerf = performance.now();
      let nearestHostile: EntityData | null = null;
      let minHDist = 16;
      const entMap = entitiesRef.current;
      if (nowPerf - golemScanCacheRef.current.ts >= 250 || !golemScanCacheRef.current.targetId) {
        golemScanCacheRef.current.ts = nowPerf;
        for (const ek in entMap) {
          const list = entMap[ek];
          if (!Array.isArray(list)) continue;
          for (let i = 0; i < list.length; i++) {
            const e = list[i];
            if (
              e.id !== data.id &&
              (e.type === EntityType.ZOMBIE ||
                e.type === EntityType.SKELETON ||
                e.type === EntityType.CREEPER ||
                e.type === EntityType.ZOMBIFIED_PIGLIN ||
                e.type === EntityType.SNOW_SKELETON ||
                e.type === EntityType.SWAMP_SKELETON)
            ) {
              const hdx = e.pos.x - data.pos.x;
              const hdz = e.pos.z - data.pos.z;
              const hdistSq = hdx * hdx + hdz * hdz;
              if (hdistSq < minHDist * minHDist) {
                minHDist = Math.sqrt(hdistSq);
                nearestHostile = e;
              }
            }
          }
        }
        golemScanCacheRef.current.targetId = nearestHostile ? nearestHostile.id : null;
      } else if (golemScanCacheRef.current.targetId) {
        const cachedId = golemScanCacheRef.current.targetId;
        for (const ek in entMap) {
          const list = entMap[ek];
          if (!Array.isArray(list)) continue;
          for (let i = 0; i < list.length; i++) {
            if (list[i].id === cachedId) {
              const e = list[i];
              const hdx = e.pos.x - data.pos.x;
              const hdz = e.pos.z - data.pos.z;
              const hdist = Math.sqrt(hdx * hdx + hdz * hdz);
              if (hdist < minHDist) {
                minHDist = hdist;
                nearestHostile = e;
              }
              break;
            }
          }
          if (nearestHostile) break;
        }
      }

      if (nearestHostile) {
        const hostile: EntityData = nearestHostile;
        isAggro = true;
        targetRot = Math.atan2(hostile.pos.x - data.pos.x, hostile.pos.z - data.pos.z);
        speed = 1.65;

        if (minHDist < 2.0) {
          if (!(data as any).lastAttackTime) (data as any).lastAttackTime = 0;
          if (state.clock.elapsedTime - (data as any).lastAttackTime > 0.9) {
            (data as any).lastAttackTime = state.clock.elapsedTime;
            playHurtSound();
            (hostile as any)._golemHits = ((hostile as any)._golemHits || 0) + 1;
            if ((hostile as any)._golemHits >= 2) {
              removeEntity(hostile.id);
            }
          }
        }
      }
    }

    if (data.type === EntityType.CAT) {
      if (state.clock.elapsedTime - lastSoundPlayRef.current > 12 && Math.random() < 0.04) {
        playCatSound(data.pos);
        lastSoundPlayRef.current = state.clock.elapsedTime;
      }
    } else if (
      (data.type === EntityType.SHEEP ||
        data.type === EntityType.PIG ||
        data.type === EntityType.CHICKEN ||
        data.type === EntityType.FROG ||
        data.type === EntityType.WOLF ||
        data.type === EntityType.VILLAGER ||
        data.type === EntityType.SKELETON ||
        data.type === EntityType.ENDERMAN) &&
      state.clock.elapsedTime - lastSoundPlayRef.current > 14 &&
      Math.random() < 0.025
    ) {
      playCreatureSound(data.type, 'ambient', data.pos);
      lastSoundPlayRef.current = state.clock.elapsedTime;
    }

    // --- Hoglin logic (targets non-immune player or AI companion) ---
    if (data.type === EntityType.HOGLIN && activeWorldDifficulty !== 'peaceful') {
      if (combatTargetPos && combatTargetDist < 18) {
        isAggro = true;
        targetRot = Math.atan2(combatTargetPos.x - data.pos.x, combatTargetPos.z - data.pos.z);
        speed = 2.15;
      }
    }

    // --- Hostile Overworld Mobs (target non-immune player or AI companion) ---
    if (
      activeWorldDifficulty !== 'peaceful' &&
      (data.type === EntityType.ZOMBIE ||
        data.type === EntityType.FROZEN_ZOMBIE ||
        data.type === EntityType.CREEPER ||
        data.type === EntityType.SKELETON ||
        data.type === EntityType.SNOW_SKELETON ||
        data.type === EntityType.SWAMP_SKELETON)
    ) {
      if (combatTargetPos && combatTargetDist < 16) {
        isAggro = true;
        targetRot = Math.atan2(combatTargetPos.x - data.pos.x, combatTargetPos.z - data.pos.z);

        if (data.type === EntityType.ZOMBIE || data.type === EntityType.FROZEN_ZOMBIE) {
          speed = data.type === EntityType.FROZEN_ZOMBIE ? 1.68 : 1.5;
          if (state.clock.elapsedTime - lastSoundPlayRef.current > 8 && Math.random() < 0.05) {
            playZombieSound(data.pos);
            lastSoundPlayRef.current = state.clock.elapsedTime;
          }
        } else if (data.type === EntityType.CREEPER) {
          if (combatTargetDist <= 2.8) {
            speed = 0;
            if (!fuseActiveRef.current) {
              fuseActiveRef.current = true;
              setFusePulse(true);
              playCreeperSizzle(data.pos);
            }
            fuseTimerRef.current += minDelta;
            if (fuseTimerRef.current >= 1.5) {
              explodeCreeper();
              return;
            }
          } else {
            if (fuseActiveRef.current && combatTargetDist > 4.0) {
              fuseActiveRef.current = false;
              fuseTimerRef.current = 0;
              setFusePulse(false);
            }
            speed = 1.65;
          }
        } else {
          // Skeleton, Snow Skeleton, Swamp Skeleton
          if (combatTargetDist < 6.5) {
            speed = -0.65;
          } else if (combatTargetDist <= 11.5) {
            speed = 0;
          } else {
            speed = 1.25;
          }

          skCooldownRef.current -= minDelta;
          if (skCooldownRef.current <= 0) {
            skCooldownRef.current = 2.1 + Math.random() * 0.4;
            shootBow(combatTargetPos, combatTargetingCompanion);
          }
        }
      } else {
        if (fuseActiveRef.current) {
          fuseActiveRef.current = false;
          fuseTimerRef.current = 0;
          setFusePulse(false);
        }
      }
    }

    // Organic wander state machine (idle / graze / walk) & smooth heading interpolation
    if (!isAggro && !villagerControlled) {
      wanderTimerRef.current -= minDelta;
      if (wanderTimerRef.current <= 0) {
        const roll = Math.random();
        if (roll < 0.52) {
          wanderModeRef.current = 'walk';
          wanderTimerRef.current = 2.0 + Math.random() * 2.8;
          data.rot += (Math.random() - 0.5) * 2.2;
        } else if (isGrazingAnimal && roll < 0.78) {
          wanderModeRef.current = 'graze';
          wanderTimerRef.current = 1.4 + Math.random() * 1.4;
        } else {
          wanderModeRef.current = 'idle';
          wanderTimerRef.current = 1.1 + Math.random() * 1.6;
          if (Math.random() < 0.5) data.rot += (Math.random() - 0.5) * 1.1;
        }
      }
      if (wanderModeRef.current !== 'walk' && data.type !== EntityType.FROG) {
        speed = 0;
      }
      targetRot = data.rot;
    } else if (villagerControlled) {
      wanderModeRef.current = speed > 0 ? 'walk' : 'idle';
      data.rot = targetRot;
    } else {
      wanderModeRef.current = 'walk';
      data.rot = targetRot;
    }

    let yawRotDiff = targetRot - meshRef.current.rotation.y;
    while (yawRotDiff > Math.PI) yawRotDiff -= Math.PI * 2;
    while (yawRotDiff < -Math.PI) yawRotDiff += Math.PI * 2;
    const turnRate = isAggro || villagerControlled ? 12 : 8;
    const nextYaw = meshRef.current.rotation.y + yawRotDiff * Math.min(1, minDelta * turnRate);
    meshRef.current.rotation.y = nextYaw;

    // Entity oriented physical AABB extents at current rendered yaw
    const cosY = Math.cos(nextYaw);
    const sinY = Math.sin(nextYaw);
    const absCos = Math.abs(cosY);
    const absSin = Math.abs(sinY);
    const minOffX = -bounds.halfW * absCos + Math.min(bounds.halfFront * sinY, -bounds.halfBack * sinY);
    const maxOffX = bounds.halfW * absCos + Math.max(bounds.halfFront * sinY, -bounds.halfBack * sinY);
    const minOffZ = -bounds.halfW * absSin + Math.min(bounds.halfFront * cosY, -bounds.halfBack * cosY);
    const maxOffZ = bounds.halfW * absSin + Math.max(bounds.halfFront * cosY, -bounds.halfBack * cosY);

    // Subtle swim buoyancy when inside lakes/seas (Endermen hate water and never calmly swim!)
    let isInWater = false;
    if (chunksRef?.current && data.type !== EntityType.ENDERMAN) {
      const wwx = Math.round(data.pos.x);
      const wwy = Math.round(data.pos.y + 0.25);
      const wwz = Math.round(data.pos.z);
      const wChunk = chunksRef.current[`${Math.floor(wwx / CHUNK_SIZE)},${Math.floor(wwz / CHUNK_SIZE)}`];
      if (wChunk && wwy >= 0 && wwy < WORLD_HEIGHT) {
        const wlx = ((wwx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const wlz = ((wwz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        if (wChunk[(wlx * CHUNK_SIZE * WORLD_HEIGHT) + (wwy * CHUNK_SIZE) + wlz] === BlockType.WATER) {
          isInWater = true;
          velocityY.current = Math.max(velocityY.current, 1.9);
          if (data.type === EntityType.VILLAGER && villagerAnchorsRef.current) {
            const vc = villagerAnchorsRef.current.villageCenter;
            targetRot = Math.atan2(vc.x - data.pos.x, vc.z - data.pos.z);
            data.rot = targetRot;
            speed = Math.max(speed, 1.45);
          } else if (!isAggro && data.type !== EntityType.FROG && Math.random() < 0.08) {
            data.rot += Math.PI * 0.75;
          }
        }
      }
    }

    // Apply movement velocities
    let dx = Math.sin(targetRot) * speed * minDelta + knockbackRef.current.x * minDelta;
    let dz = Math.cos(targetRot) * speed * minDelta + knockbackRef.current.z * minDelta;

    velocityY.current = Math.max(-28, velocityY.current - 25.0 * minDelta);
    let dy = (velocityY.current + knockbackRef.current.y) * minDelta;

    let px = data.pos.x;
    let py = data.pos.y;
    let pz = data.pos.z;

    // Step 1: De-penetrate only when entity is turning strongly, taking knockback, or moving vertically fast
    const hasKnockback =
      knockbackRef.current.x !== 0 ||
      knockbackRef.current.z !== 0 ||
      knockbackRef.current.y !== 0;
    if (hasKnockback || Math.abs(yawRotDiff) > 0.03 || Math.abs(velocityY.current) > 1.5) {
      const curMinX = px + minOffX;
      const curMaxX = px + maxOffX;
      const curMinY = py;
      const curMaxY = py + bounds.height;
      const curMinZ = pz + minOffZ;
      const curMaxZ = pz + maxOffZ;

      const sBx0 = Math.floor(curMinX + 0.5 + 1e-4);
      const sBx1 = Math.floor(curMaxX + 0.5 - 1e-4);
      const sBy0 = Math.floor(curMinY + 0.5 + 0.04);
      const sBy1 = Math.floor(curMaxY + 0.5 - 0.04);
      const sBz0 = Math.floor(curMinZ + 0.5 + 1e-4);
      const sBz1 = Math.floor(curMaxZ + 0.5 - 1e-4);

      for (let bx = sBx0; bx <= sBx1; bx++) {
        for (let by = sBy0; by <= sBy1; by++) {
          for (let bz = sBz0; bz <= sBz1; bz++) {
            if (!checkSolidRef.current(bx, by, bz)) continue;
            const eMinX = px + minOffX;
            const eMaxX = px + maxOffX;
            const eMinY = py;
            const eMaxY = py + bounds.height;
            const eMinZ = pz + minOffZ;
            const eMaxZ = pz + maxOffZ;

            const bMinX = bx - 0.5, bMaxX = bx + 0.5;
            const bMinY = by - 0.5, bMaxY = by + 0.5;
            const bMinZ = bz - 0.5, bMaxZ = bz + 0.5;

            if (eMaxX <= bMinX + 1e-4 || eMinX >= bMaxX - 1e-4 ||
                eMaxY <= bMinY + 0.02 || eMinY >= bMaxY - 0.02 ||
                eMaxZ <= bMinZ + 1e-4 || eMinZ >= bMaxZ - 1e-4) {
              continue;
            }

            const pushLeft = bMinX - eMaxX - 0.002;
            const pushRight = bMaxX - eMinX + 0.002;
            const pushX = Math.abs(pushLeft) < Math.abs(pushRight) ? pushLeft : pushRight;

            const pushBack = bMinZ - eMaxZ - 0.002;
            const pushFront = bMaxZ - eMinZ + 0.002;
            const pushZ = Math.abs(pushBack) < Math.abs(pushFront) ? pushBack : pushFront;

            if (Math.abs(pushX) <= Math.abs(pushZ)) {
              px += pushX;
            } else {
              pz += pushZ;
            }
          }
        }
      }
    }

    // Step 2: Populate pre-allocated solid voxel pool along full swept volume
    let eMinX = px + minOffX;
    let eMaxX = px + maxOffX;
    let eMinY = py;
    let eMaxY = py + bounds.height;
    let eMinZ = pz + minOffZ;
    let eMaxZ = pz + maxOffZ;

    let blockCount = 0;
    const minBx = Math.floor(Math.min(eMinX, eMinX + dx) - 0.5);
    const maxBx = Math.floor(Math.max(eMaxX, eMaxX + dx) + 1.5);
    const minBy = Math.floor(Math.min(eMinY, eMinY + dy) - 0.5);
    const maxBy = Math.floor(Math.max(eMaxY, eMaxY + dy) + 2.5);
    const minBz = Math.floor(Math.min(eMinZ, eMinZ + dz) - 0.5);
    const maxBz = Math.floor(Math.max(eMaxZ, eMaxZ + dz) + 1.5);

    for (let bx = minBx; bx <= maxBx && blockCount < ENTITY_BOX_POOL.length; bx++) {
      for (let by = minBy; by <= maxBy && blockCount < ENTITY_BOX_POOL.length; by++) {
        for (let bz = minBz; bz <= maxBz && blockCount < ENTITY_BOX_POOL.length; bz++) {
          if (checkSolidRef.current(bx, by, bz)) {
            const blk = getBlockAtWorld(bx, by, bz);
            const isBedBlk = blk === BlockType.BED || blk === BlockType.BED_HEAD;
            const box = ENTITY_BOX_POOL[blockCount++];
            box.minX = bx - (isBedBlk ? 0.47 : 0.5);
            box.minY = by - 0.5;
            box.minZ = bz - (isBedBlk ? 0.47 : 0.5);
            box.maxX = bx + (isBedBlk ? 0.47 : 0.5);
            box.maxY = by + (isBedBlk ? 0.0625 : 0.5);
            box.maxZ = bz + (isBedBlk ? 0.47 : 0.5);
          }
        }
      }
    }

    const eps = 0.001;
    const origDx = dx;
    const origDy = dy;
    const origDz = dz;

    // Axis 1: Vertical Y sweep (floors & ceilings)
    for (let i = 0; i < blockCount; i++) {
      const b = ENTITY_BOX_POOL[i];
      if (eMaxX > b.minX + eps && eMinX < b.maxX - eps && eMaxZ > b.minZ + eps && eMinZ < b.maxZ - eps) {
        if (dy > 0 && eMaxY <= b.minY + 0.35) {
          dy = Math.min(dy, b.minY - eMaxY - eps);
        } else if (dy < 0 && eMinY >= b.maxY - 0.35) {
          dy = Math.max(dy, b.maxY - eMinY + eps);
        }
      }
    }
    eMinY += dy;
    eMaxY += dy;

    let isGrounded = isInWater;
    if (origDy < 0 && dy > origDy + 1e-5) {
      velocityY.current = 0;
      isGrounded = true;
    } else if (origDy > 0 && dy < origDy - 1e-5) {
      velocityY.current = 0;
    }

    // Axis 2: Horizontal X sweep
    for (let i = 0; i < blockCount; i++) {
      const b = ENTITY_BOX_POOL[i];
      if (eMaxY > b.minY + 0.01 && eMinY < b.maxY - 0.01 && eMaxZ > b.minZ + eps && eMinZ < b.maxZ - eps) {
        if (dx > 0 && eMaxX <= b.minX + 0.4) {
          dx = Math.min(dx, b.minX - eMaxX - eps);
        } else if (dx < 0 && eMinX >= b.maxX - 0.4) {
          dx = Math.max(dx, b.maxX - eMinX + eps);
        }
      }
    }
    eMinX += dx;
    eMaxX += dx;

    // Axis 3: Horizontal Z sweep
    for (let i = 0; i < blockCount; i++) {
      const b = ENTITY_BOX_POOL[i];
      if (eMaxY > b.minY + 0.01 && eMinY < b.maxY - 0.01 && eMaxX > b.minX + eps && eMinX < b.maxX - eps) {
        if (dz > 0 && eMaxZ <= b.minZ + 0.4) {
          dz = Math.min(dz, b.minZ - eMaxZ - eps);
        } else if (dz < 0 && eMinZ >= b.maxZ - 0.4) {
          dz = Math.max(dz, b.maxZ - eMinZ + eps);
        }
      }
    }
    eMinZ += dz;
    eMaxZ += dz;

    let nextX = px + dx;
    let nextY = eMinY;
    let nextZ = pz + dz;

    const blockedX = Math.abs(origDx) > 1e-4 && Math.abs(dx - origDx) > 1e-4;
    const blockedZ = Math.abs(origDz) > 1e-4 && Math.abs(dz - origDz) > 1e-4;

    if (blockedX || blockedZ) {
      // Smooth half-block step-up onto low ledges like beds (0.5625 height)
      let steppedOntoLowLedge = false;
      if (isGrounded) {
        const tryMinX = px + origDx + minOffX + 0.02;
        const tryMaxX = px + origDx + maxOffX - 0.02;
        const tryMinZ = pz + origDz + minOffZ + 0.02;
        const tryMaxZ = pz + origDz + maxOffZ - 0.02;
        let highestLowTop = nextY;
        let blockedAboveLowStep = false;
        for (let i = 0; i < blockCount; i++) {
          const b = ENTITY_BOX_POOL[i];
          if (tryMaxX > b.minX && tryMinX < b.maxX && tryMaxZ > b.minZ && tryMinZ < b.maxZ) {
            if (b.maxY > nextY + 0.01 && b.minY < nextY + bounds.height + 0.6) {
              if (b.maxY <= nextY + 0.6) {
                if (b.maxY > highestLowTop) highestLowTop = b.maxY;
              } else {
                blockedAboveLowStep = true;
                break;
              }
            }
          }
        }
        if (!blockedAboveLowStep && highestLowTop > nextY + 0.01) {
          nextX = px + origDx;
          nextY = highestLowTop + 0.002;
          nextZ = pz + origDz;
          velocityY.current = 0;
          steppedOntoLowLedge = true;
        }
      }

      if (!steppedOntoLowLedge) {
        if (data.type === EntityType.VILLAGER) {
          villagerBlockedTimerRef.current += minDelta;
          if (villagerBlockedTimerRef.current > 1.2) {
            villagerWallSlideSignRef.current = villagerWallSlideSignRef.current === 1 ? -1 : 1;
            data.rot += Math.PI * 0.45 * villagerWallSlideSignRef.current;
            villagerBlockedTimerRef.current = 0.25;
          }
          if (villagerNavigatingToBed && claimedBedRef.current) {
            // If blocked by a cottage wall while seeking bed, look for the cottage door to route inside
            bedBlockedTimerRef.current += minDelta;
            if (!doorWaypointRef.current && bedBlockedTimerRef.current > 0.35) {
              const bed = claimedBedRef.current;
              let bestDoorDist = Infinity;
              let bestDoor: { x: number; z: number } | null = null;
              const searchCx = Math.round((data.pos.x + bed.midX) * 0.5);
              const searchCz = Math.round((data.pos.z + bed.midZ) * 0.5);
              const searchY = Math.round(bed.hy);
              for (let sx = -7; sx <= 7; sx++) {
                for (let sz = -7; sz <= 7; sz++) {
                  const wx = searchCx + sx;
                  const wz = searchCz + sz;
                  if (getBlockAtWorld(wx, searchY, wz) === BlockType.DOOR) {
                    const d = Math.hypot(wx - data.pos.x, wz - data.pos.z);
                    if (d > 0.9 && d < bestDoorDist) {
                      bestDoorDist = d;
                      bestDoor = { x: wx, z: wz };
                    }
                  }
                }
              }
              if (bestDoor) {
                doorWaypointRef.current = bestDoor;
                bedBlockedTimerRef.current = 0;
              }
            }
          }
        }

        if (isGrounded) {
          // Test if stepping up 1 block at attempted target clears full entity height & footprint
          const stepMinX = px + origDx + minOffX + 0.02;
          const stepMaxX = px + origDx + maxOffX - 0.02;
          const stepMinY = nextY + 1.02;
          const stepMaxY = stepMinY + bounds.height;
          const stepMinZ = pz + origDz + minOffZ + 0.02;
          const stepMaxZ = pz + origDz + maxOffZ - 0.02;

          let canStepJump = true;
          const sbX0 = Math.floor(stepMinX + 0.5 + 1e-4);
          const sbX1 = Math.floor(stepMaxX + 0.5 - 1e-4);
          const sbY0 = Math.floor(stepMinY + 0.5 + 1e-4);
          const sbY1 = Math.floor(stepMaxY + 0.5 - 1e-4);
          const sbZ0 = Math.floor(stepMinZ + 0.5 + 1e-4);
          const sbZ1 = Math.floor(stepMaxZ + 0.5 - 1e-4);
          for (let bx = sbX0; bx <= sbX1 && canStepJump; bx++) {
            for (let by = sbY0; by <= sbY1 && canStepJump; by++) {
              for (let bz = sbZ0; bz <= sbZ1 && canStepJump; bz++) {
                if (checkSolidRef.current(bx, by, bz)) {
                  canStepJump = false;
                }
              }
            }
          }
          if (canStepJump && velocityY.current <= 0.1) {
            velocityY.current = 7.8;
          } else if (!isAggro) {
            data.rot += Math.PI * 0.55 * (data.type === EntityType.VILLAGER ? villagerWallSlideSignRef.current : 1);
          }
        } else if (!isAggro) {
          data.rot += Math.PI * 0.55 * (data.type === EntityType.VILLAGER ? villagerWallSlideSignRef.current : 1);
        }
      } else if (data.type === EntityType.VILLAGER) {
        villagerBlockedTimerRef.current = Math.max(0, villagerBlockedTimerRef.current - minDelta * 2);
      }
    } else {
      if (data.type === EntityType.VILLAGER) {
        villagerBlockedTimerRef.current = Math.max(0, villagerBlockedTimerRef.current - minDelta * 2);
      }
      if (villagerNavigatingToBed) {
        bedBlockedTimerRef.current = 0;
      }
    }

    data.pos.x = nextX;
    data.pos.y = nextY;
    data.pos.z = nextZ;

    meshRef.current.position.set(
      nextX + (endermanWetPanic ? (Math.random() - 0.5) * 0.09 : 0),
      nextY,
      nextZ + (endermanWetPanic ? (Math.random() - 0.5) * 0.09 : 0)
    );

    // Smooth grounded walk/run bob, species-specific idle/rest/panic/head-turn animations
    const moveMag = Math.sqrt(dx * dx + dz * dz);
    const isMoving = isGrounded && moveMag > 0.0005;
    if (!isMoving && distSq > 256 && animAmpRef.current < 0.01) {
      return;
    }
    const targetAmp = isMoving ? Math.min(1.35, 0.72 + (moveMag / Math.max(0.001, minDelta)) * 0.14) : 0;
    animAmpRef.current = THREE.MathUtils.damp(animAmpRef.current, targetAmp, 12, minDelta);
    if (isMoving) {
      const rateScale = panicTimerRef.current > 0 ? 18.5 : 14.5;
      animPhaseRef.current += Math.min(0.65, moveMag * rateScale + minDelta * 3.6);
    }

    const elapsed = state.clock.elapsedTime;
    const entitySeed = ((data.pos.x * 1.37 + data.pos.z * 2.13) % 6.28);
    const swing = Math.sin(animPhaseRef.current) * animAmpRef.current;
    const idleBreath = Math.sin(elapsed * 2.4 + entitySeed);
    const isResting = !isMoving && !isAggro && panicTimerRef.current <= 0 && (Math.sin(elapsed * 0.32 + entitySeed) > 0.65);

    const walkAnim = isMoving
      ? Math.abs(Math.sin(animPhaseRef.current)) * (panicTimerRef.current > 0 ? 0.055 : 0.036)
      : isResting
        ? -0.028 + Math.max(0, idleBreath) * 0.006
        : Math.max(0, idleBreath) * 0.01;
    meshRef.current.position.y += walkAnim;
    meshRef.current.rotation.z = THREE.MathUtils.damp(
      meshRef.current.rotation.z,
      isMoving ? Math.sin(animPhaseRef.current) * 0.042 : (isResting ? 0.03 : 0),
      10,
      minDelta
    );

    if (headGroupRef.current) {
      const isNearPlayer = dist < 8.5 && !isAggro && wanderModeRef.current === 'idle';
      if (wanderModeRef.current === 'graze' && isGrazingAnimal) {
        headGroupRef.current.rotation.x = THREE.MathUtils.damp(headGroupRef.current.rotation.x, 0.52 + Math.sin(elapsed * 10.5) * 0.14, 12, minDelta);
        headGroupRef.current.rotation.y = THREE.MathUtils.damp(headGroupRef.current.rotation.y, Math.sin(elapsed * 2.2 + entitySeed) * 0.14, 8, minDelta);
        headGroupRef.current.rotation.z = THREE.MathUtils.damp(headGroupRef.current.rotation.z, 0, 8, minDelta);
      } else if (data.type === EntityType.CHICKEN) {
        const peck = Math.sin(elapsed * 6.0 + entitySeed) > 0.82 ? 0.42 : 0;
        headGroupRef.current.rotation.x = THREE.MathUtils.damp(headGroupRef.current.rotation.x, peck + Math.sin(elapsed * 5.2) * 0.1 + swing * 0.14, 14, minDelta);
        headGroupRef.current.rotation.y = THREE.MathUtils.damp(headGroupRef.current.rotation.y, isNearPlayer ? Math.sin(elapsed * 2.2) * 0.34 : 0, 10, minDelta);
      } else if (isNearPlayer) {
        let lookYaw = Math.atan2(pPos.x - data.pos.x, pPos.z - data.pos.z) - meshRef.current.rotation.y;
        while (lookYaw > Math.PI) lookYaw -= Math.PI * 2;
        while (lookYaw < -Math.PI) lookYaw += Math.PI * 2;
        const clampedLook = Math.max(-0.72, Math.min(0.72, lookYaw));
        headGroupRef.current.rotation.y = THREE.MathUtils.damp(headGroupRef.current.rotation.y, clampedLook, 8, minDelta);
        headGroupRef.current.rotation.x = THREE.MathUtils.damp(headGroupRef.current.rotation.x, -0.08 + idleBreath * 0.05, 8, minDelta);
        // Curious head tilt for friendly animals near player
        const tilt = (data.type === EntityType.WOLF || data.type === EntityType.CAT) ? Math.sin(elapsed * 1.4 + entitySeed) * 0.14 : 0;
        headGroupRef.current.rotation.z = THREE.MathUtils.damp(headGroupRef.current.rotation.z, tilt, 8, minDelta);
      } else {
        headGroupRef.current.rotation.y = THREE.MathUtils.damp(headGroupRef.current.rotation.y, isResting ? Math.sin(elapsed * 0.9 + entitySeed) * 0.28 : 0, 6, minDelta);
        headGroupRef.current.rotation.x = THREE.MathUtils.damp(headGroupRef.current.rotation.x, (isResting ? 0.14 : idleBreath * 0.05) + (panicTimerRef.current > 0 ? Math.sin(elapsed * 14) * 0.1 : 0), 8, minDelta);
        headGroupRef.current.rotation.z = THREE.MathUtils.damp(headGroupRef.current.rotation.z, 0, 8, minDelta);
      }
    }

    if (data.type === EntityType.FROG) {
      const airLift = !isGrounded ? (velocityY.current > 0 ? 0.92 : 0.45) : 0;
      const idleHop = !isMoving && isGrounded ? Math.max(0, Math.sin(elapsed * 2.2 + entitySeed)) * 0.12 : 0;
      if (limbBLRef.current) limbBLRef.current.rotation.x = THREE.MathUtils.damp(limbBLRef.current.rotation.x, airLift + swing * 0.42 - idleHop, 16, minDelta);
      if (limbBRRef.current) limbBRRef.current.rotation.x = THREE.MathUtils.damp(limbBRRef.current.rotation.x, airLift + swing * 0.42 - idleHop, 16, minDelta);
      if (limbFLRef.current) limbFLRef.current.rotation.x = THREE.MathUtils.damp(limbFLRef.current.rotation.x, -airLift * 0.55 - swing * 0.34, 16, minDelta);
      if (limbFRRef.current) limbFRRef.current.rotation.x = THREE.MathUtils.damp(limbFRRef.current.rotation.x, -airLift * 0.55 + swing * 0.34, 16, minDelta);
    } else if (data.type === EntityType.CHICKEN) {
      if (limbFLRef.current) limbFLRef.current.rotation.x = THREE.MathUtils.damp(limbFLRef.current.rotation.x, swing * 0.85, 16, minDelta);
      if (limbFRRef.current) limbFRRef.current.rotation.x = THREE.MathUtils.damp(limbFRRef.current.rotation.x, -swing * 0.85, 16, minDelta);
      const wingFlap = !isGrounded
        ? Math.sin(elapsed * 28) * 0.92 + 0.62
        : panicTimerRef.current > 0
          ? Math.sin(elapsed * 24) * 0.72 + 0.38
          : Math.abs(swing) * 0.42 + Math.max(0, idleBreath) * 0.09;
      if (armLRef.current) armLRef.current.rotation.z = THREE.MathUtils.damp(armLRef.current.rotation.z, wingFlap, 18, minDelta);
      if (armRRef.current) armRRef.current.rotation.z = THREE.MathUtils.damp(armRRef.current.rotation.z, -wingFlap, 18, minDelta);
    } else {
      const restLeg = isResting ? -0.32 : 0;
      if (limbFLRef.current) limbFLRef.current.rotation.x = THREE.MathUtils.damp(limbFLRef.current.rotation.x, restLeg + swing * 0.68, 16, minDelta);
      if (limbFRRef.current) limbFRRef.current.rotation.x = THREE.MathUtils.damp(limbFRRef.current.rotation.x, restLeg - swing * 0.68, 16, minDelta);
      if (limbBLRef.current) limbBLRef.current.rotation.x = THREE.MathUtils.damp(limbBLRef.current.rotation.x, restLeg - swing * 0.68, 16, minDelta);
      if (limbBRRef.current) limbBRRef.current.rotation.x = THREE.MathUtils.damp(limbBRRef.current.rotation.x, restLeg + swing * 0.68, 16, minDelta);

      if (data.type === EntityType.ZOMBIE || data.type === EntityType.FROZEN_ZOMBIE) {
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, -Math.PI * 0.48 + swing * 0.18 + idleBreath * 0.06, 14, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, -Math.PI * 0.48 - swing * 0.18 - idleBreath * 0.06, 14, minDelta);
      } else if (data.type === EntityType.SKELETON || data.type === EntityType.SNOW_SKELETON || data.type === EntityType.SWAMP_SKELETON) {
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, -Math.PI * 0.44 + idleBreath * 0.05, 14, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, -Math.PI * 0.48 + swing * 0.1, 14, minDelta);
      } else if (data.type === EntityType.IRON_GOLEM) {
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, -swing * 0.78, 14, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, swing * 0.78, 14, minDelta);
      } else if (data.type === EntityType.ENDERMAN) {
        const rageLift = (data as any).isAngry ? -0.46 : 0;
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, rageLift - swing * 0.42 + idleBreath * 0.08, 14, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, rageLift + swing * 0.42 - idleBreath * 0.08, 14, minDelta);
      } else if (data.type === EntityType.ZOMBIFIED_PIGLIN) {
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, -Math.PI * 0.25 + swing * 0.52, 14, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, -Math.PI * 0.38 - swing * 0.52, 14, minDelta);
      } else if (data.type === EntityType.VILLAGER) {
        const waveArm = !isMoving && dist < 5.5 ? -0.75 + Math.sin(elapsed * 5.2 + entitySeed) * 0.22 : swing * 0.42;
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, -swing * 0.42, 12, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, waveArm, 12, minDelta);
      } else {
        if (armLRef.current) armLRef.current.rotation.x = THREE.MathUtils.damp(armLRef.current.rotation.x, -swing * 0.56, 14, minDelta);
        if (armRRef.current) armRRef.current.rotation.x = THREE.MathUtils.damp(armRRef.current.rotation.x, swing * 0.56, 14, minDelta);
      }
    }

    if (tailRef.current) {
      if (data.type === EntityType.CAT || data.type === EntityType.WOLF) {
        const wagSpeed = dist < 8 ? 11.5 : 6.8;
        tailRef.current.rotation.y = THREE.MathUtils.damp(tailRef.current.rotation.y, Math.sin(elapsed * wagSpeed + data.pos.x) * 0.38 + swing * 0.22, 14, minDelta);
      } else if (data.type === EntityType.PIG || data.type === EntityType.HOGLIN || data.type === EntityType.SHEEP) {
        tailRef.current.rotation.z = THREE.MathUtils.damp(tailRef.current.rotation.z, Math.sin(elapsed * 7.5 + entitySeed) * 0.2 + swing * 0.24, 12, minDelta);
      }
    }

    if (data.type === EntityType.CREEPER && fuseActiveRef.current) {
      const swell = 1 + Math.abs(Math.sin(fuseTimerRef.current * 20)) * 0.14;
      meshRef.current.scale.set(swell, swell * 0.96, swell);
    } else {
      meshRef.current.scale.set(1, 1, 1);
    }

    // Melee contact hits (against non-immune player OR living AI companion)
    const isSkelType =
      data.type === EntityType.SKELETON || data.type === EntityType.SNOW_SKELETON || data.type === EntityType.SWAMP_SKELETON;
    const meleeThresh =
      data.type === EntityType.ZOMBIE || data.type === EntityType.FROZEN_ZOMBIE
        ? 1.25
        : data.type === EntityType.HOGLIN
          ? 1.5
          : data.type === EntityType.ENDERMAN && (data as any).isAngry
            ? 1.4
            : data.type === EntityType.ZOMBIFIED_PIGLIN && (data as any).isAngry
              ? 1.3
              : isSkelType
                ? 1.05
                : 0;

    if (meleeThresh > 0 && activeWorldDifficulty !== 'peaceful') {
      const customImmune = Boolean(activeCustomModeRules?.invulnerable);
      const playerHit = !isPlayerImmune && !customImmune && dist < meleeThresh && Math.abs((pPos.y - 1.5) - data.pos.y) < 2.2;
      const compHit =
        canTargetCompanion &&
        compPos &&
        compDist < meleeThresh + 0.15 &&
        Math.abs((compPos.y - 1.5) - data.pos.y) < 2.2;

      if (playerHit || compHit) {
        attackCooldownRef.current -= minDelta;
        if (attackCooldownRef.current <= 0) {
          attackCooldownRef.current = data.type === EntityType.HOGLIN ? 1.15 : 1.0;
          const baseMeleeDmg = data.type === EntityType.HOGLIN || data.type === EntityType.ENDERMAN ? 4 : isSkelType ? 2 : 3;
          const meleeDmg = Math.max(1, Math.round(baseMeleeDmg * getDifficultyDamageMultiplier(activeWorldDifficulty, activeCustomModeRules)));
          if (compHit && (!playerHit || compDist <= dist) && compCombat) {
            const mobLabel =
              data.type === EntityType.HOGLIN
                ? 'Hoglin'
                : data.type === EntityType.ENDERMAN
                  ? 'Enderman'
                  : data.type === EntityType.ZOMBIFIED_PIGLIN
                    ? 'Piglin Zombificado'
                    : isSkelType
                      ? 'Esqueleto'
                      : 'Zombi';
            compCombat.damage(meleeDmg, data.pos.x, data.pos.z, mobLabel);
          } else if (playerHit) {
            const mitigatedDmg = applyArmorMitigation(meleeDmg, equippedArmorRef?.current);
            gameState.setHealth(Math.max(0, gameState.health - mitigatedDmg));
            playCreatureSound(data.type, 'attack', data.pos);
            playHurtSound();
          }
        }
      } else if (attackCooldownRef.current > 0) {
        attackCooldownRef.current -= minDelta;
      }
    } else if (attackCooldownRef.current > 0) {
      attackCooldownRef.current -= minDelta;
    }
  });

  const isFrozenVillager = useMemo(
    () => data.type === EntityType.VILLAGER && getWorldHeight(data.pos.x, data.pos.z).biome === 'snow',
    [data.type]
  );

  const bodyColor =
    flashRed
      ? '#ff2020'
      : data.type === EntityType.CREEPER && fusePulse
        ? '#c8facc'
        : data.type === EntityType.PIG
          ? '#ffafaf'
          : data.type === EntityType.SHEEP
            ? '#ffffff'
            : data.type === EntityType.FROZEN_ZOMBIE
              ? '#7dd3fc'
              : '#307030';

  // Render model based on EntityType
  const handleEntityPointerDown = (e: any) => {
    e.stopPropagation();
    if (data.type === EntityType.VILLAGER && (e.button === 2 || interactionModeRef?.current === 'place')) {
      const p = playerPosRef.current;
      const dist = Math.hypot(data.pos.x - p.x, data.pos.y - p.y, data.pos.z - p.z);
      if (dist <= 6.5) {
        onInteractVillagerRef?.current?.(data);
      } else if (onNotify) {
        onNotify('Acércate un poco más al aldeano para comerciar.');
      }
      return;
    }
    handleHit();
  };

  return (
    <group 
      ref={meshRef}
      onPointerDown={handleEntityPointerDown}
    >
      {/* Hitbox matched tightly to entity collision bounds so clicks never clip through walls or floors */}
      <mesh
        position={
          data.type === EntityType.VILLAGER && isVillagerSleeping
            ? [0, 0.24, 0]
            : [0, hitbox.centerY, hitbox.centerZ]
        }
        onPointerDown={handleEntityPointerDown}
      >
        <boxGeometry
          args={
            data.type === EntityType.VILLAGER && isVillagerSleeping
              ? [0.75, 0.45, 1.55]
              : [hitbox.width, hitbox.height, hitbox.depth]
          }
        />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Soft grounded contact shadow for stronger 3D depth on terrain */}
      {data.type !== EntityType.ARROW && !(data.type === EntityType.VILLAGER && isVillagerSleeping) && (
        <mesh position={[0, 0.015, hitbox.centerZ * 0.35]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[Math.max(0.22, bounds.halfW * 1.15), 14]} />
          <meshBasicMaterial color="#000000" transparent opacity={0.28} depthWrite={false} />
        </mesh>
      )}

      {/* Visible 3D Fire Aura when Zombie/Skeleton is burning in daylight */}
      {isBurning && (
        <group>
          <mesh position={[0, 0.72, 0.22]}>
            <boxGeometry args={[0.38, 0.95, 0.08]} />
            <meshBasicMaterial color="#ff6d00" transparent opacity={0.82} />
          </mesh>
          <mesh position={[0, 0.78, -0.22]}>
            <boxGeometry args={[0.38, 0.9, 0.08]} />
            <meshBasicMaterial color="#ff9100" transparent opacity={0.8} />
          </mesh>
          <mesh position={[-0.24, 0.7, 0]}>
            <boxGeometry args={[0.08, 0.85, 0.36]} />
            <meshBasicMaterial color="#ffab00" transparent opacity={0.78} />
          </mesh>
          <mesh position={[0.24, 0.7, 0]}>
            <boxGeometry args={[0.08, 0.85, 0.36]} />
            <meshBasicMaterial color="#ff6d00" transparent opacity={0.78} />
          </mesh>
          <mesh position={[0, 1.38, 0]}>
            <boxGeometry args={[0.42, 0.45, 0.42]} />
            <meshBasicMaterial color="#ffd54f" transparent opacity={0.55} />
          </mesh>
        </group>
      )}

      {/* 1. Pig Render Model */}
      {data.type === EntityType.PIG && (
        <group position={[0, 0, 0]}>
          {/* Cuerpo con flancos rosados, lomo y vientre esculpidos */}
          <mesh position={[0, 0.49, 0]}>
            <boxGeometry args={[0.60, 0.48, 0.86]} />
            <meshStandardMaterial color={bodyColor} roughness={0.75} />
          </mesh>
          <mesh position={[0, 0.50, 0]}>
            <boxGeometry args={[0.63, 0.34, 0.72]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#ffb8c2'} roughness={0.78} />
          </mesh>
          <mesh position={[0, 0.738, -0.02]}>
            <boxGeometry args={[0.46, 0.04, 0.74]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#f48fb1'} />
          </mesh>
          <mesh position={[0, 0.268, 0]}>
            <boxGeometry args={[0.48, 0.06, 0.72]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#e895a0'} />
          </mesh>
          {/* Cabeza animada con cuello suave */}
          <group ref={headGroupRef} position={[0, 0.58, 0.40]}>
            <mesh position={[0, 0.02, 0.12]}>
              <boxGeometry args={[0.42, 0.40, 0.40]} />
              <meshStandardMaterial color={bodyColor} roughness={0.72} />
            </mesh>
            <mesh position={[0, -0.06, 0.18]}>
              <boxGeometry args={[0.435, 0.14, 0.32]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f9a8b8'} />
            </mesh>
            {/* Orejas caídas con interior */}
            <mesh position={[-0.22, 0.11, 0.06]} rotation={[0.1, 0, 0.28]}>
              <boxGeometry args={[0.06, 0.14, 0.12]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f48fb1'} />
            </mesh>
            <mesh position={[0.22, 0.11, 0.06]} rotation={[0.1, 0, -0.28]}>
              <boxGeometry args={[0.06, 0.14, 0.12]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f48fb1'} />
            </mesh>
            {/* Cejas */}
            <mesh position={[-0.13, 0.13, 0.322]}>
              <boxGeometry args={[0.10, 0.03, 0.02]} />
              <meshStandardMaterial color="#e58090" />
            </mesh>
            <mesh position={[0.13, 0.13, 0.322]}>
              <boxGeometry args={[0.10, 0.03, 0.02]} />
              <meshStandardMaterial color="#e58090" />
            </mesh>
            {/* Ojos */}
            <mesh position={[-0.14, 0.06, 0.321]}>
              <boxGeometry args={[0.085, 0.08, 0.02]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[-0.115, 0.06, 0.324]}>
              <boxGeometry args={[0.04, 0.05, 0.02]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0.14, 0.06, 0.321]}>
              <boxGeometry args={[0.085, 0.08, 0.02]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[0.115, 0.06, 0.324]}>
              <boxGeometry args={[0.04, 0.05, 0.02]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            {/* Hocico 3D con borde y fosas */}
            <mesh position={[0, -0.05, 0.345]}>
              <boxGeometry args={[0.21, 0.13, 0.07]} />
              <meshStandardMaterial color="#ff8598" />
            </mesh>
            <mesh position={[0, -0.05, 0.376]}>
              <boxGeometry args={[0.19, 0.11, 0.015]} />
              <meshStandardMaterial color="#f06292" />
            </mesh>
            <mesh position={[-0.05, -0.04, 0.384]}>
              <boxGeometry args={[0.038, 0.045, 0.01]} />
              <meshStandardMaterial color="#7a1b3c" />
            </mesh>
            <mesh position={[0.05, -0.04, 0.384]}>
              <boxGeometry args={[0.038, 0.045, 0.01]} />
              <meshStandardMaterial color="#7a1b3c" />
            </mesh>
          </group>
          {/* Colita rizada animada */}
          <group ref={tailRef} position={[0, 0.56, -0.43]}>
            <mesh position={[0, 0.02, -0.04]} rotation={[0.45, 0, 0.35]}>
              <boxGeometry args={[0.065, 0.11, 0.065]} />
              <meshStandardMaterial color="#f48fb1" />
            </mesh>
            <mesh position={[0.03, 0.08, -0.06]} rotation={[-0.3, 0, -0.4]}>
              <boxGeometry args={[0.05, 0.06, 0.05]} />
              <meshStandardMaterial color="#ec407a" />
            </mesh>
          </group>
          {/* Patas articuladas con pezuñas */}
          {[
            { ref: limbFLRef, pos: [-0.19, 0.30, 0.28] as [number, number, number] },
            { ref: limbFRRef, pos: [0.19, 0.30, 0.28] as [number, number, number] },
            { ref: limbBLRef, pos: [-0.19, 0.30, -0.28] as [number, number, number] },
            { ref: limbBRRef, pos: [0.19, 0.30, -0.28] as [number, number, number] }
          ].map((leg, i) => (
            <group key={`pig-leg-${i}`} ref={leg.ref} position={leg.pos}>
              <mesh position={[0, -0.12, 0]}>
                <boxGeometry args={[0.15, 0.24, 0.15]} />
                <meshStandardMaterial color={flashRed ? '#ff2020' : '#e09090'} />
              </mesh>
              <mesh position={[0, -0.27, 0]}>
                <boxGeometry args={[0.158, 0.06, 0.158]} />
                <meshStandardMaterial color="#6d3b3b" />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* 2. Sheep Render Model */}
      {data.type === EntityType.SHEEP && (
        <group position={[0, 0, 0]}>
          {/* Cuerpo lanudo esponjoso en capas */}
          <mesh position={[0, 0.54, 0]}>
            <boxGeometry args={[0.64, 0.52, 0.88]} />
            <meshStandardMaterial color={bodyColor} roughness={0.92} />
          </mesh>
          <mesh position={[0, 0.82, -0.02]}>
            <boxGeometry args={[0.52, 0.08, 0.74]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#f8fafc'} roughness={0.95} />
          </mesh>
          <mesh position={[0, 0.55, 0]}>
            <boxGeometry args={[0.69, 0.38, 0.70]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#f1f5f9'} roughness={0.95} />
          </mesh>
          <mesh position={[0, 0.54, 0.06]}>
            <boxGeometry args={[0.56, 0.56, 0.58]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#ffffff'} roughness={0.95} />
          </mesh>
          {/* Cuello lanudo y cabeza animada */}
          <group ref={headGroupRef} position={[0, 0.66, 0.42]}>
            <mesh position={[0, 0.02, 0.02]}>
              <boxGeometry args={[0.42, 0.40, 0.22]} />
              <meshStandardMaterial color={bodyColor} />
            </mesh>
            <mesh position={[0, 0.02, 0.14]}>
              <boxGeometry args={[0.36, 0.36, 0.34]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f0d8c8'} />
            </mesh>
            {/* Copete esponjoso */}
            <mesh position={[0, 0.19, 0.12]}>
              <boxGeometry args={[0.40, 0.10, 0.38]} />
              <meshStandardMaterial color={bodyColor} />
            </mesh>
            {/* Orejas */}
            <mesh position={[-0.21, 0.06, 0.12]} rotation={[0, 0, 0.22]}>
              <boxGeometry args={[0.07, 0.10, 0.10]} />
              <meshStandardMaterial color="#e2c2b0" />
            </mesh>
            <mesh position={[0.21, 0.06, 0.12]} rotation={[0, 0, -0.22]}>
              <boxGeometry args={[0.07, 0.10, 0.10]} />
              <meshStandardMaterial color="#e2c2b0" />
            </mesh>
            {/* Ojos y hocico */}
            <mesh position={[-0.12, 0.04, 0.311]}>
              <boxGeometry args={[0.075, 0.075, 0.02]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[-0.095, 0.04, 0.315]}>
              <boxGeometry args={[0.038, 0.045, 0.02]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0.12, 0.04, 0.311]}>
              <boxGeometry args={[0.075, 0.075, 0.02]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[0.095, 0.04, 0.315]}>
              <boxGeometry args={[0.038, 0.045, 0.02]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0, -0.06, 0.312]}>
              <boxGeometry args={[0.14, 0.08, 0.02]} />
              <meshStandardMaterial color="#e6bfb0" />
            </mesh>
          </group>
          {/* Cola lanuda */}
          <group ref={tailRef} position={[0, 0.58, -0.46]}>
            <mesh>
              <boxGeometry args={[0.18, 0.16, 0.10]} />
              <meshStandardMaterial color={bodyColor} />
            </mesh>
          </group>
          {/* Patas articuladas con puño de lana */}
          {[
            { ref: limbFLRef, pos: [-0.21, 0.32, 0.28] as [number, number, number] },
            { ref: limbFRRef, pos: [0.21, 0.32, 0.28] as [number, number, number] },
            { ref: limbBLRef, pos: [-0.21, 0.32, -0.28] as [number, number, number] },
            { ref: limbBRRef, pos: [0.21, 0.32, -0.28] as [number, number, number] }
          ].map((leg, i) => (
            <group key={`sheep-leg-${i}`} ref={leg.ref} position={leg.pos}>
              <mesh position={[0, -0.06, 0]}>
                <boxGeometry args={[0.17, 0.14, 0.17]} />
                <meshStandardMaterial color={bodyColor} />
              </mesh>
              <mesh position={[0, -0.20, 0]}>
                <boxGeometry args={[0.13, 0.16, 0.13]} />
                <meshStandardMaterial color="#d8c0b0" />
              </mesh>
              <mesh position={[0, -0.30, 0]}>
                <boxGeometry args={[0.138, 0.04, 0.138]} />
                <meshStandardMaterial color="#6b5c53" />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* 2.5 Villager Render Model */}
      {data.type === EntityType.VILLAGER && (
        <group ref={villagerBodyRef} position={[0, 0, 0]}>
          {/* Robe Body + Shoulder Drape + Apron + Emerald Belt */}
          <mesh position={[0, 0.82, 0]}>
            <boxGeometry args={[0.50, 0.88, 0.34]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : (isFrozenVillager ? '#1e40af' : '#7b4a2b')} />
          </mesh>
          <mesh position={[0, 1.18, 0]}>
            <boxGeometry args={[0.54, 0.16, 0.38]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : (isFrozenVillager ? '#e0f2fe' : '#5d371f')} />
          </mesh>
          <mesh position={[0, 0.65, 0.175]}>
            <boxGeometry args={[0.32, 0.48, 0.025]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : (isFrozenVillager ? '#dbeafe' : '#dfd0b8')} />
          </mesh>
          <mesh position={[0, 0.74, 0]}>
            <boxGeometry args={[0.52, 0.08, 0.36]} />
            <meshStandardMaterial color={isFrozenVillager ? '#dc2626' : '#15803d'} />
          </mesh>
          <mesh position={[0, 0.74, 0.185]}>
            <boxGeometry args={[0.10, 0.09, 0.02]} />
            <meshStandardMaterial color="#fbbf24" />
          </mesh>
          {/* Cabeza animada con sombrero aldeano */}
          <group ref={headGroupRef} position={[0, 1.26, 0]}>
            <mesh position={[0, 0.23, 0]}>
              <boxGeometry args={[0.40, 0.46, 0.40]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#eebb99'} />
            </mesh>
            {/* Sombrero de paja o gorro invernal */}
            <mesh position={[0, 0.40, 0]}>
              <boxGeometry args={[0.58, 0.04, 0.56]} />
              <meshStandardMaterial color={isFrozenVillager ? '#f8fafc' : '#d4a359'} />
            </mesh>
            <mesh position={[0, 0.435, 0]}>
              <boxGeometry args={[0.44, 0.03, 0.44]} />
              <meshStandardMaterial color={isFrozenVillager ? '#b91c1c' : '#991b1b'} />
            </mesh>
            <mesh position={[0, 0.47, 0]}>
              <boxGeometry args={[0.41, 0.07, 0.41]} />
              <meshStandardMaterial color={isFrozenVillager ? '#3b82f6' : '#c28e42'} />
            </mesh>
            {/* Uniceja + Ojos Esmeralda (cerrados si duerme) + Nariz prominente */}
            <mesh position={[0, 0.33, 0.205]}>
              <boxGeometry args={[0.32, 0.055, 0.025]} />
              <meshStandardMaterial color="#4a2c18" />
            </mesh>
            {isVillagerSleeping ? (
              <>
                <mesh position={[-0.11, 0.24, 0.205]}>
                  <boxGeometry args={[0.09, 0.032, 0.022]} />
                  <meshStandardMaterial color="#4a2c18" />
                </mesh>
                <mesh position={[0.11, 0.24, 0.205]}>
                  <boxGeometry args={[0.09, 0.032, 0.022]} />
                  <meshStandardMaterial color="#4a2c18" />
                </mesh>
              </>
            ) : (
              <>
                <mesh position={[-0.11, 0.25, 0.203]}>
                  <boxGeometry args={[0.08, 0.10, 0.02]} />
                  <meshStandardMaterial color="#ffffff" />
                </mesh>
                <mesh position={[-0.10, 0.25, 0.206]}>
                  <boxGeometry args={[0.045, 0.065, 0.02]} />
                  <meshStandardMaterial color="#10b981" />
                </mesh>
                <mesh position={[0.11, 0.25, 0.203]}>
                  <boxGeometry args={[0.08, 0.10, 0.02]} />
                  <meshStandardMaterial color="#ffffff" />
                </mesh>
                <mesh position={[0.10, 0.25, 0.206]}>
                  <boxGeometry args={[0.045, 0.065, 0.02]} />
                  <meshStandardMaterial color="#10b981" />
                </mesh>
              </>
            )}
            <mesh position={[0, 0.13, 0.24]}>
              <boxGeometry args={[0.11, 0.19, 0.10]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#d69e7e'} />
            </mesh>
          </group>
          {/* Brazos cruzados con puños */}
          <mesh position={[0, 0.90, 0.19]}>
            <boxGeometry args={[0.58, 0.22, 0.22]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#6c3f23'} />
          </mesh>
          <mesh position={[-0.22, 0.90, 0.20]}>
            <boxGeometry args={[0.07, 0.23, 0.23]} />
            <meshStandardMaterial color="#4e2d18" />
          </mesh>
          <mesh position={[0.22, 0.90, 0.20]}>
            <boxGeometry args={[0.07, 0.23, 0.23]} />
            <meshStandardMaterial color="#4e2d18" />
          </mesh>
          {/* Piernas articuladas y botas */}
          <group ref={limbFLRef} position={[-0.13, 0.38, 0]}>
            <mesh position={[0, -0.15, 0]}>
              <boxGeometry args={[0.18, 0.30, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#4a2c1a'} />
            </mesh>
            <mesh position={[0, -0.34, 0.02]}>
              <boxGeometry args={[0.19, 0.08, 0.25]} />
              <meshStandardMaterial color="#2c190d" />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.13, 0.38, 0]}>
            <mesh position={[0, -0.15, 0]}>
              <boxGeometry args={[0.18, 0.30, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#4a2c1a'} />
            </mesh>
            <mesh position={[0, -0.34, 0.02]}>
              <boxGeometry args={[0.19, 0.08, 0.25]} />
              <meshStandardMaterial color="#2c190d" />
            </mesh>
          </group>
        </group>
      )}

      {/* 2.5b Cat Render Model */}
      {data.type === EntityType.CAT && (
        <group position={[0, 0, 0]}>
          {/* Body + Tabby Stripes + White Bib */}
          <mesh position={[0, 0.27, 0]}>
            <boxGeometry args={[0.22, 0.21, 0.50]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#d97706'} />
          </mesh>
          <mesh position={[0, 0.376, -0.12]}>
            <boxGeometry args={[0.224, 0.02, 0.05]} />
            <meshStandardMaterial color="#92400e" />
          </mesh>
          <mesh position={[0, 0.376, 0.02]}>
            <boxGeometry args={[0.224, 0.02, 0.05]} />
            <meshStandardMaterial color="#92400e" />
          </mesh>
          <mesh position={[0, 0.376, 0.14]}>
            <boxGeometry args={[0.224, 0.02, 0.05]} />
            <meshStandardMaterial color="#92400e" />
          </mesh>
          <mesh position={[0, 0.24, 0.19]}>
            <boxGeometry args={[0.17, 0.18, 0.15]} />
            <meshStandardMaterial color="#ffffff" />
          </mesh>
          {/* Cabeza animada con bigotes y orejas rosadas */}
          <group ref={headGroupRef} position={[0, 0.38, 0.24]}>
            <mesh position={[0, 0.04, 0.03]}>
              <boxGeometry args={[0.22, 0.20, 0.20]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#d97706'} />
            </mesh>
            <mesh position={[-0.07, 0.165, 0.02]}>
              <boxGeometry args={[0.055, 0.07, 0.055]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#d97706'} />
            </mesh>
            <mesh position={[-0.07, 0.16, 0.05]}>
              <boxGeometry args={[0.03, 0.04, 0.01]} />
              <meshStandardMaterial color="#f9a8d4" />
            </mesh>
            <mesh position={[0.07, 0.165, 0.02]}>
              <boxGeometry args={[0.055, 0.07, 0.055]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#d97706'} />
            </mesh>
            <mesh position={[0.07, 0.16, 0.05]}>
              <boxGeometry args={[0.03, 0.04, 0.01]} />
              <meshStandardMaterial color="#f9a8d4" />
            </mesh>
            {/* Hocico + nariz + bigotes */}
            <mesh position={[0, 0.005, 0.132]}>
              <boxGeometry args={[0.10, 0.07, 0.04]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[0, 0.02, 0.152]}>
              <boxGeometry args={[0.04, 0.028, 0.015]} />
              <meshStandardMaterial color="#f472b6" />
            </mesh>
            <mesh position={[-0.095, 0.01, 0.138]}>
              <boxGeometry args={[0.09, 0.012, 0.01]} />
              <meshStandardMaterial color="#fef3c7" />
            </mesh>
            <mesh position={[0.095, 0.01, 0.138]}>
              <boxGeometry args={[0.09, 0.012, 0.01]} />
              <meshStandardMaterial color="#fef3c7" />
            </mesh>
            {/* Ojos Esmeralda */}
            <mesh position={[-0.055, 0.06, 0.132]}>
              <boxGeometry args={[0.048, 0.045, 0.01]} />
              <meshStandardMaterial color="#10b981" />
            </mesh>
            <mesh position={[-0.055, 0.06, 0.135]}>
              <boxGeometry args={[0.018, 0.04, 0.01]} />
              <meshStandardMaterial color="#064e3b" />
            </mesh>
            <mesh position={[0.055, 0.06, 0.132]}>
              <boxGeometry args={[0.048, 0.045, 0.01]} />
              <meshStandardMaterial color="#10b981" />
            </mesh>
            <mesh position={[0.055, 0.06, 0.135]}>
              <boxGeometry args={[0.018, 0.04, 0.01]} />
              <meshStandardMaterial color="#064e3b" />
            </mesh>
          </group>
          {/* Patas articuladas con patitas blancas */}
          {[
            { ref: limbFLRef, pos: [-0.075, 0.20, 0.17] as [number, number, number], front: true },
            { ref: limbFRRef, pos: [0.075, 0.20, 0.17] as [number, number, number], front: true },
            { ref: limbBLRef, pos: [-0.075, 0.20, -0.17] as [number, number, number], front: false },
            { ref: limbBRRef, pos: [0.075, 0.20, -0.17] as [number, number, number], front: false }
          ].map((leg, i) => (
            <group key={`cat-leg-${i}`} ref={leg.ref} position={leg.pos}>
              <mesh position={[0, -0.075, 0]}>
                <boxGeometry args={[0.055, 0.15, 0.055]} />
                <meshStandardMaterial color={flashRed ? '#ff2020' : (leg.front ? '#e58e26' : '#d97706')} />
              </mesh>
              <mesh position={[0, -0.175, 0]}>
                <boxGeometry args={[0.058, 0.05, 0.062]} />
                <meshStandardMaterial color="#ffffff" />
              </mesh>
            </group>
          ))}
          {/* Cola articulada elegante */}
          <group ref={tailRef} position={[0, 0.30, -0.25]} rotation={[0.55, 0, 0]}>
            <mesh position={[0, 0, -0.09]}>
              <boxGeometry args={[0.045, 0.045, 0.18]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#b45309'} />
            </mesh>
            <mesh position={[0, 0.025, -0.21]} rotation={[0.35, 0, 0]}>
              <boxGeometry args={[0.046, 0.046, 0.08]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
          </group>
        </group>
      )}

      {/* 2.6 Hoglin Render Model */}
      {data.type === EntityType.HOGLIN && (
        <group position={[0, 0, 0]}>
          {/* Cuerpo robusto + melena espinosa */}
          <mesh position={[0, 0.65, 0]}>
            <boxGeometry args={[0.88, 0.72, 1.24]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#642020'} />
          </mesh>
          <mesh position={[0, 0.30, 0]}>
            <boxGeometry args={[0.72, 0.08, 1.05]} />
            <meshStandardMaterial color="#3b1010" />
          </mesh>
          {/* Cresta dorsal segmentada */}
          {[-0.38, -0.12, 0.14, 0.38].map((mz, idx) => (
            <mesh key={`hog-mane-${idx}`} position={[0, 1.05, mz]} rotation={[-0.2, 0, 0]}>
              <boxGeometry args={[0.16, 0.16, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#2a0a0a'} />
            </mesh>
          ))}
          {/* Cabeza acorazada + colmillos */}
          <group ref={headGroupRef} position={[0, 0.72, 0.56]}>
            <mesh position={[0, 0.02, 0.14]}>
              <boxGeometry args={[0.64, 0.60, 0.64]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#521717'} />
            </mesh>
            {/* Hocico jabalí con fosas */}
            <mesh position={[0, -0.13, 0.48]}>
              <boxGeometry args={[0.34, 0.22, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#7a2e2e'} />
            </mesh>
            <mesh position={[-0.08, -0.11, 0.562]}>
              <boxGeometry args={[0.055, 0.07, 0.015]} />
              <meshStandardMaterial color="#240808" />
            </mesh>
            <mesh position={[0.08, -0.11, 0.562]}>
              <boxGeometry args={[0.055, 0.07, 0.015]} />
              <meshStandardMaterial color="#240808" />
            </mesh>
            {/* Orejas caídas peludas */}
            <mesh position={[-0.37, 0.10, 0.12]} rotation={[0.1, 0, 0.28]}>
              <boxGeometry args={[0.08, 0.32, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#451212'} />
            </mesh>
            <mesh position={[0.37, 0.10, 0.12]} rotation={[0.1, 0, -0.28]}>
              <boxGeometry args={[0.08, 0.32, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#451212'} />
            </mesh>
            {/* Ojos brillantes + cejas */}
            <mesh position={[-0.22, 0.15, 0.465]}>
              <boxGeometry args={[0.12, 0.05, 0.02]} />
              <meshStandardMaterial color="#2b0909" />
            </mesh>
            <mesh position={[0.22, 0.15, 0.465]}>
              <boxGeometry args={[0.12, 0.05, 0.02]} />
              <meshStandardMaterial color="#2b0909" />
            </mesh>
            <mesh position={[-0.22, 0.09, 0.462]}>
              <boxGeometry args={[0.08, 0.07, 0.02]} />
              <meshStandardMaterial color="#fcd34d" emissive="#b45309" emissiveIntensity={1.6} />
            </mesh>
            <mesh position={[0.22, 0.09, 0.462]}>
              <boxGeometry args={[0.08, 0.07, 0.02]} />
              <meshStandardMaterial color="#fcd34d" emissive="#b45309" emissiveIntensity={1.6} />
            </mesh>
            {/* Colmillos curvos marfil */}
            <mesh position={[-0.23, -0.14, 0.51]} rotation={[-0.25, 0, 0.12]}>
              <boxGeometry args={[0.085, 0.32, 0.085]} />
              <meshStandardMaterial color="#f5f5f4" />
            </mesh>
            <mesh position={[0.23, -0.14, 0.51]} rotation={[-0.25, 0, -0.12]}>
              <boxGeometry args={[0.085, 0.32, 0.085]} />
              <meshStandardMaterial color="#f5f5f4" />
            </mesh>
          </group>
          {/* Cola corta peluda */}
          <group ref={tailRef} position={[0, 0.68, -0.61]}>
            <mesh rotation={[-0.4, 0, 0]}>
              <boxGeometry args={[0.08, 0.22, 0.07]} />
              <meshStandardMaterial color="#3b1010" />
            </mesh>
          </group>
          {/* Patas articuladas con pezuñas negras */}
          {[
            { ref: limbFLRef, pos: [-0.31, 0.44, 0.40] as [number, number, number] },
            { ref: limbFRRef, pos: [0.31, 0.44, 0.40] as [number, number, number] },
            { ref: limbBLRef, pos: [-0.31, 0.44, -0.40] as [number, number, number] },
            { ref: limbBRRef, pos: [0.31, 0.44, -0.40] as [number, number, number] }
          ].map((leg, idx) => (
            <group key={`hogleg-${idx}`} ref={leg.ref} position={leg.pos}>
              <mesh position={[0, -0.18, 0]}>
                <boxGeometry args={[0.22, 0.36, 0.22]} />
                <meshStandardMaterial color={flashRed ? '#ff2020' : '#4a1515'} />
              </mesh>
              <mesh position={[0, -0.40, 0]}>
                <boxGeometry args={[0.23, 0.08, 0.23]} />
                <meshStandardMaterial color="#1f0a0a" />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* 3. Zombie Render Model */}
      {data.type === EntityType.ZOMBIE && (
        <group position={[0, 0, 0]}>
          {/* Cabeza animada con ceño fruncido y marcas de putrefacción */}
          <group ref={headGroupRef} position={[0, 1.14, 0]}>
            <mesh position={[0, 0.20, 0]}>
              <boxGeometry args={[0.40, 0.40, 0.40]} />
              <meshStandardMaterial color={bodyColor} />
            </mesh>
            <mesh position={[0, 0.33, 0.201]}>
              <boxGeometry args={[0.38, 0.08, 0.015]} />
              <meshStandardMaterial color="#1f4d20" />
            </mesh>
            <mesh position={[0.10, 0.29, -0.195]}>
              <boxGeometry args={[0.18, 0.14, 0.02]} />
              <meshStandardMaterial color="#1b4332" />
            </mesh>
            {/* Ojos profundos zombie */}
            <mesh position={[-0.105, 0.23, 0.202]}>
              <boxGeometry args={[0.095, 0.055, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
            <mesh position={[0.105, 0.23, 0.202]}>
              <boxGeometry args={[0.095, 0.055, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
            <mesh position={[-0.105, 0.23, 0.204]}>
              <boxGeometry args={[0.04, 0.045, 0.02]} />
              <meshStandardMaterial color="#4ade80" emissive="#22c55e" emissiveIntensity={0.35} />
            </mesh>
            <mesh position={[0.105, 0.23, 0.204]}>
              <boxGeometry args={[0.04, 0.045, 0.02]} />
              <meshStandardMaterial color="#4ade80" emissive="#22c55e" emissiveIntensity={0.35} />
            </mesh>
            {/* Boca entreabierta */}
            <mesh position={[0, 0.10, 0.202]}>
              <boxGeometry args={[0.14, 0.04, 0.015]} />
              <meshStandardMaterial color="#183619" />
            </mesh>
          </group>
          {/* Camisa turquesa rasgada + costilla visible + cinturón */}
          <mesh position={[0, 0.87, 0]}>
            <boxGeometry args={[0.44, 0.54, 0.24]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#0f766e'} />
          </mesh>
          <mesh position={[0.08, 0.88, 0.123]}>
            <boxGeometry args={[0.16, 0.22, 0.015]} />
            <meshStandardMaterial color={bodyColor} />
          </mesh>
          <mesh position={[0, 0.60, 0]}>
            <boxGeometry args={[0.45, 0.06, 0.25]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          {/* Brazos extendidos animados con mangas */}
          <group ref={armLRef} position={[-0.285, 1.06, 0.02]}>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.13, 0.18, 0.13]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#0f766e'} />
            </mesh>
            <mesh position={[0, -0.26, 0]}>
              <boxGeometry args={[0.125, 0.24, 0.125]} />
              <meshStandardMaterial color={bodyColor} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.285, 1.06, 0.02]}>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.13, 0.18, 0.13]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#0f766e'} />
            </mesh>
            <mesh position={[0, -0.26, 0]}>
              <boxGeometry args={[0.125, 0.24, 0.125]} />
              <meshStandardMaterial color={bodyColor} />
            </mesh>
          </group>
          {/* Piernas articuladas (pantalón índigo y zapatos) */}
          <group ref={limbFLRef} position={[-0.11, 0.56, 0]}>
            <mesh position={[0, -0.24, 0]}>
              <boxGeometry args={[0.16, 0.48, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#1e3a8a'} />
            </mesh>
            <mesh position={[0, -0.52, 0.01]}>
              <boxGeometry args={[0.165, 0.08, 0.18]} />
              <meshStandardMaterial color="#1f2937" />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.11, 0.56, 0]}>
            <mesh position={[0, -0.24, 0]}>
              <boxGeometry args={[0.16, 0.48, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#1e3a8a'} />
            </mesh>
            <mesh position={[0, -0.52, 0.01]}>
              <boxGeometry args={[0.165, 0.08, 0.18]} />
              <meshStandardMaterial color="#1f2937" />
            </mesh>
          </group>
        </group>
      )}

      {/* 3.5 Frozen Zombie Render Model */}
      {data.type === EntityType.FROZEN_ZOMBIE && (
        <group position={[0, 0, 0]}>
          <group ref={headGroupRef} position={[0, 1.14, 0]}>
            <mesh position={[0, 0.20, 0]}>
              <boxGeometry args={[0.40, 0.40, 0.40]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#93c5fd'} />
            </mesh>
            {/* Escarcha y cristales de hielo en la cabeza */}
            <mesh position={[0, 0.39, 0]}>
              <boxGeometry args={[0.42, 0.07, 0.42]} />
              <meshStandardMaterial color="#e0f2fe" />
            </mesh>
            <mesh position={[-0.08, 0.46, 0.04]} rotation={[0.15, 0, 0.2]}>
              <boxGeometry args={[0.09, 0.14, 0.09]} />
              <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.45} transparent opacity={0.85} />
            </mesh>
            <mesh position={[0.10, 0.44, -0.06]} rotation={[-0.1, 0, -0.25]}>
              <boxGeometry args={[0.08, 0.12, 0.08]} />
              <meshStandardMaterial color="#bae6fd" transparent opacity={0.85} />
            </mesh>
            {/* Ojos brillantes gélidos */}
            <mesh position={[-0.105, 0.23, 0.202]}>
              <boxGeometry args={[0.095, 0.055, 0.02]} />
              <meshStandardMaterial color="#0f172a" />
            </mesh>
            <mesh position={[0.105, 0.23, 0.202]}>
              <boxGeometry args={[0.095, 0.055, 0.02]} />
              <meshStandardMaterial color="#0f172a" />
            </mesh>
            <mesh position={[-0.105, 0.23, 0.205]}>
              <boxGeometry args={[0.045, 0.045, 0.02]} />
              <meshStandardMaterial color="#38bdf8" emissive="#7dd3fc" emissiveIntensity={1.1} />
            </mesh>
            <mesh position={[0.105, 0.23, 0.205]}>
              <boxGeometry args={[0.045, 0.045, 0.02]} />
              <meshStandardMaterial color="#38bdf8" emissive="#7dd3fc" emissiveIntensity={1.1} />
            </mesh>
            <mesh position={[0, 0.10, 0.202]}>
              <boxGeometry args={[0.14, 0.04, 0.015]} />
              <meshStandardMaterial color="#1e3a8a" />
            </mesh>
          </group>
          {/* Abrigo invernal desgarrado con cristal helado */}
          <mesh position={[0, 0.87, 0]}>
            <boxGeometry args={[0.45, 0.54, 0.25]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#1d4ed8'} />
          </mesh>
          <mesh position={[0, 1.11, 0]}>
            <boxGeometry args={[0.48, 0.09, 0.27]} />
            <meshStandardMaterial color="#f0f9ff" />
          </mesh>
          <mesh position={[0.12, 0.90, 0.13]} rotation={[0, 0, -0.35]}>
            <boxGeometry args={[0.13, 0.18, 0.06]} />
            <meshStandardMaterial color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={0.35} />
          </mesh>
          <group ref={armLRef} position={[-0.285, 1.06, 0.02]}>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.135, 0.18, 0.135]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#1e40af'} />
            </mesh>
            <mesh position={[0, -0.26, 0]}>
              <boxGeometry args={[0.125, 0.24, 0.125]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#93c5fd'} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.285, 1.06, 0.02]}>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.135, 0.18, 0.135]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#1e40af'} />
            </mesh>
            <mesh position={[0, -0.26, 0]}>
              <boxGeometry args={[0.125, 0.24, 0.125]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#93c5fd'} />
            </mesh>
          </group>
          <group ref={limbFLRef} position={[-0.11, 0.56, 0]}>
            <mesh position={[0, -0.24, 0]}>
              <boxGeometry args={[0.16, 0.48, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#0f172a'} />
            </mesh>
            <mesh position={[0, -0.52, 0.01]}>
              <boxGeometry args={[0.165, 0.08, 0.18]} />
              <meshStandardMaterial color="#e0f2fe" />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.11, 0.56, 0]}>
            <mesh position={[0, -0.24, 0]}>
              <boxGeometry args={[0.16, 0.48, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#0f172a'} />
            </mesh>
            <mesh position={[0, -0.52, 0.01]}>
              <boxGeometry args={[0.165, 0.08, 0.18]} />
              <meshStandardMaterial color="#e0f2fe" />
            </mesh>
          </group>
        </group>
      )}

      {/* 4. Creeper Render Model */}
      {data.type === EntityType.CREEPER && (
        <group position={[0, 0, 0]}>
          {/* Cabeza animada con camuflaje multicapa */}
          <group ref={headGroupRef} position={[0, 0.94, 0]}>
            <mesh position={[0, 0.20, 0]}>
              <boxGeometry args={[0.40, 0.40, 0.40]} />
              <meshStandardMaterial color={bodyColor} emissive={fusePulse ? '#a3e635' : '#000000'} emissiveIntensity={fusePulse ? 0.65 : 0} />
            </mesh>
            {/* Camuflaje hoja/musgo */}
            <mesh position={[0.11, 0.36, 0.10]}>
              <boxGeometry args={[0.14, 0.09, 0.15]} />
              <meshStandardMaterial color="#1e4d1e" />
            </mesh>
            <mesh position={[-0.12, 0.28, -0.14]}>
              <boxGeometry args={[0.13, 0.13, 0.13]} />
              <meshStandardMaterial color="#14532d" />
            </mesh>
            <mesh position={[-0.15, 0.12, 0.11]}>
              <boxGeometry args={[0.11, 0.10, 0.10]} />
              <meshStandardMaterial color="#4ade80" />
            </mesh>
            {/* Rostro icónico con relieve */}
            <mesh position={[-0.105, 0.28, 0.202]}>
              <boxGeometry args={[0.09, 0.09, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
            <mesh position={[0.105, 0.28, 0.202]}>
              <boxGeometry args={[0.09, 0.09, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
            <mesh position={[0, 0.17, 0.202]}>
              <boxGeometry args={[0.12, 0.12, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
            <mesh position={[-0.08, 0.12, 0.202]}>
              <boxGeometry args={[0.07, 0.12, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
            <mesh position={[0.08, 0.12, 0.202]}>
              <boxGeometry args={[0.07, 0.12, 0.02]} />
              <meshStandardMaterial color="#050505" />
            </mesh>
          </group>
          {/* Torso alto con textura camuflaje */}
          <mesh position={[0, 0.58, 0]}>
            <boxGeometry args={[0.31, 0.72, 0.24]} />
            <meshStandardMaterial color={bodyColor} emissive={fusePulse ? '#a3e635' : '#000000'} emissiveIntensity={fusePulse ? 0.5 : 0} />
          </mesh>
          <mesh position={[-0.06, 0.68, 0.122]}>
            <boxGeometry args={[0.12, 0.16, 0.015]} />
            <meshStandardMaterial color="#166534" />
          </mesh>
          <mesh position={[0.07, 0.44, -0.122]}>
            <boxGeometry args={[0.12, 0.18, 0.015]} />
            <meshStandardMaterial color="#14532d" />
          </mesh>
          {/* Patas articuladas con garras oscuras */}
          {[
            { ref: limbFLRef, pos: [-0.13, 0.22, 0.13] as [number, number, number] },
            { ref: limbFRRef, pos: [0.13, 0.22, 0.13] as [number, number, number] },
            { ref: limbBLRef, pos: [-0.13, 0.22, -0.13] as [number, number, number] },
            { ref: limbBRRef, pos: [0.13, 0.22, -0.13] as [number, number, number] }
          ].map((fp, idx) => (
            <group key={`creep-foot-${idx}`} ref={fp.ref} position={fp.pos}>
              <mesh position={[0, -0.09, 0]}>
                <boxGeometry args={[0.15, 0.18, 0.15]} />
                <meshStandardMaterial color={bodyColor} />
              </mesh>
              <mesh position={[0, -0.20, 0]}>
                <boxGeometry args={[0.158, 0.04, 0.158]} />
                <meshStandardMaterial color="#143314" />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* 5. Skeleton Render Model (anatomía ósea + carcaj + Arco 3D) */}
      {data.type === EntityType.SKELETON && (
        <group position={[0, 0, 0]}>
          {/* Cráneo detallado */}
          <group ref={headGroupRef} position={[0, 1.20, 0]}>
            <mesh position={[0, 0.18, 0]}>
              <boxGeometry args={[0.36, 0.36, 0.36]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#d6d3d1'} />
            </mesh>
            <mesh position={[-0.09, 0.22, 0.182]}>
              <boxGeometry args={[0.085, 0.075, 0.02]} />
              <meshStandardMaterial color="#0f0f0f" />
            </mesh>
            <mesh position={[0.09, 0.22, 0.182]}>
              <boxGeometry args={[0.085, 0.075, 0.02]} />
              <meshStandardMaterial color="#0f0f0f" />
            </mesh>
            <mesh position={[0, 0.15, 0.182]}>
              <boxGeometry args={[0.04, 0.05, 0.015]} />
              <meshStandardMaterial color="#1f1f1f" />
            </mesh>
            <mesh position={[0, 0.07, 0.182]}>
              <boxGeometry args={[0.20, 0.045, 0.015]} />
              <meshStandardMaterial color="#404040" />
            </mesh>
          </group>
          {/* Columna + Caja torácica 3D (4 pares de costillas) + Pelvis */}
          <mesh position={[0, 0.89, -0.02]}>
            <boxGeometry args={[0.07, 0.62, 0.07]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#c7c3be'} />
          </mesh>
          <mesh position={[0, 1.15, 0]}>
            <boxGeometry args={[0.32, 0.06, 0.13]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#d6d3d1'} />
          </mesh>
          {[1.05, 0.95, 0.85, 0.75].map((ry, rIdx) => (
            <mesh key={`skel-rib-${rIdx}`} position={[0, ry, 0.01]}>
              <boxGeometry args={[0.28, 0.045, 0.15]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#e5e7eb'} />
            </mesh>
          ))}
          <mesh position={[0, 0.61, 0]}>
            <boxGeometry args={[0.28, 0.08, 0.14]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#bfbfbf'} />
          </mesh>
          {/* Carcaj con flechas a la espalda */}
          <group position={[-0.08, 0.92, -0.12]} rotation={[0.08, 0, -0.35]}>
            <mesh>
              <boxGeometry args={[0.09, 0.34, 0.08]} />
              <meshStandardMaterial color="#6d4c41" />
            </mesh>
            <mesh position={[0, 0.19, 0]}>
              <boxGeometry args={[0.06, 0.08, 0.05]} />
              <meshStandardMaterial color="#f8fafc" />
            </mesh>
          </group>
          {/* Brazos delgados articulados */}
          <group ref={armLRef} position={[-0.19, 1.12, 0.02]}>
            <mesh position={[0, -0.18, 0]}>
              <boxGeometry args={[0.065, 0.36, 0.065]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#c7c3be'} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.19, 1.12, 0.02]}>
            <mesh position={[0, -0.18, 0]}>
              <boxGeometry args={[0.065, 0.36, 0.065]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#c7c3be'} />
            </mesh>
            {/* Arco curvado con cuerda y flecha lista */}
            <group position={[0.02, -0.34, 0.03]} rotation={[Math.PI * 0.45, 0, 0]}>
              <mesh position={[0, 0, 0.03]}>
                <boxGeometry args={[0.04, 0.24, 0.04]} />
                <meshStandardMaterial color="#6d4c41" />
              </mesh>
              <mesh position={[0, 0.16, -0.02]} rotation={[0.42, 0, 0]}>
                <boxGeometry args={[0.035, 0.16, 0.035]} />
                <meshStandardMaterial color="#5d4037" />
              </mesh>
              <mesh position={[0, -0.16, -0.02]} rotation={[-0.42, 0, 0]}>
                <boxGeometry args={[0.035, 0.16, 0.035]} />
                <meshStandardMaterial color="#5d4037" />
              </mesh>
              <mesh position={[0, 0, -0.06]}>
                <boxGeometry args={[0.015, 0.42, 0.015]} />
                <meshStandardMaterial color="#e5e7eb" />
              </mesh>
              <mesh position={[0, 0, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
                <boxGeometry args={[0.02, 0.22, 0.02]} />
                <meshStandardMaterial color="#a16207" />
              </mesh>
            </group>
          </group>
          {/* Piernas articuladas */}
          <group ref={limbFLRef} position={[-0.08, 0.58, 0]}>
            <mesh position={[0, -0.29, 0]}>
              <boxGeometry args={[0.075, 0.58, 0.075]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#c7c3be'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.08, 0.58, 0]}>
            <mesh position={[0, -0.29, 0]}>
              <boxGeometry args={[0.075, 0.58, 0.075]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#c7c3be'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 6. Arrow Projectile Render Model */}
      {data.type === EntityType.ARROW && (
        <group scale={[0.15, 0.15, 0.15]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.1, 0.1, 3.5, 4]} />
            <meshStandardMaterial color="#8b5a2b" />
          </mesh>
          <mesh position={[0, 0, -1.8]}>
            <boxGeometry args={[0.5, 0.5, 0.8]} />
            <meshStandardMaterial color="#fefefe" />
          </mesh>
          <mesh position={[0, 0, 1.8]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.25, 0.6, 4]} />
            <meshStandardMaterial color="#555555" />
          </mesh>
        </group>
      )}

      {/* 7. Wolf Render Model */}
      {data.type === EntityType.WOLF && (
        <group position={[0, 0, 0]}>
          {/* Torso + manto oscuro + collar rojo con medalla dorada */}
          <mesh position={[0, 0.34, -0.02]}>
            <boxGeometry args={[0.28, 0.26, 0.52]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#d1d5db'} />
          </mesh>
          <mesh position={[0, 0.475, -0.04]}>
            <boxGeometry args={[0.24, 0.035, 0.44]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#64748b'} />
          </mesh>
          <mesh position={[0, 0.37, 0.19]}>
            <boxGeometry args={[0.33, 0.31, 0.14]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#e5e7eb'} />
          </mesh>
          <mesh position={[0, 0.36, 0.265]}>
            <boxGeometry args={[0.31, 0.28, 0.045]} />
            <meshStandardMaterial color="#dc2626" />
          </mesh>
          <mesh position={[0, 0.25, 0.29]}>
            <boxGeometry args={[0.06, 0.06, 0.02]} />
            <meshStandardMaterial color="#fbbf24" />
          </mesh>
          {/* Cabeza animada */}
          <group ref={headGroupRef} position={[0, 0.42, 0.31]}>
            <mesh position={[0, 0.03, 0.03]}>
              <boxGeometry args={[0.25, 0.24, 0.24]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#d1d5db'} />
            </mesh>
            <mesh position={[-0.075, 0.07, 0.151]}>
              <boxGeometry args={[0.045, 0.04, 0.015]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0.075, 0.07, 0.151]}>
              <boxGeometry args={[0.045, 0.04, 0.015]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[-0.085, 0.18, -0.01]}>
              <boxGeometry args={[0.065, 0.095, 0.06]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#64748b'} />
            </mesh>
            <mesh position={[0.085, 0.18, -0.01]}>
              <boxGeometry args={[0.065, 0.095, 0.06]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#64748b'} />
            </mesh>
            {/* Hocico largo y nariz */}
            <mesh position={[0, -0.02, 0.185]}>
              <boxGeometry args={[0.12, 0.095, 0.12]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#9ca3af'} />
            </mesh>
            <mesh position={[0, 0.005, 0.248]}>
              <boxGeometry args={[0.05, 0.04, 0.025]} />
              <meshStandardMaterial color="#09090b" />
            </mesh>
          </group>
          {/* Cola esponjosa animada */}
          <group ref={tailRef} position={[0, 0.40, -0.28]} rotation={[-0.45, 0, 0]}>
            <mesh position={[0, 0, -0.10]}>
              <boxGeometry args={[0.085, 0.085, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#9ca3af'} />
            </mesh>
            <mesh position={[0, 0, -0.23]}>
              <boxGeometry args={[0.075, 0.075, 0.07]} />
              <meshStandardMaterial color="#f8fafc" />
            </mesh>
          </group>
          {/* Patas articuladas */}
          {[
            { ref: limbFLRef, pos: [-0.085, 0.24, 0.16] as [number, number, number] },
            { ref: limbFRRef, pos: [0.085, 0.24, 0.16] as [number, number, number] },
            { ref: limbBLRef, pos: [-0.085, 0.24, -0.18] as [number, number, number] },
            { ref: limbBRRef, pos: [0.085, 0.24, -0.18] as [number, number, number] }
          ].map((leg, idx) => (
            <group key={`wolf-leg-${idx}`} ref={leg.ref} position={leg.pos}>
              <mesh position={[0, -0.10, 0]}>
                <boxGeometry args={[0.075, 0.20, 0.075]} />
                <meshStandardMaterial color={flashRed ? '#ff2020' : '#cbd5e1'} />
              </mesh>
              <mesh position={[0, -0.22, 0.01]}>
                <boxGeometry args={[0.08, 0.04, 0.09]} />
                <meshStandardMaterial color="#64748b" />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* 8. Frog Render Model */}
      {data.type === EntityType.FROG && (
        <group position={[0, 0, 0]}>
          {/* Cuerpo anfibio bitono + saco vocal */}
          <mesh position={[0, 0.14, 0]}>
            <boxGeometry args={[0.32, 0.16, 0.32]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#558b2f'} />
          </mesh>
          <mesh position={[0, 0.075, 0.01]}>
            <boxGeometry args={[0.28, 0.05, 0.28]} />
            <meshStandardMaterial color="#ecfccb" />
          </mesh>
          <mesh position={[-0.07, 0.225, -0.04]}>
            <boxGeometry args={[0.09, 0.02, 0.10]} />
            <meshStandardMaterial color="#33691e" />
          </mesh>
          <mesh position={[0.08, 0.225, 0.03]}>
            <boxGeometry args={[0.08, 0.02, 0.08]} />
            <meshStandardMaterial color="#33691e" />
          </mesh>
          <mesh position={[0, 0.09, 0.135]}>
            <boxGeometry args={[0.24, 0.08, 0.09]} />
            <meshStandardMaterial color="#fde68a" />
          </mesh>
          {/* Cabeza/Ojos saltones */}
          <group ref={headGroupRef} position={[0, 0.20, 0.08]}>
            <mesh position={[-0.09, 0.05, 0]}>
              <boxGeometry args={[0.095, 0.095, 0.095]} />
              <meshStandardMaterial color="#fbbf24" />
            </mesh>
            <mesh position={[0.09, 0.05, 0]}>
              <boxGeometry args={[0.095, 0.095, 0.095]} />
              <meshStandardMaterial color="#fbbf24" />
            </mesh>
            <mesh position={[-0.09, 0.05, 0.049]}>
              <boxGeometry args={[0.055, 0.028, 0.01]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0.09, 0.05, 0.049]}>
              <boxGeometry args={[0.055, 0.028, 0.01]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
          </group>
          {/* Patas traseras dobladas y delanteras articuladas */}
          <group ref={limbBLRef} position={[-0.17, 0.11, -0.07]}>
            <mesh position={[0, -0.03, 0]}>
              <boxGeometry args={[0.09, 0.12, 0.19]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#3f6212'} />
            </mesh>
            <mesh position={[-0.02, -0.10, 0.03]}>
              <boxGeometry args={[0.10, 0.02, 0.12]} />
              <meshStandardMaterial color="#65a30d" />
            </mesh>
          </group>
          <group ref={limbBRRef} position={[0.17, 0.11, -0.07]}>
            <mesh position={[0, -0.03, 0]}>
              <boxGeometry args={[0.09, 0.12, 0.19]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#3f6212'} />
            </mesh>
            <mesh position={[0.02, -0.10, 0.03]}>
              <boxGeometry args={[0.10, 0.02, 0.12]} />
              <meshStandardMaterial color="#65a30d" />
            </mesh>
          </group>
          <group ref={limbFLRef} position={[-0.12, 0.10, 0.11]}>
            <mesh position={[0, -0.05, 0]}>
              <boxGeometry args={[0.055, 0.10, 0.055]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#65a30d'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.12, 0.10, 0.11]}>
            <mesh position={[0, -0.05, 0]}>
              <boxGeometry args={[0.055, 0.10, 0.055]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#65a30d'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 9. Enderman Render Model */}
      {data.type === EntityType.ENDERMAN && (
        <group position={[0, 0, 0]} scale={[0.85, 1.15, 0.85]}>
          {/* Cabeza y mandíbula articulada */}
          <group ref={headGroupRef} position={[0, 2.22, 0]}>
            <mesh position={[0, 0.16, 0]}>
              <boxGeometry args={[0.32, 0.30, 0.32]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#141414'} />
            </mesh>
            <mesh position={[0, 0.02, 0.01]}>
              <boxGeometry args={[0.28, 0.06, 0.28]} />
              <meshStandardMaterial color="#09090b" />
            </mesh>
            {/* Ojos púrpura resplandecientes con pupila */}
            <mesh position={[-0.085, 0.16, 0.162]}>
              <boxGeometry args={[0.09, 0.028, 0.01]} />
              <meshStandardMaterial color="#d500f9" emissive="#d500f9" emissiveIntensity={2.8} />
            </mesh>
            <mesh position={[-0.085, 0.16, 0.166]}>
              <boxGeometry args={[0.035, 0.028, 0.01]} />
              <meshStandardMaterial color="#fae8ff" emissive="#ffffff" emissiveIntensity={3.0} />
            </mesh>
            <mesh position={[0.085, 0.16, 0.162]}>
              <boxGeometry args={[0.09, 0.028, 0.01]} />
              <meshStandardMaterial color="#d500f9" emissive="#d500f9" emissiveIntensity={2.8} />
            </mesh>
            <mesh position={[0.085, 0.16, 0.166]}>
              <boxGeometry args={[0.035, 0.028, 0.01]} />
              <meshStandardMaterial color="#fae8ff" emissive="#ffffff" emissiveIntensity={3.0} />
            </mesh>
          </group>
          {/* Torso anguloso + núcleo del Vacío */}
          <mesh position={[0, 1.80, 0]}>
            <boxGeometry args={[0.28, 0.80, 0.16]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#18181b'} />
          </mesh>
          <mesh position={[0, 2.12, 0]}>
            <boxGeometry args={[0.38, 0.14, 0.19]} />
            <meshStandardMaterial color="#1f1f23" />
          </mesh>
          <mesh position={[0, 1.88, 0.084]}>
            <boxGeometry args={[0.09, 0.16, 0.01]} />
            <meshStandardMaterial color="#7e22ce" emissive="#a855f7" emissiveIntensity={1.4} />
          </mesh>
          {/* Brazos larguísimos articulados */}
          <group ref={armLRef} position={[-0.22, 2.12, 0]}>
            <mesh position={[0, -0.66, 0]}>
              <boxGeometry args={[0.06, 1.32, 0.06]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#141414'} />
            </mesh>
            <mesh position={[0, -0.65, 0]}>
              <boxGeometry args={[0.075, 0.06, 0.075]} />
              <meshStandardMaterial color="#581c87" />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.22, 2.12, 0]}>
            <mesh position={[0, -0.66, 0]}>
              <boxGeometry args={[0.06, 1.32, 0.06]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#141414'} />
            </mesh>
            <mesh position={[0, -0.65, 0]}>
              <boxGeometry args={[0.075, 0.06, 0.075]} />
              <meshStandardMaterial color="#581c87" />
            </mesh>
          </group>
          {/* Piernas larguísimas articuladas */}
          <group ref={limbFLRef} position={[-0.08, 1.38, 0]}>
            <mesh position={[0, -0.69, 0]}>
              <boxGeometry args={[0.06, 1.38, 0.06]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#111111'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.08, 1.38, 0]}>
            <mesh position={[0, -0.69, 0]}>
              <boxGeometry args={[0.06, 1.38, 0.06]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#111111'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 10. Zombified Piglin Render Model */}
      {data.type === EntityType.ZOMBIFIED_PIGLIN && (
        <group position={[0, 0, 0]}>
          {/* Cabeza asimétrica (flesh rosa + parche verde y hueso) */}
          <group ref={headGroupRef} position={[0, 1.14, 0]}>
            <mesh position={[0, 0.21, 0]}>
              <boxGeometry args={[0.42, 0.40, 0.40]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f06292'} />
            </mesh>
            <mesh position={[-0.11, 0.22, 0.16]}>
              <boxGeometry args={[0.21, 0.28, 0.10]} />
              <meshStandardMaterial color="#4d7c0f" />
            </mesh>
            <mesh position={[-0.13, 0.31, 0.205]}>
              <boxGeometry args={[0.10, 0.09, 0.02]} />
              <meshStandardMaterial color="#e7e5e4" />
            </mesh>
            {/* Orejas caídas (una sana y una verde) */}
            <mesh position={[-0.22, 0.23, 0.02]} rotation={[0, 0, 0.26]}>
              <boxGeometry args={[0.05, 0.18, 0.14]} />
              <meshStandardMaterial color="#4d7c0f" />
            </mesh>
            <mesh position={[0.22, 0.23, 0.02]} rotation={[0, 0, -0.26]}>
              <boxGeometry args={[0.05, 0.18, 0.14]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#ec407a'} />
            </mesh>
            {/* Hocico y colmillos */}
            <mesh position={[0, 0.12, 0.215]}>
              <boxGeometry args={[0.20, 0.12, 0.06]} />
              <meshStandardMaterial color="#db2777" />
            </mesh>
            <mesh position={[-0.095, 0.06, 0.23]}>
              <boxGeometry args={[0.035, 0.07, 0.035]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[0.095, 0.06, 0.23]}>
              <boxGeometry args={[0.035, 0.07, 0.035]} />
              <meshStandardMaterial color="#ffffff" />
            </mesh>
            <mesh position={[-0.11, 0.25, 0.212]}>
              <boxGeometry args={[0.07, 0.045, 0.015]} />
              <meshStandardMaterial color="#fef08a" emissive="#ca8a04" emissiveIntensity={0.6} />
            </mesh>
            <mesh position={[0.11, 0.25, 0.212]}>
              <boxGeometry args={[0.07, 0.045, 0.015]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
          </group>
          {/* Torso con parche podrido y taparrabos */}
          <mesh position={[0, 0.87, 0]}>
            <boxGeometry args={[0.44, 0.54, 0.24]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#f48fb1'} />
          </mesh>
          <mesh position={[0.08, 0.90, 0.122]}>
            <boxGeometry args={[0.18, 0.22, 0.015]} />
            <meshStandardMaterial color="#4d7c0f" />
          </mesh>
          <mesh position={[0, 0.58, 0]}>
            <boxGeometry args={[0.46, 0.14, 0.26]} />
            <meshStandardMaterial color="#78350f" />
          </mesh>
          {/* Brazos articulados + brazalete dorado + Espada de Oro 3D */}
          <group ref={armLRef} position={[-0.28, 1.06, 0]}>
            <mesh position={[0, -0.22, 0]}>
              <boxGeometry args={[0.13, 0.44, 0.13]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#4d7c0f'} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.28, 1.06, 0]}>
            <mesh position={[0, -0.22, 0]}>
              <boxGeometry args={[0.13, 0.44, 0.13]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f06292'} />
            </mesh>
            <mesh position={[0, -0.34, 0]}>
              <boxGeometry args={[0.145, 0.07, 0.145]} />
              <meshStandardMaterial color="#f59e0b" />
            </mesh>
            {/* Espada de Oro con guarda */}
            <group position={[0.02, -0.42, 0.22]} rotation={[0.45, 0, 0]}>
              <mesh position={[0, 0, -0.14]}>
                <boxGeometry args={[0.04, 0.04, 0.10]} />
                <meshStandardMaterial color="#78350f" />
              </mesh>
              <mesh position={[0, 0, -0.07]}>
                <boxGeometry args={[0.14, 0.045, 0.035]} />
                <meshStandardMaterial color="#f59e0b" />
              </mesh>
              <mesh position={[0, 0, 0.12]}>
                <boxGeometry args={[0.055, 0.025, 0.34]} />
                <meshStandardMaterial color="#fcd34d" emissive="#b45309" emissiveIntensity={0.45} />
              </mesh>
            </group>
          </group>
          {/* Piernas articuladas */}
          <group ref={limbFLRef} position={[-0.10, 0.56, 0]}>
            <mesh position={[0, -0.28, 0]}>
              <boxGeometry args={[0.16, 0.56, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f06292'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.10, 0.56, 0]}>
            <mesh position={[0, -0.28, 0]}>
              <boxGeometry args={[0.16, 0.56, 0.16]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#4d7c0f'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 11. Iron Golem Render Model */}
      {data.type === EntityType.IRON_GOLEM && (
        <group position={[0, 0, 0]} scale={[1.2, 1.2, 1.2]}>
          {/* Torso masivo acorazado + hombreras + enredaderas + amapola roja */}
          <mesh position={[0, 1.18, 0]}>
            <boxGeometry args={[0.82, 0.80, 0.50]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#eceff1'} roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.78, 0]}>
            <boxGeometry args={[0.64, 0.14, 0.40]} />
            <meshStandardMaterial color="#90a4ae" />
          </mesh>
          {/* Enredadera y amapola en el pecho */}
          <mesh position={[-0.10, 1.16, 0.256]}>
            <boxGeometry args={[0.56, 0.36, 0.015]} />
            <meshStandardMaterial color="#4caf50" />
          </mesh>
          <mesh position={[0.20, 1.06, 0.27]}>
            <boxGeometry args={[0.04, 0.12, 0.02]} />
            <meshStandardMaterial color="#2e7d32" />
          </mesh>
          <mesh position={[0.20, 1.14, 0.275]}>
            <boxGeometry args={[0.10, 0.10, 0.03]} />
            <meshStandardMaterial color="#e53935" />
          </mesh>
          {/* Cabeza animada */}
          <group ref={headGroupRef} position={[0, 1.56, 0.08]}>
            <mesh position={[0, 0.16, 0]}>
              <boxGeometry args={[0.32, 0.34, 0.32]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#eceff1'} />
            </mesh>
            <mesh position={[0, 0.23, 0.165]}>
              <boxGeometry args={[0.28, 0.055, 0.02]} />
              <meshStandardMaterial color="#78909c" />
            </mesh>
            <mesh position={[0, 0.06, 0.175]}>
              <boxGeometry args={[0.075, 0.16, 0.075]} />
              <meshStandardMaterial color="#cfd8dc" />
            </mesh>
            <mesh position={[-0.075, 0.14, 0.163]}>
              <boxGeometry args={[0.05, 0.05, 0.015]} />
              <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={0.8} />
            </mesh>
            <mesh position={[0.075, 0.14, 0.163]}>
              <boxGeometry args={[0.05, 0.05, 0.015]} />
              <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={0.8} />
            </mesh>
          </group>
          {/* Brazos enormes articulados con hombreras y antebrazos */}
          <group ref={armLRef} position={[-0.51, 1.44, 0.02]}>
            <mesh position={[0, -0.02, 0]}>
              <boxGeometry args={[0.22, 0.22, 0.26]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#b0bec5'} />
            </mesh>
            <mesh position={[0, -0.52, 0]}>
              <boxGeometry args={[0.19, 1.00, 0.20]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#cfd8dc'} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.51, 1.44, 0.02]}>
            <mesh position={[0, -0.02, 0]}>
              <boxGeometry args={[0.22, 0.22, 0.26]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#b0bec5'} />
            </mesh>
            <mesh position={[0, -0.52, 0]}>
              <boxGeometry args={[0.19, 1.00, 0.20]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#cfd8dc'} />
            </mesh>
          </group>
          {/* Piernas gruesas articuladas */}
          <group ref={limbFLRef} position={[-0.20, 0.72, 0]}>
            <mesh position={[0, -0.36, 0]}>
              <boxGeometry args={[0.22, 0.72, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#b0bec5'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.20, 0.72, 0]}>
            <mesh position={[0, -0.36, 0]}>
              <boxGeometry args={[0.22, 0.72, 0.22]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#b0bec5'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 12. Snow Skeleton (Stray) Render Model */}
      {data.type === EntityType.SNOW_SKELETON && (
        <group position={[0, 0, 0]}>
          {/* Cabeza con capucha desgarrada y ojos glaciales */}
          <group ref={headGroupRef} position={[0, 1.20, 0]}>
            <mesh position={[0, 0.18, 0]}>
              <boxGeometry args={[0.35, 0.35, 0.35]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#93c5fd'} />
            </mesh>
            <mesh position={[0, 0.22, -0.02]}>
              <boxGeometry args={[0.41, 0.34, 0.40]} />
              <meshStandardMaterial color="#334155" transparent opacity={0.88} />
            </mesh>
            <mesh position={[-0.085, 0.21, 0.178]}>
              <boxGeometry args={[0.08, 0.055, 0.02]} />
              <meshStandardMaterial color="#00e5ff" emissive="#00e5ff" emissiveIntensity={1.8} />
            </mesh>
            <mesh position={[0.085, 0.21, 0.178]}>
              <boxGeometry args={[0.08, 0.055, 0.02]} />
              <meshStandardMaterial color="#00e5ff" emissive="#00e5ff" emissiveIntensity={1.8} />
            </mesh>
          </group>
          {/* Columna, costillas heladas y capa desgarrada */}
          <mesh position={[0, 0.89, -0.02]}>
            <boxGeometry args={[0.07, 0.62, 0.07]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#94a3b8'} />
          </mesh>
          {[1.05, 0.95, 0.85, 0.75].map((ry, rIdx) => (
            <mesh key={`stray-rib-${rIdx}`} position={[0, ry, 0.01]}>
              <boxGeometry args={[0.28, 0.045, 0.14]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#bfdbfe'} />
            </mesh>
          ))}
          <mesh position={[0, 1.13, -0.02]}>
            <boxGeometry args={[0.36, 0.12, 0.22]} />
            <meshStandardMaterial color="#475569" />
          </mesh>
          <mesh position={[0, 0.85, -0.10]}>
            <boxGeometry args={[0.30, 0.55, 0.04]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
          {/* Brazos y Arco Helado */}
          <group ref={armLRef} position={[-0.19, 1.12, 0.02]}>
            <mesh position={[0, -0.18, 0]}>
              <boxGeometry args={[0.065, 0.36, 0.065]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#94a3b8'} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.19, 1.12, 0.02]}>
            <mesh position={[0, -0.18, 0]}>
              <boxGeometry args={[0.065, 0.36, 0.065]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#94a3b8'} />
            </mesh>
            <group position={[0.02, -0.34, 0.03]} rotation={[Math.PI * 0.45, 0, 0]}>
              <mesh position={[0, 0, 0.03]}>
                <boxGeometry args={[0.04, 0.24, 0.04]} />
                <meshStandardMaterial color="#38bdf8" />
              </mesh>
              <mesh position={[0, 0.16, -0.02]} rotation={[0.42, 0, 0]}>
                <boxGeometry args={[0.035, 0.16, 0.035]} />
                <meshStandardMaterial color="#475569" />
              </mesh>
              <mesh position={[0, -0.16, -0.02]} rotation={[-0.42, 0, 0]}>
                <boxGeometry args={[0.035, 0.16, 0.035]} />
                <meshStandardMaterial color="#475569" />
              </mesh>
              <mesh position={[0, 0, -0.06]}>
                <boxGeometry args={[0.015, 0.42, 0.015]} />
                <meshStandardMaterial color="#a5f3fc" />
              </mesh>
            </group>
          </group>
          {/* Piernas articuladas */}
          <group ref={limbFLRef} position={[-0.08, 0.58, 0]}>
            <mesh position={[0, -0.29, 0]}>
              <boxGeometry args={[0.075, 0.58, 0.075]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#94a3b8'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.08, 0.58, 0]}>
            <mesh position={[0, -0.29, 0]}>
              <boxGeometry args={[0.075, 0.58, 0.075]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#94a3b8'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 13. Swamp Skeleton (Bogged) Render Model */}
      {data.type === EntityType.SWAMP_SKELETON && (
        <group position={[0, 0, 0]}>
          {/* Cráneo musgoso con hongos 3D */}
          <group ref={headGroupRef} position={[0, 1.20, 0]}>
            <mesh position={[0, 0.18, 0]}>
              <boxGeometry args={[0.35, 0.35, 0.35]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#7cb342'} />
            </mesh>
            {/* Hongo rojo y hongo marrón en el cráneo */}
            <mesh position={[0.08, 0.37, -0.04]}>
              <boxGeometry args={[0.04, 0.06, 0.04]} />
              <meshStandardMaterial color="#d6d3d1" />
            </mesh>
            <mesh position={[0.08, 0.41, -0.04]}>
              <boxGeometry args={[0.13, 0.05, 0.13]} />
              <meshStandardMaterial color="#dc2626" />
            </mesh>
            <mesh position={[-0.08, 0.37, 0.06]}>
              <boxGeometry args={[0.09, 0.05, 0.09]} />
              <meshStandardMaterial color="#854d0e" />
            </mesh>
            <mesh position={[-0.085, 0.21, 0.178]}>
              <boxGeometry args={[0.08, 0.075, 0.02]} />
              <meshStandardMaterial color="#1c1917" />
            </mesh>
            <mesh position={[0.085, 0.21, 0.178]}>
              <boxGeometry args={[0.08, 0.075, 0.02]} />
              <meshStandardMaterial color="#1c1917" />
            </mesh>
          </group>
          {/* Costillas musgosas + lianas colgantes */}
          <mesh position={[0, 0.89, -0.02]}>
            <boxGeometry args={[0.07, 0.62, 0.07]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#65a30d'} />
          </mesh>
          {[1.05, 0.95, 0.85, 0.75].map((ry, rIdx) => (
            <mesh key={`bogged-rib-${rIdx}`} position={[0, ry, 0.01]}>
              <boxGeometry args={[0.28, 0.045, 0.14]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#84cc16'} />
            </mesh>
          ))}
          <mesh position={[-0.12, 0.78, 0.09]}>
            <boxGeometry args={[0.04, 0.34, 0.03]} />
            <meshStandardMaterial color="#365314" />
          </mesh>
          {/* Brazos y Arco Musgoso */}
          <group ref={armLRef} position={[-0.19, 1.12, 0.02]}>
            <mesh position={[0, -0.18, 0]}>
              <boxGeometry args={[0.065, 0.36, 0.065]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#7cb342'} />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.19, 1.12, 0.02]}>
            <mesh position={[0, -0.18, 0]}>
              <boxGeometry args={[0.065, 0.36, 0.065]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#7cb342'} />
            </mesh>
            <group position={[0.02, -0.34, 0.03]} rotation={[Math.PI * 0.45, 0, 0]}>
              <mesh position={[0, 0, 0.03]}>
                <boxGeometry args={[0.04, 0.24, 0.04]} />
                <meshStandardMaterial color="#3f6212" />
              </mesh>
              <mesh position={[0, 0.16, -0.02]} rotation={[0.42, 0, 0]}>
                <boxGeometry args={[0.035, 0.16, 0.035]} />
                <meshStandardMaterial color="#365314" />
              </mesh>
              <mesh position={[0, -0.16, -0.02]} rotation={[-0.42, 0, 0]}>
                <boxGeometry args={[0.035, 0.16, 0.035]} />
                <meshStandardMaterial color="#365314" />
              </mesh>
              <mesh position={[0, 0, -0.06]}>
                <boxGeometry args={[0.015, 0.42, 0.015]} />
                <meshStandardMaterial color="#bef264" />
              </mesh>
            </group>
          </group>
          {/* Piernas musgosas articuladas */}
          <group ref={limbFLRef} position={[-0.08, 0.58, 0]}>
            <mesh position={[0, -0.29, 0]}>
              <boxGeometry args={[0.075, 0.58, 0.075]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#65a30d'} />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.08, 0.58, 0]}>
            <mesh position={[0, -0.29, 0]}>
              <boxGeometry args={[0.075, 0.58, 0.075]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#65a30d'} />
            </mesh>
          </group>
        </group>
      )}

      {/* 14. Chicken Render Model */}
      {data.type === EntityType.CHICKEN && (
        <group position={[0, 0, 0]}>
          {/* Cuerpo emplumado + abanico de cola */}
          <mesh position={[0, 0.28, 0]}>
            <boxGeometry args={[0.30, 0.26, 0.38]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#ffffff'} />
          </mesh>
          <mesh position={[0, 0.37, -0.22]} rotation={[0.45, 0, 0]}>
            <boxGeometry args={[0.16, 0.14, 0.09]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#e2e8f0'} />
          </mesh>
          {/* Cabeza animada con cresta doble, pico doble y barbilla roja */}
          <group ref={headGroupRef} position={[0, 0.38, 0.15]}>
            <mesh position={[0, 0.10, 0.02]}>
              <boxGeometry args={[0.19, 0.22, 0.19]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#ffffff'} />
            </mesh>
            <mesh position={[0, 0.23, 0.03]}>
              <boxGeometry args={[0.04, 0.07, 0.13]} />
              <meshStandardMaterial color="#e53935" />
            </mesh>
            <mesh position={[0, 0.26, 0.01]}>
              <boxGeometry args={[0.04, 0.04, 0.06]} />
              <meshStandardMaterial color="#dc2626" />
            </mesh>
            <mesh position={[-0.06, 0.14, 0.116]}>
              <boxGeometry args={[0.035, 0.035, 0.01]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0.06, 0.14, 0.116]}>
              <boxGeometry args={[0.035, 0.035, 0.01]} />
              <meshStandardMaterial color="#111111" />
            </mesh>
            <mesh position={[0, 0.095, 0.145]}>
              <boxGeometry args={[0.11, 0.04, 0.09]} />
              <meshStandardMaterial color="#fbbf24" />
            </mesh>
            <mesh position={[0, 0.06, 0.135]}>
              <boxGeometry args={[0.09, 0.03, 0.07]} />
              <meshStandardMaterial color="#f59e0b" />
            </mesh>
            <mesh position={[0, 0.005, 0.10]}>
              <boxGeometry args={[0.06, 0.08, 0.045]} />
              <meshStandardMaterial color="#e53935" />
            </mesh>
          </group>
          {/* Pecho con plumas suaves */}
          <mesh position={[0, 0.25, 0.195]}>
            <boxGeometry args={[0.24, 0.18, 0.03]} />
            <meshStandardMaterial color={flashRed ? '#ff2020' : '#f8fafc'} />
          </mesh>
          {/* Alas que aletean al caer o caminar */}
          <group ref={armLRef} position={[-0.155, 0.36, 0]}>
            <mesh position={[-0.02, -0.09, 0]}>
              <boxGeometry args={[0.045, 0.18, 0.24]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f1f5f9'} />
            </mesh>
            <mesh position={[-0.025, -0.11, -0.06]}>
              <boxGeometry args={[0.04, 0.12, 0.12]} />
              <meshStandardMaterial color="#cbd5e1" />
            </mesh>
          </group>
          <group ref={armRRef} position={[0.155, 0.36, 0]}>
            <mesh position={[0.02, -0.09, 0]}>
              <boxGeometry args={[0.045, 0.18, 0.24]} />
              <meshStandardMaterial color={flashRed ? '#ff2020' : '#f1f5f9'} />
            </mesh>
            <mesh position={[0.025, -0.11, -0.06]}>
              <boxGeometry args={[0.04, 0.12, 0.12]} />
              <meshStandardMaterial color="#cbd5e1" />
            </mesh>
          </group>
          {/* Patas naranjas articuladas */}
          <group ref={limbFLRef} position={[-0.065, 0.15, 0]}>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.035, 0.14, 0.035]} />
              <meshStandardMaterial color="#fbbf24" />
            </mesh>
            <mesh position={[0, -0.14, 0.025]}>
              <boxGeometry args={[0.07, 0.02, 0.08]} />
              <meshStandardMaterial color="#f59e0b" />
            </mesh>
          </group>
          <group ref={limbFRRef} position={[0.065, 0.15, 0]}>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[0.035, 0.14, 0.035]} />
              <meshStandardMaterial color="#fbbf24" />
            </mesh>
            <mesh position={[0, -0.14, 0.025]}>
              <boxGeometry args={[0.07, 0.02, 0.08]} />
              <meshStandardMaterial color="#f59e0b" />
            </mesh>
          </group>
        </group>
      )}
    </group>
  );
});

const SHARED_BOX_GEOMETRY = new THREE.BoxGeometry(1, 1, 1);
const EMPTY_CHUNK_COLORS: Record<string, string> = {};
const COLOR_SCRATCH = new THREE.Color();
let _cachedWhiteBlockMaterial: THREE.MeshLambertMaterial | null = null;
const getWhiteBlockMaterial = (): THREE.MeshLambertMaterial => {
  if (_cachedWhiteBlockMaterial) return _cachedWhiteBlockMaterial;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 16, 16);
    // Subtle voxel grain in near-white values so instanceColor hue renders pure & crisp
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 16; y++) {
        const edge = x === 0 || y === 0 || x === 15 || y === 15;
        const hash = Math.abs(Math.sin((x + 1) * 12.9898 + (y + 1) * 78.233) * 43758.5453) % 1;
        const shade = edge ? 232 : (238 + Math.floor(hash * 18));
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  _cachedWhiteBlockMaterial = new THREE.MeshLambertMaterial({ map: tex });
  return _cachedWhiteBlockMaterial;
};

const ColoredChunkLayer = React.memo<{
  instances: number[];
  colors: string[];
  onInteraction: (p: THREE.Vector3, n: THREE.Vector3, clientX: number, clientY: number, button?: number) => void;
  cx: number;
  cz: number;
}>(({ instances, colors, onInteraction, cx, cz }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const count = instances.length / 3;
  const maxCapRef = useRef(64);
  const prevKeyRef = useRef('');
  const layerKey = `${cx},${cz},colored`;
  if (prevKeyRef.current !== layerKey) {
    prevKeyRef.current = layerKey;
    maxCapRef.current = 64;
  }
  const targetCap = Math.max(64, Math.ceil(Math.max(1, count) / 128) * 128);
  if (targetCap > maxCapRef.current) {
    maxCapRef.current = targetCap;
  }
  const capacity = maxCapRef.current;

  const material = useMemo(() => getWhiteBlockMaterial(), []);
  const meshArgs = useMemo(
    () => [SHARED_BOX_GEOMETRY, material as THREE.Material, capacity] as const,
    [material, capacity]
  );

  useEffect(() => {
    const m = meshRef.current;
    return () => {
      m?.dispose?.();
    };
  }, [meshArgs]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    for (let i = 0; i < count; i++) {
      const x = instances[i * 3];
      const y = instances[i * 3 + 1];
      const z = instances[i * 3 + 2];
      CHUNK_DUMMY.position.set(x, y, z);
      CHUNK_DUMMY.rotation.set(0, 0, 0);
      CHUNK_DUMMY.scale.set(1, 1, 1);
      CHUNK_DUMMY.updateMatrix();
      mesh.setMatrixAt(i, CHUNK_DUMMY.matrix);
      COLOR_SCRATCH.set(colors[i] || '#ffffff');
      mesh.setColorAt(i, COLOR_SCRATCH);
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.computeBoundingSphere();
    if (mesh.boundingSphere) {
      mesh.boundingSphere.radius += 1.0;
    }
  }, [instances, colors, count, cx, cz, capacity]);

  return (
    <instancedMesh
      ref={meshRef}
      args={meshArgs}
      frustumCulled={true}
      onPointerDown={(e) => {
        e.stopPropagation();
        const intersect = e.intersections[0];
        if (intersect && intersect.face) {
          onInteraction(intersect.point, intersect.face.normal, e.clientX, e.clientY, e.button);
        }
      }}
    />
  );
});

const DoorStateContext = React.createContext<Record<string, boolean>>(EMPTY_OPEN_DOORS);

const ChunkLayer = React.memo<{ 
  type: BlockType; 
  instances: number[]; 
  onInteraction: (p: THREE.Vector3, n: THREE.Vector3, clientX: number, clientY: number, button?: number) => void;
  cx: number;
  cz: number;
  openDoors: Record<string, boolean>;
  doorAxes: Record<string, boolean>;
  bedRots?: Record<string, number>;
  currentBlockRef: React.MutableRefObject<BlockType>;
  textureRevision?: number;
}>(({ type, instances, onInteraction, cx, cz, openDoors, doorAxes, bedRots, currentBlockRef, textureRevision = 0 }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const count = instances.length / 3;
  // Monotonic capacity per (cx, cz, type) bucket so breaking a block NEVER tears down/recreates the InstancedMesh
  const maxCapRef = useRef(128);
  const prevLayerKeyRef = useRef('');
  const layerKey = `${cx},${cz},${type}`;
  if (prevLayerKeyRef.current !== layerKey) {
    prevLayerKeyRef.current = layerKey;
    maxCapRef.current = 128;
  }
  const targetCap = Math.max(128, Math.ceil(Math.max(1, count) / 256) * 256);
  if (targetCap > maxCapRef.current) {
    maxCapRef.current = targetCap;
  }
  const capacity = maxCapRef.current;

  useLayoutEffect(() => {
    if (meshRef.current) {
      for (let i = 0; i < count; i++) {
        const x = instances[i * 3];
        const y = instances[i * 3 + 1];
        const z = instances[i * 3 + 2];
        CHUNK_DUMMY.position.set(x, y, z);
        CHUNK_DUMMY.rotation.set(0, 0, 0);
        if (type === BlockType.MUSHROOM_RED || type === BlockType.MUSHROOM_BROWN || type === BlockType.FLOWER_RED || type === BlockType.FLOWER_YELLOW) {
          CHUNK_DUMMY.position.y -= 0.35;
          CHUNK_DUMMY.scale.set(0.5, 0.5, 0.5);
        } else if (type === BlockType.TORCH) {
          CHUNK_DUMMY.position.y -= 0.16;
          CHUNK_DUMMY.scale.set(0.16, 0.68, 0.16);
        } else if (type === BlockType.BED || type === BlockType.BED_HEAD) {
          const rotVal = bedRots ? (bedRots[`${x},${y},${z}`] ?? (type === BlockType.BED ? 999 : 0)) : 0;
          CHUNK_DUMMY.position.set(x, y - 0.21875, z);
          if (rotVal === 999) {
            CHUNK_DUMMY.rotation.set(0, 0, 0);
            CHUNK_DUMMY.scale.set(0.92, 0.5625, 0.92);
          } else {
            CHUNK_DUMMY.rotation.set(0, rotVal, 0);
            CHUNK_DUMMY.scale.set(0.94, 0.5625, 1.0);
          }
        } else if (type === BlockType.DOOR) {
          const coordKey = `${x},${y},${z}`;
          const isOpen = !!openDoors[coordKey];
          const axisZ = !!doorAxes[coordKey];
          // Keep door scale consistent on local X (1.0) & Z (0.16) so 90deg rotation never cancels out!
          CHUNK_DUMMY.scale.set(1.0, 2.0, 0.16);
          if (axisZ) {
            if (isOpen) {
              CHUNK_DUMMY.position.set(x, y + 0.5, z - 0.41);
              CHUNK_DUMMY.rotation.set(0, 0, 0);
            } else {
              CHUNK_DUMMY.position.set(x, y + 0.5, z);
              CHUNK_DUMMY.rotation.set(0, Math.PI / 2, 0);
            }
          } else {
            if (isOpen) {
              CHUNK_DUMMY.position.set(x - 0.41, y + 0.5, z);
              CHUNK_DUMMY.rotation.set(0, Math.PI / 2, 0);
            } else {
              CHUNK_DUMMY.position.set(x, y + 0.5, z);
              CHUNK_DUMMY.rotation.set(0, 0, 0);
            }
          }
        } else if (type === BlockType.CACTUS) {
          CHUNK_DUMMY.scale.set(0.875, 1, 0.875);
        } else if (type === BlockType.SUGAR_CANE || type === BlockType.BAMBOO) {
          CHUNK_DUMMY.scale.set(0.75, 1, 0.75);
        } else if (type === BlockType.SNOW_LAYER) {
          CHUNK_DUMMY.position.y -= 0.375;
          CHUNK_DUMMY.scale.set(1.0, 0.25, 1.0);
        } else if (type === BlockType.ICE_LANTERN || type === BlockType.XMAS_CANDY_LANTERN) {
          CHUNK_DUMMY.position.y -= 0.08;
          CHUNK_DUMMY.scale.set(0.56, 0.84, 0.56);
        } else if (type === BlockType.XMAS_GIFT_BOX || type === BlockType.XMAS_GIFT_GOLD) {
          CHUNK_DUMMY.position.y -= 0.14;
          CHUNK_DUMMY.scale.set(0.72, 0.72, 0.72);
        } else if (type === BlockType.XMAS_WREATH || type === BlockType.XMAS_LIGHTS || type === BlockType.XMAS_GARLAND || type === BlockType.XMAS_STOCKING) {
          CHUNK_DUMMY.scale.set(0.78, 0.78, 0.24);
        } else if (type === BlockType.XMAS_TREE_DECOR) {
          CHUNK_DUMMY.position.y += 0.12;
          CHUNK_DUMMY.scale.set(0.84, 1.24, 0.84);
        } else if (type === BlockType.XMAS_SNOWMAN_DECOR) {
          CHUNK_DUMMY.position.y -= 0.04;
          CHUNK_DUMMY.scale.set(0.66, 0.92, 0.66);
        } else if (type === BlockType.FROST_CRYSTAL_CLUSTER) {
          CHUNK_DUMMY.position.y -= 0.15;
          CHUNK_DUMMY.scale.set(0.52, 0.70, 0.52);
        } else if (type === BlockType.CANDY_COIN_TOKEN) {
          CHUNK_DUMMY.position.y -= 0.18;
          CHUNK_DUMMY.scale.set(0.55, 0.55, 0.18);
        } else {
          CHUNK_DUMMY.scale.set(1, 1, 1);
        }
        CHUNK_DUMMY.updateMatrix();
        meshRef.current.setMatrixAt(i, CHUNK_DUMMY.matrix);
      }
      meshRef.current.count = count;
      meshRef.current.instanceMatrix.needsUpdate = true;
      meshRef.current.computeBoundingSphere();
      if (meshRef.current.boundingSphere) {
        meshRef.current.boundingSphere.radius += 1.0;
      }
    }
  }, [instances, count, type, cx, cz, openDoors, doorAxes, bedRots]);

  const material = useMemo(
    () => TextureCache.getMaterial(type) || new THREE.MeshLambertMaterial({ color: BLOCK_COLORS[type] || '#ffffff' }),
    [type, textureRevision]
  );

  const meshArgs = useMemo(
    () => [SHARED_BOX_GEOMETRY, material as THREE.Material, capacity] as const,
    [material, capacity]
  );

  useEffect(() => {
    const m = meshRef.current;
    return () => {
      m?.dispose?.();
    };
  }, [meshArgs]);

  const liquidAwareRaycast = useCallback(
    function (this: THREE.InstancedMesh, raycaster: THREE.Raycaster, intersects: THREE.Intersection[]) {
      if ((type === BlockType.WATER || type === BlockType.LAVA) && currentBlockRef.current !== BlockType.BUCKET_EMPTY) {
        return;
      }
      THREE.InstancedMesh.prototype.raycast.call(this, raycaster, intersects);
    },
    [type, currentBlockRef]
  );

  return (
    <instancedMesh 
      ref={meshRef} 
      args={meshArgs}
      frustumCulled={true}
      raycast={liquidAwareRaycast}
      onPointerDown={(e) => {
        e.stopPropagation();
        const intersect = e.intersections[0];
        if (intersect && intersect.face) {
          onInteraction(intersect.point, intersect.face.normal, e.clientX, e.clientY, e.button);
        }
      }}
    />
  );
});

const DoorChunkLayer = React.memo<{
  type: BlockType;
  instances: number[];
  onInteraction: (p: THREE.Vector3, n: THREE.Vector3, clientX: number, clientY: number, button?: number) => void;
  cx: number;
  cz: number;
  doorAxes: Record<string, boolean>;
  currentBlockRef: React.MutableRefObject<BlockType>;
  textureRevision?: number;
}>(({ type, instances, onInteraction, cx, cz, doorAxes, currentBlockRef, textureRevision = 0 }) => {
  const openDoors = React.useContext(DoorStateContext);
  return (
    <ChunkLayer
      type={type}
      instances={instances}
      onInteraction={onInteraction}
      cx={cx}
      cz={cz}
      openDoors={openDoors}
      doorAxes={doorAxes}
      currentBlockRef={currentBlockRef}
      textureRevision={textureRevision}
    />
  );
});

interface ChunkProps {
  cx: number;
  cz: number;
  blocks: Uint8Array;
  neighborPX?: Uint8Array;
  neighborNX?: Uint8Array;
  neighborPZ?: Uint8Array;
  neighborNZ?: Uint8Array;
  onInteraction: (pos: THREE.Vector3, n: THREE.Vector3, clientX: number, clientY: number, button?: number) => void;
  currentBlockRef: React.MutableRefObject<BlockType>;
  chunkColorMap?: Record<string, string>;
  textureRevision?: number;
}

const isChunkBlockTransparent = (b: number) =>
  b === 0 || // AIR
  b === 5 || // LEAVES
  b === 7 || // WATER
  b === 10 || // MUSHROOM_RED
  b === 11 || // MUSHROOM_BROWN
  b === 19 || // FLOWER_RED
  b === 20 || // FLOWER_YELLOW
  b === 21 || // LAVA
  b === 26 || // BED
  b === BlockType.BED_HEAD ||
  b === 27 || // TORCH
  b === 28 || // DOOR
  b === 61 || // PORTAL
  b === BlockType.END_PORTAL ||
  b === BlockType.FIRE ||
  b === BlockType.VINES ||
  b === BlockType.SUGAR_CANE ||
  b === BlockType.BAMBOO ||
  b === BlockType.FROG_EGGS ||
  b === BlockType.CHICKEN_EGG ||
  b === BlockType.CHERRY_LEAVES ||
  b === BlockType.DARK_LEAVES ||
  b === BlockType.ICE ||
  b === BlockType.PINE_LEAVES ||
  b === BlockType.SNOW_LAYER ||
  b === BlockType.ICE_LANTERN ||
  b === BlockType.XMAS_TREE_DECOR ||
  b === BlockType.XMAS_WREATH ||
  b === BlockType.XMAS_LIGHTS ||
  b === BlockType.XMAS_STOCKING ||
  b === BlockType.XMAS_GIFT_BOX ||
  b === BlockType.XMAS_GIFT_GOLD ||
  b === BlockType.XMAS_SNOWMAN_DECOR ||
  b === BlockType.XMAS_CANDY_LANTERN ||
  b === BlockType.XMAS_GARLAND ||
  b === BlockType.FROST_CRYSTAL_CLUSTER ||
  b === BlockType.CANDY_COIN_TOKEN;

const isBlockExposedTo = (type: BlockType, nb: number): boolean => {
  if (type === BlockType.WATER && nb === BlockType.WATER) return false;
  if (type === BlockType.LAVA && nb === BlockType.LAVA) return false;
  return isChunkBlockTransparent(nb);
};

const isColorableCubeBlock = (type: BlockType): boolean =>
  type !== BlockType.WATER &&
  type !== BlockType.LAVA &&
  type !== BlockType.DOOR &&
  type !== BlockType.TORCH &&
  type !== BlockType.BED &&
  type !== BlockType.BED_HEAD &&
  type !== BlockType.MUSHROOM_RED &&
  type !== BlockType.MUSHROOM_BROWN &&
  type !== BlockType.FLOWER_RED &&
  type !== BlockType.FLOWER_YELLOW &&
  type !== BlockType.FIRE &&
  type !== BlockType.PORTAL &&
  type !== BlockType.END_PORTAL;

const Chunk = React.memo<ChunkProps>(({ cx, cz, blocks, neighborPX, neighborNX, neighborPZ, neighborNZ, onInteraction, currentBlockRef, chunkColorMap, textureRevision = 0 }) => {
  // Split interior (14x14 = 196 columns, never depends on neighbor chunks!) from perimeter (60 columns)
  // and bound every column loop by getChunkMaxY(blocks) so streaming neighbors never re-scans all 56,320 voxels.
  const maxY = useMemo(() => Math.min(WORLD_HEIGHT - 1, getChunkMaxY(blocks) + 1), [blocks]);

  const interior = useMemo(() => {
    const map = new Map<BlockType, number[]>();
    const dAxes: Record<string, boolean> = {};
    const bRots: Record<string, number> = {};
    const cPos: number[] = [];
    const cVals: string[] = [];
    const hasCustomColors = !!(chunkColorMap && Object.keys(chunkColorMap).length > 0);
    const y_mult = CHUNK_SIZE;
    const x_mult = CHUNK_SIZE * WORLD_HEIGHT;

    for (let x = 1; x < CHUNK_SIZE - 1; x++) {
      const wx = cx * CHUNK_SIZE + x;
      const xMultOffset = x * x_mult;
      for (let z = 1; z < CHUNK_SIZE - 1; z++) {
        const wz = cz * CHUNK_SIZE + z;
        const xz_offset = xMultOffset + z;
        for (let y = 0; y <= maxY; y++) {
          const idx = xz_offset + (y * y_mult);
          const type = blocks[idx] as BlockType;
          if (type === 0) continue;

          const topExposed = y === WORLD_HEIGHT - 1 ? true : isBlockExposedTo(type, blocks[idx + y_mult]);
          const bottomExposed = y === 0 ? false : isBlockExposedTo(type, blocks[idx - y_mult]);
          const nbPX = blocks[idx + x_mult];
          const pxExposed = isBlockExposedTo(type, nbPX);
          const nbNX = blocks[idx - x_mult];
          const nxExposed = isBlockExposedTo(type, nbNX);
          const nbPZ = blocks[idx + 1];
          const pzExposed = isBlockExposedTo(type, nbPZ);
          const nbNZ = blocks[idx - 1];
          const nzExposed = isBlockExposedTo(type, nbNZ);

          if (!topExposed && !bottomExposed && !pxExposed && !nxExposed && !pzExposed && !nzExposed) {
            continue;
          }

          if (type === BlockType.DOOR && y > 0 && blocks[idx - y_mult] === BlockType.DOOR) {
            continue;
          }

          if (type === BlockType.DOOR) {
            const xWalls = (!isChunkBlockTransparent(nbPX) ? 1 : 0) + (!isChunkBlockTransparent(nbNX) ? 1 : 0);
            const zWalls = (!isChunkBlockTransparent(nbPZ) ? 1 : 0) + (!isChunkBlockTransparent(nbNZ) ? 1 : 0);
            if (zWalls > xWalls) {
              dAxes[`${wx},${y},${wz}`] = true;
            }
          } else if (type === BlockType.BED) {
            if (nbNZ === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = 0;
            else if (nbPZ === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = Math.PI;
            else if (nbNX === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = Math.PI / 2;
            else if (nbPX === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = -Math.PI / 2;
            else bRots[`${wx},${y},${wz}`] = 999;
          } else if (type === BlockType.BED_HEAD) {
            if (nbPZ === BlockType.BED) bRots[`${wx},${y},${wz}`] = 0;
            else if (nbNZ === BlockType.BED) bRots[`${wx},${y},${wz}`] = Math.PI;
            else if (nbPX === BlockType.BED) bRots[`${wx},${y},${wz}`] = Math.PI / 2;
            else if (nbNX === BlockType.BED) bRots[`${wx},${y},${wz}`] = -Math.PI / 2;
            else bRots[`${wx},${y},${wz}`] = 0;
          }

          if (hasCustomColors && isColorableCubeBlock(type)) {
            const customHex = chunkColorMap![`${wx},${y},${wz}`];
            if (customHex) {
              cPos.push(wx, y, wz);
              cVals.push(customHex);
              continue;
            }
          }

          let arr = map.get(type);
          if (!arr) {
            arr = [];
            map.set(type, arr);
          }
          arr.push(wx, y, wz);
        }
      }
    }
    return { map, dAxes, bRots, cPos, cVals };
  }, [blocks, maxY, cx, cz, chunkColorMap]);

  const { layers, doorAxes, bedRots, coloredInstances, coloredValues } = useMemo(() => {
    const map = new Map<BlockType, number[]>();
    for (const [t, arr] of interior.map.entries()) {
      map.set(t, arr.slice());
    }
    const dAxes: Record<string, boolean> = { ...interior.dAxes };
    const bRots: Record<string, number> = { ...interior.bRots };
    const cPos: number[] = interior.cPos.slice();
    const cVals: string[] = interior.cVals.slice();
    const hasCustomColors = !!(chunkColorMap && Object.keys(chunkColorMap).length > 0);
    const y_mult = CHUNK_SIZE;
    const x_mult = CHUNK_SIZE * WORLD_HEIGHT;

    for (let x = 0; x < CHUNK_SIZE; x++) {
      const atEdgePX = x === 15;
      const atEdgeNX = x === 0;
      const isXEdge = atEdgePX || atEdgeNX;
      const wx = cx * CHUNK_SIZE + x;
      const xMultOffset = x * x_mult;

      for (let z = 0; z < CHUNK_SIZE; z++) {
        const atEdgePZ = z === 15;
        const atEdgeNZ = z === 0;
        if (!isXEdge && !atEdgePZ && !atEdgeNZ) continue; // Interior already cached!

        const wz = cz * CHUNK_SIZE + z;
        const xz_offset = xMultOffset + z;

        for (let y = 0; y <= maxY; y++) {
          const idx = xz_offset + (y * y_mult);
          const type = blocks[idx] as BlockType;
          if (type === 0) continue;

          const topExposed = y === WORLD_HEIGHT - 1 ? true : isBlockExposedTo(type, blocks[idx + y_mult]);
          const bottomExposed = y === 0 ? false : isBlockExposedTo(type, blocks[idx - y_mult]);
          const nbPX = atEdgePX ? (neighborPX ? neighborPX[(y * y_mult) + z] : 0) : blocks[idx + x_mult];
          const pxExposed = atEdgePX ? (neighborPX ? isBlockExposedTo(type, nbPX) : true) : isBlockExposedTo(type, nbPX);
          const nbNX = atEdgeNX ? (neighborNX ? neighborNX[(15 * x_mult) + (y * y_mult) + z] : 0) : blocks[idx - x_mult];
          const nxExposed = atEdgeNX ? (neighborNX ? isBlockExposedTo(type, nbNX) : true) : isBlockExposedTo(type, nbNX);
          const nbPZ = atEdgePZ ? (neighborPZ ? neighborPZ[xMultOffset + (y * y_mult)] : 0) : blocks[idx + 1];
          const pzExposed = atEdgePZ ? (neighborPZ ? isBlockExposedTo(type, nbPZ) : true) : isBlockExposedTo(type, nbPZ);
          const nbNZ = atEdgeNZ ? (neighborNZ ? neighborNZ[xMultOffset + (y * y_mult) + 15] : 0) : blocks[idx - 1];
          const nzExposed = atEdgeNZ ? (neighborNZ ? isBlockExposedTo(type, nbNZ) : true) : isBlockExposedTo(type, nbNZ);

          if (!topExposed && !bottomExposed && !pxExposed && !nxExposed && !pzExposed && !nzExposed) {
            continue;
          }

          if (type === BlockType.DOOR && y > 0 && blocks[idx - y_mult] === BlockType.DOOR) {
            continue;
          }

          if (type === BlockType.DOOR) {
            const xWalls = (!isChunkBlockTransparent(nbPX) ? 1 : 0) + (!isChunkBlockTransparent(nbNX) ? 1 : 0);
            const zWalls = (!isChunkBlockTransparent(nbPZ) ? 1 : 0) + (!isChunkBlockTransparent(nbNZ) ? 1 : 0);
            if (zWalls > xWalls) {
              dAxes[`${wx},${y},${wz}`] = true;
            }
          } else if (type === BlockType.BED) {
            if (nbNZ === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = 0;
            else if (nbPZ === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = Math.PI;
            else if (nbNX === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = Math.PI / 2;
            else if (nbPX === BlockType.BED_HEAD) bRots[`${wx},${y},${wz}`] = -Math.PI / 2;
            else bRots[`${wx},${y},${wz}`] = 999;
          } else if (type === BlockType.BED_HEAD) {
            if (nbPZ === BlockType.BED) bRots[`${wx},${y},${wz}`] = 0;
            else if (nbNZ === BlockType.BED) bRots[`${wx},${y},${wz}`] = Math.PI;
            else if (nbPX === BlockType.BED) bRots[`${wx},${y},${wz}`] = Math.PI / 2;
            else if (nbNX === BlockType.BED) bRots[`${wx},${y},${wz}`] = -Math.PI / 2;
            else bRots[`${wx},${y},${wz}`] = 0;
          }

          if (hasCustomColors && isColorableCubeBlock(type)) {
            const customHex = chunkColorMap![`${wx},${y},${wz}`];
            if (customHex) {
              cPos.push(wx, y, wz);
              cVals.push(customHex);
              continue;
            }
          }

          let arr = map.get(type);
          if (!arr) {
            arr = [];
            map.set(type, arr);
          }
          arr.push(wx, y, wz);
        }
      }
    }
    return { layers: Array.from(map.entries()), doorAxes: dAxes, bedRots: bRots, coloredInstances: cPos, coloredValues: cVals };
  }, [interior, blocks, maxY, cx, cz, neighborPX, neighborNX, neighborPZ, neighborNZ, chunkColorMap]);

  return (
    <group>
      {layers.map(([type, instances]) =>
        type === BlockType.DOOR ? (
          <DoorChunkLayer
            key={type}
            type={type}
            instances={instances}
            onInteraction={onInteraction}
            cx={cx}
            cz={cz}
            doorAxes={doorAxes}
            currentBlockRef={currentBlockRef}
            textureRevision={textureRevision}
          />
        ) : (
          <ChunkLayer
            key={type}
            type={type}
            instances={instances}
            onInteraction={onInteraction}
            cx={cx}
            cz={cz}
            openDoors={EMPTY_OPEN_DOORS}
            doorAxes={EMPTY_DOOR_AXES}
            bedRots={type === BlockType.BED || type === BlockType.BED_HEAD ? bedRots : undefined}
            currentBlockRef={currentBlockRef}
            textureRevision={textureRevision}
          />
        )
      )}
      {coloredValues.length > 0 && (
        <ColoredChunkLayer
          instances={coloredInstances}
          colors={coloredValues}
          onInteraction={onInteraction}
          cx={cx}
          cz={cz}
        />
      )}
    </group>
  );
});

interface OtherPlayerProps extends ActivePlayerInfo {
  localPlayerPosRef: React.MutableRefObject<Vector3D>;
}

const OtherPlayer = React.memo<OtherPlayerProps>(({
  id,
  name,
  pos,
  yaw = 0,
  pitch = 0,
  skinId = 'cyber',
  customSkin,
  heldBlock,
  equippedArmor,
  emoteId,
  attackSeq = 0,
  animState,
  connectionQuality = 'good',
  localPlayerPosRef,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const bodyRootRef = useRef<THREE.Group>(null);
  const headGroupRef = useRef<THREE.Group>(null);
  const torsoGroupRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const capeRef = useRef<THREE.Mesh>(null);
  const distSpanRef = useRef<HTMLSpanElement>(null);

  const smoothPosRef = useRef({
    x: typeof pos?.x === 'number' && !isNaN(pos.x) ? pos.x : 0,
    y: typeof pos?.y === 'number' && !isNaN(pos.y) ? pos.y : 80,
    z: typeof pos?.z === 'number' && !isNaN(pos.z) ? pos.z : 0,
  });
  const smoothYawRef = useRef(yaw);
  const smoothPitchRef = useRef(pitch);
  const swingProgressRef = useRef(0);
  const lastAttackSeqRef = useRef(attackSeq);
  const landSquashRef = useRef(0);
  const lastLandedSeqRef = useRef(animState?.landedSeq ?? 0);
  const celebrateTimerRef = useRef(0);
  const lastCelebrateSeqRef = useRef(animState?.celebrateSeq ?? 0);
  const interactTimerRef = useRef(0);
  const lastInteractSeqRef = useRef(animState?.interactSeq ?? 0);
  const wasGroundedRef = useRef(true);
  const walkPhaseRef = useRef(0);

  const targetX = typeof pos?.x === 'number' && !isNaN(pos.x) ? pos.x : 0;
  const targetY = typeof pos?.y === 'number' && !isNaN(pos.y) ? pos.y : 80;
  const targetZ = typeof pos?.z === 'number' && !isNaN(pos.z) ? pos.z : 0;

  const lastSnapshotPosRef = useRef({ x: targetX, y: targetY, z: targetZ });
  const estVelRef = useRef({ x: 0, y: 0, z: 0 });
  const lastPacketAtRef = useRef(typeof performance !== 'undefined' ? performance.now() : Date.now());

  useEffect(() => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = lastSnapshotPosRef.current;
    const dtSec = Math.max(0.035, Math.min(0.6, (now - lastPacketAtRef.current) / 1000));
    const dx = targetX - prev.x;
    const dy = targetY - prev.y;
    const dz = targetZ - prev.z;
    const distSq = dx * dx + dy * dy + dz * dz;

    if (distSq > 64) {
      smoothPosRef.current.x = targetX;
      smoothPosRef.current.y = targetY - 1.5;
      smoothPosRef.current.z = targetZ;
      estVelRef.current.x = 0;
      estVelRef.current.y = 0;
      estVelRef.current.z = 0;
    } else if (distSq > 0.0001) {
      const vx = Math.max(-14, Math.min(14, dx / dtSec));
      const vy = Math.max(-18, Math.min(18, dy / dtSec));
      const vz = Math.max(-14, Math.min(14, dz / dtSec));
      estVelRef.current.x = estVelRef.current.x * 0.3 + vx * 0.7;
      estVelRef.current.y = estVelRef.current.y * 0.3 + vy * 0.7;
      estVelRef.current.z = estVelRef.current.z * 0.3 + vz * 0.7;
    } else {
      estVelRef.current.x *= 0.25;
      estVelRef.current.y *= 0.25;
      estVelRef.current.z *= 0.25;
    }

    lastSnapshotPosRef.current.x = targetX;
    lastSnapshotPosRef.current.y = targetY;
    lastSnapshotPosRef.current.z = targetZ;
    lastPacketAtRef.current = now;
  }, [targetX, targetY, targetZ]);

  useEffect(() => {
    if (attackSeq > lastAttackSeqRef.current) {
      lastAttackSeqRef.current = attackSeq;
      swingProgressRef.current = 1.0;
    }
  }, [attackSeq]);

  useEffect(() => {
    const landed = animState?.landedSeq ?? 0;
    if (landed > lastLandedSeqRef.current) {
      lastLandedSeqRef.current = landed;
      landSquashRef.current = 1.0;
    }
    const cele = animState?.celebrateSeq ?? 0;
    if (cele > lastCelebrateSeqRef.current) {
      lastCelebrateSeqRef.current = cele;
      celebrateTimerRef.current = 1.75;
    }
    const inter = animState?.interactSeq ?? 0;
    if (inter > lastInteractSeqRef.current) {
      lastInteractSeqRef.current = inter;
      interactTimerRef.current = 0.36;
    }
  }, [animState?.landedSeq, animState?.celebrateSeq, animState?.interactSeq]);

  const effectiveEmote = emoteId || customSkin?.emoteId || 'none';
  const skinPreset = useMemo(() => resolveCharacterSkin(skinId, customSkin), [skinId, customSkin]);
  const isRemoteMonkey = Boolean(animState?.monkeyMode ?? customSkin?.monkeyMode);
  const qualityColor =
    connectionQuality === 'stale' ? '#fb7185' : connectionQuality === 'fair' ? '#fbbf24' : '#34d399';

  useFrame((state, delta) => {
    if (!groupRef.current) return;
    const minDelta = Math.min(delta, 0.1);

    const prevX = smoothPosRef.current.x;
    const prevZ = smoothPosRef.current.z;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const sincePacket = Math.max(0, (nowMs - lastPacketAtRef.current) / 1000);
    const decay = sincePacket < 0.22 ? 1 : Math.max(0, 1 - (sincePacket - 0.22) / 0.16);
    const lead = Math.min(sincePacket, 0.14) * decay;

    const desiredX = targetX + estVelRef.current.x * lead;
    const desiredY = targetY - 1.5 + estVelRef.current.y * lead * 0.45;
    const desiredZ = targetZ + estVelRef.current.z * lead;

    smoothPosRef.current.x = THREE.MathUtils.damp(smoothPosRef.current.x, desiredX, 16, minDelta);
    smoothPosRef.current.y = THREE.MathUtils.damp(smoothPosRef.current.y, desiredY, 18, minDelta);
    smoothPosRef.current.z = THREE.MathUtils.damp(smoothPosRef.current.z, desiredZ, 16, minDelta);

    groupRef.current.position.set(
      smoothPosRef.current.x,
      smoothPosRef.current.y,
      smoothPosRef.current.z
    );

    const diffYaw = Math.atan2(Math.sin(yaw - smoothYawRef.current), Math.cos(yaw - smoothYawRef.current));
    smoothYawRef.current += diffYaw * (1 - Math.exp(-16 * minDelta));
    groupRef.current.rotation.set(0, smoothYawRef.current, 0);

    const moveDist = Math.hypot(desiredX - prevX, desiredZ - prevZ);
    const velHoriz = Math.hypot(estVelRef.current.x, estVelRef.current.z) * decay;
    const isMoving = moveDist > 0.015 || velHoriz > 0.5 || (animState?.speedRatio ?? 0) > 0.08;
    const speedRatio = Math.max(animState?.speedRatio ?? 0, velHoriz / 6.0);
    const isSprinting = Boolean(animState?.sprinting);
    const isCrouching = Boolean(animState?.crouching);
    const isJumpingRemote = Boolean(animState?.jumping);
    const isFallingRemote = Boolean(animState?.falling);
    const estVelY = estVelRef.current.y * decay;
    const isGroundedRemote = !isJumpingRemote && !isFallingRemote && Math.abs(estVelY) < 1.35;

    if (!wasGroundedRef.current && isGroundedRemote) {
      landSquashRef.current = Math.max(landSquashRef.current, 0.72);
    }
    wasGroundedRef.current = isGroundedRemote;

    if (landSquashRef.current > 0) {
      landSquashRef.current = Math.max(0, landSquashRef.current - minDelta * 5.2);
    }
    if (swingProgressRef.current > 0) {
      swingProgressRef.current = Math.max(0, swingProgressRef.current - minDelta * 6.5);
    }
    if (interactTimerRef.current > 0) {
      interactTimerRef.current = Math.max(0, interactTimerRef.current - minDelta);
    }
    if (celebrateTimerRef.current > 0) {
      celebrateTimerRef.current = Math.max(0, celebrateTimerRef.current - minDelta);
    }

    if (isMoving) {
      walkPhaseRef.current += minDelta * (isSprinting ? 13.5 : isCrouching ? 7.2 : 10.6);
    }
    smoothPitchRef.current = THREE.MathUtils.damp(smoothPitchRef.current, pitch, 16, minDelta);

    const timeVal = state.clock.getElapsedTime();
    applyCharacterProceduralPose(
      {
        bodyRoot: bodyRootRef.current,
        head: headGroupRef.current,
        torso: torsoGroupRef.current,
        leftArm: leftArmRef.current,
        rightArm: rightArmRef.current,
        leftLeg: leftLegRef.current,
        rightLeg: rightLegRef.current,
        cape: capeRef.current,
      },
      {
        dt: minDelta,
        time: timeVal,
        walkPhase: walkPhaseRef.current,
        isMoving,
        speedRatio: isMoving ? Math.max(0.45, speedRatio) : 0,
        isSprinting,
        isCrouching,
        isGrounded: isGroundedRemote,
        isInWater: false,
        isDeepSwim: false,
        velocityY: isJumpingRemote ? 5.0 : isFallingRemote ? -5.0 : estVelY,
        landSquash: landSquashRef.current,
        swingAmt: swingProgressRef.current,
        interactAmt: interactTimerRef.current > 0 ? interactTimerRef.current / 0.36 : 0,
        celebrateAmt: celebrateTimerRef.current > 0 ? Math.min(1, celebrateTimerRef.current * 1.4) : 0,
        monkeyMode: isRemoteMonkey,
        emoteId: effectiveEmote === 'none' ? 'idle' : effectiveEmote,
        headPitch: -smoothPitchRef.current,
      }
    );

    if (distSpanRef.current && localPlayerPosRef.current) {
      const lp = localPlayerPosRef.current;
      const dist = Math.round(Math.hypot(targetX - lp.x, targetY - lp.y, targetZ - lp.z));
      const text = `${dist}m`;
      if (distSpanRef.current.textContent !== text) {
        distSpanRef.current.textContent = text;
      }
    }
  });

  return (
    <group ref={groupRef} position={[targetX, targetY - 1.5, targetZ]}>
      <Html position={[0, 1.95, 0]} center distanceFactor={18} zIndexRange={[10, 50]}>
        <div
          className="flex items-center gap-1.5 bg-zinc-950/90 px-2.5 py-1 rounded-md text-white font-mono text-[11px] font-bold whitespace-nowrap pointer-events-none select-none uppercase tracking-wider shadow-lg"
          style={{ border: `1px solid ${skinPreset.badgeColor}66` }}
        >
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: qualityColor }}
            title={`Sync: ${connectionQuality}`}
          />
          {isRemoteMonkey && <span className="text-[10px]">🐒</span>}
          <span style={{ color: skinPreset.badgeColor }}>{name}</span>
          <span ref={distSpanRef} className="text-[9px] text-zinc-400 font-normal ml-0.5">
            0m
          </span>
        </div>
      </Html>

      <CharacterModel
        skinId={skinId}
        customSkin={customSkin}
        heldBlock={heldBlock}
        equippedArmor={equippedArmor}
        refs={{
          bodyRootRef,
          headGroupRef,
          torsoGroupRef,
          leftArmRef,
          rightArmRef,
          leftLegRef,
          rightLegRef,
          capeRef,
        }}
      />
    </group>
  );
});

const Player: React.FC<{ 
  moveVector: { x: number; y: number }; 
  lookOffsetRef: React.MutableRefObject<{ x: number, y: number }>;
  onUpdatePos: (p: Vector3D) => void;
  isJumping: boolean;
  getCollisionHeight: (x: number, z: number, currentY: number) => number;
  checkSolid: (x: number, y: number, z: number) => boolean;
  perspective: 'first' | 'second' | 'third';
  gameMode?: OfficialGameMode | string;
  worldType?: string;
  chunks: Record<string, Uint8Array>;
  playerPosRef: React.MutableRefObject<Vector3D>;
  playerPos: Vector3D;
  onPortalTeleport?: (targetDim?: 'nether' | 'end' | 'overworld') => void;
  autoJumpEnabled?: boolean;
  isZooming?: boolean;
  fov?: number;
  particlesRef?: React.MutableRefObject<any[]>;
  attackTrigger?: number;
  characterSkin?: CharacterSkinId;
  customSkin?: CustomCharacterConfig;
  currentBlock?: BlockType;
  playerPoseRef?: React.MutableRefObject<{ yaw: number; pitch: number }>;
  externalMoveVectorRef?: React.MutableRefObject<{ x: number; y: number }>;
  localSwingSeqRef?: React.MutableRefObject<number>;
  playerRuntimeFlagsRef?: React.MutableRefObject<{ isGrounded: boolean; isInWater: boolean; isFlying: boolean; velocityY: number; isFalling: boolean }>;
  hasIceSkates?: boolean;
  reduceVisualEffects?: boolean;
  equippedArmor?: EquippedArmorState;
  isSprinting?: boolean;
  isCrouching?: boolean;
  celebrateTrigger?: number;
  interactTrigger?: number;
  localAnimStateRef?: React.MutableRefObject<PlayerAnimSyncState>;
  difficulty?: WorldDifficulty;
  customModeRules?: CustomModeRules | null;
  boundaryRadius?: number;
  addonEffects?: ActiveAddonEffects;
  hardcoreDead?: boolean;
  onHardcoreDeath?: () => void;
  weather?: 'clear' | 'rain' | 'snow' | 'thunderstorm' | 'snow_rain';
}> = ({ moveVector, lookOffsetRef, onUpdatePos, isJumping, getCollisionHeight, checkSolid, perspective, gameMode = 'survival', worldType = 'normal', chunks, playerPosRef, playerPos, onPortalTeleport, autoJumpEnabled = true, isZooming = false, fov = 65, particlesRef, attackTrigger, characterSkin = 'cyber', customSkin, currentBlock, playerPoseRef, externalMoveVectorRef, localSwingSeqRef, playerRuntimeFlagsRef, hasIceSkates = false, reduceVisualEffects = false, equippedArmor, isSprinting = false, isCrouching = false, celebrateTrigger = 0, interactTrigger = 0, localAnimStateRef, difficulty = 'normal', customModeRules = null, boundaryRadius, addonEffects = EMPTY_ADDON_EFFECTS, hardcoreDead = false, onHardcoreDeath, weather = 'clear' }) => {
  const onPortalTeleportRef = useRef(onPortalTeleport);
  onPortalTeleportRef.current = onPortalTeleport;
  const { camera } = useThree();
  const yaw = useRef(0);
  const pitch = useRef(0);
  const playerGroupRef = useRef<THREE.Group>(null);
  const bodyRootRef = useRef<THREE.Group>(null);
  const torsoGroupRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const headGroupRef = useRef<THREE.Group>(null);
  const capeRef = useRef<THREE.Mesh>(null);
  const isMovingRef = useRef(false);
  const isSprintingRef = useRef(isSprinting);
  isSprintingRef.current = isSprinting;
  const isCrouchingRef = useRef(isCrouching);
  isCrouchingRef.current = isCrouching;
  const walkPhaseRef = useRef(0);
  const wasGroundedRef = useRef(true);
  const landSquashRef = useRef(0);
  const celebrateTimerRef = useRef(0);
  const lastCelebrateTriggerRef = useRef(celebrateTrigger || 0);
  const interactTimerRef = useRef(0);
  const lastInteractTriggerRef = useRef(interactTrigger || 0);
  const crouchCamOffsetRef = useRef(0);
  const stepTimer = useRef(0);
  const lastStepPlayed = useRef(false);
  const lastStateUpdate = useRef(0);
  const velocityY = useRef(0);
  const skateVelX = useRef(0);
  const skateVelZ = useRef(0);
  const lastIceSoundAt = useRef(0);
  const initialized = useRef(false);
  const physPos = useRef(new THREE.Vector3(0, 80, 0));

  const armSwingProgress = useRef(0);
  const firstPersonSwingRef = useRef(0);
  const lastAttackTriggerRef = useRef(attackTrigger || 0);
  const lastLocalSwingSeqRef = useRef(localSwingSeqRef?.current || 0);
  useEffect(() => {
    if (attackTrigger && attackTrigger > (lastAttackTriggerRef.current || 0)) {
      lastAttackTriggerRef.current = attackTrigger;
      armSwingProgress.current = 1.0;
      firstPersonSwingRef.current = 1.0;
    }
  }, [attackTrigger]);

  useEffect(() => {
    if (celebrateTrigger && celebrateTrigger > lastCelebrateTriggerRef.current) {
      lastCelebrateTriggerRef.current = celebrateTrigger;
      celebrateTimerRef.current = 1.75;
      if (localAnimStateRef) {
        localAnimStateRef.current.celebrateSeq = (localAnimStateRef.current.celebrateSeq || 0) + 1;
      }
    }
  }, [celebrateTrigger, localAnimStateRef]);

  useEffect(() => {
    if (interactTrigger && interactTrigger > lastInteractTriggerRef.current) {
      lastInteractTriggerRef.current = interactTrigger;
      interactTimerRef.current = 0.36;
      if (localAnimStateRef) {
        localAnimStateRef.current.interactSeq = (localAnimStateRef.current.interactSeq || 0) + 1;
      }
    }
  }, [interactTrigger, localAnimStateRef]);

  const isFlying = useRef(false);
  const wasJumping = useRef(false);
  const lastJumpTime = useRef(0);
  const autoJumpCooldownRef = useRef(0);
  const portalTimerRef = useRef(0);
  const endPortalTimerRef = useRef(0);
  const lavaDamageTimerRef = useRef(0);

  const checkSolidRef = useRef(checkSolid);
  checkSolidRef.current = checkSolid;
  const getCollisionHeightRef = useRef(getCollisionHeight);
  getCollisionHeightRef.current = getCollisionHeight;
  const chunksRef = useRef(chunks);
  chunksRef.current = chunks;
  const internalMoveVectorRef = useRef(moveVector);
  internalMoveVectorRef.current = moveVector;
  const moveVectorRef = externalMoveVectorRef || internalMoveVectorRef;
  const isJumpingRef = useRef(isJumping);
  isJumpingRef.current = isJumping;
  const gameModeRef = useRef<string>(gameMode);
  gameModeRef.current = gameMode;
  const perspectiveRef = useRef(perspective);
  perspectiveRef.current = perspective;
  const normPlayerMode = normalizeGameMode(gameMode);
  const isSpectator = normPlayerMode === 'spectator';
  const hasDoubleJumpedRef = useRef(false);
  const hardcoreTriggeredRef = useRef(false);
  useEffect(() => {
    if (!hardcoreDead) hardcoreTriggeredRef.current = false;
  }, [hardcoreDead]);
  const onUpdatePosRef = useRef(onUpdatePos);
  onUpdatePosRef.current = onUpdatePos;
  const recentReportedRef = useRef<Vector3D[]>([]);

  // React ONLY to genuine external teleports (/tp, respawn, portal), ignoring our own movement echoes
  useEffect(() => {
    const reported = recentReportedRef.current;
    for (let i = 0; i < reported.length; i++) {
      const r = reported[i];
      const d = (playerPos.x - r.x) * (playerPos.x - r.x) + (playerPos.y - r.y) * (playerPos.y - r.y) + (playerPos.z - r.z) * (playerPos.z - r.z);
      if (d < 0.04) {
        return;
      }
    }
    const dx = playerPos.x - physPos.current.x;
    const dy = playerPos.y - physPos.current.y;
    const dz = playerPos.z - physPos.current.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    // Over a threshold indicates an actual external teleport rather than standard player step ticks
    if (distSq > 4.0) {
      physPos.current.set(playerPos.x, playerPos.y, playerPos.z);
      velocityY.current = 0;
      initialized.current = false; // Ensures terrain & chunks are ready at teleport destination
    }
  }, [playerPos.x, playerPos.y, playerPos.z]);

  const lastAmbientUpdate = useRef(0);

  const getBlockTypeAt = useCallback((x: number, y: number, z: number): BlockType => {
    const wx = Math.round(x);
    const wy = Math.round(y);
    const wz = Math.round(z);
    if (wy < 0 || wy >= WORLD_HEIGHT) return BlockType.AIR;
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const k = `${cx},${cz}`;
    const chunkTable = chunksRef.current;
    const chunk = chunkTable[k];
    if (!chunk) return BlockType.AIR;
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
    return chunk[idx] || BlockType.AIR;
  }, []);

  useFrame((state, delta) => {
    if (!initialized.current) {
        physPos.current.set(playerPosRef.current.x, playerPosRef.current.y, playerPosRef.current.z);
        const pcx = Math.floor(physPos.current.x / CHUNK_SIZE);
        const pcz = Math.floor(physPos.current.z / CHUNK_SIZE);
        const startKey = `${pcx},${pcz}`;
        if (chunksRef.current && chunksRef.current[startKey]) {
            // Ensure spawn safely above the newly loaded terrain
            const terrainH = getCollisionHeightRef.current(physPos.current.x, physPos.current.z, physPos.current.y);
            physPos.current.y = Math.max(physPos.current.y, terrainH + 2);
            initialized.current = true;
        } else {
            // Stay suspended in place until starting chunk is fully generated
            return;
        }
    }
    const minDelta = Math.min(delta, 0.05);
    if (hardcoreDead && normalizeGameMode(gameModeRef.current) !== 'spectator') {
      return;
    }
    const lookSpeed = 0.004;
    
    // Slow down speed dynamically when approaching or entering Far Lands (X/Z boundaries)
    const currentAbsCoordForSpeed = Math.max(Math.abs(physPos.current.x), Math.abs(physPos.current.z));
    let moveSpeed = 6.0;
    if (currentAbsCoordForSpeed >= 2000) {
      const ratio = Math.min(1.0, (currentAbsCoordForSpeed - 2000) / 300);
      moveSpeed = 6.0 - ratio * (6.0 - 0.9);
    } else if (currentAbsCoordForSpeed >= 1500) {
      moveSpeed = 3.0;
    } else if (currentAbsCoordForSpeed >= 1400) {
      moveSpeed = 4.5;
    }

    yaw.current -= lookOffsetRef.current.x * lookSpeed;
    pitch.current -= lookOffsetRef.current.y * lookSpeed;
    pitch.current = Math.max(-Math.PI / 2.1, Math.min(Math.PI / 2.1, pitch.current));

    lookOffsetRef.current.x = 0;
    lookOffsetRef.current.y = 0;

    // Movement directions decoupled from camera rotation (reusing scratch vectors, fast 2D trig)
    const sinY = Math.sin(yaw.current);
    const cosY = Math.cos(yaw.current);
    PLAYER_FWD_SCRATCH.set(-sinY, 0, -cosY);
    PLAYER_RIGHT_SCRATCH.set(cosY, 0, -sinY);
    PLAYER_DIR_SCRATCH.set(0, 0, 0)
      .addScaledVector(PLAYER_FWD_SCRATCH, moveVectorRef.current.y)
      .addScaledVector(PLAYER_RIGHT_SCRATCH, moveVectorRef.current.x);

    let px = physPos.current.x;
    let py = physPos.current.y;
    let pz = physPos.current.z;
    const startPx = px;
    const startPz = pz;

    const r = 0.3;
    const hBottom = 1.5;
    const hTop = 0.3;
    const eps = 0.001;

    const modeNorm = normalizeGameMode(gameModeRef.current);
    const isCreative = modeNorm === 'creative';
    const isSpectator = modeNorm === 'spectator';
    const isInvulnerableMode = isCreative || isSpectator || Boolean(customModeRules?.invulnerable);
    const isFlyCapable = isCreative || Boolean(customModeRules?.allowFly);
    const hungerEnabledForMode = !isInvulnerableMode && (customModeRules ? customModeRules.hungerEnabled : modeNorm !== 'minigames');

    // Water detection at feet, waist, and eyes
    const blockAtFeet = !isSpectator && getBlockTypeAt(px, py - 1.42, pz) === BlockType.WATER;
    const blockAtWaist = !isSpectator && getBlockTypeAt(px, py - 0.85, pz) === BlockType.WATER;
    const blockAtHead = !isSpectator && getBlockTypeAt(px, py - 0.05, pz) === BlockType.WATER;
    const isInWater = blockAtFeet || blockAtWaist || blockAtHead;
    const isHeadUnderwater = blockAtHead;
    const isDeepSwim = blockAtWaist || blockAtHead;

    const effectiveCrouch = isCrouchingRef.current && !isSpectator;
    const effectiveSprint =
      isSprintingRef.current &&
      !effectiveCrouch &&
      !isHeadUnderwater &&
      !isSpectator &&
      (!hungerEnabledForMode || gameState.food > 4);

    if (isInWater && !isFlying.current) {
      moveSpeed *= (gameState.aquaticPerk || addonEffects?.aquaLungs) ? 1.2 : 0.76;
    }
    if (effectiveCrouch) {
      moveSpeed *= 0.56;
    } else if (effectiveSprint) {
      moveSpeed *= 1.38;
    }
    if (addonEffects?.speedMultiplier && addonEffects.speedMultiplier !== 1) {
      moveSpeed *= addonEffects.speedMultiplier;
    }
    if (customModeRules?.moveSpeedMultiplier && customModeRules.moveSpeedMultiplier > 0) {
      moveSpeed *= customModeRules.moveSpeedMultiplier;
    }

    let dx = 0;
    let dz = 0;
    let intentUnitX = 0;
    let intentUnitZ = 0;
    const dirLen = PLAYER_DIR_SCRATCH.length();

    const underfootBlock = !isSpectator && !isFlying.current ? getBlockTypeAt(px, py - 1.62, pz) : BlockType.AIR;
    const isIceSurface =
      underfootBlock === BlockType.ICE ||
      underfootBlock === BlockType.PACKED_ICE ||
      underfootBlock === BlockType.BLUE_ICE;

    if (isIceSurface) {
      const tierMult =
        underfootBlock === BlockType.BLUE_ICE ? 1.62 : underfootBlock === BlockType.PACKED_ICE ? 1.35 : 1.15;
      const wearingSkates = hasIceSkates || currentBlock === BlockType.ICE_SKATES;
      const maxGlideSpeed = moveSpeed * tierMult * (wearingSkates ? 1.45 : 1.0);
      const accelFactor = wearingSkates ? 10.5 : 3.2;
      const glideDecayPerSec = wearingSkates
        ? (dirLen > 0.02 ? 2.5 : 5.2) // Agile controllable stop when wearing ice skates
        : (underfootBlock === BlockType.BLUE_ICE ? 0.85 : underfootBlock === BlockType.PACKED_ICE ? 1.15 : 1.55); // Classic slippery ice slide

      if (dirLen > 0.02) {
        const inputScale = Math.min(1.0, dirLen);
        intentUnitX = PLAYER_DIR_SCRATCH.x / dirLen;
        intentUnitZ = PLAYER_DIR_SCRATCH.z / dirLen;
        const targetVx = intentUnitX * maxGlideSpeed * inputScale;
        const targetVz = intentUnitZ * maxGlideSpeed * inputScale;
        const blend = Math.min(1, accelFactor * minDelta);
        skateVelX.current += (targetVx - skateVelX.current) * blend;
        skateVelZ.current += (targetVz - skateVelZ.current) * blend;

        const nowIceMs = performance.now();
        if (wearingSkates && nowIceMs - lastIceSoundAt.current > 360) {
          lastIceSoundAt.current = nowIceMs;
          playIceSkateSound(0.06);
          if (!reduceVisualEffects && particlesRef?.current && particlesRef.current.length < 110) {
            particlesRef.current.push({
              id: nowIceMs + Math.random(),
              x: px + (Math.random() - 0.5) * 0.4,
              y: py - 1.4,
              z: pz + (Math.random() - 0.5) * 0.4,
              vx: -skateVelX.current * 0.25 + (Math.random() - 0.5),
              vy: 1.2 + Math.random() * 1.1,
              vz: -skateVelZ.current * 0.25 + (Math.random() - 0.5),
              color: underfootBlock === BlockType.BLUE_ICE ? '#93c5fd' : '#e0f2fe',
              size: 0.1,
              life: 0.55,
            });
          }
        }
      } else {
        PLAYER_DIR_SCRATCH.set(0, 0, 0);
        const dampFactor = Math.exp(-glideDecayPerSec * minDelta);
        skateVelX.current *= dampFactor;
        skateVelZ.current *= dampFactor;
        if (Math.abs(skateVelX.current) < 0.03) skateVelX.current = 0;
        if (Math.abs(skateVelZ.current) < 0.03) skateVelZ.current = 0;
      }
      dx = skateVelX.current * minDelta;
      dz = skateVelZ.current * minDelta;
    } else {
      skateVelX.current *= Math.exp(-12 * minDelta);
      skateVelZ.current *= Math.exp(-12 * minDelta);
      if (dirLen > 0.02) {
        const inputScale = Math.min(1.0, dirLen);
        intentUnitX = PLAYER_DIR_SCRATCH.x / dirLen;
        intentUnitZ = PLAYER_DIR_SCRATCH.z / dirLen;
        dx = intentUnitX * moveSpeed * inputScale * minDelta;
        dz = intentUnitZ * moveSpeed * inputScale * minDelta;
      } else {
        PLAYER_DIR_SCRATCH.set(0, 0, 0);
      }
    }

    if (isFlyCapable) {
      if (isJumpingRef.current && !wasJumping.current) {
        if (state.clock.elapsedTime - lastJumpTime.current < 0.3) {
          isFlying.current = !isFlying.current;
          if (isFlying.current) {
            velocityY.current = 0;
          }
        }
        lastJumpTime.current = state.clock.elapsedTime;
      }
    } else if (isSpectator) {
      isFlying.current = true;
    } else {
      isFlying.current = false;
    }
    const pressedJumpNow = isJumpingRef.current && !wasJumping.current;
    wasJumping.current = isJumpingRef.current;

    let dy = 0;
    if (isFlying.current) {
      if (isJumpingRef.current) {
        velocityY.current = 8.0;
      } else if (isSpectator) {
        if (dirLen > 0.02) {
          velocityY.current = Math.sin(pitch.current) * moveSpeed * Math.min(1.0, dirLen);
        } else {
          velocityY.current = 0;
        }
      } else {
        velocityY.current = 0.0;
        if (pitch.current < -1.0 && dirLen > 0.02) {
          velocityY.current = -5.0;
        }
      }
      dy = velocityY.current * minDelta;
    } else if (isInWater) {
      hasDoubleJumpedRef.current = false;
      // Swimming & buoyancy physics in water
      const swimUpSpeed = (gameState.aquaticPerk || addonEffects?.aquaLungs) ? 5.8 : 4.7;
      if (isJumpingRef.current) {
        if (!isHeadUnderwater && isDeepSwim) {
          // Strong surface bob / shore exit jump
          velocityY.current = Math.max(velocityY.current, 5.7);
        } else {
          velocityY.current = THREE.MathUtils.damp(velocityY.current, swimUpSpeed, 11, minDelta);
        }
      } else if (dirLen > 0.05 && Math.abs(pitch.current) > 0.22 && isDeepSwim) {
        // Dive or rise along look pitch when swimming forward
        const pitchVy = Math.sin(pitch.current) * ((gameState.aquaticPerk || addonEffects?.aquaLungs) ? 5.2 : 3.9);
        velocityY.current = THREE.MathUtils.damp(velocityY.current, pitchVy, 8, minDelta);
      } else if (isHeadUnderwater) {
        // Gentle neutral sink when underwater and idle
        velocityY.current = THREE.MathUtils.damp(velocityY.current, -0.85, 6, minDelta);
      } else if (blockAtWaist) {
        // Float steadily right at the water surface
        velocityY.current = THREE.MathUtils.damp(velocityY.current, -0.15, 8, minDelta);
      } else {
        // Shallow water (feet only): lighter water gravity so walking into shore feels natural
        velocityY.current = Math.max(-6.5, velocityY.current - 11.0 * minDelta);
      }
      velocityY.current = Math.max(-6.5, Math.min(6.8, velocityY.current));
      dy = velocityY.current * minDelta;
    } else {
      if (addonEffects?.jetpackThrusters && isJumpingRef.current) {
        velocityY.current = Math.min(8.2, velocityY.current + 38.0 * minDelta);
      } else {
        const gravScale = customModeRules?.gravityScale ?? 1.0;
        velocityY.current -= 25.0 * gravScale * minDelta;
      }
      dy = velocityY.current * minDelta;
    }

    // AABB Bounds
    let pMinX = px - r; let pMaxX = px + r;
    let pMinY = py - hBottom; let pMaxY = py + hTop;
    let pMinZ = pz - r; let pMaxZ = pz + r;

    // Populate pre-allocated box pool (expand maxBy by +2 to guarantee 2-block and 3+ block walls are covered for auto-jump probe)
    let blockCount = 0;
    const minBx = Math.floor(Math.min(pMinX, pMinX + dx) - 1);
    const maxBx = Math.floor(Math.max(pMaxX, pMaxX + dx) + 1);
    const minBy = Math.floor(Math.min(pMinY, pMinY + dy) - 1);
    const maxBy = Math.floor(Math.max(pMaxY, pMaxY + dy) + 2);
    const minBz = Math.floor(Math.min(pMinZ, pMinZ + dz) - 1);
    const maxBz = Math.floor(Math.max(pMaxZ, pMaxZ + dz) + 1);
    for (let bx = minBx; bx <= maxBx; bx++) {
      for (let by = minBy; by <= maxBy; by++) {
        for (let bz = minBz; bz <= maxBz; bz++) {
          if (checkSolidRef.current(bx, by, bz) && blockCount < PLAYER_BOX_POOL.length) {
            const blk = getBlockTypeAt(bx, by, bz);
            const isBedBlk = blk === BlockType.BED || blk === BlockType.BED_HEAD;
            const box = PLAYER_BOX_POOL[blockCount++];
            box.minX = bx - (isBedBlk ? 0.47 : 0.5);
            box.minY = by - 0.5;
            box.minZ = bz - (isBedBlk ? 0.47 : 0.5);
            box.maxX = bx + (isBedBlk ? 0.47 : 0.5);
            box.maxY = by + (isBedBlk ? 0.0625 : 0.5);
            box.maxZ = bz + (isBedBlk ? 0.47 : 0.5);
          }
        }
      }
    }

    let origDx = dx;
    let origDz = dz;
    let origDy = dy;
    const preLandVelY = velocityY.current;

    let isGrounded = false;

    if (isSpectator) {
      pMinY += dy; pMaxY += dy;
      pMinX += dx; pMaxX += dx;
      pMinZ += dz; pMaxZ += dz;
    } else {
      for (let i = 0; i < blockCount; i++) {
          const b = PLAYER_BOX_POOL[i];
          if (pMaxX > b.minX && pMinX < b.maxX && pMaxZ > b.minZ && pMinZ < b.maxZ) {
              if (dy > 0 && pMaxY <= b.minY + 0.3) dy = Math.min(dy, b.minY - pMaxY - eps);
              else if (dy < 0 && pMinY >= b.maxY - 0.3) dy = Math.max(dy, b.maxY - pMinY + eps);
          }
      }
      pMinY += dy; pMaxY += dy;

      for (let i = 0; i < blockCount; i++) {
          const b = PLAYER_BOX_POOL[i];
          if (pMaxY > b.minY && pMinY < b.maxY && pMaxZ > b.minZ && pMinZ < b.maxZ) {
              if (dx > 0 && pMaxX <= b.minX + 0.3) dx = Math.min(dx, b.minX - pMaxX - eps);
              else if (dx < 0 && pMinX >= b.maxX - 0.3) dx = Math.max(dx, b.maxX - pMinX + eps);
          }
      }
      pMinX += dx; pMaxX += dx;

      for (let i = 0; i < blockCount; i++) {
          const b = PLAYER_BOX_POOL[i];
          if (pMaxY > b.minY && pMinY < b.maxY && pMaxX > b.minX && pMinX < b.maxX) {
              if (dz > 0 && pMaxZ <= b.minZ + 0.3) dz = Math.min(dz, b.minZ - pMaxZ - eps);
              else if (dz < 0 && pMinZ >= b.maxZ - 0.3) dz = Math.max(dz, b.maxZ - pMinZ + eps);
          }
      }
      pMinZ += dz; pMaxZ += dz;

      if (dy !== origDy) {
          if (origDy < 0 && dy > origDy) isGrounded = true;
          velocityY.current = 0;
      }

      // Smooth step-up onto half-height blocks like beds (0.5625 height) without jumping
      if ((isGrounded || isInWater) && (dx !== origDx || dz !== origDz) && !isFlying.current) {
          const tryMinX = startPx + origDx - r;
          const tryMaxX = startPx + origDx + r;
          const tryMinZ = startPz + origDz - r;
          const tryMaxZ = startPz + origDz + r;
          let stepTopY = pMinY;
          let blockedAboveStep = false;
          for (let i = 0; i < blockCount; i++) {
              const b = PLAYER_BOX_POOL[i];
              if (tryMaxX > b.minX && tryMinX < b.maxX && tryMaxZ > b.minZ && tryMinZ < b.maxZ) {
                  if (b.maxY > pMinY + 0.01 && b.minY < pMaxY + 0.6) {
                      if (b.maxY <= pMinY + 0.6) {
                          if (b.maxY > stepTopY) stepTopY = b.maxY;
                      } else {
                          blockedAboveStep = true;
                          break;
                      }
                  }
              }
          }
          if (!blockedAboveStep && stepTopY > pMinY + 0.01) {
              const stepDeltaY = stepTopY - pMinY + 0.002;
              pMinX = tryMinX; pMaxX = tryMaxX;
              pMinZ = tryMinZ; pMaxZ = tryMaxZ;
              pMinY += stepDeltaY; pMaxY += stepDeltaY;
              dx = origDx; dz = origDz;
              isGrounded = true;
          }
      }
    }

    px = pMinX + r;
    py = pMinY + hBottom;
    pz = pMinZ + r;

    if (boundaryRadius && boundaryRadius > 0) {
      px = Math.max(-boundaryRadius, Math.min(boundaryRadius, px));
      pz = Math.max(-boundaryRadius, Math.min(boundaryRadius, pz));
    }
    if (isGrounded) {
      hasDoubleJumpedRef.current = false;
    }

    const actualMoved = Math.hypot(px - startPx, pz - startPz);
    if (actualMoved > 0.001 && !isFlying.current) {
      stepTimer.current += actualMoved * 2.5;
      const bob = Math.sin(stepTimer.current);
      if (!isDeepSwim && isGrounded && bob < -0.9 && !lastStepPlayed.current) {
        const footBlock = getBlockTypeAt(px, py - 1.6, pz);
        playStepSound(footBlock, 0.04);
        lastStepPlayed.current = true;
      } else if (bob > 0) {
        lastStepPlayed.current = false;
      }
    }

    const isFlat = worldType === 'flat' || worldType === 'plano' || worldType === 'plano_infinito' || worldType === 'debug';

    if (autoJumpCooldownRef.current > 0) {
      autoJumpCooldownRef.current = Math.max(0, autoJumpCooldownRef.current - minDelta);
    }

    // Auto-Jump: ONLY trigger when intentionally pushing into a strictly 1-block climbable ledge with clear headroom
    if (autoJumpEnabled && (isGrounded || (isInWater && !isHeadUnderwater)) && !isFlying.current && dirLen > 0.12 && autoJumpCooldownRef.current <= 0) {
        const isBlockedX = origDx !== dx && Math.abs(dx) < Math.abs(origDx) - 0.001 && Math.abs(intentUnitX) > 0.35;
        const isBlockedZ = origDz !== dz && Math.abs(dz) < Math.abs(origDz) - 0.001 && Math.abs(intentUnitZ) > 0.35;
        if (isBlockedX || isBlockedZ) {
            const stepProbeDx = isBlockedX ? Math.sign(origDx) * 0.22 : 0;
            const stepProbeDz = isBlockedZ ? Math.sign(origDz) * 0.22 : 0;

            const fwdMinX = px + stepProbeDx - r + 0.02;
            const fwdMaxX = px + stepProbeDx + r - 0.02;
            const fwdMinZ = pz + stepProbeDz - r + 0.02;
            const fwdMaxZ = pz + stepProbeDz + r - 0.02;

            const elevatedMinY = pMinY + 1.05;
            const elevatedMaxY = pMaxY + 1.05;
            const headAboveMinY = pMaxY + 0.03;
            const headAboveMaxY = pMaxY + 1.1;

            let canClearStep = true;
            let hasLowStepObstacle = false;

            for (let i = 0; i < blockCount; i++) {
                const b = PLAYER_BOX_POOL[i];
                if (pMaxX - 0.02 > b.minX && pMinX + 0.02 < b.maxX && pMaxZ - 0.02 > b.minZ && pMinZ + 0.02 < b.maxZ) {
                    if (headAboveMaxY > b.minY && headAboveMinY < b.maxY) {
                        canClearStep = false;
                        break;
                    }
                }
                if (fwdMaxX > b.minX && fwdMinX < b.maxX && fwdMaxZ > b.minZ && fwdMinZ < b.maxZ) {
                    if (elevatedMaxY > b.minY && elevatedMinY < b.maxY) {
                        canClearStep = false;
                        break;
                    }
                    if (pMinY + 0.98 > b.minY && pMinY + 0.04 < b.maxY) {
                        hasLowStepObstacle = true;
                    }
                }
            }

            if (canClearStep && hasLowStepObstacle) {
                velocityY.current = isInWater ? 6.6 : 8.5;
                autoJumpCooldownRef.current = 0.28;
                if (!isCreative) {
                    gameState.addExhaustion(0.1);
                }
            }
        }
    }

    if (isJumpingRef.current && isGrounded && !isFlying.current && !isDeepSwim) {
        velocityY.current = 8.5;
        if (hungerEnabledForMode) {
            gameState.addExhaustion(0.1);
        }
    } else if (pressedJumpNow && !isGrounded && !isFlying.current && !isInWater && addonEffects?.doubleJump && !hasDoubleJumpedRef.current) {
        hasDoubleJumpedRef.current = true;
        velocityY.current = 8.2;
        if (particlesRef?.current && particlesRef.current.length < 110) {
          particlesRef.current.push({
            id: Date.now() + Math.random(),
            x: px,
            y: py - 1.4,
            z: pz,
            vx: 0,
            vy: -0.6,
            vz: 0,
            color: '#38bdf8',
            size: 0.14,
            life: 0.45,
          });
        }
    }

    // Swimming bubble & splash particles
    if (isInWater && (dirLen > 0.05 || isJumpingRef.current || Math.abs(velocityY.current) > 0.7) && particlesRef && particlesRef.current && Math.random() < 0.22) {
      particlesRef.current.push({
        id: Date.now() + Math.random(),
        x: px + (Math.random() - 0.5) * 0.6,
        y: isHeadUnderwater ? (py - 0.4 + Math.random() * 0.5) : (py - 0.8 + Math.random() * 0.35),
        z: pz + (Math.random() - 0.5) * 0.6,
        vx: (Math.random() - 0.5) * 0.4,
        vy: isHeadUnderwater ? (0.65 + Math.random() * 0.45) : (0.9 + Math.random() * 0.6),
        vz: (Math.random() - 0.5) * 0.4,
        color: Math.random() > 0.45 ? '#7dd3fc' : '#e0f2fe',
        size: isHeadUnderwater ? 0.075 : 0.095,
        life: 0.55
      });
    }

    // Oxygen / drowning update
    if (!isInvulnerableMode && !addonEffects?.aquaLungs) {
      const tookDrownDamage = gameState.updateWaterState(isInWater, isHeadUnderwater, minDelta);
      if (tookDrownDamage) {
        playHurtSound();
      }
    } else {
      gameState.updateWaterState(false, false, minDelta);
    }

    // Exhaustion for walking, sprinting, or swimming
    if ((isGrounded || isInWater) && (dx !== 0 || dz !== 0)) {
        if (hungerEnabledForMode) {
            const dist = Math.sqrt(dx*dx + dz*dz);
            gameState.addExhaustion(dist * (isInWater ? 0.065 : effectiveSprint ? 0.08 : 0.05));
        }
    }

    if (isInvulnerableMode) {
        if (gameState.health < 20) gameState.setHealth(20);
        if (gameState.food < 20) gameState.setFood(20);
        if (py < 0 && (isCreative || customModeRules?.invulnerable)) {
            py = (isFlat ? 55 : getWorldHeight(0, 0).h) + 2;
            px = 0;
            pz = 0;
            velocityY.current = 0;
        }
    } else {
        if (hungerEnabledForMode) {
          gameState.applyStarvation(minDelta);
        } else if (addonEffects?.phoenixRegen && gameState.health < 20 && Math.random() < minDelta * 0.6) {
          gameState.setHealth(Math.min(20, gameState.health + 1));
        }
        if (py < 0) {
            gameState.setHealth(gameState.health - minDelta * 10);
        }
        if (gameState.isRegenerating && particlesRef && particlesRef.current && Math.random() < 0.06) {
          particlesRef.current.push({
            id: Date.now() + Math.random(),
            x: px + (Math.random() - 0.5) * 0.7,
            y: py - 0.2 + Math.random() * 0.9,
            z: pz + (Math.random() - 0.5) * 0.7,
            vx: (Math.random() - 0.5) * 0.1,
            vy: 0.35 + Math.random() * 0.25,
            vz: (Math.random() - 0.5) * 0.1,
            color: Math.random() > 0.4 ? '#ef4444' : '#10b981',
            size: 0.08,
            life: 0.7
          });
        }
    }

    if (gameState.health <= 0 && !isInvulnerableMode) {
        if (modeNorm === 'hardcore') {
          if (!hardcoreTriggeredRef.current) {
            hardcoreTriggeredRef.current = true;
            onHardcoreDeath?.();
          }
        } else {
          px = 0;
          pz = 0;
          py = (isFlat ? 55 : getWorldHeight(0, 0).h) + 2;
          velocityY.current = 0;
          gameState.setHealth(20);
          gameState.setFood(20);
          gameState.air = 20;
          gameState.exhaustion = 0;
        }
    }

    // Lava and Portal fluid checks
    try {
      let isInsideNetherPortal = false;
      let isInsideEndPortal = false;
      for (let pdy = -1.6; pdy <= 0.2; pdy += 0.4) {
        const bAt = getBlockTypeAt(px, py + pdy, pz);
        if (bAt === BlockType.PORTAL) {
          isInsideNetherPortal = true;
          break;
        }
        if (bAt === BlockType.END_PORTAL) {
          isInsideEndPortal = true;
          break;
        }
      }

      if (isInsideEndPortal) {
        endPortalTimerRef.current += minDelta;
        if (endPortalTimerRef.current >= 1.0) {
          endPortalTimerRef.current = 0;
          if (onPortalTeleportRef.current) {
            onPortalTeleportRef.current(activeDimension === 'end' ? 'overworld' : 'end');
          }
        }
      } else {
        endPortalTimerRef.current = 0;
      }

      if (isInsideNetherPortal) {
        portalTimerRef.current += minDelta;
        if (portalTimerRef.current >= 1.5) {
          portalTimerRef.current = 0;
          if (onPortalTeleportRef.current) {
            onPortalTeleportRef.current(activeDimension === 'nether' ? 'overworld' : 'nether');
          }
        }
      } else {
        portalTimerRef.current = 0;
      }

      const isInsideLava = getBlockTypeAt(px, py, pz) === BlockType.LAVA || 
                           getBlockTypeAt(px, py - 0.8, pz) === BlockType.LAVA || 
                           getBlockTypeAt(px, py - 1.5, pz) === BlockType.LAVA;
      if (isInsideLava && !isInvulnerableMode) {
        lavaDamageTimerRef.current += minDelta;
        if (lavaDamageTimerRef.current >= 0.5) {
          lavaDamageTimerRef.current = 0;
          const dmgMult = difficulty === 'peaceful' ? 0 : getDifficultyDamageMultiplier(difficulty, customModeRules);
          const addonMult = addonEffects?.incomingDamageMultiplier ?? 1;
          const lavaDmg = Math.max(0, Math.round(applyArmorMitigation(4, equippedArmor) * dmgMult * addonMult));
          if (lavaDmg > 0) {
            gameState.setHealth(Math.max(0, gameState.health - lavaDmg));
            playHurtSound();
          }
        }
      } else {
        lavaDamageTimerRef.current = 0;
      }
    } catch (e) {}

    // Landing detection & visual bounce recovery
    if (!wasGroundedRef.current && isGrounded && !isFlying.current && !isInWater && preLandVelY < -3.6) {
      landSquashRef.current = Math.min(1, Math.abs(preLandVelY) / 14);
      if (localAnimStateRef) {
        localAnimStateRef.current.landedSeq = (localAnimStateRef.current.landedSeq || 0) + 1;
      }
    }
    wasGroundedRef.current = isGrounded;

    if (landSquashRef.current > 0) {
      landSquashRef.current = Math.max(0, landSquashRef.current - minDelta * 5.4);
    }
    if (celebrateTimerRef.current > 0) {
      celebrateTimerRef.current = Math.max(0, celebrateTimerRef.current - minDelta);
    }
    if (interactTimerRef.current > 0) {
      interactTimerRef.current = Math.max(0, interactTimerRef.current - minDelta);
    }

    // Visual camera height offsets (crouch + landing bounce) — collider physPos remains untouched
    crouchCamOffsetRef.current = THREE.MathUtils.damp(
      crouchCamOffsetRef.current,
      effectiveCrouch ? -0.26 : 0,
      14,
      minDelta
    );

    physPos.current.set(px, py, pz);
    playerPosRef.current.x = px;
    playerPosRef.current.y = py;
    playerPosRef.current.z = pz;

    let visualY = py + crouchCamOffsetRef.current - landSquashRef.current * 0.08;
    if ((isGrounded || isInWater) && actualMoved > 0.001) {
        visualY += Math.sin(stepTimer.current) * (isInWater ? 0.03 : effectiveSprint ? 0.052 : 0.038);
    }

    const radius = 3.8;
    const fwdX = -Math.sin(yaw.current) * Math.cos(pitch.current);
    const fwdY = Math.sin(pitch.current);
    const fwdZ = -Math.cos(yaw.current) * Math.cos(pitch.current);

    if (perspectiveRef.current === 'second' || perspectiveRef.current === 'third') {
      const isSecond = perspectiveRef.current === 'second';
      const targetCamX = isSecond ? px + fwdX * radius : px - fwdX * radius;
      const targetCamY = isSecond ? visualY + 0.65 + fwdY * 1.1 : visualY + 0.9 - fwdY * 1.1;
      const targetCamZ = isSecond ? pz + fwdZ * radius : pz - fwdZ * radius;
      const rayDx = targetCamX - px;
      const rayDy = targetCamY - visualY;
      const rayDz = targetCamZ - pz;
      const rayLen = Math.hypot(rayDx, rayDy, rayDz) || 1;
      let clampedDist = rayLen;
      for (let d = 0.45; d <= rayLen; d += 0.35) {
        const frac = d / rayLen;
        const sx = px + rayDx * frac;
        const sy = visualY + rayDy * frac;
        const sz = pz + rayDz * frac;
        const blk = getBlockTypeAt(sx, sy, sz);
        if (
          blk !== BlockType.AIR &&
          blk !== BlockType.WATER &&
          blk !== BlockType.LEAVES &&
          blk !== BlockType.PINE_LEAVES &&
          blk !== BlockType.CHERRY_LEAVES &&
          blk !== BlockType.AUTUMN_LEAVES &&
          blk !== BlockType.DARK_LEAVES &&
          blk !== BlockType.GLASS
        ) {
          clampedDist = Math.max(0.55, d - 0.35);
          break;
        }
      }
      const clampedFrac = clampedDist / rayLen;
      camera.position.set(px + rayDx * clampedFrac, visualY + rayDy * clampedFrac, pz + rayDz * clampedFrac);
      if (isSecond) {
        camera.lookAt(px, visualY - 0.1, pz);
      } else {
        camera.lookAt(px + fwdX * 2.5, visualY + fwdY * 2.0, pz + fwdZ * 2.5);
      }
    } else {
      camera.position.set(px, visualY, pz);
      camera.rotation.set(0, 0, 0, 'YXZ');
      camera.rotation.y = yaw.current;
      camera.rotation.x = pitch.current;
      camera.rotation.z = 0;
    }

    if (localSwingSeqRef && localSwingSeqRef.current > lastLocalSwingSeqRef.current) {
      lastLocalSwingSeqRef.current = localSwingSeqRef.current;
      armSwingProgress.current = 1.0;
      firstPersonSwingRef.current = 1.0;
    }
    if (playerRuntimeFlagsRef) {
      playerRuntimeFlagsRef.current.isGrounded = isGrounded;
      playerRuntimeFlagsRef.current.isInWater = isInWater;
      playerRuntimeFlagsRef.current.isFlying = isFlying.current;
      playerRuntimeFlagsRef.current.velocityY = velocityY.current;
      playerRuntimeFlagsRef.current.isFalling = !isGrounded && !isInWater && !isFlying.current && velocityY.current < -1.5;
    }
    if (playerPoseRef) {
      playerPoseRef.current.yaw = yaw.current;
      playerPoseRef.current.pitch = pitch.current;
    }

    const isMoving = Math.abs(moveVectorRef.current.x) > 0.01 || Math.abs(moveVectorRef.current.y) > 0.01;
    isMovingRef.current = isMoving && (isGrounded || isInWater);

    const pCamera = camera as any;
    const camAspect = pCamera?.aspect && pCamera.aspect > 0 ? pCamera.aspect : 1;
    const sprintFovBonus = !isZooming && effectiveSprint && isMoving && actualMoved > 0.01 ? 4.5 : 0;
    const baseTargetFov = isZooming ? (camAspect < 0.95 ? 24 : 15) : (fov + sprintFovBonus);
    const targetFov = camAspect < 0.95
      ? Math.min(104, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(baseTargetFov) * 0.5) * Math.min(1.85, 0.95 / camAspect))))
      : baseTargetFov;
    if (pCamera && pCamera.fov !== undefined && Math.abs(pCamera.fov - targetFov) > 0.05) {
      pCamera.fov = THREE.MathUtils.damp(pCamera.fov, targetFov, 12, minDelta);
      pCamera.updateProjectionMatrix();
    }

    if (armSwingProgress.current > 0) {
      armSwingProgress.current = Math.max(0, armSwingProgress.current - minDelta * 6.5);
    }

    if (isMoving) {
      walkPhaseRef.current += minDelta * (effectiveSprint ? 13.5 : effectiveCrouch ? 7.2 : 10.6);
    }

    const speedRatio = isMoving ? Math.min(1.5, Math.max(0.45, (actualMoved / Math.max(0.001, minDelta)) / 6.0)) : 0;
    const isMonkey = Boolean(customSkin?.monkeyMode);
    if (localAnimStateRef) {
      localAnimStateRef.current.sprinting = effectiveSprint && isMoving;
      localAnimStateRef.current.crouching = effectiveCrouch;
      localAnimStateRef.current.jumping = !isGrounded && !isFlying.current && !isInWater && velocityY.current > 0.4;
      localAnimStateRef.current.falling = !isGrounded && !isFlying.current && !isInWater && velocityY.current < -1.5;
      localAnimStateRef.current.monkeyMode = isMonkey;
      localAnimStateRef.current.speedRatio = Number(speedRatio.toFixed(2));
    }

    if (playerGroupRef.current) {
      playerGroupRef.current.position.set(px, py - 1.5, pz);
      playerGroupRef.current.rotation.set(0, yaw.current, 0);

      applyCharacterProceduralPose(
        {
          bodyRoot: bodyRootRef.current,
          head: headGroupRef.current,
          torso: torsoGroupRef.current,
          leftArm: leftArmRef.current,
          rightArm: rightArmRef.current,
          leftLeg: leftLegRef.current,
          rightLeg: rightLegRef.current,
          cape: capeRef.current,
        },
        {
          dt: minDelta,
          time: state.clock.getElapsedTime(),
          walkPhase: walkPhaseRef.current,
          isMoving,
          speedRatio,
          isSprinting: effectiveSprint,
          isCrouching: effectiveCrouch,
          isGrounded,
          isInWater,
          isDeepSwim,
          velocityY: velocityY.current,
          landSquash: landSquashRef.current,
          swingAmt: armSwingProgress.current,
          interactAmt: interactTimerRef.current > 0 ? interactTimerRef.current / 0.36 : 0,
          celebrateAmt: celebrateTimerRef.current > 0 ? Math.min(1, celebrateTimerRef.current * 1.4) : 0,
          monkeyMode: isMonkey,
          emoteId: customSkin?.emoteId || 'idle',
          headPitch: -pitch.current,
        }
      );
    }

    const now = performance.now();
    if (now - lastStateUpdate.current > 100) {
        const prevRep = recentReportedRef.current[recentReportedRef.current.length - 1];
        const movedSinceReport =
          !prevRep ||
          Math.abs(px - prevRep.x) > 0.004 ||
          Math.abs(py - prevRep.y) > 0.004 ||
          Math.abs(pz - prevRep.z) > 0.004;
        if (movedSinceReport || now - lastStateUpdate.current > 1200) {
          const reportedPos = { x: px, y: py, z: pz };
          recentReportedRef.current.push(reportedPos);
          if (recentReportedRef.current.length > 8) {
            recentReportedRef.current.shift();
          }
          onUpdatePosRef.current(reportedPos);
          lastStateUpdate.current = now;
        }
    }

    setAudioListenerPose({ x: px, y: py, z: pz }, yaw.current);

    if (now - lastAmbientUpdate.current > 250) {
        lastAmbientUpdate.current = now;
        try {
          const isUnder = isHeadUnderwater || getBlockTypeAt(px, py - 0.2, pz) === BlockType.WATER;
          const isNear = isUnder || isInWater ||
            getBlockTypeAt(px, py - 1, pz) === BlockType.WATER || 
            getBlockTypeAt(px + 1, py - 1, pz) === BlockType.WATER ||
            getBlockTypeAt(px - 1, py - 1, pz) === BlockType.WATER ||
            getBlockTypeAt(px, py - 1, pz + 1) === BlockType.WATER ||
            getBlockTypeAt(px, py - 1, pz - 1) === BlockType.WATER;
          const curBiome = getWorldHeight(px, pz).biome;
          updateAmbientEnvironment(isUnder, isNear, py, curBiome, weather);
        } catch (e) {}
    }
  });

  if (isSpectator) return null;

  if (perspective === 'first') {
    return (
      <FirstPersonHand
        skinId={characterSkin}
        customSkin={customSkin}
        heldBlock={currentBlock}
        visible={true}
        isMovingRef={isMovingRef}
        armSwingRef={firstPersonSwingRef}
        monkeyMode={Boolean(customSkin?.monkeyMode)}
        isSprintingRef={isSprintingRef}
        isCrouchingRef={isCrouchingRef}
      />
    );
  }

  return (
    <group ref={playerGroupRef} position={[physPos.current.x, physPos.current.y - 1.5, physPos.current.z]} rotation={[0, yaw.current, 0]}>
      <CharacterModel
        skinId={characterSkin}
        customSkin={customSkin}
        heldBlock={currentBlock}
        equippedArmor={equippedArmor}
        refs={{
          bodyRootRef,
          headGroupRef,
          torsoGroupRef,
          leftArmRef,
          rightArmRef,
          leftLegRef,
          rightLegRef,
          capeRef,
        }}
      />
    </group>
  );
};

interface NightMobSpawnerProps {
  gameTimeRef: React.MutableRefObject<number>;
  entitiesRef: React.MutableRefObject<Record<string, EntityData[]>>;
  setEntities: React.Dispatch<React.SetStateAction<Record<string, EntityData[]>>>;
  playerPosRef: React.MutableRefObject<Vector3D>;
  chunksRef: React.MutableRefObject<Record<string, Uint8Array>>;
}

const NightMobSpawner: React.FC<NightMobSpawnerProps> = ({
  gameTimeRef,
  entitiesRef,
  setEntities,
  playerPosRef,
  chunksRef
}) => {
  const spawnerTimerRef = useRef(0);

  useFrame((state, delta) => {
    if (!playerPosRef.current) return;
    const minDelta = Math.min(delta, 0.1);
    spawnerTimerRef.current += minDelta;
    if (spawnerTimerRef.current > 4.0) {
      spawnerTimerRef.current = 0;
      const sunY = Math.sin(gameTimeRef.current) * 150;
      const isNight = sunY < 0; // properly night
      
      const isCreative = gameState.isCreative() || gameState.isSpectator();
      const isNoMobWorld =
        normalizeGameMode(activeGameMode) === 'minigames' ||
        activeWorldType === 'debug' ||
        activeWorldType === 'flat' ||
        activeWorldType === 'plano' ||
        activeWorldType === 'plano_infinito' ||
        activeWorldDifficulty === 'peaceful' ||
        (activeCustomModeRules ? !activeCustomModeRules.mobSpawning : false);
      if (isNight && !isCreative && !isNoMobWorld) {
        const currentEntities = { ...entitiesRef.current };
        let hostileCount = 0;
        Object.values(currentEntities).flat().forEach((e: EntityData) => {
          if (e.type === EntityType.ZOMBIE || e.type === EntityType.SKELETON || e.type === EntityType.CREEPER) {
            hostileCount++;
          }
        });

        if (hostileCount < 5) {
          // Spawn a mob 16 to 28 blocks away from player safely
          const pX = playerPosRef.current.x;
          const pZ = playerPosRef.current.z;
          const angle = Math.random() * Math.PI * 2;
          const dist = 16 + Math.random() * 12;
          const spawnWx = Math.round(pX + Math.cos(angle) * dist);
          const spawnWz = Math.round(pZ + Math.sin(angle) * dist);

          const cx = Math.floor(spawnWx / CHUNK_SIZE);
          const cz = Math.floor(spawnWz / CHUNK_SIZE);
          const chunkKey = `${cx},${cz}`;

          if (chunksRef.current && chunksRef.current[chunkKey]) {
            const terrain = getWorldHeight(spawnWx, spawnWz);
            const h = terrain.h + 0.5;
            const groundY = Math.round(terrain.h);
            const spawnChunk = chunksRef.current[chunkKey];
            const slx = ((spawnWx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const slz = ((spawnWz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const b1 =
              groundY + 1 < WORLD_HEIGHT
                ? spawnChunk[(slx * CHUNK_SIZE * WORLD_HEIGHT) + ((groundY + 1) * CHUNK_SIZE) + slz]
                : BlockType.BEDROCK;
            const b2 =
              groundY + 2 < WORLD_HEIGHT
                ? spawnChunk[(slx * CHUNK_SIZE * WORLD_HEIGHT) + ((groundY + 2) * CHUNK_SIZE) + slz]
                : BlockType.BEDROCK;
            const spawnHasClearance =
              terrain.h >= 56 &&
              h > 0 &&
              h + 2.5 < WORLD_HEIGHT &&
              (b1 === BlockType.AIR || b1 === BlockType.SNOW_LAYER) &&
              b2 === BlockType.AIR;
            if (spawnHasClearance) {
              const rand = Math.random();
              let mType = terrain.biome === 'snow' && rand < 0.78 ? EntityType.FROZEN_ZOMBIE : EntityType.ZOMBIE;
              if (rand < 0.10) mType = EntityType.ENDERMAN;
              else if (rand < 0.32) mType = EntityType.CREEPER;
              else if (rand < 0.62) {
                if (terrain.biome === 'snow') mType = rand < 0.46 ? EntityType.FROZEN_ZOMBIE : EntityType.SNOW_SKELETON;
                else if (terrain.biome === 'swamp') mType = EntityType.SWAMP_SKELETON;
                else mType = EntityType.SKELETON;
              } else if (terrain.biome === 'snow') {
                mType = EntityType.FROZEN_ZOMBIE;
              }

              const newId = `dynamic_hostile_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
              const newMob: EntityData = {
                id: newId,
                type: mType,
                pos: { x: spawnWx, y: h, z: spawnWz },
                rot: Math.random() * Math.PI * 2
              };

              const existingChunkMobs = currentEntities[chunkKey] || [];
              entitiesRef.current[chunkKey] = [...existingChunkMobs, newMob];
              setEntities({ ...entitiesRef.current });
            }
          }
        }
      }
    }
  });

  return null;
};

const TARGET_EDGE_GEO = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.012, 1.012, 1.012));
const TARGET_GHOST_GEO = new THREE.BoxGeometry(0.985, 0.985, 0.985);
const REALM_SPHERE_WIRE_GEO = new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 16, 10));
const RAY_DIR_SCRATCH = new THREE.Vector3();

const getBrushOffsets = (
  brush: 'single' | 'line3' | 'wall3x2',
  lookX: number,
  lookZ: number
): [number, number, number][] => {
  if (brush === 'single') return [[0, 0, 0]];
  // Perpendicular horizontal axis based on dominant facing direction
  const absX = Math.abs(lookX);
  const absZ = Math.abs(lookZ);
  const sideX = absX >= absZ ? 0 : 1;
  const sideZ = absX >= absZ ? 1 : 0;
  if (brush === 'line3') {
    return [
      [-sideX, 0, -sideZ],
      [0, 0, 0],
      [sideX, 0, sideZ],
    ];
  }
  // wall3x2: 3 wide x 2 tall
  return [
    [-sideX, 0, -sideZ],
    [0, 0, 0],
    [sideX, 0, sideZ],
    [-sideX, 1, -sideZ],
    [0, 1, 0],
    [sideX, 1, sideZ],
  ];
};

const isInteractiveBlock = (blk: number) =>
  blk === BlockType.DOOR ||
  blk === BlockType.CRAFTING_TABLE ||
  blk === BlockType.FURNACE ||
  blk === BlockType.CARTOGRAPHY_TABLE ||
  blk === BlockType.CHEST ||
  blk === BlockType.BED ||
  blk === BlockType.BED_HEAD ||
  blk === BlockType.JUKEBOX;

const isHandheldWeaponOrTool = (blk: number) =>
  blk === BlockType.SWORD ||
  blk === BlockType.PICKAXE ||
  blk === BlockType.AXE ||
  blk === BlockType.SHOVEL ||
  blk === BlockType.WOOD_SWORD ||
  blk === BlockType.WOOD_PICKAXE ||
  blk === BlockType.WOOD_SHOVEL ||
  blk === BlockType.STONE_SWORD ||
  blk === BlockType.STONE_AXE ||
  blk === BlockType.IRON_PICKAXE ||
  blk === BlockType.IRON_AXE ||
  blk === BlockType.IRON_SHOVEL ||
  blk === BlockType.GOLD_SWORD ||
  blk === BlockType.GOLD_PICKAXE ||
  blk === BlockType.GOLD_AXE ||
  blk === BlockType.GOLD_SHOVEL ||
  blk === BlockType.DIAMOND_SWORD ||
  blk === BlockType.DIAMOND_PICKAXE ||
  blk === BlockType.DIAMOND_AXE ||
  blk === BlockType.DIAMOND_SHOVEL ||
  blk === BlockType.FROST_PICKAXE ||
  blk === BlockType.EVERGREEN_AXE ||
  blk === BlockType.SNOW_SHOVEL ||
  blk === BlockType.CANDY_CANE_SWORD;

const isToolBlock = (blk: number) =>
  isHandheldWeaponOrTool(blk) ||
  blk === BlockType.MAP ||
  blk === BlockType.LOCATOR_MAP;

interface AimedVoxelTarget {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  hitX: number;
  hitY: number;
  hitZ: number;
  placeX: number;
  placeY: number;
  placeZ: number;
  hitBlock: BlockType;
  lookX: number;
  lookZ: number;
}

const TargetBlockHighlight: React.FC<{
  chunksRef: React.MutableRefObject<Record<string, Uint8Array>>;
  currentBlockRef: React.MutableRefObject<BlockType>;
  buildBrushRef: React.MutableRefObject<'single' | 'line3' | 'wall3x2'>;
  interactionModeRef: React.MutableRefObject<'break' | 'place'>;
  aimedVoxelRef: React.MutableRefObject<AimedVoxelTarget | null>;
  playerPosRef: React.MutableRefObject<Vector3D>;
  realmEditorConfigRef: React.MutableRefObject<RealmEditorConfig | undefined>;
  onAimedBlockChangeRef?: React.MutableRefObject<((info: { blockType: BlockType; x: number; y: number; z: number } | null) => void) | undefined>;
  entitiesRef?: React.MutableRefObject<Record<string, EntityData[]>>;
  aimedVillagerRef?: React.MutableRefObject<EntityData | null>;
  isHoldingBreakRef?: React.MutableRefObject<boolean>;
}> = ({
  chunksRef,
  currentBlockRef,
  buildBrushRef,
  interactionModeRef,
  aimedVoxelRef,
  playerPosRef,
  realmEditorConfigRef,
  onAimedBlockChangeRef,
  entitiesRef,
  aimedVillagerRef,
  isHoldingBreakRef,
}) => {
  const wireframeRef = useRef<THREE.LineSegments>(null);
  const wireMatRef = useRef<THREE.LineBasicMaterial>(null);
  const sphereWireRef = useRef<THREE.LineSegments>(null);
  const sphereMatRef = useRef<THREE.LineBasicMaterial>(null);
  const ghostGroupRef = useRef<THREE.Group>(null);
  const ghostMeshesRef = useRef<(THREE.Mesh | null)[]>([]);
  const ghostMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const lastReportedAimRef = useRef<string>('');

  const reusablePoint = useMemo(() => new THREE.Vector3(), []);
  const reusableNormal = useMemo(() => new THREE.Vector3(), []);
  const persistentTargetRef = useRef<AimedVoxelTarget>({
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    hitX: 0,
    hitY: 0,
    hitZ: 0,
    placeX: 0,
    placeY: 0,
    placeZ: 0,
    hitBlock: BlockType.AIR,
    lookX: 0,
    lookZ: 0,
  });

  const lastRayStateRef = useRef({
    px: NaN,
    py: NaN,
    pz: NaN,
    qx: NaN,
    qy: NaN,
    qz: NaN,
    qw: NaN,
    blk: -1,
    mode: '',
    brush: '',
    realmSig: '',
    ts: 0,
    wireColor: '',
    sphereColor: '',
    ghostColor: '',
  });

  useFrame(({ camera }) => {
    const wire = wireframeRef.current;
    const ghostGroup = ghostGroupRef.current;
    const sphereWire = sphereWireRef.current;
    if (!wire || !ghostGroup) return;

    const rayCache = lastRayStateRef.current;
    const nowRayMs = performance.now();
    const realmCfgQuick = realmEditorConfigRef.current;
    const realmSig = realmCfgQuick
      ? `${realmCfgQuick.enabled ? 1 : 0}_${realmCfgQuick.tool}_${realmCfgQuick.radius}_${realmCfgQuick.applyColorToShapes ? 1 : 0}_${realmCfgQuick.eraseColorMode ? 1 : 0}_${realmCfgQuick.selectedColor}`
      : '';
    const camMoved =
      Math.abs(camera.position.x - rayCache.px) > 0.002 ||
      Math.abs(camera.position.y - rayCache.py) > 0.002 ||
      Math.abs(camera.position.z - rayCache.pz) > 0.002 ||
      Math.abs(camera.quaternion.x - rayCache.qx) > 0.001 ||
      Math.abs(camera.quaternion.y - rayCache.qy) > 0.001 ||
      Math.abs(camera.quaternion.z - rayCache.qz) > 0.001 ||
      Math.abs(camera.quaternion.w - rayCache.qw) > 0.001;
    const toolChanged =
      rayCache.blk !== currentBlockRef.current ||
      rayCache.mode !== interactionModeRef.current ||
      rayCache.brush !== buildBrushRef.current ||
      rayCache.realmSig !== realmSig ||
      (rayCache as any).chunksObj !== chunksRef.current;

    const refreshInterval = isHoldingBreakRef?.current ? 45 : 220;
    if (!camMoved && !toolChanged && nowRayMs - rayCache.ts < refreshInterval) {
      return;
    }
    (rayCache as any).chunksObj = chunksRef.current;

    rayCache.px = camera.position.x;
    rayCache.py = camera.position.y;
    rayCache.pz = camera.position.z;
    rayCache.qx = camera.quaternion.x;
    rayCache.qy = camera.quaternion.y;
    rayCache.qz = camera.quaternion.z;
    rayCache.qw = camera.quaternion.w;
    rayCache.blk = currentBlockRef.current;
    rayCache.mode = interactionModeRef.current;
    rayCache.brush = buildBrushRef.current;
    rayCache.realmSig = realmSig;
    rayCache.ts = nowRayMs;

    camera.getWorldDirection(RAY_DIR_SCRATCH);
    const ox = camera.position.x;
    const oy = camera.position.y;
    const oz = camera.position.z;
    const dx = RAY_DIR_SCRATCH.x;
    const dy = RAY_DIR_SCRATCH.y;
    const dz = RAY_DIR_SCRATCH.z;

    let vx = Math.round(ox);
    let vy = Math.round(oy);
    let vz = Math.round(oz);

    const stepX = dx >= 0 ? 1 : -1;
    const stepY = dy >= 0 ? 1 : -1;
    const stepZ = dz >= 0 ? 1 : -1;

    const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX = dx !== 0 ? (vx + stepX * 0.5 - ox) / dx : Infinity;
    let tMaxY = dy !== 0 ? (vy + stepY * 0.5 - oy) / dy : Infinity;
    let tMaxZ = dz !== 0 ? (vz + stepZ * 0.5 - oz) / dz : Infinity;

    const maxDist = 7.5;
    let t = 0;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    let hitBlk = BlockType.AIR;
    const currentChunks = chunksRef.current;
    const wantsLiquid = currentBlockRef.current === BlockType.BUCKET_EMPTY;

    for (let step = 0; step < 24; step++) {
      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          t = tMaxX;
          tMaxX += tDeltaX;
          vx += stepX;
          nx = -stepX; ny = 0; nz = 0;
        } else {
          t = tMaxZ;
          tMaxZ += tDeltaZ;
          vz += stepZ;
          nx = 0; ny = 0; nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          t = tMaxY;
          tMaxY += tDeltaY;
          vy += stepY;
          nx = 0; ny = -stepY; nz = 0;
        } else {
          t = tMaxZ;
          tMaxZ += tDeltaZ;
          vz += stepZ;
          nx = 0; ny = 0; nz = -stepZ;
        }
      }

      if (t > maxDist || vy < 0 || vy >= WORLD_HEIGHT) break;

      const cx = Math.floor(vx / CHUNK_SIZE);
      const cz = Math.floor(vz / CHUNK_SIZE);
      const chunk = currentChunks[`${cx},${cz}`];
      if (!chunk) continue;

      const lx = ((vx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((vz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const blk = chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (vy * CHUNK_SIZE) + lz] as BlockType;

      if (blk !== BlockType.AIR && (wantsLiquid || (blk !== BlockType.WATER && blk !== BlockType.LAVA))) {
        if (blk === BlockType.BED || blk === BlockType.BED_HEAD) {
          // Ray-AABB slab intersection against the 0.5625-tall bed sub-box
          const bMinX = vx - 0.48, bMaxX = vx + 0.48;
          const bMinY = vy - 0.5, bMaxY = vy + 0.0625;
          const bMinZ = vz - 0.48, bMaxZ = vz + 0.48;
          const invDx = dx !== 0 ? 1 / dx : 1e9;
          const invDy = dy !== 0 ? 1 / dy : 1e9;
          const invDz = dz !== 0 ? 1 / dz : 1e9;

          const tx1 = (bMinX - ox) * invDx;
          const tx2 = (bMaxX - ox) * invDx;
          const ty1 = (bMinY - oy) * invDy;
          const ty2 = (bMaxY - oy) * invDy;
          const tz1 = (bMinZ - oz) * invDz;
          const tz2 = (bMaxZ - oz) * invDz;

          const tEnterX = Math.min(tx1, tx2);
          const tExitX = Math.max(tx1, tx2);
          const tEnterY = Math.min(ty1, ty2);
          const tExitY = Math.max(ty1, ty2);
          const tEnterZ = Math.min(tz1, tz2);
          const tExitZ = Math.max(tz1, tz2);

          const tBedEnter = Math.max(tEnterX, tEnterY, tEnterZ);
          const tBedExit = Math.min(tExitX, tExitY, tExitZ);
          if (tBedExit < Math.max(0, tBedEnter) || tBedEnter > maxDist) {
            continue;
          }
          t = Math.max(0, tBedEnter);
          if (tEnterY >= tEnterX && tEnterY >= tEnterZ) {
            nx = 0; ny = dy >= 0 ? -1 : 1; nz = 0;
          } else if (tEnterX >= tEnterZ) {
            nx = dx >= 0 ? -1 : 1; ny = 0; nz = 0;
          } else {
            nx = 0; ny = 0; nz = dz >= 0 ? -1 : 1;
          }
          hitBlk = blk;
          break;
        }
        hitBlk = blk;
        break;
      }
    }

    if (aimedVillagerRef) {
      let bestVillager: EntityData | null = null;
      let bestScore = 0.86;
      const maxBlockDist = hitBlk === BlockType.AIR ? 5.6 : Math.min(5.6, t + 0.25);
      const entMap = entitiesRef?.current;
      if (entMap) {
        for (const ck in entMap) {
          const list = entMap[ck];
          if (!Array.isArray(list)) continue;
          for (let i = 0; i < list.length; i++) {
            const ent = list[i];
            if (!ent || ent.type !== EntityType.VILLAGER || !ent.pos) continue;
            const vxRel = ent.pos.x - ox;
            const vyRel = (ent.pos.y + 0.95) - oy;
            const vzRel = ent.pos.z - oz;
            const dEnt = Math.hypot(vxRel, vyRel, vzRel);
            if (dEnt <= 0.25 || dEnt > maxBlockDist) continue;
            const dot = (vxRel * dx + vyRel * dy + vzRel * dz) / dEnt;
            if (dot > bestScore) {
              bestScore = dot;
              bestVillager = ent;
            }
          }
        }
      }
      aimedVillagerRef.current = bestVillager;
    }

    if (hitBlk === BlockType.AIR) {
      aimedVoxelRef.current = null;
      if (lastReportedAimRef.current !== '') {
        lastReportedAimRef.current = '';
        onAimedBlockChangeRef?.current?.(null);
      }
      wire.visible = false;
      ghostGroup.visible = false;
      if (sphereWire) sphereWire.visible = false;
      return;
    }

    reusablePoint.set(ox + dx * t, oy + dy * t, oz + dz * t);
    reusableNormal.set(nx, ny, nz);

    const placeX = vx + nx;
    const placeY = vy + ny;
    const placeZ = vz + nz;

    const target = persistentTargetRef.current;
    target.point.copy(reusablePoint);
    target.normal.copy(reusableNormal);
    target.hitX = vx;
    target.hitY = vy;
    target.hitZ = vz;
    target.placeX = placeX;
    target.placeY = placeY;
    target.placeZ = placeZ;
    target.hitBlock = hitBlk;
    target.lookX = dx;
    target.lookZ = dz;
    aimedVoxelRef.current = target;
    const nextAimSig = `${hitBlk}:${vx},${vy},${vz}`;
    if (lastReportedAimRef.current !== nextAimSig) {
      lastReportedAimRef.current = nextAimSig;
      onAimedBlockChangeRef?.current?.({ blockType: hitBlk, x: vx, y: vy, z: vz });
    }

    const realmCfg = realmEditorConfigRef.current;
    const realmActive = !!(realmCfg?.enabled && realmCfg.tool !== 'none');

    wire.visible = true;
    if (hitBlk === BlockType.BED || hitBlk === BlockType.BED_HEAD) {
      wire.position.set(vx, vy - 0.21875, vz);
      wire.scale.set(0.95, 0.57, 0.98);
    } else {
      wire.position.set(vx, vy, vz);
      wire.scale.set(1, 1, 1);
    }
    const interactive = isInteractiveBlock(hitBlk);
    if (wireMatRef.current) {
      let nextWireColor = '#e2e8f0';
      if (realmActive && realmCfg) {
        if (realmCfg.tool === 'paint') {
          nextWireColor = realmCfg.eraseColorMode ? '#f8fafc' : (realmCfg.selectedColor || '#ff2a6d');
        } else if (realmCfg.tool === 'erase_sphere') {
          nextWireColor = '#f43f5e';
        } else {
          nextWireColor = realmCfg.applyColorToShapes && !realmCfg.eraseColorMode ? (realmCfg.selectedColor || '#38bdf8') : '#38bdf8';
        }
      } else {
        nextWireColor = interactive
          ? '#fbbf24'
          : interactionModeRef.current === 'break'
            ? '#ef4444'
            : '#e2e8f0';
      }
      if (rayCache.wireColor !== nextWireColor) {
        rayCache.wireColor = nextWireColor;
        wireMatRef.current.color.set(nextWireColor);
      }
    }

    if (sphereWire) {
      if (realmActive && realmCfg && (realmCfg.tool === 'sphere' || realmCfg.tool === 'erase_sphere' || realmCfg.tool === 'platform')) {
        const previewR = Math.max(1, Math.min(25, Math.round(realmCfg.radius || 5)));
        sphereWire.visible = true;
        if (realmCfg.tool === 'erase_sphere') {
          sphereWire.position.set(vx, vy, vz);
        } else {
          sphereWire.position.set(placeX, placeY, placeZ);
        }
        if (realmCfg.tool === 'platform') {
          sphereWire.scale.set(previewR + 0.35, 0.55, previewR + 0.35);
        } else {
          sphereWire.scale.setScalar(previewR + 0.35);
        }
        if (sphereMatRef.current) {
          let nextSphereColor = '#38bdf8';
          if (realmCfg.tool === 'erase_sphere') {
            nextSphereColor = '#f43f5e';
          } else if (realmCfg.applyColorToShapes && !realmCfg.eraseColorMode) {
            nextSphereColor = realmCfg.selectedColor || '#38bdf8';
          }
          if (rayCache.sphereColor !== nextSphereColor) {
            rayCache.sphereColor = nextSphereColor;
            sphereMatRef.current.color.set(nextSphereColor);
          }
        }
      } else {
        sphereWire.visible = false;
      }
    }

    const held = currentBlockRef.current;
    const showGhosts = !realmActive && !interactive && !isToolBlock(held) && held !== BlockType.BUCKET_EMPTY;

    if (!showGhosts || placeY < 0 || placeY >= WORLD_HEIGHT) {
      ghostGroup.visible = false;
      return;
    }

    const offsets = getBrushOffsets(buildBrushRef.current, dx, dz);
    const currPos = playerPosRef.current;
    const pMinX = currPos.x - 0.28, pMaxX = currPos.x + 0.28;
    const pMinY = currPos.y - 1.48, pMaxY = currPos.y + 0.22;
    const pMinZ = currPos.z - 0.28, pMaxZ = currPos.z + 0.28;

    ghostGroup.visible = true;
    if (ghostMatRef.current) {
      const nextGhostColor = BLOCK_COLORS[held] || '#34d399';
      if (rayCache.ghostColor !== nextGhostColor) {
        rayCache.ghostColor = nextGhostColor;
        ghostMatRef.current.color.set(nextGhostColor);
      }
    }

    for (let i = 0; i < 6; i++) {
      const m = ghostMeshesRef.current[i];
      if (!m) continue;
      if (i < offsets.length) {
        const tx = placeX + offsets[i][0];
        const ty = placeY + offsets[i][1];
        const tz = placeZ + offsets[i][2];
        const overlaps =
          tx + 0.5 > pMinX && tx - 0.5 < pMaxX &&
          ty + 0.5 > pMinY && ty - 0.5 < pMaxY &&
          tz + 0.5 > pMinZ && tz - 0.5 < pMaxZ;
        if (!overlaps && ty >= 0 && ty < WORLD_HEIGHT) {
          m.visible = true;
          m.position.set(tx, ty, tz);
        } else {
          m.visible = false;
        }
      } else {
        m.visible = false;
      }
    }
  });

  return (
    <>
      <lineSegments ref={wireframeRef} geometry={TARGET_EDGE_GEO} visible={false} renderOrder={2}>
        <lineBasicMaterial ref={wireMatRef} color="#e2e8f0" transparent opacity={0.9} depthTest />
      </lineSegments>
      <lineSegments ref={sphereWireRef} geometry={REALM_SPHERE_WIRE_GEO} visible={false} renderOrder={2}>
        <lineBasicMaterial ref={sphereMatRef} color="#38bdf8" transparent opacity={0.55} depthTest />
      </lineSegments>
      <group ref={ghostGroupRef} visible={false}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <mesh
            key={i}
            ref={(el) => { ghostMeshesRef.current[i] = el; }}
            geometry={TARGET_GHOST_GEO}
            renderOrder={1}
          >
            <meshBasicMaterial
              ref={i === 0 ? ghostMatRef : undefined}
              color="#34d399"
              transparent
              opacity={0.38}
              depthWrite={false}
            />
          </mesh>
        ))}
      </group>
    </>
  );
};

const VoxelWorld: React.FC<VoxelWorldProps> = ({ 
    currentBlock, playerPos, onBlockChange, moveVector, lookOffsetRef, interactionMode, isJumping,
    perspective = 'first', fov = 65, isZooming = false, ultraOptimization = false,
    worldId, initialEdits, onBlockEdit,
    gameMode = 'survival', worldType = 'normal',
    seed,
    difficulty = 'normal',
    dayNightCycle = true,
    boundaryRadius,
    customModeRules = null,
    minigameConfig = null,
    hardcoreDead = false,
    onHardcoreDeath,
    addonEffects = EMPTY_ADDON_EFFECTS,
    chunkPreset,
    textureProfile = 'normal',
    onSelectBlock,
    onOpenCraftingTable,
    onOpenFurnace,
    onOpenCartographyTable,
    onOpenChest,
    onOpenVillagerTrade,
    villagerTradeSync,
    isHudAttackHeld = false,
    onUseMap,
    survivalInventory,
    onUpdateSurvivalInventory,
    weather = 'clear',
    dimension = 'overworld',
    onPortalTeleport,
    activePlayers,
    autoJumpEnabled = true,
    voxelActionsRef,
    userRole = 'user',
    biomeConfig = null,
    noiseConfig,
    perfConfig,
    attackTrigger,
    placeTrigger,
    buildBrush = 'single',
    characterSkin = 'cyber',
    customSkin,
    playerPoseRef,
    externalMoveVectorRef,
    geminiAgentConfig,
    geminiAgentPosRef,
    geminiAgentBagRef,
    geminiAgentMemoryResetTrigger = 0,
    geminiAgentChatPrompt = null,
    onGeminiAgentSpeak,
    onGeminiAgentTelemetry,
    lang = 'es',
    initialBlockColors,
    onBatchWorldEdit,
    realmEditorConfig,
    realmActionRequest,
    onRealmUndoChange,
    virtualRotationDeg = 0,
    toolEnchantments,
    equippedArmor,
    ownedHolidayItems,
    initialWorldDrops,
    onWorldDropsChange,
    onPickupWorldDrop,
    onFindCandyCoins,
    onFrozenZombieDefeated,
    onVisitFrozenBiome,
    onAimedBlockChange,
    isSprinting = false,
    isCrouching = false,
    celebrateTrigger = 0,
    interactTrigger = 0,
    localAnimStateRef,
    isAppBackgrounded = false,
    isMultiWindowActive = false,
    isCompactPopupWindow = false,
    ramTierGb = 6,
    onPerfTelemetry,
    initialVillagerStates,
    onVillagerStatesChange,
    templateId = null,
    biomeProfile = 'default',
    christmasExpansion,
    activeChristmasActivity = null,
    onCollectHiddenGift,
    onInteractChristmasNpc,
    onDiscoverPolarZone,
    onActivityCheckpointHit,
}) => {
  const [isVisibilitySuspended, setIsVisibilitySuspended] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.hidden) : false
  );
  const [webglContextLost, setWebglContextLost] = useState<boolean>(false);
  const webglCanvasCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const onVisibilityChange = () => setIsVisibilitySuspended(Boolean(document.hidden));
    const onAppBg = () => setIsVisibilitySuspended(true);
    const onAppFg = () => setIsVisibilitySuspended(Boolean(document.hidden));
    const onTrimMem = () => {
      try {
        clearNoiseCaches();
      } catch {}
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('app-background', onAppBg);
    window.addEventListener('app-foreground', onAppFg);
    window.addEventListener('app-trim-memory', onTrimMem);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('app-background', onAppBg);
      window.removeEventListener('app-foreground', onAppFg);
      window.removeEventListener('app-trim-memory', onTrimMem);
      webglCanvasCleanupRef.current?.();
      webglCanvasCleanupRef.current = null;
    };
  }, []);
  const isRenderSuspended = Boolean(isAppBackgrounded || isVisibilitySuspended);
  const isRenderSuspendedRef = useRef(isRenderSuspended);
  isRenderSuspendedRef.current = isRenderSuspended;
  const [dynamicThermalLevel, setDynamicThermalLevel] = useState<0 | 1 | 2 | 3>(0);
  activeWorldId = worldId || 'temp';
  activeWorldSeed = typeof seed === 'number' && !isNaN(seed) ? seed : 0;
  activeWorldType = worldType || 'normal';
  activeGameMode = normalizeGameMode(gameMode);
  activeBiomeProfile = biomeProfile || 'default';
  activeTemplateId = templateId || null;
  activeDimension = dimension;
  activeUserRole = userRole;
  activeBiomeConfig = biomeConfig;
  activeNoiseConfig = noiseConfig || DEFAULT_NOISE_CONFIG;
  activeWorldDifficulty = difficulty;
  activeCustomModeRules = customModeRules || null;
  const worldPolicy = resolveWorldIsolationPolicy({
    worldType,
    gameMode,
    dimension,
    templateId,
    christmasEventActive: isChristmasEventActive(),
  });
  const addonEffectsRef = useRef<ActiveAddonEffects>(addonEffects || EMPTY_ADDON_EFFECTS);
  addonEffectsRef.current = addonEffects || EMPTY_ADDON_EFFECTS;
  const [textureRevision, setTextureRevision] = useState(0);
  useEffect(() => {
    TextureCache.setProfile(textureProfile || 'normal');
    setTextureRevision((prev) => prev + 1);
  }, [textureProfile]);
  const playerPosRef = useRef(playerPos);
  const lastWorldReportedRef = useRef<Vector3D[]>([]);
  const onFrozenZombieDefeatedRef = useRef(onFrozenZombieDefeated);
  onFrozenZombieDefeatedRef.current = onFrozenZombieDefeated;
  const onVisitFrozenBiomeRef = useRef(onVisitFrozenBiome);
  onVisitFrozenBiomeRef.current = onVisitFrozenBiome;
  const onAimedBlockChangeRef = useRef(onAimedBlockChange);
  onAimedBlockChangeRef.current = onAimedBlockChange;
  const lastFrozenBiomeNotifyRef = useRef(0);
  const handlePlayerBlockChange = useCallback((p: Vector3D) => {
    lastWorldReportedRef.current.push(p);
    if (lastWorldReportedRef.current.length > 8) {
      lastWorldReportedRef.current.shift();
    }
    const nowMs = Date.now();
    if (nowMs - lastFrozenBiomeNotifyRef.current > 4000) {
      const hInfo = getWorldHeight(p.x, p.z);
      if (hInfo.biome === 'snow') {
        lastFrozenBiomeNotifyRef.current = nowMs;
        onVisitFrozenBiomeRef.current?.();
      }
    }
    onBlockChange(p);
  }, [onBlockChange]);
  useEffect(() => {
    const reported = lastWorldReportedRef.current;
    for (let i = 0; i < reported.length; i++) {
      const r = reported[i];
      const d = (playerPos.x - r.x) * (playerPos.x - r.x) + (playerPos.y - r.y) * (playerPos.y - r.y) + (playerPos.z - r.z) * (playerPos.z - r.z);
      if (d < 0.04) {
        return;
      }
    }
    playerPosRef.current = { ...playerPos };
  }, [playerPos]);

  const weatherRef = useRef(weather);
  weatherRef.current = weather;

  const currentBlockRef = useRef(currentBlock);
  currentBlockRef.current = currentBlock;
  const gameModeRef = useRef(gameMode);
  gameModeRef.current = gameMode;
  const interactionModeRef = useRef(interactionMode);
  interactionModeRef.current = interactionMode;
  const buildBrushRef = useRef<'single' | 'line3' | 'wall3x2'>(buildBrush);
  buildBrushRef.current = buildBrush;
  const realmEditorConfigRef = useRef<RealmEditorConfig | undefined>(realmEditorConfig);
  realmEditorConfigRef.current = realmEditorConfig;
  const onBatchWorldEditRef = useRef(onBatchWorldEdit);
  onBatchWorldEditRef.current = onBatchWorldEdit;
  const onRealmUndoChangeRef = useRef(onRealmUndoChange);
  onRealmUndoChangeRef.current = onRealmUndoChange;
  const aimedVoxelRef = useRef<AimedVoxelTarget | null>(null);
  const localSwingSeqRef = useRef(0);
  const lastMeleeAttackMsRef = useRef(0);
  const playerRuntimeFlagsRef = useRef({ isGrounded: false, isInWater: false, isFlying: false, velocityY: 0, isFalling: false });

  const onSelectBlockRef = useRef(onSelectBlock);
  onSelectBlockRef.current = onSelectBlock;
  const onPortalTeleportRef = useRef(onPortalTeleport);
  onPortalTeleportRef.current = onPortalTeleport;

  const onOpenCraftingTableRef = useRef(onOpenCraftingTable);
  onOpenCraftingTableRef.current = onOpenCraftingTable;

  const onOpenFurnaceRef = useRef(onOpenFurnace);
  onOpenFurnaceRef.current = onOpenFurnace;

  const onOpenCartographyTableRef = useRef(onOpenCartographyTable);
  onOpenCartographyTableRef.current = onOpenCartographyTable;

  const onOpenChestRef = useRef(onOpenChest);
  onOpenChestRef.current = onOpenChest;

  const onOpenVillagerTradeRef = useRef(onOpenVillagerTrade);
  onOpenVillagerTradeRef.current = onOpenVillagerTrade;

  const aimedVillagerRef = useRef<EntityData | null>(null);
  const isHudAttackHeldRef = useRef(Boolean(isHudAttackHeld));
  isHudAttackHeldRef.current = Boolean(isHudAttackHeld);

  const onUseMapRef = useRef(onUseMap);
  onUseMapRef.current = onUseMap;

  const survivalInventoryRef = useRef(survivalInventory);
  survivalInventoryRef.current = survivalInventory;

  const onUpdateSurvivalInventoryRef = useRef(onUpdateSurvivalInventory);
  onUpdateSurvivalInventoryRef.current = onUpdateSurvivalInventory;

  const toolEnchantmentsRef = useRef(toolEnchantments);
  toolEnchantmentsRef.current = toolEnchantments;

  const equippedArmorRef = useRef(equippedArmor);
  equippedArmorRef.current = equippedArmor;

  const ownedHolidayItemsRef = useRef(ownedHolidayItems);
  ownedHolidayItemsRef.current = ownedHolidayItems;

  const onWorldDropsChangeRef = useRef(onWorldDropsChange);
  onWorldDropsChangeRef.current = onWorldDropsChange;

  const onPickupWorldDropRef = useRef(onPickupWorldDrop);
  onPickupWorldDropRef.current = onPickupWorldDrop;

  const onFindCandyCoinsRef = useRef(onFindCandyCoins);
  onFindCandyCoinsRef.current = onFindCandyCoins;

  const worldDropsRef = useRef<WorldDropData[]>(
    Array.isArray(initialWorldDrops) ? initialWorldDrops.map((d) => ({ ...d })) : []
  );
  const onSpawnWorldDropsRef = useRef<((items: Array<{ type: BlockType; count: number }>, origin: Vector3D) => void) | null>(null);
  const isHoldingBreakRef = useRef(false);
  const activeBreakRef = useRef<{
    wx: number;
    wy: number;
    wz: number;
    block: BlockType;
    progress: number;
    durationMs: number;
    lastTickSoundAt: number;
    lastSwingAt: number;
  } | null>(null);

  const [playingJukeboxes, setPlayingJukeboxes] = useState<Record<string, BlockType>>({});
  const playingJukeboxesRef = useRef<Record<string, BlockType>>({});
  playingJukeboxesRef.current = playingJukeboxes;

  const pendingChunksRef = useRef<string[]>([]);
  const processingQueueRef = useRef<boolean>(false);
  const asyncLoaderTimerRef = useRef<any>(null);

  // Bounded, event-driven fluid & fire simulation state (eliminates infinite water flooding)
  const fluidLevelRef = useRef<Map<string, number>>(new Map());
  const activeFluidCellsRef = useRef<Set<string>>(new Set());
  const activeFireCellsRef = useRef<Set<string>>(new Set());
  const chunkTorchesCacheRef = useRef<Map<string, { data: Uint8Array; torches: { x: number; y: number; z: number }[] }>>(new Map());
  const torchPositionsRef = useRef<{ x: number; y: number; z: number }[]>([]);

  useEffect(() => {
    return () => {
      if (asyncLoaderTimerRef.current) {
        clearTimeout(asyncLoaderTimerRef.current);
      }
      stopAllJukeboxMusic();
    };
  }, []);

  const [chunks, setChunks] = useState<Record<string, Uint8Array>>({});
  const chunksRef = useRef(chunks);
  chunksRef.current = chunks;
  const fallbackAgentPosRef = useRef<Vector3D>({ x: 0, y: 80, z: 0 });
  const fallbackAgentBagRef = useRef<Record<number, number>>({});
  const autonomousAgentCombatRef = useRef<AutonomousAgentCombatState>({
    alive: false,
    pos: { x: 0, y: 80, z: 0 },
    hp: 20,
    maxHp: 20,
    lastAttackerPos: null,
    lastDamagedAtMs: 0,
    damage: () => {},
  });
  const hitEntityById = useCallback((id: string, opts?: HitEntityOptions) => {
    const hitFn = globalEntityHitHandlers.get(id);
    if (hitFn) {
      hitFn(opts);
      return true;
    }
    return false;
  }, []);

  const [openDoors, setOpenDoors] = useState<Record<string, boolean>>({});
  const openDoorsRef = useRef<Record<string, boolean>>({});
  useEffect(() => {
    openDoorsRef.current = openDoors;
  }, [openDoors]);

  const onBlockEditRef = useRef(onBlockEdit);
  onBlockEditRef.current = onBlockEdit;

  const [entities, setEntities] = useState<Record<string, EntityData[]>>({});
  const entitiesRef = useRef(entities);
  entitiesRef.current = entities;
  const lastGenerationCoords = useRef({ x: NaN, z: NaN });

  const savedChunksRef = useRef<Record<string, Uint8Array>>({});
  const savedEntitiesRef = useRef<Record<string, EntityData[]>>({});
  const chunkLruRef = useRef<string[]>([]);
  const adaptiveTierRef = useRef<'high' | 'balanced' | 'low'>('balanced');
  const onPerfTelemetryRef = useRef(onPerfTelemetry);
  onPerfTelemetryRef.current = onPerfTelemetry;

  const touchChunkLru = useCallback((key: string) => {
    const arr = chunkLruRef.current;
    const idx = arr.indexOf(key);
    if (idx !== -1) arr.splice(idx, 1);
    arr.push(key);
  }, []);

  const trimChunkCaches = useCallback(() => {
    const isConstrained = ultraOptimization || detectSoftwareGL();
    const maxCache = isConstrained ? 64 : 108;
    const lru = chunkLruRef.current;
    if (lru.length <= maxCache) return;
    let i = 0;
    while (lru.length > maxCache && i < lru.length) {
      const k = lru[i];
      if (chunksRef.current[k]) {
        i++;
        continue;
      }
      lru.splice(i, 1);
      delete savedChunksRef.current[k];
      delete savedEntitiesRef.current[k];
      chunkTorchesCacheRef.current.delete(k);
    }
  }, [ultraOptimization]);
  const editsByChunkRef = useRef<Map<string, Map<number, number>>>(new Map());
  const prevIncomingEditsRef = useRef<Record<string, number>>({});
  const blockColorsRef = useRef<Record<string, string>>(initialBlockColors || {});
  const prevIncomingColorsRef = useRef<Record<string, string>>({});
  const [chunkColorMaps, setChunkColorMaps] = useState<Record<string, Record<string, string>>>({});
  const realmUndoStackRef = useRef<Array<{
    blocks: Record<string, number>;
    colors: Record<string, string | null>;
    label: string;
  }>>([]);

  const villagerStatesRef = useRef<Record<string, VillagerPersistedState>>(
    initialVillagerStates ? { ...initialVillagerStates } : {}
  );
  const onVillagerStatesChangeRef = useRef(onVillagerStatesChange);
  onVillagerStatesChangeRef.current = onVillagerStatesChange;

  const emitVillagerStates = useCallback(() => {
    if (!onVillagerStatesChangeRef.current) return;
    const copy: Record<string, VillagerPersistedState> = {};
    for (const id in villagerStatesRef.current) {
      if (Object.prototype.hasOwnProperty.call(villagerStatesRef.current, id)) {
        copy[id] = { ...villagerStatesRef.current[id] };
      }
    }
    onVillagerStatesChangeRef.current(copy);
  }, []);

  useEffect(() => {
    chunksRef.current = {};
    entitiesRef.current = {};
    savedChunksRef.current = {};
    savedEntitiesRef.current = {};
    chunkLruRef.current = [];
    editsByChunkRef.current.clear();
    prevIncomingEditsRef.current = {};
    blockColorsRef.current = initialBlockColors ? { ...initialBlockColors } : {};
    prevIncomingColorsRef.current = {};
    setChunkColorMaps({});
    realmUndoStackRef.current = [];
    if (onRealmUndoChangeRef.current) onRealmUndoChangeRef.current(false);
    openDoorsRef.current = {};
    setOpenDoors({});
    globalBedClaims.clear();
    globalVillagerWakeCallbacks.clear();
    fluidLevelRef.current.clear();
    activeFluidCellsRef.current.clear();
    activeFireCellsRef.current.clear();
    chunkTorchesCacheRef.current.clear();
    torchPositionsRef.current = [];
    setChunks({});
    setEntities({});
    lastGenerationCoords.current = { x: NaN, z: NaN };
    pendingChunksRef.current = [];
    worldDropsRef.current = Array.isArray(initialWorldDrops) ? initialWorldDrops.map((d) => ({ ...d })) : [];
    villagerStatesRef.current = initialVillagerStates ? { ...initialVillagerStates } : {};
    activeBreakRef.current = null;
    isHoldingBreakRef.current = false;
    clearNoiseCaches();
  }, [dimension, worldId, seed]);

  // Periodically snapshot active villager coordinates, home bindings, and routines into villagerStatesRef
  useEffect(() => {
    if (activeDimension !== 'overworld') return;
    const syncVillagers = () => {
      const loaded = entitiesRef.current;
      let changed = false;
      for (const ck in loaded) {
        const list = loaded[ck];
        if (!Array.isArray(list)) continue;
        for (let i = 0; i < list.length; i++) {
          const ent = list[i];
          if (!ent || ent.type !== EntityType.VILLAGER) continue;
          const nextState = buildVillagerPersistedState(ent);
          const prev = villagerStatesRef.current[ent.id];
          if (
            !prev ||
            Math.abs(prev.pos.x - nextState.pos.x) > 0.25 ||
            Math.abs(prev.pos.z - nextState.pos.z) > 0.25 ||
            Math.abs(prev.pos.y - nextState.pos.y) > 0.25 ||
            prev.routine !== nextState.routine ||
            prev.bedKey !== nextState.bedKey ||
            prev.tradeLevel !== nextState.tradeLevel ||
            prev.tradeXp !== nextState.tradeXp
          ) {
            villagerStatesRef.current[ent.id] = nextState;
            changed = true;
          }
        }
      }
      if (changed) {
        emitVillagerStates();
      }
    };
    const timer = setInterval(syncVillagers, 1800);
    return () => {
      syncVillagers();
      clearInterval(timer);
    };
  }, [activeDimension, emitVillagerStates]);

  useEffect(() => {
    if (!villagerTradeSync) return;
    const loaded = entitiesRef.current;
    let updatedEntity: EntityData | null = null;
    for (const ck in loaded) {
      const list = loaded[ck];
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) {
        const ent = list[i];
        if (ent && ent.id === villagerTradeSync.id) {
          ent.tradeLevel = villagerTradeSync.tradeLevel;
          ent.tradeXp = villagerTradeSync.tradeXp;
          ent.tradeOffers = villagerTradeSync.tradeOffers;
          updatedEntity = ent;
        }
      }
    }
    if (updatedEntity) {
      const persisted = buildVillagerPersistedState(updatedEntity);
      if (persisted) {
        villagerStatesRef.current[updatedEntity.id] = persisted;
        emitVillagerStates();
      }
    }
  }, [villagerTradeSync, emitVillagerStates]);

  const spawnWorldDrops = useCallback((items: Array<{ type: BlockType; count: number }>, origin: Vector3D) => {
    if (!Array.isArray(items) || items.length === 0) return;
    const maxPool = perfConfig?.reduceVisualEffects ? 32 : 64;
    const now = Date.now();
    const list = worldDropsRef.current;
    for (let i = 0; i < items.length; i++) {
      const entry = items[i];
      if (!entry || entry.type === BlockType.AIR || entry.count <= 0) continue;
      if (list.length >= maxPool) {
        list.shift();
      }
      const angle = (Math.PI * 2 * (i + Math.random())) / Math.max(1, items.length);
      const horizSpeed = 0.9 + Math.random() * 1.15;
      list.push({
        id: `drop_${now}_${Math.random().toString(36).slice(2, 8)}_${i}`,
        itemType: entry.type,
        blockType: entry.type,
        count: entry.count,
        x: origin.x + (Math.random() - 0.5) * 0.24,
        y: origin.y + 0.12,
        z: origin.z + (Math.random() - 0.5) * 0.24,
        vx: Math.cos(angle) * horizSpeed,
        vy: 2.9 + Math.random() * 1.1,
        vz: Math.sin(angle) * horizSpeed,
        dimension: dimension || 'overworld',
        createdAt: now,
        spawnedAt: now,
      });
    }
    if (onWorldDropsChangeRef.current) {
      onWorldDropsChangeRef.current(list.map((d) => ({ ...d })));
    }
  }, [perfConfig?.reduceVisualEffects, dimension]);

  onSpawnWorldDropsRef.current = spawnWorldDrops;

  const editsRef = useRef<Record<string, number>>(initialEdits || {});

  useEffect(() => {
    const incoming = initialBlockColors || {};
    const prev = prevIncomingColorsRef.current;
    const dirtyChunks = new Set<string>();
    const nextColorStore: Record<string, string> = { ...blockColorsRef.current };

    for (const k in prev) {
      if (!Object.prototype.hasOwnProperty.call(prev, k)) continue;
      if (!(k in incoming)) {
        delete nextColorStore[k];
        const c1 = k.indexOf(',');
        const c2 = c1 !== -1 ? k.indexOf(',', c1 + 1) : -1;
        if (c1 !== -1 && c2 !== -1) {
          const wx = parseInt(k.slice(0, c1), 10);
          const wz = parseInt(k.slice(c2 + 1), 10);
          if (!isNaN(wx) && !isNaN(wz)) {
            dirtyChunks.add(`${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`);
          }
        }
      }
    }

    for (const k in incoming) {
      if (!Object.prototype.hasOwnProperty.call(incoming, k)) continue;
      const hex = incoming[k];
      if (prev[k] === hex && nextColorStore[k] === hex) continue;
      nextColorStore[k] = hex;
      const c1 = k.indexOf(',');
      const c2 = c1 !== -1 ? k.indexOf(',', c1 + 1) : -1;
      if (c1 !== -1 && c2 !== -1) {
        const wx = parseInt(k.slice(0, c1), 10);
        const wz = parseInt(k.slice(c2 + 1), 10);
        if (!isNaN(wx) && !isNaN(wz)) {
          dirtyChunks.add(`${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`);
        }
      }
    }

    blockColorsRef.current = nextColorStore;
    prevIncomingColorsRef.current = incoming;

    if (dirtyChunks.size > 0) {
      setChunkColorMaps((prevMaps) => {
        const nextMaps: Record<string, Record<string, string>> = { ...prevMaps };
        for (const ck of dirtyChunks) {
          nextMaps[ck] = {};
        }
        for (const coordKey in nextColorStore) {
          const c1 = coordKey.indexOf(',');
          const c2 = c1 !== -1 ? coordKey.indexOf(',', c1 + 1) : -1;
          if (c1 === -1 || c2 === -1) continue;
          const wx = parseInt(coordKey.slice(0, c1), 10);
          const wz = parseInt(coordKey.slice(c2 + 1), 10);
          if (isNaN(wx) || isNaN(wz)) continue;
          const ck = `${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`;
          if (dirtyChunks.has(ck)) {
            nextMaps[ck][coordKey] = nextColorStore[coordKey];
          }
        }
        for (const ck of dirtyChunks) {
          if (Object.keys(nextMaps[ck]).length === 0) {
            delete nextMaps[ck];
          }
        }
        return nextMaps;
      });
    }
  }, [worldId, dimension, initialBlockColors]);

  const [inGameMessage, setInGameMessage] = useState<string | null>(null);
  const messageTimeoutRef = useRef<any>(null);

  const triggerInGameMessage = useCallback((msg: string) => {
    setInGameMessage(msg);
    if (messageTimeoutRef.current) {
      clearTimeout(messageTimeoutRef.current);
    }
    messageTimeoutRef.current = setTimeout(() => {
      setInGameMessage(null);
    }, 4000);
  }, []);

  const triggerInGameMessageRef = useRef(triggerInGameMessage);
  triggerInGameMessageRef.current = triggerInGameMessage;

  const gameTimeRef = useRef(1); // Start around dawn/morning (1.0 rad)

  useEffect(() => {
    gameState.onTimeSet = (time: 'day' | 'night') => {
      if (time === 'day') {
        gameTimeRef.current = 1.0; // Morning (Math.sin > 0)
        triggerInGameMessage("Tiempo establecido a: DÍA");
      } else {
        gameTimeRef.current = Math.PI + 1.0; // Night (Math.sin < 0)
        triggerInGameMessage("Tiempo establecido a: NOCHE");
      }
    };
    return () => {
      gameState.onTimeSet = null;
    };
  }, [triggerInGameMessage]);

  const enqueueFluidNeighbors = useCallback((wx: number, wy: number, wz: number, chunkOverride?: Record<string, Uint8Array>) => {
    const currentChunks = chunksRef.current;
    const offsets = [
      [0, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const nx = wx + offsets[i][0];
      const ny = wy + offsets[i][1];
      const nz = wz + offsets[i][2];
      if (ny < 0 || ny >= WORLD_HEIGHT) continue;
      const cx = Math.floor(nx / CHUNK_SIZE);
      const cz = Math.floor(nz / CHUNK_SIZE);
      const k = `${cx},${cz}`;
      const chunkData = (chunkOverride && chunkOverride[k]) || currentChunks[k];
      if (!chunkData) continue;
      const lx = ((nx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((nz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (ny * CHUNK_SIZE) + lz;
      const blk = chunkData[idx];
      if (blk === BlockType.WATER || blk === BlockType.LAVA) {
        const key = `${nx},${ny},${nz}`;
        if (!fluidLevelRef.current.has(key)) {
          fluidLevelRef.current.set(key, 0);
        }
        if (activeFluidCellsRef.current.size < 250) {
          activeFluidCellsRef.current.add(key);
        }
      } else if (blk === BlockType.FIRE) {
        if (activeFireCellsRef.current.size < 100) {
          activeFireCellsRef.current.add(`${nx},${ny},${nz}`);
        }
      }
    }
  }, []);

  // --- BOUNDED EVENT-DRIVEN LIQUID (WATER & LAVA) & FIRE SYSTEM ---
  useEffect(() => {
    let active = true;
    const flammableBlocks = new Set([
      BlockType.WOOD, BlockType.LOG, BlockType.LEAVES,
      BlockType.CHERRY_LOG, BlockType.CHERRY_LEAVES, BlockType.CHERRY_WOOD,
      BlockType.DARK_LOG, BlockType.DARK_LEAVES, BlockType.VINES,
      BlockType.AUTUMN_LEAVES, BlockType.GREY_LOG, BlockType.GREY_WOOD,
      BlockType.SUGAR_CANE, BlockType.BAMBOO, BlockType.CUSHION,
      BlockType.WOOL, BlockType.WOOL_STAIRS
    ]);

    const isReplaceable = (b: number) =>
      b === BlockType.AIR ||
      b === BlockType.MUSHROOM_BROWN ||
      b === BlockType.MUSHROOM_RED ||
      b === BlockType.FLOWER_RED ||
      b === BlockType.FLOWER_YELLOW ||
      b === BlockType.FIRE;

    const timer = setInterval(() => {
      if (!active) return;
      if (activeFluidCellsRef.current.size === 0 && activeFireCellsRef.current.size === 0) return;

      const currentChunks = chunksRef.current;
      const mutated: Record<string, Uint8Array> = {};
      const updatesMap = new Map<string, { x: number; y: number; z: number; block: number; nextLevel?: number }>();

      const getSimBlock = (wx: number, wy: number, wz: number) => {
        if (wy < 0 || wy >= WORLD_HEIGHT) return BlockType.BEDROCK;
        const cx = Math.floor(wx / CHUNK_SIZE);
        const cz = Math.floor(wz / CHUNK_SIZE);
        const k = `${cx},${cz}`;
        const chunkData = mutated[k] !== undefined ? mutated[k] : currentChunks[k];
        if (!chunkData) return BlockType.BEDROCK;
        const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
        return chunkData[idx];
      };

      // 1. Process up to 14 active fluid cells per tick
      const batchFluidKeys: string[] = [];
      for (const key of activeFluidCellsRef.current) {
        batchFluidKeys.push(key);
        if (batchFluidKeys.length >= 14) break;
      }
      for (const key of batchFluidKeys) {
        activeFluidCellsRef.current.delete(key);
        const parts = key.split(',');
        const x = Number(parts[0]);
        const y = Number(parts[1]);
        const z = Number(parts[2]);

        const b = getSimBlock(x, y, z);
        if (b !== BlockType.WATER && b !== BlockType.LAVA) continue;

        const maxDist = b === BlockType.WATER ? 4 : 2;
        const level = fluidLevelRef.current.get(key) ?? 0;

        if (y > 1) {
          const below = getSimBlock(x, y - 1, z);
          if ((below === BlockType.WATER && b === BlockType.LAVA) || (below === BlockType.LAVA && b === BlockType.WATER)) {
            updatesMap.set(`${x},${y - 1},${z}`, { x, y: y - 1, z, block: BlockType.OBSIDIAN });
            continue;
          }
          if (isReplaceable(below)) {
            const belowKey = `${x},${y - 1},${z}`;
            // Only vertical source column (level === 0) preserves level 0; cascading spills stay bounded
            const nextFallLevel = level === 0 ? 0 : Math.min(maxDist, level);
            updatesMap.set(belowKey, { x, y: y - 1, z, block: b, nextLevel: nextFallLevel });
            continue;
          }
        }

        // Below is solid or existing liquid: spread horizontally only while level < maxDist
        if (level < maxDist) {
          const dirs = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ];
          const nextLevel = level + 1;
          for (let d = 0; d < dirs.length; d++) {
            const nx = x + dirs[d][0];
            const nz = z + dirs[d][1];
            const sideBlock = getSimBlock(nx, y, nz);
            const sideKey = `${nx},${y},${nz}`;

            if ((sideBlock === BlockType.WATER && b === BlockType.LAVA) || (sideBlock === BlockType.LAVA && b === BlockType.WATER)) {
              updatesMap.set(sideKey, { x: nx, y, z: nz, block: BlockType.OBSIDIAN });
            } else if (isReplaceable(sideBlock)) {
              const existingPending = updatesMap.get(sideKey);
              if (!existingPending || (existingPending.nextLevel ?? 99) > nextLevel) {
                updatesMap.set(sideKey, { x: nx, y, z: nz, block: b, nextLevel });
              }
            } else if (sideBlock === b) {
              const existingLevel = fluidLevelRef.current.get(sideKey);
              if (existingLevel !== undefined && existingLevel > nextLevel) {
                fluidLevelRef.current.set(sideKey, nextLevel);
                if (activeFluidCellsRef.current.size < 250) {
                  activeFluidCellsRef.current.add(sideKey);
                }
              }
            }
          }
        }
      }

      // 2. Process up to 8 active fire cells per tick
      const batchFireKeys: string[] = [];
      for (const fKey of activeFireCellsRef.current) {
        batchFireKeys.push(fKey);
        if (batchFireKeys.length >= 8) break;
      }
      for (const fKey of batchFireKeys) {
        const parts = fKey.split(',');
        const x = Number(parts[0]);
        const y = Number(parts[1]);
        const z = Number(parts[2]);
        if (getSimBlock(x, y, z) !== BlockType.FIRE) {
          activeFireCellsRef.current.delete(fKey);
          continue;
        }
        const neighbors = [
          [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]
        ];
        for (let n = 0; n < neighbors.length; n++) {
          const nx = x + neighbors[n][0];
          const ny = y + neighbors[n][1];
          const nz = z + neighbors[n][2];
          if (ny < 0 || ny >= WORLD_HEIGHT) continue;
          const nb = getSimBlock(nx, ny, nz);
          if (flammableBlocks.has(nb) && Math.random() < 0.22) {
            const nKey = `${nx},${ny},${nz}`;
            updatesMap.set(nKey, { x: nx, y: ny, z: nz, block: BlockType.FIRE });
            if (activeFireCellsRef.current.size < 100) activeFireCellsRef.current.add(nKey);
          }
        }
        if (Math.random() < 0.35) {
          activeFireCellsRef.current.delete(fKey);
          updatesMap.set(fKey, { x, y, z, block: BlockType.AIR });
        }
      }

      if (updatesMap.size > 0) {
        for (const [uKey, up] of updatesMap.entries()) {
          const cx = Math.floor(up.x / CHUNK_SIZE);
          const cz = Math.floor(up.z / CHUNK_SIZE);
          const k = `${cx},${cz}`;

          if (!mutated[k]) {
            if (currentChunks[k]) {
              mutated[k] = new Uint8Array(currentChunks[k]);
            } else {
              continue;
            }
          }

          const lx = ((up.x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((up.z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (up.y * CHUNK_SIZE) + lz;
          mutated[k][idx] = up.block;

          if (up.block === BlockType.WATER || up.block === BlockType.LAVA) {
            const lvl = up.nextLevel ?? 0;
            fluidLevelRef.current.set(uKey, lvl);
            if (activeFluidCellsRef.current.size < 250) {
              activeFluidCellsRef.current.add(uKey);
            }
          }

          if (editsRef.current) {
            editsRef.current[uKey] = up.block;
          }
          if (onBlockEditRef.current) {
            onBlockEditRef.current(up.x, up.y, up.z, up.block, undefined, true);
          }
        }

        const mutatedKeys = Object.keys(mutated);
        if (mutatedKeys.length > 0) {
          for (let i = 0; i < mutatedKeys.length; i++) {
            const mk = mutatedKeys[i];
            chunksRef.current[mk] = mutated[mk];
            savedChunksRef.current[mk] = mutated[mk];
          }
          setChunks(prev => ({ ...prev, ...mutated }));
        }
      }
    }, 350);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [worldId]);

  const isSleepingRef = useRef(false);
  const [isSleeping, setIsSleeping] = useState(false);

  const mobSpawnTimerRef = useRef(0);

  // Incremental per-chunk torch index (zero re-scan on unmodified chunks)
  useEffect(() => {
    const allTorches: { x: number; y: number; z: number }[] = [];
    const y_mult = CHUNK_SIZE;
    const x_mult = CHUNK_SIZE * WORLD_HEIGHT;

    for (const key in chunks) {
      const data = chunks[key];
      if (!data) continue;
      const cached = chunkTorchesCacheRef.current.get(key);
      if (cached && cached.data === data) {
        for (let i = 0; i < cached.torches.length; i++) {
          allTorches.push(cached.torches[i]);
        }
        continue;
      }

      const comma = key.indexOf(',');
      const cx = parseInt(key.slice(0, comma), 10);
      const cz = parseInt(key.slice(comma + 1), 10);
      const maxY = getChunkMaxY(data);
      const localTorches: { x: number; y: number; z: number }[] = [];
      for (let x = 0; x < 16; x++) {
        const wx = cx * CHUNK_SIZE + x;
        const xMultOffset = x * x_mult;
        for (let z = 0; z < 16; z++) {
          const wz = cz * CHUNK_SIZE + z;
          const xz_offset = xMultOffset + z;
          for (let y = 0; y <= maxY; y++) {
            if (data[xz_offset + (y * y_mult)] === BlockType.TORCH) {
              localTorches.push({ x: wx, y, z: wz });
            }
          }
        }
      }
      chunkTorchesCacheRef.current.set(key, { data, torches: localTorches });
      for (let i = 0; i < localTorches.length; i++) {
        allTorches.push(localTorches[i]);
      }
    }

    // Prune unloaded chunks from torch cache
    for (const cachedKey of chunkTorchesCacheRef.current.keys()) {
      if (!chunks[cachedKey]) {
        chunkTorchesCacheRef.current.delete(cachedKey);
      }
    }

    torchPositionsRef.current = allTorches;
  }, [chunks]);

  React.useEffect(() => {
    const incomingEdits = initialEdits || {};
    editsRef.current = incomingEdits;
    const prevIncoming = prevIncomingEditsRef.current;

    const currentChunks = chunksRef.current;
    const saved = savedChunksRef.current;
    const hasLoadedChunks = currentChunks && Object.keys(currentChunks).length > 0;
    const changedChunkKeys = new Set<string>();
    const updatedChunksMap: Record<string, Uint8Array> = {};
    const indexMap = editsByChunkRef.current;

    for (const editKey in incomingEdits) {
      if (!Object.prototype.hasOwnProperty.call(incomingEdits, editKey)) continue;
      const targetBlock = incomingEdits[editKey];
      // Fast O(1) skip for previously indexed & unchanged edit entries
      if (prevIncoming[editKey] === targetBlock) continue;

      const c1 = editKey.indexOf(',');
      const c2 = c1 !== -1 ? editKey.indexOf(',', c1 + 1) : -1;
      if (c1 === -1 || c2 === -1) continue;
      const wx = parseInt(editKey.slice(0, c1), 10);
      const wy = parseInt(editKey.slice(c1 + 1, c2), 10);
      const wz = parseInt(editKey.slice(c2 + 1), 10);
      if (isNaN(wx) || isNaN(wy) || isNaN(wz) || wy < 0 || wy >= WORLD_HEIGHT) continue;

      const cx = Math.floor(wx / CHUNK_SIZE);
      const cz = Math.floor(wz / CHUNK_SIZE);
      const k = `${cx},${cz}`;
      const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;

      let chunkEditBucket = indexMap.get(k);
      if (!chunkEditBucket) {
        chunkEditBucket = new Map<number, number>();
        indexMap.set(k, chunkEditBucket);
      }
      chunkEditBucket.set(idx, targetBlock);

      if (hasLoadedChunks) {
        const existingChunk = updatedChunksMap[k] || currentChunks[k];
        if (existingChunk) {
          if (existingChunk[idx] !== targetBlock) {
            if (!updatedChunksMap[k]) {
              updatedChunksMap[k] = new Uint8Array(existingChunk);
            }
            updatedChunksMap[k][idx] = targetBlock;
            bumpChunkMaxY(updatedChunksMap[k], wy);
            changedChunkKeys.add(k);
            if (targetBlock === BlockType.WATER || targetBlock === BlockType.LAVA) {
              fluidLevelRef.current.set(editKey, 0);
              if (activeFluidCellsRef.current.size < 250) activeFluidCellsRef.current.add(editKey);
            } else if (targetBlock === BlockType.AIR) {
              enqueueFluidNeighbors(wx, wy, wz, updatedChunksMap);
            }
          }
        } else if (saved && saved[k] && saved[k][idx] !== targetBlock) {
          saved[k][idx] = targetBlock;
          bumpChunkMaxY(saved[k], wy);
        }
      } else if (saved && saved[k] && saved[k][idx] !== targetBlock) {
        saved[k][idx] = targetBlock;
        bumpChunkMaxY(saved[k], wy);
      }
    }

    prevIncomingEditsRef.current = incomingEdits;

    if (changedChunkKeys.size > 0) {
      for (const k of changedChunkKeys) {
        chunksRef.current[k] = updatedChunksMap[k];
        savedChunksRef.current[k] = updatedChunksMap[k];
      }
      setChunks((prev) => ({
        ...prev,
        ...updatedChunksMap,
      }));
    }
  }, [worldId, initialEdits, enqueueFluidNeighbors]);

  const isDebugWorld = worldType === 'debug';
  const isMinigameWorld = normalizeGameMode(gameMode) === 'minigames';
  const isFlatWorld = worldType === 'flat' || worldType === 'plano' || worldType === 'plano_infinito';
  const isFrozenFlatWorld = isFlatWorld && (biomeProfile === 'frozen' || templateId === 'north_pole_event');

  useEffect(() => {
    lastGenerationCoords.current = { x: NaN, z: NaN };
  }, [worldId]);

  const getCollisionHeight = useCallback((posX: number, posZ: number, currentY: number) => {
    // 3000 block boundary: collision no longer exists, causing the player to fall into the void!
    if (Math.max(Math.abs(posX), Math.abs(posZ)) >= 3000) {
      return 0;
    }

    const wx = Math.round(posX);
    const wz = Math.round(posZ);
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const k = `${cx},${cz}`;
    const chunk = chunksRef.current[k];
    
    // Limit to terrain gen if chunk isn't loaded
    if (!chunk) {
        if (isMinigameWorld) {
            return 0;
        }
        if (isDebugWorld) {
            return DEBUG_FLOOR_Y + 1;
        }
        if (isFlatWorld) {
            return 56; // 55 is grass block height
        }
        return getWorldHeight(wx, wz).h + 1;
    }

    const lx = ((Math.floor(wx) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((Math.floor(wz) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    
    // Buscamos el bloque más alto debajo de nuestra posición Y
    const startY = Math.min(WORLD_HEIGHT - 1, Math.max(0, Math.ceil(currentY + 1)));

    for (let y = startY; y >= 0; y--) {
        const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + lz;
        const b = chunk[idx];
        const isNonSolid = b === BlockType.AIR || b === BlockType.WATER || b === BlockType.LAVA || b === BlockType.PORTAL ||
            b === BlockType.END_PORTAL ||
            b === BlockType.MUSHROOM_RED || b === BlockType.MUSHROOM_BROWN ||
            b === BlockType.FLOWER_RED || b === BlockType.FLOWER_YELLOW ||
            b === BlockType.TORCH || b === BlockType.FIRE || b === BlockType.VINES ||
            b === BlockType.SUGAR_CANE || b === BlockType.BAMBOO || b === BlockType.FROG_EGGS ||
            b === BlockType.CHICKEN_EGG || b === BlockType.XMAS_LIGHTS || b === BlockType.XMAS_WREATH ||
            b === BlockType.XMAS_GARLAND || b === BlockType.XMAS_STOCKING || b === BlockType.CANDY_COIN_TOKEN;
        if (!isNonSolid) {
            if (b === BlockType.BED || b === BlockType.BED_HEAD) {
                return y + 0.5625;
            }
            if (b === BlockType.SNOW_LAYER) {
                return y + 0.25;
            }
            return y + 1;
        }
    }
    return 0;
  }, [isFlatWorld, isDebugWorld]);

  const checkSolid = useCallback((wx: number, wy: number, wz: number) => {
    if (wy < 0 || wy >= WORLD_HEIGHT) return false;

    // 3000 block boundary: collision no longer exists, causing the player to fall into the void!
    if (Math.max(Math.abs(wx), Math.abs(wz)) >= 3000) {
      return false;
    }

    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const k = `${cx},${cz}`;
    const chunk = chunksRef.current[k];
    
    // Limit to terrain gen if chunk isn't loaded
    if (!chunk) {
        if (isDebugWorld) {
            return wy <= DEBUG_FLOOR_Y;
        }
        if (isFlatWorld) {
            return wy <= 55;
        }
        return wy <= getWorldHeight(wx, wz).h;
    }

    const lx = ((Math.floor(wx) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((Math.floor(wz) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const y = Math.floor(wy);
    const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + lz;
    
    const b = chunk[idx];
    const isBaseSolid = b !== BlockType.AIR && b !== BlockType.WATER && b !== BlockType.LAVA &&
           b !== BlockType.MUSHROOM_BROWN && b !== BlockType.MUSHROOM_RED &&
           b !== BlockType.FLOWER_RED && b !== BlockType.FLOWER_YELLOW &&
           b !== BlockType.TORCH && b !== BlockType.FIRE && b !== BlockType.VINES &&
           b !== BlockType.SUGAR_CANE && b !== BlockType.BAMBOO && b !== BlockType.FROG_EGGS &&
           b !== BlockType.CHICKEN_EGG && b !== BlockType.DOOR && b !== BlockType.PORTAL &&
           b !== BlockType.END_PORTAL && b !== BlockType.SNOW_LAYER &&
           b !== BlockType.XMAS_LIGHTS && b !== BlockType.XMAS_WREATH &&
           b !== BlockType.XMAS_GARLAND && b !== BlockType.XMAS_STOCKING &&
           b !== BlockType.CANDY_COIN_TOKEN;

    if (isBaseSolid) return true;

    // Only extend a single-block legacy door upward by 1 block (never block the 3rd air voxel above a 2-block door!)
    if (y > 0 && b === BlockType.AIR) {
      const idxBelow = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((y - 1) * CHUNK_SIZE) + lz;
      if (chunk[idxBelow] === BlockType.DOOR) {
        const idxTwoBelow = y > 1 ? (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((y - 2) * CHUNK_SIZE) + lz : -1;
        if (idxTwoBelow === -1 || chunk[idxTwoBelow] !== BlockType.DOOR) {
          const doorBaseKey = `${Math.round(wx)},${y - 1},${Math.round(wz)}`;
          if (openDoorsRef.current[doorBaseKey]) {
            return false;
          }
          return true;
        }
      }
    }

    if (b === BlockType.DOOR) {
      // If the block directly below is also a door, this is the top half of the door and its base is 'y-1'
      let doorBaseY = y;
      if (y > 0) {
        const idxBelow = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((y - 1) * CHUNK_SIZE) + lz;
        if (chunk[idxBelow] === BlockType.DOOR) {
          doorBaseY = y - 1;
        }
      }
      const doorBaseKey = `${Math.round(wx)},${doorBaseY},${Math.round(wz)}`;
      if (openDoorsRef.current[doorBaseKey]) {
        return false;
      }
      return true;
    }

    return false;
  }, [isFlatWorld, isDebugWorld]);

  const generateChunk = useCallback((cx: number, cz: number) => {
    const k = `${cx},${cz}`;
    if (savedChunksRef.current[k]) {
      const cached = savedChunksRef.current[k];
      const chunkEdits = editsByChunkRef.current.get(k);
      if (chunkEdits) {
        chunkEdits.forEach((blk, idx) => {
          cached[idx] = blk;
        });
      }
      return cached;
    }
    const data = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
    try {
      const worldConf = getNoiseForWorld(worldId);
      const seed = worldConf.seed;

      if (isDebugWorld) {
        const layout = getDebugWorldLayout();
        const xMult = CHUNK_SIZE * WORLD_HEIGHT;
        const minWx = cx * CHUNK_SIZE;
        const maxWx = minWx + CHUNK_SIZE - 1;
        const minWz = cz * CHUNK_SIZE;
        const maxWz = minWz + CHUNK_SIZE - 1;

        const categoryBounds = DEBUG_CATEGORIES.map((cat) => {
          const count = layout.byCategory[cat.id]?.length || 0;
          const rows = Math.max(1, Math.ceil(count / 8));
          const minX = cat.originX - 2;
          const maxX = cat.originX + 23;
          const minZ = cat.originZ - 4;
          const maxZ = cat.originZ + rows * 3 + 1;
          return { cat, minX, maxX, minZ, maxZ };
        });

        for (let x = 0; x < CHUNK_SIZE; x++) {
          const wx = minWx + x;
          for (let z = 0; z < CHUNK_SIZE; z++) {
            const wz = minWz + z;
            const colBase = x * xMult + z;
            data[colBase + 0 * CHUNK_SIZE] = BlockType.BEDROCK;
            for (let y = 52; y < DEBUG_FLOOR_Y; y++) {
              data[colBase + y * CHUNK_SIZE] = BlockType.STONE;
            }
            const checker = ((wx + wz) & 1) === 0;
            let floorBlock: BlockType = checker ? BlockType.CONCRETE : BlockType.TERRACOTTA_LIGHT_GRAY;
            for (const b of categoryBounds) {
              if (wx >= b.minX && wx <= b.maxX && wz >= b.minZ && wz <= b.maxZ) {
                const isBorder = wx === b.minX || wx === b.maxX || wz === b.minZ || wz === b.maxZ;
                floorBlock = isBorder ? b.cat.borderBlock : (checker ? BlockType.TERRACOTTA_WHITE : b.cat.platformBlock);
                break;
              }
            }
            data[colBase + DEBUG_FLOOR_Y * CHUNK_SIZE] = floorBlock;
          }
        }

        // Render category teleport beacon torches & every block exhibition pedestal cleanly
        for (const tp of layout.categoryTeleports) {
          const bx = tp.x;
          const bz = tp.z - 1;
          if (bx >= minWx && bx <= maxWx && bz >= minWz && bz <= maxWz) {
            const lx = bx - minWx;
            const lz = bz - minWz;
            const base = lx * xMult + lz;
            data[base + DEBUG_PEDESTAL_Y * CHUNK_SIZE] = BlockType.TERRACOTTA_BLUE;
            data[base + DEBUG_BLOCK_Y * CHUNK_SIZE] = BlockType.TORCH;
          }
        }

        for (const p of layout.placements) {
          if (p.x >= minWx && p.x <= maxWx && p.z >= minWz && p.z <= maxWz) {
            const lx = p.x - minWx;
            const lz = p.z - minWz;
            const base = lx * xMult + lz;
            data[base + DEBUG_FLOOR_Y * CHUNK_SIZE] = BlockType.OBSIDIAN;
            data[base + DEBUG_PEDESTAL_Y * CHUNK_SIZE] = BlockType.COBBLESTONE;
            data[base + DEBUG_BLOCK_Y * CHUNK_SIZE] = p.blockType;
          }
        }
      } else if (isMinigameWorld) {
        // Minigame arenas are strictly isolated in a pure air void — zero Overworld terrain, water, caves, or structures below.
      } else if (isFlatWorld) {
      // Highly optimized flat world logic: jagged bedrock, deepslate, minerals, stone, dirt, grass (or snow for North Pole!)
      const flatHeight = 55;
      for (let x = 0; x < CHUNK_SIZE; x++) {
        for (let z = 0; z < CHUNK_SIZE; z++) {
          for (let y = 0; y <= flatHeight; y++) {
            const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;
            if (y === 0) {
              data[idx] = BlockType.BEDROCK;
            } else if (y <= 2) {
              const rBed = getSeededRandom(999, x + cx * CHUNK_SIZE, z + cz * CHUNK_SIZE, y);
              data[idx] = rBed < (3 - y) * 0.45 ? BlockType.BEDROCK : BlockType.TERRACOTTA_BROWN;
            } else if (y === flatHeight) {
              data[idx] = isFrozenFlatWorld ? BlockType.SNOW : BlockType.GRASS;
            } else if (y >= flatHeight - 2) {
              data[idx] = isFrozenFlatWorld ? BlockType.SNOW_BRICK : BlockType.DIRT;
            } else {
              // Deep layers and minerals in flat world
              const isDeepSlate = y < 20;
              const oreRand = getSeededRandom(1234, x + cx * CHUNK_SIZE, z + cz * CHUNK_SIZE, y * 3.7);
              if (isDeepSlate) {
                if (oreRand < 0.011) data[idx] = BlockType.DIAMOND_ORE;
                else if (oreRand < 0.015) data[idx] = BlockType.EMERALD_ORE;
                else if (oreRand < 0.036) data[idx] = BlockType.REDSTONE_ORE;
                else if (oreRand < 0.065) data[idx] = BlockType.IRON_ORE;
                else data[idx] = BlockType.TERRACOTTA_BROWN; // Deep slate-like block
              } else {
                if (oreRand < 0.015) data[idx] = BlockType.IRON_ORE;
                else if (oreRand < 0.045) data[idx] = BlockType.COAL_ORE;
                else if (oreRand < 0.055) data[idx] = BlockType.SULFUR;
                else if (oreRand < 0.075) data[idx] = BlockType.COPPER_ORE;
                else data[idx] = BlockType.STONE;
              }
            }
          }
        }
      }
    } else {
      // Normal / Nether / End terrain logic

      if (activeDimension === 'end') {
        const endDist = Math.hypot(cx * CHUNK_SIZE + 8, cz * CHUNK_SIZE + 8);
        if (endDist <= 64) {
          for (let x = 0; x < CHUNK_SIZE; x++) {
            const wx = cx * CHUNK_SIZE + x;
            for (let z = 0; z < CHUNK_SIZE; z++) {
              const wz = cz * CHUNK_SIZE + z;
              const d = Math.hypot(wx, wz);
              if (d <= 42) {
                const islandBase = 58;
                const islandThickness = Math.max(0, Math.cos((d / 42) * (Math.PI / 2)) * 10);
                const minY = Math.floor(islandBase - islandThickness);
                const maxY = Math.floor(islandBase + islandThickness * 0.4);
                for (let y = minY; y <= maxY; y++) {
                  const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;
                  data[idx] = BlockType.END_STONE;
                }
              }
            }
          }
          // Obsidian towers at radius 22 at 4 cardinal axes
          const towerRadius = 22;
          const towerCoords = [
            { x: towerRadius, z: 0 },
            { x: -towerRadius, z: 0 },
            { x: 0, z: towerRadius },
            { x: 0, z: -towerRadius }
          ];
          for (const tw of towerCoords) {
            if (Math.floor(tw.x / CHUNK_SIZE) === cx && Math.floor(tw.z / CHUNK_SIZE) === cz) {
              const lx = ((tw.x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const lz = ((tw.z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              for (let dx = -1; dx <= 1; dx++) {
                for (let dz = -1; dz <= 1; dz++) {
                  const tx = lx + dx;
                  const tz = lz + dz;
                  if (tx >= 0 && tx < CHUNK_SIZE && tz >= 0 && tz < CHUNK_SIZE) {
                    for (let y = 55; y <= 72; y++) {
                      const idx = (tx * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + tz;
                      data[idx] = BlockType.OBSIDIAN;
                    }
                  }
                }
              }
              const topIdx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (73 * CHUNK_SIZE) + lz;
              data[topIdx] = BlockType.GLOWSTONE;
            }
          }
          // Exit Return Portal at center (0, 0)
          if (cx === 0 && cz === 0) {
            for (let x = 6; x <= 10; x++) {
              for (let z = 6; z <= 10; z++) {
                const isEdge = x === 6 || x === 10 || z === 6 || z === 10;
                const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (58 * CHUNK_SIZE) + z;
                data[idx] = isEdge ? BlockType.OBSIDIAN : BlockType.PORTAL;
              }
            }
            for (let y = 59; y <= 62; y++) {
              const idx = (8 * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + 8;
              data[idx] = BlockType.OBSIDIAN;
            }
            const torchIdx = (8 * CHUNK_SIZE * WORLD_HEIGHT) + (63 * CHUNK_SIZE) + 8;
            data[torchIdx] = BlockType.TORCH;
          }
        }
        return data;
      }

      if (activeDimension === 'nether') {
        for (let x = 0; x < CHUNK_SIZE; x++) {
          for (let z = 0; z < CHUNK_SIZE; z++) {
            const wx = cx * CHUNK_SIZE + x;
            const wz = cz * CHUNK_SIZE + z;

            for (let y = 0; y < WORLD_HEIGHT; y++) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;

              // 1. Bedrock boundaries (ceil and floor)
              if (y === 0 || y === WORLD_HEIGHT - 1) {
                data[idx] = BlockType.BEDROCK;
                continue;
              }
              if (y <= 2 || y >= WORLD_HEIGHT - 3) {
                const rBed = getSeededRandom(seed, wx, wz, y * 7);
                if (rBed < 0.5) {
                  data[idx] = BlockType.BEDROCK;
                  continue;
                }
              }

              // 2. Cavern 3D Noise carving
              const dNoise = worldConf.cave3D(wx * 0.025, y * 0.05, wz * 0.025);
              const heightFactor = Math.abs(y - 64) / 64; 
              const threshold = 0.38 + heightFactor * 0.22;
              const isSolid = dNoise < threshold;

              if (isSolid) {
                const nQuartz = worldConf.cave3D(wx * 0.22 + 41, y * 0.22 - 17, wz * 0.22 + 9);
                data[idx] = nQuartz > 0.72 ? BlockType.NETHER_QUARTZ_ORE : BlockType.NETHERRACK;
              } else {
                if (y <= 32) {
                  data[idx] = BlockType.LAVA;
                } else {
                  data[idx] = BlockType.AIR;
                }
              }
            }
          }
        }

        // 3. Second pass: decorate surfaces (Nylium, Soul sand, Glowstone)
        for (let x = 0; x < CHUNK_SIZE; x++) {
          for (let z = 0; z < CHUNK_SIZE; z++) {
            const wx = cx * CHUNK_SIZE + x;
            const wz = cz * CHUNK_SIZE + z;

            for (let y = 3; y < WORLD_HEIGHT - 4; y++) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;
              const b = data[idx];

              if (b === BlockType.NETHERRACK) {
                const idxAbove = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((y + 1) * CHUNK_SIZE) + z;
                if (data[idxAbove] === BlockType.AIR) {
                  const bNoise = worldConf.biomeNoiseFun(wx * 0.022, wz * 0.022);
                  if (bNoise < -0.32) {
                    data[idx] = BlockType.CRIMSON_NYLIUM;
                  } else if (bNoise > 0.32) {
                    data[idx] = BlockType.WARPED_NYLIUM;
                  } else if (bNoise > -0.08 && bNoise < 0.08) {
                    data[idx] = BlockType.SOUL_SAND;
                    if (y > 2) {
                      const idxBelow1 = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((y - 1) * CHUNK_SIZE) + z;
                      if (data[idxBelow1] === BlockType.NETHERRACK) data[idxBelow1] = BlockType.SOUL_SAND;
                    }
                  }
                }
              } else if (b === BlockType.AIR) {
                const idxAbove = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((y + 1) * CHUNK_SIZE) + z;
                if (data[idxAbove] === BlockType.NETHERRACK) {
                  const rGlow = getSeededRandom(seed + 111, wx, wz, y);
                  if (rGlow < 0.035) {
                    data[idx] = BlockType.GLOWSTONE;
                    if (y > 4) {
                      const idxBelow1 = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((y - 1) * CHUNK_SIZE) + z;
                      if (data[idxBelow1] === BlockType.AIR) data[idxBelow1] = BlockType.GLOWSTONE;
                    }
                  }
                }
              }
            }
          }
        }

        return data;
      }

      for (let x = 0; x < CHUNK_SIZE; x++) {
        for (let z = 0; z < CHUNK_SIZE; z++) {
          const wx = cx * CHUNK_SIZE + x;
          const wz = cz * CHUNK_SIZE + z;
          
          const absCoord = Math.max(Math.abs(wx), Math.abs(wz));
          
          if (absCoord >= 2300) {
            // Pure water up to Y = 56, and air above
            for (let y = 0; y < WORLD_HEIGHT; y++) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;
              if (y === 0) {
                data[idx] = BlockType.BEDROCK;
              } else if (y <= 56) {
                data[idx] = BlockType.WATER;
              } else {
                data[idx] = BlockType.AIR;
              }
            }
            continue;
          }
          
          if (absCoord >= 2000) {
            // Gradual corruption: more air blocks, water below Y = 56
            const { h } = getWorldHeight(wx, wz);
            const ratio = Math.min(1.0, (absCoord - 2000) / 300);
            
            for (let y = 0; y < WORLD_HEIGHT; y++) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;
              if (y === 0) {
                data[idx] = BlockType.BEDROCK;
                continue;
              }
              
              const randVal = getSeededRandom(seed + 999, wx, wz, y);
              if (y <= h) {
                if (randVal < ratio) {
                  data[idx] = y <= 56 ? BlockType.WATER : BlockType.AIR;
                } else {
                  if (y === h) {
                    data[idx] = BlockType.GRASS;
                  } else if (y > h - 3) {
                    data[idx] = BlockType.DIRT;
                  } else {
                    data[idx] = BlockType.STONE;
                  }
                }
              } else {
                data[idx] = BlockType.AIR;
              }
            }
            continue;
          }
          
          const isFar = Math.abs(wx) >= 1500 || Math.abs(wz) >= 1500 || worldType === "edge_farlands";
          if (isFar) {
            const farX = worldType === "edge_farlands" ? wx + 15000 : wx;
            const farZ = worldType === "edge_farlands" ? wz + 15000 : wz;
            const gridDiv = worldType === "edge_farlands" ? 4 : 6;
            
            const hFar = 95 + Math.floor(
              Math.sin(farX * 0.03) * 12 + 
              Math.cos(farZ * 0.03) * 12 +
              (worldType === "edge_farlands" ? Math.sin(farX * 0.15) * 6 + Math.cos(farZ * 0.15) * 6 : 0)
            );
            for (let y = 0; y < WORLD_HEIGHT; y++) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z;
              if (y > hFar) {
                data[idx] = BlockType.AIR;
              } else if (y === 0) {
                data[idx] = BlockType.BEDROCK;
              } else {
                const gridX = Math.floor(farX / gridDiv) % 2 === 0;
                const gridZ = Math.floor(farZ / gridDiv) % 2 === 0;
                const gridY = Math.floor(y / gridDiv) % 2 === 0;
                const isSolidWall = (gridX || gridZ) && !gridY;
                const holeProb = worldType === "edge_farlands" ? 0.28 : 0.18;
                const randomHole = getSeededRandom(seed + 888, farX, farZ, y) < holeProb;
                
                if (isSolidWall && !randomHole) {
                  if (y === hFar || (y < hFar && Math.floor(y / 12) % 3 === 2 && getSeededRandom(seed + 99, farX, farZ, y) < 0.3)) {
                    if (worldType === "edge_farlands" && getSeededRandom(seed + 123, farX, farZ, y) < 0.12) {
                      data[idx] = BlockType.OBSIDIAN;
                    } else {
                      data[idx] = BlockType.GRASS;
                    }
                  } else if (y > hFar - 4) {
                    data[idx] = BlockType.DIRT;
                  } else {
                    const rOre = getSeededRandom(seed + 15, farX, farZ, y);
                    if (rOre < 0.04) {
                      data[idx] = BlockType.DIAMOND_ORE;
                    } else if (rOre < 0.08) {
                      data[idx] = BlockType.GOLD_ORE;
                    } else if (rOre < 0.18) {
                      data[idx] = BlockType.IRON_ORE;
                    } else if (rOre < 0.3) {
                      data[idx] = BlockType.COAL_ORE;
                    } else {
                      data[idx] = BlockType.STONE;
                    }
                  }
                } else {
                  if (y <= 56) {
                    if (worldType === "edge_farlands" && getSeededRandom(seed + 456, farX, farZ, y) < 0.06) {
                      data[idx] = BlockType.LAVA;
                    } else {
                      data[idx] = BlockType.WATER;
                    }
                  } else {
                    data[idx] = BlockType.AIR;
                  }
                }
              }
            }
            continue;
          }
          
          const { h, biome } = getWorldHeight(wx, wz);
          const colMaxY = Math.max(h, 56);
          const seaPatch = h < 57 ? worldConf.fbmNoiseFun(wx * 0.055 + 17.3, wz * 0.055 - 11.7) : 0;
          const colBaseIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + z;

          for (let y = 0; y <= colMaxY; y++) {
            const idx = colBaseIdx + (y * CHUNK_SIZE);
            if (y === 0) {
              data[idx] = BlockType.BEDROCK;
              continue;
            } else if (y <= 2) {
              const rBed = getSeededRandom(seed, wx, wz, y * 3.1);
              if (rBed < (3 - y) * 0.5) {
                data[idx] = BlockType.BEDROCK;
                continue;
              }
            }

            if (y <= h) {
              if (y === h) {
                if (biome === 'editable') {
                  data[idx] = activeBiomeConfig?.surface ?? BlockType.MOSS;
                } else if (h <= 55) {
                  if (biome === 'swamp') {
                    data[idx] = seaPatch < -0.1 ? BlockType.DIRT : BlockType.MOSS;
                  } else if (seaPatch < 0.18) {
                    data[idx] = BlockType.SAND;
                  } else if (seaPatch < 0.45) {
                    data[idx] = BlockType.GRAVEL;
                  } else {
                    data[idx] = BlockType.DIRT;
                  }
                } else if (biome === 'desert') data[idx] = BlockType.SAND;
                else if (biome === 'mesa') {
                  const layer = Math.floor(y / 2) % 6;
                  const colors = [BlockType.TERRACOTTA_BROWN, BlockType.TERRACOTTA_ORANGE, BlockType.TERRACOTTA_RED, BlockType.TERRACOTTA_YELLOW, BlockType.TERRACOTTA_WHITE, BlockType.TERRACOTTA_LIGHT_GRAY];
                  data[idx] = colors[layer];
                } else if (biome === 'mountains' || biome === 'snow') {
                  if (h >= 75 || biome === 'snow') {
                    data[idx] = BlockType.SNOW;
                  } else if (h >= 68) {
                    data[idx] = BlockType.STONE;
                  } else if (h === 56) {
                    data[idx] = BlockType.GRAVEL;
                  } else {
                    data[idx] = BlockType.GRASS;
                  }
                } else if (biome === 'autumn') {
                  data[idx] = h < 57 ? BlockType.SAND : BlockType.AUTUMN_GRASS;
                } else if (biome === 'dark') {
                  data[idx] = h < 57 ? BlockType.SAND : BlockType.DARK_GRASS;
                } else if (biome === 'swamp') {
                  data[idx] = BlockType.MOSS;
                } else {
                  data[idx] = h < 57 ? BlockType.SAND : BlockType.GRASS;
                }
              } else if (y > h - 3) {
                if (biome === 'editable') {
                  data[idx] = activeBiomeConfig?.underground ?? BlockType.DIRT;
                } else if (biome === 'desert' || h < 57) {
                  data[idx] = h <= 54 && seaPatch >= 0.25 ? BlockType.GRAVEL : BlockType.SAND;
                } else if (biome === 'mesa') data[idx] = BlockType.TERRACOTTA_ORANGE;
                else if (biome === 'mountains') data[idx] = BlockType.STONE;
                else data[idx] = BlockType.DIRT;
              } else { // y <= h - 3
                const allowCaveHere = h > 56 || y <= Math.min(44, h - 6);
                const cVal = allowCaveHere ? caveNoise(wx, y, wz, worldConf.cave3D) : 0;
                if (allowCaveHere && cVal > 0.5) {
                  if (y < 12) {
                    data[idx] = BlockType.LAVA;
                  }
                  // else stays AIR (0) from Uint8Array initialization
                } else {
                  const deepWave = (Math.sin(wx * 0.11 + y * 0.09) + Math.cos(wz * 0.11 - y * 0.07)) * 1.8;
                  const isDeepSlate = y + deepWave < 20;
                  // Single 3D mineral/pocket field instead of 7 separate simplex3D evaluations per block
                  const veinField = worldConf.cave3D(wx * 0.22 + 13, y * 0.22 - 7, wz * 0.22 + 29);

                  // Subterranean biome wall veins & cave glowstone/moss/ice accents right along cavern rims
                  if (allowCaveHere && cVal > 0.44 && y >= 15 && y <= 46) {
                    const caveAccentPick = getSeededRandom(seed + 619, wx, wz, y * 13);
                    if (caveAccentPick < 0.012 && y < 38) {
                      data[idx] = BlockType.GLOWSTONE;
                    } else if (biome === 'snow' && caveAccentPick < 0.05) {
                      data[idx] = BlockType.PACKED_ICE;
                    } else if ((biome === 'jungle' || biome === 'bamboo_jungle' || biome === 'swamp' || biome === 'plains') && caveAccentPick < 0.045) {
                      data[idx] = BlockType.MOSS;
                    } else {
                      data[idx] = isDeepSlate ? BlockType.TERRACOTTA_BROWN : BlockType.STONE;
                    }
                  } else if (biome === 'snow' && y >= 26 && veinField < -0.58) {
                    data[idx] = y < 38 ? BlockType.BLUE_ICE : BlockType.PACKED_ICE;
                  } else if (veinField < -0.75) {
                    data[idx] = BlockType.GRAVEL;
                  } else if (veinField > 0.64) {
                    const cellPick = getSeededRandom(seed + 511, Math.floor(wx / 3), Math.floor(wz / 3), Math.floor(y / 3) * 17);
                    if (isDeepSlate) {
                      if (cellPick < 0.12) data[idx] = BlockType.DIAMOND_ORE;
                      else if (cellPick < 0.17 && (biome === 'snow' || biome === 'autumn' || h >= 68)) data[idx] = BlockType.EMERALD_ORE;
                      else if (cellPick < 0.34) data[idx] = BlockType.REDSTONE_ORE;
                      else if (cellPick < 0.52) data[idx] = BlockType.GOLD_ORE;
                      else if (cellPick < 0.78) data[idx] = BlockType.IRON_ORE;
                      else data[idx] = BlockType.COAL_ORE;
                    } else {
                      if (y < 34 && cellPick < 0.13) data[idx] = BlockType.GOLD_ORE;
                      else if (cellPick < 0.38) data[idx] = BlockType.IRON_ORE;
                      else if (cellPick < 0.62) data[idx] = BlockType.COPPER_ORE;
                      else if (y < 40 && cellPick < 0.72) data[idx] = BlockType.SULFUR;
                      else data[idx] = BlockType.COAL_ORE;
                    }
                  } else {
                    data[idx] = isDeepSlate ? BlockType.TERRACOTTA_BROWN : BlockType.STONE;
                  }
                }
              }
            } else if (y <= 56) {
              if (biome === 'snow' && y === 56) {
                const iceBand = worldConf.fbmNoiseFun(wx * 0.045 - 8.1, wz * 0.045 + 14.2);
                if (iceBand > 0.38) data[idx] = BlockType.BLUE_ICE;
                else if (iceBand > 0.08 || h >= 54) data[idx] = BlockType.PACKED_ICE;
                else data[idx] = BlockType.ICE;
              } else {
                data[idx] = BlockType.WATER;
              }
            }
          }
          
          const r1 = getSeededRandom(seed, wx, wz, 10);
          const r2 = getSeededRandom(seed, wx, wz, 20);

          if (biome === 'editable' && h >= 57 && r1 < 0.05 && h + 1 < WORLD_HEIGHT) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + 1) * CHUNK_SIZE) + z;
              data[idx] = activeBiomeConfig?.flora ?? BlockType.VINES;
          }

          const isMushroom = r1 < 0.01;
          const isFlower = !isMushroom && r1 >= 0.01 && r1 < 0.055;
          const isVegBiome = biome === 'plains' || biome === 'autumn' || (biome === 'mountains' && h < 68) || biome === 'cherry' || biome === 'dark' || biome === 'jungle';

          // Frog eggs in Swamp
          if (biome === 'swamp' && h === 55 && r1 < 0.05) {
            const eggIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (56 * CHUNK_SIZE) + z;
            if (data[eggIdx] === BlockType.AIR || data[eggIdx] === BlockType.WATER) {
              data[eggIdx] = BlockType.FROG_EGGS;
            }
          }

          // Sugar Cane grows sparsely only on shorelines directly adjacent to water (SEA_LEVEL = 56)
          if ((biome === 'plains' || biome === 'swamp' || biome === 'jungle' || biome === 'bamboo_jungle') && h === 56) {
            const rSc = getSeededRandom(seed + 412, wx, wz, 77);
            if (rSc < 0.025) {
              const hasWaterNeighbor =
                getWorldHeight(wx + 1, wz).h < 56 ||
                getWorldHeight(wx - 1, wz).h < 56 ||
                getWorldHeight(wx, wz + 1).h < 56 ||
                getWorldHeight(wx, wz - 1).h < 56;
              if (hasWaterNeighbor) {
                const scHeight = 1 + Math.floor(r2 * 2.5);
                for (let sh = 1; sh <= scHeight; sh++) {
                  if (h + sh < WORLD_HEIGHT) {
                    const scIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + sh) * CHUNK_SIZE) + z;
                    if (data[scIdx] === BlockType.AIR) {
                      data[scIdx] = BlockType.SUGAR_CANE;
                    }
                  }
                }
              }
            }
          }

          // Bamboo stalks in bamboo jungle
          if (biome === 'bamboo_jungle' && h >= 56 && r1 < 0.18) {
            const bamHeight = 3 + Math.floor(r2 * 4);
            for (let bh = 1; bh <= bamHeight; bh++) {
              if (h + bh < WORLD_HEIGHT) {
                const bamIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + bh) * CHUNK_SIZE) + z;
                data[bamIdx] = BlockType.BAMBOO;
              }
            }
          }

          if (isVegBiome && h >= 57 && isMushroom && h + 1 < WORLD_HEIGHT) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + 1) * CHUNK_SIZE) + z;
              data[idx] = r2 > 0.5 ? BlockType.MUSHROOM_RED : BlockType.MUSHROOM_BROWN;
          } else if (isVegBiome && h >= 57 && isFlower && h + 1 < WORLD_HEIGHT) {
              const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + 1) * CHUNK_SIZE) + z;
              if (biome === 'autumn') {
                  data[idx] = BlockType.AUTUMN_FLOWER;
              } else {
                  data[idx] = r2 > 0.5 ? BlockType.FLOWER_RED : BlockType.FLOWER_YELLOW;
              }
          } else if (biome === 'desert' && h >= 57 && r1 < 0.005) {
              const th = 2 + Math.floor(r2 * 2);
              for (let ty = 1; ty <= th; ty++) {
                  if (h + ty >= WORLD_HEIGHT) break;
                  const lIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + ty) * CHUNK_SIZE) + z;
                  data[lIdx] = BlockType.CACTUS;
              }
          } else if (isVegBiome && h >= 57 && r1 >= 0.055 && r1 < 0.075 && !isMushroom && !isFlower) {
            // GROWING BIOME TREES (Cherry, Dark, Autumn, Jungle, Plains)
            const th = 4 + Math.floor(r2 * 3);
            let trunkBlock = BlockType.LOG;
            let leavesBlock = BlockType.LEAVES;
            
            if (biome === 'autumn') {
              trunkBlock = BlockType.GREY_LOG;
              leavesBlock = BlockType.AUTUMN_LEAVES;
            } else if (biome === 'cherry') {
              trunkBlock = BlockType.CHERRY_LOG;
              leavesBlock = BlockType.CHERRY_LEAVES;
            } else if (biome === 'dark') {
              trunkBlock = BlockType.DARK_LOG;
              leavesBlock = BlockType.DARK_LEAVES;
            }

            for (let ty = 1; ty <= th; ty++) {
              if (h + ty >= WORLD_HEIGHT) break;
              const lIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + ty) * CHUNK_SIZE) + z;
              data[lIdx] = trunkBlock;
              // Wrap vines on jungle trees (zero per-block closure/array allocation)
              if (biome === 'jungle' && ty > 2 && ty < th - 1) {
                const vineYOffset = (h + ty) * CHUNK_SIZE;
                if (x + 1 < CHUNK_SIZE) {
                  const vIdx = ((x + 1) * CHUNK_SIZE * WORLD_HEIGHT) + vineYOffset + z;
                  if (data[vIdx] === BlockType.AIR) data[vIdx] = BlockType.VINES;
                }
                if (x - 1 >= 0) {
                  const vIdx = ((x - 1) * CHUNK_SIZE * WORLD_HEIGHT) + vineYOffset + z;
                  if (data[vIdx] === BlockType.AIR) data[vIdx] = BlockType.VINES;
                }
                if (z + 1 < CHUNK_SIZE) {
                  const vIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + vineYOffset + (z + 1);
                  if (data[vIdx] === BlockType.AIR) data[vIdx] = BlockType.VINES;
                }
                if (z - 1 >= 0) {
                  const vIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + vineYOffset + (z - 1);
                  if (data[vIdx] === BlockType.AIR) data[vIdx] = BlockType.VINES;
                }
              }
            }
            
            const leafStart = h + th - 2;
            const leafEnd = h + th + 1;
            for (let ly = leafStart; ly <= leafEnd; ly++) {
              if (ly >= WORLD_HEIGHT) continue;
              const radius = ly === leafEnd ? 1 : 2;
              for (let lx = -radius; lx <= radius; lx++) {
                for (let lz = -radius; lz <= radius; lz++) {
                  if (lx === 0 && lz === 0 && ly <= h + th) continue;
                  
                  const rLeaf = getSeededRandom(seed, wx + lx, wz + lz, 30 + ly);
                  if (Math.abs(lx) === radius && Math.abs(lz) === radius && (rLeaf < 0.5 || ly === leafEnd)) continue;
                  
                  const wlx = x + lx;
                  const wlz = z + lz;
                  if (wlx >= 0 && wlx < CHUNK_SIZE && wlz >= 0 && wlz < CHUNK_SIZE) {
                    const leafIdx = (wlx * CHUNK_SIZE * WORLD_HEIGHT) + (ly * CHUNK_SIZE) + wlz;
                    if (data[leafIdx] === BlockType.AIR) {
                      data[leafIdx] = leavesBlock;
                    }
                  }
                }
              }
            }
          } else if (biome === 'snow' && h >= 57) {
            // FROZEN BIOME FLORA: Pine trees (PINE_LOG + PINE_LEAVES), snow carpets (SNOW_LAYER), frost crystals & secret Candy Coins
            if (r1 >= 0.055 && r1 < 0.082) {
              const pineHeight = 5 + Math.floor(r2 * 4);
              for (let ty = 1; ty <= pineHeight; ty++) {
                if (h + ty >= WORLD_HEIGHT) break;
                data[(x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + ty) * CHUNK_SIZE) + z] = BlockType.PINE_LOG;
              }
              const canopyStart = h + 2;
              const canopyTop = Math.min(WORLD_HEIGHT - 2, h + pineHeight + 1);
              for (let ly = canopyStart; ly <= canopyTop; ly++) {
                const tierRatio = (ly - canopyStart) / Math.max(1, canopyTop - canopyStart);
                const rad = tierRatio > 0.78 ? 0 : (tierRatio > 0.45 ? 1 : 2);
                for (let lx = -rad; lx <= rad; lx++) {
                  for (let lz = -rad; lz <= rad; lz++) {
                    if (lx === 0 && lz === 0 && ly <= h + pineHeight) continue;
                    if (rad === 2 && Math.abs(lx) === 2 && Math.abs(lz) === 2) continue;
                    const wlx = x + lx;
                    const wlz = z + lz;
                    if (wlx >= 0 && wlx < CHUNK_SIZE && wlz >= 0 && wlz < CHUNK_SIZE) {
                      const lIdx = (wlx * CHUNK_SIZE * WORLD_HEIGHT) + (ly * CHUNK_SIZE) + wlz;
                      if (data[lIdx] === BlockType.AIR) {
                        data[lIdx] = BlockType.PINE_LEAVES;
                        if (ly + 1 < WORLD_HEIGHT && (ly === canopyTop || rad === 0 || getSeededRandom(seed, wx + lx, wz + lz, ly) < 0.35)) {
                          const snowTopIdx = (wlx * CHUNK_SIZE * WORLD_HEIGHT) + ((ly + 1) * CHUNK_SIZE) + wlz;
                          if (data[snowTopIdx] === BlockType.AIR) data[snowTopIdx] = BlockType.SNOW_LAYER;
                        }
                      }
                    }
                  }
                }
              }
            } else if (r1 >= 0.085 && r1 < 0.095 && h + 1 < WORLD_HEIGHT) {
              const crysIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + 1) * CHUNK_SIZE) + z;
              if (data[crysIdx] === BlockType.AIR) data[crysIdx] = BlockType.FROST_CRYSTAL_CLUSTER;
            } else if (r1 >= 0.9965 && h + 1 < WORLD_HEIGHT && !isDebugWorld && !isMinigameWorld && isChristmasEventActive()) {
              const coinIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + 1) * CHUNK_SIZE) + z;
              if (data[coinIdx] === BlockType.AIR) data[coinIdx] = BlockType.CANDY_COIN_TOKEN;
            } else if (r1 > 0.25 && r1 < 0.74 && h + 1 < WORLD_HEIGHT) {
              const capIdx = (x * CHUNK_SIZE * WORLD_HEIGHT) + ((h + 1) * CHUNK_SIZE) + z;
              if (data[capIdx] === BlockType.AIR) data[capIdx] = BlockType.SNOW_LAYER;
            }
          }
        }
      }
    }

      // --- OVERWORLD STRUCTURES (Isolated away from Debug, Minigames, and North Pole flat worlds!) ---
      if (activeDimension === 'overworld' && !isMinigameWorld && !isDebugWorld && !isFrozenFlatWorld) {
      const centerSurface = isFlatWorld ? { h: 55, biome: 'plains' } : getWorldHeight(cx * CHUNK_SIZE + 8, cz * CHUNK_SIZE + 8);
      const isMineshaftChunk =
        !isFlatWorld &&
        centerSurface.h >= 58 &&
        getSeededRandom(seed + 300, cx, cz, 444) < 0.05;
      if (isMineshaftChunk) {
        const my = 24;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          for (let dy = 0; dy < 3; dy++) {
            const idxCenter = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((my + dy) * CHUNK_SIZE) + 8;
            data[idxCenter] = BlockType.AIR;
            const idxLeft = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((my + dy) * CHUNK_SIZE) + 7;
            data[idxLeft] = BlockType.AIR;
            const idxRight = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((my + dy) * CHUNK_SIZE) + 9;
            data[idxRight] = BlockType.AIR;
          }
          if (lx % 5 === 0) {
            const pillarL = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (my * CHUNK_SIZE) + 7;
            const pillarR = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (my * CHUNK_SIZE) + 9;
            const arch = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((my + 2) * CHUNK_SIZE) + 8;
            data[pillarL] = BlockType.LOG;
            data[pillarR] = BlockType.LOG;
            data[arch] = BlockType.WOOD;
          }
          const trackIdx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((my - 1) * CHUNK_SIZE) + 8;
          data[trackIdx] = BlockType.STONE;
        }
        const mcIdx = (8 * CHUNK_SIZE * WORLD_HEIGHT) + (my * CHUNK_SIZE) + 8;
        data[mcIdx] = BlockType.CHEST;
      }

      // --- DESERT TEMPLE / PYRAMID GENERATION (Starter pyramid near spawn + frequent desert temples) ---
      const isInfdevWorld = worldType === 'infdev' || worldType === 'infdev_mobile';
      const villageInfo = getVillageLayoutInfo(cx, cz, seed, isFlatWorld, activeDimension);
      const rHutCheck = getSeededRandom(seed, cx, cz, 150);
      const isStarterPyramid = !isFlatWorld && !isInfdevWorld && worldType === 'normal' && cx === -2 && cz === -1;
      const isDesertPyramid =
        !villageInfo &&
        !isMineshaftChunk &&
        (isStarterPyramid ||
          (!isFlatWorld && centerSurface.biome === 'desert' && centerSurface.h >= 57 && rHutCheck < 0.14) ||
          (isFlatWorld && !isFrozenFlatWorld && rHutCheck < 0.025));
      if (isDesertPyramid) {
        const dh = isFlatWorld ? 55 : Math.max(57, centerSurface.h);
        // Clear any hillside / terrain above the pyramid courtyard so entrance & towers are never buried
        for (let px = 1; px <= 15; px++) {
          for (let pz = 1; pz <= 15; pz++) {
            for (let dy = 1; dy <= 12; dy++) {
              const cyClear = dh + dy;
              if (cyClear < WORLD_HEIGHT) {
                data[(px * CHUNK_SIZE * WORLD_HEIGHT) + (cyClear * CHUNK_SIZE) + pz] = BlockType.AIR;
              }
            }
            // Sandstone foundation support beneath pyramid base (avoiding secret vault vx=6..10, vz=7..11)
            const inVault = px >= 6 && px <= 10 && pz >= 7 && pz <= 11;
            if (!inVault) {
              for (let fy = dh - 1; fy >= Math.max(40, dh - 8); fy--) {
                const fidx = (px * CHUNK_SIZE * WORLD_HEIGHT) + (fy * CHUNK_SIZE) + pz;
                if (data[fidx] === BlockType.AIR || data[fidx] === BlockType.WATER) {
                  data[fidx] = BlockType.SANDSTONE;
                }
              }
            }
          }
        }
        // 15x15 pyramid stepped exterior: px=1..15, pz=1..15
        for (let dy = 0; dy <= 6; dy++) {
          const inset = Math.floor(dy / 2);
          const py = dh + dy;
          for (let px = 1 + inset; px <= 15 - inset; px++) {
            for (let pz = 1 + inset; pz <= 15 - inset; pz++) {
              if (px >= 0 && px < CHUNK_SIZE && pz >= 0 && pz < CHUNK_SIZE && py < WORLD_HEIGHT) {
                const pidx = (px * CHUNK_SIZE * WORLD_HEIGHT) + (py * CHUNK_SIZE) + pz;
                data[pidx] = dy === 0 ? BlockType.SANDSTONE : (dy % 2 === 1 ? BlockType.SANDSTONE : BlockType.CHISELED_SANDSTONE);
              }
            }
          }
        }
        // Twin front towers on North face: Left tower px=2..5, pz=2..5; Right tower px=11..14, pz=2..5
        for (let ty = 0; ty <= 9; ty++) {
          const py = dh + ty;
          if (py >= WORLD_HEIGHT) continue;
          // Left tower
          for (let tx = 2; tx <= 5; tx++) {
            for (let tz = 2; tz <= 5; tz++) {
              const isWall = tx === 2 || tx === 5 || tz === 2 || tz === 5 || ty === 0 || ty === 9;
              const pidx = (tx * CHUNK_SIZE * WORLD_HEIGHT) + (py * CHUNK_SIZE) + tz;
              data[pidx] = isWall ? ((ty === 5 || ty === 6) ? BlockType.TERRACOTTA_ORANGE : BlockType.SANDSTONE) : BlockType.AIR;
            }
          }
          // Right tower
          for (let tx = 11; tx <= 14; tx++) {
            for (let tz = 2; tz <= 5; tz++) {
              const isWall = tx === 11 || tx === 14 || tz === 2 || tz === 5 || ty === 0 || ty === 9;
              const pidx = (tx * CHUNK_SIZE * WORLD_HEIGHT) + (py * CHUNK_SIZE) + tz;
              data[pidx] = isWall ? ((ty === 5 || ty === 6) ? BlockType.TERRACOTTA_ORANGE : BlockType.SANDSTONE) : BlockType.AIR;
            }
          }
        }
        // Hollow out Grand Chamber inside pyramid: px=4..12, pz=6..13, y=dh+1..dh+4
        for (let dy = 1; dy <= 4; dy++) {
          const py = dh + dy;
          if (py >= WORLD_HEIGHT) continue;
          for (let px = 4; px <= 12; px++) {
            for (let pz = 6; pz <= 13; pz++) {
              const pidx = (px * CHUNK_SIZE * WORLD_HEIGHT) + (py * CHUNK_SIZE) + pz;
              data[pidx] = BlockType.AIR;
            }
          }
        }
        // Entrance doorway between towers: px=7..9, pz=1..5, y=dh+1..dh+3
        for (let dy = 1; dy <= 3; dy++) {
          const py = dh + dy;
          if (py >= WORLD_HEIGHT) continue;
          for (let px = 7; px <= 9; px++) {
            for (let pz = 1; pz <= 5; pz++) {
              const pidx = (px * CHUNK_SIZE * WORLD_HEIGHT) + (py * CHUNK_SIZE) + pz;
              data[pidx] = BlockType.AIR;
            }
          }
        }
        // Torches inside pyramid chamber
        data[(5 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh + 2) * CHUNK_SIZE) + 6] = BlockType.TORCH;
        data[(11 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh + 2) * CHUNK_SIZE) + 6] = BlockType.TORCH;

        // Orange cross on main floor (y=dh)
        for (let d = -2; d <= 2; d++) {
          const p1 = ((8 + d) * CHUNK_SIZE * WORLD_HEIGHT) + (dh * CHUNK_SIZE) + 9;
          const p2 = (8 * CHUNK_SIZE * WORLD_HEIGHT) + (dh * CHUNK_SIZE) + (9 + d);
          data[p1] = BlockType.TERRACOTTA_ORANGE;
          data[p2] = BlockType.TERRACOTTA_ORANGE;
        }
        // Blue center terracotta (covering the secret vault drop!)
        const centerTrapFloor = (8 * CHUNK_SIZE * WORLD_HEIGHT) + (dh * CHUNK_SIZE) + 9;
        data[centerTrapFloor] = BlockType.TERRACOTTA_BLUE;

        // Secret underground vault (dh - 8 to dh - 1)
        if (dh >= 10) {
          for (let vy = dh - 8; vy <= dh - 1; vy++) {
            for (let vx = 6; vx <= 10; vx++) {
              for (let vz = 7; vz <= 11; vz++) {
                const isWall = vx === 6 || vx === 10 || vz === 7 || vz === 11 || vy === dh - 8;
                const vidx = (vx * CHUNK_SIZE * WORLD_HEIGHT) + (vy * CHUNK_SIZE) + vz;
                data[vidx] = isWall ? BlockType.SANDSTONE : BlockType.AIR;
              }
            }
          }
          // 4 Chests in corners of secret vault at vy = dh - 7
          const chest1 = (7 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh - 7) * CHUNK_SIZE) + 8;
          const chest2 = (9 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh - 7) * CHUNK_SIZE) + 8;
          const chest3 = (7 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh - 7) * CHUNK_SIZE) + 10;
          const chest4 = (9 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh - 7) * CHUNK_SIZE) + 10;
          data[chest1] = BlockType.CHEST;
          data[chest2] = BlockType.CHEST;
          data[chest3] = BlockType.CHEST;
          data[chest4] = BlockType.CHEST;

          // TNT trap layer beneath center floor
          const tntIdx = (8 * CHUNK_SIZE * WORLD_HEIGHT) + ((dh - 8) * CHUNK_SIZE) + 9;
          data[tntIdx] = BlockType.TERRACOTTA_ORANGE;
        }
      }

      // --- STRONGHOLD GENERATION (Portal room, stone bricks, surface spiral entrance tower, 3x3 lava pool, 12 End Portal Frames) ---
      const strongholdInfo = getStrongholdLayoutInfo(cx, cz, seed, isFlatWorld, activeDimension);

      // --- BIOME EXPLORATION STRUCTURES (Jungle Shrine, Frozen Igloo, Mesa Watchtower, Woodland Gazebo) ---
      const biomeStructRoll = getSeededRandom(seed + 713, cx, cz, 91);
      if (
        !isFlatWorld &&
        !villageInfo &&
        !isMineshaftChunk &&
        !isDesertPyramid &&
        !strongholdInfo &&
        (Math.abs(cx) > 1 || Math.abs(cz) > 1) &&
        centerSurface.h >= 57 &&
        biomeStructRoll < 0.042
      ) {
        const sh = Math.max(57, centerSurface.h);
        const sBiome = centerSurface.biome;
        const setSB = (lx: number, ly: number, lz: number, blk: BlockType) => {
          if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE || ly < 1 || ly >= WORLD_HEIGHT) return;
          data[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (ly * CHUNK_SIZE) + lz] = blk;
        };
        if (sBiome === 'jungle' || sBiome === 'bamboo_jungle') {
          for (let px = 4; px <= 10; px++) {
            for (let pz = 4; pz <= 10; pz++) {
              setSB(px, sh, pz, (px + pz) % 2 === 0 ? BlockType.MOSS : BlockType.COBBLESTONE);
              for (let dy = 1; dy <= 5; dy++) setSB(px, sh + dy, pz, BlockType.AIR);
            }
          }
          for (const [cxP, czP] of [[4, 4], [10, 4], [4, 10], [10, 10]]) {
            for (let dy = 1; dy <= 4; dy++) setSB(cxP, sh + dy, czP, BlockType.COBBLESTONE);
            setSB(cxP, sh + 2, czP + (czP === 4 ? 1 : -1), BlockType.VINES);
          }
          for (let px = 4; px <= 10; px++) {
            for (let pz = 4; pz <= 10; pz++) setSB(px, sh + 5, pz, BlockType.MOSS);
          }
          setSB(7, sh + 1, 7, BlockType.CHEST);
          setSB(7, sh + 2, 5, BlockType.TORCH);
          setSB(7, sh + 2, 9, BlockType.TORCH);
        } else if (sBiome === 'snow') {
          for (let px = 5; px <= 11; px++) {
            for (let pz = 5; pz <= 11; pz++) {
              const d = Math.max(Math.abs(px - 8), Math.abs(pz - 8));
              setSB(px, sh, pz, BlockType.SNOW_BRICK);
              for (let dy = 1; dy <= 5; dy++) setSB(px, sh + dy, pz, BlockType.AIR);
              if (d === 3) {
                for (let dy = 1; dy <= 3; dy++) setSB(px, sh + dy, pz, BlockType.SNOW);
              } else if (d === 2) {
                setSB(px, sh + 4, pz, BlockType.SNOW_BRICK);
              }
            }
          }
          setSB(8, sh + 4, 8, BlockType.ICE_LANTERN);
          setSB(8, sh + 1, 5, BlockType.AIR);
          setSB(8, sh + 2, 5, BlockType.AIR);
          setSB(7, sh + 1, 9, BlockType.FURNACE);
          setSB(9, sh + 1, 9, BlockType.CHEST);
        } else if (sBiome === 'mesa') {
          for (let px = 5; px <= 9; px++) {
            for (let pz = 5; pz <= 9; pz++) {
              setSB(px, sh, pz, BlockType.SANDSTONE);
              for (let dy = 1; dy <= 8; dy++) {
                const isWall = px === 5 || px === 9 || pz === 5 || pz === 9;
                if (!isWall) setSB(px, sh + dy, pz, BlockType.AIR);
                else if (dy <= 7) setSB(px, sh + dy, pz, dy % 2 === 0 ? BlockType.TERRACOTTA_RED : BlockType.TERRACOTTA_ORANGE);
              }
            }
          }
          setSB(7, sh + 1, 5, BlockType.AIR);
          setSB(7, sh + 2, 5, BlockType.AIR);
          setSB(7, sh + 1, 7, BlockType.CHEST);
          setSB(6, sh + 3, 7, BlockType.TORCH);
          setSB(5, sh + 8, 5, BlockType.TORCH);
          setSB(9, sh + 8, 9, BlockType.TORCH);
        } else if (sBiome === 'plains' || sBiome === 'cherry' || sBiome === 'autumn' || sBiome === 'dark') {
          const logBlk =
            sBiome === 'cherry' ? BlockType.CHERRY_LOG : sBiome === 'autumn' ? BlockType.GREY_LOG : sBiome === 'dark' ? BlockType.DARK_LOG : BlockType.LOG;
          for (let px = 5; px <= 9; px++) {
            for (let pz = 5; pz <= 9; pz++) {
              setSB(px, sh, pz, BlockType.WOOD);
              for (let dy = 1; dy <= 4; dy++) setSB(px, sh + dy, pz, BlockType.AIR);
              setSB(px, sh + 4, pz, BlockType.WOOD);
            }
          }
          for (const [cxP, czP] of [[5, 5], [9, 5], [5, 9], [9, 9]]) {
            for (let dy = 1; dy <= 3; dy++) setSB(cxP, sh + dy, czP, logBlk);
          }
          setSB(7, sh + 1, 7, BlockType.BOOKSHELF);
          setSB(7, sh + 2, 7, BlockType.TORCH);
          setSB(8, sh + 1, 7, BlockType.CHEST);
        }
      }
      if (strongholdInfo) {
        const roomY = strongholdInfo.portalY; // 25
        for (let y = roomY - 3; y <= roomY + 4; y++) {
          if (y < 0 || y >= WORLD_HEIGHT) continue;
          for (let lx = 3; lx <= 13; lx++) {
            for (let lz = 3; lz <= 13; lz++) {
              const isOuter = lx === 3 || lx === 13 || lz === 3 || lz === 13 || y === roomY - 3 || y === roomY + 4;
              const sidx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + lz;
              data[sidx] = isOuter ? ((lx + lz + y) % 3 === 0 ? BlockType.COBBLESTONE : BlockType.STONE) : BlockType.AIR;
            }
          }
        }
        // Bookshelf library section on East wall
        for (let by = roomY - 2; by <= roomY; by++) {
          for (let bz = 5; bz <= 11; bz++) {
            const bidx = (12 * CHUNK_SIZE * WORLD_HEIGHT) + (by * CHUNK_SIZE) + bz;
            data[bidx] = BlockType.BOOKSHELF;
          }
        }
        // Stronghold loot chest
        const shChestIdx = (4 * CHUNK_SIZE * WORLD_HEIGHT) + ((roomY - 2) * CHUNK_SIZE) + 12;
        data[shChestIdx] = BlockType.CHEST;

        // Visible Stone Brick Entrance Tower & Spiral Staircase from Surface down to Portal Room
        const surfH = isFlatWorld ? 55 : Math.max(56, getWorldHeight(cx * CHUNK_SIZE + 4, cz * CHUNK_SIZE + 4).h);
        const spiralOffsets: [number, number][] = [[4, 4], [5, 4], [5, 5], [4, 5]];
        for (let sy = roomY - 2; sy <= surfH + 4; sy++) {
          if (sy < 1 || sy >= WORLD_HEIGHT) continue;
          for (let lx = 3; lx <= 6; lx++) {
            for (let lz = 3; lz <= 6; lz++) {
              const isTowerWall = lx === 3 || lx === 6 || lz === 3 || lz === 6;
              const sidx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (sy * CHUNK_SIZE) + lz;
              if (isTowerWall) {
                // Leave doorway at South face on surface & doorway into portal room below
                const isSurfaceDoor = lz === 6 && (lx === 4 || lx === 5) && sy >= surfH + 1 && sy <= surfH + 2;
                const isPortalRoomDoor = lx === 6 && (lz === 4 || lz === 5) && sy >= roomY - 2 && sy <= roomY;
                if (isSurfaceDoor || isPortalRoomDoor) {
                  data[sidx] = BlockType.AIR;
                } else {
                  data[sidx] = (lx + lz + sy) % 2 === 0 ? BlockType.COBBLESTONE : BlockType.STONE;
                }
              } else {
                data[sidx] = BlockType.AIR;
              }
            }
          }
          if (sy <= surfH) {
            const [stx, stz] = spiralOffsets[(sy - (roomY - 2)) % 4];
            data[(stx * CHUNK_SIZE * WORLD_HEIGHT) + (sy * CHUNK_SIZE) + stz] = BlockType.COBBLESTONE;
          }
        }
        // Tower battlements & torches on top so player can spot Stronghold on surface
        if (surfH + 5 < WORLD_HEIGHT) {
          data[(3 * CHUNK_SIZE * WORLD_HEIGHT) + ((surfH + 5) * CHUNK_SIZE) + 3] = BlockType.TORCH;
          data[(6 * CHUNK_SIZE * WORLD_HEIGHT) + ((surfH + 5) * CHUNK_SIZE) + 6] = BlockType.TORCH;
          data[(3 * CHUNK_SIZE * WORLD_HEIGHT) + ((surfH + 5) * CHUNK_SIZE) + 6] = BlockType.COBBLESTONE;
          data[(6 * CHUNK_SIZE * WORLD_HEIGHT) + ((surfH + 5) * CHUNK_SIZE) + 3] = BlockType.COBBLESTONE;
        }

        // Torches on walls
        data[(4 * CHUNK_SIZE * WORLD_HEIGHT) + (roomY * CHUNK_SIZE) + 8] = BlockType.TORCH;
        data[(12 * CHUNK_SIZE * WORLD_HEIGHT) + (roomY * CHUNK_SIZE) + 8] = BlockType.TORCH;
        data[(8 * CHUNK_SIZE * WORLD_HEIGHT) + (roomY * CHUNK_SIZE) + 4] = BlockType.TORCH;
        data[(8 * CHUNK_SIZE * WORLD_HEIGHT) + (roomY * CHUNK_SIZE) + 12] = BlockType.TORCH;

        // Center lava pool 3x3 at roomY - 1 (y=24)
        for (let lx = 7; lx <= 9; lx++) {
          for (let lz = 7; lz <= 9; lz++) {
            const lavaIdx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((roomY - 1) * CHUNK_SIZE) + lz;
            data[lavaIdx] = BlockType.LAVA;
          }
        }

        // 12 End Portal Frame blocks around the 3x3 lava at roomY (y=25)
        const framePositions = [
          { lx: 7, lz: 6 }, { lx: 8, lz: 6 }, { lx: 9, lz: 6 },
          { lx: 7, lz: 10 }, { lx: 8, lz: 10 }, { lx: 9, lz: 10 },
          { lx: 6, lz: 7 }, { lx: 6, lz: 8 }, { lx: 6, lz: 9 },
          { lx: 10, lz: 7 }, { lx: 10, lz: 8 }, { lx: 10, lz: 9 }
        ];

        const litSeed = getSeededRandom(seed, cx, cz, 333);
        const litIndex1 = Math.floor(litSeed * 12);
        const litIndex2 = (litIndex1 + 5) % 12;

        framePositions.forEach((pos, idx) => {
          const fidx = (pos.lx * CHUNK_SIZE * WORLD_HEIGHT) + (roomY * CHUNK_SIZE) + pos.lz;
          const isLit = idx === litIndex1 || (litSeed > 0.65 && idx === litIndex2);
          data[fidx] = isLit ? BlockType.END_PORTAL_FRAME_LIT : BlockType.END_PORTAL_FRAME;
        });
      }

      // 1. SPACIOUS MULTI-CHUNK VILLAGE GENERATION (Normal, Desert, Frozen, Abandoned Frozen)
      if (villageInfo) {
        const { rcx, rcz, villageY, isDesert, isFrozen, isAbandonedFrozen } = villageInfo;
        const wallMat = isDesert ? BlockType.SAND : BlockType.WOOD;
        const cornerMat = isDesert ? BlockType.TERRACOTTA_ORANGE : (isFrozen ? BlockType.PINE_LOG : BlockType.LOG);
        const pathMaterial = isDesert ? BlockType.SAND : (isFrozen ? (isAbandonedFrozen ? BlockType.COBBLESTONE : BlockType.PACKED_ICE) : BlockType.STONE);
        const groundFill = isDesert ? BlockType.SAND : BlockType.DIRT;
        const lawnMat = isDesert ? BlockType.SAND : (isFrozen ? BlockType.SNOW : BlockType.GRASS);
        const lampHead = isFrozen ? BlockType.ICE_LANTERN : BlockType.TORCH;
        const holidayPlazas = isChristmasEventActive() && !isAbandonedFrozen && !isMinigameWorld && !isDebugWorld;

        const setChunkBlock = (x: number, y: number, z: number, b: BlockType) => {
          if (x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE && y >= 0 && y < WORLD_HEIGHT) {
            data[(x * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + z] = b;
          }
        };

        const clearAirColumn = (x: number, startY: number, height: number, z: number) => {
          for (let dy = 0; dy < height; dy++) {
            setChunkBlock(x, startY + dy, z, BlockType.AIR);
          }
        };

        const ensureFoundation = (x: number, topY: number, z: number, topBlock: BlockType, fillBlock: BlockType) => {
          setChunkBlock(x, topY, z, topBlock);
          for (let dy = 1; dy <= 12; dy++) {
            const fy = topY - dy;
            if (fy < 1) break;
            const idx = (x * CHUNK_SIZE * WORLD_HEIGHT) + (fy * CHUNK_SIZE) + z;
            const cur = data[idx];
            if (cur === BlockType.AIR || cur === BlockType.WATER || cur === BlockType.LEAVES || cur === BlockType.PINE_LEAVES) {
              data[idx] = fillBlock;
            } else if (dy >= 3) {
              break;
            }
          }
          clearAirColumn(x, topY + 1, 9, z);
        };

        const placeLamp = (lx: number, lz: number) => {
          ensureFoundation(lx, villageY, lz, BlockType.STONE, groundFill);
          setChunkBlock(lx, villageY + 1, lz, BlockType.STONE);
          setChunkBlock(lx, villageY + 2, lz, cornerMat);
          setChunkBlock(lx, villageY + 3, lz, cornerMat);
          setChunkBlock(lx, villageY + 4, lz, isAbandonedFrozen ? BlockType.COBBLESTONE : lampHead);
        };

        const buildCottage = (sx: number, sz: number, floorY: number, size: number, doorSide: 'south' | 'east' | 'west') => {
          for (let hx = 0; hx <= size; hx++) {
            for (let hz = 0; hz <= size; hz++) {
              ensureFoundation(sx + hx, floorY, sz + hz, BlockType.STONE, BlockType.STONE);
            }
          }

          const mid = Math.floor(size / 2);
          for (let hx = 0; hx <= size; hx++) {
            for (let hz = 0; hz <= size; hz++) {
              const lx = sx + hx;
              const lz = sz + hz;
              for (let hy = 1; hy <= 4; hy++) {
                if (hx === 0 || hx === size || hz === 0 || hz === size) {
                  const isCorner = (hx === 0 || hx === size) && (hz === 0 || hz === size);
                  const isDoor =
                    (doorSide === 'south' && hx === mid && hz === size) ||
                    (doorSide === 'east' && hx === size && hz === mid) ||
                    (doorSide === 'west' && hx === 0 && hz === mid);
                  const isChimney = hx === 0 && hz === 1 && doorSide !== 'west';
                  const isWindow =
                    !isDoor &&
                    hy === 2 &&
                    ((hx === 0 && hz === mid) ||
                      (hx === size && hz === mid) ||
                      (hz === 0 && hx === mid) ||
                      (hz === size && hx === mid));

                  if (isChimney) {
                    setChunkBlock(lx, floorY + hy, lz, BlockType.STONE);
                  } else if (isDoor) {
                    if (hy === 1 || hy === 2) {
                      setChunkBlock(lx, floorY + hy, lz, isAbandonedFrozen && (hx + hz) % 2 === 0 ? BlockType.AIR : BlockType.DOOR);
                    } else {
                      setChunkBlock(lx, floorY + hy, lz, wallMat);
                    }
                  } else if (isWindow) {
                    setChunkBlock(lx, floorY + hy, lz, isFrozen && !isAbandonedFrozen ? BlockType.ICE : BlockType.AIR);
                  } else if (hy === 1) {
                    setChunkBlock(lx, floorY + hy, lz, isCorner ? cornerMat : (isAbandonedFrozen && (hx + hy + hz) % 3 === 0 ? BlockType.PACKED_ICE : BlockType.STONE));
                  } else {
                    const ruinHole = isAbandonedFrozen && hy === 4 && (hx + hz) % 4 === 1;
                    setChunkBlock(lx, floorY + hy, lz, ruinHole ? BlockType.AIR : (isCorner ? cornerMat : wallMat));
                  }
                } else {
                  setChunkBlock(lx, floorY + hy, lz, BlockType.AIR);
                  if (hy === 1) {
                    if (hx === 1 && hz === 1) setChunkBlock(lx, floorY + hy, lz, isAbandonedFrozen ? BlockType.PACKED_ICE : BlockType.BED_HEAD);
                    else if (hx === 2 && hz === 1) setChunkBlock(lx, floorY + hy, lz, isAbandonedFrozen ? BlockType.AIR : BlockType.BED);
                    else if (hx === size - 1 && hz === 1) setChunkBlock(lx, floorY + hy, lz, BlockType.CRAFTING_TABLE);
                    else if (hx === 1 && hz === size - 1) setChunkBlock(lx, floorY + hy, lz, BlockType.FURNACE);
                    else if (hx === size - 1 && hz === size - 1) setChunkBlock(lx, floorY + hy, lz, BlockType.CHEST);
                  } else if (hy === 2 && hx === 1 && hz === 1 && !isAbandonedFrozen) {
                    setChunkBlock(lx, floorY + hy, lz, lampHead);
                  }
                }
              }

              const pPeak = Math.floor(size / 2);
              const isChimney = hx === 0 && hz === 1 && doorSide !== 'west';
              if (isChimney) {
                setChunkBlock(lx, floorY + 5, lz, BlockType.STONE);
                setChunkBlock(lx, floorY + 6, lz, BlockType.STONE);
                setChunkBlock(lx, floorY + 7, lz, BlockType.STONE);
                if (!isAbandonedFrozen) setChunkBlock(lx, floorY + 8, lz, BlockType.TORCH);
              } else if (hx === pPeak) {
                setChunkBlock(lx, floorY + 5, lz, wallMat);
                setChunkBlock(lx, floorY + 6, lz, cornerMat);
                if (isFrozen) setChunkBlock(lx, floorY + 7, lz, BlockType.SNOW_LAYER);
              } else if (hx === 0 || hx === size) {
                setChunkBlock(lx, floorY + 5, lz, isFrozen ? BlockType.SNOW : BlockType.STONE);
                if (isFrozen) setChunkBlock(lx, floorY + 6, lz, BlockType.SNOW_LAYER);
              } else {
                setChunkBlock(lx, floorY + 5, lz, wallMat);
                if (isFrozen) setChunkBlock(lx, floorY + 6, lz, BlockType.SNOW_LAYER);
              }
            }
          }

          if (doorSide === 'south') {
            clearAirColumn(sx + mid, floorY + 1, 5, sz + size + 1);
            for (let hy = 1; hy <= 3; hy++) {
              setChunkBlock(sx + mid - 1, floorY + hy, sz + size + 1, cornerMat);
              setChunkBlock(sx + mid + 1, floorY + hy, sz + size + 1, cornerMat);
            }
            for (let px = mid - 1; px <= mid + 1; px++) {
              setChunkBlock(sx + px, floorY + 4, sz + size + 1, wallMat);
            }
            ensureFoundation(sx + mid, floorY, sz + size + 1, pathMaterial, groundFill);
          } else if (doorSide === 'east') {
            clearAirColumn(sx + size + 1, floorY + 1, 5, sz + mid);
            ensureFoundation(sx + size + 1, floorY, sz + mid, pathMaterial, groundFill);
          } else if (doorSide === 'west') {
            clearAirColumn(sx - 1, floorY + 1, 5, sz + mid);
            ensureFoundation(sx - 1, floorY, sz + mid, pathMaterial, groundFill);
          }

          setChunkBlock(sx + 1, floorY - 1, sz + 1, isFrozen ? BlockType.BLUE_ICE : BlockType.DIAMOND_ORE);
        };

        const buildBlacksmith = (sx: number, sz: number, floorY: number) => {
          for (let hx = 0; hx <= 4; hx++) {
            for (let hz = 0; hz <= 4; hz++) {
              ensureFoundation(sx + hx, floorY, sz + hz, BlockType.STONE, BlockType.STONE);
            }
          }
          for (let hx = 0; hx <= 4; hx++) {
            for (let hz = 0; hz <= 4; hz++) {
              const lx = sx + hx;
              const lz = sz + hz;
              for (let hy = 1; hy <= 3; hy++) {
                if (hx === 0 || hx === 4 || hz === 0 || hz === 4) {
                  const isDoor = hx === 2 && hz === 0; // Door facing North toward East Avenue
                  const isWindow = hy === 2 && hx === 4 && hz === 2;
                  if (isDoor) {
                    if (hy === 1 || hy === 2) setChunkBlock(lx, floorY + hy, lz, BlockType.DOOR);
                    else setChunkBlock(lx, floorY + hy, lz, BlockType.STONE);
                  } else if (isWindow) {
                    setChunkBlock(lx, floorY + hy, lz, BlockType.AIR);
                  } else {
                    setChunkBlock(lx, floorY + hy, lz, BlockType.STONE);
                  }
                } else {
                  setChunkBlock(lx, floorY + hy, lz, BlockType.AIR);
                }
              }
            }
          }
          setChunkBlock(sx + 1, floorY + 1, sz + 3, BlockType.FURNACE);
          setChunkBlock(sx + 2, floorY + 1, sz + 3, BlockType.FURNACE);
          setChunkBlock(sx + 3, floorY + 1, sz + 1, BlockType.CHEST);
          setChunkBlock(sx + 1, floorY + 1, sz + 1, BlockType.CRAFTING_TABLE);
          setChunkBlock(sx + 3, floorY + 1, sz + 3, isFrozen ? BlockType.BLUE_ICE : BlockType.LAVA);
          if (!isAbandonedFrozen) setChunkBlock(sx + 2, floorY + 2, sz + 1, lampHead);

          for (let hx = 0; hx <= 4; hx++) {
            for (let hz = 0; hz <= 4; hz++) {
              setChunkBlock(sx + hx, floorY + 4, sz + hz, BlockType.STONE);
              if (isFrozen) setChunkBlock(sx + hx, floorY + 5, sz + hz, BlockType.SNOW_LAYER);
            }
          }
          setChunkBlock(sx + 1, floorY + 5, sz + 3, BlockType.STONE);
          if (!isAbandonedFrozen) setChunkBlock(sx + 1, floorY + 6, sz + 3, lampHead);
          ensureFoundation(sx + 2, floorY, sz - 1, pathMaterial, groundFill);
        };

        const buildLibrary = (sx: number, sz: number, floorY: number) => {
          for (let hx = 0; hx <= 4; hx++) {
            for (let hz = 0; hz <= 4; hz++) {
              ensureFoundation(sx + hx, floorY, sz + hz, BlockType.STONE, BlockType.STONE);
            }
          }
          for (let hx = 0; hx <= 4; hx++) {
            for (let hz = 0; hz <= 4; hz++) {
              const lx = sx + hx;
              const lz = sz + hz;
              for (let hy = 1; hy <= 3; hy++) {
                if (hx === 0 || hx === 4 || hz === 0 || hz === 4) {
                  const isCorner = (hx === 0 || hx === 4) && (hz === 0 || hz === 4);
                  const isDoor = hx === 2 && hz === 4; // Door facing South toward East Avenue
                  const isWindow = hy === 2 && ((hx === 0 && hz === 2) || (hx === 4 && hz === 2));
                  if (isDoor) {
                    if (hy === 1 || hy === 2) setChunkBlock(lx, floorY + hy, lz, BlockType.DOOR);
                    else setChunkBlock(lx, floorY + hy, lz, wallMat);
                  } else if (isWindow) {
                    setChunkBlock(lx, floorY + hy, lz, BlockType.AIR);
                  } else {
                    setChunkBlock(lx, floorY + hy, lz, isCorner ? cornerMat : wallMat);
                  }
                } else {
                  setChunkBlock(lx, floorY + hy, lz, BlockType.AIR);
                }
              }
            }
          }
          setChunkBlock(sx + 2, floorY + 1, sz + 1, BlockType.CARTOGRAPHY_TABLE);
          setChunkBlock(sx + 3, floorY + 1, sz + 1, BlockType.JUKEBOX);
          setChunkBlock(sx + 3, floorY + 1, sz + 3, BlockType.CHEST);
          if (!isAbandonedFrozen) {
            setChunkBlock(sx + 1, floorY + 1, sz + 1, BlockType.BED_HEAD);
            setChunkBlock(sx + 1, floorY + 1, sz + 2, BlockType.BED);
            setChunkBlock(sx + 2, floorY + 2, sz + 1, lampHead);
          }

          for (let hx = 0; hx <= 4; hx++) {
            for (let hz = 0; hz <= 4; hz++) {
              const isPeak = hx >= 1 && hx <= 3 && hz >= 1 && hz <= 3;
              setChunkBlock(sx + hx, floorY + 4, sz + hz, wallMat);
              if (isPeak) {
                setChunkBlock(sx + hx, floorY + 5, sz + hz, cornerMat);
                if (isFrozen) setChunkBlock(sx + hx, floorY + 6, sz + hz, BlockType.SNOW_LAYER);
              } else if (isFrozen) {
                setChunkBlock(sx + hx, floorY + 5, sz + hz, BlockType.SNOW_LAYER);
              }
            }
          }
          ensureFoundation(sx + 2, floorY, sz + 5, pathMaterial, groundFill);
        };

        if (rcx === 0 && rcz === 0) {
          // CENTRAL FOUNTAIN PLAZA (Entire 16x16 chunk dedicated to open square + fountain, zero houses crowding it!)
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            for (let lz = 0; lz < CHUNK_SIZE; lz++) {
              const isMainAvenue = (lx >= 7 && lx <= 8) || (lz >= 7 && lz <= 8);
              const isInnerPlaza = lx >= 3 && lx <= 12 && lz >= 3 && lz <= 12;
              const isCornerLawn = (lx <= 1 || lx >= 14) && (lz <= 1 || lz >= 14);
              if (isCornerLawn) {
                const edgeH = getWorldHeight(cx * CHUNK_SIZE + lx, cz * CHUNK_SIZE + lz).h;
                const blendY = Math.round(villageY * 0.65 + edgeH * 0.35);
                ensureFoundation(lx, blendY, lz, lawnMat, groundFill);
              } else {
                ensureFoundation(lx, villageY, lz, (isMainAvenue || isInnerPlaza) ? pathMaterial : lawnMat, groundFill);
              }
            }
          }

          // Central Village Fountain / Well (Pozo de la Aldea / Pozo Helado) at x=6..9, z=6..9
          for (let wx = 6; wx <= 9; wx++) {
            for (let wz = 6; wz <= 9; wz++) {
              for (let dy = -8; dy <= 0; dy++) {
                setChunkBlock(wx, villageY + dy, wz, isFrozen ? BlockType.PACKED_ICE : BlockType.STONE);
              }
              const isCenter = (wx === 7 || wx === 8) && (wz === 7 || wz === 8);
              if (isCenter) {
                setChunkBlock(wx, villageY, wz, isFrozen ? BlockType.PACKED_ICE : BlockType.WATER);
                setChunkBlock(wx, villageY + 1, wz, isFrozen ? BlockType.ICE : BlockType.WATER);
                clearAirColumn(wx, villageY + 2, 7, wz);
              } else {
                setChunkBlock(wx, villageY + 1, wz, BlockType.STONE);
                clearAirColumn(wx, villageY + 2, 7, wz);
              }
            }
          }
          [[6, 6], [6, 9], [9, 6], [9, 9]].forEach(([px, pz]) => {
            for (let dy = 2; dy <= 4; dy++) {
              setChunkBlock(px, villageY + dy, pz, cornerMat);
            }
          });
          for (let rx = 6; rx <= 9; rx++) {
            for (let rz = 6; rz <= 9; rz++) {
              setChunkBlock(rx, villageY + 5, rz, wallMat);
              if (isFrozen) setChunkBlock(rx, villageY + 6, rz, BlockType.SNOW_LAYER);
            }
          }
          if (!isFrozen) {
            setChunkBlock(7, villageY + 6, 7, BlockType.STONE);
            setChunkBlock(8, villageY + 6, 7, BlockType.STONE);
            setChunkBlock(7, villageY + 6, 8, BlockType.STONE);
            setChunkBlock(8, villageY + 6, 8, BlockType.STONE);
          }
          if (!isAbandonedFrozen) setChunkBlock(7, villageY + 4, 7, lampHead);

          // Symmetrical plaza streetlamps & corner beds / Christmas plaza tree
          placeLamp(3, 3);
          placeLamp(12, 3);
          placeLamp(3, 12);
          placeLamp(12, 12);
          if (holidayPlazas) {
            setChunkBlock(4, villageY + 1, 4, BlockType.XMAS_TREE_DECOR);
            if (gameState.gameMode !== 'creative' && gameState.gameMode !== 'creativo') {
              setChunkBlock(5, villageY + 1, 4, BlockType.XMAS_GIFT_BOX);
              setChunkBlock(4, villageY + 1, 5, BlockType.XMAS_GIFT_GOLD);
            }
            setChunkBlock(11, villageY + 1, 11, BlockType.XMAS_SNOWMAN_DECOR);
            if (isFrozen) setChunkBlock(11, villageY + 1, 4, BlockType.CHEST);
          } else if (isFrozen) {
            setChunkBlock(4, villageY + 1, 4, BlockType.FROST_CRYSTAL_CLUSTER);
            setChunkBlock(11, villageY + 1, 11, BlockType.CHEST);
          } else if (!isInfdevWorld) {
            setChunkBlock(3, villageY + 1, 5, BlockType.FLOWER_YELLOW);
            setChunkBlock(12, villageY + 1, 5, BlockType.FLOWER_RED);
            setChunkBlock(3, villageY + 1, 10, BlockType.FLOWER_RED);
            setChunkBlock(12, villageY + 1, 10, BlockType.FLOWER_YELLOW);
          }
        } else if (rcx === -1 && rcz === 0) {
          // WEST QUARTER: Cottage + Crop Farm (13 blocks clear of central fountain!)
          for (let lx = 3; lx < CHUNK_SIZE; lx++) {
            for (let lz = 0; lz < CHUNK_SIZE; lz++) {
              const isAvenue = lz >= 7 && lz <= 8;
              ensureFoundation(lx, villageY, lz, isAvenue ? pathMaterial : lawnMat, groundFill);
            }
          }
          // Smooth west avenue ramp toward outer terrain (lx = 0..2)
          [2, 1, 0].forEach((lx, idx) => {
            const t = (idx + 1) * 0.25;
            for (let lz = 7; lz <= 8; lz++) {
              const edgeH = getWorldHeight(cx * CHUNK_SIZE + lx, cz * CHUNK_SIZE + lz).h;
              const roadY = Math.round(villageY * (1 - t) + edgeH * t);
              ensureFoundation(lx, roadY, lz, pathMaterial, groundFill);
            }
          });

          // Residential Cottage at lx=5..9, lz=1..5 with porch onto West Avenue
          buildCottage(5, 1, villageY, 4, 'south');

          // Crop Farm at lx=5..9, lz=10..14 with gate onto West Avenue
          for (let fx = 5; fx <= 9; fx++) {
            for (let fz = 10; fz <= 14; fz++) {
              for (let dy = -8; dy <= -1; dy++) {
                setChunkBlock(fx, villageY + dy, fz, BlockType.DIRT);
              }
              const isGate = fx === 7 && fz === 10;
              const isBorder = (fx === 5 || fx === 9 || fz === 10 || fz === 14) && !isGate;
              const isWaterCanal = fx === 7 && fz >= 11 && fz <= 13;
              if (isGate) {
                setChunkBlock(fx, villageY, fz, pathMaterial);
                clearAirColumn(fx, villageY + 1, 6, fz);
              } else if (isBorder) {
                setChunkBlock(fx, villageY, fz, BlockType.LOG);
                clearAirColumn(fx, villageY + 1, 6, fz);
              } else if (isWaterCanal) {
                setChunkBlock(fx, villageY, fz, BlockType.WATER);
                clearAirColumn(fx, villageY + 1, 6, fz);
              } else {
                setChunkBlock(fx, villageY, fz, BlockType.DIRT);
                const crop = (fx + fz) % 3 === 0 ? BlockType.FLOWER_YELLOW : ((fx + fz) % 3 === 1 ? BlockType.FLOWER_RED : BlockType.MUSHROOM_BROWN);
                setChunkBlock(fx, villageY + 1, fz, crop);
                clearAirColumn(fx, villageY + 2, 5, fz);
              }
            }
          }
          ensureFoundation(7, villageY, 9, pathMaterial, groundFill);
          setChunkBlock(5, villageY + 1, 10, BlockType.CRAFTING_TABLE);
          placeLamp(12, 6);
          placeLamp(12, 9);
        } else if (rcx === 1 && rcz === 0) {
          // EAST QUARTER: Library & Blacksmith Forge (13 blocks clear of central fountain!)
          for (let lx = 0; lx <= 12; lx++) {
            for (let lz = 0; lz < CHUNK_SIZE; lz++) {
              const isAvenue = lz >= 7 && lz <= 8;
              ensureFoundation(lx, villageY, lz, isAvenue ? pathMaterial : lawnMat, groundFill);
            }
          }
          // Smooth east avenue ramp toward outer terrain (lx = 13..15)
          [13, 14, 15].forEach((lx, idx) => {
            const t = (idx + 1) * 0.25;
            for (let lz = 7; lz <= 8; lz++) {
              const edgeH = getWorldHeight(cx * CHUNK_SIZE + lx, cz * CHUNK_SIZE + lz).h;
              const roadY = Math.round(villageY * (1 - t) + edgeH * t);
              ensureFoundation(lx, roadY, lz, pathMaterial, groundFill);
            }
          });

          buildLibrary(6, 1, villageY);
          buildBlacksmith(6, 10, villageY);
          placeLamp(3, 6);
          placeLamp(3, 9);
        } else if (rcx === 0 && rcz === -1) {
          // NORTH QUARTER: Two well-spaced North Avenue Houses (11+ blocks north of central fountain!)
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            for (let lz = 5; lz < CHUNK_SIZE; lz++) {
              const isAvenue = lx >= 7 && lx <= 8;
              ensureFoundation(lx, villageY, lz, isAvenue ? pathMaterial : lawnMat, groundFill);
            }
          }
          [4, 3, 2, 1, 0].forEach((lz, idx) => {
            const t = (idx + 1) * 0.18;
            for (let lx = 7; lx <= 8; lx++) {
              const edgeH = getWorldHeight(cx * CHUNK_SIZE + lx, cz * CHUNK_SIZE + lz).h;
              const roadY = Math.round(villageY * (1 - t) + edgeH * t);
              ensureFoundation(lx, roadY, lz, pathMaterial, groundFill);
            }
          });

          buildCottage(1, 7, villageY, 4, 'east');
          buildCottage(10, 7, villageY, 4, 'west');
          placeLamp(6, 13);
          placeLamp(9, 13);
        } else if (rcx === 0 && rcz === 1) {
          // SOUTH QUARTER: Welcoming South Entrance Avenue blended into natural terrain
          for (let lz = 0; lz <= 10; lz++) {
            const t = Math.max(0, (lz - 2) / 9);
            for (let lx = 6; lx <= 9; lx++) {
              const isAvenue = lx >= 7 && lx <= 8;
              const edgeH = getWorldHeight(cx * CHUNK_SIZE + lx, cz * CHUNK_SIZE + lz).h;
              const roadY = Math.round(villageY * (1 - t) + edgeH * t);
              ensureFoundation(lx, roadY, lz, isAvenue ? pathMaterial : lawnMat, groundFill);
            }
          }
          placeLamp(6, 3);
          placeLamp(9, 3);
        }
      }
    }

    // Apply Far Lands corruption post-processing ONLY on chunks that actually touch >= 2000 boundary
    const chunkBaseMaxAbs = Math.max(
      Math.abs(cx * CHUNK_SIZE),
      Math.abs(cx * CHUNK_SIZE + CHUNK_SIZE - 1),
      Math.abs(cz * CHUNK_SIZE),
      Math.abs(cz * CHUNK_SIZE + CHUNK_SIZE - 1)
    );
    if (activeDimension !== 'nether' && chunkBaseMaxAbs >= 2000) {
      const chunkSeed = getNoiseForWorld(worldId).seed;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = cx * CHUNK_SIZE + lx;
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          const wz = cz * CHUNK_SIZE + lz;
          const maxCoord = Math.max(Math.abs(wx), Math.abs(wz));

          if (maxCoord >= 2000) {
            const corrFactor = Math.min(1, Math.max(0, (maxCoord - 2000) / 300));
            for (let y = 0; y < WORLD_HEIGHT; y++) {
              const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (y * CHUNK_SIZE) + lz;
              const block = data[idx];
              if (block === BlockType.BEDROCK) continue;

              if (maxCoord >= 2300) {
                data[idx] = y <= 64 ? BlockType.WATER : BlockType.AIR;
              } else {
                const rand = getSeededRandom(1122 + chunkSeed, wx, wz, y);
                if (rand < corrFactor) {
                  data[idx] = y <= 64 ? BlockType.WATER : BlockType.AIR;
                }
              }
            }
          }
        }
      }
    }

    // Overlay all client edits for this specific chunk in O(edits_in_chunk)
    const chunkEdits = editsByChunkRef.current.get(k);
    if (chunkEdits) {
      chunkEdits.forEach((blk, idx) => {
        data[idx] = blk;
      });
    }
    } catch(e) { console.error("Chunk Error", e); }

    savedChunksRef.current[k] = data;
    touchChunkLru(k);
    return data;
  }, [isFlatWorld, isFrozenFlatWorld, isDebugWorld, isMinigameWorld, worldId, touchChunkLru]);

  const _generateEntities = useCallback((cx: number, cz: number) => {
    const chunkEntities: EntityData[] = [];
    if (isFlatWorld || isDebugWorld || isMinigameWorld) return chunkEntities; // No wild animals/mobs in flat, debug, or minigame worlds

    const worldConf = getNoiseForWorld(worldId);
    const chunkSeed = worldConf.seed;

    if (activeDimension === 'end') {
      const endDist = Math.hypot(cx * CHUNK_SIZE + 8, cz * CHUNK_SIZE + 8);
      if (endDist <= 42) {
        const count = 2 + Math.floor(getSeededRandom(chunkSeed, cx, cz, 444) * 3);
        for (let i = 0; i < count; i++) {
          const rx = getSeededRandom(chunkSeed, cx, cz, 450 + i * 17);
          const rz = getSeededRandom(chunkSeed, cx, cz, 460 + i * 17);
          const wx = cx * CHUNK_SIZE + Math.floor(rx * (CHUNK_SIZE - 2) + 1);
          const wz = cz * CHUNK_SIZE + Math.floor(rz * (CHUNK_SIZE - 2) + 1);
          chunkEntities.push({
            id: `end_enderman_${cx},${cz},${i}`,
            type: EntityType.ENDERMAN,
            pos: { x: wx, y: 60, z: wz },
            rot: Math.random() * Math.PI * 2
          });
        }
      }
      return chunkEntities;
    }

    if (activeDimension === 'nether') {
      const rNether = getSeededRandom(chunkSeed, cx, cz, 777);
      if (rNether < 0.45) {
        const count = 1 + Math.floor(getSeededRandom(chunkSeed, cx, cz, 888) * 3);
        for (let i = 0; i < count; i++) {
          const rx = getSeededRandom(chunkSeed, cx, cz, 900 + i * 27);
          const rz = getSeededRandom(chunkSeed, cx, cz, 1000 + i * 27);
          const rRot = getSeededRandom(chunkSeed, cx, cz, 1200 + i * 27);
          const rType = getSeededRandom(chunkSeed, cx, cz, 1300 + i * 27);

          const wx = cx * CHUNK_SIZE + Math.floor(rx * (CHUNK_SIZE - 2) + 1);
          const wz = cz * CHUNK_SIZE + Math.floor(rz * (CHUNK_SIZE - 2) + 1);
          
          const bNoise = worldConf.biomeNoiseFun(wx * 0.022, wz * 0.022);
          const spawnH = 34 + Math.floor(Math.abs(bNoise) * 30);

          chunkEntities.push({
            id: `nether_${rType < 0.6 ? 'piglin' : 'hoglin'}_${cx},${cz},${i}`,
            type: rType < 0.6 ? EntityType.ZOMBIFIED_PIGLIN : EntityType.HOGLIN,
            pos: { x: wx, y: spawnH + 2, z: wz },
            rot: rRot * Math.PI * 2
          });
        }
      }
      return chunkEntities;
    }

    // 1. Passive Animals Spawning (30% probability, plus villagers/golem/cat in village quarters)
    const r1 = getSeededRandom(chunkSeed, cx, cz, 100);
    const villageInfo = getVillageLayoutInfo(cx, cz, chunkSeed, isFlatWorld, activeDimension);
    const hasVillageResidents =
      villageInfo !== null &&
      ((villageInfo.rcx === 0 && villageInfo.rcz === 0) ||
        (villageInfo.rcx === -1 && villageInfo.rcz === 0) ||
        (villageInfo.rcx === 1 && villageInfo.rcz === 0) ||
        (villageInfo.rcx === 0 && villageInfo.rcz === -1));

    if (r1 < 0.30 || hasVillageResidents) {
        const r2 = getSeededRandom(chunkSeed, cx, cz, 200);
        const villageSpawnCount =
          villageInfo?.rcx === 0 && villageInfo?.rcz === 0
            ? 3
            : villageInfo?.rcx === -1 || villageInfo?.rcx === 1
              ? 2
              : 1;
        const count = hasVillageResidents ? villageSpawnCount : 1 + Math.floor(r2 * 2);
        
        for (let i = 0; i < count; i++) {
            const rx = getSeededRandom(chunkSeed, cx, cz, 300 + i * 10);
            const rz = getSeededRandom(chunkSeed, cx, cz, 400 + i * 10);
            const rType = getSeededRandom(chunkSeed, cx, cz, 500 + i * 10);
            const rRot = getSeededRandom(chunkSeed, cx, cz, 600 + i * 10);

            const lx = rx * CHUNK_SIZE;
            const lz = rz * CHUNK_SIZE;
            let wx = cx * CHUNK_SIZE + lx;
            let wz = cz * CHUNK_SIZE + lz;
            const bInfo = getWorldHeight(wx, wz);
            let h = bInfo.h + 0.5;
            
            let eType = rType < 0.33 ? EntityType.PIG : (rType < 0.66 ? EntityType.SHEEP : EntityType.CHICKEN);
            if (bInfo.biome === 'autumn' && rType < 0.45) {
              eType = EntityType.WOLF;
            } else if (bInfo.biome === 'swamp' && rType < 0.65) {
              eType = EntityType.FROG;
            }

            let villagerSlot = 0;
            if (hasVillageResidents && villageInfo) {
              const vY = villageInfo.villageY + 0.5;
              const abandonedGuard = villageInfo.isFrozen && villageInfo.isAbandonedFrozen;
              if (villageInfo.rcx === 0 && villageInfo.rcz === 0) {
                if (i === 0) {
                  eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.IRON_GOLEM;
                  wx = cx * CHUNK_SIZE + 7.5;
                  wz = cz * CHUNK_SIZE + 4.5;
                  h = vY;
                } else if (i === 1) {
                  eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.VILLAGER;
                  wx = cx * CHUNK_SIZE + 4.5;
                  wz = cz * CHUNK_SIZE + 7.5;
                  h = vY;
                  villagerSlot = 0;
                } else {
                  eType = abandonedGuard ? EntityType.SNOW_SKELETON : EntityType.CAT;
                  wx = cx * CHUNK_SIZE + 10.5;
                  wz = cz * CHUNK_SIZE + 5.5;
                  h = vY;
                }
              } else if (villageInfo.rcx === -1 && villageInfo.rcz === 0) {
                if (i === 0) {
                  eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.VILLAGER;
                  wx = cx * CHUNK_SIZE + 7.5;
                  wz = cz * CHUNK_SIZE + 6.5;
                  h = vY;
                  villagerSlot = 0;
                } else {
                  eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.VILLAGER;
                  wx = cx * CHUNK_SIZE + 7.5;
                  wz = cz * CHUNK_SIZE + 9.2;
                  h = vY;
                  villagerSlot = 1;
                }
              } else if (villageInfo.rcx === 1 && villageInfo.rcz === 0) {
                if (i === 0) {
                  eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.VILLAGER;
                  wx = cx * CHUNK_SIZE + 8.5;
                  wz = cz * CHUNK_SIZE + 6.5;
                  h = vY;
                  villagerSlot = 0;
                } else {
                  eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.VILLAGER;
                  wx = cx * CHUNK_SIZE + 8.5;
                  wz = cz * CHUNK_SIZE + 9.2;
                  h = vY;
                  villagerSlot = 1;
                }
              } else {
                eType = abandonedGuard ? EntityType.FROZEN_ZOMBIE : EntityType.VILLAGER;
                wx = cx * CHUNK_SIZE + 7.5;
                wz = cz * CHUNK_SIZE + 9.5;
                h = vY;
                villagerSlot = i;
              }
            } else if (bInfo.h < 56 && !(eType === EntityType.FROG && bInfo.h >= 55)) {
              // Avoid spawning land passive mobs submerged underwater in deep lakes/seas
              continue;
            }

            const entId = `${villageInfo?.isAbandonedFrozen ? 'frozen_abandoned' : 'passive'}_${cx},${cz},${i}`;
            let entData: EntityData = {
              id: entId,
              type: eType,
              pos: { x: wx, y: h, z: wz },
              rot: rRot * Math.PI * 2,
            };

            if (eType === EntityType.VILLAGER) {
              if (villageInfo) {
                const anchors = computeVillageResidentAnchors(villageInfo, villagerSlot);
                entData.profession = anchors.profession;
                entData.routine = 'wandering_village';
                entData.villageCenter = { ...anchors.villageCenter };
                entData.homePos = { ...anchors.homePos };
                entData.workPos = { ...anchors.workPos };
                entData.plazaPos = { ...anchors.plazaPos };
                entData.doorPos = { ...anchors.doorPos };
                entData.bedPos = { ...anchors.bedPos };
                entData.bedKey = anchors.bedKey;
              }
              const savedV = villagerStatesRef.current[entId];
              if (savedV) {
                entData = applyPersistedStateToEntity(entData, savedV);
              } else {
                villagerStatesRef.current[entId] = buildVillagerPersistedState(entData);
              }
            }

            chunkEntities.push(entData);
        }
    }

    // 2. Hostile Monsters Spawning ONLY at night (never spawn outdoors during the day!)
    const isCurrentlyDay = Math.sin(gameTimeRef.current) >= 0;
    const rHostile = getSeededRandom(chunkSeed, cx, cz, 700);
    if (!isCurrentlyDay && rHostile < 0.25) {
        const rCount = getSeededRandom(chunkSeed, cx, cz, 850);
        const count = 1 + Math.floor(rCount * 2); // 1 to 2 hostiles
        for (let i = 0; i < count; i++) {
            const rx = getSeededRandom(chunkSeed, cx, cz, 900 + i * 27);
            const rz = getSeededRandom(chunkSeed, cx, cz, 1000 + i * 27);
            const rType = getSeededRandom(chunkSeed, cx, cz, 1100 + i * 27);
            const rRot = getSeededRandom(chunkSeed, cx, cz, 1200 + i * 27);

            const lx = rx * CHUNK_SIZE;
            const lz = rz * CHUNK_SIZE;
            const wx = cx * CHUNK_SIZE + lx;
            const wz = cz * CHUNK_SIZE + lz;
            const bInfo = getWorldHeight(wx, wz);
            if (bInfo.h < 56) continue; // Keep hostile monsters on dry terrain instead of seabed
            const h = bInfo.h + 0.5;

            let mType = bInfo.biome === 'snow' ? EntityType.FROZEN_ZOMBIE : EntityType.ZOMBIE;
            if (rType < 0.08) {
              mType = EntityType.ENDERMAN;
            } else if (rType < 0.32) {
              mType = EntityType.CREEPER;
            } else if (rType < 0.65) {
              if (bInfo.biome === 'snow') {
                mType = rType < 0.48 ? EntityType.FROZEN_ZOMBIE : EntityType.SNOW_SKELETON;
              } else if (bInfo.biome === 'swamp') {
                mType = EntityType.SWAMP_SKELETON;
              } else {
                mType = EntityType.SKELETON;
              }
            }

            chunkEntities.push({
                id: `hostile_${cx},${cz},${i}`,
                type: mType,
                pos: { x: wx, y: h, z: wz },
                rot: rRot * Math.PI * 2
            });
        }
    }

    // Restore persisted spawn-egg or cross-chunk villagers belonging to this chunk if not already spawned
    const existingIds = new Set(chunkEntities.map((e) => e.id));
    for (const vId in villagerStatesRef.current) {
      if (!Object.prototype.hasOwnProperty.call(villagerStatesRef.current, vId)) continue;
      if (existingIds.has(vId)) continue;
      const vs = villagerStatesRef.current[vId];
      const vcx = Math.floor(vs.pos.x / CHUNK_SIZE);
      const vcz = Math.floor(vs.pos.z / CHUNK_SIZE);
      if (vcx === cx && vcz === cz) {
        let alreadyActive = false;
        for (const ck in entitiesRef.current) {
          if (entitiesRef.current[ck]?.some((e) => e.id === vId)) {
            alreadyActive = true;
            break;
          }
        }
        if (!alreadyActive) {
          chunkEntities.push(persistedStateToEntity(vs));
          existingIds.add(vId);
        }
      }
    }

    return chunkEntities;
  }, [isFlatWorld, worldId, activeDimension]);

  const generateEntities = useCallback((cx: number, cz: number) => {
    const k = `${cx},${cz}`;
    if (savedEntitiesRef.current[k]) {
      return savedEntitiesRef.current[k];
    }
    const res = _generateEntities(cx, cz);
    savedEntitiesRef.current[k] = res;
    return res;
  }, [_generateEntities]);

  const ensureAutonomousAgentChunk = useCallback((wx: number, wz: number) => {
    const cx = Math.floor(Math.round(wx) / CHUNK_SIZE);
    const cz = Math.floor(Math.round(wz) / CHUNK_SIZE);
    const k = `${cx},${cz}`;
    if (chunksRef.current[k]) return true;
    const rawC = generateChunk(cx, cz);
    const rawE = generateEntities(cx, cz);
    chunksRef.current[k] = rawC;
    entitiesRef.current[k] = rawE;
    if (rawE.length > 0) {
      queueMicrotask(() => {
        setEntities((prev) => (prev[k] ? prev : { ...prev, [k]: rawE }));
      });
    }
    return true;
  }, [generateChunk, generateEntities]);

  useEffect(() => {
    const pcx = Math.floor(playerPos.x / CHUNK_SIZE);
    const pcz = Math.floor(playerPos.z / CHUNK_SIZE);
    
    // Check if we are still in same chunk
    if (pcx === lastGenerationCoords.current.x && pcz === lastGenerationCoords.current.z) return;
    lastGenerationCoords.current = { x: pcx, z: pcz };

    const neededKeys = new Set<string>();
    const toEnqueue: { k: string; cx: number; cz: number; dist: number }[] = [];
    // Never block the main thread generating 9 chunks synchronously on world entry:
    // generate only standing chunk (pcx, pcz) synchronously and stream all neighbors smoothly via time-sliced queue.
    const finalSyncRadius = 0;

    const configuredDist = ultraOptimization ? 1 : (perfConfig?.renderDistance ?? VIEW_DISTANCE);
    const viewDist =
      isCompactPopupWindow
        ? Math.max(1, Math.min(configuredDist, ramTierGb <= 6 ? 2 : 3))
        : isMultiWindowActive
          ? Math.max(1, Math.min(configuredDist, ramTierGb <= 6 ? 3 : 4))
          : configuredDist;

    for (let x = -viewDist; x <= viewDist; x++) {
      for (let z = -viewDist; z <= viewDist; z++) {
        const cx = pcx + x;
        const cz = pcz + z;
        const k = `${cx},${cz}`;
        neededKeys.add(k);

        const dist = Math.abs(x) + Math.abs(z);

        if (chunksRef.current[k]) {
          // Keep existing chunk
        } else {
          if (dist <= finalSyncRadius) {
            const rawC = generateChunk(cx, cz);
            const rawE = generateEntities(cx, cz);
            chunksRef.current[k] = rawC;
            entitiesRef.current[k] = rawE;
          } else {
            toEnqueue.push({ k, cx, cz, dist });
          }
        }
      }
    }

    // Prune far-away chunks to free up GPU and system memory (keep 3x3 simulation window around autonomous AI at ANY distance)
    const PRUNE_DISTANCE = viewDist + Math.max(1, perfConfig?.unloadMargin ?? 1);
    const agentActivePos = geminiAgentConfig?.enabled ? (geminiAgentPosRef?.current || autonomousAgentCombatRef.current.pos) : null;
    const ccx = agentActivePos ? Math.floor(agentActivePos.x / CHUNK_SIZE) : pcx;
    const ccz = agentActivePos ? Math.floor(agentActivePos.z / CHUNK_SIZE) : pcz;
    for (const key in chunksRef.current) {
      const comma = key.indexOf(',');
      const cx = parseInt(key.slice(0, comma), 10);
      const cz = parseInt(key.slice(comma + 1), 10);
      const farFromPlayer = Math.abs(cx - pcx) > PRUNE_DISTANCE || Math.abs(cz - pcz) > PRUNE_DISTANCE;
      const nearAutonomousAgent =
        agentActivePos !== null &&
        Math.abs(cx - ccx) <= 1 &&
        Math.abs(cz - ccz) <= 1;
      if (farFromPlayer && !nearAutonomousAgent) {
        const unloadingEnts = entitiesRef.current[key];
        if (Array.isArray(unloadingEnts)) {
          let updatedVillagers = false;
          for (let i = 0; i < unloadingEnts.length; i++) {
            const ent = unloadingEnts[i];
            if (ent && ent.type === EntityType.VILLAGER) {
              villagerStatesRef.current[ent.id] = buildVillagerPersistedState(ent);
              updatedVillagers = true;
            }
          }
          if (updatedVillagers) emitVillagerStates();
        }
        delete chunksRef.current[key];
        delete entitiesRef.current[key];
      }
    }
    trimChunkCaches();

    // Keep only currently needed/alive chunks in active state without triggering no-op re-renders
    setChunks(prev => {
      const nextChunks: Record<string, Uint8Array> = {};
      let changed = false;
      let nextCount = 0;
      for (const key in chunksRef.current) {
        if (neededKeys.has(key)) {
          const val = chunksRef.current[key] || prev[key];
          nextChunks[key] = val;
          nextCount++;
          if (prev[key] !== val) changed = true;
        }
      }
      if (!changed && nextCount === Object.keys(prev).length) {
        return prev;
      }
      return nextChunks;
    });

    const nextEntities: Record<string, EntityData[]> = {};
    for (const key in chunksRef.current) {
      if (neededKeys.has(key)) {
        nextEntities[key] = entitiesRef.current[key] || [];
      }
    }
    setEntities(nextEntities);

    // Sort the missing chunks by proximity (Manhattan distance) to load nearest first
    toEnqueue.sort((a, b) => a.dist - b.dist);
    pendingChunksRef.current = toEnqueue.map(item => item.k);

    // Cancel any ongoing async chunk loader scheduled
    if (asyncLoaderTimerRef.current) {
      clearTimeout(asyncLoaderTimerRef.current);
      asyncLoaderTimerRef.current = null;
    }

    // Run active queue processor with per-frame CPU budget to avoid frame spikes
    if (pendingChunksRef.current.length > 0) {
      processingQueueRef.current = true;

      const processNextChunk = () => {
        if (pendingChunksRef.current.length === 0) {
          processingQueueRef.current = false;
          return;
        }
        if (isRenderSuspendedRef.current) {
          asyncLoaderTimerRef.current = setTimeout(processNextChunk, 450);
          return;
        }

        const batchStartMs = performance.now();
        const maxBatches = (ultraOptimization || detectSoftwareGL()) ? 1 : Math.min(2, perfConfig?.maxConcurrentChunks ?? 2);
        const updatesToApply: Record<string, Uint8Array> = {};
        const entityUpdatesToApply: Record<string, EntityData[]> = {};
        let processedCount = 0;

        while (
          processedCount < maxBatches &&
          pendingChunksRef.current.length > 0 &&
          (processedCount === 0 || performance.now() - batchStartMs < (perfConfig?.meshBudgetMs ?? 4.0))
        ) {
          const nextKey = pendingChunksRef.current.shift();
          if (!nextKey) break;
          const comma = nextKey.indexOf(',');
          const cx = parseInt(nextKey.slice(0, comma), 10);
          const cz = parseInt(nextKey.slice(comma + 1), 10);
          const currPcx = Math.floor(playerPosRef.current.x / CHUNK_SIZE);
          const currPcz = Math.floor(playerPosRef.current.z / CHUNK_SIZE);

          if (Math.abs(cx - currPcx) <= viewDist && Math.abs(cz - currPcz) <= viewDist && !chunksRef.current[nextKey]) {
            const newC = generateChunk(cx, cz);
            const newE = generateEntities(cx, cz);

            chunksRef.current[nextKey] = newC;
            entitiesRef.current[nextKey] = newE;

            updatesToApply[nextKey] = newC;
            entityUpdatesToApply[nextKey] = newE;
            processedCount++;
          }
        }

        if (processedCount > 0) {
          setChunks(prev => {
            const freshPcx = Math.floor(playerPosRef.current.x / CHUNK_SIZE);
            const freshPcz = Math.floor(playerPosRef.current.z / CHUNK_SIZE);
            const nextState = { ...prev };
            let updated = false;
            for (const key in updatesToApply) {
              const comma = key.indexOf(',');
              const cx = parseInt(key.slice(0, comma), 10);
              const cz = parseInt(key.slice(comma + 1), 10);
              if (Math.abs(cx - freshPcx) <= viewDist && Math.abs(cz - freshPcz) <= viewDist) {
                nextState[key] = chunksRef.current[key] || updatesToApply[key];
                updated = true;
              }
            }
            return updated ? nextState : prev;
          });

          setEntities(prev => {
            const freshPcx = Math.floor(playerPosRef.current.x / CHUNK_SIZE);
            const freshPcz = Math.floor(playerPosRef.current.z / CHUNK_SIZE);
            const nextState = { ...prev };
            let updated = false;
            for (const key in entityUpdatesToApply) {
              const comma = key.indexOf(',');
              const cx = parseInt(key.slice(0, comma), 10);
              const cz = parseInt(key.slice(comma + 1), 10);
              if (Math.abs(cx - freshPcx) <= viewDist && Math.abs(cz - freshPcz) <= viewDist) {
                nextState[key] = entityUpdatesToApply[key];
                updated = true;
              }
            }
            return updated ? nextState : prev;
          });
        }

        if (pendingChunksRef.current.length === 0) {
          processingQueueRef.current = false;
          trimChunkCaches();
          return;
        }
        const elapsedMs = performance.now() - batchStartMs;
        const delay = Math.max(ultraOptimization ? 28 : 16, Math.min(48, Math.round(elapsedMs * 1.5)));
        asyncLoaderTimerRef.current = setTimeout(processNextChunk, delay);
      };

      asyncLoaderTimerRef.current = setTimeout(processNextChunk, 16);
    } else {
      processingQueueRef.current = false;
    }
  }, [Math.floor(playerPos.x / CHUNK_SIZE), Math.floor(playerPos.z / CHUNK_SIZE), generateChunk, generateEntities, ultraOptimization, perfConfig]);

  const particlesRef = useRef<any[]>([]);
  const pointerGestureRef = useRef<{
    startX: number;
    startY: number;
    point: THREE.Vector3;
    normal: THREE.Vector3;
    resolved: boolean;
    timeoutId: any;
  } | null>(null);

  const lastTapRef = useRef<{ time: number; pos: THREE.Vector3 } | null>(null);

  const executePick = useCallback((point: THREE.Vector3, normal: THREE.Vector3) => {
    // Shift target inwards to hit the actual block being intersected
    const target = point.clone().sub(normal.clone().multiplyScalar(0.1));
    const wx = Math.round(target.x);
    const wy = Math.round(target.y);
    const wz = Math.round(target.z);

    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const k = `${cx},${cz}`;
    const currentChunks = chunksRef.current;
    if (!currentChunks[k]) return;

    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = wy;
    if (ly < 0 || ly >= WORLD_HEIGHT) return;

    const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (ly * CHUNK_SIZE) + lz;
    const block = currentChunks[k][idx];
    if (block !== BlockType.AIR && block !== BlockType.BEDROCK && block !== BlockType.WATER && block !== BlockType.LAVA) {
      const pickedBlock = block === BlockType.BED_HEAD ? BlockType.BED : block;
      if (onSelectBlockRef.current) {
        onSelectBlockRef.current(pickedBlock);
        triggerInGameMessageRef.current(`Bloque agarrado: ${BLOCK_NAMES[pickedBlock]}`);
      }
    }
  }, []);

  const executeBreak = useCallback((point: THREE.Vector3, normal: THREE.Vector3, opts?: { skipEntityAssist?: boolean; spawnPhysicalDrop?: boolean }): McpActionResult => {
    const breakNormMode = normalizeGameMode(gameModeRef.current);
    if (breakNormMode === 'spectator' || (breakNormMode === 'custom' && activeCustomModeRules && !activeCustomModeRules.allowBreak)) {
      return { ok: false, action: 'break_blocked', message: `Cannot break blocks in ${gameModeRef.current} mode` };
    }

    // Limit reach distance using stable playerPosRef (+ addons)
    const maxReach = 7.5 + (addonEffectsRef.current?.extraReachBlocks ?? 0);
    const currPos = playerPosRef.current;
    const playerVec = new THREE.Vector3(currPos.x, currPos.y, currPos.z);
    if (playerVec.distanceTo(point) > maxReach) {
      return { ok: false, action: 'out_of_reach', message: `Target is out of reach (>${maxReach} blocks)` };
    }

    // Melee Hitbox Assist: only intercept break if click point is strictly inside/close to the entity's actual hitbox
    if (!opts?.skipEntityAssist && entitiesRef && entitiesRef.current) {
      let hitEntId: string | null = null;
      let minEntDist = 1.05;

      const entChunks = Object.values(entitiesRef.current);
      for (const entList of entChunks) {
        if (!Array.isArray(entList)) continue;
        for (const ent of entList) {
          if (!ent || !ent.pos || ent.type === EntityType.ARROW) continue;
          const hb = getEntityHitbox(ent.type);
          const halfW = hb.width * 0.5 + 0.12;
          const halfH = hb.height * 0.5 + 0.12;
          const halfD = hb.depth * 0.5 + 0.12;
          const entCY = ent.pos.y + hb.centerY;
          const dx = Math.abs(point.x - ent.pos.x);
          const dy = Math.abs(point.y - entCY);
          const dz = Math.abs(point.z - ent.pos.z);
          if (dx <= Math.max(halfW, halfD) && dy <= halfH && dz <= Math.max(halfW, halfD)) {
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist < minEntDist) {
              minEntDist = dist;
              hitEntId = ent.id;
            }
          }
        }
      }

      if (hitEntId && globalEntityHitHandlers.has(hitEntId)) {
        const hitFn = globalEntityHitHandlers.get(hitEntId);
        if (hitFn) {
          hitFn();
          return { ok: true, action: 'attack_entity', entityId: hitEntId, message: 'Damaged nearby entity' }; // Damaged the entity - do not break the block behind it!
        }
      }
    }

    // Shift target inwards to hit the intersected voxel, with tight fallback for thin blocks like open doors
    const currentChunks = chunksRef.current;
    const probeVoxel = (offset: number) => {
      const t = point.clone().sub(normal.clone().multiplyScalar(offset));
      const tx = Math.round(t.x);
      const ty = Math.round(t.y);
      const tz = Math.round(t.z);
      if (ty < 0 || ty >= WORLD_HEIGHT) return null;
      const tcx = Math.floor(tx / CHUNK_SIZE);
      const tcz = Math.floor(tz / CHUNK_SIZE);
      const tk = `${tcx},${tcz}`;
      const tc = currentChunks[tk];
      if (!tc) return null;
      const tlx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const tlz = ((tz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const tidx = (tlx * CHUNK_SIZE * WORLD_HEIGHT) + (ty * CHUNK_SIZE) + tlz;
      return { wx: tx, wy: ty, wz: tz, k: tk, lx: tlx, ly: ty, lz: tlz, idx: tidx, block: tc[tidx] as BlockType };
    };

    let hit = probeVoxel(0.1);
    if (!hit || hit.block === BlockType.AIR || hit.block === BlockType.WATER || hit.block === BlockType.LAVA) {
      const shallowHit = probeVoxel(0.02);
      if (shallowHit && shallowHit.block !== BlockType.AIR && shallowHit.block !== BlockType.WATER && shallowHit.block !== BlockType.LAVA) {
        hit = shallowHit;
      }
    }
    if (!hit || hit.block === BlockType.AIR || hit.block === BlockType.BEDROCK || hit.block === BlockType.WATER || hit.block === BlockType.LAVA) {
      return {
        ok: false,
        action: 'break_blocked',
        message: hit?.block === BlockType.BEDROCK ? 'Cannot break Bedrock' : 'No breakable block at target',
      };
    }

    const { wx, wy, wz, k, lx, ly, lz, idx, block: brokenBlock } = hit;

    if (breakNormMode === 'adventure' && !canAdventureInteractOrBreak(brokenBlock, currentBlockRef.current, 'break')) {
      triggerInGameMessageRef.current('🛡️ En modo Aventura necesitas la herramienta correcta o un bloque frágil.');
      return { ok: false, action: 'break_blocked', message: 'Adventure mode prevents breaking this block with current tool' };
    }

    // Break block
    const mutatedChunks: Record<string, Uint8Array> = {};
    const newData = new Uint8Array(currentChunks[k]);
    newData[idx] = BlockType.AIR;
    mutatedChunks[k] = newData;

    if (brokenBlock === BlockType.DOOR) {
      const doorKeysToClear = [`${wx},${wy},${wz}`];
      if (ly > 0) {
        const idxBelow = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((ly - 1) * CHUNK_SIZE) + lz;
        if (newData[idxBelow] === BlockType.DOOR) {
          newData[idxBelow] = BlockType.AIR;
          doorKeysToClear.push(`${wx},${wy - 1},${wz}`);
          if (editsRef.current) editsRef.current[`${wx},${wy - 1},${wz}`] = BlockType.AIR;
          if (onBlockEditRef.current) (onBlockEditRef.current as any)(wx, wy - 1, wz, BlockType.AIR, BlockType.DOOR);
        }
      }
      if (ly < WORLD_HEIGHT - 1) {
        const idxAbove = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((ly + 1) * CHUNK_SIZE) + lz;
        if (newData[idxAbove] === BlockType.DOOR) {
          newData[idxAbove] = BlockType.AIR;
          doorKeysToClear.push(`${wx},${wy + 1},${wz}`);
          if (editsRef.current) editsRef.current[`${wx},${wy + 1},${wz}`] = BlockType.AIR;
          if (onBlockEditRef.current) (onBlockEditRef.current as any)(wx, wy + 1, wz, BlockType.AIR, BlockType.DOOR);
        }
      }
      setOpenDoors(prev => {
        let changed = false;
        const next = { ...prev };
        for (const dk of doorKeysToClear) {
          if (dk in next) {
            delete next[dk];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    } else if (brokenBlock === BlockType.BED || brokenBlock === BlockType.BED_HEAD) {
      const brokenBedKey = `${wx},${wy},${wz}`;
      const claimingVillager = globalBedClaims.get(brokenBedKey);
      if (claimingVillager) {
        globalVillagerWakeCallbacks.get(claimingVillager)?.();
      }
      const partnerTarget = brokenBlock === BlockType.BED ? BlockType.BED_HEAD : BlockType.BED;
      const bedDirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let d = 0; d < bedDirs.length; d++) {
        const px = wx + bedDirs[d][0];
        const pz = wz + bedDirs[d][1];
        const pcx = Math.floor(px / CHUNK_SIZE);
        const pcz = Math.floor(pz / CHUNK_SIZE);
        const pk = `${pcx},${pcz}`;
        const pChunk = mutatedChunks[pk] || currentChunks[pk];
        if (!pChunk) continue;
        const plx = ((px % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const plz = ((pz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const pidx = (plx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + plz;
        if (pChunk[pidx] === partnerTarget) {
          if (!mutatedChunks[pk]) mutatedChunks[pk] = new Uint8Array(pChunk);
          mutatedChunks[pk][pidx] = BlockType.AIR;
          const pCoordKey = `${px},${wy},${pz}`;
          const pClaim = globalBedClaims.get(pCoordKey);
          if (pClaim) globalVillagerWakeCallbacks.get(pClaim)?.();
          if (editsRef.current) editsRef.current[pCoordKey] = BlockType.AIR;
          if (onBlockEditRef.current) (onBlockEditRef.current as any)(px, wy, pz, BlockType.AIR, undefined);
          break;
        }
      }
    }

    // Commit chunksRef & savedChunksRef synchronously before triggering React state or callbacks
    for (const mk in mutatedChunks) {
      chunksRef.current[mk] = mutatedChunks[mk];
      savedChunksRef.current[mk] = mutatedChunks[mk];
    }
    setChunks(prev => ({ ...prev, ...mutatedChunks }));
    enqueueFluidNeighbors(wx, wy, wz, mutatedChunks);

    if (editsRef.current) {
      editsRef.current[`${wx},${wy},${wz}`] = BlockType.AIR;
    }
    const brokenCoordKey = `${wx},${wy},${wz}`;
    if (blockColorsRef.current[brokenCoordKey]) {
      delete blockColorsRef.current[brokenCoordKey];
      const bck = `${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`;
      setChunkColorMaps((prev) => {
        const existing = prev[bck];
        if (!existing || !existing[brokenCoordKey]) return prev;
        const copy = { ...existing };
        delete copy[brokenCoordKey];
        const next = { ...prev };
        if (Object.keys(copy).length === 0) delete next[bck];
        else next[bck] = copy;
        return next;
      });
    }
    const isInventoryMode = isInventoryDropMode(gameModeRef.current);
    const shouldSpawnPhysicalDrop = Boolean(opts?.spawnPhysicalDrop && isInventoryMode);
    if (onBlockEditRef.current) {
      const dropType = brokenBlock === BlockType.BED_HEAD ? BlockType.BED : brokenBlock;
      (onBlockEditRef.current as any)(wx, wy, wz, BlockType.AIR, dropType, false, shouldSpawnPhysicalDrop);
    }

    const extraAddonBrokenBlocks: Array<{ x: number; y: number; z: number; block: BlockType }> = [];
    const activeAddons = addonEffectsRef.current;
    const extraBreakTargets: Array<[number, number, number]> = [];
    if (activeAddons?.veinMiner && isOreBlockForVeinMiner(brokenBlock)) {
      const visited = new Set<string>([`${wx},${wy},${wz}`]);
      const queue: Array<[number, number, number]> = [[wx, wy, wz]];
      const dirs: Array<[number, number, number]> = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
      while (queue.length > 0 && extraBreakTargets.length < 6) {
        const [qx, qy, qz] = queue.shift()!;
        for (const [dx, dy, dz] of dirs) {
          const nx = qx + dx, ny = qy + dy, nz = qz + dz;
          const nkKey = `${nx},${ny},${nz}`;
          if (ny <= 0 || ny >= WORLD_HEIGHT || visited.has(nkKey)) continue;
          visited.add(nkKey);
          const ncx = Math.floor(nx / CHUNK_SIZE), ncz = Math.floor(nz / CHUNK_SIZE);
          const ncKey = `${ncx},${ncz}`;
          const nChunk = mutatedChunks[ncKey] || chunksRef.current[ncKey];
          if (!nChunk) continue;
          const nlx = ((nx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const nlz = ((nz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const nIdx = (nlx * CHUNK_SIZE * WORLD_HEIGHT) + (ny * CHUNK_SIZE) + nlz;
          if (nChunk[nIdx] === brokenBlock) {
            extraBreakTargets.push([nx, ny, nz]);
            queue.push([nx, ny, nz]);
            if (extraBreakTargets.length >= 6) break;
          }
        }
      }
    } else if (activeAddons?.treecapitator && isLogBlockForTimber(brokenBlock)) {
      for (let dy = 1; dy <= 8; dy++) {
        const ny = wy + dy;
        if (ny >= WORLD_HEIGHT) break;
        const nIdx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (ny * CHUNK_SIZE) + lz;
        const cBuf = mutatedChunks[k] || chunksRef.current[k];
        if (cBuf && cBuf[nIdx] === brokenBlock) {
          extraBreakTargets.push([wx, ny, wz]);
        } else {
          break;
        }
      }
    } else if (activeAddons?.titanHammer3x1 && (brokenBlock === BlockType.STONE || brokenBlock === BlockType.DIRT || brokenBlock === BlockType.GRASS || brokenBlock === BlockType.SAND || brokenBlock === BlockType.COBBLESTONE)) {
      const hammerDirs: Array<[number, number, number]> = [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]];
      for (const [dx, dy, dz] of hammerDirs) {
        const nx = wx + dx, ny = wy + dy, nz = wz + dz;
        const ncx = Math.floor(nx / CHUNK_SIZE), ncz = Math.floor(nz / CHUNK_SIZE);
        const ncKey = `${ncx},${ncz}`;
        const nChunk = mutatedChunks[ncKey] || chunksRef.current[ncKey];
        if (!nChunk) continue;
        const nlx = ((nx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const nlz = ((nz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const nIdx = (nlx * CHUNK_SIZE * WORLD_HEIGHT) + (ny * CHUNK_SIZE) + nlz;
        if (nChunk[nIdx] === brokenBlock) {
          extraBreakTargets.push([nx, ny, nz]);
        }
      }
    }
    if (extraBreakTargets.length > 0) {
      const chainChunks: Record<string, Uint8Array> = {};
      for (const [ex, ey, ez] of extraBreakTargets) {
        const ecx = Math.floor(ex / CHUNK_SIZE), ecz = Math.floor(ez / CHUNK_SIZE);
        const eck = `${ecx},${ecz}`;
        if (!chainChunks[eck]) {
          const baseBuf = chunksRef.current[eck];
          if (!baseBuf) continue;
          chainChunks[eck] = new Uint8Array(baseBuf);
        }
        const elx = ((ex % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const elz = ((ez % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const eIdx = (elx * CHUNK_SIZE * WORLD_HEIGHT) + (ey * CHUNK_SIZE) + elz;
        const eBlock = chainChunks[eck][eIdx] as BlockType;
        if (eBlock !== BlockType.AIR && eBlock !== BlockType.BEDROCK) {
          chainChunks[eck][eIdx] = BlockType.AIR;
          extraAddonBrokenBlocks.push({ x: ex, y: ey, z: ez, block: eBlock });
          if (editsRef.current) editsRef.current[`${ex},${ey},${ez}`] = BlockType.AIR;
          if (onBlockEditRef.current) {
            (onBlockEditRef.current as any)(ex, ey, ez, BlockType.AIR, eBlock, false, shouldSpawnPhysicalDrop);
          }
        }
      }
      if (extraAddonBrokenBlocks.length > 0) {
        for (const ck in chainChunks) {
          chunksRef.current[ck] = chainChunks[ck];
          savedChunksRef.current[ck] = chainChunks[ck];
        }
        setChunks((prev) => ({ ...prev, ...chainChunks }));
      }
    }

    if (shouldSpawnPhysicalDrop) {
      const heldTool = currentBlockRef.current;
      const toolEnchs = toolEnchantmentsRef.current?.[heldTool] || [];
      const dropTarget = brokenBlock === BlockType.BED_HEAD ? BlockType.BED : brokenBlock;
      const canHarvest = canToolHarvestBlockDrops(dropTarget, heldTool);
      const resolvedDrops = canHarvest ? getEnchantedBlockDrops(dropTarget, toolEnchs) : [];
      if (!canHarvest) {
        triggerInGameMessageRef.current('⛏️ Necesitas un pico de mayor nivel para obtener este mineral.');
      }
      const fortuneBoost = activeAddons?.fortuneOreMultiplier && isOreBlockForVeinMiner(dropTarget) ? activeAddons.fortuneOreMultiplier : 1;
      const customDropMult = activeCustomModeRules?.dropMultiplier ? Math.max(1, Math.round(activeCustomModeRules.dropMultiplier)) : 1;
      const totalMult = Math.max(1, fortuneBoost * customDropMult);
      if (resolvedDrops.length > 0) {
        spawnWorldDrops(
          resolvedDrops.map((d) => ({ type: d.type, count: d.count * totalMult })),
          { x: wx, y: wy, z: wz }
        );
      }
      for (const ex of extraAddonBrokenBlocks) {
        if (!canToolHarvestBlockDrops(ex.block, heldTool)) continue;
        const extraDrops = getEnchantedBlockDrops(ex.block, toolEnchs);
        if (extraDrops.length > 0) {
          spawnWorldDrops(
            extraDrops.map((d) => ({ type: d.type, count: d.count * totalMult })),
            { x: ex.x, y: ex.y, z: ex.z }
          );
        }
      }
    }

    if (brokenBlock === BlockType.JUKEBOX) {
      const jbKey = `${wx},${wy},${wz}`;
      const activeDisc = playingJukeboxesRef.current[jbKey];
      if (activeDisc) {
        stopJukeboxMusic(jbKey);
        setPlayingJukeboxes(prev => {
          const copy = { ...prev };
          delete copy[jbKey];
          return copy;
        });
        if (isInventoryMode) {
          if (onUpdateSurvivalInventoryRef.current) {
            onUpdateSurvivalInventoryRef.current(prev => ({
              ...prev,
              [activeDisc]: (prev[activeDisc] || 0) + 1
            }));
          }
        }
        triggerInGameMessageRef.current(`💿 Tocadiscos destruido. Recuperado: ${BLOCK_NAMES[activeDisc]}`);
      }
    }
    
    playBreakSound(brokenBlock, { x: wx, y: wy, z: wz });

    // Spawn block breaking particles (bounded & disabled if reduceVisualEffects/particles off)
    if ((perfConfig?.particlesEnabled ?? true) && !perfConfig?.reduceVisualEffects) {
      const color = BLOCK_COLORS[brokenBlock as BlockType] || '#888888';
      const newParticles = [];
      const baseId = Date.now() + Math.random();
      const count = 6;
      for (let i = 0; i < count; i++) {
        newParticles.push({
          id: baseId + i,
          x: wx + (Math.random() - 0.5) * 0.4,
          y: wy + (Math.random() - 0.5) * 0.4,
          z: wz + (Math.random() - 0.5) * 0.4,
          vx: (Math.random() - 0.5) * 2.5,
          vy: Math.random() * 2 + 1.5,
          vz: (Math.random() - 0.5) * 2.5,
          color,
          size: 0.12 + Math.random() * 0.12,
          life: 1.0
        });
      }
      if (particlesRef.current.length < 110) {
        particlesRef.current.push(...newParticles);
      }
    } else if (perfConfig?.particlesEnabled !== false && particlesRef.current.length < 40) {
      const color = BLOCK_COLORS[brokenBlock as BlockType] || '#888888';
      particlesRef.current.push({
        id: Date.now() + Math.random(),
        x: wx,
        y: wy,
        z: wz,
        vx: (Math.random() - 0.5) * 1.4,
        vy: 1.8,
        vz: (Math.random() - 0.5) * 1.4,
        color,
        size: 0.14,
        life: 0.7,
      });
    }
    return {
      ok: true,
      action: 'break_block',
      message: `Broke ${BLOCK_NAMES[brokenBlock] || 'block'}`,
      brokenBlock: { id: brokenBlock, name: BLOCK_NAMES[brokenBlock] || String(brokenBlock) },
      position: { x: wx, y: wy, z: wz },
    };
  }, [enqueueFluidNeighbors, spawnWorldDrops, perfConfig?.particlesEnabled, perfConfig?.reduceVisualEffects]);

  const performMeleeAttack = useCallback((): McpActionResult => {
    if (isSleepingRef.current) {
      return { ok: false, action: 'blocked', message: 'Cannot attack while sleeping' };
    }
    if (gameModeRef.current === 'spectator' || gameModeRef.current === 'espectador') {
      return { ok: false, action: 'blocked', message: 'Cannot attack in spectator mode' };
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = nowMs - lastMeleeAttackMsRef.current;
    if (elapsed < 200) {
      return {
        ok: false,
        action: 'cooldown',
        cooldownRemainingMs: Math.ceil(200 - elapsed),
        message: 'Attack on cooldown',
      };
    }
    lastMeleeAttackMsRef.current = nowMs;
    localSwingSeqRef.current += 1;

    resumeAudio();
    playAttackSwingSound();

    const currPos = playerPosRef.current;
    if (!currPos) {
      return { ok: false, action: 'unavailable', message: 'Player position not initialized' };
    }

    // 1. Search for aimed entity within reach cone (4.5 blocks) before block
    const aimedBlockDist = aimedVoxelRef.current
      ? Math.hypot(
          aimedVoxelRef.current.point.x - currPos.x,
          aimedVoxelRef.current.point.y - (currPos.y + 1.55),
          aimedVoxelRef.current.point.z - currPos.z
        )
      : 99;
    const poseNow = playerPoseRef?.current || { yaw: 0, pitch: 0 };
    const lookX = -Math.sin(poseNow.yaw) * Math.cos(poseNow.pitch);
    const lookY = Math.sin(poseNow.pitch);
    const lookZ = -Math.cos(poseNow.yaw) * Math.cos(poseNow.pitch);

    if (entitiesRef && entitiesRef.current) {
      let hitEntId: string | null = null;
      let hitEntType: EntityType | null = null;
      let minEntDist = Math.min(4.5, aimedBlockDist + 0.35);
      let bestAlign = 0.68;

      const entChunks = Object.values(entitiesRef.current);
      for (const entList of entChunks) {
        if (!Array.isArray(entList)) continue;
        for (const ent of entList) {
          if (!ent || !ent.pos || ent.type === EntityType.ARROW) continue;
          if (ent.type === EntityType.VILLAGER && interactionModeRef.current === 'place') continue;
          const hb = getEntityHitbox(ent.type);
          const entCY = ent.pos.y + hb.centerY;
          const dx = ent.pos.x - currPos.x;
          const dy = entCY - (currPos.y + 1.55);
          const dz = ent.pos.z - currPos.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 0.1 || dist >= minEntDist) continue;
          const dot = (dx * lookX + dy * lookY + dz * lookZ) / dist;
          const requiredAlign = ent.type === EntityType.VILLAGER ? 0.88 : bestAlign;
          if (dot >= requiredAlign) {
            minEntDist = dist;
            bestAlign = dot;
            hitEntId = ent.id;
            hitEntType = ent.type;
          }
        }
      }

      if (hitEntId && globalEntityHitHandlers.has(hitEntId)) {
        const hitFn = globalEntityHitHandlers.get(hitEntId);
        if (hitFn) {
          hitFn();
          triggerInGameMessageRef.current("¡Ataque asestado!");
          return {
            ok: true,
            action: 'attack_entity',
            entityId: hitEntId,
            entityType: hitEntType,
            distance: Number(minEntDist.toFixed(2)),
            message: `Attacked ${hitEntType || 'entity'} at ${minEntDist.toFixed(2)} blocks`,
          };
        }
      }
    }

    // 2. If no entity nearby, hit aimed crosshair block (or pointer fallback)
    if (aimedVoxelRef.current) {
      return executeBreak(aimedVoxelRef.current.point, aimedVoxelRef.current.normal);
    } else if (pointerGestureRef.current?.point && pointerGestureRef.current?.normal) {
      return executeBreak(pointerGestureRef.current.point, pointerGestureRef.current.normal);
    }

    return { ok: true, action: 'swing_air', message: 'Swung in air (no entity or block in reach)' };
  }, [executeBreak]);

  const lastAttackTriggerRef = useRef(attackTrigger || 0);
  useEffect(() => {
    if (attackTrigger && attackTrigger > (lastAttackTriggerRef.current || 0)) {
      lastAttackTriggerRef.current = attackTrigger;
      performMeleeAttack();
    }
  }, [attackTrigger, performMeleeAttack]);

  const applyRealmShapeOrPaint = useCallback((
    mode: 'sphere' | 'erase_sphere' | 'platform' | 'paint',
    centerX: number,
    centerY: number,
    centerZ: number
  ) => {
    const cfg = realmEditorConfigRef.current;
    if (!cfg) return;

    const currentChunks = chunksRef.current;
    const mutatedChunks: Record<string, Uint8Array> = {};
    const dirtyColorChunks = new Set<string>();
    const blockChanges: Record<string, number> = {};
    const colorChanges: Record<string, string | null> = {};
    const undoBlocks: Record<string, number> = {};
    const undoColors: Record<string, string | null> = {};

    const ensureEditableChunk = (cx: number, cz: number): Uint8Array | null => {
      const k = `${cx},${cz}`;
      if (mutatedChunks[k]) return mutatedChunks[k];
      let base = currentChunks[k] || savedChunksRef.current[k];
      if (!base) {
        base = generateChunk(cx, cz);
        savedChunksRef.current[k] = base;
      }
      if (!base) return null;
      mutatedChunks[k] = new Uint8Array(base);
      return mutatedChunks[k];
    };

    const getChunkForRead = (cx: number, cz: number): Uint8Array | null => {
      const k = `${cx},${cz}`;
      if (mutatedChunks[k]) return mutatedChunks[k];
      if (currentChunks[k]) return currentChunks[k];
      if (savedChunksRef.current[k]) return savedChunksRef.current[k];
      const gen = generateChunk(cx, cz);
      savedChunksRef.current[k] = gen;
      return gen;
    };

    const recordUndoSnapshot = (coordKey: string, prevBlock: number, prevColor: string | null) => {
      if (!(coordKey in undoBlocks)) {
        undoBlocks[coordKey] = prevBlock;
      }
      if (!(coordKey in undoColors)) {
        undoColors[coordKey] = prevColor;
      }
    };

    if (mode === 'paint') {
      const pr = Math.max(1, Math.min(8, Math.round(cfg.paintRadius || 1)));
      const radiusSpan = pr === 1 ? 0 : pr - 1;
      let paintedCount = 0;

      for (let dx = -radiusSpan; dx <= radiusSpan; dx++) {
        for (let dy = -radiusSpan; dy <= radiusSpan; dy++) {
          for (let dz = -radiusSpan; dz <= radiusSpan; dz++) {
            if (radiusSpan > 0 && dx * dx + dy * dy + dz * dz > radiusSpan * radiusSpan + 0.5) continue;
            const wx = centerX + dx;
            const wy = centerY + dy;
            const wz = centerZ + dz;
            if (wy < 0 || wy >= WORLD_HEIGHT) continue;

            const cx = Math.floor(wx / CHUNK_SIZE);
            const cz = Math.floor(wz / CHUNK_SIZE);
            const k = `${cx},${cz}`;
            const ch = getChunkForRead(cx, cz);
            if (!ch) continue;

            const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
            const blk = ch[idx] as BlockType;
            if (blk === BlockType.AIR || !isColorableCubeBlock(blk)) continue;

            const coordKey = `${wx},${wy},${wz}`;
            const oldColor = blockColorsRef.current[coordKey] ?? null;

            if (cfg.eraseColorMode) {
              if (!oldColor) continue;
              recordUndoSnapshot(coordKey, blk, oldColor);
              delete blockColorsRef.current[coordKey];
              colorChanges[coordKey] = null;
            } else {
              const targetHex = cfg.selectedColor || '#ff2a6d';
              if (oldColor === targetHex) continue;
              recordUndoSnapshot(coordKey, blk, oldColor);
              blockColorsRef.current[coordKey] = targetHex;
              colorChanges[coordKey] = targetHex;
            }
            dirtyColorChunks.add(k);
            paintedCount++;
          }
        }
      }

      if (paintedCount === 0) {
        triggerInGameMessageRef.current(
          cfg.eraseColorMode ? "🧹 Ese bloque ya tiene su color original." : "🎨 Apunta a un bloque sólido para pintarlo."
        );
        return;
      }

      setChunkColorMaps((prevMaps) => {
        const nextMaps: Record<string, Record<string, string>> = { ...prevMaps };
        for (const ck of dirtyColorChunks) {
          const updatedChunkMap: Record<string, string> = {};
          const [ccx, ccz] = ck.split(',').map(Number);
          const minX = ccx * CHUNK_SIZE;
          const maxX = minX + CHUNK_SIZE - 1;
          const minZ = ccz * CHUNK_SIZE;
          const maxZ = minZ + CHUNK_SIZE - 1;
          for (const coordKey in blockColorsRef.current) {
            const c1 = coordKey.indexOf(',');
            const c2 = coordKey.indexOf(',', c1 + 1);
            const wx = parseInt(coordKey.slice(0, c1), 10);
            const wz = parseInt(coordKey.slice(c2 + 1), 10);
            if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
              updatedChunkMap[coordKey] = blockColorsRef.current[coordKey];
            }
          }
          if (Object.keys(updatedChunkMap).length === 0) {
            delete nextMaps[ck];
          } else {
            nextMaps[ck] = updatedChunkMap;
          }
        }
        return nextMaps;
      });

      const summaryLabel = cfg.eraseColorMode
        ? `Color restaurado (${paintedCount} blq)`
        : `Pintar ${paintedCount} blq`;
      realmUndoStackRef.current.push({ blocks: undoBlocks, colors: undoColors, label: summaryLabel });
      if (realmUndoStackRef.current.length > 10) realmUndoStackRef.current.shift();
      if (onRealmUndoChangeRef.current) onRealmUndoChangeRef.current(true);

      playPlaceSound(BlockType.WOOL);
      triggerInGameMessageRef.current(
        cfg.eraseColorMode
          ? `🧹 Color original restaurado en ${paintedCount} bloque(s)`
          : `🎨 ${paintedCount} bloque(s) pintado(s) con ${cfg.selectedColor}`
      );
      if (onBatchWorldEditRef.current) {
        onBatchWorldEditRef.current({ blockChanges, colorChanges, summaryLabel });
      }
      return;
    }

    const r = Math.max(1, Math.min(25, Math.round(cfg.radius || 5)));
    const fill = Math.max(0, Math.min(100, Math.round(cfg.fillPercent ?? 100)));
    const innerCutoff = r === 1 ? 0.5 : (r - 1.05);
    const maxDistCutoff = r + 0.35;

    let placeType = currentBlockRef.current;
    if (placeType === BlockType.BUCKET_WATER) placeType = BlockType.WATER;
    else if (placeType === BlockType.BUCKET_LAVA) placeType = BlockType.LAVA;
    else if (placeType === BlockType.FLINT_AND_STEEL) placeType = BlockType.FIRE;
    else if (isToolBlock(placeType) || placeType === BlockType.BUCKET_EMPTY || placeType === BlockType.AIR || placeType === BlockType.DOOR || placeType === BlockType.BED || placeType === BlockType.BED_HEAD) {
      placeType = BlockType.CONCRETE;
    }

    const currPos = playerPosRef.current;
    const pMinX = currPos.x - 0.3, pMaxX = currPos.x + 0.3;
    const pMinY = currPos.y - 1.5, pMaxY = currPos.y + 0.25;
    const pMinZ = currPos.z - 0.3, pMaxZ = currPos.z + 0.3;

    const minYOffset = mode === 'platform' ? 0 : -r;
    const maxYOffset = mode === 'platform' ? 0 : r;
    let changedCount = 0;

    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dy = minYOffset; dy <= maxYOffset; dy++) {
          const dist = mode === 'platform'
            ? Math.sqrt(dx * dx + dz * dz)
            : Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > maxDistCutoff) continue;

          const isShell = dist > innerCutoff;
          if (fill === 0 && !isShell) continue;
          if (fill > 0 && fill < 100 && !isShell && Math.random() * 100 >= fill) continue;

          const wx = centerX + dx;
          const wy = centerY + dy;
          const wz = centerZ + dz;
          if (wy < 1 || wy >= WORLD_HEIGHT) continue;

          if (mode !== 'erase_sphere') {
            const overlapsPlayer =
              wx + 0.5 > pMinX && wx - 0.5 < pMaxX &&
              wy + 0.5 > pMinY && wy - 0.5 < pMaxY &&
              wz + 0.5 > pMinZ && wz - 0.5 < pMaxZ;
            if (overlapsPlayer) continue;
          }

          const cx = Math.floor(wx / CHUNK_SIZE);
          const cz = Math.floor(wz / CHUNK_SIZE);
          const k = `${cx},${cz}`;
          const ch = getChunkForRead(cx, cz);
          if (!ch) continue;

          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
          const existing = ch[idx] as BlockType;
          if (existing === BlockType.BEDROCK) continue;

          const coordKey = `${wx},${wy},${wz}`;
          const existingColor = blockColorsRef.current[coordKey] ?? null;

          if (mode === 'erase_sphere') {
            if (existing === BlockType.AIR) continue;
            const editCh = ensureEditableChunk(cx, cz);
            if (!editCh) continue;
            recordUndoSnapshot(coordKey, existing, existingColor);
            editCh[idx] = BlockType.AIR;
            blockChanges[coordKey] = BlockType.AIR;
            if (editsRef.current) editsRef.current[coordKey] = BlockType.AIR;
            if (existingColor) {
              delete blockColorsRef.current[coordKey];
              colorChanges[coordKey] = null;
              dirtyColorChunks.add(k);
            }
            changedCount++;
          } else {
            if (!cfg.replaceExisting && existing !== BlockType.AIR && existing !== BlockType.WATER && existing !== BlockType.LAVA) {
              continue;
            }
            const wantColor = (cfg.applyColorToShapes && !cfg.eraseColorMode && isColorableCubeBlock(placeType))
              ? (cfg.selectedColor || '#ff2a6d')
              : null;
            if (existing === placeType && existingColor === wantColor) continue;

            const editCh = ensureEditableChunk(cx, cz);
            if (!editCh) continue;
            recordUndoSnapshot(coordKey, existing, existingColor);
            editCh[idx] = placeType;
            blockChanges[coordKey] = placeType;
            if (editsRef.current) editsRef.current[coordKey] = placeType;

            if (wantColor) {
              blockColorsRef.current[coordKey] = wantColor;
              colorChanges[coordKey] = wantColor;
              dirtyColorChunks.add(k);
            } else if (existingColor) {
              delete blockColorsRef.current[coordKey];
              colorChanges[coordKey] = null;
              dirtyColorChunks.add(k);
            }
            changedCount++;
          }
        }
      }
    }

    if (changedCount === 0) {
      triggerInGameMessageRef.current("ℹ️ Ningún bloque fue modificado en esa área.");
      return;
    }

    for (const mk in mutatedChunks) {
      chunksRef.current[mk] = mutatedChunks[mk];
      savedChunksRef.current[mk] = mutatedChunks[mk];
    }
    setChunks((prev) => ({ ...prev, ...mutatedChunks }));

    if (dirtyColorChunks.size > 0) {
      setChunkColorMaps((prevMaps) => {
        const nextMaps: Record<string, Record<string, string>> = { ...prevMaps };
        for (const ck of dirtyColorChunks) {
          const updatedChunkMap: Record<string, string> = {};
          const [ccx, ccz] = ck.split(',').map(Number);
          const minX = ccx * CHUNK_SIZE;
          const maxX = minX + CHUNK_SIZE - 1;
          const minZ = ccz * CHUNK_SIZE;
          const maxZ = minZ + CHUNK_SIZE - 1;
          for (const coordKey in blockColorsRef.current) {
            const c1 = coordKey.indexOf(',');
            const c2 = coordKey.indexOf(',', c1 + 1);
            const wx = parseInt(coordKey.slice(0, c1), 10);
            const wz = parseInt(coordKey.slice(c2 + 1), 10);
            if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
              updatedChunkMap[coordKey] = blockColorsRef.current[coordKey];
            }
          }
          if (Object.keys(updatedChunkMap).length === 0) {
            delete nextMaps[ck];
          } else {
            nextMaps[ck] = updatedChunkMap;
          }
        }
        return nextMaps;
      });
    }

    const shapeName = mode === 'erase_sphere' ? 'Vaciar Esfera' : mode === 'platform' ? 'Plataforma' : 'Esfera';
    const summaryLabel = `${shapeName} r=${r} (${fill}% · ${changedCount} blq)`;
    realmUndoStackRef.current.push({ blocks: undoBlocks, colors: undoColors, label: summaryLabel });
    if (realmUndoStackRef.current.length > 10) realmUndoStackRef.current.shift();
    if (onRealmUndoChangeRef.current) onRealmUndoChangeRef.current(true);

    if (mode === 'erase_sphere') {
      playBreakSound(BlockType.STONE);
    } else {
      playPlaceSound(placeType);
    }
    triggerInGameMessageRef.current(
      mode === 'erase_sphere'
        ? `🕳️ Esfera vaciada (r=${r}, ${fill}%): ${changedCount} bloques`
        : mode === 'platform'
          ? `🟦 Plataforma creada (r=${r}, ${fill}%): ${changedCount} bloques`
          : `🔵 Esfera colocada (r=${r}, ${fill}% relleno): ${changedCount} bloques`
    );

    if (onBatchWorldEditRef.current) {
      onBatchWorldEditRef.current({ blockChanges, colorChanges, summaryLabel });
    }
  }, [generateChunk]);

  const undoLastRealmEdit = useCallback(() => {
    const entry = realmUndoStackRef.current.pop();
    if (!entry) {
      if (onRealmUndoChangeRef.current) onRealmUndoChangeRef.current(false);
      triggerInGameMessageRef.current("↩️ No hay acciones recientes para deshacer.");
      return;
    }

    const mutatedChunks: Record<string, Uint8Array> = {};
    const dirtyColorChunks = new Set<string>();
    const currentChunks = chunksRef.current;

    for (const coordKey in entry.blocks) {
      const c1 = coordKey.indexOf(',');
      const c2 = coordKey.indexOf(',', c1 + 1);
      const wx = parseInt(coordKey.slice(0, c1), 10);
      const wy = parseInt(coordKey.slice(c1 + 1, c2), 10);
      const wz = parseInt(coordKey.slice(c2 + 1), 10);
      const cx = Math.floor(wx / CHUNK_SIZE);
      const cz = Math.floor(wz / CHUNK_SIZE);
      const k = `${cx},${cz}`;

      let editCh = mutatedChunks[k];
      if (!editCh) {
        const base = currentChunks[k] || savedChunksRef.current[k] || generateChunk(cx, cz);
        mutatedChunks[k] = new Uint8Array(base);
        editCh = mutatedChunks[k];
      }
      const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
      const prevBlk = entry.blocks[coordKey];
      editCh[idx] = prevBlk;
      if (editsRef.current) editsRef.current[coordKey] = prevBlk;
    }

    for (const coordKey in entry.colors) {
      const c1 = coordKey.indexOf(',');
      const c2 = coordKey.indexOf(',', c1 + 1);
      const wx = parseInt(coordKey.slice(0, c1), 10);
      const wz = parseInt(coordKey.slice(c2 + 1), 10);
      const ck = `${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`;
      const prevColor = entry.colors[coordKey];
      if (prevColor) {
        blockColorsRef.current[coordKey] = prevColor;
      } else {
        delete blockColorsRef.current[coordKey];
      }
      dirtyColorChunks.add(ck);
    }

    if (Object.keys(mutatedChunks).length > 0) {
      for (const mk in mutatedChunks) {
        chunksRef.current[mk] = mutatedChunks[mk];
        savedChunksRef.current[mk] = mutatedChunks[mk];
      }
      setChunks((prev) => ({ ...prev, ...mutatedChunks }));
    }

    if (dirtyColorChunks.size > 0) {
      setChunkColorMaps((prevMaps) => {
        const nextMaps: Record<string, Record<string, string>> = { ...prevMaps };
        for (const ck of dirtyColorChunks) {
          const updatedChunkMap: Record<string, string> = {};
          const [ccx, ccz] = ck.split(',').map(Number);
          const minX = ccx * CHUNK_SIZE;
          const maxX = minX + CHUNK_SIZE - 1;
          const minZ = ccz * CHUNK_SIZE;
          const maxZ = minZ + CHUNK_SIZE - 1;
          for (const coordKey in blockColorsRef.current) {
            const c1 = coordKey.indexOf(',');
            const c2 = coordKey.indexOf(',', c1 + 1);
            const wx = parseInt(coordKey.slice(0, c1), 10);
            const wz = parseInt(coordKey.slice(c2 + 1), 10);
            if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
              updatedChunkMap[coordKey] = blockColorsRef.current[coordKey];
            }
          }
          if (Object.keys(updatedChunkMap).length === 0) {
            delete nextMaps[ck];
          } else {
            nextMaps[ck] = updatedChunkMap;
          }
        }
        return nextMaps;
      });
    }

    if (onRealmUndoChangeRef.current) {
      onRealmUndoChangeRef.current(realmUndoStackRef.current.length > 0);
    }
    triggerInGameMessageRef.current(`↩️ Deshecho: ${entry.label}`);
    if (onBatchWorldEditRef.current) {
      onBatchWorldEditRef.current({
        blockChanges: entry.blocks,
        colorChanges: entry.colors,
        summaryLabel: `Undo ${entry.label}`,
      });
    }
  }, [generateChunk]);

  const lastRealmActionSeqRef = useRef(0);
  useEffect(() => {
    if (!realmActionRequest || realmActionRequest.seq <= lastRealmActionSeqRef.current) return;
    lastRealmActionSeqRef.current = realmActionRequest.seq;

    if (realmActionRequest.action === 'undo') {
      undoLastRealmEdit();
      return;
    }

    const cfg = realmEditorConfigRef.current;
    if (!cfg || !cfg.enabled) return;

    if (realmActionRequest.action === 'paint_aimed') {
      const target = aimedVoxelRef.current;
      if (target) {
        applyRealmShapeOrPaint('paint', target.hitX, target.hitY, target.hitZ);
      } else {
        triggerInGameMessageRef.current("🎨 Apunta con la cruz a un bloque para pintarlo.");
      }
      return;
    }

    if (realmActionRequest.action === 'place_front') {
      const r = Math.max(1, Math.min(25, Math.round(cfg.radius || 5)));
      const yawNow = playerPoseRef?.current?.yaw ?? 0;
      const fwdX = -Math.sin(yawNow);
      const fwdZ = -Math.cos(yawNow);
      const currPos = playerPosRef.current;
      const distAhead = r + 2.5;
      const cx = Math.round(currPos.x + fwdX * distAhead);
      const cz = Math.round(currPos.z + fwdZ * distAhead);
      const activeMode = cfg.tool === 'erase_sphere' || cfg.tool === 'platform' ? cfg.tool : 'sphere';
      const cy = activeMode === 'platform'
        ? Math.max(1, Math.min(WORLD_HEIGHT - 2, Math.round(currPos.y - 1)))
        : Math.max(2, Math.min(WORLD_HEIGHT - 2, Math.round(currPos.y + Math.min(6, r * 0.4))));
      applyRealmShapeOrPaint(activeMode, cx, cy, cz);
    }
  }, [realmActionRequest, applyRealmShapeOrPaint, undoLastRealmEdit]);

  const executePlace = useCallback((
    point: THREE.Vector3,
    normal: THREE.Vector3,
    options?: { allowInteractive?: boolean; allowPlacement?: boolean }
  ): McpActionResult => {
    const allowInteractive = options?.allowInteractive !== false;
    const allowPlacement = options?.allowPlacement !== false;

    if (isSleepingRef.current) {
      return { ok: false, action: 'blocked', message: 'Cannot place or interact while sleeping' };
    }
    const placeNormMode = normalizeGameMode(gameModeRef.current);
    if (placeNormMode === 'spectator') {
      return { ok: false, action: 'blocked', message: `Action not allowed in ${gameModeRef.current} mode` };
    }

    // Limit reach distance using stable playerPosRef (+ addons)
    const maxReach = 7.5 + (addonEffectsRef.current?.extraReachBlocks ?? 0);
    const currPos = playerPosRef.current;
    const playerVec = new THREE.Vector3(currPos.x, currPos.y, currPos.z);
    if (playerVec.distanceTo(point) > maxReach) {
      return { ok: false, action: 'out_of_reach', message: `Target is out of reach (>${maxReach} blocks)` };
    }

    const blockToPlace = currentBlockRef.current;
    const currentChunks = chunksRef.current;

    // --- INTERACTIVE BLOCKS FIRST (Door, Jukebox, Crafting Table, Furnace, Cartography Table, Chest, Bed) ---
    // Run BEFORE survival item quantity check so doors/tables/beds always open even on empty/0-count slots!
    const probeClick = (offset: number) => {
      const t = point.clone().sub(normal.clone().multiplyScalar(offset));
      const tx = Math.round(t.x);
      const ty = Math.round(t.y);
      const tz = Math.round(t.z);
      if (ty < 0 || ty >= WORLD_HEIGHT) return null;
      const tcx = Math.floor(tx / CHUNK_SIZE);
      const tcz = Math.floor(tz / CHUNK_SIZE);
      const tk = `${tcx},${tcz}`;
      const tc = currentChunks[tk];
      if (!tc) return null;
      const tlx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const tlz = ((tz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const tidx = (tlx * CHUNK_SIZE * WORLD_HEIGHT) + (ty * CHUNK_SIZE) + tlz;
      return { wx: tx, wy: ty, wz: tz, k: tk, lx: tlx, lz: tlz, idx: tidx, block: tc[tidx] as BlockType };
    };

    let clickHit = probeClick(0.1);
    if (!clickHit || clickHit.block === BlockType.AIR) {
      const shallowClick = probeClick(0.02);
      if (shallowClick && shallowClick.block !== BlockType.AIR) {
        clickHit = shallowClick;
      }
    }

    // --- REALM WORLD EDITOR TOOL OVERRIDE (Sphere / Erase Sphere / Platform / Paint Color) ---
    const realmCfg = realmEditorConfigRef.current;
    if (realmCfg?.enabled && realmCfg.tool !== 'none') {
      if (realmCfg.tool === 'paint' || realmCfg.tool === 'erase_sphere') {
        if (clickHit && clickHit.block !== BlockType.AIR) {
          applyRealmShapeOrPaint(realmCfg.tool, clickHit.wx, clickHit.wy, clickHit.wz);
        }
      } else {
        const placeTarget = point.clone().add(normal.clone().multiplyScalar(0.1));
        applyRealmShapeOrPaint(
          realmCfg.tool === 'platform' ? 'platform' : 'sphere',
          Math.round(placeTarget.x),
          Math.round(placeTarget.y),
          Math.round(placeTarget.z)
        );
      }
      return { ok: true, action: 'realm_editor_tool', tool: realmCfg.tool, message: `Applied realm editor tool: ${realmCfg.tool}` };
    }

    if (clickHit) {
      const { wx: clickWx, wy: clickWy, wz: clickWz, k: clickK, lx: clickLx, lz: clickLz, block: clickedBlock } = clickHit;

      if (!allowInteractive && isInteractiveBlock(clickedBlock)) {
        return {
          ok: false,
          action: 'target_is_interactive',
          message: `Target block (${BLOCK_NAMES[clickedBlock] || 'interactive'}) is interactive; use 'interact' or aim at a non-interactive face`,
        };
      }

      if (allowInteractive) {

      // --- WOODEN DOOR TOGGLING ---
      if (clickedBlock === BlockType.DOOR) {
        let doorBaseY = clickWy;
        if (clickWy > 0) {
          const idxBelow = (clickLx * CHUNK_SIZE * WORLD_HEIGHT) + ((clickWy - 1) * CHUNK_SIZE) + clickLz;
          if (currentChunks[clickK][idxBelow] === BlockType.DOOR) {
            doorBaseY = clickWy - 1;
          }
        }
        const doorKey = `${clickWx},${doorBaseY},${clickWz}`;
        const isCurrentlyOpen = !!openDoorsRef.current[doorKey];
        setOpenDoors(prev => ({
          ...prev,
          [doorKey]: !isCurrentlyOpen
        }));
        playPlaceSound(BlockType.DOOR);
        triggerInGameMessageRef.current(isCurrentlyOpen ? "🚪 Puerta cerrada" : "🚪 Puerta abierta");
        return {
          ok: true,
          action: 'interact_door',
          isOpen: !isCurrentlyOpen,
          position: { x: clickWx, y: doorBaseY, z: clickWz },
          message: isCurrentlyOpen ? 'Door closed' : 'Door opened',
        };
      }

      if (clickedBlock === BlockType.JUKEBOX) {
        const jbKey = `${clickWx},${clickWy},${clickWz}`;
        const activeDisc = playingJukeboxesRef.current[jbKey];

        if (activeDisc) {
          // --- EJECT ACTIVE DISC ---
          stopJukeboxMusic(jbKey);
          
          setPlayingJukeboxes(prev => {
            const copy = { ...prev };
            delete copy[jbKey];
            return copy;
          });

          if (gameModeRef.current === 'survival' || gameModeRef.current === 'supervivencia') {
            if (onUpdateSurvivalInventoryRef.current) {
              onUpdateSurvivalInventoryRef.current(prev => ({
                ...prev,
                [activeDisc]: (prev[activeDisc] || 0) + 1
              }));
            }
          }

          playPlaceSound(BlockType.WOOD);
          triggerInGameMessageRef.current(`💿 Disco expulsado: ${BLOCK_NAMES[activeDisc]}`);
          return {
            ok: true,
            action: 'interact_jukebox_eject',
            disc: { id: activeDisc, name: BLOCK_NAMES[activeDisc] || String(activeDisc) },
            position: { x: clickWx, y: clickWy, z: clickWz },
            message: `Ejected disc: ${BLOCK_NAMES[activeDisc] || activeDisc}`,
          };
        } else {
          // --- INSERT MUSIC DISC ---
          const heldBlock = currentBlockRef.current;
          const isDisc = heldBlock === BlockType.MUSIC_DISC_CAT ||
                         heldBlock === BlockType.MUSIC_DISC_CHIRP ||
                         heldBlock === BlockType.MUSIC_DISC_BLOCKS ||
                         heldBlock === BlockType.MUSIC_DISC_MELLOHI;

          if (isDisc) {
            if (gameModeRef.current === 'survival' || gameModeRef.current === 'supervivencia') {
              const currentInv = survivalInventoryRef.current || {};
              const count = currentInv[heldBlock] || 0;
              if (count <= 0) {
                triggerInGameMessageRef.current("¡No tienes este disco en tu inventario!");
                return { ok: false, action: 'interact_jukebox_empty', message: 'You do not have that music disc in inventory' };
              }

              if (onUpdateSurvivalInventoryRef.current) {
                onUpdateSurvivalInventoryRef.current(prev => {
                  const next = {
                    ...prev,
                    [heldBlock]: Math.max(0, (prev[heldBlock] || 0) - 1)
                  };
                  if (next[heldBlock] <= 0 && currentBlockRef.current === heldBlock) {
                    const another = Object.keys(next).map(Number).find((k) => next[k] > 0);
                    if (another && onSelectBlockRef.current) {
                      onSelectBlockRef.current(another);
                    }
                  }
                  return next;
                });
              }
            }

            setPlayingJukeboxes(prev => ({
              ...prev,
              [jbKey]: heldBlock
            }));

            playJukeboxMusic(jbKey, heldBlock);
            triggerInGameMessageRef.current(`🎵 Sonando ahora: ${BLOCK_NAMES[heldBlock]}`);
            return {
              ok: true,
              action: 'interact_jukebox_play',
              disc: { id: heldBlock, name: BLOCK_NAMES[heldBlock] || String(heldBlock) },
              position: { x: clickWx, y: clickWy, z: clickWz },
              message: `Playing disc: ${BLOCK_NAMES[heldBlock] || heldBlock}`,
            };
          } else {
            triggerInGameMessageRef.current("📻 El Tocadiscos está vacío. Inserta un Disco de Música.");
            return {
              ok: false,
              action: 'interact_jukebox_empty',
              position: { x: clickWx, y: clickWy, z: clickWz },
              message: 'Jukebox is empty and no music disc is selected',
            };
          }
        }
      }

      if (clickedBlock === BlockType.CRAFTING_TABLE) {
        if (onOpenCraftingTableRef.current) {
          onOpenCraftingTableRef.current();
        } else {
          triggerInGameMessageRef.current("¡Mesas de crafteo están activas!");
        }
        return { ok: true, action: 'interact_crafting_table', position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Opened crafting table' };
      }

      if (clickedBlock === BlockType.FURNACE) {
        const furnaceKey = `${activeDimension}:${clickWx},${clickWy},${clickWz}`;
        if (onOpenFurnaceRef.current) {
          onOpenFurnaceRef.current(furnaceKey);
        } else {
          triggerInGameMessageRef.current("🔥 ¡Horno abierto!");
        }
        return { ok: true, action: 'interact_furnace', furnaceKey, position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Opened furnace' };
      }

      if (clickedBlock === BlockType.CARTOGRAPHY_TABLE) {
        if (onOpenCartographyTableRef.current) {
          onOpenCartographyTableRef.current();
        } else {
          triggerInGameMessageRef.current("🗺️ ¡Mesa de cartografía abierta!");
        }
        return { ok: true, action: 'interact_cartography_table', position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Opened cartography table' };
      }

      if (clickedBlock === BlockType.CHEST) {
        const chestKey = `${activeDimension}:${clickWx},${clickWy},${clickWz}`;
        if (onOpenChestRef.current) {
          onOpenChestRef.current(chestKey);
        } else {
          triggerInGameMessageRef.current("📦 ¡Cofre abierto!");
        }
        return { ok: true, action: 'interact_chest', chestKey, position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Opened chest' };
      }

      if (clickedBlock === BlockType.BED || clickedBlock === BlockType.BED_HEAD) {
        const isNight = Math.sin(gameTimeRef.current) < 0;
        if (!isNight) {
          triggerInGameMessageRef.current("¡Solo puedes dormir por la noche!");
          return { ok: false, action: 'interact_bed_daytime', position: { x: clickWx, y: clickWy, z: clickWz }, message: 'You can only sleep at night' };
        } else {
          const bedCoordKey = `${clickWx},${clickWy},${clickWz}`;
          const occupantId = globalBedClaims.get(bedCoordKey);
          if (occupantId) {
            globalVillagerWakeCallbacks.get(occupantId)?.();
          }
          playSleepSound();
          isSleepingRef.current = true;
          setIsSleeping(true);
          triggerInGameMessageRef.current("Zzz... Durmiendo en la cama. Pasando la noche...");
          return { ok: true, action: 'interact_bed_sleep', position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Sleeping in bed until morning' };
        }
      }
      }
    }

    if (!allowPlacement) {
      return { ok: false, action: 'no_interactive_target', message: 'Target is not a supported interactive block' };
    }
    if (placeNormMode === 'adventure' && !canAdventureInteractOrBreak(blockToPlace, blockToPlace, 'place')) {
      triggerInGameMessageRef.current('🛡️ En modo Aventura no puedes colocar este bloque.');
      return { ok: false, action: 'blocked', message: 'Adventure mode forbids placing this block' };
    }
    if (placeNormMode === 'custom' && activeCustomModeRules && !activeCustomModeRules.allowPlace) {
      return { ok: false, action: 'blocked', message: 'Custom rules forbid placing blocks' };
    }

    // --- FOOD CONSUMPTION (Eat held food when not targeting an interactive block) ---
    const foodMeta = FOOD_STATS[blockToPlace];
    if (foodMeta) {
      const isSurvivalFood = isInventoryDropMode(gameModeRef.current) && !(placeNormMode === 'custom' && activeCustomModeRules?.infiniteItems);
      const heldQty = isSurvivalFood ? ((survivalInventoryRef.current || {})[blockToPlace] || 0) : Infinity;
      if (isSurvivalFood && heldQty <= 0) {
        triggerInGameMessageRef.current(`¡No te queda ${BLOCK_NAMES[blockToPlace] || 'comida'}!`);
        return { ok: false, action: 'eat_denied', message: `No ${BLOCK_NAMES[blockToPlace] || 'food'} left in inventory` };
      }
      if (gameState.food >= 20 && gameState.health >= 20 && isSurvivalFood) {
        triggerInGameMessageRef.current("😋 Ya tienes el hambre y la vida al máximo.");
        return { ok: false, action: 'eat_denied', message: 'Health and hunger are already full' };
      }
      if (isSurvivalFood && onUpdateSurvivalInventoryRef.current) {
        onUpdateSurvivalInventoryRef.current(prev => {
          const next = { ...prev };
          const cur = next[blockToPlace] || 0;
          if (cur <= 1) delete next[blockToPlace];
          else next[blockToPlace] = cur - 1;
          return next;
        });
      }
      gameState.eat(foodMeta.hunger);
      if (foodMeta.heal > 0) {
        gameState.setHealth(Math.min(20, gameState.health + foodMeta.heal));
      }
      playPlaceSound(BlockType.DIRT);
      triggerInGameMessageRef.current(`🍽️ Comiste ${BLOCK_NAMES[blockToPlace] || 'Comida'} (+${foodMeta.hunger}🍗${foodMeta.heal > 0 ? ` +${foodMeta.heal}❤️` : ''})`);
      return {
        ok: true,
        action: 'eat_food',
        item: { id: blockToPlace, name: BLOCK_NAMES[blockToPlace] || String(blockToPlace) },
        hungerAdded: foodMeta.hunger,
        healAdded: foodMeta.heal,
        message: `Ate ${BLOCK_NAMES[blockToPlace] || 'food'}`,
      };
    }

    // Helper to turn Lava adjacent to Water (or vice-versa) into Obsidian
    const checkObsidianConversion = (wx: number, wy: number, wz: number, placed: BlockType, chunksCopyToMutate: Record<string, Uint8Array>) => {
      if (placed !== BlockType.WATER && placed !== BlockType.LAVA) return;
      
      const dirs = [
        { dx: 0, dy: 1, dz: 0 },
        { dx: 0, dy: -1, dz: 0 },
        { dx: 1, dy: 0, dz: 0 },
        { dx: -1, dy: 0, dz: 0 },
        { dx: 0, dy: 0, dz: 1 },
        { dx: 0, dy: 0, dz: -1 }
      ];
      
      for (const d of dirs) {
        const nx = wx + d.dx;
        const ny = wy + d.dy;
        const nz = wz + d.dz;
        if (ny < 0 || ny >= WORLD_HEIGHT) continue;
        
        const ncx = Math.floor(nx / CHUNK_SIZE);
        const ncz = Math.floor(nz / CHUNK_SIZE);
        const nk = `${ncx},${ncz}`;
        
        const chunkData = chunksCopyToMutate[nk] !== undefined ? chunksCopyToMutate[nk] : chunksRef.current[nk];
        if (!chunkData) continue;
        
        const nlx = ((nx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const nlz = ((nz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const nidx = (nlx * CHUNK_SIZE * WORLD_HEIGHT) + (ny * CHUNK_SIZE) + nlz;
        const neighborBlock = chunkData[nidx];
        
        if (placed === BlockType.WATER && neighborBlock === BlockType.LAVA) {
          const chunkCopy = chunksCopyToMutate[nk] !== undefined ? chunksCopyToMutate[nk] : new Uint8Array(chunkData);
          chunkCopy[nidx] = BlockType.OBSIDIAN;
          chunksCopyToMutate[nk] = chunkCopy;
          if (editsRef.current) editsRef.current[`${nx},${ny},${nz}`] = BlockType.OBSIDIAN;
          if (onBlockEditRef.current) onBlockEditRef.current(nx, ny, nz, BlockType.OBSIDIAN);
        } else if (placed === BlockType.LAVA && neighborBlock === BlockType.WATER) {
          const placedCx = Math.floor(wx / CHUNK_SIZE);
          const placedCz = Math.floor(wz / CHUNK_SIZE);
          const placedK = `${placedCx},${placedCz}`;
          const placedCopy = chunksCopyToMutate[placedK] !== undefined ? chunksCopyToMutate[placedK] : new Uint8Array(chunksRef.current[placedK]);
          const placedLx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const placedLz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const placedIdx = (placedLx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + placedLz;
          placedCopy[placedIdx] = BlockType.OBSIDIAN;
          chunksCopyToMutate[placedK] = placedCopy;
          if (editsRef.current) editsRef.current[`${wx},${wy},${wz}`] = BlockType.OBSIDIAN;
          if (onBlockEditRef.current) onBlockEditRef.current(wx, wy, wz, BlockType.OBSIDIAN);
          break;
        }
      }
    };

    // --- BUCKET COLLECT LOGIC (SCOOP WATER / LAVA) ---
    if (blockToPlace === BlockType.BUCKET_EMPTY) {
      const clickTarget = point.clone().sub(normal.clone().multiplyScalar(0.1));
      const clickWx = Math.round(clickTarget.x);
      const clickWy = Math.round(clickTarget.y);
      const clickWz = Math.round(clickTarget.z);

      const clickCx = Math.floor(clickWx / CHUNK_SIZE);
      const clickCz = Math.floor(clickWz / CHUNK_SIZE);
      const clickK = `${clickCx},${clickCz}`;

      if (currentChunks[clickK]) {
        const clickLx = ((clickWx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const clickLz = ((clickWz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const clickidx = (clickLx * CHUNK_SIZE * WORLD_HEIGHT) + (clickWy * CHUNK_SIZE) + clickLz;
        const clickedBlock = currentChunks[clickK][clickidx];

        if (clickedBlock === BlockType.WATER) {
          const newData = new Uint8Array(currentChunks[clickK]);
          newData[clickidx] = BlockType.AIR;
          chunksRef.current[clickK] = newData;
          savedChunksRef.current[clickK] = newData;
          setChunks(prev => ({ ...prev, [clickK]: newData }));
          if (editsRef.current) editsRef.current[`${clickWx},${clickWy},${clickWz}`] = BlockType.AIR;
          if (onBlockEditRef.current) onBlockEditRef.current(clickWx, clickWy, clickWz, BlockType.AIR);
          if (onSelectBlockRef.current) onSelectBlockRef.current(BlockType.BUCKET_WATER);
          playPlaceSound(BlockType.WATER);
          return { ok: true, action: 'scoop_water', position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Filled bucket with water' };
        } else if (clickedBlock === BlockType.LAVA) {
          const newData = new Uint8Array(currentChunks[clickK]);
          newData[clickidx] = BlockType.AIR;
          chunksRef.current[clickK] = newData;
          savedChunksRef.current[clickK] = newData;
          setChunks(prev => ({ ...prev, [clickK]: newData }));
          if (editsRef.current) editsRef.current[`${clickWx},${clickWy},${clickWz}`] = BlockType.AIR;
          if (onBlockEditRef.current) onBlockEditRef.current(clickWx, clickWy, clickWz, BlockType.AIR);
          if (onSelectBlockRef.current) onSelectBlockRef.current(BlockType.BUCKET_LAVA);
          playPlaceSound(BlockType.LAVA);
          return { ok: true, action: 'scoop_lava', position: { x: clickWx, y: clickWy, z: clickWz }, message: 'Filled bucket with lava' };
        }
      }
      return { ok: false, action: 'bucket_empty', message: 'No water or lava at target to scoop' };
    }

    // --- STANDARD BLOCK PLACEMENT ---
    if (!blockToPlace) {
      return { ok: false, action: 'place_blocked', message: 'No block selected' };
    }
    if (
      placeNormMode === 'creative' &&
      (blockToPlace === BlockType.XMAS_GIFT_BOX || blockToPlace === BlockType.XMAS_GIFT_GOLD)
    ) {
      triggerInGameMessageRef.current("🎁 Los regalos están deshabilitados en Modo Creativo.");
      return { ok: false, action: 'place_blocked', message: 'Holiday gifts are disabled in Creative mode' };
    }
    if (isHandheldWeaponOrTool(blockToPlace)) {
      triggerInGameMessageRef.current("⚔️ ¡Es una herramienta/arma! Úsala para atacar mobs o minar.");
      return { ok: false, action: 'place_blocked', message: 'Selected item is a weapon/tool and cannot be placed' };
    }

    const isSurvival = isInventoryDropMode(gameModeRef.current) && !(placeNormMode === 'custom' && activeCustomModeRules?.infiniteItems);
    let remainingInv = isSurvival ? ((survivalInventoryRef.current || {})[blockToPlace] || 0) : Infinity;

    // --- SPAWN EGGS FOR ALL MOBS ---
    const spawnEggMeta = SPAWN_EGG_BY_BLOCK[blockToPlace];
    const spawnMobType = spawnEggMeta?.entityType;
    if (spawnMobType) {
      const spawnTarget = point.clone().add(normal.clone().multiplyScalar(0.6));
      const newMobId = `spawn_${spawnMobType}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const spawnCx = Math.floor(spawnTarget.x / CHUNK_SIZE);
      const spawnCz = Math.floor(spawnTarget.z / CHUNK_SIZE);
      const spawnChunkKey = `${spawnCx},${spawnCz}`;

      if (isSurvival) {
        if (remainingInv <= 0) {
          triggerInGameMessageRef.current("¡No te quedan huevos generadores!");
          return { ok: false, action: 'out_of_inventory', message: 'No spawn eggs left in survival inventory' };
        }
        if (onUpdateSurvivalInventoryRef.current) {
          onUpdateSurvivalInventoryRef.current(prev => {
            const next = { ...prev };
            const cur = next[blockToPlace] || 0;
            if (cur <= 1) delete next[blockToPlace];
            else next[blockToPlace] = cur - 1;
            return next;
          });
        }
      }

      const newEntity: EntityData = {
        id: newMobId,
        type: spawnMobType,
        pos: { x: spawnTarget.x, y: spawnTarget.y, z: spawnTarget.z },
        rot: Math.random() * Math.PI * 2
      };
      if (spawnMobType === EntityType.VILLAGER) {
        const spawnCx = Math.floor(spawnTarget.x / CHUNK_SIZE);
        const spawnCz = Math.floor(spawnTarget.z / CHUNK_SIZE);
        const nearbyVillage = getVillageLayoutInfo(
          spawnCx,
          spawnCz,
          getNoiseForWorld(worldId).seed,
          isFlatWorld,
          activeDimension
        );
        if (nearbyVillage) {
          const anchors = computeVillageResidentAnchors(nearbyVillage, 0);
          newEntity.profession = 'villager';
          newEntity.routine = 'wandering_village';
          newEntity.villageCenter = { ...anchors.villageCenter };
          newEntity.plazaPos = { ...anchors.plazaPos };
          newEntity.homePos = { ...spawnTarget };
          newEntity.workPos = { ...spawnTarget };
          newEntity.doorPos = { ...anchors.doorPos };
          newEntity.bedPos = { ...anchors.bedPos };
        } else {
          newEntity.profession = 'villager';
          newEntity.routine = 'wandering_village';
          newEntity.villageCenter = { ...spawnTarget };
          newEntity.homePos = { ...spawnTarget };
          newEntity.workPos = { ...spawnTarget };
          newEntity.plazaPos = { ...spawnTarget };
        }
        villagerStatesRef.current[newMobId] = buildVillagerPersistedState(newEntity);
        emitVillagerStates();
      }
      setEntities(prev => {
        const list = [...(prev[spawnChunkKey] || []), newEntity];
        const next = { ...prev, [spawnChunkKey]: list };
        entitiesRef.current = next;
        return next;
      });

      const poofParticles = [];
      for (let i = 0; i < 14; i++) {
        poofParticles.push({
          id: Date.now() + i,
          x: spawnTarget.x + (Math.random() - 0.5) * 0.5,
          y: spawnTarget.y + 0.3 + Math.random() * 0.5,
          z: spawnTarget.z + (Math.random() - 0.5) * 0.5,
          vx: (Math.random() - 0.5) * 1.5,
          vy: Math.random() * 1.2 + 0.5,
          vz: (Math.random() - 0.5) * 1.5,
          color: '#f8fafc',
          size: 0.16 + Math.random() * 0.1,
          life: 0.55
        });
      }
      particlesRef.current.push(...poofParticles);
      playPlaceSound(BlockType.DIRT);
      triggerInGameMessageRef.current(`✨ ¡${BLOCK_NAMES[blockToPlace] || 'Mob'} generado!`);
      return {
        ok: true,
        action: 'spawn_mob',
        mobType: spawnMobType,
        position: { x: Number(spawnTarget.x.toFixed(2)), y: Number(spawnTarget.y.toFixed(2)), z: Number(spawnTarget.z.toFixed(2)) },
        message: `Spawned ${BLOCK_NAMES[blockToPlace] || spawnMobType}`,
      };
    }

    // --- ENDER PEARL TELEPORTATION ---
    if (blockToPlace === BlockType.ENDER_PEARL) {
      if (isSurvival) {
        if (remainingInv <= 0) {
          triggerInGameMessageRef.current("¡No te quedan perlas de Ender!");
          return { ok: false, action: 'out_of_inventory', message: 'No Ender Pearls left in survival inventory' };
        }
        if (onUpdateSurvivalInventoryRef.current) {
          onUpdateSurvivalInventoryRef.current(prev => {
            const next = { ...prev };
            const cur = next[BlockType.ENDER_PEARL] || 0;
            if (cur <= 1) delete next[BlockType.ENDER_PEARL];
            else next[BlockType.ENDER_PEARL] = cur - 1;
            return next;
          });
        }
        gameState.setHealth(Math.max(1, gameState.health - 5));
        playHurtSound();
      }

      const destX = point.x + normal.x * 0.4;
      const destY = point.y + (normal.y > 0 ? 1.0 : 0.2);
      const destZ = point.z + normal.z * 0.4;

      const tpParticles = [];
      for (let i = 0; i < 18; i++) {
        tpParticles.push({
          id: Date.now() + i,
          x: currPos.x + (Math.random() - 0.5) * 0.6,
          y: currPos.y - 0.8 + Math.random() * 1.5,
          z: currPos.z + (Math.random() - 0.5) * 0.6,
          vx: (Math.random() - 0.5) * 1.6,
          vy: Math.random() * 1.6,
          vz: (Math.random() - 0.5) * 1.6,
          color: '#c084fc',
          size: 0.16,
          life: 0.65
        });
        tpParticles.push({
          id: Date.now() + 100 + i,
          x: destX + (Math.random() - 0.5) * 0.6,
          y: destY - 0.8 + Math.random() * 1.5,
          z: destZ + (Math.random() - 0.5) * 0.6,
          vx: (Math.random() - 0.5) * 1.6,
          vy: Math.random() * 1.6,
          vz: (Math.random() - 0.5) * 1.6,
          color: '#9333ea',
          size: 0.18,
          life: 0.75
        });
      }
      particlesRef.current.push(...tpParticles);

      if (onPortalTeleportRef.current) {
        onPortalTeleportRef.current(activeDimension as 'overworld' | 'nether' | 'end', { x: destX, y: destY + 1.2, z: destZ });
      }
      playPlaceSound(BlockType.OBSIDIAN);
      triggerInGameMessageRef.current("🔮 ¡Teletransportado con Perla de Ender!");
      return {
        ok: true,
        action: 'ender_pearl_teleport',
        destination: { x: Number(destX.toFixed(2)), y: Number((destY + 1.2).toFixed(2)), z: Number(destZ.toFixed(2)) },
        message: 'Teleported with Ender Pearl',
      };
    }

    // --- ENDER EYE (PORTAL ACTIVATION & STRONGHOLD COMPASS) ---
    if (blockToPlace === BlockType.ENDER_EYE) {
      if (clickHit && clickHit.block === BlockType.END_PORTAL_FRAME) {
        const { wx: fWx, wy: fWy, wz: fWz, k: fK, idx: fIdx } = clickHit;

        if (isSurvival) {
          if (remainingInv <= 0) {
            triggerInGameMessageRef.current("¡No te quedan ojos de Ender!");
            return { ok: false, action: 'out_of_inventory', message: 'No Eyes of Ender left in survival inventory' };
          }
          if (onUpdateSurvivalInventoryRef.current) {
            onUpdateSurvivalInventoryRef.current(prev => {
              const next = { ...prev };
              const cur = next[BlockType.ENDER_EYE] || 0;
              if (cur <= 1) delete next[BlockType.ENDER_EYE];
              else next[BlockType.ENDER_EYE] = cur - 1;
              return next;
            });
          }
        }

        const updatedChunk = new Uint8Array(currentChunks[fK]);
        updatedChunk[fIdx] = BlockType.END_PORTAL_FRAME_LIT;
        chunksRef.current[fK] = updatedChunk;
        savedChunksRef.current[fK] = updatedChunk;
        setChunks(prev => ({ ...prev, [fK]: updatedChunk }));
        if (editsRef.current) editsRef.current[`${fWx},${fWy},${fWz}`] = BlockType.END_PORTAL_FRAME_LIT;
        if (onBlockEditRef.current) onBlockEditRef.current(fWx, fWy, fWz, BlockType.END_PORTAL_FRAME_LIT);

        playPlaceSound(BlockType.OBSIDIAN);

        const eyeInsertParticles = [];
        for (let i = 0; i < 14; i++) {
          eyeInsertParticles.push({
            id: Date.now() + i,
            x: fWx + (Math.random() - 0.5) * 0.4,
            y: fWy + 0.6 + Math.random() * 0.4,
            z: fWz + (Math.random() - 0.5) * 0.4,
            vx: (Math.random() - 0.5) * 0.9,
            vy: Math.random() * 1.3 + 0.5,
            vz: (Math.random() - 0.5) * 0.9,
            color: '#10b981',
            size: 0.16,
            life: 0.65
          });
        }
        particlesRef.current.push(...eyeInsertParticles);

        let activatedCenter: { cx0: number; cz0: number } | null = null;
        const getBlockAtPos = (x: number, y: number, z: number): BlockType => {
          const pcx = Math.floor(x / CHUNK_SIZE);
          const pcz = Math.floor(z / CHUNK_SIZE);
          const pk = `${pcx},${pcz}`;
          const c = chunksRef.current[pk];
          if (!c) return BlockType.AIR;
          const plx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const plz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          return c[(plx * CHUNK_SIZE * WORLD_HEIGHT) + (fWy * CHUNK_SIZE) + plz] as BlockType;
        };

        for (let cdx = -2; cdx <= 2 && !activatedCenter; cdx++) {
          for (let cdz = -2; cdz <= 2 && !activatedCenter; cdz++) {
            const cx0 = fWx + cdx;
            const cz0 = fWz + cdz;
            const ringPositions = [
              { x: cx0 - 1, z: cz0 - 2 }, { x: cx0, z: cz0 - 2 }, { x: cx0 + 1, z: cz0 - 2 },
              { x: cx0 - 1, z: cz0 + 2 }, { x: cx0, z: cz0 + 2 }, { x: cx0 + 1, z: cz0 + 2 },
              { x: cx0 - 2, z: cz0 - 1 }, { x: cx0 - 2, z: cz0 }, { x: cx0 - 2, z: cz0 + 1 },
              { x: cx0 + 2, z: cz0 - 1 }, { x: cx0 + 2, z: cz0 }, { x: cx0 + 2, z: cz0 + 1 }
            ];
            const allLit = ringPositions.every(p => getBlockAtPos(p.x, fWy, p.z) === BlockType.END_PORTAL_FRAME_LIT);
            if (allLit) {
              activatedCenter = { cx0, cz0 };
            }
          }
        }

        if (activatedCenter) {
          const { cx0, cz0 } = activatedCenter;
          const updatedChunksMap: Record<string, Uint8Array> = {};

          for (let px0 = cx0 - 1; px0 <= cx0 + 1; px0++) {
            for (let pz0 = cz0 - 1; pz0 <= cz0 + 1; pz0++) {
              const pcx = Math.floor(px0 / CHUNK_SIZE);
              const pcz = Math.floor(pz0 / CHUNK_SIZE);
              const pk = `${pcx},${pcz}`;
              const targetData = updatedChunksMap[pk] || chunksRef.current[pk];
              if (!targetData) continue;
              const copy = updatedChunksMap[pk] || new Uint8Array(targetData);
              const plx = ((px0 % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const plz = ((pz0 % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const pidx = (plx * CHUNK_SIZE * WORLD_HEIGHT) + (fWy * CHUNK_SIZE) + plz;
              copy[pidx] = BlockType.END_PORTAL;
              updatedChunksMap[pk] = copy;
              if (editsRef.current) editsRef.current[`${px0},${fWy},${pz0}`] = BlockType.END_PORTAL;
              if (onBlockEditRef.current) onBlockEditRef.current(px0, fWy, pz0, BlockType.END_PORTAL);
            }
          }

          for (const pk in updatedChunksMap) {
            chunksRef.current[pk] = updatedChunksMap[pk];
            savedChunksRef.current[pk] = updatedChunksMap[pk];
          }
          setChunks(prev => ({ ...prev, ...updatedChunksMap }));

          playExplosionSound();
          const activationParticles = [];
          for (let i = 0; i < 35; i++) {
            activationParticles.push({
              id: Date.now() + 200 + i,
              x: cx0 + (Math.random() - 0.5) * 3,
              y: fWy + 0.5 + Math.random() * 1.5,
              z: cz0 + (Math.random() - 0.5) * 3,
              vx: (Math.random() - 0.5) * 2.2,
              vy: Math.random() * 2.5 + 1.0,
              vz: (Math.random() - 0.5) * 2.2,
              color: '#a855f7',
              size: 0.22,
              life: 1.2
            });
          }
          particlesRef.current.push(...activationParticles);
          triggerInGameMessageRef.current("🌌 ¡PORTAL DEL END ACTIVADO! ¡Entra para viajar al End!");
        } else {
          triggerInGameMessageRef.current("👁️ ¡Ojo de Ender colocado en el marco del portal!");
        }
        return {
          ok: true,
          action: activatedCenter ? 'end_portal_activated' : 'ender_eye_inserted',
          position: { x: fWx, y: fWy, z: fWz },
          message: activatedCenter ? 'End Portal activated' : 'Inserted Eye of Ender into End Portal Frame',
        };
      }

      // Stronghold locator
      const worldConf = getNoiseForWorld(worldId);
      const nearest = locateNearestStronghold(currPos.x, currPos.z, worldConf.seed);
      const dx = nearest.wx - currPos.x;
      const dz = nearest.wz - currPos.z;
      const dist = Math.round(Math.hypot(dx, dz));
      const angle = Math.atan2(dz, dx);

      const eyeFlightParticles = [];
      for (let step = 1; step <= 16; step++) {
        const frac = step / 16;
        eyeFlightParticles.push({
          id: Date.now() + step,
          x: currPos.x + Math.cos(angle) * step * 1.2,
          y: currPos.y + Math.sin(frac * Math.PI) * 3.5 + frac * 2,
          z: currPos.z + Math.sin(angle) * step * 1.2,
          vx: Math.cos(angle) * 0.5,
          vy: 0.1,
          vz: Math.sin(angle) * 0.5,
          color: '#10b981',
          size: 0.22,
          life: 1.2 + frac * 0.4
        });
      }
      particlesRef.current.push(...eyeFlightParticles);
      playPlaceSound(BlockType.OBSIDIAN);
      triggerInGameMessageRef.current(`🧭 Ojo de Ender señala hacia Stronghold: X=${nearest.wx}, Z=${nearest.wz} (~${dist} bloques)`);
      return {
        ok: true,
        action: 'ender_eye_locate',
        stronghold: { x: nearest.wx, z: nearest.wz, distance: dist },
        message: `Eye of Ender points toward Stronghold at X=${nearest.wx}, Z=${nearest.wz} (~${dist} blocks)`,
      };
    }

    // --- FROST SHARD (CHILL PULSE) ---
    if (blockToPlace === BlockType.FROST_SHARD) {
      if (isSurvival && remainingInv <= 0) {
        triggerInGameMessageRef.current('¡No te quedan fragmentos de escarcha!');
        return { ok: false, action: 'out_of_inventory', message: 'No Frost Shards left' };
      }
      if (isSurvival && onUpdateSurvivalInventoryRef.current) {
        onUpdateSurvivalInventoryRef.current((prev) => {
          const next = { ...prev };
          const cur = next[BlockType.FROST_SHARD] || 0;
          if (cur <= 1) delete next[BlockType.FROST_SHARD];
          else next[BlockType.FROST_SHARD] = cur - 1;
          return next;
        });
      }
      const center = point.clone().add(normal.clone().multiplyScalar(0.3));
      const shardParticles = [];
      for (let i = 0; i < 16; i++) {
        shardParticles.push({
          id: Date.now() + i,
          x: center.x + (Math.random() - 0.5) * 0.8,
          y: center.y + Math.random() * 0.8,
          z: center.z + (Math.random() - 0.5) * 0.8,
          vx: (Math.random() - 0.5) * 2.2,
          vy: 0.8 + Math.random() * 1.4,
          vz: (Math.random() - 0.5) * 2.2,
          color: Math.random() > 0.4 ? '#38bdf8' : '#e0f2fe',
          size: 0.14,
          life: 0.7,
        });
      }
      particlesRef.current.push(...shardParticles);
      let hitCount = 0;
      for (const ck in entitiesRef.current) {
        const list = entitiesRef.current[ck] || [];
        for (const ent of list) {
          const dist = Math.hypot(ent.pos.x - center.x, ent.pos.y - center.y, ent.pos.z - center.z);
          if (dist < 4.5 && globalEntityHitHandlers.has(ent.id)) {
            globalEntityHitHandlers.get(ent.id)?.({ damage: 5, knockbackDir: { x: (ent.pos.x - currPos.x) * 0.5, z: (ent.pos.z - currPos.z) * 0.5 } } as any);
            hitCount++;
          }
        }
      }
      playIceSkateSound(0.08);
      triggerInGameMessageRef.current(
        hitCount > 0 ? `❄️ ¡Pulso glacial alcanzó a ${hitCount} criatura(s)!` : '❄️ ¡Cristal de escarcha liberado!'
      );
      return { ok: true, action: 'frost_shard_pulse', hitCount, message: 'Triggered Frost Shard chill burst' };
    }

    // --- CHICKEN EGG THROW ---
    if (blockToPlace === BlockType.CHICKEN_EGG) {
      if (isSurvival && remainingInv <= 0) {
        triggerInGameMessageRef.current('¡No te quedan huevos de gallina!');
        return { ok: false, action: 'out_of_inventory', message: 'No chicken eggs left' };
      }
      if (isSurvival && onUpdateSurvivalInventoryRef.current) {
        onUpdateSurvivalInventoryRef.current((prev) => {
          const next = { ...prev };
          const cur = next[BlockType.CHICKEN_EGG] || 0;
          if (cur <= 1) delete next[BlockType.CHICKEN_EGG];
          else next[BlockType.CHICKEN_EGG] = cur - 1;
          return next;
        });
      }
      const eggTarget = point.clone().add(normal.clone().multiplyScalar(0.55));
      for (let i = 0; i < 10; i++) {
        particlesRef.current.push({
          id: Date.now() + i,
          x: eggTarget.x + (Math.random() - 0.5) * 0.35,
          y: eggTarget.y + 0.25 + Math.random() * 0.3,
          z: eggTarget.z + (Math.random() - 0.5) * 0.35,
          vx: (Math.random() - 0.5) * 1.4,
          vy: 0.8 + Math.random() * 1.1,
          vz: (Math.random() - 0.5) * 1.4,
          color: Math.random() > 0.35 ? '#fef3c7' : '#fbbf24',
          size: 0.12,
          life: 0.5,
        });
      }
      playPlaceSound(BlockType.DIRT);
      const hatched = Math.random() < 0.28;
      if (hatched) {
        const eggCx = Math.floor(eggTarget.x / CHUNK_SIZE);
        const eggCz = Math.floor(eggTarget.z / CHUNK_SIZE);
        const eggKey = `${eggCx},${eggCz}`;
        const chick: EntityData = {
          id: `chick_${Date.now()}_${Math.floor(Math.random() * 999)}`,
          type: EntityType.CHICKEN,
          pos: { x: eggTarget.x, y: eggTarget.y + 0.15, z: eggTarget.z },
          rot: Math.random() * Math.PI * 2,
        };
        setEntities((prev) => {
          const next = { ...prev, [eggKey]: [...(prev[eggKey] || []), chick] };
          entitiesRef.current = next;
          return next;
        });
        triggerInGameMessageRef.current('🐣 ¡Un pollo ha eclosionado del huevo!');
      } else {
        triggerInGameMessageRef.current('🥚 ¡Huevo lanzado!');
      }
      return { ok: true, action: hatched ? 'egg_hatched' : 'egg_thrown', message: hatched ? 'Egg hatched a chicken' : 'Egg thrown' };
    }

    if (isNonPlaceableItem(blockToPlace)) {
      triggerInGameMessageRef.current("⚒️ Este objeto se usa en mesa de crafteo o en el horno, no se coloca como bloque.");
      return { ok: false, action: 'place_blocked', message: `${BLOCK_NAMES[blockToPlace] || 'Selected item'} cannot be placed as a block` };
    }
    if (isSurvival && remainingInv <= 0) {
      triggerInGameMessageRef.current(`¡No te queda ${BLOCK_NAMES[blockToPlace] || 'este bloque'} en tu inventario!`);
      return { ok: false, action: 'out_of_inventory', message: `Out of ${BLOCK_NAMES[blockToPlace] || 'selected block'} in survival inventory` };
    }

    const target = point.clone().add(normal.clone().multiplyScalar(0.1));

    const baseWx = Math.round(target.x);
    const baseWy = Math.round(target.y);
    const baseWz = Math.round(target.z);

    let blockToActuallyPlace = blockToPlace;
    let isBucketPlacement = false;
    if (blockToPlace === BlockType.BUCKET_WATER) {
      blockToActuallyPlace = BlockType.WATER;
      isBucketPlacement = true;
    } else if (blockToPlace === BlockType.BUCKET_LAVA) {
      blockToActuallyPlace = BlockType.LAVA;
      isBucketPlacement = true;
    } else if (blockToPlace === BlockType.FLINT_AND_STEEL) {
      blockToActuallyPlace = BlockType.FIRE;
    }

    // Use build brush (1x1, 3-wide row, or 3x2 house wall) for normal blocks
    const useBrush =
      blockToPlace !== BlockType.DOOR &&
      !isBucketPlacement &&
      blockToPlace !== BlockType.FLINT_AND_STEEL &&
      blockToPlace !== BlockType.BED;

    const yawNow = playerPoseRef?.current?.yaw ?? 0;
    const lookX = -Math.sin(yawNow);
    const lookZ = -Math.cos(yawNow);
    const offsets = useBrush ? getBrushOffsets(buildBrushRef.current, lookX, lookZ) : [[0, 0, 0] as [number, number, number]];

    const pMinX = currPos.x - 0.28, pMaxX = currPos.x + 0.28;
    const pMinY = currPos.y - 1.48, pMaxY = currPos.y + 0.22;
    const pMinZ = currPos.z - 0.28, pMaxZ = currPos.z + 0.28;

    const mutatedChunks: Record<string, Uint8Array> = {};
    let placedCount = 0;

    for (let o = 0; o < offsets.length; o++) {
      if (isSurvival && remainingInv <= 0) break;

      const wx = baseWx + offsets[o][0];
      const wy = baseWy + offsets[o][1];
      const wz = baseWz + offsets[o][2];
      if (wy < 0 || wy >= WORLD_HEIGHT) continue;

      // Exact AABB check against player body so walls, floors, and jump-pillaring work smoothly
      const overlapsPlayer =
        wx + 0.5 > pMinX && wx - 0.5 < pMaxX &&
        wy + 0.5 > pMinY && wy - 0.5 < pMaxY &&
        wz + 0.5 > pMinZ && wz - 0.5 < pMaxZ;
      if (overlapsPlayer) continue;

      const cx = Math.floor(wx / CHUNK_SIZE);
      const cz = Math.floor(wz / CHUNK_SIZE);
      const k = `${cx},${cz}`;
      const baseChunk = mutatedChunks[k] || currentChunks[k];
      if (!baseChunk) continue;

      const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
      const existingBlk = baseChunk[idx];
      if (existingBlk !== BlockType.AIR && existingBlk !== BlockType.WATER && existingBlk !== BlockType.LAVA) continue;

      // Bed twin-block horizontal placement (Foot = BED, Head = BED_HEAD)
      if (blockToPlace === BlockType.BED) {
        const absLx = Math.abs(lookX);
        const absLz = Math.abs(lookZ);
        const dirX = absLx >= absLz ? (lookX >= 0 ? 1 : -1) : 0;
        const dirZ = absLx >= absLz ? 0 : (lookZ >= 0 ? 1 : -1);

        const tryPlaceBedPair = (fx: number, fz: number, hx: number, hz: number): boolean => {
          const hOverlapsPlayer =
            hx + 0.47 > pMinX && hx - 0.47 < pMaxX &&
            wy + 0.0625 > pMinY && wy - 0.5 < pMaxY &&
            hz + 0.47 > pMinZ && hz - 0.47 < pMaxZ;
          if (hOverlapsPlayer) return false;
          const hcx = Math.floor(hx / CHUNK_SIZE);
          const hcz = Math.floor(hz / CHUNK_SIZE);
          const hk = `${hcx},${hcz}`;
          const hBase = mutatedChunks[hk] || currentChunks[hk];
          if (!hBase) return false;
          const hlx = ((hx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const hlz = ((hz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const hIdx = (hlx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + hlz;
          const hBlk = hBase[hIdx];
          if (hBlk !== BlockType.AIR && hBlk !== BlockType.WATER) return false;

          const fcx = Math.floor(fx / CHUNK_SIZE);
          const fcz = Math.floor(fz / CHUNK_SIZE);
          const fk = `${fcx},${fcz}`;
          const fBase = mutatedChunks[fk] || currentChunks[fk];
          if (!fBase) return false;
          const flx = ((fx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const flz = ((fz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const fIdx = (flx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + flz;
          const fBlk = fBase[fIdx];
          if (fBlk !== BlockType.AIR && fBlk !== BlockType.WATER) return false;

          if (!mutatedChunks[fk]) mutatedChunks[fk] = new Uint8Array(fBase);
          mutatedChunks[fk][fIdx] = BlockType.BED;
          if (!mutatedChunks[hk]) mutatedChunks[hk] = new Uint8Array(hBase);
          mutatedChunks[hk][hIdx] = BlockType.BED_HEAD;

          if (editsRef.current) {
            editsRef.current[`${fx},${wy},${fz}`] = BlockType.BED;
            editsRef.current[`${hx},${wy},${hz}`] = BlockType.BED_HEAD;
          }
          if (onBlockEditRef.current) {
            onBlockEditRef.current(fx, wy, fz, BlockType.BED);
            onBlockEditRef.current(hx, wy, hz, BlockType.BED_HEAD);
          }
          return true;
        };

        const placedBed =
          tryPlaceBedPair(wx, wz, wx + dirX, wz + dirZ) ||
          tryPlaceBedPair(wx - dirX, wz - dirZ, wx, wz);
        if (!placedBed) {
          triggerInGameMessageRef.current("🚫 ¡Necesitas 2 bloques libres para colocar la cama!");
          continue;
        }
        placedCount++;
        if (isSurvival) remainingInv--;
        continue;
      }

      // Door twin-block placement check
      if (blockToPlace === BlockType.DOOR) {
        if (wy >= WORLD_HEIGHT - 1) continue;
        const idxAbove = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((wy + 1) * CHUNK_SIZE) + lz;
        const aboveBlk = baseChunk[idxAbove];
        if (aboveBlk !== BlockType.AIR && aboveBlk !== BlockType.WATER) {
          triggerInGameMessageRef.current("🚫 ¡No hay suficiente espacio para colocar una puerta de 2 de alto!");
          continue;
        }
      }

      if (!mutatedChunks[k]) {
        mutatedChunks[k] = new Uint8Array(baseChunk);
      }
      mutatedChunks[k][idx] = blockToActuallyPlace;
      placedCount++;
      if (isSurvival) remainingInv--;

      if (blockToPlace === BlockType.DOOR) {
        const idxAbove = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((wy + 1) * CHUNK_SIZE) + lz;
        mutatedChunks[k][idxAbove] = BlockType.DOOR;
        if (editsRef.current) {
          editsRef.current[`${wx},${wy + 1},${wz}`] = BlockType.DOOR;
        }
        if (onBlockEditRef.current) {
          onBlockEditRef.current(wx, wy + 1, wz, BlockType.DOOR);
        }
      }

      if (editsRef.current) {
        editsRef.current[`${wx},${wy},${wz}`] = blockToActuallyPlace;
      }
      if (onBlockEditRef.current) {
        onBlockEditRef.current(wx, wy, wz, blockToActuallyPlace);
      }

      checkObsidianConversion(wx, wy, wz, blockToActuallyPlace, mutatedChunks);

      // Seed bounded fluid / fire simulation if liquid or fire was placed
      const placedKey = `${wx},${wy},${wz}`;
      if (mutatedChunks[k][idx] === BlockType.WATER || mutatedChunks[k][idx] === BlockType.LAVA) {
        fluidLevelRef.current.set(placedKey, 0);
        if (activeFluidCellsRef.current.size < 250) {
          activeFluidCellsRef.current.add(placedKey);
        }
      } else if (mutatedChunks[k][idx] === BlockType.FIRE) {
        if (activeFireCellsRef.current.size < 100) {
          activeFireCellsRef.current.add(placedKey);
        }
      }
    }

    if (placedCount === 0) {
      return {
        ok: false,
        action: 'place_blocked',
        message: 'Target space is occupied, overlaps player body, or lacks required room',
      };
    }

    for (const mk in mutatedChunks) {
      chunksRef.current[mk] = mutatedChunks[mk];
      savedChunksRef.current[mk] = mutatedChunks[mk];
    }
    setChunks(prev => ({ ...prev, ...mutatedChunks }));

    if (isBucketPlacement && onSelectBlockRef.current) {
      onSelectBlockRef.current(BlockType.BUCKET_EMPTY);
    }

    playPlaceSound(blockToActuallyPlace, { x: baseWx, y: baseWy, z: baseWz });
    return {
      ok: true,
      action: 'place_block',
      placedCount,
      placedBlock: { id: blockToActuallyPlace, name: BLOCK_NAMES[blockToActuallyPlace] || String(blockToActuallyPlace) },
      position: { x: baseWx, y: baseWy, z: baseWz },
      message: `Placed ${BLOCK_NAMES[blockToActuallyPlace] || 'block'} at (${baseWx}, ${baseWy}, ${baseWz})`,
    };
  }, [applyRealmShapeOrPaint]);

  const lastPlaceTriggerRef = useRef(placeTrigger || 0);
  useEffect(() => {
    if (placeTrigger && placeTrigger > (lastPlaceTriggerRef.current || 0)) {
      lastPlaceTriggerRef.current = placeTrigger;
      if (aimedVillagerRef.current && onOpenVillagerTradeRef.current) {
        onOpenVillagerTradeRef.current(aimedVillagerRef.current);
        return;
      }
      if (aimedVoxelRef.current) {
        executePlace(aimedVoxelRef.current.point, aimedVoxelRef.current.normal);
      } else if (FOOD_STATS[currentBlockRef.current] || currentBlockRef.current === BlockType.ENDER_EYE) {
        const p = playerPosRef.current;
        executePlace(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(0, 1, 0));
      }
    }
  }, [placeTrigger, executePlace]);

  useEffect(() => {
    const isSurvivalBreak = isInventoryDropMode(gameModeRef.current);
    if (isHudAttackHeld) {
      if (isSurvivalBreak && aimedVoxelRef.current && aimedVoxelRef.current.hitBlock !== BlockType.AIR && aimedVoxelRef.current.hitBlock !== BlockType.BEDROCK) {
        isHoldingBreakRef.current = true;
      }
    } else {
      isHoldingBreakRef.current = false;
      activeBreakRef.current = null;
    }
  }, [isHudAttackHeld]);

  useEffect(() => {
    if (voxelActionsRef) {
      voxelActionsRef.current = {
        getPlayerState: (): McpPlayerStateSnapshot | null => {
          const p = playerPosRef.current;
          if (!p) return null;
          const isSurvival = gameModeRef.current === 'survival' || gameModeRef.current === 'supervivencia';
          const blk = currentBlockRef.current;
          const invCount = isSurvival ? ((survivalInventoryRef.current || {})[blk] ?? 0) : null;
          const mv = externalMoveVectorRef?.current || moveVector;
          const pose = playerPoseRef?.current || { yaw: 0, pitch: 0 };
          const flags = playerRuntimeFlagsRef.current;
          const aimed = aimedVoxelRef.current;

          return {
            position: {
              x: Number(p.x.toFixed(3)),
              y: Number(p.y.toFixed(3)),
              z: Number(p.z.toFixed(3)),
              displayY: Number((p.y - 55).toFixed(2)),
            },
            health: Math.ceil(gameState.health),
            exactHealth: Number(gameState.health.toFixed(2)),
            maxHealth: 20,
            food: Math.ceil(gameState.food),
            isAlive: gameState.health > 0,
            gameMode: gameModeRef.current,
            dimension: (activeDimension === 'nether' || activeDimension === 'end' ? activeDimension : 'overworld'),
            selectedBlock: {
              id: blk,
              name: BLOCK_NAMES[blk] || String(blk),
              count: invCount,
            },
            movement: {
              isMoving: Math.hypot(mv.x, mv.y) > 0.01,
              moveVector: { x: Number(mv.x.toFixed(2)), y: Number(mv.y.toFixed(2)) },
              isJumping,
              isGrounded: flags.isGrounded,
              isInWater: flags.isInWater,
              isFlying: flags.isFlying,
              isSleeping: isSleepingRef.current,
            },
            camera: {
              yawDeg: Number(((pose.yaw * 180) / Math.PI).toFixed(2)),
              pitchDeg: Number(((pose.pitch * 180) / Math.PI).toFixed(2)),
            },
            aimedTarget: aimed
              ? {
                  hitBlockId: aimed.hitBlock,
                  hitBlockName: BLOCK_NAMES[aimed.hitBlock] || String(aimed.hitBlock),
                  hitPos: { x: aimed.hitX, y: aimed.hitY, z: aimed.hitZ },
                  placePos: { x: aimed.placeX, y: aimed.placeY, z: aimed.placeZ },
                  interactive: isInteractiveBlock(aimed.hitBlock),
                }
              : null,
          };
        },
        triggerAttack: performMeleeAttack,
        triggerPlace: (): McpActionResult => {
          if (aimedVoxelRef.current) {
            return executePlace(aimedVoxelRef.current.point, aimedVoxelRef.current.normal, {
              allowInteractive: false,
              allowPlacement: true,
            });
          }
          return {
            ok: false,
            action: 'no_target',
            message: 'No valid target block in crosshair within 7.5 blocks',
          };
        },
        triggerInteract: (): McpActionResult => {
          if (isSleepingRef.current) {
            isSleepingRef.current = false;
            setIsSleeping(false);
            return { ok: true, action: 'wake_up', message: 'Woke up from bed' };
          }
          if (gameModeRef.current === 'spectator' || gameModeRef.current === 'espectador') {
            return { ok: false, action: 'blocked', message: 'Cannot interact in spectator mode' };
          }
          if (aimedVoxelRef.current && isInteractiveBlock(aimedVoxelRef.current.hitBlock)) {
            return executePlace(aimedVoxelRef.current.point, aimedVoxelRef.current.normal, {
              allowInteractive: true,
              allowPlacement: false,
            });
          }

          // Scan nearby blocks around player within 3.5 blocks for supported interactive objects
          const p = playerPosRef.current;
          const currentChunks = chunksRef.current;
          let bestDistSq = 3.5 * 3.5;
          let bestTarget: { x: number; y: number; z: number } | null = null;
          const px0 = Math.round(p.x);
          const py0 = Math.round(p.y - 0.8);
          const pz0 = Math.round(p.z);

          for (let dx = -3; dx <= 3; dx++) {
            for (let dy = -3; dy <= 2; dy++) {
              const wy = py0 + dy;
              if (wy < 0 || wy >= WORLD_HEIGHT) continue;
              for (let dz = -3; dz <= 3; dz++) {
                const wx = px0 + dx;
                const wz = pz0 + dz;
                const cx = Math.floor(wx / CHUNK_SIZE);
                const cz = Math.floor(wz / CHUNK_SIZE);
                const chunk = currentChunks[`${cx},${cz}`];
                if (!chunk) continue;
                const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
                const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
                const blk = chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz];
                if (isInteractiveBlock(blk)) {
                  const dSq = (wx - p.x) * (wx - p.x) + (wy - (p.y - 0.8)) * (wy - (p.y - 0.8)) + (wz - p.z) * (wz - p.z);
                  if (dSq <= bestDistSq) {
                    bestDistSq = dSq;
                    bestTarget = { x: wx, y: wy, z: wz };
                  }
                }
              }
            }
          }

          if (bestTarget) {
            return executePlace(
              new THREE.Vector3(bestTarget.x, bestTarget.y, bestTarget.z),
              new THREE.Vector3(0, 1, 0),
              { allowInteractive: true, allowPlacement: false }
            );
          }

          if (FOOD_STATS[currentBlockRef.current] || currentBlockRef.current === BlockType.ENDER_EYE) {
            return executePlace(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(0, 1, 0), {
              allowInteractive: false,
              allowPlacement: true,
            });
          }

          return {
            ok: false,
            action: 'no_target',
            message: 'No supported interactive object nearby or in crosshair',
          };
        },
        getBlockAt: (rawX: number, rawY: number, rawZ: number): McpBlockInfo | null => {
          const wx = Math.round(rawX);
          const wy = Math.round(rawY);
          const wz = Math.round(rawZ);
          if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return null;

          const gm = gameModeRef.current;
          const modeAllowsBreak =
            gm !== 'adventure' && gm !== 'aventura' && gm !== 'spectator' && gm !== 'espectador';
          const beyondWorldBorder = Math.max(Math.abs(wx), Math.abs(wz)) >= 3000;

          if (wy < 0 || wy >= WORLD_HEIGHT) {
            return {
              x: wx,
              y: wy,
              z: wz,
              inBounds: false,
              chunkLoaded: false,
              beyondWorldBorder,
              id: BlockType.AIR,
              name: BLOCK_NAMES[BlockType.AIR] || 'Aire',
              solid: false,
              interactable: false,
              breakable: false,
              worldBreakable: false,
              liquid: false,
              hazard: false,
              hardnessMode: 'instant_engine_rule',
            };
          }

          const cx = Math.floor(wx / CHUNK_SIZE);
          const cz = Math.floor(wz / CHUNK_SIZE);
          const chunk = chunksRef.current[`${cx},${cz}`];
          let blk: BlockType = BlockType.AIR;
          let chunkLoaded = false;

          if (chunk) {
            chunkLoaded = true;
            const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
            blk = chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz] as BlockType;
          } else if (!beyondWorldBorder) {
            if (isFlatWorld) {
              blk = wy === 55 ? BlockType.GRASS : wy < 55 ? (wy === 0 ? BlockType.BEDROCK : BlockType.DIRT) : BlockType.AIR;
            } else {
              const h = getWorldHeight(wx, wz).h;
              blk = wy === 0 ? BlockType.BEDROCK : wy < h - 2 ? BlockType.STONE : wy < h ? BlockType.DIRT : wy === h ? BlockType.GRASS : BlockType.AIR;
            }
          }

          const worldBreakable =
            blk !== BlockType.AIR &&
            blk !== BlockType.BEDROCK &&
            blk !== BlockType.WATER &&
            blk !== BlockType.LAVA;
          const solid = chunkLoaded ? checkSolid(wx, wy, wz) : (blk !== BlockType.AIR && blk !== BlockType.WATER && blk !== BlockType.LAVA);
          const coordKey = `${wx},${wy},${wz}`;
          const properties: Record<string, any> = {};
          if (blk === BlockType.DOOR) {
            properties.open = Boolean(openDoorsRef.current[coordKey] || openDoorsRef.current[`${wx},${wy - 1},${wz}`]);
          } else if (blk === BlockType.BED || blk === BlockType.BED_HEAD) {
            properties.bedPart = blk === BlockType.BED_HEAD ? 'head' : 'foot';
            properties.occupiedByVillager = globalBedClaims.get(coordKey) || null;
          } else if (blk === BlockType.JUKEBOX) {
            properties.playingDisc = playingJukeboxesRef.current[coordKey] || null;
          } else if (blk === BlockType.WATER || blk === BlockType.LAVA) {
            properties.fluidLevel = fluidLevelRef.current.get(coordKey) ?? 0;
          }
          if (blockColorsRef.current[coordKey]) {
            properties.customColor = blockColorsRef.current[coordKey];
          }

          return {
            x: wx,
            y: wy,
            z: wz,
            inBounds: true,
            chunkLoaded,
            beyondWorldBorder,
            id: blk,
            name: BLOCK_NAMES[blk] || String(blk),
            solid,
            interactable: isInteractiveBlock(blk),
            breakable: worldBreakable && modeAllowsBreak && chunkLoaded,
            worldBreakable,
            liquid: blk === BlockType.WATER || blk === BlockType.LAVA,
            hazard: blk === BlockType.LAVA || blk === BlockType.FIRE || blk === BlockType.CACTUS,
            hardnessMode: 'instant_engine_rule',
            ...(Object.keys(properties).length > 0 ? { properties } : {}),
          };
        },
        breakBlock: (target?: { x?: number; y?: number; z?: number }): McpActionResult => {
          if (isSleepingRef.current) {
            return { ok: false, action: 'blocked', message: 'Cannot break blocks while sleeping' };
          }
          if (target && target.x !== undefined && target.y !== undefined && target.z !== undefined) {
            const tx = Math.round(Number(target.x));
            const ty = Math.round(Number(target.y));
            const tz = Math.round(Number(target.z));
            if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) {
              return { ok: false, action: 'invalid_coordinates', message: 'Invalid block coordinates' };
            }
            const res = executeBreak(new THREE.Vector3(tx, ty, tz), new THREE.Vector3(0, 0, 0), { skipEntityAssist: true });
            return {
              ...res,
              hardnessMode: 'instant_engine_rule',
            };
          }
          if (aimedVoxelRef.current) {
            const res = executeBreak(aimedVoxelRef.current.point, aimedVoxelRef.current.normal, { skipEntityAssist: true });
            return {
              ...res,
              hardnessMode: 'instant_engine_rule',
            };
          }
          return {
            ok: false,
            action: 'no_target',
            message: 'No target block in crosshair within 7.5 blocks',
            hardnessMode: 'instant_engine_rule',
          };
        },
        getNearbyEntities: (opts?: { radius?: number; maxCount?: number }) => {
          const p = playerPosRef.current;
          if (!p) return null;
          const radius = Math.max(1, Math.min(32, Number(opts?.radius ?? 16)));
          const maxCount = Math.max(1, Math.min(40, Math.floor(Number(opts?.maxCount ?? 24))));
          const yawRad = playerPoseRef?.current?.yaw ?? 0;
          const fwdX = -Math.sin(yawRad);
          const fwdZ = -Math.cos(yawRad);
          const rightX = Math.cos(yawRad);
          const rightZ = -Math.sin(yawRad);

          const classifyEntity = (t: EntityType): 'hostile' | 'passive' | 'neutral' | 'projectile' => {
            if (t === EntityType.ARROW) return 'projectile';
            const match = SPAWN_EGG_LIST.find((e) => e.entityType === t);
            return match ? match.group : 'neutral';
          };

          const toCompass = (dx: number, dz: number): string => {
            if (Math.hypot(dx, dz) < 0.25) return 'here';
            const angle = (Math.atan2(dx, -dz) * 180) / Math.PI;
            const norm = ((angle % 360) + 360) % 360;
            const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
            return dirs[Math.round(norm / 45) % 8];
          };

          const toRelative = (dx: number, dy: number, dz: number): string => {
            const horiz = Math.hypot(dx, dz);
            if (horiz < 0.4) {
              if (dy > 0.7) return 'above';
              if (dy < -0.7) return 'below';
              return 'here';
            }
            const fDot = (dx * fwdX + dz * fwdZ) / horiz;
            const rDot = (dx * rightX + dz * rightZ) / horiz;
            const fb = fDot > 0.38 ? 'front' : fDot < -0.38 ? 'back' : '';
            const lr = rDot > 0.38 ? 'right' : rDot < -0.38 ? 'left' : '';
            const dir = fb && lr ? `${fb}-${lr}` : fb || lr || 'near';
            if (dy > 1.5) return `${dir}-above`;
            if (dy < -1.5) return `${dir}-below`;
            return dir;
          };

          const radiusSq = radius * radius;
          const list: McpEntityInfo[] = [];
          const allBuckets = Object.values(entitiesRef.current || {});
          for (const bucket of allBuckets) {
            if (!Array.isArray(bucket)) continue;
            for (const ent of bucket) {
              if (!ent || !ent.pos) continue;
              const dx = ent.pos.x - p.x;
              const dy = ent.pos.y - p.y;
              const dz = ent.pos.z - p.z;
              const dSq = dx * dx + dy * dy + dz * dz;
              if (dSq > radiusSq) continue;
              const meta = globalEntityMeta.get(ent.id);
              const maxHp = meta ? meta.maxHealth : getMaxEntityHealth(ent.type);
              const hp = meta ? meta.getHealth() : maxHp;
              list.push({
                id: ent.id,
                type: ent.type,
                classification: classifyEntity(ent.type),
                position: {
                  x: Number(ent.pos.x.toFixed(2)),
                  y: Number(ent.pos.y.toFixed(2)),
                  z: Number(ent.pos.z.toFixed(2)),
                },
                distance: Number(Math.sqrt(dSq).toFixed(2)),
                horizontalDistance: Number(Math.hypot(dx, dz).toFixed(2)),
                direction: {
                  compass: toCompass(dx, dz),
                  relative: toRelative(dx, dy, dz),
                },
                health: Number(hp.toFixed(1)),
                maxHealth: maxHp,
                behavior: meta ? meta.getBehavior() : (ent.type === EntityType.ARROW ? 'flying' : 'unknown'),
                interactable: false,
              });
            }
          }

          list.sort((a, b) => a.distance - b.distance);
          return {
            radius,
            count: Math.min(list.length, maxCount),
            entities: list.slice(0, maxCount),
          };
        },
        observeEnvironment: (opts?: { radius?: number; maxBlocks?: number; maxEntities?: number }): McpEnvironmentObservation | null => {
          const p = playerPosRef.current;
          if (!p) return null;
          const radius = Math.max(2, Math.min(10, Math.round(Number(opts?.radius ?? 6))));
          const maxBlocks = Math.max(5, Math.min(40, Math.round(Number(opts?.maxBlocks ?? 24))));
          const maxEntities = Math.max(1, Math.min(20, Math.round(Number(opts?.maxEntities ?? 10))));

          const yawRad = playerPoseRef?.current?.yaw ?? 0;
          const fwdX = -Math.sin(yawRad);
          const fwdZ = -Math.cos(yawRad);
          const rightX = Math.cos(yawRad);
          const rightZ = -Math.sin(yawRad);
          const formatDir = (dx: number, dy: number, dz: number): string => {
            const horiz = Math.hypot(dx, dz);
            const compass = horiz < 0.25
              ? 'here'
              : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((Math.atan2(dx, -dz) * 180) / Math.PI % 360) + 360) % 360 / 45) % 8];
            let rel = 'here';
            if (horiz >= 0.4) {
              const fDot = (dx * fwdX + dz * fwdZ) / horiz;
              const rDot = (dx * rightX + dz * rightZ) / horiz;
              const fb = fDot > 0.38 ? 'front' : fDot < -0.38 ? 'back' : '';
              const lr = rDot > 0.38 ? 'right' : rDot < -0.38 ? 'left' : '';
              rel = fb && lr ? `${fb}-${lr}` : fb || lr || 'near';
            } else if (dy > 0.7) rel = 'above';
            else if (dy < -0.7) rel = 'below';
            return `${rel} (${compass})`;
          };

          const notableIds = new Set<number>([
            BlockType.LOG, BlockType.CHERRY_LOG, BlockType.DARK_LOG, BlockType.GREY_LOG,
            BlockType.WOOD, BlockType.CHERRY_WOOD, BlockType.GREY_WOOD,
            BlockType.COAL_ORE, BlockType.IRON_ORE, BlockType.GOLD_ORE,
            BlockType.REDSTONE_ORE, BlockType.DIAMOND_ORE, BlockType.COPPER_ORE,
            BlockType.NETHER_QUARTZ_ORE, BlockType.SULFUR,
            BlockType.SUGAR_CANE, BlockType.BAMBOO, BlockType.OBSIDIAN, BlockType.GLOWSTONE,
          ]);

          const interactiveObjects: McpEnvironmentObservation['interactiveObjects'] = [];
          const resourcesAndNotableBlocks: McpEnvironmentObservation['resourcesAndNotableBlocks'] = [];
          const obstacles: McpEnvironmentObservation['obstacles'] = [];
          const waterAndHazards: McpEnvironmentObservation['waterAndHazards'] = [];
          const seenTypesCount = new Map<number, number>();

          const currentChunks = chunksRef.current;
          const px0 = Math.round(p.x);
          const py0 = Math.round(p.y - 0.8);
          const pz0 = Math.round(p.z);
          const ySpan = Math.min(5, radius);

          for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
              const wx = px0 + dx;
              const wz = pz0 + dz;
              const cx = Math.floor(wx / CHUNK_SIZE);
              const cz = Math.floor(wz / CHUNK_SIZE);
              const chunk = currentChunks[`${cx},${cz}`];
              if (!chunk) continue;
              const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const colBase = (lx * CHUNK_SIZE * WORLD_HEIGHT) + lz;

              for (let dy = -ySpan; dy <= ySpan; dy++) {
                const wy = py0 + dy;
                if (wy < 0 || wy >= WORLD_HEIGHT) continue;
                const blk = chunk[colBase + (wy * CHUNK_SIZE)] as BlockType;
                if (blk === BlockType.AIR) continue;

                const rdx = wx - p.x;
                const rdy = wy - p.y;
                const rdz = wz - p.z;
                const dist = Number(Math.hypot(rdx, rdy, rdz).toFixed(2));
                if (dist > radius + 1.5) continue;
                const name = BLOCK_NAMES[blk] || String(blk);
                const direction = formatDir(rdx, rdy, rdz);
                const position = { x: wx, y: wy, z: wz };

                if (isInteractiveBlock(blk)) {
                  interactiveObjects.push({ id: blk, name, position, distance: dist, direction });
                } else if (notableIds.has(blk)) {
                  const cnt = seenTypesCount.get(blk) || 0;
                  if (cnt < 6) {
                    seenTypesCount.set(blk, cnt + 1);
                    resourcesAndNotableBlocks.push({ id: blk, name, position, distance: dist, direction });
                  }
                }

                if (
                  blk === BlockType.WATER ||
                  blk === BlockType.LAVA ||
                  blk === BlockType.FIRE ||
                  blk === BlockType.CACTUS ||
                  blk === BlockType.PORTAL ||
                  blk === BlockType.END_PORTAL
                ) {
                  const kind =
                    blk === BlockType.WATER ? 'water' :
                    blk === BlockType.LAVA ? 'lava' :
                    blk === BlockType.FIRE ? 'fire' :
                    blk === BlockType.CACTUS ? 'cactus' : 'portal';
                  waterAndHazards.push({ kind, name, position, distance: dist, direction });
                }

                // Immediate body/head obstacles within 2.5 horizontal blocks
                if (
                  Math.hypot(wx - p.x, wz - p.z) <= 2.5 &&
                  wy >= Math.floor(p.y - 1.2) &&
                  wy <= Math.ceil(p.y + 0.5) &&
                  checkSolid(wx, wy, wz)
                ) {
                  obstacles.push({ id: blk, name, position, distance: dist, direction });
                }
              }
            }
          }

          if (Math.max(Math.abs(p.x), Math.abs(p.z)) >= 2950) {
            waterAndHazards.push({
              kind: 'void_edge',
              name: 'World Void Border (3000)',
              position: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) },
              distance: Number(Math.max(0, 3000 - Math.max(Math.abs(p.x), Math.abs(p.z))).toFixed(2)),
              direction: 'border',
            });
          }

          interactiveObjects.sort((a, b) => a.distance - b.distance);
          resourcesAndNotableBlocks.sort((a, b) => a.distance - b.distance);
          obstacles.sort((a, b) => a.distance - b.distance);
          waterAndHazards.sort((a, b) => a.distance - b.distance);

          const dim: 'overworld' | 'nether' | 'end' =
            activeDimension === 'nether' || activeDimension === 'end' ? activeDimension : 'overworld';
          const { seed } = getNoiseForWorld(activeWorldId);
          const sampleElevation = (sx: number, sz: number) => {
            if (isFlatWorld) return { h: 55, biome: 'flat' };
            if (dim === 'nether') return { h: 60, biome: 'nether' };
            if (dim === 'end') return { h: 60, biome: 'end' };
            return getWorldHeight(sx, sz);
          };
          const hereTerrain = sampleElevation(px0, pz0);

          const nearbyStructures: McpEnvironmentObservation['nearbyStructures'] = [];
          if (dim === 'overworld') {
            const pcx = Math.floor(px0 / CHUNK_SIZE);
            const pcz = Math.floor(pz0 / CHUNK_SIZE);
            const baseVgx = Math.floor(pcx / 3);
            const baseVgz = Math.floor(pcz / 3);
            for (let dvx = -1; dvx <= 1; dvx++) {
              for (let dvz = -1; dvz <= 1; dvz++) {
                const centerCx = (baseVgx + dvx) * 3 + 1;
                const centerCz = (baseVgz + dvz) * 3 + 1;
                const vInfo = getVillageLayoutInfo(centerCx, centerCz, seed, isFlatWorld, dim);
                if (!vInfo) continue;
                const vx = vInfo.ox + 8;
                const vz = vInfo.oz + 8;
                const dist = Number(Math.hypot(vx - p.x, vz - p.z).toFixed(1));
                if (dist <= 160) {
                  nearbyStructures.push({
                    type: 'village',
                    name: vInfo.isDesert ? 'Desert Village' : 'Village',
                    position: { x: vx, y: vInfo.villageY, z: vz },
                    distance: dist,
                    direction: formatDir(vx - p.x, vInfo.villageY - p.y, vz - p.z),
                  });
                }
              }
            }
            const sh = locateNearestStronghold(p.x, p.z, seed);
            if (sh.distance <= 350) {
              nearbyStructures.push({
                type: 'stronghold',
                name: 'Stronghold Portal Room',
                position: { x: sh.wx, y: sh.wy, z: sh.wz },
                distance: Number(sh.distance.toFixed(1)),
                direction: formatDir(sh.wx - p.x, sh.wy - p.y, sh.wz - p.z),
                estimated: true,
              });
            }
            nearbyStructures.sort((a, b) => a.distance - b.distance);
          }

          const entityRes = voxelActionsRef?.current?.getNearbyEntities?.({
            radius: Math.max(12, radius * 2),
            maxCount: maxEntities,
          });
          const aimed = aimedVoxelRef.current;

          return {
            playerPosition: {
              x: Number(p.x.toFixed(2)),
              y: Number(p.y.toFixed(2)),
              z: Number(p.z.toFixed(2)),
              displayY: Number((p.y - 55).toFixed(2)),
            },
            dimension: dim,
            gameMode: gameModeRef.current,
            radius,
            terrain: {
              groundY: hereTerrain.h,
              biome: hereTerrain.biome,
              elevationAround: {
                north: sampleElevation(px0, pz0 - 4).h,
                south: sampleElevation(px0, pz0 + 4).h,
                east: sampleElevation(px0 + 4, pz0).h,
                west: sampleElevation(px0 - 4, pz0).h,
              },
            },
            crosshairTarget: aimed
              ? {
                  hitBlockId: aimed.hitBlock,
                  hitBlockName: BLOCK_NAMES[aimed.hitBlock] || String(aimed.hitBlock),
                  hitPos: { x: aimed.hitX, y: aimed.hitY, z: aimed.hitZ },
                  placePos: { x: aimed.placeX, y: aimed.placeY, z: aimed.placeZ },
                  distance: Number(Math.hypot(aimed.hitX - p.x, aimed.hitY - p.y, aimed.hitZ - p.z).toFixed(2)),
                  interactive: isInteractiveBlock(aimed.hitBlock),
                }
              : null,
            interactiveObjects: interactiveObjects.slice(0, maxBlocks),
            resourcesAndNotableBlocks: resourcesAndNotableBlocks.slice(0, maxBlocks),
            obstacles: obstacles.slice(0, 12),
            waterAndHazards: waterAndHazards.slice(0, 12),
            nearbyEntities: entityRes ? entityRes.entities : [],
            nearbyDrops: (worldDropsRef.current || [])
              .map((d) => ({
                id: d.id,
                blockType: d.blockType,
                name: BLOCK_NAMES[d.blockType] || String(d.blockType),
                count: d.count,
                position: { x: Number(d.x.toFixed(2)), y: Number(d.y.toFixed(2)), z: Number(d.z.toFixed(2)) },
                distance: Number(Math.hypot(d.x - p.x, d.y - (p.y - 0.8), d.z - p.z).toFixed(2)),
              }))
              .filter((d) => d.distance <= Math.max(12, radius * 2))
              .sort((a, b) => a.distance - b.distance)
              .slice(0, 16),
            nearbyStructures: nearbyStructures.slice(0, 5),
          };
        },
        getSurvivalStatus: (): McpSurvivalStatus | null => {
          const p = playerPosRef.current;
          if (!p) return null;
          const flags = playerRuntimeFlagsRef.current;
          const environmentalDangers: McpSurvivalStatus['environmentalDangers'] = [];
          const warnings: string[] = [];

          const health = Math.ceil(gameState.health);
          const food = Math.ceil(gameState.food);
          const air = Math.ceil(gameState.air);
          const dim: 'overworld' | 'nether' | 'end' =
            activeDimension === 'nether' || activeDimension === 'end' ? activeDimension : 'overworld';

          if (health <= 0) warnings.push('player_dead');
          else if (health <= 6) warnings.push('low_health');
          if (food <= 0) warnings.push('starving');
          else if (food <= 6) warnings.push('low_food');
          if (gameState.isUnderwater) {
            warnings.push('underwater');
            if (air <= 6 && !gameState.aquaticPerk) warnings.push('drowning_low_air');
          }
          if (flags.isFalling) {
            warnings.push('falling');
            environmentalDangers.push({ kind: 'falling', detail: `Vertical velocity ${flags.velocityY.toFixed(2)}` });
          }

          if (p.y < 2 || Math.max(Math.abs(p.x), Math.abs(p.z)) >= 2990) {
            warnings.push('void_danger');
            environmentalDangers.push({ kind: 'void', detail: 'Near void height or 3000-block world border' });
          }

          const currentChunks = chunksRef.current;
          const px0 = Math.round(p.x);
          const py0 = Math.round(p.y - 0.8);
          const pz0 = Math.round(p.z);
          let foundLava = false;
          let foundFire = false;
          let foundCactus = false;
          for (let dx = -2; dx <= 2; dx++) {
            for (let dy = -2; dy <= 2; dy++) {
              const wy = py0 + dy;
              if (wy < 0 || wy >= WORLD_HEIGHT) continue;
              for (let dz = -2; dz <= 2; dz++) {
                const wx = px0 + dx;
                const wz = pz0 + dz;
                const chunk = currentChunks[`${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`];
                if (!chunk) continue;
                const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
                const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
                const blk = chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz];
                if (blk === BlockType.LAVA && !foundLava) {
                  foundLava = true;
                  warnings.push('lava_nearby');
                  environmentalDangers.push({ kind: 'lava', detail: `Lava at (${wx}, ${wy}, ${wz})`, distance: Number(Math.hypot(wx - p.x, wy - p.y, wz - p.z).toFixed(2)) });
                } else if (blk === BlockType.FIRE && !foundFire) {
                  foundFire = true;
                  warnings.push('fire_nearby');
                  environmentalDangers.push({ kind: 'fire', detail: `Fire at (${wx}, ${wy}, ${wz})`, distance: Number(Math.hypot(wx - p.x, wy - p.y, wz - p.z).toFixed(2)) });
                } else if (blk === BlockType.CACTUS && !foundCactus) {
                  foundCactus = true;
                  warnings.push('cactus_nearby');
                  environmentalDangers.push({ kind: 'cactus', detail: `Cactus at (${wx}, ${wy}, ${wz})`, distance: Number(Math.hypot(wx - p.x, wy - p.y, wz - p.z).toFixed(2)) });
                }
              }
            }
          }

          const hostileTypes = new Set(SPAWN_EGG_LIST.filter((e) => e.group === 'hostile').map((e) => e.entityType));
          let nearestHostile: { type: string; distance: number } | null = null;
          for (const bucket of Object.values(entitiesRef.current || {})) {
            if (!Array.isArray(bucket)) continue;
            for (const ent of bucket) {
              if (!ent || !ent.pos || !hostileTypes.has(ent.type)) continue;
              const d = Math.hypot(ent.pos.x - p.x, ent.pos.y - p.y, ent.pos.z - p.z);
              if (d <= 8 && (!nearestHostile || d < nearestHostile.distance)) {
                nearestHostile = { type: ent.type, distance: Number(d.toFixed(2)) };
              }
            }
          }
          if (nearestHostile) {
            warnings.push('hostile_mob_nearby');
            environmentalDangers.push({
              kind: 'hostile_mob',
              detail: `${nearestHostile.type} within ${nearestHostile.distance} blocks`,
              distance: nearestHostile.distance,
            });
          }

          return {
            health,
            exactHealth: Number(gameState.health.toFixed(2)),
            maxHealth: 20,
            food,
            maxFood: 20,
            air,
            maxAir: 20,
            armor: null,
            armorSupported: false,
            aquaticPerk: gameState.aquaticPerk,
            isRegenerating: gameState.isRegenerating,
            isAlive: gameState.health > 0,
            isInWater: gameState.isInWater,
            isUnderwater: gameState.isUnderwater,
            isFalling: flags.isFalling,
            isGrounded: flags.isGrounded,
            isFlying: flags.isFlying,
            isSleeping: isSleepingRef.current,
            velocityY: Number(flags.velocityY.toFixed(3)),
            gameMode: gameModeRef.current,
            dimension: dim,
            environmentalDangers,
            warnings,
          };
        },
        hasNearbyBlock: (blockType: BlockType, radius = 5): boolean => {
          const p = playerPosRef.current;
          if (!p) return false;
          const r = Math.max(1, Math.min(8, Math.round(radius)));
          const px0 = Math.round(p.x);
          const py0 = Math.round(p.y - 0.8);
          const pz0 = Math.round(p.z);
          const currentChunks = chunksRef.current;
          for (let dx = -r; dx <= r; dx++) {
            for (let dy = -r; dy <= r; dy++) {
              const wy = py0 + dy;
              if (wy < 0 || wy >= WORLD_HEIGHT) continue;
              for (let dz = -r; dz <= r; dz++) {
                const wx = px0 + dx;
                const wz = pz0 + dz;
                const chunk = currentChunks[`${Math.floor(wx / CHUNK_SIZE)},${Math.floor(wz / CHUNK_SIZE)}`];
                if (!chunk) continue;
                const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
                const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
                if (chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz] === blockType) {
                  if (Math.hypot(wx - p.x, wy - p.y, wz - p.z) <= radius) {
                    return true;
                  }
                }
              }
            }
          }
          return false;
        },
        placeBlockAt: (opts): McpActionResult => {
          if (isSleepingRef.current) {
            return { ok: false, action: 'blocked', message: 'Cannot place blocks while sleeping' };
          }
          const gm = gameModeRef.current;
          if (gm === 'adventure' || gm === 'aventura' || gm === 'spectator' || gm === 'espectador') {
            return { ok: false, action: 'place_blocked', message: `Cannot place blocks in ${gm} mode` };
          }
          const wx = Math.round(Number(opts.x));
          const wy = Math.round(Number(opts.y));
          const wz = Math.round(Number(opts.z));
          if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
            return { ok: false, action: 'invalid_coordinates', message: 'Invalid block coordinates' };
          }
          if (wy < 0 || wy >= WORLD_HEIGHT || Math.max(Math.abs(wx), Math.abs(wz)) >= 3000) {
            return { ok: false, action: 'out_of_bounds', message: 'Coordinates out of world bounds' };
          }

          const p = playerPosRef.current;
          if (Math.hypot(wx - p.x, wy - (p.y - 0.8), wz - p.z) > 7.5) {
            return { ok: false, action: 'out_of_reach', message: 'Target is out of reach (>7.5 blocks)' };
          }

          let blockToPlace: BlockType = currentBlockRef.current;
          if (opts.blockId !== undefined && Number.isFinite(Number(opts.blockId))) {
            blockToPlace = Number(opts.blockId) as BlockType;
          } else if (typeof opts.blockName === 'string' && opts.blockName.trim()) {
            const q = opts.blockName.trim().toLowerCase();
            let foundId: BlockType | null = null;
            for (const [k, v] of Object.entries(BlockType)) {
              if (typeof v !== 'number') continue;
              const bName = (BLOCK_NAMES[v] || '').toLowerCase();
              if (bName === q || k.toLowerCase() === q) {
                foundId = v as BlockType;
                break;
              }
            }
            if (foundId === null) {
              for (const [k, v] of Object.entries(BlockType)) {
                if (typeof v !== 'number') continue;
                const bName = (BLOCK_NAMES[v] || '').toLowerCase();
                if (bName.includes(q) || k.toLowerCase().includes(q)) {
                  foundId = v as BlockType;
                  break;
                }
              }
            }
            if (foundId === null) {
              return { ok: false, action: 'unknown_block', message: `Unknown blockName "${opts.blockName}"` };
            }
            blockToPlace = foundId;
          }

          if (!blockToPlace || (blockToPlace as number) === BlockType.AIR || isNonPlaceableItem(blockToPlace) || SPAWN_EGG_BY_BLOCK[blockToPlace]) {
            return { ok: false, action: 'place_blocked', message: `${BLOCK_NAMES[blockToPlace] || blockToPlace} is not a placeable block` };
          }

          const isSurvival = gm === 'survival' || gm === 'supervivencia';
          const curQty = isSurvival ? ((survivalInventoryRef.current || {})[blockToPlace] || 0) : Infinity;
          if (isSurvival && curQty <= 0) {
            return {
              ok: false,
              action: 'out_of_inventory',
              message: `Out of ${BLOCK_NAMES[blockToPlace] || blockToPlace} in survival inventory`,
            };
          }

          // Check player AABB overlap so agent does not suffocate player
          const pMinX = p.x - 0.28, pMaxX = p.x + 0.28;
          const pMinY = p.y - 1.48, pMaxY = p.y + 0.22;
          const pMinZ = p.z - 0.28, pMaxZ = p.z + 0.28;
          const overlapsPlayer =
            wx + 0.5 > pMinX && wx - 0.5 < pMaxX &&
            wy + 0.5 > pMinY && wy - 0.5 < pMaxY &&
            wz + 0.5 > pMinZ && wz - 0.5 < pMaxZ;
          if (overlapsPlayer) {
            return { ok: false, action: 'place_blocked', message: 'Target coordinate overlaps player body' };
          }

          const cx = Math.floor(wx / CHUNK_SIZE);
          const cz = Math.floor(wz / CHUNK_SIZE);
          const k = `${cx},${cz}`;
          const baseChunk = chunksRef.current[k];
          if (!baseChunk) {
            return { ok: false, action: 'chunk_unloaded', message: 'Target chunk is not loaded' };
          }

          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
          const existingBlk = baseChunk[idx] as BlockType;
          const allowFluid = opts.allowReplaceFluid !== false;
          if (existingBlk !== BlockType.AIR && !(allowFluid && (existingBlk === BlockType.WATER || existingBlk === BlockType.LAVA))) {
            return {
              ok: false,
              action: 'place_blocked',
              message: `Position (${wx}, ${wy}, ${wz}) is occupied by ${BLOCK_NAMES[existingBlk] || existingBlk}`,
            };
          }

          const mutated = new Uint8Array(baseChunk);
          mutated[idx] = blockToPlace;
          chunksRef.current[k] = mutated;
          savedChunksRef.current[k] = mutated;
          setChunks((prev) => ({ ...prev, [k]: mutated }));

          if (editsRef.current) {
            editsRef.current[`${wx},${wy},${wz}`] = blockToPlace;
          }

          if (isSurvival) {
            // Keep survivalInventoryRef synchronously accurate for multi-block sequences
            const nextInvMap = { ...(survivalInventoryRef.current || {}) };
            const rem = Math.max(0, (nextInvMap[blockToPlace] || 0) - 1);
            if (rem <= 0) delete nextInvMap[blockToPlace];
            else nextInvMap[blockToPlace] = rem;
            survivalInventoryRef.current = nextInvMap;

            // handleBlockEdit deducts only when currentBlock === blockToPlace; deduct explicitly otherwise
            if (blockToPlace !== currentBlockRef.current && onUpdateSurvivalInventoryRef.current) {
              onUpdateSurvivalInventoryRef.current((prev) => {
                const next = { ...prev };
                const r = (next[blockToPlace] || 0) - 1;
                if (r <= 0) delete next[blockToPlace];
                else next[blockToPlace] = r;
                return next;
              });
            }
          }

          if (onBlockEditRef.current) {
            onBlockEditRef.current(wx, wy, wz, blockToPlace, existingBlk);
          }

          playPlaceSound(blockToPlace);
          return {
            ok: true,
            action: 'place_block_at',
            position: { x: wx, y: wy, z: wz },
            placedBlock: { id: blockToPlace, name: BLOCK_NAMES[blockToPlace] || String(blockToPlace) },
            previousBlock: { id: existingBlk, name: BLOCK_NAMES[existingBlk] || String(existingBlk) },
            message: `Placed ${BLOCK_NAMES[blockToPlace] || 'block'} at (${wx}, ${wy}, ${wz})`,
          };
        },
        getBlockNeighbors: (rawX: number, rawY: number, rawZ: number, includeDiagonals = false) => {
          const getBlk = voxelActionsRef.current?.getBlockAt;
          if (!getBlk) return null;
          const cx = Math.round(rawX);
          const cy = Math.round(rawY);
          const cz = Math.round(rawZ);
          const center = getBlk(cx, cy, cz);
          if (!center) return null;

          const cardinals: Array<{ dx: number; dy: number; dz: number; relation: string }> = [
            { dx: 0, dy: 1, dz: 0, relation: 'above' },
            { dx: 0, dy: -1, dz: 0, relation: 'below' },
            { dx: 0, dy: 0, dz: -1, relation: 'north' },
            { dx: 0, dy: 0, dz: 1, relation: 'south' },
            { dx: 1, dy: 0, dz: 0, relation: 'east' },
            { dx: -1, dy: 0, dz: 0, relation: 'west' },
          ];
          const dirs = [...cardinals];
          if (includeDiagonals) {
            for (let dx = -1; dx <= 1; dx++) {
              for (let dy = -1; dy <= 1; dy++) {
                for (let dz = -1; dz <= 1; dz++) {
                  if (dx === 0 && dy === 0 && dz === 0) continue;
                  if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1) continue;
                  const parts: string[] = [];
                  if (dy > 0) parts.push('up');
                  if (dy < 0) parts.push('down');
                  if (dz < 0) parts.push('north');
                  if (dz > 0) parts.push('south');
                  if (dx > 0) parts.push('east');
                  if (dx < 0) parts.push('west');
                  dirs.push({ dx, dy, dz, relation: `diag_${parts.join('_')}` });
                }
              }
            }
          }

          const neighbors: Array<{ offset: { dx: number; dy: number; dz: number }; relation: string; block: McpBlockInfo }> = [];
          for (const d of dirs) {
            const b = getBlk(cx + d.dx, cy + d.dy, cz + d.dz);
            if (b) {
              neighbors.push({ offset: { dx: d.dx, dy: d.dy, dz: d.dz }, relation: d.relation, block: b });
            }
          }
          return { center, neighbors };
        },
        interactAt: (rawX: number, rawY: number, rawZ: number, maxReach = 7.5): McpActionResult => {
          if (isSleepingRef.current) {
            isSleepingRef.current = false;
            setIsSleeping(false);
            return { ok: true, action: 'wake_up', message: 'Woke up from bed' };
          }
          if (gameModeRef.current === 'spectator' || gameModeRef.current === 'espectador') {
            return { ok: false, action: 'blocked', message: 'Cannot interact in spectator mode' };
          }
          const wx = Math.round(rawX);
          const wy = Math.round(rawY);
          const wz = Math.round(rawZ);
          if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz) || wy < 0 || wy >= WORLD_HEIGHT) {
            return { ok: false, action: 'invalid_coordinates', message: 'Invalid block coordinates' };
          }
          const p = playerPosRef.current;
          const reach = Math.max(2, Math.min(8.5, Number(maxReach ?? 7.5)));
          if (Math.hypot(wx - p.x, wy - (p.y - 0.8), wz - p.z) > reach) {
            return { ok: false, action: 'out_of_reach', message: `Target is out of reach (>${reach} blocks)` };
          }
          const blkInfo = voxelActionsRef.current?.getBlockAt?.(wx, wy, wz);
          if (!blkInfo || !blkInfo.chunkLoaded) {
            return { ok: false, action: 'chunk_unloaded', message: 'Target chunk not loaded' };
          }
          if (!blkInfo.interactable) {
            return {
              ok: false,
              action: 'not_interactable',
              message: `Block ${blkInfo.name} at (${wx}, ${wy}, ${wz}) is not interactable`,
            };
          }
          return executePlace(
            new THREE.Vector3(wx, wy, wz),
            new THREE.Vector3(0, 1, 0),
            { allowInteractive: true, allowPlacement: false }
          );
        },
        findNearbyBlocks: (blockIds: BlockType[], radius = 12, maxCount = 24) => {
          const p = playerPosRef.current;
          if (!p || !Array.isArray(blockIds) || blockIds.length === 0) return [];
          const targetSet = new Set<number>(blockIds);
          const r = Math.max(1, Math.min(20, Math.round(radius)));
          const cap = Math.max(1, Math.min(60, Math.round(maxCount)));
          const px0 = Math.round(p.x);
          const py0 = Math.round(p.y - 0.8);
          const pz0 = Math.round(p.z);
          const currentChunks = chunksRef.current;
          const found: Array<{ id: BlockType; name: string; position: { x: number; y: number; z: number }; distance: number; key: string }> = [];

          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              const wx = px0 + dx;
              const wz = pz0 + dz;
              const cx = Math.floor(wx / CHUNK_SIZE);
              const cz = Math.floor(wz / CHUNK_SIZE);
              const chunk = currentChunks[`${cx},${cz}`];
              if (!chunk) continue;
              const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const colBase = (lx * CHUNK_SIZE * WORLD_HEIGHT) + lz;
              for (let dy = -Math.min(8, r); dy <= Math.min(8, r); dy++) {
                const wy = py0 + dy;
                if (wy < 0 || wy >= WORLD_HEIGHT) continue;
                const blk = chunk[colBase + (wy * CHUNK_SIZE)] as BlockType;
                if (targetSet.has(blk)) {
                  const dist = Number(Math.hypot(wx - p.x, wy - p.y, wz - p.z).toFixed(2));
                  found.push({
                    id: blk,
                    name: BLOCK_NAMES[blk] || String(blk),
                    position: { x: wx, y: wy, z: wz },
                    distance: dist,
                    key: `${activeDimension}:${wx},${wy},${wz}`,
                  });
                }
              }
            }
          }
          found.sort((a, b) => a.distance - b.distance);
          return found.slice(0, cap);
        },
        getReachablePositions: (radius = 3, maxCount = 32) => {
          const p = playerPosRef.current;
          const getBlk = voxelActionsRef.current?.getBlockAt;
          if (!p || !getBlk) return [];
          const r = Math.max(1, Math.min(6, Math.round(radius)));
          const cap = Math.max(4, Math.min(64, Math.round(maxCount)));
          const px0 = Math.round(p.x);
          const feetY = Math.round(p.y - 1.45);
          const pz0 = Math.round(p.z);
          const out: Array<{
            x: number;
            y: number;
            z: number;
            relation: string;
            canStand: boolean;
            canStepUp: boolean;
            dropDistance: number;
            hazard: boolean;
          }> = [];

          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              if (dx === 0 && dz === 0) continue;
              const wx = px0 + dx;
              const wz = pz0 + dz;
              let groundY = -1;
              let hazard = false;
              for (let dy = 2; dy >= -3; dy--) {
                const cy = feetY + dy;
                if (cy < 0 || cy >= WORLD_HEIGHT - 2) continue;
                const floor = getBlk(wx, cy - 1, wz);
                const feet = getBlk(wx, cy, wz);
                const head = getBlk(wx, cy + 1, wz);
                if (floor?.hazard || feet?.hazard || head?.hazard) {
                  hazard = true;
                }
                if (floor?.solid && !feet?.solid && !head?.solid) {
                  groundY = cy;
                  break;
                }
              }
              if (groundY >= 0) {
                const dropDistance = feetY - groundY;
                out.push({
                  x: wx,
                  y: groundY,
                  z: wz,
                  relation: `dx=${dx},dz=${dz}`,
                  canStand: !hazard && dropDistance <= 2 && dropDistance >= -1,
                  canStepUp: !hazard && groundY === feetY + 1,
                  dropDistance,
                  hazard,
                });
              }
            }
          }
          out.sort((a, b) => Math.hypot(a.x - px0, a.z - pz0) - Math.hypot(b.x - px0, b.z - pz0));
          return out.slice(0, cap);
        },
        getNearbyDrops: (opts?: { radius?: number; maxCount?: number }) => {
          const p = playerPosRef.current;
          if (!p) return [];
          const radius = Math.max(1, Math.min(32, Number(opts?.radius ?? 16)));
          const maxCount = Math.max(1, Math.min(48, Math.floor(Number(opts?.maxCount ?? 24))));
          return (worldDropsRef.current || [])
            .map((d) => ({
              id: d.id,
              blockType: d.blockType,
              name: BLOCK_NAMES[d.blockType] || String(d.blockType),
              count: d.count,
              position: { x: Number(d.x.toFixed(2)), y: Number(d.y.toFixed(2)), z: Number(d.z.toFixed(2)) },
              distance: Number(Math.hypot(d.x - p.x, d.y - (p.y - 0.8), d.z - p.z).toFixed(2)),
            }))
            .filter((d) => d.distance <= radius)
            .sort((a, b) => a.distance - b.distance)
            .slice(0, maxCount);
        },
        pickupNearbyDrops: (opts?: { radius?: number }) => {
          const p = playerPosRef.current;
          if (!p) return { ok: false, pickedCount: 0, items: [] };
          const radius = Math.max(1, Math.min(8, Number(opts?.radius ?? 3.5)));
          const remaining: WorldDropData[] = [];
          const picked: Array<{ blockType: number; name: string; count: number }> = [];
          let totalPicked = 0;
          for (const d of worldDropsRef.current || []) {
            const dist = Math.hypot(d.x - p.x, d.y - (p.y - 0.8), d.z - p.z);
            if (dist <= radius) {
              totalPicked += d.count;
              picked.push({
                blockType: d.blockType,
                name: BLOCK_NAMES[d.blockType] || String(d.blockType),
                count: d.count,
              });
              if (d.blockType === BlockType.CANDY_COIN_TOKEN) {
                playCandyCoinSound();
                onFindCandyCoinsRef.current?.(d.count * 5, 'Moneda de Caramelo recogida');
              } else {
                playDropPickupSound();
                onPickupWorldDropRef.current?.(d);
              }
            } else {
              remaining.push(d);
            }
          }
          if (picked.length > 0) {
            worldDropsRef.current = remaining;
            onWorldDropsChangeRef.current?.(remaining.map((r) => ({ ...r })));
          }
          return { ok: true, pickedCount: totalPicked, items: picked };
        },
        p2LookAround: (opts: { yawDeltaDeg?: number; pitchDeltaDeg?: number }) => {
          const res = player2Service.applyLookDelta(
            Number(opts?.yawDeltaDeg || 0),
            Number(opts?.pitchDeltaDeg || 0)
          );
          return {
            ok: true,
            target: 'player_2' as const,
            before: res.before,
            after: res.after,
          };
        },
        p2ResolveSpawnPosition: (): SafeSpawnResolution => {
          return resolveSafeSpawnNearPlayer1(playerPosRef.current, {
            checkSolid,
            isChunkLoaded: (cx, cz) => Boolean(chunksRef.current[`${cx},${cz}`]),
          });
        },
        p2BreakBlockAt: (opts: { x: number; y: number; z: number }): McpActionResult => {
          const p2 = player2Service.getSnapshot();
          if (!p2.joined) {
            return { ok: false, action: 'player2_not_joined', message: 'ChatGPT Player 2 is not in the active world' };
          }
          const gm = normalizeGameMode(gameModeRef.current);
          if (gm === 'spectator' || gm === 'adventure') {
            return { ok: false, action: 'break_blocked', message: `Cannot break blocks in ${gameModeRef.current} mode` };
          }
          const wx = Math.round(Number(opts?.x));
          const wy = Math.round(Number(opts?.y));
          const wz = Math.round(Number(opts?.z));
          if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
            return { ok: false, action: 'invalid_coordinates', message: 'Invalid target coordinates' };
          }
          if (wy < 0 || wy >= WORLD_HEIGHT || Math.max(Math.abs(wx), Math.abs(wz)) >= 3000) {
            return { ok: false, action: 'out_of_bounds', message: 'Target coordinates out of world bounds' };
          }
          const reachDist = Math.hypot(wx - p2.position.x, wy - (p2.position.y - 0.8), wz - p2.position.z);
          if (reachDist > 6.5) {
            return {
              ok: false,
              action: 'out_of_reach',
              message: `Block at (${wx}, ${wy}, ${wz}) is ${reachDist.toFixed(1)} blocks away from Player 2 (max 6.5)`,
            };
          }
          const cx = Math.floor(wx / CHUNK_SIZE);
          const cz = Math.floor(wz / CHUNK_SIZE);
          const k = `${cx},${cz}`;
          const baseChunk = chunksRef.current[k];
          if (!baseChunk) {
            return { ok: false, action: 'chunk_unloaded', message: 'Target chunk is not loaded' };
          }
          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
          const existingBlk = baseChunk[idx] as BlockType;
          if (existingBlk === BlockType.AIR) {
            return { ok: false, action: 'no_target', message: `Target (${wx}, ${wy}, ${wz}) is already Air` };
          }
          if (existingBlk === BlockType.BEDROCK) {
            return { ok: false, action: 'unbreakable', message: 'Bedrock cannot be broken' };
          }
          const mutated = new Uint8Array(baseChunk);
          mutated[idx] = BlockType.AIR;
          chunksRef.current[k] = mutated;
          savedChunksRef.current[k] = mutated;
          setChunks((prev) => ({ ...prev, [k]: mutated }));
          if (editsRef.current) {
            editsRef.current[`${wx},${wy},${wz}`] = BlockType.AIR;
          }
          if (chunksRef.current[k]?.[idx] !== BlockType.AIR) {
            return { ok: false, action: 'verification_failed', message: 'Chunk state did not confirm block removal' };
          }
          if (onBlockEditRef.current) {
            onBlockEditRef.current(wx, wy, wz, BlockType.AIR, existingBlk, true, true);
          }
          const drops = getBlockDrops(existingBlk);
          for (const d of drops) {
            player2Service.addInventoryItem(d.type, d.count);
          }
          player2Service.triggerAttackSwing();
          playBreakSound(existingBlk);
          const blkName = BLOCK_NAMES[existingBlk] || String(existingBlk);
          player2Service.recordMemory('interaction', `Broke ${blkName} at (${wx}, ${wy}, ${wz})`, true, { x: wx, y: wy, z: wz });
          return {
            ok: true,
            action: 'p2_break_block',
            position: { x: wx, y: wy, z: wz },
            brokenBlock: { id: existingBlk, name: blkName },
            message: `Player 2 broke ${blkName} at (${wx}, ${wy}, ${wz})`,
          };
        },
        p2PlaceBlockAt: (opts: {
          x: number;
          y: number;
          z: number;
          blockId?: number;
          blockName?: string;
          allowReplaceFluid?: boolean;
        }): McpActionResult => {
          const p2 = player2Service.getSnapshot();
          if (!p2.joined) {
            return { ok: false, action: 'player2_not_joined', message: 'ChatGPT Player 2 is not in the active world' };
          }
          const gm = normalizeGameMode(gameModeRef.current);
          if (gm === 'spectator' || gm === 'adventure') {
            return { ok: false, action: 'place_blocked', message: `Cannot place blocks in ${gameModeRef.current} mode` };
          }
          const wx = Math.round(Number(opts?.x));
          const wy = Math.round(Number(opts?.y));
          const wz = Math.round(Number(opts?.z));
          if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
            return { ok: false, action: 'invalid_coordinates', message: 'Invalid block coordinates' };
          }
          if (wy < 0 || wy >= WORLD_HEIGHT || Math.max(Math.abs(wx), Math.abs(wz)) >= 3000) {
            return { ok: false, action: 'out_of_bounds', message: 'Coordinates out of world bounds' };
          }
          const reachDist = Math.hypot(wx - p2.position.x, wy - (p2.position.y - 0.8), wz - p2.position.z);
          if (reachDist > 6.5) {
            return {
              ok: false,
              action: 'out_of_reach',
              message: `Target (${wx}, ${wy}, ${wz}) is ${reachDist.toFixed(1)} blocks away from Player 2 (max 6.5)`,
            };
          }
          const blockToPlace = player2Service.resolveBlockIdFromInventory({
            blockId: opts?.blockId,
            blockName: opts?.blockName,
          });
          if (!blockToPlace || (blockToPlace as number) === BlockType.AIR || isNonPlaceableItem(blockToPlace) || SPAWN_EGG_BY_BLOCK[blockToPlace]) {
            return {
              ok: false,
              action: 'place_blocked',
              message: `${opts?.blockName || blockToPlace || 'Item'} is not a placeable block`,
            };
          }
          const invEntry = p2.inventory.find((entry) => entry.id === blockToPlace);
          if (!invEntry || invEntry.count <= 0) {
            return {
              ok: false,
              action: 'out_of_inventory',
              message: `Player 2 has no ${BLOCK_NAMES[blockToPlace] || blockToPlace} in Player 2 inventory`,
            };
          }
          const p1 = playerPosRef.current;
          const overlapsP1 =
            wx + 0.5 > p1.x - 0.28 && wx - 0.5 < p1.x + 0.28 &&
            wy + 0.5 > p1.y - 1.48 && wy - 0.5 < p1.y + 0.22 &&
            wz + 0.5 > p1.z - 0.28 && wz - 0.5 < p1.z + 0.28;
          const overlapsP2 =
            wx + 0.5 > p2.position.x - 0.28 && wx - 0.5 < p2.position.x + 0.28 &&
            wy + 0.5 > p2.position.y - 1.48 && wy - 0.5 < p2.position.y + 0.22 &&
            wz + 0.5 > p2.position.z - 0.28 && wz - 0.5 < p2.position.z + 0.28;
          if (overlapsP1 || overlapsP2) {
            return {
              ok: false,
              action: 'place_blocked',
              message: overlapsP1 ? 'Target coordinate overlaps Player 1 body' : 'Target coordinate overlaps Player 2 body',
            };
          }
          const cx = Math.floor(wx / CHUNK_SIZE);
          const cz = Math.floor(wz / CHUNK_SIZE);
          const k = `${cx},${cz}`;
          const baseChunk = chunksRef.current[k];
          if (!baseChunk) {
            return { ok: false, action: 'chunk_unloaded', message: 'Target chunk is not loaded' };
          }
          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const idx = (lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz;
          const existingBlk = baseChunk[idx] as BlockType;
          const allowFluid = opts?.allowReplaceFluid !== false;
          if (existingBlk !== BlockType.AIR && !(allowFluid && (existingBlk === BlockType.WATER || existingBlk === BlockType.LAVA))) {
            return {
              ok: false,
              action: 'place_blocked',
              message: `Position (${wx}, ${wy}, ${wz}) is occupied by ${BLOCK_NAMES[existingBlk] || existingBlk}`,
            };
          }
          if (!player2Service.consumeInventoryItem(blockToPlace, 1)) {
            return {
              ok: false,
              action: 'out_of_inventory',
              message: `Failed to reserve ${BLOCK_NAMES[blockToPlace] || blockToPlace} from Player 2 inventory`,
            };
          }
          const mutated = new Uint8Array(baseChunk);
          mutated[idx] = blockToPlace;
          chunksRef.current[k] = mutated;
          savedChunksRef.current[k] = mutated;
          setChunks((prev) => ({ ...prev, [k]: mutated }));
          if (editsRef.current) {
            editsRef.current[`${wx},${wy},${wz}`] = blockToPlace;
          }
          if (chunksRef.current[k]?.[idx] !== blockToPlace) {
            return { ok: false, action: 'verification_failed', message: 'Chunk state did not confirm block placement' };
          }
          if (onBlockEditRef.current) {
            onBlockEditRef.current(wx, wy, wz, blockToPlace, existingBlk, true, true);
          }
          player2Service.triggerAttackSwing();
          playPlaceSound(blockToPlace);
          const placedName = BLOCK_NAMES[blockToPlace] || String(blockToPlace);
          player2Service.recordMemory('interaction', `Placed ${placedName} at (${wx}, ${wy}, ${wz})`, true, { x: wx, y: wy, z: wz });
          return {
            ok: true,
            action: 'p2_place_block',
            position: { x: wx, y: wy, z: wz },
            placedBlock: { id: blockToPlace, name: placedName },
            message: `Player 2 placed ${placedName} at (${wx}, ${wy}, ${wz})`,
          };
        },
        p2InteractAt: (opts: { x: number; y: number; z: number }): McpActionResult => {
          const p2 = player2Service.getSnapshot();
          if (!p2.joined) {
            return { ok: false, action: 'player2_not_joined', message: 'ChatGPT Player 2 is not in the active world' };
          }
          const gm = normalizeGameMode(gameModeRef.current);
          if (gm === 'spectator') {
            return { ok: false, action: 'blocked', message: 'Cannot interact in spectator mode' };
          }
          const wx = Math.round(Number(opts?.x));
          const wy = Math.round(Number(opts?.y));
          const wz = Math.round(Number(opts?.z));
          if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz) || wy < 0 || wy >= WORLD_HEIGHT) {
            return { ok: false, action: 'invalid_coordinates', message: 'Invalid block coordinates' };
          }
          const reachDist = Math.hypot(wx - p2.position.x, wy - (p2.position.y - 0.8), wz - p2.position.z);
          if (reachDist > 6.5) {
            return { ok: false, action: 'out_of_reach', message: `Target (${wx}, ${wy}, ${wz}) is > 6.5 blocks from Player 2` };
          }
          const cx = Math.floor(wx / CHUNK_SIZE);
          const cz = Math.floor(wz / CHUNK_SIZE);
          const k = `${cx},${cz}`;
          const chunk = chunksRef.current[k];
          if (!chunk) {
            return { ok: false, action: 'chunk_unloaded', message: 'Target chunk is not loaded' };
          }
          const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
          const blk = chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz] as BlockType;
          if (!isInteractiveBlock(blk)) {
            return {
              ok: false,
              action: 'not_interactable',
              message: `Block ${BLOCK_NAMES[blk] || blk} at (${wx}, ${wy}, ${wz}) is not interactable`,
            };
          }
          if (blk === BlockType.DOOR) {
            let doorBaseY = wy;
            if (wy > 0) {
              const idxBelow = (lx * CHUNK_SIZE * WORLD_HEIGHT) + ((wy - 1) * CHUNK_SIZE) + lz;
              if (chunk[idxBelow] === BlockType.DOOR) {
                doorBaseY = wy - 1;
              }
            }
            const doorKey = `${wx},${doorBaseY},${wz}`;
            const nextOpen = !openDoorsRef.current[doorKey];
            setOpenDoors((prev) => ({ ...prev, [doorKey]: nextOpen }));
            player2Service.triggerAttackSwing();
            playPlaceSound(BlockType.DOOR);
            player2Service.recordMemory(
              'interaction',
              `${nextOpen ? 'Opened' : 'Closed'} door at (${wx}, ${doorBaseY}, ${wz})`,
              true,
              { x: wx, y: doorBaseY, z: wz }
            );
            return {
              ok: true,
              action: 'p2_toggle_door',
              isOpen: nextOpen,
              position: { x: wx, y: doorBaseY, z: wz },
              message: `Player 2 ${nextOpen ? 'opened' : 'closed'} door at (${wx}, ${doorBaseY}, ${wz})`,
            };
          }
          player2Service.triggerAttackSwing();
          const blkName = BLOCK_NAMES[blk] || String(blk);
          player2Service.recordMemory('interaction', `Interacted with ${blkName} at (${wx}, ${wy}, ${wz})`, true, { x: wx, y: wy, z: wz });
          return {
            ok: true,
            action: 'p2_interact_block',
            position: { x: wx, y: wy, z: wz },
            block: { id: blk, name: blkName },
            message: `Player 2 interacted with ${blkName} at (${wx}, ${wy}, ${wz})`,
          };
        },
        p2AttackEntity: (opts?: { entityId?: string }): McpActionResult => {
          const p2 = player2Service.getSnapshot();
          if (!p2.joined) {
            return { ok: false, action: 'player2_not_joined', message: 'ChatGPT Player 2 is not in the active world' };
          }
          const reqId = typeof opts?.entityId === 'string' ? opts.entityId.trim() : '';
          let bestEntity: EntityData | null = null;
          let bestDist = 4.5;
          for (const bucket of Object.values(entitiesRef.current || {})) {
            if (!Array.isArray(bucket)) continue;
            for (const ent of bucket) {
              if (!ent || !ent.pos || ent.type === EntityType.ARROW) continue;
              if (reqId && ent.id !== reqId) continue;
              const d = Math.hypot(ent.pos.x - p2.position.x, ent.pos.y - p2.position.y, ent.pos.z - p2.position.z);
              if (d <= 4.5 && (!bestEntity || d < bestDist)) {
                bestEntity = ent;
                bestDist = d;
              }
            }
          }
          if (!bestEntity) {
            return {
              ok: false,
              action: 'no_target',
              message: reqId
                ? `Entity "${reqId}" not found within 4.5 blocks of Player 2`
                : 'No attackable entity within 4.5 blocks of Player 2',
            };
          }
          const didHit = hitEntityById(bestEntity.id, {
            damage: 4,
            attackerPos: p2.position,
            isCompanion: true,
          });
          if (!didHit) {
            return { ok: false, action: 'hit_rejected', message: `Entity ${bestEntity.id} could not be damaged` };
          }
          player2Service.triggerAttackSwing();
          playAttackSwingSound();
          player2Service.recordMemory(
            'combat',
            `Attacked ${bestEntity.type} (${bestEntity.id}) at ${bestDist.toFixed(1)}m`,
            true,
            bestEntity.pos
          );
          return {
            ok: true,
            action: 'p2_attack_entity',
            entityId: bestEntity.id,
            entityType: bestEntity.type,
            distance: Number(bestDist.toFixed(2)),
            message: `Player 2 struck ${bestEntity.type}`,
          };
        },
      };
    }
    return () => {
      if (voxelActionsRef) {
        voxelActionsRef.current = null;
      }
    };
  }, [voxelActionsRef, performMeleeAttack, executePlace, executeBreak, checkSolid, hitEntityById, isFlatWorld, externalMoveVectorRef, moveVector, playerPoseRef, isJumping, activeDimension]);

  const removeEntity = useCallback((id: string) => {
    if (villagerStatesRef.current[id]) {
      delete villagerStatesRef.current[id];
      emitVillagerStates();
    }
    setEntities(prev => {
      const next: Record<string, EntityData[]> = {};
      let changed = false;
      for (const k in prev) {
        if (!Object.prototype.hasOwnProperty.call(prev, k)) continue;
        const filtered = prev[k].filter(e => e.id !== id);
        if (filtered.length !== prev[k].length) {
          changed = true;
        }
        next[k] = filtered;
      }
      if (changed) {
        entitiesRef.current = next;
        return next;
      }
      return prev;
    });
  }, [emitVillagerStates]);

  const spawnArrow = useCallback((pos: { x: number, y: number, z: number }, dir: THREE.Vector3) => {
    const cx = Math.floor(pos.x / CHUNK_SIZE);
    const cz = Math.floor(pos.z / CHUNK_SIZE);
    const k = `${cx},${cz}`;

    const arrowId = `arrow_${Date.now()}_${Math.random()}`;
    const newArrow: EntityData = {
      id: arrowId,
      type: EntityType.ARROW,
      pos: { ...pos },
      rot: Math.atan2(dir.x, dir.z),
    };
    (newArrow as any).vx = dir.x * 12;
    (newArrow as any).vy = dir.y * 12 + 1.2;
    (newArrow as any).vz = dir.z * 12;
    (newArrow as any).life = 5.0;

    setEntities(prev => {
      const list = prev[k] || [];
      return {
        ...prev,
        [k]: [...list, newArrow]
      };
    });
  }, []);

  const handleInteraction = useCallback((pos: THREE.Vector3, normal: THREE.Vector3, clientX: number, clientY: number, button?: number) => {
    // Desktop Right-Click (button === 2): Place / Interact immediately
    if (button === 2) {
      if (pointerGestureRef.current?.timeoutId) {
        clearTimeout(pointerGestureRef.current.timeoutId);
      }
      pointerGestureRef.current = {
        startX: clientX,
        startY: clientY,
        point: pos.clone(),
        normal: normal.clone(),
        resolved: true,
        timeoutId: null
      };
      executePlace(pos, normal);
      return;
    }

    // Desktop Middle-Click (button === 1): Pick block
    if (button === 1) {
      executePick(pos, normal);
      pointerGestureRef.current = {
        startX: clientX,
        startY: clientY,
        point: pos.clone(),
        normal: normal.clone(),
        resolved: true,
        timeoutId: null
      };
      return;
    }

    const now = Date.now();
    if (lastTapRef.current && (now - lastTapRef.current.time < 280)) {
      if (pointerGestureRef.current?.timeoutId) {
        clearTimeout(pointerGestureRef.current.timeoutId);
      }
      executePick(pos, normal);
      pointerGestureRef.current = {
        startX: clientX,
        startY: clientY,
        point: pos.clone(),
        normal: normal.clone(),
        resolved: true,
        timeoutId: null
      };
      lastTapRef.current = null;
      return;
    }
    lastTapRef.current = { time: now, pos: pos.clone() };

    // Clear any previous scheduled breaker / progressive hold
    if (pointerGestureRef.current?.timeoutId) {
      clearTimeout(pointerGestureRef.current.timeoutId);
    }
    isHoldingBreakRef.current = false;

    const isSurvivalBreak = isInventoryDropMode(gameModeRef.current);
    const realmCfgNow = realmEditorConfigRef.current;
    const realmToolArmed = !!(realmCfgNow?.enabled && realmCfgNow.tool !== 'none');

    let tappedInteractive = false;
    {
      const probeTap = (off: number): BlockType => {
        const bx = Math.round(pos.x - normal.x * off);
        const by = Math.round(pos.y - normal.y * off);
        const bz = Math.round(pos.z - normal.z * off);
        if (by < 0 || by >= WORLD_HEIGHT) return BlockType.AIR;
        const tc = chunksRef.current[`${Math.floor(bx / CHUNK_SIZE)},${Math.floor(bz / CHUNK_SIZE)}`];
        if (!tc) return BlockType.AIR;
        const tlx = ((bx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const tlz = ((bz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        return tc[(tlx * CHUNK_SIZE * WORLD_HEIGHT) + (by * CHUNK_SIZE) + tlz] as BlockType;
      };
      let probedBlk = probeTap(0.1);
      if (probedBlk === BlockType.AIR) probedBlk = probeTap(0.02);
      tappedInteractive = isInteractiveBlock(probedBlk);

      if (isSurvivalBreak && !realmToolArmed && button === 0 && interactionModeRef.current === 'break') {
        const tappedBlk = probedBlk;
        if (!isInteractiveBlock(tappedBlk)) {
          // Immediate start of continuous progressive mining in break mode for non-interactive blocks;
          // interactive blocks (Chest, Furnace, Crafting Table, Door, Bed) defer to gesture so quick tap opens them.
          isHoldingBreakRef.current = true;
          pointerGestureRef.current = {
            startX: clientX,
            startY: clientY,
            point: pos.clone(),
            normal: normal.clone(),
            resolved: false,
            timeoutId: null,
          };
          return;
        }
      }
    }

    const timeoutId = setTimeout(() => {
      if (pointerGestureRef.current && !pointerGestureRef.current.resolved) {
        if (isSurvivalBreak && !realmToolArmed) {
          // Hold-to-break in Survival enters continuous progressive mining instead of instant pop
          isHoldingBreakRef.current = true;
        } else {
          pointerGestureRef.current.resolved = true;
          executeBreak(pointerGestureRef.current.point, pointerGestureRef.current.normal);
        }
      }
    }, tappedInteractive ? 420 : (isSurvivalBreak ? 180 : 240));

    pointerGestureRef.current = {
      startX: clientX,
      startY: clientY,
      point: pos.clone(),
      normal: normal.clone(),
      resolved: false,
      timeoutId
    };
  }, [executeBreak, executePick, executePlace]);

  const isSoftwareGL = useMemo(() => detectSoftwareGL(), []);
  const renderBudget = useMemo(() => {
    const isPs4 = typeof navigator !== 'undefined' && /PlayStation\s*4|\bPS4\b/i.test(navigator.userAgent || '');
    const baseDpr =
      isSoftwareGL || ultraOptimization
        ? 0.75
        : isPs4
          ? 1
          : Math.max(0.65, Math.min(1.25, perfConfig?.resolutionScale ?? (perfConfig?.effectsQuality === 'high' ? 1.15 : 1)));
    const baseDist = ultraOptimization ? 1 : (perfConfig?.renderDistance ?? VIEW_DISTANCE);
    const baseWeather =
      ultraOptimization || perfConfig?.reduceVisualEffects
        ? 120
        : perfConfig?.effectsQuality === 'high'
          ? 600
          : 280;
    return resolveMultiWindowRenderBudget({
      inMultiWindow: isMultiWindowActive,
      isCompactPopup: isCompactPopupWindow,
      baseRenderDistance: baseDist,
      baseDpr,
      ramTierGb,
      baseMaxEntities: perfConfig?.maxEntities ?? 15,
      baseMaxParticles: perfConfig?.reduceVisualEffects ? 64 : 150,
      baseWeatherParticles: baseWeather,
    });
  }, [
    isSoftwareGL,
    ultraOptimization,
    perfConfig?.resolutionScale,
    perfConfig?.effectsQuality,
    perfConfig?.renderDistance,
    perfConfig?.maxEntities,
    perfConfig?.reduceVisualEffects,
    isMultiWindowActive,
    isCompactPopupWindow,
    ramTierGb,
  ]);

  const visibleEntities = useMemo(() => {
    const allEntities: EntityData[] = [];
    for (const ek in entities) {
      const list = entities[ek];
      if (Array.isArray(list)) {
        for (let i = 0; i < list.length; i++) {
          allEntities.push(list[i]);
        }
      }
    }
    const pPos = playerPosRef.current;
    const cPos = geminiAgentConfig?.enabled ? autonomousAgentCombatRef.current.pos : null;
    if (pPos && allEntities.length > 1) {
      allEntities.sort((a, b) => {
        const dpa = (a.pos.x - pPos.x) * (a.pos.x - pPos.x) + (a.pos.z - pPos.z) * (a.pos.z - pPos.z);
        const dca = cPos ? (a.pos.x - cPos.x) * (a.pos.x - cPos.x) + (a.pos.z - cPos.z) * (a.pos.z - cPos.z) : dpa;
        const dpb = (b.pos.x - pPos.x) * (b.pos.x - pPos.x) + (b.pos.z - pPos.z) * (b.pos.z - pPos.z);
        const dcb = cPos ? (b.pos.x - cPos.x) * (b.pos.x - cPos.x) + (b.pos.z - cPos.z) * (b.pos.z - cPos.z) : dpb;
        return Math.min(dpa, dca) - Math.min(dpb, dcb);
      });
    }
    return allEntities.slice(0, renderBudget.maxEntities);
  }, [entities, renderBudget.maxEntities, geminiAgentConfig?.enabled, Math.floor(playerPos.x / CHUNK_SIZE), Math.floor(playerPos.z / CHUNK_SIZE)]);

  return (
    <div
      className="absolute inset-0 w-full h-full overflow-hidden"
      onContextMenu={(e) => e.preventDefault()}
    >
      {webglContextLost && (
        <div className="fixed inset-0 z-[135] bg-zinc-950/90 flex flex-col items-center justify-center gap-2 p-4 text-center pointer-events-none select-none">
          <div className="w-7 h-7 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-mono uppercase tracking-wider text-amber-300 font-bold">
            {lang === 'en' ? 'Restoring 3D graphics context...' : 'Restaurando contexto gráfico 3D...'}
          </p>
        </div>
      )}
      {Object.keys(chunks).length === 0 && (
        <div className="fixed inset-0 z-[130] bg-zinc-950/85 flex flex-col items-center justify-center gap-3 pointer-events-none select-none">
          <div className="w-8 h-8 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-300 font-bold">
            {lang === 'en' ? 'Generating terrain...' : 'Cargando terreno...'}
          </p>
        </div>
      )}
      <div
        className="absolute bg-black/50 text-white font-mono text-xs p-1 pointer-events-none z-50 rounded"
        style={{
          top: 'max(0.5rem, var(--tv-safe-y, 0px))',
          right: 'max(5rem, calc(var(--tv-safe-x, 0px) + 5rem))',
        }}
      >
        Chunks loaded: {Object.keys(chunks).length}
      </div>
      <Canvas 
        id="voxel-canvas"
        frameloop={isRenderSuspended ? 'never' : 'always'}
        shadows={!isRenderSuspended && renderBudget.shadowsAllowed && perfConfig?.shadowQuality !== 'off' && dynamicThermalLevel < 2 && !isSoftwareGL && !ultraOptimization}
        resize={{ offsetSize: true }}
        style={{ width: '100%', height: '100%', display: 'block' }}
        dpr={renderBudget.dpr}
        camera={{
          fov: fov,
          near: 0.1,
          far: Math.max(96, renderBudget.renderDistance * CHUNK_SIZE + 48),
          position: [playerPos.x !== undefined ? playerPos.x : 0, playerPos.y !== undefined ? playerPos.y : 80, playerPos.z !== undefined ? playerPos.z : 0],
        }} 
        gl={{ antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: false, stencil: false }}
        onCreated={({ gl, camera }) => {
          webglCanvasCleanupRef.current?.();
          const dom = gl.domElement;
          const onLost = (ev: Event) => {
            ev.preventDefault();
            setWebglContextLost(true);
          };
          const onRestored = () => {
            setWebglContextLost(false);
            try {
              const parent = dom.parentElement;
              const w = Math.max(1, parent?.clientWidth || Math.round(window.visualViewport?.width || window.innerWidth));
              const h = Math.max(1, parent?.clientHeight || Math.round(window.visualViewport?.height || window.innerHeight));
              gl.setPixelRatio(renderBudget.dpr);
              gl.setSize(w, h, false);
              if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
                const pCam = camera as THREE.PerspectiveCamera;
                pCam.aspect = w / h;
                pCam.updateProjectionMatrix();
              }
            } catch {}
          };
          dom.addEventListener('webglcontextlost', onLost, false);
          dom.addEventListener('webglcontextrestored', onRestored, false);
          webglCanvasCleanupRef.current = () => {
            dom.removeEventListener('webglcontextlost', onLost);
            dom.removeEventListener('webglcontextrestored', onRestored);
          };
        }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={resumeAudio}
        onPointerMove={(e) => {
          if (pointerGestureRef.current && !pointerGestureRef.current.resolved) {
            const dx = e.clientX - pointerGestureRef.current.startX;
            const dy = e.clientY - pointerGestureRef.current.startY;
            if (Math.sqrt(dx * dx + dy * dy) > 24) {
              if (pointerGestureRef.current.timeoutId) {
                clearTimeout(pointerGestureRef.current.timeoutId);
              }
              pointerGestureRef.current.resolved = true;
              isHoldingBreakRef.current = false;
              activeBreakRef.current = null;
            }
          }
        }}
        onPointerCancel={() => {
          isHoldingBreakRef.current = false;
          activeBreakRef.current = null;
        }}
        onPointerUp={(e) => {
          const wasHoldingProgressive = isHoldingBreakRef.current;
          const prevBreakProgress = activeBreakRef.current?.progress ?? 0;
          isHoldingBreakRef.current = false;
          activeBreakRef.current = null;
          if (pointerGestureRef.current && !pointerGestureRef.current.resolved) {
            if (pointerGestureRef.current.timeoutId) {
              clearTimeout(pointerGestureRef.current.timeoutId);
            }
            pointerGestureRef.current.resolved = true;
            const tapPt = pointerGestureRef.current.point;
            const tapNorm = pointerGestureRef.current.normal;
            const probeTappedBlock = (off: number): BlockType => {
              const t = tapPt.clone().sub(tapNorm.clone().multiplyScalar(off));
              const tx = Math.round(t.x);
              const ty = Math.round(t.y);
              const tz = Math.round(t.z);
              if (ty < 0 || ty >= WORLD_HEIGHT) return BlockType.AIR;
              const tc = chunksRef.current[`${Math.floor(tx / CHUNK_SIZE)},${Math.floor(tz / CHUNK_SIZE)}`];
              if (!tc) return BlockType.AIR;
              const tlx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              const tlz = ((tz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
              return tc[(tlx * CHUNK_SIZE * WORLD_HEIGHT) + (ty * CHUNK_SIZE) + tlz] as BlockType;
            };
            let tappedBlock = probeTappedBlock(0.1);
            if (tappedBlock === BlockType.AIR) tappedBlock = probeTappedBlock(0.02);

            const realmCfgNow = realmEditorConfigRef.current;
            const realmToolArmed = !!(realmCfgNow?.enabled && realmCfgNow.tool !== 'none');
            if (!realmToolArmed && isInteractiveBlock(tappedBlock) && (!wasHoldingProgressive || prevBreakProgress < 0.28)) {
              executePlace(tapPt, tapNorm);
              return;
            }
            if (wasHoldingProgressive) {
              return;
            }
            const isSurvivalTap = isInventoryDropMode(gameModeRef.current);
            if (!realmToolArmed && e.button === 0 && interactionModeRef.current === 'break') {
              if (!isSurvivalTap) {
                executeBreak(tapPt, tapNorm);
              }
            } else {
              executePlace(tapPt, tapNorm);
            }
          }
        }}
      >
        <ViewportResizeBridge virtualRotationDeg={virtualRotationDeg} />
        <TargetBlockHighlight
          chunksRef={chunksRef}
          currentBlockRef={currentBlockRef}
          buildBrushRef={buildBrushRef}
          interactionModeRef={interactionModeRef}
          aimedVoxelRef={aimedVoxelRef}
          playerPosRef={playerPosRef}
          realmEditorConfigRef={realmEditorConfigRef}
          onAimedBlockChangeRef={onAimedBlockChangeRef}
          entitiesRef={entitiesRef}
          aimedVillagerRef={aimedVillagerRef}
          isHoldingBreakRef={isHoldingBreakRef}
        />
        <MinecraftEnvironment 
          gameTimeRef={gameTimeRef} 
          isSleepingRef={isSleepingRef} 
          setIsSleeping={setIsSleeping} 
          ultraOptimization={ultraOptimization || isSoftwareGL} 
          lightingQuality={perfConfig?.lightingQuality ?? 'low'}
          playerPosRef={playerPosRef}
          weatherRef={weatherRef}
          currentBlockRef={currentBlockRef}
          dayNightCycle={dayNightCycle}
          textureProfile={textureProfile}
          torchLightBoost={addonEffects?.handLightBoost ? 6 : 0}
        />

        <WeatherSystem
          playerPosRef={playerPosRef}
          weatherRef={weatherRef}
          ultraOptimization={ultraOptimization || isSoftwareGL}
          effectsQuality={perfConfig?.effectsQuality ?? 'low'}
          reduceVisualEffects={perfConfig?.reduceVisualEffects ?? false}
          particleCountOverride={renderBudget.weatherParticles}
        />

        {worldPolicy.allowChristmasDecor !== 'none' && christmasExpansion && (
          <ChristmasWorldScene
            playerPosRef={playerPosRef}
            expansionState={christmasExpansion}
            activeActivity={activeChristmasActivity}
            fullNorthPole={worldPolicy.allowChristmasDecor === 'full'}
            reduceVisualEffects={perfConfig?.reduceVisualEffects ?? false}
            ultraOptimization={ultraOptimization}
            isSoftwareGL={isSoftwareGL}
            lang={lang}
            onCollectHiddenGift={onCollectHiddenGift}
            onInteractNpc={onInteractChristmasNpc}
            onDiscoverZone={onDiscoverPolarZone}
            onActivityCheckpointHit={onActivityCheckpointHit}
          />
        )}

        <NightMobSpawner 
          gameTimeRef={gameTimeRef} 
          entitiesRef={entitiesRef} 
          setEntities={setEntities} 
          playerPosRef={playerPosRef} 
          chunksRef={chunksRef} 
        />
        
        <DoorStateContext.Provider value={openDoors}>
          {Object.entries(chunks).map(([k, d]) => {
            const [cx, cz] = k.split(',').map(Number);
            return (
              <Chunk
                key={k}
                cx={cx}
                cz={cz}
                blocks={d}
                neighborPX={chunks[`${cx + 1},${cz}`]}
                neighborNX={chunks[`${cx - 1},${cz}`]}
                neighborPZ={chunks[`${cx},${cz + 1}`]}
                neighborNZ={chunks[`${cx},${cz - 1}`]}
                onInteraction={handleInteraction}
                currentBlockRef={currentBlockRef}
                chunkColorMap={chunkColorMaps[k] || EMPTY_CHUNK_COLORS}
                textureRevision={textureRevision}
              />
            );
          })}
        </DoorStateContext.Provider>

        {visibleEntities.map((entity: EntityData) => (
          <Animal 
            key={entity.id} 
            data={entity} 
            checkSolid={checkSolid} 
            playerPosRef={playerPosRef}
            removeEntity={removeEntity}
            spawnArrow={spawnArrow}
            chunksRef={chunksRef}
            setChunks={setChunks}
            editsRef={editsRef}
            particlesRef={particlesRef}
            gameTimeRef={gameTimeRef}
            currentBlockRef={currentBlockRef}
            perfConfig={perfConfig}
            onBlockEditRef={onBlockEditRef}
            entitiesRef={entitiesRef}
            weatherRef={weatherRef}
            companionCombatRef={autonomousAgentCombatRef}
            onUpdateSurvivalInventoryRef={onUpdateSurvivalInventoryRef}
            onNotify={(m) => triggerInGameMessageRef.current(m)}
            openDoorsRef={openDoorsRef}
            setOpenDoors={setOpenDoors}
            onSpawnWorldDropsRef={onSpawnWorldDropsRef}
            equippedArmorRef={equippedArmorRef}
            onFrozenZombieDefeatedRef={onFrozenZombieDefeatedRef}
            interactionModeRef={interactionModeRef}
            onInteractVillagerRef={onOpenVillagerTradeRef}
          />
        ))}

        {/* Fixed torch pool updated imperatively in useFrame (zero shader recompiles) */}
        <TorchLightPool
          torchPositionsRef={torchPositionsRef}
          playerPosRef={playerPosRef}
          maxLights={ultraOptimization || isSoftwareGL ? 1 : (perfConfig?.lightingQuality === 'high' ? 4 : 2)}
          particlesRef={particlesRef}
          particlesEnabled={perfConfig?.particlesEnabled ?? true}
        />

        {activePlayers && activePlayers.filter(p => !p.isCompanion && p.role !== 'player_2' && p.id !== 'chatgpt_player_2' && (p.dimension || 'overworld').toLowerCase() === (dimension || 'overworld').toLowerCase()).map((p) => (
          <OtherPlayer
            key={p.id}
            id={p.id}
            name={p.name}
            pos={p.pos}
            yaw={p.yaw}
            pitch={p.pitch}
            skinId={p.skinId}
            customSkin={p.customSkin}
            heldBlock={p.heldBlock}
            equippedArmor={p.equippedArmor}
            emoteId={p.emoteId}
            attackSeq={p.attackSeq}
            animState={p.animState}
            connectionQuality={p.connectionQuality}
            dimension={p.dimension}
            localPlayerPosRef={playerPosRef}
          />
        ))}

        <Player
          moveVector={moveVector}
          lookOffsetRef={lookOffsetRef}
          onUpdatePos={handlePlayerBlockChange}
          isJumping={isJumping}
          getCollisionHeight={getCollisionHeight}
          checkSolid={checkSolid}
          perspective={perspective}
          gameMode={gameMode}
          worldType={worldType}
          chunks={chunks}
          playerPosRef={playerPosRef}
          playerPos={playerPos}
          onPortalTeleport={onPortalTeleport}
          autoJumpEnabled={autoJumpEnabled}
          isZooming={isZooming}
          fov={fov}
          particlesRef={particlesRef}
          attackTrigger={attackTrigger}
          characterSkin={characterSkin}
          customSkin={customSkin}
          currentBlock={currentBlock}
          playerPoseRef={playerPoseRef}
          externalMoveVectorRef={externalMoveVectorRef}
          localSwingSeqRef={localSwingSeqRef}
          playerRuntimeFlagsRef={playerRuntimeFlagsRef}
          hasIceSkates={
            currentBlock === BlockType.ICE_SKATES ||
            equippedArmor?.boots === BlockType.ICE_SKATES ||
            Boolean(survivalInventory && (survivalInventory[BlockType.ICE_SKATES] || 0) > 0)
          }
          reduceVisualEffects={perfConfig?.reduceVisualEffects ?? false}
          equippedArmor={equippedArmor}
          isSprinting={isSprinting}
          isCrouching={isCrouching}
          celebrateTrigger={celebrateTrigger}
          interactTrigger={interactTrigger}
          localAnimStateRef={localAnimStateRef}
          difficulty={difficulty}
          customModeRules={customModeRules}
          boundaryRadius={boundaryRadius}
          addonEffects={addonEffects}
          hardcoreDead={hardcoreDead}
          onHardcoreDeath={onHardcoreDeath}
          weather={weather}
        />
        <BreakProgressController
          isHoldingBreakRef={isHoldingBreakRef}
          activeBreakRef={activeBreakRef}
          aimedVoxelRef={aimedVoxelRef}
          playerPosRef={playerPosRef}
          currentBlockRef={currentBlockRef}
          gameModeRef={gameModeRef}
          toolEnchantmentsRef={toolEnchantmentsRef}
          localSwingSeqRef={localSwingSeqRef}
          particlesRef={particlesRef}
          particlesEnabled={perfConfig?.particlesEnabled ?? true}
          reduceVisualEffects={perfConfig?.reduceVisualEffects ?? false}
          miningSpeedMultiplier={addonEffects?.miningSpeedMultiplier ?? 1}
          onCompleteBreak={(pt, norm) =>
            executeBreak(pt, norm, { skipEntityAssist: true, spawnPhysicalDrop: true })
          }
        />
        <WorldDropSystem
          worldDropsRef={worldDropsRef}
          playerPosRef={playerPosRef}
          getCollisionHeight={getCollisionHeight}
          reduceVisualEffects={perfConfig?.reduceVisualEffects ?? false}
          pickupRadius={2.55 * (addonEffects?.dropMagnetMultiplier ?? 1)}
          onPickupDrop={(drop) => {
            if (drop.blockType === BlockType.CANDY_COIN_TOKEN) {
              playCandyCoinSound();
              onFindCandyCoinsRef.current?.(drop.count * 5, 'Moneda de Caramelo recogida');
            } else {
              playDropPickupSound();
              onPickupWorldDropRef.current?.(drop);
            }
          }}
          onDropsMutated={(next) => onWorldDropsChangeRef.current?.(next)}
        />
        {geminiAgentConfig?.enabled && (
          <GeminiAutonomousAgent
            config={geminiAgentConfig}
            lang={lang}
            playerPosRef={playerPosRef}
            chunksRef={chunksRef}
            savedChunksRef={savedChunksRef}
            setChunks={setChunks}
            editsRef={editsRef}
            entitiesRef={entitiesRef}
            particlesRef={particlesRef}
            gameTimeRef={gameTimeRef}
            checkSolid={checkSolid}
            hitEntityById={hitEntityById}
            onBlockEditRef={onBlockEditRef}
            agentPosRef={geminiAgentPosRef || fallbackAgentPosRef}
            agentBagRef={geminiAgentBagRef || fallbackAgentBagRef}
            agentCombatRef={autonomousAgentCombatRef}
            ensureChunkAt={ensureAutonomousAgentChunk}
            memoryResetTrigger={geminiAgentMemoryResetTrigger}
            externalChatPrompt={geminiAgentChatPrompt}
            onAgentSpeak={onGeminiAgentSpeak}
            onAgentToast={triggerInGameMessage}
            onAgentTelemetry={onGeminiAgentTelemetry}
          />
        )}
        <ChatGptPlayer2
          player1PosRef={playerPosRef}
          chunksRef={chunksRef}
          checkSolid={checkSolid}
          entitiesRef={entitiesRef}
          lang={lang}
        />
        <AdaptiveQualityController
          autoQuality={perfConfig?.autoQuality ?? true}
          ultraOptimization={ultraOptimization || isSoftwareGL}
          effectsQuality={perfConfig?.effectsQuality ?? 'low'}
          perfConfig={perfConfig}
          dprCap={renderBudget.dpr}
          isSuspended={isRenderSuspended}
          onThermalLevelChange={setDynamicThermalLevel}
          adaptiveTierRef={adaptiveTierRef}
          chunksRef={chunksRef}
          savedChunksRef={savedChunksRef}
          onPerfTelemetryRef={onPerfTelemetryRef}
        />
        <AmbientEffectsSystem
          playerPosRef={playerPosRef}
          gameTimeRef={gameTimeRef}
          enabled={(perfConfig?.particlesEnabled ?? true) && (perfConfig?.ambientEffects ?? true)}
          reduceVisualEffects={(perfConfig?.reduceVisualEffects ?? false) || isCompactPopupWindow}
          ultraOptimization={ultraOptimization || isSoftwareGL}
          adaptiveTierRef={adaptiveTierRef}
        />
        <ParticleSystem
          particlesRef={particlesRef}
          enabled={perfConfig?.particlesEnabled ?? true}
          maxParticles={renderBudget.maxParticles}
        />
        <JukeboxEmitter playingJukeboxesRef={playingJukeboxesRef} particlesRef={particlesRef} />
        <fog attach="fog" args={['#87ceeb', ultraOptimization ? 8 : 15, ultraOptimization ? 28 : 45]} />
      </Canvas>

      {/* Screen message banner (Minecraft-like Toast) */}
      {inGameMessage && (
        <div className="fixed inset-x-0 top-14 sm:top-16 px-4 flex justify-center pointer-events-none select-none z-[120]">
          <div className="max-w-[90vw] sm:max-w-md bg-black/85 px-4 py-2 rounded-xl border border-white/15 text-white font-sans text-xs sm:text-sm text-center break-words leading-snug tracking-wide shadow-2xl">
            {inGameMessage}
          </div>
        </div>
      )}

      {/* Full screen sleeping vignette & darkness filter */}
      {isSleeping && (
        <div className="absolute inset-0 bg-black/95 flex flex-col items-center justify-center pointer-events-none select-none z-[9999] transition-opacity duration-1000">
          <div className="text-white font-mono text-xl tracking-widest animate-pulse">
            Zzz... Durmiendo
          </div>
          <div className="text-xs text-neutral-400 mt-2">
            Pasando la noche...
          </div>
        </div>
      )}
    </div>
  );
};

interface JukeboxEmitterProps {
  playingJukeboxesRef: React.MutableRefObject<Record<string, BlockType>>;
  particlesRef: React.MutableRefObject<any[]>;
}

const JukeboxEmitter: React.FC<JukeboxEmitterProps> = ({ playingJukeboxesRef, particlesRef }) => {
  const lastEmitRef = useRef<number>(0);

  useFrame((state) => {
    const now = state.clock.getElapsedTime();
    // Emit note particles every 0.35 seconds
    if (now - lastEmitRef.current > 0.35) {
      lastEmitRef.current = now;
      const jukeboxes = playingJukeboxesRef.current;
      const jbKeys = Object.keys(jukeboxes);
      if (jbKeys.length === 0) return;

      const colors = ['#00ffcc', '#ff3366', '#ffcc00', '#aa33ff', '#33ccff', '#ff66ff'];

      jbKeys.forEach(key => {
        const [wx, wy, wz] = key.split(',').map(Number);
        
        // Spawn 1-2 musical note particles
        const count = Math.random() > 0.5 ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const px = wx + (Math.random() * 0.4 - 0.2);
          const py = wy + 0.6; // Slightly above top of the Jukebox
          const pz = wz + (Math.random() * 0.4 - 0.2);

          const vx = (Math.random() - 0.5) * 1.0;
          const vy = 6.8 + Math.random() * 1.5; // High initial velocity to float upwards against gravity (4.5)
          const vz = (Math.random() - 0.5) * 1.0;

          const color = colors[Math.floor(Math.random() * colors.length)];

          particlesRef.current.push({
            id: Date.now() + Math.random(),
            x: px,
            y: py,
            z: pz,
            vx,
            vy,
            vz,
            color,
            size: 0.16 + Math.random() * 0.08,
            life: 1.0 + Math.random() * 0.4
          });
        }
      });
    }
  });

  return null;
};

const ViewportResizeBridge: React.FC<{ virtualRotationDeg?: 0 | 90 | -90 }> = ({ virtualRotationDeg = 0 }) => {
  const { gl, camera, setSize } = useThree();
  useEffect(() => {
    const syncViewportSize = () => {
      const parent = gl.domElement.parentElement;
      const w = parent?.clientWidth || Math.round(window.visualViewport?.width || window.innerWidth);
      const h = parent?.clientHeight || Math.round(window.visualViewport?.height || window.innerHeight);
      if (w > 0 && h > 0) {
        setSize(w, h);
        try {
          gl.setViewport(0, 0, w, h);
        } catch {}
        gl.domElement.style.width = '100%';
        gl.domElement.style.height = '100%';
        gl.domElement.style.display = 'block';
        if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
          const pCam = camera as THREE.PerspectiveCamera;
          pCam.aspect = w / h;
          pCam.updateProjectionMatrix();
        }
      }
    };
    let orientTimer1: ReturnType<typeof setTimeout> | null = null;
    let orientTimer2: ReturnType<typeof setTimeout> | null = null;
    const handleOrientationSync = () => {
      syncViewportSize();
      requestAnimationFrame(syncViewportSize);
      if (orientTimer1) clearTimeout(orientTimer1);
      if (orientTimer2) clearTimeout(orientTimer2);
      orientTimer1 = setTimeout(syncViewportSize, 80);
      orientTimer2 = setTimeout(syncViewportSize, 260);
    };
    handleOrientationSync();
    const rafId = requestAnimationFrame(syncViewportSize);
    const resizeTarget = gl.domElement.parentElement;
    const ro = typeof ResizeObserver !== 'undefined' && resizeTarget ? new ResizeObserver(syncViewportSize) : null;
    if (ro && resizeTarget) ro.observe(resizeTarget);
    window.addEventListener('resize', handleOrientationSync);
    window.addEventListener('orientationchange', handleOrientationSync);
    window.addEventListener('app-multiwindow', handleOrientationSync);
    window.addEventListener('app-multiwindow-focus', handleOrientationSync);
    window.addEventListener('app-foreground', handleOrientationSync);
    window.visualViewport?.addEventListener('resize', handleOrientationSync);
    try {
      (window.screen as any)?.orientation?.addEventListener?.('change', handleOrientationSync);
    } catch {}
    return () => {
      cancelAnimationFrame(rafId);
      if (orientTimer1) clearTimeout(orientTimer1);
      if (orientTimer2) clearTimeout(orientTimer2);
      ro?.disconnect();
      window.removeEventListener('resize', handleOrientationSync);
      window.removeEventListener('orientationchange', handleOrientationSync);
      window.removeEventListener('app-multiwindow', handleOrientationSync);
      window.removeEventListener('app-multiwindow-focus', handleOrientationSync);
      window.removeEventListener('app-foreground', handleOrientationSync);
      window.visualViewport?.removeEventListener('resize', handleOrientationSync);
      try {
        (window.screen as any)?.orientation?.removeEventListener?.('change', handleOrientationSync);
      } catch {}
    };
  }, [gl, camera, setSize, virtualRotationDeg]);
  return null;
};

interface WeatherSystemProps {
  playerPosRef: React.MutableRefObject<Vector3D>;
  weatherRef: React.MutableRefObject<'clear' | 'rain' | 'snow' | 'thunderstorm' | 'snow_rain'>;
  ultraOptimization: boolean;
  effectsQuality?: 'low' | 'high';
  reduceVisualEffects?: boolean;
  particleCountOverride?: number;
}

const WeatherSystem: React.FC<WeatherSystemProps> = ({ playerPosRef, weatherRef, ultraOptimization, effectsQuality = 'low', reduceVisualEffects = false, particleCountOverride }) => {
  const pointsRef = useRef<THREE.Points>(null);
  const particleCount = Math.min(
    ultraOptimization || reduceVisualEffects ? 120 : (effectsQuality === 'high' ? 600 : 280),
    particleCountOverride ?? 600
  );
  const lastAppliedWeatherRef = useRef<string>('');
  
  // Create buffers for particle positions and metadata
  const [positions, speeds, sways, types] = useMemo(() => {
    const pos = new Float32Array(particleCount * 3);
    const spd = new Float32Array(particleCount);
    const swy = new Float32Array(particleCount);
    const typ = new Float32Array(particleCount); // 0 = rain, 1 = snow
    
    for (let i = 0; i < particleCount; i++) {
      // Box coordinates relative to player center: X [-25, 25], Y [-10, 25], Z [-25, 25]
      pos[i * 3] = (Math.random() - 0.5) * 50;
      pos[i * 3 + 1] = Math.random() * 35 - 10;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 50;
      
      spd[i] = 1.0 + Math.random() * 2.0; // speed multiplier
      swy[i] = Math.random() * Math.PI * 2; // sway offset
      typ[i] = Math.random() > 0.5 ? 1 : 0; // split for snow-rain mix
    }
    return [pos, spd, swy, typ];
  }, [particleCount]);

  // Texture helper or simple standard circle material
  const particleTexture = useMemo(() => {
    // Generate a simple round soft dot texture using HTML canvas
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const gradient = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
      gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
      gradient.addColorStop(0.3, 'rgba(255, 255, 255, 0.8)');
      gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 16, 16);
    }
    const texture = new THREE.CanvasTexture(canvas);
    return texture;
  }, []);

  useEffect(() => {
    return () => {
      particleTexture.dispose();
    };
  }, [particleTexture]);

  const lastWeatherBiomeCheckRef = useRef(0);
  const cachedWeatherBiomeRef = useRef('plains');

  useFrame((state, delta) => {
    const activeWeather = weatherRef.current;
    const pPos = playerPosRef.current;
    const nowMs = performance.now();
    if (nowMs - lastWeatherBiomeCheckRef.current > 500) {
      lastWeatherBiomeCheckRef.current = nowMs;
      cachedWeatherBiomeRef.current = getWorldHeight(pPos.x, pPos.z).biome;
    }
    const biome = cachedWeatherBiomeRef.current;
    const isIsolatedWeatherOff =
      activeDimension !== 'overworld' ||
      activeWorldType === 'debug' ||
      normalizeGameMode(activeGameMode) === 'minigames';
    const festiveSnow = !isIsolatedWeatherOff && biome === 'snow' && !reduceVisualEffects && isChristmasEventActive();

    if (isIsolatedWeatherOff || (activeWeather === 'clear' && !festiveSnow) || !pointsRef.current) {
      if (pointsRef.current) pointsRef.current.visible = false;
      return;
    }
    
    pointsRef.current.visible = true;
    const geom = pointsRef.current.geometry;
    const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
    const t = state.clock.getElapsedTime();
    const dt = Math.min(delta, 0.05);
    const currentY = pPos.y;
    
    let effectiveWeather = activeWeather;
    if (biome === 'snow') {
      effectiveWeather = 'snow';
    } else if (biome === 'mountains') {
      // Rain and Thunderstorm turn into SNOW in mountains
      if (activeWeather === 'rain' || activeWeather === 'thunderstorm' || activeWeather === 'snow_rain') {
        effectiveWeather = 'snow';
      }
    } else if (currentY >= 80) {
      // High altitude (above Y 80) is always snow or snow_rain
      if (activeWeather === 'rain' || activeWeather === 'thunderstorm') {
        effectiveWeather = 'snow_rain';
      }
    }

    // Update material only when effective weather changes
    if (lastAppliedWeatherRef.current !== effectiveWeather) {
      lastAppliedWeatherRef.current = effectiveWeather;
      const material = pointsRef.current.material as THREE.PointsMaterial;
      if (effectiveWeather === 'snow') {
        material.color.set('#ffffff');
        material.size = ultraOptimization ? 0.25 : 0.4;
      } else if (effectiveWeather === 'rain' || effectiveWeather === 'thunderstorm') {
        material.color.set('#78a4c0');
        material.size = ultraOptimization ? 0.15 : 0.22;
      } else {
        material.color.set('#d0e3f0');
        material.size = ultraOptimization ? 0.2 : 0.32;
      }
    }

    const posArray = posAttr.array as Float32Array;
    
    for (let i = 0; i < particleCount; i++) {
      const idx = i * 3;
      
      // Calculate absolute positions of particles
      let wx = posArray[idx] + pPos.x;
      let wy = posArray[idx + 1] + pPos.y;
      let wz = posArray[idx + 2] + pPos.z;
      
      // Determine movement behavior based on effective weather type
      let speedY = 0;
      let swayX = 0;
      let swayZ = 0;
      
      const isSnowParticle = effectiveWeather === 'snow' || (effectiveWeather === 'snow_rain' && types[i] === 1);
      
      if (isSnowParticle) {
        // Snow drift physics: slow descent + sin/cos sway
        speedY = -2.5 * speeds[i];
        swayX = Math.sin(t * 1.5 + sways[i]) * 1.8;
        swayZ = Math.cos(t * 1.1 + sways[i]) * 1.8;
      } else {
        // Rain falling fast
        speedY = -18.0 * speeds[i];
      }
      
      // Apply delta time movement
      wy += speedY * dt;
      wx += swayX * dt;
      wz += swayZ * dt;
      
      // Keep particles relative to player boundary box
      if (wy < pPos.y - 12) {
        wy = pPos.y + 22 + Math.random() * 5;
        wx = pPos.x + (Math.random() - 0.5) * 45;
        wz = pPos.z + (Math.random() - 0.5) * 45;
      }
      
      // Also recycle horizontal bounds if player is sprinting/moving fast
      if (Math.abs(wx - pPos.x) > 25) {
        wx = pPos.x + (wx < pPos.x ? 25 : -25);
      }
      if (Math.abs(wz - pPos.z) > 25) {
        wz = pPos.z + (wz < pPos.z ? 25 : -25);
      }
      
      // Store back as relative offsets to player
      posArray[idx] = wx - pPos.x;
      posArray[idx + 1] = wy - pPos.y;
      posArray[idx + 2] = wz - pPos.z;
    }
    
    posAttr.needsUpdate = true;
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          args={[positions, 3]}
        />
      </bufferGeometry>
      <pointsMaterial
        map={particleTexture}
        transparent={true}
        depthWrite={false}
        size={0.3}
        sizeAttenuation={true}
      />
    </points>
  );
};

const ENV_SUNRISE_COLOR = new THREE.Color();

interface MinecraftEnvironmentProps {
  gameTimeRef: React.MutableRefObject<number>;
  isSleepingRef: React.MutableRefObject<boolean>;
  setIsSleeping: (s: boolean) => void;
  ultraOptimization: boolean;
  lightingQuality?: 'low' | 'high';
  playerPosRef: React.MutableRefObject<Vector3D>;
  weatherRef: React.MutableRefObject<'clear' | 'rain' | 'snow' | 'thunderstorm' | 'snow_rain'>;
  currentBlockRef: React.MutableRefObject<BlockType>;
  dayNightCycle?: boolean;
  textureProfile?: TextureProfileId;
  torchLightBoost?: number;
}

const MinecraftEnvironment: React.FC<MinecraftEnvironmentProps> = ({ 
  gameTimeRef, 
  isSleepingRef, 
  setIsSleeping,
  ultraOptimization,
  lightingQuality = 'low',
  playerPosRef,
  weatherRef,
  currentBlockRef,
  dayNightCycle = true,
  textureProfile = 'normal',
  torchLightBoost = 0,
}) => {
  const ambientLightRef = useRef<THREE.AmbientLight>(null);
  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const pointLightRef = useRef<THREE.PointLight>(null);
  const sunPosRef = useRef<[number, number, number]>([100, 20, 100]);
  const lastBiomeCheckRef = useRef<number>(0);
  const currentBiomeRef = useRef<string>('plains');
  const lightningFlashUntilRef = useRef<number>(0);
  const doubleStrikeAtRef = useRef<number>(0);
  const lastStrikeRef = useRef<number>(0);
  const envAccumRef = useRef<number>(1);
  const lastDirColorRef = useRef<string>('');
  const lastFogHexRef = useRef<string>('');
  const lastSunriseKeyRef = useRef<number>(-1);
  const lastPointModeRef = useRef<'torch' | 'underground' | 'night' | 'off'>('off');

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const profileCfg = getTextureProfileConfig(textureProfile);

    // 1. Advance time (respects dayNightCycle & custom dayNightSpeed)
    if (isSleepingRef.current) {
      gameTimeRef.current += dt * 4; // speed up time enormously!
      if (gameTimeRef.current >= Math.PI * 2) {
        gameTimeRef.current -= Math.PI * 2;
      }
      if (gameTimeRef.current > 0.4 && gameTimeRef.current < Math.PI) {
        isSleepingRef.current = false;
        setIsSleeping(false);
      }
    } else if (dayNightCycle !== false) {
      const cycleSpeed = activeCustomModeRules?.dayNightSpeed ?? 1;
      if (cycleSpeed > 0) {
        const isDaytime = Math.sin(gameTimeRef.current) >= 0;
        gameTimeRef.current += ((dt * Math.PI) / (isDaytime ? 600 : 210)) * cycleSpeed;
        if (gameTimeRef.current >= Math.PI * 2) {
          gameTimeRef.current -= Math.PI * 2;
        }
      }
    }

    const pPos = playerPosRef.current;
    const holdingTorch = currentBlockRef.current === BlockType.TORCH || torchLightBoost > 0;

    // Fast-path handheld torch flicker only when actively holding a torch or aura addon
    if (pointLightRef.current && pPos && holdingTorch) {
      const flicker = Math.sin(state.clock.elapsedTime * 9.5) * 0.9 + Math.cos(state.clock.elapsedTime * 15) * 0.4;
      pointLightRef.current.visible = true;
      pointLightRef.current.position.set(pPos.x, pPos.y + 0.95, pPos.z);
      if (lastPointModeRef.current !== 'torch') {
        lastPointModeRef.current = 'torch';
        pointLightRef.current.color.set('#ffb347');
        pointLightRef.current.distance = 19 + torchLightBoost;
        pointLightRef.current.decay = 0.9;
      }
      pointLightRef.current.intensity = 14 + torchLightBoost + flicker;
    }

    // Throttle slow atmospheric sky/sun/fog recomputation (~10Hz) unless sleeping or storm flash
    const nowMs = performance.now();
    const isFlashActive = nowMs < lightningFlashUntilRef.current;
    envAccumRef.current += dt;
    if (!isSleepingRef.current && !isFlashActive && envAccumRef.current < 0.1) {
      if (pointLightRef.current && pPos && !holdingTorch && pointLightRef.current.visible) {
        pointLightRef.current.position.set(pPos.x, pPos.y + 0.8, pPos.z);
      }
      return;
    }
    envAccumRef.current = 0;

    const t = gameTimeRef.current;
    const sunX = Math.cos(t) * 150;
    const sunY = Math.sin(t) * 150;
    const sunZ = 50;

    sunPosRef.current[0] = sunX;
    sunPosRef.current[1] = sunY;
    sunPosRef.current[2] = sunZ;

    let ambientIntensity = 0.08;
    let dirIntensity = 0.08;
    let dirColor = '#ffffff';
    let fogColor: string | THREE.Color = '#06050e';
    let sunriseBucket = -1;

    if (sunY > 0) {
      const dayFactor = Math.sin(t);
      ambientIntensity = 0.15 + 0.70 * dayFactor;
      dirIntensity = 0.8 * dayFactor;
      dirColor = '#fff5e1';

      if (sunY < 40) {
        const mixRatio = sunY / 40;
        sunriseBucket = Math.round(mixRatio * 120);
        ENV_SUNRISE_COLOR.setRGB(
          (255 * (1 - mixRatio) + 135 * mixRatio) / 255,
          (110 * (1 - mixRatio) + 206 * mixRatio) / 255,
          (70 * (1 - mixRatio) + 235 * mixRatio) / 255
        );
        fogColor = ENV_SUNRISE_COLOR;
      } else {
        fogColor = '#87ceeb';
      }
    } else {
      const nightFactor = Math.abs(Math.sin(t));
      ambientIntensity = 0.12;
      dirIntensity = 0.25 * nightFactor;
      dirColor = '#7e90c7';
      fogColor = '#0b101c';
    }

    if (activeDimension === 'nether') {
      ambientIntensity = 0.55;
      dirIntensity = 0.05;
      dirColor = '#601111';
      fogColor = '#240606';
      sunriseBucket = -1;
    } else if (activeDimension === 'end') {
      ambientIntensity = 0.65;
      dirIntensity = 0.2;
      dirColor = '#a855f7';
      fogColor = '#0b0514';
      sunriseBucket = -1;
    } else if (normalizeGameMode(activeGameMode) === 'minigames') {
      ambientIntensity = 0.85;
      dirIntensity = 0.6;
      dirColor = '#fef3c7';
      fogColor = '#38bdf8';
      sunriseBucket = -1;
    }

    if (pPos) {
      if (pPos.y < 38) {
        fogColor = '#0b0e14';
        sunriseBucket = -1;
      } else if (sunY > 0) {
        if (nowMs - lastBiomeCheckRef.current > 500) {
          lastBiomeCheckRef.current = nowMs;
          const { biome } = getWorldHeight(pPos.x, pPos.z);
          currentBiomeRef.current = biome;
        }
        const biome = currentBiomeRef.current;
        let targetFogColor = '#87ceeb';
        if (biome === 'desert') targetFogColor = '#ebd6a7';
        else if (biome === 'mesa') targetFogColor = '#d19462';
        else if (biome === 'mountains') targetFogColor = '#a8c2d1';
        else if (biome === 'autumn') targetFogColor = '#cfb59b';

        if (sunY >= 40) {
          fogColor = targetFogColor;
        }
      }
    }

    const activeWeather = weatherRef.current;
    let effectiveWeather = activeWeather;
    if (pPos) {
      const biome = currentBiomeRef.current;
      if (biome === 'mountains') {
        if (activeWeather === 'rain' || activeWeather === 'thunderstorm' || activeWeather === 'snow_rain') {
          effectiveWeather = 'snow';
        }
      } else if (pPos.y >= 80) {
        if (activeWeather === 'rain' || activeWeather === 'thunderstorm') {
          effectiveWeather = 'snow_rain';
        }
      }
    }

    let weatherIntensityFactor = 1.0;
    if (effectiveWeather === 'rain' || effectiveWeather === 'snow' || effectiveWeather === 'snow_rain') {
      weatherIntensityFactor = 0.55;
    } else if (effectiveWeather === 'thunderstorm') {
      weatherIntensityFactor = 0.35;
    }

    ambientIntensity *= weatherIntensityFactor;
    dirIntensity *= weatherIntensityFactor;

    if (effectiveWeather !== 'clear' && sunY > 0) {
      let targetWeatherSky = '#4a5568';
      if (effectiveWeather === 'snow' || effectiveWeather === 'snow_rain') {
        targetWeatherSky = '#b0bec5';
      } else if (effectiveWeather === 'thunderstorm') {
        targetWeatherSky = '#212121';
      }
      fogColor = targetWeatherSky;
      sunriseBucket = -1;
    }

    // Imperative thunderstorm lightning strikes (ZERO React re-renders)
    if (effectiveWeather === 'thunderstorm') {
      if (doubleStrikeAtRef.current > 0 && nowMs >= doubleStrikeAtRef.current) {
        doubleStrikeAtRef.current = 0;
        lightningFlashUntilRef.current = nowMs + 55;
      } else if (nowMs - lastStrikeRef.current > 4000 && Math.random() < 0.025) {
        lastStrikeRef.current = nowMs;
        lightningFlashUntilRef.current = nowMs + 100 + Math.random() * 90;
        if (Math.random() > 0.4) {
          doubleStrikeAtRef.current = nowMs + 200;
        }
      }
    }

    if (nowMs < lightningFlashUntilRef.current) {
      fogColor = '#e1f5fe';
      sunriseBucket = -1;
      ambientIntensity = 1.6;
      dirIntensity = 1.6;
    }

    let depthDimming = 1.0;
    if (pPos && pPos.y < 56) {
      depthDimming = Math.max(0.10, (pPos.y - 12) / 44);
    }

    if (ambientLightRef.current) {
      ambientLightRef.current.intensity = ambientIntensity * depthDimming * profileCfg.ambientBoost;
    }
    if (dirLightRef.current) {
      dirLightRef.current.intensity = dirIntensity * depthDimming * profileCfg.sunIntensityBoost;
      if (lastDirColorRef.current !== dirColor) {
        lastDirColorRef.current = dirColor;
        dirLightRef.current.color.set(dirColor);
      }
      if (sunY > 0) {
        dirLightRef.current.position.set(sunX, sunY, sunZ);
      } else {
        dirLightRef.current.position.set(-sunX, -sunY, -sunZ);
      }
    }

    if (pointLightRef.current && pPos && !holdingTorch) {
      const isUnderground = pPos.y < 52;
      const isNight = sunY < 0;
      if (isUnderground || isNight) {
        pointLightRef.current.visible = true;
        pointLightRef.current.position.set(pPos.x, pPos.y + 0.8, pPos.z);
        const modeTag = isUnderground ? 'underground' : 'night';
        if (lastPointModeRef.current !== modeTag) {
          lastPointModeRef.current = modeTag;
          pointLightRef.current.color.set('#ffb03a');
          pointLightRef.current.decay = 1.15;
          pointLightRef.current.distance = isUnderground ? 26 : 18;
        }
        pointLightRef.current.intensity = isUnderground
          ? 3.8 * Math.max(0.18, (52 - pPos.y) / 40)
          : 2.2;
      } else if (lastPointModeRef.current !== 'off') {
        lastPointModeRef.current = 'off';
        pointLightRef.current.visible = false;
      }
    }

    if (fogColor instanceof THREE.Color) {
      if (lastSunriseKeyRef.current !== sunriseBucket) {
        lastSunriseKeyRef.current = sunriseBucket;
        lastFogHexRef.current = '';
        if (state.scene.fog && 'color' in state.scene.fog) {
          (state.scene.fog as THREE.Fog).color.copy(fogColor);
        }
        if (!state.scene.background) {
          state.scene.background = fogColor.clone();
        } else if (state.scene.background instanceof THREE.Color) {
          state.scene.background.copy(fogColor);
        }
      }
    } else if (lastFogHexRef.current !== fogColor) {
      lastFogHexRef.current = fogColor;
      lastSunriseKeyRef.current = -1;
      if (state.scene.fog && 'color' in state.scene.fog) {
        (state.scene.fog as THREE.Fog).color.set(fogColor);
      }
      if (!state.scene.background) {
        state.scene.background = new THREE.Color(fogColor);
      } else if (state.scene.background instanceof THREE.Color) {
        state.scene.background.set(fogColor);
      }
    }
  });

  return (
    <>
      {(activeDimension === 'overworld' || activeDimension === 'end') && (
        <Stars count={activeDimension === 'end' ? 260 : (ultraOptimization ? 60 : (lightingQuality === 'high' ? 300 : 120))} radius={100} depth={50} factor={4} saturation={activeDimension === 'end' ? 1.0 : 0.5} fade />
      )}
      <ambientLight ref={ambientLightRef} intensity={0.9} />
      <directionalLight ref={dirLightRef} position={[10, 20, 10]} intensity={0.8} />
      <pointLight ref={pointLightRef} color="#ffb03a" distance={20} decay={1.2} intensity={0} />
    </>
  );
};

// Fixed 4-light torch pool: zero mount/unmount shader recompiles, illuminates caves, houses, and nights
const TorchLightPool: React.FC<{
  torchPositionsRef: React.MutableRefObject<{ x: number; y: number; z: number }[]>;
  playerPosRef: React.MutableRefObject<Vector3D>;
  maxLights: number;
  particlesRef: React.MutableRefObject<any[]>;
  particlesEnabled: boolean;
}> = ({ torchPositionsRef, playerPosRef, maxLights, particlesRef, particlesEnabled }) => {
  const light0Ref = useRef<THREE.PointLight>(null);
  const light1Ref = useRef<THREE.PointLight>(null);
  const light2Ref = useRef<THREE.PointLight>(null);
  const light3Ref = useRef<THREE.PointLight>(null);
  const selectedRef = useRef<({ x: number; y: number; z: number } | null)[]>([null, null, null, null]);
  const topCoordsRef = useRef<({ x: number; y: number; z: number } | null)[]>([null, null, null, null]);
  const topDistSqRef = useRef<number[]>([676, 676, 676, 676]);
  const anySelectedRef = useRef(false);
  const lastCheckRef = useRef(0);
  const lastEmberRef = useRef(0);

  const getPoolLight = (idx: number) =>
    idx === 0 ? light0Ref.current : idx === 1 ? light1Ref.current : idx === 2 ? light2Ref.current : light3Ref.current;

  useFrame((state) => {
    const torches = torchPositionsRef.current;
    const pPos = playerPosRef.current;

    if (!pPos || torches.length === 0) {
      if (anySelectedRef.current) {
        anySelectedRef.current = false;
        for (let k = 0; k < 4; k++) {
          selectedRef.current[k] = null;
          const l = getPoolLight(k);
          if (l && l.intensity !== 0) l.intensity = 0;
        }
      }
      return;
    }

    const now = performance.now();
    if (now - lastCheckRef.current >= 140) {
      lastCheckRef.current = now;
      const topCoords = topCoordsRef.current;
      const topDistSq = topDistSqRef.current;
      for (let s = 0; s < 4; s++) {
        topCoords[s] = null;
        topDistSq[s] = 676;
      }

      for (let i = 0; i < torches.length; i++) {
        const t = torches[i];
        const dx = t.x - pPos.x;
        const dy = t.y - pPos.y;
        const dz = t.z - pPos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq >= topDistSq[3]) continue;

        for (let slot = 0; slot < maxLights; slot++) {
          if (dSq < topDistSq[slot]) {
            for (let shift = maxLights - 1; shift > slot; shift--) {
              topCoords[shift] = topCoords[shift - 1];
              topDistSq[shift] = topDistSq[shift - 1];
            }
            topCoords[slot] = t;
            topDistSq[slot] = dSq;
            break;
          }
        }
      }

      let foundAny = false;
      for (let k = 0; k < 4; k++) {
        selectedRef.current[k] = k < maxLights ? topCoords[k] : null;
        const l = getPoolLight(k);
        if (l) {
          const target = selectedRef.current[k];
          if (target) {
            foundAny = true;
            l.position.set(target.x, target.y + 0.35, target.z);
          } else if (l.intensity !== 0) {
            l.intensity = 0;
          }
        }
      }
      anySelectedRef.current = foundAny;
    }

    if (!anySelectedRef.current) return;

    // Smooth candle-flicker modulation when active torches exist near player
    const elapsed = state.clock.elapsedTime;
    for (let k = 0; k < maxLights; k++) {
      const l = getPoolLight(k);
      if (l && selectedRef.current[k]) {
        const flicker = Math.sin(elapsed * 8.5 + k * 1.9) * 1.3 + Math.cos(elapsed * 14.3 + k * 0.7) * 0.7;
        l.intensity = 16.5 + flicker;
      }
    }

    // Subtle rising flame embers on nearest lit torches (skip on maxLights <= 1 ultra-opt to save idle GPU instancing)
    if (particlesEnabled && maxLights > 1 && now - lastEmberRef.current >= 480 && particlesRef.current.length < 90) {
      lastEmberRef.current = now;
      for (let k = 0; k < Math.min(2, maxLights); k++) {
        const target = selectedRef.current[k];
        if (target && Math.random() < 0.6) {
          particlesRef.current.push({
            id: now + k + Math.random(),
            x: target.x + (Math.random() - 0.5) * 0.14,
            y: target.y + 0.25,
            z: target.z + (Math.random() - 0.5) * 0.14,
            vx: (Math.random() - 0.5) * 0.22,
            vy: 1.55 + Math.random() * 0.65,
            vz: (Math.random() - 0.5) * 0.22,
            color: Math.random() > 0.35 ? '#ffab00' : '#ff5722',
            size: 0.055 + Math.random() * 0.035,
            life: 0.55,
          });
        }
      }
    }
  });

  return (
    <>
      <pointLight ref={light0Ref} color="#ffaa3b" intensity={0} distance={20} decay={0.9} />
      <pointLight ref={light1Ref} color="#ffaa3b" intensity={0} distance={20} decay={0.9} />
      <pointLight ref={light2Ref} color="#ffaa3b" intensity={0} distance={20} decay={0.9} />
      <pointLight ref={light3Ref} color="#ffaa3b" intensity={0} distance={20} decay={0.9} />
    </>
  );
};

const DROP_BOX_GEO = new THREE.BoxGeometry(0.28, 0.28, 0.28);
const fallbackDropMaterials = new Map<number, THREE.MeshLambertMaterial>();

const getDropSlotMaterial = (blockType: BlockType): THREE.Material => {
  const mat = TextureCache.getMaterial(blockType);
  if (mat) {
    return Array.isArray(mat) ? (mat[2] || mat[0]) : mat;
  }
  let cached = fallbackDropMaterials.get(blockType);
  if (!cached) {
    cached = new THREE.MeshLambertMaterial({ color: BLOCK_COLORS[blockType] || '#e2e8f0' });
    fallbackDropMaterials.set(blockType, cached);
  }
  return cached;
};

const BreakProgressController: React.FC<{
  isHoldingBreakRef: React.MutableRefObject<boolean>;
  activeBreakRef: React.MutableRefObject<{
    wx: number;
    wy: number;
    wz: number;
    block: BlockType;
    progress: number;
    durationMs: number;
    lastTickSoundAt: number;
    lastSwingAt: number;
  } | null>;
  aimedVoxelRef: React.MutableRefObject<AimedVoxelTarget | null>;
  playerPosRef: React.MutableRefObject<Vector3D>;
  currentBlockRef: React.MutableRefObject<BlockType>;
  gameModeRef: React.MutableRefObject<string>;
  toolEnchantmentsRef: React.MutableRefObject<Record<number, EnchantmentId[]> | undefined>;
  localSwingSeqRef: React.MutableRefObject<number>;
  particlesRef: React.MutableRefObject<any[]>;
  particlesEnabled: boolean;
  reduceVisualEffects: boolean;
  miningSpeedMultiplier?: number;
  onCompleteBreak: (point: THREE.Vector3, normal: THREE.Vector3) => void;
}> = ({
  isHoldingBreakRef,
  activeBreakRef,
  aimedVoxelRef,
  playerPosRef,
  currentBlockRef,
  gameModeRef,
  toolEnchantmentsRef,
  localSwingSeqRef,
  particlesRef,
  particlesEnabled,
  reduceVisualEffects,
  miningSpeedMultiplier = 1,
  onCompleteBreak,
}) => {
  const crackMeshRef = useRef<THREE.Mesh>(null);
  const crackMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const crackGeo = useMemo(() => new THREE.BoxGeometry(1.008, 1.008, 1.008), []);
  const crackTextures = useMemo(
    () => [0, 1, 2, 3, 4, 5].map((stage) => getBreakCrackTexture(stage)),
    []
  );
  const lastStageRef = useRef<number>(-1);
  const onCompleteBreakRef = useRef(onCompleteBreak);
  onCompleteBreakRef.current = onCompleteBreak;

  useEffect(() => {
    return () => {
      crackGeo.dispose();
    };
  }, [crackGeo]);

  useFrame((_, delta) => {
    const mesh = crackMeshRef.current;
    const mat = crackMatRef.current;
    if (!mesh || !mat) return;

    const isSurvival = isInventoryDropMode(gameModeRef.current);
    const aimed = aimedVoxelRef.current;
    if (!isSurvival || !isHoldingBreakRef.current || !aimed || aimed.hitBlock === BlockType.AIR || aimed.hitBlock === BlockType.BEDROCK) {
      if (activeBreakRef.current) activeBreakRef.current = null;
      if (mesh.visible) mesh.visible = false;
      lastStageRef.current = -1;
      return;
    }

    const p = playerPosRef.current;
    const dist = Math.hypot(aimed.hitX - p.x, aimed.hitY - p.y, aimed.hitZ - p.z);
    if (dist > 7.5 || aimed.hitBlock === BlockType.WATER || aimed.hitBlock === BlockType.LAVA) {
      activeBreakRef.current = null;
      mesh.visible = false;
      lastStageRef.current = -1;
      return;
    }

    const heldTool = currentBlockRef.current;
    const enchs = toolEnchantmentsRef.current?.[heldTool] || [];
    const baseMs = getBaseBlockBreakDurationMs(aimed.hitBlock, heldTool);
    const speedMult = getToolMiningSpeedMultiplier(enchs) * Math.max(0.5, miningSpeedMultiplier);
    const durationMs = Math.max(85, Math.round(baseMs / speedMult));

    const cur = activeBreakRef.current;
    const now = performance.now();
    if (!cur || cur.wx !== aimed.hitX || cur.wy !== aimed.hitY || cur.wz !== aimed.hitZ || cur.block !== aimed.hitBlock) {
      activeBreakRef.current = {
        wx: aimed.hitX,
        wy: aimed.hitY,
        wz: aimed.hitZ,
        block: aimed.hitBlock,
        progress: 0,
        durationMs,
        lastTickSoundAt: 0,
        lastSwingAt: 0,
      };
      lastStageRef.current = -1;
    }

    const state = activeBreakRef.current!;
    state.durationMs = durationMs;
    const dtMs = Math.min(delta, 0.08) * 1000;
    state.progress = Math.min(1, state.progress + dtMs / state.durationMs);

    mesh.visible = true;
    if (aimed.hitBlock === BlockType.SNOW_LAYER) {
      mesh.position.set(aimed.hitX, aimed.hitY - 0.375, aimed.hitZ);
      mesh.scale.set(1, 0.25, 1);
    } else if (aimed.hitBlock === BlockType.BED || aimed.hitBlock === BlockType.BED_HEAD) {
      mesh.position.set(aimed.hitX, aimed.hitY - 0.21875, aimed.hitZ);
      mesh.scale.set(0.96, 0.57, 0.98);
    } else {
      mesh.position.set(aimed.hitX, aimed.hitY, aimed.hitZ);
      mesh.scale.set(1, 1, 1);
    }

    const stage = Math.max(0, Math.min(5, Math.floor(state.progress * 6)));
    if (stage !== lastStageRef.current) {
      lastStageRef.current = stage;
      const tex = crackTextures[stage];
      if (tex && mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
    }

    if (now - state.lastSwingAt >= 230) {
      state.lastSwingAt = now;
      localSwingSeqRef.current += 1;
    }
    if (now - state.lastTickSoundAt >= 210) {
      state.lastTickSoundAt = now;
      playMiningTickSound(aimed.hitBlock);
      if (particlesEnabled && !reduceVisualEffects && particlesRef.current.length < 100) {
        const col = BLOCK_COLORS[aimed.hitBlock] || '#94a3b8';
        particlesRef.current.push({
          id: now + Math.random(),
          x: aimed.point.x + aimed.normal.x * 0.08,
          y: aimed.point.y + aimed.normal.y * 0.08,
          z: aimed.point.z + aimed.normal.z * 0.08,
          vx: (Math.random() - 0.5) * 1.4,
          vy: 1.4 + Math.random() * 0.8,
          vz: (Math.random() - 0.5) * 1.4,
          color: col,
          size: 0.09,
          life: 0.45,
        });
      }
    }

    if (state.progress >= 1) {
      activeBreakRef.current = null;
      mesh.visible = false;
      lastStageRef.current = -1;
      onCompleteBreakRef.current(aimed.point, aimed.normal);
    }
  });

  return (
    <mesh ref={crackMeshRef} geometry={crackGeo} visible={false} renderOrder={4}>
      <meshBasicMaterial
        ref={crackMatRef}
        transparent
        opacity={0.92}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-2}
      />
    </mesh>
  );
};

const MAX_WORLD_DROP_SLOTS = 64;
const WORLD_DROP_SLOTS = Array.from({ length: MAX_WORLD_DROP_SLOTS }, (_, i) => i);

const WorldDropSystem: React.FC<{
  worldDropsRef: React.MutableRefObject<WorldDropData[]>;
  playerPosRef: React.MutableRefObject<Vector3D>;
  getCollisionHeight: (x: number, z: number, currentY: number) => number;
  reduceVisualEffects: boolean;
  pickupRadius?: number;
  onPickupDrop: (drop: WorldDropData) => void;
  onDropsMutated: (drops: WorldDropData[]) => void;
}> = ({ worldDropsRef, playerPosRef, getCollisionHeight, reduceVisualEffects, pickupRadius = 2.55, onPickupDrop, onDropsMutated }) => {
  const slotMeshesRef = useRef<(THREE.Mesh | null)[]>([]);
  const slotBlockTypesRef = useRef<number[]>(new Array(MAX_WORLD_DROP_SLOTS).fill(-1));
  const onPickupDropRef = useRef(onPickupDrop);
  onPickupDropRef.current = onPickupDrop;
  const onDropsMutatedRef = useRef(onDropsMutated);
  onDropsMutatedRef.current = onDropsMutated;
  const lastSyncMsRef = useRef(0);

  useFrame((state, delta) => {
    const list = worldDropsRef.current;
    const maxSlots = reduceVisualEffects ? 32 : MAX_WORLD_DROP_SLOTS;
    if (!list || list.length === 0) {
      for (let i = 0; i < MAX_WORLD_DROP_SLOTS; i++) {
        const m = slotMeshesRef.current[i];
        if (m && m.visible) m.visible = false;
      }
      return;
    }

    const dt = Math.min(delta, 0.05);
    const elapsed = state.clock.elapsedTime;
    const now = Date.now();
    const p = playerPosRef.current;
    let mutated = false;
    let writeIdx = 0;

    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      const ageMs = now - (d.spawnedAt ?? d.createdAt ?? now);
      // Auto-expire dropped entities after 180s
      if (ageMs > 180000) {
        mutated = true;
        continue;
      }

      // Apply gravity & integration
      d.vy = Math.max(-18, d.vy - 14.5 * dt);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;

      // Ground landing using voxel collision surface (colH - 0.5 = exact top face)
      const colH = getCollisionHeight(d.x, d.z, d.y + 0.45);
      const restY = colH - 0.5 + 0.14;
      if (d.y <= restY) {
        d.y = restY;
        if (d.vy < -1.4) {
          d.vy = -d.vy * 0.28;
        } else {
          d.vy = 0;
        }
        d.vx *= 0.8;
        d.vz *= 0.8;
      } else {
        d.vx *= 0.96;
        d.vz *= 0.96;
      }

      // Soft magnetic pull + pickup hitbox when player approaches
      const dx = p.x - d.x;
      const dz = p.z - d.z;
      const dy = p.y - 0.78 - d.y;
      const horizDist = Math.hypot(dx, dz);
      if (ageMs > 280 && horizDist < pickupRadius && Math.abs(dy) < 2.2) {
        const pull = 8.5 * dt;
        const inv = 1 / Math.max(0.08, horizDist);
        d.x += dx * inv * pull;
        d.z += dz * inv * pull;
        d.y += dy * Math.min(1, 6.0 * dt);
      }

      if (ageMs > 240 && horizDist < 1.12 && Math.abs(dy) < 1.55) {
        mutated = true;
        onPickupDropRef.current({ ...d });
        continue;
      }

      list[writeIdx++] = d;
    }
    list.length = writeIdx;

    if (mutated && now - lastSyncMsRef.current > 220) {
      lastSyncMsRef.current = now;
      onDropsMutatedRef.current(list.map((it) => ({ ...it })));
    }

    // Bind visible pool meshes with zero allocations
    const renderLimit = Math.min(list.length, maxSlots);
    const maxRenderDistSq = reduceVisualEffects ? 24 * 24 : 38 * 38;
    let slotIdx = 0;
    for (let i = 0; i < list.length && slotIdx < renderLimit; i++) {
      const d = list[i];
      const distSq = (d.x - p.x) * (d.x - p.x) + (d.z - p.z) * (d.z - p.z);
      if (distSq > maxRenderDistSq) continue;
      const mesh = slotMeshesRef.current[slotIdx];
      if (!mesh) {
        slotIdx++;
        continue;
      }
      const dropType = (d.blockType ?? d.itemType) as BlockType;
      if (slotBlockTypesRef.current[slotIdx] !== dropType) {
        slotBlockTypesRef.current[slotIdx] = dropType;
        mesh.material = getDropSlotMaterial(dropType);
      }
      const phase = (d.x * 1.7 + d.z * 2.3) % 6.28;
      const bob = Math.sin(elapsed * 3.1 + phase) * 0.07 + 0.08;
      mesh.visible = true;
      mesh.position.set(d.x, d.y + bob, d.z);
      mesh.rotation.set(0, elapsed * 2.1 + phase, 0);
      const scaleMult = dropType === BlockType.CANDY_COIN_TOKEN ? 1.1 : 1.0;
      mesh.scale.setScalar(scaleMult);
      slotIdx++;
    }
    for (let i = slotIdx; i < MAX_WORLD_DROP_SLOTS; i++) {
      const m = slotMeshesRef.current[i];
      if (m && m.visible) m.visible = false;
    }
  });

  return (
    <group>
      {WORLD_DROP_SLOTS.map((idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            slotMeshesRef.current[idx] = el;
          }}
          geometry={DROP_BOX_GEO}
          visible={false}
          frustumCulled={false}
        />
      ))}
    </group>
  );
};

const AMBIENT_DUMMY = new THREE.Object3D();
const AMBIENT_COLOR = new THREE.Color();
const MAX_AMBIENT_PARTICLES = 44;

const AdaptiveQualityController: React.FC<{
  autoQuality: boolean;
  ultraOptimization: boolean;
  effectsQuality: 'high' | 'low';
  perfConfig?: PerformanceConfig;
  dprCap?: number;
  isSuspended?: boolean;
  onThermalLevelChange?: (level: 0 | 1 | 2 | 3) => void;
  adaptiveTierRef: React.MutableRefObject<'high' | 'balanced' | 'low'>;
  chunksRef: React.MutableRefObject<Record<string, Uint8Array>>;
  savedChunksRef: React.MutableRefObject<Record<string, Uint8Array>>;
  onPerfTelemetryRef: React.MutableRefObject<
    | ((telemetry: {
        fps: number;
        tier: 'high' | 'balanced' | 'low';
        activeChunks: number;
        cachedChunks: number;
        heapMb: number | null;
        thermalLevel?: 0 | 1 | 2 | 3;
        resolutionScale?: number;
        targetFps?: 30 | 45 | 60;
      }) => void)
    | undefined
  >;
}> = ({
  autoQuality,
  ultraOptimization,
  effectsQuality,
  perfConfig,
  dprCap = 1.25,
  isSuspended = false,
  onThermalLevelChange,
  adaptiveTierRef,
  chunksRef,
  savedChunksRef,
  onPerfTelemetryRef,
}) => {
  const { gl } = useThree();
  const frameCountRef = useRef(0);
  const windowMsRef = useRef(0);
  const lastTierRef = useRef<'high' | 'balanced' | 'low'>(ultraOptimization ? 'low' : effectsQuality === 'high' ? 'high' : 'balanced');
  const lastDprRef = useRef<number>(0);
  const effectiveConfig: PerformanceConfig = perfConfig || {
    renderDistance: 4,
    simulationDistance: 3,
    maxConcurrentChunks: 2,
    lightingQuality: 'low',
    particlesEnabled: true,
    maxEntities: 15,
    effectsQuality,
    reduceVisualEffects: ultraOptimization,
    autoQuality,
    targetFps: 45,
    resolutionScale: ultraOptimization ? 0.75 : 1.0,
    thermalProtection: true,
  };
  const thermalRef = useRef<ThermalGovernorState>(createInitialThermalState(effectiveConfig));

  useEffect(() => {
    const baseScale = Math.min(
      dprCap,
      ultraOptimization ? 0.75 : Math.max(0.65, Math.min(1.25, effectiveConfig.resolutionScale ?? 1))
    );
    if (Math.abs(baseScale - lastDprRef.current) > 0.01) {
      lastDprRef.current = baseScale;
      try {
        gl.setPixelRatio(baseScale);
      } catch {}
    }
  }, [gl, ultraOptimization, effectiveConfig.resolutionScale, dprCap]);

  useFrame((_, delta) => {
    if (isSuspended) return;
    frameCountRef.current += 1;
    windowMsRef.current += Math.min(delta, 0.25) * 1000;
    if (windowMsRef.current < 1200) return;

    const rawFps = Math.round((frameCountRef.current * 1000) / Math.max(1, windowMsRef.current));
    const configuredTargetFps: 30 | 45 | 60 = effectiveConfig.targetFps || 45;
    const fps = Math.max(1, Math.min(configuredTargetFps + 4, rawFps));
    frameCountRef.current = 0;
    windowMsRef.current = 0;

    const nextThermal = computeThermalAdjustment(thermalRef.current, rawFps, effectiveConfig);
    if (nextThermal.throttledLevel !== thermalRef.current.throttledLevel) {
      onThermalLevelChange?.(nextThermal.throttledLevel);
    }
    thermalRef.current = nextThermal;

    let nextTier: 'high' | 'balanced' | 'low' = ultraOptimization ? 'low' : effectsQuality === 'high' ? 'high' : 'balanced';
    if (autoQuality && !ultraOptimization) {
      if (nextThermal.throttledLevel >= 2 || rawFps < Math.max(22, configuredTargetFps * 0.65)) nextTier = 'low';
      else if (nextThermal.throttledLevel === 1 || rawFps < Math.max(34, configuredTargetFps * 0.85)) nextTier = 'balanced';
      else if (rawFps >= Math.min(54, configuredTargetFps - 4) && effectsQuality === 'high') nextTier = 'high';
    }
    adaptiveTierRef.current = nextTier;
    lastTierRef.current = nextTier;

    const targetDpr = Math.min(
      dprCap,
      ultraOptimization
        ? 0.75
        : Math.max(0.65, Math.min(1.25, nextThermal.effectiveResolutionScale))
    );
    if ((autoQuality || effectiveConfig.thermalProtection !== false || Math.abs(targetDpr - lastDprRef.current) > 0.03) && Math.abs(targetDpr - lastDprRef.current) > 0.03) {
      lastDprRef.current = targetDpr;
      try {
        gl.setPixelRatio(targetDpr);
      } catch {}
    }

    const mem = typeof performance !== 'undefined' ? (performance as any).memory : null;
    const heapMb = mem && typeof mem.usedJSHeapSize === 'number' ? Math.round(mem.usedJSHeapSize / (1024 * 1024)) : null;

    onPerfTelemetryRef.current?.({
      fps,
      tier: nextTier,
      activeChunks: Object.keys(chunksRef.current).length,
      cachedChunks: Object.keys(savedChunksRef.current).length,
      heapMb,
      thermalLevel: nextThermal.throttledLevel,
      resolutionScale: targetDpr,
      targetFps: configuredTargetFps,
    });
  });

  return null;
};

const AmbientEffectsSystem: React.FC<{
  playerPosRef: React.MutableRefObject<Vector3D>;
  gameTimeRef: React.MutableRefObject<number>;
  enabled: boolean;
  reduceVisualEffects: boolean;
  ultraOptimization: boolean;
  adaptiveTierRef: React.MutableRefObject<'high' | 'balanced' | 'low'>;
}> = ({ playerPosRef, gameTimeRef, enabled, reduceVisualEffects, ultraOptimization, adaptiveTierRef }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geoRef = useRef<THREE.BoxGeometry | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const lastBiomePollRef = useRef(0);
  const cachedBiomeRef = useRef('plains');

  const [posArr, velArr, lifeArr, colorIdxArr] = useMemo(() => {
    const p = new Float32Array(MAX_AMBIENT_PARTICLES * 3);
    const v = new Float32Array(MAX_AMBIENT_PARTICLES * 3);
    const l = new Float32Array(MAX_AMBIENT_PARTICLES);
    const c = new Uint8Array(MAX_AMBIENT_PARTICLES);
    for (let i = 0; i < MAX_AMBIENT_PARTICLES; i++) {
      l[i] = Math.random();
      c[i] = i % 3;
    }
    return [p, v, l, c];
  }, []);

  useEffect(() => {
    return () => {
      try {
        meshRef.current?.dispose?.();
        geoRef.current?.dispose?.();
        matRef.current?.dispose?.();
      } catch {}
    };
  }, []);

  useFrame((state, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    if (!enabled || ultraOptimization || reduceVisualEffects) {
      if (mesh.visible) mesh.visible = false;
      mesh.count = 0;
      return;
    }

    const pPos = playerPosRef.current;
    if (!pPos) return;
    const nowMs = performance.now();
    if (nowMs - lastBiomePollRef.current > 700) {
      lastBiomePollRef.current = nowMs;
      cachedBiomeRef.current = getWorldHeight(pPos.x, pPos.z).biome;
    }

    const tier = adaptiveTierRef.current;
    const budget = tier === 'low' ? 16 : tier === 'balanced' ? 28 : MAX_AMBIENT_PARTICLES;
    const dt = Math.min(delta, 0.08);
    const elapsed = state.clock.elapsedTime;
    const isUnderground = pPos.y < 52;
    const isNight = Math.sin(gameTimeRef.current) < 0.05;
    const biome = cachedBiomeRef.current;

    const c0 = isUnderground
      ? '#67e8f9'
      : biome === 'cherry'
        ? '#f9a8d4'
        : biome === 'autumn'
          ? '#f59e0b'
          : biome === 'desert' || biome === 'mesa'
            ? '#fcd34d'
            : biome === 'snow' || biome === 'mountains'
              ? '#e0f2fe'
              : '#bef264';
    const c1 = isUnderground
      ? '#fde68a'
      : biome === 'cherry'
        ? '#fbcfe8'
        : biome === 'autumn'
          ? '#fb7185'
          : biome === 'desert' || biome === 'mesa'
            ? '#f59e0b'
            : biome === 'snow' || biome === 'mountains'
              ? '#bae6fd'
              : isNight
                ? '#a3e635'
                : '#86efac';

    mesh.visible = true;
    for (let i = 0; i < budget; i++) {
      lifeArr[i] -= dt * (isUnderground ? 0.28 : 0.34);
      const baseIdx = i * 3;
      if (lifeArr[i] <= 0 || lifeArr[i] > 1) {
        lifeArr[i] = 0.65 + Math.random() * 0.45;
        posArr[baseIdx] = pPos.x + (Math.random() - 0.5) * 18;
        posArr[baseIdx + 1] = pPos.y + (Math.random() - 0.35) * 7;
        posArr[baseIdx + 2] = pPos.z + (Math.random() - 0.5) * 18;
        velArr[baseIdx] = (Math.random() - 0.5) * (biome === 'desert' || biome === 'mesa' ? 1.4 : 0.45);
        velArr[baseIdx + 1] =
          biome === 'cherry' || biome === 'autumn'
            ? -0.45 - Math.random() * 0.35
            : 0.18 + Math.random() * 0.32;
        velArr[baseIdx + 2] = (Math.random() - 0.5) * 0.45;
      }

      posArr[baseIdx] += (velArr[baseIdx] + Math.sin(elapsed * 1.4 + i) * 0.22) * dt;
      posArr[baseIdx + 1] += velArr[baseIdx + 1] * dt;
      posArr[baseIdx + 2] += (velArr[baseIdx + 2] + Math.cos(elapsed * 1.2 + i) * 0.22) * dt;

      const scaleBase = (biome === 'cherry' || biome === 'autumn' ? 0.11 : 0.085) * (0.55 + Math.sin(lifeArr[i] * Math.PI) * 0.65);
      AMBIENT_DUMMY.position.set(posArr[baseIdx], posArr[baseIdx + 1], posArr[baseIdx + 2]);
      AMBIENT_DUMMY.rotation.set(elapsed + i, elapsed * 0.7, 0);
      AMBIENT_DUMMY.scale.setScalar(Math.max(0.02, scaleBase));
      AMBIENT_DUMMY.updateMatrix();
      mesh.setMatrixAt(i, AMBIENT_DUMMY.matrix);

      AMBIENT_COLOR.set(colorIdxArr[i] === 0 ? c0 : c1);
      mesh.setColorAt(i, AMBIENT_COLOR);
    }

    mesh.count = budget;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[null as any, null as any, MAX_AMBIENT_PARTICLES]} frustumCulled={false}>
      <boxGeometry ref={geoRef} args={[1, 1, 1]} />
      <meshBasicMaterial ref={matRef} transparent opacity={0.76} depthWrite={false} />
    </instancedMesh>
  );
};

const PARTICLE_DUMMY = new THREE.Object3D();
const PARTICLE_COLOR = new THREE.Color();

const ParticleSystem: React.FC<{
  particlesRef: React.MutableRefObject<any[]>;
  enabled?: boolean;
  maxParticles?: number;
}> = ({ particlesRef, enabled = true, maxParticles = 150 }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geoRef = useRef<THREE.BoxGeometry | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const wasActiveRef = useRef(true);

  useEffect(() => {
    return () => {
      try {
        meshRef.current?.dispose?.();
        geoRef.current?.dispose?.();
        matRef.current?.dispose?.();
      } catch {}
    };
  }, []);

  useFrame((state, delta) => {
    const list = particlesRef.current;
    if (!enabled || list.length === 0) {
      if (!enabled && list.length > 0) list.length = 0;
      if (wasActiveRef.current && meshRef.current) {
        meshRef.current.count = 0;
        meshRef.current.visible = false;
        wasActiveRef.current = false;
      }
      return;
    }

    wasActiveRef.current = true;
    const minDelta = Math.min(delta, 0.1);
    
    // 1. Update particle physics in-place (incredibly fast, zero storage allocation)
    let activeCount = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.life -= minDelta * 2.5;
      if (p.life > 0) {
        p.x += p.vx * minDelta;
        p.y += p.vy * minDelta - 4.5 * minDelta; // gravity
        p.z += p.vz * minDelta;
        
        list[activeCount] = p;
        activeCount++;
      }
    }
    list.length = activeCount;

    // 2. Render active particles inside InstancedMesh
    if (meshRef.current) {
      if (activeCount === 0) {
        meshRef.current.count = 0;
        meshRef.current.visible = false;
        wasActiveRef.current = false;
        return;
      }
      meshRef.current.visible = true;
      const maxToRender = Math.min(activeCount, Math.max(16, Math.min(150, maxParticles)));
      for (let i = 0; i < maxToRender; i++) {
        const p = list[i];
        PARTICLE_DUMMY.position.set(p.x, p.y, p.z);
        PARTICLE_DUMMY.scale.set(p.size, p.size, p.size);
        PARTICLE_DUMMY.updateMatrix();
        meshRef.current.setMatrixAt(i, PARTICLE_DUMMY.matrix);
        
        PARTICLE_COLOR.set(p.color);
        meshRef.current.setColorAt(i, PARTICLE_COLOR);
      }
      meshRef.current.count = maxToRender;
      meshRef.current.instanceMatrix.needsUpdate = true;
      if (meshRef.current.instanceColor) {
        meshRef.current.instanceColor.needsUpdate = true;
      }
    }
  });

  return (
    <instancedMesh ref={meshRef} args={[null as any, null as any, 150]}>
      <boxGeometry ref={geoRef} args={[1, 1, 1]} />
      <meshBasicMaterial ref={matRef} transparent opacity={0.8} />
    </instancedMesh>
  );
};

export default React.memo(VoxelWorld);
