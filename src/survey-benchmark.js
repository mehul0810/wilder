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
}) {
  if (![120, 3600].includes(frames))
    throw RangeError('Unsupported survey duration');
  const { canvas, renderStats: stats } = renderer;
  const size = [canvas.width, canvas.height];
  const adaptive = renderer.adaptiveResolution,
    callback = renderer.onGpuSample;
  const intervals = [],
    samples = [];
  const sample = (ms) => {
    if (Number.isFinite(ms) && ms > 0) samples.push(ms);
  };
  let previous,
    queued,
    internal,
    draws = 0,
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
      if (i > 0) intervals.push(time - previous);
      previous = time;
      if (i === frames) break;
      renderer.onGpuSample = i >= 0 ? sample : null;
      const resident = draw(i);
      if (renderer.temporalEnabled && !stats.temporal)
        throw Error('Temporal reconstruction unavailable');
      internal ??= [...stats.internalSize];
      if (internal.some((v, j) => v !== stats.internalSize[j]))
        throw Error('Internal resolution changed');
      if (i >= 0) {
        draws += stats.drawCalls;
        peakClusters = Math.max(peakClusters, resident.clusters ?? 0);
        peakPages = Math.max(peakPages, resident.pages ?? 0);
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
    const classification = adapterClass(stats);
    return {
      scene: 'glass-tarn-v3',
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
      volumetric: renderer.atmosphere.volumetric,
      pacing: pacingStats(intervals),
      meanDrawCalls: draws / frames,
      peakTiles,
      peakClusters,
      peakPages,
      peakTileBytes: peakBytes,
      peakScanGeometryBytes: peakScans,
      gpuTiming:
        classification === 'hardware-reported' && samples.length
          ? {
              samples: samples.length,
              medianMs: frameStats(samples).medianMs,
              p95Ms: frameStats(samples).p95Ms,
            }
          : null,
    };
  } finally {
    renderer.adaptiveResolution = adaptive;
    renderer.onGpuSample = callback;
  }
}
