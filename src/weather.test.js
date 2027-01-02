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

test('weather fronts are timestep independent and rain tapers before surfaces dry', () => {
  const make = () => new WeatherSystem('rain');
  const a = make(),
    b = make();
  for (const w of [a, b]) w.setPreset('clear');
  a.update(1, true);
  for (let i = 0; i < 60; i++) b.update(1 / 60, true);
  for (const key of [
    'cloudCover',
    'precipitation',
    'wetness',
    'fogDensity',
    'sunDim',
    'windSpeed',
  ])
    assert.ok(Math.abs(a.current[key] - b.current[key]) < 1e-10);
  assert.equal(a.current.precipKind, 'rain');
  assert.ok(a.current.wetness > a.current.precipitation);
  a.update(6, true);
  assert.equal(a.current.precipKind, 'none');
  assert.ok(a.current.wetness > 0.3);
  a.setPreset('rain');
  a.update(0.5, true);
  assert.equal(a.current.precipKind, 'rain');
});
