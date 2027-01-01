import test from 'node:test';
import assert from 'node:assert/strict';
import { intersectsFrustum } from './frustum.js';
import { transform, perspective, multiplyMat4 } from './math3d.js';

const box = new Float32Array([-1, -1, -1, 1, 1, 1]);
test('all clip planes reject separated boxes but retain touching ones', () => {
  for (let axis = 0; axis < 3; axis++)
    for (const sign of [-1, 1]) {
      const offset = [0, 0, 0];
      offset[axis] = sign * 3;
      assert.equal(intersectsFrustum(box, transform(offset, [1, 1, 1])), false);
      assert.equal(intersectsFrustum(box, transform(offset, [-2, 2, 2])), true);
    }
});
test('perspective rejects behind-camera meshes and retains near-plane crossings', () => {
  const visible = (z) =>
    intersectsFrustum(
      box,
      multiplyMat4(perspective(45, 1), transform([0, 0, z], [1, 1, 1])),
    );
  assert.equal(visible(4), false);
  assert.equal(visible(-4), true);
  assert.equal(visible(0), true);
});
