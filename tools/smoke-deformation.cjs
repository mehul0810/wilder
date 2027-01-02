// Optional SwiftShader correctness check. No timing claims.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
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
    const page = await browser.newPage({
      viewport: { width: 160, height: 90 },
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' || /validation error|INVALID_/i.test(m.text())) {
        console.error(m.text());
        errors.push(m.text());
      }
    });
    await page.route('http://127.0.0.1:3321/**', (r) => {
      const file = new URL(r.request().url()).pathname;
      return r.fulfill(
        file === '/'
          ? { contentType: 'text/html', body: '<body style="margin:0"></body>' }
          : { path: path.join(__dirname, '..', file) },
      );
    });
    await page.goto('http://127.0.0.1:3321/');
    const result = await page.evaluate(async () => {
      const { GpuSkinner } = await import('/src/gpu-skin.js');
      const { skin } = await import('/src/rig.js');
      const { nodeMatrix, normalMatrix3 } = await import('/src/math3d.js');
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter.requestDevice();
      device.pushErrorScope('validation');
      const count = 131;
      const part = {
        bind: {
          positions: Float32Array.from({ length: 3 * count }, (_, i) =>
            Math.sin(i),
          ),
          normals: Float32Array.from({ length: 3 * count }, (_, i) =>
            Math.cos(i),
          ),
        },
        ids: Uint16Array.from({ length: 4 * count }, (_, i) => i % 4),
        weights: Float32Array.from(
          { length: 4 * count },
          (_, i) => [0.1, 0.2, 0.3, 0.4][i % 4],
        ),
      };
      const mesh = {
          positions: new Float32Array(3 * count),
          normals: new Float32Array(3 * count),
        },
        cpu = structuredClone(mesh);
      const skinner = new GpuSkinner(device);
      const size = mesh.positions.byteLength,
        U = GPUBufferUsage;
      const make = () =>
        device.createBuffer({ size, usage: U.STORAGE | U.VERTEX | U.COPY_SRC });
      const outputs = [
        { pos: make(), norm: make() },
        { pos: make(), norm: make() },
      ];
      const read = device.createBuffer({
        size: 2 * size,
        usage: U.COPY_DST | U.MAP_READ,
      });
      let maxError = 0;
      for (let i = 0; i < 3; i++) {
        const matrices = [0, 1, 2, 3].map((k) =>
          nodeMatrix({
            translation: [k, i, -3],
            rotation: [0, Math.sin(k), 0, Math.cos(k)],
            scale: [0.5 + k, 1 + i, 1],
          }),
        );
        const normals = matrices.map(normalMatrix3);
        skin(cpu, part.bind, part.ids, part.weights, matrices, normals);
        if (!skinner.stage(mesh, part, matrices, normals))
          throw Error('Unexpected CPU fallback');
        const out = outputs[i % 2],
          encoder = device.createCommandEncoder();
        const stats = skinner.encode(encoder, [{ mesh }, { mesh }], () => out);
        if (stats.dispatches !== 1 || stats.paletteBytes !== 448)
          throw Error('Duplicate dispatch or bad palette size');
        encoder.copyBufferToBuffer(out.pos, 0, read, 0, size);
        encoder.copyBufferToBuffer(out.norm, 0, read, size, size);
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const data = new Float32Array(read.getMappedRange());
        for (const [index, value] of [
          ...cpu.positions,
          ...cpu.normals,
        ].entries())
          maxError = Math.max(maxError, Math.abs(value - data[index]));
        read.unmap();
      }
      skinner.release(mesh);
      const error = await device.popErrorScope();
      if (error) throw Error(error.message);
      device.destroy();
      return { maxError, resident: skinner.bytes };
    });
    console.log('Deformation', result);
    assert(result.maxError < 0.00001);
    assert.equal(result.resident, 0);
    let reference;
    for (const gpu of [false, true]) {
      const samples = await page.evaluate(async (gpu) => {
        const { Scene } = await import('/src/engine.js');
        const { createPbrMaterial } = await import('/src/material.js');
        const { SoftwarePresenter } = await import('/src/software-present.js');
        const Renderer = gpu
          ? (await import('/src/webgpu-renderer.js')).WebGPURenderer
          : (await import('/src/webgl2-renderer.js')).WebGL2Renderer;
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'width:160px;height:90px;display:block';
        document.body.replaceChildren(canvas);
        const r = new Renderer({
          camera: { position: [0, 0, 3], target: [0, 0, 0], fov: 55 },
          atmosphere: { time: 0, hour: 12, exposure: 1 },
          softwarePresenter: SoftwarePresenter,
          adaptiveResolution: false,
          bloom: false,
        });
        await r.initialize(canvas);
        r.createShadowTargets?.(256);
        const scene = new Scene();
        const mesh = {
          positions: new Float32Array([-2, -2, 0, 2, -2, 0, 0, 2, 0]),
          normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
          indices: new Uint16Array([0, 1, 2]),
        };
        const result = [];
        for (const alpha of [0, 0.5, 1]) {
          const entity = {
            mesh,
            material: createPbrMaterial({
              alphaMode: 'BLEND',
              baseColorFactor: [0, 0, 0, alpha],
              emissiveFactor: [0.85, 0.01, 0.01],
            }),
          };
          const free = await r.prepareModel({
            images: new Map(),
            entities: [entity],
          });
          const id = scene.add(entity);
          r.render(scene, 0, { p95: 0, frameP95: 0 });
          const pixel = new Uint8Array(4);
          const x = canvas.width >> 1,
            y = canvas.height >> 1;
          if (gpu) {
            await r.presented;
            pixel.set(canvas.getContext('2d').getImageData(x, y, 1, 1).data);
          } else
            r.gl.readPixels(x, y, 1, 1, r.gl.RGBA, r.gl.UNSIGNED_BYTE, pixel);
          result.push([...pixel]);
          scene.remove(id);
          free();
        }
        r.dispose();
        return result;
      }, gpu);
      console.log(gpu ? 'webgpu' : 'webgl2', samples);
      if (!gpu) reference = samples;
      else
        samples.forEach((rgba, i) =>
          rgba.forEach((value, k) =>
            assert(
              Math.abs(value - reference[i][k]) <= 3,
              'Blend output differs across backends',
            ),
          ),
        );
      assert(samples[0][2] > samples[1][2] && samples[1][2] > samples[2][2]);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
