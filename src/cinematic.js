import { invertMat4, lookAt, multiplyMat4, perspective } from './math3d.js';

// Thin lens, 36 mm gate. Radius in pixels is gain * abs(1 - focus / depth).
export function lensGain(mm, focus, aperture, width) {
  if (
    ![mm, focus, aperture, width].every((n) => Number.isFinite(n) && n > 0) ||
    focus * 1000 <= mm
  )
    throw RangeError('Invalid lens geometry');
  return (width * mm * mm) / (72 * aperture * (1000 * focus - mm));
}

// The shutter pose is sampled from the same shot, independent of frame
// cadence. A still or cut has no earlier pose and hence no motion trails.
export function lensFrame(camera, width, height, near, far) {
  const { focus, aperture, shutterPose } = camera;
  const velocities = camera.velocities ?? [];
  if (!aperture && !shutterPose && !velocities.length) return null;
  if (velocities.length > 8)
    throw RangeError('Eight independent motion groups supported');
  const data = new Float32Array(velocities.length ? 52 : 20);
  data.set([
    focus ?? 1,
    aperture ? lensGain(camera.mm, focus, aperture, width) : 0,
    near,
    far,
  ]);
  if (shutterPose || velocities.length) {
    const projection = perspective(camera.fov, width / height, near, far);
    const vp = (pose) =>
      multiplyMat4(projection, lookAt(pose.position, pose.target));
    const previous = vp(shutterPose ?? camera);
    data.set(multiplyMat4(previous, invertMat4(vp(camera))), 4);
    // Translate by the distance traveled during a 1/120 second exposure.
    // Clip-space offsets are divided by current view depth in the shader.
    velocities.forEach((velocity, i) => {
      if (velocity.length !== 3 || !velocity.every(Number.isFinite))
        throw RangeError('Invalid velocity');
      for (let row = 0; row < 4; row++)
        data[20 + 4 * i + row] =
          -(
            previous[row] * velocity[0] +
            previous[row + 4] * velocity[1] +
            previous[row + 8] * velocity[2]
          ) / 120;
    });
  }
  return data;
}

export const lensGL = `
uniform highp sampler2D lensDepth;
uniform vec4 lens;
uniform mat4 shutter;
uniform highp sampler2D objectIds;
uniform vec4 travel[8];
float metres(float z){return lens.z/(1.-z*(1.-lens.z/lens.w));}
vec3 lensColor(vec2 uv,vec3 base,out bool blurred){
  float z=textureLod(lensDepth,uv,0.).r;
  float depth=metres(z);
  float radius=min(14.,lens.y*abs(1.-lens.x/depth));
  vec4 prior=shutter*vec4(uv*2.-1.,z*2.-1.,1.);
  int groupId=int(round(texelFetch(objectIds,ivec2(uv*vec2(textureSize(objectIds,0))),0).a))-2;
  if(groupId>=0 && groupId<8)prior+=travel[groupId]/depth;
  vec2 size=vec2(textureSize(uScene,0));
  vec2 motion=vec2(0.);
  if(prior.w>.001) motion=(prior.xy/prior.w*.5+.5-uv)*size;
  motion*=min(1.,24./max(.001,length(motion)));
  blurred=radius+length(motion)>=.4;
  if(!blurred)return base;
  vec3 sum=base;
  float weight=1.;
  for(int i=0;i<12;i++){
    float t=(float(i)+.5)/12.;
    float angle=2.39996323*float(i);
    vec2 offset=vec2(cos(angle),sin(angle))*sqrt(t)*radius+motion*t;
    vec2 tap=clamp(uv+offset/size,.5/size,1.-.5/size);
    float d=metres(textureLod(lensDepth,tap,0.).r);
    float w=smoothstep(.88,.99,d/depth);
    sum+=w*textureLod(uScene,tap,0.).rgb;
    weight+=w;
  }
  return sum/weight;
}`;

export const lensGPU = `
struct Lens { params:vec4f, shutter:mat4x4f, travel:array<vec4f,8> }
@group(0) @binding(7) var<uniform> lens:Lens;
fn metres(z:f32)->f32{return lens.params.z/(1.-z*(1.-lens.params.z/lens.params.w));}
fn lensColor(uv:vec2f,base:vec3f)->vec3f{
  let size=vec2f(textureDimensions(scene));
  let inputSize=vec2f(textureDimensions(depthMap));
  let z=textureLoad(depthMap,vec2i(uv*inputSize),0);
  let depth=metres(z);
  let radius=min(14.,lens.params.y*abs(1.-lens.params.x/depth));
  var prior=lens.shutter*vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),z*2.-1.,1.);
  let groupId=i32(round(textureLoad(markers,vec2i(uv*inputSize),0).a))-2;
  if(groupId>=0 && groupId<8){prior+=lens.travel[groupId]/depth;}
  var motion=vec2f(0.);
  if(prior.w>.001){motion=(prior.xy/prior.w*vec2f(.5,-.5)+.5-uv)*size;}
  motion*=min(1.,24./max(.001,length(motion)));
  if(radius+length(motion)<.4){return base;}
  var sum=base;
  var weight=1.;
  for(var i=0;i<12;i++){
    let t=(f32(i)+.5)/12.;
    let angle=2.39996323*f32(i);
    let offset=vec2f(cos(angle),sin(angle))*sqrt(t)*radius+motion*t;
    let tap=clamp(uv+offset/size,.5/size,1.-.5/size);
    let d=metres(textureLoad(depthMap,vec2i(tap*inputSize),0));
    let w=smoothstep(.88,.99,d/depth);
    sum+=w*textureSampleLevel(scene,linearSampler,tap,0.).rgb;
    weight+=w;
  }
  return sum/weight;
}`;
