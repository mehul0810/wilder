// Run the production screen-space traces against the same synthetic depth
// buffer on both software backends. No scene assets, server or timing gates.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function main() {
  const { reflectionTrace, reflectionFilter, contactTrace } =
    await import('../src/screen-space.js');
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
    await page.route(origin, (r) =>
      r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    );
    await page.goto(origin);
    const results = await page.evaluate(
      async ([glsl, wgsl]) => {
        // 4 m wall, empty sky, an 8 cm step and an unrelated foreground edge.
        // Both APIs use near=1, far=101. Projection maps (x,y,-z) to (x,y,*,z).
        const size = 256,
          depth = new Uint16Array(size * size),
          markers = new Uint8Array(size * size * 4);
        for (let y = 0; y < size; y++)
          for (let x = 0; x < size; x++) {
            let z = 4;
            if (x < 64) z = 101;
            if (y < 64 && x >= 132 && x < 142) z = 3.92;
            if (y >= 192 && x >= 144) z = 1.92;
            depth[y * size + x] = Math.round(
              (65535 * (1 - 1 / z)) / (1 - 1 / 101),
            );
            if (x >= 144) markers[(y * size + x) * 4] = 255;
            if (x < 192) markers[(y * size + x) * 4 + 3] = 255;
          }
        // The first ray meets the wall at t=2.5, inside the 1.44–3.24 m bracket.
        const cases = (gpu) => [
          `vec4f(traceReflection(vec3f(0.,0.,-2.),vec3f(.48,.36,-.8),planes),
          traceReflection(vec3f(0.,0.,-5.),vec3f(0.,0.,-1.),planes).z)`,
          `vec4f(traceReflection(vec3f(-1.5,0.,-2.),vec3f(-.6,0.,-.8),planes).z,
          traceReflection(vec3f(0.,${gpu ? '-' : ''}1.6,-2.),normalize(vec3f(.6,${gpu ? '-' : ''}.64,-.8)),planes).z,
          contactVisibility(vec2f(.5,.5),light,planes),
          contactVisibility(vec2f(.5,.125),light,planes))`,
          `vec4f(contactVisibility(vec2f(.5,.875),light,planes),
          traceReflection(vec3f(1.,0.,-2.),vec3f(.6,0.,-.8),planes).z,
          contactVisibility(vec2f(.5,.5),vec4f(.8,0.,0.,.6),planes),
          contactVisibility(vec2f(.1,.5),light,planes))`,
          `vec4f(reflectionColor(vec2f(144./256.,.5),planes,0.).r,
          reflectionColor(vec2f(144./256.,.875),planes,0.).r,
          reflectionColor(vec2f(143.8/256.,.875),planes,0.).r,
          reflectionColor(vec2f(143.5/256.,.5),planes,1.).r)`,
        ];
        function webgl() {
          const canvas = document.createElement('canvas');
          canvas.width = 4;
          canvas.height = 1;
          const gl = canvas.getContext('webgl2', {
            premultipliedAlpha: false,
            antialias: false,
          });
          if (!gl) throw Error('Chromium WebGL2 context unavailable');
          gl.disable(gl.DITHER);
          const program = gl.createProgram();
          function attach(type, src) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, '#version 300 es\n' + src);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
              throw Error(gl.getShaderInfoLog(shader));
            gl.attachShader(program, shader);
          }
          attach(
            gl.VERTEX_SHADER,
            `void main(){
          gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
        }`,
          );
          const [a, b, c, d] = cases(false);
          attach(
            gl.FRAGMENT_SHADER,
            `precision highp float;
          #define vec2f vec2
          #define vec3f vec3
          #define vec4f vec4
          uniform highp sampler2D opaqueDepth,lensDepth,opaqueColor;
          const mat4 opticsVP=mat4(1.,0.,0.,0.,0.,1.,0.,0.,0.,0.,-1.02,-1.,0.,0.,-2.02,0.);
          const vec2 planes=vec2(1.,101.);
          const vec4 light=vec4(1.,0.,0.,0.);
          out vec4 color;
          ${glsl}
          void main(){color=gl_FragCoord.x<1.?${a}:gl_FragCoord.x<2.?${b}:gl_FragCoord.x<3.?${c}:${d};}`,
          );
          gl.linkProgram(program);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS))
            throw Error(gl.getProgramInfoLog(program));
          gl.useProgram(program);
          gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.DEPTH_COMPONENT16,
            size,
            size,
            0,
            gl.DEPTH_COMPONENT,
            gl.UNSIGNED_SHORT,
            depth,
          );
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            size,
            size,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            markers,
          );
          gl.uniform1i(gl.getUniformLocation(program, 'opaqueColor'), 1);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          const bytes = new Uint8Array(16);
          gl.readPixels(0, 0, 4, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
          if (gl.getError()) throw Error('WebGL trace readback failed');
          return Array.from(bytes, (x) => x / 255);
        }
        async function webgpu() {
          const adapter = await navigator.gpu?.requestAdapter();
          if (!adapter) throw Error('Chromium WebGPU adapter unavailable');
          const device = await adapter.requestDevice();
          device.pushErrorScope('validation');
          const module = device.createShaderModule({
            code: `
          struct Camera{vp:mat4x4f}
          const camera=Camera(mat4x4f(vec4f(1,0,0,0),vec4f(0,1,0,0),
            vec4f(0,0,-1.01,-1),vec4f(0,0,-1.01,0)));
          const planes=vec2f(1.,101.);
          const light=vec4f(1.,0.,0.,0.);
          @group(0) @binding(0) var depthMap:texture_depth_2d;
          @group(0) @binding(1) var markers:texture_2d<f32>;
          @group(0) @binding(2) var<storage,read_write> results:array<vec4f,4>;
          ${wgsl}
          @compute @workgroup_size(1) fn main(){
            ${cases(true)
              .map((v, i) => `results[${i}]=${v};`)
              .join('\n')}
          }`,
          });
          const pipe = await device.createComputePipelineAsync({
            layout: 'auto',
            compute: { module, entryPoint: 'main' },
          });
          function upload(format, data) {
            const texture = device.createTexture({
              size: [size, size],
              format,
              usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
            });
            device.queue.writeTexture(
              { texture },
              data,
              { bytesPerRow: data.byteLength / size },
              [size, size],
            );
            return texture.createView();
          }
          const output = device.createBuffer({
            size: 64,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
          });
          const read = device.createBuffer({
            size: 64,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          });
          const entries = [
            { binding: 0, resource: upload('depth16unorm', depth) },
            { binding: 1, resource: upload('rgba8unorm', markers) },
            { binding: 2, resource: { buffer: output } },
          ];
          const enc = device.createCommandEncoder();
          const pass = enc.beginComputePass();
          pass.setPipeline(pipe);
          pass.setBindGroup(
            0,
            device.createBindGroup({
              layout: pipe.getBindGroupLayout(0),
              entries,
            }),
          );
          pass.dispatchWorkgroups(1);
          pass.end();
          enc.copyBufferToBuffer(output, 0, read, 0, 64);
          device.queue.submit([enc.finish()]);
          const error = await device.popErrorScope();
          if (error) throw Error(error.message);
          await read.mapAsync(GPUMapMode.READ);
          const values = [...new Float32Array(read.getMappedRange())];
          read.unmap();
          device.destroy();
          return values;
        }
        return { webgl: webgl(), webgpu: await webgpu() };
      },
      [false, true].map(
        (gpu) =>
          reflectionTrace(gpu) + reflectionFilter(gpu) + contactTrace(gpu),
      ),
    );
    for (const [
      api,
      [
        u,
        v,
        hit,
        miss,
        sky,
        edge,
        clear,
        blocked,
        far,
        marked,
        backFace,
        empty,
        blend,
        near,
        distant,
        exact,
      ],
    ] of Object.entries(results)) {
      const gpu = api === 'webgpu';
      assert.ok(Math.abs(blend - 0.5) < 0.005);
      assert.deepEqual([near, distant, exact], [1, 0, 0]);
      assert.ok(
        Math.abs(u - 0.65) < 0.005 &&
          Math.abs(v - (gpu ? 0.3875 : 0.6125)) < 0.005 &&
          hit > 0.99,
        `${api} refined hit ${u},${v} confidence ${hit}`,
      );
      assert.deepEqual([miss, sky, edge], [0, 0, 0], `${api} false hits`);
      assert.deepEqual(
        [clear, far, backFace, empty],
        [1, 1, 1, 1],
        `${api} contact halos`,
      );
      assert.ok(
        blocked > 0.74 && blocked < 0.8,
        `${api} blocker visibility ${blocked}`,
      );
      assert.equal(marked, gpu ? 0 : 1, `${api} reflection marker`);
    }
    console.log(
      'SwiftShader WebGL2 and WebGPU reflection and contact traces passed',
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
