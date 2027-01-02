import test from 'node:test';
import assert from 'node:assert/strict';
import { terrainTransport } from './lake-light.js';
import { probeGrid } from './probe-grid.js';

const ridge = terrainTransport((x) => (Math.abs(x - 10) < 2 ? 5 : 0));
test('terrain shadows lie on the finite light segment in either direction', () => {
  assert.ok(ridge.blocked([0, 1, 0], [20, 1, 0]));
  assert.ok(ridge.blocked([20, 1, 0], [0, 1, 0]));
  assert.ok(!ridge.blocked([0, 1, 0], [8, 1, 0]));
  assert.ok(!ridge.blocked([0, 6, 0], [20, 6, 0]));
  assert.deepEqual(ridge.placeReceiver([10, -4, 0]), [10, 6, 0]);
  assert.deepEqual(ridge.placeReceiver([0, -4, 0]), [0, 1, 0]);
});

test('cached valley visibility blocks bounced energy without tracing each solve', () => {
  const black = [0, 0, 0];
  const patches = [
    {
      p: [0, 1, 0],
      n: [1, 0, 0],
      area: 4,
      color: [0.5, 0.5, 0.5],
      exposure: 1,
    },
    {
      p: [20, 1, 0],
      n: [-1, 0, 0],
      area: 4,
      color: black,
      exposure: 0,
      disk: true,
      emission: [1, 0.6, 0.4],
    },
  ];
  const make = (options) =>
    probeGrid([1, 1, 0], [0.1, 0.1, 0.1], patches, [], null, options);
  let traces = 0;
  const valley = make({
    blocked(a, b) {
      traces++;
      return ridge.blocked(a, b);
    },
  });
  const baked = traces;
  assert.ok(baked > 0);
  const sample = (g, color = black) => g.sample([1, 0, 0], color).slice(8);
  // A disk's first bounce is handled separately. Only a path via
  // the wall at x=0 can light this probe lattice.
  assert.ok(sample(make())[0] > 0);
  assert.ok(sample(valley).every((x) => x === 0));
  const lit = sample(valley, [1, 1, 1]);
  assert.ok(lit[0] > 0);
  assert.ok(sample(valley).every((x) => x === 0));
  assert.deepEqual(sample(valley, [1, 1, 1]), lit);
  assert.equal(traces, baked);
});
