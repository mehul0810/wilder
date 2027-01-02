import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from './engine.js';
import {
  selectDetail,
  GeometryPages,
  geometryBudget,
} from './virtual-detail.js';
import {
  TileCache,
  tilePixels,
  address,
  capacity,
  width,
  height,
  header,
  pitch,
} from './virtual-texture.js';
import { probeGrid, pavilionGrid, occluded } from './probe-grid.js';
import { lots, districtCamera } from './district.js';

test('screen error refines clusters within budget and releases obsolete batches', () => {
  const scene = new Scene();
  const released = new Set();
  const pages = new GeometryPages(scene, {
    releaseMesh(mesh) {
      assert.ok(!released.has(mesh));
      released.add(mesh);
    },
  });
  const camera = { ...districtCamera(0), fov: 44 };
  const coarse = selectDetail(lots, camera, 160, 90);
  const fine = selectDetail(lots, camera, 3840, 2160);
  assert.ok(fine.bytes > coarse.bytes && fine.bytes <= geometryBudget);
  assert.equal(selectDetail(lots, camera, 3840, 2160, 100).bytes, 0);
  pages.update(fine);
  let bytes = 0;
  for (const { mesh } of scene.entities.values()) {
    assert.ok(mesh.indices.every((i) => i < mesh.positions.length / 3));
    bytes += (mesh.positions.length / 3) * 44 + mesh.indices.byteLength;
  }
  assert.equal(bytes, fine.bytes);
  assert.ok(
    [...pages.pages.values()].every((mesh) => mesh.indices.length / 3 <= 48),
  );
  const uploads = pages.uploads;
  pages.update(fine);
  assert.equal(uploads, pages.uploads);
  pages.update({ selected: new Map(), bytes: 0 });
  assert.equal(released.size, uploads);
  assert.equal(scene.entities.size, 0);
  assert.equal(pages.pages.size, 0);
});
test('virtual atlas uses periodic gutters and never aliases table entries', () => {
  const keys = new Set();
  for (let id = 0; id < 20; id++)
    for (let l = 0; l < 3; l++)
      for (let y = 0; y < 2 << l; y++)
        for (let x = 0; x < 2 << l; x++) keys.add(address(id, l, x, y));
  assert.equal(keys.size, 1680);
  assert.ok(Math.max(...keys) < width * header);
  const tile = (x) => tilePixels({ id: 1, level: 1, x, y: 2 });
  const left = tile(3),
    right = tile(0);
  for (let y = 0; y < pitch; y++) {
    const k = y * pitch * 4;
    assert.deepEqual(left.slice(k + 128, k + 136), right.slice(k, k + 8));
  }
});
test('tiles upload before indirection and reuse slots after rapid movement', () => {
  const c = new TileCache();
  const full = [{ id: 0, pixels: 600 }];
  for (let i = 0; i < 8; i++) {
    c.update(full);
    assert.equal(c.slots.size, 8 * (i + 1));
    const writes = [];
    c.flush((x, y, w, h, data) => {
      assert.ok(x + w <= width && y + h <= height);
      assert.equal(data.byteLength, w * h * 4);
      writes.push(y);
    });
    assert.equal(writes.pop(), 0);
    assert.equal(writes.length, 8);
  }
  assert.equal(c.pending, false);
  assert.equal(c.slots.size, capacity);
  assert.equal(new Set(c.slots.values()).size, capacity);
  c.update(full);
  c.flush(() => assert.fail('unnecessary upload'));
  c.update([{ id: 19, pixels: 90 }]);
  assert.equal(c.evictions, 64);
  assert.equal(c.slots.size, 4);
  assert.ok(c.table.slice(0, 84 * 4).every((v) => v === 0));
  c.update([]);
  assert.ok(c.table.every((v) => v === 0));
});
test('grid caches diffuse transport and accounts for blockers and emission', () => {
  const wall = { min: [-1, 0.3, -1], max: [1, 0.4, 1] };
  assert.equal(occluded([0, 0, 0], [0, 1, 0], [wall]), true);
  assert.equal(occluded([2, 0, 0], [0, 1, 0], [wall]), false);
  assert.equal(occluded([0, 0, 0], [0, 0.2, 0], [wall]), false);
  const grid = probeGrid(
    [0, 1, 0],
    [1, 1, 1],
    [
      {
        p: [0, 0, 0],
        n: [0, 1, 0],
        color: [1, 0.4, 0.1],
        area: 1,
        exposure: 1,
      },
    ],
  );
  const sun = [0, 1, 0],
    white = [1, 1, 1];
  const values = grid.sample(sun, white);
  assert.ok(values[8] > values[9] && values[9] > values[10]);
  grid.sample(sun, white);
  assert.equal(grid.solves, 1);
  assert.ok(
    grid
      .sample(sun, white, true, [wall])
      .slice(8)
      .every((v) => v === 0),
  );
  assert.ok(
    grid
      .sample(sun, white, false)
      .slice(8)
      .every((v) => v === 0),
  );
  const indoor = pavilionGrid();
  const dark = indoor.sample(sun, [0, 0, 0], false).slice(8, 56 * 4);
  assert.equal(dark.length, 54 * 4);
  assert.equal(indoor.count, 48);
  assert.ok(dark.slice(120).some((v) => v > 0));
  assert.ok(dark.slice(96, 120).some((v) => v > 0));
  assert.ok(dark.every((v) => Number.isFinite(v) && v >= 0));
  // The walnut partition now separates the back row from the lounge.
  // At z=-6 the west side still receives more light than the east.
  assert.ok(dark[32] > dark[44]);
  assert.ok(dark[0] < dark[32]);
  assert.ok(
    indoor
      .sample(sun, [0, 0, 0], false, [], false)
      .slice(8, 56 * 4)
      .every((v) => v === 0),
  );
  const lit = indoor.sample([-0.55, 0.16, 0.82], white, false).slice(8, 56 * 4);
  assert.ok(lit.some((v, i) => v > dark[i]));
});

