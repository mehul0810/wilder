import { backToFront, meshLayout } from './transparency.js';
import { GpuSkinner } from './gpu-skin.js';
import { environmentWeight } from './radiometry.js';
import {skyLutVectors} from './atmosphere.js';
import {cloudTransmission} from './clouds.js';
import {frameBytes,packetCount,skyOffset} from './lake-interaction.js';
import {canopyWind} from './canopy-wind.js';
import {rainShader,rainPass} from './gpu-rain.js';
import {bedrock,scree,snowCover} from './alpine.js';
import {waterOptics,lakeDepth} from './water-optics.js';
import {GpuScanSelector} from './scan-projection.js';
import {scattering} from './surface-scattering.js';
import {DepthHierarchy,depthTest} from './gpu-occlusion.js';
import {PageFeedback,feedbackBytes} from './gpu-feedback.js';
import {volumeFog} from './volume-fog.js';
import {GpuTiles} from './gpu-tiles.js';
import {lensFrame} from './cinematic.js';
import { PoolCapture } from './gpu-mirror.js';
import { exposureScale } from './camera-response.js';
import { finishShader, surfaceMode } from './surface-detail.js';
import {roomGPU,emptyRoom} from './interior-light.js'
import {shoreGPU,virtualGPU,width as atlasWidth,height as atlasHeight} from './virtual-texture.js'
import {gridGPU,darkGrid} from './probe-grid.js'
import { GpuTimer } from './gpu-timer.js';
import { GpuPost } from './gpu-post.js';
import { GpuShadows, shadowShader } from './gpu-shadows.js';
import { gpuSky } from './gpu-sky.js';
import { GpuMaterials } from './gpu-materials.js';
import { PropPool, cullShader, propShader } from './gpu-props.js';
/**
 * Experimental WebGPU renderer backend satisfying Wilder's renderer contract:
 * initialize(canvas), render(scene, interpolation, metrics), dispose().
 * Cleanly rejects initialization when no usable WebGPU adapter exists so GameEngine
 * falls back seamlessly to WebGL2 or Canvas 2D.
 */

import { computeSunState } from './sky.js';
import { lookAt, multiplyMat4, perspective, transform } from './math3d.js';
import { AdaptiveResolution, adaptiveFrameCost, streamBudget } from './render-quality.js';

