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
      const { DepthHierarchy, depthTest } =
        await import('/src/gpu-occlusion.js');
      const { PropBatch, propShader } = await import('/src/gpu-props.js');
      const pyramid = new DepthHierarchy(device, propShader(depthTest));
      const source = device.createTexture({
        size: [65, 65],
        format: 'depth24plus',
        usage:
          GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      const input = new Float32Array([
        0,
        0,
        0,
        0.02,
        0,
        1,
        1,
        1, // hidden at fine level
        0,
        0,
        0.5,
        0.25,
        0,
        1,
        1,
        1, // hidden at coarse level
        0,
        0,
        -0.6,
        0.02,
        0,
        1,
        1,
        1, // foreground
        0.99,
        0,
        0,
        0.02,
        0,
        1,
        1,
        1, // padded group, keep
        0,
        0,
        -0.99,
        0.02,
        0,
        1,
        1,
        1, // near-plane intersection
        2,
        0,
        0,
        0.02,
        0,
        1,
        1,
        1, // outside frustum
      ]);
      const batch = new PropBatch(
        device,
        pyramid.cull,
        { positions: [1, 0, 0], indices: [0, 1, 2] },
        input,
      );
      async function surviving(z) {
        const cmd = device.createCommandEncoder();
        cmd
          .beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: {
              view: source.createView(),
              depthLoadOp: 'clear',
              depthClearValue: z,
              depthStoreOp: 'store',
            },
          })
          .end();
        pyramid.build(cmd, source);
        cmd.clearBuffer(batch.args, 4, 4);
        const comp = cmd.beginComputePass();
        comp.setPipeline(pyramid.cull);
        comp.setBindGroup(0, batch.binding(device, obj.buffer));
        comp.setBindGroup(1, pyramid.input);
        comp.dispatchWorkgroups(1);
        comp.end();
        const readback = device.createBuffer({
          size: 4,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        cmd.copyBufferToBuffer(batch.args, 4, readback, 0, 4);
        device.queue.submit([cmd.finish()]);
        await readback.mapAsync(GPUMapMode.READ);
        const value = new Uint32Array(readback.getMappedRange())[0];
        readback.destroy();
        return value;
      }
      const survivors = [await surviving(0.35), await surviving(1)];
      // Exercise a partial second workgroup, all six thresholds, side
      // planes, hold-only detail, and rewriting the same buffer after a cut.
      const { GpuScanSelector, scanView, selectScanLevels } =
        await import('/src/scan-projection.js');
      const scanTiles = Array.from({ length: 67 }, (_, i) => ({
        center: [((i % 7) - 3) * 4, 0, i % 4 === 0 ? 10 : -10],
        radius: i === 1 ? undefined : 1,
        levels: [15, 30, 60, 105, 160, 200].map((minPixels) => ({ minPixels })),
      }));
      const selector = new GpuScanSelector(device, scanTiles);
      const scanRequests = [];
      for (const [height, z] of [
        [900, -1],
        [1800, 1],
      ]) {
        const view = scanView([0, 0, 0], {
          target: [0, 0, z],
          width: height,
          height,
          fov: 90,
        });
        const expected = selectScanLevels(scanTiles, view);
        const actual = await selector.select(view);
        if (!actual.every((mask, i) => mask === expected[i]))
          throw Error('Scan mask mismatch');
        scanRequests.push(actual.filter(Boolean).length);
      }
      selector.destroy();
      const error = (await device.popErrorScope())?.message;
      device.destroy();
      return {
        count,
        maxError,
        shifted,
        hidden,
        survivors,
        scanRequests,
        error,
      };
    });
    console.log(result);
    const temporal = await page.evaluate(require('./temporal-readback.cjs'));
    console.log(temporal);
    // No depth match, half coverage, full coverage, sky, chroma mismatch.
    const full = 0.5 * 0.88 * Math.exp(-0.045 * 0.5);
    const expected = [0.25, 0.25 + full / 2, 0.25 + full, 0.25, 0.25];
    expected.push(0.25 + 0.65 * 0.03, 0.25, 0.25, 0.25);
    for (const [backend, samples] of Object.entries(temporal)) {
      assert.equal(samples.length, expected.length);
      samples.forEach((sample, i) =>
        assert.ok(
          Math.abs(sample - expected[i]) < 0.001,
          backend + ' temporal case ' + i + ' returned ' + sample,
        ),
      );
    }
    assert.equal(result.error, undefined);
    assert.deepEqual(result.scanRequests, [35, 12]);
    assert.deepEqual(result.survivors, [3, 5]);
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
