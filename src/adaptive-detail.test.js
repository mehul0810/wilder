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
