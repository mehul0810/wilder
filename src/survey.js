import { sampleHeight } from './noise.js';
import { tarn } from './tarn.js';

export const stations = [
  { name: 'Pine Point', x: -32, z: 21, weather: 'clear' },
  { name: 'West Narrows', x: -68, z: -6, weather: 'mist' },
  { name: 'Glacier Wall', x: 24, z: -40, weather: 'rain' },
  { name: 'East Inlet', x: 64, z: 25, weather: 'overcast' },
  { name: 'Cedar Pier', x: -17, z: 54, weather: 'clear' },
];
export function launch() {
  return {
    x: -17,
    z: 54,
    yaw: 0,
    speed: 0,
    index: 0,
    hold: 0,
    elapsed: 0,
    travel: 0,
    blocked: false,
  };
}
export function bearing(s, target = stations[s.index]) {
  if (!target) return { angle: 0, distance: 0 };
  const dx = target.x - s.x,
    dz = target.z - s.z;
  const angle = Math.atan2(dx, -dz) - s.yaw;
  return {
    distance: Math.hypot(dx, dz),
    angle: Math.atan2(Math.sin(angle), Math.cos(angle)),
  };
}
// From the east, a straight line to the dock crosses the pier.
export function routeBearing(s) {
  if (s.index === stations.length - 1 && s.x > -15 && bearing(s).distance > 5)
    return bearing(s, { x: -20, z: 35 });
  return bearing(s);
}
export function navigable(x, z) {
  return (
    Math.abs(x) < 108 &&
    Math.abs(z) < 90 &&
    !(x > -13 && x < 1 && z > 46) &&
    sampleHeight(x, z, tarn) < -1
  );
}
export function advance(s, input, dt) {
  if (s.index >= stations.length) return;
  s.elapsed += dt;
  const { distance, angle } = routeBearing(s);
  const turn = input.guided ? Math.max(-1, Math.min(1, angle * 2)) : input.turn;
  const desired = input.brake
    ? 0
    : input.guided
      ? Math.abs(angle) > 0.55
        ? 0
        : Math.min(8, Math.max(0, distance - 2))
      : input.throttle * 8;
  s.yaw += turn * dt * 1.65;
  s.speed +=
    (desired - s.speed) * (1 - Math.exp(-dt * (input.brake ? 9 : 2.8)));

  const dx = Math.sin(s.yaw) * s.speed * dt,
    dz = -Math.cos(s.yaw) * s.speed * dt;
  s.blocked = false;
  if (navigable(s.x + dx, s.z + dz)) {
    s.x += dx;
    s.z += dz;
    s.travel += Math.hypot(dx, dz);
  } else {
    s.speed = 0;
    s.blocked = true;
  }
  if (bearing(s).distance <= 5 && Math.abs(s.speed) < 1.25) {
    s.hold += dt;
    if (s.hold >= 1.5) {
      s.hold = 0;
      s.index++;
      if (s.index === stations.length) s.speed = 0;
    }
  } else s.hold = 0;
}
