import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Vector3D } from '../types';
import {
  ActiveChristmasActivity,
  CHRISTMAS_ACTIVITIES,
  CHRISTMAS_NPCS,
  ChristmasExpansionState,
  ChristmasNpcDef,
  HIDDEN_GIFTS_WORLD,
  HiddenGiftNode,
  NORTH_POLE_BASE_Y,
  POLAR_ZONES,
  PolarZoneId,
  getZoneAtPosition,
} from '../services/christmasExpansion';

export interface ChristmasWorldSceneProps {
  playerPosRef: React.MutableRefObject<Vector3D>;
  expansionState: ChristmasExpansionState;
  activeActivity: ActiveChristmasActivity | null;
  fullNorthPole: boolean;
  reduceVisualEffects?: boolean;
  ultraOptimization?: boolean;
  isSoftwareGL?: boolean;
  lang?: 'es' | 'en';
  onCollectHiddenGift?: (gift: HiddenGiftNode) => void;
  onInteractNpc?: (npc: ChristmasNpcDef) => void;
  onDiscoverZone?: (zoneId: PolarZoneId) => void;
  onActivityCheckpointHit?: (checkpointIndex: number) => void;
}

const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpEuler = new THREE.Euler();

const FOOTPRINT_MAX = 48;

const RARITY_COLOR: Record<HiddenGiftNode['rarity'], string> = {
  common: '#ef4444',
  rare: '#38bdf8',
  epic: '#a855f7',
  legendary: '#facc15',
};

const RARITY_RIBBON: Record<HiddenGiftNode['rarity'], string> = {
  common: '#fef08a',
  rare: '#e0f2fe',
  epic: '#f5d0fe',
  legendary: '#ffffff',
};

interface SharedGeos {
  box: THREE.BoxGeometry;
  head: THREE.BoxGeometry;
  torso: THREE.BoxGeometry;
  limb: THREE.BoxGeometry;
  hatCone: THREE.ConeGeometry;
  brim: THREE.BoxGeometry;
  antler: THREE.BoxGeometry;
  nose: THREE.SphereGeometry;
  gift: THREE.BoxGeometry;
  ribbonX: THREE.BoxGeometry;
  ribbonZ: THREE.BoxGeometry;
  ring: THREE.TorusGeometry;
  footprint: THREE.PlaneGeometry;
  star: THREE.OctahedronGeometry;
  bauble: THREE.SphereGeometry;
  snowmanBase: THREE.SphereGeometry;
  snowmanMid: THREE.SphereGeometry;
  snowmanHead: THREE.SphereGeometry;
}

function createSharedGeos(): SharedGeos {
  return {
    box: new THREE.BoxGeometry(1, 1, 1),
    head: new THREE.BoxGeometry(0.56, 0.56, 0.56),
    torso: new THREE.BoxGeometry(0.6, 0.78, 0.36),
    limb: new THREE.BoxGeometry(0.22, 0.62, 0.22),
    hatCone: new THREE.ConeGeometry(0.36, 0.58, 6),
    brim: new THREE.BoxGeometry(0.66, 0.14, 0.66),
    antler: new THREE.BoxGeometry(0.1, 0.42, 0.1),
    nose: new THREE.SphereGeometry(0.09, 8, 8),
    gift: new THREE.BoxGeometry(0.78, 0.72, 0.78),
    ribbonX: new THREE.BoxGeometry(0.84, 0.76, 0.16),
    ribbonZ: new THREE.BoxGeometry(0.16, 0.76, 0.84),
    ring: new THREE.TorusGeometry(1.5, 0.14, 8, 24),
    footprint: new THREE.PlaneGeometry(0.38, 0.52),
    star: new THREE.OctahedronGeometry(0.95, 0),
    bauble: new THREE.SphereGeometry(0.24, 8, 8),
    snowmanBase: new THREE.SphereGeometry(0.62, 10, 10),
    snowmanMid: new THREE.SphereGeometry(0.45, 10, 10),
    snowmanHead: new THREE.SphereGeometry(0.32, 10, 10),
  };
}

function disposeSharedGeos(geos: SharedGeos): void {
  Object.values(geos).forEach((g) => g.dispose());
}

