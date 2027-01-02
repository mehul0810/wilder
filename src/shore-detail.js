import { TileCache, pitch } from './virtual-texture.js';
import { instanceBounds, measureInstances } from './instance-visibility.js';
import { hash2D, sampleHeight } from './noise.js';
import { tarn } from './tarn.js';

export function decodeStaticMesh(data) {
  if (data.byteLength < 8) throw Error('Missing mesh header');
  const [n, length] = new Uint32Array(data, 0, 2);
  if (
    !n ||
    !length ||
    length % 3 ||
    8 + n * 36 + length * 2 !== data.byteLength
  )
    throw Error('Invalid mesh data');
  const indices = new Uint16Array(data, 8 + n * 36, length);
  if (indices.some((i) => i >= n)) throw Error('Invalid mesh index');
  const attributes = new Float32Array(data, 8, n * 9);
  if (!attributes.every(Number.isFinite)) throw Error('Invalid mesh attribute');
  return {
    positions: new Float32Array(data, 8, n * 3),
    normals: new Float32Array(data, 8 + n * 12, n * 3),
    colors: new Float32Array(data, 8 + n * 24, n * 3),
    indices,
  };
}

export const decodeRock = decodeStaticMesh;

export async function loadRocks() {
  return Promise.all(
    ['far', 'near'].map(async (name) => {
      const response = await fetch(
        new URL('../assets/rock-' + name + '.bin', import.meta.url),
      );
      if (!response.ok) throw Error('Missing shoreline mesh');
      return decodeRock(await response.arrayBuffer());
    }),
  );
}

// 8192² virtual texels over 512 metres. An 8x8 toroidal cache stores
// 32² interiors with a one-texel apron. Tags reject stale slot aliases.
export class ShorePages extends TileCache {
  // Groups are nearest first. Resolve aliases before uploading so two
  // neighboring groups can never evict each other within the same update.
  update(groups, limit = 4) {
    let built = 0;
    this.claimed ??= new Uint8Array(64);
    this.claimed.fill(0);
    for (const group of groups)
      for (const key of group.keys) {
        const u = key & 255,
          v = key >>> 8,
          slot = (u & 7) + 8 * (v & 7);
        if (this.claimed[slot]) continue;
        this.claimed[slot] = 1;
        if (this.slots.get(slot) === key) continue;
        if (built >= limit) return;
        if (this.slots.has(slot)) this.evictions++;
        this.slots.set(slot, key);
        const pixels = new Uint8Array(pitch * pitch * 4);
        let offset = 0;
        for (let y = -1; y <= 32; y++)
          for (let x = -1; x <= 32; x++) {
            const a = (32 * u + x) & 8191,
              b = (32 * v + y) & 8191;
            const grit = hash2D(a, b, 421),
              vein = Math.sin(0.41 * a + 0.17 * b + 2 * Math.sin(0.12 * b));
            pixels[offset++] = 92 + grit * 72 + 20 * vein;
            pixels[offset++] = 145 + grit * 83;
            offset++;
            pixels[offset++] = 255;
          }
        this.table.set([slot + 1, u, v, 255], slot * 4);
        this.dirty.set(slot, { pixels });
        this.changed = true;
        this.uploads++;
        built++;
      }
  }
}

// Match shoreSample's xz + .45 * y projection, with a conservative
// radius for arbitrary instance yaw. Both meshes share these requests.
export function rockPages(records, shapes) {
  const keys = new Set();
  const lo = Math.min(...shapes.map((s) => 0.45 * s.bottom - s.radius));
  const hi = Math.max(...shapes.map((s) => 0.45 * s.top + s.radius));
  for (let j = 0; j < records.length; j += 8) {
    const x = records[j] + 0.45 * records[j + 1],
      z = records[j + 2] + 0.45 * records[j + 1],
      scale = records[j + 3];
    for (
      let y = Math.floor((z + lo * scale) / 2);
      y <= Math.floor((z + hi * scale) / 2);
      y++
    )
      for (
        let i = Math.floor((x + lo * scale) / 2);
        i <= Math.floor((x + hi * scale) / 2);
        i++
      )
        keys.add(((i + 128) & 255) + 256 * ((y + 128) & 255));
  }
  return [...keys];
}

