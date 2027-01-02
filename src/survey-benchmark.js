import { stations } from './survey.js';
import { frameStats, pacingStats } from './reality-metrics.js';

export function adapterClass({ gpu = '', software }) {
  if (
    software ||
    /swiftshader|llvmpipe|software|warp|lavapipe|softpipe|basic render/i.test(
      gpu,
    )
  )
    return 'software';
  return /nvidia|geforce|radeon|adreno|mali|apple m\d|intel|amd|powervr/i.test(
    gpu,
  )
    ? 'hardware-reported'
    : 'unverified';
}

function tick(signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const id = requestAnimationFrame((time) => {
      signal.removeEventListener('abort', cancel);
      resolve(time);
    });
    function cancel() {
      cancelAnimationFrame(id);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

// Twelve stationary warmup frames, then one simulation step per frame.
// End the last interval at the next refresh, without charging report export.
export async function measureSurvey({
  renderer,
  frames,
  signal,
  draw,
  progress,
  context,
  next = tick,
  now = () => performance.now(),
}) {
  if (![120, 3600].includes(frames))
    throw RangeError('Unsupported survey duration');
  const { canvas, renderStats: stats } = renderer;
  const size = [canvas.width, canvas.height];
  const adaptive = renderer.adaptiveResolution,
    callback = renderer.onGpuSample;
  const intervals = [],
    submission = [],
    gpuByFrame = new Float64Array(frames);
  const classification = adapterClass(stats);
  function summarize(values) {
    if (!values.length) return null;
    const { medianMs, p95Ms } = frameStats(values);
    return { samples: values.length, medianMs, p95Ms };
  }
  const legs = new Map();
  let leg,
    initialBatches,
    skinned = false;
  let peakIdleBytes = 0;
  let previous,
    queued,
    internal,
    draws = 0,
    peakPrefetched = 0,
    peakTiles = 0,
    peakBytes = 0,
    peakClusters = 0,
    peakPages = 0,
    peakScans = 0;
  renderer.adaptiveResolution = false;
  try {
    for (let i = -12; i <= frames; i++) {
      const time = await next(signal);
      signal.throwIfAborted();
      if (size[0] !== canvas.width || size[1] !== canvas.height)
        throw Error('Output resized');
      if (i > 0) {
        intervals.push(time - previous);
        leg.intervals.push(time - previous);
      }
      previous = time;
      if (i === frames) break;
      // Timestamp readback can arrive several stations later. Capture the
      // submitting frame index even for synchronous test or driver callbacks.
      renderer.onGpuSample =
        i >= 0 && classification === 'hardware-reported'
          ? (ms) => {
              if (Number.isFinite(ms) && ms > 0) gpuByFrame[i] = ms;
            }
          : null;
      if (i === 0 && renderer.name === 'webgpu') {
        initialBatches = [stats.propAllocations ?? 0, stats.propReuses ?? 0];
      }
      const start = now();
      const resident = draw(i);
      const elapsed = now() - start;
      if (renderer.screenReflections && stats.reflectionCaptureFailed)
        throw Error('Screen reflection capture unavailable');
      if (renderer.temporalEnabled && !stats.temporal)
        throw Error('Temporal reconstruction unavailable');
      internal ??= [...stats.internalSize];
      if (internal.some((v, j) => v !== stats.internalSize[j]))
        throw Error('Internal resolution changed');
      if (i >= 0) {
        const name = resident.leg ?? 'Route';
        if (!legs.has(name))
          legs.set(name, {
            intervals: [],
            indices: [],
            pageUploads: 0,
            groupChanges: 0,
          });
        leg = legs.get(name);
        leg.indices.push(i);
        submission.push(elapsed);
        leg.pageUploads += resident.pageUploads ?? 0;
        leg.groupChanges += resident.groupChanges ?? 0;
        peakIdleBytes = Math.max(peakIdleBytes, stats.idlePropBytes ?? 0);
        draws += stats.drawCalls;
        skinned ||= !!stats.skinning?.dispatches;
        peakClusters = Math.max(peakClusters, resident.clusters ?? 0);
        peakPages = Math.max(peakPages, resident.pages ?? 0);
        peakPrefetched = Math.max(peakPrefetched, resident.prefetched ?? 0);
        peakTiles = Math.max(peakTiles, resident.chunksLoaded);
        peakBytes = Math.max(peakBytes, resident.residentBytes);
        peakScans = Math.max(peakScans, resident.scanBytes);
      }
      if (renderer.presenter) await renderer.presented;
      else if (renderer.device) {
        const done = renderer.device.queue.onSubmittedWorkDone().then(
          () => true,
          () => false,
        );
        if (queued && !(await queued)) throw Error('GPU submission failed');
        queued = done;
      }
      if (i % 12 === 0) progress(i);
    }
    if (queued && !(await queued)) throw Error('GPU submission failed');
    renderer.pollGpuQueries?.();
    signal.throwIfAborted();
    const gpuSamples = Array.from(gpuByFrame).filter(Boolean);
    return {
      scene: 'glass-tarn-v10',
      created: new Date().toISOString(),
      ...context,
      backend: renderer.name,
      adapter: stats.gpu,
      classification,
      output: size,
      internal,
      temporal: stats.temporal,
      probes: stats.probes,
      planar: renderer.planarWater,
      screenReflections: !!renderer.screenReflections,
      contactShadows: !!renderer.contactShadows,
      volumetric: renderer.atmosphere.volumetric,
      pacing: pacingStats(intervals),
      legs: Array.from(
        legs,
        ([name, { intervals, indices, pageUploads, groupChanges }]) => ({
          name,
          ...frameStats(intervals),
          submissionTiming: summarize(indices.map((i) => submission[i])),
          gpuTiming: summarize(
            indices.map((i) => gpuByFrame[i]).filter(Boolean),
          ),
          pageUploads,
          groupChanges,
        }),
      ),
      instancePool: initialBatches
        ? {
            allocations: (stats.propAllocations ?? 0) - initialBatches[0],
            reuses: (stats.propReuses ?? 0) - initialBatches[1],
            peakIdleBytes,
          }
        : null,
      meanDrawCalls: draws / frames,
      peakPrefetched,
      peakTiles,
      peakClusters,
      peakPages,
      peakTileBytes: peakBytes,
      peakScanGeometryBytes: peakScans,
      submissionTiming: summarize(submission),
      gpuTiming: summarize(gpuSamples),
      gpuCoverage: gpuSamples.length / frames,
      timerScope:
        renderer.name === 'webgpu'
          ? skinned
            ? 'skinning-through-presentation'
            : 'first-shadow-through-presentation'
          : 'render-query',
    };
  } finally {
    renderer.adaptiveResolution = adaptive;
    renderer.onGpuSample = callback;
  }
}

// Guard against cherry-picking a handful of asynchronous timer results.
// Five percent is an evidence floor, not an estimate for missing samples.
const route = [...stations.map((s) => s.name), 'Docked'];
export function timingIssue(r) {
  if (
    r.classification !== 'hardware-reported' ||
    adapterClass({ gpu: r.adapter }) !== 'hardware-reported'
  )
    return 'Unverified adapter';
  const positive = (x) => Number.isFinite(x) && x > 0;
  const covered = (timing, frames) =>
    Number.isInteger(timing?.samples) &&
    timing.samples >= Math.ceil(frames * 0.05) &&
    timing.samples <= frames &&
    positive(timing.medianMs) &&
    positive(timing.p95Ms) &&
    timing.p95Ms >= timing.medianMs;
  if (
    !positive(r.pacing?.p95Ms) ||
    r.pacing?.frames !== 3600 ||
    !covered(r.gpuTiming, 3600)
  )
    return 'Insufficient full-route timing';
  if (
    r.legs?.length !== route.length ||
    r.legs.some(
      (leg, i) =>
        leg.name !== route[i] ||
        !Number.isInteger(leg.frames) ||
        leg.frames < 1,
    ) ||
    r.legs.reduce((n, l) => n + l.frames, 0) !== 3600
  )
    return 'Incomplete route';
  for (const leg of r.legs)
    if (!covered(leg.gpuTiming, leg.frames))
      return 'Insufficient GPU samples for ' + leg.name;
  if (
    r.legs.reduce((n, l) => n + l.gpuTiming.samples, 0) !== r.gpuTiming.samples
  )
    return 'Inconsistent timer counts';
  return null;
}

// Retain every run. Only comparable, timer-backed full routes qualify.
export function baseline(runs) {
  if (runs.length !== 3) throw Error('Three full routes required');
  return series(runs);
}

const duration = (runs) =>
  runs.reduce((total, r) => total + r.pacing.elapsedMs, 0);
export function continueEndurance(runs) {
  return runs.length < 5 || (runs.length < 15 && duration(runs) < 300000);
}
export function endurance(runs) {
  if (runs.length < 5 || runs.length > 15)
    throw Error('Expected 5–15 full routes');
  const report = series(runs);
  const elapsedMs = duration(runs);
  const change = (read) => {
    const start = read(runs[0]) + read(runs[1]);
    return 100 * ((read(runs.at(-1)) + read(runs.at(-2))) / start - 1);
  };
  if (
    !runs.every(
      (r) => Number.isFinite(r.pacing.elapsedMs) && r.pacing.elapsedMs > 0,
    ) ||
    elapsedMs < 300000
  ) {
    report.eligible = false;
    report.targetHz = null;
    report.issues.push('Less than five minutes of measured frames');
  }
  return {
    ...report,
    measuredMs: elapsedMs,
    frames: 3600 * runs.length,
    pacingDriftPercent: report.eligible ? change((r) => r.pacing.p95Ms) : null,
    gpuDriftPercent: report.eligible ? change((r) => r.gpuTiming.p95Ms) : null,
    worstLegP95Ms: report.eligible
      ? route.map((name, i) => ({
          name,
          p95Ms: Math.max(...runs.map((r) => r.legs[i].p95Ms)),
        }))
      : null,
  };
}
function series(runs) {
  const key = (r) =>
    JSON.stringify([
      r.scene,
      r.browser,
      r.backend,
      r.adapter,
      r.output,
      r.internal,
      r.weather,
      r.temporal,
      r.volumetric,
      r.shaftFog,
      r.screenReflections,
      r.contactShadows,
      r.terrainRadius,
      r.planar,
      r.cinematic,
      r.shadowPages,
      r.occlusion,
      r.probes,
      r.shoreline,
      r.stumpInstances,
      r.viewport,
      r.dpr,
      r.timerScope,
      r.scanTiles,
      r.scanPlacement,
      r.scanBudgetBytes,
      r.reducedMotion,
      r.indirectLight,
    ]);
  if (runs.some((r) => r.pacing.frames !== 3600 || key(r) !== key(runs[0])))
    throw Error('Inconsistent baseline runs');
  const issues = runs.map(timingIssue);
  const eligible = issues.every((issue) => !issue);
  const times = runs.map((r) => r.pacing.p95Ms).sort((a, b) => a - b);
  return {
    runs,
    eligible,
    issues,
    medianP95Ms:
      (times[Math.floor(times.length / 2)] +
        times[Math.floor((times.length - 1) / 2)]) /
      2,
    worstP95Ms: times.at(-1),
    targetHz: !eligible
      ? null
      : times.at(-1) <= 16.7
        ? 60
        : times.at(-1) <= 33.3
          ? 30
          : 0,
  };
}