const AuroraBorealis: React.FC<{
  treeLit: boolean;
  lowDetail: boolean;
  baseY: number;
}> = ({ treeLit, lowDetail, baseY }) => {
  const matRefs = useRef<Array<THREE.MeshBasicMaterial | null>>([]);
  const geomRefs = useRef<Array<THREE.BufferGeometry | null>>([]);
  const phaseRef = useRef(0);

  const ribbons = useMemo(() => {
    const segs = lowDetail ? 16 : 28;
    const defs = lowDetail
      ? [
          { y: baseY + 46, z: -28, w: 120, h: 18, color: '#34d399', speed: 0.42 },
          { y: baseY + 52, z: 22, w: 110, h: 16, color: '#38bdf8', speed: -0.35 },
        ]
      : [
          { y: baseY + 46, z: -32, w: 135, h: 20, color: '#34d399', speed: 0.42 },
          { y: baseY + 52, z: 20, w: 125, h: 18, color: '#38bdf8', speed: -0.34 },
          { y: baseY + 58, z: -4, w: 115, h: 16, color: '#c084fc', speed: 0.28 },
        ];
    return defs.map((d) => {
      const geo = new THREE.PlaneGeometry(d.w, d.h, segs, 1);
      const basePos = new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).array);
      return { ...d, geo, basePos };
    });
  }, [baseY, lowDetail]);

  useEffect(() => {
    return () => {
      ribbons.forEach((r) => r.geo.dispose());
    };
  }, [ribbons]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    phaseRef.current += dt;
    const t = phaseRef.current;
    const boost = treeLit ? 1.35 : 0.9;
    ribbons.forEach((r, idx) => {
      const geo = geomRefs.current[idx];
      const mat = matRefs.current[idx];
      if (!geo || !mat) return;
      const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const bp = r.basePos;
      for (let i = 0; i < arr.length; i += 3) {
        const x = bp[i];
        const y = bp[i + 1];
        const wave = Math.sin(x * 0.055 + t * r.speed + idx * 1.7) * 5.2;
        const drift = Math.cos(x * 0.03 - t * 0.22 + idx) * 2.4;
        arr[i] = x;
        arr[i + 1] = y + drift * 0.35;
        arr[i + 2] = wave;
      }
      posAttr.needsUpdate = true;
      mat.opacity = Math.min(0.46, (0.2 + Math.sin(t * 0.7 + idx * 2.1) * 0.06) * boost);
    });
  });

  return (
    <group name="christmas_aurora_group">
      {ribbons.map((r, idx) => (
        <mesh
          key={idx}
          position={[0, r.y, r.z]}
          rotation={[0.35, idx * 0.45 - 0.3, 0]}
          geometry={r.geo}
          ref={(el) => {
            geomRefs.current[idx] = el ? el.geometry : null;
          }}
        >
          <meshBasicMaterial
            ref={(el) => {
              matRefs.current[idx] = el;
            }}
            color={r.color}
            transparent
            opacity={0.22}
            depthWrite={false}
            side={THREE.DoubleSide}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      ))}
    </group>
  );
};

