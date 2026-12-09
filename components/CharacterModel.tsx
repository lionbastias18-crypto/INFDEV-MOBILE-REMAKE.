import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BlockType, CharacterSkinId, CustomCharacterConfig, EquippedArmorState } from '../types';
import { BLOCK_COLORS } from '../constants';

export interface CharacterSkinPreset {
  id: CharacterSkinId;
  nameEs: string;
  nameEn: string;
  badgeColor: string;
  skin: string;
  hair: string;
  eyes: string;
  shirt: string;
  shirtAccent: string;
  pants: string;
  shoes: string;
  sole: string;
  accent: string;
  gear: CustomCharacterConfig['gear'];
  backGear: CustomCharacterConfig['backGear'];
  capeColor?: string;
  faceStyle?: CustomCharacterConfig['faceStyle'];
  hairStyle?: CustomCharacterConfig['hairStyle'];
  beardStyle?: CustomCharacterConfig['beardStyle'];
  hairHighlight?: string;
  eyebrowColor?: string;
  bodyStyle?: CustomCharacterConfig['bodyStyle'];
  shirtStyle?: CustomCharacterConfig['shirtStyle'];
  pantsStyle?: CustomCharacterConfig['pantsStyle'];
  shoeStyle?: CustomCharacterConfig['shoeStyle'];
  petId?: CustomCharacterConfig['petId'];
  auraEffect?: CustomCharacterConfig['auraEffect'];
  helmetItem?: string | null;
  chestplateItem?: string | null;
  leggingsItem?: string | null;
  bootsItem?: string | null;
  hatItem?: string | null;
  wingsItem?: string | null;
  wingsColor?: string;
  accessoryItem?: string | null;
  emoteId?: CustomCharacterConfig['emoteId'];
  monkeyMode?: boolean;
}

export const CHARACTER_SKINS: Record<CharacterSkinId, CharacterSkinPreset> = {
  cyber: {
    id: 'cyber',
    nameEs: 'Cyber Gamer',
    nameEn: 'Cyber Gamer',
    badgeColor: '#00ffcc',
    skin: '#fbc5a1',
    hair: '#2d1609',
    eyes: '#00ffcc',
    shirt: '#ff3366',
    shirtAccent: '#c81d4e',
    pants: '#18181b',
    shoes: '#f8fafc',
    sole: '#ff3366',
    accent: '#00ffcc',
    gear: 'headphones',
    backGear: 'backpack',
  },
  knight: {
    id: 'knight',
    nameEs: 'Caballero Real',
    nameEn: 'Royal Knight',
    badgeColor: '#fbbf24',
    skin: '#f5cfa8',
    hair: '#4a2c18',
    eyes: '#38bdf8',
    shirt: '#94a3b8',
    shirtAccent: '#1d4ed8',
    pants: '#475569',
    shoes: '#334155',
    sole: '#fbbf24',
    accent: '#fbbf24',
    gear: 'crown',
    backGear: 'cape',
    capeColor: '#dc2626',
  },
  explorer: {
    id: 'explorer',
    nameEs: 'Explorador',
    nameEn: 'Explorer',
    badgeColor: '#10b981',
    skin: '#e8b48a',
    hair: '#5c3a21',
    eyes: '#10b981',
    shirt: '#b45309',
    shirtAccent: '#059669',
    pants: '#3f6212',
    shoes: '#573b26',
    sole: '#1c1917',
    accent: '#34d399',
    gear: 'goggles',
    backGear: 'satchel',
  },
  mage: {
    id: 'mage',
    nameEs: 'Mago del Nether',
    nameEn: 'Nether Mage',
    badgeColor: '#c084fc',
    skin: '#e2c4b0',
    hair: '#1e1b4b',
    eyes: '#c084fc',
    shirt: '#312e81',
    shirtAccent: '#7e22ce',
    pants: '#1e1b4b',
    shoes: '#2e1065',
    sole: '#f59e0b',
    accent: '#f59e0b',
    gear: 'hood',
    backGear: 'cape',
    capeColor: '#6b21a8',
  },
  classic: {
    id: 'classic',
    nameEs: 'Aventurero',
    nameEn: 'Adventurer',
    badgeColor: '#38bdf8',
    skin: '#e5a87e',
    hair: '#3b2314',
    eyes: '#2563eb',
    shirt: '#0284c7',
    shirtAccent: '#0369a1',
    pants: '#1e3a8a',
    shoes: '#52525b',
    sole: '#18181b',
    accent: '#eab308',
    gear: 'none',
    backGear: 'backpack',
  },
  shadow: {
    id: 'shadow',
    nameEs: 'Ninja Sombra',
    nameEn: 'Shadow Ninja',
    badgeColor: '#ef4444',
    skin: '#eab696',
    hair: '#09090b',
    eyes: '#f59e0b',
    shirt: '#18181b',
    shirtAccent: '#dc2626',
    pants: '#09090b',
    shoes: '#27272a',
    sole: '#dc2626',
    accent: '#ef4444',
    gear: 'headband',
    backGear: 'sheath',
  },
  dragon: {
    id: 'dragon',
    nameEs: 'Dragón Carmesí',
    nameEn: 'Crimson Dragon',
    badgeColor: '#f97316',
    skin: '#f2b895',
    hair: '#7f1d1d',
    eyes: '#facc15',
    shirt: '#991b1b',
    shirtAccent: '#f97316',
    pants: '#1c1917',
    shoes: '#450a0a',
    sole: '#fb923c',
    accent: '#fbbf24',
    gear: 'crown',
    backGear: 'cape',
    capeColor: '#b91c1c',
  },
  angel: {
    id: 'angel',
    nameEs: 'Arcángel Celestial',
    nameEn: 'Celestial Angel',
    badgeColor: '#38bdf8',
    skin: '#fde0c8',
    hair: '#fef08a',
    eyes: '#38bdf8',
    shirt: '#f8fafc',
    shirtAccent: '#eab308',
    pants: '#e2e8f0',
    shoes: '#f1f5f9',
    sole: '#fbbf24',
    accent: '#fde047',
    gear: 'crown',
    backGear: 'cape',
    capeColor: '#38bdf8',
  },
  titan: {
    id: 'titan',
    nameEs: 'Titán Esmeralda',
    nameEn: 'Emerald Titan',
    badgeColor: '#10b981',
    skin: '#d9a786',
    hair: '#064e3b',
    eyes: '#34d399',
    shirt: '#065f46',
    shirtAccent: '#10b981',
    pants: '#1e293b',
    shoes: '#0f172a',
    sole: '#34d399',
    accent: '#6ee7b7',
    gear: 'goggles',
    backGear: 'sheath',
  },
  poseidon: {
    id: 'poseidon',
    nameEs: 'Señor de los Mares',
    nameEn: 'Lord of the Seas',
    badgeColor: '#06b6d4',
    skin: '#f0c4a0',
    hair: '#0e7490',
    eyes: '#22d3ee',
    shirt: '#0284c7',
    shirtAccent: '#eab308',
    pants: '#0c4a6e',
    shoes: '#0f172a',
    sole: '#22d3ee',
    accent: '#22d3ee',
    gear: 'crown',
    backGear: 'cape',
    capeColor: '#06b6d4',
  },
  obsidian: {
    id: 'obsidian',
    nameEs: 'Monarca Obsidiana',
    nameEn: 'Obsidian Monarch',
    badgeColor: '#a855f7',
    skin: '#d8b4fe',
    hair: '#1e1b4b',
    eyes: '#e879f9',
    shirt: '#1f1638',
    shirtAccent: '#9333ea',
    pants: '#0f0a1e',
    shoes: '#18181b',
    sole: '#c084fc',
    accent: '#e879f9',
    gear: 'crown',
    backGear: 'cape',
    capeColor: '#7e22ce',
  },
  custom: {
    id: 'custom',
    nameEs: 'Personalizado',
    nameEn: 'Custom Hero',
    badgeColor: '#a855f7',
    skin: '#f5cfa8',
    hair: '#2d1609',
    eyes: '#38bdf8',
    shirt: '#059669',
    shirtAccent: '#fbbf24',
    pants: '#1e293b',
    shoes: '#f8fafc',
    sole: '#10b981',
    accent: '#34d399',
    gear: 'none',
    backGear: 'cape',
    capeColor: '#7c3aed',
  },
};

export const DEFAULT_CUSTOM_SKIN: CustomCharacterConfig = {
  skin: '#f5cfa8',
  hair: '#2d1609',
  eyes: '#38bdf8',
  shirt: '#059669',
  shirtAccent: '#fbbf24',
  pants: '#1e293b',
  shoes: '#f8fafc',
  sole: '#10b981',
  accent: '#34d399',
  gear: 'none',
  backGear: 'backpack',
  capeColor: '#7c3aed',
  faceStyle: 'classic',
  hairStyle: 'classic',
  beardStyle: 'none',
  hairHighlight: '',
  eyebrowColor: '',
  bodyStyle: 'standard',
  shirtStyle: 'tunic',
  pantsStyle: 'classic',
  shoeStyle: 'sneakers',
  petId: 'none',
  auraEffect: 'none',
  wingsColor: '#7dd3fc',
  accessoryItem: null,
  emoteId: 'idle',
  monkeyMode: false,
};

const OVERLAY_GEARS = new Set<string>([
  'santa_hat',
  'elf_hat',
  'antlers',
  'snow_cap',
  'reindeer_beanie',
  'nutcracker_shako',
  'candy_crown',
  'polar_earmuffs',
  'frost_halo',
]);

