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

test('full survey density keeps one spruce per tree and limits distant geometry', (t) => {
  const scene = new Scene();
  let lake;
  const world = landscape(scene, {
    setHeightmap(map) {
      lake = map;
    },
    releaseMesh() {},
  });
  try {
    assert.equal(lake.size, 192);
    const water = [...scene.entities.values()].find((e) => e.material.water);
    assert.ok(water.material.planar);
    assert.equal(water.position?.[1] ?? 0, 0);
    let trees = 0,
      triangles = 0;
    const tiers = new Set();
    for (const { x, z } of [launch(), ...stations.slice(0, 4)]) {
      let loops = 0;
      while (world.sync(x, z)) assert.ok(++loops < 50);
      const active = new Set();
      for (const e of scene.entities.values()) {
        if (!e.instances) continue;
        assert.ok(e.staticInstances && e.staticBounds);
        for (let i = 0; i < e.instances.length; i += 8) {
          for (const axis of [0, 2]) {
            const v = e.instances[i + axis];
            assert.ok(e.bounds.min[axis] <= v && v <= e.bounds.max[axis]);
          }
        }
        assert.ok(!e.material.impostor);
        assert.ok(!active.has(e.instances));
        active.add(e.instances);
        if (e.material.name === 'Pine') {
          const faces = e.mesh.indices.length / 3;
          tiers.add(faces);
          trees += e.instances.length / 8;
          triangles += (faces * e.instances.length) / 8;
        }
      }
      for (const chunk of world.stream.chunks.values()) {
        if (!chunk.props) continue;
        assert.equal(chunk.props.impostor.length, 0);
        if (chunk.props.pine.length) assert.ok(active.has(chunk.props.pine));
        if (chunk.props.grass.length)
          assert.equal(active.has(chunk.props.grass), chunk.lod === 0);
      }
    }
    assert.equal(tiers.size, 2);
    // The previous survey submitted 188 spruce triangles and 6 proxy
    // triangles per tree before frustum culling, across all terrain LODs.
    t.diagnostic(JSON.stringify({ trees, triangles, previous: trees * 194 }));
    assert.ok(triangles < trees * 194);
  } finally {
    world.dispose();
  }
});
