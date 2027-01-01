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