const OVERLAY_BACK_GEARS = new Set<string>([
  'wings',
  'cape',
  'gift_sack',
  'candy_jetpack',
  'holiday_wings',
]);

export const resolveCharacterSkin = (
  skinId?: CharacterSkinId,
  customSkin?: CustomCharacterConfig
): CharacterSkinPreset => {
  if (skinId === 'custom' && customSkin) {
    return {
      ...CHARACTER_SKINS.custom,
      ...customSkin,
      id: 'custom',
      badgeColor: customSkin.accent || '#a855f7',
    };
  }
  const base = (skinId && CHARACTER_SKINS[skinId]) || CHARACTER_SKINS.cyber;
  if (!customSkin) return base;
  return {
    ...base,
    faceStyle: customSkin.faceStyle ?? base.faceStyle,
    hairStyle: customSkin.hairStyle ?? base.hairStyle,
    beardStyle: customSkin.beardStyle ?? base.beardStyle,
    hairHighlight: customSkin.hairHighlight ?? base.hairHighlight,
    eyebrowColor: customSkin.eyebrowColor ?? base.eyebrowColor,
    bodyStyle: customSkin.bodyStyle ?? base.bodyStyle,
    shirtStyle: customSkin.shirtStyle ?? base.shirtStyle,
    pantsStyle: customSkin.pantsStyle ?? base.pantsStyle,
    shoeStyle: customSkin.shoeStyle ?? base.shoeStyle,
    petId: customSkin.petId ?? base.petId,
    auraEffect: customSkin.auraEffect ?? base.auraEffect,
    helmetItem: customSkin.helmetItem ?? base.helmetItem,
    chestplateItem: customSkin.chestplateItem ?? base.chestplateItem,
    leggingsItem: customSkin.leggingsItem ?? base.leggingsItem,
    bootsItem: customSkin.bootsItem ?? base.bootsItem,
    wingsItem: customSkin.wingsItem ?? base.wingsItem,
    wingsColor: customSkin.wingsColor ?? base.wingsColor,
    accessoryItem: customSkin.accessoryItem ?? base.accessoryItem,
    emoteId: customSkin.emoteId ?? base.emoteId,
    monkeyMode: customSkin.monkeyMode ?? base.monkeyMode,
    capeColor: customSkin.backGear === 'cape' ? (customSkin.capeColor || base.capeColor) : base.capeColor,
    gear: customSkin.gear && OVERLAY_GEARS.has(customSkin.gear) ? customSkin.gear : base.gear,
    backGear: customSkin.backGear && OVERLAY_BACK_GEARS.has(customSkin.backGear) ? customSkin.backGear : base.backGear,
  };
};

const noRaycast = () => {};

// Tool tier lookup for 3D held item visuals
const getHeldToolInfo = (blockType: BlockType): {
  kind: 'sword' | 'pickaxe' | 'axe' | 'shovel';
  blade: string;
  guard: string;
  emissive: string;
  emissiveIntensity: number;
  metalness: number;
  roughness: number;
} | null => {
  const tiers = {
    wood: { blade: '#b6895b', guard: '#6d4423', emissive: '#000000', emissiveIntensity: 0, metalness: 0.05, roughness: 0.88 },
    stone: { blade: '#94a3b8', guard: '#475569', emissive: '#000000', emissiveIntensity: 0, metalness: 0.25, roughness: 0.72 },
    iron: { blade: '#e2e8f0', guard: '#64748b', emissive: '#1e293b', emissiveIntensity: 0.08, metalness: 0.85, roughness: 0.24 },
    gold: { blade: '#facc15', guard: '#b45309', emissive: '#ca8a04', emissiveIntensity: 0.18, metalness: 0.9, roughness: 0.18 },
    diamond: { blade: '#38bdf8', guard: '#0369a1', emissive: '#0284c7', emissiveIntensity: 0.28, metalness: 0.78, roughness: 0.18 },
    candy: { blade: '#f43f5e', guard: '#f8fafc', emissive: '#e11d48', emissiveIntensity: 0.22, metalness: 0.35, roughness: 0.3 },
    frost: { blade: '#7dd3fc', guard: '#0284c7', emissive: '#38bdf8', emissiveIntensity: 0.32, metalness: 0.65, roughness: 0.2 },
    evergreen: { blade: '#16a34a', guard: '#facc15', emissive: '#15803d', emissiveIntensity: 0.15, metalness: 0.45, roughness: 0.4 },
    snow: { blade: '#e0f2fe', guard: '#3b82f6', emissive: '#60a5fa', emissiveIntensity: 0.16, metalness: 0.55, roughness: 0.3 },
  };
  switch (blockType) {
    case BlockType.WOOD_SWORD: return { kind: 'sword', ...tiers.wood };
    case BlockType.STONE_SWORD: return { kind: 'sword', ...tiers.stone };
    case BlockType.SWORD: return { kind: 'sword', ...tiers.iron };
    case BlockType.GOLD_SWORD: return { kind: 'sword', ...tiers.gold };
    case BlockType.DIAMOND_SWORD: return { kind: 'sword', ...tiers.diamond };
    case BlockType.CANDY_CANE_SWORD: return { kind: 'sword', ...tiers.candy };

    case BlockType.WOOD_PICKAXE: return { kind: 'pickaxe', ...tiers.wood };
    case BlockType.PICKAXE: return { kind: 'pickaxe', ...tiers.stone };
    case BlockType.IRON_PICKAXE: return { kind: 'pickaxe', ...tiers.iron };
    case BlockType.GOLD_PICKAXE: return { kind: 'pickaxe', ...tiers.gold };
    case BlockType.DIAMOND_PICKAXE: return { kind: 'pickaxe', ...tiers.diamond };
    case BlockType.FROST_PICKAXE: return { kind: 'pickaxe', ...tiers.frost };

    case BlockType.AXE: return { kind: 'axe', ...tiers.wood };
    case BlockType.STONE_AXE: return { kind: 'axe', ...tiers.stone };
    case BlockType.IRON_AXE: return { kind: 'axe', ...tiers.iron };
    case BlockType.GOLD_AXE: return { kind: 'axe', ...tiers.gold };
    case BlockType.DIAMOND_AXE: return { kind: 'axe', ...tiers.diamond };
    case BlockType.EVERGREEN_AXE: return { kind: 'axe', ...tiers.evergreen };

    case BlockType.WOOD_SHOVEL: return { kind: 'shovel', ...tiers.wood };
    case BlockType.SHOVEL: return { kind: 'shovel', ...tiers.stone };
    case BlockType.IRON_SHOVEL: return { kind: 'shovel', ...tiers.iron };
    case BlockType.GOLD_SHOVEL: return { kind: 'shovel', ...tiers.gold };
    case BlockType.DIAMOND_SHOVEL: return { kind: 'shovel', ...tiers.diamond };
    case BlockType.SNOW_SHOVEL: return { kind: 'shovel', ...tiers.snow };
    default: return null;
  }
};

