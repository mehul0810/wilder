import { intersectsFrustum } from './frustum.js';
import { lighting } from './lighting.js';
import { uploadPanorama } from './environment.js';
import { MaterialTextures } from './gl-textures.js';
import {
  lookAt,
  multiplyMat4,
  normalMatrix3,
  orthographic,
  perspective,
  transform,
} from './math3d.js';
import { AdaptiveResolution } from './render-quality.js';

const vertex = `#version 300 es
in vec3 position;in vec3 normal;in vec2 uv;out vec2 texCoord;uniform mat4 projection;uniform mat4 view;uniform mat4 model;uniform mat3 normalMatrix;uniform mat4 lightViewProjection;out vec3 worldPosition;out vec3 worldNormal;out vec4 shadowPosition;void main(){texCoord=uv;vec4 p=model*vec4(position,1.);worldPosition=p.xyz;worldNormal=normalize(normalMatrix*normal);shadowPosition=lightViewProjection*p;gl_Position=projection*view*p;}`;
const fragment = `#version 300 es
precision highp float;in vec3 worldPosition;in vec3 worldNormal;in vec4 shadowPosition;uniform vec3 baseColor;uniform vec3 eye;uniform float metallic;uniform float roughness;uniform sampler2D shadowMap;uniform bool shadowsEnabled;out vec4 outColor;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}vec3 linearToSrgb(vec3 c){return mix(12.92*c,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),c));}
float visibility(vec3 N,vec3 L){if(!shadowsEnabled)return 1.;vec3 uvz=shadowPosition.xyz/shadowPosition.w*.5+.5;if(any(lessThan(uvz,vec3(0.)))||any(greaterThan(uvz,vec3(1.))))return 1.;float bias=max(.0007*(1.-dot(N,L)),.00015),lit=0.;vec2 texel=1./vec2(textureSize(shadowMap,0));for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)lit+=uvz.z-bias<=texture(shadowMap,uvz.xy+vec2(x,y)*texel).r?1.:0.;return lit/9.;}
in vec2 texCoord;
uniform sampler2D colorMap, mrMap, normalMap, emissiveMap;
uniform vec3 emissive;
uniform int mapMask;

${lighting}
vec3 mappedNormal(vec3 n){
  vec3 dx=dFdx(worldPosition), dy=dFdy(worldPosition);
  vec2 u=dFdx(texCoord), v=dFdy(texCoord);
  float det=u.x*v.y-u.y*v.x;
  vec3 t=(dx*v.y-dy*u.y)*sign(det);
  t-=n*dot(n,t);
  if(dot(t,t)<1e-20)return n;
  t=normalize(t);
  vec3 b=cross(n,t)*sign(dot(cross(n,t),(dy*u.x-dx*v.x)*sign(det)));
  return normalize(mat3(t,b,n)*(texture(normalMap,texCoord).xyz*2.-1.));
}
void main(){
  vec3 albedo=baseColor, emission=emissive, N=normalize(worldNormal);
  float metal=metallic, rough=roughness;
  if((mapMask&1)!=0)albedo*=texture(colorMap,texCoord).rgb;
  if((mapMask&2)!=0){
    vec2 mr=texture(mrMap,texCoord).gb;
    rough*=mr.x;
    metal*=mr.y;
  }
  if((mapMask&4)!=0)N=mappedNormal(N);
  if((mapMask&8)!=0)emission*=texture(emissiveMap,texCoord).rgb;
  vec3 L=normalize(vec3(-5.,9.,5.)), V=normalize(eye-worldPosition);
  vec3 color=shade(N,V,L,albedo,metal,rough,visibility(N,L))+emission;
  outColor=vec4(linearToSrgb(aces(color*1.2)),1.);
}`;
const depthVertex = `#version 300 es\nin vec3 position;uniform mat4 model;uniform mat4 lightViewProjection;void main(){gl_Position=lightViewProjection*model*vec4(position,1.);}`;
const depthFragment = `#version 300 es\nprecision highp float;void main(){}`;
function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}
function link(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(p));
  return p;
}
const lightVP = () =>
  multiplyMat4(
    orthographic(-10, 10, -10, 10, 0.1, 30),
    lookAt([-5, 9, 5], [0, 0, 0]),
  );

