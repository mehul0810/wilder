// Run the real compute shader and inspect its indirect draw arguments.
// Uses the optional Chromium setup documented for smoke-survey.cjs.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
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
    const origin = 'http://127.0.0.1:3271/';
    await page.route(origin + '**', (route) =>
      route.fulfill(
        route.request().url() === origin
          ? { contentType: 'text/html', body: '<!doctype html>' }
          : {
              contentType: 'text/javascript',
              body: readFileSync(
                require.resolve('../src/gpu-props.js'),
                'utf8',
              ),
            },
      ),
    );
    await page.goto(origin);
    const args = await page.evaluate(async () => {
      const { PropPool, cullShader } = await import('/gpu-props.js');
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter.requestDevice();
      device.pushErrorScope('validation');
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto',
        compute: {
          module: device.createShaderModule({ code: cullShader }),
          entryPoint: 'main',
        },
      });
      const pool = new PropPool(4096);
      const mesh = {
        positions: [1, 0, 0],
        indices: { length: 18 },
        coarseCount: 6,
      };
      const frame = device.createBuffer({
        size: 64,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const read = device.createBuffer({
        size: 20,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      const vp = new Float32Array([
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0,
      ]);
      device.queue.writeBuffer(frame, 0, vp);
      const records = new Float32Array(32);
      for (let i = 0; i < 4; i++) records.set([0, 0, -10, 1], i * 8);
      const output = [];
      for (const [height, n] of [
        [480, 4],
        [120, 3],
        [480, 3],
      ]) {
        const b = pool.acquire(
          device,
          pipeline,
          mesh,
          records.subarray(0, n * 8),
        );
        b.expand(device, 0, height);
        const enc = device.createCommandEncoder();
        enc.clearBuffer(b.args, 4, 4);
        const pass = enc.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, b.binding(device, frame));
        pass.dispatchWorkgroups(b.groups);
        pass.end();
        enc.copyBufferToBuffer(b.args, 0, read, 0, 20);
        device.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        output.push([...new Uint32Array(read.getMappedRange())]);
        read.unmap();
        pool.retire(b);
      }
      const error = await device.popErrorScope();
      if (error) throw Error(error.message);
      pool.dispose();
      device.destroy();
      return { output, reused: pool.reused };
    });
    assert.deepEqual(args, {
      output: [
        [12, 4, 6, 0, 0],
        [6, 3, 0, 0, 0],
        [12, 3, 6, 0, 0],
      ],
      reused: 2,
    });
    console.log('SwiftShader indirect ranges and active counts passed');
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