// Held 3D item/block in character hand (reusable in 3rd person, OtherPlayer, and 1st person)
export const HeldItemMesh: React.FC<{ blockType?: BlockType; disableRaycast?: boolean }> = ({
  blockType,
  disableRaycast = false,
}) => {
  if (blockType === undefined || blockType === BlockType.AIR) return null;

  const rc = disableRaycast ? noRaycast : undefined;
  const color = BLOCK_COLORS[blockType] || '#a47e54';
  const toolInfo = getHeldToolInfo(blockType);

  if (toolInfo?.kind === 'sword') {
    return (
      <group position={[0, -0.04, -0.14]} rotation={[-Math.PI / 4, 0, 0]}>
        <mesh position={[0, -0.06, 0]} raycast={rc}>
          <boxGeometry args={[0.04, 0.14, 0.04]} />
          <meshStandardMaterial color="#5c3a21" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.02, 0]} raycast={rc}>
          <boxGeometry args={[0.15, 0.036, 0.055]} />
          <meshStandardMaterial color={toolInfo.guard} metalness={toolInfo.metalness} roughness={toolInfo.roughness} />
        </mesh>
        <mesh position={[0, 0.22, 0]} raycast={rc}>
          <boxGeometry args={[0.056, 0.36, 0.024]} />
          <meshStandardMaterial
            color={toolInfo.blade}
            metalness={toolInfo.metalness}
            roughness={toolInfo.roughness}
            emissive={toolInfo.emissive}
            emissiveIntensity={toolInfo.emissiveIntensity}
          />
        </mesh>
      </group>
    );
  }

  if (toolInfo?.kind === 'pickaxe') {
    return (
      <group position={[0, -0.04, -0.14]} rotation={[-Math.PI / 4, 0, 0]}>
        <mesh position={[0, 0.08, 0]} raycast={rc}>
          <boxGeometry args={[0.036, 0.34, 0.036]} />
          <meshStandardMaterial color="#6a4d36" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.24, 0]} raycast={rc}>
          <boxGeometry args={[0.24, 0.052, 0.05]} />
          <meshStandardMaterial
            color={toolInfo.blade}
            metalness={toolInfo.metalness}
            roughness={toolInfo.roughness}
            emissive={toolInfo.emissive}
            emissiveIntensity={toolInfo.emissiveIntensity}
          />
        </mesh>
        <mesh position={[-0.125, 0.205, 0]} raycast={rc}>
          <boxGeometry args={[0.05, 0.06, 0.045]} />
          <meshStandardMaterial color={toolInfo.blade} metalness={toolInfo.metalness} roughness={toolInfo.roughness} />
        </mesh>
        <mesh position={[0.125, 0.205, 0]} raycast={rc}>
          <boxGeometry args={[0.05, 0.06, 0.045]} />
          <meshStandardMaterial color={toolInfo.blade} metalness={toolInfo.metalness} roughness={toolInfo.roughness} />
        </mesh>
      </group>
    );
  }

  if (toolInfo?.kind === 'axe') {
    return (
      <group position={[0, -0.04, -0.14]} rotation={[-Math.PI / 4, 0, 0]}>
        <mesh position={[0, 0.08, 0]} raycast={rc}>
          <boxGeometry args={[0.036, 0.34, 0.036]} />
          <meshStandardMaterial color="#6a4d36" roughness={0.85} />
        </mesh>
        <mesh position={[0.05, 0.22, 0]} raycast={rc}>
          <boxGeometry args={[0.13, 0.12, 0.046]} />
          <meshStandardMaterial
            color={toolInfo.blade}
            metalness={toolInfo.metalness}
            roughness={toolInfo.roughness}
            emissive={toolInfo.emissive}
            emissiveIntensity={toolInfo.emissiveIntensity}
          />
        </mesh>
        <mesh position={[0.105, 0.19, 0]} raycast={rc}>
          <boxGeometry args={[0.045, 0.07, 0.04]} />
          <meshStandardMaterial color={toolInfo.blade} metalness={toolInfo.metalness} roughness={toolInfo.roughness} />
        </mesh>
      </group>
    );
  }

  if (toolInfo?.kind === 'shovel') {
    return (
      <group position={[0, -0.04, -0.14]} rotation={[-Math.PI / 4, 0, 0]}>
        <mesh position={[0, 0.07, 0]} raycast={rc}>
          <boxGeometry args={[0.035, 0.32, 0.035]} />
          <meshStandardMaterial color="#6a4d36" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.23, 0]} raycast={rc}>
          <boxGeometry args={[0.105, 0.125, 0.038]} />
          <meshStandardMaterial
            color={toolInfo.blade}
            metalness={toolInfo.metalness}
            roughness={toolInfo.roughness}
            emissive={toolInfo.emissive}
            emissiveIntensity={toolInfo.emissiveIntensity}
          />
        </mesh>
      </group>
    );
  }

  if (blockType === BlockType.TORCH) {
    return (
      <group position={[0, -0.03, -0.1]} rotation={[-Math.PI / 6, 0, 0]}>
        <mesh position={[0, 0.055, 0]} raycast={rc}>
          <boxGeometry args={[0.048, 0.21, 0.048]} />
          <meshStandardMaterial color="#6d4423" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.165, 0]} raycast={rc}>
          <boxGeometry args={[0.054, 0.03, 0.054]} />
          <meshStandardMaterial color="#2b1b12" emissive="#ff5500" emissiveIntensity={0.35} roughness={0.7} />
        </mesh>
        <mesh position={[0, 0.205, 0]} raycast={rc}>
          <boxGeometry args={[0.058, 0.065, 0.058]} />
          <meshStandardMaterial color="#ffcc33" emissive="#ff8800" emissiveIntensity={1.6} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.242, 0]} raycast={rc}>
          <boxGeometry args={[0.034, 0.032, 0.034]} />
          <meshStandardMaterial color="#fff9c4" emissive="#ffe066" emissiveIntensity={2.0} roughness={0.1} />
        </mesh>
      </group>
    );
  }

  if (blockType === BlockType.BED) {
    return (
      <group position={[0, -0.04, -0.14]} rotation={[0.25, 0.55, 0]}>
        {/* Wooden base & legs */}
        <mesh position={[0, -0.02, 0]} raycast={rc}>
          <boxGeometry args={[0.16, 0.04, 0.28]} />
          <meshStandardMaterial color="#7c5338" roughness={0.85} />
        </mesh>
        {/* Red wool blanket */}
        <mesh position={[0, 0.022, 0.035]} raycast={rc}>
          <boxGeometry args={[0.162, 0.048, 0.21]} />
          <meshStandardMaterial color="#e53935" roughness={0.85} />
        </mesh>
        {/* White pillow */}
        <mesh position={[0, 0.03, -0.095]} raycast={rc}>
          <boxGeometry args={[0.14, 0.055, 0.08]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.8} />
        </mesh>
      </group>
    );
  }

  if (blockType === BlockType.HOT_COCOA) {
    return (
      <group position={[0, -0.02, -0.12]} rotation={[0.1, 0.3, 0]}>
        <mesh raycast={rc}>
          <boxGeometry args={[0.13, 0.14, 0.13]} />
          <meshStandardMaterial color="#b91c1c" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.065, 0]} raycast={rc}>
          <boxGeometry args={[0.1, 0.02, 0.1]} />
          <meshStandardMaterial color="#fef3c7" roughness={0.4} />
        </mesh>
      </group>
    );
  }

  if (blockType === BlockType.GINGERBREAD_COOKIE) {
    return (
      <mesh position={[0, -0.02, -0.12]} rotation={[0.25, 0.4, 0]} raycast={rc}>
        <boxGeometry args={[0.15, 0.17, 0.04]} />
        <meshStandardMaterial color="#b45309" roughness={0.8} />
      </mesh>
    );
  }

  return (
    <mesh position={[0, -0.04, -0.12]} rotation={[0.2, 0.45, 0]} raycast={rc}>
      <boxGeometry args={[0.17, 0.17, 0.17]} />
      <meshStandardMaterial color={color} roughness={0.72} metalness={0.08} />
    </mesh>
  );
};

export interface CharacterModelRefs {
  bodyRootRef?: React.RefObject<THREE.Group | null>;
  headGroupRef?: React.RefObject<THREE.Group | null>;
  torsoGroupRef?: React.RefObject<THREE.Group | null>;
  leftArmRef?: React.RefObject<THREE.Group | null>;
  rightArmRef?: React.RefObject<THREE.Group | null>;
  leftLegRef?: React.RefObject<THREE.Group | null>;
  rightLegRef?: React.RefObject<THREE.Group | null>;
  capeRef?: React.RefObject<THREE.Mesh | null>;
}

interface CharacterModelProps {
  skinId?: CharacterSkinId;
  customSkin?: CustomCharacterConfig;
  heldBlock?: BlockType;
  equippedArmor?: EquippedArmorState;
  refs?: CharacterModelRefs;
  showContactShadow?: boolean;
  isKnight?: boolean;
}

/**
 * Rich composite PBR 3D character mesh oriented forward toward -Z
 * (matching Three.js camera & movement yaw=0 forward vector).
 * Grounded at local y=0 (feet bottom = 0, top of head = ~1.62).
 */
