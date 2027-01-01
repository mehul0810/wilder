import { intersectsFrustum } from './frustum.js';
import { lighting } from './lighting.js';
import { uploadPanorama } from './environment.js';
import { MaterialTextures } from './gl-textures.js';
import { PostProcessor } from './postprocess.js';
import { computeSunState, skyShaderChunk } from './sky.js';
import {
  lookAt,
  multiplyMat4,
  normalMatrix3,
  orthographic,
  perspective,
  transform,
} from './math3d.js';
import { AdaptiveResolution } from './render-quality.js';

const skyVertex = `#version 300 es
out vec2 vNdc;
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vNdc = p;
  gl_Position = vec4(p, 0.99999, 1.0);
}`;

const skyFragment = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform vec3 uEye;
${skyShaderChunk}
out vec4 outColor;
void main() {
  vec4 farPoint = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(farPoint.xyz / max(farPoint.w, 1e-5) - uEye);
  outColor = vec4(sampleAtmosphere(dir, true), 1.0);
}`;

const vertex = `#version 300 es
in vec3 position;
in vec3 normal;
in vec2 uv;
in vec3 color;
in vec4 instPosScale;
in vec4 instRotTint;

uniform mat4 projection;
uniform mat4 view;
uniform mat4 model;
uniform mat3 normalMatrix;
uniform mat4 lightVP0;
uniform mat4 lightVP1;
uniform bool uInstanced;
uniform bool uHasColor;
uniform float uTime;
uniform float uWindSpeed;
uniform float uWindAmp;
uniform float uPropDistance;
uniform vec3 eye;

out vec2 texCoord;
out vec3 worldPosition;
out vec3 worldNormal;
out vec3 vColor;
out vec4 shadowPos0;
out vec4 shadowPos1;
out float vFade;

void main() {
  texCoord = uv;
  vColor = uHasColor ? color : vec3(1.0);
  vec4 worldP;
  vec3 nLocal = normal;

  if (uInstanced) {
    float s = instPosScale.w;
    float rot = instRotTint.x;
    float ca = cos(rot);
    float sa = sin(rot);
    vec3 local = position * s;

    // Height-weighted organic wind sway keeps roots anchored while canopies/grass flutter.
    if (uWindAmp > 0.001) {
      float phase = instPosScale.x * 0.13 + instPosScale.z * 0.17;
      float bend = max(position.y, 0.0);
      float sway = sin(uTime * (1.35 + uWindSpeed * 0.5) + phase + position.y * 0.55)
        + 0.45 * sin(uTime * (2.6 + uWindSpeed * 0.9) + phase * 1.9 + position.x * 1.4);
      local.x += sway * uWindAmp * uWindSpeed * bend * 0.16 * s;
      local.z += sway * uWindAmp * uWindSpeed * bend * 0.09 * s;
    }

    vec3 rotated = vec3(local.x * ca - local.z * sa, local.y, local.x * sa + local.z * ca);
    nLocal = vec3(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca);
    worldP = vec4(rotated + instPosScale.xyz, 1.0);
    vColor *= instRotTint.yzw;
    float dist = length(worldP.xyz - eye);
    vFade = 1.0 - smoothstep(uPropDistance * 0.72, uPropDistance, dist);
  } else {
    worldP = model * vec4(position, 1.0);
    nLocal = normalMatrix * normal;
    vFade = 1.0;
  }

  worldPosition = worldP.xyz;
  worldNormal = normalize(nLocal);
  shadowPos0 = lightVP0 * worldP;
  shadowPos1 = lightVP1 * worldP;
  gl_Position = projection * view * worldP;
}`;

const fragment = `#version 300 es
precision highp float;

in vec2 texCoord;
in vec3 worldPosition;
in vec3 worldNormal;
in vec3 vColor;
in vec4 shadowPos0;
in vec4 shadowPos1;
in float vFade;

uniform vec3 baseColor;
uniform vec3 eye;
uniform float metallic;
uniform float roughness;
uniform sampler2D shadowMap0;
uniform sampler2D shadowMap1;
uniform bool shadowsEnabled;
uniform sampler2D colorMap, mrMap, normalMap, emissiveMap;
uniform vec3 emissive;
uniform int mapMask;
uniform int uSurfaceMode; // 0 = standard PBR, 1 = procedural open-world terrain, 2 = animated water
uniform float uWaterLevel;
uniform float uFoliageWrap;
uniform bool uApplyFog;
uniform bool uUseDither;

out vec4 outColor;

${lighting}

float sampleShadowCascade(sampler2D map, vec4 shadowPos, vec3 N, vec3 L, float baseBias) {
  vec3 uvz = shadowPos.xyz / shadowPos.w * 0.5 + 0.5;
  if (any(lessThan(uvz, vec3(0.002))) || any(greaterThan(uvz, vec3(0.998)))) return -1.0;
  float ndl = max(dot(N, L), 0.0);
  float bias = max(baseBias * (1.0 - ndl), baseBias * 0.28);
  vec2 texel = 1.0 / vec2(textureSize(map, 0));
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      lit += (uvz.z - bias <= texture(map, uvz.xy + vec2(x, y) * texel).r) ? 1.0 : 0.0;
    }
  }
  return lit / 9.0;
}