const PolarSnowfall: React.FC<{
  playerPosRef: React.MutableRefObject<Vector3D>;
  intensity: 'auto' | 'light' | 'medium' | 'heavy';
  lowDetail: boolean;
}> = ({ playerPosRef, intensity, lowDetail }) => {
  const pointsRef = useRef<THREE.Points>(null);
  const count = useMemo(() => {
    const base = intensity === 'light' ? 120 : intensity === 'heavy' ? 320 : 210;
    return lowDetail ? Math.floor(base * 0.45) : base;
  }, [intensity, lowDetail]);

  const { geometry, speeds } = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const spd = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 44;
      pos[i * 3 + 1] = Math.random() * 24 - 2;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 44;
      spd[i] = 1.6 + Math.random() * 2.2;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return { geometry: geo, speeds: spd };
  }, [count]);

  const material = useMemo(
    () =>
      new THREE.PointsMaterial({
        color: '#f8fafc',
        size: lowDetail ? 0.28 : 0.22,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    [lowDetail]
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useFrame((state, delta) => {
    const pts = pointsRef.current;
    if (!pts) return;
    const p = playerPosRef.current;
    pts.position.set(p.x, p.y, p.z);
    const dt = Math.min(delta, 0.05);
    const windMul = intensity === 'heavy' ? 2.4 : intensity === 'light' ? 0.6 : 1.15;
    const t = state.clock.getElapsedTime();
    const attr = geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      arr[idx] += Math.sin(t * 0.9 + i * 0.37) * windMul * dt;
      arr[idx + 1] -= speeds[i] * windMul * 0.72 * dt;
      arr[idx + 2] += Math.cos(t * 0.7 + i * 0.51) * windMul * 0.55 * dt;
      if (arr[idx + 1] < -6) {
        arr[idx + 1] = 20;
        arr[idx] = (Math.random() - 0.5) * 44;
        arr[idx + 2] = (Math.random() - 0.5) * 44;
      }
    }
    attr.needsUpdate = true;
  });

  return <points ref={pointsRef} geometry={geometry} material={material} frustumCulled={false} />;
};

const SnowFootprints: React.FC<{
  playerPosRef: React.MutableRefObject<Vector3D>;
  geo: THREE.PlaneGeometry;
  baseY: number;
}> = ({ playerPosRef, geo, baseY }) => {
  const instRef = useRef<THREE.InstancedMesh>(null);
  const ringIdxRef = useRef(0);
  const lastStepPosRef = useRef({ x: NaN, z: NaN });
  const stepSideRef = useRef(1);
  const agesRef = useRef<Float32Array>(new Float32Array(FOOTPRINT_MAX));
  const dataRef = useRef<Array<{ x: number; y: number; z: number; yaw: number }>>(
    Array.from({ length: FOOTPRINT_MAX }, () => ({ x: 0, y: -999, z: 0, yaw: 0 }))
  );

  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#93c5fd',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    []
  );

  useEffect(() => {
    agesRef.current.fill(99);
    return () => {
      mat.dispose();
    };
  }, [mat]);

  useFrame((_, delta) => {
    const inst = instRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);
    const p = playerPosRef.current;
    const onGround = Math.abs(p.y - baseY) <= 2.4;
    if (onGround) {
      const dx = p.x - lastStepPosRef.current.x;
      const dz = p.z - lastStepPosRef.current.z;
      const dist = Number.isNaN(dx) ? 99 : Math.hypot(dx, dz);
      if (dist >= 1.1) {
        const yaw = Math.atan2(dx || 0, dz || 1);
        const side = stepSideRef.current * 0.18;
        stepSideRef.current *= -1;
        const idx = ringIdxRef.current;
        ringIdxRef.current = (idx + 1) % FOOTPRINT_MAX;
        dataRef.current[idx] = {
          x: p.x + Math.cos(yaw) * side,
          y: baseY - 0.94,
          z: p.z - Math.sin(yaw) * side,
          yaw,
        };
        agesRef.current[idx] = 0;
        lastStepPosRef.current = { x: p.x, z: p.z };
      }
    }

    let dirty = false;
    for (let i = 0; i < FOOTPRINT_MAX; i++) {
      const age = agesRef.current[i];
      if (age < 12) {
        const nextAge = age + dt;
        agesRef.current[i] = nextAge;
        const life = Math.max(0, 1 - nextAge / 12);
        const fp = dataRef.current[i];
        _tmpPos.set(fp.x, fp.y, fp.z);
        _tmpEuler.set(-Math.PI / 2, 0, fp.yaw);
        _tmpQuat.setFromEuler(_tmpEuler);
        _tmpScale.set(life, life, 1);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        inst.setMatrixAt(i, _tmpMat4);
        dirty = true;
      } else if (age < 13) {
        agesRef.current[i] = 99;
        _tmpPos.set(0, -999, 0);
        _tmpScale.set(0.001, 0.001, 0.001);
        _tmpQuat.identity();
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        inst.setMatrixAt(i, _tmpMat4);
        dirty = true;
      }
    }
    if (dirty) inst.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={instRef} args={[geo, mat, FOOTPRINT_MAX]} frustumCulled={false} />;
};

const ChristmasNpcAvatar: React.FC<{
  npc: ChristmasNpcDef;
  geos: SharedGeos;
  playerPosRef: React.MutableRefObject<Vector3D>;
  onInteract?: (npc: ChristmasNpcDef) => void;
}> = ({ npc, geos, playerPosRef, onInteract }) => {
  const groupRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);
  const leftLegRef = useRef<THREE.Mesh>(null);
  const rightLegRef = useRef<THREE.Mesh>(null);
  const stateRef = useRef({
    wpIdx: 0,
    x: npc.homePos.x,
    y: npc.homePos.y,
    z: npc.homePos.z,
    yaw: 0,
    bobPhase: Math.random() * Math.PI * 2,
  });

  const materials = useMemo(() => {
    return {
      coat: new THREE.MeshStandardMaterial({ color: npc.bodyColor, roughness: 0.72 }),
      trim: new THREE.MeshStandardMaterial({ color: npc.accentColor, roughness: 0.6 }),
      hat: new THREE.MeshStandardMaterial({ color: npc.hatColor, roughness: 0.68 }),
      skin: new THREE.MeshStandardMaterial({
        color: npc.archetype === 'reindeer' ? '#92400e' : npc.archetype === 'aurora_spirit' ? '#e0f2fe' : '#fed7aa',
        roughness: 0.75,
      }),
      nose: new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#ef4444',
        emissiveIntensity: 1.4,
      }),
      dark: new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.85 }),
    };
  }, [npc.accentColor, npc.archetype, npc.bodyColor, npc.hatColor]);

  useEffect(() => {
    return () => {
      Object.values(materials).forEach((m) => m.dispose());
    };
  }, [materials]);

  useFrame((_, delta) => {
    const grp = groupRef.current;
    if (!grp) return;
    const dt = Math.min(delta, 0.05);
    const st = stateRef.current;
    const p = playerPosRef.current;
    const distToPlayer = Math.hypot(p.x - st.x, p.z - st.z);

    let moving = false;
    if (distToPlayer <= 4.2) {
      // Turn politely toward nearby player
      st.yaw = Math.atan2(p.x - st.x, p.z - st.z);
      st.bobPhase += dt * 3.0;
    } else if (npc.patrolWaypoints.length > 0) {
      const target = npc.patrolWaypoints[st.wpIdx % npc.patrolWaypoints.length];
      const dx = target.x - st.x;
      const dz = target.z - st.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.45) {
        st.wpIdx = (st.wpIdx + 1) % npc.patrolWaypoints.length;
      } else {
        const speed = npc.archetype === 'reindeer' ? 2.6 : 1.55;
        st.x += (dx / d) * speed * dt;
        st.z += (dz / d) * speed * dt;
        st.yaw = Math.atan2(dx, dz);
        st.bobPhase += dt * (speed * 3.4);
        moving = true;
      }
    }

    const floatY = npc.archetype === 'aurora_spirit' ? 0.35 + Math.sin(st.bobPhase) * 0.22 : 0;
    grp.position.set(st.x, st.y + floatY, st.z);
    grp.rotation.y = st.yaw;

    const swing = moving ? Math.sin(st.bobPhase) * 0.45 : Math.sin(st.bobPhase * 0.6) * 0.08;
    if (leftArmRef.current) leftArmRef.current.rotation.x = swing;
    if (rightArmRef.current) rightArmRef.current.rotation.x = -swing;
    if (leftLegRef.current) leftLegRef.current.rotation.x = -swing;
    if (rightLegRef.current) rightLegRef.current.rotation.x = swing;
  });

  return (
    <group
      ref={groupRef}
      position={[npc.homePos.x, npc.homePos.y, npc.homePos.z]}
      onClick={(e) => {
        e.stopPropagation();
        onInteract?.(npc);
      }}
    >
      {/* Torso */}
      <mesh position={[0, 1.0, 0]} geometry={geos.torso} material={materials.coat} />
      {/* Head */}
      <mesh position={[0, 1.66, 0]} geometry={geos.head} material={materials.skin} />
      {/* Arms */}
      <mesh ref={leftArmRef} position={[-0.44, 1.02, 0]} geometry={geos.limb} material={materials.coat} />
      <mesh ref={rightArmRef} position={[0.44, 1.02, 0]} geometry={geos.limb} material={materials.coat} />
      {/* Legs */}
      <mesh ref={leftLegRef} position={[-0.17, 0.34, 0]} geometry={geos.limb} material={materials.dark} />
      <mesh ref={rightLegRef} position={[0.17, 0.34, 0]} geometry={geos.limb} material={materials.dark} />

      {/* Archetype silhouettes */}
      {(npc.archetype === 'santa' || npc.archetype === 'elf') && (
        <>
          <mesh position={[0, 1.97, 0]} geometry={geos.brim} material={materials.trim} />
          <mesh position={[0, 2.26, 0]} geometry={geos.hatCone} material={materials.hat} />
        </>
      )}
      {npc.archetype === 'santa' && (
        <mesh position={[0, 1.48, 0.28]} scale={[0.9, 0.55, 0.28]} geometry={geos.head} material={materials.trim} />
      )}
      {npc.archetype === 'reindeer' && (
        <>
          <mesh position={[-0.22, 2.08, 0]} rotation={[0, 0, 0.35]} geometry={geos.antler} material={materials.trim} />
          <mesh position={[0.22, 2.08, 0]} rotation={[0, 0, -0.35]} geometry={geos.antler} material={materials.trim} />
          <mesh position={[0, 1.62, 0.34]} geometry={geos.nose} material={materials.nose} />
        </>
      )}
      {(npc.archetype === 'ice_guardian' || npc.archetype === 'mayor') && (
        <mesh position={[0, 2.02, 0]} scale={[0.95, 0.7, 0.95]} geometry={geos.brim} material={materials.hat} />
      )}
      {npc.archetype === 'aurora_spirit' && (
        <mesh position={[0, 2.25, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.3, 0.3, 0.3]} geometry={geos.ring} material={materials.hat} />
      )}
    </group>
  );
};

