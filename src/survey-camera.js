import { navigable } from './survey.js';

// Camera state advances on simulation ticks, independent of display cadence.
// Keep the tracking boom over navigable water near the pier and shoreline.
export function trackingStep(s, dt) {
  const rig = (s.rig ??= { heading: s.yaw, blend: 0 });
  const turn = Math.atan2(
    Math.sin(s.yaw - rig.heading),
    Math.cos(s.yaw - rig.heading),
  );
  rig.heading += turn * -Math.expm1(-5 * dt);
  const speed = Math.min(1, Math.abs(s.speed) / 8);
  rig.blend += (speed - rig.blend) * -Math.expm1(-2 * dt);
}

export function surveyCamera(s, cinematic, reduced) {
  const { x, z, yaw, elapsed: t } = s;
  const bob = reduced ? 0 : 0.035 * Math.sin(t * 2);
  if (!cinematic || reduced || !s.rig)
    return {
      position: [x, 1.16 + bob, z],
      target: [x + 10 * Math.sin(yaw), 0.38 + bob, z - 10 * Math.cos(yaw)],
      fov: 54,
    };
  const { heading, blend } = s.rig;
  const dx = Math.sin(heading),
    dz = -Math.cos(heading);
  const side = 0.65 * blend * Math.sin(t * 0.29);
  const reach = 4.2 * blend;
  const bx = -dx * reach - dz * side,
    bz = -dz * reach + dx * side;
  let safe = 1;
  for (let i = 1; i <= 6; i++) {
    if (!navigable(x + (bx * i) / 6, z + (bz * i) / 6)) {
      safe = (i - 1) / 6;
      let edge = i / 6;
      for (let j = 0; j < 5; j++) {
        const mid = (safe + edge) * 0.5;
        if (navigable(x + bx * mid, z + bz * mid)) safe = mid;
        else edge = mid;
      }
      break;
    }
  }
  return {
    position: [x + bx * safe, 1.16 + bob + 1.6 * blend, z + bz * safe],
    target: [
      x + dx * (10 - 5 * blend),
      0.38 + 0.44 * blend,
      z + dz * (10 - 5 * blend),
    ],
    fov: 54 + 5 * blend,
  };
}
