// Positive modes are reserved for procedural finishes. Negative values
// address virtual facade pages on WebGPU.
export function surfaceMode(m) {
  if (m.standingSeam) return 8;
  if (m.frostedPane) return 9;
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
  const v = gpu ? 'vec3f' : 'vec3',
    uv = gpu ? 'vec2f' : 'vec2';
  const local = gpu ? 'let' : v;
  return `
    if (${mode} == ${gpu ? '4.' : '4'}) {
      // Vertical cladding and horizontal decking have different fibre axes.
      ${local} axis=mix(${v}(0.,0.,1.),${v}(1.,0.,0.),step(.7,abs(N.z)));
      ${scalar} acrossBoard=dot(${position},axis);
      ${scalar} alongBoard=mix(${position}.y,${position}.x,step(.7,abs(N.y)));
      ${scalar} board=floor(acrossBoard*4.);
      ${scalar} tone=${noise}(${uv}(board,7.));
      ${scalar} wave=${noise}(${uv}(acrossBoard*3.8,alongBoard*1.6));
      ${scalar} grainU=acrossBoard+.032*wave+.08*tone;
      ${scalar} coarse=${noise}(${uv}(grainU*16.,alongBoard*.85))-.5;
      ${scalar} fine=${noise}(${uv}(grainU*61.,alongBoard*2.))-.5;
      ${scalar} grain=coarse*(1.-smoothstep(.025,.12,worldPixel))
          +(.72*fine+.18*sin(grainU*245.))*(1.-smoothstep(.004,.018,worldPixel));
      albedo*=.74+.39*tone+.54*grain;
      N=normalize(N+(axis-N*dot(axis,N))*.19*grain);
      ${rough}=clamp(.59+.19*grain+.1*coarse,.32,.86)${gpu ? '*(1.-.5*wet)' : ''};
    }
    if(${mode} == ${gpu ? '8.' : '8'}) {
      // Rolled metal panels with a raised folded seam every half metre.
      ${scalar} strip=${position}.x*2.;
      ${scalar} sheet=${noise}(${uv}(floor(strip),.4));
      ${scalar} runoff=${noise}(${uv}(strip*4.,${position}.z*.69));
      ${scalar} ridge=fract(strip)-.5;
      ${scalar} relief=(1.-smoothstep(.015,.085,abs(ridge)))*(1.-smoothstep(.035,.16,worldPixel));
      ${local} side=${v}(1.,0.,0.)-N*N.x;
      N=normalize(N+side*(sign(ridge)*relief*.84+.07*(runoff-.5)));
      ${rough}=clamp(${rough}+.18*(runoff-.5)+.09*(sheet-.5),.12,.92);
      ao*=1.-.36*relief;
      albedo*=.72+.35*sheet+.21*runoff;
    }
    if(${mode} == ${gpu ? '9.' : '9'}) {
      // Diffusing glass over warm interior lights, with mineral deposits.
      ${pair} pane=${uv}(${position}.x+${position}.z,${position}.y);
      ${scalar} dust=${noise}(pane*${uv}(12.,2.3));
      ${scalar} lightPool=${noise}(pane*${uv}(.85,1.32));
      emission*=(.26+lightPool*lightPool)*(.73+.4*dust);
      ${rough}=.18+.2*dust;
    }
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
