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
void main(){
  vec3 color = texture(currentColor,vUv).rgb;
  float depth = texture(currentDepth,vUv).r;
  vec4 world = inverseVP * vec4(vec3(vUv,depth)*2.-1.,1.);
  // Store camera-space distance in history alpha. Sky has no geometry.
  result = vec4(color, depth >= 1. ? 0. : 1./world.w);
  if(!valid || depth >= 1.) return;
  ivec2 pixel = ivec2(vUv*vec2(textureSize(motionMap,0)));
  vec4 prev = texelFetch(motionMap,pixel,0);
  if(prev.w <= 0. || abs(prev.z)>prev.w) return;
  vec2 uv = prev.xy/prev.w*.5+.5;
  if(any(lessThan(uv,vec2(0))) || any(greaterThan(uv,vec2(1)))) return;
  vec4 past = texture(history,uv);
  if(abs(prev.w-past.a) > .015*prev.w) return;
  vec2 size = vec2(textureSize(currentColor,0));
  vec3 lo=color, hi=color;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec3 c=texture(currentColor,vUv+vec2(x,y)/size).rgb;
    lo=min(lo,c);
    hi=max(hi,c);
  }
  float motion=length((uv-vUv)*size);
  result.rgb=mix(color,clamp(past.rgb,lo,hi),.88*exp(-.045*motion));
}`;
