/**
 * Dynamic weather presets and smooth atmospheric state interpolation.
 * Controls cloud cover, aerial fog density, wind speed, surface wetness,
 * skylight attenuation, and 3D rain/snow precipitation.
 */

export const WEATHER_PRESETS = Object.freeze({
  clear: Object.freeze({
    label: 'Clear',
    cloudCover: 0.42,
    fogDensity: 0.0019,
    windSpeed: 0.9,
    wetness: 0.0,
    sunDim: 1.0,
    precipitation: 0.0,
    precipKind: 'none',
  }),
  overcast: Object.freeze({
    label: 'Overcast',
    cloudCover: 0.86,
    fogDensity: 0.0031,
    windSpeed: 1.35,
    wetness: 0.25,
    sunDim: 0.56,
    precipitation: 0.0,
    precipKind: 'none',
  }),
  mist: Object.freeze({
    label: 'Alpine Mist',
    cloudCover: 0.72,
    fogDensity: 0.0052,
    windSpeed: 0.55,
    wetness: 0.42,
    sunDim: 0.65,
    precipitation: 0.0,
    precipKind: 'none',
  }),
  rain: Object.freeze({
    label: 'Rainstorm',
    cloudCover: 0.94,
    fogDensity: 0.0044,
    windSpeed: 2.05,
    wetness: 0.92,
    sunDim: 0.36,
    precipitation: 1.0,
    precipKind: 'rain',
  }),
  snow: Object.freeze({
    label: 'Snowfall',
    cloudCover: 0.9,
    fogDensity: 0.0048,
    windSpeed: 1.25,
    wetness: 0.18,
    sunDim: 0.52,
    precipitation: 0.85,
    precipKind: 'snow',
  }),
});

export class WeatherSystem {
  constructor(initial = 'clear') {
    if (!WEATHER_PRESETS[initial]) throw new Error(`Unknown weather preset: ${initial}`);
    this.presetName = initial;
    this.current = { ...WEATHER_PRESETS[initial] };
  }

  setPreset(name, { instant = false } = {}) {
    if (!WEATHER_PRESETS[name]) throw new Error(`Unknown weather preset: ${name}`);
    this.presetName = name;
    if (instant) {
      this.current = { ...WEATHER_PRESETS[name] };
    }
  }

  update(dt) {
    const target = WEATHER_PRESETS[this.presetName];
    const rate = Math.min(1, Math.max(0, dt) * 1.15);
    for (const k of ['cloudCover', 'fogDensity', 'windSpeed', 'wetness', 'sunDim', 'precipitation']) {
      this.current[k] += (target[k] - this.current[k]) * rate;
    }
    this.current.precipKind = this.current.precipitation > 0.05 ? target.precipKind : 'none';
    return this.current;
  }
}
