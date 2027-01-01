/**
 * Procedural 3D world prop archetypes (vertex positions, normals, UVs, vertex colors)
 * and deterministic per-chunk biome scatter into GPU-ready instance Float32Arrays.
 *
 * Instance layout (8 floats per instance):
 * [posX, posY, posZ, scale, rotY, tintR, tintG, tintB]
 */

import { hash2D, sampleHeight, sampleMoisture, sampleNormal } from './noise.js';

function finalizeGeometry(positions, normals, uvs, colors, indices) {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    colors: new Float32Array(colors),
    indices: new Uint16Array(indices),
  };
}

function pushVertex(out, p, n, uv, c) {
  const idx = out.positions.length / 3;
  out.positions.push(p[0], p[1], p[2]);
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  out.normals.push(n[0] / l, n[1] / l, n[2] / l);
  out.uvs.push(uv[0], uv[1]);
  out.colors.push(c[0], c[1], c[2]);
  return idx;
}

function addCylinder(out, rBot, rTop, y0, y1, segs, colBot, colTop) {
  const base = out.positions.length / 3;
  const slope = (rBot - rTop) / Math.max(0.001, y1 - y0);
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const a = u * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pushVertex(out, [ca * rBot, y0, sa * rBot], [ca, slope, sa], [u, 0], colBot);
    pushVertex(out, [ca * rTop, y1, sa * rTop], [ca, slope, sa], [u, 1], colTop);
  }
  for (let i = 0; i < segs; i++) {
    const a = base + i * 2;
    out.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
}

function addConeTier(out, radius, yBase, height, segs, droop, colRim, colTip, seed = 1) {
  const tipIdx = pushVertex(out, [0, yBase + height, 0], [0, 1, 0], [0.5, 1], colTip);
  const ring = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const a = u * Math.PI * 2;
    const jitter = 0.84 + 0.3 * hash2D(i, Math.round(yBase * 10), seed);
    const r = radius * jitter;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const py = yBase - droop * (jitter - 0.84);
    ring.push(
      pushVertex(out, [ca * r, py, sa * r], [ca * 0.85, 0.48, sa * 0.85], [u, 0], colRim),
    );
  }
  // Underside center for shadowed silhouette when viewed from below
  const underIdx = pushVertex(out, [0, yBase + height * 0.08, 0], [0, -1, 0], [0.5, 0.5], [
    colRim[0] * 0.42,
    colRim[1] * 0.46,
    colRim[2] * 0.42,
  ]);
  for (let i = 0; i < segs; i++) {
    out.indices.push(ring[i], tipIdx, ring[i + 1]);
    out.indices.push(ring[i + 1], underIdx, ring[i]);
  }
}

