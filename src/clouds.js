// Single-scattering approximation in a 120 m slab. Lengths are world meters.
export const cloudDensityGL = `
float cloudDensity(vec3 p) {
  float h = (p.y-220.)/120.;
  float envelope = smoothstep(0.,.25,h)*(1.-smoothstep(.55,1.,h));
  vec2 xz = (p.xz + uTime*vec2(3.,1.2))*.004;
  float field = skyNoise(xz)*.65 + skyNoise(xz*2.6+h)*.25
              + skyNoise(xz*6.3-h*2.)*.1;
  return envelope*smoothstep(.83-.56*uCloudCover,.98-.4*uCloudCover,field);
}
`;
export const cloudVolume = `${cloudDensityGL}
vec3 marchClouds(vec3 background,vec3 ray) {
  if (ray.y <= .025 || uCloudCover <= .01 || uEye.y >= 340.) return background;
  float start = max(0.,(220.-uEye.y)/ray.y);
  float stepSize = ((340.-uEye.y)/ray.y-start)/12.;
  float mu = clamp(dot(ray,uLightDir),-1.,1.);
  float g = .55;
  float phase = (1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
  float transmission = 1.;
  vec3 light = vec3(0.);
  for(int i=0;i<12;i++){
    vec3 p = uEye + ray*(start+(float(i)+.5)*stepSize);
    float density = cloudDensity(p);
    if(density <= .001) continue;
    float absorbed = 1.-exp(-density*.035*stepSize);
    // Three midpoint samples of the optical path to the cloud top.
    float ds=min(80.,(340.-p.y)/max(.12,uLightDir.y)/3.);
    float tau=0.;
    for(int j=0;j<3;j++) tau+=cloudDensity(p+uLightDir*((float(j)+.5)*ds));
    float sun=exp(-.035*ds*tau);
    light += transmission*absorbed*(uSkyHorizon*.42+uLightColor*phase*sun*.22);
    transmission *= 1.-absorbed;
    if(transmission < .01) break;
  }
  return mix(background,light+background*transmission,smoothstep(.025,.16,ray.y));
}`;

// Project the direct light through the same drifting density field as the sky.
export function cloudTransmission(gpu) {
  const f = gpu ? 'let' : 'float',
    v = gpu ? 'vec3f' : 'vec3';
  const pos = gpu ? 'in.worldPos' : 'worldPosition';
  const sample = gpu
    ? 'density(cloudPoint,-frame.weather.w)'
    : 'cloudDensity(cloudPoint)';
  return `
 ${gpu ? 'var' : 'float'} sunThrough=1.;
 if(${gpu ? 'frame.weather.w<-.01' : 'uVolume'} && L.y>.025 && ${pos}.y<220.){
  ${gpu ? 'let' : v} cloudPoint=${pos}+L*((275.-${pos}.y)/L.y);
  ${f} tau=${sample}*1.9/max(.28,L.y);
  sunThrough=mix(1.,max(.23,exp(-tau)),smoothstep(.025,.14,L.y));
 }`;
}
