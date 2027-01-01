import test from 'node:test';
import assert from 'node:assert/strict';
import { District, districtCamera, districtPlan } from './district.js';
import { Scene } from './engine.js';
import { pacingStats } from './reality-metrics.js';

test('rapid movement coalesces plans and releases obsolete uploads', async () => {
  const scene = new Scene();
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let uploads = 0,
    releases = 0;
  const renderer = {
    async prepareModel() {
      if (++uploads === 1) {
        started.resolve();
        await gate.promise;
      }
      return () => releases++;
    },
    releaseMesh() {},
  };
  const d = new District(scene, renderer, 640 * 1024, async () => new Blob());
  const first = d.move([25, 0, -42]);
  await started.promise;
  const eye = [-24, 0, 32];
  d.move([0, 0, 0]);
  const last = d.move(eye);
  gate.resolve();
  await Promise.all([first, last]);
  assert.equal(uploads, 21);
  assert.equal(releases, 1);
  assert.equal(d.stats.discarded, 1);
  assert.deepEqual(
    [...d.cache.pages.keys()],
    districtPlan(eye, d.cache.limit).map((p) => p.key),
  );
  await d.move(null);
  assert.equal(releases, uploads);
  assert.equal(scene.entities.size, 0);
});
test('drive maintains full coverage during swaps with a single page of staging', async () => {
  const scene = new Scene();
  let check = false;
  const d = new District(
    scene,
    {
      releaseMesh() {},
      async prepareModel() {
        if (check) assert.equal(d.cache.pages.size, 20);
        return () => {};
      },
    },
    640 * 1024,
    async () => new Blob(),
  );
  for (let t = 0; t < 31; t += 0.25) {
    const { station } = districtCamera(t);
    await d.move(station);
    check = true;
    assert.equal(d.cache.pages.size, 20);
    assert.deepEqual(
      new Set(d.cache.pages.keys()),
      new Set(districtPlan(station, d.cache.limit).map((p) => p.key)),
    );
  }
  assert.ok(d.stats.evictions > 20);
  assert.ok(d.stats.peakBytes <= d.cache.limit);
  assert.ok(
    d.stats.peakStagedBytes <=
      d.cache.limit + Math.ceil((128 * 128 * 16) / 3) + 24576,
  );
  assert.equal(d.fallbacks, 0);
});
test('facade failures count as degraded coverage', async () => {
  const d = new District(
    new Scene(),
    { releaseMesh() {} },
    640 * 1024,
    async () => {
      throw Error('decode');
    },
  );
  await d.move([0, 0, 0]);
  assert.equal(d.fallbacks, 20);
  await d.move(null);
  assert.equal(d.fallbacks, 0);
});
test('long-run summaries retain stalls and expose drift', () => {
  const samples = Array(3600).fill(16);
  samples.fill(32, -120);
  samples[301] = 85;
  const s = pacingStats(samples);
  assert.equal(s.worstMs, 85);
  assert.equal(s.p99Ms, 32);
  assert.equal(s.over50ms, 1);
  assert.equal(s.driftPercent, 100);
  assert.throws(() => pacingStats([1]));
  assert.throws(() => pacingStats(Array(120).fill(NaN)));
});

test('context loss invalidates uploads still waiting for a bitmap', async (t) => {
  const { MaterialTextures } = await import('./gl-textures.js');
  const gate = Promise.withResolvers();
  const gl = {
    getExtension: () => null,
    deleteTexture: () => assert.fail('stale texture deletion'),
  };
  const textures = new MaterialTextures(gl);
  const old = globalThis.createImageBitmap;
  t.after(() => {
    if (old) globalThis.createImageBitmap = old;
    else delete globalThis.createImageBitmap;
  });
  globalThis.createImageBitmap = () => gate.promise;
  const material = { textures: { baseColor: { uri: 'local' } } };
  const upload = textures.prepare({
    entities: [{ material }],
    images: new Map([['local', new Blob()]]),
  });
  let closed = false;
  textures.abandon();
  gate.resolve({
    close() {
      closed = true;
    },
  });
  await assert.rejects(upload, /context lost/);
  assert.equal(closed, true);
  assert.equal(textures.owned.size, 0);
});
