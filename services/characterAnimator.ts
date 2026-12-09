import * as THREE from 'three';
import type { CustomCharacterConfig } from '../types';

export interface ProceduralCharacterRig {
  bodyRoot?: THREE.Object3D | null;
  head?: THREE.Object3D | null;
  torso?: THREE.Object3D | null;
  leftArm?: THREE.Object3D | null;
  rightArm?: THREE.Object3D | null;
  leftLeg?: THREE.Object3D | null;
  rightLeg?: THREE.Object3D | null;
  cape?: THREE.Object3D | null;
}

export interface ProceduralPoseInput {
  dt: number;
  time: number;
  walkPhase: number;
  isMoving: boolean;
  speedRatio: number; // 0..1.6 (1.0 normal walk, >1.15 sprint)
  isSprinting: boolean;
  isCrouching: boolean;
  isGrounded: boolean;
  isInWater: boolean;
  isDeepSwim: boolean;
  velocityY: number;
  landSquash: number; // 0..1
  swingAmt: number; // 0..1
  interactAmt: number; // 0..1
  celebrateAmt: number; // 0..1
  monkeyMode: boolean;
  emoteId?: CustomCharacterConfig['emoteId'] | 'sit' | 'dance';
  headPitch?: number;
  lookYawOffset?: number;
  groundedBaseY?: number; // default 0
}

const dampVal = (cur: number, target: number, lambda: number, dt: number): number =>
  THREE.MathUtils.damp(cur, target, lambda, dt);

/**
 * Pure, allocation-free procedural pose solver for Human & Monkey Mode rigs.
 * Reused identically by Player (3rd-person), OtherPlayer (multiplayer), and CharacterPreviewCard.
 * Visual crouch/monkey compression adjusts only local transforms inside `bodyRoot` (y >= 0),
 * leaving physical collider `physPos` completely untouched.
 */
