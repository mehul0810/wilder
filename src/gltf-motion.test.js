import { localBounds } from './frustum.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { GltfLoader } from './gltf-loader.js';
import { poseModel, sampleChannel } from './gltf-motion.js';
import { nodeMatrix } from './math3d.js';
import { Scene } from './engine.js';

function fixture() {
  const buffers = [
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    new Uint8Array(12),
    new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]),
    nodeMatrix({ translation: [-1, 0, 0] }),
    new Float32Array([0, 2]),
    new Float32Array([1, 0, 0, 1, 4, 0]),
  ];
  const json = {
    asset: { version: '2.0' },
    bufferViews: buffers.map((b, i) => ({
      buffer: i,
      byteLength: b.byteLength,
    })),
    accessors: ['VEC3', 'VEC4', 'VEC4', 'MAT4', 'SCALAR', 'VEC3'].map(
      (type, i) => ({
        type,
        bufferView: i,
        componentType: [1, 2].includes(i) ? 5121 : 5126,
        count: [3, 3, 3, 1, 2, 2][i],
        normalized: i === 2,
      }),
    ),
    nodes: [
      { translation: [2, 0, 0], children: [1, 2] },
      { translation: [1, 0, 0] },
      { mesh: 0, skin: 0 },
    ],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } },
        ],
      },
    ],
    skins: [{ joints: [1], inverseBindMatrices: 3 }],
    animations: [
      {
        name: 'Rise',
        channels: [{ target: { node: 1, path: 'translation' }, sampler: 0 }],
        samplers: [{ input: 4, output: 5 }],
      },
    ],
    scenes: [{ nodes: [0] }],
  };
  return { json, buffers };
}
test('glTF skin preserves rest vertices and animates after worker transfer', () => {
  const { json, buffers } = fixture();
  const model = structuredClone(new GltfLoader().parse(json, buffers));
  const scene = new Scene();
  const e = scene.entities.get(scene.add(model.entities[0]));
  assert.deepEqual([...e.mesh.positions.slice(0, 3)], [2, 0, 0]);
  assert.equal(e.modelMatrix[12], 0);
  poseModel(model, 1, 0);
  assert.deepEqual([...e.mesh.positions.slice(0, 3)], [2, 2, 0]);
  poseModel(model, 3, 0);
  assert.deepEqual([...e.mesh.positions.slice(0, 3)], [2, 4, 0]);
  poseModel(model);
  assert.deepEqual([...e.mesh.positions.slice(0, 3)], [2, 0, 0]);
});
test('invalid joints, weights and times fail before scene replacement', () => {
  for (const mutate of [
    (b) => (b[1][0] = 1),
    (b) => (b[2][0] = 0),
    (b) => (b[4][1] = 0),
    (b) => (b[5][1] = NaN),
  ]) {
    const { json, buffers } = fixture();
    mutate(buffers);
    assert.throws(
      () => new GltfLoader().parse(json, buffers),
      /skin|joint|keyframe|animation/i,
    );
  }
});
test('STEP, shortest-arc quaternion and cubic interpolation', () => {
  const channel = {
    times: [0, 2],
    path: 'translation',
    values: [0, 0, 0, 2, 0, 0],
    interpolation: 'STEP',
  };
  assert.deepEqual(sampleChannel(channel, 1), [0, 0, 0]);
  assert.deepEqual(sampleChannel(channel, 2), [2, 0, 0]);
  assert.deepEqual(
    sampleChannel(
      {
        ...channel,
        path: 'rotation',
        interpolation: 'LINEAR',
        values: [0, 0, 0, 1, 0, 0, 0, -1],
      },
      1,
    ),
    [0, 0, 0, 1],
  );
  assert.deepEqual(
    sampleChannel(
      {
        ...channel,
        interpolation: 'CUBICSPLINE',
        values: [0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0],
      },
      1,
    ),
    [1.5, 0, 0],
  );
});

test('mix local joint tracks with separate clocks, missing channels and antipodal rotations', () => {
  const { json, buffers } = fixture();
  const model = new GltfLoader().parse(json, buffers);
  const { clips } = model.motion;
  const rotation = {
    node: 1,
    path: 'rotation',
    times: [0],
    values: [0, 0, 1, 0],
  };
  clips[0].channels.push(rotation);
  clips.push({ channels: [{ ...rotation, values: [0, 0, -1, 0] }] });
  const { mesh } = model.entities[0];
  poseModel(model, 2, 0, { clip: 1, time: 0, weight: 0.5 });
  assert.deepEqual([...mesh.positions.slice(0, 6)], [4, 2, 0, 3, 2, 0]);
  poseModel(model, 0, 1, { clip: 0, time: 1, weight: 1 });
  assert.deepEqual([...mesh.positions.slice(0, 3)], [4, 2, 0]);
  poseModel(model, 0, 1, { clip: -1, weight: 1 });
  assert.deepEqual([...mesh.positions.slice(0, 3)], [2, 0, 0]);
});

test('culling bounds follow a skin moving out of its original box and back', () => {
  const { json, buffers } = fixture();
  const model = new GltfLoader().parse(json, buffers);
  const { positions } = model.entities[0].mesh;
  assert.equal(localBounds(positions).min[1], 0);
  poseModel(model, 2, 0);
  assert.equal(localBounds(positions).min[1], 4);
  poseModel(model, 2, 0, { weight: 0.5, clip: -1 });
  assert.equal(localBounds(positions).max[1], 3);
  poseModel(model);
  assert.equal(localBounds(positions).max[1], 1);
});
