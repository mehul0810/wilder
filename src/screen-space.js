// Both renderers store perspective depth in [0, 1]. Clip w is positive
// camera distance along the view axis. Only texture Y differs between APIs.
function dialect(gpu, depth) {
  return {
    value: gpu ? 'let' : 'float',
    variable: gpu ? 'var' : 'float',
    index: gpu ? 'var' : 'int',
    scalar: gpu ? 'f32' : 'float',
    pair: gpu ? 'vec2f' : 'vec2',
    triple: gpu ? 'vec3f' : 'vec3',
    quad: gpu ? 'vec4f' : 'vec4',
    pixel: gpu ? 'vec2i' : 'ivec2',
    extent: gpu
      ? 'vec2f(textureDimensions(depthMap))'
      : `vec2(textureSize(${depth},0))`,
    axis: gpu ? 'vec2f(.5,-.5)' : 'vec2(.5)',
    sample: (xy) =>
      gpu ? `textureLoad(depthMap,${xy},0)` : `texelFetch(${depth},${xy},0).r`,
  };
}

// March in metres with quadratic spacing, then refine just the first
// front-to-back crossing. Reject depth discontinuities instead of smearing
// foreground objects over water. A zero weight leaves the mirror or sky intact.
export function reflectionTrace(gpu) {
  const {
    value,
    variable,
    index,
    scalar,
    pair,
    triple,
    quad,
    pixel,
    extent,
    axis,
    sample,
  } = dialect(gpu, 'opaqueDepth');
  const vp = gpu ? 'camera.vp' : 'opticsVP';
  return `
${gpu ? 'fn traceReflection(origin:vec3f,direction:vec3f,planes:vec2f)->vec3f' : 'vec3 traceReflection(vec3 origin,vec3 direction,vec2 planes)'}{
  ${gpu ? 'let' : 'vec2'} size=${extent};
  ${gpu ? 'let' : 'vec4'} startClip=${vp}*${quad}(origin,1.);
  ${gpu ? 'let' : 'vec4'} stride=${vp}*${quad}(direction,0.);
  ${value} range=1.-planes.x/planes.y;
  ${variable} lo=0.;
  ${gpu ? 'var' : 'bool'} front=false;
  for(${index} i=1;i<=16;i++){
    ${variable} hi=.36*${scalar}(i*i);
    ${gpu ? 'var' : 'vec4'} q=startClip+stride*hi;
    if(q.w<=planes.x || q.w>=planes.y){break;}
    ${gpu ? 'var' : 'vec2'} uv=q.xy/q.w*${axis}+.5;
    ${gpu ? 'let' : 'vec2'} edge=min(uv,1.-uv);
    if(min(edge.x,edge.y)<=0.){break;}
    ${gpu ? 'var' : 'ivec2'} px=${pixel}(uv*size);
    ${variable} raw=${sample('px')};
    if(q.w<planes.x/(1.-raw*range)){
      front=true;
      lo=hi;
      continue;
    }
    if(!front){continue;}
    for(${index} j=0;j<5;j++){
      ${value} mid=.5*(lo+hi);
      ${gpu ? 'let' : 'vec4'} probe=startClip+stride*mid;
      ${gpu ? 'let' : 'vec2'} coord=probe.xy/probe.w*${axis}+.5;
      ${gpu ? 'let' : 'ivec2'} tap=${pixel}(coord*size);
      ${value} z=${sample('tap')};
      if(probe.w>=planes.x/(1.-z*range)){
        hi=mid;
        uv=coord;
        px=tap;
        raw=z;
        q=probe;
      }else{lo=mid;}
    }
    if(raw>=1.${gpu ? ' || textureLoad(markers,px,0).a<.7' : ''}){break;}
    ${value} gap=q.w-planes.x/(1.-raw*range);
    ${gpu ? 'let' : 'vec2'} border=min(uv,1.-uv);
    ${value} weight=smoothstep(0.,.07,min(border.x,border.y))*
      (1.-smoothstep(.06,.18+.004*q.w,gap))*(1.-smoothstep(65.,92.,hi));
    return ${triple}(uv,weight);
  }
  return ${triple}(0.);
}`;
}

