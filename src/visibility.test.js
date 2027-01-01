import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from './engine.js';
import { transform } from './math3d.js';

test('camera and shadow queries share a tree until streamed entities change', () => {
  const scene = new Scene();
  const add = (x) =>
    scene.add({
      staticBounds: true,
      bounds: { min: [x, 0, 0], max: [x + 1, 1, 1] },
    });
  for (let i = -20; i <= 20; i++) add(i * 4);
  scene.add({ id: 'moving' });
  const camera = transform(),
    light = transform([-8, 0, 0]);
  assert.deepEqual(
    scene.visible(camera).map((e) => e.id),
    ['moving', 21],
  );
  const tree = scene.visibility;
  assert.deepEqual(
    scene.visible(light).map((e) => e.id),
    ['moving', 23],
  );
  assert.equal(scene.visibility, tree);
  scene.remove(21);
  assert.equal(scene.visible(camera).length, 1);
  add(1);
  assert.equal(scene.visible(camera).length, 2);
});
