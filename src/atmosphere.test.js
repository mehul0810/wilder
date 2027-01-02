import test from 'node:test';
import assert from 'node:assert/strict';
import { daylight, computeSunState } from './sky.js';
import { darkSkyLut, skyLutVectors } from './atmosphere.js';
import { frameBytes, skyOffset, packetCount } from './lake-interaction.js';

test('overhead solar transmission converges to the Beer–Lambert vertical column', () => {
  const noon = daylight(1);
  const opticalDepth = [
    0.046 + 0.055 + 0.01,
    0.11 + 0.055 + 0.035,
    0.265 + 0.055 + 0.002,
  ];
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(noon.direct[k] - Math.exp(-opticalDepth[k])) < 0.003);
    assert.ok(noon.horizon[k] > noon.zenith[k]);
  }
  const grazing = daylight(0);
  assert.ok(grazing.direct[0] > 0 && grazing.direct[0] < 0.005);
  assert.ok(
    grazing.direct[0] > grazing.direct[1] &&
      grazing.direct[1] > grazing.direct[2],
  );
  assert.ok(noon.zenith[2] > noon.zenith[0]);
});

test('solar interpolation is continuous across cache boundaries and retained frames are independent', () => {
  const previous = daylight(0.5).skyLut;
  const original = previous.slice();
  previous.fill(-1);
  const high = daylight(0.5000001).skyLut;
  const low = daylight(0.4999999).skyLut;
  assert.deepEqual(daylight(0.5).skyLut, original);
  for (let i = 0; i < original.length; i++) {
    assert.ok(Math.abs(low[i] - high[i]) < 0.00001);
    if (i % 4 !== 3) assert.ok(original[i] >= 0);
  }
});

test('sunlight, diffuse SH and sky fit after ripple packets and fade at twilight', () => {
  const dawn = computeSunState(6.1, 240, true);
  assert.ok(dawn.skyLut[3] > 0 && dawn.skyLut[3] < 1);
  assert.equal(computeSunState(12).skyLut, undefined);
  assert.equal(computeSunState(23, 240, true).skyLut, undefined);
  assert.ok(darkSkyLut.every((v) => v === 0));
  const noon = computeSunState(12, 240, true);
  const table = noon.skyLut;
  assert.equal(table.length, skyLutVectors * 4);
  assert.equal(table[3], 1);
  assert.ok(table.every(Number.isFinite));
  for (let k = 0; k < 3; k++)
    assert.ok(
      Math.abs(noon.lightColor[k] - noon.sunIntensity * table[7 + 4 * k]) <
        1e-6,
    );
  const frame = new Float32Array(frameBytes / 4).fill(-1);
  frame.set(table, skyOffset);
  assert.equal(skyOffset, 44 + 4 * packetCount);
  assert.equal(frame[skyOffset - 1], -1);
  assert.deepEqual(frame.slice(skyOffset), table);
});

test('diffuse skylight approximates independent cosine integration and tracks the solar azimuth', () => {
  const sine = 0.5,
    sky = daylight(sine).skyLut;
  const up = [0, 0, 0];
  // Uniform solid-angle quadrature. The production SH uses a quadratic
  // elevation grid and a truncated second-order cosine kernel.
  const rows = 100,
    cols = 64;
  for (let i = 0; i < rows; i++) {
    const y = (i + 0.5) / rows;
    const p = Math.sqrt(y) * (sky.length / 8 - 1);
    const v = Math.floor(p),
      f = p - v;
    const read = (j) => sky[8 * v + j] * (1 - f) + sky[8 * v + 8 + j] * f;
    for (let j = 0; j < cols; j++) {
      const x =
        Math.sqrt(1 - y * y) * Math.cos((2 * Math.PI * (j + 0.5)) / cols);
      const mu = x * Math.sqrt(1 - sine * sine) + y * sine;
      const ray = 0.75 * (1 + mu * mu);
      const haze = 0.4224 / (1.5776 - 1.52 * mu) ** 1.5;
      for (let k = 0; k < 3; k++)
        up[k] += ((ray * read(k) + haze * read(4 + k)) * 2 * y) / (rows * cols);
    }
  }
  for (let k = 0; k < 3; k++) {
    const coefficient = (i) => sky[19 + 4 * (3 * i + k)];
    const zenith = coefficient(0) + coefficient(2) + coefficient(4);
    const sunward = coefficient(0) + coefficient(1) + coefficient(3);
    const opposite = coefficient(0) - coefficient(1) + coefficient(3);
    assert.ok(Math.abs(zenith - up[k]) < 0.025);
    assert.ok(sunward > opposite && opposite > 0);
  }
});
