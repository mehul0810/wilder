import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GpuSkinner, bindVertices, packPose } from './gpu-skin.js';
import { backToFront } from './transparency.js';
import { nodeMatrix, normalMatrix3 } from './math3d.js';
import { skin } from './rig.js';
const part = {
  bind: { positions: [-1, -2, 1, 3, 1, -1], normals: [0, 1, 0, 0, 0, 1] },
  ids: [0, 1, 0, 0, 1, 0, 0, 0],
  weights: [0.25, 0.75, 0, 0, 1, 0, 0, 0],
};
test('joint boxes enclose blended positions with negative scale and ignore unused joints', () => {
  const matrices = [
    nodeMatrix({ scale: [-3, 1, 2], translation: [3, 0, 0] }),
    nodeMatrix({ rotation: [0, 0.6, 0, 0.8] }),
    nodeMatrix({ translation: [900, 0, 0] }),
  ];
  const normals = matrices.map(normalMatrix3);
  const mesh = { positions: new Float32Array(6), normals: new Float32Array(6) };
  skin(mesh, part.bind, part.ids, part.weights, matrices, normals);
  const job = { ...bindVertices(part, 3), palette: new Float32Array(28 * 3) };
  const box = packPose(job, matrices, normals);
  assert.equal(job.vertices.byteLength, 128);
  assert.equal(new Uint32Array(job.vertices.buffer)[9], 1);
  assert.equal(job.palette[28 + 16 + 4], normals[1][3]);
  assert(box.max[0] < 10);
  mesh.positions.forEach((v, i) =>
    assert(v >= box.min[i % 3] - 1e-5 && v <= box.max[i % 3] + 1e-5),
  );
});
test('over-budget poses fall back before allocating or changing a mesh', () => {
  const mesh = {};
  for (const s of [
    new GpuSkinner({}, 128),
    new GpuSkinner({ limits: { maxStorageBufferBindingSize: 32 } }),
  ]) {
    assert.equal(s.stage(mesh, part, [nodeMatrix(), nodeMatrix()], []), false);
    assert.equal(s.bytes, 0);
    assert.deepEqual(mesh, {});
  }
});
test('transparent sorting uses transformed primitive centres along the view axis', () => {
  const make = (x, z, local) => ({
    modelMatrix: nodeMatrix({ translation: [x, 0, z] }),
    mesh: { positions: [0, 0, local] },
  });
  const far = make(0, -1, -10),
    near = make(20, -4, 0),
    middle = make(0, -6, 0);
  assert.deepEqual(backToFront([near, middle, far], nodeMatrix()), [
    far,
    middle,
    near,
  ]);
});
