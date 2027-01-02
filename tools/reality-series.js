import { deepStrictEqual } from 'node:assert';
export function summarizeSeries(runs) {
  if (runs.length < 3) throw Error('Provide at least three sustained reports.');
  const context = runs[0].context;
  if (
    !context.deviceLabel?.trim() ||
    context.frames < 3600 ||
    context.software ||
    /swiftshader|llvmpipe|software|warp|unknown|^webgpu$/i.test(context.gpu)
  )
    throw Error(
      'Use labeled sustained runs with an identified physical adapter.',
    );
  const seen = new Set();
  for (const run of runs) {
    deepStrictEqual(
      run.context,
      context,
      'Mismatched device, scene or render settings',
    );
    const key = JSON.stringify(run.intervals);
    if (seen.has(key)) throw Error('Duplicate frame interval series');
    seen.add(key);
  }
  const values = runs.map((run) => run.stats.p95Ms).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const medianP95Ms =
    (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
  return {
    context,
    medianP95Ms,
    worstP95Ms: values.at(-1),
    runs: runs.map((r) => r.stats),
  };
}
