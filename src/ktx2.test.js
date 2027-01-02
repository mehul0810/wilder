import test from 'node:test';
import assert from 'node:assert/strict';
import { readLevels, streamETC2, streamKTX2, uploadGpuKTX2 } from './ktx2.js';

function fixture() {
  const bytes = new Uint8Array(144);
  bytes.set([171, 75, 84, 88, 32, 50, 48, 187, 13, 10, 26, 10]);
  const v = new DataView(bytes.buffer);
  [147, 1, 4, 4, 0, 0, 1, 2, 0].forEach((x, i) =>
    v.setUint32(12 + i * 4, x, true),
  );
  [136, 8, 8, 128, 8, 8].forEach((x, i) =>
    v.setBigUint64(80 + i * 8, BigInt(x), true),
  );
  return bytes;
}

test('streams smallest mip first and cleans up failed uploads', async () => {
  const calls = [];
  const gl = {
    getExtension: () => ({ COMPRESSED_SRGB8_ETC2: 17 }),
    getParameter: () => 4096,
    createTexture: () => ({}),
    bindTexture() {},
    texParameteri() {},
    deleteTexture() {
      calls.push('deleted');
    },
    texStorage2D() {},
    compressedTexSubImage2D(t, i, x, y, w, h, format) {
      calls.push([i, format]);
    },
    getError: () => 0,
    NO_ERROR: 0,
  };
  const blob = new Blob([fixture()]);
  await streamETC2(gl, blob, { encoding: 'srgb' });
  assert.deepEqual(calls, [
    [1, 17],
    [0, 17],
  ]);
  gl.getError = () => 1;
  await assert.rejects(streamETC2(gl, blob, {}), /upload/);
  assert.equal(calls.at(-1), 'deleted');
});

test('rejects overlapping levels, oversized textures and supercompression', () => {
  const b = fixture();
  assert.throws(() => readLevels(b, b.length, 2), /dimensions/);
  b[104] = 136;
  assert.throws(() => readLevels(b, b.length, 4096), /range/);
  b[44] = 1;
  assert.throws(() => readLevels(b, b.length, 4096), /native/);
});

function bc7() {
  const bytes = new Uint8Array(160);
  bytes.set(fixture().subarray(0, 128));
  const v = new DataView(bytes.buffer);
  v.setUint32(12, 145, true);
  [144, 16, 16, 128, 16, 16].forEach((x, i) =>
    v.setBigUint64(80 + 8 * i, BigInt(x), true),
  );
  return bytes;
}

test('WebGPU preserves block-sized tails and handles unsupported or truncated uploads', async (t) => {
  const old = globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, COPY_DST: 2 };
  t.after(() => {
    if (old) globalThis.GPUTextureUsage = old;
    else delete globalThis.GPUTextureUsage;
  });
  const writes = [];
  let destroyed = 0;
  const device = {
    limits: { maxTextureDimension2D: 1024 },
    features: new Set(['texture-compression-bc', 'texture-compression-etc2']),
    createTexture: (desc) => ({
      ...desc,
      destroy() {
        destroyed++;
      },
    }),
    queue: {
      writeTexture({ mipLevel }, data, { bytesPerRow }, size) {
        writes.push([mipLevel, data.length, bytesPerRow, size]);
      },
    },
  };
  const texture = await uploadGpuKTX2(device, new Blob([bc7()]), {
    encoding: 'srgb',
  });
  assert.equal(texture.format, 'bc7-rgba-unorm-srgb');
  assert.deepEqual(writes, [
    [1, 16, 16, [4, 4]],
    [0, 16, 16, [4, 4]],
  ]);
  const rgb = await uploadGpuKTX2(device, new Blob([fixture()]), {});
  assert.equal(rgb.format, 'etc2-rgb8unorm');
  assert.deepEqual(writes.at(-1), [0, 8, 8, [4, 4]]);
  const blob = new Blob([fixture()]);
  await assert.rejects(
    uploadGpuKTX2(
      device,
      {
        size: blob.size,
        slice: (start, end) => blob.slice(start, start ? end - 1 : end),
      },
      {},
    ),
    /Truncated/,
  );
  assert.equal(destroyed, 1);
  device.features.clear();
  await assert.rejects(
    uploadGpuKTX2(device, blob, {}),
    /texture-compression-etc2/,
  );
});

test('WebGPU exposes only uploaded levels and destroys the texture on callback failure', async (t) => {
  const old = globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, COPY_DST: 2 };
  t.after(() => { globalThis.GPUTextureUsage = old; });
  const events = [];
  const device = {
    limits: { maxTextureDimension2D: 1024 },
    features: new Set(['texture-compression-etc2']),
    createTexture: () => ({
      createView: desc => ({ ...desc }),
      destroy: () => events.push('destroyed'),
    }),
    queue: { writeTexture: ({ mipLevel }) => events.push('write ' + mipLevel) },
  };
  const gate = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const pending = uploadGpuKTX2(device, new Blob([fixture()]), {}, async (view, level) => {
    events.push(view);
    if (level === 1) { ready.resolve(); await gate.promise; }
  });
  await ready.promise;
  assert.deepEqual(events, ['write 1', {baseMipLevel: 1, mipLevelCount: 1}]);
  gate.resolve();
  await pending;
  assert.deepEqual(events.slice(2), ['write 0', {baseMipLevel: 0, mipLevelCount: 2}]);
  await assert.rejects(uploadGpuKTX2(device, new Blob([fixture()]), {}, () => { throw Error('consumer failed'); }), /consumer failed/);
  assert.equal(events.at(-1), 'destroyed');
});

test('WebGL2 selects BPTC for BC7 and rejects unavailable formats', async () => {
  const gl = { getParameter: () => 1024, getExtension: () => null };
  const blob = new Blob([bc7()]);
  await assert.rejects(streamKTX2(gl, blob, {}), /BC7 unavailable/);
  const formats = [];
  Object.assign(gl, {
    getExtension: (name) =>
      name === 'EXT_texture_compression_bptc'
        ? { COMPRESSED_RGBA_BPTC_UNORM_EXT: 77 }
        : null,
    createTexture: () => ({}),
    bindTexture() {},
    texStorage2D() {},
    texParameteri() {},
    getError() {
      return 0;
    },
    NO_ERROR: 0,
    compressedTexSubImage2D(t, i, x, y, w, h, format) {
      formats.push(format);
    },
  });
  await streamKTX2(gl, blob, { encoding: 'linear' });
  assert.deepEqual(formats, [77, 77]);
});
