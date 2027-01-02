/**
 * Physically inspired atmospheric sky, sun/moon ephemeris, and GLSL sky/fog code.
 * Shared across the background sky dome, PBR ambient IBL fallback, water reflections, and aerial perspective.
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export const TIME_PRESETS = Object.freeze({
  dawn: 6.25,
  morning: 8.5,
  noon: 12.6,
  golden: 17.35,
  dusk: 18.45,
  night: 23.0,
});

// Relative optical path through a sea-level atmosphere (Kasten–Young).
// Integrate single scattering over equal optical-depth segments. Vertical
// Rayleigh depths approximate 680, 550 and 440 nm. Aerosol depth is grey.
export function daylight(sine) {
  const elevation=Math.asin(clamp(sine,0,1))*180/Math.PI;
  const mass=1/(clamp(sine,0,1)+.50572*(elevation+6.07995)**-1.6364);
  const rayleigh=[.046,.11,.265], aerosol=.055;
  const direct=rayleigh.map(r=>Math.exp(-(r+aerosol)*mass));
  function scattered(viewMass){
    return rayleigh.map(r=>{
      const tau=r+aerosol;
      let sum=0;
      for(let i=0;i<8;i++){
        const f=(i+.5)/8;
        sum+=Math.exp(-tau*(viewMass*f+mass*(1-f)));
      }
      return sum/8*viewMass*(r+.25*aerosol)*2.15;
    });
  }
  return {direct, zenith:scattered(1), horizon:scattered(8)};
}

/**
 * Compute normalized sun direction, light color, zenith/horizon sky colors, and fog tint
 * for a 24-hour clock time (hours in [0, 24)).
 */
export function computeSunState(hour = 17.1, azimuthDeg = 232, physical = false) {
  const h = ((hour % 24) + 24) % 24;
  // Sunrise ~6:00, solar noon ~12:00, sunset ~18:00.
  const dayAngle = ((h - 6) / 12) * Math.PI;
  const elevationRad = Math.sin(dayAngle) * 1.12; // max ~64 deg
  const azimuthRad = (azimuthDeg * Math.PI) / 180 + Math.cos(dayAngle) * 0.55;

  const cosE = Math.cos(elevationRad);
  const sinE = Math.sin(elevationRad);
  const dir = [Math.cos(azimuthRad) * cosE, sinE, Math.sin(azimuthRad) * cosE];
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const sunDir = [dir[0] / len, dir[1] / len, dir[2] / len];

  // Elevation factors
  const dayFactor = smoothstep(-0.08, 0.24, sinE);
  const horizonGlow = Math.exp(-Math.pow((sinE - 0.04) / 0.16, 2));
  const nightFactor = 1 - smoothstep(-0.18, 0.02, sinE);

  // Sun color (warm golden-orange near horizon -> crisp warm white at zenith)
  const sunWarm = mix3([1.0, 0.42, 0.16], [1.0, 0.96, 0.89], smoothstep(0.02, 0.46, sinE));
  const sunIntensity = mix(0.0, 3.65, smoothstep(-0.04, 0.22, sinE));
  const sunColor = [sunWarm[0] * sunIntensity, sunWarm[1] * sunIntensity, sunWarm[2] * sunIntensity];

  // Cool moonlight fallback when sun is below horizon
  const moonDir = [-sunDir[0], Math.max(0.18, -sunDir[1]), -sunDir[2]];
  const mLen = Math.hypot(moonDir[0], moonDir[1], moonDir[2]) || 1;
  const activeDir = sinE > -0.02 ? sunDir : [moonDir[0] / mLen, moonDir[1] / mLen, moonDir[2] / mLen];
  const moonColor = [0.22 * nightFactor, 0.31 * nightFactor, 0.48 * nightFactor];
  const lightColor = sinE > -0.02 ? sunColor : moonColor;

  // Sky dome colors in linear HDR-like range (rich filmic contrast under ACES)
  const zenithDay = [0.055, 0.19, 0.62];
  const zenithGolden = [0.06, 0.13, 0.36];
  const zenithNight = [0.005, 0.012, 0.036];
  const zenith = mix3(
    zenithNight,
    mix3(zenithDay, zenithGolden, horizonGlow * 0.78),
    dayFactor,
  );

  const horizonDay = [0.36, 0.56, 0.79];
  const horizonGolden = [0.95, 0.44, 0.18];
  const horizonNight = [0.018, 0.032, 0.068];
  const horizon = mix3(
    horizonNight,
    mix3(horizonDay, horizonGolden, horizonGlow * 0.92),
    smoothstep(-0.14, 0.14, sinE),
  );

  const groundBounce = mix3(
    [0.01, 0.016, 0.024],
    [0.11, 0.13, 0.095],
    dayFactor,
  );

  // Automatic gentle exposure adaptation (brighter at night, crisp at golden/noon)
  const exposure = mix(2.05, 0.88, smoothstep(-0.08, 0.28, sinE));

  if (physical && sinE>0) {
    const air=daylight(sinE);
    const blend=smoothstep(0,.1,sinE);
    for(let k=0;k<3;k++){
      lightColor[k]=mix(lightColor[k],sunIntensity*air.direct[k],blend);
      zenith[k]=mix(zenith[k],air.zenith[k],blend);
      horizon[k]=mix(horizon[k],air.horizon[k],blend);
    }
  }

  return {
    hour: h,
    elevationRad,
    sunDir,
    activeLightDir: activeDir,
    lightColor,
    sunIntensity,
    zenith,
    horizon,
    groundBounce,
    dayFactor,
    horizonGlow,
    nightFactor,
    exposure,
  };
}

