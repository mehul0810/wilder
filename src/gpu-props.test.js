import test from 'node:test';
import assert from 'node:assert/strict';
import { propRadius } from './gpu-props.js';

test('prop culling sphere includes mesh offsets from the instance origin', () => {
  assert.equal(propRadius(new Float32Array([1, 0, 0, -3, 4, 0, 0, 0, 2])), 5);
});
