import { multiplyMat4 } from './math3d.js';

// Only redraw animated opaque geometry. The existing depth attachment
// rejects hidden fragments. Keep previous clip W for disocclusion tests.
const shader = `
@group(0) @binding(0) var<uniform> camera:mat4x4f;
@group(0) @binding(1) var<uniform> model:mat4x4f;
@group(0) @binding(2) var<uniform> last:mat4x4f;
struct Motion { @builtin(position) pos:vec4f, @location(0) prior:vec4f }
@vertex fn vs(@location(0) p:vec3f,@location(1) old:vec3f)->Motion{
  var clip=camera*(model*vec4f(p,1.));
  clip.z=(clip.z+clip.w)*.5;
  return Motion(clip,last*vec4f(old,1.));
}
@fragment fn fs(input:Motion)->@location(0) vec4f{
  return input.prior;
}`;

export function poseBuffer(mesh, previous) {
  if (!previous || previous.mesh !== mesh) return null;
  if (previous.revision === mesh.revision) return mesh.pos;
  return previous.revision === mesh.previousRevision ? mesh.previousPos : null;
}

export class GpuMotion {
  constructor(device, frame, width, height) {
    this.device = device;
    this.frame = frame;
    const module = device.createShaderModule({ code: shader });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [0, 1].map((shaderLocation) => ({
          arrayStride: 12,
          attributes: [{ shaderLocation, format: 'float32x3', offset: 0 }],
        })),
      },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{ format: 'rgba16float' }],
      },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: false,
        depthCompare: 'equal',
      },
    });
    this.texture = device.createTexture({
      size: [width, height],
      format: 'rgba16float',
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });
    this.view = this.texture.createView();
    this.reset();
  }
  reset() {
    this.previous = new WeakMap();
  }
  render(enc, depth, vp, items) {
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.view,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 0],
        },
      ],
      depthStencilAttachment: { view: depth, depthReadOnly: true },
    });
    pass.setPipeline(this.pipeline);
    const next = new WeakMap();
    let draws = 0;
    for (const { obj, mesh } of items) {
      const old = this.previous.get(obj);
      next.set(obj, {
        mesh,
        revision: mesh.revision,
        mvp: multiplyMat4(vp, obj.data.subarray(0, 16)),
      });
      const prior = poseBuffer(mesh, old);
      if (!prior) continue;
      if (obj.motionPipeline !== this.pipeline) {
        obj.motionBuffer ??= this.device.createBuffer({
          size: 64,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        obj.motionBind = this.device.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(0),
          entries: [this.frame, obj.buffer, obj.motionBuffer].map(
            (buffer, binding) => ({ binding, resource: { buffer, size: 64 } }),
          ),
        });
        obj.motionPipeline = this.pipeline;
      }
      this.device.queue.writeBuffer(obj.motionBuffer, 0, old.mvp);
      pass.setBindGroup(0, obj.motionBind);
      pass.setVertexBuffer(0, mesh.pos);
      pass.setVertexBuffer(1, prior);
      pass.setIndexBuffer(mesh.idx, mesh.format);
      pass.drawIndexed(mesh.count);
      draws++;
    }
    pass.end();
    this.previous = next;
    return draws;
  }
  destroy() {
    this.texture.destroy();
  }
}
