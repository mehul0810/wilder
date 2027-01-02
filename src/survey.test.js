import { emitRipple, packetCount } from './lake-interaction.js';
import { surveyCamera, trackingStep } from './survey-camera.js';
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

test('tracking boom stays clear of the shore throughout the guided route', () => {
  const s = launch();
  let previous,
    maxTravel = 0;
  for (let i = 0; i < 3600; i++) {
    advance(s, { guided: true }, 1 / 60);
    trackingStep(s, 1 / 60);
    const pose = surveyCamera(s, true, false);
    const [x, y, z] = pose.position;
    assert.ok(navigable(x, z) && y > 1);
    assert.ok(pose.fov >= 54 && pose.fov <= 59);
    assert.ok(pose.target.every(Number.isFinite));
    if (previous)
      maxTravel = Math.max(
        maxTravel,
        Math.hypot(...pose.position.map((v, j) => v - previous[j])),
      );
    previous = pose.position;
  }
  assert.ok(maxTravel > 0.1 && maxTravel < 0.2);
  assert.equal(s.index, stations.length);
  const still = surveyCamera(s, true, true);
  assert.deepEqual(still.position, [s.x, 1.16, s.z]);
  assert.equal(still.fov, 54);
});
test('wide terrain spans the outer ridge and releases stale vegetation on long traversals', (t) => {
  const scene = new Scene();
  const world = landscape(scene, { releaseMesh() {} }, 'wide');
  let peak = 0,
    maxTiles = 0;
  try {
    assert.equal(world.radius, 7);
    for (const [x, z] of [
      [0, 0],
      [96, 64],
      [512, 64],
      [1536, -960],
    ]) {
      let loops = 0;
      while (world.sync(x, z, [8, 0])) assert.ok(++loops < 70);
      const stats = world.stream.stats();
      peak = Math.max(peak, stats.residentBytes);
      maxTiles = Math.max(maxTiles, stats.chunksLoaded);
      assert.ok(stats.residentBytes <= world.stream.maxResidentBytes);
      assert.ok(stats.lodCounts[3] > 0);
      const active = new Set(
        [...scene.entities.values()]
          .filter((e) => e.instances)
          .map((e) => e.instances),
      );
      for (const tile of world.stream.chunks.values()) {
        for (const [kind, instances] of Object.entries(tile.props ?? {})) {
          if (instances.length && (kind !== 'grass' || tile.lod === 0))
            assert.ok(active.delete(instances));
        }
      }
      assert.equal(active.size, 0);
    }
    assert.ok(maxTiles > 145);
    t.diagnostic(JSON.stringify({ maxTiles, peak }));
  } finally {
    world.dispose();
  }
});

test('paddle waves retain their world position through a turn and age out at rest', () => {
  const s = launch();
  s.speed = 4;
  emitRipple(s);
  const first = s.trail.points.slice(0, 4);
  s.yaw = Math.PI / 2;
  s.elapsed = 0.1;
  emitRipple(s);
  assert.equal(s.trail.next, 1);
  s.elapsed = 0.4;
  s.x += 2;
  emitRipple(s);
  assert.deepEqual(s.trail.points.slice(0, 4), first);
  assert.equal(s.trail.next, 2);
  assert.equal(s.trail.points[4], s.x);
  for (let i = 2; i < 30; i++) {
    s.elapsed = i * 0.4;
    emitRipple(s);
  }
  assert.equal(s.trail.points.length, 4 * packetCount);
  assert.equal(s.trail.next, 0);
  s.speed = 0;
  s.elapsed += 3;
  emitRipple(s);
  assert.equal(s.trail.next, 0);
  for (let i = 2; i < s.trail.points.length; i += 4)
    assert.ok(s.elapsed - s.trail.points[i] > 2.4);
  assert.equal(launch().trail, undefined);
});

test('pier reeds sit outside the launch path and within wake reach', () => {
  const scene = new Scene();
  boathouse(scene);
  const reeds = [...scene.entities.values()].find(
    (e) => e.material.name === 'Pier reeds',
  );
  assert.equal(reeds.instances.length, 30 * 8);
  const state = launch();
  run(state, 20, { guided: true });
  assert.ok(state.speed > 3);
  let nearest = Infinity;
  for (let i = 0; i < reeds.instances.length; i += 8) {
    const [x, , z] = reeds.instances.subarray(i, i + 3);
    assert.ok(!navigable(x, z));
    nearest = Math.min(nearest, Math.hypot(x - state.x, z - state.z));
  }
  assert.ok(nearest < 7.5);
});

test('pier vegetation uses a bounded, shared mesh with curved leaves and valid normals', () => {
  const scene = new Scene();
  const animate = boathouse(scene);
  const reeds = Array.from(scene.entities.values()).find(
    (e) => e.material.name === 'Pier reeds',
  );
  const { mesh, instances, bounds } = reeds;
  const s = launch();
  animate(s, 0, true, [40, 1, 54]);
  const distant = reeds.mesh;
  assert.equal(distant.indices.length / 3, 18);
  animate(s, 0, true, [20, 1, 54]);
  assert.equal(reeds.mesh, distant);
  animate(s, 0, true, [-17, 1, 54]);
  assert.equal(reeds.mesh, mesh);
  assert.equal(reeds.instances, instances);
  assert.equal(reeds.bounds, bounds);
  assert.ok(mesh.indices.length / 3 <= 512);
  assert.ok(mesh.indices.every((i) => i < mesh.positions.length / 3));
  assert.equal(mesh.positions.length, mesh.colors.length);
  assert.ok(mesh.positions.every(Number.isFinite));
  for (let i = 0; i < mesh.normals.length; i += 3)
    assert.ok(
      Math.abs(Math.hypot(...mesh.normals.subarray(i, i + 3)) - 1) < 1e-5,
    );
});
