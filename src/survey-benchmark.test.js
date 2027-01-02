import test from 'node:test';
import assert from 'node:assert/strict';
import { stations, launch, advance } from './survey.js';
import { daylight, computeSunState } from './sky.js';
import { pierLight } from './alpine-light.js';
import {
  measureSurvey,
  adapterClass,
  baseline,
  timingIssue,
} from './survey-benchmark.js';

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
  assert.equal(result.gpuCoverage, 0);
  assert.equal(renderer.adaptiveResolution, true);
  assert.equal(renderer.onGpuSample, undefined);
  renderer.renderStats.gpu = 'Apple M2';
  const device = await measureSurvey(args);
  assert.deepEqual(device.gpuTiming, { samples: 120, medianMs: 8, p95Ms: 8 });
  assert.equal(adapterClass({ gpu: 'WebKit WebGL' }), 'unverified');
  assert.equal(adapterClass({ gpu: 'NVIDIA', software: true }), 'software');
});
test('screen effects are identified in reports and failed captures invalidate them', async () => {
  const { args, renderer } = fixture();
  renderer.screenReflections = true;
  renderer.contactShadows = true;
  const r = await measureSurvey(args);
  assert.equal(r.scene, 'glass-tarn-v10');
  assert.equal(r.screenReflections, true);
  assert.equal(r.contactShadows, true);
  renderer.renderStats.reflectionCaptureFailed = true;
  await assert.rejects(measureSurvey(args), /reflection capture/);
  assert.equal(renderer.adaptiveResolution, true);
  assert.equal(renderer.onGpuSample, undefined);
});
test('a cancelled or resized run cannot produce a report', async () => {
  const { args, renderer, controller } = fixture();
  args.progress = () => renderer.canvas.width++;
  await assert.rejects(measureSurvey(args), /resized/);
  args.progress = () => controller.abort();
  await assert.rejects(measureSurvey(args), /abort/i);
  assert.equal(renderer.adaptiveResolution, true);
});

test('each measured interval belongs to the frame that produced it', async () => {
  const { args } = fixture();
  args.draw = (i) => ({
    leg: i < 40 ? 'West' : 'East',
    pageUploads: 2,
    groupChanges: 1,
    chunksLoaded: 1,
    residentBytes: 1,
    scanBytes: 0,
  });
  const r = await measureSurvey(args);
  assert.deepEqual(
    r.legs.map((l) => [
      l.name,
      l.frames,
      l.pageUploads,
      l.groupChanges,
      l.p95Ms,
    ]),
    [
      ['West', 40, 80, 40, 20],
      ['East', 80, 160, 80, 20],
    ],
  );
});
test('baseline requires comparable full routes and gates pacing claims on hardware timers', () => {
  const runs = [15, 32, 16].map((p95Ms) => ({
    classification: 'hardware-reported',
    adapter: 'Apple M2',
    output: [1920, 1080],
    gpuTiming: { samples: 300, medianMs: 9, p95Ms: 11 },
    legs: [...stations.map((s) => s.name), 'Docked'].map((name) => ({
      name,
      frames: 600,
      gpuTiming: { samples: 50, medianMs: 9, p95Ms: 11 },
    })),
    pacing: { frames: 3600, p95Ms },
  }));
  assert.equal(baseline(runs).medianP95Ms, 16);
  assert.equal(baseline(runs).targetHz, 30);
  assert.throws(() => baseline(runs.slice(1)));
  for (const flag of ['screenReflections', 'contactShadows']) {
    assert.throws(
      () => baseline([{ ...runs[0], [flag]: true }, ...runs.slice(1)]),
      /Inconsistent/,
    );
  }
  const r = runs[0];
  assert.match(timingIssue({ ...r, adapter: 'SwiftShader' }), /adapter/);
  assert.match(timingIssue({ ...r, legs: r.legs.slice(1) }), /Incomplete/);
  assert.match(
    timingIssue({ ...r, gpuTiming: { ...r.gpuTiming, samples: 1 } }),
    /Insufficient/,
  );
  assert.match(
    timingIssue({ ...r, gpuTiming: { ...r.gpuTiming, samples: 299 } }),
    /counts/,
  );
  r.legs[2].gpuTiming.samples = 1;
  assert.equal(baseline(runs).targetHz, null);
  assert.match(baseline(runs).issues[0], /Glacier Wall/);
  r.legs[2].gpuTiming.samples = 50;
  runs[0].classification = 'software';
  assert.equal(baseline(runs).targetHz, null);
  runs[0].classification = 'hardware-reported';
  runs[0].gpuTiming = null;
  assert.equal(baseline(runs).eligible, false);
  runs[0].output = [1280, 720];
  assert.throws(() => baseline(runs), /Inconsistent/);
});

