import { sampleHeight, sampleNormal } from './noise.js';

// The perimeter is independent of camera LOD. Adjacent tiles can arrive in
// either order without a neighbor lookup, T-junctions or vertical curtains.
const edge = 32;
const perimeter = 4 * edge;
// A 6-cell interior makes a steep mountain silhouette converge into visible
// fans at the 32-segment border. Bound the transition to about 3:1.
const interior = (n) => Math.max(n, 10);
const refine = (n) => n >= 16;

function layout(n, extra) {
  const vertices = perimeter + (n - 1) ** 2 + extra;
  // Two triangles per interior cell, two more per displaced center, and
  // one per segment on both loops of the transition strip.
  const triangles = 2 * ((n - 2) ** 2 + extra) + 4 * (edge + n - 2);
  return { vertices, triangles };
}

export function reliefBudget(segments) {
  const n = interior(segments);
  const { vertices, triangles } = layout(n, refine(n) ? (n - 2) ** 2 : 0);
  return vertices * 32 + triangles * 6;
}

// Join each pair of parallel edges by advancing whichever next segment
// has the nearer midpoint along that edge. Both loops run clockwise in XZ.
function stitch(indices, n) {
  const side = n - 1;
  const corner = [
    perimeter,
    perimeter + side - 1,
    perimeter + side * side - 1,
    perimeter + side * (side - 1),
  ];
  const stride = [1, side, -1, -side];
  let cursor = 0;
  for (let k = 0; k < 4; k++) {
    let i = 0,
      j = 0;
    while (i < edge || j < n - 2) {
      indices[cursor++] = (k * edge + i) % perimeter;
      indices[cursor++] = corner[k] + j * stride[k];
      if (j === n - 2 || (i < edge && (i + 0.5) * n <= (j + 1.5) * edge)) {
        i++;
        indices[cursor++] = (k * edge + i) % perimeter;
      } else {
        j++;
        indices[cursor++] = corner[k] + j * stride[k];
      }
    }
  }
  return cursor;
}

