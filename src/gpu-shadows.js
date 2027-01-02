import {frameBytes} from './lake-interaction.js';
import { buildSnappedLightVP } from './shadow-camera.js';

export const shadowShader = `
@group(3) @binding(0) var shadowDepth: texture_depth_2d_array;
@group(3) @binding(1) var shadowSampler: sampler_comparison;
@group(3) @binding(2) var<uniform> lightVP: array<mat4x4f,4>;

fn shadowDisk(i:i32, count:f32)->vec2f {
  let a = f32(i)*2.39996323;
  return vec2f(cos(a),sin(a))*sqrt((f32(i)+.5)/count);
}

// Mirror the WebGL near-cascade blocker search. The comparison sampler
// interpolates four neighbouring comparisons for each filter tap.
fn contactShadow(uv:vec2f, depth:f32, ndl:f32)->f32 {
  let size = vec2i(textureDimensions(shadowDepth));
  let texel = 1./f32(size.x);
  let metres = 76.*texel;
  let bias = metres*(.22+.76*(1.-ndl))/380.;
  var separation = 0.;
  var count = 0.;
  for(var i=0; i<6; i++){
    let p = vec2i(uv*vec2f(size)+shadowDisk(i,6.)*2.);
    let z = textureLoad(shadowDepth,clamp(p,vec2i(0),size-vec2i(1)),0,0);
    let gap = depth-z;
    if(gap>2.*bias){separation+=gap;count+=1.;}
  }
  let distanceM = 380.*separation/max(count,1.);
  let radius = clamp(.85+distanceM*.012/metres,.85,4.);
  var lit=0.;
  for(var i=0;i<12;i++){
    let offset = shadowDisk(i,12.)*texel*radius;
    lit+=textureSampleCompareLevel(shadowDepth,shadowSampler,uv+offset,0,depth-bias*max(1.,radius*.65));
  }
  return lit/12.;
}

fn sunlight(p:vec3f, ndl:f32)->f32{
  var visibility=1.;
  for(var i=1;i>=0;i--){
    let clip=lightVP[i]*vec4f(p,1.);
    let edge=max(abs(clip.x),abs(clip.y));
    if(edge<1. && abs(clip.z)<1.){
      let uv=clip.xy*vec2f(.5,-.5)+.5;
      let depth=clip.z*.5+.5-.00035-.0007*(1.-ndl);
      var lit:f32;
      if(i==0 && frame.lightDir.w>.5){
        lit=contactShadow(uv,clip.z*.5+.5,ndl);
      }else{
        lit=textureSampleCompareLevel(shadowDepth,shadowSampler,uv,i,depth);
      }
      visibility=mix(lit,visibility,smoothstep(.82,1.,edge));
    }
  }
  // Fine pages replace only their interior. Fall back to cascades at
  // the border and when a virtual cell has no physical layer.
  for(var page=2;page<i32(textureNumLayers(shadowDepth));page++){
    let clip=lightVP[page]*vec4f(p,1.);
    let edge=max(abs(clip.x),abs(clip.y));
    if(edge<1. && abs(clip.z)<1.){
      let uv=clip.xy*vec2f(.5,-.5)+.5;
      let bias=(.3+.8*(1.-ndl))*24./(380.*f32(textureDimensions(shadowDepth).x));
      let fine=textureSampleCompareLevel(shadowDepth,shadowSampler,uv,page,clip.z*.5+.5-bias);
      visibility=mix(fine,visibility,smoothstep(.78,1.,edge));
    }
  }
  return visibility;
}`;

export class GpuShadows {
  async initialize(device, vertex, main) {
    this.device = device;
    this.layout = main.getBindGroupLayout(3);
    this.pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex,
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBias: 2,
        depthBiasSlopeScale: 1.5,
      },
    });
    const uniform = (size) =>
      device.createBuffer({
        size,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    this.matrices = uniform(256);
    this.frames = [0, 1, 2, 3].map(() => {
      const buffer = uniform(frameBytes);
      const bind = device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer } }],
      });
      return { buffer, bind };
    });
    this.sampler = device.createSampler({
      compare: 'less-equal',
      minFilter: 'linear',
      magFilter: 'linear',
    });
  }
  resize(size, layers) {
    if (this.size === size && this.layers === layers) return;
    this.layers = layers;
    this.size = size;
    this.texture?.destroy();
    this.texture = this.device.createTexture({
      size: [size, size, layers],
      format: 'depth24plus',
      usage:
        GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.views = Array.from({ length: layers }, (_, baseArrayLayer) =>
      this.texture.createView({
        dimension: '2d',
        baseArrayLayer,
        arrayLayerCount: 1,
      }),
    );
    this.bind = this.device.createBindGroup({
      layout: this.layout,
      entries: [
        {
          binding: 0,
          resource: this.texture.createView({ dimension: '2d-array' }),
        },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.matrices } },
      ],
    });
  }
  render(enc, scene, camera, light, frameData, detail, draw, cull, timing) {
    const pages = scene.shadowPages ? shadowPages(camera) : [];
    this.resize(detail?.shadowSize ?? 1024, 2 + pages.length);
    const [x, y, z] = camera.position;
    const dx = camera.target[0] - x,
      dz = camera.target[2] - z,
      len = Math.hypot(dx, dz) || 1;
    let draws = 0;
    for (let i = 0; i < this.layers; i++) {
      const extent = i ? (detail?.shadowDistance ?? 140) : 38;
      const ahead = (extent * 0.34) / len;
      const vp =
        i >= 2
          ? buildSnappedLightVP(pages[i - 2], light, 12, this.size, 190)
          : buildSnappedLightVP(
              [x + dx * ahead, y * 0.15, z + dz * ahead],
              light,
              extent,
              this.size,
              i ? 260 : 190,
            );
      const frame = this.frames[i],
        data = frameData.slice();
      data.set(vp);
      this.device.queue.writeBuffer(frame.buffer, 0, data);
      this.device.queue.writeBuffer(this.matrices, i * 64, vp);
      const visible = (
        scene.visible?.(vp) ?? [...scene.entities.values()]
      ).filter(
        (e) =>
          e.mesh &&
          e.material &&
          e.castShadow !== false &&
          !e.material.water &&
          !(e.material.transmission > 0) &&
          e.material.alphaMode !== 'BLEND' &&
          e.instances?.length !== 0,
      );
      cull(visible, frame.buffer);
      const pass = enc.beginRenderPass({
        colorAttachments: [],
        timestampWrites: i === 0 ? timing?.start : undefined,
        depthStencilAttachment: {
          view: this.views[i],
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
          depthClearValue: 1,
        },
      });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, frame.bind);
      for (const e of visible) {
        draw(pass, e);
        draws++;
      }
      pass.end();
    }
    return draws;
  }
}

// Map two distinct 16 m virtual ground cells to reusable depth layers.
// Refresh both each frame so drifting sunlight and moving foliage stay live.
export function shadowPages(camera) {
  const [x, , z] = camera.position,
    dx = camera.target[0] - x,
    dz = camera.target[2] - z;
  const length = Math.hypot(dx, dz) || 1;
  const result = [];
  for (const ahead of [4, 20, 36]) {
    const px = 16 * Math.floor((x + (ahead * dx) / length) / 16) + 8;
    const pz = 16 * Math.floor((z + (ahead * dz) / length) / 16) + 8;
    if (!result.some(([a, , b]) => a === px && b === pz))
      result.push([px, 0, pz]);
    if (result.length === 2) break;
  }
  return result;
}
