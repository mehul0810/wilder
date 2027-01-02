import { summarizeSeries } from '../tools/reality-series.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from './engine.js';
import { buildSite, walkPose, plotSize } from './reference-site.js';
import { verticalFov, luminanceError, frameStats } from './reality-metrics.js';

test('metric reference scene has a 100 m square footprint and repeatable transforms', () => {
  const scene = new Scene();
  const pose = buildSite(scene);
  const entities = [...scene.entities.values()];
  assert.equal(plotSize, 100);
  const ground = entities[0].mesh.positions;
  for (const axis of [0, 2]) {
    const values = ground.filter((_, i) => i % 3 === axis);
    assert.equal(Math.max(...values), 50);
    assert.equal(Math.min(...values), -50);
  }
  for (const { mesh } of entities) {
    assert.ok(mesh.positions.every(Number.isFinite));
    assert.ok(mesh.normals.every(Number.isFinite));
    assert.ok(mesh.indices.every((i) => i < mesh.positions.length / 3));
  }
  assert.ok(entities.some((e) => e.material.water));
  assert.ok(entities.some((e) => e.instances?.length));
  function snapshot(t) {
    pose(t);
    return entities.filter((e) => e.modelMatrix).map((e) => [...e.modelMatrix]);
  }
  const initial = snapshot(0);
  assert.ok(initial.length > 0);
  assert.notDeepEqual(initial, snapshot(0.2));
  assert.deepEqual(initial, snapshot(0));
});
test('gait preserves leg lengths, ground clearance and stance contact', () => {
  for (const side of [-1, 1]) {
    for (let i = 0; i < 240; i++) {
      const t = i / 120;
      const { hipY, ankleY, ankleZ, kneeY, kneeZ } = walkPose(t, side);
      assert.ok(Math.abs(Math.hypot(hipY - kneeY, kneeZ) - 0.45) < 1e-8);
      assert.ok(
        Math.abs(Math.hypot(kneeY - ankleY, kneeZ - ankleZ) - 0.45) < 1e-8,
      );
      assert.ok(ankleY >= 0.08);
      if (ankleY === 0.08) {
        const next = walkPose(t + 0.001, side);
        if (next.ankleY === 0.08)
          assert.ok(Math.abs(next.ankleZ - ankleZ + 0.00128) < 1e-8);
      }
    }
  }
});
test('camera gate, matched luminance and frame percentiles', () => {
  assert.equal(verticalFov(10.125), 90);
  assert.throws(() => verticalFov(0));
  const black = [0, 0, 0, 255],
    white = [255, 255, 255, 255];
  assert.equal(luminanceError(white, white), 0);
  assert.equal(luminanceError(black, white), 1);
  assert.throws(() => luminanceError(white, []));
  assert.deepEqual(frameStats([30, 10, 20]), {
    frames: 3,
    medianMs: 20,
    p95Ms: 30,
    meanFps: 50,
  });
});