const WGSL_MESH = /* wgsl */ `
struct FrameUniforms {
  vp : mat4x4<f32>,
  lightDir : vec4<f32>,
  lightColor : vec4<f32>,
  skyZenith : vec4<f32>,
  skyHorizon : vec4<f32>,
  eye : vec4<f32>,
  weather : vec4f,
  wake : vec4f,
  ripples: array<vec4f,${packetCount}>,
  skyLut: array<vec4f,${skyLutVectors}>,
};
struct ModelUniforms {
  model : mat4x4<f32>,
  baseColor : vec4<f32>,
  surface : vec4f,
  pbr : vec4f,
  emission : vec4f,
  fabric : vec4f,
};
@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(1) @binding(0) var<uniform> obj : ModelUniforms;

@group(2) @binding(0) var materialSampler: sampler;
@group(2) @binding(1) var colorMap: texture_2d<f32>;
@group(2) @binding(2) var mrMap: texture_2d<f32>;
@group(2) @binding(3) var normalMap: texture_2d<f32>;
@group(2) @binding(4) var emissiveMap: texture_2d<f32>;
@group(2) @binding(5) var occlusionMap: texture_2d<f32>;
${virtualGPU}
${shoreGPU}
${waterOptics('frame.ripples')}
${lakeDepth}
${gridGPU}
${roomGPU}
struct VSOut {
  @location(3) uv: vec2f,
  @builtin(position) pos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNorm : vec3<f32>,
  @location(2) tint: vec3f,
};

@vertex
fn vs(@location(0) position : vec3<f32>, @location(1) normal : vec3<f32>, @location(2) pose: vec4f, @location(3) tint: vec4f, @location(4) color: vec3f, @location(5) uv: vec2f) -> VSOut {
  var out : VSOut;
  out.uv = uv;
  let c = cos(tint.x);
  let s = sin(tint.x);
  let rot = mat3x3f(vec3f(c,0,s),vec3f(0,1,0),vec3f(-s,0,c));
  var local = rot * (position * pose.w);
  if(obj.surface.y>0. && obj.surface.z!=1. && obj.surface.x<.5){
    ${canopyWind(true)}
  }
  let wp = obj.model * vec4f(local + pose.xyz, 1.);
  out.tint = tint.yzw * color;
  out.pos = frame.vp * wp;
  out.pos.z = (out.pos.z + out.pos.w)*0.5;
  out.worldPos = wp.xyz;
  let a=obj.model[0].xyz;
  let b=obj.model[1].xyz;
  let d=obj.model[2].xyz;
  let cof=mat3x3f(cross(b,d),cross(d,a),cross(a,b));
  out.worldNorm = normalize(cof*(rot*normal))*sign(dot(a,cross(b,d)));
  return out;
}

override transparent:bool=false;
@fragment
fn fs(in : VSOut) -> @location(0) vec4<f32> {
  var N = normalize(in.worldNorm);
  var base = textureSample(colorMap,materialSampler,in.uv)*obj.baseColor;
  let orm = textureSample(mrMap,materialSampler,in.uv).rgb;
  var mr = orm.gb*obj.pbr.xy;
  let worldPixel=max(length(dpdx(in.worldPos)),length(dpdy(in.worldPos)));
  let footprint=max(length(dpdx(in.uv)),length(dpdy(in.uv)));
  if(obj.surface.z<0.){
    let detail=pageSample(in.uv,i32(-obj.surface.z)-1,1./max(.00001,footprint),vec2u(in.pos.xy));
    base=vec4f(base.rgb*(2.*detail.r),base.a);
    mr.x=detail.g;
  }
  var ao=1.;
  if(obj.surface.w>0.){
    ao=mix(1.,textureSample(occlusionMap,materialSampler,in.uv).r,obj.surface.w);
  }else if(obj.surface.w<0.){
    ao=mix(1.,orm.r,-obj.surface.w);
  }
  var emission = textureSample(emissiveMap,materialSampler,in.uv).rgb*obj.emission.rgb;
  if (obj.pbr.z > 0.) {
    let dx=dpdx(in.worldPos);
    let dy=dpdy(in.worldPos);
    let u=dpdx(in.uv);
    let v=dpdy(in.uv);
    let handed=sign(u.x*v.y-u.y*v.x);
    let t=(dx*v.y-dy*u.y)*handed;
    let b=(dy*u.x-dx*v.x)*handed;
    let n=textureSample(normalMap,materialSampler,in.uv).xyz*2.-1.;
    if(length(t)>1e-7 && length(b)>1e-7){
      N=normalize(N*n.z+obj.pbr.z*(normalize(t)*n.x+normalize(b)*n.y));
    }
  }
  if(frame.skyHorizon.w<0. && in.worldPos.y<frame.skyZenith.w+.001){discard;}
  if (base.a < obj.pbr.w) { discard; }
  let L = normalize(frame.lightDir.xyz);

  let skyMix = N.y * 0.5 + 0.5;
  let skyAmbient = mix(frame.skyHorizon.rgb, frame.skyZenith.rgb, skyMix);
  let amb = mix(skyAmbient, skyDiffuse(N), frame.skyLut[0].w) * 0.62;
  let indoor=sheltered(in.worldPos);
  if(indoor){ao*=contact(in.worldPos,N);}
  let exposed=select(1.,0.,indoor)*smoothstep(.25,.92,N.y)*(1.-max(0.,obj.surface.x));
  let snow=frame.eye.w*exposed;
  let wet=frame.lightColor.w*exposed*(1.-snow);
  var albedo=mix(in.tint*base.rgb*(1.-.27*wet),vec3f(.82,.87,.94),snow);
  mr=mix(vec2f(mix(mr.x,.15,wet),mr.y),vec2f(.86,0.),snow);
  // Terrain uses the wind slot for the local sea level.
  if (obj.surface.z == 1.) {
    let p=in.worldPos;
    let h=p.y-obj.surface.y;
    let slope=1.-clamp(N.y,0.,1.);
    let region=cloudNoise(p.xz*.022);
    let weights=abs(N* N);
    let grain=dot(weights,vec3f(cloudNoise(p.yz*.18),cloudNoise(p.xz*.18),cloudNoise(p.xy*.18)));
    let cliff=smoothstep(.14,.32,slope+(grain-.5)*.09);
    let shoreline=1.-smoothstep(-.1,1.4,h);
    ${snowCover(true)}
    let frost=max(snow,accumulation);
    let grass=mix(vec3f(.09,.19,.045),vec3f(.19,.27,.075),region);
    let sand=mix(vec3f(.34,.29,.2),vec3f(.11,.09,.065),shoreline);
    var granite=mix(vec3f(.11,.12,.135),vec3f(.29,.27,.25),grain);
    ${bedrock(true)}
    let land=mix(sand,grass,smoothstep(.95,3.2,h));
    albedo=mix(land,granite,max(cliff,.65*smoothstep(15.,26.,h)));
    let grit=1.-smoothstep(.025,.09,worldPixel);
    if(grit>0.){albedo*=1.+grit*.44*(cloudNoise(p.xz*6.)-.5);}
    albedo=mix(albedo*(1.-.27*wet),vec3f(.85,.89,.95),frost);
    mr.x=mix(mix(.89,.21,max(shoreline,wet)),.86,frost);
    ao*=.72+.28*grain;
    ${scree(true)}
  }
  if(obj.surface.z==7.){
    let mineral=shoreSample(in.worldPos.xz+in.worldPos.yy*.45);
    let blend=1.-smoothstep(.035,.12,worldPixel);
    albedo*=1.+(2.*mineral.x-1.)*blend;
    mr.x=mix(mr.x,mineral.y,blend*(1.-wet));
  }
  if(obj.fabric.w>0.){
    let dapple=cloudNoise(in.worldPos.xz*1.15+in.worldPos.y*.75);
    ao*=.6+.4*dapple;
    albedo*=.66+.58*dapple;
  }
  ${finishShader(true)}
  let ndl=max(dot(N,L),0.);
  let V=normalize(frame.eye.xyz-in.worldPos);
  let H=normalize(V+L);
  let nv=max(dot(N,V),.001);
  let nh=clamp(dot(N,H),0.,1.);
  if(obj.fabric.y>0.){
    let axis=select(vec3f(0.,1.,0.),vec3f(0.,0.,1.),abs(N.y)>=.98);
    mr.x*=1.-obj.fabric.y*.55*abs(dot(normalize(cross(N,axis)),H));
  }
  let rough=clamp(mr.x,.06,1.);
  let a2=pow(rough,4.);
  let d=nh*nh*(a2-1.)+1.;
  let D=a2/(3.14159*d*d);
  let G=.5/max(ndl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(ndl*ndl*(1.-a2)+a2),1e-6);
  let f0=mix(vec3f(.04),albedo,mr.y);
  let F=f0+(1.-f0)*pow(1.-clamp(dot(V,H),0.,1.),5.);
  ${environmentWeight(true)}
  let diffuse=albedo*(1.-mr.y);
  let reflected=reflect(-V,N);
  let skySpec=skyRadiance(reflected,mix(frame.skyHorizon.rgb,frame.skyZenith.rgb,max(reflected.y,0.)));
  let env=roomRadiance(in.worldPos,reflected,rough,mix(skySpec,skyDiffuse(reflected),rough*frame.skyLut[0].w));
  ${cloudTransmission(true)}
  let lit=sunlight(in.worldPos,ndl)*sunThrough;
  var col=(1.-specWeight)*diffuse*amb*ao+specWeight*env*(.72+.28*ao)+lit*((1.-F)*diffuse/3.14159+D*G*F)*frame.lightColor.rgb*ndl+emission;
  ${scattering(true)}
  col+=albedo*obj.fabric.x*pow(1.-min(nv,1.),5.)*frame.lightColor.rgb*lit;
  if(indoor){col+=diskLighting(in.worldPos,N,V,albedo,mr.x,mr.y);}
  var irradiance:vec3f;
  if(indoor){irradiance=roomDiffuse(in.worldPos);}else{irradiance=probeLighting(in.worldPos,N);}
  col+=irradiance*ao*albedo*(1.-mr.y)/3.14159;
  let coat=obj.emission.w*(.04+.96*pow(1.-min(nv,1.),5.));
  col=mix(col,env+lit*frame.lightColor.rgb*pow(nh,180.),coat);
  let delta = frame.eye.xyz-in.worldPos;
  if (obj.surface.x > 0.5) {
    let water=waterSurface(in.worldPos.xz,frame.weather.x,frame.weather.y,length(delta),frame.wake);
    let n=water.xyz;
    let v=normalize(delta);
    let depth=depthAt(in.worldPos,obj.surface.y);
    let path=max(.01,depth)/sqrt(1.-(1.-pow(clamp(dot(n,v),0.,1.),2.))/(1.333*1.333));
    let through=exp(-vec3f(.32,.13,.085)*path);
    col=mix(vec3f(.014,.052,.095)*amb,col,through);
    if(lake.centerSpan.z>0.){
      let wp=in.worldPos.xz;
      let t=frame.weather.x;
      let foamNoise=cloudNoise(wp*1.2+vec2f(t*.45,-t*.25));
      let crest=.5+.5*sin(depth*6.5-t*2.4+cloudNoise(wp*.14+t*.16)*5.);
      let foam=(1.-smoothstep(.05,1.85,depth))*smoothstep(.38,.82,foamNoise*.7+crest*.55)*step(.001,depth);
      col=mix(mix(vec3f(.014,.052,.095),vec3f(.08,.29,.29),through),vec3f(.76,.84,.88),max(foam,water.w*(.55+.45*foamNoise)));
      col+=irradiance*vec3f(.08,.29,.29)/3.14159;
    }
    let waterRay=reflect(-v,n);
    // When a mirror or screen trace is active, the composite mixes the
    // reflected radiance with the water body once, after selecting a hit.
    if(frame.skyHorizon.w!=1. && frame.skyHorizon.w!=3.){
      let sky=skyRadiance(waterRay,mix(frame.skyHorizon.rgb,frame.skyZenith.rgb,max(waterRay.y,0.)));
      col=mix(col,sky,interfaceReflectance(dot(n,v)));
    }
    let glint=pow(clamp(dot(waterRay,L),0.,1.),180.);
    let coverage=1.-smoothstep(.18,1.8,worldPixel);
    col += lit*frame.lightColor.rgb*glint*coverage;
  }
  if(frame.skyHorizon.w>=0. && frame.skyZenith.w>0.){
    ${volumeFog(true)}
  }else{col = mix(frame.skyHorizon.rgb,col,exp(-length(delta)*frame.weather.z));}
  if(transparent){return vec4f(col,clamp(base.a,0.,1.));}
  if(frame.skyHorizon.w==2. && obj.surface.z==6. && N.y>.995){
    return vec4f(col,.75);
  }
  if(wet>.15 && N.y>.985 && obj.surface.x==0.){return vec4f(col,.625);}
  return vec4f(col,1.-obj.surface.x);
}
`;

