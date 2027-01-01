import { localBounds } from './frustum.js';
// Batch architectural details in world space, one mesh per material.
// Faces of a rounded box share analytic normals at the bevel joins.
export function finishMesh(scene) {
  const groups = new Map();
  function surface(
    mat,
    color,
    center,
    uCount,
    vCount,
    sample,
    tilt = 0,
    startPole = false,
    endPole = false,
  ) {
    if (!groups.has(mat))
      groups.set(mat, { positions: [], normals: [], colors: [], indices: [] });
    const { positions, normals, colors, indices } = groups.get(mat);
    const start = positions.length / 3;
    const c = Math.cos(tilt),
      s = Math.sin(tilt);
    for (let v = 0; v <= vCount; v++)
      for (let u = 0; u <= uCount; u++) {
        const [[x, y, z], [nx, ny, nz], shade = 1] = sample(u, v);
        positions.push(
          center[0] + x,
          center[1] + c * y - s * z,
          center[2] + s * y + c * z,
        );
        normals.push(nx, c * ny - s * nz, s * ny + c * nz);
        colors.push(...color.map((k) => k * shade));
        if (u === uCount || v === vCount) continue;
        const a = start + u + v * (uCount + 1),
          b = a + uCount + 1;
        if (!startPole) indices.push(a, a + 1, b);
        if (!endPole) indices.push(b, a + 1, b + 1);
      }
  }
  function cushion(mat, color, center, size, radius, tilt = 0) {
    if (
      !Number.isFinite(radius) ||
      radius <= 0 ||
      size.some((x) => x <= 2 * radius)
    )
      throw RangeError('Invalid bevel');
    const h = size.map((d) => d / 2),
      core = h.map((d) => d - radius);
    const edge = (axis, i) =>
      [
        -h[axis],
        -core[axis] - radius * 0.45,
        -core[axis],
        core[axis],
        core[axis] + radius * 0.45,
        h[axis],
      ][i];
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const a = (axis + 1) % 3,
          b = (axis + 2) % 3;
        surface(
          mat,
          color,
          center,
          5,
          5,
          (u, v) => {
            const p = [0, 0, 0];
            p[axis] = h[axis] * sign;
            p[a] = edge(a, u) * sign;
            p[b] = edge(b, v);
            const q = p.map((d, i) => Math.min(core[i], Math.max(-core[i], d)));
            const diff = p.map((d, i) => d - q[i]),
              length = Math.hypot(...diff);
            const n = diff.map((d) => d / length);
            return [q.map((d, i) => d + radius * n[i]), n];
          },
          tilt,
        );
      }
  }
  // Profile points are [radius, height], ordered bottom to top.
  function turn(mat, color, center, profile, segments = 28) {
    for (let j = 1; j < profile.length; j++) {
      const [r, y] = profile[j - 1],
        [end, top] = profile[j];
      const dr = end - r,
        dy = top - y,
        l = Math.hypot(dr, dy);
      if (!l) continue;
      surface(
        mat,
        color,
        center,
        segments,
        1,
        (u, v) => {
          const t = (-u * 2 * Math.PI) / segments,
            c = Math.cos(t),
            s = Math.sin(t);
          return [
            [(r + dr * v) * c, y + v * dy, (r + dr * v) * s],
            [(dy * c) / l, -dr / l, (dy * s) / l],
          ];
        },
        0,
        r === 0,
        end === 0,
      );
    }
  }
  function flush() {
    for (const [material, data] of groups) {
      const mesh = {};
      for (const [k, v] of Object.entries(data))
        mesh[k] = k === 'indices' ? new Uint32Array(v) : new Float32Array(v);
      scene.add({
        material,
        mesh,
        bounds: localBounds(mesh.positions),
        staticBounds: true,
      });
    }
    groups.clear();
  }
  return { cushion, turn, surface, flush };
}
