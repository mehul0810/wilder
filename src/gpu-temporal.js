import {
  historyFilter,
  varianceClip,
  waterHistory,
} from './temporal-history.js';
import { GpuMotion } from './gpu-motion.js';
import { invertMat4, multiplyMat4 } from './math3d.js';
import { jitterProjection } from './temporal.js';

// History stores HDR with signed view depth. Zero depth excludes
// sky and reactive surfaces from both sides of a subsequent reprojection.
const resolveShader = (surface) => `
struct Frame { reprojection:mat4x4f, planes:vec4f }
@group(0) @binding(0) var markers:texture_2d<f32>;
@group(0) @binding(1) var depthMap:texture_depth_2d;
@group(0) @binding(2) var history:texture_2d<f32>;
@group(0) @binding(3) var linearSampler:sampler;
@group(0) @binding(5) var motion:texture_2d<f32>;
@group(0) @binding(4) var<uniform> frame:Frame;
@vertex fn quad(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(select(-1.,3.,i==1u),select(-1.,3.,i==2u),0.,1.);
}
fn channels(c:vec3f)->vec3f{
  return vec3f(dot(c,vec3f(.25,.5,.25)),.5*(c.r-c.b),.5*c.g-.25*(c.r+c.b));
}
${historyFilter(true)}
${waterHistory(true)}
${surface}
@fragment fn resolve(@builtin(position) p:vec4f)->@location(0) vec4f{
  let uv=p.xy/vec2f(textureDimensions(history));
  let size=vec2f(textureDimensions(markers));
  let pixel=vec2i(uv*size);
  var color=textureSampleLevel(markers,linearSampler,uv,0.).rgb;
  let z=textureLoad(depthMap,pixel,0);
  let marker=textureLoad(markers,pixel,0).a;
  let animated=marker>=1.375;
  let water=marker==0.;
  if(z>=1. || (!animated && marker!=1. && !water)){return vec4f(color,0.);}
  ${
    surface
      ? `if(water && (composite.effects.x>0. || camera.horizon.w==1.)){
    color=reflectSurface(uv,color,false);
  }`
      : ''
  }
  let metres=frame.planes.x/(1.-z*(1.-frame.planes.x/frame.planes.y));
  let current=vec4f(color,select(metres,-metres,water));
  if(frame.planes.z==0.){return current;}
  // Wilder uses GL projection matrices. The mesh vertex shader remaps
  // clip Z to WebGPU's [0,1] range and framebuffer Y increases downwards.
  let clip=vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),2.*z-1.,1.);
  var prior=frame.reprojection*clip*metres;
  if(animated){
    prior=textureLoad(motion,pixel,0);
    let offset=uv-(vec2f(pixel)+.5)/size;
    prior.x+=offset.x*2.*prior.w;
    prior.y-=offset.y*2.*prior.w;
  }
  if(prior.w<=0. || abs(prior.z)>prior.w){return current;}
  let oldUV=prior.xy/prior.w*vec2f(.5,-.5)+.5;
  if(any(oldUV<vec2f(0.)) || any(oldUV>vec2f(1.))){return current;}
  let past=gatherHistory(oldUV,select(prior.w,-prior.w,water));
  if(water){
    return vec4f(filterWater(color,past,length((uv-oldUV)*size)),current.a);
  }
  if(past.a<=.00001){return current;}
  var center=channels(color);
  var lo=center;
  var hi=center;
  var sum=center;
  var squares=center*center;
  for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
    if(x==0 && y==0){continue;}
    let c=channels(textureSampleLevel(markers,linearSampler,uv+vec2f(f32(x),f32(y))/size,0.).rgb);
    lo=min(lo,c);
    hi=max(hi,c);
    sum+=c;
    squares+=c*c;
  }}
  let mean=sum/9.;
  let sigma=sqrt(max(vec3f(0.),squares/9.-mean*mean));
  let old=channels(past.rgb);
  ${varianceClip(true)}
  let reactive=smoothstep(.08,.5,length(old-clipped)/max(.02,center.x));
  if(frame.planes.w>0.){center.x=clamp(center.x+.22*(center.x-mean.x),lo.x,hi.x);}
  let weight=past.a*.88*(1.-reactive)*exp(-.045*length((uv-oldUV)*size));
  let c=mix(center,clipped,weight);
  return vec4f(max(vec3f(0.),vec3f(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z)),metres);
}`;

export const resolveGPU = resolveShader('');
export class GpuTemporal {
  constructor(
    device,
    target,
    width,
    height,
    raw,
    depth,
    sampler,
    surface = '',
  ) {
    this.device = device;
    const module = device.createShaderModule({ code: resolveShader(surface) });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'quad' },
      fragment: {
        module,
        entryPoint: 'resolve',
        targets: [{ format: 'rgba16float' }],
      },
    });
    this.buffer = device.createBuffer({
      size: 80,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.textures = [target(width, height), target(width, height)];
    this.views = this.textures.map((t) => t.createView());
    this.raw = raw;
    this.depth = depth;
    this.sampler = sampler;
    if (!surface) this.bind(raw);
    this.reset();
  }
  bindWater(options, frame, mirror) {
    this.water = [options, frame, mirror];
    this.bind(this.motion?.view ?? this.raw);
  }
  bind(motion) {
    const { device, raw, depth, sampler } = this;
    this.groups = this.views.map((_, i) =>
      device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          raw,
          depth,
          this.views[1 - i],
          sampler,
          { buffer: this.buffer },
          motion,
        ]
          .map((resource, binding) => ({ resource, binding }))
          .concat(
            this.water
              ? [
                  { binding: 6, resource: { buffer: this.water[0] } },
                  { binding: 7, resource: { buffer: this.water[1] } },
                  { binding: 8, resource: this.water[2] },
                ]
              : [],
          ),
      }),
    );
  }
  drawMotion(enc, vp, items, frame, width, height) {
    if (!items.length) {
      this.motion?.reset();
      return 0;
    }
    if (!this.motion) {
      this.motion = new GpuMotion(this.device, frame, width, height);
      this.bind(this.motion.view);
    }
    return this.motion.render(enc, this.depth, vp, items);
  }
  reset() {
    this.motion?.reset();
    this.frame = 0;
    this.previous = null;
  }
  jitter(projection, w, h) {
    jitterProjection(projection, this.frame, w, h);
  }
  resolve(enc, vp, near, far, upscale) {
    const i = this.frame % 2;
    const data = new Float32Array(20);
    if (this.previous) data.set(multiplyMat4(this.previous, invertMat4(vp)));
    data.set([near, far, Number(!!this.previous), Number(upscale)], 16);
    this.device.queue.writeBuffer(this.buffer, 0, data);
    const pass = enc.beginRenderPass({
      colorAttachments: [
        { view: this.views[i], loadOp: 'clear', storeOp: 'store' },
      ],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.groups[i]);
    pass.draw(3);
    pass.end();
    this.previous = vp;
    this.frame++;
    return i;
  }
  destroy() {
    this.motion?.destroy();
    this.buffer.destroy();
    for (const texture of this.textures) texture.destroy();
  }
}
