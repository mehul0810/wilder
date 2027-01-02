import test from 'node:test';
import assert from 'node:assert/strict';
import { propRadius } from './gpu-props.js';

test('prop culling sphere includes mesh offsets from the instance origin', () => {
  assert.equal(propRadius(new Float32Array([1, 0, 0, -3, 4, 0, 0, 0, 2])), 5);
});

import { PropPool } from './gpu-props.js';
import { streamBudget } from './render-quality.js';
import { kayakWake } from './water-optics.js';

test('idle batches reset indirect counts and reject excess capacity', (t) => {
  const prior = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = {
    STORAGE: 1,
    VERTEX: 2,
    INDIRECT: 4,
    COPY_DST: 8,
    COPY_SRC: 16,
    UNIFORM: 32,
  };
  t.after(() => {
    if (prior) globalThis.GPUBufferUsage = prior;
    else delete globalThis.GPUBufferUsage;
  });
  let destroyed = 0;
  const device = {
    createBuffer() {
      return {
        destroy() {
          destroyed++;
        },
      };
    },
    queue: {
      writeBuffer(buffer, _, values) {
        buffer.values = [...values];
      },
    },
  };
  const pool = new PropPool(320),
    pipeline = {};
  const acquire = (n, size) =>
    pool.acquire(
      device,
      pipeline,
      { positions: [size, 0, 0], indices: { length: size * 3 } },
      new Float32Array(n * 8),
    );
  const a = acquire(4, 3);
  pool.retire(a);
  assert.equal(a.mesh, null);
  assert.equal(a.data, null);
  const b = acquire(3, 1);
  assert.equal(a, b);
  assert.equal(pool.bytes, 0);
  assert.deepEqual(b.radius.values, [1, 3, 0, 0, 0]);
  assert.deepEqual(b.args.values, [3, 0, 0, 0, 0]);
  assert.equal(pool.reused, 1);
  pool.retire(b);
  pool.retire(acquire(2, 1));
  assert.equal(destroyed, 4);
  pool.retire(acquire(9, 1));
  assert.equal(destroyed, 8);
  pool.dispose();
  assert.equal(destroyed, 12);
  assert.equal(pool.bytes, 0);
});
test('low memory hints and software limit streaming costs', () => {
  const low = streamBudget(4, false);
  assert.deepEqual(low, streamBudget(8, true));
  assert.equal(low.geometryBytes, 48 * 1024 ** 2);
  assert.ok(low.idleBytes < streamBudget(8, false).idleBytes);
  assert.equal(streamBudget(undefined, false).geometryBytes, 96 * 1024 ** 2);
});
test('wake follows signed kayak velocity and clears when leaving the kayak', () => {
  const pose = { x: 3, z: 4, speed: 5, yaw: 0 };
  const wake = kayakWake(pose, true);
  assert.deepEqual([...wake], [3, 4, 0, -5]);
  pose.yaw = Math.PI / 2;
  pose.speed = -3;
  assert.equal(kayakWake(pose, true, wake), wake);
  assert.equal(wake[2], -3);
  assert.ok(Math.abs(wake[3]) < 1e-6);
  kayakWake(pose, false, wake);
  assert.equal(Math.hypot(wake[2], wake[3]), 0);
});
