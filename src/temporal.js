import { historyFilter, varianceClip, waterHistory } from './temporal-history.js';
// Eight centered Halton samples in pixel units.
export function jitterProjection(matrix, frame, width, height) {
  const i = frame % 8;
  matrix[8] += ([8,4,12,2,10,6,14,1][i] - 7.125) / (8 * width);
  matrix[9] += ([3,6,1,4,7,2,5,8][i] - 4.5) / (4.5 * height);
}

export const temporalFragment = `#version 300 es
precision highp float;
in vec2 vUv;
uniform highp sampler2D currentColor, currentDepth, history, motionMap;
uniform mat4 inverseVP, previousVP;
uniform bool valid;
out vec4 result;
// Luma and two signed chroma channels, in linear HDR.
vec3 toYCoCg(vec3 c){
  return vec3(dot(c,vec3(.25,.5,.25)),.5*(c.r-c.b),.5*c.g-.25*(c.r+c.b));
}
vec3 toRGB(vec3 c){return vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z);}
${historyFilter(false)}
${waterHistory(false)}
void main(){
  vec3 color = texture(currentColor,vUv).rgb;
  float depth = texture(currentDepth,vUv).r;
  vec4 world = inverseVP * vec4(vec3(vUv,depth)*2.-1.,1.);
  // Store camera-space distance in history alpha. Sky has no geometry.
  result = vec4(color, depth >= 1. ? 0. : 1./world.w);
  if(depth >= 1.) return;
  ivec2 pixel = ivec2(vUv*vec2(textureSize(motionMap,0)));
  vec4 prev = texelFetch(motionMap,pixel,0);
  bool water=prev.w==1. && prev.z==-3.;
  if(water) result.a=-result.a;
  if(!valid) return;
  if(water) prev=previousVP*(world/world.w);
  if(prev.w <= 0. || abs(prev.z)>prev.w) return;
  vec2 uv = prev.xy/prev.w*.5+.5;
  // The motion buffer represents pixel centres at the internal resolution.
  // Carry each output sample's fractional offset into the full-size history.
  vec2 size = vec2(textureSize(currentColor,0));
  bool upscale = textureSize(history,0).x > int(size.x);
  if(upscale && !water) uv+=vUv-(vec2(pixel)+.5)/size;
  if(any(lessThan(uv,vec2(0))) || any(greaterThan(uv,vec2(1)))) return;
  vec4 past = gatherHistory(uv,water ? -prev.w : prev.w);
  if(water){
    result.rgb=filterWater(color,past,length((uv-vUv)*size));
    return;
  }
  if(past.a<=.00001) return;
  vec3 center=toYCoCg(color), lo=center, hi=center;
  vec3 sum=center, squares=center*center;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    if(x==0 && y==0){continue;}
    vec3 c=toYCoCg(textureLod(currentColor,vUv+vec2(x,y)/size,0.).rgb);
    lo=min(lo,c);
    hi=max(hi,c);
    sum+=c;
    squares+=c*c;
  }
  vec3 mean=sum/9.;
  vec3 sigma=sqrt(max(vec3(0.),squares/9.-mean*mean));
  vec3 old=toYCoCg(past.rgb);
  ${varianceClip(false)}
  float reactive=smoothstep(.08,.5,length(old-clipped)/max(.02,center.x));
  if(upscale) center.x=clamp(center.x+.22*(center.x-mean.x),lo.x,hi.x);
  float motion=length((uv-vUv)*size);
  result.rgb=max(vec3(0.),toRGB(mix(center,clipped,past.a*.88*(1.-reactive)*exp(-.045*motion))));
}`;
