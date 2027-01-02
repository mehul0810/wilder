// A half-frame shutter at 60 Hz. Do not carry a pose across cuts or pauses.
export function surveyLens(
  camera,
  atmosphere,
  previous,
  time,
  focus,
  enabled,
  moving,
) {
  const pose = {
    position: camera.position,
    target: camera.target,
    fov: camera.fov,
    time,
  };
  const dt = previous ? time - previous.time : 0;
  const continuous = moving && dt > 0 && dt < 0.2;
  const blend = continuous ? 1 - Math.exp(-dt * 4) : 1;
  const ev = enabled ? 0.65 * (1 - atmosphere.sunDim) : 0;
  atmosphere.compensationEV =
    (atmosphere.compensationEV ?? 0) * (1 - blend) + ev * blend;
  camera.mm = 28;
  camera.aperture = enabled ? 2.4 : null;
  camera.focus =
    (camera.focus ?? focus) * (1 - blend) +
    Math.max(2, Math.min(45, focus)) * blend;
  camera.shutterPose = null;
  if (enabled && continuous) {
    const mix = (a, b) =>
      a.map((v, i) => v + (b[i] - v) * Math.min(1, 1 / (120 * dt)));
    camera.shutterPose = {
      position: mix(pose.position, previous.position),
      target: mix(pose.target, previous.target),
    };
  }
  return pose;
}
