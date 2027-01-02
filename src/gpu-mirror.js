import {frameBytes} from './lake-interaction.js';
import { croppedFrustum, reflectedView, waterRegion } from './planar-water.js';
import { intersectsFrustum } from './frustum.js';
import { multiplyMat4, transform } from './math3d.js';

// Capture only the visible water rectangle. Keep the full projection so
// reflection UVs remain stable as the pool crosses the viewport boundary.
export class PoolCapture {
  constructor(device, pipeline, sky) {
    this.device = device;
    this.pipeline = pipeline;
    this.sky = sky;
    this.frame = device.createBuffer({
      size: frameBytes,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.skyBind = device.createBindGroup({
      layout: sky.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.frame } }],
    });
  }
  plan(bounds, vp, eye, width, height) {
    if (!bounds) {
      this.color?.destroy();
      this.depth?.destroy();
      this.view = this.color = this.depth = null;
      this.width = this.height = 0;
      return null;
    }
    if (eye[1] <= bounds.min[1]) return null;
    const w = Math.max(1, width >> 1),
      h = Math.max(1, height >> 1);
    const region = waterRegion(bounds, vp, w, h);
    if (!region) return null;
    if (w !== this.width || h !== this.height) {
      this.color?.destroy();
      this.depth?.destroy();
      this.width = w;
      this.height = h;
      const target = (format, usage) =>
        this.device.createTexture({ size: [w, h], format, usage });
      this.color = target(
        'rgba16float',
        GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      );
      this.depth = target('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT);
      this.view = this.color.createView();
    }
    return region;
  }
  render(
    enc,
    scene,
    view,
    projection,
    eye,
    frameData,
    region,
    shadows,
    cull,
    draw,
  ) {
    const level = (scene.tableMirror ?? scene.waterBounds).min[1];
    const mirrored = reflectedView(view, eye, level);
    const matrix = multiplyMat4(projection, mirrored.view);
    const data = frameData.slice();
    data.set(matrix);
    data.set(mirrored.eye, 32);
    data[27] = level;
    data[31] = -1;
    this.device.queue.writeBuffer(this.frame, 0, data);
    const clip = croppedFrustum(matrix, region, this.width, this.height);
    const items = (
      scene.visible?.(clip) ?? [...scene.entities.values()]
    ).filter(
      (e) =>
        e.mesh &&
        e.material &&
        e.reflect !== false &&
        e.material.alphaMode !== 'BLEND' &&
        !e.material.water &&
        !e.material.transmission &&
        e.instances?.length !== 0 &&
        (e.instances ||
          e.staticBounds ||
          e.mesh.revision != null ||
          intersectsFrustum(
            e.mesh.positions,
            multiplyMat4(clip, e.modelMatrix ?? transform(e.position, e.scale)),
          )),
    );
    cull(items, this.frame);
    const pass = enc.beginRenderPass({
      colorAttachments: [
        { view: this.view, loadOp: 'clear', storeOp: 'store' },
      ],
      depthStencilAttachment: {
        view: this.depth.createView(),
        depthLoadOp: 'clear',
        depthClearValue: 1,
        depthStoreOp: 'discard',
      },
    });
    const [x, y, w, h] = region;
    pass.setScissorRect(x, this.height - y - h, w, h);
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind);
    pass.setBindGroup(3, shadows);
    pass.setBlendConstant([1, 1, 1, 1]);
    for (const e of items) draw(pass, e, false);
    pass.setPipeline(this.sky);
    pass.setBindGroup(0, this.skyBind);
    pass.draw(3);
    pass.end();
    return items.length + 1;
  }
}
