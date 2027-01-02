import { strideAt } from './locomotion.js';
import { bannerState, advanceBanner } from './banner.js';
// Central time and stable identities keep simulation independent of draw rate.
export const step = 1 / 60;
export function initialLife() {
  return {
    banner: bannerState(),
    tick: 0,
    traffic: {
      id: 'tram-01',
      z: 6,
      speed: 4,
      heave: 0,
      velocity: 0,
      trips: 0,
    },
    resident: { id: 'mira', distance: 0, visits: 0 },
    float: { y: 0.28, vy: 0 },
    wet: 0,
    snow: 0,
    growth: 0.6,
  };
}
export function wave(x, z, t) {
  return (
    0.021 * Math.sin(x * 2.2 + t * 2) + 0.012 * Math.sin(z * 3.1 - t * 2.4)
  );
}
export function advanceLife(state, weather) {
  const t = ++state.tick * step;
  const { traffic: car, resident, float } = state;
  advanceBanner(state.banner, t, step, weather === 'rain' ? 2.3 : 1);
  const red = t % 18 < 7;
  const remaining = car.z + 3;
  const braking = state.wet > 0.4 ? 2.2 : 3.6;
  const limit =
    red && remaining > 0 ? Math.min(7, Math.sqrt(2 * braking * remaining)) : 7;
  car.speed = Math.max(
    0,
    car.speed +
      Math.max(-braking * step, Math.min(1.8 * step, limit - car.speed)),
  );
  car.z -= car.speed * step;
  if (red && remaining >= 0 && car.z <= -3) {
    car.z = -3;
    car.speed = 0;
  }
  if (car.z < -46) {
    car.z += 92;
    car.trips++;
  }
  // Damped suspension over transverse joints in the road.
  const road = 0.026 * Math.exp(-(((car.z % 6) / 0.35) ** 2));
  car.velocity += ((road - car.heave) * 135 - 15 * car.velocity) * step;
  car.heave += car.velocity * step;
  // A resident pauses at the end of a route before starting another circuit.
  resident.distance = strideAt(t).cycles * 1.28;
  resident.visits = Math.floor((resident.distance + 49) / 96);
  const water = 0.21 + wave(7, 5, t);
  const fraction = Math.min(1, Math.max(0, (water - float.y + 0.12) / 0.24));
  float.vy += (9.81 * (fraction / 0.36 - 1) - float.vy * 3.7) * step;
  float.y += float.vy * step;
  state.wet = Math.min(
    1,
    Math.max(0, state.wet + (weather === 'rain' ? 0.11 : -0.016) * step),
  );
  state.snow = Math.min(
    1,
    Math.max(0, state.snow + (weather === 'snow' ? 0.06 : -0.04) * step),
  );
  state.growth = Math.min(
    1,
    Math.max(0.35, state.growth + (state.wet - 0.3) * step * 0.002),
  );
  return state;
}
export function restoreLife(text) {
  const candidate = JSON.parse(text);
  const state = initialLife();
  const copy = (to, from) => {
    for (const k of Object.keys(to)) {
      if (typeof to[k] === 'object') copy(to[k], from[k]);
      else if (typeof to[k] === 'number') {
        if (!Number.isFinite(from[k]) || Math.abs(from[k]) > 1e10)
          throw new Error('Invalid simulation value');
        to[k] = from[k];
      } else if (to[k] !== from[k]) throw new Error('Unknown identity');
    }
  };
  if (
    !Array.isArray(candidate.banner) ||
    candidate.banner.length !== state.banner.length
  )
    throw Error('Invalid banner');
  copy(state, candidate);
  if (
    state.banner.some((p, i) =>
      Object.values(p).some((v) => Math.abs(v) > (i ? 2 : 0)),
    )
  )
    throw Error('Invalid banner position');
  if (
    !Number.isSafeInteger(state.tick) ||
    state.tick < 0 ||
    state.traffic.speed < 0 ||
    state.traffic.speed > 7 ||
    [state.snow, state.wet, state.growth].some((v) => v < 0 || v > 1)
  )
    throw new Error('Invalid simulation state');
  return state;
}
