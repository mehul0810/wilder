import { blocker } from './editor-stage.js';
import { placementMatrix } from './scan-placement.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  duration,
  keyAt,
  moveView,
  ProjectHistory,
  projectPoint,
  shot,
  validateProject,
  worldProject,
} from './world-project.js';

test('camera and atmosphere cross midnight and north together, retaining both endpoints', () => {
  const { keys } = worldProject();
  Object.assign(keys[0], { hour: 23, azimuth: 350, focus: 4 });
  Object.assign(keys[1], { hour: 1, azimuth: 10, focus: 10 });
  const mid = shot(keys, 3);
  assert.equal(mid.azimuth, 0);
  assert.equal(mid.hour, 0);
  assert.equal(mid.focus, 7);
  assert.deepEqual(shot(keys, -2).position, keys[0].position);
  assert.equal(shot(keys, 100).time, duration);
  assert.equal(shot(keys, 6).azimuth, 10);
});
test('auto keys quantize once per tick, undo and redo restore independent scene state', () => {
  const state = new ProjectHistory();
  state.checkpoint();
  keyAt(state.project, 2.98).hour = 16;
  keyAt(state.project, 3.02).exposure = 2;
  assert.equal(state.project.keys.length, 4);
  assert.equal(shot(state.project.keys, 3).hour, 16);
  state.restore();
  assert.equal(state.project.keys.length, 3);
  state.restore(true);
  assert.equal(state.project.keys[1].exposure, 2);
  state.restore();
  state.checkpoint();
  assert.equal(state.future.length, 0);
});
test('project files round trip and reject malformed poses, transforms and shared rigs', () => {
  const p = worldProject();
  p.objects.push({
    kind: 'model',
    file: 'actor.glb',
    name: 'Actor',
    translation: [1, 2, 3],
    yaw: 0,
    scale: 2,
    clip: 0,
    second: 1,
    weight: 0.5,
    speed: 1,
  });
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(p))), p);
  for (const damage of [
    (v) => (v.keys[1].time = 0),
    (v) => (v.keys[1].target = [0, NaN, 1]),
    (v) => (v.keys[0].hour = 25),
    (v) => (v.objects[0].scale = 0),
    (v) => (v.objects[0].weight = 2),
    (v) => v.objects.push(v.objects[0]),
  ]) {
    const invalid = structuredClone(p);
    damage(invalid);
    assert.throws(() => validateProject(invalid));
  }
});
test('orbit, pan and zoom keep the target centered and clip behind the camera', () => {
  const p = worldProject();
  const view = p.keys[0];
  for (const pan of [false, true]) {
    moveView(view, 0.3, 0.1, pan, 0.8);
    const uv = projectPoint(view, 1.6, view.target);
    assert.ok(uv.every((n) => Math.abs(n - 0.5) < 1e-5));
    assert.equal(projectPoint(view, 1.6, view.position), null);
    validateProject(p);
  }
});

test('probe blockers transform opaque parts and exclude gaps in foliage', () => {
  const part = {
    modelMatrix: placementMatrix({ translation: [1, 2, 3], yaw: 90, scale: 2 }),
    mesh: { positions: [0, 0, 0, 1, 2, 3] },
    material: {},
  };
  const proxy = blocker([part]);
  assert.deepEqual(proxy.min, [1, 2, 1]);
  assert.deepEqual(proxy.max.map(Math.round), [7, 6, 3]);
  part.material.foliage = true;
  assert.equal(blocker([part]), undefined);
});
