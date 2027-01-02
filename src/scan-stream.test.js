import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandTile,
  geometryBytes,
  scanTiles,
  ScanStream,
} from './scan-stream.js';
import { Scene } from './engine.js';
import { ev100, exposureScale } from './camera-response.js';
import { AdaptiveResolution } from './render-quality.js';

test('manual exposure uses EV100, auto follows the sky and compensation is linear in stops', () => {
  const sky = { exposure: 0.88 };
  assert.equal(ev100(4, 1 / 64), 10);
  assert.equal(ev100(4, 1 / 64, 200), 9);
  assert.throws(() => ev100(4, 0));
  assert.equal(exposureScale(sky, {}), 0.88);
  assert.equal(exposureScale(sky, { compensationEV: -1 }), 0.44);
  assert.equal(
    exposureScale(sky, { ev100: 10, compensationEV: 1 }),
    2 / (1.2 * 1024),
  );
});
test('4K override ignores display scale only on ultra', () => {
  const quality = new AdaptiveResolution('ultra');
  quality.native4K = true;
  assert.deepEqual(quality.dimensions(320, 180, 2), {
    width: 3840,
    height: 2160,
    scale: 1,
  });
  quality.native4K = false;
  assert.equal(quality.dimensions(320, 180, 2).width, 640);
  const small = new AdaptiveResolution('balanced');
  small.native4K = true;
  assert.equal(small.dimensions(320, 180).width, 320);
});

const files = ['a.glb', 'b.glb'].map((name) => new File(['1234'], name));
const tiles = files.map(({ name }, i) => ({
  file: name,
  center: [i * 6, 0, 0],
  range: 8,
}));
const manifest = (items) =>
  new File([JSON.stringify({ tiles: items })], 'scan.json');
test('manifest requires matching local GLBs and bounded finite positions', async () => {
  for (const items of [
    [],
    [tiles[0], tiles[0]],
    [{ ...tiles[0], center: [1] }],
    [{ ...tiles[0], range: 0 }],
    [{ ...tiles[0], file: 'other.glb' }],
  ])
    await assert.rejects(scanTiles([...files, manifest(items)]));
  const pages = await scanTiles([...files, manifest(tiles)]);
  assert.throws(() => new ScanStream({}, {}, pages, () => {}, 3), /budget/);
});
test('rapid travel releases a stale upload and never shows it', async () => {
  const scene = new Scene(),
    started = Promise.withResolvers(),
    gate = Promise.withResolvers();
  const pages = await scanTiles([...files, manifest(tiles)]);
  const released = [];
  const renderer = {
    async prepareModel(model) {
      started.resolve();
      await gate.promise;
      return () => released.push(model.entities[0].name);
    },
  };
  const stream = new ScanStream(
    scene,
    renderer,
    pages,
    () => {},
    4,
    async (file) => ({ entities: [{ name: file.name }] }),
  );
  const first = stream.update([0, 0, 0]);
  await started.promise;
  stream.update([6, 0, 0]);
  gate.resolve();
  await first;
  assert.deepEqual(released, ['a.glb']);
  assert.equal(stream.bytes, 4);
  assert.deepEqual(
    [...scene.entities.values()].map((e) => e.name),
    ['b.glb'],
  );
  stream.update([100, 0, 0]);
  assert.equal(stream.bytes, 0);
  stream.dispose();
  assert.deepEqual(released, ['a.glb', 'b.glb']);
});
test('decode failure is quarantined, disposal cancels late completions', async () => {
  const pages = await scanTiles([...files, manifest(tiles)]);
  const scene = new Scene(),
    gate = Promise.withResolvers(),
    started = Promise.withResolvers();
  const stream = new ScanStream(
    scene,
    { prepareModel: () => assert.fail() },
    pages,
    () => {},
    8,
    async (file) => {
      if (file === files[0]) throw Error('decode failed');
      started.resolve();
      return gate.promise;
    },
  );
  const pending = stream.update([0, 0, 0]);
  await started.promise;
  assert.match(stream.error, /decode failed/);
  stream.dispose();
  gate.resolve({ entities: [{}] });
  await pending;
  assert.equal(scene.entities.size, 0);
});

