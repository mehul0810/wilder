import { probeGrid } from './probe-grid.js';

// Survey coordinates in metres. The west wall, windows and jetty feed a
// local four-bounce solve. Keep samples outside the cabin's solid volume.
export function pierLight(directional = false) {
  const patches = [];
  for (const z of [51.65, 54, 56.35]) {
    patches.push({
      p: [-9.75, 2.58, z],
      n: [-1, 0, 0],
      area: 2.9,
      color: [0.13, 0.07, 0.03],
      exposure: 0,
      emission: [2.6, 1.1, 0.3],
    });
    patches.push({
      p: [-10.6, 0.76, z],
      n: [0, 1, 0],
      area: 3.9,
      color: [0.32, 0.135, 0.048],
      exposure: 1,
    });
  }
  for (const z of [48.8, 59.2]) {
    patches.push({
      p: [-6, 0.76, z],
      n: [0, 1, 0],
      area: 16,
      color: [0.32, 0.135, 0.048],
      exposure: 1,
    });
  }
  for (const x of [-12.8, -16.8]) {
    for (const z of [49, 54, 59]) {
      patches.push({
        p: [x, 0.02, z],
        n: [0, 1, 0],
        area: 19,
        color: [0.04, 0.105, 0.12],
        exposure: 1,
      });
    }
  }
  const grid = probeGrid(
    [-14, 2.4, 54],
    [4.4, 2.65, 8],
    patches,
    [{ min: [-9.55, 0.72, 50], max: [-2.45, 4, 58] }],
    null,
    { directional },
  );
  // Bound CPU solves while the sun and cloud attenuation drift.
  const quantize = (v) => v.map((x) => Math.round(x * 128) / 128);
  return {
    count: grid.count,
    get solves() {
      return grid.solves;
    },
    sample(light, color, first, boxes, lamps, sky) {
      return grid.sample(
        quantize(light),
        quantize(color),
        first,
        boxes,
        lamps,
        quantize(sky),
      );
    },
  };
}
