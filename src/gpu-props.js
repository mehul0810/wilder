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
struct BatchInfo { limits:vec4f, screen:vec4f }
@group(0) @binding(4) var<uniform> info: BatchInfo;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let bounds=info.limits;
  if (id.x >= u32(bounds.y)) { return; }
  let radius=bounds.x;
  // Only small shoreline groups have a second index range. Choose
  // fine geometry if any sphere spans 24 internal pixels. Orthographic
  // shadow passes retain the detailed silhouette.
  if(id.x==0u && bounds.z>0.){
    let axes=transpose(vp);
    var detailed=length(axes[3].xyz)<.001;
    let projected=length(axes[1].xyz)*radius*info.screen.x;
    for(var i=0u;i<u32(bounds.y) && !detailed;i++){
      let pose=props[i].pose;
      let depthHull=dot(axes[3],vec4f(pose.xyz,1.));
      detailed=projected*abs(pose.w)>=24.*max(.001,depthHull);
    }
    let coarse=u32(bounds.z);
    let fine=u32(bounds.w);
    args.first=select(0u,coarse,detailed);
    args.count=select(coarse,fine,detailed);
  }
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
    this.capacity = capacity(data);
    this.bytes = 2 * this.capacity + 52;
    this.input = buffer(this.capacity, U.STORAGE | U.COPY_DST);
    this.output = buffer(this.capacity, U.STORAGE | U.VERTEX);
    this.args = buffer(20, U.STORAGE | U.INDIRECT | U.COPY_SRC | U.COPY_DST);
    this.radius = buffer(32, U.UNIFORM | U.COPY_DST);
    this.pipeline = pipeline;
    this.bindings = new WeakMap();
    this.reset(device, mesh, data);
  }
  reset(device, mesh, data) {
    if (capacity(data) !== this.capacity)
      throw RangeError('Instance buffer capacity mismatch');
    this.mesh = mesh;
    this.data = data;
    this.wind = undefined;
    device.queue.writeBuffer(this.input, 0, data);
    device.queue.writeBuffer(
      this.args,
      0,
      new Uint32Array([mesh.indices.length, 0, 0, 0, 0]),
    );
    this.baseRadius = propRadius(mesh.positions);
    this.expand(device, 0);
    this.groups = Math.ceil(data.length / 8 / 64);
  }
  expand(device, wind, height = 0) {
    if (!this.mesh.coarseCount) height = 0;
    if (this.wind === wind && this.height === height) return;
    this.height = height;
    this.wind = wind;
    device.queue.writeBuffer(
      this.radius,
      0,
      new Float32Array([
        this.baseRadius * (1 + Math.abs(wind) * 0.12),
        this.data.length / 8,
        this.mesh.coarseCount ?? 0,
        this.mesh.coarseCount
          ? this.mesh.indices.length - this.mesh.coarseCount
          : 0,
        height,
      ]),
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

function capacity(data) {
  if (!data.length || data.length % 8)
    throw RangeError('Invalid instance records');
  return 2 ** Math.ceil(Math.log2(data.byteLength));
}

// Only batches retired before command encoding enter the pool. Queue writes
// follow the previous frame submission, so no CPU/GPU fence is needed.
export class PropPool {
  constructor(limit) {
    this.limit = limit;
    this.idle = [];
    this.bytes = 0;
    this.reused = 0;
    this.created = 0;
  }
  acquire(device, pipeline, mesh, data) {
    const size = capacity(data);
    const i = this.idle.findLastIndex(
      (b) => b.capacity === size && b.pipeline === pipeline,
    );
    if (i < 0) {
      this.created++;
      return new PropBatch(device, pipeline, mesh, data);
    }
    const [batch] = this.idle.splice(i, 1);
    this.bytes -= batch.bytes;
    batch.reset(device, mesh, data);
    this.reused++;
    return batch;
  }
  retire(batch) {
    batch.mesh = batch.data = null;
    if (batch.bytes > this.limit) {
      batch.dispose();
      return;
    }
    this.idle.push(batch);
    this.bytes += batch.bytes;
    while (this.bytes > this.limit || this.idle.length > 64) {
      const oldest = this.idle.shift();
      this.bytes -= oldest.bytes;
      oldest.dispose();
    }
  }
  dispose() {
    for (const b of this.idle) b.dispose();
    this.idle.length = this.bytes = 0;
  }
}
