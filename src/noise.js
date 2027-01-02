/**
 * Deterministic seeded noise and open-world terrain field functions.
 * Pure JS, zero allocations on hot sample paths.
 */

const GRAD2 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.70710678, 0.70710678],
  [-0.70710678, 0.70710678],
  [0.70710678, -0.70710678],
  [-0.70710678, -0.70710678],
];

function mixHash(ix, iz, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function hash2D(ix, iz, seed = 1337) {
  return mixHash(ix, iz, seed) / 4294967296;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function noise2D(x, z, seed = 1337) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fade(fx);
  const v = fade(fz);

  const g00 = GRAD2[mixHash(ix, iz, seed) & 7];
  const g10 = GRAD2[mixHash(ix + 1, iz, seed) & 7];
  const g01 = GRAD2[mixHash(ix, iz + 1, seed) & 7];
  const g11 = GRAD2[mixHash(ix + 1, iz + 1, seed) & 7];

  const n00 = g00[0] * fx + g00[1] * fz;
  const n10 = g10[0] * (fx - 1) + g10[1] * fz;
  const n01 = g01[0] * fx + g01[1] * (fz - 1);
  const n11 = g11[0] * (fx - 1) + g11[1] * (fz - 1);

  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

export function fbm2D(x, z, { seed = 1337, octaves = 5, lacunarity = 2.04, gain = 0.5 } = {}) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2D(x * freq, z * freq, seed + i * 97) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

export function ridged2D(x, z, { seed = 7919, octaves = 4, lacunarity = 2.1, gain = 0.5 } = {}) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(noise2D(x * freq, z * freq, seed + i * 131));
    n = n * n * weight;
    weight = Math.max(0.15, Math.min(1, n * 1.65));
    sum += n * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

export const DEFAULT_WORLD_CONFIG = Object.freeze({
  seed: 4219,
  waterLevel: 0.0,
  heightScale: 62.0,
  valleyBias: -25.0,
});

/**
 * Sample continuous terrain elevation (meters) at world position (x, z).
 * Combines domain-warped continents, forested foothills, ridged alpine peaks,
 * and a scenic mountain lake nestled in front of the default vista.
 */
export function sampleHeight(x, z, config = DEFAULT_WORLD_CONFIG) {
  const seed = config.seed ?? 4219;
  const scale = config.heightScale ?? 62.0;
  const bias = config.valleyBias ?? -25.0;

  // Domain warp eliminates repetitive grid alignment across kilometers.
  const warpX = fbm2D(x * 0.0024, z * 0.0024, { seed: seed + 11, octaves: 3 }) * 52;
  const warpZ = fbm2D(x * 0.0024 + 37.3, z * 0.0024 - 19.7, { seed: seed + 29, octaves: 3 }) * 52;
  const wx = x + warpX;
  const wz = z + warpZ;

  // Macro landforms, rolling foothills, and sharp alpine ridges.
  const continent = fbm2D(wx * 0.0021, wz * 0.0021, { seed: seed + 3, octaves: 4 });
  const hills = fbm2D(wx * 0.0085, wz * 0.0085, { seed: seed + 53, octaves: 4 });
  const ridge = ridged2D(wx * 0.0046, wz * 0.0046, { seed: seed + 101, octaves: 4 });
  const detailRidge = ridged2D(wx * 0.011, wz * 0.011, { seed: seed + 167, octaves: 3 });
  const micro = fbm2D(x * 0.036, z * 0.036, { seed: seed + 211, octaves: 3 });

  if (config.landform === 'tarn') {
    // A recessed lake with two wooded headlands, backed by a glacial cirque.
    const shore = Math.hypot((x + warpX * .32) / 86, (z - 8 + warpZ * .25) / 68);
    const shelf = Math.tanh((shore - 1) * 2.3);
    const px = x + warpX * .48, pz = z + warpZ * .45;
    const peaks = Math.max(0,
      99 - Math.hypot((px+43)*1.08, (pz+174)*.86),
      74 - Math.hypot((px-45)*1.4, pz+150),
      65 - Math.hypot(px+133, pz+106),
      82 - Math.hypot(px-160, pz+85),
      56 - Math.hypot(px+176, pz-16));
    const relief = Math.min(1,peaks/36);
    // The outer ridge fades in beyond the playable basin, leaving the
    // navigation field and shore heights intact.
    const radial=Math.hypot(px,pz);
    const ring=Math.max(0,1-Math.abs(radial-385)/112);
    const skyline=ring*ring*(3-2*ring)*Math.max(0,92+100*continent+78*(ridge-.5)+26*detailRidge);
    const height = skyline + shelf * 12 + hills * 11 + micro * 2.2 + peaks +
      relief * ((ridge - .55) * 46 + (detailRidge - .55) * 33 + micro * 18 +
        13 * Math.sin(px * .108 + warpZ * .23 + pz * .036));
    // Tilted layers follow the rock shader's bedding direction. Erosion
    // produces shelves on exposed faces, clear of the lake and tree line.
    if (height <= 22) return height;
    const outcrop = Math.min(1, (height - 22) / 12);
    const strike = .82 * x + .57 * z;
    const fold = .28 * x + .91 * height - .17 * z + 9 * hills + 1.6 * micro;
    const seam = noise2D(strike * .086, fold * .235, seed + 241);
    const erosion = Math.max(0, 1 - 3.8 * Math.abs(seam + .23 * micro));
    // Intersect two warped fracture families above the tree line. The
    // broad cuts survive chunk decimation without displacing the shore.
    const fault = noise2D(px * .072 + .42 * micro, pz * .051, seed + 257);
    const gully = Math.max(0, 1 - 2.6 * Math.abs(fault + .32 * seam));
    const incision = (1.2 + Math.min(4.4, (height - 22) * .075)) * gully * gully;
    return height - outcrop * outcrop * (3 - 2 * outcrop) *
      (.56 * erosion * erosion + .48 * seam + incision);
  }

  // Natural glacial lake basin near spawn (z ≈ 16, x ≈ 0) surrounded by rising terrain.
  const lakeD = Math.hypot(x / 68, (z - 16) / 54);
  const lakeCarve = Math.exp(-lakeD * lakeD * 1.45) * 16.5;

  // Amphitheater of mountains curving around the lake's far shore (north / west / east).
  const ringR = Math.hypot(x * 0.85, z + 38);
  const amphitheater = Math.max(0, Math.min(1, (ringR - 64) / 135));
  const northBias = Math.max(0, Math.min(1, (-z - 15) / 160));
  const uplift = amphitheater * amphitheater * (12 + 28 * northBias);

  const base =
    bias +
    continent * scale * 0.44 +
    hills * scale * 0.28 +
    ridge * scale * (0.42 + 0.56 * amphitheater) +
    detailRidge * 9.5 * (0.3 + 0.55 * amphitheater) +
    micro * 2.8 +
    uplift -
    lakeCarve;

  return base;
}

export function sampleMoisture(x, z, config = DEFAULT_WORLD_CONFIG) {
  const seed = (config.seed ?? 4219) + 503;
  const raw = fbm2D(x * 0.0031, z * 0.0031, { seed, octaves: 4 });
  return Math.max(0, Math.min(1, raw * 0.9 + 0.5));
}

export function sampleNormal(x, z, config = DEFAULT_WORLD_CONFIG, eps = 0.75) {
  const hL = sampleHeight(x - eps, z, config);
  const hR = sampleHeight(x + eps, z, config);
  const hD = sampleHeight(x, z - eps, config);
  const hU = sampleHeight(x, z + eps, config);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
  return [nx * inv, ny * inv, nz * inv];
}

export function sampleBiome(x, z, config = DEFAULT_WORLD_CONFIG, height, normal) {
  const h = height ?? sampleHeight(x, z, config);
  const n = normal ?? sampleNormal(x, z, config);
  const waterLevel = config.waterLevel ?? 0;
  const moisture = sampleMoisture(x, z, config);
  const slope = 1 - Math.max(0, Math.min(1, n[1]));

  if (h < waterLevel - 0.35) return 'seabed';
  if (h < waterLevel + 1.45) return 'shore';
  if (slope > 0.34) return h > waterLevel + 34 ? 'alpine-cliff' : 'cliff';
  if (h > waterLevel + 31) return 'snow';
  if (h > waterLevel + 21) return 'alpine';
  if (moisture > 0.56) return 'forest';
  return 'meadow';
}
