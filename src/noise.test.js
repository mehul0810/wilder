import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WORLD_CONFIG,
  fbm2D,
  ridged2D,
  sampleBiome,
  sampleHeight,
  sampleMoisture,
  sampleNormal,
} from './noise.js';

test('noise and height sampling are deterministic and finite', () => {
  const h1 = sampleHeight(42.5, -18.25, DEFAULT_WORLD_CONFIG);
  const h2 = sampleHeight(42.5, -18.25, DEFAULT_WORLD_CONFIG);
  assert.equal(h1, h2);
  assert.ok(Number.isFinite(h1));
  assert.ok(Math.abs(fbm2D(1.3, 2.7)) <= 1);
  const r = ridged2D(1.3, 2.7);
  assert.ok(r >= 0 && r <= 1.2);
});

test('sampleNormal produces unit-length upward-pointing terrain normals', () => {
  for (const [x, z] of [[0, 0], [35, -72], [-120, 44]]) {
    const n = sampleNormal(x, z, DEFAULT_WORLD_CONFIG);
    const len = Math.hypot(n[0], n[1], n[2]);
    assert.ok(Math.abs(len - 1) < 1e-6);
    assert.ok(n[1] > 0);
  }
});

test('different seeds produce distinct terrain elevations and valid biomes', () => {
  const a = sampleHeight(55, -80, { ...DEFAULT_WORLD_CONFIG, seed: 101 });
  const b = sampleHeight(55, -80, { ...DEFAULT_WORLD_CONFIG, seed: 909 });
  assert.notEqual(a, b);
  const valid = new Set(['seabed', 'shore', 'cliff', 'alpine-cliff', 'snow', 'alpine', 'forest', 'meadow']);
  assert.ok(valid.has(sampleBiome(55, -80, DEFAULT_WORLD_CONFIG)));
  const m = sampleMoisture(55, -80, DEFAULT_WORLD_CONFIG);
  assert.ok(m >= 0 && m <= 1);
});