export function buildRelief(cx, cz, size, segments, config) {
  const n = interior(segments);
  const step = size / n;
  const row = n + 1;
  const heights = new Float32Array(row * row);
  const x0 = cx * size,
    z0 = cz * size;
  for (let z = 0; z <= n; z++) {
    for (let x = 0; x <= n; x++) {
      heights[z * row + x] = sampleHeight(
        (cx + x / n) * size,
        (cz + z / n) * size,
        config,
      );
    }
  }

  // Compare both triangulations against the true center elevation. Only
  // split a cell if even the better diagonal misses by >3% of cell width.
  const cells = (n - 2) ** 2;
  const centers = refine(n) ? new Float32Array(cells) : null;
  const split = new Uint8Array(cells);
  let extra = 0;
  for (let z = 1; z < n - 1; z++) {
    for (let x = 1; x < n - 1; x++) {
      const i = z * row + x;
      const a = heights[i],
        b = heights[i + 1],
        c = heights[i + row],
        d = heights[i + row + 1];
      const cell = (z - 1) * (n - 2) + x - 1;
      if (!centers || Math.max(a, b, c, d) < config.waterLevel - 2) {
        split[cell] = Number(Math.abs(a - d) < Math.abs(b - c));
        continue;
      }
      const h = sampleHeight(
        x0 + (x + 0.5) * step,
        z0 + (z + 0.5) * step,
        config,
      );
      const e0 = Math.abs(h - (b + c) * 0.5),
        e1 = Math.abs(h - (a + d) * 0.5);
      if (Math.min(e0, e1) > 0.03 * step) {
        split[cell] = 2;
        centers[cell] = h;
        extra++;
      } else split[cell] = Number(e1 < e0);
    }
  }

  const { vertices, triangles } = layout(n, extra);
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const indices = new Uint16Array(triangles * 3);
  let vertex = 0;
  function add(x, h, z, nx, ny, nz) {
    const i = vertex++;
    positions[i * 3] = x;
    positions[i * 3 + 1] = h;
    positions[i * 3 + 2] = z;
    const inv = 1 / Math.hypot(nx, ny, nz);
    normals[i * 3] = nx * inv;
    normals[i * 3 + 1] = ny * inv;
    normals[i * 3 + 2] = nz * inv;
    uvs[i * 2] = x * 0.08;
    uvs[i * 2 + 1] = z * 0.08;
    return i;
  }

  const borderStep = size / edge;
  // Use the same finite-difference stencil on both sides of each seam.
  // Reuse the tile grid where the two resolutions coincide.
  function edgeHeight(gx, gz) {
    const i = (gx * n) / edge,
      j = (gz * n) / edge;
    if (
      Number.isInteger(i) &&
      Number.isInteger(j) &&
      i >= 0 &&
      i <= n &&
      j >= 0 &&
      j <= n
    )
      return heights[j * row + i];
    return Math.fround(
      sampleHeight((cx + gx / edge) * size, (cz + gz / edge) * size, config),
    );
  }
  const side = new Float32Array(edge + 1);
  for (let k = 0; k < 4; k++) {
    const horizontal = k % 2 === 0;
    const fixed = k === 1 || k === 2 ? edge : 0;
    for (let t = 0; t <= edge; t++)
      side[t] = horizontal ? edgeHeight(t, fixed) : edgeHeight(fixed, t);
    for (let i = 0; i < edge; i++) {
      const t = k < 2 ? i : edge - i;
      const gx = horizontal ? t : fixed,
        gz = horizontal ? fixed : t;
      const x = (cx + gx / edge) * size,
        z = (cz + gz / edge) * size;
      if (i === 0) {
        add(x, side[t], z, ...sampleNormal(x, z, config, borderStep));
        continue;
      }
      const along = side[t - 1] - side[t + 1];
      const nx = horizontal
        ? along
        : edgeHeight(gx - 1, gz) - edgeHeight(gx + 1, gz);
      const nz = horizontal
        ? edgeHeight(gx, gz - 1) - edgeHeight(gx, gz + 1)
        : along;
      add(x, side[t], z, nx, 2 * borderStep, nz);
    }
  }
  // Reuse the grid for interior finite differences instead of resampling
  // the full height function four more times per vertex.
  for (let z = 1; z < n; z++) {
    for (let x = 1; x < n; x++) {
      const i = z * row + x;
      add(
        x0 + x * step,
        heights[i],
        z0 + z * step,
        heights[i - 1] - heights[i + 1],
        2 * step,
        heights[i - row] - heights[i + row],
      );
    }
  }

  let cursor = stitch(indices, n);
  function face(a, b, c) {
    indices[cursor++] = a;
    indices[cursor++] = b;
    indices[cursor++] = c;
  }
  for (let z = 0; z < n - 2; z++) {
    for (let x = 0; x < n - 2; x++) {
      const cell = z * (n - 2) + x;
      const a = perimeter + z * (n - 1) + x,
        b = a + 1,
        c = a + n - 1,
        d = c + 1;
      if (split[cell] === 2) {
        const wx = x0 + (x + 1.5) * step,
          wz = z0 + (z + 1.5) * step;
        // Area-weighted normal of the four faces meeting at the center.
        const h = (z + 1) * row + x + 1;
        const ad = heights[h] - heights[h + row + 1];
        const cb = heights[h + row] - heights[h + 1];
        const m = add(wx, centers[cell], wz, ad + cb, 2 * step, ad - cb);
        face(a, c, m);
        face(c, d, m);
        face(d, b, m);
        face(b, a, m);
      } else if (split[cell] === 1) {
        face(a, c, d);
        face(a, d, b);
      } else {
        face(a, c, b);
        face(b, c, d);
      }
    }
  }
  return { positions, normals, uvs, indices };
}
