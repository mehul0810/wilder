import { intersectsBoxFrustum } from './frustum.js';
import { perspective, lookAt, multiplyMat4 } from './math3d.js';
import { siteGeometry } from './site-geometry.js';

// A refinement tree over each building's street-facing facade. The lot
// mesh is always drawable. A bay adds a sill, then jambs and a lintel.
export const geometryBudget = 144 * 1024;
const boxBytes = 24 * 11 * 4 + 36 * 4; // includes the WebGPU fallback UV stream
const finish = { roughnessFactor: 0.47, metallicFactor: 0.23 };
function* bays(lot) {
  const side = Math.sign(-lot.x);
  const x = lot.x + side * 5;
  for (let y = 1.22; y + 2.13 < lot.height; y += 4) {
    for (let z = lot.z - 2; z <= lot.z + 2; z += 2) {
      yield { x, y, z, side, key: lot.id + '/' + y + '/' + z };
    }
  }
}
function build(cluster) {
  const { x, y, z, side, level } = cluster;
  let entity;
  const g = siteGeometry({ add: (e) => (entity = e) });
  g.box(finish, [0.52, 0.48, 0.41], x + side * 0.12, y, z, 0.26, 0.085, 1.5);
  if (level === 2) {
    const trim = [0.14, 0.135, 0.12];
    for (const offset of [-0.67, 0.67])
      g.box(
        finish,
        trim,
        x + side * 0.038,
        y + 1.06,
        z + offset,
        0.094,
        2.1,
        0.065,
      );
    g.box(finish, trim, x + side * 0.06, y + 2.12, z, 0.14, 0.08, 1.43);
  }
  g.flush();
  return entity.mesh;
}
function combine(meshes) {
  const count = meshes.reduce((s, m) => s + m.positions.length, 0);
  const result = {
    positions: new Float32Array(count),
    normals: new Float32Array(count),
    colors: new Float32Array(count),
    indices: new Uint32Array(count / 2),
  };
  let offset = 0,
    index = 0;
  for (const m of meshes) {
    for (const name of ['positions', 'normals', 'colors'])
      result[name].set(m[name], offset);
    for (const i of m.indices) result.indices[index++] = i + offset / 3;
    offset += m.positions.length;
  }
  return result;
}

export function selectDetail(
  lots,
  { position, target, fov },
  width,
  height,
  budget = geometryBudget,
) {
  const vp = multiplyMat4(
    perspective(fov, width / height, 0.25, 210),
    lookAt(position, target),
  );
  const focal = height / (2 * Math.tan((fov * Math.PI) / 360));
  const clusters = [],
    textures = [];
  for (const lot of lots) {
    const { x, z, height: h } = lot;
    if (
      !intersectsBoxFrustum(
        [x - 5.4, 0, z - 3.6],
        [x + 5.4, h + 0.3, z + 3.6],
        vp,
      )
    )
      continue;
    const d = Math.max(
      0.5,
      Math.hypot(
        Math.max(0, Math.abs(position[0] - x) - 5),
        Math.max(0, Math.abs(position[1] - h / 2) - h / 2),
        Math.max(0, Math.abs(position[2] - z) - 3.5),
      ),
    );
    textures.push({ id: lot.id, pixels: (4 * focal) / d });
    for (const bay of bays(lot)) {
      if ((position[0] - bay.x) * bay.side <= 0) continue;
      if (
        !intersectsBoxFrustum(
          [bay.x - 0.3, bay.y - 0.06, bay.z - 0.76],
          [bay.x + 0.3, bay.y + 2.2, bay.z + 0.76],
          vp,
        )
      )
        continue;
      const distance = Math.max(
        0.25,
        Math.hypot(
          bay.x - position[0],
          bay.y + 1 - position[1],
          bay.z - position[2],
        ),
      );
      const error = (0.25 * focal) / distance;
      if (error >= 1.25) clusters.push({ ...bay, id: lot.id, error });
    }
  }
  clusters.sort((a, b) => b.error - a.error);
  const selected = new Map();
  let bytes = 0;
  for (const c of clusters) {
    if (bytes + boxBytes > budget) break;
    c.level = c.error > 4 && bytes + 4 * boxBytes <= budget ? 2 : 1;
    bytes += (c.level === 2 ? 4 : 1) * boxBytes;
    if (!selected.has(c.id)) selected.set(c.id, []);
    selected.get(c.id).push(c);
  }
  return { selected, bytes, textures };
}

export class GeometryPages {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.batches = new Map();
    this.pages = new Map();
    this.uploads = 0;
  }
  // Reuse one local-space mesh per orientation and refinement level.
  // WebGPU compacts these records independently for the main, mirror and
  // shadow views. Keep CPU selection as the residency budget authority.
  updateInstances(selected) {
    const groups = new Map();
    for (const clusters of selected.values())
      for (const c of clusters) {
        const key = c.side * c.level;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
      }
    this.pages.clear();
    this.bytes = 0;
    for (const [id, batch] of this.batches) {
      if (!groups.has(id)) this.release(id, batch);
    }
    for (const [key, clusters] of groups) {
      clusters.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const signature = clusters.map((c) => c.key).join(',');
      const previous = this.batches.get(key);
      const { side, level } = clusters[0];
      const mesh = previous?.mesh ?? build({ x: 0, y: 0, z: 0, side, level });
      for (const c of clusters) this.pages.set(c.key + '/' + level, mesh);
      // Include both input and compacted streams, arguments and radius.
      this.bytes +=
        (mesh.positions.length / 3) * 44 +
        mesh.indices.byteLength +
        clusters.length * 64 +
        36;
      if (previous?.signature === signature) continue;
      const instances = new Float32Array(clusters.length * 8);
      clusters.forEach(({ x, y, z }, i) =>
        instances.set([x, y, z, 1, 0, 1, 1, 1], 8 * i),
      );
      if (previous) this.scene.remove(previous.entity);
      const entity = this.scene.add({ mesh, material: finish, instances });
      this.batches.set(key, { entity, mesh, signature });
      this.uploads++;
    }
  }
  update({ selected, bytes }) {
    if (this.renderer.indirectFacades) return this.updateInstances(selected);
    const keep = new Set();
    for (const [id, batch] of this.batches) {
      if (!selected.has(id)) this.release(id, batch);
    }
    for (const [id, clusters] of selected) {
      const keys = clusters
        .map((c) => {
          const key = c.key + '/' + c.level;
          keep.add(key);
          if (!this.pages.has(key)) this.pages.set(key, build(c));
          return key;
        })
        .sort();
      const signature = keys.join(',');
      const previous = this.batches.get(id);
      if (previous?.signature === signature) continue;
      const mesh = combine(keys.map((k) => this.pages.get(k)));
      if (previous) this.release(id, previous);
      const entity = this.scene.add({ mesh, material: finish });
      this.batches.set(id, { entity, mesh, signature });
      this.uploads++;
    }
    for (const key of this.pages.keys())
      if (!keep.has(key)) this.pages.delete(key);
    this.bytes = bytes;
  }
  release(id, batch) {
    this.scene.remove(batch.entity);
    this.renderer.releaseMesh(batch.mesh);
    this.batches.delete(id);
  }
}
