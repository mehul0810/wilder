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

const frontRates = {
  cloudCover: 1.2,
  windSpeed: 0.95,
  fogDensity: 0.6,
  sunDim: 0.8,
  precipitation: 0.48,
  wetness: 0.36,
};
const weatherFields = Object.keys(frontRates);
export class WeatherSystem {
  constructor(initial = 'clear') {
    if (!WEATHER_PRESETS[initial])
      throw new Error(`Unknown weather preset: ${initial}`);
    this.presetName = initial;
    this.current = { ...WEATHER_PRESETS[initial] };
  }

  setPreset(name, { instant = false } = {}) {
    if (!WEATHER_PRESETS[name])
      throw new Error(`Unknown weather preset: ${name}`);
    this.presetName = name;
    if (instant) {
      this.current = { ...WEATHER_PRESETS[name] };
    }
  }

  update(dt, fronts = false) {
    const target = WEATHER_PRESETS[this.presetName];
    const seconds = Math.max(0, dt);
    // Cloud and wind lead the rain. Surfaces dry slowly after a front.
    for (const k of weatherFields) {
      const drying = k === 'wetness' && target.wetness < this.current.wetness;
      const rate = -Math.expm1(
        -seconds * (fronts ? (drying ? 0.14 : frontRates[k]) : 1.15),
      );
      this.current[k] += (target[k] - this.current[k]) * rate;
    }
    if (this.current.precipitation <= 0.05) this.current.precipKind = 'none';
    else if (target.precipKind !== 'none')
      this.current.precipKind = target.precipKind;
    this.current.label = target.label;
    return this.current;
  }
}
