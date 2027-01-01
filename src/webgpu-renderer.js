import { PropBatch, cullShader } from './gpu-props.js';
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
  weather : vec4f,
};
struct ModelUniforms {
  model : mat4x4<f32>,
  baseColor : vec4<f32>,
  surface : vec4f,
};
@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(1) @binding(0) var<uniform> obj : ModelUniforms;

struct VSOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNorm : vec3<f32>,
  @location(2) tint: vec3f,
};

@vertex
fn vs(@location(0) position : vec3<f32>, @location(1) normal : vec3<f32>, @location(2) pose: vec4f, @location(3) tint: vec4f, @location(4) color: vec3f) -> VSOut {
  var out : VSOut;
  let c = cos(tint.x);
  let s = sin(tint.x);
  let rot = mat3x3f(vec3f(c,0,s),vec3f(0,1,0),vec3f(-s,0,c));
  var local = position * pose.w;
  let phase = pose.x*.13 + pose.z*.17;
  local.x += sin(frame.weather.x*1.7+phase+position.y*.55)*max(local.y,0.)*obj.surface.y*frame.weather.y*.12;
  let wp = obj.model * vec4f(rot * local + pose.xyz, 1.);
  out.tint = tint.yzw * color;
  out.pos = frame.vp * wp;
  out.pos.z = (out.pos.z + out.pos.w)*0.5;
  out.worldPos = wp.xyz;
  out.worldNorm = normalize((obj.model * vec4<f32>(rot * normal, 0.0)).xyz);
  return out;
}

