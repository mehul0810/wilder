import test from 'node:test';
import assert from 'node:assert/strict';
import { probeGrid } from './probe-grid.js';

test('indirect moment tracks incident energy, cancels opposite paths and clears in shadow', () => {
  const patches = [-1, 1].map((x) => ({
    p: [x, 0, 0],
    n: [-x, 0, 0],
    area: 1,
    exposure: 0,
    color: [0, 0, 0],
    emission: [1, 1, 1],
  }));
  const grid = probeGrid([0, 0, 0], [0, 0, 0], patches, [], null, {
    directional: true,
  });
  const read = (boxes) => grid.sample([0, 1, 0], [1, 1, 1], true, boxes);
  const left = { min: [-0.6, -1, -1], max: [-0.4, 1, 1] },
    right = { min: [0.4, -1, -1], max: [0.6, 1, 1] };
  const neutral = 127 * (1 + 256 + 65536);
  const energy = read([])[8];
  assert.equal(read([])[11], neutral);
  assert.equal(grid.solves, 1);
  assert.equal(read([left])[11], neutral + 127);
  assert.equal(read([right])[11], neutral - 127);
  assert.equal(read([right])[8], energy / 2);
  assert.equal(read([left, right])[11], 0);
  assert.equal(read([left, right])[8], 0);
});