float visibility(vec3 N, vec3 L) {
  if (!shadowsEnabled) return 1.0;
  float s0 = sampleShadowCascade(shadowMap0, shadowPos0, N, L, 0.0012);
  if (s0 >= 0.0) {
    // Smooth blend into outer cascade near the border of cascade 0.
    vec3 uv0 = shadowPos0.xyz / shadowPos0.w * 0.5 + 0.5;
    float edge = max(abs(uv0.x - 0.5), abs(uv0.y - 0.5)) * 2.0;
    if (edge > 0.82) {
      float s1 = sampleShadowCascade(shadowMap1, shadowPos1, N, L, 0.0024);
      if (s1 >= 0.0) return mix(s0, s1, smoothstep(0.82, 0.99, edge));
    }
    return s0;
  }
  float s1 = sampleShadowCascade(shadowMap1, shadowPos1, N, L, 0.0024);
  return s1 >= 0.0 ? s1 : 1.0;
}

// Compute screen-space derivatives in uniform control flow to satisfy GLSL ES 3.00.
vec3 mappedNormal(vec3 n, vec3 dx, vec3 dy, vec2 du, vec2 dv) {
  float det = du.x * dv.y - du.y * dv.x;
  vec3 t = (dx * dv.y - dy * du.y) * sign(det);
  t -= n * dot(n, t);
  if (dot(t, t) < 1e-20) return n;
  t = normalize(t);
  vec3 b = cross(n, t) * sign(dot(cross(n, t), (dy * du.x - dx * dv.x) * sign(det)));
  return normalize(mat3(t, b, n) * (texture(normalMap, texCoord).xyz * 2.0 - 1.0));
}

float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int idx = x + y * 4;
  float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

float terrainFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * skyNoise(p);
    p = rot * p * 2.07 + vec2(11.3, 27.9);
    a *= 0.5;
  }
  return v;
}

