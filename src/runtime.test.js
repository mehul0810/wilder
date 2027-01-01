import test from 'node:test';
import assert from 'node:assert/strict';
import { FixedStepLoop, ResourceScope } from './runtime.js';

test('fixed step loop bounds catch-up work', () => {
  let updates = 0, renders = 0, queued;
  const old = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => { queued = cb; };
  try {
    const loop = new FixedStepLoop({ update: () => updates++, render: () => renders++, now: () => 1 });
    loop.start(); queued(100); queued(1000);
    assert.equal(updates, 5); assert.equal(renders, 2);
    loop.stop();
  } finally { globalThis.requestAnimationFrame = old; }
});

test('resource scope disposes owned resources once', () => {
  const scope = new ResourceScope(); let disposed = 0;
  scope.own({ dispose() { disposed++; } }); scope.dispose(); scope.dispose();
  assert.equal(disposed, 1);
});

test('frame cadence is independent of CPU render time and catch-up limits', (t) => {
  let queued, clock = 0;
  const old = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => { queued = cb; };
  t.after(() => { globalThis.requestAnimationFrame = old; });
  const loop = new FixedStepLoop({
    update() {}, render() { clock += 2; }, now: () => clock,
  });
  loop.start();
  queued(0);
  queued(20);
  assert.deepEqual(loop.metrics(), { fps: 50, frameP95: 20, p95: 2 });
  queued(1000);
  assert.deepEqual(loop.metrics(), { fps: 2, frameP95: 980, p95: 2 });
  for (let i = 1; i <= 120; i++) queued(1000 + i * 10);
  assert.deepEqual(loop.metrics(), { fps: 100, frameP95: 10, p95: 2 });
  loop.stop();
  loop.start();
  queued(5000);
  assert.equal(loop.metrics().fps, 0);
  loop.stop();
});
