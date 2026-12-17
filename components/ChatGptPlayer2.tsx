import React, { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../constants';
import { BlockType, EntityData, Vector3D } from '../types';
import { CharacterModel, resolveCharacterSkin } from './CharacterModel';
import { player2Service, Player2RuntimeSnapshot } from '../services/player2Service';
import { playStepSound } from '../services/audioService';

export interface ChatGptPlayer2Props {
  player1PosRef: React.MutableRefObject<Vector3D>;
  chunksRef: React.MutableRefObject<Record<string, Uint8Array>>;
  checkSolid: (x: number, y: number, z: number) => boolean;
  entitiesRef?: React.MutableRefObject<Record<string, EntityData[]>>;
  lang: 'es' | 'en';
}

const P2_AABB_POOL = Array.from({ length: 64 }, () => ({
  minX: 0,
  minY: 0,
  minZ: 0,
  maxX: 0,
  maxY: 0,
  maxZ: 0,
}));

const BASE_WALK_SPEED = 4.6;
const BASE_SPRINT_SPEED = 6.2;

export const ChatGptPlayer2: React.FC<ChatGptPlayer2Props> = ({
  player1PosRef,
  chunksRef,
  checkSolid,
  lang,
}) => {
  const [snap, setSnap] = useState<Player2RuntimeSnapshot>(() => player2Service.getSnapshot());
  useEffect(() => player2Service.subscribe(setSnap), []);

  const groupRef = useRef<THREE.Group>(null);
  const headGroupRef = useRef<THREE.Group>(null);
  const torsoGroupRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const capeRef = useRef<THREE.Mesh>(null);

  const distSpanRef = useRef<HTMLSpanElement>(null);
  const statusSpanRef = useRef<HTMLSpanElement>(null);

  const posRef = useRef<Vector3D>({ ...snap.position });
  const velYRef = useRef(0);
  const yawRadRef = useRef((snap.rotation.yawDeg * Math.PI) / 180);
  const pitchRadRef = useRef((snap.rotation.pitchDeg * Math.PI) / 180);
  const isGroundedRef = useRef(snap.isGrounded);
  const walkPhaseRef = useRef(0);
  const lastStepToggleRef = useRef(false);
  const swingProgressRef = useRef(0);
  const lastSwingSeqRef = useRef(player2Service.getAttackSwingSeq());
  const stuckTimerRef = useRef(0);

  const orderTagRef = useRef<number>(0);
  const orderStartPosRef = useRef<Vector3D>({ ...snap.position });
  const orderDeadlineMsRef = useRef<number>(0);

  const patrolTargetRef = useRef<{ x: number; z: number; untilMs: number } | null>(null);
  const lastUiEmitMsRef = useRef(0);
  const lastEatCheckMsRef = useRef(0);
  const prevVelYRef = useRef(0);
  const wasGroundedRef = useRef(true);
  const wasJoinedRef = useRef(snap.joined);

  // Sync local physics refs whenever Player 2 joins or teleports externally
  useEffect(() => {
    const cur = player2Service.getSnapshot();
    const justJoined = cur.joined && !wasJoinedRef.current;
    wasJoinedRef.current = cur.joined;
    const dx = cur.position.x - posRef.current.x;
    const dy = cur.position.y - posRef.current.y;
    const dz = cur.position.z - posRef.current.z;
    if (justJoined || Math.hypot(dx, dy, dz) > 1.8) {
      posRef.current = { ...cur.position };
      velYRef.current = 0;
      patrolTargetRef.current = null;
    }
    yawRadRef.current = (cur.rotation.yawDeg * Math.PI) / 180;
    pitchRadRef.current = (cur.rotation.pitchDeg * Math.PI) / 180;
  }, [snap.joined, snap.worldId, snap.joinedAt, snap.rotation.yawDeg, snap.rotation.pitchDeg]);

  const getBlockAt = (x: number, y: number, z: number): BlockType => {
    const wx = Math.round(x);
    const wy = Math.round(y);
    const wz = Math.round(z);
    if (wy < 0 || wy >= WORLD_HEIGHT) return BlockType.AIR;
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const chunk = chunksRef.current[`${cx},${cz}`];
    if (!chunk) return BlockType.AIR;
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return (chunk[(lx * CHUNK_SIZE * WORLD_HEIGHT) + (wy * CHUNK_SIZE) + lz] || BlockType.AIR) as BlockType;
  };

  useFrame((state, delta) => {
    const liveSnap = player2Service.getSnapshot();
    if (!liveSnap.joined || !groupRef.current) return;

    const minDelta = Math.min(delta, 0.05);
    const nowMs = Date.now();
    const pos = posRef.current;

    // Trigger arm swing if an external MCP block/entity action executed
    const currentSwingSeq = player2Service.getAttackSwingSeq();
    if (currentSwingSeq > lastSwingSeqRef.current) {
      lastSwingSeqRef.current = currentSwingSeq;
      swingProgressRef.current = 1.0;
    }

    // Sync yaw/pitch if turn command arrived via applyLookDelta
    const targetSnapYawRad = (liveSnap.rotation.yawDeg * Math.PI) / 180;
    const targetSnapPitchRad = (liveSnap.rotation.pitchDeg * Math.PI) / 180;
    yawRadRef.current = targetSnapYawRad;
    pitchRadRef.current = targetSnapPitchRad;

    // Respawn near Player 1 if Player 2 died
    if (!liveSnap.isAlive) {
      player2Service.respawnNear(player1PosRef.current);
      const respawned = player2Service.getSnapshot().position;
      pos.x = respawned.x;
      pos.y = respawned.y;
      pos.z = respawned.z;
      velYRef.current = 0;
      return;
    }

    // Self-heal using own food inventory if HP < 12 (never touches Player 1 inventory)
    if (liveSnap.health < 12 && nowMs - lastEatCheckMsRef.current > 3500) {
      lastEatCheckMsRef.current = nowMs;
      player2Service.eatFoodFromInventory();
    }

    // Wait safely while starting chunk loads so Player 2 never falls into unloaded void
    const pcx = Math.floor(pos.x / CHUNK_SIZE);
    const pcz = Math.floor(pos.z / CHUNK_SIZE);
    if (!chunksRef.current[`${pcx},${pcz}`]) {
      return;
    }

    const p1 = player1PosRef.current;
    const distToP1 = Math.hypot(p1.x - pos.x, p1.y - pos.y, p1.z - pos.z);
    const flatDistToP1 = Math.hypot(p1.x - pos.x, p1.z - pos.z);

    // Water & hazard check
    const feetBlk = getBlockAt(pos.x, pos.y - 1.35, pos.z);
    const waistBlk = getBlockAt(pos.x, pos.y - 0.75, pos.z);
    const isInWater = feetBlk === BlockType.WATER || waistBlk === BlockType.WATER;

    const activeOrder = player2Service.getActiveOrder();
    if (activeOrder && activeOrder.requestedAt !== orderTagRef.current) {
      orderTagRef.current = activeOrder.requestedAt;
      orderStartPosRef.current = { ...pos };
      if (activeOrder.type === 'move') {
        const sp = Math.max(0.25, Math.min(1.2, activeOrder.speed || 1));
        if (activeOrder.mode === 'direction') {
          const dist = Math.max(0.5, Number(activeOrder.distanceBlocks ?? 2.5));
          orderDeadlineMsRef.current = nowMs + Math.min(12000, Math.max(900, (dist / (BASE_WALK_SPEED * sp)) * 1000 + 450));
          if (activeOrder.jump && (isGroundedRef.current || isInWater)) {
            velYRef.current = 8.0;
          }
        } else {
          orderDeadlineMsRef.current = nowMs + 16000;
          if (activeOrder.jump && (isGroundedRef.current || isInWater)) {
            velYRef.current = 8.0;
          }
        }
      }
    }

    let vx = 0;
    let vz = 0;
    let isMoving = false;
    let desiredYawRad: number | null = null;
    let statusLabel =
      liveSnap.behaviorMode === 'autonomous'
        ? lang === 'en' ? '🤖 Autonomous' : '🤖 Autónomo'
        : lang === 'en' ? '🧭 Waiting Orders' : '🧭 Esperando órdenes';

    // 1. Explicit Move Order
    if (activeOrder && activeOrder.type === 'move') {
      const sp = Math.max(0.25, Math.min(1.2, activeOrder.speed || 1));
      const moveSpeed = (sp > 1.05 ? BASE_SPRINT_SPEED : BASE_WALK_SPEED * sp);
      if (activeOrder.mode === 'coordinates' && activeOrder.target) {
        const toX = activeOrder.target.x - pos.x;
        const toZ = activeOrder.target.z - pos.z;
        const flatD = Math.hypot(toX, toZ);
        if (flatD <= 0.5 || nowMs >= orderDeadlineMsRef.current) {
          player2Service.clearActiveOrder();
          player2Service.recordMemory(
            'movement',
            flatD <= 0.5
              ? `Arrived at (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)})`
              : `Move order ended at (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)})`,
            flatD <= 0.5,
            pos
          );
        } else {
          vx = (toX / flatD) * moveSpeed;
          vz = (toZ / flatD) * moveSpeed;
          isMoving = true;
          desiredYawRad = Math.atan2(-toX, -toZ);
          statusLabel = lang === 'en' ? '🚶 Moving to target' : '🚶 Yendo al objetivo';
        }
      } else if (activeOrder.mode === 'direction' && activeOrder.direction && activeOrder.direction !== 'stop') {
        const traveled = Math.hypot(pos.x - orderStartPosRef.current.x, pos.z - orderStartPosRef.current.z);
        const maxDist = activeOrder.distanceBlocks ?? Infinity;
        if (traveled >= maxDist - 0.15 || nowMs >= orderDeadlineMsRef.current) {
          player2Service.clearActiveOrder();
          player2Service.recordMemory(
            'movement',
            `Completed move ${activeOrder.direction} (${traveled.toFixed(1)}m)`,
            true,
            pos
          );
        } else {
          const sinY = Math.sin(yawRadRef.current);
          const cosY = Math.cos(yawRadRef.current);
          let dirX = 0;
          let dirZ = 0;
          if (activeOrder.direction === 'forward') {
            dirX = -sinY;
            dirZ = -cosY;
          } else if (activeOrder.direction === 'backward') {
            dirX = sinY;
            dirZ = cosY;
          } else if (activeOrder.direction === 'right') {
            dirX = cosY;
            dirZ = -sinY;
          } else if (activeOrder.direction === 'left') {
            dirX = -cosY;
            dirZ = sinY;
          }
          vx = dirX * moveSpeed;
          vz = dirZ * moveSpeed;
          isMoving = true;
          statusLabel = lang === 'en' ? `🚶 Moving ${activeOrder.direction}` : `🚶 Moviendo (${activeOrder.direction})`;
        }
      }
    }
    // 2. Following Player 1 (explicit command or autonomous accompaniment)
    else if (liveSnap.isFollowingPlayer1) {
      const followStopDist = Math.max(1.9, liveSnap.followDistance || 3.0);
      const useSprint = player2Service.isFollowSprintEnabled() || flatDistToP1 > 9.5;
      const moveSpeed = useSprint ? BASE_SPRINT_SPEED : BASE_WALK_SPEED;

      // Safe catch-up if Player 1 teleported very far (> 56 blocks)
      if (flatDistToP1 > 56) {
        const catchX = p1.x + 2.5;
        const catchZ = p1.z + 1.5;
        const ccx = Math.floor(catchX / CHUNK_SIZE);
        const ccz = Math.floor(catchZ / CHUNK_SIZE);
        if (chunksRef.current[`${ccx},${ccz}`]) {
          pos.x = catchX;
          pos.y = p1.y + 0.5;
          pos.z = catchZ;
          velYRef.current = 0;
        }
      } else if (flatDistToP1 > followStopDist) {
        const toX = p1.x - pos.x;
        const toZ = p1.z - pos.z;
        const len = Math.max(0.001, Math.hypot(toX, toZ));
        vx = (toX / len) * moveSpeed;
        vz = (toZ / len) * moveSpeed;
        isMoving = true;
        desiredYawRad = Math.atan2(-toX, -toZ);
        statusLabel = lang === 'en' ? '👣 Following J1' : '👣 Siguiendo a J1';
      } else {
        // Face Player 1 gently while waiting nearby
        desiredYawRad = Math.atan2(-(p1.x - pos.x), -(p1.z - pos.z));
        statusLabel = lang === 'en' ? '🤝 Beside J1' : '🤝 Junto a J1';
      }
    }
    // 3. Autonomous Safe Exploration (when behaviorMode === 'autonomous' and not strictly locked on follow)
    else if (liveSnap.behaviorMode === 'autonomous') {
      const needPatrol =
        !patrolTargetRef.current ||
        nowMs > patrolTargetRef.current.untilMs ||
        Math.hypot(patrolTargetRef.current.x - pos.x, patrolTargetRef.current.z - pos.z) < 0.8;

      if (needPatrol) {
        if (flatDistToP1 > 12) {
          patrolTargetRef.current = { x: p1.x + 2.4, z: p1.z + 1.6, untilMs: nowMs + 7000 };
        } else {
          const ang = Math.random() * Math.PI * 2;
          const rStep = 3.2 + Math.random() * 4.5;
          patrolTargetRef.current = {
            x: p1.x + Math.cos(ang) * rStep,
            z: p1.z + Math.sin(ang) * rStep,
            untilMs: nowMs + 5500,
          };
        }
      }
      if (patrolTargetRef.current) {
        const toX = patrolTargetRef.current.x - pos.x;
        const toZ = patrolTargetRef.current.z - pos.z;
        const d = Math.hypot(toX, toZ);
        if (d > 0.8) {
          vx = (toX / d) * (BASE_WALK_SPEED * 0.78);
          vz = (toZ / d) * (BASE_WALK_SPEED * 0.78);
          isMoving = true;
          desiredYawRad = Math.atan2(-toX, -toZ);
          statusLabel = lang === 'en' ? '🧭 Exploring nearby' : '🧭 Explorando cerca';
        }
      }
    }

    // Personal-space separation from Player 1 so Player 2 never overlaps Player 1's hitbox
    if (flatDistToP1 < 1.05 && Math.abs(p1.y - pos.y) < 1.8) {
      const awayX = pos.x - p1.x;
      const awayZ = pos.z - p1.z;
      const awayLen = Math.hypot(awayX, awayZ);
      if (awayLen > 0.01) {
        vx = (awayX / awayLen) * 2.2;
        vz = (awayZ / awayLen) * 2.2;
      } else {
        vx = 2.2;
        vz = 0;
      }
      isMoving = true;
    }

    if (desiredYawRad !== null) {
      let diff = desiredYawRad - yawRadRef.current;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      yawRadRef.current += diff * Math.min(1, minDelta * 9);
    }

    if (isInWater) {
      vx *= 0.78;
      vz *= 0.78;
      const targetVy = waistBlk === BlockType.WATER ? 3.2 : 0.4;
      velYRef.current += (targetVy - velYRef.current) * Math.min(1, minDelta * 6);
    } else {
      velYRef.current -= 24.0 * minDelta;
      if (velYRef.current < -32) velYRef.current = -32;
    }

    const dx = vx * minDelta;
    const dz = vz * minDelta;
    const dy = velYRef.current * minDelta;

    const r = 0.28;
    const hBottom = 1.5;
    const hTop = 0.28;
    const eps = 0.001;

    const minBx = Math.floor(Math.min(pos.x, pos.x + dx) - r - 1);
    const maxBx = Math.floor(Math.max(pos.x, pos.x + dx) + r + 1);
    const minBy = Math.floor(Math.min(pos.y, pos.y + dy) - hBottom - 1);
    const maxBy = Math.floor(Math.max(pos.y, pos.y + dy) + hTop + 2);
    const minBz = Math.floor(Math.min(pos.z, pos.z + dz) - r - 1);
    const maxBz = Math.floor(Math.max(pos.z, pos.z + dz) + r + 1);

    let boxCount = 0;
    for (let bx = minBx; bx <= maxBx; bx++) {
      for (let by = minBy; by <= maxBy; by++) {
        for (let bz = minBz; bz <= maxBz; bz++) {
          if (checkSolid(bx, by, bz) && boxCount < P2_AABB_POOL.length) {
            const box = P2_AABB_POOL[boxCount++];
            box.minX = bx - 0.5;
            box.minY = by - 0.5;
            box.minZ = bz - 0.5;
            box.maxX = bx + 0.5;
            box.maxY = by + 0.5;
            box.maxZ = bz + 0.5;
          }
        }
      }
    }

    let nx = pos.x;
    let ny = pos.y + dy;
    let nz = pos.z;

    wasGroundedRef.current = isGroundedRef.current;
    prevVelYRef.current = velYRef.current;
    isGroundedRef.current = false;

    for (let i = 0; i < boxCount; i++) {
      const b = P2_AABB_POOL[i];
      if (nx + r > b.minX && nx - r < b.maxX && nz + r > b.minZ && nz - r < b.maxZ) {
        if (ny - hBottom < b.maxY && ny + hTop > b.minY) {
          if (dy <= 0 && pos.y - hBottom >= b.maxY - 0.25) {
            ny = b.maxY + hBottom + eps;
            velYRef.current = 0;
            isGroundedRef.current = true;
          } else if (dy > 0 && pos.y + hTop <= b.minY + 0.25) {
            ny = b.minY - hTop - eps;
            velYRef.current = 0;
          }
        }
      }
    }

    if (!wasGroundedRef.current && isGroundedRef.current && !isInWater && prevVelYRef.current < -14.5) {
      const fallDmg = Math.max(1, Math.floor((-prevVelYRef.current - 13.5) * 1.1));
      player2Service.applyDamage(fallDmg, 'fall');
    }

    let hitWall = false;
    nx += dx;
    for (let i = 0; i < boxCount; i++) {
      const b = P2_AABB_POOL[i];
      if (nx + r > b.minX && nx - r < b.maxX && ny - hBottom + 0.05 < b.maxY && ny + hTop - 0.05 > b.minY && nz + r > b.minZ && nz - r < b.maxZ) {
        hitWall = true;
        if (dx > 0) nx = b.minX - r - eps;
        else if (dx < 0) nx = b.maxX + r + eps;
      }
    }

    nz += dz;
    for (let i = 0; i < boxCount; i++) {
      const b = P2_AABB_POOL[i];
      if (nx + r > b.minX && nx - r < b.maxX && ny - hBottom + 0.05 < b.maxY && ny + hTop - 0.05 > b.minY && nz + r > b.minZ && nz - r < b.maxZ) {
        hitWall = true;
        if (dz > 0) nz = b.minZ - r - eps;
        else if (dz < 0) nz = b.maxZ + r + eps;
      }
    }

    if (hitWall && isMoving && (isGroundedRef.current || isInWater)) {
      velYRef.current = 7.7;
      stuckTimerRef.current += minDelta;
    } else if (isMoving && Math.hypot(nx - pos.x, nz - pos.z) < 0.005 * minDelta * 60) {
      stuckTimerRef.current += minDelta;
    } else {
      stuckTimerRef.current = 0;
    }

    if (stuckTimerRef.current > 2.4 && liveSnap.behaviorMode === 'autonomous') {
      stuckTimerRef.current = 0;
      patrolTargetRef.current = null;
      if (isGroundedRef.current) velYRef.current = 8.0;
    }

    pos.x = nx;
    pos.y = ny;
    pos.z = nz;

    // Update Three.js transform directly
    groupRef.current.position.set(nx, ny - 1.5, nz);
    groupRef.current.rotation.set(0, yawRadRef.current, 0);

    // Limb animation
    const timeVal = state.clock.getElapsedTime();
    if (isMoving) {
      walkPhaseRef.current += minDelta * 10.5;
      const swing = Math.sin(walkPhaseRef.current) * 0.6;
      if (leftLegRef.current) leftLegRef.current.rotation.x = THREE.MathUtils.damp(leftLegRef.current.rotation.x, swing, 14, minDelta);
      if (rightLegRef.current) rightLegRef.current.rotation.x = THREE.MathUtils.damp(rightLegRef.current.rotation.x, -swing, 14, minDelta);
      if (leftArmRef.current) leftArmRef.current.rotation.x = THREE.MathUtils.damp(leftArmRef.current.rotation.x, -swing, 14, minDelta);
      if (rightArmRef.current && swingProgressRef.current <= 0) {
        rightArmRef.current.rotation.x = THREE.MathUtils.damp(rightArmRef.current.rotation.x, swing, 14, minDelta);
      }
      if (torsoGroupRef.current) torsoGroupRef.current.rotation.x = THREE.MathUtils.damp(torsoGroupRef.current.rotation.x, -0.07, 10, minDelta);
      if (capeRef.current) capeRef.current.rotation.x = THREE.MathUtils.damp(capeRef.current.rotation.x, 0.34 + Math.sin(timeVal * 10) * 0.08, 10, minDelta);

      if (!isInWater && isGroundedRef.current && distToP1 < 16) {
        if (swing < -0.52 && !lastStepToggleRef.current) {
          lastStepToggleRef.current = true;
          playStepSound(getBlockAt(nx, ny - 1.7, nz), 0.015);
        } else if (swing > 0) {
          lastStepToggleRef.current = false;
        }
      }
    } else {
      const breath = Math.sin(timeVal * 2.2) * 0.03;
      if (leftLegRef.current) leftLegRef.current.rotation.x = THREE.MathUtils.damp(leftLegRef.current.rotation.x, 0, 10, minDelta);
      if (rightLegRef.current) rightLegRef.current.rotation.x = THREE.MathUtils.damp(rightLegRef.current.rotation.x, 0, 10, minDelta);
      if (leftArmRef.current) {
        leftArmRef.current.rotation.x = THREE.MathUtils.damp(leftArmRef.current.rotation.x, 0, 10, minDelta);
        leftArmRef.current.rotation.z = THREE.MathUtils.damp(leftArmRef.current.rotation.z, -0.05 - breath, 10, minDelta);
      }
      if (rightArmRef.current && swingProgressRef.current <= 0) {
        rightArmRef.current.rotation.x = THREE.MathUtils.damp(rightArmRef.current.rotation.x, 0, 10, minDelta);
        rightArmRef.current.rotation.z = THREE.MathUtils.damp(rightArmRef.current.rotation.z, 0.05 + breath, 10, minDelta);
      }
      if (torsoGroupRef.current) torsoGroupRef.current.rotation.x = THREE.MathUtils.damp(torsoGroupRef.current.rotation.x, 0, 10, minDelta);
      if (capeRef.current) capeRef.current.rotation.x = THREE.MathUtils.damp(capeRef.current.rotation.x, 0.08 + breath, 8, minDelta);
    }

    if (headGroupRef.current) {
      headGroupRef.current.rotation.x = THREE.MathUtils.damp(headGroupRef.current.rotation.x, pitchRadRef.current * 0.65, 12, minDelta);
    }

    if (swingProgressRef.current > 0) {
      swingProgressRef.current = Math.max(0, swingProgressRef.current - minDelta * 6.0);
      const sw = Math.sin((1 - swingProgressRef.current) * Math.PI);
      if (rightArmRef.current) {
        rightArmRef.current.rotation.x = -sw * 1.6;
        rightArmRef.current.rotation.y = -sw * 0.4;
      }
    }

    if (distSpanRef.current) {
      const txt = `${Math.round(distToP1)}m · J2`;
      if (distSpanRef.current.textContent !== txt) distSpanRef.current.textContent = txt;
    }
    if (statusSpanRef.current && statusSpanRef.current.textContent !== statusLabel) {
      statusSpanRef.current.textContent = statusLabel;
    }

    const shouldEmitReact = nowMs - lastUiEmitMsRef.current > 240;
    if (shouldEmitReact) lastUiEmitMsRef.current = nowMs;

    player2Service.setTransformFromEngine({
      position: { x: nx, y: ny, z: nz },
      velocity: { x: vx, y: velYRef.current, z: vz },
      yawDeg: (yawRadRef.current * 180) / Math.PI,
      pitchDeg: (pitchRadRef.current * 180) / Math.PI,
      isGrounded: isGroundedRef.current,
      isMoving,
      emitReact: shouldEmitReact,
    });
  });

  if (!snap.joined) return null;

  const skinPreset = resolveCharacterSkin(snap.appearance.skinId || 'cyber', snap.appearance.customSkin);
  const badgeColor = snap.appearance.accentColor || skinPreset.badgeColor || '#10b981';
  const hpPct = Math.max(0, Math.min(100, (snap.health / snap.maxHealth) * 100));
  const hpBarColor = hpPct > 55 ? '#10b981' : hpPct > 25 ? '#f59e0b' : '#ef4444';

  return (
    <group ref={groupRef} position={[posRef.current.x, posRef.current.y - 1.5, posRef.current.z]}>
      <Html position={[0, 2.15, 0]} center distanceFactor={18} zIndexRange={[10, 50]}>
        <div className="flex flex-col items-center gap-0.5 pointer-events-none select-none">
          <div
            className="flex items-center gap-1.5 bg-zinc-950/90 px-2.5 py-0.5 rounded-md text-white font-mono text-[11px] font-bold whitespace-nowrap uppercase tracking-wider shadow-lg"
            style={{ border: `1px solid ${badgeColor}aa` }}
          >
            <span className="text-[10px]">🤖</span>
            <span style={{ color: badgeColor }}>{snap.appearance.name || 'ChatGPT'}</span>
            <span ref={distSpanRef} className="text-[9px] text-zinc-400 font-normal ml-0.5">
              J2
            </span>
          </div>
          <div className="w-20 h-1.5 bg-zinc-900/90 border border-white/15 rounded-full overflow-hidden">
            <div
              className="h-full transition-all duration-150"
              style={{ width: `${hpPct}%`, backgroundColor: hpBarColor }}
            />
          </div>
          <span
            ref={statusSpanRef}
            className="bg-black/75 border border-white/10 px-1.5 py-0.5 rounded text-[8px] font-bold text-emerald-300 whitespace-nowrap shadow"
          >
            {snap.behaviorMode === 'autonomous' ? '🤖 Autónomo' : '🧭 Órdenes'}
          </span>
        </div>
      </Html>

      <CharacterModel
        skinId={snap.appearance.skinId || 'cyber'}
        customSkin={snap.appearance.customSkin}
        heldBlock={snap.heldItem.id > 0 ? (snap.heldItem.id as BlockType) : undefined}
        refs={{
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

export default React.memo(ChatGptPlayer2);
