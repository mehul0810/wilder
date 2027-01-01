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
