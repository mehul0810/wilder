import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from './engine.js';
import { lightRoom, ceilingLights, emptyRoom } from './interior-light.js';
import { finishMesh } from './finish-mesh.js';
import { furnish } from './lounge.js';

test('disk light and blocker data have a bounded, aligned buffer layout', () => {
  const position = [0, 1, 2],
    half = [1, 2, 3];
  const data = lightRoom(position, half, ceilingLights, [{ position, half }]);
  assert.equal(data.byteLength, 480);
  assert.deepEqual([...data.slice(0, 8)], [...position, 3, ...half, 1]);
  assert.deepEqual(
    [...data.slice(8, 11)],
    [...Float32Array.from(ceilingLights[0].position)],
  );
  assert.deepEqual([...data.slice(56, 63)], [...position, 0, ...half]);
  assert.ok(emptyRoom.every((n) => n === 0));
  for (const radius of [-1, NaN, 0])
    assert.throws(() =>
      lightRoom(position, half, [{ ...ceilingLights[0], radius }], []),
    );
  assert.throws(() =>
    lightRoom(position, half, Array(7).fill(ceilingLights[0]), []),
  );
  assert.throws(() =>
    lightRoom(position, half, [], Array(9).fill({ position, half })),
  );
});
test('rounded geometry has unit normals and consistently wound faces', () => {
  const scene = new Scene();
  const builder = finishMesh(scene);
  const args = [{}, [1, 1, 1], [0, 0, 0]];
  assert.throws(() => builder.cushion(...args, [1, 1, 1], 0.5));
  builder.cushion(...args, [1, 2, 3], 0.12, 0.25);
  builder.turn(...args, [
    [0, 0],
    [0.2, 0],
    [0.12, 0.4],
    [0.4, 0.5],
    [0, 0.5],
  ]);
  builder.flush();
  assert.equal(scene.entities.size, 1);
  const {
    mesh: { positions: p, normals: n, indices },
    bounds,
  } = scene.entities.values().next().value;
  for (let i = 0; i < p.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 1e-5);
    for (let k = 0; k < 3; k++)
      assert.ok(p[i + k] >= bounds.min[k] && p[i + k] <= bounds.max[k]);
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2];
    const [x, y, z] = [0, 1, 2].map((k) => p[b + k] - p[a + k]);
    const [u, v, w] = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
    assert.ok(
      (y * w - z * v) * n[a] +
        (z * u - x * w) * n[a + 1] +
        (x * v - y * u) * n[a + 2] >
        0,
    );
  }
});
test('switching lights preserves furniture and contact proxies', () => {
  const scene = new Scene();
  furnish(scene);
  const count = scene.entities.size;
  const lamps = [...scene.entities.values()].find(
    (e) => e.material.emissiveFactor,
  ).material;
  const on = scene.room;
  assert.ok(lamps.emissiveFactor[0] > 0);
  scene.setLamps(false);
  assert.deepEqual(lamps.emissiveFactor, [0, 0, 0]);
  assert.equal(scene.room[3], 0);
  assert.deepEqual(scene.room.slice(56), on.slice(56));
  scene.setLamps(true);
  assert.equal(scene.room, on);
  assert.equal(scene.entities.size, count);
});

test('lounge batches use static bounds and keep the geometry budget small', () => {
  const scene = new Scene();
  furnish(scene);
  let triangles = 0;
  for (const { mesh, bounds, staticBounds } of scene.entities.values()) {
    assert.ok(staticBounds);
    assert.ok(bounds.min.every((v, i) => v <= bounds.max[i]));
    assert.ok(mesh.indices.every((v) => v < mesh.positions.length / 3));
    triangles += mesh.indices.length / 3;
  }
  assert.ok(triangles < 10000, String(triangles));
  assert.ok(scene.entities.size <= 12);
});
