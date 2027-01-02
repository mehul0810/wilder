import { CinematicCamera } from './cinematic-camera.js';
import { WEATHER_PRESETS } from './weather.js';
import { lookAt, multiplyMat4, perspective } from './math3d.js';
import { placementMatrix } from './scan-placement.js';

export const duration = 12;
export const looks = {
  Dawn: { hour: 7.6, azimuth: 282, exposure: 1.03, ...WEATHER_PRESETS.clear },
  Mist: { hour: 9, azimuth: 248, exposure: 1.18, ...WEATHER_PRESETS.mist },
  Storm: { hour: 16, azimuth: 210, exposure: 1, ...WEATHER_PRESETS.rain },
};
export const limits = {
  hour: [0, 24],
  azimuth: [0, 360],
  exposure: [0.25, 3],
  cloudCover: [0, 1],
  fogDensity: [0, 0.012],
  windSpeed: [0, 4],
  wetness: [0, 1],
  sunDim: [0, 1],
  precipitation: [0, 1],
  fov: [24, 90],
  focus: [0.5, 150],
  aperture: [1.4, 16],
};
export function worldProject() {
  const frame = { ...looks.Dawn, focus: 14, aperture: 4, fov: 54 };
  return {
    version: 1,
    gi: true,
    shafts: false,
    keys: [
      { ...frame, time: 0, position: [-21, 2.45, 66], target: [-13, 4, 42] },
      {
        ...frame,
        time: 6,
        position: [-24, 3.6, 58],
        target: [-10, 3, 46],
        hour: 8.2,
        fov: 48,
      },
      {
        ...frame,
        ...looks.Mist,
        time: duration,
        position: [-25, 6, 50],
        target: [-10, 2, 53],
        fov: 42,
      },
    ],
    objects: [],
  };
}
export function validateProject(doc) {
  const valid = (condition) => {
    if (!condition) throw Error('Invalid Wilder world project');
  };
  const inside = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
  valid(
    doc?.version === 1 &&
      typeof doc.gi === 'boolean' &&
      typeof doc.shafts === 'boolean',
  );
  valid(
    Array.isArray(doc.keys) &&
      doc.keys.length <= 121 &&
      doc.keys[0]?.time === 0 &&
      doc.keys.at(-1)?.time === duration,
  );
  let last = -1;
  for (const k of doc.keys) {
    valid(Number.isInteger(k.time * 10) && k.time > last);
    last = k.time;
    for (const v of [k.position, k.target])
      valid(
        Array.isArray(v) &&
          v.length === 3 &&
          v.every((n) => inside(n, -10000, 10000)),
      );
    valid(
      Math.hypot(k.position[0] - k.target[0], k.position[2] - k.target[2]) >
        0.001,
    );
    for (const [name, range] of Object.entries(limits))
      valid(inside(k[name], ...range));
  }
  const files = new Set();
  valid(Array.isArray(doc.objects) && doc.objects.length <= 64);
  for (const item of doc.objects) {
    valid(['pine', 'rock', 'reeds', 'model'].includes(item.kind));
    valid(
      typeof item.name === 'string' &&
        item.name.length > 0 &&
        item.name.length <= 128,
    );
    valid(
      Array.isArray(item.translation) &&
        Number.isFinite(item.yaw) &&
        Number.isFinite(item.scale),
    );
    placementMatrix(item);
    if (item.kind === 'model') {
      valid(
        typeof item.file === 'string' &&
          /\.glb(\.gz)?$/i.test(item.file) &&
          !files.has(item.file),
      );
      files.add(item.file);
      valid(files.size <= 16);
      for (const i of [item.clip, item.second])
        valid(Number.isSafeInteger(i) && i >= -1);
      valid(inside(item.weight, 0, 1) && inside(item.speed, 0, 4));
    } else valid(item.file === undefined);
  }
  return doc;
}

// Camera and weather share a clock. Interpolate numeric fields only and
// cross north/midnight on the shorter arc. Precipitation is rain or dry.
export function shot(keys, time) {
  const pose = new CinematicCamera(keys).sample(time);
  const i = keys.findIndex((k) => k.time >= pose.time);
  const a = keys[Math.max(i - 1, 0)],
    b = keys[i];
  const t = (pose.time - a.time) / (b.time - a.time || 1),
    s = t * t * (3 - 2 * t);
  for (const name of Object.keys(limits)) {
    const cycle = name === 'hour' ? 24 : name === 'azimuth' ? 360 : 0;
    let d = b[name] - a[name];
    if (cycle && Math.abs(d) > cycle / 2) d -= Math.sign(d) * cycle;
    const n = a[name] + s * d;
    pose[name] = t === 1 ? b[name] : cycle && t > 0 ? (n + cycle) % cycle : n;
  }
  pose.precipKind = pose.precipitation > 0 ? 'rain' : 'none';
  return pose;
}
export function keyAt(project, time) {
  const tick = Math.max(0, Math.min(duration, Math.round(time * 10) / 10));
  let key = project.keys.find((k) => k.time === tick);
  if (!key) {
    key = shot(project.keys, tick);
    project.keys.push(key);
    project.keys.sort((a, b) => a.time - b.time);
  }
  return key;
}

export class ProjectHistory {
  past = [];
  future = [];
  constructor(project = worldProject()) {
    this.project = validateProject(project);
  }
  checkpoint() {
    this.past.push(structuredClone(this.project));
    if (this.past.length > 60) this.past.shift();
    this.future.length = 0;
  }
  restore(redo = false) {
    const [src, dest] = redo
      ? [this.future, this.past]
      : [this.past, this.future];
    if (src.length) {
      dest.push(this.project);
      this.project = src.pop();
    }
  }
}

// Screen-space handles use the same perspective projection as the viewport.
export function projectPoint(camera, aspect, p) {
  const m = multiplyMat4(
    perspective(camera.fov, aspect, 0.1, 650),
    lookAt(camera.position, camera.target),
  );
  const row = (i) =>
    m[i] * p[0] + m[i + 4] * p[1] + m[i + 8] * p[2] + m[i + 12];
  const w = row(3);
  if (w <= 0.1 || w > 650) return null;
  return [0.5 + (0.5 * row(0)) / w, 0.5 - (0.5 * row(1)) / w];
}
export function moveView(pose, dx, dy, pan = false, zoom = 1) {
  const [x, y, z] = pose.position.map((n, i) => n - pose.target[i]);
  const d = Math.hypot(x, y, z) || 1;
  const theta = Math.atan2(x, z) + (pan ? 0 : dx);
  const phi = Math.min(
    1.46,
    Math.max(-1.46, Math.asin(y / d) + (pan ? 0 : dy)),
  );
  if (pan) {
    const offset = [
      -dx * d * Math.cos(theta),
      dy * d,
      dx * d * Math.sin(theta),
    ];
    pose.target = pose.target.map((n, i) =>
      Math.max(-500, Math.min(500, n + offset[i])),
    );
  }
  const r = Math.min(240, Math.max(0.5, d * zoom));
  pose.position = [
    Math.sin(theta) * Math.cos(phi),
    Math.sin(phi),
    Math.cos(theta) * Math.cos(phi),
  ].map((v, i) => pose.target[i] + r * v);
}
