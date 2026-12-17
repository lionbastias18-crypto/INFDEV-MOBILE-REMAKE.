import { CHUNK_SIZE, WORLD_HEIGHT } from "../constants";
import type { Vector3D } from "../types";

export const PLAYER2_RADIUS = 0.28;
export const PLAYER2_HEIGHT_BOTTOM = 1.5;
export const PLAYER2_HEIGHT_TOP = 0.28;
export const PLAYER2_GRAVITY = 24.0;
export const PLAYER2_JUMP_VELOCITY = 8.0;
export const PLAYER2_AUTO_STEP_JUMP_VELOCITY = 7.7;

export interface SafeSpawnResolution {
  position: Vector3D;
  chunkLoaded: boolean;
  groundFound: boolean;
  floorBlockY: number | null;
}

const SPAWN_RING_OFFSETS: Array<[number, number]> = [
  [2.5, 1.5],
  [-2.5, 1.5],
  [2.5, -1.5],
  [-2.5, -1.5],
  [3.0, 0.0],
  [-3.0, 0.0],
  [0.0, 3.0],
  [0.0, -3.0],
  [2.0, 2.0],
  [-2.0, 2.0],
  [2.0, -2.0],
  [-2.0, -2.0],
  [4.0, 1.0],
  [-4.0, -1.0],
  [1.0, 4.0],
  [-1.0, -4.0],
];

export function resolveSafeSpawnNearPlayer1(
  p1Pos: Vector3D,
  opts: {
    checkSolid: (x: number, y: number, z: number) => boolean;
    isChunkLoaded: (cx: number, cz: number) => boolean;
    maxY?: number;
  }
): SafeSpawnResolution {
  const maxY = Math.min(WORLD_HEIGHT - 4, opts.maxY ?? WORLD_HEIGHT - 4);
  const baseY = Math.max(2, Math.min(maxY, Math.round(p1Pos.y - 2)));
  let anyLoadedChunk = false;

  for (const [ox, oz] of SPAWN_RING_OFFSETS) {
    const worldX = p1Pos.x + ox;
    const worldZ = p1Pos.z + oz;
    const bx = Math.round(worldX);
    const bz = Math.round(worldZ);
    const cx = Math.floor(worldX / CHUNK_SIZE);
    const cz = Math.floor(worldZ / CHUNK_SIZE);
    if (!opts.isChunkLoaded(cx, cz)) continue;
    anyLoadedChunk = true;

    // Search near Player 1 height first, expanding outward
    for (let dyAbs = 0; dyAbs <= 10; dyAbs++) {
      const candidates = dyAbs === 0 ? [baseY] : [baseY + dyAbs, baseY - dyAbs];
      for (const fy of candidates) {
        if (fy < 1 || fy >= maxY) continue;
        if (
          opts.checkSolid(bx, fy, bz) &&
          !opts.checkSolid(bx, fy + 1, bz) &&
          !opts.checkSolid(bx, fy + 2, bz)
        ) {
          // Top of block fy is fy + 0.5; eye/anchor y is feetY + PLAYER2_HEIGHT_BOTTOM
          const spawnY = Number((fy + 0.5 + PLAYER2_HEIGHT_BOTTOM + 0.002).toFixed(3));
          return {
            position: {
              x: Number(worldX.toFixed(3)),
              y: spawnY,
              z: Number(worldZ.toFixed(3)),
            },
            chunkLoaded: true,
            groundFound: true,
            floorBlockY: fy,
          };
        }
      }
    }
  }

  return {
    position: {
      x: Number((p1Pos.x + 2.5).toFixed(3)),
      y: Number(p1Pos.y.toFixed(3)),
      z: Number((p1Pos.z + 1.5).toFixed(3)),
    },
    chunkLoaded: anyLoadedChunk,
    groundFound: false,
    floorBlockY: null,
  };
}

export interface Player2PhysicsStepInput {
  position: Vector3D;
  velY: number;
  isGrounded: boolean;
  isMoving: boolean;
  vx: number;
  vz: number;
  delta: number;
  isInWater: boolean;
  waistInWater: boolean;
  jumpRequested: boolean;
  checkSolid: (x: number, y: number, z: number) => boolean;
}