test('only analytic disks bypass direct emission in the probe grid', () => {
  const emitter = {
    p: [0, 2, 0],
    n: [0, -1, 0],
    color: [0, 0, 0],
    emission: [1, 0.5, 0.25],
    exposure: 0,
    area: 1,
  };
  function sample(disk, solar, lamps) {
    return probeGrid([0, 1, 0], [1, 1, 1], [{ ...emitter, disk }])
      .sample([0, 1, 0], [0, 0, 0], solar, [], lamps)
      .slice(8);
  }
  for (const solar of [true, false]) {
    assert.ok(sample(true, solar, true).every((v) => v === 0));
    assert.ok(sample(false, solar, false).some((v) => v > 0));
  }
});

test('indirect facades preserve selected bay transforms and share local geometry', () => {
  const scene = new Scene();
  const released = new Set();
  const pages = new GeometryPages(scene, {
    indirectFacades: true,
    releaseMesh: (m) => released.add(m),
  });
  const fine = selectDetail(
    lots,
    { ...districtCamera(0), fov: 44 },
    3840,
    2160,
  );
  pages.update(fine);
  const expected = [...fine.selected.values()].flat();
  assert.ok(pages.batches.size <= 4);
  assert.equal(pages.pages.size, expected.length);
  assert.ok(pages.bytes < fine.bytes);
  assert.equal(fine.bytes, 33600);
  assert.equal(pages.bytes, 5284);
  const records = [];
  for (const { mesh, instances } of scene.entities.values()) {
    for (let i = 0; i < instances.length; i += 8) {
      records.push([...instances.slice(i, i + 3), mesh.indices.length]);
      assert.deepEqual([...instances.slice(i + 3, i + 8)], [1, 0, 1, 1, 1]);
    }
  }
  assert.deepEqual(
    records.sort(),
    expected
      .map((c) => [
        Math.fround(c.x),
        Math.fround(c.y),
        Math.fround(c.z),
        c.level === 2 ? 144 : 36,
      ])
      .sort(),
  );
  const uploads = pages.uploads;
  pages.update(fine);
  assert.equal(pages.uploads, uploads);
  pages.update({ selected: new Map() });
  assert.equal(released.size, uploads);
  assert.equal(scene.entities.size, 0);
  assert.equal(pages.bytes, 0);
});

test('secondary GI cells retain bounds and isolate diffuse light across a partition', () => {
  const room = {
    center: [-1, 1, 0],
    half: [0.8, 0.9, 0.8],
    cells: [
      { center: [-1, 1, 0], half: [0.8, 0.9, 0.8] },
      { center: [1, 1, 0], half: [0.8, 0.9, 0.8] },
    ],
  };
  const patch = {
    p: [-1, 0, 0],
    n: [0, 1, 0],
    area: 4,
    color: [1, 0.5, 0.2],
    exposure: 1,
  };
  const grid = probeGrid(
    [0, 1, 0],
    [2, 1, 1],
    [patch],
    [{ min: [-0.1, 0, -1], max: [0.1, 2, 1] }],
    room,
  );
  const data = grid.sample([0, 1, 0], [1, 1, 1]);
  assert.ok(data.slice(40 * 4, 48 * 4).some((v) => v > 0));
  assert.ok(data.slice(48 * 4, 56 * 4).every((v) => v === 0));
  const bounds = data.slice(56 * 4);
  grid.sample([0, 1, 0], [0, 0, 0]);
  assert.deepEqual(data.slice(56 * 4), bounds);
  assert.equal(data[58 * 4], 1);
  assert.ok(data.slice(40 * 4, 56 * 4).every((v) => v === 0));
});
