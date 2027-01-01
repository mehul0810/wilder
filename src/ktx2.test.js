import test from 'node:test';
import assert from 'node:assert/strict';
import { readLevels, streamETC2 } from './ktx2.js';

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
