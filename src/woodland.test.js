import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Scene } from './engine.js';
import { decodeStaticMesh } from './shore-detail.js';
import { woodland } from './woodland.js';
import { sampleHeight } from './noise.js';
import { tarn } from './tarn.js';
import { boathouse } from './tarn-shore.js';
import { surfaceMode } from './surface-detail.js';

const packed = Uint8Array.from(
  readFileSync(new URL('../assets/stump.bin', import.meta.url)),
).buffer;
const mesh = decodeStaticMesh(packed);

test('stump scan fits 64 KiB with unit normals and linear colours', () => {
  assert.ok(packed.byteLength <= 65536);
  assert.ok(mesh.indices.length > 3000);
  assert.ok(mesh.colors.every((c) => c >= 0 && c <= 1));
  for (let i = 0; i < mesh.normals.length; i += 3)
    assert.ok(
      Math.abs(Math.hypot(...mesh.normals.subarray(i, i + 3)) - 1) < 1e-5,
    );
  const broken = packed.slice(0);
  new Float32Array(broken, 8, 1)[0] = NaN;
  assert.throws(() => decodeStaticMesh(broken), /attribute/);
});

test('shore sectors keep dry placements and reuse their data after eviction', () => {
  const scene = new Scene();
  const released = [],
    meshes = [];
  const wood = woodland(
    scene,
    {
      releaseInstances: (data) => released.push(data),
      releaseMesh: (m) => meshes.push(m),
    },
    mesh,
  );
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    const eye = [75 * Math.cos(angle), 1, 75 * Math.sin(angle)];
    wood.update(eye);
    const ids = [...scene.entities.keys()];
    wood.update(eye);
    assert.deepEqual([...scene.entities.keys()], ids);
    for (const e of scene.entities.values()) {
      assert.equal(e.mesh, mesh);
      assert.ok(e.bounds && e.staticInstances);
      seen.add(e.instances);
      for (let k = 0; k < e.instances.length; k += 8) {
        const [x, , z] = e.instances.subarray(k, k + 3);
        assert.ok(sampleHeight(x, z, tarn) > 0.3);
        assert.ok(x <= -16 || x >= 4 || z <= 45);
      }
    }
  }
  assert.ok(wood.count > 0);
  assert.equal(
    [...seen].reduce((n, data) => n + data.length / 8, 0),
    wood.count,
  );
  wood.update([500, 0, 500]);
  assert.equal(scene.entities.size, 0);
  assert.deepEqual(new Set(released), seen);
  wood.update([75, 1, 0]);
  assert.ok(scene.entities.size > 0);
  for (const e of scene.entities.values()) assert.ok(seen.has(e.instances));
  wood.dispose();
  assert.equal(scene.entities.size, 0);
  assert.deepEqual(meshes, [mesh]);
});

test('Cedar Pier batches panes and roof with both outward facing slopes', () => {
  const scene = new Scene();
  boathouse(scene);
  const entities = [...scene.entities.values()];
  const finish = (mode) =>
    entities.filter((e) => surfaceMode(e.material) === mode);
  assert.equal(finish(9).length, 1);
  assert.equal(finish(8).length, 1);
  const { positions, normals } = finish(8)[0].mesh;
  const sides = new Set();
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1],
      z = positions[i + 2];
    if (
      normals[i + 1] > 0.8 &&
      Math.abs(normals[i + 2]) > 0.4 &&
      Math.abs(z - 54) > 4
    ) {
      assert.ok(y > 3.8);
      assert.ok((z - 54) * normals[i + 2] > 0);
      sides.add(Math.sign(z - 54));
    }
  }
  assert.equal(sides.size, 2);
});