/**
 * GLSL snippet providing procedural atmospheric scattering, sun disc, drifting fBM clouds,
 * subtle starfield at night, and exponential height fog with Mie sun in-scattering.
 */
export const skyShaderChunk = `
uniform vec3 uSunDir;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uGroundBounce;
uniform float uDayFactor;
uniform float uHorizonGlow;
uniform float uNightFactor;
uniform float uTime;
uniform float uCloudCover;
uniform float uFogDensity;
uniform bool uVolume;

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float skyFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * skyNoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

vec3 sampleAtmosphere(vec3 d, bool includeDiscAndClouds) {
  vec3 dir = normalize(d);
  float elev = max(dir.y, 0.0);
  float horizonBand = pow(1.0 - elev, 3.6);

  // Rayleigh gradient + warm horizon belt
  vec3 sky = mix(uSkyZenith, uSkyHorizon, horizonBand);

  // Smooth ground hemisphere blend right at horizon to avoid seams.
  if (dir.y < 0.0) {
    float g = smoothstep(0.0, 0.35, -dir.y);
    sky = mix(uSkyHorizon, uGroundBounce, g);
  }

  // Henyey-Greenstein Mie forward scattering glow around the sun
  float mu = max(dot(dir, uSunDir), 0.0);
  float g = 0.78;
  float hg = (1.0 - g * g) / (4.0 * 3.14159265 * pow(max(1.0 + g * g - 2.0 * g * mu, 0.02), 1.5));
  vec3 mieTint = mix(vec3(1.0, 0.5, 0.2), vec3(1.0, 0.94, 0.82), smoothstep(0.05, 0.5, uSunDir.y));
  sky += mieTint * hg * (0.34 + uHorizonGlow * 0.72) * smoothstep(-0.18, 0.1, uSunDir.y);

  if (includeDiscAndClouds) {
    // Crisp sun disc with atmospheric limb glow
    float sunDisc = smoothstep(0.99935, 0.99982, dot(dir, uSunDir));
    sky += mieTint * sunDisc * 22.0 * smoothstep(-0.04, 0.08, uSunDir.y);

    // Subtle moon disc + starfield during twilight/night
    if (uNightFactor > 0.02 && dir.y > 0.01) {
      vec3 moonDir = normalize(vec3(-uSunDir.x, max(0.18, -uSunDir.y), -uSunDir.z));
      float moonDisc = smoothstep(0.9991, 0.9995, dot(dir, moonDir));
      sky += vec3(0.85, 0.92, 1.05) * moonDisc * 2.4 * uNightFactor;

      vec2 starCell = floor(dir.xz / max(dir.y, 0.15) * 140.0);
      float starRand = skyHash(starCell);
      if (starRand > 0.9955) {
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.2 + starRand * 120.0);
        sky += vec3(0.85, 0.9, 1.0) * (starRand - 0.9955) * 420.0 * twinkle * uNightFactor * smoothstep(0.02, 0.28, dir.y);
      }
    }

    // High-altitude wispy cirrus clouds catching distant sunlight
    if (dir.y > 0.04) {
      vec2 cirrusUv = dir.xz / (dir.y + 0.25) * 0.95 + vec2(uTime * 0.006, -uTime * 0.003);
      float cir = skyFbm(cirrusUv * vec2(1.0, 2.6));
      float cirMask = smoothstep(0.56, 0.86, cir) * (0.22 + 0.26 * uCloudCover) * smoothstep(0.04, 0.22, dir.y);
      vec3 cirCol = mix(uSkyHorizon, uLightColor * 0.45 + vec3(0.55), 0.55);
      sky = mix(sky, cirCol, cirMask * 0.5);
    }

    // Layered sculpted drifting cumulus clouds with shaded slate bases & warm sunlit rims
    if (!uVolume && dir.y > 0.02 && uCloudCover > 0.01) {
      vec2 cloudUv = dir.xz / (dir.y + 0.14) * 1.65;
      vec2 drift = vec2(uTime * 0.016, uTime * 0.007);
      float n1 = skyFbm(cloudUv + drift);
      float n2 = skyFbm(cloudUv * 2.35 - drift * 1.3 + vec2(n1 * 1.1));
      float density = smoothstep(0.92 - uCloudCover * 0.72, 0.96 - uCloudCover * 0.24, n1 * 0.74 + n2 * 0.36);

      vec2 sunStep = normalize(uSunDir.xz + vec2(1e-4)) * 0.11;
      float nSun = skyFbm(cloudUv + drift + sunStep);
      float selfShadow = clamp(1.0 - (nSun - n1) * 3.8, 0.16, 1.2);
      float heightTint = smoothstep(0.35, 0.85, n1);

      vec3 cloudShadow = mix(uSkyZenith, uSkyHorizon, 0.22) * (0.48 + 0.2 * (1.0 - uCloudCover * 0.45));
      vec3 cloudLit = mix(cloudShadow, uSkyHorizon * 0.95 + uLightColor * 0.42, selfShadow * (0.45 + 0.55 * heightTint));
      cloudLit += mieTint * pow(mu, 5.0) * 0.9 * (1.0 - density * 0.45);
      float fadeHorizon = smoothstep(0.02, 0.19, dir.y);
      sky = mix(sky, cloudLit, density * fadeHorizon * 0.92);
    }
  }

  return sky;
}

vec3 applyAerialFog(vec3 color, vec3 worldPos, vec3 eyePos) {
  vec3 toFrag = worldPos - eyePos;
  float dist = length(toFrag);
  if (dist < 0.001) return color;
  vec3 dir = toFrag / dist;

  // Height-based exponential optical depth
  // Integrate exp(-height/H) along the view segment, including sea-level crossings.
  float low = min(worldPos.y,eyePos.y);
  float high = max(worldPos.y,eyePos.y);
  float a = max(low,0.);
  float b = max(high,0.);
  float integral = a-low-(b-high)+(exp(-.026*a)-exp(-.026*b))/.026;
  float meanDensity = high-low < .01 ? exp(-.026*a) : integral/(high-low);
  float opticalDepth = dist*uFogDensity*(.38+.62*meanDensity);
  float fogAmount = 1.-exp(-opticalDepth);
  fogAmount = clamp(fogAmount, 0.0, 0.95);

  vec3 fogBase = mix(uSkyHorizon, uSkyZenith, 0.16);
  float sunScatter = pow(max(dot(dir, uSunDir), 0.0), 5.0);
  vec3 scatterTint = mix(vec3(1.0, 0.52, 0.22), vec3(1.0, 0.93, 0.82), smoothstep(0.05, 0.5, uSunDir.y));
  vec3 fogColor = fogBase + scatterTint * sunScatter * (0.32 + uHorizonGlow * 0.52) * smoothstep(-0.1, 0.15, uSunDir.y);

  return mix(color, fogColor, fogAmount);
}
`;
