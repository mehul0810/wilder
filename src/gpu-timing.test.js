import test from 'node:test';
import assert from 'node:assert/strict';
import { WebGL2Renderer } from './webgl2-renderer.js';

test('disjoint GPU timers discard pending queries and recover on a fresh sample', () => {
  const renderer = new WebGL2Renderer();
  const deleted = [];
  let disjoint = true;
  renderer.timerExt = { GPU_DISJOINT_EXT: 1 };
  renderer.gl = {
    QUERY_RESULT_AVAILABLE: 2, QUERY_RESULT: 3,
    getParameter: () => disjoint,
    getQueryParameter: (q, key) => key === 2 ? q.ready : q.ns,
    deleteQuery: q => deleted.push(q),
  };
  renderer.renderStats.gpuMs = 36;
  renderer.pendingQueries.push({ ready: false }, { ready: true });
  renderer.pollGpuQueries();
  assert.equal(renderer.renderStats.gpuMs, null);
  assert.equal(deleted.length, 2);
  assert.equal(renderer.pendingQueries.length, 0);
  disjoint = false;
  const sample = { ready: false, ns: 4500000 };
  renderer.pendingQueries.push(sample);
  renderer.pollGpuQueries();
  assert.equal(renderer.renderStats.gpuMs, null);
  sample.ready = true;
  renderer.pollGpuQueries();
  assert.equal(renderer.renderStats.gpuMs, 4.5);
  assert.equal(deleted.length, 3);
});
