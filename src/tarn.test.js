import test from 'node:test';
import assert from 'node:assert/strict';
import { tarn, shots, duration, sampleReel } from './tarn.js';
import { sampleHeight } from './noise.js';
import { createSpruceMesh, scatterChunkProps } from './props.js';

test('Glass Tarn cuts, seeks and loops reproducibly', () => {
  shots.forEach((_, i) => assert.equal(sampleReel(i * 15).index, i));
  assert.deepEqual(sampleReel(duration), sampleReel(0));
  assert.deepEqual(sampleReel(-2), sampleReel(duration - 2));
  assert.ok(sampleHeight(0, 8, tarn) < -5);
  assert.ok(sampleHeight(-43, -174, tarn) > 60);
});

test('camera clears the terrain and water for the full reel', () => {
  for (let i = 0; i < duration * 30; i++) {
    const { pose, atmosphere } = sampleReel(i / 30);
    const [x, y, z] = pose.position;
    assert.ok(y - Math.max(0, sampleHeight(x, z, tarn)) > 3);
    assert.ok(Number.isFinite(atmosphere.fogDensity));
    assert.ok(pose.target[2] < z);
  }
});

test('alpine trees have valid geometry and boulders stay below snowfields', () => {
  const mesh = createSpruceMesh();
  assert.ok(mesh.indices.every((i) => i < mesh.positions.length / 3));
  assert.equal(mesh.positions.length, mesh.normals.length);
  let count = 0;
  for (let z = -3; z <= 0; z++) {
    const { rock } = scatterChunkProps(-1, z, 64, tarn, { density: 1.25 });
    count += rock.length / 8;
    for (let i = 1; i < rock.length; i += 8) assert.ok(rock[i] <= 20);
  }
  assert.ok(count > 0);
});
