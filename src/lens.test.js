import assert from 'node:assert/strict';
import test from 'node:test';
import { lensFrame, lensGain } from './cinematic.js';
import { multiplyMat4, lookAt, perspective } from './math3d.js';

test('circle of confusion scales with width, aperture and focus', () => {
  const gain = lensGain(50, 2, 2, 3840);
  assert.equal(gain, lensGain(50, 2, 1, 1920));
  assert.ok(Math.abs(gain - 34.188) < 0.001);
  assert.ok(gain > lensGain(50, 4, 2, 3840));
  assert.throws(() => lensGain(50, 0.05, 2, 3840));
  assert.throws(() => lensGain(50, 2, 0, 3840));
  assert.equal(lensFrame({}, 800, 450, 0.25, 210), null);
});
test('shutter reprojects the current clip into an earlier pose without frame history', () => {
  const eye = { position: [1, 2, 3], target: [0, 0, 0], fov: 60 };
  const earlier = { ...eye, position: [0.9, 2, 3] };
  const vp = (c) =>
    multiplyMat4(
      perspective(c.fov, 16 / 9, 0.25, 210),
      lookAt(c.position, c.target),
    );
  const data = lensFrame(
    { ...eye, shutterPose: earlier },
    1920,
    1080,
    0.25,
    210,
  );
  assert.equal(data.byteLength, 80);
  const projected = multiplyMat4(data.slice(4), vp(eye));
  assert.ok(vp(earlier).every((n, i) => Math.abs(n - projected[i]) < 0.00001));
  const still = lensFrame(
    { ...eye, focus: 2, mm: 41, aperture: 1.4 },
    1920,
    1080,
    0.25,
    210,
  );
  assert.ok(still.slice(4).every((v) => v === 0));
});

import { PostProcessor } from './postprocess.js';
test('post pass detaches depth from the shared material sampler after drawing', () => {
  const bindings = new Map();
  let active;
  const gl = new Proxy(
    {
      TEXTURE0: 0,
      TEXTURE1: 1,
      TEXTURE2: 2,
      activeTexture(unit) {
        active = unit;
      },
      bindTexture(_, texture) {
        bindings.set(active, texture);
      },
      drawArrays() {
        assert.equal(bindings.get(2), 'scene depth');
      },
    },
    { get: (target, key) => target[key] ?? (() => {}) },
  );
  const post = Object.assign(Object.create(PostProcessor.prototype), {
    gl,
    compLocs: {},
    targets: {
      scene: { tex: 'scene', depth: 'scene depth' },
      bloomA: { tex: 'bloom' },
      bloomB: {},
    },
  });
  post.compose({ bloomEnabled: false, lens: new Float32Array(20) });
  assert.equal(bindings.get(2), null);
});

test('object velocities use independent previous clip offsets over 1/120 second', () => {
  const eye = { position: [0, 0, 5], target: [0, 0, 0], fov: 60 };
  const frame = (velocities) =>
    lensFrame({ ...eye, velocities }, 800, 450, 0.25, 210);
  const lens = frame([
    [12, 0, 0],
    [0, 0, -6],
  ]);
  assert.equal(lens.byteLength, 208);
  assert.ok(
    Math.abs(lens[20] + 0.1 * perspective(60, 800 / 450, 0.25, 210)[0]) < 1e-6,
  );
  assert.ok(Math.abs(lens[27] + 0.05) < 1e-6);
  assert.ok(lens.slice(28).every((n) => n === 0));
  assert.throws(() => frame([[NaN, 0, 0]]), RangeError);
  assert.throws(() => frame(Array(9).fill([0, 0, 0])), RangeError);
});
