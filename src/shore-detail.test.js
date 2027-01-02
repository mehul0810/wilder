import { advance, launch } from './survey.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  decodeRock,
  packRockLevels,
  shoreline,
  ShorePages,
  rockPages,
} from './shore-detail.js';
import { shadowPages } from './gpu-shadows.js';
import { surveyLens } from './survey-lens.js';
import { lakeLight, terrainVisibility } from './lake-light.js';

const meshes = ['far', 'near'].map((name) =>
  decodeRock(
    Uint8Array.from(
      readFileSync(new URL('../assets/rock-' + name + '.bin', import.meta.url)),
    ).buffer,
  ),
);
test('packed shoreline meshes preserve finite attributes and reject corrupt data', () => {
  assert.ok(meshes[0].indices.length < meshes[1].indices.length);
  for (const mesh of meshes)
    for (const a of Object.values(mesh)) assert.ok(a.every(Number.isFinite));
  const data = meshes[0].indices.buffer.slice(0);
  assert.throws(() => decodeRock(data.slice(1)));
  new Uint16Array(data, meshes[0].indices.byteOffset)[0] = 65535;
  assert.throws(() => decodeRock(data), /index/);
});
test('shore pages share border samples, wrap and evict within a fixed budget', () => {
  const p = new ShorePages();
  const square = (x, z) => ({
    keys: Array.from(
      { length: 64 },
      (_, i) =>
        ((128 + x + (i % 8)) & 255) + 256 * ((128 + z + (i >> 3)) & 255),
    ),
  });
  p.update([square(0, 0)]);
  assert.equal(p.uploads, 4);
  p.update([square(0, 0)], 64);
  assert.equal(p.slots.size, 64);
  const page = (i) => p.dirty.get(i).pixels;
  for (let y = 0; y < 34; y++) {
    const row = y * 136;
    assert.deepEqual(
      page(0).slice(row + 128, row + 136),
      page(1).slice(row, row + 8),
    );
  }
  p.update([square(-256, 256)]);
  assert.equal(p.uploads, 64);
  p.update([square(8, 0)]);
  assert.equal(p.evictions, 4);
  assert.equal(p.slots.size, 64);
  assert.deepEqual([...p.table.slice(0, 4)], [1, 136, 128, 255]);
});
test('shore streaming bounds detail changes and releases every active group', () => {
  const ids = new Set();
  let adds = 0,
    removed = 0,
    released = 0,
    high = 0;
  const scene = {
    add(o) {
      adds++;
      ids.add(o);
      return o;
    },
    remove(o) {
      assert.ok(ids.delete(o));
    },
  };
  const stream = shoreline(
    scene,
    {
      releaseInstances() {
        removed++;
      },
      releaseMesh() {
        released++;
      },
    },
    meshes,
  );
  for (let i = 0; i < 180; i++) {
    const before = adds;
    stream.update(
      [70 * Math.sin(i * 0.08), 1, 60 * Math.cos(i * 0.08)],
      [0, 0, 0],
    );
    assert.ok(adds - before <= 4);
    assert.equal(ids.size, stream.active.size);
    assert.ok(ids.size <= 24);
    const near = [...ids].filter((o) => o.mesh === meshes[1]).length;
    high = Math.max(high, near);
    assert.ok(near <= 6);
  }
  assert.ok(high > 0);
  stream.dispose();
  assert.equal(ids.size, 0);
  assert.equal(removed, adds);
  assert.equal(released, 2);
  assert.equal(scene.virtualAtlas, null);
});
test('shadow cells are distinct and snap across negative coordinates', () => {
  const pages = (x) =>
    shadowPages({ position: [x, 1, 0], target: [x + 1, 1, 0] });
  assert.deepEqual(pages(-5), [
    [-8, 0, 8],
    [8, 0, 8],
  ]);
  assert.deepEqual(pages(1), pages(2));
});
test('lake lighting updates both volumes as sunlight changes', () => {
  const g = lakeLight();
  assert.equal(g.count, 48);
  const sample = (c) =>
    g.sample([0, 1, 0], [c, c, c], true, [], true, [c, c, c]).slice();
  const dark = sample(0),
    day = sample(1);
  assert.ok(day.every(Number.isFinite));
  for (const offset of [8, 112])
    assert.ok(
      day.slice(offset, offset + 96).some((v, i) => v > dark[offset + i]),
    );
});
test('the lens discards shutter history after pauses and honors reduced motion', () => {
  const c = { position: [0, 1, 0], target: [0, 1, 2] },
    atmosphere = { sunDim: 0.5 };
  const pose = surveyLens(c, atmosphere, null, 0, 5, true, true);
  c.position = [1, 1, 0];
  surveyLens(c, atmosphere, pose, 1 / 60, 8, true, true);
  assert.equal(c.shutterPose.position[0], 0.5);
  for (const [time, moving] of [
    [1, true],
    [1 / 60, false],
  ]) {
    surveyLens(c, atmosphere, pose, time, 8, true, moving);
    assert.equal(c.shutterPose, null);
  }
});

