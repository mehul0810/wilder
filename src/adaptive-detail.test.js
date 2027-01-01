import test from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveDetailController } from './adaptive-detail.js';

test('adaptive detail sheds quality under sustained frame misses and recovers with headroom', () => {
  const ctrl = new AdaptiveDetailController('adaptive', { targetFps: 60 });
  const initial = ctrl.settings();
  let changed = false;
  for (let i = 0; i < 60; i++) {
    if (ctrl.update(34)) changed = true;
  }
  const lowered = ctrl.settings();
  assert.ok(changed);
  assert.ok(lowered.detailFactor < initial.detailFactor);
  assert.ok(lowered.propDensity <= initial.propDensity);
  assert.ok(lowered.resolutionScale < 1);

  for (let i = 0; i < 200; i++) ctrl.update(4.5);
  const raised = ctrl.settings();
  assert.ok(raised.detailFactor > lowered.detailFactor);
});

test('fixed presets ignore frame-time degradation and validate unknown modes', () => {
  const ultra = new AdaptiveDetailController('ultra');
  for (let i = 0; i < 80; i++) ultra.update(50);
  assert.equal(ultra.settings().detailFactor, 1);
  assert.equal(ultra.settings().viewRadius, 5);
  assert.throws(() => new AdaptiveDetailController('mythic'));
});

test('device budget seeds adaptive mode without overriding manual presets', () => {
  const c = new AdaptiveDetailController();
  const budget = c.configureDevice({
    deviceMemory: 8,
    hardwareConcurrency: 16,
    software: true,
  });
  assert.equal(budget.terrainMiB, 2);
  assert.equal(c.settings().resolutionScale, 0.6);
  assert.equal(c.settings().shadowSize, 1024);
  c.setMode('ultra');
  assert.equal(c.settings().resolutionScale, 1);
  assert.equal(c.settings().shadowSize, 2048);
  c.setMode('adaptive');
  assert.equal(c.settings().resolutionScale, 0.6);
  for (let i = 0; i < 120; i++) c.update(4);
  assert.ok(c.settings().resolutionScale > 0.6);
});