test('WebGPU instance pool report excludes allocations during warmup', async () => {
  const { renderer, args } = fixture();
  renderer.name = 'webgpu';
  const stats = renderer.renderStats;
  stats.propAllocations = 10;
  stats.propReuses = 8;
  const draw = args.draw;
  args.draw = (i) => {
    stats.propAllocations++;
    stats.propReuses += 2;
    stats.idlePropBytes = i < 0 ? 1024 : i;
    return draw(i);
  };
  assert.deepEqual((await measureSurvey(args)).instancePool, {
    allocations: 120,
    reuses: 240,
    peakIdleBytes: 119,
  });
});

test('late timer samples stay with the submitting leg and exclude warmup', async () => {
  const { args, renderer } = fixture();
  renderer.renderStats.gpu = 'Intel Iris';
  const pending = [];
  let time = 0;
  args.now = () => time;
  args.draw = (i) => {
    const leg = i < 40 ? 'West' : 'East';
    time += i < 0 ? 500 : leg === 'West' ? 3 : 6;
    const sample = renderer.onGpuSample;
    if (sample) pending.push(() => sample(leg === 'West' ? 7 : 9));
    if (i === 119) pending.reverse().forEach((fn) => fn());
    return { leg, chunksLoaded: 2, residentBytes: 100, scanBytes: 0 };
  };
  const r = await measureSurvey(args);
  assert.deepEqual(r.submissionTiming, { samples: 120, medianMs: 6, p95Ms: 6 });
  assert.deepEqual(
    r.legs.map((l) => [
      l.name,
      l.submissionTiming.p95Ms,
      l.gpuTiming.samples,
      l.gpuTiming.medianMs,
    ]),
    [
      ['West', 3, 40, 7],
      ['East', 6, 80, 9],
    ],
  );
  renderer.renderStats.software = true;
  const software = await measureSurvey(args);
  assert.equal(software.gpuTiming, null);
  assert.ok(software.legs.every((l) => l.gpuTiming === null));
});

test('a full guided route assigns sparse timer results to all five stations and docking', async () => {
  const { args, renderer } = fixture();
  const state = launch();
  renderer.renderStats.gpu = 'Apple M2';
  args.frames = 3600;
  args.draw = (i) => {
    const leg = stations[state.index]?.name ?? 'Docked';
    if (i >= 0) advance(state, { guided: true }, 1 / 60);
    if (i % 10 === 0) renderer.onGpuSample?.(7);
    return { leg, chunksLoaded: 0, residentBytes: 0, scanBytes: 0 };
  };
  const report = await measureSurvey(args);
  assert.equal(report.gpuCoverage, 0.1);
  assert.equal(report.timerScope, 'render-query');
  assert.equal(report.legs.at(-1).name, 'Docked');
  assert.equal(timingIssue(report), null);
  const docked = report.legs.at(-1);
  docked.gpuTiming.samples = Math.ceil(docked.frames * 0.05) - 1;
  assert.match(timingIssue(report), /Docked/);
});

test('endurance reports preserve every pass and withhold drift for short or unverified series', async () => {
  const { endurance, continueEndurance } =
    await import('./survey-benchmark.js');
  const make = (p95Ms) => ({
    classification: 'hardware-reported',
    adapter: 'Apple M2',
    backend: 'webgpu',
    pacing: { frames: 3600, p95Ms, elapsedMs: 60000 },
    gpuTiming: { samples: 360, medianMs: 6, p95Ms: p95Ms / 2 },
    legs: [...stations.map((s) => s.name), 'Docked'].map((name) => ({
      name,
      frames: 600,
      p95Ms,
      gpuTiming: { samples: 60, medianMs: 6, p95Ms: p95Ms / 2 },
    })),
  });
  const runs = [16, 16, 17, 20, 20].map(make);
  assert.ok(continueEndurance(runs.slice(0, 4)));
  assert.ok(!continueEndurance(runs));
  const r = endurance(runs);
  assert.equal(r.frames, 18000);
  assert.equal(r.targetHz, 30);
  assert.equal(r.gpuDriftPercent, 25);
  assert.equal(r.pacingDriftPercent, 25);
  assert.equal(r.worstLegP95Ms[0].p95Ms, 20);
  const short = runs.map((v) => ({
    ...v,
    pacing: { ...v.pacing, elapsedMs: 15000 },
  }));
  assert.ok(continueEndurance(short));
  const cap = [...short, ...short, ...short];
  assert.ok(!continueEndurance(cap));
  assert.equal(endurance(cap).targetHz, null);
  runs[2].classification = 'software';
  assert.equal(endurance(runs).gpuDriftPercent, null);
  assert.throws(
    () => endurance([...runs, { ...make(18), scanPlacement: { scale: 2 } }]),
    /Inconsistent/,
  );
});
