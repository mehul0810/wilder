import test from 'node:test';
import assert from 'node:assert/strict';
import { setReflectiveTarget } from './reflective-shadow.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { transform } from './math3d.js';

function device(complete) {
  const calls = { created: 0, deleted: 0 };
  const gl = {
    FRAMEBUFFER_COMPLETE: 1,
    COLOR_ATTACHMENT0: 2,
    NONE: 0,
    bindFramebuffer: (_, fb) => (calls.bound = fb),
    framebufferTexture2D: (_a, _b, _c, tex) => (calls.attached = tex),
    drawBuffers: ([v]) => (calls.output = v),
    createTexture: () => ++calls.created,
    deleteTexture: () => calls.deleted++,
    bindTexture() {},
    texParameteri() {},
    texStorage2D: (_a, _b, _c, w, h) => (calls.size = [w, h]),
    checkFramebufferStatus: () => Number(complete),
  };
  return { gl, calls };
}
test('reflective shadow storage follows the toggle without per-frame churn', () => {
  const { gl, calls } = device(true);
  const target = { framebuffer: {} };
  setReflectiveTarget(gl, target, 1024, false);
  assert.equal(calls.created, 0);
  setReflectiveTarget(gl, target, 1024, true);
  setReflectiveTarget(gl, target, 1024, true);
  assert.deepEqual(calls.size, [1024, 1024]);
  assert.equal(calls.created, 1);
  assert.equal(calls.attached, target.flux);
  assert.equal(calls.output, gl.COLOR_ATTACHMENT0);
  setReflectiveTarget(gl, target, 1024, false);
  assert.equal(calls.deleted, 1);
  assert.equal(calls.attached, null);
  assert.equal(calls.output, gl.NONE);
  assert.equal(calls.bound, null);
});
test('incomplete bounce attachment restores depth-only shadows and avoids retrying', () => {
  const { gl, calls } = device(false);
  const target = { framebuffer: {} };
  for (let i = 0; i < 3; i++) setReflectiveTarget(gl, target, 2048, true);
  assert.equal(calls.created, 1);
  assert.equal(calls.deleted, 1);
  assert.equal(calls.attached, null);
  assert.equal(calls.output, gl.NONE);
  assert.equal(target.unsupported, true);
  assert.equal(calls.bound, null);
});
test('off-camera static casters survive independent cascade culling', () => {
  const renderer = new WebGL2Renderer();
  const e = {
    mesh: { positions: new Float32Array([0, 0, 0, 0.1, 0.1, 0.1]) },
    material: {},
    instances: new Float32Array([3, 0, 0, 1, 0, 1, 1, 1]),
  };
  const main = renderer.visibleInstances(e, transform(), 'main');
  const near = renderer.visibleInstances(
    e,
    transform([-3, 0, 0]),
    'nearShadow',
  );
  const far = renderer.visibleInstances(
    e,
    transform([0, 0, 0], [0.2, 0.2, 0.2]),
    'farShadow',
  );
  assert.equal(main.count, 0);
  assert.equal(near.count, 1);
  assert.equal(far.count, 1);
  assert.notEqual(near.visible, far.visible);
});