// Two index ranges share a vertex binding. The compute pass can switch
// ranges for a whole resident group without another draw or a CPU readback.
export function packRockLevels(coarse, fine) {
  const packed = {};
  for (const key of ['positions', 'normals', 'colors']) {
    const attribute = new Float32Array(coarse[key].length + fine[key].length);
    attribute.set(coarse[key]);
    attribute.set(fine[key], coarse[key].length);
    packed[key] = attribute;
  }
  const offset = coarse.positions.length / 3;
  const Index = packed.positions.length / 3 > 65535 ? Uint32Array : Uint16Array;
  packed.coarseCount = coarse.indices.length;
  packed.indices = new Index(coarse.indices.length + fine.indices.length);
  packed.indices.set(coarse.indices);
  fine.indices.forEach(
    (v, i) => (packed.indices[packed.coarseCount + i] = v + offset),
  );
  return packed;
}

export function shoreline(scene, renderer, meshes) {
  if (renderer.name === 'webgpu')
    meshes = [meshes[0], packRockLevels(...meshes)];
  const pages = (scene.virtualAtlas = new ShorePages());
  const clusters = [],
    shapes = meshes.map(measureInstances);
  // Trace the actual waterline rather than scattering props through navigable water.
  for (let i = 0; i < 72; i++) {
    const a = (i * Math.PI) / 36,
      dx = Math.cos(a),
      dz = Math.sin(a);
    let r = 20;
    while (r < 120 && sampleHeight(dx * r, dz * r, tarn) < 0) r++;
    if (r === 120) continue;
    const x = dx * r,
      z = dz * r;
    if (x > -14 && x < 2 && z > 46) continue;
    const records = [];
    for (let j = 0; j < 6; j++) {
      const px = x + (hash2D(i, j, 11) - 0.5) * 6,
        pz = z + (hash2D(i, j, 91) - 0.5) * 6;
      const h = sampleHeight(px, pz, tarn);
      if (h < -0.8 || h > 2) continue;
      const scale = 0.36 + hash2D(i, j, 67) * 1.25;
      records.push(px, h, pz, scale, hash2D(i, j, 12) * 6.28, 0.52, 0.56, 0.58);
    }
    if (records.length) {
      const instances = new Float32Array(records);
      clusters.push({
        x,
        z,
        instances,
        keys: rockPages(instances, shapes),
        bounds: meshes.map((mesh, i) =>
          instanceBounds(mesh, instances, 0, shapes[i]),
        ),
      });
    }
  }
  const material = {
    shore: true,
    roughnessFactor: 0.8,
    baseColorFactor: [1, 1, 1, 1],
  };
  const active = new Map();
  let changesTotal = 0;
  function drop(c) {
    scene.remove(active.get(c).id);
    renderer.releaseInstances?.(c.instances);
    active.delete(c);
  }
  function update([x, , z], target) {
    const vx = target[0] - x,
      vz = target[2] - z,
      d = Math.hypot(vx, vz) || 1;
    const visible = [];
    for (const c of clusters) {
      const distance = Math.hypot(c.x - x, c.z - z);
      if (distance > 110 || ((c.x - x) * vx + (c.z - z) * vz) / d < -12)
        continue;
      visible.push({ c, distance });
    }
    visible.sort((a, b) => a.distance - b.distance);
    const desired = new Map();
    for (const { c, distance } of visible.slice(0, 24)) {
      const near =
        distance < (active.get(c)?.level === 1 ? 36 : 30) && desired.size < 6;
      desired.set(c, near ? 1 : 0);
    }
    for (const c of active.keys()) if (!desired.has(c)) drop(c);
    const budget = 4;
    // Demote first so the six near slots stay bounded even on camera cuts.
    const changes = [...desired].filter(
      ([c, level]) => active.get(c)?.level !== level,
    );
    changes.sort(
      ([a], [b]) =>
        Number(active.get(b)?.level === 1) - Number(active.get(a)?.level === 1),
    );
    for (const [c, level] of changes.slice(0, budget)) {
      if (active.has(c)) drop(c);
      const mesh = meshes[level],
        instances = c.instances;
      const id = scene.add({
        mesh,
        instances,
        material,
        staticInstances: true,
        staticBounds: true,
        bounds: c.bounds[level],
      });
      changesTotal++;
      active.set(c, { level, id });
    }
    pages.update(
      visible
        .slice(0, 6)
        .map(({ c }) => c)
        .filter((c) => active.has(c)),
    );
  }
  return {
    update,
    active,
    get changes() {
      return changesTotal;
    },
    pages,
    dispose() {
      for (const c of active.keys()) drop(c);
      for (const m of meshes) renderer.releaseMesh(m);
      scene.virtualAtlas = null;
    },
  };
}
