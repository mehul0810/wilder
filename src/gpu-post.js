import { bloomSample } from './radiometry.js';
import { viewRay } from './gpu-sky.js';
import { contactTrace, reflectionTrace, reflectionFilter } from './screen-space.js';
import {skyLutVectors,atmosphereShader} from './atmosphere.js';
import {packetCount} from './lake-interaction.js';
import {waterOptics} from './water-optics.js';
import { GpuTemporal } from './gpu-temporal.js';
import {lensGPU} from './cinematic.js';
const offLens=new Float32Array(20);
// Linear HDR until the final presentation pass. The bloom pass runs at quarter resolution.
// The temporal path resolves water before storing history. Both paths
// bind the same reflection shader and never trace the same pixel twice.
const waterShader = (options, camera, mirror) => `struct Composite { settings:vec4f, effects:vec4f }
@group(0) @binding(${options}) var<uniform> composite:Composite;
@group(0) @binding(${mirror}) var mirrorMap:texture_2d<f32>;
struct Camera { vp:mat4x4f, light:vec4f, tint:vec4f, zenith:vec4f, horizon:vec4f, eye:vec4f, weather:vec4f, wake:vec4f, ripples:array<vec4f,${packetCount}>, skyLut:array<vec4f,${skyLutVectors}> }
@group(0) @binding(${camera}) var<uniform> camera:Camera;

// Match the mesh pass's perspective near/far planes and wave normals.
fn distanceAt(pixel:vec2i)->f32{
  let depth=textureLoad(depthMap,pixel,0);
  return composite.settings.z/(1.-depth*(1.-composite.settings.z/composite.settings.w));
}
${waterOptics('camera.ripples')}
${atmosphereShader(true,'camera.skyLut','camera.light.xyz')}
${viewRay}
${reflectionTrace(true)}
${reflectionFilter(true)}
fn reflectSurface(uv:vec2f,base:vec3f,wet:bool)->vec3f{
  let size=vec2f(textureDimensions(markers));
  let ndc=uv*vec2f(2.,-2.)+vec2f(-1.,1.);
  let ray=viewRay(camera.vp,ndc);
  let origin=camera.eye.xyz+ray*distanceAt(vec2i(uv*size));
  var n=vec3f(0.,1.,0.);
  if(!wet){n=waterSurface(origin.xz,camera.weather.x,camera.weather.y,length(origin-camera.eye.xyz),camera.wake).xyz;}
  let v=normalize(ray);
  let dir=reflect(v,n);
  let fresnel=interfaceReflectance(dot(-v,n))*select(1.,camera.tint.w,wet);
  var reflectedColor=base;
  if(!wet && (camera.horizon.w==1. || camera.horizon.w==3.)){
    reflectedColor=skyRadiance(dir,mix(camera.horizon.rgb,camera.zenith.rgb,clamp(dir.y,0.,1.)));
  }
  if(!wet && camera.horizon.w==1.){
    let hit=uv+clamp(n.xz*vec2f(.12,-.28),vec2f(-.025),vec2f(.025));
    let edge=min(hit,1.-hit);
    let weight=smoothstep(0.,.03,min(edge.x,edge.y));
    let r=(.45+camera.tint.w)/vec2f(textureDimensions(mirrorMap));
    let reflected=.5*(textureSampleLevel(mirrorMap,linearSampler,hit+r,0.).rgb+textureSampleLevel(mirrorMap,linearSampler,hit-r,0.).rgb);
    reflectedColor=mix(reflectedColor,reflected,weight);
  }
  if(composite.effects.x>0.){
    let hit=traceReflection(origin,dir,composite.settings.zw);
    if(hit.z>0.){
      let color=reflectionColor(hit.xy,composite.settings.zw,select(.14+.48*camera.tint.w,.8,wet));
      reflectedColor=mix(reflectedColor,color,hit.z);
    }
  }
  return mix(base,reflectedColor,fresnel);
}
`;
const shader = `
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var glow: texture_2d<f32>;
${waterShader(3,5,6)}
@group(0) @binding(4) var depthMap: texture_depth_2d;
@group(0) @binding(8) var markers:texture_2d<f32>;
${contactTrace(true)}
${lensGPU}
struct Quad { @builtin(position) p:vec4f, @location(0) uv:vec2f }
@vertex fn quad(@builtin(vertex_index) i:u32)->Quad{
  let p=vec2f(select(-1.,3.,i==1u),select(-1.,3.,i==2u));
  return Quad(vec4f(p,0.,1.),p*vec2f(.5,-.5)+.5);
}
@fragment fn extract(q:Quad)->@location(0) vec4f{
  let step=1./vec2f(textureDimensions(scene));
  var sum=vec3f(0.);
  for(var y=-1;y<=1;y+=2){for(var x=-1;x<=1;x+=2){
    let c=textureSampleLevel(scene,linearSampler,q.uv+vec2f(f32(x),f32(y))*step,0.).rgb;
    ${bloomSample(true)}
    sum+=bloom;
  }}
  return vec4f(sum*.25,1.);
}
@fragment fn present(q:Quad)->@location(0) vec4f{
  let pixel=textureSample(scene,linearSampler,q.uv);
  let mask=textureLoad(markers,vec2i(q.uv*vec2f(textureDimensions(markers))),0).a;
  var c=pixel.rgb;
  if(mask<.7 && (mask>.5 || composite.effects.z==0.) && (composite.effects.x>0. || (mask<.5 && camera.horizon.w==1.))){
    c=reflectSurface(q.uv,c,mask>.5);
  }
  if(composite.effects.y>0.){
    let lightClip=camera.vp*vec4f(camera.light.xyz,0.);
    c*=mix(1.,contactVisibility(q.uv,lightClip,composite.settings.zw),composite.effects.y);
  }
  if(camera.horizon.w==2. && abs(mask-.75)<.01){
    let ndc=q.uv*vec2f(2.,-2.)+vec2f(-1.,1.);
    let ray=normalize(viewRay(camera.vp,ndc));
    let r=1./vec2f(textureDimensions(mirrorMap));
    let other=vec2f(r.x,-r.y);
    let reflected=(textureSampleLevel(mirrorMap,linearSampler,q.uv+r,0.).rgb+textureSampleLevel(mirrorMap,linearSampler,q.uv-r,0.).rgb+
      textureSampleLevel(mirrorMap,linearSampler,q.uv+other,0.).rgb+textureSampleLevel(mirrorMap,linearSampler,q.uv-other,0.).rgb)*.25;
    c=mix(c,reflected,.04+.64*pow(1.-abs(ray.y),5.));
  }
  if(lens.params.z>0.){c=lensColor(q.uv,c);}
  if(composite.settings.y>0.){
    let step=1.5/vec2f(textureDimensions(glow));
    var sum=vec3f(0.);
    for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
      let weight=f32((2-abs(x))*(2-abs(y)));
      sum+=weight*textureSampleLevel(glow,linearSampler,q.uv+vec2f(f32(x),f32(y))*step,0.).rgb;
    }}
    c+=sum*(composite.settings.y/16.);
  }
  c=clamp(c*composite.settings.x,vec3f(0.),vec3f(1000.));
  var mapped=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),vec3f(0.),vec3f(1.));
  let centered=q.uv-.5;
  mapped *= clamp(1.-dot(centered,centered)*.24,.74,1.);
  let luma=dot(mapped,vec3f(.299,.587,.114));
  mapped=clamp(mix(vec3f(luma),mapped,1.06),vec3f(0.),vec3f(1.));
  let srgb=select(12.92*mapped,1.055*pow(mapped,vec3f(1./2.4))-.055,mapped>=vec3f(.0031308));
  return vec4f(srgb,1.);
}`;

