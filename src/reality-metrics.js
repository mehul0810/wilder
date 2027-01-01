// Rectilinear lens with a 36 mm wide gate cropped to 16:9.
export function verticalFov(mm) {
  if (!Number.isFinite(mm) || mm <= 0)
    throw new RangeError('Invalid focal length');
  return (360 / Math.PI) * Math.atan((36 * 9) / 16 / (2 * mm));
}
const linear = Float64Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
);
export function luminanceError(a, b) {
  if (!a.length || a.length !== b.length || a.length % 4)
    throw new RangeError('Expected matched RGBA pixels');
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const diff =
      0.2126 * (linear[a[i]] - linear[b[i]]) +
      0.7152 * (linear[a[i + 1]] - linear[b[i + 1]]) +
      0.0722 * (linear[a[i + 2]] - linear[b[i + 2]]);
    sum += diff * diff;
  }
  return Math.sqrt(sum / (a.length / 4));
}
export function frameStats(intervals) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1];
  return {
    frames: sorted.length,
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    meanFps: (1000 * sorted.length) / sorted.reduce((a, b) => a + b, 0),
  };
}

// Fixed sample counts keep camera and simulation paths identical even
// when devices present frames at different rates.
export const sampleCounts = [120, 3600, 18000];
export function pacingStats(intervals) {
  if (
    !sampleCounts.includes(intervals.length) ||
    !intervals.every((v) => Number.isFinite(v) && v > 0)
  )
    throw RangeError('Invalid pacing samples');
  const sorted = [...intervals].sort((a, b) => a - b);
  const first = frameStats(intervals.slice(0, 120));
  const last = frameStats(intervals.slice(-120));
  return {
    ...frameStats(intervals),
    elapsedMs: intervals.reduce((a, b) => a + b, 0),
    p99Ms: sorted[Math.ceil(0.99 * sorted.length) - 1],
    worstMs: sorted.at(-1),
    over33ms: intervals.filter((v) => v > 1000 / 30).length,
    over50ms: intervals.filter((v) => v > 50).length,
    first120P95Ms: first.p95Ms,
    last120P95Ms: last.p95Ms,
    driftPercent: (100 * (last.p95Ms - first.p95Ms)) / first.p95Ms,
  };
}