export const ChristmasWorldScene: React.FC<ChristmasWorldSceneProps> = ({
  playerPosRef,
  expansionState,
  activeActivity,
  fullNorthPole,
  reduceVisualEffects = false,
  ultraOptimization = false,
  isSoftwareGL = false,
  onCollectHiddenGift,
  onInteractNpc,
  onDiscoverZone,
  onActivityCheckpointHit,
}) => {
  const lowDetail = Boolean(reduceVisualEffects || ultraOptimization || isSoftwareGL);
  const geos = useMemo(() => createSharedGeos(), []);
  const starRef = useRef<THREE.Mesh>(null);
  const garlandGroupRef = useRef<THREE.Group>(null);
  const giftRefs = useRef<Record<string, THREE.Group | null>>({});
  const checkpointRef = useRef<THREE.Mesh>(null);
  const lastPollRef = useRef(0);

  const garlandMats = useMemo(
    () => [
      new THREE.MeshBasicMaterial({ color: '#ef4444' }),
      new THREE.MeshBasicMaterial({ color: '#facc15' }),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' }),
      new THREE.MeshBasicMaterial({ color: '#34d399' }),
    ],
    []
  );
  const starMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#facc15',
        emissiveIntensity: expansionState.treeLit ? 2.1 : 0.75,
        roughness: 0.2,
      }),
    [expansionState.treeLit]
  );
  const snowmanMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.9 }), []);
  const carrotMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.6 }), []);
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      }),
    []
  );

  const giftMaterials = useMemo(() => {
    const out: Record<HiddenGiftNode['rarity'], { box: THREE.MeshStandardMaterial; ribbon: THREE.MeshStandardMaterial }> = {
      common: {
        box: new THREE.MeshStandardMaterial({ color: RARITY_COLOR.common, emissive: RARITY_COLOR.common, emissiveIntensity: 0.25 }),
        ribbon: new THREE.MeshStandardMaterial({ color: RARITY_RIBBON.common, roughness: 0.35 }),
      },
      rare: {
        box: new THREE.MeshStandardMaterial({ color: RARITY_COLOR.rare, emissive: RARITY_COLOR.rare, emissiveIntensity: 0.3 }),
        ribbon: new THREE.MeshStandardMaterial({ color: RARITY_RIBBON.rare, roughness: 0.3 }),
      },
      epic: {
        box: new THREE.MeshStandardMaterial({ color: RARITY_COLOR.epic, emissive: RARITY_COLOR.epic, emissiveIntensity: 0.4 }),
        ribbon: new THREE.MeshStandardMaterial({ color: RARITY_RIBBON.epic, roughness: 0.25 }),
      },
      legendary: {
        box: new THREE.MeshStandardMaterial({ color: RARITY_COLOR.legendary, emissive: '#f59e0b', emissiveIntensity: 0.55 }),
        ribbon: new THREE.MeshStandardMaterial({ color: RARITY_RIBBON.legendary, roughness: 0.15 }),
      },
    };
    return out;
  }, []);

  useEffect(() => {
    return () => {
      disposeSharedGeos(geos);
      garlandMats.forEach((m) => m.dispose());
      starMat.dispose();
      snowmanMat.dispose();
      carrotMat.dispose();
      ringMat.dispose();
      Object.values(giftMaterials).forEach((pair) => {
        pair.box.dispose();
        pair.ribbon.dispose();
      });
    };
  }, [geos, garlandMats, starMat, snowmanMat, carrotMat, ringMat, giftMaterials]);

  const uncollectedGifts = useMemo(
    () =>
      fullNorthPole
        ? HIDDEN_GIFTS_WORLD.filter((g) => !expansionState.collectedHiddenGiftIds.includes(g.id))
        : [],
    [expansionState.collectedHiddenGiftIds, fullNorthPole]
  );

  const activeCheckpoint = useMemo(() => {
    if (!activeActivity) return null;
    const def = CHRISTMAS_ACTIVITIES.find((a) => a.id === activeActivity.activityId);
    if (!def?.checkpoints || def.checkpoints.length === 0) return null;
    return def.checkpoints[activeActivity.checkpointIndex] || null;
  }, [activeActivity]);

  const baubles = useMemo(() => {
    const items: Array<{ x: number; y: number; z: number; mIdx: number }> = [];
    for (let ring = 0; ring < 3; ring++) {
      const y = NORTH_POLE_BASE_Y + 3.2 + ring * 2.5;
      const rad = 3.2 - ring * 0.75;
      const n = 6;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2 + ring * 0.55;
        items.push({
          x: Math.cos(ang) * rad,
          y,
          z: Math.sin(ang) * rad,
          mIdx: (i + ring) % garlandMats.length,
        });
      }
    }
    return items;
  }, [garlandMats.length]);

  useFrame((state) => {
    const t = state.clock.getElapsedTime();
    if (starRef.current) {
      starRef.current.rotation.y = t * (expansionState.treeLit ? 1.4 : 0.45);
      const pulse = expansionState.treeLit ? 1.05 + Math.sin(t * 3.5) * 0.14 : 0.88;
      starRef.current.scale.setScalar(pulse);
    }
    if (garlandGroupRef.current && expansionState.treeLit) {
      garlandGroupRef.current.rotation.y = Math.sin(t * 0.4) * 0.04;
    }
    if (checkpointRef.current) {
      checkpointRef.current.rotation.y = t * 1.8;
      const s = 1 + Math.sin(t * 4) * 0.08;
      checkpointRef.current.scale.setScalar(s);
    }

    // Animate hidden gift nodes
    for (let i = 0; i < uncollectedGifts.length; i++) {
      const g = uncollectedGifts[i];
      const grp = giftRefs.current[g.id];
      if (grp) {
        grp.rotation.y = t * 1.2 + i * 0.7;
        grp.position.y = g.pos.y + 0.5 + Math.sin(t * 2.4 + i) * 0.16;
      }
    }

    // Throttled proximity checks (every 200ms) for zero GC overhead
    const nowMs = performance.now();
    if (!fullNorthPole || nowMs - lastPollRef.current < 200) return;
    lastPollRef.current = nowMs;
    const p = playerPosRef.current;

    if (onDiscoverZone) {
      const zone = getZoneAtPosition(p.x, p.z);
      if (zone && !expansionState.discoveredZones.includes(zone.id)) {
        onDiscoverZone(zone.id);
      }
    }

    if (onCollectHiddenGift) {
      for (let i = 0; i < uncollectedGifts.length; i++) {
        const g = uncollectedGifts[i];
        const dist = Math.hypot(p.x - g.pos.x, p.z - g.pos.z);
        if (dist <= 2.35 && Math.abs(p.y - g.pos.y) <= 3.5) {
          onCollectHiddenGift(g);
          break;
        }
      }
    }

    if (activeCheckpoint && activeActivity && onActivityCheckpointHit) {
      const cd = Math.hypot(p.x - activeCheckpoint.x, p.z - activeCheckpoint.z);
      if (cd <= 3.4) {
        onActivityCheckpointHit(activeActivity.checkpointIndex);
      }
    }
  });

  const snowIntensity = expansionState.snowIntensityPref || 'auto';
  const effectiveSnow =
    snowIntensity === 'auto'
      ? fullNorthPole
        ? 'medium'
        : 'light'
      : snowIntensity;

  return (
    <group name="christmas_world_scene_root">
      {!lowDetail && (
        <AuroraBorealis
          treeLit={expansionState.treeLit}
          lowDetail={lowDetail}
          baseY={NORTH_POLE_BASE_Y}
        />
      )}

      <PolarSnowfall
        playerPosRef={playerPosRef}
        intensity={effectiveSnow}
        lowDetail={lowDetail}
      />

      {fullNorthPole && (
        <>
          <SnowFootprints
            playerPosRef={playerPosRef}
            geo={geos.footprint}
            baseY={NORTH_POLE_BASE_Y}
          />

          {/* Giant Village Tree Star & Animated Garland Baubles */}
          <mesh
            ref={starRef}
            position={[0, NORTH_POLE_BASE_Y + 12.2, 0]}
            geometry={geos.star}
            material={starMat}
          />
          <group ref={garlandGroupRef}>
            {baubles.map((b, idx) => (
              <mesh
                key={idx}
                position={[b.x, b.y, b.z]}
                geometry={geos.bauble}
                material={garlandMats[b.mIdx]}
              />
            ))}
          </group>

          {/* 7 Active Animated Christmas NPCs */}
          {CHRISTMAS_NPCS.map((npc) => (
            <ChristmasNpcAvatar
              key={npc.id}
              npc={npc}
              geos={geos}
              playerPosRef={playerPosRef}
              onInteract={onInteractNpc}
            />
          ))}

          {/* Collectible Hidden Glowing Gift Boxes across all 12 Polar Zones */}
          {uncollectedGifts.map((g) => (
            <group
              key={g.id}
              ref={(el) => {
                giftRefs.current[g.id] = el;
              }}
              position={[g.pos.x, g.pos.y + 0.5, g.pos.z]}
              onClick={(e) => {
                e.stopPropagation();
                onCollectHiddenGift?.(g);
              }}
            >
              <mesh geometry={geos.gift} material={giftMaterials[g.rarity].box} />
              <mesh geometry={geos.ribbonX} material={giftMaterials[g.rarity].ribbon} />
              <mesh geometry={geos.ribbonZ} material={giftMaterials[g.rarity].ribbon} />
            </group>
          ))}

          {/* Built Plaza Snowmen */}
          {expansionState.snowmenBuilt > 0 &&
            Array.from({ length: Math.min(3, expansionState.snowmenBuilt) }).map((_, i) => (
              <group key={i} position={[-6 - i * 2.4, NORTH_POLE_BASE_Y, 6 + (i % 2) * 1.4]}>
                <mesh position={[0, 0.55, 0]} geometry={geos.snowmanBase} material={snowmanMat} />
                <mesh position={[0, 1.38, 0]} geometry={geos.snowmanMid} material={snowmanMat} />
                <mesh position={[0, 1.98, 0]} geometry={geos.snowmanHead} material={snowmanMat} />
                <mesh position={[0, 1.98, 0.36]} scale={[0.14, 0.14, 0.38]} geometry={geos.box} material={carrotMat} />
              </group>
            ))}

          {/* Active Activity Checkpoint Ring */}
          {activeCheckpoint && (
            <mesh
              ref={checkpointRef}
              position={[activeCheckpoint.x, activeCheckpoint.y + 1.4, activeCheckpoint.z]}
              geometry={geos.ring}
              material={ringMat}
            />
          )}
        </>
      )}
    </group>
  );
};

export default ChristmasWorldScene;