// Reuse the composite depth texture. Reconstruct the centre of the actual
// depth texel even when the output is temporally upscaled. The short ray,
// bias and bounded thickness limit halos at unrelated depth layers.
export function contactTrace(gpu) {
  const {
    value,
    variable,
    index,
    scalar,
    pair,
    triple,
    pixel,
    extent,
    axis,
    sample,
  } = dialect(gpu, 'lensDepth');
  return `
${gpu ? 'fn contactVisibility(uv:vec2f,lightClip:vec4f,planes:vec2f)->f32' : 'float contactVisibility(vec2 uv,vec4 lightClip,vec2 planes)'}{
  ${gpu ? 'let' : 'vec2'} size=${extent};
  ${gpu ? 'let' : 'ivec2'} centre=${pixel}(uv*size);
  ${value} raw=${sample('centre')};
  ${value} range=1.-planes.x/planes.y;
  ${value} depth=planes.x/(1.-raw*range);
  if(raw>=1. || depth>=36.){return 1.;}
  ${gpu ? 'let' : 'vec2'} ndc=((${pair}(centre)+.5)/size-.5)/${axis};
  ${gpu ? 'let' : 'vec3'} origin=${triple}(ndc,1.)*depth;
  ${value} bias=.012+.001*depth;
  ${variable} occlusion=0.;
  for(${index} i=1;i<=8;i++){
    ${value} t=.0125*${scalar}(i*i);
    ${gpu ? 'let' : 'vec3'} p=origin+t*lightClip.xyw;
    if(p.z<=planes.x){break;}
    ${gpu ? 'let' : 'vec2'} coord=p.xy/p.z*${axis}+.5;
    ${gpu ? 'let' : 'vec2'} edge=min(coord,1.-coord);
    if(min(edge.x,edge.y)<=0.){break;}
    ${gpu ? 'let' : 'ivec2'} tap=${pixel}(coord*size);
    if(${gpu ? 'all(tap==centre)' : 'all(equal(tap,centre))'}){continue;}
    ${value} z=${sample('tap')};
    ${value} gap=p.z-planes.x/(1.-z*range);
    if(gap<=bias || gap>=.32){continue;}
    // Perspective buffer depth is affine on a plane. An opposite sample
    // distinguishes a raised blocker from a smooth back-facing receiver.
    ${gpu ? 'let' : 'ivec2'} opposite=centre+(centre-tap);
    ${gpu ? 'let' : 'vec2'} rim=min(${pair}(opposite),size-1.-${pair}(opposite));
    if(min(rim.x,rim.y)<0.){continue;}
    ${value} stepHeight=(2.*raw-${sample('opposite')}-z)*range*depth*depth/planes.x;
    ${value} weight=smoothstep(bias,2.*bias,min(gap,stepHeight))*(1.-smoothstep(.13,.32,gap));
    occlusion=max(occlusion,weight*(1.-t)*smoothstep(0.,.02,min(edge.x,edge.y)));
  }
  return 1.-.26*occlusion*(1.-smoothstep(20.,36.,depth));
}`;
}

// Reconstruct subpixel reflection hits without blending across silhouettes.
// Texture filtering alone mixes geometry at unrelated depths. Always retain
// the nearest texel, and broaden its three neighbours for rough surfaces.
export function reflectionFilter(gpu) {
  const { value, variable, index, pair, triple, quad, pixel, extent, sample } =
    dialect(gpu, 'opaqueDepth');
  const local = (t) => (gpu ? 'let' : t);
  return `
${gpu ? 'fn reflectionColor(uv:vec2f,planes:vec2f,spread:f32)->vec3f' : 'vec3 reflectionColor(vec2 uv,vec2 planes,float spread)'}{
  ${local(pair)} size=${extent};
  ${local(pixel)} center=${pixel}(uv*size);
  ${local(pair)} frac=uv*size-${pair}(center)-.5;
  ${local(pair)} part=mix(abs(frac),${pair}(.5),clamp(spread,0.,1.));
  ${value} range=1.-planes.x/planes.y;
  ${value} base=1.-${sample('center')}*range;
  ${gpu ? 'var' : quad} sum=${quad}(0.);
  for(${index} i=0;i<4;i++){
    ${local(pair)} stepUV=${pair}(${pixel}(i%2,i/2));
    ${local(pixel)} q=center+${pixel}(sign(frac)*stepUV);
    if(q.x<0 || q.y<0 || q.x>=${gpu ? 'i32' : 'int'}(size.x) || q.y>=${gpu ? 'i32' : 'int'}(size.y)){continue;}
    ${value} z=1.-${sample('q')}*range;
    ${value} support=1.-smoothstep(.006,.025,abs(z-base)/max(base,.000001));
    if(support<=0.){continue;}
    ${local(quad)} tap=${gpu ? 'textureLoad(markers,q,0)' : 'texelFetch(opaqueColor,q,0)'};
    ${gpu ? 'if(tap.a<.7){continue;}' : ''}
    ${local(pair)} w=mix(1.-part,part,stepUV);
    sum+=${quad}(tap.rgb,1.)*(support*w.x*w.y);
  }
  return sum.rgb/max(sum.a,.00001);
}`;
}
