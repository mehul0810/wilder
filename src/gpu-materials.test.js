import test from 'node:test';
import assert from 'node:assert/strict';
import { GpuMaterials } from './gpu-materials.js';

function fixture() {
  const b = new Uint8Array(144);
  b.set([171, 75, 84, 88, 32, 50, 48, 187, 13, 10, 26, 10]);
  const v = new DataView(b.buffer);
  [147, 1, 4, 4, 0, 0, 1, 2, 0].forEach((n, i) =>
    v.setUint32(12 + 4 * i, n, true),
  );
  [136, 8, 8, 128, 8, 8].forEach((n, i) =>
    v.setBigUint64(80 + 8 * i, BigInt(n), true),
  );
  return b;
}
function setup(t) {
  const previous = globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, COPY_DST: 2 };
  t.after(() => {
    if (previous === undefined) delete globalThis.GPUTextureUsage;
    else globalThis.GPUTextureUsage = previous;
  });
  const gate = Promise.withResolvers(),
    requested = Promise.withResolvers(),
    done = Promise.withResolvers();
  const bytes = fixture(),
    writes = [],
    destroyed = [];
  const blob = {
    type: 'image/ktx2',
    size: bytes.length,
    slice(start, end) {
      return {
        async arrayBuffer() {
          if (start === 136) {
            requested.resolve();
            await gate.promise;
          }
          return bytes.slice(start, end).buffer;
        },
      };
    },
  };
  const device = {
    limits: { maxTextureDimension2D: 1024 },
    features: new Set(['texture-compression-etc2']),
    createTexture() {
      return {
        createView: (desc) => ({ desc }),
        destroy() {
          destroyed.push(1);
          done.resolve();
        },
      };
    },
    queue: {
      writeTexture({ mipLevel }) {
        writes.push(mipLevel);
      },
    },
    createBindGroup({ entries }) {
      return { entries };
    },
  };
  const materials = Object.assign(Object.create(GpuMaterials.prototype), {
    device,
    layout: {},
    sampler: {},
    white: { createView: () => ({ white: true }) },
    bindings: new WeakMap(),
  });
  const material = {
    textures: { baseColor: { uri: 'test.ktx2', encoding: 'srgb' } },
  };
  const model = {
    entities: [{ material }, { material }],
    images: new Map([['test.ktx2', blob]]),
  };
  return {
    materials,
    model,
    material,
    gate,
    requested,
    done,
    writes,
    destroyed,
    blob,
  };
}
test('publishes coarse texture while finer level loads and replaces the shared binding', async (t) => {
  const f = setup(t),
    updates = [];
  const release = await f.materials.prepare(f.model, () => updates.push(1));
  const first = f.materials.bindings.get(f.material);
  assert.deepEqual(first.entries[1].resource.desc, {
    baseMipLevel: 1,
    mipLevelCount: 1,
  });
  await f.requested.promise;
  assert.equal(f.materials.budget.used, 16);
  assert.deepEqual(f.writes, [1]);
  f.gate.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(f.writes, [1, 0]);
  assert.deepEqual(
    f.materials.bindings.get(f.material).entries[1].resource.desc,
    { baseMipLevel: 0, mipLevelCount: 2 },
  );
  assert.equal(updates.length, 1);
  release();
  assert.equal(f.materials.bindings.has(f.material), false);
  assert.equal(f.destroyed.length, 1);
  assert.equal(f.materials.budget.used, 0);
});
test('unloading during a pending mip destroys the texture without republishing', async (t) => {
  const f = setup(t),
    updates = [];
  const release = await f.materials.prepare(f.model, () => updates.push(1));
  await f.requested.promise;
  release();
  assert.equal(f.destroyed.length, 1);
  assert.equal(f.materials.budget.used, 0);
  f.gate.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.writes, [1]);
  assert.equal(f.materials.bindings.has(f.material), false);
  assert.equal(f.destroyed.length, 1);
  assert.equal(f.materials.budget.used, 0);
  assert.deepEqual(updates, []);
});

test('failed fine level restores a valid fallback binding', async (t) => {
  const f = setup(t),
    updates = [];
  const original = f.blob.slice;
  f.blob.slice = function (start, end) {
    const part = original.call(this, start, end);
    if (start !== 136) return part;
    return {
      async arrayBuffer() {
        await part.arrayBuffer();
        throw Error('network failed');
      },
    };
  };
  const release = await f.materials.prepare(f.model, () => updates.push(1));
  await f.requested.promise;
  f.gate.resolve();
  await f.done.promise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    f.materials.bindings.get(f.material).entries[1].resource.white,
    true,
  );
  assert.equal(updates.length, 1);
  release();
  assert.equal(f.destroyed.length, 1);
  assert.equal(f.materials.budget.used, 0);
});

test('material budget rejects a compressed chain before its first GPU write', async (t) => {
  const f = setup(t);
  const { MaterialBudget } = await import('./material-budget.js');
  f.materials.budget = new MaterialBudget(15);
  await assert.rejects(f.materials.prepare(f.model), /budget/);
  assert.deepEqual(f.writes, []);
  assert.equal(f.materials.budget.used, 0);
});
