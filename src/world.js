/**
 * Chunked open-world terrain streaming with multi-LOD skirted meshes,
 * deterministic prop instancing, per-frame build budgets, and eviction lifecycle.
 */

import { DEFAULT_WORLD_CONFIG, sampleHeight, sampleNormal } from './noise.js';
import { scatterChunkProps } from './props.js';

export const LOD_SEGMENTS = Object.freeze([32, 16, 12, 6]);

export function chooseChunkLod(distanceMeters, lodScale = 1.0) {
  const s = Math.max(0.4, lodScale);
  if (distanceMeters < 92 * s) return 0;
  if (distanceMeters < 185 * s) return 1;
  if (distanceMeters < 290 * s) return 2;
  return 3;
}

/**
 * Build a skirted terrain chunk mesh in world space (positions, normals, uvs, indices).
 * Downward skirts around all four borders eliminate cracks between neighboring LOD tiers.
 */
export function buildChunkMesh(cx, cz, chunkSize, segments, config = DEFAULT_WORLD_CONFIG) {
  const x0 = cx * chunkSize;
  const z0 = cz * chunkSize;
  const step = chunkSize / segments;
  const row = segments + 1;
  const surfaceVerts = row * row;
  // 4 border skirts, each having `row` vertices dropped downward.
  const skirtVerts = row * 4;
  const totalVerts = surfaceVerts + skirtVerts;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  for (let gz = 0; gz <= segments; gz++) {
    for (let gx = 0; gx <= segments; gx++) {
      const idx = gz * row + gx;
      const wx = x0 + gx * step;
      const wz = z0 + gz * step;
      const wy = sampleHeight(wx, wz, config);
      const n = sampleNormal(wx, wz, config, Math.max(0.55, step * 0.45));
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = wy;
      positions[idx * 3 + 2] = wz;
      normals[idx * 3] = n[0];
      normals[idx * 3 + 1] = n[1];
      normals[idx * 3 + 2] = n[2];
      uvs[idx * 2] = wx * 0.08;
      uvs[idx * 2 + 1] = wz * 0.08;
    }
  }

  const skirtDrop = Math.max(2.5, chunkSize * 0.08);
  const surfaceTris = segments * segments * 2;
  const skirtTris = segments * 4 * 2;
  const indices = new Uint32Array((surfaceTris + skirtTris) * 3);
  let ptr = 0;

  for (let gz = 0; gz < segments; gz++) {
    for (let gx = 0; gx < segments; gx++) {
      const a = gz * row + gx;
      const b = a + row;
      // CCW upward-facing winding in right-handed Y-up coordinates
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = a + 1;
      indices[ptr++] = a + 1;
      indices[ptr++] = b;
      indices[ptr++] = b + 1;
    }
  }

  let sCursor = surfaceVerts;
  const addSkirt = (getEdgeIndex, flip) => {
    const start = sCursor;
    for (let i = 0; i <= segments; i++) {
      const src = getEdgeIndex(i);
      const dst = sCursor++;
      positions[dst * 3] = positions[src * 3];
      positions[dst * 3 + 1] = positions[src * 3 + 1] - skirtDrop;
      positions[dst * 3 + 2] = positions[src * 3 + 2];
      normals[dst * 3] = normals[src * 3];
      normals[dst * 3 + 1] = normals[src * 3 + 1];
      normals[dst * 3 + 2] = normals[src * 3 + 2];
      uvs[dst * 2] = uvs[src * 2];
      uvs[dst * 2 + 1] = uvs[src * 2 + 1];
    }
    for (let i = 0; i < segments; i++) {
      const topA = getEdgeIndex(i);
      const topB = getEdgeIndex(i + 1);
      const botA = start + i;
      const botB = start + i + 1;
      if (flip) {
        indices[ptr++] = topA;
        indices[ptr++] = topB;
        indices[ptr++] = botA;
        indices[ptr++] = topB;
        indices[ptr++] = botB;
        indices[ptr++] = botA;
      } else {
        indices[ptr++] = topA;
        indices[ptr++] = botA;
        indices[ptr++] = topB;
        indices[ptr++] = topB;
        indices[ptr++] = botA;
        indices[ptr++] = botB;
      }
    }
  };

  addSkirt((i) => i, true); // North edge (z = z0)
  addSkirt((i) => segments * row + i, false); // South edge (z = z0 + size)
  addSkirt((i) => i * row, false); // West edge (x = x0)
  addSkirt((i) => i * row + segments, true); // East edge (x = x0 + size)

  return { positions, normals, uvs, indices };
}

export class WorldStreamer {
  constructor({
    chunkSize = 64,
    config = DEFAULT_WORLD_CONFIG,
    maxBuildsPerFrame = 4,
    onEvictChunk = null,
  } = {}) {
    this.chunkSize = chunkSize;
    this.config = { ...DEFAULT_WORLD_CONFIG, ...config };
    this.maxBuildsPerFrame = maxBuildsPerFrame;
    this.onEvictChunk = onEvictChunk;
    this.chunks = new Map();
    this.evictedCount = 0;
    this.lastBuildMs = 0;
  }

