// Project across tilted bedding planes, so cliff detail survives near-vertical
// slopes. Suppress individual seams once their spacing falls below two pixels.
export function bedrock(gpu) {
  const scalar = gpu ? 'let' : 'float';
  const vec = gpu ? 'vec3f' : 'vec3';
  const noise = gpu ? 'cloudNoise' : 'skyNoise';
  const pos = gpu ? 'p' : 'worldPosition';
  const size = gpu ? 'worldPixel' : 'max(length(dx),length(dy))';
  return `
    ${scalar} fold = dot(${pos},${vec}(.28,.91,-.17)) + 2.4*${noise}(${pos}.xz*.09);
    ${scalar} joints = abs(fract(fold*.38)-.5);
    ${scalar} widthM = clamp(.38*${size},.012,.23);
    ${scalar} seam = (1.-smoothstep(.0,widthM,joints))*(.012/widthM);
    ${scalar} ledge = smoothstep(.14,.35,slope);
    ${scalar} band = sin(fold*2.3876)*(1.-smoothstep(.4,1.3,${size}));
    granite *= 1.+ledge*(.14*band-.55*seam);
    N = normalize(N+${vec}(.025,.12,-.04)*ledge*band);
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