export class GpuPost {
  async initialize(device, format) {
    this.device = device;
    const module = device.createShaderModule({ code: shader });
    const pipeline = (entryPoint, format) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'quad' },
        fragment: { module, entryPoint, targets: [{ format }] },
      });
    this.extract = await pipeline('extract', 'rgba16float');
    this.present = await pipeline('present', format);
    this.sampler = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
    });
    this.lens=device.createBuffer({size:208,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.options = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }
  invalidateHistory(){this.temporal?.reset();}
  resize(width, height, depth, frame, output) {
    this.temporal?.destroy();
    const d = this.device;
    this.scene?.destroy();
    this.glow?.destroy();
    const target = (w, h) =>
      d.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    this.scene = target(width, height);
    this.glow = target(Math.max(1, width >> 2), Math.max(1, height >> 2));
    this.view = this.scene.createView();
    this.bloomView = this.glow.createView();
    const entries = [
      { binding: 0, resource: this.view },
      { binding: 1, resource: this.sampler },
    ];
    this.extractGroup = d.createBindGroup({
      layout: this.extract.getBindGroupLayout(0),
      entries,
    });
    this.temporal=output?new GpuTemporal(d,target,output.width,output.height,this.view,depth,this.sampler,waterShader(6,7,8)):null;
    this.inputs={depth,frame};
    this.mirror=undefined;
    this.bindMirror(null);
  }
  bindMirror(view){
    if(view===this.mirror)return;
    this.mirror=view;
    const {depth,frame}=this.inputs;
    this.temporal?.bindWater(this.options,frame,view ?? this.bloomView);
    this.presentGroups = (this.temporal?.views??[this.view]).map(source=>this.device.createBindGroup({
      layout: this.present.getBindGroupLayout(0),
      entries: [
        {binding:0,resource:source},
        {binding:1,resource:this.sampler},
        {binding:8,resource:this.view},
        { binding: 2, resource: this.bloomView },
        { binding: 3, resource: { buffer: this.options } },
        { binding: 4, resource: depth },
        { binding: 5, resource: { buffer: frame } },
        { binding: 7, resource: {buffer:this.lens} },
        { binding: 6, resource: view ?? this.bloomView },
      ],
    }));
  }
  compose(enc, output, exposure, bloom, timing, near, far, lens, historyIndex=0, screenReflections=false, contactStrength=0) {
    if(lens||this.lensActive!==false)this.device.queue.writeBuffer(this.lens,0,lens??offLens);
    this.lensActive=!!lens;
    this.device.queue.writeBuffer(
      this.options,
      0,
      new Float32Array([exposure, bloom ? 0.24 : 0, near, far, Number(screenReflections), contactStrength, Number(!!this.temporal), 0]),
    );
    const draw = (view, pipeline, group) => {
      const pass = enc.beginRenderPass({
        timestampWrites: pipeline === this.present ? timing?.end : undefined,
        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    };
    if (bloom) draw(this.bloomView, this.extract, this.extractGroup);
    draw(output, this.present, this.presentGroups[historyIndex]);
  }
}