test('detail upgrades preserve the base page, use hysteresis and release once', async () => {
  const detail = { file: 'b.glb', range: 4 };
  const pages = await scanTiles([
    ...files,
    manifest([{ ...tiles[0], details: [detail] }]),
  ]);
  const scene = new Scene(),
    released = [],
    gate = Promise.withResolvers();
  const stream = new ScanStream(
    scene,
    {
      async prepareModel(model) {
        const name = model.entities[0].name;
        if (name === 'b.glb') await gate.promise;
        return () => released.push(name);
      },
    },
    pages,
    () => {},
    4,
    async (f) => ({ entities: [{ name: f.name }] }),
  );
  const names = () => [...scene.entities.values()].map((e) => e.name);
  await stream.update([6, 0, 0]);
  const upgrade = stream.update([3, 0, 0]);
  assert.deepEqual(names(), ['a.glb']);
  gate.resolve();
  await upgrade;
  assert.deepEqual(names(), ['b.glb']);
  await stream.update([4.2, 0, 0]);
  assert.deepEqual(names(), ['b.glb']);
  await stream.update([4.5, 0, 0]);
  assert.deepEqual(names(), ['a.glb']);
  stream.dispose();
  assert.deepEqual(released, ['a.glb', 'b.glb', 'a.glb']);
});
test('coarse coverage wins over detail and broken upgrades fall back to base', async () => {
  const big = new File(['123456'], 'b.glb');
  const third = new File(['1234'], 'c.glb');
  const tile = { ...tiles[0], details: [{ file: 'b.glb', range: 3 }] };
  const pages = await scanTiles([
    files[0],
    big,
    third,
    manifest([tile, { ...tiles[1], file: 'c.glb' }]),
  ]);
  const scene = new Scene();
  let attempts = 0;
  const stream = new ScanStream(
    scene,
    { prepareModel: async () => () => {} },
    pages,
    () => {},
    8,
    async (f) => {
      if (f === big) {
        attempts++;
        throw Error('damaged');
      }
      return { entities: [{ name: f.name }] };
    },
  );
  await stream.update([0, 0, 0]);
  assert.equal(stream.bytes, 8);
  assert.equal(attempts, 0);
  await stream.update([-2.5, 0, 0]);
  assert.equal(attempts, 1);
  assert.equal(stream.bytes, 4);
  assert.equal(scene.entities.size, 1);
  assert.match(stream.error, /damaged/);
  await assert.rejects(
    scanTiles([
      ...files,
      manifest([{ ...tile, details: [{ file: 'b.glb', range: 9 }] }]),
    ]),
  );
});

test('fixed benchmark dimensions ignore display density and avoid adaptive scaling', () => {
  const quality = new AdaptiveResolution('ultra');
  quality.scale = 0.65;
  for (const height of [1080, 1440, 2160]) {
    quality.fixedHeight = height;
    assert.deepEqual(quality.dimensions(400, 300, 2), {
      width: (height * 16) / 9,
      height,
      scale: 1,
    });
  }
  quality.fixedHeight = 9999;
  assert.equal(quality.dimensions(400, 300).width, 260);
});

test('gzip scan pages expand within a per-file limit and reject truncated data', async () => {
  const { gzipSync } = await import('node:zlib');
  const compressed = gzipSync('glTF'.repeat(1024));
  const source = new File([compressed], 'tile.glb.gz');
  const pages = await scanTiles([
    source,
    manifest([{ ...tiles[0], file: source.name }]),
  ]);
  const file = await expandTile(pages[0].source, 4096);
  assert.equal(file.name, 'tile.glb');
  assert.equal(file.size, 4096);
  await assert.rejects(expandTile(source, 4095), /budget/);
  await assert.rejects(
    expandTile(new File([compressed.subarray(0, -4)], source.name)),
  );
});

test('decoded mesh budget counts shared buffers once and falls back before GPU upload', async () => {
  const positions = new Float32Array(12);
  const mesh = { positions, normals: positions.subarray(0, 3) };
  assert.equal(geometryBytes([{ mesh }, { mesh }]), 48);
  const pages = await scanTiles([
    ...files,
    manifest([{ ...tiles[0], details: [{ file: 'b.glb', range: 3 }] }]),
  ]);
  let uploads = 0;
  const stream = new ScanStream(
    new Scene(),
    {
      prepareModel() {
        uploads++;
        return () => {};
      },
    },
    pages,
    () => {},
    1024,
    async (f) => ({
      entities: [
        {
          mesh: f.name === 'b.glb' ? { positions: new Float32Array(15) } : mesh,
        },
      ],
    }),
    48,
  );
  await stream.update([0, 0, 0]);
  assert.equal(uploads, 1);
  assert.equal(stream.geometryBytes, 48);
  assert.match(stream.error, /geometry exceeds/);
  stream.dispose();
  assert.equal(stream.geometryBytes, 0);
});

test('temporary geometry pressure retries after the other page leaves range', async () => {
  const pages = await scanTiles([...files, manifest(tiles)]);
  const stream = new ScanStream(
    new Scene(),
    { prepareModel: () => () => {} },
    pages,
    () => {},
    8,
    async () => ({ entities: [{ mesh: { positions: new Float32Array(12) } }] }),
    48,
  );
  await stream.update([0, 0, 0]);
  assert.equal(stream.deferred.size, 1);
  await stream.update([10, 0, 0]);
  assert.ok(stream.pages.has(pages[1]));
  assert.equal(stream.geometryBytes, 48);
  assert.equal(stream.deferred.size, 0);
});

test('reports late texture failures only while the scan tile remains resident', async () => {
  const pages = await scanTiles([...files, manifest(tiles)]);
  let update;
  let notices = 0;
  const stream = new ScanStream(new Scene(), {
    async prepareModel(model, onChange) {
      update = onChange;
      return () => {};
    },
  }, pages, () => { notices++; }, 4, async file => ({ entities: [{ name: file.name }] }));
  await stream.update([0, 0, 0]);
  const before = notices;
  update(new Error('truncated mip'));
  assert.match(stream.error, /a.glb.*truncated mip/);
  assert.equal(notices, before + 1);
  stream.dispose();
  update(new Error('too late'));
  assert.equal(notices, before + 1);
});
