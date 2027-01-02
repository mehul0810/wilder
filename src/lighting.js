import { skyShaderChunk } from './sky.js';

export const lighting = `
const float PI = 3.14159265;
uniform sampler2D panorama;
uniform bool hasPanorama;
${skyShaderChunk}

vec3 radiance(vec3 d, float level) {
  if (!hasPanorama) {
    // The sharp aerosol lobe belongs in polished reflections only.
    float blur = min(1.,level*.2) * skyLut[0].w;
    if (blur >= 1.) return skyDiffuse(d);
    vec3 sky = sampleAtmosphere(d, false);
    return blur > 0. ? mix(sky, skyDiffuse(d), blur) : sky;
  }
  vec2 uv = vec2(0.5 + atan(d.z, d.x + 1e-8) / (2.0 * PI), 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
  return textureLod(panorama, uv, level).rgb;
}

// Cook-Torrance with GGX distribution, correlated Smith visibility, Schlick Fresnel.
vec3 shadeEx(vec3 N, vec3 V, vec3 L, vec3 lightColor, vec3 albedo, float metal, float rough, float shadow, float ao) {
  vec3 H = normalize(V + L);
  float nv = max(dot(N, V), 0.001);
  float rawNl = dot(N, L);
  float nl = max(rawNl, 0.0);
  float nh = clamp(dot(N, H), 0.0, 1.0);
  float vh = clamp(dot(V, H), 0.0, 1.0);
  rough = clamp(rough, 0.06, 1.0);
  float a2 = rough * rough * rough * rough;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * d * d);
  float G = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-6);
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
  vec3 diffuse = albedo * (1.0 - metal);
  vec3 direct = ((1.0 - F) * diffuse / PI + D * G * F) * lightColor * nl * shadow;

  // Analytic approximation to the integrated split-sum environment BRDF.
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  vec3 specWeight = clamp(f0 * ab.x + ab.y, 0.0, 1.0);
  float ambientScale = 0.62 * ao;
  vec3 envDiffuse = (1.0 - specWeight) * diffuse * radiance(N, 6.0) * ambientScale;
  vec3 R = reflect(-V,N);
  vec3 envSpec = specWeight * roomRadiance(worldPosition,R,rough,radiance(R,rough*5.)) * (0.72 + 0.28 * ao);
  return direct + envDiffuse + envSpec;
}

vec3 shade(vec3 N, vec3 V, vec3 L, vec3 albedo, float metal, float rough, float shadow) {
  return shadeEx(N, V, L, uLightColor, albedo, metal, rough, shadow, 1.0);
}
`;
