import { contactTrace } from './screen-space.js';
import {lensGL} from './cinematic.js';
import { temporalFragment, jitterProjection } from './temporal.js';
/**
 * HDR offscreen framebuffer + half-res separable Gaussian bloom + screen-space crepuscular
 * sun shafts + ACES filmic tone mapping + subtle vignette + fast FXAA anti-aliasing.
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
uniform vec2 uTexelSize;
uniform float uExposure;
uniform float uBloomStrength;
uniform bool uBloomEnabled;
uniform bool uFxaaEnabled;
uniform vec2 uSunScreenPos;
uniform float uShaftStrength;
uniform vec3 uShaftTint;
out vec4 outColor;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

float lumaOf(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

${lensGL}
uniform vec4 contactLight;
uniform vec3 contactSettings;
${contactTrace(false)}
// Reuse the centre visibility across FXAA taps. Trace once per output
// pixel and attenuate linear scene radiance before bloom and tone mapping.
float contactWeight = 1.;
vec3 tone(vec2 uv,vec3 hdr) {
  hdr *= contactWeight;
  if (uBloomEnabled) hdr += texture(uBloom, uv).rgb * uBloomStrength;
  vec3 mapped = aces(hdr * uExposure);
  vec2 centered = uv - 0.5;
  float vig = 1.0 - dot(centered, centered) * 0.24;
  mapped *= clamp(vig, 0.74, 1.0);
  float luma = lumaOf(mapped);
  mapped = mix(vec3(luma), mapped, 1.06);
  return linearToSrgb(clamp(mapped, 0.0, 1.0));
}

vec3 baseTone(vec2 uv){return tone(uv,texture(uScene,uv).rgb);}
void main() {
  vec3 hdr=texture(uScene,vUv).rgb;
  bool blurred=false;
  if(lens.z>0.)hdr=lensColor(vUv,hdr,blurred);
  if(contactSettings.z>0.) {
    float visibility=contactVisibility(vUv,contactLight,contactSettings.xy);
    contactWeight=mix(1.,visibility,contactSettings.z);
  }
  vec3 rgbM=tone(vUv,hdr);

  if (uFxaaEnabled && !blurred) {
    // Fast FXAA edge-directed smoothing on cheap 2-tap tone-mapped sRGB output.
    vec2 t = uTexelSize;
    vec3 rgbNW = baseTone(vUv + vec2(-t.x, -t.y));
    vec3 rgbNE = baseTone(vUv + vec2( t.x, -t.y));
    vec3 rgbSW = baseTone(vUv + vec2(-t.x,  t.y));
    vec3 rgbSE = baseTone(vUv + vec2( t.x,  t.y));

    float lM = lumaOf(rgbM);
    float lNW = lumaOf(rgbNW);
    float lNE = lumaOf(rgbNE);
    float lSW = lumaOf(rgbSW);
    float lSE = lumaOf(rgbSE);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));

    if (lMax - lMin >= max(0.0312, lMax * 0.125)) {
      vec2 dir;
      dir.x = -((lNW + lNE) - (lSW + lSE));
      dir.y =  ((lNW + lSW) - (lNE + lSE));
      float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
      float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
      dir = clamp(dir * rcpDirMin, vec2(-6.0), vec2(6.0)) * t;

      vec3 rgbA = 0.5 * (baseTone(vUv + dir * (1.0 / 3.0 - 0.5)) + baseTone(vUv + dir * (2.0 / 3.0 - 0.5)));
      vec3 rgbB = rgbA * 0.5 + 0.25 * (baseTone(vUv + dir * -0.5) + baseTone(vUv + dir * 0.5));
      float lB = lumaOf(rgbB);
      rgbM = (lB < lMin || lB > lMax) ? rgbA : rgbB;
    }
  }

  // Evaluate radial crepuscular sun shafts ONCE per pixel (never inside FXAA taps).
  if (uShaftStrength > 0.001) {
    vec2 delta = (uSunScreenPos - vUv) * (1.0 / 8.0) * 0.65;
    vec2 st = vUv;
    float weight = 0.24;
    vec3 accum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      st += delta;
      accum += texture(uBloom, clamp(st, vec2(0.0), vec2(1.0))).rgb * weight;
      weight *= 0.86;
    }
    rgbM = clamp(rgbM + linearToSrgb(clamp(aces(accum * uShaftTint * uShaftStrength * uExposure), 0.0, 1.0)) * 0.55, 0.0, 1.0);
  }

  outColor = vec4(rgbM, 1.0);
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
      contactLight:gl.getUniformLocation(this.compProg,'contactLight'),
      contactSettings:gl.getUniformLocation(this.compProg,'contactSettings'),
      objectIds:gl.getUniformLocation(this.compProg,'objectIds'),
      travel:gl.getUniformLocation(this.compProg,'travel[0]'),
      lens:gl.getUniformLocation(this.compProg,'lens'),
      depth:gl.getUniformLocation(this.compProg,'lensDepth'),
      shutter:gl.getUniformLocation(this.compProg,'shutter'),
      scene: gl.getUniformLocation(this.compProg, 'uScene'),
      bloom: gl.getUniformLocation(this.compProg, 'uBloom'),
      texelSize: gl.getUniformLocation(this.compProg, 'uTexelSize'),
      exposure: gl.getUniformLocation(this.compProg, 'uExposure'),
      bloomStrength: gl.getUniformLocation(this.compProg, 'uBloomStrength'),
      bloomEnabled: gl.getUniformLocation(this.compProg, 'uBloomEnabled'),
      fxaaEnabled: gl.getUniformLocation(this.compProg, 'uFxaaEnabled'),
      sunScreenPos: gl.getUniformLocation(this.compProg, 'uSunScreenPos'),
      shaftStrength: gl.getUniformLocation(this.compProg, 'uShaftStrength'),
      shaftTint: gl.getUniformLocation(this.compProg, 'uShaftTint'),
    };
    this.targets = null;
  }

  allocate(width, height, temporal = false, scale = 1) {
    const failed = this.failedTemporalSize;
    const requested = temporal && this.hdrSupported && this.floatLinear &&
      !(failed && failed[0] === width && failed[1] === height);
    const ratio = requested ? Math.max(.5,Math.min(1,scale)) : 1;
    const w = Math.max(2, Math.round(width*ratio));
    const h = Math.max(2, Math.round(height*ratio));
    if (this.targets && this.width === w && this.height === h && this.requested === requested && this.outputWidth === width && this.outputHeight === height) return;
    if (!temporal || failed?.[0] !== width || failed?.[1] !== height) this.failedTemporalSize = null;
    this.outputWidth=width;
    this.outputHeight=height;
    this.requested = requested;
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
        depth = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, depth);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, tw, th);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
      }
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex, fbo, depth, sampled: withDepth, width: tw, height: th, complete };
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
    gl.bindTexture(gl.TEXTURE_2D,null);
    this.isHdr = useFloat;
    this.targets = { scene, bloomA, bloomB };
    if (requested && useFloat) {
      const pair = [makeTarget(width,height,false,true), makeTarget(width,height,false,true)];
      const motion = makeTarget(w,h,false,true);
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,scene.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,motion.tex,0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      if (complete && motion.complete && pair.every(t => t.complete)) {
        this.motion = motion;
        this.history = pair;
        if (!this.temporalProgram) {
          this.temporalProgram = link(gl, quadVert, temporalFragment);
          this.temporalLoc = {};
          for (const key of ['currentColor','currentDepth','history','motionMap','valid','inverseVP','previousVP'])
            this.temporalLoc[key] = gl.getUniformLocation(this.temporalProgram, key);
        }
      } else {
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,null,0);
        [...pair,motion].forEach(t=>this.deleteTarget(t));
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }
    if (requested && !this.history) {
      // Retry at native resolution once, including on later frames at this size.
      this.failedTemporalSize = [width, height];
      this.allocate(width, height, temporal, scale);
    }
  }

  invalidateHistory() {
    this.previousVP = null;
    this.models = new WeakMap();
    this.frameIndex = 0;
  }

  jitter(projection) {
    if (this.history) jitterProjection(projection, this.frameIndex, this.width, this.height);
  }

  resolveTemporal(scene, vp, inverse) {
    const gl = this.gl, loc = this.temporalLoc;
    const index = this.frameIndex % 2;
    const output = this.history[index];
    gl.bindFramebuffer(gl.FRAMEBUFFER, output.fbo);
    gl.viewport(0,0,output.width,output.height);
    gl.useProgram(this.temporalProgram);
    const inputs = [scene.tex, scene.depth, this.history[1-index].tex,this.motion.tex];
    ['currentColor','currentDepth','history','motionMap'].forEach((key,i) => {
      gl.activeTexture(gl.TEXTURE0+i);
      gl.bindTexture(gl.TEXTURE_2D, inputs[i]);
      gl.uniform1i(loc[key], i);
    });
    gl.uniform1i(loc.valid, this.previousVP ? 1 : 0);
    gl.uniformMatrix4fv(loc.previousVP, false, this.previousVP ?? vp);
    gl.uniformMatrix4fv(loc.inverseVP, false, inverse);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D,null); // Unit 3 is also the material normal sampler.
    this.previousVP = vp;
    this.frameIndex++;
    return output.tex;
  }

  deleteTarget(t) {
    if (!t) return;
    const gl = this.gl;
    if (t.tex) gl.deleteTexture(t.tex);
    if (t.sampled && t.depth) gl.deleteTexture(t.depth);
    else if (t.depth) gl.deleteRenderbuffer(t.depth);
    if (t.fbo) gl.deleteFramebuffer(t.fbo);
  }

  releaseTargets() {
    this.invalidateHistory();
    this.history?.forEach(t => this.deleteTarget(t));
    this.history = null;
    if(this.motion) this.deleteTarget(this.motion);
    this.motion = null;
    if (!this.targets) return;
    this.deleteTarget(this.targets.scene);
    this.deleteTarget(this.targets.bloomA);
    this.deleteTarget(this.targets.bloomB);
    this.targets = null;
  }

  // Reflections finish before bloom begins. Reuse its half-size color buffer
  // and keep only a depth attachment for the lifetime of this resolution.
  bindReflection() {
    const gl = this.gl, target = this.targets.bloomB;
    if (!target.complete || target.noDepth) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    if (!target.depth) {
      const depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      if (depth) {
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, target.width, target.height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      if (!depth || gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
        gl.deleteRenderbuffer(depth);
        target.noDepth = true;
        return false;
      }
      target.depth = depth;
    }
    gl.viewport(0, 0, target.width, target.height);
    return true;
  }

  bindScene() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets.scene.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }

  compose({
    vp, inverse, lens=null, contactLight, contactStrength=0, far,
    exposure = 1.0,
    bloomEnabled = true,
    bloomThreshold = 1.05,
    bloomStrength = 0.24,
    fxaaEnabled = true,
    sunScreenPos = [0.5, 0.7],
    shaftStrength = 0.0,
    shaftTint = [1.0, 0.85, 0.65],
  } = {}) {
    const gl = this.gl;
    const { scene, bloomA, bloomB } = this.targets;
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vao);

    const source = this.history ? this.resolveTemporal(scene, vp, inverse) : scene.tex;
    if ((bloomEnabled || shaftStrength > 0.001) && bloomA.complete && bloomB.complete) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
      gl.viewport(0, 0, bloomA.width, bloomA.height);
      gl.useProgram(this.brightProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.uniform1i(this.brightLocs.source, 0);
      gl.uniform1f(this.brightLocs.threshold, bloomThreshold);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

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

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.outputWidth, this.outputHeight);
    gl.useProgram(this.compProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.uniform1i(this.compLocs.scene, 0);
    if(contactStrength>0){
      const [x,y,z]=contactLight;
      gl.uniform4f(this.compLocs.contactLight,
        vp[0]*x+vp[4]*y+vp[8]*z, vp[1]*x+vp[5]*y+vp[9]*z,
        vp[2]*x+vp[6]*y+vp[10]*z, vp[3]*x+vp[7]*y+vp[11]*z);
    }
    gl.uniform3f(this.compLocs.contactSettings,.25,far??1200,contactStrength);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,scene.depth);
    gl.uniform1i(this.compLocs.depth,2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D,scene.tex);
    gl.uniform1i(this.compLocs.objectIds,3);
    if(lens){
      gl.uniform4fv(this.compLocs.lens,lens.subarray(0,4));
      gl.uniformMatrix4fv(this.compLocs.shutter,false,lens.subarray(4,20));
      if(lens.length>20)gl.uniform4fv(this.compLocs.travel,lens.subarray(20));
    }else gl.uniform4f(this.compLocs.lens,0,0,0,0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
    gl.uniform1i(this.compLocs.bloom, 1);
    gl.uniform2f(this.compLocs.texelSize, 1 / this.width, 1 / this.height);
    gl.uniform1f(this.compLocs.exposure, exposure);
    gl.uniform1f(this.compLocs.bloomStrength, bloomStrength);
    gl.uniform1i(this.compLocs.bloomEnabled, bloomEnabled ? 1 : 0);
    gl.uniform1i(this.compLocs.fxaaEnabled, fxaaEnabled ? 1 : 0);
    gl.uniform2fv(this.compLocs.sunScreenPos, sunScreenPos);
    gl.uniform1f(this.compLocs.shaftStrength, shaftStrength);
    gl.uniform3fv(this.compLocs.shaftTint, shaftTint);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D,null);
    // The next opaque pass writes this depth attachment. Unit 2 is also
    // a material sampler and must never retain the depth texture.
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
  }

  dispose() {
    this.releaseTargets();
    const gl = this.gl;
    if (this.temporalProgram) gl.deleteProgram(this.temporalProgram);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.brightProg) gl.deleteProgram(this.brightProg);
    if (this.blurProg) gl.deleteProgram(this.blurProg);
    if (this.compProg) gl.deleteProgram(this.compProg);
  }
}