export class WebGL2Renderer {
  constructor({ camera, quality = 'balanced', shadows = true } = {}) {
    this.name = 'webgl2';
    this.camera = camera;
    this.qualityName = quality;
    this.quality = new AdaptiveResolution(quality);
    this.shadows = shadows;
    this.buffers = new WeakMap();
    this.bufferList = new Set();
  }
  initialize(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;
    this.program = link(gl, vertex, fragment);
    this.depthProgram = link(gl, depthVertex, depthFragment);
    this.locations = {};
    for (const name of ['position', 'normal', 'uv'])
      this.locations[name] = gl.getAttribLocation(this.program, name);
    for (const name of [
      'mapMask',
      'emissive',
      'projection',
      'view',
      'model',
      'normalMatrix',
      'lightViewProjection',
      'baseColor',
      'eye',
      'metallic',
      'roughness',
      'panorama',
      'hasPanorama',
      'shadowMap',
      'shadowsEnabled',
    ])
      this.locations[name] = gl.getUniformLocation(this.program, name);
    this.textures = new MaterialTextures(gl);
    gl.useProgram(this.program);
    ['colorMap', 'mrMap', 'normalMap', 'emissiveMap'].forEach((name, i) =>
      gl.uniform1i(gl.getUniformLocation(this.program, name), i + 1),
    );
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.depthLocations = {
      position: gl.getAttribLocation(this.depthProgram, 'position'),
      model: gl.getUniformLocation(this.depthProgram, 'model'),
      lightViewProjection: gl.getUniformLocation(
        this.depthProgram,
        'lightViewProjection',
      ),
    };
    gl.enable(gl.DEPTH_TEST);
    if (this.shadows) this.createShadowTarget();
    this.resize();
  }
  createShadowTarget() {
    const gl = this.gl;
    this.shadowSize = this.qualityName === 'ultra' ? 2048 : 1024;
    this.shadowTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.DEPTH_COMPONENT24,
      this.shadowSize,
      this.shadowSize,
      0,
      gl.DEPTH_COMPONENT,
      gl.UNSIGNED_INT,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.shadowFramebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.DEPTH_ATTACHMENT,
      gl.TEXTURE_2D,
      this.shadowTexture,
      0,
    );
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('Shadow depth framebuffer is incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  resize() {
    const r = this.canvas.getBoundingClientRect(),
      d = this.quality.dimensions(
        r.width || 960,
        r.height || 540,
        globalThis.devicePixelRatio || 1,
      );
    if (this.canvas.width !== d.width || this.canvas.height !== d.height) {
      this.canvas.width = d.width;
      this.canvas.height = d.height;
    }
    this.gl.viewport(0, 0, d.width, d.height);
  }
  mesh(mesh) {
    let data = this.buffers.get(mesh);
    if (data) return data;
    const gl = this.gl;
    data = {};
    for (const [key, array] of [
      ['position', mesh.positions],
      ['normal', mesh.normals],
      ['uv', mesh.uvs],
      ['indices', mesh.indices],
    ]) {
      if (!array) continue;
      const target =
        key === 'indices' ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
      data[key] = gl.createBuffer();
      this.bufferList.add(data[key]);
      gl.bindBuffer(target, data[key]);
      gl.bufferData(target, array, gl.STATIC_DRAW);
    }
    data.count = mesh.indices.length;
    data.indexType =
      mesh.indices instanceof Uint32Array
        ? gl.UNSIGNED_INT
        : mesh.indices instanceof Uint8Array
          ? gl.UNSIGNED_BYTE
          : gl.UNSIGNED_SHORT;
    this.buffers.set(mesh, data);
    return data;
  }
  bindGeometry(mesh, program, locations) {
    const gl = this.gl,
      m = this.mesh(mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.position);
    gl.enableVertexAttribArray(locations.position);
    gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, 0, 0);
    if (locations.normal !== undefined) {
      gl.bindBuffer(gl.ARRAY_BUFFER, m.normal);
      gl.enableVertexAttribArray(locations.normal);
      gl.vertexAttribPointer(locations.normal, 3, gl.FLOAT, false, 0, 0);
      if (m.uv) {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.uv);
        gl.enableVertexAttribArray(locations.uv);
        gl.vertexAttribPointer(locations.uv, 2, gl.FLOAT, false, 0, 0);
      } else gl.disableVertexAttribArray(locations.uv);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.indices);
    return m;
  }
  model(entity) {
    return entity.modelMatrix ?? transform(entity.position, entity.scale);
  }
  renderShadow(scene, matrix) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.depthProgram);
    gl.uniformMatrix4fv(this.depthLocations.lightViewProjection, false, matrix);
    for (const e of scene.entities.values())
      if (e.mesh && e.material) {
        const model = this.model(e);
        if (!intersectsFrustum(e.mesh.positions, multiplyMat4(matrix, model)))
          continue;
        const m = this.bindGeometry(
          e.mesh,
          this.depthProgram,
          this.depthLocations,
        );
        gl.uniformMatrix4fv(this.depthLocations.model, false, model);
        gl.drawElements(gl.TRIANGLES, m.count, m.indexType, 0);
      }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }
  setEnvironment(image) {
    const next = image ? uploadPanorama(this.gl, image) : null;
    if (this.environment) this.gl.deleteTexture(this.environment);
    this.environment = next;
  }
  render(scene, _alpha, metrics) {
    if (this.quality.update(metrics.p95)) this.resize();
    const gl = this.gl,
      c = this.camera.pose ?? this.camera,
      light = lightVP();
    if (this.shadows) this.renderShadow(scene, light);
    gl.clearColor(0.035, 0.055, 0.075, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    const projection = perspective(
      c.fov,
      this.canvas.width / this.canvas.height,
    );
    const view = lookAt(c.position, c.target);
    const viewProjection = multiplyMat4(projection, view);
    gl.uniformMatrix4fv(this.locations.projection, false, projection);
    gl.uniformMatrix4fv(this.locations.view, false, view);
    gl.uniformMatrix4fv(this.locations.lightViewProjection, false, light);
    gl.uniform3fv(this.locations.eye, c.position);
    gl.uniform1i(this.locations.shadowsEnabled, this.shadows ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture ?? null);
    gl.uniform1i(this.locations.shadowMap, 0);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.environment ?? null);
    gl.uniform1i(this.locations.panorama, 5);
    gl.uniform1i(this.locations.hasPanorama, this.environment ? 1 : 0);
    for (const e of scene.entities.values()) {
      if (!e.mesh || !e.material) continue;
      const model = this.model(e);
      if (
        !intersectsFrustum(
          e.mesh.positions,
          multiplyMat4(viewProjection, model),
        )
      )
        continue;
      const m = this.bindGeometry(e.mesh, this.program, this.locations);
      gl.uniformMatrix4fv(this.locations.model, false, model);
      gl.uniformMatrix3fv(
        this.locations.normalMatrix,
        false,
        normalMatrix3(model),
      );
      this.textures.bind(e.material, this.locations);
      gl.uniform3fv(
        this.locations.baseColor,
        e.material.baseColorFactor.slice(0, 3),
      );
      gl.uniform1f(this.locations.metallic, e.material.metallicFactor);
      gl.uniform1f(this.locations.roughness, e.material.roughnessFactor);
      gl.drawElements(gl.TRIANGLES, m.count, m.indexType, 0);
    }
  }
  async prepareModel(model) {
    const release = await this.textures.prepare(model);
    return () => {
      release();
      for (const { mesh } of model.entities) {
        const data = this.buffers.get(mesh);
        if (!data) continue;
        for (const key of ['position', 'normal', 'uv', 'indices'])
          if (this.bufferList.delete(data[key]))
            this.gl.deleteBuffer(data[key]);
        this.buffers.delete(mesh);
      }
    };
  }
  dispose() {
    this.observer?.disconnect();
    this.textures?.dispose();
    this.setEnvironment(null);
    this.buffers = new WeakMap();
    const gl = this.gl;
    if (gl) {
      for (const b of this.bufferList) gl.deleteBuffer(b);
      if (this.program) gl.deleteProgram(this.program);
      if (this.depthProgram) gl.deleteProgram(this.depthProgram);
      if (this.shadowTexture) gl.deleteTexture(this.shadowTexture);
      if (this.shadowFramebuffer) gl.deleteFramebuffer(this.shadowFramebuffer);
    }
    this.bufferList = new Set();
    this.gl = null;
    this.canvas = null;
  }
}