export class WebGPURenderer {
  constructor({
    camera,
    quality = 'balanced',
    softShadows = false,
    planarWater = false,
    screenReflections = true,
    contactShadows = false,
    softwarePresenter = null,
    far = 1200,
    adaptiveResolution = true,
    detailController = null,
    atmosphere = null,
  } = {}) {
    this.name = 'webgpu';
    this.softwarePresenter = softwarePresenter;
    this.indirectFacades=true;
    this.far=far;
    this.planarWater=planarWater;
    this.screenReflections = screenReflections;
    this.contactShadows = contactShadows;
    this.softShadows = softShadows;
    this.adaptiveResolution = adaptiveResolution;
    this.camera = camera;
    this.detailController = detailController;
    this.bloomEnabled = true;
    this.quality = new AdaptiveResolution(quality);
    this.atmosphere = atmosphere ?? { hour: 16.5, azimuth: 232 };
    this.device = null;
    this.context = null;
    this.pipeline = null;
    this.depthTex = null;
    this.batches = new Map();
    this.objects = new Map();
    this.meshCache = new WeakMap();
    this.renderStats = {
      drawCalls: 0,
      triangles: 0,
      instances: 0,
      gpu: 'WebGPU',
      software: false,
      hdr: false,
      culled: 0,
    };
  }

