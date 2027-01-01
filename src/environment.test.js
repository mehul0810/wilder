import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPanorama } from './environment.js';

test('constant sRGB light stays uniform after linear convolution', () => {
  const levels = filterPanorama(new Uint8Array(256 * 128 * 4).fill(128));
  assert.equal(levels.length, 7);
  assert.equal(levels.reduce((sum, level) => sum + level.byteLength, 0), 174752);
  for (const level of levels) {
    assert.ok(level.every((v, i) => v === (i % 4 === 3 ? 255 : 55)));
  }
});

test('diffuse lighting retains orientation and smooths the horizon', () => {
  const pixels = new Uint8Array(256 * 128 * 4);
  pixels.fill(255, 0, pixels.length / 2);
  const diffuse = filterPanorama(pixels).at(-1);
  assert.ok(diffuse[0] > diffuse[16]);
  assert.ok(diffuse[0] < 255 && diffuse[16] > 0);
});
