import test from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveResolution, adaptiveFrameCost } from './render-quality.js';
import { AdaptiveDetailController } from './adaptive-detail.js';

function feed(controller, frames, cost) {
  let changed = 0;
  for (let i = 0; i < frames; i++) if (controller.update(cost)) changed++;
  return changed;
}

test('a burst or a single spike on a decision boundary does not resize', () => {
  const q = new AdaptiveResolution();
  for (let i = 0; i < 8; i++) {
    feed(q, 29, 15);
    assert.equal(q.update(100), false);
  }
  assert.equal(q.scale, 1);
  feed(q, 19, 25);
  feed(q, 11, 12);
  assert.equal(q.scale, 1);
  feed(q, 20, 25);
  assert.equal(feed(q, 10, 12), 1);
  assert.equal(q.scale, 0.9);
});

test('recovery needs two headroom windows and is slower than reductions', () => {
  const q = new AdaptiveResolution('performance');
  assert.equal(feed(q, 300, 25), 4);
  assert.equal(q.scale, 0.65);
  assert.equal(feed(q, 30, 6), 0);
  feed(q, 30, 16);
  assert.equal(feed(q, 59, 6), 0);
  assert.ok(q.update(6));
  assert.equal(q.scale, 0.7);
  assert.equal(feed(q, 480, 6), 6);
  assert.equal(q.scale, 1);
});

test('high DPI displays shed pixels from the capped viewport on the first step', () => {
  const q = new AdaptiveResolution('balanced');
  assert.deepEqual(q.dimensions(3840, 2160, 2), {
    width: 2560,
    height: 1440,
    scale: 1,
  });
  feed(q, 30, 28);
  assert.deepEqual(q.dimensions(3840, 2160, 2), {
    width: 2304,
    height: 1296,
    scale: 0.9,
  });
  assert.deepEqual(q.dimensions(1080, 1920, 2), {
    width: 729,
    height: 1296,
    scale: 0.9,
  });
  assert.deepEqual(q.dimensions(0, 0, 2), { width: 1, height: 1, scale: 0.9 });
});

test('fixed output ignores pressure and discards stale decisions across unlocks', () => {
  const q = new AdaptiveResolution('ultra');
  feed(q, 29, 30);
  q.native4K = true;
  assert.equal(feed(q, 240, 36), 0);
  q.native4K = false;
  assert.equal(q.update(36), false);
  q.scale = 0.75;
  q.fixedHeight = 1440;
  assert.equal(feed(q, 240, 5), 0);
  assert.deepEqual(q.dimensions(800, 600), {
    width: 2560,
    height: 1440,
    scale: 1,
  });
  q.fixedHeight = 0;
  assert.deepEqual(q.dimensions(800, 600), {
    width: 600,
    height: 450,
    scale: 0.75,
  });
  feed(q, 29, 30);
  q.resetFeedback();
  assert.equal(q.update(30), false);
});

test('timer data takes precedence over refresh when available and ignores invalid samples', () => {
  const timing = { p95: 6, frameP95: 40, fps: 30 };
  assert.equal(adaptiveFrameCost(timing, 10), 10);
  assert.equal(adaptiveFrameCost(timing, 4), 6);
  assert.equal(adaptiveFrameCost(timing, null), 1000 / 30);
  assert.equal(adaptiveFrameCost(timing, NaN), 1000 / 30);
  assert.equal(adaptiveFrameCost(timing, 0, 1000 / 30), 6);
  assert.equal(adaptiveFrameCost({ p95: 6, frameP95: 16.7 }, undefined), 6);
  assert.equal(adaptiveFrameCost({ p95: NaN }, Infinity), 0);
  const q = new AdaptiveResolution();
  for (const invalid of [0, -1, NaN, Infinity]) feed(q, 60, invalid);
  assert.equal(q.samples, 0);
  assert.throws(() => new AdaptiveResolution('ultra', 0));
  assert.throws(
    () => new AdaptiveResolution('constructor'),
    /Unknown quality profile/,
  );
});

test('screen effects are available only above the adaptive detail threshold', () => {
  const c = new AdaptiveDetailController();
  assert.equal(c.settings().screenSpaceEnabled, true);
  c.configureDevice({ software: true });
  assert.equal(c.settings().screenSpaceEnabled, false);
  c.setMode('balanced');
  assert.equal(c.settings().screenSpaceEnabled, true);
  c.setMode('performance');
  assert.equal(c.settings().screenSpaceEnabled, false);
});

test('the detail and resolution controllers share the same frame budget across modes', () => {
  const c = new AdaptiveDetailController('adaptive', { targetFps: 30 });
  c.setMode('balanced');
  c.setMode('adaptive');
  assert.equal(c.resolution.targetFrameMs, c.targetFrameMs);
  assert.equal(feed(c, 120, 30), 0);
  c.resolution.fixedHeight = 2160;
  assert.equal(feed(c, 120, 50), 0);
  c.resolution.fixedHeight = 0;
  assert.equal(c.settings().resolutionScale, 1);
  assert.equal(c.settings().detailFactor, 1);
  feed(c, 30, 50);
  assert.equal(c.settings().resolutionScale, 0.9);
  assert.ok(c.settings().detailFactor < 1);
});
