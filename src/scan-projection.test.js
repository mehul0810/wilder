import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from './engine.js';
import { scanTiles, ScanStream } from './scan-stream.js';
import { scanView, selectScanLevels } from './scan-projection.js';

const eye = [0, 0, 0];
const camera = { target: [0, 0, -1], width: 900, height: 900, fov: 90 };
const away = { ...camera, target: [0, 0, 1] };
const spec = {
  file: 'base.glb',
  center: [0, 0, -10],
  range: 30,
  radius: 1,
  details: [
    { file: 'near.glb', range: 20, minPixels: 100 },
    { file: 'fine.glb', range: 15, minPixels: 200 },
  ],
};
function parse(tile = spec) {
  return scanTiles([
    new File([JSON.stringify({ tiles: [tile] })], 'index.json'),
    ...['base', 'near', 'fine'].map((n) => new File(['xxxx'], n + '.glb')),
  ]);
}
test('projected detail needs bounds and increasing positive pixel thresholds', async () => {
  for (const radius of [null, undefined, -1, 0, 1e60])
    await assert.rejects(parse({ ...spec, radius }));
  for (const minPixels of [0, 1, 100, undefined, 1e60])
    await assert.rejects(
      parse({
        ...spec,
        details: [spec.details[0], { ...spec.details[1], minPixels }],
      }),
    );
});
test('sphere tests keep intersecting edges, exclude behind-camera and off-axis detail', async () => {
  const [tile] = await parse();
  const view = scanView(eye, camera);
  const mask = selectScanLevels(
    [
      [0, 0, -10],
      [11, 0, -10],
      [12, 0, -10],
      [0, -12, -10],
      [0, 0, 10],
      [0, 0, 0],
    ].map((center) => ({ ...tile, center })),
    view,
  );
  assert.deepEqual([...mask], [257, 257, 0, 0, 0, 771]);
});
async function fixture(selector) {
  const events = [];
  const stream = new ScanStream(
    new Scene(),
    { createScanSelector: () => selector, prepareModel: async () => () => {} },
    await parse(),
    () => {},
    4,
    async (file) => {
      events.push(file.name);
      return { entities: [{ name: file.name }] };
    },
  );
  return { stream, events };
}
test('base loads first and pixel hysteresis follows resizing and camera turns', async () => {
  const { stream, events } = await fixture();
  for (const height of [900, 850, 800, 850, 1800])
    await stream.update(eye, { ...camera, height });
  await stream.update(eye, away);
  assert.deepEqual(events, [
    'base.glb',
    'near.glb',
    'base.glb',
    'fine.glb',
    'base.glb',
  ]);
  assert.equal(stream.bytes, 4);
  assert.equal(stream.scene.entities.size, 1);
  stream.dispose();
});
test('a delayed result cannot upgrade after a turn or mutate a disposed stream', async () => {
  const gate = Promise.withResolvers();
  let calls = 0,
    destroyed = 0;
  const { stream, events } = await fixture({
    select() {
      calls++;
      return gate.promise;
    },
    destroy() {
      destroyed++;
    },
  });
  const first = stream.update(eye, camera);
  stream.update(eye, away);
  gate.resolve(new Uint32Array([771]));
  await first;
  assert.equal(calls, 1);
  assert.deepEqual(events, ['base.glb']);
  const next = stream.update(eye, camera);
  stream.dispose();
  await next;
  assert.equal(destroyed, 1);
  assert.equal(stream.scene.entities.size, 0);
  assert.deepEqual(events, ['base.glb']);
});
test('GPU requests drive residency and a failed readback switches to CPU', async () => {
  let calls = 0;
  const { stream, events } = await fixture({
    async select() {
      if (++calls === 1) return new Uint32Array([771]);
      throw Error('map failed');
    },
    destroy() {},
  });
  await stream.update(eye, camera);
  assert.equal(stream.mode, 'GPU');
  assert.deepEqual(events, ['base.glb', 'fine.glb']);
  await stream.update(eye, { ...camera, height: 950 });
  assert.equal(stream.mode, 'CPU');
  assert.deepEqual(events, ['base.glb', 'fine.glb', 'near.glb']);
  stream.dispose();
});
