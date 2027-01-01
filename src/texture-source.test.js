import test from 'node:test';
import assert from 'node:assert/strict';
import { openTexture } from './texture-source.js';

test('remote textures reuse the index and fetch only requested mip ranges', async () => {
  const calls = [];
  const source = await openTexture('map.ktx2', async (_, { headers }) => {
    calls.push(headers);
    const [a, b] = headers.Range.slice(6).split('-').map(Number);
    return new Response(new Uint8Array(b - a + 1), {
      status: 206,
      headers: { 'Content-Range': `bytes ${a}-${b}/4096`, ETag: '"one"' },
    });
  });
  await source.slice(0, 848).arrayBuffer();
  await source.slice(1024, 2048).arrayBuffer();
  assert.deepEqual(calls, [
    { Range: 'bytes=0-847' },
    { Range: 'bytes=1024-2047', 'If-Range': '"one"' },
  ]);
});

test('full responses are cached and malformed partial responses rejected', async () => {
  let calls = 0;
  const source = await openTexture('map', async () => {
    calls++;
    return new Response(new Uint8Array(2048));
  });
  assert.equal((await source.slice(1000, 1200).arrayBuffer()).byteLength, 200);
  assert.equal(calls, 1);
  await assert.rejects(
    openTexture(
      'map',
      async () =>
        new Response('x', {
          status: 206,
          headers: { 'Content-Range': 'bytes 1-1/2' },
        }),
    ),
    /Invalid texture range/,
  );
});

import { streamETC2 } from './ktx2.js';

test('ETC2 uploader requests small remote mips before large mips', async () => {
  const data = new Uint8Array(1064);
  data.set([171, 75, 84, 88, 32, 50, 48, 187, 13, 10, 26, 10]);
  const view = new DataView(data.buffer);
  [147, 1, 8, 8, 0, 0, 1, 2, 0].forEach((n, i) =>
    view.setUint32(12 + 4 * i, n, true),
  );
  [1032, 32, 32, 1024, 8, 8].forEach((n, i) =>
    view.setBigUint64(80 + 8 * i, BigInt(n), true),
  );
  const ranges = [];
  const source = await openTexture('test.ktx2', async (_, { headers }) => {
    ranges.push(headers.Range);
    const [a, b] = headers.Range.slice(6).split('-').map(Number);
    return new Response(data.slice(a, b + 1), {
      status: 206,
      headers: { 'Content-Range': `bytes ${a}-${b}/1064` },
    });
  });
  const gl = {
    getExtension: () => ({}),
    getParameter: () => 4096,
    createTexture: () => ({}),
    bindTexture() {},
    texStorage2D() {},
    texParameteri() {},
    compressedTexSubImage2D() {},
    getError: () => 0,
    NO_ERROR: 0,
  };
  await streamETC2(gl, source, {});
  assert.deepEqual(ranges, [
    'bytes=0-847',
    'bytes=1024-1031',
    'bytes=1032-1063',
  ]);
});
