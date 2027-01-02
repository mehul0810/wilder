import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkTiles } from './scan-network.js';
import { rangeIndex } from './scan-index.js';
import { ScanStream } from './scan-stream.js';
import { Scene } from './engine.js';

const tile = (i, x = i * 100) => ({
  file: i + '.glb',
  center: [x, 0, 0],
  range: 12,
  bytes: 4,
});
const load = (tiles, fetchTile) =>
  networkTiles(new AbortController().signal, (path, options) => {
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    if (path === './scans/scan.json')
      return new Response(JSON.stringify({ tiles }));
    return fetchTile(path, options);
  });
function stream(tiles) {
  return new ScanStream(
    new Scene(),
    { prepareModel: async () => () => {} },
    tiles,
    () => {},
    8,
    async (file) => ({ entities: [{ name: file.name }] }),
  );
}
test('4096 tile manifest prunes distant leaves and fetches only local pages', async () => {
  const seen = [];
  const tiles = await load(
    Array.from({ length: 4096 }, (_, i) => tile(i)),
    (path) => {
      seen.push(path);
      return new Response('test');
    },
  );
  assert.equal(seen.length, 0);
  const index = rangeIndex(tiles);
  const s = stream(tiles);
  for (const i of [0, 4095, 1025, 6]) {
    const eye = [100 * i + 12, 0, 0];
    const nearby = index(eye);
    assert(nearby.length <= 16);
    assert(nearby.some((item) => item.index === i && item.tile === tiles[i]));
    await s.update(eye);
    assert(s.pages.has(tiles[i]));
    assert.equal(s.bytes, 4);
  }
  assert.deepEqual(
    seen,
    [0, 4095, 1025, 6].map((i) => './scans/' + i + '.glb'),
  );
  s.dispose();
  assert.equal(s.scene.entities.size, 0);
});
test('camera jump cancels both transfers, discards stale requests and publishes only the new view', async () => {
  const started = Promise.withResolvers(),
    signals = [];
  const s = stream(
    await load(
      [tile(0), tile(1, 4), tile(2), tile(3, 5)],
      (path, { signal }) => {
        if (path.endsWith('2.glb')) return new Response('test');
        signals.push(signal);
        if (signals.length === 2) started.resolve();
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          }),
        );
      },
    ),
  );
  const first = s.update([0, 0, 0]);
  await started.promise;
  s.update([200, 0, 0]);
  await first;
  assert(signals.every((signal) => signal.aborted));
  assert.deepEqual(s.network, {
    requests: 3,
    aborts: 2,
    bytes: 4,
    peakInFlight: 2,
  });
  assert.equal(s.failed.size, 0);
  assert.deepEqual(
    [...s.scene.entities.values()].map((e) => e.name),
    ['2.glb'],
  );
  s.dispose();
});
test('invalid URLs and lengths fail before fetching, incomplete or oversized bodies never reach decode', async () => {
  for (const invalid of [
    { file: '../x.glb' },
    { file: ['a.glb'] },
    { bytes: 0 },
    { bytes: 33554433 },
    { bytes: undefined },
    { details: [{ ...tile(1), file: 'https://test/asset.glb', range: 5 }] },
  ])
    await assert.rejects(load([{ ...tile(0), ...invalid }]), /flat GLB/);
  for (const bytes of ['abc', 'abcde']) {
    const s = stream(await load([tile(0)], () => new Response(bytes)));
    await s.update([0, 0, 0]);
    assert.equal(s.pages.size, 0);
    assert.equal(s.failed.size, 1);
    assert.match(s.error, /length|budget/);
    s.dispose();
  }
});
test('failed detail transfer keeps the resident base tile', async () => {
  const files = [];
  const s = stream(
    await load(
      [{ ...tile(0), details: [{ ...tile(1), range: 5 }] }],
      (path) => {
        files.push(path);
        return path.endsWith('1.glb')
          ? new Response(null, { status: 404 })
          : new Response('test');
      },
    ),
  );
  await s.update([9, 0, 0]);
  await s.update([3, 0, 0]);
  assert.deepEqual(files, ['./scans/0.glb', './scans/1.glb']);
  assert.equal(s.pages.get(s.tiles[0]).level, s.tiles[0]);
  assert.match(s.error, /404/);
  s.dispose();
});
