import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advance,
  bearing,
  routeBearing,
  launch,
  navigable,
  stations,
} from './survey.js';
import { landscape, boathouse } from './tarn-shore.js';
import { Scene } from './engine.js';

const idle = { turn: 0, throttle: 0 };
function run(s, n, input = idle) {
  for (let i = 0; i < n; i++) advance(s, input, 1 / 60);
}
test('readings require ordered, continuous stops at low speed', () => {
  const s = launch();
  Object.assign(s, stations[1]);
  run(s, 120);
  assert.equal(s.index, 0);
  Object.assign(s, stations[0]);
  run(s, 80);
  assert.equal(s.index, 0);
  s.speed = 5;
  run(s, 1);
  assert.equal(s.hold, 0);
  run(s, 100, { ...idle, brake: true });
  assert.equal(s.index, 1);
  assert.ok(bearing(s).angle < 0);
});
test('the pier blocks forward travel and permits backing out', () => {
  const s = launch();
  s.yaw = Math.PI / 2;
  run(s, 90, { turn: 0, throttle: 1 });
  assert.ok(s.blocked);
  assert.ok(s.x <= -13);
  run(s, 60, { turn: 0, throttle: -1 });
  assert.ok(s.x < -17);
  assert.ok(!s.blocked);
  assert.equal(navigable(200, 0), false);
});
test('guided survey crosses the lake, samples every station and returns to dock', () => {
  const s = launch(),
    hits = [];
  for (let i = 0; i < 4200 && s.index < stations.length; i++) {
    const index = s.index;
    run(s, 1, { guided: true });
    assert.ok(!s.blocked);
    if (index !== s.index) {
      assert.ok(bearing(s, stations[index]).distance <= 5);
      hits.push(index);
    }
  }
  assert.deepEqual(hits, [0, 1, 2, 3, 4]);
  assert.ok(s.travel > 340 && s.travel < 355);
  const final = { ...s };
  run(s, 60, { guided: true });
  assert.deepEqual(s, final);
});
test('streaming preserves landmarks and retires terrain and foliage within budget', () => {
  const scene = new Scene(),
    retired = new Set(),
    instances = new Set();
  const animate = boathouse(scene);
  const ids = [...scene.entities.keys()];
  const { stream, sync, dispose } = landscape(scene, {
    renderStats: { software: true },
    releaseMesh: (m) => retired.add(m),
    releaseInstances: (a) => instances.add(a),
  });
  try {
    for (const station of stations) {
      let loops = 0;
      while (sync(station.x, station.z)) assert.ok(++loops < 50);
      animate({ ...launch(), ...station }, 1, true);
      assert.ok(stream.stats().residentBytes <= stream.maxResidentBytes);
      assert.ok(ids.every((id) => scene.entities.has(id)));
      assert.equal(
        [...scene.entities.values()].filter((e) => e.material.terrain).length,
        stream.chunks.size,
      );
      for (const e of scene.entities.values()) {
        assert.ok(!retired.has(e.mesh));
        assert.ok(!instances.has(e.instances));
      }
    }
    assert.ok(stream.stats().evicted > 0 && instances.size > 0);
  } finally {
    dispose();
  }
});

test('manual steering follows the same approach around the pier', () => {
  const s = launch();
  Object.assign(s, stations[3], { index: 4 });
  assert.ok(routeBearing(s).angle !== bearing(s).angle);
  Object.assign(s, { x: -14, z: 54 });
  assert.equal(routeBearing(s).distance, 3);
});