const CharacterCompanionPetMesh: React.FC<{
  petId?: CustomCharacterConfig['petId'];
  auraEffect?: CustomCharacterConfig['auraEffect'];
}> = ({ petId, auraEffect }) => {
  const petGroupRef = useRef<THREE.Group>(null);
  const auraGroupRef = useRef<THREE.Group>(null);

  useFrame((state) => {
    const t = state.clock.getElapsedTime();
    if (petGroupRef.current && petId && petId !== 'none') {
      const hover = petId === 'cyber_drone' || petId === 'robin_bird' ? 0.12 : 0.04;
      petGroupRef.current.position.y = (petId === 'cyber_drone' || petId === 'robin_bird' ? 1.45 : 0.32) + Math.sin(t * 3.1) * hover;
      petGroupRef.current.rotation.y = Math.sin(t * 1.4) * 0.35;
    }
    if (auraGroupRef.current && auraEffect && auraEffect !== 'none') {
      auraGroupRef.current.rotation.y = t * 1.25;
    }
  });

  return (
    <>
      {auraEffect && auraEffect !== 'none' && (
        <group ref={auraGroupRef} position={[0, 0.78, 0]}>
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const angle = (idx / 6) * Math.PI * 2;
            const r = 0.52;
            const yOff = ((idx % 3) - 1) * 0.24;
            const color =
              auraEffect === 'frost_sparkles'
                ? '#7dd3fc'
                : auraEffect === 'emerald_pulse'
                  ? '#34d399'
                  : idx % 2 === 0
                    ? '#fb7185'
                    : '#facc15';
            return (
              <mesh
                key={idx}
                position={[Math.cos(angle) * r, yOff, Math.sin(angle) * r]}
                raycast={noRaycast}
              >
                <boxGeometry args={[0.065, 0.065, 0.065]} />
                <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.2} />
              </mesh>
            );
          })}
        </group>
      )}

      {petId && petId !== 'none' && (
        <group ref={petGroupRef} position={[0.66, 0.36, -0.05]}>
          {petId === 'cyber_drone' && (
            <group>
              <mesh raycast={noRaycast}>
                <boxGeometry args={[0.24, 0.16, 0.24]} />
                <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.25} />
              </mesh>
              <mesh position={[0, 0, -0.125]} raycast={noRaycast}>
                <boxGeometry args={[0.14, 0.06, 0.02]} />
                <meshStandardMaterial color="#00ffcc" emissive="#00ffcc" emissiveIntensity={1.4} />
              </mesh>
              <mesh position={[0, 0.12, 0]} raycast={noRaycast}>
                <boxGeometry args={[0.32, 0.02, 0.05]} />
                <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.6} />
              </mesh>
            </group>
          )}
          {petId === 'ginger_buddy' && (
            <group>
              <mesh raycast={noRaycast}>
                <boxGeometry args={[0.22, 0.26, 0.1]} />
                <meshStandardMaterial color="#b45309" roughness={0.82} />
              </mesh>
              <mesh position={[-0.05, 0.05, -0.055]} raycast={noRaycast}>
                <boxGeometry args={[0.04, 0.04, 0.01]} />
                <meshStandardMaterial color="#f8fafc" />
              </mesh>
              <mesh position={[0.05, 0.05, -0.055]} raycast={noRaycast}>
                <boxGeometry args={[0.04, 0.04, 0.01]} />
                <meshStandardMaterial color="#f8fafc" />
              </mesh>
              <mesh position={[0, -0.03, -0.055]} raycast={noRaycast}>
                <boxGeometry args={[0.05, 0.05, 0.015]} />
                <meshStandardMaterial color="#e11d48" />
              </mesh>
            </group>
          )}
          {petId === 'robin_bird' && (
            <group>
              <mesh raycast={noRaycast}>
                <boxGeometry args={[0.2, 0.18, 0.22]} />
                <meshStandardMaterial color="#dc2626" roughness={0.75} />
              </mesh>
              <mesh position={[0, -0.02, -0.115]} raycast={noRaycast}>
                <boxGeometry args={[0.14, 0.1, 0.02]} />
                <meshStandardMaterial color="#fb923c" roughness={0.7} />
              </mesh>
              <mesh position={[0, 0.02, -0.14]} raycast={noRaycast}>
                <boxGeometry args={[0.05, 0.04, 0.06]} />
                <meshStandardMaterial color="#facc15" roughness={0.5} />
              </mesh>
            </group>
          )}
          {petId === 'snowman_pet' && (
            <group>
              <mesh position={[0, -0.08, 0]} raycast={noRaycast}>
                <boxGeometry args={[0.24, 0.2, 0.24]} />
                <meshStandardMaterial color="#f8fafc" roughness={0.85} />
              </mesh>
              <mesh position={[0, 0.11, 0]} raycast={noRaycast}>
                <boxGeometry args={[0.18, 0.18, 0.18]} />
                <meshStandardMaterial color="#ffffff" roughness={0.85} />
              </mesh>
              <mesh position={[0, 0.11, -0.11]} raycast={noRaycast}>
                <boxGeometry args={[0.04, 0.04, 0.08]} />
                <meshStandardMaterial color="#f97316" roughness={0.7} />
              </mesh>
              <mesh position={[0, 0.23, 0]} raycast={noRaycast}>
                <boxGeometry args={[0.2, 0.06, 0.2]} />
                <meshStandardMaterial color="#18181b" roughness={0.6} />
              </mesh>
            </group>
          )}
          {petId === 'reindeer_pet' && (
            <group>
              <mesh raycast={noRaycast}>
                <boxGeometry args={[0.22, 0.2, 0.26]} />
                <meshStandardMaterial color="#78350f" roughness={0.82} />
              </mesh>
              <mesh position={[0, 0.04, -0.14]} raycast={noRaycast}>
                <boxGeometry args={[0.06, 0.06, 0.04]} />
                <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={1.1} />
              </mesh>
              <mesh position={[-0.08, 0.17, -0.04]} raycast={noRaycast}>
                <boxGeometry args={[0.04, 0.14, 0.04]} />
                <meshStandardMaterial color="#d97706" roughness={0.75} />
              </mesh>
              <mesh position={[0.08, 0.17, -0.04]} raycast={noRaycast}>
                <boxGeometry args={[0.04, 0.14, 0.04]} />
                <meshStandardMaterial color="#d97706" roughness={0.75} />
              </mesh>
            </group>
          )}
          {petId === 'frost_fox' && (
            <group>
              <mesh raycast={noRaycast}>
                <boxGeometry args={[0.22, 0.18, 0.28]} />
                <meshStandardMaterial color="#bae6fd" roughness={0.6} />
              </mesh>
              <mesh position={[-0.07, 0.13, -0.08]} raycast={noRaycast}>
                <boxGeometry args={[0.05, 0.09, 0.05]} />
                <meshStandardMaterial color="#0284c7" />
              </mesh>
              <mesh position={[0.07, 0.13, -0.08]} raycast={noRaycast}>
                <boxGeometry args={[0.05, 0.09, 0.05]} />
                <meshStandardMaterial color="#0284c7" />
              </mesh>
              <mesh position={[0, 0.02, 0.18]} raycast={noRaycast}>
                <boxGeometry args={[0.12, 0.12, 0.16]} />
                <meshStandardMaterial color="#e0f2fe" emissive="#38bdf8" emissiveIntensity={0.35} />
              </mesh>
            </group>
          )}
        </group>
      )}
    </>
  );
};

