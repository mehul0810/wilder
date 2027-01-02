import { pierLight } from './alpine-light.js';
import { probeGrid } from './probe-grid.js';
import { sampleHeight, sampleNormal } from './noise.js';
import { tarn } from './tarn.js';

// Approximate terrain occlusion of incident light at each bounce patch.
// Interpolate neighboring horizon slopes to avoid abrupt azimuth changes.
export function terrainVisibility(x, h, z, height) {
  const n = 16,
    sector = (2 * Math.PI) / n;
  const horizon = Array.from({ length: n }, (_, i) => {
    const dx = Math.cos(i * sector),
      dz = Math.sin(i * sector);
    let slope = -Infinity;
    for (const d of [6, 12, 20, 32, 48, 72, 104, 144, 192, 252]) {
      slope = Math.max(slope, (height(x + d * dx, z + d * dz) - h - 0.25) / d);
    }
    return slope;
  });
  return ([dx, dy, dz]) => {
    const length = Math.hypot(dx, dz);
    if (!length) return dy > 0 ? 1 : 0;
    const a = Math.atan2(dz, dx) / sector + n,
      i = Math.floor(a),
      t = a - i;
    const cutoff = horizon[i % n] * (1 - t) + horizon[(i + 1) % n] * t;
    const f = Math.max(0, Math.min(1, 0.5 + (dy / length - cutoff) * 10));
    return f * f * (3 - 2 * f);
  };
}

// Bake segment visibility once, separately from the infinite-distance
// sun horizon. A ridge behind the emitter must not shadow its contribution.
export function terrainTransport(height) {
  return {
    placeReceiver([x, y, z]) {
      return [x, Math.max(y, 1, height(x, z) + 1), z];
    },
    blocked(a, b) {
      const dx = b[0] - a[0],
        dz = b[2] - a[2];
      const count = Math.ceil(Math.hypot(dx, dz) / 5);
      for (let j = 1; j < count; j++) {
        const t = j / count;
        const y = a[1] + (b[1] - a[1]) * t;
        if (height(a[0] + dx * t, a[2] + dz * t) > y + 0.25) return true;
      }
      return false;
    },
  };
}

// Outdoor scenes have no indoor directional lobes. Reuse the free slots
// 26..51 of the shared uniform block for a second 4x2x3 lattice.
export function lakeLight() {
  const pier = pierLight(true),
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
        visibility: terrainVisibility(px, h, pz, (x, z) =>
          sampleHeight(x, z, tarn),
        ),
        area: r === 1 ? 520 : 1300,
      });
    }
  }
  const valley = probeGrid([0, 15, 0], [122, 24, 100], patches, [], null, {
    ...terrainTransport((x, z) => sampleHeight(x, z, tarn)),
    directional: true,
  });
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
