import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deserializeWorldState,
  encodeWorldParams,
  parseWorldParams,
  serializeWorldState,
  WORLD_SCHEMA_VERSION,
} from './scene-format.js';

test('world scene serialization round-trips and validates schema version', () => {
  const raw = serializeWorldState({
    worldConfig: { seed: 7777, waterLevel: 1.5 },
    atmosphere: { hour: 17.5, azimuth: 230, cloudCover: 0.6, fogDensity: 0.003, windSpeed: 1.4, exposure: 1.1 },
    weather: 'mist',
    qualityMode: 'ultra',
    camera: { mode: 'walk', position: [12.345, 8.9, -44.2], yaw: 1.2, pitch: -0.2 },
    fxaa: false,
    bloom: true,
    placed: [{ name: 'Cabin.glb', position: [10, 5, -20], scale: 2 }],
  });
  assert.equal(raw.version, WORLD_SCHEMA_VERSION);
  const parsed = deserializeWorldState(JSON.stringify(raw));
  assert.equal(parsed.world.seed, 7777);
  assert.equal(parsed.weather, 'mist');
  assert.equal(parsed.qualityMode, 'ultra');
  assert.equal(parsed.post.fxaa, false);
  assert.equal(parsed.camera.mode, 'walk');
  assert.throws(() => deserializeWorldState({ schema: 'wrong', version: 1 }));
});

test('URL query preset encoder and parser round-trip vista settings', () => {
  const q = encodeWorldParams({ seed: 1234, hour: 6.25, mode: 'balanced', weather: 'rain', cam: 'fly', waterLevel: 2 });
  const p = parseWorldParams(q);
  assert.equal(p.seed, 1234);
  assert.equal(p.hour, 6.25);
  assert.equal(p.mode, 'balanced');
  assert.equal(p.weather, 'rain');
  assert.equal(p.cam, 'fly');
  assert.equal(p.waterLevel, 2);
});