  async initialize(canvas) {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      throw new Error('WebGPU API absent');
    }
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    if (!adapter) {
      throw new Error('No WebGPU adapter available');
    }
    this.renderStats.gpu =
      adapter.info?.description || adapter.info?.vendor || 'WebGPU';
    this.renderStats.software =
      !!adapter.info?.isFallbackAdapter ||
      /swiftshader|llvmpipe/i.test(this.renderStats.gpu);
    this.canvas = canvas;
    const timestamps = adapter.features.has('timestamp-query');
    this.device = await adapter.requestDevice({
      requiredFeatures: ['timestamp-query', 'texture-compression-bc', 'texture-compression-etc2']
        .filter(feature => adapter.features.has(feature)),
    });
    this.skinner = new GpuSkinner(this.device);
    this.propPool=new PropPool(streamBudget(navigator.deviceMemory,this.renderStats.software).idleBytes);
    if (timestamps) this.timer = new GpuTimer(this.device);
    this.compute = await this.device.createComputePipelineAsync({
      layout: 'auto',
      compute: {
        module: this.device.createShaderModule({ code: cullShader }),
        entryPoint: 'main',
      },
    });
    this.identity = this.device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(
      this.identity,
      0,
      new Float32Array([0, 0, 0, 1, 0, 1, 1, 1]),
    );
    if(this.renderStats.software && this.softwarePresenter){
      this.format='rgba8unorm';
      this.presenter=new this.softwarePresenter(this.device,canvas);
      this.context=this.presenter;
    } else {
      this.context = canvas.getContext('webgpu');
      if (!this.context) throw new Error('WebGPU canvas context unavailable');
      this.format = navigator.gpu.getPreferredCanvasFormat();
      this.context.configure({device:this.device,format:this.format,alphaMode:'opaque'});
    }

