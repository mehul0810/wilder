import {packetCount} from './lake-interaction.js';
import {waterOptics} from './water-optics.js';
import { GpuTemporal } from './gpu-temporal.js';
import {lensGPU} from './cinematic.js';
const offLens=new Float32Array(20);
// Linear HDR until the final presentation pass. The bloom pass runs at quarter resolution.
const shader = `
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var glow: texture_2d<f32>;
@group(0) @binding(3) var<uniform> options: vec4f;
@group(0) @binding(4) var depthMap: texture_depth_2d;
@group(0) @binding(8) var markers:texture_2d<f32>;
@group(0) @binding(6) var mirrorMap:texture_2d<f32>;
struct Camera { vp:mat4x4f, light:vec4f, tint:vec4f, zenith:vec4f, horizon:vec4f, eye:vec4f, weather:vec4f, wake:vec4f, ripples:array<vec4f,${packetCount}> }
@group(0) @binding(5) var<uniform> camera:Camera;

// Match the mesh pass's perspective near/far planes and wave normals.
fn distanceAt(pixel:vec2i)->f32{
  let depth=textureLoad(depthMap,pixel,0);
  return options.z/(1.-depth*(1.-options.z/options.w));
}
${waterOptics('camera.ripples')}
fn reflectSurface(uv:vec2f,base:vec3f,wet:bool)->vec3f{
  let size=vec2f(textureDimensions(markers));
  let ndc=uv*vec2f(2.,-2.)+vec2f(-1.,1.);
  let rows=transpose(camera.vp);
  let x=rows[0].xyz;
  let y=rows[1].xyz;
  let ray=rows[3].xyz+x*ndc.x/dot(x,x)+y*ndc.y/dot(y,y);
  let origin=camera.eye.xyz+ray*distanceAt(vec2i(uv*size));
  let n=select(waterSurface(origin.xz,camera.weather.x,camera.weather.y,length(origin-camera.eye.xyz),camera.wake).xyz,vec3f(0.,1.,0.),wet);
  let v=normalize(ray);
  let dir=reflect(v,n);
  let fresnel=interfaceReflectance(dot(-v,n))*select(1.,camera.tint.w,wet);
  if(!wet && camera.horizon.w==1.){
    let hit=uv+n.xz*vec2f(.12,-.28);
    let edge=min(hit,1.-hit);
    let weight=smoothstep(0.,.03,min(edge.x,edge.y));
    let r=(.45+camera.tint.w)/vec2f(textureDimensions(mirrorMap));
    let reflected=.5*(textureSampleLevel(mirrorMap,linearSampler,hit+r,0.).rgb+textureSampleLevel(mirrorMap,linearSampler,hit-r,0.).rgb);
    let sky=mix(camera.horizon.rgb,camera.zenith.rgb,clamp(dir.y,0.,1.));
    return mix(base,mix(sky,reflected,weight),fresnel);
  }
  for(var i=1;i<=16;i++){
    let p=camera.vp*vec4f(origin+dir*(.36*f32(i*i)),1.);
    if(p.w<=0.){break;}
    var hit=p.xy/p.w*vec2f(.5,-.5)+.5;
    let edge=min(hit,1.-hit);
    if(min(edge.x,edge.y)<=0.){break;}
    var pixel=vec2i(hit*size);
    let gap=p.w-distanceAt(pixel);
    if(gap>=0. && gap<.75*f32(i)){
      var lo=.36*f32((i-1)*(i-1));
      var hi=.36*f32(i*i);
      for(var j=0;j<4;j++){
        let mid=(lo+hi)*.5;
        let c=camera.vp*vec4f(origin+dir*mid,1.);
        let uvMid=c.xy/c.w*vec2f(.5,-.5)+.5;
        let candidate=vec2i(uvMid*size);
        if(c.w>=distanceAt(candidate)){
          hi=mid;
          pixel=candidate;
          hit=uvMid;
        }else{lo=mid;}
      }
      let sampleColor=textureLoad(markers,pixel,0);
      if(sampleColor.a>.7 && textureLoad(depthMap,pixel,0)<1. && abs(hi*dot(dir,rows[3].xyz)+dot(origin-camera.eye.xyz,rows[3].xyz)-distanceAt(pixel))<.12+.04*f32(i)){
        let border=min(hit,1.-hit);
        let weight=smoothstep(0.,.08,min(border.x,border.y))*fresnel;
        return mix(base,sampleColor.rgb,weight);
      }
    }
  }
  return base;
}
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
    sum+=max(c-1.,vec3f(0.));
  }}
  return vec4f(sum*.25,1.);
}
@fragment fn present(q:Quad)->@location(0) vec4f{
  let pixel=textureSample(scene,linearSampler,q.uv);
  let mask=textureLoad(markers,vec2i(q.uv*vec2f(textureDimensions(markers))),0).a;
  var c=pixel.rgb;
  if(mask<.7 && options.z>0.){c=reflectSurface(q.uv,c,mask>.5);}
  if(camera.horizon.w==2. && abs(mask-.75)<.01){
    let rows=transpose(camera.vp);
    let ndc=q.uv*vec2f(2.,-2.)+vec2f(-1.,1.);
    let ray=normalize(rows[3].xyz+rows[0].xyz*ndc.x/dot(rows[0].xyz,rows[0].xyz)+rows[1].xyz*ndc.y/dot(rows[1].xyz,rows[1].xyz));
    let r=1./vec2f(textureDimensions(mirrorMap));
    let other=vec2f(r.x,-r.y);
    let reflected=(textureSampleLevel(mirrorMap,linearSampler,q.uv+r,0.).rgb+textureSampleLevel(mirrorMap,linearSampler,q.uv-r,0.).rgb+
      textureSampleLevel(mirrorMap,linearSampler,q.uv+other,0.).rgb+textureSampleLevel(mirrorMap,linearSampler,q.uv-other,0.).rgb)*.25;
    c=mix(c,reflected,.04+.64*pow(1.-abs(ray.y),5.));
  }
  if(lens.params.z>0.){c=lensColor(q.uv,c);}
  if(options.y>0.){
    let step=1.5/vec2f(textureDimensions(glow));
    var sum=vec3f(0.);
    for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
      let weight=f32((2-abs(x))*(2-abs(y)));
      sum+=weight*textureSampleLevel(glow,linearSampler,q.uv+vec2f(f32(x),f32(y))*step,0.).rgb;
    }}
    c+=sum*(options.y/16.);
  }
  c=clamp(c*options.x,vec3f(0.),vec3f(1000.));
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
      size: 16,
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
    this.temporal=output?new GpuTemporal(d,target,output.width,output.height,this.view,depth,this.sampler):null;
    this.inputs={depth,frame};
    this.mirror=undefined;
    this.bindMirror(null);
  }
  bindMirror(view){
    if(view===this.mirror)return;
    this.mirror=view;
    const {depth,frame}=this.inputs;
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
  compose(enc, output, exposure, bloom, timing, near, far, lens, historyIndex=0) {
    if(lens||this.lensActive!==false)this.device.queue.writeBuffer(this.lens,0,lens??offLens);
    this.lensActive=!!lens;
    this.device.queue.writeBuffer(
      this.options,
      0,
      new Float32Array([exposure, bloom ? 0.24 : 0, near, far]),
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
