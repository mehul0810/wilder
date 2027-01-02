// Positive modes are reserved for procedural finishes. Negative values
// address virtual facade pages on WebGPU.
export function surfaceMode(m) {
  if (m.shore) return 7;
  if (m.terrain) return 1;
  if (m.timber) return 4;
  if (m.weave) return 5;
  if (m.travertine) return 6;
  return m.grain ? 3 : 0;
}

// World-space projection for static furnishings. Use the pixel footprint
// to attenuate small features before the weave reaches the Nyquist limit.
export function finishShader(gpu) {
  const scalar = gpu ? 'let' : 'float';
  const pair = gpu ? 'let' : 'vec2';
  const noise = gpu ? 'cloudNoise' : 'skyNoise';
  const position = gpu ? 'in.worldPos' : 'worldPosition';
  const mode = gpu ? 'obj.surface.z' : 'uSurfaceMode';
  const rough = gpu ? 'mr.x' : 'rough';
  return `
    if (${mode} == ${gpu ? '5.' : '5'}) {
      ${pair} uvw = ${position}.xy + ${position}.zz * .71;
      ${scalar} yarn = ${noise}(uvw*74.)-.5;
      ${scalar} warp = sin(uvw.x*640.)*sin(uvw.y*640.);
      ${scalar} nap = .23*(${noise}(uvw*16.)-.5)
          + .63*yarn*(1.-smoothstep(.004,.013,worldPixel))
          + .24*warp*(1.-smoothstep(.001,.004,worldPixel));
      albedo *= 1.+nap;
      ${rough} = clamp(${rough}+.18*nap,.1,1.);
    }
    if (${mode} == ${gpu ? '6.' : '6'}) {
      ${pair} slab = ${position}.xz + ${position}.yy*.76;
      ${scalar} fold = ${noise}(slab*3.)+.22*${noise}(slab*12.);
      ${scalar} seam = abs(sin(slab.y*13.+slab.x*4.+fold*5.));
      ${scalar} veins = (1.-smoothstep(.02,.24,seam))*(1.-smoothstep(.004,.019,worldPixel));
      ${scalar} pits = smoothstep(.68,.9,${noise}(slab*110.))*(1.-smoothstep(.002,.009,worldPixel));
      albedo *= .76+.39*fold-.31*veins-.33*pits;
      ${rough} = clamp(${rough}+.1*veins+.28*pits,.1,1.);
    }`;
}
