import test from 'node:test';
import assert from 'node:assert/strict';
import { strideAt, solveLimb, walkPose } from './locomotion.js';

test('IK preserves bone lengths at full reach, full fold and off-axis targets', () => {
  for (const [y, z, a, b] of [
    [0, 0, 0.45, 0.45],
    [0, 0, 0.4, 0.3],
    [1, 0, 0.4, 0.3],
    [-0.48, 0.2, 0.31, 0.305],
  ]) {
    for (const side of [1, -1]) {
      const { jointY, jointZ, endY, endZ } = solveLimb(y, z, a, b, side);
      assert.ok(Math.abs(Math.hypot(jointY, jointZ) - a) < 1e-8);
      assert.ok(Math.abs(Math.hypot(endY - jointY, endZ - jointZ) - b) < 1e-8);
    }
  }
  assert.throws(() => solveLimb(1, 0, 0, 0.45));
});
test('walker ramps smoothly through double support and holds both feet while idle', () => {
  let prev = 0;
  for (let i = 0; i <= 2400; i++) {
    const { cycles, speed } = strideAt(i / 100);
    assert.ok(cycles >= prev && cycles - prev <= 0.010001);
    prev = cycles;
    for (const side of [-1, 1]) {
      const { ankleY, arm, pitch } = walkPose(cycles + 0.25, side, speed);
      assert.ok(ankleY - 0.08 >= 0.14 * Math.abs(Math.sin(pitch)) - 1e-8);
      if (speed === 0) {
        assert.equal(ankleY, 0.08);
        assert.equal(arm.endZ, 0.035);
      }
    }
  }
  assert.equal(prev, 21);
  assert.equal(strideAt(21.5).cycles, prev);
});
