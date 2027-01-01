import { CinematicCamera } from './cinematic-camera.js';
import { DEFAULT_WORLD_CONFIG } from './noise.js';
import { WEATHER_PRESETS } from './weather.js';

export const tarn = Object.freeze({
  ...DEFAULT_WORLD_CONFIG,
  landform: 'tarn',
  seed: 6173,
});

function shot(name, weather, hour, azimuth, from, to) {
  const keys = [from, to].map(([position, target, fov], i) => ({
    time: i * 15,
    position,
    target,
    fov,
  }));
  return { name, weather, hour, azimuth, camera: new CinematicCamera(keys) };
}

export const shots = [
  shot(
    'First light',
    'clear',
    7.45,
    282,
    [[-22, 5, 48], [-12, 39, -145], 55],
    [[14, 10, 12], [-32, 52, -145], 54],
  ),
  shot(
    'Pine passage',
    'mist',
    9.3,
    321,
    [[-114, 43, 70], [-35, 27, -80], 61],
    [[-78, 30, 22], [20, 34, -110], 58],
  ),
  shot(
    'The cirque',
    'overcast',
    13,
    50,
    [[-34, 96, 26], [0, 58, -125], 61],
    [[64, 80, -35], [-60, 64, -130], 60],
  ),
  shot(
    'Last embers',
    'clear',
    17.25,
    310,
    [[64, 18, 34], [-38, 32, -105], 55],
    [[18, 4, 53], [-15, 42, -150], 55],
  ),
];

export const duration = shots.length * 15;
export function sampleReel(seconds) {
  const time = ((seconds % duration) + duration) % duration;
  const index = Math.floor(time / 15);
  const shot = shots[index],
    local = time - index * 15;
  const preset = WEATHER_PRESETS[shot.weather];
  const u = local / 15;
  return {
    index,
    pose: shot.camera.sample(local),
    atmosphere: {
      ...preset,
      time,
      hour: shot.hour + u * 0.36,
      azimuth: shot.azimuth,
      waterLevel: 0,
      cloudCover: preset.cloudCover * (0.75 + 0.25 * u),
      fogDensity: preset.fogDensity * (1.3 - 0.6 * u),
      exposure: 1.03,
    },
  };
}
