/**
 * Chunked open-world terrain streaming with multi-LOD terrain meshes, AABB bounds,
 * optional Web Worker off-thread generation, deterministic prop instancing,
 * heightmap baking for real water depth/foam, per-frame budgets, and eviction lifecycle.
 */

import { DEFAULT_WORLD_CONFIG, sampleHeight, sampleNormal } from './noise.js';
import { scatterChunkProps } from './props.js';
import { buildRelief, reliefBudget } from './terrain-relief.js';

export const LOD_SEGMENTS = Object.freeze([32, 16, 12, 6]);

export function chooseChunkLod(distanceMeters, lodScale = 1.0) {
  const s = Math.max(0.4, lodScale);
  if (distanceMeters < 92 * s) return 0;
  if (distanceMeters < 185 * s) return 1;
  if (distanceMeters < 290 * s) return 2;
  return 3;
}

/**
 * Compute world-space AABB for a positions array.
 */
export function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i] < min[0]) min[0] = positions[i];
    if (positions[i + 1] < min[1]) min[1] = positions[i + 1];
    if (positions[i + 2] < min[2]) min[2] = positions[i + 2];
    if (positions[i] > max[0]) max[0] = positions[i];
    if (positions[i + 1] > max[1]) max[1] = positions[i + 1];
    if (positions[i + 2] > max[2]) max[2] = positions[i + 2];
  }
  return { min, max };
}

/**
 * Bake a centered RGBA8 heightfield grid (R/G = 16-bit encoded height in [-40, 120]m)
 * for exact water depth, Beer-Lambert absorption, shoreline foam, and wet rock bands.
 */