export function applyCharacterProceduralPose(
  rig: ProceduralCharacterRig,
  input: ProceduralPoseInput
): void {
  const dt = Math.min(Math.max(input.dt, 0.001), 0.1);
  const t = input.time;
  const phase = input.walkPhase;
  const speed = THREE.MathUtils.clamp(input.speedRatio, 0, 1.7);
  const isMoving = input.isMoving && speed > 0.04;
  const crouchBlend = input.isCrouching ? 1 : 0;
  const sprintBlend = input.isSprinting && isMoving ? 1 : 0;
  const landSquash = THREE.MathUtils.clamp(input.landSquash, 0, 1);
  const swingAmt = THREE.MathUtils.clamp(input.swingAmt, 0, 1);
  const interactAmt = THREE.MathUtils.clamp(input.interactAmt, 0, 1);
  const celebrateAmt = THREE.MathUtils.clamp(input.celebrateAmt, 0, 1);
  const baseRootY = input.groundedBaseY ?? 0;

  let rootY = baseRootY;
  let rootRotX = 0;
  let rootRotZ = 0;
  let rootScaleY = 1;

  let headRotX = input.headPitch ? -input.headPitch * 0.55 : 0;
  let headRotY = input.lookYawOffset ?? 0;
  let headRotZ = 0;

  let torsoRotX = 0;
  let torsoRotY = 0;
  let torsoRotZ = 0;

  let lArmRotX = 0;
  let lArmRotY = 0;
  let lArmRotZ = 0.06;

  let rArmRotX = 0;
  let rArmRotY = 0;
  let rArmRotZ = -0.06;

  let lLegRotX = 0;
  let lLegRotZ = 0;

  let rLegRotX = 0;
  let rLegRotZ = 0;

  let capeRotX = 0.08;

  if (input.monkeyMode) {
    // --- MONKEY MODE SPECIAL ANIMATION SUITE ---
    // Hunched posture: forward-leaning chest, lowered stance (visual only!), wide knuckle-swing arms
    const walkWave = Math.sin(phase);
    const gallopWave = Math.sin(phase * 1.15);
    const boundCycle = Math.max(0, Math.sin(phase * 1.15));

    // Signature hunched crouch stance & subtle compression
    rootScaleY = crouchBlend > 0 ? 0.86 : 0.94;
    rootY += crouchBlend > 0 ? -0.06 : 0;
    torsoRotX = crouchBlend > 0 ? 0.44 : 0.28 + sprintBlend * 0.26;
    headRotX += crouchBlend > 0 ? -0.26 : -0.18 - sprintBlend * 0.14;

    if (input.isInWater) {
      // Doggy/monkey paddle in water
      rootRotX = input.isDeepSwim ? 0.42 : 0.16;
      rootY += Math.sin(t * 5.4) * 0.04;
      lArmRotX = -0.95 + Math.sin(t * 7.5) * 0.65;
      rArmRotX = -0.95 - Math.sin(t * 7.5) * 0.65;
      lArmRotZ = 0.34;
      rArmRotZ = -0.34;
      lLegRotX = Math.sin(t * 8.0) * 0.55;
      rLegRotX = -Math.sin(t * 8.0) * 0.55;
      capeRotX = 0.45;
    } else if (!input.isGrounded) {
      // Monkey arms-up jump vs airborne fall
      const isRising = input.velocityY > 0.4;
      rootY += isRising ? 0.05 : -0.02;
      torsoRotX = isRising ? 0.12 : 0.24;
      lArmRotX = isRising ? -2.45 + Math.sin(t * 14) * 0.14 : -1.85 + Math.sin(t * 16) * 0.18;
      rArmRotX = isRising ? -2.45 - Math.sin(t * 14) * 0.14 : -1.85 - Math.sin(t * 16) * 0.18;
      lArmRotZ = isRising ? 0.42 : 0.68;
      rArmRotZ = isRising ? -0.42 : -0.68;
      lLegRotX = isRising ? -0.58 : 0.32;
      rLegRotX = isRising ? 0.48 : -0.22;
      lLegRotZ = 0.14;
      rLegRotZ = -0.14;
      capeRotX = 0.52;
    } else if (isMoving) {
      if (sprintBlend > 0.4) {
        // Quadrupedal forward-leaning hands+feet run!
        const reachPhase = Math.cos(phase * 1.15);
        rootY += boundCycle * 0.14;
        rootRotX = 0.14 + boundCycle * 0.12;
        torsoRotX = 0.56 + gallopWave * 0.12;
        torsoRotY = Math.sin(phase) * 0.16;
        headRotX -= 0.34;
        lArmRotX = -1.15 + reachPhase * 0.78;
        rArmRotX = -1.15 - reachPhase * 0.78;
        lArmRotZ = 0.36;
        rArmRotZ = -0.36;
        lLegRotX = -0.22 - gallopWave * 0.82;
        rLegRotX = -0.22 + gallopWave * 0.82;
        lLegRotZ = 0.16;
        rLegRotZ = -0.16;
        capeRotX = 0.42 + boundCycle * 0.22;
      } else {
        // Crouched knuckle-walk swagger
        const amp = (crouchBlend > 0 ? 0.52 : 0.72) * Math.min(1.1, speed);
        rootY += Math.abs(walkWave) * 0.05;
        rootRotZ = walkWave * 0.065;
        torsoRotX = crouchBlend > 0 ? 0.48 : 0.34;
        torsoRotY = walkWave * 0.16;
        headRotX -= 0.22;
        lArmRotX = -0.58 + walkWave * amp * 1.15;
        rArmRotX = -0.58 - walkWave * amp * 1.15;
        lArmRotZ = 0.28 + Math.abs(walkWave) * 0.08;
        rArmRotZ = -0.28 - Math.abs(walkWave) * 0.08;
        lLegRotX = -0.18 - walkWave * amp * 0.9;
        rLegRotX = -0.18 + walkWave * amp * 0.9;
        lLegRotZ = 0.14;
        rLegRotZ = -0.14;
        capeRotX = 0.24 + Math.abs(walkWave) * 0.14;
      }
    } else {
      // Idle monkey: crouched alert stance + periodic playful head scratch!
      const scratchWindow = (t % 5.5) > 3.1;
      const breath = Math.sin(t * 2.5);
      torsoRotX = crouchBlend > 0 ? 0.46 : 0.28 + breath * 0.025;
      rootY += breath * 0.014;
      lLegRotZ = 0.14;
      rLegRotZ = -0.14;
      lLegRotX = crouchBlend > 0 ? -0.28 : -0.12;
      rLegRotX = crouchBlend > 0 ? -0.28 : -0.12;
      lArmRotX = -0.35 + breath * 0.04;
      lArmRotZ = 0.25;
      if (scratchWindow) {
        // Playful monkey head-scratch!
        rArmRotX = -2.25 + Math.sin(t * 14) * 0.18;
        rArmRotZ = 0.34;
        headRotZ = -0.16 + Math.sin(t * 7) * 0.05;
        headRotY += 0.18;
      } else {
        rArmRotX = -0.35 - breath * 0.04;
        rArmRotZ = -0.25;
        headRotY += Math.sin(t * 1.6) * 0.18;
      }
    }
  } else {
    // --- STANDARD ADVANCED HUMAN ANIMATION SUITE ---
    if (input.isInWater) {
      const swimStroke = Math.sin(t * 6.5);
      rootRotX = input.isDeepSwim ? 0.44 : 0.18;
      rootY += Math.sin(t * 3.8) * 0.03;
      torsoRotY = swimStroke * 0.12;
      lArmRotX = -Math.PI * 0.44 + swimStroke * 0.56;
      rArmRotX = -Math.PI * 0.44 - swimStroke * 0.56;
      lArmRotZ = 0.24;
      rArmRotZ = -0.24;
      lLegRotX = Math.sin(t * 7.2) * 0.46;
      rLegRotX = -Math.sin(t * 7.2) * 0.46;
      capeRotX = 0.42;
    } else if (!input.isGrounded) {
      // Jump-launch vs descent fall
      const isRising = input.velocityY > 0.35;
      const fallBlend = input.velocityY < -2.2 ? Math.min(1, (-input.velocityY - 2.2) / 9) : 0;
      torsoRotX = isRising ? -0.06 : 0.12 * fallBlend;
      lArmRotX = isRising ? -1.45 : -0.75 - fallBlend * 0.65 + Math.sin(t * 11) * 0.12;
      rArmRotX = isRising ? -1.45 : -0.75 - fallBlend * 0.65 - Math.sin(t * 11) * 0.12;
      lArmRotZ = isRising ? 0.25 : 0.38 + fallBlend * 0.36;
      rArmRotZ = isRising ? -0.25 : -0.38 - fallBlend * 0.36;
      lLegRotX = isRising ? -0.36 : 0.22;
      rLegRotX = isRising ? 0.32 : -0.18;
      capeRotX = 0.45 + fallBlend * 0.35;
    } else if (isMoving) {
      const wSin = Math.sin(phase);
      const stride = (crouchBlend > 0 ? 0.46 : 0.62 + sprintBlend * 0.34) * Math.min(1.25, speed);
      rootY += Math.abs(wSin) * (sprintBlend > 0 ? 0.065 : 0.036);
      torsoRotX = (crouchBlend > 0 ? 0.28 : 0.04 + sprintBlend * 0.18);
      torsoRotY = wSin * (0.08 + sprintBlend * 0.07);
      torsoRotZ = Math.cos(phase) * (0.02 + sprintBlend * 0.03);
      lArmRotX = wSin * stride * 0.92;
      rArmRotX = -wSin * stride * 0.92;
      lArmRotZ = 0.09 + sprintBlend * 0.06;
      rArmRotZ = -0.09 - sprintBlend * 0.06;
      lLegRotX = -wSin * stride;
      rLegRotX = wSin * stride;
      capeRotX = 0.16 + sprintBlend * 0.36 + Math.abs(wSin) * 0.12;
    } else {
      // Grounded idle (plus optional crouch stance)
      const breath = Math.sin(t * 2.1);
      rootY += breath * 0.012;
      torsoRotX = crouchBlend > 0 ? 0.30 : breath * 0.015;
      lArmRotX = breath * 0.04 - crouchBlend * 0.24;
      rArmRotX = -breath * 0.04 - crouchBlend * 0.24;
      lArmRotZ = 0.06 + Math.max(0, breath) * 0.025 + crouchBlend * 0.08;
      rArmRotZ = -0.06 - Math.max(0, breath) * 0.025 - crouchBlend * 0.08;
      lLegRotX = crouchBlend * -0.22;
      rLegRotX = crouchBlend * -0.22;
      lLegRotZ = crouchBlend * 0.08;
      rLegRotZ = crouchBlend * -0.08;
      headRotX += crouchBlend * -0.14 + Math.cos(t * 1.4) * 0.02;
      capeRotX = 0.08 + Math.sin(t * 2.1) * 0.03;
    }
  }

  // Crouch visual body compression (non-Monkey human crouch too)
  if (!input.monkeyMode && crouchBlend > 0) {
    rootScaleY = Math.min(rootScaleY, 0.87);
    rootY -= 0.04;
  }

  // Landing compression / recovery bounce (works cleanly across both Human & Monkey Mode)
  if (landSquash > 0.01 && input.isGrounded) {
    rootScaleY *= 1 - landSquash * 0.16;
    rootY = Math.max(baseRootY - 0.1, rootY - landSquash * 0.09);
    torsoRotX += landSquash * 0.16;
    lLegRotX -= landSquash * 0.24;
    rLegRotX -= landSquash * 0.24;
    lArmRotZ += landSquash * 0.22;
    rArmRotZ -= landSquash * 0.22;
  }

  // Studio / Customizer Emotes (when idle grounded)
  if (!isMoving && input.isGrounded && input.emoteId && input.emoteId !== 'idle') {
    if (input.emoteId === 'wave') {
      rArmRotX = -2.35;
      rArmRotZ = -0.28 + Math.sin(t * 9.5) * 0.35;
      headRotZ = 0.08;
    } else if (input.emoteId === 'cheer' || input.emoteId === 'holiday_cheer') {
      const cheerHop = Math.abs(Math.sin(t * 6.5));
      rootY += cheerHop * 0.1;
      lArmRotX = -2.3 + Math.sin(t * 9) * 0.25;
      rArmRotX = -2.3 - Math.sin(t * 9) * 0.25;
      lArmRotZ = 0.32;
      rArmRotZ = -0.32;
    } else if (input.emoteId === 'dance') {
      rootY += Math.abs(Math.sin(t * 7.5)) * 0.08;
      torsoRotZ = Math.sin(t * 3.75) * 0.14;
      lArmRotX = -0.8 + Math.sin(t * 7.5) * 0.65;
      rArmRotX = -0.8 - Math.sin(t * 7.5) * 0.65;
      lLegRotX = Math.sin(t * 7.5) * 0.35;
      rLegRotX = -Math.sin(t * 7.5) * 0.35;
    } else if (input.emoteId === 'skate_pose') {
      torsoRotX = 0.14;
      lArmRotZ = 0.72;
      rArmRotZ = -0.72;
      rLegRotX = 0.42;
      lLegRotX = -0.18;
    } else if (input.emoteId === 'sit') {
      rootScaleY = 0.85;
      rootY -= 0.14;
      lLegRotX = -1.2;
      rLegRotX = -1.2;
    }
  }

  // Interact gesture pulse (smooth right arm reach)
  if (interactAmt > 0.01) {
    const reach = Math.sin(interactAmt * Math.PI);
    rArmRotX = THREE.MathUtils.lerp(rArmRotX, -1.22, reach);
    rArmRotY = THREE.MathUtils.lerp(rArmRotY, -0.18, reach);
    torsoRotX += reach * 0.08;
  }

  // Melee / mine swing arc
  if (swingAmt > 0.01) {
    const arc = Math.sin(swingAmt * Math.PI);
    rArmRotX = -0.45 - arc * 1.48;
    rArmRotZ = -0.14 + arc * 0.22;
    torsoRotY = -arc * 0.22;
  }

  // Celebrate pulse (Monkey Mode -> playful hop-jumps with overhead swinging arms; Human -> joyful double cheer)
  if (celebrateAmt > 0.01) {
    const wave = Math.sin(t * (input.monkeyMode ? 15 : 11));
    const hop = Math.abs(Math.sin(t * (input.monkeyMode ? 8.5 : 6.0)));
    rootY += hop * (input.monkeyMode ? 0.22 : 0.14) * celebrateAmt;
    lArmRotX = THREE.MathUtils.lerp(lArmRotX, -2.5 + wave * 0.45, celebrateAmt);
    rArmRotX = THREE.MathUtils.lerp(rArmRotX, -2.5 - wave * 0.45, celebrateAmt);
    lArmRotZ = THREE.MathUtils.lerp(lArmRotZ, 0.38, celebrateAmt);
    rArmRotZ = THREE.MathUtils.lerp(rArmRotZ, -0.38, celebrateAmt);
    headRotX = THREE.MathUtils.lerp(headRotX, -0.18 + Math.sin(t * 8) * 0.1, celebrateAmt);
    if (input.monkeyMode) {
      lLegRotX = THREE.MathUtils.lerp(lLegRotX, -0.35 * hop, celebrateAmt);
      rLegRotX = THREE.MathUtils.lerp(rLegRotX, -0.35 * hop, celebrateAmt);
    }
  }

  // Smooth damped assignment (eliminates robotic snapping!)
  const bodyLambda = 16;
  const limbLambda = 18;

  if (rig.bodyRoot) {
    rig.bodyRoot.position.y = dampVal(rig.bodyRoot.position.y, rootY, bodyLambda, dt);
    rig.bodyRoot.rotation.x = dampVal(rig.bodyRoot.rotation.x, rootRotX, bodyLambda, dt);
    rig.bodyRoot.rotation.z = dampVal(rig.bodyRoot.rotation.z, rootRotZ, bodyLambda, dt);
    rig.bodyRoot.scale.y = dampVal(rig.bodyRoot.scale.y, rootScaleY, bodyLambda, dt);
  }
  if (rig.head) {
    rig.head.rotation.x = dampVal(rig.head.rotation.x, headRotX, bodyLambda, dt);
    rig.head.rotation.y = dampVal(rig.head.rotation.y, headRotY, bodyLambda, dt);
    rig.head.rotation.z = dampVal(rig.head.rotation.z, headRotZ, bodyLambda, dt);
  }
  if (rig.torso) {
    rig.torso.rotation.x = dampVal(rig.torso.rotation.x, torsoRotX, bodyLambda, dt);
    rig.torso.rotation.y = dampVal(rig.torso.rotation.y, torsoRotY, bodyLambda, dt);
    rig.torso.rotation.z = dampVal(rig.torso.rotation.z, torsoRotZ, bodyLambda, dt);
  }
  if (rig.leftArm) {
    rig.leftArm.rotation.x = dampVal(rig.leftArm.rotation.x, lArmRotX, limbLambda, dt);
    rig.leftArm.rotation.y = dampVal(rig.leftArm.rotation.y, lArmRotY, limbLambda, dt);
    rig.leftArm.rotation.z = dampVal(rig.leftArm.rotation.z, lArmRotZ, limbLambda, dt);
  }
  if (rig.rightArm) {
    rig.rightArm.rotation.x = dampVal(rig.rightArm.rotation.x, rArmRotX, limbLambda, dt);
    rig.rightArm.rotation.y = dampVal(rig.rightArm.rotation.y, rArmRotY, limbLambda, dt);
    rig.rightArm.rotation.z = dampVal(rig.rightArm.rotation.z, rArmRotZ, limbLambda, dt);
  }
  if (rig.leftLeg) {
    rig.leftLeg.rotation.x = dampVal(rig.leftLeg.rotation.x, lLegRotX, limbLambda, dt);
    rig.leftLeg.rotation.z = dampVal(rig.leftLeg.rotation.z, lLegRotZ, limbLambda, dt);
  }
  if (rig.rightLeg) {
    rig.rightLeg.rotation.x = dampVal(rig.rightLeg.rotation.x, rLegRotX, limbLambda, dt);
    rig.rightLeg.rotation.z = dampVal(rig.rightLeg.rotation.z, rLegRotZ, limbLambda, dt);
  }
  if (rig.cape) {
    rig.cape.rotation.x = dampVal(rig.cape.rotation.x, capeRotX, 12, dt);
  }
}
