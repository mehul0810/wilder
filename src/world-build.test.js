import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { crc32, gzipSync } from 'node:zlib';
import { buildWorld } from './world-build.js';
import {
  loadAsset,
  prepareWorld,
  readWorldFile,
  maxWorld,
} from './world-assets.js';
import { worldProject } from './world-project.js';
import { profileWorld } from './world-profile.js';
import { graphicsSession } from './graphics-session.js';
import { nodeMatrix } from './math3d.js';
import { encodeTile } from '../tools/pack-scan.js';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
function unpack(buffer) {
  const files = new Map();
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054b50);
  let i = buffer.readUInt32LE(end + 16);
  while (i < end) {
    assert.equal(buffer.readUInt32LE(i), 0x02014b50);
    const size = buffer.readUInt32LE(i + 24),
      length = buffer.readUInt16LE(i + 28);
    const name = buffer.toString('utf8', i + 46, i + 46 + length);
    const local = buffer.readUInt32LE(i + 42);
    assert.equal(buffer.readUInt32LE(local), 0x04034b50);
    assert.equal(
      buffer.toString('utf8', local + 30, local + 30 + length),
      name,
    );
    const data = buffer.subarray(
      local + 30 + length,
      local + 30 + length + size,
    );
    assert.equal(crc32(data), buffer.readUInt32LE(i + 16));
    files.set(name, data);
    i += 46 + length;
  }
  assert.equal(files.size, buffer.readUInt16LE(end + 10));
  return files;
}
function actor(file) {
  return {
    kind: 'model',
    file,
    name: 'Rock',
    translation: [0, 0, 0],
    scale: 1,
    yaw: 0,
    clip: -1,
    second: -1,
    weight: 0,
    speed: 1,
  };
}
function model() {
  return encodeTile(
    {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2]),
    },
    nodeMatrix(),
    {},
  );
}
test('standalone archive includes both renderers, workers and only linked assets with safe paths', async () => {
  const p = worldProject(),
    name = '../héllo.glb.gz',
    source = model();
  p.objects.push(actor(name));
  const file = new File([gzipSync(source)], name);
  const renderer = { prepareModel: async () => () => {} };
  const asset = await loadAsset(
    file,
    renderer,
    () => {},
    new Map(),
    p.objects[0],
  );
  const files = unpack(
    Buffer.from(
      await (
        await buildWorld(
          p,
          new Map([
            [name, asset],
            ['unused', asset],
          ]),
          read,
        )
      ).arrayBuffer(),
    ),
  );
  for (const path of [
    'src/player.js',
    'src/world-worker.js',
    'src/model-worker.js',
    'src/webgl2-renderer.js',
    'src/webgpu-renderer.js',
    'src/gpu-skin.js',
    'src/transparency.js',
    'src/scan-index.js',
    'src/scan-network.js',
    'src/player.css',
  ])
    assert(files.has(path), path);
  assert.match(
    files.get('index.html').toString(),
    /data-world="build" data-build=/,
  );
  assert(!files.has('src/editor.js'));
  assert.deepEqual(
    [...files.keys()].filter((x) => x.endsWith('.glb')),
    ['model-1.glb'],
  );
  assert.deepEqual(files.get('model-1.glb'), source);
  assert.equal(
    JSON.parse(files.get('world.json')).objects[0].file,
    'model-1.glb',
  );
  assert.equal(p.objects[0].file, name);
  await assert.rejects(buildWorld(p, new Map(), read), /Relink/);
  await assert.rejects(readWorldFile('../model-1.glb'), /filename/);
});
test('failed replacement frees staged uploads and rejects missing clips before upload', async () => {
  const p = worldProject();
  p.objects.push(actor('a.glb'), { ...actor('b.glb'), clip: 0 });
  let uploaded = 0,
    freed = 0;
  const renderer = {
    prepareModel: async () => {
      uploaded++;
      return () => freed++;
    },
  };
  const stage = {
    load: (file, assets, item) =>
      loadAsset(file, renderer, () => {}, assets, item),
  };
  const source = model();
  await assert.rejects(
    prepareWorld(stage, p, (name) => new File([source], name)),
    /Missing animation clip/,
  );
  assert.equal(uploaded, 1);
  assert.equal(freed, 1);
  const pending = await prepareWorld(stage, p, () => null, true);
  assert.equal(pending.size, 0);
  await assert.rejects(
    stage.load(new File(['abc'], 'invalid.glb'), new Map()),
    /header/,
  );
  await assert.rejects(
    stage.load(
      new File([source], 'valid.glb'),
      new Map([['full', { geometry: 0, file: { size: maxWorld } }]]),
    ),
    /128 MiB/,
  );
});
test('profile visits full sequence, separates warmup and omits software GPU timing', async () => {
  const stage = {
    assets: new Map([['x', { file: { size: 123 }, geometry: 80 }]]),
    stats: () => ({ residentBytes: 400, chunksLoaded: 4 }),
    renderer: {
      name: 'webgl2',
      renderStats: {
        gpu: 'SwiftShader',
        internalSize: [320, 180],
        drawCalls: 1,
      },
      canvas: { width: 640, height: 360 },
      atmosphere: {},
    },
    submit: (doc, pose) => times.push(pose.time),
  };
  let tick = 0;
  const times = [];
  const result = await profileWorld(stage, worldProject(), {
    build: 'test-id',
    browser: 'test',
    signal: new AbortController().signal,
    progress() {},
    next: async () => ++tick * 16,
  });
  assert.equal(times.length, 132);
  assert.equal(times[12], 0);
  assert.equal(times.at(-1), 12);
  assert.equal(result.scene, 'wilder-player-v1');
  assert.equal(result.build, 'test-id');
  assert.equal(result.peakScanGeometryBytes, 80);
  assert.equal(result.pacing.frames, 120);
  assert.equal(result.gpuTiming, null);
  assert.equal(result.classification, 'software');
});
test('lost WebGPU device rebuilds retained assets once and ignores shutdown', async () => {
  const canvas = new EventTarget(),
    lost = [],
    stages = [],
    errors = [];
  let pauses = 0,
    disposed = 0;
  const close = graphicsSession(canvas, {
    gpu: true,
    ready: (s) => stages.push(s),
    pause: () => pauses++,
    error: (e) => errors.push(e),
    create: async () => {
      const assets = new Map();
      return {
        assets,
        renderer: {
          device: { lost: new Promise((resolve) => lost.push(resolve)) },
        },
        load: async (file) => ({ file }),
        attach: (k, v) => assets.set(k, v),
        dispose: () => disposed++,
      };
    },
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  const file = new File(['model'], 'actor.glb');
  stages[0].assets.set(file.name, { file });
  lost[0]({ reason: 'unknown' });
  await flush();
  assert.equal(pauses, 1);
  assert.equal(disposed, 1);
  assert.equal(stages[1].assets.get(file.name).file, file);
  close();
  lost[1]({ reason: 'destroyed' });
  await flush();
  assert.equal(stages.length, 2);
  assert.equal(disposed, 2);
  assert.deepEqual(errors, []);
});