export const CharacterModel: React.FC<CharacterModelProps> = ({
  skinId = 'cyber',
  customSkin,
  heldBlock,
  equippedArmor,
  refs,
  showContactShadow = true,
}) => {
  const skin = resolveCharacterSkin(skinId, customSkin);
  const isMetallicChest = skinId === 'knight' || skinId === 'titan' || skinId === 'angel' || skinId === 'poseidon' || skinId === 'obsidian' || skin.shirtStyle === 'armor_plate';
  const bodyScaleX = skin.bodyStyle === 'athletic' ? 1.08 : skin.bodyStyle === 'winter_heavy' ? 1.12 : 1.0;
  const effectiveBrowColor = skin.eyebrowColor || skin.hair;
  const effectiveHairAccent = skin.hairHighlight || skin.accent;

  const hasFrostHelmet = equippedArmor?.helmet === BlockType.FROST_HELMET || skin.helmetItem === 'frost_helmet';
  const hasCandyHelmet = equippedArmor?.helmet === BlockType.CANDY_HELMET || skin.helmetItem === 'candy_helmet';
  const hasFrostChest = equippedArmor?.chestplate === BlockType.FROST_CHESTPLATE || skin.chestplateItem === 'frost_chestplate';
  const hasCandyChest = equippedArmor?.chestplate === BlockType.CANDY_CHESTPLATE || skin.chestplateItem === 'candy_chestplate';
  const hasFrostLegs = equippedArmor?.leggings === BlockType.FROST_LEGGINGS || skin.leggingsItem === 'frost_leggings';
  const hasCandyLegs = equippedArmor?.leggings === BlockType.CANDY_LEGGINGS || skin.leggingsItem === 'candy_leggings';
  const hasFrostBoots = equippedArmor?.boots === BlockType.FROST_BOOTS || skin.bootsItem === 'frost_boots';
  const hasCandyBoots = equippedArmor?.boots === BlockType.CANDY_BOOTS || skin.bootsItem === 'candy_boots';
  const hasSkates =
    heldBlock === BlockType.ICE_SKATES ||
    equippedArmor?.boots === BlockType.ICE_SKATES ||
    skin.bootsItem === 'ice_skates' ||
    skin.shoeStyle === 'ice_skates';

  const shadowTex = useMemo(() => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
      grad.addColorStop(0, 'rgba(0,0,0,0.48)');
      grad.addColorStop(0.65, 'rgba(0,0,0,0.18)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

  useEffect(() => {
    return () => {
      shadowTex?.dispose();
    };
  }, [shadowTex]);

  return (
    <group>
      {/* Contact ground shadow */}
      {showContactShadow && shadowTex && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
          <planeGeometry args={[0.95, 0.95]} />
          <meshBasicMaterial map={shadowTex} transparent depthWrite={false} opacity={0.85} />
        </mesh>
      )}

      <group ref={refs?.bodyRootRef} name="bodyRoot">
      {/* 1. HEAD & ACCESSORIES (Neck pivot at y = 1.15) */}
      <group ref={refs?.headGroupRef} name="headGroup" position={[0, 1.15, 0]}>
        {/* Base Head */}
        <mesh position={[0, 0.21, 0]}>
          <boxGeometry args={[0.4, 0.4, 0.4]} />
          <meshStandardMaterial color={skin.skin} roughness={0.78} metalness={0.02} />
        </mesh>

        {/* Expressive Eyes & Brows facing -Z */}
        {skin.gear === 'headphones' ? (
          <>
            {/* Cyber Visor Frame */}
            <mesh position={[0, 0.22, -0.203]}>
              <boxGeometry args={[0.32, 0.075, 0.025]} />
              <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.7} />
            </mesh>
            {/* Glowing Visor Lenses */}
            <mesh position={[-0.08, 0.22, -0.214]}>
              <boxGeometry args={[0.1, 0.042, 0.012]} />
              <meshStandardMaterial color={skin.accent} emissive={skin.accent} emissiveIntensity={1.1} roughness={0.15} />
            </mesh>
            <mesh position={[0.08, 0.22, -0.214]}>
              <boxGeometry args={[0.1, 0.042, 0.012]} />
              <meshStandardMaterial color={skin.accent} emissive={skin.accent} emissiveIntensity={1.1} roughness={0.15} />
            </mesh>
          </>
        ) : (
          <>
            {/* Left & Right Eye Whites */}
            <mesh position={[-0.085, 0.22, -0.202]}>
              <boxGeometry args={[0.08, 0.055, 0.01]} />
              <meshStandardMaterial color="#ffffff" roughness={0.3} />
            </mesh>
            <mesh position={[0.085, 0.22, -0.202]}>
              <boxGeometry args={[0.08, 0.055, 0.01]} />
              <meshStandardMaterial color="#ffffff" roughness={0.3} />
            </mesh>
            {/* Colored Irises */}
            <mesh position={[-0.08, 0.22, -0.207]}>
              <boxGeometry args={[0.045, 0.048, 0.01]} />
              <meshStandardMaterial
                color={skin.eyes}
                emissive={skinId === 'mage' || skinId === 'shadow' ? skin.eyes : '#000000'}
                emissiveIntensity={skinId === 'mage' || skinId === 'shadow' ? 0.9 : 0}
                roughness={0.25}
              />
            </mesh>
            <mesh position={[0.08, 0.22, -0.207]}>
              <boxGeometry args={[0.045, 0.048, 0.01]} />
              <meshStandardMaterial
                color={skin.eyes}
                emissive={skinId === 'mage' || skinId === 'shadow' ? skin.eyes : '#000000'}
                emissiveIntensity={skinId === 'mage' || skinId === 'shadow' ? 0.9 : 0}
                roughness={0.25}
              />
            </mesh>
            {/* Eyebrows */}
            <mesh position={[-0.085, 0.27, -0.204]}>
              <boxGeometry args={[0.095, 0.02, 0.012]} />
              <meshStandardMaterial color={effectiveBrowColor} roughness={0.85} />
            </mesh>
            <mesh position={[0.085, 0.27, -0.204]}>
              <boxGeometry args={[0.095, 0.02, 0.012]} />
              <meshStandardMaterial color={effectiveBrowColor} roughness={0.85} />
            </mesh>
          </>
        )}

        {/* Nose, Smile & Optional Beard / Mask */}
        {skinId === 'shadow' ? (
          <mesh position={[0, 0.11, -0.198]}>
            <boxGeometry args={[0.41, 0.15, 0.41]} />
            <meshStandardMaterial color="#18181b" roughness={0.88} />
          </mesh>
        ) : (
          <>
            <mesh position={[0, 0.155, -0.204]}>
              <boxGeometry args={[0.04, 0.04, 0.018]} />
              <meshStandardMaterial color="#d89b76" roughness={0.78} />
            </mesh>
            <mesh position={[0, 0.095, -0.202]}>
              <boxGeometry args={[skin.faceStyle === 'happy' ? 0.14 : 0.11, skin.faceStyle === 'happy' ? 0.032 : 0.022, 0.01]} />
              <meshStandardMaterial color={skin.faceStyle === 'happy' ? '#f43f5e' : '#8c583a'} roughness={0.75} />
            </mesh>
            {skin.beardStyle === 'stubble' && (
              <mesh position={[0, 0.055, -0.203]}>
                <boxGeometry args={[0.24, 0.08, 0.015]} />
                <meshStandardMaterial color={skin.hair} roughness={0.92} transparent opacity={0.65} />
              </mesh>
            )}
            {skin.beardStyle === 'goatee' && (
              <mesh position={[0, 0.045, -0.206]}>
                <boxGeometry args={[0.14, 0.11, 0.035]} />
                <meshStandardMaterial color={skin.hair} roughness={0.9} />
              </mesh>
            )}
            {skin.beardStyle === 'santa_beard' && (
              <group position={[0, 0.02, -0.215]}>
                <mesh position={[0, 0.04, 0]}>
                  <boxGeometry args={[0.32, 0.12, 0.06]} />
                  <meshStandardMaterial color="#f8fafc" roughness={0.92} />
                </mesh>
                <mesh position={[0, -0.07, 0.01]}>
                  <boxGeometry args={[0.24, 0.14, 0.07]} />
                  <meshStandardMaterial color="#ffffff" roughness={0.92} />
                </mesh>
              </group>
            )}
          </>
        )}

        {/* 3D Layered Hair Cap & Fringe (classic, spiky, long, swept, curly, braids, bald) */}
        {skin.hairStyle !== 'bald' && (
          <>
            <mesh position={[0, 0.34, 0.02]}>
              <boxGeometry args={[0.42, 0.16, 0.42]} />
              <meshStandardMaterial color={skin.hair} roughness={0.88} />
            </mesh>
            <mesh position={[-0.1, 0.32, -0.205]}>
              <boxGeometry args={[0.12, skin.hairStyle === 'swept' ? 0.11 : 0.08, 0.035]} />
              <meshStandardMaterial color={skin.hairHighlight || skin.hair} roughness={0.88} />
            </mesh>
            <mesh position={[0.08, 0.31, -0.205]}>
              <boxGeometry args={[0.14, skin.hairStyle === 'swept' ? 0.06 : 0.09, 0.035]} />
              <meshStandardMaterial color={skin.hair} roughness={0.88} />
            </mesh>
            <mesh position={[-0.2, 0.24, 0.03]}>
              <boxGeometry args={[0.035, skin.hairStyle === 'long' || skin.hairStyle === 'braids' ? 0.34 : 0.24, 0.36]} />
              <meshStandardMaterial color={skin.hair} roughness={0.88} />
            </mesh>
            <mesh position={[0.2, 0.24, 0.03]}>
              <boxGeometry args={[0.035, skin.hairStyle === 'long' || skin.hairStyle === 'braids' ? 0.34 : 0.24, 0.36]} />
              <meshStandardMaterial color={skin.hair} roughness={0.88} />
            </mesh>
            <mesh position={[0, skin.hairStyle === 'long' || skin.hairStyle === 'braids' ? 0.16 : 0.22, 0.205]}>
              <boxGeometry args={[0.4, skin.hairStyle === 'long' || skin.hairStyle === 'braids' ? 0.42 : 0.28, 0.035]} />
              <meshStandardMaterial color={skin.hair} roughness={0.88} />
            </mesh>
            {skin.hairStyle === 'spiky' && (
              <>
                <mesh position={[-0.1, 0.46, -0.05]}>
                  <boxGeometry args={[0.09, 0.1, 0.09]} />
                  <meshStandardMaterial color={effectiveHairAccent && skin.hairHighlight ? effectiveHairAccent : skin.hair} roughness={0.85} />
                </mesh>
                <mesh position={[0.09, 0.47, 0.04]}>
                  <boxGeometry args={[0.1, 0.12, 0.1]} />
                  <meshStandardMaterial color={skin.hair} roughness={0.85} />
                </mesh>
              </>
            )}
            {skin.hairStyle === 'curly' && (
              <>
                <mesh position={[0, 0.43, 0]}>
                  <boxGeometry args={[0.46, 0.12, 0.46]} />
                  <meshStandardMaterial color={skin.hair} roughness={0.94} />
                </mesh>
                <mesh position={[-0.22, 0.32, -0.04]}>
                  <boxGeometry args={[0.07, 0.16, 0.28]} />
                  <meshStandardMaterial color={skin.hairHighlight || skin.hair} roughness={0.94} />
                </mesh>
                <mesh position={[0.22, 0.32, -0.04]}>
                  <boxGeometry args={[0.07, 0.16, 0.28]} />
                  <meshStandardMaterial color={skin.hairHighlight || skin.hair} roughness={0.94} />
                </mesh>
              </>
            )}
            {skin.hairStyle === 'braids' && (
              <>
                <mesh position={[-0.22, 0.02, -0.06]}>
                  <boxGeometry args={[0.065, 0.32, 0.065]} />
                  <meshStandardMaterial color={skin.hair} roughness={0.86} />
                </mesh>
                <mesh position={[0.22, 0.02, -0.06]}>
                  <boxGeometry args={[0.065, 0.32, 0.065]} />
                  <meshStandardMaterial color={skin.hair} roughness={0.86} />
                </mesh>
              </>
            )}
          </>
        )}

        {/* Skin-Specific Headgear */}
        {skin.gear === 'headphones' && (
          <>
            <mesh position={[-0.225, 0.22, 0]}>
              <boxGeometry args={[0.045, 0.16, 0.16]} />
              <meshStandardMaterial color="#18181b" metalness={0.6} roughness={0.3} />
            </mesh>
            <mesh position={[0.225, 0.22, 0]}>
              <boxGeometry args={[0.045, 0.16, 0.16]} />
              <meshStandardMaterial color="#18181b" metalness={0.6} roughness={0.3} />
            </mesh>
            <mesh position={[0, 0.43, 0]}>
              <boxGeometry args={[0.45, 0.04, 0.09]} />
              <meshStandardMaterial color="#18181b" metalness={0.7} roughness={0.28} />
            </mesh>
            <mesh position={[-0.245, 0.22, 0]}>
              <boxGeometry args={[0.015, 0.07, 0.07]} />
              <meshStandardMaterial color={skin.accent} emissive={skin.accent} emissiveIntensity={1.2} />
            </mesh>
            <mesh position={[0.245, 0.22, 0]}>
              <boxGeometry args={[0.015, 0.07, 0.07]} />
              <meshStandardMaterial color={skin.accent} emissive={skin.accent} emissiveIntensity={1.2} />
            </mesh>
          </>
        )}

        {skin.gear === 'crown' && (
          <group position={[0, 0.43, 0]}>
            <mesh>
              <boxGeometry args={[0.43, 0.07, 0.43]} />
              <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.2} />
            </mesh>
            <mesh position={[0, 0.055, -0.19]}>
              <boxGeometry args={[0.08, 0.06, 0.04]} />
              <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.7} roughness={0.15} />
            </mesh>
            <mesh position={[-0.17, 0.055, -0.17]}>
              <boxGeometry args={[0.06, 0.06, 0.06]} />
              <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.2} />
            </mesh>
            <mesh position={[0.17, 0.055, -0.17]}>
              <boxGeometry args={[0.06, 0.06, 0.06]} />
              <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.2} />
            </mesh>
          </group>
        )}

        {skin.gear === 'goggles' && (
          <group position={[0, 0.34, -0.215]}>
            <mesh>
              <boxGeometry args={[0.38, 0.08, 0.03]} />
              <meshStandardMaterial color="#78350f" roughness={0.65} />
            </mesh>
            <mesh position={[-0.085, 0, -0.015]}>
              <boxGeometry args={[0.11, 0.065, 0.02]} />
              <meshStandardMaterial color="#34d399" metalness={0.35} roughness={0.15} />
            </mesh>
            <mesh position={[0.085, 0, -0.015]}>
              <boxGeometry args={[0.11, 0.065, 0.02]} />
              <meshStandardMaterial color="#34d399" metalness={0.35} roughness={0.15} />
            </mesh>
          </group>
        )}

        {skin.gear === 'hood' && (
          <group>
            <mesh position={[0, 0.41, 0.02]}>
              <boxGeometry args={[0.45, 0.1, 0.46]} />
              <meshStandardMaterial color={skin.shirt} roughness={0.85} />
            </mesh>
            <mesh position={[0, 0.23, 0.22]}>
              <boxGeometry args={[0.45, 0.38, 0.06]} />
              <meshStandardMaterial color={skin.shirt} roughness={0.85} />
            </mesh>
          </group>
        )}

        {skin.gear === 'headband' && (
          <group>
            <mesh position={[0, 0.31, 0]}>
              <boxGeometry args={[0.43, 0.065, 0.43]} />
              <meshStandardMaterial color={skin.accent} roughness={0.75} />
            </mesh>
            <mesh position={[0, 0.31, -0.218]}>
              <boxGeometry args={[0.14, 0.045, 0.015]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.22} />
            </mesh>
          </group>
        )}

        {skin.gear === 'santa_hat' && (
          <group position={[0, 0.41, 0]}>
            <mesh position={[0, 0.02, 0]}>
              <boxGeometry args={[0.46, 0.1, 0.46]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.9} />
            </mesh>
            <mesh position={[0, 0.14, 0.02]} rotation={[0.15, 0, 0]}>
              <boxGeometry args={[0.36, 0.18, 0.36]} />
              <meshStandardMaterial color="#dc2626" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0.25, 0.12]}>
              <boxGeometry args={[0.2, 0.14, 0.2]} />
              <meshStandardMaterial color="#dc2626" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0.27, 0.24]}>
              <boxGeometry args={[0.11, 0.11, 0.11]} />
              <meshStandardMaterial color="#ffffff" roughness={0.92} />
            </mesh>
          </group>
        )}

        {skin.gear === 'elf_hat' && (
          <group position={[0, 0.41, 0]}>
            <mesh position={[0, 0.02, 0]}>
              <boxGeometry args={[0.45, 0.08, 0.45]} />
              <meshStandardMaterial color="#dc2626" roughness={0.85} />
            </mesh>
            <mesh position={[0, 0.14, 0.02]} rotation={[0.18, 0, 0]}>
              <boxGeometry args={[0.32, 0.2, 0.32]} />
              <meshStandardMaterial color="#16a34a" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0.27, 0.12]}>
              <boxGeometry args={[0.11, 0.11, 0.11]} />
              <meshStandardMaterial color="#facc15" metalness={0.85} roughness={0.22} />
            </mesh>
          </group>
        )}

        {skin.gear === 'antlers' && (
          <group position={[0, 0.42, 0]}>
            <mesh>
              <boxGeometry args={[0.43, 0.05, 0.08]} />
              <meshStandardMaterial color="#92400e" roughness={0.8} />
            </mesh>
            <mesh position={[-0.17, 0.12, 0]}>
              <boxGeometry args={[0.05, 0.24, 0.05]} />
              <meshStandardMaterial color="#78350f" roughness={0.8} />
            </mesh>
            <mesh position={[0.17, 0.12, 0]}>
              <boxGeometry args={[0.05, 0.24, 0.05]} />
              <meshStandardMaterial color="#78350f" roughness={0.8} />
            </mesh>
            <mesh position={[-0.23, 0.17, -0.02]}>
              <boxGeometry args={[0.12, 0.045, 0.045]} />
              <meshStandardMaterial color="#92400e" roughness={0.8} />
            </mesh>
            <mesh position={[0.23, 0.17, -0.02]}>
              <boxGeometry args={[0.12, 0.045, 0.045]} />
              <meshStandardMaterial color="#92400e" roughness={0.8} />
            </mesh>
          </group>
        )}

        {skin.gear === 'snow_cap' && (
          <group position={[0, 0.41, 0]}>
            <mesh position={[0, 0.02, 0]}>
              <boxGeometry args={[0.45, 0.1, 0.45]} />
              <meshStandardMaterial color="#0284c7" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0.11, 0]}>
              <boxGeometry args={[0.38, 0.12, 0.38]} />
              <meshStandardMaterial color="#bae6fd" roughness={0.85} />
            </mesh>
          </group>
        )}

        {skin.gear === 'reindeer_beanie' && (
          <group position={[0, 0.41, 0]}>
            <mesh position={[0, 0.03, 0]}>
              <boxGeometry args={[0.46, 0.12, 0.46]} />
              <meshStandardMaterial color="#b45309" roughness={0.88} />
            </mesh>
            <mesh position={[0, 0.12, 0]}>
              <boxGeometry args={[0.38, 0.1, 0.38]} />
              <meshStandardMaterial color="#dc2626" roughness={0.85} />
            </mesh>
            <mesh position={[0, 0.19, 0]}>
              <boxGeometry args={[0.12, 0.1, 0.12]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.9} />
            </mesh>
          </group>
        )}

        {skin.gear === 'nutcracker_shako' && (
          <group position={[0, 0.41, 0]}>
            <mesh position={[0, 0.02, -0.04]}>
              <boxGeometry args={[0.44, 0.05, 0.48]} />
              <meshStandardMaterial color="#18181b" roughness={0.5} />
            </mesh>
            <mesh position={[0, 0.18, 0]}>
              <boxGeometry args={[0.38, 0.28, 0.38]} />
              <meshStandardMaterial color="#1d4ed8" roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.2, -0.195]}>
              <boxGeometry args={[0.1, 0.1, 0.02]} />
              <meshStandardMaterial color="#facc15" metalness={0.85} roughness={0.25} />
            </mesh>
          </group>
        )}

        {skin.gear === 'candy_crown' && (
          <group position={[0, 0.43, 0]}>
            <mesh>
              <boxGeometry args={[0.44, 0.08, 0.44]} />
              <meshStandardMaterial color="#e11d48" roughness={0.4} metalness={0.3} />
            </mesh>
            <mesh position={[0, 0.06, -0.19]}>
              <boxGeometry args={[0.1, 0.07, 0.04]} />
              <meshStandardMaterial color="#ffffff" emissive="#fda4af" emissiveIntensity={0.6} />
            </mesh>
          </group>
        )}

        {skin.gear === 'polar_earmuffs' && (
          <group position={[0, 0.22, 0]}>
            <mesh position={[-0.23, 0, 0]}>
              <boxGeometry args={[0.07, 0.16, 0.16]} />
              <meshStandardMaterial color="#e0f2fe" roughness={0.9} />
            </mesh>
            <mesh position={[0.23, 0, 0]}>
              <boxGeometry args={[0.07, 0.16, 0.16]} />
              <meshStandardMaterial color="#e0f2fe" roughness={0.9} />
            </mesh>
            <mesh position={[0, 0.21, 0]}>
              <boxGeometry args={[0.46, 0.04, 0.07]} />
              <meshStandardMaterial color="#38bdf8" roughness={0.5} />
            </mesh>
          </group>
        )}

        {skin.gear === 'frost_halo' && (
          <group position={[0, 0.56, 0]}>
            <mesh>
              <boxGeometry args={[0.42, 0.04, 0.05]} />
              <meshStandardMaterial color="#7dd3fc" emissive="#38bdf8" emissiveIntensity={1.4} />
            </mesh>
            <mesh>
              <boxGeometry args={[0.05, 0.04, 0.42]} />
              <meshStandardMaterial color="#bae6fd" emissive="#0ea5e9" emissiveIntensity={1.4} />
            </mesh>
          </group>
        )}

        {/* Equipped Helmet Armor Overlay */}
        {(hasFrostHelmet || hasCandyHelmet) && (
          <group position={[0, 0.24, 0]}>
            <mesh position={[0, 0.15, 0]}>
              <boxGeometry args={[0.46, 0.14, 0.46]} />
              <meshStandardMaterial
                color={hasCandyHelmet ? '#e11d48' : '#38bdf8'}
                metalness={0.55}
                roughness={0.25}
              />
            </mesh>
            <mesh position={[0, 0.04, 0.22]}>
              <boxGeometry args={[0.46, 0.32, 0.05]} />
              <meshStandardMaterial
                color={hasCandyHelmet ? '#f8fafc' : '#0284c7'}
                metalness={0.55}
                roughness={0.28}
              />
            </mesh>
          </group>
        )}
      </group>

      {/* 2. TORSO & BACKPACK / CAPE / WINGS / ARMOR (Waist-to-shoulder, centered at y=0.78) */}
      <group ref={refs?.torsoGroupRef} name="torsoGroup" position={[0, 0.45, 0]} scale={[bodyScaleX, 1, 1]}>
        {/* Main Shirt / Armor */}
        <mesh position={[0, 0.35, 0]}>
          <boxGeometry args={[0.52, 0.68, 0.26]} />
          <meshStandardMaterial
            color={skin.shirt}
            roughness={isMetallicChest ? 0.28 : 0.82}
            metalness={isMetallicChest ? 0.72 : 0.05}
          />
        </mesh>

        {/* Chest Emblem / Collar / Trim facing -Z */}
        <mesh position={[0, 0.52, -0.133]}>
          <boxGeometry args={[0.24, 0.18, 0.02]} />
          <meshStandardMaterial color={skin.shirtAccent} roughness={0.65} metalness={isMetallicChest ? 0.5 : 0.1} />
        </mesh>
        {/* Hoodie / Jacket collar & strings */}
        <mesh position={[-0.075, 0.42, -0.135]}>
          <boxGeometry args={[0.02, 0.14, 0.012]} />
          <meshStandardMaterial color={skin.accent} roughness={0.4} metalness={0.3} />
        </mesh>
        <mesh position={[0.075, 0.42, -0.135]}>
          <boxGeometry args={[0.02, 0.14, 0.012]} />
          <meshStandardMaterial color={skin.accent} roughness={0.4} metalness={0.3} />
        </mesh>

        {/* Waist Belt + Metallic Buckle */}
        <mesh position={[0, 0.04, 0]}>
          <boxGeometry args={[0.54, 0.07, 0.28]} />
          <meshStandardMaterial color="#1f2937" roughness={0.55} />
        </mesh>
        <mesh position={[0, 0.04, -0.142]}>
          <boxGeometry args={[0.11, 0.07, 0.02]} />
          <meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.2} />
        </mesh>

        {/* Knitted Holiday Sweater, Winter Coat & Festive Outfits */}
        {(skin.shirtStyle === 'holiday_sweater' || skin.shirtStyle === 'winter_coat' || skin.shirtStyle === 'santa_suit' || skin.shirtStyle === 'elf_tunic' || skin.shirtStyle === 'nutcracker_coat') && (
          <>
            <mesh position={[0, 0.25, 0]}>
              <boxGeometry args={[0.54, 0.09, 0.28]} />
              <meshStandardMaterial
                color={
                  skin.shirtStyle === 'holiday_sweater'
                    ? '#16a34a'
                    : skin.shirtStyle === 'elf_tunic'
                      ? '#dc2626'
                      : skin.shirtStyle === 'nutcracker_coat'
                        ? '#facc15'
                        : '#f8fafc'
                }
                roughness={0.85}
              />
            </mesh>
            {(skin.shirtStyle === 'winter_coat' || skin.shirtStyle === 'santa_suit') && (
              <mesh position={[0, 0.65, 0]}>
                <boxGeometry args={[0.48, 0.08, 0.29]} />
                <meshStandardMaterial color="#f8fafc" roughness={0.9} />
              </mesh>
            )}
          </>
        )}

        {/* Back Accessories (+Z is back when facing -Z) */}
        {skin.backGear === 'backpack' && (
          <group position={[0, 0.34, 0.18]}>
            <mesh>
              <boxGeometry args={[0.34, 0.44, 0.14]} />
              <meshStandardMaterial color="#6b4423" roughness={0.78} />
            </mesh>
            <mesh position={[0, -0.09, 0.08]}>
              <boxGeometry args={[0.24, 0.18, 0.06]} />
              <meshStandardMaterial color="#4a2e16" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0.04, 0.08]}>
              <boxGeometry args={[0.06, 0.05, 0.02]} />
              <meshStandardMaterial color="#fbbf24" metalness={0.85} roughness={0.25} />
            </mesh>
          </group>
        )}

        {skin.backGear === 'satchel' && (
          <group position={[0.08, 0.26, 0.16]}>
            <mesh>
              <boxGeometry args={[0.26, 0.32, 0.1]} />
              <meshStandardMaterial color="#78350f" roughness={0.75} />
            </mesh>
          </group>
        )}

        {skin.backGear === 'sheath' && (
          <group position={[0, 0.4, 0.16]} rotation={[0, 0, -0.55]}>
            <mesh>
              <boxGeometry args={[0.07, 0.65, 0.05]} />
              <meshStandardMaterial color="#27272a" metalness={0.6} roughness={0.35} />
            </mesh>
            <mesh position={[0, 0.35, 0]}>
              <boxGeometry args={[0.14, 0.04, 0.07]} />
              <meshStandardMaterial color="#dc2626" roughness={0.5} />
            </mesh>
          </group>
        )}

        {skin.backGear === 'cape' && (
          <mesh ref={refs?.capeRef} position={[0, 0.25, 0.16]} rotation={[0.08, 0, 0]}>
            <boxGeometry args={[0.48, 0.82, 0.035]} />
            <meshStandardMaterial color={skin.capeColor || '#dc2626'} roughness={0.85} />
          </mesh>
        )}

        {(skin.backGear === 'wings' || skin.backGear === 'holiday_wings') && (
          <group position={[0, 0.42, 0.18]}>
            <mesh position={[-0.3, 0.08, 0.06]} rotation={[0.1, -0.35, 0.28]}>
              <boxGeometry args={[0.46, 0.56, 0.03]} />
              <meshStandardMaterial
                color={skin.backGear === 'holiday_wings' ? '#bae6fd' : (skin.wingsColor || '#7dd3fc')}
                emissive={skin.backGear === 'holiday_wings' ? '#38bdf8' : (skin.wingsColor || '#38bdf8')}
                emissiveIntensity={skin.backGear === 'holiday_wings' ? 0.55 : 0.35}
                transparent
                opacity={0.88}
                roughness={0.2}
              />
            </mesh>
            <mesh position={[0.3, 0.08, 0.06]} rotation={[0.1, 0.35, -0.28]}>
              <boxGeometry args={[0.46, 0.56, 0.03]} />
              <meshStandardMaterial
                color={skin.backGear === 'holiday_wings' ? '#f43f5e' : (skin.wingsColor || '#7dd3fc')}
                emissive={skin.backGear === 'holiday_wings' ? '#e11d48' : (skin.wingsColor || '#38bdf8')}
                emissiveIntensity={skin.backGear === 'holiday_wings' ? 0.45 : 0.35}
                transparent
                opacity={0.88}
                roughness={0.2}
              />
            </mesh>
          </group>
        )}

        {skin.backGear === 'gift_sack' && (
          <group position={[0, 0.32, 0.2]}>
            <mesh>
              <boxGeometry args={[0.36, 0.46, 0.2]} />
              <meshStandardMaterial color="#b91c1c" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0.25, 0]}>
              <boxGeometry args={[0.24, 0.08, 0.14]} />
              <meshStandardMaterial color="#facc15" roughness={0.5} />
            </mesh>
          </group>
        )}

        {skin.backGear === 'candy_jetpack' && (
          <group position={[0, 0.36, 0.18]}>
            <mesh position={[-0.12, 0, 0]}>
              <boxGeometry args={[0.14, 0.46, 0.14]} />
              <meshStandardMaterial color="#f43f5e" metalness={0.35} roughness={0.3} />
            </mesh>
            <mesh position={[0.12, 0, 0]}>
              <boxGeometry args={[0.14, 0.46, 0.14]} />
              <meshStandardMaterial color="#f8fafc" metalness={0.35} roughness={0.3} />
            </mesh>
            <mesh position={[-0.12, -0.25, 0]}>
              <boxGeometry args={[0.09, 0.06, 0.09]} />
              <meshStandardMaterial color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={1.2} />
            </mesh>
            <mesh position={[0.12, -0.25, 0]}>
              <boxGeometry args={[0.09, 0.06, 0.09]} />
              <meshStandardMaterial color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={1.2} />
            </mesh>
          </group>
        )}

        {/* Scarf / Polar Charm Accessory */}
        {skin.accessoryItem === 'scarf_red' && (
          <group position={[0, 0.66, 0]}>
            <mesh>
              <boxGeometry args={[0.44, 0.1, 0.36]} />
              <meshStandardMaterial color="#e11d48" roughness={0.85} />
            </mesh>
            <mesh position={[0.12, -0.14, -0.15]}>
              <boxGeometry args={[0.1, 0.24, 0.05]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.85} />
            </mesh>
          </group>
        )}
        {skin.accessoryItem === 'polar_charm' && (
          <mesh position={[0, 0.54, -0.15]}>
            <boxGeometry args={[0.1, 0.1, 0.03]} />
            <meshStandardMaterial color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={0.8} roughness={0.2} />
          </mesh>
        )}

        {/* Equipped Chestplate Armor Overlay */}
        {(hasFrostChest || hasCandyChest) && (
          <mesh position={[0, 0.36, 0]}>
            <boxGeometry args={[0.56, 0.62, 0.3]} />
            <meshStandardMaterial
              color={hasCandyChest ? '#be123c' : '#0ea5e9'}
              metalness={0.6}
              roughness={0.28}
            />
          </mesh>
        )}
      </group>

      {/* 3. LEFT ARM (Shoulder pivot at x = -0.34, y = 1.09) */}
      <group ref={refs?.leftArmRef} name="leftArm" position={[-0.34, 1.09, 0]}>
        {/* Shoulder pad / Sleeve */}
        <mesh position={[0, -0.18, 0]}>
          <boxGeometry args={[0.16, 0.38, 0.22]} />
          <meshStandardMaterial
            color={skin.shirt}
            roughness={isMetallicChest ? 0.3 : 0.82}
            metalness={isMetallicChest ? 0.7 : 0.05}
          />
        </mesh>
        {/* Cuff accent */}
        <mesh position={[0, -0.36, 0]}>
          <boxGeometry args={[0.17, 0.05, 0.23]} />
          <meshStandardMaterial color={skin.shirtAccent} roughness={0.65} />
        </mesh>
        {/* Forearm / Hand (with Snowy Winter Gloves when equipped) */}
        <mesh position={[0, -0.47, 0]}>
          <boxGeometry args={[skin.accessoryItem === 'winter_gloves' ? 0.175 : 0.15, 0.18, skin.accessoryItem === 'winter_gloves' ? 0.225 : 0.2]} />
          <meshStandardMaterial color={skin.accessoryItem === 'winter_gloves' ? '#38bdf8' : skin.skin} roughness={0.78} />
        </mesh>
        {skin.accessoryItem === 'winter_gloves' && (
          <mesh position={[0, -0.39, 0]}>
            <boxGeometry args={[0.185, 0.055, 0.235]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.85} />
          </mesh>
        )}
      </group>

      {/* 4. RIGHT ARM (Shoulder pivot at x = +0.34, y = 1.09) */}
      <group ref={refs?.rightArmRef} name="rightArm" position={[0.34, 1.09, 0]}>
        <mesh position={[0, -0.18, 0]}>
          <boxGeometry args={[0.16, 0.38, 0.22]} />
          <meshStandardMaterial
            color={skin.shirt}
            roughness={isMetallicChest ? 0.3 : 0.82}
            metalness={isMetallicChest ? 0.7 : 0.05}
          />
        </mesh>
        <mesh position={[0, -0.36, 0]}>
          <boxGeometry args={[0.17, 0.05, 0.23]} />
          <meshStandardMaterial color={skin.shirtAccent} roughness={0.65} />
        </mesh>
        <mesh position={[0, -0.47, 0]}>
          <boxGeometry args={[skin.accessoryItem === 'winter_gloves' ? 0.175 : 0.15, 0.18, skin.accessoryItem === 'winter_gloves' ? 0.225 : 0.2]} />
          <meshStandardMaterial color={skin.accessoryItem === 'winter_gloves' ? '#38bdf8' : skin.skin} roughness={0.78} />
        </mesh>
        {skin.accessoryItem === 'winter_gloves' && (
          <mesh position={[0, -0.39, 0]}>
            <boxGeometry args={[0.185, 0.055, 0.235]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.85} />
          </mesh>
        )}

        {/* Held Block / Tool attached to Right Hand */}
        <group position={[0, -0.52, -0.02]}>
          <HeldItemMesh blockType={heldBlock} />
        </group>
      </group>

      {/* 5. LEFT LEG (Hip pivot at x = -0.13, y = 0.45) */}
      <group ref={refs?.leftLegRef} name="leftLeg" position={[-0.13, 0.45, 0]}>
        <mesh position={[0, -0.17, 0]}>
          <boxGeometry args={[0.22, 0.34, 0.23]} />
          <meshStandardMaterial
            color={hasCandyLegs ? '#f43f5e' : hasFrostLegs ? '#0284c7' : skin.pants}
            roughness={hasCandyLegs || hasFrostLegs ? 0.35 : 0.85}
            metalness={hasCandyLegs || hasFrostLegs ? 0.45 : 0}
          />
        </mesh>
        {/* Sneaker / Boot */}
        <mesh position={[0, -0.38, -0.015]}>
          <boxGeometry args={[0.22, 0.1, 0.26]} />
          <meshStandardMaterial
            color={hasCandyBoots ? '#be123c' : hasFrostBoots ? '#38bdf8' : skin.shoes}
            roughness={0.5}
          />
        </mesh>
        {/* Sole */}
        <mesh position={[0, -0.44, -0.015]}>
          <boxGeometry args={[0.23, 0.025, 0.27]} />
          <meshStandardMaterial color={hasSkates ? '#f8fafc' : skin.sole} roughness={0.5} />
        </mesh>
        {/* Ice Skate Blade */}
        {hasSkates && (
          <mesh position={[0, -0.47, -0.015]}>
            <boxGeometry args={[0.04, 0.04, 0.29]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.12} />
          </mesh>
        )}
      </group>

      {/* 6. RIGHT LEG (Hip pivot at x = +0.13, y = 0.45) */}
      <group ref={refs?.rightLegRef} name="rightLeg" position={[0.13, 0.45, 0]}>
        <mesh position={[0, -0.17, 0]}>
          <boxGeometry args={[0.22, 0.34, 0.23]} />
          <meshStandardMaterial
            color={hasCandyLegs ? '#f43f5e' : hasFrostLegs ? '#0284c7' : skin.pants}
            roughness={hasCandyLegs || hasFrostLegs ? 0.35 : 0.85}
            metalness={hasCandyLegs || hasFrostLegs ? 0.45 : 0}
          />
        </mesh>
        <mesh position={[0, -0.38, -0.015]}>
          <boxGeometry args={[0.22, 0.1, 0.26]} />
          <meshStandardMaterial
            color={hasCandyBoots ? '#be123c' : hasFrostBoots ? '#38bdf8' : skin.shoes}
            roughness={0.5}
          />
        </mesh>
        <mesh position={[0, -0.44, -0.015]}>
          <boxGeometry args={[0.23, 0.025, 0.27]} />
          <meshStandardMaterial color={hasSkates ? '#f8fafc' : skin.sole} roughness={0.5} />
        </mesh>
        {hasSkates && (
          <mesh position={[0, -0.47, -0.015]}>
            <boxGeometry args={[0.04, 0.04, 0.29]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.12} />
          </mesh>
        )}
      </group>

      </group>

      {/* 7. 3D COMPANION PET & AURA (Synced live across World, Multiplayer, and Studio) */}
      <CharacterCompanionPetMesh petId={skin.petId} auraEffect={skin.auraEffect} />
    </group>
  );
};

