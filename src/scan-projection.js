import { lookAt } from './math3d.js';

// A projected tile has up to six thresholds. Keep a second tier for the
// current resident so small changes around a threshold do not churn pages.
export function scanView(eye, { target, width, height, fov }) {
  const scale = 1 / Math.tan((fov * Math.PI) / 360);
  const data = new Float32Array(20);
  data.set(lookAt(eye, target));
  data.set([scale * height, width / height / scale, 1 / scale, 0], 16);
  return data;
}

export function selectScanLevels(tiles, m, candidates) {
  const result = new Uint32Array(tiles.length);
  const count = candidates?.length ?? tiles.length;
  for (let j = 0; j < count; j++) {
    const i = candidates ? candidates[j].index : j;
    const {
      radius: r,
      center: [x, y, z],
      levels,
    } = tiles[i];
    if (!r) continue;
    const axis = (k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
    const d = -axis(2);
    if (
      d + r <= 0 ||
      Math.abs(axis(0)) > d * m[17] + r * Math.hypot(1, m[17]) ||
      Math.abs(axis(1)) > d * m[18] + r * Math.hypot(1, m[18])
    )
      continue;
    const pixels = (m[16] * r) / Math.max(0.001, d - r);
    for (let j = 0; j < levels.length; j++) {
      if (pixels >= levels[j].minPixels) result[i] |= 1 << j;
      if (pixels * 1.1 >= levels[j].minPixels) result[i] |= 1 << (j + 8);
    }
  }
  return result;
}

const shader = `
struct Tile { sphere:vec4f, thresholds:array<f32,6>, count:u32, pad:u32 }
struct Camera { view:mat4x4f, lens:vec4f }
@group(0) @binding(0) var<storage,read> tiles:array<Tile>;
@group(0) @binding(1) var<uniform> camera:Camera;
@group(0) @binding(2) var<storage,read_write> requests:array<u32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;
 if(i>=arrayLength(&tiles)){return;}
 requests[i]=0u;
 let r=tiles[i].sphere.w;
 if(r<=0.){return;}
 let center=camera.view*vec4f(tiles[i].sphere.xyz,1.);
 let d=-center.z;
 let slope=camera.lens.yz;
 if(d+r<=0. || any(abs(center.xy)>d*slope+r*sqrt(1.+slope*slope))){return;}
 let pixels=camera.lens.x*r/max(.001,d-r);
 var mask=0u;
 for(var j=0u;j<tiles[i].count;j++){
   let threshold=tiles[i].thresholds[j];
   if(pixels>=threshold){mask|=1u<<j;}
   if(pixels*1.1>=threshold){mask|=1u<<(j+8u);}
 }
 requests[i]=mask;
}`;

// One immutable tile table and one staging slot per imported manifest.
export class GpuScanSelector {
  constructor(device, tiles) {
    this.device = device;
    this.count = tiles.length;
    const records = new Float32Array(tiles.length * 12);
    const words = new Uint32Array(records.buffer);
    tiles.forEach(({ center, radius, levels }, i) => {
      if (!radius) return;
      records.set(
        [...center, radius, ...levels.map((l) => l.minPixels)],
        12 * i,
      );
      words[12 * i + 10] = levels.length;
    });
    const U = GPUBufferUsage;
    const make = (size, usage) => device.createBuffer({ size, usage });
    const size = tiles.length * 4;
    const table = make(records.byteLength, U.STORAGE | U.COPY_DST);
    device.queue.writeBuffer(table, 0, records);
    this.camera = make(80, U.UNIFORM | U.COPY_DST);
    this.output = make(size, U.STORAGE | U.COPY_SRC);
    this.stage = make(size, U.MAP_READ | U.COPY_DST);
    this.buffers = [table, this.camera, this.output, this.stage];
    this.pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ code: shader }),
        entryPoint: 'main',
      },
    });
    this.group = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: this.buffers
        .slice(0, 3)
        .map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }
  async select(view) {
    const { device, stage } = this;
    device.queue.writeBuffer(this.camera, 0, view);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group);
    pass.dispatchWorkgroups(Math.ceil(this.count / 64));
    pass.end();
    enc.copyBufferToBuffer(this.output, 0, stage, 0, this.count * 4);
    device.queue.submit([enc.finish()]);
    await stage.mapAsync(GPUMapMode.READ);
    try {
      return new Uint32Array(stage.getMappedRange()).slice();
    } finally {
      stage.unmap();
    }
  }
  destroy() {
    for (const b of this.buffers) b.destroy();
  }
}
