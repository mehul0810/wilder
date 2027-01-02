// Compact visible position/scale and rotation/tint records directly into a vertex buffer.
export function propShader(test = '') {
  return `
${test}
struct Prop { pose: vec4f, tint: vec4f }
struct Args { count: u32, instances: atomic<u32>, first: u32, base: i32, start: u32 }
@group(0) @binding(0) var<uniform> vp: mat4x4f;
@group(0) @binding(1) var<storage,read> props: array<Prop>;
@group(0) @binding(2) var<storage,read_write> visible: array<Prop>;
@group(0) @binding(3) var<storage,read_write> args: Args;
@group(0) @binding(4) var<uniform> radius: f32;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&props)) { return; }
  let item = props[id.x];
  let center = vec4f(item.pose.xyz,1.);
  let rows = transpose(vp);
  for (var axis=0u; axis<3u; axis++) {
    let a = rows[3]+rows[axis];
    let b = rows[3]-rows[axis];
    let r = radius*abs(item.pose.w);
    if (dot(a,center) < -r*length(a.xyz) || dot(b,center) < -r*length(b.xyz)) { return; }
  }
  ${test ? 'if(hidden(center,radius*abs(item.pose.w))){return;}' : ''}
  let slot = atomicAdd(&args.instances,1u);
  visible[slot] = item;
}`;
}
export const cullShader = propShader();

export function propRadius(positions) {
  let squared = 0;
  for (let i = 0; i < positions.length; i += 3) {
    squared = Math.max(
      squared,
      positions[i] ** 2 + positions[i + 1] ** 2 + positions[i + 2] ** 2,
    );
  }
  return Math.sqrt(squared);
}

export class PropBatch {
  constructor(device, pipeline, mesh, data) {
    const U = GPUBufferUsage;
    const buffer = (size, usage) => device.createBuffer({ size, usage });
    this.input = buffer(data.byteLength, U.STORAGE | U.COPY_DST);
    this.output = buffer(data.byteLength, U.STORAGE | U.VERTEX);
    this.args = buffer(20, U.STORAGE | U.INDIRECT | U.COPY_SRC | U.COPY_DST);
    this.radius = buffer(16, U.UNIFORM | U.COPY_DST);
    device.queue.writeBuffer(this.input, 0, data);
    device.queue.writeBuffer(
      this.args,
      0,
      new Uint32Array([mesh.indices.length, 0, 0, 0, 0]),
    );
    this.baseRadius = propRadius(mesh.positions);
    this.expand(device, 0);
    this.pipeline = pipeline;
    this.bindings = new WeakMap();
    this.groups = Math.ceil(data.length / 8 / 64);
  }
  expand(device, wind) {
    if (this.wind === wind) return;
    this.wind = wind;
    device.queue.writeBuffer(
      this.radius,
      0,
      new Float32Array([this.baseRadius * (1 + Math.abs(wind) * 0.12)]),
    );
  }
  binding(device, frame, pipeline = this.pipeline) {
    if (!this.bindings.has(pipeline))
      this.bindings.set(pipeline, new WeakMap());
    const groups = this.bindings.get(pipeline);
    if (!groups.has(frame)) {
      groups.set(
        frame,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [frame, this.input, this.output, this.args, this.radius].map(
            (buffer, binding) => ({ binding, resource: { buffer } }),
          ),
        }),
      );
    }
    return groups.get(frame);
  }
  dispose() {
    for (const b of [this.input, this.output, this.args, this.radius])
      b.destroy();
  }
}
