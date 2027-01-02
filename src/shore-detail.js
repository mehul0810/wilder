import { TileCache, pitch } from './virtual-texture.js';
import { instanceBounds } from './instance-visibility.js';
import { hash2D, sampleHeight } from './noise.js';
import { tarn } from './tarn.js';

export function decodeRock(data) {
  if (data.byteLength < 8) throw Error('Missing rock header');
  const [n, length] = new Uint32Array(data, 0, 2);
  if (
    !n ||
    !length ||
    length % 3 ||
    8 + n * 36 + length * 2 !== data.byteLength
  )
    throw Error('Invalid rock data');
  const indices = new Uint16Array(data, 8 + n * 36, length);
  if (indices.some((i) => i >= n)) throw Error('Invalid rock index');
  return {
    positions: new Float32Array(data, 8, n * 3),
    normals: new Float32Array(data, 8 + n * 12, n * 3),
    colors: new Float32Array(data, 8 + n * 24, n * 3),
    indices,
  };
}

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
  updateAt(x, z, limit = 4) {
    const cx = Math.floor(x / 2) + 128,
      cz = Math.floor(z / 2) + 128;
    let built = 0;
    for (let radius = 0; radius <= 4; radius++) {
      for (let j = -radius; j <= radius; j++)
        for (let i = -radius; i <= radius; i++) {
          if (
            i === 4 ||
            j === 4 ||
            Math.max(Math.abs(i), Math.abs(j)) !== radius
          )
            continue;
          const u = (cx + i) & 255,
            v = (cz + j) & 255,
            slot = (u & 7) + 8 * (v & 7);
          const key = u + 256 * v;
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
}

export function shoreline(scene, renderer, meshes) {
  const pages = (scene.virtualAtlas = new ShorePages());
  const clusters = [];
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
    if (records.length)
      clusters.push({ x, z, instances: new Float32Array(records) });
  }
  const material = {
    shore: true,
    roughnessFactor: 0.8,
    baseColorFactor: [1, 1, 1, 1],
  };
  const active = new Map();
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
        bounds: instanceBounds(mesh, instances, 0),
      });
      active.set(c, { level, id });
    }
    const nearest = visible[0]?.c;
    if (nearest) pages.updateAt(nearest.x, nearest.z);
  }
  return {
    update,
    active,
    pages,
    dispose() {
      for (const c of active.keys()) drop(c);
      for (const m of meshes) renderer.releaseMesh(m);
      scene.virtualAtlas = null;
    },
  };
}
