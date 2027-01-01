// A one-level source view cannot alias the destination subresource. Sampling
// and rendering through sRGB views performs the average in linear light.
const shader = `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) index:u32) -> Vertex {
  let uv=vec2f(f32((index<<1u)&2u),f32(index&2u));
  return Vertex(vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.),uv);
}
@fragment fn fs(input:Vertex)->@location(0) vec4f {
  return textureSampleLevel(source,linear,input.uv,0.);
}`;

export class MipGenerator {
  pipelines = new Map();
  constructor(device) {
    this.device = device;
    this.sampler = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
    });
  }
  generate(texture) {
    if (texture.mipLevelCount < 2) return;
    const { device } = this;
    const { format } = texture;
    let pipeline = this.pipelines.get(format);
    if (!pipeline) {
      const module = device.createShaderModule({ code: shader });
      pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      });
      this.pipelines.set(format, pipeline);
    }
    const encoder = device.createCommandEncoder();
    const level = (i) =>
      texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
    let previous = level(0);
    for (let i = 1; i < texture.mipLevelCount; i++) {
      const view = level(i);
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: previous },
            { binding: 1, resource: this.sampler },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
      previous = view;
    }
    device.queue.submit([encoder.finish()]);
  }
}
