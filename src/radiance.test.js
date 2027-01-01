import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRadiance } from './radiance.js';
import { filterPanorama } from './environment.js';

const header = new TextEncoder().encode(
  '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 128 +X 256\n',
);
test('RLE light above white survives all seven linear filter levels', () => {
  const row = [2, 2, 1, 0];
  for (const value of [128, 64, 32, 131])
    row.push(255, value, 255, value, 2, value, value);
  const file = new Uint8Array([...header, ...Array(128).fill(row).flat()]);
  const { pixels } = decodeRadiance(file);
  for (const level of filterPanorama(pixels)) {
    assert.deepEqual([...level.slice(0, 4)], [4, 2, 1, 1]);
  }
});

test('rejects zero runs, truncated scans, and invalid widths', () => {
  for (const row of [
    [2, 2, 1, 0, 0],
    [2, 2, 1, 0, 255],
    [2, 2, 3, 0],
  ]) {
    assert.throws(
      () => decodeRadiance(new Uint8Array([...header, ...row])),
      /RGBE|Truncated/,
    );
  }
});
