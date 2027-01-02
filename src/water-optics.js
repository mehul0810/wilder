import { rippleSlopes } from './lake-interaction.js';
// Horizontal velocity preserves the direction of reverse paddling.
export function kayakWake(
  { x, z, yaw, speed },
  moving,
  out = new Float32Array(4),
) {
  const velocity = moving ? speed : 0;
  out[0] = x;
  out[1] = z;
  out[2] = Math.sin(yaw) * velocity;
  out[3] = -Math.cos(yaw) * velocity;
  return out;
}

// Analytic wave slopes. Fade short wavelengths first to avoid shimmer
// on grazing rays. The reflection pass must use the same displaced normal.
export function waves(gpu, source = 'ripples') {
  const f = gpu ? 'let' : 'float',
    pair = gpu ? 'let' : 'vec2',
    v = gpu ? 'vec2f' : 'vec2';
  const mutable = gpu ? 'var' : 'vec2';
  return `
  ${mutable} disturbance=${v}(0.);
  ${gpu ? 'var' : 'float'} froth=0.;
  ${pair} offsetHull=p-wake.xy;
  ${f} speed2=dot(wake.zw,wake.zw);
  if(speed2>.04 && dot(offsetHull,offsetHull)<196.){
    ${f} speedHull=sqrt(speed2);
    ${pair} forwardHull=wake.zw/speedHull;
    ${pair} sideHull=${v}(-forwardHull.y,forwardHull.x);
    ${f} behind=-dot(offsetHull,forwardHull);
    ${f} across=dot(offsetHull,sideHull);
    ${f} strength=smoothstep(.2,5.,speedHull)*smoothstep(-1.6,-.1,behind)*(1.-smoothstep(3.,12.,behind));
    ${f} ridge=abs(across)-.36-.35*behind;
    ${f} crestHull=exp(-ridge*ridge*3.)*strength;
    ${f} phase=ridge*9.-t*3.;
    disturbance=(sign(across)*sideHull+.35*forwardHull)*(.125*crestHull*cos(phase));
    froth=crestHull*(.35+.28*sin(phase))+.23*strength*exp(-across*across*2.);
  }
  ${rippleSlopes(gpu, source)}
  ${f} swell=sin(dot(p,${v}(.41,-.22))+t*.81);
  ${f} gust=.75+.25*sin(dot(p,${v}(.17,.37))-t*.73);
  ${pair} slope=${v}(.0462*cos(p.x*2.2+t*2.+swell),.0372*cos(p.y*3.1-t*2.4+1.8*gust));
  ${pair} ripple=${v}(cos(dot(p,${v}(8.,3.))+4.*t+swell),sin(dot(p,${v}(-4.,9.))-5.*t+gust));
  ${pair} crossWave=${v}(.036,-.021)*cos(dot(p,${v}(1.5,-.88))-t*2.7);
  ${pair} gradient=disturbance+gust*(crossWave+(slope+.018*min(wind,3.)*ripple*(1.-smoothstep(5.,32.,d)))*(1.-smoothstep(22.,95.,d)))*(.5+.5*min(wind,2.));
  `;
}
export const waterOptics = (source) => `
fn waterSurface(p:vec2f,t:f32,wind:f32,d:f32,wake:vec4f)->vec4f{
 ${waves(true, source)}
 return vec4f(normalize(vec3f(-gradient.x,1.,-gradient.y)),froth);
}
${waterFresnel(true)}`;

// Unpolarized Fresnel reflectance from air into water, index 1.333.
export function waterFresnel(gpu) {
  const f = gpu ? 'let' : 'float';
  return `
${gpu ? 'fn interfaceReflectance(c:f32)->f32' : 'float interfaceReflectance(float c)'}{
 ${f} cosine=clamp(c,0.,1.);
 ${f} transmitted=sqrt(1.-(1.-cosine*cosine)/(1.333*1.333));
 ${f} s=(cosine-1.333*transmitted)/(cosine+1.333*transmitted);
 ${f} p=(1.333*cosine-transmitted)/(1.333*cosine+transmitted);
 return .5*(s*s+p*p);
}`;
}

// Height samples are packed as high and low bytes. Decode after linear
// filtering and map grid endpoints to texel centres on both backends.
export const lakeDepth = `
@group(0) @binding(5) var elevation: texture_2d<f32>;
struct Lake { centerSpan: vec4f, bounds: vec4f }
@group(0) @binding(6) var<uniform> lake: Lake;
fn depthAt(p:vec3f, fallback:f32)->f32{
  if(lake.centerSpan.z<=0.){return fallback;}
  let uv=(p.xz-lake.centerSpan.xy)/lake.centerSpan.z+.5;
  if(any(uv<vec2f(0.))||any(uv>vec2f(1.))){return 8.;}
  let grid=(uv*(lake.centerSpan.w-1.)+.5)/lake.centerSpan.w;
  let rg=textureSampleLevel(elevation,materialSampler,grid,0.).rg;
  let floorHeight=mix(lake.bounds.x,lake.bounds.y,dot(rg,vec2f(256.,1.))/257.);
  return max(0.,p.y-floorHeight);
}`;
