/**
 * Versioned serializable open-world scene format and shareable URL query-param helpers.
 * Runtime GPU handles and decoded blobs stay outside serialized state.
 */

import { DETAIL_PRESETS } from './adaptive-detail.js';
import { WEATHER_PRESETS } from './weather.js';

export const WORLD_SCHEMA_VERSION = 1;

export function serializeWorldState({ worldConfig, atmosphere, weather, qualityMode, camera, fxaa = true, bloom = true, placed = [] }) {
  return {
    schema: 'wilder-world',
    version: WORLD_SCHEMA_VERSION,
    world: {
      seed: Number(worldConfig.seed) | 0,
      waterLevel: Number(worldConfig.waterLevel ?? 0),
    },
    atmosphere: {
      hour: Number(atmosphere.hour ?? 16.95),
      azimuth: Number(atmosphere.azimuth ?? 232),
      cloudCover: Number(atmosphere.cloudCover ?? 0.42),
      fogDensity: Number(atmosphere.fogDensity ?? 0.002),
      windSpeed: Number(atmosphere.windSpeed ?? 1.0),
      exposure: Number(atmosphere.exposure ?? 1.0),
    },
    weather: WEATHER_PRESETS[weather] ? weather : 'clear',
    qualityMode: DETAIL_PRESETS[qualityMode] ? qualityMode : 'adaptive',
    post: { fxaa: !!fxaa, bloom: !!bloom },
    camera: {
      mode: ['cinematic', 'fly', 'walk'].includes(camera.mode) ? camera.mode : 'cinematic',
      position: camera.position.map((v) => Number(v.toFixed(3))),
      yaw: Number((camera.yaw ?? 0).toFixed(4)),
      pitch: Number((camera.pitch ?? 0).toFixed(4)),
    },
    placed: placed.map((p) => ({
      name: String(p.name ?? 'Asset'),
      position: p.position.map((v) => Number(v.toFixed(3))),
      scale: Number(p.scale ?? 1),
    })),
  };
}

export function deserializeWorldState(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || data.schema !== 'wilder-world') throw new Error('Invalid Wilder world scene schema');
  if (data.version !== WORLD_SCHEMA_VERSION) throw new Error(`Unsupported scene version: ${data.version}`);
  if (!data.world || !Number.isFinite(data.world.seed)) throw new Error('Scene missing valid world seed');
  if (!data.atmosphere || !Number.isFinite(data.atmosphere.hour)) throw new Error('Scene missing atmosphere.hour');
  const qualityMode = DETAIL_PRESETS[data.qualityMode] ? data.qualityMode : 'adaptive';
  const weather = WEATHER_PRESETS[data.weather] ? data.weather : 'clear';
  const cam = data.camera ?? {};
  const mode = ['cinematic', 'fly', 'walk'].includes(cam.mode) ? cam.mode : 'cinematic';
  const position =
    Array.isArray(cam.position) && cam.position.length === 3 && cam.position.every(Number.isFinite)
      ? cam.position
      : null;

  return {
    world: {
      seed: Math.round(data.world.seed),
      waterLevel: Number.isFinite(data.world.waterLevel) ? data.world.waterLevel : 0,
    },
    atmosphere: {
      hour: ((data.atmosphere.hour % 24) + 24) % 24,
      azimuth: Number.isFinite(data.atmosphere.azimuth) ? data.atmosphere.azimuth : 232,
      cloudCover: Number.isFinite(data.atmosphere.cloudCover) ? data.atmosphere.cloudCover : 0.42,
      fogDensity: Number.isFinite(data.atmosphere.fogDensity) ? data.atmosphere.fogDensity : 0.002,
      windSpeed: Number.isFinite(data.atmosphere.windSpeed) ? data.atmosphere.windSpeed : 1.0,
      exposure: Number.isFinite(data.atmosphere.exposure) ? data.atmosphere.exposure : 1.0,
    },
    weather,
    qualityMode,
    post: {
      fxaa: data.post?.fxaa !== false,
      bloom: data.post?.bloom !== false,
    },
    camera: {
      mode,
      position,
      yaw: Number.isFinite(cam.yaw) ? cam.yaw : 0,
      pitch: Number.isFinite(cam.pitch) ? cam.pitch : -0.1,
    },
    placed: Array.isArray(data.placed) ? data.placed : [],
  };
}

export function parseWorldParams(search = '') {
  const params = new URLSearchParams(search);
  const out = {};
  if (params.has('seed')) {
    const s = Number(params.get('seed'));
    if (Number.isFinite(s)) out.seed = Math.round(s);
  }
  if (params.has('hour')) {
    const h = Number(params.get('hour'));
    if (Number.isFinite(h)) out.hour = ((h % 24) + 24) % 24;
  }
  if (params.has('mode') && DETAIL_PRESETS[params.get('mode')]) {
    out.mode = params.get('mode');
  }
  if (params.has('weather') && WEATHER_PRESETS[params.get('weather')]) {
    out.weather = params.get('weather');
  }
  if (params.has('cam') && ['cinematic', 'fly', 'walk'].includes(params.get('cam'))) {
    out.cam = params.get('cam');
  }
  if (params.has('water')) {
    const w = Number(params.get('water'));
    if (Number.isFinite(w)) out.waterLevel = Math.max(-10, Math.min(12, w));
  }
  return out;
}

export function encodeWorldParams({ seed, hour, mode, weather, cam, waterLevel }) {
  const params = new URLSearchParams();
  if (seed !== undefined) params.set('seed', String(Math.round(seed)));
  if (hour !== undefined) params.set('hour', Number(hour).toFixed(2));
  if (mode) params.set('mode', mode);
  if (weather) params.set('weather', weather);
  if (cam) params.set('cam', cam);
  if (waterLevel !== undefined && Number(waterLevel) !== 0) params.set('water', String(Number(waterLevel)));
  const str = params.toString();
  return str ? `?${str}` : '';
}
