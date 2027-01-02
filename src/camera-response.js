// The sky provides a relative linear exposure. Positive compensation opens
// the camera by one stop per EV. Manual mode meters a calibrated luminance.
export function exposureScale(sky, camera) {
  return (
    (camera.exposure ?? 1) *
    2 ** (camera.compensationEV ?? 0) *
    (camera.ev100 == null ? sky.exposure : 1 / (1.2 * 2 ** camera.ev100))
  );
}

export function ev100(aperture, seconds, iso = 100) {
  if (![aperture, seconds, iso].every((x) => Number.isFinite(x) && x > 0))
    throw new RangeError('Invalid camera settings');
  return Math.log2(((aperture ** 2 / seconds) * 100) / iso);
}