@fragment
fn fs(in : VSOut) -> @location(0) vec4<f32> {
  let N = normalize(in.worldNorm);
  let L = normalize(frame.lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let skyMix = N.y * 0.5 + 0.5;
  let amb = mix(frame.skyHorizon.rgb, frame.skyZenith.rgb, skyMix) * 0.55;
  var col = in.tint * obj.baseColor.rgb * (frame.lightColor.rgb * ndl + amb);
  if (obj.surface.z > .5) {
    let grass = mix(vec3f(.09,.18,.04),vec3f(.3,.26,.22),smoothstep(.1,.55,1.-N.y));
    col *= mix(grass,vec3f(.89,.93,.98),smoothstep(56.,85.,in.worldPos.y)*smoothstep(.5,.95,N.y));
  }
  let delta = frame.eye.xyz-in.worldPos;
  if (obj.surface.x > 0.5) {
    let wave = in.worldPos.xz * vec2f(.67,.91) + frame.weather.x * vec2f(.8,-1.2);
    let n = normalize(vec3f(.07*sin(wave.x),1.,.06*cos(wave.y)));
    let v = normalize(delta);
    let fresnel = .02+.98*pow(1.-clamp(dot(n,v),0.,1.),5.);
    let sky = mix(frame.skyHorizon.rgb,frame.skyZenith.rgb,max(reflect(-v,n).y,0.));
    col = mix(col,sky,fresnel)+frame.lightColor.rgb*pow(max(dot(reflect(-v,n),L),0.),180.);
  }
  col = mix(frame.skyHorizon.rgb,col,exp(-length(delta)*frame.weather.z));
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
    this.batches = new Map();
    this.objects = new Map();
    this.meshCache = new WeakMap();
    this.renderStats = {
      drawCalls: 0,
      triangles: 0,
      instances: 0,
      gpu: 'WebGPU',
      software: false,
      hdr: false,
      culled: 0,
    };
  }

  async initialize(canvas) {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      throw new Error('WebGPU API absent');
    }
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    if (!adapter) {
      throw new Error('No WebGPU adapter available');
    }
    this.canvas = canvas;
    this.device = await adapter.requestDevice();
    this.compute = await this.device.createComputePipelineAsync({
      layout: 'auto',
      compute: {
        module: this.device.createShaderModule({ code: cullShader }),
        entryPoint: 'main',
      },
    });
    this.identity = this.device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(
      this.identity,
      0,
      new Float32Array([0, 0, 0, 1, 0, 1, 1, 1]),
    );
    this.context = canvas.getContext('webgpu');
    if (!this.context) throw new Error('WebGPU canvas context unavailable');
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
    });

    const module = this.device.createShaderModule({ code: WGSL_MESH });
    this.pipeline = await this.device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 12,
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
          },
          {
            arrayStride: 12,
            attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }],
          },
          {
            arrayStride: 32,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 2, offset: 0, format: 'float32x4' },
              { shaderLocation: 3, offset: 16, format: 'float32x4' },
            ],
          },
          {
            arrayStride: 12,
            attributes: [{ shaderLocation: 4, offset: 0, format: 'float32x3' }],
          },
        ],
      },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{ format: this.format }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'less',
      },
    });

    this.frameBuffer = this.device.createBuffer({
      size: 16 * 4 + 6 * 16,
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
    if (
      this.canvas.width !== d.width ||
      this.canvas.height !== d.height ||
      !this.depthTex
    ) {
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

  releaseMesh(mesh) {
    const buffers = this.meshCache.get(mesh);
    if (!buffers) return;
    for (const b of [buffers.pos, buffers.norm, buffers.idx, buffers.color])
      b.destroy();
    this.meshCache.delete(mesh);
  }

  uploadMesh(mesh) {
    let data = this.meshCache.get(mesh);
    if (data) return data;
    const dev = this.device;
    const pos = dev.createBuffer({
      size: mesh.positions.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(pos, 0, mesh.positions);
    const norm = dev.createBuffer({
      size: mesh.normals.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(norm, 0, mesh.normals);
    const color = dev.createBuffer({
      size: mesh.positions.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(
      color,
      0,
      mesh.colors ?? new Float32Array(mesh.positions.length).fill(1),
    );
    let indices = mesh.indices;
    if (indices instanceof Uint8Array || indices.byteLength % 4) {
      indices = new Uint16Array(indices.length + (indices.length % 2));
      indices.set(mesh.indices);
    }
    const idx = dev.createBuffer({
      size: indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(idx, 0, indices);
    data = {
      pos,
      color,
      norm,
      idx,
      count: mesh.indices.length,
      format: mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16',
    };
    this.meshCache.set(mesh, data);
    return data;
  }

  render(scene, _alpha, metrics) {
    if (this.quality.update(metrics.p95)) this.resize();
    const dev = this.device;
    const c = this.camera.pose ?? this.camera;
    const sun = computeSunState(
      this.atmosphere.hour ?? 16.5,
      this.atmosphere.azimuth ?? 232,
    );
    const vp = multiplyMat4(
      perspective(c.fov, this.canvas.width / this.canvas.height, 0.25, 1200),
      lookAt(c.position, c.target),
    );
    const frameData = new Float32Array(40);
    frameData.set(vp, 0);
    frameData.set([...sun.activeLightDir, 0], 16);
    frameData.set([...sun.lightColor, 0], 20);
    frameData.set([...sun.zenith, 0], 24);
    frameData.set([...sun.horizon, 0], 28);
    frameData.set([...c.position, 0], 32);
    frameData.set(
      [
        this.atmosphere.time ?? 0,
        this.atmosphere.windSpeed ?? 0,
        this.atmosphere.fogDensity ?? 0,
        0,
      ],
      36,
    );
    dev.queue.writeBuffer(this.frameBuffer, 0, frameData);

    const enc = dev.createCommandEncoder();
    for (const [e, obj] of this.objects) {
      if (scene.entities.get(e.id) === e) continue;
      obj.buffer.destroy();
      this.objects.delete(e);
    }
    for (const [e, batch] of this.batches) {
      if (
        scene.entities.get(e.id) === e &&
        batch.data === e.instances &&
        batch.mesh === e.mesh
      )
        continue;
      batch.dispose();
      this.batches.delete(e);
    }
    const visible = scene.visible?.(vp) ?? [...scene.entities.values()];
    const active = [];
    let candidates = 0;
    for (const e of visible) {
      if (!e.instances?.length || !e.mesh || !e.material || e.material.water)
        continue;
      if (!this.batches.has(e)) {
        const batch = new PropBatch(
          dev,
          this.compute,
          this.frameBuffer,
          e.mesh,
          e.instances,
        );
        this.batches.set(
          e,
          Object.assign(batch, { data: e.instances, mesh: e.mesh }),
        );
      }
      active.push(this.batches.get(e));
      enc.clearBuffer(this.batches.get(e).args, 4, 4);
      candidates += e.instances.length / 8;
    }
    if (candidates) {
      const compute = enc.beginComputePass();
      compute.setPipeline(this.compute);
      for (const batch of active) {
        compute.setBindGroup(0, batch.group);
        compute.dispatchWorkgroups(batch.groups);
      }
      compute.end();
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: {
            r: sun.horizon[0],
            g: sun.horizon[1],
            b: sun.horizon[2],
            a: 1,
          },
        },
      ],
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
    for (const e of visible) {
      if (!e.mesh || !e.material || e.instances?.length === 0) continue;
      const m = this.uploadMesh(e.mesh);
      const batch = this.batches.get(e);
      const model = batch
        ? transform([0, 0, 0], [1, 1, 1])
        : (e.modelMatrix ?? transform(e.position, e.scale));
      if (!this.objects.has(e)) {
        const buffer = dev.createBuffer({
          size: 96,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const bind = dev.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(1),
          entries: [{ binding: 0, resource: { buffer } }],
        });
        this.objects.set(e, { buffer, bind, data: new Float32Array(24) });
      }
      const obj = this.objects.get(e);
      obj.data.set(model);
      obj.data.set(e.material.baseColorFactor ?? [0.6, 0.6, 0.6, 1], 16);
      obj.data[20] = e.material.water ? 1 : 0;
      obj.data[22] = e.material.terrain ? 1 : 0;
      obj.data[21] = e.material.windAmp ?? 0;
      dev.queue.writeBuffer(obj.buffer, 0, obj.data);
      pass.setBindGroup(1, obj.bind);
      pass.setVertexBuffer(2, batch?.output ?? this.identity);
      pass.setVertexBuffer(0, m.pos);
      pass.setVertexBuffer(1, m.norm);
      pass.setVertexBuffer(3, m.color);
      pass.setIndexBuffer(m.idx, m.format);
      if (batch) pass.drawIndexedIndirect(batch.args, 0);
      else pass.drawIndexed(m.count);
      draws++;
      if (!batch) tris += m.count / 3;
    }
    pass.end();
    dev.queue.submit([enc.finish()]);
    this.renderStats.instances = candidates;
    this.renderStats.drawCalls = draws;
    this.renderStats.triangles = Math.round(tris);
  }

  dispose() {
    this.batches.clear();
    this.objects.clear();
    this.depthTex?.destroy();
    this.frameBuffer?.destroy();
    this.device?.destroy();
    this.device = null;
    this.context = null;
  }
}
