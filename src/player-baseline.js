import { adapterClass } from './survey-benchmark.js';

// Validate each pass separately. A few fast timestamp readbacks at the
// beginning of a run cannot qualify the remainder of the sequence.
export function playerBaseline(
  runs,
  { backend, height, device, scan = false },
) {
  if (
    !device?.trim() ||
    runs.length !== 3 ||
    ![1080, 1440, 2160].includes(height) ||
    !['webgpu', 'webgl2'].includes(backend)
  )
    throw Error('Expected a device label, backend, height and three runs');
  const size = [(height * 16) / 9, height];
  const key = (r) =>
    JSON.stringify([
      r.build,
      r.browser,
      r.adapter,
      r.timerScope,
      r.temporal,
      r.gi,
      r.volumetric,
      r.planar,
      r.streaming?.tiles,
      r.objects,
      r.modelBytes,
      r.peakSkinning?.dispatches,
      r.peakSkinning?.fallbackVertices,
    ]);
  const positive = (x) => Number.isFinite(x) && x > 0;
  function covered(t, n) {
    return (
      Number.isInteger(t?.samples) &&
      t.samples >= Math.ceil(n * 0.05) &&
      t.samples <= n &&
      positive(t.medianMs) &&
      positive(t.p95Ms) &&
      t.p95Ms >= t.medianMs
    );
  }
  function issue(r) {
    if (
      r.classification !== 'hardware-reported' ||
      adapterClass({ gpu: r.adapter }) !== 'hardware-reported'
    )
      return 'Unverified adapter';
    if (
      !r.build ||
      r.build === 'demo' ||
      !r.browser ||
      r.scene !== 'wilder-player-v1' ||
      r.backend !== backend ||
      key(r) !== key(runs[0]) ||
      [r.output, r.internal].some(
        (v) => !v || v.length !== 2 || size.some((x, i) => x !== v[i]),
      )
    )
      return 'Inconsistent build, adapter or workload';
    if (
      !!r.streaming !== scan ||
      (scan &&
        (!r.streaming.peakPages ||
          r.streaming.error ||
          r.streaming.failed ||
          r.streaming.pending))
    )
      return 'Incomplete scan streaming';
    if (
      r.pacing?.frames !== 3600 ||
      !positive(r.pacing.p95Ms) ||
      r.legs?.length !== 5 ||
      r.legs.some(
        (leg, i) =>
          leg.name !== 'Pass ' + (i + 1) ||
          leg.frames !== 720 ||
          !covered(leg.gpuTiming, 720),
      )
    )
      return 'Incomplete sequence or insufficient per-pass GPU coverage';
    if (
      !covered(r.gpuTiming, 3600) ||
      r.gpuCoverage !== r.gpuTiming.samples / 3600 ||
      r.gpuTiming.samples !==
        r.legs.reduce((sum, l) => sum + l.gpuTiming.samples, 0)
    )
      return 'Inconsistent GPU timing';
    return null;
  }
  const issues = runs.map(issue);
  const eligible = issues.every((i) => !i);
  const median = (field) =>
    eligible ? runs.map((r) => r[field].p95Ms).sort((a, b) => a - b)[1] : null;
  return {
    device,
    backend,
    height,
    runs,
    issues,
    eligible,
    medianFrameP95Ms: median('pacing'),
    medianGpuP95Ms: median('gpuTiming'),
  };
}
