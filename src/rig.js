import { updateBounds } from './frustum.js';
import { multiplyMat4, nodeMatrix } from './math3d.js';

// Parent-first joints with optional inverse bind transforms. Blend local
// translations and shortest-arc unit quaternions before hierarchy evaluation.
export function jointPalette(joints, a, b = a, weight = 0) {
  const world = [];
  return joints.map(({ parent = -1, inverseBind }, i) => {
    if (parent >= i || parent < -1) throw new Error('Invalid skeleton order');
    const p = a[i],
      q = b[i];
    const sign =
      p.rotation.reduce((s, v, k) => s + v * q.rotation[k], 0) < 0 ? -1 : 1;
    const r = p.rotation.map(
      (v, k) => v * (1 - weight) + sign * q.rotation[k] * weight,
    );
    const m = nodeMatrix({
      rotation: r.map((v) => v / Math.hypot(...r)),
      translation: p.translation.map(
        (v, k) => v + (q.translation[k] - v) * weight,
      ),
    });
    world[i] = parent < 0 ? m : multiplyMat4(world[parent], m);
    return inverseBind ? multiplyMat4(world[i], inverseBind) : world[i];
  });
}
export function skin(mesh, bind, indices, weights, palette, normalPalette) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < bind.positions.length / 3; i++) {
    const j = i * 3;
    let x = 0,
      y = 0,
      z = 0,
      nx = 0,
      ny = 0,
      nz = 0;
    const p = bind.positions,
      n = bind.normals;
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const w = weights[k];
      if (!w) continue;
      const m = palette[indices[k]];
      x += w * (p[j] * m[0] + p[j + 1] * m[4] + p[j + 2] * m[8] + m[12]);
      y += w * (p[j] * m[1] + p[j + 1] * m[5] + p[j + 2] * m[9] + m[13]);
      z += w * (p[j] * m[2] + p[j + 1] * m[6] + p[j + 2] * m[10] + m[14]);
      const r = normalPalette?.[indices[k]] ?? m;
      const stride = normalPalette ? 3 : 4;
      for (let axis = 0; axis < 3; axis++) {
        const f = w * n[j + axis],
          base = axis * stride;
        nx += f * r[base];
        ny += f * r[base + 1];
        nz += f * r[base + 2];
      }
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    mesh.positions[j] = x;
    mesh.positions[j + 1] = y;
    mesh.positions[j + 2] = z;
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], mesh.positions[j + a]);
      max[a] = Math.max(max[a], mesh.positions[j + a]);
    }
    mesh.normals[j] = nx / l;
    mesh.normals[j + 1] = ny / l;
    mesh.normals[j + 2] = nz / l;
  }
  updateBounds(mesh.positions, min, max);
  mesh.skinned = true;
  mesh.revision = (mesh.revision ?? 0) + 1;
}