  key(cx, cz) {
    return `${cx},${cz}`;
  }

  setConfig(nextConfig) {
    this.config = { ...this.config, ...nextConfig };
    this.clear();
  }

  clear() {
    for (const chunk of this.chunks.values()) {
      this.onEvictChunk?.(chunk);
    }
    this.chunks.clear();
  }

  /**
   * Update resident chunks around world camera position (x, z).
   * Respects `maxBuildsPerFrame` after initial warm start so streaming stays hitch-free.
   */
  update(camX, camZ, { viewRadius = 4, lodScale = 1.0, propDensity = 0.85, propDistance = 150, immediate = false } = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const centerX = Math.floor(camX / this.chunkSize);
    const centerZ = Math.floor(camZ / this.chunkSize);
    const needed = [];

    for (let dz = -viewRadius; dz <= viewRadius; dz++) {
      for (let dx = -viewRadius; dx <= viewRadius; dx++) {
        const cx = centerX + dx;
        const cz = centerZ + dz;
        const chunkCenterX = (cx + 0.5) * this.chunkSize;
        const chunkCenterZ = (cz + 0.5) * this.chunkSize;
        const dist = Math.hypot(chunkCenterX - camX, chunkCenterZ - camZ);
        if (dist > (viewRadius + 0.6) * this.chunkSize) continue;
        const lod = chooseChunkLod(dist, lodScale);
        needed.push({ cx, cz, key: this.key(cx, cz), dist, lod });
      }
    }

    // Prioritize closest chunks first so foreground detail always streams in immediately.
    needed.sort((a, b) => a.dist - b.dist);

    const budget = immediate ? Infinity : this.maxBuildsPerFrame;
    let built = 0;
    const activeKeys = new Set();

    for (const item of needed) {
      activeKeys.add(item.key);
      const existing = this.chunks.get(item.key);
      const wantsProps = item.dist <= propDistance + this.chunkSize * 0.6;
      const densityKey = Math.round(propDensity * 10);

      if (existing && existing.lod === item.lod && (!wantsProps || existing.densityKey === densityKey)) {
        existing.distance = item.dist;
        continue;
      }

      if (built >= budget) {
        if (existing) existing.distance = item.dist;
        continue;
      }

      const mesh =
        existing && existing.lod === item.lod
          ? existing.mesh
          : buildChunkMesh(item.cx, item.cz, this.chunkSize, LOD_SEGMENTS[item.lod], this.config);

      const props = wantsProps
        ? existing && existing.densityKey === densityKey && existing.props
          ? existing.props
          : scatterChunkProps(item.cx, item.cz, this.chunkSize, this.config, { density: propDensity })
        : null;

      if (existing && existing.mesh !== mesh) {
        this.onEvictChunk?.(existing);
      }

      this.chunks.set(item.key, {
        key: item.key,
        cx: item.cx,
        cz: item.cz,
        lod: item.lod,
        distance: item.dist,
        mesh,
        props,
        densityKey: wantsProps ? densityKey : -1,
        triangles: mesh.indices.length / 3,
      });
      built++;
    }

    // Hysteresis ring prevents thrashing when walking back and forth across a chunk border.
    const evictDist = (viewRadius + 1.25) * this.chunkSize;
    for (const [key, chunk] of this.chunks) {
      if (activeKeys.has(key)) continue;
      const chunkCenterX = (chunk.cx + 0.5) * this.chunkSize;
      const chunkCenterZ = (chunk.cz + 0.5) * this.chunkSize;
      if (Math.hypot(chunkCenterX - camX, chunkCenterZ - camZ) > evictDist) {
        this.onEvictChunk?.(chunk);
        this.chunks.delete(key);
        this.evictedCount++;
      }
    }

    this.lastBuildMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return built;
  }

  stats() {
    const lodCounts = [0, 0, 0, 0];
    let triangles = 0;
    let instances = 0;
    let bytes = 0;
    for (const c of this.chunks.values()) {
      lodCounts[c.lod]++;
      triangles += c.triangles;
      bytes +=
        c.mesh.positions.byteLength +
        c.mesh.normals.byteLength +
        c.mesh.uvs.byteLength +
        c.mesh.indices.byteLength;
      if (c.props) {
        for (const arr of Object.values(c.props)) {
          instances += arr.length / 8;
          bytes += arr.byteLength;
        }
      }
    }
    return {
      chunksLoaded: this.chunks.size,
      lodCounts,
      triangles,
      instances,
      evicted: this.evictedCount,
      estimatedMB: Number((bytes / (1024 * 1024)).toFixed(2)),
      lastBuildMs: Number(this.lastBuildMs.toFixed(2)),
    };
  }
}
