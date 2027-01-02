// Quadratic spacing concentrates shadow tests near the eye. Integrate
// exponential height density between the endpoints so jitter only changes
// the sun visibility, never the amount of fog on a uniform background.
export function volumeFog(gpu) {
  const scalar = gpu ? 'let' : 'float',
    mutable = gpu ? 'var' : 'float';
  const pair = gpu ? 'vec2f' : 'vec2';
  const eye = gpu ? 'frame.eye.xyz' : 'eye',
    horizon = gpu ? 'frame.skyHorizon.rgb' : 'uSkyHorizon';
  const light = gpu ? 'frame.lightColor.rgb' : 'effLightColor';
  const density = gpu ? 'frame.weather.z' : 'uFogDensity';
  const steps = 6;
  return `
    ${gpu ? 'let path=-delta;' : 'vec3 path=worldPosition-eye;'}
    ${scalar} distanceM=length(path);
    ${scalar} jitter=.1+.8*fract(52.982*fract(dot(floor(${gpu ? 'in.pos' : 'gl_FragCoord'}.xy),${pair}(.06711056,.00583715))));
    ${mutable} trans=1.;
    ${mutable} litFog=0.;
    ${mutable} startT=0.;
    ${mutable} startHeight=max(${eye}.y,0.);
    ${mutable} startDensity=exp(-.08*startHeight);
    for(${gpu ? 'var' : 'int'} i=0;i<${steps};i++){
      ${scalar} u=${gpu ? 'f32' : 'float'}(i+1)/${steps}.;
      ${scalar} endT=u*u;
      ${scalar} endHeight=max(${eye}.y+path.y*endT,0.);
      ${scalar} endDensity=exp(-.08*endHeight);
      ${scalar} span=.08*(endHeight-startHeight);
      ${mutable} meanDensity=.5*(startDensity+endDensity);
      if(abs(span)>.001){meanDensity=(startDensity-endDensity)/span;}
      ${gpu ? 'let' : 'vec3'} p=${eye}+path*mix(startT,endT,jitter);
      ${mutable} lit=1.;
      ${
        gpu
          ? `let q=(lightVP[1]*vec4f(p,1.)).xyz*vec3f(.5,-.5,.5)+.5;
      if(all(q>vec3f(0.)) && all(q<vec3f(1.))){
        lit=textureSampleCompareLevel(shadowDepth,shadowSampler,q.xy,1,q.z-.0006);
      }`
          : `vec3 q=(lightVP1*vec4(p,1.)).xyz*.5+.5;
      if(all(greaterThan(q,vec3(0.))) && all(lessThan(q,vec3(1.))))
        lit=step(q.z-.0006,textureLod(shadowMap1,q.xy,0.).r);`
      }
      ${scalar} opacity=1.-exp(-${density}*distanceM*(endT-startT)*meanDensity);
      // Project the first octave of the drifting cloud layer onto the
      // light ray. One noise lookup per step keeps the fog pass bounded.
      if(L.y>.025 && lit>0.){
        ${gpu ? 'let' : 'vec2'} cloudUV=(p.xz+L.xz*((275.-p.y)/L.y)+${gpu ? 'frame.weather.x' : 'uTime'}*${pair}(3.,1.2))*.004;
        ${scalar} cover=${gpu ? 'abs(frame.weather.w)' : 'uCloudCover'};
        ${scalar} shade=smoothstep(.83-.56*cover,.98-.4*cover,${gpu ? 'cloudNoise' : 'skyNoise'}(cloudUV));
        lit*=1.-.72*shade*cover;
      }
      litFog+=trans*opacity*lit;
      trans*=1.-opacity;
      startT=endT;
      startHeight=endHeight;
      startDensity=endDensity;
    }
    ${scalar} phase=.64/(12.56637*pow(1.36-1.2*clamp(dot(-V,L),-1.,1.),1.5));
    ${gpu ? 'col=col' : 'color=color'}*trans+${horizon}*(1.-trans)*.7+${light}*litFog*phase;`;
}