interface FirstPersonHandProps {
  skinId?: CharacterSkinId;
  customSkin?: CustomCharacterConfig;
  heldBlock?: BlockType;
  visible: boolean;
  isMovingRef: React.MutableRefObject<boolean>;
  armSwingRef: React.MutableRefObject<number>;
  monkeyMode?: boolean;
  isSprintingRef?: React.MutableRefObject<boolean>;
  isCrouchingRef?: React.MutableRefObject<boolean>;
}

/**
 * Animated first-person arm + held item attached smoothly to camera transform.
 * Raycasting is strictly disabled so it never blocks world interactions.
 */
export const FirstPersonHand: React.FC<FirstPersonHandProps> = ({
  skinId = 'cyber',
  customSkin,
  heldBlock,
  visible,
  isMovingRef,
  armSwingRef,
  monkeyMode = false,
  isSprintingRef,
  isCrouchingRef,
}) => {
  const handRootRef = useRef<THREE.Group>(null);
  const armBobGroupRef = useRef<THREE.Group>(null);
  const skin = resolveCharacterSkin(skinId, customSkin);
  const effectiveMonkey = monkeyMode || Boolean(skin.monkeyMode);

  useFrame((state, delta) => {
    if (!visible || !handRootRef.current || !armBobGroupRef.current) return;

    // Snap root directly to camera world transform
    handRootRef.current.position.copy(state.camera.position);
    handRootRef.current.quaternion.copy(state.camera.quaternion);

    const t = state.clock.getElapsedTime();
    const moving = isMovingRef.current;
    const sprinting = Boolean(isSprintingRef?.current) && moving;
    const crouching = Boolean(isCrouchingRef?.current);
    const freq = sprinting ? 13.0 : (effectiveMonkey ? 10.5 : 9.0);
    const amp = sprinting ? 0.036 : (effectiveMonkey ? 0.03 : 0.022);

    const bobX = moving ? Math.cos(t * freq) * amp : Math.sin(t * 1.8) * 0.004;
    const bobY = moving ? Math.abs(Math.sin(t * freq)) * -amp : Math.cos(t * 1.8) * 0.004;
    const crouchDrop = crouching ? -0.05 : 0;
    const monkeyForward = effectiveMonkey ? -0.06 : 0;
    const monkeyDip = effectiveMonkey ? -0.04 : 0;

    const swingAmt = armSwingRef.current > 0 ? Math.sin((1 - armSwingRef.current) * Math.PI) : 0;

    armBobGroupRef.current.position.set(
      0.38 + bobX - swingAmt * 0.14,
      -0.34 + bobY + crouchDrop + monkeyDip - swingAmt * 0.06,
      -0.55 + monkeyForward - swingAmt * 0.16
    );
    armBobGroupRef.current.rotation.set(
      0.35 + (effectiveMonkey ? 0.28 : 0) - swingAmt * 1.15,
      -0.25 + swingAmt * 0.45,
      0.15 + (effectiveMonkey ? 0.18 : 0) + swingAmt * 0.35
    );

    if (armSwingRef.current > 0) {
      armSwingRef.current = Math.max(0, armSwingRef.current - delta * 6.5);
    }
  });

  if (!visible) return null;

  return (
    <group ref={handRootRef}>
      <group ref={armBobGroupRef}>
        {/* Sleeve */}
        <mesh position={[0.04, -0.08, 0.14]} rotation={[0.4, 0, 0]} raycast={noRaycast}>
          <boxGeometry args={[0.13, 0.13, 0.26]} />
          <meshStandardMaterial color={skin.shirt} roughness={0.82} />
        </mesh>
        {/* Forearm / Hand */}
        <mesh position={[0.02, -0.02, -0.04]} rotation={[0.1, 0, 0]} raycast={noRaycast}>
          <boxGeometry args={[0.12, 0.12, 0.2]} />
          <meshStandardMaterial color={skin.skin} roughness={0.78} />
        </mesh>
        {/* Held Block / Tool */}
        <group position={[-0.03, 0.05, -0.06]} rotation={[0.2, 0.5, -0.1]}>
          <HeldItemMesh blockType={heldBlock} disableRaycast />
        </group>
      </group>
    </group>
  );
};
