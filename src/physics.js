/**
 * Replaceable terrain & prop physics/collision contract.
 * Supports ground sampling, slope limiting, gravity/jumping, cylindrical prop colliders,
 * and terrain raycasting for placement or camera queries.
 */

import { DEFAULT_WORLD_CONFIG, sampleHeight, sampleNormal } from './noise.js';

export class TerrainPhysics {
  constructor(worldConfig = DEFAULT_WORLD_CONFIG, { gravity = 24.0, maxSlope = 0.58, playerRadius = 0.72 } = {}) {
    this.worldConfig = worldConfig;
    this.gravity = gravity;
    this.maxSlope = maxSlope;
    this.playerRadius = playerRadius;
    this.cells = new Map();
    this.colliders = new Map(); // chunkKey -> Array<{ x, z, radius, height }>
  }

  setWorldConfig(config) {
    this.worldConfig = config;
    this.colliders.clear();
    this.cells.clear();
  }

  setChunkColliders(chunkKey, props) {
    this.removeChunkColliders(chunkKey);
    if (!props) return;
    const list = [];
    for (const [kind, radius] of [['pine', 0.42], ['oak', 0.5], ['rock', 0.92]]) {
      const arr = props[kind];
      if (!arr) continue;
      for (let i = 0; i < arr.length; i += 8) {
        const s = arr[i + 3];
        list.push({ x: arr[i], z: arr[i + 2], radius: radius * s, y: arr[i + 1] });
      }
    }
    for (const c of list) {
      c.cell = Math.floor(c.x / 8) + ',' + Math.floor(c.z / 8);
      if (!this.cells.has(c.cell)) this.cells.set(c.cell, new Set());
      this.cells.get(c.cell).add(c);
    }
    this.colliders.set(chunkKey, list);
  }

  removeChunkColliders(chunkKey) {
    for (const c of this.colliders.get(chunkKey) ?? []) {
      const bucket = this.cells.get(c.cell);
      bucket.delete(c);
      if (!bucket.size) this.cells.delete(c.cell);
    }
    this.colliders.delete(chunkKey);
  }

  groundAt(x, z) {
    return sampleHeight(x, z, this.worldConfig);
  }

  normalAt(x, z) {
    return sampleNormal(x, z, this.worldConfig);
  }

  /**
   * Resolve horizontal player displacement against steep slopes and nearby solid props.
   */
  resolveMove(pos, nextX, nextZ, eyeHeight = 2.6, dt = 1 / 60) {
    const water = this.worldConfig.waterLevel ?? 0;
    const prevGround = Math.max(water - 0.15, this.groundAt(pos[0], pos[2]));
    const nextGround = Math.max(water - 0.15, this.groundAt(nextX, nextZ));
    const n = this.normalAt(nextX, nextZ);
    const slope = 1 - n[1];

    let x = nextX;
    let z = nextZ;

    // Gentle slope slide when attempting to climb sheer cliffs.
    if (slope > this.maxSlope && nextGround > prevGround) {
      const push = (slope - this.maxSlope) * 16 * dt;
      x = pos[0] + n[0] * push;
      z = pos[2] + n[2] * push;
    }

    // Resolve horizontal overlap against nearby tree trunks and boulders.
    const pr = this.playerRadius;
    const maxDist = 6.0;
    // The existing six-unit collision window fits in the adjacent eight-unit cells.
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const bucket = this.cells.get((cx + i) + ',' + (cz + j));
      if (!bucket) continue;
      for (const c of bucket) {
        const dx = x - c.x;
        const dz = z - c.z;
        if (Math.abs(dx) > maxDist || Math.abs(dz) > maxDist) continue;
        const minR = pr + c.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 < minR * minR && Math.abs(pos[1] - eyeHeight - c.y) < 3.5) {
          if (d2 === 0) { x += minR; continue; }
          const d = Math.sqrt(d2);
          const push = minR - d;
          x += (dx / d) * push;
          z += (dz / d) * push;
        }
      }
    }

    return [x, z];
  }

  /**
   * Step vertical motion under gravity with jumping and ground contact detection.
   */
  stepVertical(state, dt, eyeHeight = 2.6, jumpPressed = false) {
    const water = this.worldConfig.waterLevel ?? 0;
    const floor = Math.max(water - 0.15, this.groundAt(state.position[0], state.position[2])) + eyeHeight;

    if (jumpPressed && state.grounded) {
      state.velocityY = 10.8;
      state.grounded = false;
    }

    if (!state.grounded || state.position[1] > floor + 0.04) {
      state.velocityY -= this.gravity * dt;
      state.position[1] += state.velocityY * dt;
    }

    if (state.position[1] <= floor) {
      state.position[1] = floor;
      state.velocityY = 0;
      state.grounded = true;
    } else if (state.position[1] - floor < 0.18 && state.velocityY <= 0) {
      state.position[1] = floor;
      state.velocityY = 0;
      state.grounded = true;
    }
    return state;
  }

  /**
   * March a ray against the continuous terrain heightfield with binary refinement.
   */
  raycastTerrain(origin, dir, { maxDistance = 320, step = 2.0 } = {}) {
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const dx = dir[0] / len;
    const dy = dir[1] / len;
    const dz = dir[2] / len;

    let prevT = 0;
    let prevDiff = origin[1] - this.groundAt(origin[0], origin[2]);
    for (let t = step; t <= maxDistance; t += step) {
      const px = origin[0] + dx * t;
      const py = origin[1] + dy * t;
      const pz = origin[2] + dz * t;
      const diff = py - this.groundAt(px, pz);
      if (diff <= 0 && prevDiff > 0) {
        let lo = prevT;
        let hi = t;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) * 0.5;
          const my = origin[1] + dy * mid - this.groundAt(origin[0] + dx * mid, origin[2] + dz * mid);
          if (my > 0) lo = mid;
          else hi = mid;
        }
        const hitT = (lo + hi) * 0.5;
        return {
          distance: hitT,
          point: [origin[0] + dx * hitT, origin[1] + dy * hitT, origin[2] + dz * hitT],
        };
      }
      prevT = t;
      prevDiff = diff;
    }
    return null;
  }
}
