import { updateBounds } from './frustum.js';

// Bind vertices are immutable. Each pose uploads only the joint palette.
// Float arrays match the existing tightly packed vertex and motion streams.
export const skinShader = `
struct Vertex { p:vec4f, n:vec4f, ids:vec4u, weights:vec4f }
struct Joint { transform:mat4x4f, normal:mat3x3f }
@group(0) @binding(0) var<storage,read> vertices:array<Vertex>;
@group(0) @binding(1) var<storage,read> joints:array<Joint>;
@group(0) @binding(2) var<storage,read_write> positions:array<f32>;
@group(0) @binding(3) var<storage,read_write> normals:array<f32>;
@compute @workgroup_size(64)
fn deform(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&vertices)){return;}
  let v=vertices[i];
  var p=vec3f(0.);
  var n=vec3f(0.);
  for(var k=0u;k<4u;k++){
    let w=v.weights[k];
    if(w>0.){
      let j=joints[v.ids[k]];
      p+=w*(j.transform*v.p).xyz;
      n+=w*(j.normal*v.n.xyz);
    }
  }
  let len=length(n);
  if(len>0.){n/=len;}
  for(var k=0u;k<3u;k++){
    positions[3u*i+k]=p[k];
    normals[3u*i+k]=n[k];
  }
}`;

// The weighted vertex lies within the union's enclosing box because glTF
// import guarantees non-negative, normalized weights. No pose readback.
export function bindVertices({ bind, ids, weights }, jointCount) {
  const count = bind.positions.length / 3;
  const vertices = new Float32Array(count * 16),
    uints = new Uint32Array(vertices.buffer);
  const boxes = Array.from({ length: jointCount }, () => ({
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  }));
  for (let i = 0; i < count; i++) {
    const off = 16 * i;
    vertices[off + 3] = 1;
    for (let k = 0; k < 3; k++) {
      vertices[off + k] = bind.positions[3 * i + k];
      vertices[off + 4 + k] = bind.normals[3 * i + k];
    }
    for (let k = 0; k < 4; k++) {
      const j = ids[4 * i + k],
        w = weights[4 * i + k];
      uints[off + 8 + k] = j;
      vertices[off + 12 + k] = w;
      if (!w) continue;
      const box = boxes[j];
      for (let a = 0; a < 3; a++) {
        const value = vertices[off + a];
        box.min[a] = Math.min(box.min[a], value);
        box.max[a] = Math.max(box.max[a], value);
      }
    }
  }
  return { vertices, boxes };
}
export function packPose(job, matrices, normals) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let j = 0; j < matrices.length; j++) {
    const m = matrices[j],
      box = job.boxes[j],
      offset = 28 * j;
    job.palette.set(m, offset);
    for (let k = 0; k < 3; k++) {
      for (let a = 0; a < 3; a++)
        job.palette[offset + 16 + 4 * k + a] = normals[j][3 * k + a];
      if (!Number.isFinite(box.min[0])) continue;
      let lo = m[12 + k],
        hi = lo;
      for (let a = 0; a < 3; a++) {
        const x = m[4 * a + k] * box.min[a],
          y = m[4 * a + k] * box.max[a];
        lo += Math.min(x, y);
        hi += Math.max(x, y);
      }
      min[k] = Math.min(min[k], lo);
      max[k] = Math.max(max[k], hi);
    }
  }
  return { min, max };
}

export class GpuSkinner {
  jobs = new WeakMap();
  fallbackVertices = 0;
  bytes = 0;
  constructor(device, limit = 64 * 1024 ** 2) {
    this.device = device;
    this.limit = limit;
  }
  stage(mesh, part, matrices, normals) {
    const dev = this.device;
    let job = this.jobs.get(mesh);
    if (!job) {
      const count = part.bind.positions.length / 3;
      const size = count * 64,
        paletteBytes = 112 * matrices.length;
      if (
        !count ||
        size + paletteBytes + this.bytes > this.limit ||
        Math.max(size, paletteBytes) > dev.limits.maxStorageBufferBindingSize ||
        Math.ceil(count / 64) > dev.limits.maxComputeWorkgroupsPerDimension
      ) {
        this.fallbackVertices += count;
        return false;
      }
      this.pipeline ??= dev.createComputePipeline({
        layout: 'auto',
        compute: {
          module: dev.createShaderModule({ code: skinShader }),
          entryPoint: 'deform',
        },
      });
      const { vertices, boxes } = bindVertices(part, matrices.length);
      const allocate = (size) =>
        dev.createBuffer({
          size,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
      const input = allocate(size);
      dev.queue.writeBuffer(input, 0, vertices);
      job = {
        boxes,
        input,
        count,
        joints: allocate(paletteBytes),
        palette: new Float32Array(paletteBytes / 4),
        groups: new WeakMap(),
      };
      this.jobs.set(mesh, job);
      this.bytes += size + paletteBytes;
    }
    const { min, max } = packPose(job, matrices, normals);
    updateBounds(mesh.positions, min, max);
    mesh.skinned = true;
    job.revision = mesh.revision = (mesh.revision ?? 0) + 1;
    return true;
  }
  pending(mesh) {
    const job = this.jobs.get(mesh);
    return job && mesh.revision === job.revision && job.sent !== job.revision;
  }
  encode(enc, entities, upload, timestampWrites) {
    let pass,
      vertices = 0,
      dispatches = 0,
      paletteBytes = 0;
    for (const { mesh } of this.bytes ? entities : []) {
      if (!mesh?.skinned || !this.pending(mesh)) continue;
      const job = this.jobs.get(mesh),
        { pos, norm } = upload(mesh);
      if (!pass) {
        pass = enc.beginComputePass({
          label: 'Wilder skinning',
          timestampWrites,
        });
        pass.setPipeline(this.pipeline);
      }
      let group = job.groups.get(pos);
      if (!group) {
        group = this.device.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(0),
          entries: [job.input, job.joints, pos, norm].map(
            (buffer, binding) => ({ binding, resource: { buffer } }),
          ),
        });
        job.groups.set(pos, group);
      }
      this.device.queue.writeBuffer(job.joints, 0, job.palette);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(job.count / 64));
      job.sent = job.revision;
      vertices += job.count;
      dispatches++;
      paletteBytes += job.palette.byteLength;
    }
    pass?.end();
    const { fallbackVertices } = this;
    this.fallbackVertices = 0;
    return {
      vertices,
      dispatches,
      paletteBytes,
      residentBytes: this.bytes,
      fallbackVertices,
    };
  }
  release(mesh) {
    const job = this.jobs.get(mesh);
    if (!job) return;
    job.input.destroy();
    job.joints.destroy();
    this.bytes -= job.count * 64 + job.palette.byteLength;
    this.jobs.delete(mesh);
  }
}