test('regression CLI recomputes p95 and rejects mismatched reports', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'cedar-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const baseline = join(dir, 'baseline.json'),
    candidate = join(dir, 'candidate.json');
  function save(path, ms, size = [640, 360], options = {}) {
    writeFileSync(
      path,
      JSON.stringify({
        scene: 'cedar-v1',
        view: 'Street',
        camera: { position: [1, 2, 3] },
        sky: { hour: 12 },
        backend: 'webgl2',
        browser: 'test',
        size,
        renderer: { gpu: 'test', software: true },
        intervals: Array(120).fill(ms),
        ...options,
      }),
    );
  }
  function compare() {
    return spawnSync(process.execPath, [
      'tools/compare-reality.js',
      baseline,
      candidate,
      '10',
    ]).status;
  }
  save(baseline, 20);
  save(candidate, 22);
  assert.equal(compare(), 0);
  save(candidate, 23);
  assert.equal(compare(), 1);
  save(candidate, 20, [320, 180]);
  assert.equal(compare(), 2);
  save(candidate, -1);
  assert.equal(compare(), 2);
  const current = { scene: 'cedar-v2', planarWater: true };
  save(baseline, 20, undefined, current);
  save(candidate, 20, undefined, { ...current, planarWater: false });
  assert.equal(compare(), 2);
  save(candidate, 20, undefined, current);
  assert.equal(compare(), 0);
  const lighting = (softShadows, bounceSamples) => ({
    scene: 'cedar-v3',
    planarWater: true,
    renderer: { gpu: 'test', software: true, softShadows, bounceSamples },
  });
  save(baseline, 20, undefined, lighting(true, 16));
  for (const [soft, samples, status] of [
    [false, 16, 2],
    [true, 0, 2],
    [true, 16, 0],
    [true, undefined, 2],
  ]) {
    save(candidate, 20, undefined, lighting(soft, samples));
    assert.equal(compare(), status);
  }
  const road = { ...lighting(true, 16), scene: 'cedar-v4', asphaltMaps: true };
  save(baseline, 20, undefined, road);
  save(candidate, 20, undefined, { ...road, asphaltMaps: false });
  assert.equal(compare(), 2);
  save(candidate, 20, undefined, road);
  assert.equal(compare(), 0);

  const city = {
    ...road,
    scene: 'cedar-v5',
    weather: 'rain',
    resolve: 'up',
    city: true,
    districtBytes: 512,
    renderer: {
      ...road.renderer,
      internalSize: [427, 240],
      temporal: true,
      transmission: true,
    },
  };
  save(baseline, 20, undefined, city);
  for (const change of [
    { weather: 'clear' },
    { city: false },
    { resolve: 'taa' },
    { districtBytes: 500 },
    { renderer: { ...city.renderer, temporal: false } },
  ]) {
    save(candidate, 20, undefined, { ...city, ...change });
    assert.equal(compare(), 2);
  }
  for (const run of [
    city,
    {
      ...city,
      backend: 'webgpu',
      resolve: 'off',
      renderer: { gpu: 'test', software: true, softShadows: true },
    },
  ]) {
    save(baseline, 20, undefined, run);
    save(candidate, 20, undefined, run);
    assert.equal(compare(), 0);
  }

  const sustained = {
    ...city,
    scene: 'cedar-v6',
    frames: 3600,
    deviceLabel: 'test device',
    pixelRatio: 2,
    streaming: { peakBytes: 512, uploads: 5, evictions: 5, fallbackLots: 0 },
    intervals: Array(3600).fill(16),
  };
  save(baseline, 20, undefined, sustained);
  for (const [change, expected] of [
    [{}, 0],
    [{ frames: 120 }, 2],
    [{ deviceLabel: 'other' }, 2],
    [{ streaming: { ...sustained.streaming, fallbackLots: 1 } }, 2],
    [{ intervals: Array(3600).fill(19) }, 1],
  ]) {
    save(candidate, 20, undefined, { ...sustained, ...change });
    assert.equal(compare(), expected);
  }

  const detail = {
    enabled: true,
    probes: 24,
    peakClusters: 8,
    peakGeometryBytes: 38400,
    peakTiles: 64,
    atlasBytes: 303552,
    batches: 2,
    tiles: 64,
  };
  const virtual = {
    ...sustained,
    scene: 'cedar-v7',
    detail,
    renderer: { ...city.renderer, probes: 24 },
  };
  save(baseline, 20, undefined, virtual);
  for (const [change, expected] of [
    [{}, 0],
    [{ enabled: false }, 2],
    [{ probes: 0 }, 2],
    [{ peakTiles: -1 }, 2],
    [{ tiles: 65 }, 2],
  ]) {
    save(candidate, 20, undefined, {
      ...virtual,
      detail: { ...detail, ...change },
    });
    assert.equal(compare(), expected);
  }

  const lounge = { ...virtual, scene: 'cedar-v8', lamps: true };
  save(baseline, 20, undefined, lounge);
  for (const [lamps, expected] of [
    [true, 0],
    [false, 2],
    [undefined, 2],
  ]) {
    save(candidate, 20, undefined, { ...lounge, lamps });
    assert.equal(compare(), expected);
  }

  const high = {
    ...lounge,
    scene: 'cedar-v9',
    native4K: true,
    resolve: 'off',
    sky: { hour: 12, compensationEV: 0 },
    detail: { ...detail, probes: 32 },
    renderer: {
      ...lounge.renderer,
      probes: 32,
      temporal: false,
      internalSize: [3840, 2160],
    },
  };
  save(baseline, 20, [3840, 2160], high);
  for (const [change, expected] of [
    [{}, 0],
    [{ native4K: false }, 2],
    [{ resolve: 'up' }, 2],
    [{ sky: { hour: 12, compensationEV: 1 } }, 2],
    [{ renderer: { ...high.renderer, internalSize: [2560, 1440] } }, 2],
  ]) {
    save(candidate, 20, [3840, 2160], { ...high, ...change });
    assert.equal(compare(), expected);
  }

  const cinema = {
    ...high,
    scene: 'cedar-v10',
    shutter: false,
    camera: { position: [1, 2, 3], aperture: 1.4, focus: 2 },
    sky: { ...high.sky, shaftFog: true },
    renderer: { ...high.renderer, software: false, gpu: 'Fixture adapter' },
  };
  const layers = {
    ...cinema,
    scene: 'cedar-v11',
    polish: true,
    objects: false,
  };
  save(baseline, 20, [3840, 2160], layers);
  for (const [changes, status] of [
    [{}, 0],
    [{ polish: false }, 2],
    [{ objects: true }, 2],
    [{ objects: undefined }, 2],
    [{ polish: 1 }, 2],
  ]) {
    save(candidate, 20, [3840, 2160], { ...layers, ...changes });
    assert.equal(compare(), status);
  }
  const up = {
    ...layers,
    scene: 'cedar-v12',
    backend: 'webgpu',
    native4K: false,
    resolve: 'up',
    renderer: {
      ...layers.renderer,
      internalSize: [2560, 1440],
      temporal: true,
    },
  };
  save(baseline, 20, [3840, 2160], up);
  for (const [change, expected] of [
    [{}, 0],
    [{ temporal: false }, 2],
    [{ internalSize: [3840, 2160] }, 2],
    [{ internalSize: undefined }, 2],
  ]) {
    save(candidate, 20, [3840, 2160], {
      ...up,
      renderer: { ...up.renderer, ...change },
    });
    assert.equal(compare(), expected);
  }
  for (const [probes, expected] of [
    [48, 0],
    [32, 2],
  ]) {
    const run = {
      ...up,
      scene: 'cedar-v13',
      detail: { ...up.detail, probes },
      renderer: { ...up.renderer, probes },
    };
    save(baseline, 20, [3840, 2160], run);
    save(candidate, 20, [3840, 2160], run);
    assert.equal(compare(), expected);
  }
  const visibility = {
    ...up,
    scene: 'cedar-v14',
    feedback: true,
    occlusion: true,
    renderer: { ...up.renderer, probes: 48 },
    detail: { ...up.detail, probes: 48 },
  };
  save(baseline, 20, [3840, 2160], visibility);
  for (const [change, status] of [
    [{}, 0],
    [{ feedback: false }, 2],
    [{ occlusion: false }, 2],
    [{ feedback: undefined }, 2],
  ]) {
    save(candidate, 20, [3840, 2160], { ...visibility, ...change });
    assert.equal(compare(), status);
  }
  const temporal = { ...visibility, scene: 'cedar-v15' };
  save(candidate, 20, [3840, 2160], temporal);
  assert.equal(compare(), 2);
  save(baseline, 20, [3840, 2160], temporal);
  assert.equal(compare(), 0);
  const streamed = { ...temporal, scene: 'cedar-v16' };
  save(candidate, 20, [3840, 2160], streamed);
  assert.equal(compare(), 2);
  save(baseline, 20, [3840, 2160], streamed);
  assert.equal(compare(), 0);
  const articulated = { ...streamed, scene: 'cedar-v17' };
  save(candidate, 20, [3840, 2160], articulated);
  assert.equal(compare(), 2);
  save(baseline, 20, [3840, 2160], articulated);
  assert.equal(compare(), 0);
  const third = join(dir, 'third.json');
  const series = () =>
    spawnSync(process.execPath, [
      'tools/compare-reality.js',
      '--series',
      baseline,
      candidate,
      third,
    ]);
  save(baseline, 20, [3840, 2160], cinema);
  save(candidate, 20, [3840, 2160], { ...cinema, shutter: true });
  assert.equal(compare(), 2);
  save(candidate, 20, [3840, 2160], {
    ...cinema,
    intervals: Array(3600).fill(18),
  });
  assert.equal(compare(), 1);
  save(third, 20, [3840, 2160], cinema);
  assert.equal(series().status, 2);
  save(third, 20, [3840, 2160], { ...cinema, intervals: Array(3600).fill(17) });
  assert.equal(series().status, 0);
  const context = {
    deviceLabel: 'test',
    frames: 3600,
    software: false,
    gpu: 'Fixture adapter',
  };
  const runs = [18, 16, 17].map((p95Ms) => ({
    context,
    stats: { p95Ms },
    intervals: [p95Ms],
  }));
  assert.equal(summarizeSeries(runs).medianP95Ms, 17);
  assert.equal(summarizeSeries(runs).worstP95Ms, 18);
  assert.throws(() => summarizeSeries(runs.slice(1)), /three/);
  assert.throws(
    () =>
      summarizeSeries(
        runs.map((run) => ({
          ...run,
          context: { ...context, software: true },
        })),
      ),
    /physical adapter/,
  );
  save(baseline, 20, [3840, 2160], {
    ...cinema,
    renderer: { ...cinema.renderer, software: true },
  });
  assert.equal(series().status, 2);
});
