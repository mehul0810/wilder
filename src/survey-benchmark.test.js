import test from 'node:test';
import assert from 'node:assert/strict';
import { daylight, computeSunState } from './sky.js';
import { pierLight } from './alpine-light.js';
import { measureSurvey, adapterClass } from './survey-benchmark.js';

test('higher air mass preferentially attenuates blue sunlight', () => {
  const low = daylight(0.1),
    high = daylight(0.8);
  assert.ok(low.direct[2] / low.direct[0] < high.direct[2] / high.direct[0]);
  for (const s of [0, 0.1, 0.8, 1]) {
    const air = daylight(s);
    assert.ok(air.direct.every((x) => x >= 0 && x <= 1));
    assert.ok(
      [...air.zenith, ...air.horizon].every(
        (x) => Number.isFinite(x) && x >= 0,
      ),
    );
  }
  assert.deepEqual(computeSunState(23, 230, true), computeSunState(23, 230));
});

test('the pier receives window light in darkness and caches small sun changes', () => {
  const grid = pierLight(),
    black = [0, 0, 0];
  assert.equal(grid.count, 24);
  const sample = (x, c) =>
    grid.sample([x, 1, 0], c, true, [], true, black).slice(8, 104);
  const dark = sample(0, black);
  assert.ok(dark.some((v) => v > 0));
  assert.deepEqual(sample(0.001, black), dark);
  assert.equal(grid.solves, 1);
  const day = sample(0, [2, 2, 2]);
  assert.ok(day.some((v, i) => v > dark[i]));
  assert.ok(day.every(Number.isFinite));
});

function fixture() {
  const controller = new AbortController();
  const renderer = {
    canvas: { width: 600, height: 300 },
    name: 'webgl2',
    adaptiveResolution: true,
    atmosphere: { volumetric: true },
    renderStats: {
      gpu: 'SwiftShader',
      drawCalls: 20,
      internalSize: [400, 200],
      temporal: true,
    },
  };
  let ticks = 0;
  const args = {
    renderer,
    signal: controller.signal,
    frames: 120,
    progress() {},
    next: async () => ++ticks * 20,
    draw(i) {
      assert.equal(renderer.adaptiveResolution, false);
      renderer.onGpuSample?.(i < 0 ? 100 : 8);
      return { chunksLoaded: 12, residentBytes: 100, scanBytes: 50 };
    },
  };
  return { args, renderer, controller };
}
test('benchmark excludes warmup, separates frame pacing and timer samples, and restores state', async () => {
  const { args, renderer } = fixture();
  const result = await measureSurvey(args);
  assert.equal(result.pacing.frames, 120);
  assert.equal(result.pacing.meanFps, 50);
  assert.equal(result.peakScanGeometryBytes, 50);
  assert.equal(result.gpuTiming, null);
  assert.equal(renderer.adaptiveResolution, true);
  assert.equal(renderer.onGpuSample, undefined);
  renderer.renderStats.gpu = 'Apple M2';
  const device = await measureSurvey(args);
  assert.deepEqual(device.gpuTiming, { samples: 120, medianMs: 8, p95Ms: 8 });
  assert.equal(adapterClass({ gpu: 'WebKit WebGL' }), 'unverified');
  assert.equal(adapterClass({ gpu: 'NVIDIA', software: true }), 'software');
});
test('a cancelled or resized run cannot produce a report', async () => {
  const { args, renderer, controller } = fixture();
  args.progress = () => renderer.canvas.width++;
  await assert.rejects(measureSurvey(args), /resized/);
  args.progress = () => controller.abort();
  await assert.rejects(measureSurvey(args), /abort/i);
  assert.equal(renderer.adaptiveResolution, true);
});
