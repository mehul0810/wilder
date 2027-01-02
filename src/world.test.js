import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WORLD_CONFIG } from './noise.js';
import { createGrassMesh, scatterChunkProps } from './props.js';
import {
  buildChunkMesh,
  buildHeightmapRGBA,
  chooseChunkLod,
  LOD_SEGMENTS,
  tileBudget,
  WorldStreamer,
} from './world.js';

test('chooseChunkLod selects finer detail near camera and respects lodScale', () => {
  assert.equal(chooseChunkLod(10, 1.0), 0);
  assert.equal(chooseChunkLod(120, 1.0), 1);
  assert.equal(chooseChunkLod(200, 1.0), 2);
  assert.equal(chooseChunkLod(400, 1.0), 3);
  assert.equal(chooseChunkLod(120, 0.5), 2);
  assert.equal(chooseChunkLod(120, 2.0), 0);
});

test('buildChunkMesh produces finite skirted geometry, AABB bounds, and valid indices', () => {
  const segs = LOD_SEGMENTS[2];
  const mesh = buildChunkMesh(1, -2, 64, segs, DEFAULT_WORLD_CONFIG);
  const vertCount = mesh.positions.length / 3;
  const expectedSurface = (segs + 1) * (segs + 1);
  const expectedTotal = expectedSurface + (segs + 1) * 4;
  assert.equal(vertCount, expectedTotal);
  assert.equal(mesh.normals.length, mesh.positions.length);
  assert.equal(mesh.uvs.length, vertCount * 2);
  assert.equal(mesh.indices.length % 3, 0);
  assert.ok(mesh.positions.every(Number.isFinite));
  assert.ok(mesh.indices.every((idx) => idx < vertCount));
  assert.ok(mesh.bounds.min[0] <= mesh.bounds.max[0]);
  assert.ok(mesh.bounds.min[1] < mesh.bounds.max[1]);
});

test('scatterChunkProps is deterministic and includes reeds and impostors', () => {
  const a = scatterChunkProps(0, -1, 64, DEFAULT_WORLD_CONFIG, {
    density: 0.8,
  });
  const b = scatterChunkProps(0, -1, 64, DEFAULT_WORLD_CONFIG, {
    density: 0.8,
  });
  for (const key of ['pine', 'oak', 'rock', 'grass', 'reeds', 'impostor']) {
    assert.deepEqual(a[key], b[key]);
    assert.equal(a[key].length % 8, 0);
  }
});

test('buildHeightmapRGBA encodes bounded heightfield grid', () => {
  const hm = buildHeightmapRGBA(0, 0, 256, 32, DEFAULT_WORLD_CONFIG);
  assert.equal(hm.data.length, 32 * 32 * 4);
  assert.equal(hm.data[3], 255);
});

test('WorldStreamer respects per-frame build budget and evicts far chunks', () => {
  const evicted = [];
  const streamer = new WorldStreamer({
    chunkSize: 64,
    config: DEFAULT_WORLD_CONFIG,
    maxBuildsPerFrame: 2,
    onEvictChunk: (c) => evicted.push(c.key),
  });
  const builtFirst = streamer.update(0, 0, {
    viewRadius: 2,
    lodScale: 1.0,
    propDensity: 0.6,
    propDistance: 120,
  });
  assert.equal(builtFirst, 2);
  streamer.update(0, 0, {
    viewRadius: 2,
    lodScale: 1.0,
    propDensity: 0.6,
    propDistance: 120,
    immediate: true,
  });
  const stats = streamer.stats();
  assert.ok(stats.chunksLoaded > 5);
  assert.ok(stats.triangles > 0);

  streamer.update(1200, 1200, {
    viewRadius: 2,
    lodScale: 1.0,
    propDensity: 0.6,
    propDistance: 120,
  });
  assert.ok(evicted.length > 0);
  assert.ok(streamer.stats().evicted > 0);
});

test('worker dispatch is bounded and late arrivals cannot resurrect evicted tiles', () => {
  const jobs = [];
  const s = new WorldStreamer({ maxBuildsPerFrame: 2 });
  s.worker = { postMessage: (job) => jobs.push(job) };
  assert.equal(s.update(0, 0), 2);
  const old = jobs[0];
  s.update(800, 800);
  s.handleWorkerResult({ ...old, mesh: buildChunkMesh(old.cx, old.cz, 64, 6) });
  assert.equal(s.chunks.size, 0);
  for (let i = 1; i <= 10; i++) s.update(i * 800, i * 800);
  assert.equal(s.inFlight.size, 8);
  assert.equal(jobs.length, 9);
});

