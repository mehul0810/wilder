// Integrate half-second acceleration ramps analytically. Every 24 seconds
// the walker covers 21 full strides and stops at double support.
export function strideAt(time) {
  const phase = time % 24;
  const u = Math.min(phase, 21.5);
  const ramp = (x) => x * x * x * (4 - 4 * x);
  const distance = u < 0.5 ? ramp(u) : u > 21 ? 21 - ramp(21.5 - u) : u - 0.25;
  const t = Math.min(1, 2 * u, 2 * (21.5 - u));
  return {
    cycles: 21 * Math.floor(time / 24) + distance,
    speed: t * t * (3 - 2 * t),
  };
}

// Two-link IK in the character's forward plane (Y up, Z forward).
// Clamp unreachable targets, including coincident endpoints.
export function solveLimb(y, z, upper, lower, bend = 1) {
  if (
    ![y, z, upper, lower].every(Number.isFinite) ||
    upper <= 0 ||
    lower <= 0 ||
    Math.abs(bend) !== 1
  )
    throw RangeError('Invalid limb dimensions');
  const length = Math.hypot(y, z);
  const dy = length ? y / length : -1,
    dz = length ? z / length : 0;
  const reach = Math.min(
    upper + lower,
    Math.max(Math.abs(upper - lower), length),
  );
  const along = reach
    ? (reach * reach + upper * upper - lower * lower) / (2 * reach)
    : 0;
  const offset = bend * Math.sqrt(Math.max(0, upper * upper - along * along));
  return {
    jointY: dy * along + dz * offset,
    jointZ: dz * along - dy * offset,
    endY: dy * reach,
    endZ: dz * reach,
  };
}

export function walkPose(t, side, speed = 1) {
  const cycle = t + side * 0.25,
    phase = cycle - Math.floor(cycle);
  const swing = phase >= 0.5;
  const u = swing ? (phase - 0.5) * 2 : phase * 2;
  const lift = swing ? Math.sin(Math.PI * u) ** 2 : 0;
  const ankleZ = swing ? -0.32 + 0.64 * u * u * (3 - 2 * u) : 0.32 - 0.64 * u;
  const ankleY = 0.08 + 0.13 * lift;
  const hipY = 0.89 - 0.038 * Math.cos(phase * 4 * Math.PI);
  const leg = solveLimb(ankleY - hipY, ankleZ, 0.45, 0.45);
  const arm = solveLimb(
    -0.584 + 0.085 * Math.abs(ankleZ) * speed,
    -0.83 * ankleZ * speed + 0.035,
    0.31,
    0.305,
    -1,
  );
  return {
    hipY,
    ankleY,
    ankleZ,
    kneeY: hipY + leg.jointY,
    kneeZ: leg.jointZ,
    arm,
    pitch: 0.36 * lift * Math.cos(Math.PI * u),
  };
}
