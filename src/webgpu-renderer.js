/**
 * Experimental WebGPU renderer backend satisfying Wilder's renderer contract:
 * initialize(canvas), render(scene, interpolation, metrics), dispose().
 * Cleanly rejects initialization when no usable WebGPU adapter exists so GameEngine
 * falls back seamlessly to WebGL2 or Canvas 2D.
 */

import { computeSunState } from './sky.js';
import { lookAt, multiplyMat4, perspective, transform } from './math3d.js';
import { AdaptiveResolution } from './render-quality.js';

const WGSL_MESH = /* wgsl */ `
struct FrameUniforms {
  vp : mat4x4<f32>,
  lightDir : vec4<f32>,
  lightColor : vec4<f32>,
  skyZenith : vec4<f32>,
  skyHorizon : vec4<f32>,
  eye : vec4<f32>,
};
struct ModelUniforms {
  model : mat4x4<f32>,
  baseColor : vec4<f32>,
};
@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(1) @binding(0) var<uniform> obj : ModelUniforms;

struct VSOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNorm : vec3<f32>,
};

@vertex
fn vs(@location(0) position : vec3<f32>, @location(1) normal : vec3<f32>) -> VSOut {
  var out : VSOut;
  let wp = obj.model * vec4<f32>(position, 1.0);
  out.pos = frame.vp * wp;
  out.worldPos = wp.xyz;
  out.worldNorm = normalize((obj.model * vec4<f32>(normal, 0.0)).xyz);
  return out;
}

@fragment
fn fs(in : VSOut) -> @location(0) vec4<f32> {
  let N = normalize(in.worldNorm);
  let L = normalize(frame.lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let skyMix = N.y * 0.5 + 0.5;
  let amb = mix(frame.skyHorizon.rgb, frame.skyZenith.rgb, skyMix) * 0.55;
  let col = obj.baseColor.rgb * (frame.lightColor.rgb * ndl + amb);
  let mapped = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  return vec4<f32>(pow(clamp(mapped, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2)), 1.0);
}
`;

export class WebGPURenderer {
  constructor({ camera, quality = 'balanced', atmosphere = null } = {}) {
    this.name = 'webgpu';
    this.camera = camera;
    this.quality = new AdaptiveResolution(quality);
    this.atmosphere = atmosphere ?? { hour: 16.5, azimuth: 232 };
    this.device = null;
    this.context = null;
    this.pipeline = null;
    this.depthTex = null;
    this.meshCache = new WeakMap();
    this.renderStats = { drawCalls: 0, triangles: 0, instances: 0, gpu: 'WebGPU', software: false, hdr: false };
  }

  async initialize(canvas) {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      throw new Error('WebGPU API absent');
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      throw new Error('No WebGPU adapter available');
    }
    this.canvas = canvas;
    this.device = await adapter.requestDevice();
    this.context = canvas.getContext('webgpu');
    if (!this.context) throw new Error('WebGPU canvas context unavailable');
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });

    const module = this.device.createShaderModule({ code: WGSL_MESH });
    this.pipeline = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
          { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
        ],
      },
      fragment: { module, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    this.frameBuffer = this.device.createBuffer({
      size: 16 * 4 + 5 * 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.frameBind = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }],
    });
    this.resize();
  }

  resize() {
    if (!this.device || !this.canvas) return;
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    const d = this.quality.dimensions(w, h, globalThis.devicePixelRatio || 1);
    if (this.canvas.width !== d.width || this.canvas.height !== d.height || !this.depthTex) {
      this.canvas.width = d.width;
      this.canvas.height = d.height;
      this.depthTex?.destroy();
      this.depthTex = this.device.createTexture({
        size: [d.width, d.height],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
  }

  uploadMesh(mesh) {
    let data = this.meshCache.get(mesh);
    if (data) return data;
    const dev = this.device;
    const pos = dev.createBuffer({ size: mesh.positions.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    dev.queue.writeBuffer(pos, 0, mesh.positions);
    const norm = dev.createBuffer({ size: mesh.normals.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    dev.queue.writeBuffer(norm, 0, mesh.normals);
    const idx = dev.createBuffer({ size: mesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    dev.queue.writeBuffer(idx, 0, mesh.indices);
    data = { pos, norm, idx, count: mesh.indices.length, format: mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16' };
    this.meshCache.set(mesh, data);
    return data;
  }

  render(scene, _alpha, metrics) {
    if (this.quality.update(metrics.p95)) this.resize();
    const dev = this.device;
    const c = this.camera.pose ?? this.camera;
    const sun = computeSunState(this.atmosphere.hour ?? 16.5, this.atmosphere.azimuth ?? 232);
    const vp = multiplyMat4(perspective(c.fov, this.canvas.width / this.canvas.height, 0.25, 1200), lookAt(c.position, c.target));
    const frameData = new Float32Array(36);
    frameData.set(vp, 0);
    frameData.set([...sun.activeLightDir, 0], 16);
    frameData.set([...sun.lightColor, 0], 20);
    frameData.set([...sun.zenith, 0], 24);
    frameData.set([...sun.horizon, 0], 28);
    frameData.set([...c.position, 0], 32);
    dev.queue.writeBuffer(this.frameBuffer, 0, frameData);

    const enc = dev.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: sun.horizon[0], g: sun.horizon[1], b: sun.horizon[2], a: 1 },
      }],
      depthStencilAttachment: {
        view: this.depthTex.createView(),
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
        depthClearValue: 1,
      },
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.frameBind);

    let draws = 0;
    let tris = 0;
    for (const e of scene.entities.values()) {
      if (!e.mesh || !e.material || e.instances || e.material.water) continue;
      const m = this.uploadMesh(e.mesh);
      const model = e.modelMatrix ?? transform(e.position, e.scale);
      const objBuf = dev.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const objData = new Float32Array(20);
      objData.set(model, 0);
      objData.set(e.material.baseColorFactor ?? [0.6, 0.6, 0.6, 1], 16);
      dev.queue.writeBuffer(objBuf, 0, objData);
      const bind = dev.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: objBuf } }],
      });
      pass.setBindGroup(1, bind);
      pass.setVertexBuffer(0, m.pos);
      pass.setVertexBuffer(1, m.norm);
      pass.setIndexBuffer(m.idx, m.format);
      pass.drawIndexed(m.count);
      draws++;
      tris += m.count / 3;
    }
    pass.end();
    dev.queue.submit([enc.finish()]);
    this.renderStats.drawCalls = draws;
    this.renderStats.triangles = Math.round(tris);
  }

  dispose() {
    this.depthTex?.destroy();
    this.frameBuffer?.destroy();
    this.device?.destroy();
    this.device = null;
    this.context = null;
  }
}