function addDeformedBlob(out, cx, cy, cz, rx, ry, rz, rings, segs, colLow, colHigh, seed, craggy = 0.16) {
  const base = out.positions.length / 3;
  for (let y = 0; y <= rings; y++) {
    const v = y / rings;
    const phi = v * Math.PI;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    for (let x = 0; x <= segs; x++) {
      const u = x / segs;
      const theta = u * Math.PI * 2;
      const nx = sp * Math.cos(theta);
      const ny = cp;
      const nz = sp * Math.sin(theta);
      const wob =
        1 +
        craggy *
          (Math.sin(nx * 3.1 + seed) * Math.cos(ny * 2.7 - seed * 0.4) * Math.sin(nz * 3.4 + 0.8));
      const p = [cx + nx * rx * wob, cy + ny * ry * wob, cz + nz * rz * wob];
      const t = Math.max(0, Math.min(1, ny * 0.55 + 0.5));
      const c = [
        colLow[0] + (colHigh[0] - colLow[0]) * t,
        colLow[1] + (colHigh[1] - colLow[1]) * t,
        colLow[2] + (colHigh[2] - colLow[2]) * t,
      ];
      pushVertex(out, p, [nx / Math.max(0.2, rx), ny / Math.max(0.2, ry), nz / Math.max(0.2, rz)], [u, v], c);
    }
  }
  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < segs; x++) {
      const a = base + y * (segs + 1) + x;
      const b = a + segs + 1;
      out.indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

export function createPineMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  // Tapered bark trunk (warm dark brown with root AO)
  addCylinder(out, 0.34, 0.14, -0.35, 3.6, 7, [0.16, 0.11, 0.08], [0.24, 0.16, 0.1]);
  // 5 layered alpine spruce whorls with deeper interior shadow & sunlit tips
  addConeTier(out, 2.35, 1.55, 2.55, 9, 0.55, [0.07, 0.16, 0.08], [0.14, 0.28, 0.12], 11);
  addConeTier(out, 1.98, 2.95, 2.45, 9, 0.48, [0.08, 0.18, 0.09], [0.16, 0.31, 0.13], 23);
  addConeTier(out, 1.58, 4.35, 2.25, 8, 0.42, [0.09, 0.2, 0.09], [0.19, 0.35, 0.14], 37);
  addConeTier(out, 1.15, 5.65, 2.05, 8, 0.34, [0.11, 0.23, 0.1], [0.22, 0.38, 0.16], 53);
  addConeTier(out, 0.68, 6.85, 1.8, 7, 0.22, [0.13, 0.26, 0.11], [0.26, 0.43, 0.18], 71);
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createOakMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  addCylinder(out, 0.42, 0.2, -0.35, 2.7, 8, [0.17, 0.12, 0.08], [0.27, 0.19, 0.12]);
  // Layered billowing crown lobes
  const darkLeaf = [0.11, 0.22, 0.07];
  const litLeaf = [0.28, 0.44, 0.12];
  addDeformedBlob(out, 0, 4.1, 0, 2.25, 1.75, 2.15, 7, 10, darkLeaf, litLeaf, 1.3, 0.2);
  addDeformedBlob(out, -1.2, 3.6, 0.6, 1.35, 1.15, 1.3, 5, 8, darkLeaf, litLeaf, 3.1, 0.22);
  addDeformedBlob(out, 1.25, 3.7, -0.5, 1.4, 1.18, 1.35, 5, 8, darkLeaf, litLeaf, 5.4, 0.22);
  addDeformedBlob(out, 0.35, 5.05, 0.35, 1.35, 1.15, 1.25, 5, 8, darkLeaf, litLeaf, 7.2, 0.2);
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createRockMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  addDeformedBlob(
    out,
    0,
    0.35,
    0,
    1.18,
    0.72,
    1.02,
    6,
    9,
    [0.19, 0.2, 0.21],
    [0.42, 0.41, 0.38],
    2.7,
    0.26,
  );
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createGrassMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  const bladeCount = 5;
  for (let i = 0; i < bladeCount; i++) {
    const a = (i / bladeCount) * Math.PI * 2 + 0.25;
    const ox = Math.cos(a) * 0.18;
    const oz = Math.sin(a) * 0.18;
    const tx = -Math.sin(a) * 0.085;
    const tz = Math.cos(a) * 0.085;
    const leanX = Math.cos(a) * 0.28;
    const leanZ = Math.sin(a) * 0.28;
    const h = 0.65 + (i % 3) * 0.18;
    const baseCol = [0.11, 0.2, 0.06];
    const midCol = [0.22, 0.38, 0.09];
    const tipCol = [0.39, 0.51, 0.15];
    const nx = Math.cos(a) * 0.4;
    const nz = Math.sin(a) * 0.4;
    const i0 = pushVertex(out, [ox - tx, -0.05, oz - tz], [nx, 0.9, nz], [0, 0], baseCol);
    const i1 = pushVertex(out, [ox + tx, -0.05, oz + tz], [nx, 0.9, nz], [1, 0], baseCol);
    const i2 = pushVertex(
      out,
      [ox - tx * 0.55 + leanX * 0.4, h * 0.55, oz - tz * 0.55 + leanZ * 0.4],
      [nx, 0.9, nz],
      [0, 0.55],
      midCol,
    );
    const i3 = pushVertex(
      out,
      [ox + tx * 0.55 + leanX * 0.4, h * 0.55, oz + tz * 0.55 + leanZ * 0.4],
      [nx, 0.9, nz],
      [1, 0.55],
      midCol,
    );
    const i4 = pushVertex(out, [ox + leanX, h, oz + leanZ], [nx, 0.95, nz], [0.5, 1], tipCol);
    out.indices.push(i0, i1, i2, i1, i3, i2, i2, i3, i4);
  }
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createPropArchetypes() {
  return {
    pine: {
      mesh: createPineMesh(),
      material: { name: 'Pine', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.78, foliage: true, windAmp: 0.22 },
      castShadow: true,
    },
    oak: {
      mesh: createOakMesh(),
      material: { name: 'Oak', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.74, foliage: true, windAmp: 0.16 },
      castShadow: true,
    },
    rock: {
      mesh: createRockMesh(),
      material: { name: 'Boulder', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.02, roughnessFactor: 0.88, foliage: false, windAmp: 0.0 },
      castShadow: true,
    },
    grass: {
      mesh: createGrassMesh(),
      material: { name: 'Grass', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.72, foliage: true, windAmp: 0.24 },
      castShadow: false,
    },
  };
}

/**
 * Deterministic biome-aware prop scatter for a single terrain chunk.
 * Returns { pine, oak, rock, grass } Float32Arrays with stride 8 floats per instance.
 */
export function scatterChunkProps(cx, cz, chunkSize, config, { density = 1.0 } = {}) {
  const seed = config.seed ?? 4219;
  const waterLevel = config.waterLevel ?? 0;
  const x0 = cx * chunkSize;
  const z0 = cz * chunkSize;
  const dScale = Math.max(0.15, Math.min(1.25, density));

  const pine = [];
  const oak = [];
  const rock = [];
  const grass = [];

  // Trees & rocks on a jittered lattice so spacing feels natural without overlaps.
  const treeCells = Math.max(3, Math.round(7 * Math.sqrt(dScale)));
  const cellW = chunkSize / treeCells;
  for (let gz = 0; gz < treeCells; gz++) {
    for (let gx = 0; gx < treeCells; gx++) {
      const ix = cx * treeCells + gx;
      const iz = cz * treeCells + gz;
      const r0 = hash2D(ix, iz, seed + 701);
      const r1 = hash2D(ix, iz, seed + 733);
      const r2 = hash2D(ix, iz, seed + 769);
      const r3 = hash2D(ix, iz, seed + 797);
      const px = x0 + (gx + 0.14 + r0 * 0.72) * cellW;
      const pz = z0 + (gz + 0.14 + r1 * 0.72) * cellW;
      const h = sampleHeight(px, pz, config);
      if (h < waterLevel + 1.05) continue;

      const n = sampleNormal(px, pz, config, 0.9);
      const slope = 1 - n[1];
      const moisture = sampleMoisture(px, pz, config);
      const rot = r2 * Math.PI * 2;

      if (slope > 0.22 && slope < 0.62 && r3 < 0.45) {
        const s = 0.85 + r2 * 2.4;
        const shade = 0.72 + r0 * 0.36;
        rock.push(px, h - 0.2 * s, pz, s, rot, shade, shade * 0.98, shade * 0.94);
        continue;
      }

      if (slope > 0.28 || h > waterLevel + 32) {
        if (r3 < 0.14 && h < waterLevel + 46) {
          const s = 0.7 + r2 * 1.6;
          const shade = 0.76 + r1 * 0.32;
          rock.push(px, h - 0.18 * s, pz, s, rot, shade * 0.97, shade * 0.98, shade);
        }
        continue;
      }

      // Lush conifer & oak forest distribution across foothills and lakeside slopes
      const treeChance = (moisture > 0.45 ? 0.68 : 0.38) * (h > waterLevel + 20 ? 0.68 : 1.0);
      if (r3 < treeChance) {
        const tint = 0.72 + r0 * 0.36;
        if (h > waterLevel + 8.5 || moisture > 0.48) {
          const s = 1.05 + r2 * 1.35;
          pine.push(px, h - 0.15, pz, s, rot, tint * 0.86, tint * 1.02, tint * 0.84);
        } else {
          const s = 0.92 + r2 * 0.9;
          oak.push(px, h - 0.12, pz, s, rot, tint * 0.98, tint * 0.96, tint * 0.78);
        }
      } else if (r3 > 0.89) {
        const s = 0.6 + r1 * 1.25;
        const shade = 0.78 + r0 * 0.3;
        rock.push(px, h - 0.15 * s, pz, s, rot, shade, shade * 0.99, shade * 0.95);
      }
    }
  }

  // Dense meadow grass tufts in fertile mid-elevation zones.
  const grassCells = Math.max(5, Math.round(13 * Math.sqrt(dScale)));
  const gCell = chunkSize / grassCells;
  for (let gz = 0; gz < grassCells; gz++) {
    for (let gx = 0; gx < grassCells; gx++) {
      const ix = cx * grassCells + gx;
      const iz = cz * grassCells + gz;
      const r0 = hash2D(ix, iz, seed + 911);
      const r1 = hash2D(ix, iz, seed + 947);
      const r2 = hash2D(ix, iz, seed + 977);
      if (r2 < 0.38) continue;
      const px = x0 + (gx + 0.08 + r0 * 0.84) * gCell;
      const pz = z0 + (gz + 0.08 + r1 * 0.84) * gCell;
      const h = sampleHeight(px, pz, config);
      if (h < waterLevel + 1.1 || h > waterLevel + 21) continue;
      const n = sampleNormal(px, pz, config, 0.9);
      if (1 - n[1] > 0.22) continue;
      const s = 0.7 + r2 * 1.05;
      const warm = 0.82 + r0 * 0.36;
      grass.push(px, h - 0.04, pz, s, r1 * Math.PI * 2, warm, 0.92 + r2 * 0.2, 0.74 + r1 * 0.2);
    }
  }

  return {
    pine: new Float32Array(pine),
    oak: new Float32Array(oak),
    rock: new Float32Array(rock),
    grass: new Float32Array(grass),
  };
}
