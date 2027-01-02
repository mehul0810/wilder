import { backToFront } from './transparency.js';
import { reflectionTrace, reflectionFilter } from './screen-space.js';
import {darkSkyLut} from './atmosphere.js';
import {packetCount,calmWater} from './lake-interaction.js';
import {canopyWind} from './canopy-wind.js';
import {waves, waterFresnel} from './water-optics.js';
import {bedrock,scree,snowCover} from './alpine.js';
import {scattering} from './surface-scattering.js';
import {volumeFog} from './volume-fog.js';
import {lensFrame} from './cinematic.js';
import {invertMat4} from './math3d.js';
import { exposureScale } from './camera-response.js';
import { finishShader, surfaceMode } from './surface-detail.js';
import {roomGL,emptyRoom} from './interior-light.js'
import {shoreGL,virtualGL,width as atlasWidth,height as atlasHeight} from './virtual-texture.js'
import {gridGL,darkGrid} from './probe-grid.js'
import { OpaqueSnapshot, opticsShader } from './optics.js';
import { captureFragment, setReflectiveTarget, shadowLighting } from './reflective-shadow.js';
import { InstanceVisibility } from './instance-visibility.js';
import { localLight } from './local-light.js';
import { reflectedView, waterRegion, croppedFrustum } from './planar-water.js';
import {buildSnappedLightVP} from './shadow-camera.js';
import { cloudVolume, cloudDensityGL, cloudTransmission } from './clouds.js';
import { intersectsBoxFrustum, intersectsFrustum } from './frustum.js';
import { lighting } from './lighting.js';
import { uploadPanorama } from './environment.js';
import { MaterialTextures } from './gl-textures.js';
import { PostProcessor } from './postprocess.js';
import { computeSunState, skyShaderChunk } from './sky.js';
import {
  lookAt,
  multiplyMat4,
  normalMatrix3,
  perspective,
  transform,
} from './math3d.js';
import { AdaptiveResolution, adaptiveFrameCost } from './render-quality.js';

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
${cloudVolume}
out vec4 outColor;
void main() {
  vec4 farPoint = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(farPoint.xyz / max(farPoint.w, 1e-5) - uEye);
  vec3 sky = sampleAtmosphere(dir, true);
  outColor = vec4(uVolume ? marchClouds(sky,dir) : sky,1.);
}`;

// Lightweight GPU precipitation particle pass (rain streaks & snowflakes wrapping around camera).
const precipVertex = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform float uTime;
uniform float uWindSpeed;
uniform int uKind; // 1 = rain, 2 = snow
out float vAlpha;
float phash(float n) { return fract(sin(n) * 43758.5453123); }
void main() {
  float id = float(gl_VertexID);
  float rx = phash(id * 1.17) - 0.5;
  float ry = phash(id * 2.31);
  float rz = phash(id * 3.73) - 0.5;
  float boxW = 90.0;
  float boxH = 42.0;
  float fallSpeed = uKind == 2 ? (1.8 + phash(id * 5.1) * 1.4) : (26.0 + phash(id * 5.1) * 10.0);
  float driftX = uKind == 2 ? sin(uTime * 0.9 + id) * 1.8 : 0.0;
  vec3 offset = vec3(
    mod(rx * boxW + uTime * uWindSpeed * (uKind == 2 ? 2.4 : 4.5) + driftX - uEye.x, boxW) - boxW * 0.5,
    mod(ry * boxH - uTime * fallSpeed - uEye.y, boxH) - boxH * 0.35,
    mod(rz * boxW - uEye.z, boxW) - boxW * 0.5
  );
  vec3 wp = uEye + offset;
  float dist = length(offset);
  vAlpha = 1.0 - smoothstep(18.0, 48.0, dist);
  gl_Position = uViewProj * vec4(wp, 1.0);
  gl_PointSize = uKind == 2 ? clamp(120.0 / max(dist, 2.0), 2.0, 6.0) : clamp(95.0 / max(dist, 2.0), 1.5, 4.0);
}`;

const precipFragment = `#version 300 es
precision highp float;
precision highp int;
in float vAlpha;
uniform int uKind;
uniform float uPrecipAmount;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  if (uKind == 1) {
    // Thin vertical rain streak
    if (abs(c.x) > 0.14) discard;
    outColor = vec4(0.72, 0.82, 0.92, vAlpha * 0.42 * uPrecipAmount);
  } else {
    float r = dot(c, c);
    if (r > 0.25) discard;
    float soft = 1.0 - smoothstep(0.05, 0.25, r);
    outColor = vec4(0.92, 0.95, 1.0, soft * vAlpha * 0.72 * uPrecipAmount);
  }
}`;

const windPosition = `uniform vec4 wake;
vec3 propPosition(float time,float speed,float ca,float sa,vec4 hull){
  vec3 local = vec3(position.x*ca-position.z*sa,position.y,position.x*sa+position.z*ca)*instPosScale.w;
  if(uWindAmp > .001){
    ${canopyWind(false)}
  }
  return local+instPosScale.xyz;
}

`;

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
uniform float uFadeInStart;
uniform float uFadeInEnd;
uniform float uFadeOutStart;
uniform float uFadeOutEnd;
uniform vec3 eye;

out vec2 texCoord;
out vec3 worldPosition;
out vec3 worldNormal;
out vec3 vColor;
out vec4 shadowPos0;
out vec4 shadowPos1;
out float vFade;
in vec3 previousPosition;
uniform mat4 previousMVP;
out vec4 previousClip;
uniform vec3 previousWind;
uniform vec4 previousWake;

