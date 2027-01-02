// Filtering depth before validation can invent a surface between objects.
// Reconstruct bilinear colour from matching taps only. Alpha carries the
// supported fraction of the footprint, including at viewport boundaries.
export function historyFilter(gpu) {
  const v = gpu ? 'vec4f' : 'vec4';
  const f = gpu ? 'vec2f' : 'vec2';
  const i = gpu ? 'vec2i' : 'ivec2';
  const decl = (type, name) => (gpu ? 'let ' + name : type + ' ' + name);
  return `
${gpu ? 'fn gatherHistory(uv:vec2f,z:f32)->vec4f' : 'vec4 gatherHistory(vec2 uv,float z)'}{
  ${decl(i, 'size')}=${gpu ? 'vec2i(textureDimensions(history))' : 'textureSize(history,0)'};
  ${decl(f, 'p')}=uv*${f}(size)-.5;
  ${decl(i, 'origin')}=${i}(floor(p));
  ${decl(f, 't')}=fract(p);
  ${gpu ? 'var total' : 'vec4 total'}=${v}(0.);
  for(${gpu ? 'var' : 'int'} y=0;y<2;y++){
    for(${gpu ? 'var' : 'int'} x=0;x<2;x++){
      ${decl(i, 'q')}=origin+${i}(x,y);
      if(q.x<0 || q.y<0 || q.x>=size.x || q.y>=size.y){continue;}
      ${decl(v, 'tap')}=${gpu ? 'textureLoad' : 'texelFetch'}(history,q,0);
      if(abs(tap.a-z)<=.015*abs(z)){
        ${decl(f, 'w')}=1.-abs(t-${f}(${i}(x,y)));
        total+=${v}(tap.rgb,1.)*(w.x*w.y);
      }
    }
  }
  return ${v}(total.rgb/max(total.a,.00001),total.a);
}`;
}

// Clip along the ray from the neighborhood center to the old color.
// Preserving this direction avoids per-channel hue shifts at moving edges.
export function varianceClip(gpu) {
  const v = gpu ? 'vec3f' : 'vec3',
    decl = gpu ? 'let' : 'vec3',
    scalar = gpu ? 'let' : 'float';
  return `
 ${decl} lower=max(lo,mean-1.35*sigma);
 ${decl} upper=min(hi,mean+1.35*sigma);
 ${decl} midpoint=.5*(lower+upper);
 ${decl} extent=max(.5*(upper-lower),${v}(.00001));
 ${decl} relative=abs(old-midpoint)/extent;
 ${scalar} distanceBox=max(relative.x,max(relative.y,relative.z));
 ${decl} clipped=clamp(midpoint+(old-midpoint)/max(1.,distanceBox),lower,upper);
 `;
}

// Water carries negative view depth. Its projected position is stable, but
// moving highlights and reflected silhouettes can change much faster than
// the geometry. Limit the reuse of old radiance even on a stationary lake.
export function waterHistory(gpu) {
  const v = gpu ? 'vec3f' : 'vec3';
  const f = gpu ? 'let' : 'float';
  return `
${gpu ? 'fn filterWater(color:vec3f,past:vec4f,travel:f32)->vec3f' : 'vec3 filterWater(vec3 color,vec4 past,float travel)'} {
  ${f} scale=.04+length(color);
  ${f} change=length(past.rgb-color)/scale;
  ${f} trust=(1.-smoothstep(.14,.56,change))*exp(-.18*travel);
  ${gpu ? 'let' : v} limit=${v}(.16*scale);
  return color+clamp(past.rgb-color,-limit,limit)*(.65*past.a*trust);
}`;
}