export function buildHeightmapRGBA(
  centerX,
  centerZ,
  span = 640,
  size = 192,
  config = DEFAULT_WORLD_CONFIG,
) {
  const data = new Uint8Array(size * size * 4);
  const minH = -40;
  const maxH = 120;
  const range = maxH - minH;
  const half = span * 0.5;
  for (let z = 0; z < size; z++) {
    const wz = centerZ - half + (z / (size - 1)) * span;
    for (let x = 0; x < size; x++) {
      const wx = centerX - half + (x / (size - 1)) * span;
      const h = sampleHeight(wx, wz, config);
      const norm = Math.max(0, Math.min(1, (h - minH) / range));
      const v16 = Math.round(norm * 65535);
      const idx = (z * size + x) * 4;
      data[idx] = (v16 >> 8) & 255;
      data[idx + 1] = v16 & 255;
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }
  return { data, size, centerX, centerZ, span, minH, maxH };
}

/**
 * Glass Tarn shares a fixed perimeter across tiers. Generic meshes use
 * downward skirts around all four borders to conceal LOD mismatches.
 */
export function buildChunkMesh(
  cx,
  cz,
  chunkSize,
  segments,
  config = DEFAULT_WORLD_CONFIG,
) {
  if (config.landform === 'tarn' && LOD_SEGMENTS.includes(segments)) {
    const mesh = buildRelief(cx, cz, chunkSize, segments, config);
    return { ...mesh, bounds: computeBounds(mesh.positions) };
  }
  const x0 = cx * chunkSize;
  const z0 = cz * chunkSize;
  const step = chunkSize / segments;
  const row = segments + 1;
  const surfaceVerts = row * row;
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

  addSkirt((i) => i, true);
  addSkirt((i) => segments * row + i, false);
  addSkirt((i) => i * row, false);
  addSkirt((i) => i * row + segments, true);

  return { positions, normals, uvs, indices, bounds: computeBounds(positions) };
}

// Reserve the worst case including every optional displaced vertex.
// Generic meshes use 8 floats per vertex and 3 uint32s per triangle.
// At maximum density a tile has <= 8² tree pairs and 15² grass instances.
export function tileBudget(lod, props, config = DEFAULT_WORLD_CONFIG) {
  const n = LOD_SEGMENTS[lod];
  if (config.landform === 'tarn') return reliefBudget(n) + (props ? 12288 : 0);
  return (
    32 * ((n + 1) ** 2 + 4 * (n + 1)) +
    24 * (n * n + 4 * n) +
    (props ? 12288 : 0)
  );
}

export class WorldStreamer {
  constructor({
    chunkSize = 64,
    config = DEFAULT_WORLD_CONFIG,
    maxBuildsPerFrame = 4,
    maxResidentBytes = 6 * 1024 * 1024,
    onEvictChunk = null,
    useWorker = false,
  } = {}) {
    this.chunkSize = chunkSize;
    this.config = { ...DEFAULT_WORLD_CONFIG, ...config };
    if (
      !Number.isSafeInteger(maxResidentBytes) ||
      maxResidentBytes < tileBudget(0, true, this.config)
    )
      throw new RangeError('Budget must fit a near terrain tile with props');
    this.maxResidentBytes = maxResidentBytes;
    this.inFlight = new Set();
    this.maxBuildsPerFrame = maxBuildsPerFrame;
    this.onEvictChunk = onEvictChunk;
    this.chunks = new Map();
    this.pending = new Map(); // key -> job meta
    this.evictedCount = 0;
    this.staleResults = 0;
    this.lastBuildMs = 0;
    this.jobSeq = 0;
    this.worker = null;
    this.generation = 0;

    if (useWorker && typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(
          new URL('./world-worker.js', import.meta.url),
          { type: 'module' },
        );
        this.worker.onmessage = (e) => this.handleWorkerResult(e.data);
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
          this.pending.clear();
          this.inFlight.clear();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  key(cx, cz) {
    return `${cx},${cz}`;
  }

  setConfig(nextConfig) {
    const updated = { ...this.config, ...nextConfig };
    if (this.maxResidentBytes < tileBudget(0, true, updated))
      throw new RangeError('Budget must fit a near terrain tile with props');
    this.config = updated;
    this.clear();
  }

  clear() {
    this.generation++;
    this.pending.clear();
    for (const chunk of this.chunks.values()) {
      this.onEvictChunk?.(chunk);
    }
    this.chunks.clear();
  }

  handleWorkerResult(msg) {
    this.inFlight.delete(msg.id);
    const key = this.key(msg.cx, msg.cz);
    const job = this.pending.get(key);
    if (!job || job.id !== msg.id || job.generation !== this.generation) {
      this.staleResults++;
      return;
    }
    this.pending.delete(key);

    const existing = this.chunks.get(key);
    const mesh = msg.mesh
      ? { ...msg.mesh, bounds: computeBounds(msg.mesh.positions) }
      : existing?.mesh;
    if (!mesh) return;
    const props = job.wantsProps
      ? (msg.props ?? existing?.props ?? null)
      : null;

    if (existing && existing.mesh !== mesh) {
      this.onEvictChunk?.(existing);
    }
    this.chunks.set(key, {
      key,
      cx: msg.cx,
      cz: msg.cz,
      lod: msg.lod,
      distance: job.dist,
      prefetched: job.prefetch,
      mesh,
      bounds: mesh.bounds,
      props,
      densityKey: job.wantsProps ? job.densityKey : -1,
      triangles: mesh.indices.length / 3,
      version: (existing?.version ?? 0) + 1,
    });
  }

  /**
   * Update resident chunks around world camera position (x, z).
   * Dispatches off-thread jobs when Web Worker is enabled (except `immediate` warm start).
   */
  update(
    camX,
    camZ,
    {
      viewRadius = 4,
      lodScale = 1.0,
      propDensity = 0.85,
      propDistance = 195,
      immediate = false,
      velocity = [0, 0],
    } = {},
  ) {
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
        if (dist > (viewRadius + 0.65) * this.chunkSize) continue;
        const previous = this.chunks.get(this.key(cx, cz))?.lod;
        let lod = chooseChunkLod(dist, lodScale);
        // Avoid exchanging the same mesh repeatedly at a ring boundary.
        if (previous !== undefined && previous !== lod) {
          const margin = this.chunkSize * 0.08;
          lod = chooseChunkLod(
            dist + (previous < lod ? -margin : margin),
            lodScale,
          );
        }
        needed.push({ cx, cz, key: this.key(cx, cz), dist, lod });
      }
    }

    const centerKey = this.key(centerX, centerZ);
    needed.sort(
      (a, b) =>
        a.dist - b.dist ||
        Number(b.key === centerKey) - Number(a.key === centerKey),
    );

    // Predict up to two seconds of travel, capped at one tile. Only idle
    // worker capacity can be spent on speculative meshes. Never build props.
    const speed = Math.hypot(...velocity);
    if (this.worker && !immediate && Number.isFinite(speed) && speed >= 1) {
      const lead = Math.min(2, this.chunkSize / speed);
      const reach = viewRadius + 1;
      const ahead = [];
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const cx = centerX + dx,
            cz = centerZ + dz;
          const x = (cx + 0.5) * this.chunkSize - camX;
          const z = (cz + 0.5) * this.chunkSize - camZ;
          const dist = Math.hypot(x, z);
          const radius = (viewRadius + 0.65) * this.chunkSize;
          if (
            Math.abs(dx) <= viewRadius &&
            Math.abs(dz) <= viewRadius &&
            dist <= radius
          )
            continue;
          const future = Math.hypot(
            x - velocity[0] * lead,
            z - velocity[1] * lead,
          );
          if (future > radius || future >= dist) continue;
          const key = this.key(cx, cz);
          const existing = this.chunks.get(key);
          if (existing && !existing.prefetched) continue;
          ahead.push({
            cx,
            cz,
            key,
            dist,
            future,
            lod: chooseChunkLod(dist, lodScale),
            prefetch: true,
          });
        }
      }
      ahead.sort((a, b) => a.future - b.future);
      needed.push(...ahead.slice(0, 3));
    }

    const budget = immediate ? Infinity : this.maxBuildsPerFrame;
    let built = 0;
    const activeKeys = new Set();
    const densityKey = Math.round(propDensity * 10);
    let reserved = 0;
    // Reserve the nearest tiles first. Keep an old LOD visible until its replacement arrives.
    for (const item of needed) {
      const existing = this.chunks.get(item.key);
      item.wantsProps =
        !item.prefetch && item.dist <= propDistance + this.chunkSize * 1.4;
      const bytes = Math.max(
        tileBudget(item.lod, item.wantsProps, this.config),
        existing ? tileBudget(existing.lod, !!existing.props, this.config) : 0,
      );
      if (reserved + bytes > this.maxResidentBytes) break;
      reserved += bytes;
      activeKeys.add(item.key);
    }
    for (const key of this.pending.keys()) {
      if (immediate || !activeKeys.has(key)) this.pending.delete(key);
    }
    // Only keep the outer hysteresis ring when it fits alongside all scheduled work.
    const evictDist = (viewRadius + 1.25) * this.chunkSize;
    for (const [key, chunk] of this.chunks) {
      if (activeKeys.has(key)) continue;
      const dist = Math.hypot(
        (chunk.cx + 0.5) * this.chunkSize - camX,
        (chunk.cz + 0.5) * this.chunkSize - camZ,
      );
      const bytes = tileBudget(chunk.lod, !!chunk.props, this.config);
      if (dist <= evictDist && reserved + bytes <= this.maxResidentBytes) {
        reserved += bytes;
        continue;
      }
      this.onEvictChunk?.(chunk);
      this.chunks.delete(key);
      this.evictedCount++;
    }

    for (const item of needed) {
      if (!activeKeys.has(item.key)) break;
      const existing = this.chunks.get(item.key);
      const wantsProps = item.wantsProps;
      const pending = this.pending.get(item.key);
      // If props become necessary during a mesh-only fetch, display the
      // incoming mesh first and request just its props on the next update.
      if (pending?.prefetch && !item.prefetch && pending.lod === item.lod) {
        pending.prefetch = false;
        pending.dist = item.dist;
        pending.meshOnly = true;
      }
      if (
        pending &&
        (pending.lod !== item.lod ||
          (!pending.meshOnly && pending.wantsProps !== wantsProps) ||
          (pending.wantsProps && pending.densityKey !== densityKey))
      )
        this.pending.delete(item.key);
      if (pending) pending.prefetch = !!item.prefetch;
      if (existing) {
        existing.prefetched = !!item.prefetch;
        existing.distance = item.dist;
        if (!wantsProps && existing.props) {
          existing.props = null;
          existing.densityKey = -1;
          existing.version++;
        }
        if (
          existing.lod === item.lod &&
          (!wantsProps || existing.densityKey === densityKey)
        )
          continue;
      }
      if (built >= budget) continue;
      if (this.worker && !immediate) {
        if (
          this.pending.has(item.key) ||
          this.inFlight.size >= (item.prefetch ? 6 : 8)
        )
          continue;
        const id = ++this.jobSeq;
        this.inFlight.add(id);
        this.pending.set(item.key, {
          lod: item.lod,
          id,
          generation: this.generation,
          dist: item.dist,
          prefetch: !!item.prefetch,
          wantsProps,
          densityKey,
        });
        this.worker.postMessage({
          id,
          cx: item.cx,
          cz: item.cz,
          chunkSize: this.chunkSize,
          lod: item.lod,
          config: this.config,
          needMesh: !existing || existing.lod !== item.lod,
          wantsProps:
            wantsProps &&
            (!existing ||
              existing.densityKey !== densityKey ||
              !existing.props),
          density: propDensity,
        });
        built++;
        continue;
      }

      const mesh =
        existing && existing.lod === item.lod
          ? existing.mesh
          : buildChunkMesh(
              item.cx,
              item.cz,
              this.chunkSize,
              LOD_SEGMENTS[item.lod],
              this.config,
            );

      const props = wantsProps
        ? existing && existing.densityKey === densityKey && existing.props
          ? existing.props
          : scatterChunkProps(item.cx, item.cz, this.chunkSize, this.config, {
              density: propDensity,
            })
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
        bounds: mesh.bounds,
        props,
        densityKey: wantsProps ? densityKey : -1,
        triangles: mesh.indices.length / 3,
        version: (existing?.version ?? 0) + 1,
      });
      built++;
    }

    this.lastBuildMs =
      (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return built;
  }

  stats() {
    const lodCounts = [0, 0, 0, 0];
    let triangles = 0;
    let instances = 0;
    let bytes = 0;
    let prefetched = 0;
    for (const c of this.chunks.values()) {
      if (c.prefetched) prefetched++;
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
      residentBytes: bytes,
      budgetMB: this.maxResidentBytes / 1048576,
      estimatedMB: Number((bytes / (1024 * 1024)).toFixed(2)),
      lastBuildMs: Number(this.lastBuildMs.toFixed(2)),
      workerActive: !!this.worker,
      pendingJobs: this.pending.size,
      prefetched,
      staleResults: this.staleResults,
    };
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.inFlight.clear();
    this.clear();
  }
}
