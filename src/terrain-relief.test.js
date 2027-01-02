import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleHeight } from './noise.js';
import { tarn } from './tarn.js';
import {
  buildChunkMesh,
  LOD_SEGMENTS,
  tileBudget,
  WorldStreamer,
} from './world.js';

const size = 64;
const mountain = (n) => buildChunkMesh(-1, -3, size, n, tarn);

function boundary(mesh, axis, value) {
  const { positions, normals, uvs } = mesh;
  const edge = [];
  for (let i = 0; i < positions.length / 3; i++) {
    if (positions[3 * i + axis] !== value) continue;
    edge.push([
      ...positions.subarray(3 * i, 3 * i + 3),
      ...normals.subarray(3 * i, 3 * i + 3),
      ...uvs.subarray(2 * i, 2 * i + 2),
    ]);
  }
  assert.equal(edge.length, 33);
  return edge.sort((a, b) => a[2 - axis] - b[2 - axis]);
}

test('all Tarn LOD pairs match positions, normals and UVs across both axes', () => {
  const east = LOD_SEGMENTS.map((n) =>
    boundary(buildChunkMesh(0, -3, size, n, tarn), 0, 0),
  );
  const south = LOD_SEGMENTS.map((n) =>
    boundary(buildChunkMesh(-1, -2, size, n, tarn), 2, -128),
  );
  for (const n of LOD_SEGMENTS) {
    const mesh = mountain(n);
    for (const side of east) assert.deepEqual(boundary(mesh, 0, 0), side);
    for (const side of south) assert.deepEqual(boundary(mesh, 2, -128), side);
  }
});

test('Tarn transition strips and adaptive cells cover a single upward surface within budget', () => {
  for (const [lod, n] of LOD_SEGMENTS.entries()) {
    const { positions: p, normals, uvs, indices } = mountain(n);
    assert.ok(indices instanceof Uint16Array);
    const bytes =
      p.byteLength + normals.byteLength + uvs.byteLength + indices.byteLength;
    assert.ok(bytes <= tileBudget(lod, false, tarn));
    const edges = new Map();
    let area = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = 3 * indices[i],
        b = 3 * indices[i + 1],
        c = 3 * indices[i + 2];
      const twiceArea =
        (p[b + 2] - p[a + 2]) * (p[c] - p[a]) -
        (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
      assert.ok(twiceArea > 0);
      area += 0.5 * twiceArea;
      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        // Bound length / altitude in XZ, especially for the fan of thin
        // triangles where a distant tile meets the common perimeter.
        const lengthSq = (p[u] - p[v]) ** 2 + (p[u + 2] - p[v + 2]) ** 2;
        assert.ok(lengthSq / twiceArea < 6.5);
        const key = Math.min(u, v) * p.length + Math.max(u, v);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    assert.ok(Math.abs(area - size * size) < 1e-5);
    const uses = [...edges.values()];
    assert.ok(uses.every((count) => count === 1 || count === 2));
    assert.equal(uses.filter((count) => count === 1).length, 128);
    for (let i = 0; i < p.length; i += 3) {
      assert.ok(
        Math.abs(p[i + 1] - sampleHeight(p[i], p[i + 2], tarn)) < 0.001,
      );
      assert.ok(Math.abs(Math.hypot(...normals.subarray(i, i + 3)) - 1) < 1e-6);
    }
  }
});

// Read back the surface at each interior cell center. It must lie either
// on a full diagonal or exactly at an added vertex.
test('adaptive Tarn relief bounds center error on exposed mountain terrain', (t) => {
  for (const n of [32, 16]) {
    const { positions: p, indices } = mountain(n);
    const step = size / n;
    const rendered = new Map();
    const store = (x, h, z) => rendered.set(`${x},${z}`, h);
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = indices[i + j] * 3,
          b = indices[i + ((j + 1) % 3)] * 3;
        if ((p[a] / step) % 1 && (p[a + 2] / step) % 1)
          store(p[a], p[a + 1], p[a + 2]);
        if (
          Math.abs(p[a] - p[b]) === step &&
          Math.abs(p[a + 2] - p[b + 2]) === step
        )
          store(
            (p[a] + p[b]) / 2,
            (p[a + 1] + p[b + 1]) / 2,
            (p[a + 2] + p[b + 2]) / 2,
          );
      }
    }
    let fixedSq = 0,
      adaptiveSq = 0,
      fixedQuarterSq = 0,
      adaptiveQuarterSq = 0;
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const x = -size + (i + 0.5) * step,
          z = -3 * size + (j + 0.5) * step;
        const reference = sampleHeight(x, z, tarn);
        const fixed =
          0.5 *
          (sampleHeight(x - step / 2, z + step / 2, tarn) +
            sampleHeight(x + step / 2, z - step / 2, tarn));
        const center = rendered.get(`${x},${z}`);
        const error = center - reference;
        assert.ok(Math.abs(error) <= 0.03 * step + 1e-5);
        fixedSq += (fixed - reference) ** 2;
        adaptiveSq += error ** 2;
        // Independently sample between each corner and the center, where
        // either diagonal or a fan linearly interpolates the two heights.
        for (const dx of [-step / 4, step / 4]) {
          for (const dz of [-step / 4, step / 4]) {
            const corner = sampleHeight(x + 2 * dx, z + 2 * dz, tarn);
            const quarter = sampleHeight(x + dx, z + dz, tarn);
            fixedQuarterSq += ((corner + fixed) / 2 - quarter) ** 2;
            adaptiveQuarterSq += ((corner + center) / 2 - quarter) ** 2;
          }
        }
      }
    }
    const rms = (sum) => Math.sqrt(sum) / (n - 2);
    t.diagnostic(
      JSON.stringify({
        n,
        fixed: rms(fixedSq),
        adaptive: rms(adaptiveSq),
        fixedQuarter: rms(fixedQuarterSq / 4),
        adaptiveQuarter: rms(adaptiveQuarterSq / 4),
        triangles: indices.length / 3,
      }),
    );
    assert.ok(adaptiveSq < fixedSq * 0.1);
    assert.ok(adaptiveQuarterSq < fixedQuarterSq);
  }
});

test('a fully submerged tile skips center refinement', () => {
  for (const n of [32, 16]) {
    const mesh = buildChunkMesh(0, 0, 32, n, tarn);
    assert.ok(mesh.bounds.max[1] < tarn.waterLevel - 2);
    assert.equal(mesh.positions.length / 3, 128 + (n - 1) ** 2);
  }
});

test('terrain changes reject budgets unable to accommodate maximal refinement', () => {
  const maxResidentBytes = tileBudget(0, true, tarn) - 1;
  const world = new WorldStreamer({ maxResidentBytes });
  const initial = world.config;
  assert.throws(() => world.setConfig(tarn), RangeError);
  assert.equal(world.config, initial);
  assert.throws(
    () => new WorldStreamer({ maxResidentBytes, config: tarn }),
    RangeError,
  );
});