export interface Player2PhysicsStepResult {
  position: Vector3D;
  velY: number;
  isGrounded: boolean;
  hitWall: boolean;
  jumped: boolean;
  fallDamage: number;
}

interface AabbBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

const SHARED_AABB_POOL: AabbBox[] = Array.from({ length: 64 }, () => ({
  minX: 0,
  minY: 0,
  minZ: 0,
  maxX: 0,
  maxY: 0,
  maxZ: 0,
}));

export function stepPlayer2Physics(input: Player2PhysicsStepInput): Player2PhysicsStepResult {
  const minDelta = Math.max(0.001, Math.min(input.delta, 0.05));
  const pos = input.position;
  let vx = input.vx;
  let vz = input.vz;
  let velY = input.velY;
  let jumped = false;

  if (input.jumpRequested && (input.isGrounded || input.isInWater)) {
    velY = PLAYER2_JUMP_VELOCITY;
    jumped = true;
  }

  if (input.isInWater) {
    vx *= 0.78;
    vz *= 0.78;
    if (!jumped) {
      const targetVy = input.waistInWater ? 3.2 : 0.4;
      velY += (targetVy - velY) * Math.min(1, minDelta * 6);
    }
  } else {
    velY -= PLAYER2_GRAVITY * minDelta;
    if (velY < -32) velY = -32;
  }

  const dx = vx * minDelta;
  const dz = vz * minDelta;
  const dy = velY * minDelta;

  const r = PLAYER2_RADIUS;
  const hBottom = PLAYER2_HEIGHT_BOTTOM;
  const hTop = PLAYER2_HEIGHT_TOP;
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
        if (input.checkSolid(bx, by, bz) && boxCount < SHARED_AABB_POOL.length) {
          const box = SHARED_AABB_POOL[boxCount++];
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

  const wasGrounded = input.isGrounded;
  const preLandVelY = velY;
  let isGrounded = false;

  for (let i = 0; i < boxCount; i++) {
    const b = SHARED_AABB_POOL[i];
    if (nx + r > b.minX && nx - r < b.maxX && nz + r > b.minZ && nz - r < b.maxZ) {
      if (ny - hBottom < b.maxY && ny + hTop > b.minY) {
        if (dy <= 0 && pos.y - hBottom >= b.maxY - 0.25) {
          ny = b.maxY + hBottom + eps;
          velY = 0;
          isGrounded = true;
        } else if (dy > 0 && pos.y + hTop <= b.minY + 0.25) {
          ny = b.minY - hTop - eps;
          velY = 0;
        }
      }
    }
  }

  let fallDamage = 0;
  if (!wasGrounded && isGrounded && !input.isInWater && preLandVelY < -14.5) {
    fallDamage = Math.max(1, Math.floor((-preLandVelY - 13.5) * 1.1));
  }

  let hitWall = false;
  nx += dx;
  for (let i = 0; i < boxCount; i++) {
    const b = SHARED_AABB_POOL[i];
    if (
      nx + r > b.minX &&
      nx - r < b.maxX &&
      ny - hBottom + 0.05 < b.maxY &&
      ny + hTop - 0.05 > b.minY &&
      nz + r > b.minZ &&
      nz - r < b.maxZ
    ) {
      hitWall = true;
      if (dx > 0) nx = b.minX - r - eps;
      else if (dx < 0) nx = b.maxX + r + eps;
    }
  }

  nz += dz;
  for (let i = 0; i < boxCount; i++) {
    const b = SHARED_AABB_POOL[i];
    if (
      nx + r > b.minX &&
      nx - r < b.maxX &&
      ny - hBottom + 0.05 < b.maxY &&
      ny + hTop - 0.05 > b.minY &&
      nz + r > b.minZ &&
      nz - r < b.maxZ
    ) {
      hitWall = true;
      if (dz > 0) nz = b.minZ - r - eps;
      else if (dz < 0) nz = b.maxZ + r + eps;
    }
  }

  if (hitWall && input.isMoving && (isGrounded || input.isInWater) && velY <= 0.1) {
    velY = PLAYER2_AUTO_STEP_JUMP_VELOCITY;
    jumped = true;
  }

  return {
    position: { x: nx, y: ny, z: nz },
    velY,
    isGrounded,
    hitWall,
    jumped,
    fallDamage,
  };
}
