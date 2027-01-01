import test from 'node:test';
import assert from 'node:assert/strict';
import { step, initialLife, advanceLife, restoreLife, wave } from './life.js';
import { PageCache, District, districtPlan } from './district.js';
import { Scene } from './engine.js';
import { jointPalette, skin } from './rig.js';
import { roomProbe } from './radiosity.js';
import { createPbrMaterial } from './material.js';

test('traffic stops on red and evolving world resumes on the same tick', () => {
  const a = initialLife();
  for (let i = 0; i < 6 / step; i++) advanceLife(a, 'rain');
  assert.equal(a.traffic.z, -3);
  assert.equal(a.traffic.speed, 0);
  const b = restoreLife(JSON.stringify(a));
  for (let i = 0; i < 120 / step; i++) {
    const weather = i < 1800 ? 'snow' : i < 5400 ? 'rain' : 'clear';
    advanceLife(a, weather);
    advanceLife(b, weather);
    assert.ok(Math.abs(wave(7, 5, a.tick * step)) <= 0.033);
    assert.ok(a.float.y > 0.15 && a.float.y < 0.34);
    assert.ok(a.banner.every((p) => Math.hypot(p.x, p.y, p.z) < 1.4));
    if (i === 1700) assert.equal(a.snow, 1);
  }
  assert.deepEqual(b, a);
  assert.ok(a.traffic.trips > 0 && a.resident.visits > 0);
  assert.equal(a.snow, 0);
  for (const change of [
    { tick: -1 },
    { wet: 2 },
    { banner: [] },
    { traffic: { ...a.traffic, id: 'unknown' } },
  ])
    assert.throws(() => restoreLife(JSON.stringify({ ...a, ...change })));
});

test('cache rejects duplicate and over-budget pages and disposes once', () => {
  const c = new PageCache(100);
  let releases = 0;
  const page = () => ({ bytes: 60, release: () => releases++ });
  assert.ok(c.add('a', page()));
  assert.equal(c.add('a', page()), false);
  assert.equal(c.add('b', page()), false);
  c.retain(['a']);
  assert.equal(c.bytes, 60);
  c.retain([]);
  c.retain([]);
  assert.equal(releases, 3);
  assert.equal(c.bytes, 0);
});
test('moving between districts replaces geometry under budget and frees all lots', async () => {
  const scene = new Scene();
  let freed = 0;
  const district = new District(scene, {
    releaseMesh() {
      freed++;
    },
  });
  const limit = district.cache.limit;
  assert.deepEqual(districtPlan([0, 0, 0], 1), []);
  for (const eye of [
    [-24, 0, 1],
    [25, 0, -42],
    [220, 0, 50],
  ]) {
    await district.move(eye);
    const plan = districtPlan(eye, limit);
    assert.equal(plan[0].size, eye[0] > 200 ? 32 : 128);
    assert.equal(plan.length, 20);
    assert.equal(
      scene.entities.size,
      plan.length + plan.filter((p) => p.size === 128).length,
    );
    assert.ok(district.cache.bytes <= limit);
    const before = freed;
    await district.move(eye);
    assert.equal(freed, before);
  }
  district.cache.retain([]);
  assert.ok(freed > 0);
  assert.equal(scene.entities.size, 0);
});
test('blended parent transforms and weighted skin preserve normal length', () => {
  const pose = (x, w) => [
    { translation: [x, 0, 0], rotation: [0, 0, 0, w] },
    { translation: [0, 2, 0], rotation: [0, 0, 0, 1] },
  ];
  const palette = jointPalette(
    [{}, { parent: 0 }],
    pose(0, 1),
    pose(2, -1),
    0.5,
  );
  const mesh = { positions: [], normals: [] };
  skin(
    mesh,
    { positions: [0, 0, 1], normals: [0, 2, 0] },
    [0, 1, 0, 0],
    [0.25, 0.75, 0, 0],
    palette,
  );
  assert.deepEqual(mesh.positions, [1, 1.5, 1]);
  assert.deepEqual(mesh.normals, [0, 1, 0]);
  assert.equal(mesh.revision, 1);
  assert.throws(() => jointPalette([{ parent: 0 }], pose(0, 1)));
});
test('diffuse transfer is bounded, responds to sun and stops at black surfaces', () => {
  const probe = (color) =>
    roomProbe(
      [0, 0, 0],
      [1, 1, 1],
      [
        { p: [0, 0, 0], n: [0, 1, 0], color: [1, 1, 1], area: 4, exposure: 1 },
        { p: [0, 1, 0], n: [0, -1, 0], color, area: 4, exposure: 0 },
      ],
    );
  const p = probe([1, 0.5, 0]);
  const [r, g, b] = p.sample([0, 1, 0]);
  assert.ok(r < 1 && r > g && g > b && b === 0);
  assert.deepEqual(p.sample([0, -1, 0]), [0, 0, 0]);
  assert.deepEqual(probe([0, 0, 0]).sample([0, 1, 0]), [0, 0, 0]);
});
test('optical material constraints', () => {
  assert.equal(createPbrMaterial().transmission, 0);
  for (const key of ['transmission', 'clearcoat', 'anisotropy', 'sheen'])
    assert.throws(() => createPbrMaterial({ [key]: 1.2 }));
  assert.throws(() => createPbrMaterial({ ior: 0.3 }));
  assert.throws(() => createPbrMaterial({ thickness: -1 }));
});
