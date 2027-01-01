import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSunState, TIME_PRESETS } from './sky.js';

test('computeSunState yields normalized directions and distinct day/night lighting', () => {
  const noon = computeSunState(TIME_PRESETS.noon);
  const golden = computeSunState(TIME_PRESETS.golden);
  const night = computeSunState(TIME_PRESETS.night);

  for (const s of [noon, golden, night]) {
    const len = Math.hypot(...s.sunDir);
    assert.ok(Math.abs(len - 1) < 1e-6);
    assert.ok(s.lightColor.every(Number.isFinite));
    assert.ok(s.zenith.every(Number.isFinite));
    assert.ok(s.horizon.every(Number.isFinite));
    assert.ok(s.exposure > 0);
  }
  assert.ok(noon.sunDir[1] > golden.sunDir[1]);
  assert.ok(night.sunDir[1] < 0);
  assert.ok(night.nightFactor > 0.8);
  assert.ok(golden.horizonGlow > noon.horizonGlow);
});
