import { InstanceVisibility } from './instance-visibility.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { lookAt, transform, perspective, multiplyMat4 } from './math3d.js';
import { waterRegion, reflectedView, croppedFrustum } from './planar-water.js';
import { LightBlockers, maxBlockers } from './local-light.js';
import { PostProcessor } from './postprocess.js';

test('mirror preserves screen alignment at the surface and reverses eye height', () => {
  const eye = [14, 1.35, 11],
    view = lookAt(eye, [5, 1.55, -3]),
    level = 0.21;
  const mirror = reflectedView(view, eye, level);
  assert.ok(Math.abs(mirror.eye[1] + 0.93) < 1e-6);
  const project = (view, y) =>
    multiplyMat4(view, transform([5, y, 4])).slice(12);
  for (const y of [level, 1, 4]) {
    const a = project(view, y),
      b = project(mirror.view, 2 * level - y);
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-5));
  }
});
test('reflection scissor includes filter margin and rejects invisible pools', () => {
  const vp = multiplyMat4(
    perspective(90, 1, 0.25, 100),
    lookAt([0, 1, 0], [0, 1, -1]),
  );
  const pool = { min: [-1, 0, -6], max: [1, 0, -4] };
  const [x, y, w, h] = waterRegion(pool, vp, 400, 400);
  assert.ok(x < 150 && x + w > 250 && w < 160);
  assert.ok(y < 150 && y + h > 167 && h < 60);
  assert.equal(
    waterRegion({ min: [-1, 0, 1], max: [1, 0, 4] }, vp, 400, 400),
    null,
  );
  assert.deepEqual(
    waterRegion({ ...pool, max: [1, 0, 1] }, vp, 400, 400),
    [0, 0, 400, 400],
  );
});
test('light proxy updates share storage and respect the uniform budget', () => {
  const boxes = new LightBlockers();
  assert.throws(() => boxes.add([0, 0, 0], [1, 1, 0], 0.5, 0.5), RangeError);
  for (let i = 0; i < maxBlockers; i++) {
    const center = boxes.add([i, 0, 0], [2, 2, 2], 1, 0.9);
    center[1] = 2;
    assert.equal(boxes.centers[4 * i + 1], 2);
    assert.equal(boxes.extents[4 * i], 1);
  }
  assert.throws(() => boxes.add([1, 1, 1], [1, 1, 1], 1, 1), RangeError);
});
test('reflection depth attaches once and falls back cleanly if unsupported', () => {
  for (const complete of [true, false]) {
    let created = 0,
      deleted = 0,
      attachment;
    const gl = {
      FRAMEBUFFER_COMPLETE: 1,
      checkFramebufferStatus: () => Number(complete),
      createRenderbuffer: () => ++created,
      deleteRenderbuffer: () => deleted++,
      framebufferRenderbuffer: (_a, _b, _c, value) => {
        attachment = value;
      },
      bindFramebuffer() {},
      bindRenderbuffer() {},
      renderbufferStorage() {},
      viewport() {},
    };
    const post = Object.assign(Object.create(PostProcessor.prototype), {
      gl,
      targets: { bloomB: { complete: true, width: 128, height: 72 } },
    });
    assert.equal(post.bindReflection(), complete);
    assert.equal(post.bindReflection(), complete);
    assert.equal(attachment, complete ? 1 : null);
    assert.equal(created, 1);
    post.deleteTarget(post.targets.bloomB);
    assert.equal(deleted, 1);
  }
});

test('compaction keeps rotation and wind margins and uses a distinct reflected frustum', () => {
  const mesh = { positions: new Float32Array([0, 0, 0, 0, 1, 0.1]) };
  const data = new Float32Array([
    -0.5, 0, 0, 1, 0, 1, 1, 1, 0.5, 0, 0, 1, 0, 1, 1, 1, 1.25, 0, 0, 1, 0, 1, 1,
    1,
  ]);
  const visible = new InstanceVisibility(mesh, data);
  const vp = transform();
  assert.ok(visible.update(vp, 0));
  assert.equal(visible.count, 2);
  assert.equal(visible.update(vp, 0), false);
  assert.ok(visible.update(vp, 1));
  assert.equal(visible.count, 3);
  assert.ok(visible.update(croppedFrustum(vp, [50, 0, 50, 100], 100, 100), 0));
  assert.equal(visible.count, 1);
  assert.equal(visible.visible[0], 0.5);
  assert.equal(data[0], -0.5);
});
