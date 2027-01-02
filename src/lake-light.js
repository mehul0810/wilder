import { pierLight } from './alpine-light.js';
import { probeGrid } from './probe-grid.js';
import { sampleHeight, sampleNormal } from './noise.js';
import { tarn } from './tarn.js';

// Outdoor scenes have no indoor directional lobes. Reuse the free slots
// 26..51 of the shared uniform block for a second 4x2x3 lattice.
export function lakeLight() {
  const pier = pierLight(),
    patches = [];
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12,
      x = Math.cos(a),
      z = Math.sin(a);
    for (const r of [1, 1.55]) {
      const px = x * r * 103,
        pz = z * r * 84,
        h = sampleHeight(px, pz, tarn);
      if (h < 0) continue;
      const n = sampleNormal(px, pz, tarn, 4);
      const color =
        h > 32 && n[1] > 0.6
          ? [0.77, 0.82, 0.87]
          : h > 17
            ? [0.23, 0.22, 0.21]
            : [0.085, 0.14, 0.06];
      patches.push({
        p: [px, h, pz],
        n,
        color,
        exposure: 1,
        area: r === 1 ? 520 : 1300,
      });
    }
  }
  const valley = probeGrid([0, 15, 0], [122, 24, 100], patches);
  const round = (a) => a.map((x) => Math.round(64 * x) / 64);
  return {
    count: pier.count + valley.count,
    sample(light, color, first, boxes, lamps, sky) {
      const data = pier.sample(light, color, first, boxes, lamps, sky);
      const bounce = valley.sample(
        round(light),
        round(color),
        true,
        boxes,
        lamps,
        round(sky),
      );
      data.set(bounce.subarray(0, 26 * 4), 26 * 4);
      data[3] = 1;
      return data;
    },
  };
}
