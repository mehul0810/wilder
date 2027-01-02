// Weathering follows tilted planes of weakness. Warp the grain with the
// terrain's coarse and fine fields, then interrupt it with crossing joints.
// The same world coordinates feed both shading paths and the erosion field.
export function bedrock(gpu) {
  const scalar = gpu ? 'let' : 'float';
  const vec = gpu ? 'vec3f' : 'vec3',
    pair = gpu ? 'vec2f' : 'vec2';
  const noise = gpu ? 'cloudNoise' : 'skyNoise';
  const pos = gpu ? 'p' : 'worldPosition';
  const size = gpu ? 'worldPixel' : 'max(length(dx),length(dy))';
  const coarse = gpu ? 'region' : 'macro',
    fine = gpu ? 'grain' : 'detail';
  return `
    ${scalar} ledge = smoothstep(.12,.38,slope);
    if (ledge > .001) {
      ${scalar} strike = dot(${pos}.xz,${pair}(.82,.57));
      ${scalar} fold = dot(${pos},${vec}(.28,.91,-.17)) +
        9.*(${coarse}-.5) + 1.6*(${fine}-.5);
      ${scalar} sheet = ${noise}(${pair}(strike*.086,fold*.235))-.5;
      ${scalar} fracture = ${noise}(${pair}(
        .27*strike-.14*fold, .21*${pos}.z+.09*${pos}.y+.7*sheet))-.5;
      ${scalar} crack = (1.-smoothstep(.01,.095,abs(sheet+.32*fracture))) *
        (1.-smoothstep(.07,.45,${size}));
      granite *= 1.+ledge*(.32*sheet+.19*fracture-.24*crack);
      ${scalar} bump = ledge*(1.-smoothstep(.35,1.6,${size}));
      N = normalize(N + ${vec}(.13*fracture,.18*sheet,-.11*fracture)*bump);
    }
  `;
}

// Wind-sorted gravel on exposed lake margins, with water retained in
// low spots after rain. Remove normal detail before it aliases at distance.
export function scree(gpu) {
  const f = gpu ? 'let' : 'float',
    v = gpu ? 'vec3f' : 'vec3',
    pair = gpu ? 'vec2f' : 'vec2';
  const point = gpu ? 'p' : 'worldPosition',
    noise = gpu ? 'cloudNoise' : 'skyNoise';
  const rough = gpu ? 'mr.x' : 'rough',
    wet = gpu ? 'frame.lightColor.w' : 'uWetness';
  return `
 ${f} deposits=(1.-smoothstep(3.,9.,h))*smoothstep(-.6,.5,h)*(1.-smoothstep(.17,.43,slope));
 ${f} relief=deposits*(1.-smoothstep(.055,.18,${gpu ? 'worldPixel' : 'max(length(dx),length(dy))'}));
 if(relief>.001){
   ${gpu ? 'let' : pair} gravelUV=${point}.xz*${pair}(3.7,5.2)+${point}.y*.6;
   ${f} stone=${noise}(gravelUV);
   ${f} hollow=1.-smoothstep(.23,.54,stone);
   ${f} damp=max(${wet},1.-smoothstep(0.,1.1,h))*hollow;
   ${f} gritMask=smoothstep(.36,.74,stone);
   ${gpu ? 'let' : v} mineral=mix(${v}(.085,.067,.049),${v}(.31,.30,.26),gritMask);
   albedo=mix(albedo,mineral*(1.-.49*damp),relief*.57);
   ${rough}=mix(${rough},mix(.82,.14,damp),relief*.73);
   ao*=1.-.22*relief*hollow;
   ${gpu ? 'let' : pair} tilt=${pair}(${noise}(gravelUV+${pair}(.17,0.)),${noise}(gravelUV+${pair}(0.,.17)))-stone;
   N=normalize(N-${v}(tilt.x,0.,tilt.y)*relief*(1.-damp)*1.6);
 }`;
}

// Wind scours exposed faces. Fine branching tongues survive on sheltered
// slopes, with the high frequencies removed as the pixel footprint grows.
export function snowCover(gpu) {
  const f = gpu ? 'let' : 'float',
    v = gpu ? 'vec2f' : 'vec2';
  const p = gpu ? 'p' : 'worldPosition',
    noise = gpu ? 'cloudNoise' : 'skyNoise';
  return `
  ${gpu ? 'var' : 'float'} accumulation=0.;
  if(h>16.){
    ${gpu ? 'let' : v} face=${v}(${p}.x*.76+${p}.z*.65,${p}.y+.28*${p}.z);
    ${f} drift=${noise}(face*${v}(.068,.047));
    ${f} footprint=${gpu ? 'worldPixel' : 'max(length(dx),length(dy))'};
    ${f} tongues=(${noise}(face*${v}(.41,.095)+drift*1.7)-.5)*
      (1.-smoothstep(.4,2.2,footprint));
    ${f} shelter=drift-.5+.72*tongues-.18*N.x+.09*N.z;
    ${f} edge=.5+min(2.,footprint);
    ${f} line=smoothstep(22.-edge,31.+edge,h+8.*shelter);
    accumulation=line*(1.-smoothstep(.31,.55,slope-.29*shelter));
  }`;
}
