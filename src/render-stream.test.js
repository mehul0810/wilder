import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { MaterialBudget, rgbaMipBytes } from './material-budget.js';
import { TileCache, pitch } from './virtual-texture.js';
import { FilePages, decodePage } from './file-pages.js';
import { meshLod } from './mesh-lod.js';
import { probeGrid } from './probe-grid.js';

test('non-square mip chains reserve storage until release', () => {
  const b = new MaterialBudget(64);
  assert.equal(rgbaMipBytes(4, 2), 44);
  const free = b.reserve(44);
  assert.throws(() => b.reserve(24), /budget/);
  b.reserve(20);
  free();
  free();
  assert.equal(b.used, 20);
  assert.equal(b.peak, 64);
});
test('gzip pages enforce exact size and stale reads cannot overwrite reused slots', async () => {
  const pixels = new Uint8Array(pitch * pitch * 4).fill(123);
  const file = new File([gzipSync(pixels)], '0-0-0-0.rgba.gz');
  assert.deepEqual(await decodePage(file), pixels);
  await assert.rejects(
    decodePage(new File([gzipSync(new Uint8Array(pixels.length + 1))], 'bad')),
    /Oversized/,
  );
  const gate = Promise.withResolvers(),
    done = Promise.withResolvers();
  const cache = new TileCache();
  cache.source = new FilePages([file], done.resolve, () => gate.promise);
  cache.update([{ id: 0, pixels: 64 }]);
  cache.update([{ id: 1, pixels: 64 }]);
  gate.resolve(pixels);
  await done.promise;
  assert.equal(cache.dirty.get(0).id, 1);
  assert.equal(cache.source.loaded.size, 0);
});
test('coarse grid removes triangles, locks tile seams and restores full geometry', () => {
  const points = [],
    normals = [],
    indices = [];
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 9; x++) {
      points.push(x, 0, y);
      normals.push(0, 1, 0);
      const a = y * 9 + x;
      if (x < 8 && y < 8) indices.push(a, a + 9, a + 1, a + 1, a + 9, a + 10);
    }
  const mesh = {
    positions: new Float32Array(points),
    indices: new Uint16Array(indices),
    normals: new Float32Array(normals),
  };
  const lod = meshLod(mesh, 4);
  let releases = 0;
  const renderer = {
    releaseMesh() {
      releases++;
    },
  };
  lod.set(8, 10, renderer);
  assert.ok(mesh.positions.some((v, i) => v !== points[i]));
  assert.equal(mesh.indices.length, indices.length);
  lod.set(10, 10, renderer);
  assert.ok(mesh.indices.length < indices.length);
  for (let i = 0; i < 81; i++)
    if (i % 9 === 0 || i % 9 === 8 || i < 9 || i >= 72)
      assert.deepEqual(
        [...mesh.positions.slice(i * 3, i * 3 + 3)],
        points.slice(i * 3, i * 3 + 3),
      );
  lod.set(0, 10, renderer);
  assert.deepEqual([...mesh.positions], points);
  assert.deepEqual([...mesh.indices], indices);
  assert.equal(releases, 2);
});
test('moving geometry blocks indirect transfer from sky-lit floor to receivers', () => {
  const grid = probeGrid(
    [0, 2, 0],
    [0.2, 0.2, 0.2],
    [{ p: [0, 0, 0], n: [0, 1, 0], area: 4, color: [1, 1, 1], exposure: 0 }],
  );
  const sample = (boxes) =>
    grid.sample([0, 1, 0], [0, 0, 0], true, boxes, true, [1, 1, 1])[8];
  assert.ok(sample([]) > 0);
  assert.equal(sample([{ min: [-2, 1, -2], max: [2, 1.1, 2] }]), 0);
  assert.ok(sample([]) > 0);
});

import { packFacade } from '../tools/pack-facade.js';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanTiles, ScanStream } from './scan-stream.js';
import { Scene } from './engine.js';
test('packed facade pages reach the atlas with periodic gutters', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wilder-facade-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bytes = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < bytes.length; i += 4) bytes[i] = (i / 4) % 256;
  const input = join(dir, 'wall.rgba'),
    out = join(dir, 'pages');
  await writeFile(input, bytes);
  await packFacade(input, '0', out);
  assert.equal((await readdir(out)).length, 84);
  const name = '0-0-0-0.rgba.gz';
  const file = new File([await readFile(join(out, name))], name);
  const cache = new TileCache(),
    ready = Promise.withResolvers();
  cache.source = new FilePages([file], ready.resolve);
  cache.update([{ id: 0, pixels: 64 }]);
  await ready.promise;
  let row;
  cache.flush((x, y, w, h, data) => {
    if (!x && y === 7) row = data;
  });
  assert.deepEqual([row[0], row[4], row[132]], [254, 2, 130]);
});
test('scan manifest opts in to morphing and accounts for generated buffers', async () => {
  const p = [],
    n = [],
    tri = [];
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 6; x++) {
      p.push(x, 0, y);
      n.push(0, 1, 0);
      const i = y * 6 + x;
      if (x < 5 && y < 5) tri.push(i, i + 6, i + 1, i + 1, i + 6, i + 7);
    }
  const mesh = {
    positions: new Float32Array(p),
    normals: new Float32Array(n),
    indices: new Uint16Array(tri),
  };
  const tile = { center: [0, 0, 0], range: 10, file: 'x.glb', autoLod: 2 };
  const tiles = await scanTiles([
    new File(['mesh'], tile.file),
    new File([JSON.stringify({ tiles: [tile] })], 'scan.json'),
  ]);
  const renderer = { prepareModel: async () => () => {}, releaseMesh() {} };
  const stream = new ScanStream(
    new Scene(),
    renderer,
    tiles,
    () => {},
    4096,
    async () => ({ entities: [{ mesh }] }),
  );
  await stream.update([0, 0, 9.5]);
  assert.ok(mesh.indices.length < tri.length);
  assert.ok(stream.geometryBytes > p.length * 8 + tri.length * 2);
  await stream.update([0, 0, 1]);
  assert.deepEqual([...mesh.indices], tri);
  stream.dispose();
  assert.equal(stream.geometryBytes, 0);
});
