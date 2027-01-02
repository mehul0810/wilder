import test from 'node:test';
import assert from 'node:assert/strict';
import { GpuTemporal } from './gpu-temporal.js';
import { perspective, lookAt, multiplyMat4 } from './math3d.js';

test('temporal resolve alternates read and write targets, reprojects, and resets on cuts', () => {
  const data = [];
  const outputs = [];
  const pass = {
    setPipeline() {},
    setBindGroup(_, read) {
      assert.notEqual(read, outputs.at(-1));
    },
    draw() {},
    end() {},
  };
  const enc = {
    beginRenderPass({ colorAttachments }) {
      outputs.push(colorAttachments[0].view);
      return pass;
    },
  };
  const history = Object.assign(Object.create(GpuTemporal.prototype), {
    views: [0, 1],
    groups: [1, 0],
    device: {
      queue: {
        writeBuffer(_, offset, values) {
          data.push(values);
        },
      },
    },
  });
  history.reset();
  const vp = (x) =>
    multiplyMat4(
      perspective(60, 16 / 9, 0.25, 210),
      lookAt([x, 0, 1], [x, 0, 0]),
    );
  history.resolve(enc, vp(0), 0.25, 210, true);
  history.resolve(enc, vp(1), 0.25, 210, true);
  history.resolve(enc, vp(1), 0.25, 210, true);
  assert.deepEqual(outputs, [0, 1, 0]);
  assert.deepEqual(Array.from(data[0].slice(16)), [0.25, 210, 0, 1]);
  assert.equal(data[1][18], 1);
  const previous = multiplyMat4(data[1].slice(0, 16), vp(1));
  assert.ok(vp(0).every((x, i) => Math.abs(x - previous[i]) < 1e-5));
  history.reset();
  history.resolve(enc, vp(-20), 0.25, 210, false);
  assert.equal(data[3][18], 0);
  assert.equal(data[3][19], 0);
});

test('WebGL2 retains the last skinned vertex stream across repeated passes and releases both buffers', async () => {
  const { WebGL2Renderer } = await import('./webgl2-renderer.js');
  const deleted = [];
  const gl = {
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    deleteBuffer: (b) => deleted.push(b),
  };
  const renderer = Object.assign(Object.create(WebGL2Renderer.prototype), {
    gl,
    post: { history: [] },
    buffers: new WeakMap(),
    bufferList: new Set(),
  });
  const mesh = {
    skinned: true,
    revision: 1,
    positions: new Float32Array(9),
    normals: new Float32Array(9),
    indices: new Uint16Array(3),
  };
  const first = renderer.mesh(mesh).position;
  mesh.revision++;
  const next = renderer.mesh(mesh).position;
  assert.notEqual(next, first);
  assert.equal(renderer.mesh(mesh).previousPosition, first);
  assert.equal(renderer.mesh(mesh).previousRevision, 1);
  mesh.revision++;
  assert.equal(renderer.mesh(mesh).position, first);
  assert.equal(renderer.mesh(mesh).previousPosition, next);
  renderer.releaseMesh(mesh);
  assert.equal(deleted.length, 4);
  assert.equal(renderer.bufferList.size, 0);
});

test('motion vectors follow the last rendered revision, never an unrelated pose', async () => {
  const { poseBuffer } = await import('./gpu-motion.js');
  const mesh = {
    revision: 7,
    previousRevision: 4,
    pos: 'now',
    previousPos: 'then',
  };
  assert.equal(poseBuffer(mesh, null), null);
  assert.equal(poseBuffer(mesh, { mesh: {}, revision: 7 }), null);
  assert.equal(poseBuffer(mesh, { mesh, revision: 7 }), 'now');
  assert.equal(poseBuffer(mesh, { mesh, revision: 4 }), 'then');
  assert.equal(poseBuffer(mesh, { mesh, revision: 5 }), null);
});