test('resident byte budget limits traversal and releases excluded props', () => {
  const maxResidentBytes = 270000;
  const s = new WorldStreamer({ maxResidentBytes });
  for (const x of [0, 65, -60, 900]) {
    s.update(x, 0, { viewRadius: 5, immediate: true });
    assert.ok(s.stats().residentBytes <= maxResidentBytes);
    assert.ok(s.chunks.has(s.key(Math.floor(x / 64), 0)));
  }
  s.update(900, 0, { propDistance: -200, immediate: true });
  assert.ok([...s.chunks.values()].every((c) => !c.props));
});

test('LOD hysteresis holds the current mesh during small boundary crossings', () => {
  const s = new WorldStreamer();
  const sample = (distance) => {
    s.update(32 + distance, 32, { viewRadius: 2, immediate: true });
    return s.chunks.get('0,0').mesh;
  };
  const near = sample(90);
  assert.equal(sample(94), near);
  const far = sample(100);
  assert.notEqual(far, near);
  assert.equal(sample(91), far);
});

test('grass curves deterministically at a fixed triangle budget', () => {
  const mesh = createGrassMesh();
  assert.deepEqual(mesh, createGrassMesh());
  assert.equal(mesh.indices.length, 18 * 3);
  const heights = new Set();
  for (let i = 0; i < mesh.normals.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(...mesh.normals.slice(i, i + 3)) - 1) < 1e-6);
    if (i % 15 === 12) heights.add(mesh.positions[i + 1]);
  }
  assert.equal(heights.size, 6);
});

test('worker prefetch follows travel and promotes meshes without rebuilding them', () => {
  const s = new WorldStreamer();
  const jobs = [];
  s.worker = { postMessage: (job) => jobs.push(job) };
  const settings = { viewRadius: 0, propDistance: -200, velocity: [35, 0] };
  s.update(32, 32, settings);
  assert.deepEqual(
    jobs.map((j) => j.cx),
    [0, 1],
  );
  assert.equal(jobs[1].wantsProps, false);
  for (const j of jobs)
    s.handleWorkerResult({ ...j, mesh: buildChunkMesh(j.cx, j.cz, 64, 6) });
  assert.equal(s.stats().prefetched, 1);
  const mesh = s.chunks.get('1,0').mesh;
  s.update(96, 32, settings);
  assert.equal(s.chunks.get('1,0').mesh, mesh);
  assert.equal(s.stats().prefetched, 0);
  const ahead = jobs.at(-1);
  assert.equal(ahead.cx, 2);
  s.update(96, 32, { ...settings, velocity: [-35, 0] });
  s.handleWorkerResult(ahead);
  assert.equal(s.stats().staleResults, 1);
  assert.ok(!s.chunks.has('2,0'));
});

test('speculation leaves room for visible work and respects resident budget', () => {
  for (const constrained of [true, false]) {
    const s = new WorldStreamer(
      constrained ? { maxResidentBytes: tileBudget(0, true) } : {},
    );
    const jobs = [];
    s.worker = { postMessage: (j) => jobs.push(j) };
    if (!constrained) for (let i = 0; i < 5; i++) s.inFlight.add(-i);
    s.update(32, 32, { viewRadius: 0, velocity: [80, 0] });
    assert.deepEqual(
      jobs.map((j) => j.cx),
      [0],
    );
  }
});

test('an in-flight prefetch stays useful when props become visible', () => {
  const s = new WorldStreamer();
  const jobs = [];
  s.worker = { postMessage: (j) => jobs.push(j) };
  s.update(32, 32, { viewRadius: 0, velocity: [40, 0] });
  const ahead = jobs[1];
  s.update(96, 32, { viewRadius: 0 });
  assert.equal(jobs.length, 2);
  s.handleWorkerResult({ ...ahead, mesh: buildChunkMesh(1, 0, 64, 6) });
  assert.equal(s.chunks.get('1,0').prefetched, false);
  s.update(96, 32, { viewRadius: 0 });
  assert.equal(jobs[2].needMesh, false);
  assert.equal(jobs[2].wantsProps, true);
});
