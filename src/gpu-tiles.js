import { capacity, columns, pitch, width, header } from './virtual-texture.js';

// Match tilePixels including the periodic one-texel apron. Table and
// payload share an atlas, so the compute pass must precede all sampling.
export const generateTiles = `
@group(0) @binding(0) var atlas:texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(1) var<storage,read> pages:array<vec4u>;
@compute @workgroup_size(8,8)
fn generate(@builtin(global_invocation_id) gid:vec3u){
  if(any(gid.xy>=vec2u(${pitch}u))){return;}
  let page=pages[gid.z];
  let n=64u<<page.z;
  let tile=vec2u(page.w%${columns}u,page.w/${columns}u);
  let p=(tile*32u+gid.xy+n-1u)%vec2u(n);
  let xy=(vec2f(p)+.5)*128./f32(n);
  let row=u32(xy.y/5.);
  let seam=xy.y%5.<.53 || (xy.x+f32(row%2u)*6.)%12.<.5;
  let glass=xy.x%64.>10. && xy.x%64.<53. && xy.y>21. && xy.y<89.;
  let bits=((p.x+page.y*71u)*1597334677u)^(p.y*3812015801u);
  let grain=f32(bits>>24u)/255.-.5;
  let drip=pow(max(0.,sin(xy.x*.95+f32(page.y))),6.)*max(0.,1.-abs(xy.y-90.)/24.);
  let red=select(132.+grain*19.-select(0.,31.,seam)-drip*22.,128.+grain*5.,glass);
  let green=select(select(191.+grain*18.,246.,seam),47.,glass);
  let origin=vec2u(page.x%${columns}u,page.x/${columns}u)*${pitch}u+vec2u(0u,${header}u);
  textureStore(atlas,origin+gid.xy,vec4f(floor(red)/255.,floor(green)/255.,0.,1.));
}`;

export class GpuTiles {
  constructor(device) {
    this.device = device;
    this.words = new Uint32Array(capacity * 4);
    this.buffer = device.createBuffer({
      size: this.words.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ code: generateTiles }),
        entryPoint: 'generate',
      },
    });
  }
  bind(texture) {
    this.texture = texture;
    this.group = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: texture.createView() },
        { binding: 1, resource: { buffer: this.buffer } },
      ],
    });
  }
  update(enc, cache) {
    if (!cache.changed) return 0;
    for (const [slot, request] of cache.dirty) {
      if (!request.pixels) continue;
      this.device.queue.writeTexture(
        {
          texture: this.texture,
          origin: [
            (slot % columns) * pitch,
            header + Math.floor(slot / columns) * pitch,
          ],
        },
        request.pixels,
        { bytesPerRow: pitch * 4 },
        [pitch, pitch],
      );
      cache.dirty.delete(slot);
    }
    const count = cache.dirty.size;
    if (count) {
      let offset = 0;
      for (const [slot, { id, level, x, y }] of cache.dirty) {
        this.words.set([slot, id, level, y * columns + x], offset);
        offset += 4;
      }
      this.device.queue.writeBuffer(this.buffer, 0, this.words, 0, offset);
      const pass = enc.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.group);
      pass.dispatchWorkgroups(
        Math.ceil(pitch / 8),
        Math.ceil(pitch / 8),
        count,
      );
      pass.end();
    }
    this.device.queue.writeTexture(
      { texture: this.texture },
      cache.table,
      { bytesPerRow: width * 4 },
      [width, header],
    );
    cache.dirty.clear();
    cache.changed = false;
    return count;
  }
}