void main() {
  if (uUseDither && vFade < bayer4(gl_FragCoord.xy)) discard;

  vec3 dx = dFdx(worldPosition);
  vec3 dy = dFdy(worldPosition);
  vec2 du = dFdx(texCoord);
  vec2 dv = dFdy(texCoord);

  vec3 V = normalize(eye - worldPosition);
  vec3 L = normalize(uLightDir);
  vec3 N = normalize(worldNormal);
  float dist = length(eye - worldPosition);

  if (uSurfaceMode == 2) {
    // Animated open-world water with multi-octave wave normals, Fresnel sky reflection,
    // Beer-Lambert depth absorption tint, sun glitter path, and subtle shoreline foam.
    vec2 wp = worldPosition.xz;
    float t = uTime;
    float n1 = skyFbm(wp * 0.14 + vec2(t * 0.16, t * 0.08));
    float n2 = skyFbm(wp * 0.34 + vec2(-t * 0.12, t * 0.21));
    float n3 = skyNoise(wp * 1.15 + vec2(t * 0.42, -t * 0.31));
    float hC = n1 * 0.55 + n2 * 0.32 + n3 * 0.13;
    float hX = skyFbm((wp + vec2(0.28, 0.0)) * 0.14 + vec2(t * 0.16, t * 0.08)) * 0.55
             + skyFbm((wp + vec2(0.28, 0.0)) * 0.34 + vec2(-t * 0.12, t * 0.21)) * 0.32
             + skyNoise((wp + vec2(0.28, 0.0)) * 1.15 + vec2(t * 0.42, -t * 0.31)) * 0.13;
    float hZ = skyFbm((wp + vec2(0.0, 0.28)) * 0.14 + vec2(t * 0.16, t * 0.08)) * 0.55
             + skyFbm((wp + vec2(0.0, 0.28)) * 0.34 + vec2(-t * 0.12, t * 0.21)) * 0.32
             + skyNoise((wp + vec2(0.0, 0.28)) * 1.15 + vec2(t * 0.42, -t * 0.31)) * 0.13;
    float waveAmp = mix(0.65, 0.12, smoothstep(45.0, 260.0, dist));
    vec3 wN = normalize(vec3((hC - hX) * waveAmp * 4.2, 1.0, (hC - hZ) * waveAmp * 4.2));

    vec3 R = reflect(-V, wN);
    R.y = max(R.y, 0.02);
    float fresnel = 0.025 + 0.975 * pow(1.0 - max(dot(wN, V), 0.0), 5.0);
    vec3 refl = sampleAtmosphere(R, true);
    vec3 deepCol = vec3(0.015, 0.055, 0.095) * (0.28 + 0.72 * uDayFactor);
    vec3 shallowCol = vec3(0.06, 0.22, 0.24) * (0.3 + 0.7 * uDayFactor);
    float swirl = smoothstep(0.32, 0.74, n1);
    vec3 waterBody = mix(deepCol, shallowCol, swirl * 0.55);

    // Crisp sun specular sparkle path across wave crests
    vec3 H = normalize(V + L);
    float spec = pow(max(dot(wN, H), 0.0), 280.0) * 6.5;
    float broad = pow(max(dot(wN, H), 0.0), 32.0) * 0.22;
    float sh = visibility(wN, L);
    vec3 color = mix(waterBody, refl, clamp(fresnel * 1.08, 0.06, 0.96))
      + uLightColor * (spec + broad) * sh;

    color = applyAerialFog(color, worldPosition, eye);
    float edgeFade = smoothstep(420.0, 950.0, dist);
    color = mix(color, mix(uSkyHorizon, uSkyZenith, 0.08), edgeFade);
    outColor = vec4(color, 0.95);
    return;
  }

  vec3 albedo = baseColor * vColor;
  vec3 emission = emissive;
  float metal = metallic;
  float rough = roughness;
  float ao = 1.0;

  if (uSurfaceMode == 1) {
    // Multi-biome procedural PBR terrain with slope strata, micro-normals & distance anti-aliasing.
    float h = worldPosition.y - uWaterLevel;
    float slope = 1.0 - clamp(N.y, 0.0, 1.0);
    float macro = terrainFbm(worldPosition.xz * 0.022);
    float detail = terrainFbm(worldPosition.xz * 0.19);
    float fine = skyNoise(worldPosition.xz * 1.65);
    float strata = 0.5 + 0.5 * sin(worldPosition.y * 1.55 + macro * 6.0);

    // Perturb terrain normal at mid/close range; attenuate with distance to keep vistas crisp.
    float detailFade = 1.0 - smoothstep(45.0, 240.0, dist);
    if (detailFade > 0.02) {
      float nx = skyNoise((worldPosition.xz + vec2(0.35, 0.0)) * 0.92) - skyNoise((worldPosition.xz - vec2(0.35, 0.0)) * 0.92);
      float nz = skyNoise((worldPosition.xz + vec2(0.0, 0.35)) * 0.92) - skyNoise((worldPosition.xz - vec2(0.0, 0.35)) * 0.92);
      float amp = mix(0.32, 0.72, smoothstep(0.16, 0.45, slope)) * detailFade;
      N = normalize(N + vec3(-nx, 0.0, -nz) * amp);
    }

    vec3 wetSand = vec3(0.14, 0.11, 0.08);
    vec3 drySand = vec3(0.33, 0.28, 0.19);
    vec3 meadow = mix(vec3(0.09, 0.19, 0.045), vec3(0.19, 0.27, 0.075), macro);
    vec3 forest = vec3(0.055, 0.125, 0.04);
    vec3 heather = vec3(0.19, 0.17, 0.09);
    vec3 granite = mix(vec3(0.12, 0.13, 0.145), vec3(0.28, 0.26, 0.24), strata * 0.65 + detail * 0.35);
    vec3 snowCol = vec3(0.84, 0.88, 0.94);

    // Blend by elevation
    vec3 col = mix(wetSand, drySand, smoothstep(-0.8, 1.35, h));
    float grassMask = smoothstep(0.95, 3.2, h);
    vec3 grassCol = mix(meadow, forest, smoothstep(0.45, 0.72, macro));
    col = mix(col, grassCol, grassMask);

    float alpineMask = smoothstep(15.0, 26.0, h + (macro - 0.5) * 6.0);
    col = mix(col, mix(heather, granite, 0.46), alpineMask);

    // Exposed rock on steep slopes
    float rockMask = smoothstep(0.14, 0.32, slope + (detail - 0.5) * 0.08);
    col = mix(col, granite, rockMask);

    // Snow accumulation on high elevation flat/moderate faces
    float snowHeight = smoothstep(24.0, 34.0, h + (macro - 0.5) * 7.5);
    float snowSlope = 1.0 - smoothstep(0.32, 0.56, slope);
    float snowMask = snowHeight * snowSlope;
    col = mix(col, snowCol, snowMask);

    // Micro variation & cavity AO
    col *= mix(0.76, 1.16, detail * 0.65 + fine * 0.35);
    ao = mix(0.62, 1.0, smoothstep(0.1, 0.78, detail) * (1.0 - rockMask * 0.28));
    albedo = col;

    // Physically plausible roughness across wet shoreline, grass, rock, and sparkling snow
    float wetRough = mix(0.18, 0.84, smoothstep(-0.1, 1.3, h));
    rough = mix(wetRough, 0.89, grassMask);
    rough = mix(rough, 0.8, rockMask);
    rough = mix(rough, 0.36 + fine * 0.18, snowMask);
    metal = 0.0;
  } else {
    if ((mapMask & 1) != 0) albedo *= texture(colorMap, texCoord).rgb;
    if ((mapMask & 2) != 0) {
      vec2 mr = texture(mrMap, texCoord).gb;
      rough *= mr.x;
      metal *= mr.y;
    }
    if ((mapMask & 4) != 0) N = mappedNormal(N, dx, dy, du, dv);
    if ((mapMask & 8) != 0) emission *= texture(emissiveMap, texCoord).rgb;
    if (uFoliageWrap > 0.01) {
      float dapple = terrainFbm(worldPosition.xz * 1.15 + worldPosition.y * 0.75);
      albedo *= mix(0.68, 1.24, dapple);
      ao = mix(0.62, 1.0, dapple);
    }
  }

  float sh = visibility(N, L);
  vec3 color = shadeEx(N, V, L, uLightColor, albedo, metal, rough, sh, ao, uFoliageWrap) + emission;
  if (uApplyFog) {
    color = applyAerialFog(color, worldPosition, eye);
  }
  outColor = vec4(color, 1.0);
}`;

const depthVertex = `#version 300 es
in vec3 position;
in vec4 instPosScale;
in vec4 instRotTint;
uniform mat4 model;
uniform mat4 lightViewProjection;
uniform bool uInstanced;
void main() {
  vec4 wp;
  if (uInstanced) {
    float s = instPosScale.w;
    float rot = instRotTint.x;
    float ca = cos(rot);
    float sa = sin(rot);
    vec3 local = position * s;
    vec3 rotated = vec3(local.x * ca - local.z * sa, local.y, local.x * sa + local.z * ca);
    wp = vec4(rotated + instPosScale.xyz, 1.0);
  } else {
    wp = model * vec4(position, 1.0);
  }
  gl_Position = lightViewProjection * wp;
}`;

const depthFragment = `#version 300 es
precision highp float;
void main() {}`;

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

function invertMat4(m) {
  const inv = new Float32Array(16);
  inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
  inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
  inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
  inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
  inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
  inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
  inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
  inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
  inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
  inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
  inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
  inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
  inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
  inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
  inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
  inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
  const det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
  if (Math.abs(det) < 1e-12) return new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const s = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] *= s;
  return inv;
}

/**
 * Compute a texel-snapped directional shadow view-projection matrix centered around `focus`
 * to eliminate shadow swimming during camera movement.
 */
function buildSnappedLightVP(focus, lightDir, halfExtent, shadowSize, depthHalf = 190) {
  const lightPos = [
    focus[0] + lightDir[0] * depthHalf * 0.5,
    focus[1] + lightDir[1] * depthHalf * 0.5,
    focus[2] + lightDir[2] * depthHalf * 0.5,
  ];
  const up = Math.abs(lightDir[1]) > 0.96 ? [0, 0, 1] : [0, 1, 0];
  const view = lookAt(lightPos, focus, up);
  const worldPerTexel = (halfExtent * 2) / Math.max(1, shadowSize);
  // Snap translation in light space to texel grid increments.
  const sx = Math.round(view[12] / worldPerTexel) * worldPerTexel;
  const sy = Math.round(view[13] / worldPerTexel) * worldPerTexel;
  view[12] = sx;
  view[13] = sy;
  const proj = orthographic(-halfExtent, halfExtent, -halfExtent, halfExtent, -depthHalf, depthHalf);
  return multiplyMat4(proj, view);
}

export class WebGL2Renderer {
  constructor({
    camera,
    quality = 'balanced',
    shadows = true,
    detailController = null,
    atmosphere = null,
    fogEnabled = false,
    bloom = true,
    far = 1200,
  } = {}) {
    this.name = 'webgl2';
    this.camera = camera;
    this.qualityName = quality;
    this.detailController = detailController;
    this.quality = detailController ? detailController.resolution : new AdaptiveResolution(quality);
    this.shadows = shadows;
    this.fogEnabled = fogEnabled;
    this.bloomEnabled = bloom;
    this.far = far;
    this.atmosphere = atmosphere ?? {
      hour: 15.2,
      cloudCover: 0.42,
      fogDensity: 0.0022,
      windSpeed: 1.0,
      waterLevel: 0.0,
      exposure: 1.05,
    };
    this.buffers = new WeakMap();
    this.instanceBuffers = new WeakMap();
    this.bufferList = new Set();
    this.renderStats = {
      drawCalls: 0,
      triangles: 0,
      instances: 0,
      culled: 0,
      shadowSize: 0,
      hdr: false,
      gpu: 'unknown',
      software: false,
    };
    this.elapsed = 0;
  }

  initialize(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;

    // Detect adapter string for honest hardware context reporting (per AGENTS.md).
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuStr = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.renderStats.gpu = String(gpuStr || 'unknown');
    this.renderStats.software = /swiftshader|llvmpipe|software|warp/i.test(this.renderStats.gpu);

    this.program = link(gl, vertex, fragment);
    this.depthProgram = link(gl, depthVertex, depthFragment);
    this.skyProgram = link(gl, skyVertex, skyFragment);
    this.skyVao = gl.createVertexArray();
    this.post = new PostProcessor(gl);

    this.locations = {};
    for (const name of ['position', 'normal', 'uv', 'color', 'instPosScale', 'instRotTint']) {
      this.locations[name] = gl.getAttribLocation(this.program, name);
    }
    for (const name of [
      'mapMask', 'emissive', 'projection', 'view', 'model', 'normalMatrix',
      'lightVP0', 'lightVP1', 'baseColor', 'eye', 'metallic', 'roughness',
      'panorama', 'hasPanorama', 'shadowMap0', 'shadowMap1', 'shadowsEnabled',
      'uInstanced', 'uHasColor', 'uTime', 'uWindSpeed', 'uWindAmp', 'uPropDistance',
      'uSurfaceMode', 'uWaterLevel', 'uFoliageWrap', 'uApplyFog', 'uUseDither',
      'uSunDir', 'uLightDir', 'uLightColor', 'uSkyZenith', 'uSkyHorizon',
      'uGroundBounce', 'uDayFactor', 'uHorizonGlow', 'uNightFactor',
      'uCloudCover', 'uFogDensity',
    ]) {
      this.locations[name] = gl.getUniformLocation(this.program, name);
    }

    this.skyLocations = {};
    for (const name of [
      'uInvViewProj', 'uEye', 'uSunDir', 'uLightDir', 'uLightColor',
      'uSkyZenith', 'uSkyHorizon', 'uGroundBounce', 'uDayFactor',
      'uHorizonGlow', 'uNightFactor', 'uTime', 'uCloudCover', 'uFogDensity',
    ]) {
      this.skyLocations[name] = gl.getUniformLocation(this.skyProgram, name);
    }

    this.depthLocations = {
      position: gl.getAttribLocation(this.depthProgram, 'position'),
      instPosScale: gl.getAttribLocation(this.depthProgram, 'instPosScale'),
      instRotTint: gl.getAttribLocation(this.depthProgram, 'instRotTint'),
      model: gl.getUniformLocation(this.depthProgram, 'model'),
      lightViewProjection: gl.getUniformLocation(this.depthProgram, 'lightViewProjection'),
      uInstanced: gl.getUniformLocation(this.depthProgram, 'uInstanced'),
    };

    this.textures = new MaterialTextures(gl);
    gl.useProgram(this.program);
    ['colorMap', 'mrMap', 'normalMap', 'emissiveMap'].forEach((name, i) =>
      gl.uniform1i(gl.getUniformLocation(this.program, name), i + 1),
    );
    gl.uniform1i(this.locations.shadowMap0, 0);
    gl.uniform1i(this.locations.shadowMap1, 6);
    gl.uniform1i(this.locations.panorama, 5);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.disable(gl.SCISSOR_TEST);

    if (this.shadows) {
      this.shadowSize = this.qualityName === 'ultra' ? 2048 : 1024;
      this.createShadowTargets(this.shadowSize);
    }
    this.resize();
  }

  makeDepthTarget(size) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('Shadow depth framebuffer is incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer };
  }

  createShadowTargets(size) {
    this.releaseShadowTargets();
    this.shadowSize = size;
    this.shadowCascades = [this.makeDepthTarget(size), this.makeDepthTarget(size)];
    this.renderStats.shadowSize = size;
  }

  releaseShadowTargets() {
    const gl = this.gl;
    if (!gl || !this.shadowCascades) return;
    for (const c of this.shadowCascades) {
      if (c.texture) gl.deleteTexture(c.texture);
      if (c.framebuffer) gl.deleteFramebuffer(c.framebuffer);
    }
    this.shadowCascades = null;
  }

  resize() {
    if (!this.gl || !this.canvas) return;
    const w = this.canvas.clientWidth || 960;
    const h = this.canvas.clientHeight || 540;
    const resCtrl = this.detailController ? this.detailController.resolution : this.quality;
    const d = resCtrl.dimensions(w, h, globalThis.devicePixelRatio || 1);
    if (this.canvas.width !== d.width || this.canvas.height !== d.height) {
      this.canvas.width = d.width;
      this.canvas.height = d.height;
    }
    this.post?.allocate(d.width, d.height);
    this.renderStats.hdr = !!this.post?.isHdr;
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
      ['color', mesh.colors],
      ['indices', mesh.indices],
    ]) {
      if (!array) continue;
      const target = key === 'indices' ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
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

  instanceBuffer(instances) {
    let buf = this.instanceBuffers.get(instances);
    if (buf) return buf;
    const gl = this.gl;
    buf = gl.createBuffer();
    this.bufferList.add(buf);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW);
    this.instanceBuffers.set(instances, buf);
    return buf;
  }

  releaseMesh(mesh) {
    if (!mesh || !this.gl) return;
    const data = this.buffers.get(mesh);
    if (!data) return;
    for (const key of ['position', 'normal', 'uv', 'color', 'indices']) {
      if (data[key] && this.bufferList.delete(data[key])) this.gl.deleteBuffer(data[key]);
    }
    this.buffers.delete(mesh);
  }

  releaseInstances(instances) {
    if (!instances || !this.gl) return;
    const buf = this.instanceBuffers.get(instances);
    if (!buf) return;
    if (this.bufferList.delete(buf)) this.gl.deleteBuffer(buf);
    this.instanceBuffers.delete(instances);
  }

  bindGeometry(mesh, locations, instances = null) {
    const gl = this.gl;
    const m = this.mesh(mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.position);
    gl.enableVertexAttribArray(locations.position);
    gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(locations.position, 0);

    if (locations.normal !== undefined && locations.normal >= 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, m.normal);
      gl.enableVertexAttribArray(locations.normal);
      gl.vertexAttribPointer(locations.normal, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(locations.normal, 0);
    }
    if (locations.uv !== undefined && locations.uv >= 0) {
      if (m.uv) {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.uv);
        gl.enableVertexAttribArray(locations.uv);
        gl.vertexAttribPointer(locations.uv, 2, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(locations.uv, 0);
      } else gl.disableVertexAttribArray(locations.uv);
    }
    if (locations.color !== undefined && locations.color >= 0) {
      if (m.color) {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.color);
        gl.enableVertexAttribArray(locations.color);
        gl.vertexAttribPointer(locations.color, 3, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(locations.color, 0);
      } else gl.disableVertexAttribArray(locations.color);
    }

    if (instances && instances.length >= 8 && locations.instPosScale >= 0) {
      const ibuf = this.instanceBuffer(instances);
      gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
      gl.enableVertexAttribArray(locations.instPosScale);
      gl.vertexAttribPointer(locations.instPosScale, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(locations.instPosScale, 1);
      gl.enableVertexAttribArray(locations.instRotTint);
      gl.vertexAttribPointer(locations.instRotTint, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(locations.instRotTint, 1);
    } else {
      if (locations.instPosScale !== undefined && locations.instPosScale >= 0) {
        gl.disableVertexAttribArray(locations.instPosScale);
        gl.vertexAttribDivisor(locations.instPosScale, 0);
      }
      if (locations.instRotTint !== undefined && locations.instRotTint >= 0) {
        gl.disableVertexAttribArray(locations.instRotTint);
        gl.vertexAttribDivisor(locations.instRotTint, 0);
      }
    }

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.indices);
    return m;
  }

  model(entity) {
    return entity.modelMatrix ?? transform(entity.position, entity.scale);
  }

  uploadAtmosphereUniforms(locs, sun, time) {
    const gl = this.gl;
    gl.uniform3fv(locs.uSunDir, sun.sunDir);
    gl.uniform3fv(locs.uLightDir, sun.activeLightDir);
    gl.uniform3fv(locs.uLightColor, sun.lightColor);
    gl.uniform3fv(locs.uSkyZenith, sun.zenith);
    gl.uniform3fv(locs.uSkyHorizon, sun.horizon);
    gl.uniform3fv(locs.uGroundBounce, sun.groundBounce);
    gl.uniform1f(locs.uDayFactor, sun.dayFactor);
    gl.uniform1f(locs.uHorizonGlow, sun.horizonGlow);
    gl.uniform1f(locs.uNightFactor, sun.nightFactor);
    gl.uniform1f(locs.uTime, time);
    gl.uniform1f(locs.uCloudCover, this.atmosphere.cloudCover ?? 0.42);
    gl.uniform1f(locs.uFogDensity, this.atmosphere.fogDensity ?? 0.0022);
  }

  renderShadowCascade(scene, target, matrix, maxDist, camPos) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.8, 3.0);
    gl.useProgram(this.depthProgram);
    gl.uniformMatrix4fv(this.depthLocations.lightViewProjection, false, matrix);

    for (const e of scene.entities.values()) {
      if (!e.mesh || !e.material || e.castShadow === false || e.material.water) continue;
      if (e.instances) {
        if (e.instances.length < 8) continue;
        if (e.chunkCenter && Math.hypot(e.chunkCenter[0] - camPos[0], e.chunkCenter[1] - camPos[2]) > maxDist + 48) {
          continue;
        }
        const m = this.bindGeometry(e.mesh, this.depthLocations, e.instances);
        gl.uniform1i(this.depthLocations.uInstanced, 1);
        gl.drawElementsInstanced(gl.TRIANGLES, m.count, m.indexType, 0, e.instances.length / 8);
      } else {
        const model = this.model(e);
        if (!intersectsFrustum(e.mesh.positions, multiplyMat4(matrix, model))) continue;
        const m = this.bindGeometry(e.mesh, this.depthLocations, null);
        gl.uniform1i(this.depthLocations.uInstanced, 0);
        gl.uniformMatrix4fv(this.depthLocations.model, false, model);
        gl.drawElements(gl.TRIANGLES, m.count, m.indexType, 0);
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  setEnvironment(image) {
    const next = image ? uploadPanorama(this.gl, image) : null;
    if (this.environment) this.gl.deleteTexture(this.environment);
    this.environment = next;
  }

  render(scene, _alpha, metrics) {
    const detail = this.detailController?.settings();
    if (this.detailController) {
      if (this.detailController.update(metrics.p95)) this.resize();
      if (this.shadows && detail.shadowSize && detail.shadowSize !== this.shadowSize) {
        this.createShadowTargets(detail.shadowSize);
      }
    } else if (this.quality.update(metrics.p95)) {
      this.resize();
    }

    const gl = this.gl;
    const c = this.camera.pose ?? this.camera;
    const sun = computeSunState(this.atmosphere.hour ?? 15.2, this.atmosphere.azimuth ?? 232);
    const time = this.atmosphere.time ?? (this.elapsed += 1 / 60);

    // Shadow focus follows the camera ahead of the eye in open world, or stays at origin for studio demos.
    const fwdX = c.target[0] - c.position[0];
    const fwdZ = c.target[2] - c.position[2];
    const fwdLen = Math.hypot(fwdX, fwdZ) || 1;
    const nearExtent = this.fogEnabled ? 38 : 11;
    const farExtent = this.fogEnabled ? (detail?.shadowDistance ?? 140) : 26;
    const focusNear = this.fogEnabled
      ? [c.position[0] + (fwdX / fwdLen) * 18, c.position[1] * 0.15, c.position[2] + (fwdZ / fwdLen) * 18]
      : [0, 0, 0];
    const focusFar = this.fogEnabled
      ? [c.position[0] + (fwdX / fwdLen) * 45, 0, c.position[2] + (fwdZ / fwdLen) * 45]
      : [0, 0, 0];

    const lightVP0 = buildSnappedLightVP(focusNear, sun.activeLightDir, nearExtent, this.shadowSize || 1024, this.fogEnabled ? 190 : 40);
    const lightVP1 = buildSnappedLightVP(focusFar, sun.activeLightDir, farExtent, this.shadowSize || 1024, this.fogEnabled ? 260 : 60);

    if (this.shadows && this.shadowCascades) {
      this.renderShadowCascade(scene, this.shadowCascades[0], lightVP0, nearExtent * 1.4, c.position);
      this.renderShadowCascade(scene, this.shadowCascades[1], lightVP1, farExtent * 1.4, c.position);
    }

    // Main scene HDR pass
    this.post.allocate(this.canvas.width, this.canvas.height);
    this.post.bindScene();
    gl.clearColor(sun.horizon[0], sun.horizon[1], sun.horizon[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const projection = perspective(c.fov, this.canvas.width / this.canvas.height, 0.25, this.far);
    const view = lookAt(c.position, c.target);
    const viewProjection = multiplyMat4(projection, view);
    const invViewProj = invertMat4(viewProjection);

    // Draw atmospheric sky dome behind all geometry (depth = 0.99999)
    gl.depthMask(false);
    gl.useProgram(this.skyProgram);
    gl.bindVertexArray(this.skyVao);
    gl.uniformMatrix4fv(this.skyLocations.uInvViewProj, false, invViewProj);
    gl.uniform3fv(this.skyLocations.uEye, c.position);
    this.uploadAtmosphereUniforms(this.skyLocations, sun, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.depthMask(true);

    // Main PBR / terrain / instanced foliage / water pass
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.locations.projection, false, projection);
    gl.uniformMatrix4fv(this.locations.view, false, view);
    gl.uniformMatrix4fv(this.locations.lightVP0, false, lightVP0);
    gl.uniformMatrix4fv(this.locations.lightVP1, false, lightVP1);
    gl.uniform3fv(this.locations.eye, c.position);
    gl.uniform1i(this.locations.shadowsEnabled, this.shadows && this.shadowCascades ? 1 : 0);
    gl.uniform1f(this.locations.uWindSpeed, this.atmosphere.windSpeed ?? 1.0);
    gl.uniform1f(this.locations.uWaterLevel, this.atmosphere.waterLevel ?? 0.0);
    gl.uniform1f(this.locations.uPropDistance, detail?.propDistance ?? 160);
    gl.uniform1i(this.locations.uApplyFog, this.fogEnabled ? 1 : 0);
    this.uploadAtmosphereUniforms(this.locations, sun, time);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowCascades?.[0]?.texture ?? null);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowCascades?.[1]?.texture ?? null);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.environment ?? null);
    gl.uniform1i(this.locations.hasPanorama, this.environment ? 1 : 0);

    let drawCalls = 1; // sky
    let triangles = 1;
    let instances = 0;
    let culled = 0;
    const waterEntities = [];

    for (const e of scene.entities.values()) {
      if (!e.mesh || !e.material) continue;
      if (e.material.water) {
        waterEntities.push(e);
        continue;
      }
      const mode = e.material.terrain ? 1 : 0;
      if (e.instances) {
        const count = e.instances.length / 8;
        if (count < 1) continue;
        if (e.chunkCenter && Math.hypot(e.chunkCenter[0] - c.position[0], e.chunkCenter[1] - c.position[2]) > (detail?.propDistance ?? 160) + 55) {
          culled++;
          continue;
        }
        const m = this.bindGeometry(e.mesh, this.locations, e.instances);
        gl.uniform1i(this.locations.uInstanced, 1);
        gl.uniform1i(this.locations.uHasColor, m.color ? 1 : 0);
        gl.uniform1i(this.locations.uSurfaceMode, mode);
        gl.uniform1i(this.locations.uUseDither, 1);
        gl.uniform1f(this.locations.uWindAmp, e.material.windAmp ?? 0.0);
        gl.uniform1f(this.locations.uFoliageWrap, e.material.foliage ? 0.55 : 0.0);
        gl.uniform1i(this.locations.mapMask, 0);
        gl.uniform3fv(this.locations.emissive, e.material.emissiveFactor ?? [0, 0, 0]);
        gl.uniform3fv(this.locations.baseColor, (e.material.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3));
        gl.uniform1f(this.locations.metallic, e.material.metallicFactor ?? 0);
        gl.uniform1f(this.locations.roughness, e.material.roughnessFactor ?? 0.8);
        gl.drawElementsInstanced(gl.TRIANGLES, m.count, m.indexType, 0, count);
        drawCalls++;
        triangles += (m.count / 3) * count;
        instances += count;
      } else {
        const model = this.model(e);
        if (!intersectsFrustum(e.mesh.positions, multiplyMat4(viewProjection, model))) {
          culled++;
          continue;
        }
        const m = this.bindGeometry(e.mesh, this.locations, null);
        gl.uniform1i(this.locations.uInstanced, 0);
        gl.uniform1i(this.locations.uHasColor, m.color ? 1 : 0);
        gl.uniform1i(this.locations.uSurfaceMode, mode);
        gl.uniform1i(this.locations.uUseDither, 0);
        gl.uniform1f(this.locations.uWindAmp, 0.0);
        gl.uniform1f(this.locations.uFoliageWrap, 0.0);
        gl.uniformMatrix4fv(this.locations.model, false, model);
        gl.uniformMatrix3fv(this.locations.normalMatrix, false, normalMatrix3(model));
        if (mode === 0) this.textures.bind(e.material, this.locations);
        else {
          gl.uniform1i(this.locations.mapMask, 0);
          gl.uniform3fv(this.locations.emissive, [0, 0, 0]);
        }
        gl.uniform3fv(this.locations.baseColor, (e.material.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3));
        gl.uniform1f(this.locations.metallic, e.material.metallicFactor ?? 0);
        gl.uniform1f(this.locations.roughness, e.material.roughnessFactor ?? 0.85);
        gl.drawElements(gl.TRIANGLES, m.count, m.indexType, 0);
        drawCalls++;
        triangles += m.count / 3;
      }
    }

    // Translucent water pass after opaque geometry
    if (waterEntities.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const e of waterEntities) {
        const model = this.model(e);
        const m = this.bindGeometry(e.mesh, this.locations, null);
        gl.uniform1i(this.locations.uInstanced, 0);
        gl.uniform1i(this.locations.uHasColor, 0);
        gl.uniform1i(this.locations.uSurfaceMode, 2);
        gl.uniform1i(this.locations.uUseDither, 0);
        gl.uniform1f(this.locations.uWindAmp, 0.0);
        gl.uniform1f(this.locations.uFoliageWrap, 0.0);
        gl.uniform1i(this.locations.mapMask, 0);
        gl.uniform3fv(this.locations.emissive, [0, 0, 0]);
        gl.uniformMatrix4fv(this.locations.model, false, model);
        gl.uniformMatrix3fv(this.locations.normalMatrix, false, normalMatrix3(model));
        gl.drawElements(gl.TRIANGLES, m.count, m.indexType, 0);
        drawCalls++;
        triangles += m.count / 3;
      }
      gl.disable(gl.BLEND);
    }

    // HDR tone mapping & bloom composite
    const bloomActive = this.detailController ? detail.bloomEnabled && this.bloomEnabled : this.bloomEnabled;
    const exposure = (this.atmosphere.exposure ?? 1.0) * sun.exposure;
    this.post.compose({
      exposure,
      bloomEnabled: bloomActive,
      bloomThreshold: 1.05,
      bloomStrength: 0.24,
    });

    this.renderStats.drawCalls = drawCalls;
    this.renderStats.triangles = Math.round(triangles);
    this.renderStats.instances = instances;
    this.renderStats.culled = culled;
  }

  async prepareModel(model) {
    const release = await this.textures.prepare(model);
    return () => {
      release();
      for (const { mesh } of model.entities) this.releaseMesh(mesh);
    };
  }

  dispose() {
    this.observer?.disconnect();
    this.textures?.dispose();
    this.post?.dispose();
    this.setEnvironment(null);
    this.releaseShadowTargets();
    this.buffers = new WeakMap();
    this.instanceBuffers = new WeakMap();
    const gl = this.gl;
    if (gl) {
      for (const b of this.bufferList) gl.deleteBuffer(b);
      if (this.skyVao) gl.deleteVertexArray(this.skyVao);
      if (this.program) gl.deleteProgram(this.program);
      if (this.depthProgram) gl.deleteProgram(this.depthProgram);
      if (this.skyProgram) gl.deleteProgram(this.skyProgram);
    }
    this.bufferList = new Set();
    this.gl = null;
    this.canvas = null;
  }
}