${windPosition}
void main() {
  texCoord = uv;
  vColor = uHasColor ? color : vec3(1.0);
  vec4 worldP;
  vec3 nLocal = normal;

  if (uInstanced) {
    float rot = instRotTint.x;
    float ca = cos(rot);
    float sa = sin(rot);
    worldP = vec4(propPosition(uTime,uWindSpeed,ca,sa,wake),1.);
    previousClip = vec4(0.);
    if (previousWind.z > .5) {
      previousClip = previousMVP * vec4(propPosition(previousWind.x,previousWind.y,ca,sa,previousWake),1.);
    }
    nLocal = vec3(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca);
    vColor *= instRotTint.yzw;
    float dist = length(worldP.xyz - eye);
    float fadeIn = uFadeInEnd > uFadeInStart ? smoothstep(uFadeInStart, uFadeInEnd, dist) : 1.0;
    float fadeOut = 1.0 - smoothstep(uFadeOutStart, uFadeOutEnd, dist);
    vFade = fadeIn * fadeOut;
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
  if (!uInstanced) previousClip = previousMVP * vec4(previousPosition,1.);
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
uniform float uOpacity;
uniform vec3 eye;
uniform float metallic;
uniform float roughness;
uniform sampler2D shadowMap0;
uniform sampler2D shadowMap1;
uniform bool shadowsEnabled;
uniform sampler2D colorMap, mrMap, normalMap, emissiveMap;
uniform sampler2D uHeightMap;
uniform bool uHasHeightMap;
uniform vec2 uHmCenter;
uniform float uHmSpan;
uniform float uHmMinH;
uniform float uHmMaxH;
uniform vec3 emissive;
uniform int mapMask;
uniform sampler2D occlusionMap;
uniform float occlusionStrength;
uniform int uSurfaceMode; // 0 = standard PBR, 1 = procedural terrain, 2 = animated water, 3 = stone, 4 = timber
uniform float uWaterLevel;
uniform vec4 wake;
uniform vec4 ripples[${packetCount}];
uniform bool uMirrored;
uniform bool uPlanar;
uniform float uWindSpeed;
uniform bool tableCapture;
uniform float motionGroup;
uniform sampler2D uReflection;
uniform vec2 uPixelSize;
uniform float uFoliageWrap;
uniform float uWetness;
uniform float uSnowDepth;
${gridGL}
${roomGL}
${virtualGL}
${shoreGL}
uniform float uSunDim;
uniform float uAlphaCutoff;
uniform float uNormalScale;
uniform bool uSnowCap;
uniform bool uApplyFog;
uniform bool uShaftFog;
uniform mat4 lightVP1;
uniform bool uUseDither;

in vec4 previousClip;
layout(location=0) out vec4 outColor;
layout(location=1) out vec4 motion;

${lighting}
${localLight}
${opticsShader}
uniform vec2 tracePlanes;
${reflectionTrace(false)}
${reflectionFilter(false)}
${waterFresnel(false)}
${shadowLighting}

float sampleTerrainH(vec2 wp) {
  if (!uHasHeightMap) return uWaterLevel - 6.0;
  vec2 uv = (wp - uHmCenter) / uHmSpan + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return uWaterLevel - 8.0;
  vec2 grid=vec2(textureSize(uHeightMap,0));
  vec2 rg = texture(uHeightMap, (uv*(grid-1.)+.5)/grid).rg;
  float norm = (rg.r * 255.0 * 256.0 + rg.g * 255.0) / 65535.0;
  return uHmMinH + norm * (uHmMaxH - uHmMinH);
}

float sampleShadowCascade(sampler2D map, vec4 shadowPos, vec3 N, vec3 L, float baseBias, bool nearCascade) {
  vec3 uvz = shadowPos.xyz / shadowPos.w * 0.5 + 0.5;
  if (any(lessThan(uvz, vec3(0.002))) || any(greaterThan(uvz, vec3(0.998)))) return -1.0;
  float ndl = max(dot(N, L), 0.0);
  float bias = max(baseBias * (1.0 - ndl), baseBias * 0.28);
  vec2 texel = 1.0 / vec2(textureSize(map, 0));
  if (softShadows && nearCascade) return contactShadow(uvz, ndl, texel.x);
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
  float s0 = sampleShadowCascade(shadowMap0, shadowPos0, N, L, 0.0012, true);
  if (s0 >= 0.0) {
    vec3 uv0 = shadowPos0.xyz / shadowPos0.w * 0.5 + 0.5;
    float edge = max(abs(uv0.x - 0.5), abs(uv0.y - 0.5)) * 2.0;
    if (edge > 0.82) {
      float s1 = sampleShadowCascade(shadowMap1, shadowPos1, N, L, 0.0024, false);
      if (s1 >= 0.0) return mix(s0, s1, smoothstep(0.82, 0.99, edge));
    }
    return s0;
  }
  float s1 = sampleShadowCascade(shadowMap1, shadowPos1, N, L, 0.0024, false);
  return s1 >= 0.0 ? s1 : 1.0;
}

vec3 mappedNormal(vec3 n, vec3 dx, vec3 dy, vec2 du, vec2 dv) {
  float det = du.x * dv.y - du.y * dv.x;
  vec3 t = (dx * dv.y - dy * du.y) * sign(det);
  t -= n * dot(n, t);
  if (dot(t, t) < 1e-20) return n;
  t = normalize(t);
  vec3 b = cross(n, t) * sign(dot(cross(n, t), (dy * du.x - dx * dv.x) * sign(det)));
  vec3 ns = texture(normalMap, texCoord).xyz * 2.0 - 1.0;
  ns.xy *= uNormalScale;
  return normalize(mat3(t, b, n) * ns);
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

// Triplanar projection eliminates vertical UV stretching on sheer mountain cliffs.
// Fast-paths nearly flat ground to save 2 of 3 fBM evaluations.
float triplanarFbm(vec3 wp, vec3 N, float scale) {
  float fy = terrainFbm(wp.xz * scale);
  if (abs(N.y) > 0.92) return fy;
  vec3 w = abs(N);
  w = w * w * w;
  w /= max(w.x + w.y + w.z, 0.001);
  float fx = terrainFbm(wp.zy * scale);
  float fz = terrainFbm(wp.xy * scale);
  return fx * w.x + fy * w.y + fz * w.z;
}

${cloudDensityGL}
void main() {
  if (uMirrored && worldPosition.y < uWaterLevel + 0.001) discard;
  if (uUseDither && vFade < bayer4(gl_FragCoord.xy)) discard;

  vec3 dx = dFdx(worldPosition);
  vec3 dy = dFdy(worldPosition);
  vec2 du = dFdx(texCoord);
  vec2 dv = dFdy(texCoord);

  vec3 V = normalize(eye - worldPosition);
  vec3 L = normalize(uLightDir);
  vec3 N = normalize(worldNormal);
  ${cloudTransmission(false)}
  vec3 effLightColor = uLightColor * uSunDim;
  float dist = length(eye - worldPosition);

  if (uSurfaceMode == 2) {
    // Animated water with real heightmap depth, Beer-Lambert absorption, shoreline foam & sky reflection.
    vec2 wp = worldPosition.xz;
    float t = uTime;
    float n1 = skyNoise(wp * 0.14 + vec2(t * 0.16, t * 0.08));
    vec2 p=wp;
    float wind=uWindSpeed, d=dist;
    ${waves(false)}
    vec3 wN=normalize(vec3(-gradient.x,1.,-gradient.y));
    float floorH = sampleTerrainH(wp);
    float waterDepth = max(uWaterLevel - floorH, 0.0);
    // Beer-Lambert absorption: crystal shallow turquoise -> deep glacial slate blue
    vec3 shallowCol = vec3(0.08, 0.29, 0.29) * (0.28 + 0.72 * uDayFactor);
    vec3 deepCol = vec3(0.014, 0.052, 0.095) * (0.25 + 0.75 * uDayFactor);
    float path=waterDepth/sqrt(1.-(1.-pow(clamp(dot(wN,V),0.,1.),2.))/(1.333*1.333));
    vec3 absorb = exp(-vec3(0.32, 0.13, 0.085) * path);
    vec3 waterBody = mix(deepCol, shallowCol, absorb);
    waterBody += probeLighting(worldPosition,wN)*shallowCol/PI;

    // Animated shoreline foam hugging shallow edges
    float foamZone = (1.0 - smoothstep(0.05, 1.85, waterDepth));
    float foamNoise = skyNoise(wp * 1.2 + vec2(t * 0.45, -t * 0.25));
    float foamWave = 0.5 + 0.5 * sin(waterDepth * 6.5 - t * 2.4 + n1 * 5.0);
    float foam = foamZone * smoothstep(0.38, 0.82, foamNoise * 0.7 + foamWave * 0.55) * step(0.001, waterDepth);
    foam=max(foam,froth*(.55+.45*foamNoise));
    vec3 foamCol = mix(vec3(0.76, 0.84, 0.88), effLightColor * 0.35 + vec3(0.62), 0.35) * (0.3 + 0.7 * uDayFactor);

    vec3 R = reflect(-V, wN);
    float fresnel = interfaceReflectance(dot(wN,V));
    vec3 refl = sampleAtmosphere(R, true);
    if (uPlanar) {
      vec2 uv = gl_FragCoord.xy * uPixelSize + clamp(wN.xz * vec2(0.12, 0.28), -0.025, 0.025);
      vec2 edge = min(uv, 1.0 - uv);
      float confidence = smoothstep(0.0, 0.025, min(edge.x, edge.y));
      vec2 radius=(.45+uWetness)/vec2(textureSize(uReflection,0));
      vec3 filtered=.5*(texture(uReflection,uv+radius).rgb+texture(uReflection,uv-radius).rgb);
      refl = mix(refl, filtered, confidence);
    }

    if (tracePlanes.x>0.) {
      vec3 hit=traceReflection(worldPosition,R,tracePlanes);
      if(hit.z>0.)refl=mix(refl,reflectionColor(hit.xy,tracePlanes,.14+.48*uWetness),hit.z);
    }

    vec3 H = normalize(V + L);
    float spec = pow(max(dot(wN, H), 0.0), 280.0) * 6.5;
    float broad = pow(max(dot(wN, H), 0.0), 32.0) * 0.22;
    float sh = visibility(wN, L)*sunThrough;
    vec3 color = mix(waterBody, refl, fresnel)
      + effLightColor * (spec + broad) * sh;
    color = mix(color, foamCol, foam * 0.72);

    if(uShaftFog && shadowsEnabled){
    ${volumeFog(false)}
    }else color = applyAerialFog(color, worldPosition, eye);
    float edgeFade = smoothstep(420.0, 950.0, dist);
    color = mix(color, mix(uSkyHorizon, uSkyZenith, 0.08), edgeFade);
    float shoreAlpha = uHasHeightMap ? smoothstep(0.0, 0.42, waterDepth) : 0.94;
    motion = vec4(0.,0.,-3.,1.); // Water, distinct from invalid motion (-2).
    outColor = vec4(color, clamp(shoreAlpha * (0.86 + 0.14 * fresnel + foam * 0.2), 0.0, 0.97));
    return;
  }

  vec3 albedo = baseColor * vColor;
  vec3 emission = emissive;
  float metal = metallic;
  float rough = roughness;
  float ao = 1.0;
  bool indoor=sheltered(worldPosition);
  float alphaOut = uOpacity;

  if (uSurfaceMode == 1) {
    // Multi-biome procedural PBR terrain with triplanar cliffs, wet shorelines & snow accumulation.
    float h = worldPosition.y - uWaterLevel;
    float slope = 1.0 - clamp(N.y, 0.0, 1.0);
    float macro = terrainFbm(worldPosition.xz * 0.022);
    float detail = triplanarFbm(worldPosition, N, 0.18);
    float fine = skyNoise(worldPosition.xz * 1.65);
    float strata = 0.5 + 0.5 * sin(dot(worldPosition, vec3(0.19, 0.83, -0.27)) + detail * 7.5 + macro * 16.0);

    float detailFade = 1.0 - smoothstep(45.0, 240.0, dist);
    if (detailFade > 0.02) {
      float nx = skyNoise((worldPosition.xz + vec2(0.35, 0.0)) * 0.92) - skyNoise((worldPosition.xz - vec2(0.35, 0.0)) * 0.92);
      float nz = skyNoise((worldPosition.xz + vec2(0.0, 0.35)) * 0.92) - skyNoise((worldPosition.xz - vec2(0.0, 0.35)) * 0.92);
      float amp = mix(0.32, 0.72, smoothstep(0.16, 0.45, slope)) * detailFade;
      N = normalize(N + vec3(-nx, 0.0, -nz) * amp);
    }

    vec3 wetSand = vec3(0.11, 0.09, 0.065);
    vec3 drySand = vec3(0.34, 0.29, 0.2);
    vec3 meadow = mix(vec3(0.09, 0.19, 0.045), vec3(0.19, 0.27, 0.075), macro);
    vec3 forest = vec3(0.055, 0.125, 0.04);
    vec3 heather = vec3(0.19, 0.17, 0.09);
    // Triplanar strata prevent vertical stretching on steep granite walls.
    vec3 granite = mix(vec3(0.11, 0.12, 0.135), vec3(0.29, 0.27, 0.25), mix(detail, strata, 0.24));
    ${bedrock(false)}
    vec3 snowCol = vec3(0.85, 0.89, 0.95);

    vec3 col = mix(wetSand, drySand, smoothstep(-0.4, 1.45, h));
    float grassMask = smoothstep(0.95, 3.2, h);
    vec3 grassCol = mix(meadow, forest, smoothstep(0.45, 0.72, macro));
    col = mix(col, grassCol, grassMask);

    float alpineMask = smoothstep(15.0, 26.0, h + (macro - 0.5) * 6.0);
    col = mix(col, mix(heather, granite, 0.46), alpineMask);

    float rockMask = smoothstep(0.14, 0.32, slope + (detail - 0.5) * 0.09);
    col = mix(col, granite, rockMask);

    // Fade the fine grain before a screen pixel covers half a noise cell.
    float grit = 1. - smoothstep(.025,.08,max(length(dx),length(dy)));
    if(grit>0.) col *= 1.+grit*.44*(skyNoise(worldPosition.xz*6.)-.5);
    ${snowCover(false)}
    float snowMask = accumulation;
    col = mix(col, snowCol, snowMask);

    // Wet shoreline darkening + weather wetness sheen
    float shoreWet = 1.0 - smoothstep(-0.1, 1.4, h);
    float wet = max(shoreWet, uWetness * 0.65);
    col *= mix(1.0, 0.68, wet * (1.0 - snowMask));

    col *= mix(0.75, 1.16, detail * 0.65 + fine * 0.35);
    ao = mix(0.6, 1.0, smoothstep(0.1, 0.78, detail) * (1.0 - rockMask * 0.26));
    albedo = col;

    rough = mix(0.89, 0.8, rockMask);
    rough = mix(rough, 0.34 + fine * 0.16, snowMask);
    rough = mix(rough, 0.22, wet * (1.0 - snowMask));
    metal = 0.0;
    ${scree(false)}
  } else {
    float worldPixel = max(length(dx),length(dy));
    ${finishShader(false)}
    if(uSurfaceMode==7){
      vec2 mineral=shoreSample(worldPosition.xz+worldPosition.yy*.45);
      float blend=1.-smoothstep(.035,.12,worldPixel);
      albedo*=1.+(2.*mineral.x-1.)*blend;
      rough=mix(rough,mineral.y,blend);
    }
    if (uSurfaceMode == 3) {
      float grain = triplanarFbm(worldPosition, N, 12.0) - 0.5;
      albedo *= 1.0 + 0.55 * grain + 0.24 * (terrainFbm(worldPosition.xz * 0.85) - 0.5);
      rough = clamp(rough + 0.17 * grain, 0.1, 1.0);
    }
    if ((mapMask & 1) != 0) {
      vec4 tex = texture(colorMap, texCoord);
      albedo *= tex.rgb;
      if(facadeId>=0){
        vec2 detail=pageSample(texCoord,1./max(.00001,max(length(du),length(dv))));
        albedo*=2.*detail.r;
        rough=detail.g;
      }
      alphaOut *= tex.a;
    }
    if (uAlphaCutoff > 0.0 && alphaOut < uAlphaCutoff) discard;
    if ((mapMask & 2) != 0) {
      vec3 orm = texture(mrMap, texCoord).rgb;
      rough *= orm.g;
      metal *= orm.b;
      if ((mapMask & 32) != 0) ao *= mix(1., orm.r, occlusionStrength);
    }
    if ((mapMask & 16) != 0) ao *= mix(1., texture(occlusionMap, texCoord).r, occlusionStrength);
    if ((mapMask & 4) != 0) N = mappedNormal(N, dx, dy, du, dv);
    if ((mapMask & 8) != 0) emission *= texture(emissiveMap, texCoord).rgb;
    if (uFoliageWrap > 0.01) {
      float dapple = terrainFbm(worldPosition.xz * 1.15 + worldPosition.y * 0.75);
      albedo *= mix(0.66, 1.24, dapple);
      ao = mix(0.6, 1.0, dapple);
    }
    if (uSnowCap && worldPosition.y > uWaterLevel + 20.0 && N.y > 0.35) {
      float dust = smoothstep(20.0, 30.0, worldPosition.y - uWaterLevel) * smoothstep(0.35, 0.72, N.y);
      albedo = mix(albedo, vec3(0.82, 0.87, 0.94), dust * 0.78);
      rough = mix(rough, 0.42, dust * 0.78);
    }
    rough = mix(rough, max(0.18, rough * 0.45), indoor ? 0. : uWetness * 0.5);
  }

  vec3 tangent = normalize(abs(N.y)<.98 ? cross(N,vec3(0.,1.,0.)) : cross(N,vec3(0.,0.,1.)));
  rough *= 1.-fabric.y*.55*abs(dot(tangent,normalize(V+L)));
  float snowCover=indoor?0.:uSnowDepth*smoothstep(.45,.95,N.y);
  albedo=mix(albedo,vec3(.82,.87,.96),snowCover);
  rough=mix(rough,.68,snowCover);
  vec3 bounced = localIrradiance(worldPosition, N, L, ao);
  float sh = visibility(N, L)*sunThrough;
  if(indoor)ao*=contact(worldPosition,N);
  vec3 color = shadeEx(N, V, L, effLightColor, albedo, metal, rough, sh, ao) + emission;
  vec3 indirect = useBounce ? incidentBounce(N) * ao : bounced * .35;
  if(indoor)color+=diskLighting(worldPosition,N,V,albedo,rough,metal);
  color+=(indoor ? roomDiffuse(worldPosition) : probeLighting(worldPosition,N))*ao*albedo*(1.-metal)/PI;
  float rim=pow(1.-clamp(dot(N,V),0.,1.),5.);
  if(optics.w>0.){
    float coat=optics.w*(.04+.96*rim);
    color=mix(color,roomRadiance(worldPosition,reflect(-V,N),0.,radiance(reflect(-V,N),0.))+effLightColor*sh*pow(max(dot(N,normalize(V+L)),0.),220.)*6.,coat);
  }
  color+=albedo*fabric.x*rim*effLightColor*sh;
  ${scattering(false)}
  if(optics.x>0.)color=glazing(worldPosition,N,V,albedo,color);
  color += indirect * effLightColor * albedo * (1.0 - metal) / PI;
  if (uApplyFog) {
    if(uShaftFog && shadowsEnabled){
    ${volumeFog(false)}
    }else color = applyAerialFog(color, worldPosition, eye);
  }
  // A fully opaque motion marker replaces the background even with blending.
  motion = previousClip.w == 0. ? vec4(0.,0.,-2.,1.) : previousClip;
  if(tableCapture && uSurfaceMode==6 && N.y>.995){
    vec2 uv=gl_FragCoord.xy*uPixelSize;
    vec2 r=uPixelSize*2.;
    vec3 reflected=(textureLod(uReflection,uv+r,0.).rgb+textureLod(uReflection,uv-r,0.).rgb+
      textureLod(uReflection,uv+vec2(r.x,-r.y),0.).rgb+textureLod(uReflection,uv+vec2(-r.x,r.y),0.).rgb)*.25;
    color=mix(color,reflected,.04+.64*rim);
  }
  outColor = vec4(color, motionGroup>0.?1.+motionGroup:alphaOut);
}`;

const depthVertex = `#version 300 es
in vec3 position;
in vec4 instPosScale;
in vec4 instRotTint;
uniform mat4 model;
uniform mat4 lightViewProjection;
uniform bool uInstanced, uHasColor;
uniform float uWindAmp, uWindSpeed, uTime;
uniform vec3 diffuse;
in vec3 color;
out vec3 diffuseColor;
out vec3 surface;
${windPosition}
void main() {
  diffuseColor = diffuse * (uHasColor ? color : vec3(1.));
  if (uInstanced) {
    float rot = instRotTint.x;
    surface = propPosition(uTime,uWindSpeed,cos(rot),sin(rot),wake);
    diffuseColor *= instRotTint.yzw;
  } else {
    surface = (model * vec4(position,1.)).xyz;
  }
  gl_Position = lightViewProjection * vec4(surface,1.);
}`;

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



function projectToScreen(pos, vp) {
  const x = vp[0]*pos[0] + vp[4]*pos[1] + vp[8]*pos[2] + vp[12];
  const y = vp[1]*pos[0] + vp[5]*pos[1] + vp[9]*pos[2] + vp[13];
  const z = vp[2]*pos[0] + vp[6]*pos[1] + vp[10]*pos[2] + vp[14];
  const w = vp[3]*pos[0] + vp[7]*pos[1] + vp[11]*pos[2] + vp[15];
  if (w <= 0.01) return null;
  return [x / w * 0.5 + 0.5, y / w * 0.5 + 0.5, z / w];
}

export class WebGL2Renderer {
  constructor({
    camera,
    quality = 'balanced',
    adaptiveResolution = true,
    planarWater = false,
    screenReflections = false,
    contactShadows = false,
    indirectLight = false,
    softShadows = false,
    shadows = true,
    detailController = null,
    atmosphere = null,
    fogEnabled = false,
    bloom = true,
    fxaa = true,
    far = 1200,
  } = {}) {
    this.name = 'webgl2';
    this.camera = camera;
    this.qualityName = quality;
    this.planarWater = planarWater;
    this.indirectLight = indirectLight;
    this.screenReflections = screenReflections;
    this.contactShadows = contactShadows;
    this.softShadows = softShadows;
    this.adaptiveResolution = adaptiveResolution;
    this.detailController = detailController;
    this.quality = detailController ? detailController.resolution : new AdaptiveResolution(quality);
    this.shadows = shadows;
    this.fogEnabled = fogEnabled;
    this.bloomEnabled = bloom;
    this.fxaaEnabled = fxaa;
    this.far = far;
    this.atmosphere = atmosphere ?? {
      hour: 15.2,
      cloudCover: 0.42,
      fogDensity: 0.0022,
      windSpeed: 1.0,
      waterLevel: 0.0,
      exposure: 1.05,
      wetness: 0.0,
      sunDim: 1.0,
      precipitation: 0.0,
      precipKind: 'none',
    };
    this.buffers = new WeakMap();
    this.instanceBuffers = new WeakMap();
    this.visibleBatches = new WeakMap();
    this.bufferList = new Set();
    this.heightMap = null;
    this.heightMapMeta = null;
    this.timerExt = null;
    this.pendingQueries = [];
    this.renderStats = {
      drawCalls: 0,
      triangles: 0,
      instances: 0,
      culled: 0,
      shadowSize: 0,
      hdr: false,
      gpu: 'unknown',
      software: false,
      gpuMs: null,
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

    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuStr = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.renderStats.gpu = String(gpuStr || 'unknown');
    this.renderStats.software = /swiftshader|llvmpipe|software|warp/i.test(this.renderStats.gpu);
    this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

    this.program = link(gl, vertex, fragment);
    this.depthProgram = link(gl, depthVertex, captureFragment);
    this.skyProgram = link(gl, skyVertex, skyFragment);
    this.precipProgram = link(gl, precipVertex, precipFragment);
    this.skyVao = gl.createVertexArray();
    this.post = new PostProcessor(gl);

    this.locations = {};
    for (const name of ['previousPosition', 'position', 'normal', 'uv', 'color', 'instPosScale', 'instRotTint']) {
      this.locations[name] = gl.getAttribLocation(this.program, name);
    }
    for (const name of [
      'previousWind', 'previousMVP', 'mapMask', 'emissive', 'projection', 'view', 'model', 'normalMatrix',
      'lightVP0', 'lightVP1', 'baseColor', 'eye', 'metallic', 'roughness',
      'panorama', 'hasPanorama', 'shadowMap0', 'shadowMap1', 'shadowsEnabled',
      'uHeightMap', 'uHasHeightMap', 'uHmCenter', 'uHmSpan', 'uHmMinH', 'uHmMaxH',
      'uInstanced', 'uHasColor', 'uTime', 'uWindSpeed', 'uWindAmp',
      'uFadeInStart', 'uFadeInEnd', 'uFadeOutStart', 'uFadeOutEnd',
      'blockerCount', 'blockerCenter[0]', 'blockerExtent[0]', 'blockerColor[0]',
      'occlusionMap', 'occlusionStrength', 'useBounce', 'softShadows', 'lightToWorld', 'shadowSpan', 'fluxMap',
      'opaqueColor','opaqueDepth','opticsVP','tracePlanes','optics','fabric',
      'tableCapture','motionGroup','uMirrored', 'uPlanar', 'uReflection', 'uPixelSize',
      'room[0]','probes[0]','pageAtlas','facadeId','uSnowDepth','uSurfaceMode', 'uWaterLevel', 'wake','ripples[0]', 'previousWake', 'uFoliageWrap', 'uWetness', 'uSunDim',
      'uAlphaCutoff', 'uOpacity', 'uNormalScale', 'uSnowCap','uShaftFog', 'uApplyFog', 'uUseDither',
      'skyLut[0]', 'uSunDir', 'uLightDir', 'uLightColor', 'uSkyZenith', 'uSkyHorizon',
      'uGroundBounce', 'uDayFactor', 'uHorizonGlow', 'uNightFactor',
      'uCloudCover', 'uFogDensity','uVolume',
    ]) {
      this.locations[name] = gl.getUniformLocation(this.program, name);
    }

    this.skyLocations = {};
    for (const name of [
      'skyLut[0]', 'uVolume', 'uInvViewProj', 'uEye', 'uSunDir', 'uLightDir', 'uLightColor',
      'uSkyZenith', 'uSkyHorizon', 'uGroundBounce', 'uDayFactor',
      'uHorizonGlow', 'uNightFactor', 'uTime', 'uCloudCover', 'uFogDensity',
    ]) {
      this.skyLocations[name] = gl.getUniformLocation(this.skyProgram, name);
    }

    this.precipLocations = {
      uViewProj: gl.getUniformLocation(this.precipProgram, 'uViewProj'),
      uEye: gl.getUniformLocation(this.precipProgram, 'uEye'),
      uTime: gl.getUniformLocation(this.precipProgram, 'uTime'),
      uWindSpeed: gl.getUniformLocation(this.precipProgram, 'uWindSpeed'),
      uKind: gl.getUniformLocation(this.precipProgram, 'uKind'),
      uPrecipAmount: gl.getUniformLocation(this.precipProgram, 'uPrecipAmount'),
    };

    this.depthLocations = {
      color: gl.getAttribLocation(this.depthProgram, 'color'),
      ...Object.fromEntries(['wake','capture','diffuse','uHasColor','uTime','uWindAmp','uWindSpeed']
        .map(name => [name, gl.getUniformLocation(this.depthProgram, name)])),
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
    gl.uniform1i(this.locations.panorama, 5);
    gl.uniform1i(this.locations.shadowMap1, 6);
    gl.uniform1i(this.locations.uHeightMap, 7);
    gl.uniform1i(this.locations.uReflection, 8);
    gl.uniform1i(this.locations.fluxMap, 9);
    gl.uniform1i(this.locations.occlusionMap, 10);
    gl.uniform1i(this.locations.opaqueColor, 11);
    gl.uniform1i(this.locations.opaqueDepth, 12);
    gl.uniform1i(this.locations.pageAtlas,13);
    this.snapshot=new OpaqueSnapshot(gl);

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

  setHeightmap(hm) {
    const gl = this.gl;
    if (!gl || !hm) return;
    if (!this.heightMap) {
      this.heightMap = gl.createTexture();
    }
    gl.bindTexture(gl.TEXTURE_2D, this.heightMap);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, hm.size, hm.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, hm.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.heightMapMeta = hm;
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
      if (c.flux) gl.deleteTexture(c.flux);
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
    this.post?.allocate(d.width, d.height, this.temporalEnabled, this.temporalScale);
    this.renderStats.hdr = !!this.post?.isHdr;
    this.gl.viewport(0, 0, d.width, d.height);
  }

  mesh(mesh) {
    let data = this.buffers.get(mesh);
    if(data && data.revision!==mesh.revision){
      const gl=this.gl
      // Swap position buffers only on a new pose. Shadow and mirror
      // passes can upload first without consuming the previous pose.
      if(mesh.skinned && this.post?.history){
        if(!data.previousPosition){
          data.previousPosition=gl.createBuffer();
          this.bufferList.add(data.previousPosition);
          gl.bindBuffer(gl.ARRAY_BUFFER,data.previousPosition);
          gl.bufferData(gl.ARRAY_BUFFER,mesh.positions.byteLength,gl.DYNAMIC_DRAW);
        }
        [data.position,data.previousPosition]=[data.previousPosition,data.position];
        data.previousRevision=data.revision;
      }
      for(const key of ['position','normal']){
        gl.bindBuffer(gl.ARRAY_BUFFER,data[key])
        gl.bufferSubData(gl.ARRAY_BUFFER,0,mesh[key+'s'])
      }
      data.revision=mesh.revision
    }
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
    data.revision=mesh.revision;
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
    for (const key of ['position', 'previousPosition', 'normal', 'uv', 'color', 'indices']) {
      if (data[key] && this.bufferList.delete(data[key])) this.gl.deleteBuffer(data[key]);
    }
    this.buffers.delete(mesh);
  }

  releaseInstances(instances) {
    if (!instances || !this.gl) return;
    const batches = this.visibleBatches.get(instances);
    if (batches) {
      this.visibleBatches.delete(instances);
      for (const batch of Object.values(batches)) this.releaseInstances(batch.visible);
    }
    const buf = this.instanceBuffers.get(instances);
    if (!buf) return;
    if (this.bufferList.delete(buf)) this.gl.deleteBuffer(buf);
    this.instanceBuffers.delete(instances);
  }

  visibleInstances(entity, vp, key) {
    const { mesh, instances, material } = entity;
    let batches = this.visibleBatches.get(instances);
    if (!batches) this.visibleBatches.set(instances, batches = {});
    let batch = batches[key];
    if (batch?.mesh !== mesh) {
      if (batch) this.releaseInstances(batch.visible);
      batch = batches[key] = new InstanceVisibility(mesh, instances);
    }
    const wind = (material.windAmp ?? 0) * (this.atmosphere.windSpeed ?? 1);
    if (batch.update(vp, wind) && batch.count) {
      const buffer = this.instanceBuffers.get(batch.visible);
      if (buffer) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.visible, 0, batch.count * 8);
      }
    }
    return batch;
  }

  bindGeometry(mesh, locations, instances = null) {
    const gl = this.gl;
    const m = this.mesh(mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.position);
    gl.enableVertexAttribArray(locations.position);
    gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(locations.position, 0);

    if (locations.previousPosition >= 0) {
      gl.enableVertexAttribArray(locations.previousPosition);
      gl.vertexAttribPointer(locations.previousPosition,3,gl.FLOAT,false,0,0);
      gl.vertexAttribDivisor(locations.previousPosition,0);
    }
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
    gl.uniform4fv(locs['skyLut[0]'],sun.skyLut ?? darkSkyLut);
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

  pollGpuQueries() {
    const gl = this.gl;
    if (!this.timerExt) return;
    const disjoint = gl.getParameter(this.timerExt.GPU_DISJOINT_EXT);
    if (disjoint) {
      // A clock reset invalidates even queries whose results aren't available yet.
      for (const q of this.pendingQueries) gl.deleteQuery(q);
      this.pendingQueries.length = 0;
      this.renderStats.gpuMs = null;
      return;
    }
    while (this.pendingQueries.length > 0) {
      const q = this.pendingQueries[0];
      const available = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      if (!available) break;
      this.pendingQueries.shift();
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      this.renderStats.gpuMs = ns / 1e6;
      this.querySamples?.get(q)?.(ns/1e6);
      gl.deleteQuery(q);
    }
  }

  renderShadowCascade(scene, target, matrix, time) {
    const gl = this.gl;
    const key = target === this.shadowCascades[0] ? 'nearShadow' : 'farShadow';
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.8, 3.0);
    gl.useProgram(this.depthProgram);
    gl.uniform1i(this.depthLocations.capture, target.flux ? 1 : 0);
    if(scene.wake)gl.uniform4fv(this.depthLocations.wake,scene.wake);
    else gl.uniform4f(this.depthLocations.wake,0,0,0,0);
    gl.uniform1f(this.depthLocations.uTime, time);
    gl.uniform1f(this.depthLocations.uWindSpeed, this.atmosphere.windSpeed ?? 1);
    gl.uniformMatrix4fv(this.depthLocations.lightViewProjection, false, matrix);

    for (const e of scene.visible?.(matrix) ?? scene.entities.values()) {
      if (!e.mesh || !e.material || e.castShadow === false || e.material.water || e.material.alphaMode === 'BLEND' || e.material.transmission>0) continue;
      gl.uniform1f(this.depthLocations.uWindAmp, e.material.windAmp ?? 0);
      if (target.flux) {
        const base = e.bounceColor ?? e.material.baseColorFactor ?? [1,1,1];
        const diffuse = 1 - (e.material.metallicFactor ?? 0);
        gl.uniform3f(this.depthLocations.diffuse, base[0]*diffuse, base[1]*diffuse, base[2]*diffuse);
        gl.uniform1i(this.depthLocations.uHasColor, e.mesh.colors ? 1 : 0);
      }
      if (e.instances) {
        if (e.instances.length < 8) continue;
        if (e.bounds && !intersectsBoxFrustum(e.bounds.min, e.bounds.max, matrix)) continue;
        const batch = e.staticInstances ? this.visibleInstances(e, matrix, key) : null;
        const count = batch ? batch.count : e.instances.length / 8;
        const triangles = e.mesh.indices.length / 3;
        this.renderStats.shadowTrianglesSkipped += triangles * (e.instances.length / 8 - count);
        if (!count) continue;
        const m = this.bindGeometry(e.mesh, this.depthLocations, batch?.visible ?? e.instances);
        this.renderStats.shadowTriangles += triangles * count;
        gl.uniform1i(this.depthLocations.uInstanced, 1);
        gl.drawElementsInstanced(gl.TRIANGLES, m.count, m.indexType, 0, count);
      } else {
        const model = this.model(e);
        if (e.bounds && !e.modelMatrix && !e.position) {
          if (!intersectsBoxFrustum(e.bounds.min, e.bounds.max, matrix)) continue;
        } else if (!intersectsFrustum(e.mesh.positions, multiplyMat4(matrix, model))) {
          continue;
        }
        const m = this.bindGeometry(e.mesh, this.depthLocations, null);
        this.renderStats.shadowTriangles += m.count / 3;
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
    this.post?.invalidateHistory();
  }

  drawOpaque(scene, { projection, view, viewProjection, invViewProj, eye, sun, time, lightVP0, lightVP1, nearExtent, nearDepth, detail, mirrored, tabletop=false, motionCount=0 }) {
    const gl = this.gl;
    gl.clearColor(sun.horizon[0], sun.horizon[1], sun.horizon[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Sky dome
    gl.depthMask(false);
    gl.useProgram(this.skyProgram);
    gl.bindVertexArray(this.skyVao);
    gl.uniformMatrix4fv(this.skyLocations.uInvViewProj, false, invViewProj);
    gl.uniform1i(this.skyLocations.uVolume,this.atmosphere.volumetric ? 1 : 0);
    gl.uniform3fv(this.skyLocations.uEye, eye);
    this.uploadAtmosphereUniforms(this.skyLocations, sun, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.depthMask(true);

    const nextModels = !mirrored && this.post.history ? new WeakMap() : null;
    if (nextModels) {
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearBufferfv(gl.COLOR,1,new Float32Array(4));
    }
    // Main PBR / terrain / batched instanced foliage pass
    gl.useProgram(this.program);
    this.bindAtlas(scene.virtualAtlas)
    const blockers = scene.lightBlockers;
    gl.uniform1i(this.locations.blockerCount, blockers?.count ?? 0);
    if (blockers?.count) {
      gl.uniform4fv(this.locations['blockerCenter[0]'], blockers.centers);
      gl.uniform4fv(this.locations['blockerExtent[0]'], blockers.extents);
      gl.uniform3fv(this.locations['blockerColor[0]'], blockers.colors);
    }
    const flux = this.shadows && this.shadowCascades?.[0]?.flux;
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, flux || null);
    gl.uniform1i(this.locations.useBounce, flux ? 1 : 0);
    const probe=this.indirectLight && scene.probe
    const irradiance=probe?probe.sample(sun.activeLightDir,sun.lightColor.map(c=>c*(this.atmosphere.sunDim??1)),!flux,scene.probeBlockers,scene.lamps,sun.zenith):darkGrid
    gl.uniform4fv(this.locations['room[0]'],scene.room??emptyRoom)
    gl.uniform4fv(this.locations['probes[0]'],irradiance)
    this.renderStats.probes=probe ? probe.count : 0
    gl.uniform1i(this.locations.softShadows, this.renderStats.softShadows ? 1 : 0);
    gl.uniform2f(this.locations.shadowSpan, 2 * nearExtent, 2 * nearDepth);
    if (flux) gl.uniformMatrix4fv(this.locations.lightToWorld, false, invertMat4(lightVP0));
    gl.uniform1i(this.locations.uVolume,this.atmosphere.volumetric?1:0);
    gl.uniform1i(this.locations.uMirrored, mirrored);
    gl.uniform1i(this.locations.uPlanar, 0);
    gl.uniform1i(this.locations.tableCapture,tabletop);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, tabletop?this.post.targets.bloomB.tex:null);
    if(tabletop)gl.uniform2f(this.locations.uPixelSize,1/this.post.width,1/this.post.height);
    gl.uniformMatrix4fv(this.locations.projection, false, projection);
    gl.uniformMatrix4fv(this.locations.view, false, view);
    gl.uniformMatrix4fv(this.locations.lightVP0, false, lightVP0);
    gl.uniformMatrix4fv(this.locations.lightVP1, false, lightVP1);
    gl.uniform3fv(this.locations.eye, eye);
    gl.uniform1i(this.locations.shadowsEnabled, this.shadows && this.shadowCascades ? 1 : 0);
    gl.uniform1f(this.locations.uWindSpeed, this.atmosphere.windSpeed ?? 1.0);
    gl.uniform4fv(this.locations['ripples[0]'],scene.ripples??calmWater);
    if(scene.wake) gl.uniform4fv(this.locations.wake,scene.wake);
    else gl.uniform4f(this.locations.wake,0,0,0,0);
    gl.uniform1f(this.locations.uWaterLevel, mirrored && scene.tableMirror ? scene.tableMirror.min[1] : this.atmosphere.waterLevel ?? 0.0);
    gl.uniform1f(this.locations.uSnowDepth,this.atmosphere.snowDepth??0);
    gl.uniform1f(this.locations.uWetness, this.atmosphere.wetness ?? 0.0);
    gl.uniform1f(this.locations.uSunDim, this.atmosphere.sunDim ?? 1.0);
    gl.uniform1i(this.locations.uShaftFog, this.atmosphere.shaftFog && !mirrored ? 1 : 0);
    gl.uniform1i(this.locations.uApplyFog, this.fogEnabled ? 1 : 0);
    this.uploadAtmosphereUniforms(this.locations, sun, time);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowCascades?.[0]?.texture ?? null);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowCascades?.[1]?.texture ?? null);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.environment ?? null);
    gl.uniform1i(this.locations.hasPanorama, this.environment ? 1 : 0);

    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.heightMap ?? null);
    gl.uniform1i(this.locations.uHasHeightMap, this.heightMapMeta ? 1 : 0);
    if (this.heightMapMeta) {
      gl.uniform2f(this.locations.uHmCenter, this.heightMapMeta.centerX, this.heightMapMeta.centerZ);
      gl.uniform1f(this.locations.uHmSpan, this.heightMapMeta.span);
      gl.uniform1f(this.locations.uHmMinH, this.heightMapMeta.minH);
      gl.uniform1f(this.locations.uHmMaxH, this.heightMapMeta.maxH);
    }

    const propDist = scene.propDistance ?? detail?.propDistance ?? 225;
    let drawCalls = 1;
    let triangles = 1;
    let instances = 0;
    const candidates = scene.visible?.(viewProjection) ?? [...scene.entities.values()];
    let culled = scene.entities.size - candidates.length;
    const priorHull=nextModels && scene.wake?.slice();
    const waterEntities = [];
    const blendEntities = [];
    gl.uniform1f(this.locations.uOpacity, 1);

    for (const e of candidates) {
      if (!e.mesh || !e.material) continue;
      if (mirrored && (e.reflect === false || e.material.water || e.material.alphaMode === 'BLEND')) continue;
      if (e.material.water) {
        waterEntities.push(e);
        continue;
      }
      if (e.material.alphaMode === 'BLEND' || (!mirrored && e.material.transmission>0)) {
        blendEntities.push(e);
        continue;
      }
      gl.uniform1f(this.locations.motionGroup,e.motionGroup<=motionCount?e.motionGroup:0);
      gl.uniform1i(this.locations.facadeId,scene.virtualAtlas?(e.material.facadeId??-1):-1)
      gl.uniform4f(this.locations.optics,0,1,0,e.material.clearcoat??0);
      gl.uniform3f(this.locations.fabric,e.material.sheen??0,e.material.anisotropy??0,e.material.skin??0);
      const mode = surfaceMode(e.material);
      if (e.instances) {
        if (e.bounds && !intersectsBoxFrustum(e.bounds.min, e.bounds.max, viewProjection)) {
          culled++;
          continue;
        }
        const batch = e.staticInstances ? this.visibleInstances(e, viewProjection, mirrored ? 'mirror' : 'main') : null;
        const count = batch ? batch.count : e.instances.length / 8;
        if (!count) { culled++; continue; }
        const isImpostor = !!e.material.impostor;
        const m = this.bindGeometry(e.mesh, this.locations, batch?.visible ?? e.instances);
        const old = nextModels && this.post.models.get(e);
        if (old && old.instances === e.instances && old.mesh === e.mesh) {
          if(old.hull) gl.uniform4fv(this.locations.previousWake,old.hull);
          else gl.uniform4f(this.locations.previousWake,0,0,0,0);
          gl.uniform3f(this.locations.previousWind,old.time,old.speed,1);
          gl.uniformMatrix4fv(this.locations.previousMVP,false,this.post.previousVP);
        } else gl.uniform3f(this.locations.previousWind,0,0,0);
        nextModels?.set(e,{hull:priorHull,instances:e.instances,mesh:e.mesh,time,speed:this.atmosphere.windSpeed??1});
        gl.uniform1i(this.locations.uInstanced, 1);
        gl.uniform1i(this.locations.uHasColor, m.color ? 1 : 0);
        gl.uniform1i(this.locations.uSurfaceMode, mode);
        gl.uniform1i(this.locations.uUseDither, 1);
        gl.uniform1f(this.locations.uFadeInStart, isImpostor ? propDist * 0.72 : 0.0);
        gl.uniform1f(this.locations.uFadeInEnd, isImpostor ? propDist * 0.96 : 0.0);
        gl.uniform1f(this.locations.uFadeOutStart, isImpostor ? 390.0 : propDist * 0.74);
        gl.uniform1f(this.locations.uFadeOutEnd, isImpostor ? 490.0 : propDist);
        gl.uniform1f(this.locations.uWindAmp, e.material.windAmp ?? 0.0);
        gl.uniform1f(this.locations.uFoliageWrap, e.material.foliage ? 0.55 : 0.0);
        gl.uniform1i(this.locations.uSnowCap, e.material.snowCap ? 1 : 0);
        gl.uniform1f(this.locations.uOpacity, 1);
        gl.uniform1f(this.locations.uAlphaCutoff, 0.0);
        gl.uniform1f(this.locations.uNormalScale, 1.0);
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
        if (e.bounds && !e.modelMatrix && (!e.position || (e.position[0] === 0 && e.position[1] === 0 && e.position[2] === 0))) {
          if (!intersectsBoxFrustum(e.bounds.min, e.bounds.max, viewProjection)) {
            culled++;
            continue;
          }
        } else if (!intersectsFrustum(e.mesh.positions, multiplyMat4(viewProjection, model))) {
          culled++;
          continue;
        }
        const m = this.bindGeometry(e.mesh, this.locations, null);
        gl.uniform1i(this.locations.uInstanced, 0);
        gl.uniform1i(this.locations.uHasColor, m.color ? 1 : 0);
        gl.uniform1i(this.locations.uSurfaceMode, mode);
        gl.uniform1i(this.locations.uUseDither, 0);
        gl.uniform1f(this.locations.uWindAmp, 0.0);
        gl.uniform1f(this.locations.uFoliageWrap, e.material.foliage ? 0.55 : 0.0);
        gl.uniform1i(this.locations.uSnowCap, 0);
        gl.uniform1f(this.locations.uOpacity, e.material.alphaMode === 'MASK' ? (e.material.baseColorFactor?.[3] ?? 1) : 1);
        gl.uniform1f(this.locations.uAlphaCutoff, e.material.alphaMode === 'MASK' ? (e.material.alphaCutoff ?? 0.5) : 0.0);
        gl.uniform1f(this.locations.uNormalScale, e.material.normalScale ?? 1.0);
        if (nextModels) {
          const old = this.post.models.get(e);
          const same = old?.mvp && old.mesh === e.mesh;
          const animated = same && e.mesh.skinned && old.revision !== m.revision &&
            old.revision === m.previousRevision && m.previousPosition;
          if (animated) {
            gl.bindBuffer(gl.ARRAY_BUFFER, m.previousPosition);
            gl.vertexAttribPointer(this.locations.previousPosition,3,gl.FLOAT,false,0,0);
          }
          const valid = same && (animated || old.revision === m.revision);
          gl.uniformMatrix4fv(this.locations.previousMVP,false,valid ? old.mvp : new Float32Array(16));
          nextModels.set(e,{mesh:e.mesh,revision:m.revision,mvp:multiplyMat4(viewProjection,model)});
        }
        gl.uniformMatrix4fv(this.locations.model, false, model);
        gl.uniformMatrix3fv(this.locations.normalMatrix, false, normalMatrix3(model));
        if (mode !== 1) this.textures.bind(e.material, this.locations);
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

    if (nextModels) {
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      this.post.models = nextModels;
    }
    return { drawCalls, triangles, instances, culled, waterEntities, blendEntities };
  }

  bindAtlas(atlas){
    const gl=this.gl
    gl.activeTexture(gl.TEXTURE13)
    if(!atlas){
      if(this.atlasTexture)gl.deleteTexture(this.atlasTexture)
      this.atlasTexture=null
      return
    }
    if(!this.atlasTexture){
      this.atlasTexture=gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D,this.atlasTexture)
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,atlasWidth,atlasHeight)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    }else gl.bindTexture(gl.TEXTURE_2D,this.atlasTexture)
    atlas.flush((x,y,w,h,data)=>gl.texSubImage2D(gl.TEXTURE_2D,0,x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data))
  }

  render(scene, _alpha, metrics) {
    this.pollGpuQueries();
    const control = this.detailController ?? this.quality;
    if (this.adaptiveResolution) {
      const cost = adaptiveFrameCost(metrics, this.renderStats.gpuMs, control.targetFrameMs);
      if (control.update(cost)) this.resize();
    }
    const detail = this.detailController?.settings();
    const allowTrace = detail?.screenSpaceEnabled ?? true;
    this.renderStats.contactShadows = this.contactShadows && allowTrace;
    if (this.shadows && detail?.shadowSize && detail.shadowSize !== this.shadowSize) {
      this.createShadowTargets(detail.shadowSize);
    }
    const gl = this.gl;
    let query = null;
    if (this.timerExt && this.pendingQueries.length < 4) {
      query = gl.createQuery();
      if (query) gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, query);
    }

    const c = this.camera.pose ?? this.camera;
    const sun = computeSunState(this.atmosphere.hour ?? 15.2, this.atmosphere.azimuth ?? 232, this.atmosphere.physicalSky);
    const time = this.atmosphere.time ?? (this.elapsed += 1 / 60);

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

    const nearDepth = this.fogEnabled ? 190 : 40;
    const lightVP0 = buildSnappedLightVP(focusNear, sun.activeLightDir, nearExtent, this.shadowSize || 1024, nearDepth);
    const lightVP1 = buildSnappedLightVP(focusFar, sun.activeLightDir, farExtent, this.shadowSize || 1024, this.fogEnabled ? 260 : 60);

    this.renderStats.shadowTriangles = 0;
    this.renderStats.shadowTrianglesSkipped = 0;
    if (this.shadows && this.shadowCascades) {
      setReflectiveTarget(gl, this.shadowCascades[0], this.shadowSize, this.indirectLight);
      this.renderShadowCascade(scene, this.shadowCascades[0], lightVP0, time);
      this.renderShadowCascade(scene, this.shadowCascades[1], lightVP1, time);
    }

    this.renderStats.bounceSamples = this.shadows && this.shadowCascades?.[0]?.flux ? 16 : 0;
    this.renderStats.bounceBytes = this.renderStats.bounceSamples ? 4 * this.shadowSize ** 2 : 0;
    this.renderStats.softShadows = Boolean(this.shadows && this.shadowCascades && (this.softShadows || detail?.mode === 'ultra'));
    this.post.allocate(this.canvas.width, this.canvas.height, this.temporalEnabled, this.temporalScale);
    const projection = perspective(c.fov, this.canvas.width / this.canvas.height, 0.25, this.far);
    this.post.jitter(projection);
    const view = lookAt(c.position, c.target);
    const viewProjection = multiplyMat4(projection, view);
    const invViewProj = invertMat4(viewProjection);

    const common = { projection, sun, time, lightVP0, lightVP1, nearExtent, nearDepth, detail };
    const target = this.post.targets.bloomB;
    const level = scene.tableMirror?.min[1] ?? this.atmosphere.waterLevel ?? 0;
    const bounds = scene.tableMirror ?? (this.planarWater && scene.waterBounds);
    const region = bounds && c.position[1] > level && bounds.min[1] === level &&
      waterRegion(bounds, viewProjection, target.width, target.height);
    let reflected = null;
    if (region && this.post.bindReflection()) {
      const mirror = reflectedView(view, c.position, level);
      const vp = multiplyMat4(projection, mirror.view);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(...region);
      try {
        reflected = this.drawOpaque(scene, { ...common, ...mirror,
          viewProjection: croppedFrustum(vp, region, target.width, target.height),
          invViewProj: invertMat4(vp), mirrored: true });
      } finally {
        gl.disable(gl.SCISSOR_TEST);
      }
    }
    this.post.bindScene();
    let { drawCalls, triangles, instances, culled, waterEntities, blendEntities } =
      this.drawOpaque(scene, { ...common, view, viewProjection, invViewProj, eye: c.position, mirrored: false, tabletop:!!(scene.tableMirror && reflected),motionCount:c.velocities?.length??0 });
    this.renderStats.reflectionTriangles = reflected?.triangles ?? 0;
    this.renderStats.reflectionDraws = reflected?.drawCalls ?? 0;
    this.renderStats.reflectionPixels = reflected ? region[2] * region[3] : 0;
    if (reflected) {
      drawCalls += reflected.drawCalls;
      triangles += reflected.triangles;
      instances += reflected.instances;
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D, target.tex);
      gl.uniform2f(this.locations.uPixelSize, 1 / this.post.width, 1 / this.post.height);
    }
    const glass = blendEntities.some(e=>e.material.transmission>0);
    gl.activeTexture(gl.TEXTURE11);
    const traceWater=this.screenReflections && allowTrace && waterEntities.length>0;
    const capture=glass || traceWater;
    const captured=capture && this.snapshot.capture(this.post.targets.scene,this.post.isHdr);
    if(!capture && this.snapshot.fbo)this.snapshot.dispose();
    this.renderStats.transmission=glass && captured;
    this.renderStats.screenReflections=traceWater && captured;
    this.renderStats.reflectionCaptureFailed=traceWater && !captured;
    gl.uniform2f(this.locations.tracePlanes,this.renderStats.screenReflections ? .25 : 0,this.far);
    this.renderStats.internalSize=[this.post.width,this.post.height];
    this.renderStats.temporal=!!this.post.history;
    if(captured){
      gl.activeTexture(gl.TEXTURE11);
      gl.bindTexture(gl.TEXTURE_2D,this.snapshot.color);
      gl.activeTexture(gl.TEXTURE12);
      gl.bindTexture(gl.TEXTURE_2D,this.snapshot.depth);
      gl.uniformMatrix4fv(this.locations.opticsVP,false,viewProjection);
    }
    this.renderStats.blendedDraws=blendEntities.filter(e=>e.material.alphaMode==='BLEND').length;
    // Resolve water depth before depth-tested, non-writing glTF blends.
    if (waterEntities.length > 0 || blendEntities.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (this.post.history) {
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
        gl.uniformMatrix4fv(this.locations.previousMVP, false, new Float32Array(16));
      }
      gl.uniform1f(this.locations.motionGroup,0);
      gl.uniform1i(this.locations.facadeId,-1)
      gl.depthMask(true);
      for (const e of waterEntities) {
        gl.uniform1i(this.locations.uPlanar, reflected && !scene.tableMirror && e.material.planar ? 1 : 0);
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
      gl.uniform1i(this.locations.uPlanar, 0);
      gl.uniform1f(this.locations.uWindAmp, 0.0);
      // Transparent surfaces do not own depth, motion or classification.
      if (this.post.history) gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.colorMask(true,true,true,false);
      for (const e of backToFront(blendEntities,view)) {
        const mat=e.material;
        gl.depthMask(mat.alphaMode!=='BLEND');
        gl.uniform4f(this.locations.optics,captured ? mat.transmission??0:0,mat.ior??1.5,mat.thickness??0,mat.clearcoat??0);
        gl.uniform3f(this.locations.fabric,mat.sheen??0,mat.anisotropy??0,mat.skin??0);
        gl.uniform1f(this.locations.uFoliageWrap,0);
        gl.uniform1i(this.locations.uSnowCap,0);
        gl.uniform1f(this.locations.uNormalScale,mat.normalScale??1);
        const model = this.model(e);
        const m = this.bindGeometry(e.mesh, this.locations, null);
        gl.uniform1i(this.locations.uInstanced, 0);
        gl.uniform1i(this.locations.uHasColor, m.color ? 1 : 0);
        gl.uniform1i(this.locations.uSurfaceMode, 0);
        gl.uniform1i(this.locations.uUseDither, 0);
        gl.uniform1f(this.locations.uOpacity, mat.alphaMode==="BLEND" ? (mat.baseColorFactor?.[3]??1) : 1);
        gl.uniform1f(this.locations.uAlphaCutoff, 0.0);
        gl.uniformMatrix4fv(this.locations.model, false, model);
        gl.uniformMatrix3fv(this.locations.normalMatrix, false, normalMatrix3(model));
        this.textures.bind(e.material, this.locations);
        gl.uniform3fv(this.locations.baseColor, (e.material.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3));
        gl.uniform1f(this.locations.metallic, e.material.metallicFactor ?? 0);
        gl.uniform1f(this.locations.roughness, e.material.roughnessFactor ?? 0.85);
        gl.drawElements(gl.TRIANGLES, m.count, m.indexType, 0);
        drawCalls++;
        triangles += m.count / 3;
      }
      gl.colorMask(true,true,true,true);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // Dynamic weather precipitation pass (rain streaks / snowflakes)
    const precipAmount = this.atmosphere.precipitation ?? 0;
    const precipKind = this.atmosphere.precipKind === 'snow' ? 2 : this.atmosphere.precipKind === 'rain' ? 1 : 0;
    if (precipKind > 0 && precipAmount > 0.05) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(this.precipProgram);
      gl.bindVertexArray(this.skyVao);
      gl.uniformMatrix4fv(this.precipLocations.uViewProj, false, viewProjection);
      gl.uniform3fv(this.precipLocations.uEye, c.position);
      gl.uniform1f(this.precipLocations.uTime, time);
      gl.uniform1f(this.precipLocations.uWindSpeed, this.atmosphere.windSpeed ?? 1.0);
      gl.uniform1i(this.precipLocations.uKind, precipKind);
      gl.uniform1f(this.precipLocations.uPrecipAmount, precipAmount);
      const particleCount = Math.round((precipKind === 2 ? 900 : 1200) * precipAmount);
      gl.drawArrays(gl.POINTS, 0, particleCount);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      drawCalls++;
    }

    // Keep the radial bloom approximation for legacy skies. Physical
    // scattering and shadowed fog already integrate the solar lobe.
    const sunWorld = [
      c.position[0] + sun.sunDir[0] * 600,
      c.position[1] + sun.sunDir[1] * 600,
      c.position[2] + sun.sunDir[2] * 600,
    ];
    const sunScr = projectToScreen(sunWorld, viewProjection);
    const lookDir = [c.target[0] - c.position[0], c.target[1] - c.position[1], c.target[2] - c.position[2]];
    const lLen = Math.hypot(lookDir[0], lookDir[1], lookDir[2]) || 1;
    const sunAlign = Math.max(0, (lookDir[0] * sun.sunDir[0] + lookDir[1] * sun.sunDir[1] + lookDir[2] * sun.sunDir[2]) / lLen);
    const shaftStrength =
      sunScr && sun.sunDir[1] > -0.02 && this.fogEnabled && !this.atmosphere.shaftFog
        ? (1 - (sun.skyLut?.[3] ?? 0)) * Math.pow(sunAlign, 3.0) * (0.14 + sun.horizonGlow * 0.24) * (this.atmosphere.sunDim ?? 1.0)
        : 0.0;

    const bloomActive = this.detailController ? detail.bloomEnabled && this.bloomEnabled : this.bloomEnabled;
    const exposure = exposureScale(sun, this.atmosphere);
    this.post.compose({
      vp: viewProjection, inverse: invViewProj,
      contactLight: sun.activeLightDir, far: this.far,
      contactStrength: this.renderStats.contactShadows ? sun.dayFactor * (this.atmosphere.sunDim ?? 1) : 0,
      lens:lensFrame(c,this.canvas.width,this.canvas.height,.25,this.far),
      exposure,
      bloomEnabled: bloomActive,
      bloomThreshold: 1.05,
      bloomStrength: 0.24,
      fxaaEnabled: this.fxaaEnabled && !this.post.history,
      sunScreenPos: sunScr ? [sunScr[0], sunScr[1]] : [0.5, 0.7],
      shaftStrength,
      shaftTint: [1.0, 0.76 + sun.dayFactor * 0.14, 0.45 + sun.dayFactor * 0.3],
    });

    if (query) {
      gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      if(this.onGpuSample){
        this.querySamples??=new WeakMap();
        this.querySamples.set(query,this.onGpuSample);
      }
      this.pendingQueries.push(query);
    }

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

  // Context loss destroys every allocation. Old handles must never
  // be passed to delete* on the restored context.
  abandonContext() {
    this.observer?.disconnect();
    this.textures?.abandon();
    this.gl = null;
    this.canvas = null;
    this.bufferList.clear();
    this.contextAbandoned = true;
  }

  dispose() {
    if (this.contextAbandoned) return;
    this.observer?.disconnect();
    this.textures?.dispose();
    if(this.atlasTexture)this.gl.deleteTexture(this.atlasTexture)
    this.snapshot?.dispose();
    this.post?.dispose();
    this.setEnvironment(null);
    this.releaseShadowTargets();
    if (this.heightMap && this.gl) this.gl.deleteTexture(this.heightMap);
    this.heightMap = null;
    if (this.gl) {
      for (const q of this.pendingQueries) this.gl.deleteQuery(q);
    }
    this.pendingQueries = [];
    this.buffers = new WeakMap();
    this.instanceBuffers = new WeakMap();
    this.visibleBatches = new WeakMap();
    const gl = this.gl;
    if (gl) {
      for (const b of this.bufferList) gl.deleteBuffer(b);
      if (this.skyVao) gl.deleteVertexArray(this.skyVao);
      if (this.program) gl.deleteProgram(this.program);
      if (this.depthProgram) gl.deleteProgram(this.depthProgram);
      if (this.skyProgram) gl.deleteProgram(this.skyProgram);
      if (this.precipProgram) gl.deleteProgram(this.precipProgram);
    }
    this.bufferList = new Set();
    this.gl = null;
    this.canvas = null;
  }
}