test('projected rock footprints wrap and nearest groups win slot collisions', () => {
  const shapes = [{ bottom: 0, top: 0, radius: 0.2 }];
  const keys = rockPages([0, 0, 0, 1, 0, 0, 0, 0], shapes);
  assert.equal(keys.length, 4);
  assert.deepEqual(rockPages([-512, 0, 512, 1, 0, 0, 0, 0], shapes), keys);
  const cache = new ShorePages();
  const other = { keys: keys.map((k) => k + 8) };
  cache.update([{ keys }, other]);
  cache.update([{ keys }, other]);
  assert.equal(cache.uploads, 4);
  cache.update([other, { keys }]);
  assert.equal(cache.evictions, 4);
});
test('guided route stays within the page upload budget and reaches the dock', () => {
  const route = launch();
  const stream = shoreline(
    {
      add(o) {
        return o;
      },
      remove() {},
    },
    { releaseMesh() {} },
    meshes,
  );
  for (let i = 0; i < 3600; i++) {
    advance(route, { guided: true }, 1 / 60);
    const { x, z, yaw } = route;
    const before = stream.pages.uploads;
    stream.update(
      [x, 1, z],
      [x + 10 * Math.sin(yaw), 1, z - 10 * Math.cos(yaw)],
    );
    assert.ok(stream.pages.uploads - before <= 4);
  }
  assert.equal(route.index, 5);
  assert.ok(stream.changes > 100 && stream.changes <= 250);
  assert.ok(stream.pages.uploads > 100 && stream.pages.uploads < 1000);
  stream.dispose();
});
test('terrain horizon blocks shallow light behind a ridge while leaving the sky open', () => {
  const visibility = terrainVisibility(0, 0, 0, (x) => (x > 20 ? 30 : 0));
  assert.equal(visibility([1, 0.1, 0]), 0);
  assert.equal(visibility([-1, 0.1, 0]), 1);
  assert.equal(visibility([0, 1, 0]), 1);
  assert.equal(visibility([1, 2, 0]), 1);
  assert.ok(
    Math.abs(visibility([1, 0.93, 0.00001]) - visibility([1, 0.93, -0.00001])) <
      0.001,
  );
});

test('packed shoreline draw ranges preserve both meshes and rebase fine indices', () => {
  const packed = packRockLevels(...meshes);
  const [coarse, fine] = meshes;
  const split = packed.coarseCount;
  assert.equal(split, coarse.indices.length);
  assert.deepEqual(packed.indices.slice(0, split), coarse.indices);
  assert.equal(packed.indices.length, split + fine.indices.length);
  assert.ok(
    fine.indices.every(
      (v, i) => packed.indices[split + i] === v + coarse.positions.length / 3,
    ),
  );
  for (const key of ['positions', 'colors', 'normals']) {
    assert.deepEqual(packed[key].slice(coarse[key].length), fine[key]);
  }
});
