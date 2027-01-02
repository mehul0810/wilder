import test from 'node:test';
import assert from 'node:assert/strict';
import { TileCache, address, capacity } from './virtual-texture.js';
import { PageFeedback, feedbackBytes } from './gpu-feedback.js';
import { pyramidSize } from './gpu-occlusion.js';
import { placeProbeCells } from './probe-placement.js';
import { createPbrMaterial } from './material.js';

test('odd-sized depth buffers allocate complete workgroups', () => {
  assert.equal(pyramidSize(1, 1), 68);
  assert.equal(pyramidSize(17, 33), 6 * 68);
  assert.equal(pyramidSize(3840, 2160), 2203200);
});

test('feedback promotes a missing fine tile, retains coarse coverage and ignores stale demand', () => {
  const cache = new TileCache();
  const visible = [{ id: 19, pixels: 700 }];
  cache.update(visible, 64);
  const key = address(19, 2, 7, 7);
  assert.ok(!cache.slots.has(key));
  const bits = new Uint32Array(feedbackBytes / 4);
  bits[key >>> 5] |= 1 << (key & 31);
  cache.acceptFeedback(bits);
  bits.fill(0);
  assert.equal(cache.sampled, 1);
  const initial = cache.uploads;
  cache.update(visible, 1);
  assert.equal(cache.uploads, initial + 1);
  assert.equal(cache.slots.size, capacity);
  assert.ok(cache.slots.has(key));
  assert.ok(cache.slots.has(address(19, 0, 1, 1)));
  cache.update([{ id: 1, pixels: 80 }], 8);
  assert.ok(!cache.slots.has(key));
  assert.equal(cache.slots.size, 4);
});

test('an asynchronous readback cannot mutate a replacement cache', async () => {
  const old = new TileCache(),
    next = new TileCache();
  let reads = 0;
  const gate = Promise.withResolvers();
  const feedback = Object.assign(Object.create(PageFeedback.prototype), {
    readback: {
      mapAsync: () => gate.promise,
      unmap() {},
      getMappedRange() {
        reads++;
        return new ArrayBuffer(feedbackBytes);
      },
    },
  });
  const encoder = { clearBuffer() {} };
  const saved = globalThis.GPUMapMode;
  globalThis.GPUMapMode = { READ: 1 };
  try {
    assert.ok(feedback.begin(encoder, old));
    const pending = feedback.collect();
    assert.equal(feedback.begin(encoder, next), false);
    gate.resolve();
    await pending;
    assert.equal(feedback.busy, false);
    assert.equal(reads, 0);
    assert.equal(old.feedback, null);
    assert.equal(next.feedback, undefined);
    assert.ok(feedback.begin(encoder, next));
  } finally {
    if (saved === undefined) delete globalThis.GPUMapMode;
    else globalThis.GPUMapMode = saved;
  }
});

test('room placement handles a doorway, small furniture and a reserved primary cell', () => {
  const bounds = { min: [0, 0, 0], max: [10, 3, 8] };
  const wall = { min: [4.9, 0, 0], max: [5.1, 3, 6] };
  const chair = { min: [6, 0, 3], max: [7, 1, 4] };
  const cells = placeProbeCells(bounds, [chair, wall], [2, 1, 4]);
  assert.equal(cells.length, 1);
  assert.ok(cells[0].center[0] - cells[0].half[0] >= 5.09);
  assert.equal(placeProbeCells(bounds, [], [2, 1, 4]).length, 0);
  assert.throws(
    () => placeProbeCells(bounds, [{ ...wall, max: [0, 0, 0] }], [2, 1, 4]),
    RangeError,
  );
});

test('skin wrap is bounded and material defaults stay opaque', () => {
  assert.equal(createPbrMaterial().skin, 0);
  assert.equal(createPbrMaterial({ foliage: true }).foliage, true);
  assert.throws(() => createPbrMaterial({ skin: 1.1 }), RangeError);
});
