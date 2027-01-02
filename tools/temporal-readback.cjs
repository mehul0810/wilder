// Run inside Chromium via Playwright. Reproject a grey pixel half a texel
// to the right, between two history samples. Compare both production shaders.
module.exports = async function temporalReadback() {
  const { GpuTemporal } = await import('/src/gpu-temporal.js');
  const { temporalFragment } = await import('/src/temporal.js');
  const identity = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ]);
  const image = (fn) =>
    new Float16Array(
      Array.from({ length: 16 }, (_, i) => fn(i % 4, i >> 2)).flat(),
    );
  const current = (marker) =>
    image((x, y) => {
      const c = x === 1 && y === 1 ? 0.25 : (x + y) % 2;
      return [c, c, c, marker];
    });
  // The half-covered case puts an HDR highlight on the rejected surface.
  const history = (a, b, rgb) =>
    image((x) => {
      if (x === 1) return [...rgb, a];
      if (a === 1 && b === 1.5) return [8, 8, 8, b];
      return [...rgb, b];
    });
  const motion = image(() => [0, -0.25, 0, 1]);
  const cases = [
    [0.5, 1.5],
    [1, 1.5],
    [1, 1],
    [0, 0],
    [1, 1, [1, 0.5, 1]],
  ];
  // The last four cases use stationary water. Accept small radiance
  // changes, reject dry surfaces, mismatched depth and moving highlights.
  for (const [z, c] of [
    [-1, 0.28],
    [1, 0.28],
    [-2, 0.28],
    [-1, 4],
  ])
    cases.push([z, z, [c, c, c], true]);
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl.getExtension('EXT_color_buffer_float')) throw Error('HDR required');
  const program = gl.createProgram();
  function attach(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  attach(
    gl.VERTEX_SHADER,
    `#version 300 es
 out vec2 vUv;
 void main(){
 vUv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
 gl_Position=vec4(2.*vUv-1.,0.,1.);
 }`,
  );
  attach(gl.FRAGMENT_SHADER, temporalFragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const loc = (name) => gl.getUniformLocation(program, name);
  gl.uniformMatrix4fv(loc('inverseVP'), false, identity);
  gl.uniformMatrix4fv(loc('previousVP'), false, identity);
  gl.uniform1i(loc('valid'), 1);
  function texture(unit, name, pixels) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 4, 4);
    if (name) gl.uniform1i(loc(name), unit);
    if (pixels) put(pixels);
    return t;
  }
  function put(data) {
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      4,
      4,
      gl.RGBA,
      gl.HALF_FLOAT,
      new Uint16Array(data.buffer),
    );
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture(4),
    0,
  );
  gl.viewport(0, 0, 4, 4);
  texture(0, 'currentColor', current(1));
  texture(
    1,
    'currentDepth',
    image(() => [0.5, 0, 0, 0]),
  );
  texture(2, 'motionMap', motion);
  texture(3, 'history');
  const device = await (await navigator.gpu.requestAdapter()).requestDevice();
  device.pushErrorScope('validation');
  const U = GPUTextureUsage;
  const target = () =>
    device.createTexture({
      size: [4, 4],
      format: 'rgba16float',
      usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC | U.COPY_DST,
    });
  const depth = device
    .createTexture({
      size: [4, 4],
      format: 'depth24plus',
      usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING,
    })
    .createView();
  const write = (texture, data) =>
    device.queue.writeTexture({ texture }, data, { bytesPerRow: 32 }, [4, 4]);
  const raw = target(),
    vectors = target();
  write(raw, current(1.375));
  write(
    vectors,
    image(() => [0, 0.25, 0, 1]),
  );
  const resolve = new GpuTemporal(
    device,
    target,
    4,
    4,
    raw.createView(),
    depth,
    device.createSampler({ minFilter: 'linear', magFilter: 'linear' }),
  );
  resolve.bind(vectors.createView());
  resolve.previous = identity;
  const buffer = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const webgl = [],
    webgpu = [];
  for (const [a, b, rgb = [0.75, 0.75, 0.75], water] of cases) {
    if (water) {
      write(raw, current(0));
      gl.activeTexture(gl.TEXTURE2);
      put(image(() => [0, 0, -3, 1]));
      gl.activeTexture(gl.TEXTURE3);
    }
    const pixels = history(a, b, rgb);
    put(pixels);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const value = new Float32Array(4);
    gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.FLOAT, value);
    if (gl.getError()) throw Error('GL readback failed');
    webgl.push(value[0]);
    write(resolve.textures[1 - (resolve.frame % 2)], pixels);
    const enc = device.createCommandEncoder();
    enc
      .beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: depth,
          depthLoadOp: 'clear',
          depthClearValue: 0.5,
          depthStoreOp: 'store',
        },
      })
      .end();
    const index = resolve.resolve(enc, identity, 0.75, 1.5, false);
    enc.copyTextureToBuffer(
      { texture: resolve.textures[index], origin: [1, 1] },
      { buffer },
      [1, 1],
    );
    device.queue.submit([enc.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    webgpu.push(new Float16Array(buffer.getMappedRange())[0]);
    buffer.unmap();
  }
  const error = await device.popErrorScope();
  device.destroy();
  if (error) throw Error(error.message);
  return { webgl, webgpu };
};
