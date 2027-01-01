/**
 * HDR offscreen framebuffer + half-res separable Gaussian bloom + ACES filmic composite pass.
 * Automatically falls back to RGBA8 when EXT_color_buffer_float is unavailable.
 */

const quadVert = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const brightFrag = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec3 c = texture(uSource, vUv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp((luma - uThreshold) / max(uThreshold * 0.75, 0.001), 0.0, 1.0);
  vec3 bloom = c * (soft * soft * step(uThreshold * 0.5, luma));
  outColor = vec4(min(bloom, vec3(12.0)), 1.0);
}`;

const blurFrag = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uDirection;
out vec4 outColor;
void main() {
  vec3 sum = texture(uSource, vUv).rgb * 0.227027;
  sum += texture(uSource, vUv + uDirection * 1.384615).rgb * 0.316216;
  sum += texture(uSource, vUv - uDirection * 1.384615).rgb * 0.316216;
  sum += texture(uSource, vUv + uDirection * 3.230769).rgb * 0.070270;
  sum += texture(uSource, vUv - uDirection * 3.230769).rgb * 0.070270;
  outColor = vec4(sum, 1.0);
}`;

const compositeFrag = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uExposure;
uniform float uBloomStrength;
uniform bool uBloomEnabled;
out vec4 outColor;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec3 hdr = texture(uScene, vUv).rgb;
  if (uBloomEnabled) {
    hdr += texture(uBloom, vUv).rgb * uBloomStrength;
  }
  vec3 mapped = aces(hdr * uExposure);
  // Subtle optical vignette for cinematic framing without crushing corners.
  vec2 centered = vUv - 0.5;
  float vig = 1.0 - dot(centered, centered) * 0.26;
  mapped *= clamp(vig, 0.72, 1.0);
  // Mild perceptual contrast & saturation balance.
  float luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
  mapped = mix(vec3(luma), mapped, 1.06);
  outColor = vec4(linearToSrgb(clamp(mapped, 0.0, 1.0)), 1.0);
}`;

function compile(gl, type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(s));
  return s;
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

export class PostProcessor {
  constructor(gl) {
    this.gl = gl;
    this.hdrSupported = !!gl.getExtension('EXT_color_buffer_float');
    this.floatLinear = !!gl.getExtension('OES_texture_float_linear');
    this.width = 0;
    this.height = 0;
    this.isHdr = false;
    this.vao = gl.createVertexArray();
    this.brightProg = link(gl, quadVert, brightFrag);
    this.blurProg = link(gl, quadVert, blurFrag);
    this.compProg = link(gl, quadVert, compositeFrag);
    this.brightLocs = {
      source: gl.getUniformLocation(this.brightProg, 'uSource'),
      threshold: gl.getUniformLocation(this.brightProg, 'uThreshold'),
    };
    this.blurLocs = {
      source: gl.getUniformLocation(this.blurProg, 'uSource'),
      direction: gl.getUniformLocation(this.blurProg, 'uDirection'),
    };
    this.compLocs = {
      scene: gl.getUniformLocation(this.compProg, 'uScene'),
      bloom: gl.getUniformLocation(this.compProg, 'uBloom'),
      exposure: gl.getUniformLocation(this.compProg, 'uExposure'),
      bloomStrength: gl.getUniformLocation(this.compProg, 'uBloomStrength'),
      bloomEnabled: gl.getUniformLocation(this.compProg, 'uBloomEnabled'),
    };
    this.targets = null;
  }

  allocate(width, height) {
    const w = Math.max(2, width);
    const h = Math.max(2, height);
    if (this.targets && this.width === w && this.height === h) return;
    this.releaseTargets();
    const gl = this.gl;
    this.width = w;
    this.height = h;
    const bw = Math.max(1, w >> 1);
    const bh = Math.max(1, h >> 1);

    const makeTarget = (tw, th, withDepth, useFloat) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (useFloat) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, tw, th, 0, gl.RGBA, gl.HALF_FLOAT, null);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      const filter = !useFloat || this.floatLinear ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

      let depth = null;
      if (withDepth) {
        depth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, tw, th);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      }
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex, fbo, depth, width: tw, height: th, complete };
    };

    let useFloat = this.hdrSupported;
    let scene = makeTarget(w, h, true, useFloat);
    if (!scene.complete && useFloat) {
      this.deleteTarget(scene);
      useFloat = false;
      scene = makeTarget(w, h, true, false);
    }
    if (!scene.complete) {
      this.deleteTarget(scene);
      throw new Error('Post-process scene framebuffer incomplete');
    }
    const bloomA = makeTarget(bw, bh, false, useFloat);
    const bloomB = makeTarget(bw, bh, false, useFloat);
    this.isHdr = useFloat;
    this.targets = { scene, bloomA, bloomB };
  }

  deleteTarget(t) {
    if (!t) return;
    const gl = this.gl;
    if (t.tex) gl.deleteTexture(t.tex);
    if (t.depth) gl.deleteRenderbuffer(t.depth);
    if (t.fbo) gl.deleteFramebuffer(t.fbo);
  }

  releaseTargets() {
    if (!this.targets) return;
    this.deleteTarget(this.targets.scene);
    this.deleteTarget(this.targets.bloomA);
    this.deleteTarget(this.targets.bloomB);
    this.targets = null;
  }

  bindScene() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets.scene.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }

  compose({ exposure = 1.0, bloomEnabled = true, bloomThreshold = 1.05, bloomStrength = 0.24 } = {}) {
    const gl = this.gl;
    const { scene, bloomA, bloomB } = this.targets;
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vao);

    if (bloomEnabled && bloomA.complete && bloomB.complete) {
      // Bright pass into bloomA
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
      gl.viewport(0, 0, bloomA.width, bloomA.height);
      gl.useProgram(this.brightProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      gl.uniform1i(this.brightLocs.source, 0);
      gl.uniform1f(this.brightLocs.threshold, bloomThreshold);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Two separable ping-pong blur iterations for soft cinematic halo
      gl.useProgram(this.blurProg);
      gl.uniform1i(this.blurLocs.source, 0);
      for (let pass = 0; pass < 2; pass++) {
        const radius = pass === 0 ? 1.0 : 2.1;
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB.fbo);
        gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
        gl.uniform2f(this.blurLocs.direction, radius / bloomA.width, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
        gl.bindTexture(gl.TEXTURE_2D, bloomB.tex);
        gl.uniform2f(this.blurLocs.direction, 0, radius / bloomA.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }

    // Composite to default framebuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.compProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    gl.uniform1i(this.compLocs.scene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
    gl.uniform1i(this.compLocs.bloom, 1);
    gl.uniform1f(this.compLocs.exposure, exposure);
    gl.uniform1f(this.compLocs.bloomStrength, bloomStrength);
    gl.uniform1i(this.compLocs.bloomEnabled, bloomEnabled ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
  }

  dispose() {
    this.releaseTargets();
    const gl = this.gl;
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.brightProg) gl.deleteProgram(this.brightProg);
    if (this.blurProg) gl.deleteProgram(this.blurProg);
    if (this.compProg) gl.deleteProgram(this.compProg);
  }
}
