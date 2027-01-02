// Optional Linux Chromium / SwiftShader readback checks. No app dependencies.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-vulkan=swiftshader',
      '--disable-vulkan-surface',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
  try {
    const page = await browser.newPage();
    await page.goto(
      new URL(
        'src/gpu-tiles.js',
        process.env.WILDER_URL || 'http://127.0.0.1:3142/',
      ).href,
    );
    const result = await page.evaluate(async () => {
      const { GpuTiles } = await import('/src/gpu-tiles.js');
      const { GpuMotion } = await import('/src/gpu-motion.js');
      const { TileCache, tilePixels, width, height, pitch, header } =
        await import('/src/virtual-texture.js');
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter.requestDevice();
      device.pushErrorScope('validation');
      const read = async (texture, w, h, bytes) => {
        const stride = Math.ceil((w * bytes) / 256) * 256;
        const buffer = device.createBuffer({
          size: h * stride,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: stride }, [
          w,
          h,
        ]);
        device.queue.submit([enc.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = new Uint8Array(buffer.getMappedRange()).slice();
        buffer.destroy();
        return { data, stride };
      };
      const cache = new TileCache();
      cache.update([{ id: 19, pixels: 650 }], 64);
      const requests = [...cache.dirty];
      const atlas = device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage:
          GPUTextureUsage.STORAGE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.COPY_SRC,
      });
      const tiles = new GpuTiles(device);
      tiles.bind(atlas);
      const enc = device.createCommandEncoder();
      const count = tiles.update(enc, cache);
      device.queue.submit([enc.finish()]);
      const { data, stride } = await read(atlas, width, height, 4);
      let maxError = 0;
      for (const [slot, request] of requests) {
        const pixels = tilePixels(request);
        for (let i = 0; i < pixels.length; i++) {
          const byte =
            (header +
              Math.floor(slot / 8) * pitch +
              Math.floor(i / (pitch * 4))) *
              stride +
            (slot % 8) * pitch * 4 +
            (i % (pitch * 4));
          maxError = Math.max(maxError, Math.abs(data[byte] - pixels[i]));
        }
      }
      const upload = (array, usage) => {
        const b = device.createBuffer({
          size: array.byteLength,
          usage: usage | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(b, 0, array);
        return b;
      };
      const identity = new Float32Array([
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
      ]);
      const obj = {
        data: identity,
        buffer: upload(identity, GPUBufferUsage.UNIFORM),
      };
      const motion = new GpuMotion(device, obj.buffer, 8, 8);
      const depth = device
        .createTexture({
          size: [8, 8],
          format: 'depth24plus',
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        })
        .createView();
      const triangle = (x) =>
        upload(
          new Float32Array([-1 + x, -1, 0, 3 + x, -1, 0, -1 + x, 3, 0]),
          GPUBufferUsage.VERTEX,
        );
      const mesh = {
        revision: 1,
        pos: triangle(-0.25),
        idx: upload(new Uint32Array([0, 1, 2]), GPUBufferUsage.INDEX),
        format: 'uint32',
        count: 3,
      };
      function frame(z) {
        const enc = device.createCommandEncoder();
        enc
          .beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: {
              view: depth,
              depthLoadOp: 'clear',
              depthClearValue: z,
              depthStoreOp: 'store',
            },
          })
          .end();
        motion.render(enc, depth, identity, [{ obj, mesh }]);
        device.queue.submit([enc.finish()]);
      }
      frame(0.5);
      Object.assign(mesh, {
        previousRevision: 1,
        revision: 2,
        previousPos: mesh.pos,
        pos: triangle(0),
      });
      frame(0.5);
      const pixel = async () => {
        const { data, stride } = await read(motion.texture, 8, 8, 8);
        return Array.from(new Float16Array(data.buffer, 4 * stride + 4 * 8, 4));
      };
      const shifted = await pixel();
      frame(0.25);
      const hidden = await pixel();
      const error = (await device.popErrorScope())?.message;
      device.destroy();
      return { count, maxError, shifted, hidden, error };
    });
    console.log(result);
    assert.equal(result.error, undefined);
    assert.equal(result.count, 64);
    assert.ok(result.maxError <= 1);
    assert.deepEqual(result.shifted, [-0.125, -0.125, 0, 1]);
    assert.deepEqual(result.hidden, [0, 0, 0, 0]);
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
