import test from 'node:test';
import assert from 'node:assert/strict';
import { WEATHER_PRESETS, WeatherSystem } from './weather.js';

test('WeatherSystem transitions smoothly toward rain and snow presets', () => {
  const w = new WeatherSystem('clear');
  assert.equal(w.current.precipitation, 0);
  w.setPreset('rain');
  const mid = w.update(0.5);
  assert.ok(mid.precipitation > 0 && mid.precipitation < 1);
  assert.ok(mid.cloudCover > WEATHER_PRESETS.clear.cloudCover);
  assert.equal(mid.precipKind, 'rain');

  w.setPreset('snow', { instant: true });
  assert.equal(w.current.precipKind, 'snow');
  assert.equal(w.current.precipitation, WEATHER_PRESETS.snow.precipitation);
  assert.throws(() => w.setPreset('tornado'));
});