    const module = this.device.createShaderModule({
      code: WGSL_MESH + gpuSky + shadowShader + rainShader,
    });
    const vertex = {
      module,
      entryPoint: 'vs',
      buffers: [
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
        },
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }],
        },
        {
          arrayStride: 32,
          stepMode: 'instance',
          attributes: [
            { shaderLocation: 2, offset: 0, format: 'float32x4' },
            { shaderLocation: 3, offset: 16, format: 'float32x4' },
          ],
        },
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 4, offset: 0, format: 'float32x3' }],
        },
        {
          arrayStride: 8,
          attributes: [{ shaderLocation: 5, offset: 0, format: 'float32x2' }],
        },
      ],
    };
    const layout = meshLayout(this.device);
    this.pipeline = await this.device.createRenderPipelineAsync({
      layout,
      vertex,
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{
          format: 'rgba16float',
          blend: {
            color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' },
            // Alpha is reserved for the water reflection mask.
            alpha: { srcFactor: 'one', dstFactor: 'zero' },
          },
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'less',
      },
    });

    this.transparentPipeline = await this.device.createRenderPipelineAsync({
      layout, vertex,
      fragment: {
        module, entryPoint: 'fs', constants: { transparent: true },
        targets: [{
          format: 'rgba16float',
          // Preserve the opaque surface's temporal and water classification.
          writeMask: GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'zero', dstFactor: 'one' },
          },
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.skyPipeline = await this.device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'skyVS' },
      fragment: {
        module,
        entryPoint: 'skyFS',
        targets: [{ format: 'rgba16float' }],
      },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: false,
        depthCompare: 'less-equal',
      },
    });
    this.post = new GpuPost();
    await this.post.initialize(this.device, this.format);
    this.shadows = new GpuShadows();
    await this.shadows.initialize(this.device, vertex, this.pipeline);
    this.renderStats.hdr = true;
    this.materials = new GpuMaterials(
      this.device,
      this.pipeline.getBindGroupLayout(2),
    );
    this.frameBuffer = this.device.createBuffer({
      size: frameBytes,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.rain=await rainPass(this.device,module,this.frameBuffer);
    this.skyBind = this.device.createBindGroup({
      layout: this.skyPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }],
    });
    this.roomBuffer=this.device.createBuffer({size:emptyRoom.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
    this.probeBuffer=this.device.createBuffer({size:darkGrid.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
    this.pool=new PoolCapture(this.device,this.pipeline,this.skyPipeline);
    this.feedback=new PageFeedback(this.device);
    this.setHeightmap(null);
    this.bindAtlas(null)
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
  }

  resize() {
    if (!this.device || !this.canvas) return;
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    const d = (this.detailController?.resolution ?? this.quality).dimensions(
      w,
      h,
      globalThis.devicePixelRatio || 1,
    );
    const temporal=!!this.temporalEnabled;
    const scale=temporal ? Math.min(1,Math.max(.5,this.temporalScale??1)) : 1;
    const width=Math.max(1,Math.round(d.width*scale));
    const height=Math.max(1,Math.round(d.height*scale));
    if (
      temporal !== this.renderStats.temporal ||
      this.depthTex?.width !== width || this.depthTex?.height !== height ||
      this.canvas.width !== d.width ||
      this.canvas.height !== d.height ||
      !this.depthTex
    ) {
      this.canvas.width = d.width;
      this.canvas.height = d.height;
      this.depthTex?.destroy();
      this.depthTex = this.device.createTexture({
        size: [width, height],
        format: 'depth24plus',
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.renderStats.internalSize=[width,height];
      this.renderStats.temporal=temporal;
      this.post.resize(
        width, height,
        this.depthTex.createView(),
        this.frameBuffer, temporal?d:null,
      );
    }
  }

  createScanSelector(tiles) {
    return new GpuScanSelector(this.device, tiles);
  }

  async prepareModel(model, onChange) {
    const release = await this.materials.prepare(model, onChange);
    return () => {
      release();
      for (const { mesh } of model.entities) this.releaseMesh(mesh);
    };
  }

  releaseMesh(mesh) {
    this.skinner?.release(mesh);
    const buffers = this.meshCache.get(mesh);
    if (!buffers) return;
    for (const b of [
      buffers.pos,
      buffers.norm,
      buffers.idx,
      buffers.uv,
      buffers.color,
    ])
      b.destroy();
    buffers.previousPos?.destroy();
    this.meshCache.delete(mesh);
  }

  uploadMesh(mesh) {
    const usage=GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST|(mesh.skinned?GPUBufferUsage.STORAGE:0);
    let data = this.meshCache.get(mesh);
    if(data && data.revision!==mesh.revision){
      if(mesh.skinned && this.post.temporal){
        data.previousPos??=this.device.createBuffer({
          size:mesh.positions.byteLength,usage
        });
        [data.pos,data.previousPos]=[data.previousPos,data.pos];
        data.previousRevision=data.revision;
      }
      if(!this.skinner?.pending(mesh)){
        this.device.queue.writeBuffer(data.pos,0,mesh.positions);
        this.device.queue.writeBuffer(data.norm,0,mesh.normals);
      }
      data.revision=mesh.revision;
    }
    if (data) return data;
    const dev = this.device;
    const pos = dev.createBuffer({
      size: mesh.positions.byteLength,
      usage,
    });
    if(!this.skinner?.pending(mesh))dev.queue.writeBuffer(pos, 0, mesh.positions);
    const norm = dev.createBuffer({
      size: mesh.normals.byteLength,
      usage,
    });
    if(!this.skinner?.pending(mesh))dev.queue.writeBuffer(norm, 0, mesh.normals);
    const color = dev.createBuffer({
      size: mesh.positions.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(
      color,
      0,
      mesh.colors ?? new Float32Array(mesh.positions.length).fill(1),
    );
    const coords =
      mesh.uvs ?? new Float32Array((mesh.positions.length / 3) * 2);
    const uv = dev.createBuffer({
      size: coords.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(uv, 0, coords);
    let indices = mesh.indices;
    if (indices instanceof Uint8Array || indices.byteLength % 4) {
      indices = new Uint16Array(indices.length + (indices.length % 2));
      indices.set(mesh.indices);
    }
    const idx = dev.createBuffer({
      size: indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(idx, 0, indices);
    data = {
      revision:mesh.revision,
      pos,
      uv,
      color,
      norm,
      idx,
      count: mesh.indices.length,
      format: mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16',
    };
    this.meshCache.set(mesh, data);
    return data;
  }

  setHeightmap(map) {
    const dev=this.device, size=map?.size ?? 1;
    this.elevation?.destroy();
    this.elevation=dev.createTexture({size:[size,size],format:'rgba8unorm',
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    if(map) dev.queue.writeTexture({texture:this.elevation},map.data,{bytesPerRow:size*4},[size,size]);
    this.lake??=dev.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    dev.queue.writeBuffer(this.lake,0,map ? new Float32Array([map.centerX,map.centerZ,map.span,size,map.minH,map.maxH,0,0]) : new Float32Array(8));
    this.sampling=undefined;
  }

  bindAtlas(atlas,enc){
    const device=this.device
    const sample=!!(atlas && this.textureFeedback);
    if(!this.atlasTexture || this.atlasActive!==!!atlas){
      this.atlasTexture?.destroy()
      this.atlasActive=!!atlas
      this.atlasTexture=device.createTexture({size:atlas?[atlasWidth,atlasHeight]:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|(atlas?GPUTextureUsage.STORAGE_BINDING:0)})
      if(atlas){
        this.tiles??=new GpuTiles(device);
        this.tiles.bind(this.atlasTexture);
      }
      this.sampling=undefined;
    }
    if(this.sampling!==sample){
      this.sampling=sample;
      const group=buffer=>device.createBindGroup({
        layout:this.pipeline.getBindGroupLayout(0),
        entries:[{binding:0,resource:{buffer}},{binding:1,resource:this.atlasTexture.createView()},{binding:2,resource:{buffer:this.probeBuffer}},{binding:3,resource:{buffer:this.roomBuffer}},{binding:4,resource:{buffer:this.feedback.bits,size:sample&&buffer===this.frameBuffer?feedbackBytes:4}},
          {binding:5,resource:this.elevation.createView()},{binding:6,resource:{buffer:this.lake}}]
      })
      this.frameBind=group(this.frameBuffer);
      this.pool.bind=group(this.pool.frame);
    }
    this.renderStats.generatedTiles=atlas?this.tiles.update(enc,atlas):0;
  }

  render(scene, _alpha, metrics) {
    this.renderStats.gpuMs = this.timer?.ms ?? null;
    const control = this.detailController ?? this.quality;
    if (this.adaptiveResolution) {
      const cost = adaptiveFrameCost(metrics, this.renderStats.gpuMs, control.targetFrameMs);
      if (control.update(cost)) this.resize();
    }
    const detail = this.detailController?.settings();
    const allowTrace = detail?.screenSpaceEnabled ?? true;
    this.renderStats.contactShadows = this.contactShadows && allowTrace;
    const dev = this.device;
    const c = this.camera.pose ?? this.camera;
    const sun = computeSunState(
      this.atmosphere.hour ?? 16.5,
      this.atmosphere.azimuth ?? 232,
      this.atmosphere.physicalSky,
    );
    const near = 0.25,
      far = this.far;
    const projection=perspective(c.fov,this.canvas.width/this.canvas.height,near,far);
    this.post.temporal?.jitter(projection,this.depthTex.width,this.depthTex.height);
    const view=lookAt(c.position,c.target);
    const vp=multiplyMat4(projection,view);
    const region=this.pool.plan(scene.tableMirror ?? (this.planarWater && scene.waterBounds),vp,c.position,this.depthTex.width,this.depthTex.height);
    this.post.bindMirror(region ? this.pool.view : null);

    const probe=this.indirectLight&&scene.probe
    this.renderStats.probes=probe ? probe.count : 0
    dev.queue.writeBuffer(this.roomBuffer,0,scene.room??emptyRoom)
    dev.queue.writeBuffer(this.probeBuffer,0,probe?probe.sample(sun.activeLightDir,sun.lightColor.map(c=>c*(this.atmosphere.sunDim??1)),true,scene.probeBlockers,scene.lamps,sun.zenith):darkGrid)
    const frameData = new Float32Array(frameBytes/4);
    if(scene.ripples)frameData.set(scene.ripples,44);
    if(sun.skyLut)frameData.set(sun.skyLut,skyOffset);
    if(scene.wake)frameData.set(scene.wake,40);
    frameData.set(vp, 0);
    this.renderStats.softShadows = this.softShadows || detail?.mode === 'ultra';
    frameData.set([...sun.activeLightDir, Number(this.renderStats.softShadows)], 16);
    frameData.set([...sun.lightColor.map(c=>c*(this.atmosphere.sunDim??1)), this.atmosphere.wetness ?? 0], 20);
    frameData.set([...sun.zenith, this.atmosphere.shaftFog ? 1 : 0], 24);
    this.renderStats.screenReflections = this.screenReflections && allowTrace;
    // 0 = mesh sky, 1 = planar water, 2 = table mirror, 3 = traced water.
    const reflectionMode = region ? (scene.tableMirror ? 2 : 1) : (this.renderStats.screenReflections ? 3 : 0);
    frameData.set([...sun.horizon, reflectionMode], 28);
    frameData.set([...c.position, this.atmosphere.snowDepth ?? 0], 32);
    frameData.set(
      [
        this.atmosphere.time ?? 0,
        this.atmosphere.windSpeed ?? 0,
        this.atmosphere.fogDensity ?? 0,
        (this.atmosphere.volumetric?-1:1)*(this.atmosphere.cloudCover ?? 0.4),
      ],
      36,
    );
    dev.queue.writeBuffer(this.frameBuffer, 0, frameData);

    const enc = dev.createCommandEncoder();
    const timing = this.timer?.begin();
    // Deform once for shadows, planar reflections, colour and motion.
    this.renderStats.skinning=this.skinner.encode(enc,scene.entities.values(),mesh=>this.uploadMesh(mesh),timing?.start);
    this.bindAtlas(scene.virtualAtlas,enc);
    const readPages=this.feedback.begin(enc,this.sampling?scene.virtualAtlas:null);
    this.renderStats.sampledPages=this.sampling?scene.virtualAtlas.sampled??0:0;
    for (const [e, obj] of this.objects) {
      if (scene.entities.get(e.id) === e) continue;
      obj.motionBuffer?.destroy();
      obj.buffer.destroy();
      this.objects.delete(e);
    }
    for (const [e, batch] of this.batches) {
      if (
        scene.entities.get(e.id) === e &&
        batch.data === e.instances &&
        batch.mesh === e.mesh
      )
        continue;
      this.propPool.retire(batch);
      this.batches.delete(e);
    }
    const visible = scene.visible?.(vp) ?? [...scene.entities.values()];
    // Each pass reuses the same compacted buffers in command order. Shadow
    // casters outside the camera frustum remain visible to the light.
    const cull = (entities, frame, hierarchy=null) => {
      const active = [];
      let candidates = 0;
      for (const e of entities) {
        if (!e.instances?.length || !e.mesh || !e.material || e.material.water)
          continue;
        if (!this.batches.has(e)) {
          this.batches.set(e,this.propPool.acquire(dev,this.compute,e.mesh,e.instances));
        }
        this.batches.get(e).expand(dev,(e.material.windAmp??0)*frameData[37],this.depthTex.height);
        active.push(this.batches.get(e));
        enc.clearBuffer(this.batches.get(e).args, 4, 4);
        candidates += e.instances.length / 8;
      }
      if (candidates) {
        const compute = enc.beginComputePass();
        const pipeline=hierarchy?.cull??this.compute;
        compute.setPipeline(pipeline);
        if(hierarchy)compute.setBindGroup(1,hierarchy.input);
        for (const batch of active) {
          compute.setBindGroup(0, batch.binding(dev, frame,pipeline));
          compute.dispatchWorkgroups(batch.groups);
        }
        compute.end();
      }
      return candidates;
    };
    const animated = e => !e.instances && !e.material.transmission && !e.material.water &&
      (e.mesh.skinned || e.animated || e.motionGroup);
    const draw = (pass, e, shadow = true) => {
      const m = this.uploadMesh(e.mesh);
      const batch = this.batches.get(e);
      const model = batch
        ? transform([0, 0, 0], [1, 1, 1])
        : (e.modelMatrix ?? transform(e.position, e.scale));
      if (!this.objects.has(e)) {
        const buffer = dev.createBuffer({
          size: 144,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const bind = dev.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(1),
          entries: [{ binding: 0, resource: { buffer } }],
        });
        const shadowBind = dev.createBindGroup({
          layout: this.shadows.pipeline.getBindGroupLayout(1),
          entries: [{ binding: 0, resource: { buffer } }],
        });
        this.objects.set(e, {
          buffer,
          bind,
          shadowBind,
          data: new Float32Array(36),
        });
      }
      const obj = this.objects.get(e);
      if (obj.frame !== frameData) {
        obj.frame = frameData;
        obj.data.set(model);
        obj.data.set(e.material.baseColorFactor ?? [1, 1, 1, 1], 16);
        // Alpha 1 is static. Reactive surfaces use 1.25, water 0, and
        // animated 1.375 and blur groups 2..9 use the motion texture.
        const reactive=e.motionGroup || e.material.transmission || e.material.windAmp || e.mesh.revision!=null;
        const group = animated(e) && e.motionGroup > 0 && e.motionGroup <= c.velocities?.length;
        obj.data[20] = e.material.water ? 1
          : group ? -e.motionGroup
          : animated(e) ? -.375
          : reactive ? -.25 : 0;
        obj.data[22] = scene.virtualAtlas && e.material.facadeId!=null? -1-e.material.facadeId : surfaceMode(e.material);
        obj.data[21] = e.material.water ? e.material.waterDepth ?? 1.5 : obj.data[22] === 1 ? this.atmosphere.waterLevel ?? 0 : e.material.windAmp ?? 0;
        const mat = e.material;
        const ao = mat.textures?.occlusion;
        const mr = mat.textures?.metallicRoughness;
        const packed = ao && mr && ao.uri === mr.uri && ao.encoding === mr.encoding;
        obj.data[23] = ao ? (packed ? -1 : 1) * (mat.occlusionStrength ?? 1) : 0;
        obj.data[24] = mat.roughnessFactor ?? 0.85;
        obj.data[25] = mat.metallicFactor ?? 0;
        obj.data[26] = mat.textures?.normal ? (mat.normalScale ?? 1) : 0;
        obj.data[27] = mat.alphaMode === 'MASK' ? (mat.alphaCutoff ?? 0.5) : 0;
        obj.data[31] = mat.clearcoat ?? 0;
        obj.data[32]=mat.sheen??0;
        obj.data[33]=mat.anisotropy??0;
        obj.data[34]=mat.skin??0;
        obj.data[35]=mat.foliage ? .55 : 0;
        obj.data.set(mat.emissiveFactor ?? [0, 0, 0], 28);
        dev.queue.writeBuffer(obj.buffer, 0, obj.data);
      }
      if (!shadow)
        pass.setBindGroup(
          2,
          this.materials.bindings.get(e.material) ?? this.materials.fallback,
        );
      pass.setVertexBuffer(4, m.uv);
      pass.setBindGroup(1, shadow ? obj.shadowBind : obj.bind);
      pass.setVertexBuffer(2, batch?.output ?? this.identity);
      pass.setVertexBuffer(0, m.pos);
      pass.setVertexBuffer(1, m.norm);
      pass.setVertexBuffer(3, m.color);
      pass.setIndexBuffer(m.idx, m.format);
      if (batch) pass.drawIndexedIndirect(batch.args, 0);
      else pass.drawIndexed(m.count);
    };
    const shadowDraws = this.shadows.render(
      enc,
      scene,
      c,
      sun.activeLightDir,
      frameData,
      detail,
      draw,
      cull,
      this.renderStats.skinning.dispatches ? null : timing,
    );
    this.renderStats.reflectionDraws=region ? this.pool.render(enc,scene,view,projection,c.position,frameData,region,this.shadows.bind,cull,draw) : 0;
    this.renderStats.reflectionPixels=region ? region[2]*region[3] : 0;
    const split=this.occlusion && visible.some(e=>e.instances?.length);
    if(!split && this.hierarchy){this.hierarchy.destroy();this.hierarchy=null;}
    let candidates=split?0:cull(visible,this.frameBuffer);
    const begin=(load)=> {
      const pass=enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.post.view,
          loadOp: load?'load':'clear',
          storeOp: 'store',
          clearValue: {
            r: sun.horizon[0],
            g: sun.horizon[1],
            b: sun.horizon[2],
            a: 1,
          },
        },
      ],
      depthStencilAttachment: {
        view: this.depthTex.createView(),
        depthLoadOp: load?'load':'clear',
        depthStoreOp: 'store',
        depthClearValue: 1,
      },
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.frameBind);
    pass.setBindGroup(3, this.shadows.bind);

    pass.setBlendConstant([1, 1, 1, 1]);
    return pass;
    };
    let pass=begin(false);
    const glass = [], blended = [], motionItems=[], instances=[];
    let draws = 0;
    let tris = 0;
    for (const e of visible) {
      if (!e.mesh || !e.material || e.instances?.length === 0) continue;
      if (e.material.alphaMode === 'BLEND') blended.push(e);
      else if (e.material.transmission > 0) glass.push(e);
      else if(split && e.instances)instances.push(e);
      else {
        draw(pass,e,false);
        if(this.post.temporal && animated(e))motionItems.push({obj:this.objects.get(e),mesh:this.meshCache.get(e.mesh)});
      }
      draws++;
      if (!e.instances) tris += e.mesh.indices.length / 3;
    }
    if(split){
      pass.end();
      this.hierarchy??=new DepthHierarchy(dev,propShader(depthTest));
      this.hierarchy.build(enc,this.depthTex);
      candidates=cull(instances,this.frameBuffer,this.hierarchy);
      pass=begin(true);
      for(const e of instances)draw(pass,e,false);
    }
    this.renderStats.hiZBytes=this.hierarchy?.levels?.size??0;
    pass.setPipeline(this.skyPipeline);
    pass.setBindGroup(0, this.skyBind);
    pass.draw(3);
    // Single-layer approximation. Blend with the rendered opaque scene
    // in linear HDR and keep the depth of the nearest pane.
    this.renderStats.transmission = glass.length > 0;
    if (glass.length) {
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.frameBind);
      pass.setBindGroup(3, this.shadows.bind);
      for (const e of glass) {
        const mat = e.material;
        const ior = mat.ior ?? 1.5;
        const f0 = ((ior - 1) / (ior + 1)) ** 2;
        const tint = mat.baseColorFactor ?? [1, 1, 1];
        const opacity = tint.slice(0, 3).map(v =>
          1 - mat.transmission * (1 - f0) * Math.pow(Math.min(1, v), mat.thickness ?? 0));
        pass.setBlendConstant([...opacity, 1]);
        draw(pass, e, false);
      }
    }
    this.renderStats.blendedDraws=blended.length;
    if(blended.length){
      pass.setPipeline(this.transparentPipeline);
      pass.setBindGroup(0,this.frameBind);
      pass.setBindGroup(3,this.shadows.bind);
      for(const e of backToFront(blended,view))draw(pass,e,false);
    }
    if(this.atmosphere.precipKind==='rain' && this.atmosphere.precipitation>.05){
      this.rain(pass,this.atmosphere.precipitation);
      draws++;
    }
    pass.end();
    const bloom = this.bloomEnabled && (detail?.bloomEnabled ?? true);
    this.renderStats.reflections = this.renderStats.screenReflections || !!region;
    this.renderStats.motionDraws=this.post.temporal?.drawMotion(enc,vp,motionItems,this.frameBuffer,this.depthTex.width,this.depthTex.height)??0;
    const historyIndex=this.post.temporal?.resolve(enc,vp,near,far,this.depthTex.width<this.canvas.width);
    this.renderStats.historyFrames=this.post.temporal?.frame??0;
    this.post.compose(
      enc,
      this.context.getCurrentTexture().createView(),
      exposureScale(sun, this.atmosphere),
      bloom,
      timing,
      near,
      far,
      lensFrame(c,this.canvas.width,this.canvas.height,near,far),historyIndex,
      this.renderStats.screenReflections,
      this.renderStats.contactShadows ? sun.dayFactor * (this.atmosphere.sunDim ?? 1) : 0,
    );
    this.renderStats.shadowSize = this.shadows.size;
    this.renderStats.bloom = bloom;
    if(readPages)this.feedback.encode(enc);
    if (timing) this.timer.encode(enc);
    this.presenter?.encode(enc);
    dev.queue.submit([enc.finish()]);
    if(this.presenter)this.presented=this.presenter.present();
    if(readPages)this.feedback.collect();
    if (timing) this.timer.collect(this.onGpuSample);
    this.renderStats.instances = candidates;
    this.renderStats.idlePropBytes=this.propPool.bytes;
    this.renderStats.propReuses=this.propPool.reused;
    this.renderStats.propAllocations=this.propPool.created;
    this.renderStats.drawCalls = draws + this.renderStats.reflectionDraws + shadowDraws + (bloom ? 3 : 2) + Number(!!this.post.temporal) + this.renderStats.motionDraws;
    this.renderStats.triangles = Math.round(tris);
  }

  dispose() {
    this.observer?.disconnect();
    this.presenter?.dispose();
    this.feedback?.destroy();
    this.hierarchy?.destroy();
    this.propPool?.dispose();
    for(const batch of this.batches.values())batch.dispose();
    this.batches.clear();
    this.objects.clear();
    this.depthTex?.destroy();
    this.frameBuffer?.destroy();
    this.atlasTexture?.destroy();
    this.lake?.destroy();
    this.elevation?.destroy();
    this.roomBuffer?.destroy();
    this.probeBuffer?.destroy();
    this.device?.destroy();
    this.device = null;
    this.context = null;
  }
}
