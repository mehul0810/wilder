import test from 'node:test';
import assert from 'node:assert/strict';
import { playerBaseline } from './player-baseline.js';
import { profileWorld } from './world-profile.js';
import { worldProject } from './world-project.js';

test('authored benchmark tracks all five passes and requires consistent timer-backed device reports', async () => {
  // Synthetic callbacks exercise validation only. No benchmark files are written.
  const renderer = {
    name: 'webgpu',
    renderStats: {
      gpu: 'Intel test fixture',
      internalSize: [1920, 1080],
      drawCalls: 5,
      skinning: { dispatches: 1, vertices: 7 },
      blendedDraws: 2,
    },
    canvas: { width: 1920, height: 1080 },
    atmosphere: {},
  };
  const scans = {
    tiles: [{}],
    pages: new Map([[0, {}]]),
    failed: new Set(),
    geometryBytes: 16,
    bytes: 4,
    network: { requests: 1, aborts: 0, bytes: 4 },
  };
  let tick = 0;
  const cuts = [];
  const stage = {
    scans,
    assets: new Map(),
    renderer,
    stats: () => ({ residentBytes: 1, chunksLoaded: 1 }),
    submit(doc, pose, playing) {
      if (!playing) cuts.push(pose.time);
      renderer.onGpuSample?.(2);
    },
  };
  const result = await profileWorld(stage, worldProject(), {
    build: 'test',
    browser: 'fixture',
    frames: 3600,
    signal: new AbortController().signal,
    progress() {},
    next: async () => ++tick * 16,
  });
  assert.deepEqual(cuts, [0, 0, 0, 0, 0]);
  assert.equal(result.streaming.peakPages, 1);
  assert.equal(result.peakScanGeometryBytes, 16);
  assert.equal(result.peakSkinning.vertices, 7);
  assert.equal(result.timerScope, 'skinning-through-presentation');
  assert.equal(result.peakBlendedDraws, 2);
  const config = {
    device: 'fixture',
    backend: 'webgpu',
    height: 1080,
    scan: true,
  };
  const compare = (r) => playerBaseline([result, r, result], config);
  assert.throws(() => playerBaseline([result], config));
  assert.equal(compare(result).medianGpuP95Ms, 2);
  for (const invalid of [
    { adapter: 'Intel SwiftShader' },
    { classification: 'unverified' },
    { build: 'other' },
    { browser: 'other' },
    { internal: [1280, 720] },
    { streaming: { ...result.streaming, pending: true } },
    { gpuCoverage: 0 },
    { gpuTiming: null },
    {
      legs: result.legs.map((leg, i) =>
        i === 2
          ? { ...leg, gpuTiming: { ...leg.gpuTiming, samples: 35 } }
          : leg,
      ),
    },
  ]) {
    const report = compare({ ...result, ...invalid });
    assert.equal(report.eligible, false);
    assert.equal(report.medianGpuP95Ms, null);
  }
});
