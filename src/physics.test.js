import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WORLD_CONFIG } from './noise.js';
import { TerrainPhysics } from './physics.js';

test('TerrainPhysics resolves prop trunk collisions and gravity jumping', () => {
  const p = new TerrainPhysics(DEFAULT_WORLD_CONFIG);
  p.setChunkColliders('0,0', {
    pine: new Float32Array([10, p.groundAt(10, 10), 10, 1.0, 0, 1, 1, 1]),
  });
  const [rx, rz] = p.resolveMove([9.2, p.groundAt(9.2, 10) + 2.6, 10], 9.8, 10, 2.6, 1 / 60);
  assert.ok(Math.hypot(rx - 10, rz - 10) >= p.playerRadius + 0.41);

  const baseFloor = Math.max(DEFAULT_WORLD_CONFIG.waterLevel, p.groundAt(0, 0)) + 2.6;
  const actor = { position: [0, baseFloor, 0], velocityY: 0, grounded: true };
  p.stepVertical(actor, 1 / 60, 2.6, true);
  assert.equal(actor.grounded, false);
  assert.ok(actor.velocityY > 0);
  for (let i = 0; i < 120; i++) p.stepVertical(actor, 1 / 60, 2.6, false);
  assert.equal(actor.grounded, true);
});

test('TerrainPhysics raycastTerrain hits downward terrain surface', () => {
  const p = new TerrainPhysics(DEFAULT_WORLD_CONFIG);
  const startY = p.groundAt(20, -180) + 40;
  const hit = p.raycastTerrain([20, startY, -180], [0, -1, 0], { maxDistance: 120, step: 2 });
  assert.ok(hit !== null);
  assert.ok(Math.abs(hit.distance - 40) < 0.8);
});
