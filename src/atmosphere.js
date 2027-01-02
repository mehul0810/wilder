// Spherical, sea-level single scattering. Distances and density scale
// heights are in kilometres. Optical depths are vertical columns for
// red, green and blue. Ozone absorbs mostly in the green Chappuis band.
const planet = 6371,
  shell = 80,
  top = planet + shell;
const molecular = [0.046, 0.11, 0.265],
  ozone = [0.01, 0.035, 0.002];
const aerosol = 0.055,
  aerosolAlbedo = 0.9;
const views = 12,
  sunSteps = 256,
  heights = 64;
// Direct light uses irradiance. The phase functions have unit spherical
// mean, so convert irradiance to radiance with 1/(4 pi). Reserve one stop
// of sky exposure for this single-scattering model. The existing probes,
// fog and diffuse materials are calibrated separately in scene units.
export const solarIrradiance = 3.65;
const solarGain = (2 * solarIrradiance) / (4 * Math.PI);
const ambientGain = 2.15 / solarGain;
const mieG = 0.76;
export const skyLutVectors = views * 2;
export const darkSkyLut = new Float32Array(skyLutVectors * 4);

function column(radius, sine, n, visit) {
  // Quadratic spacing resolves the dense layer nearest the observer,
  // even for tangent rays that travel more than 1000 km.
  const along = radius * sine;
  const distance =
    Math.sqrt((top - radius) * (top + radius) + along * along) - along;
  let start = 0;
  for (let i = 1; i <= n; i++) {
    const end = distance * (i / n) ** 2;
    const ds = end - start,
      mid = start + ds * 0.5;
    const h = Math.sqrt(radius * radius + mid * (mid + 2 * along)) - planet;
    visit(
      h,
      (ds * Math.exp(-h / 8)) / 8,
      (ds * Math.exp(-h / 1.2)) / 1.2,
      (ds * Math.max(0, 1 - Math.abs(h - 25) / 15)) / 15,
    );
    start = end;
  }
}

function solarTransmission(altitude, sine, out, offset) {
  let r = 0,
    m = 0,
    o = 0;
  column(planet + altitude, sine, 24, (_, dr, dm, dOzone) => {
    r += dr;
    m += dm;
    o += dOzone;
  });
  for (let k = 0; k < 3; k++)
    out[offset + k] = Math.exp(
      -(molecular[k] * r + aerosol * m + ozone[k] * o),
    );
}

// Cosine-convolve the visible sky into second-order spherical harmonics.
// x points toward the sun's azimuth and y points up. Reflection symmetry
// about that plane removes all terms odd in z, leaving six RGB vectors.
// The order-2 approximation to the cosine kernel divided by pi is (1 + 2 cos + 5/4 P2(cos))/(4 pi).
function projectDiffuse(table, sine) {
  const rows = 24,
    cols = 16;
  const sunX = Math.sqrt(1 - sine * sine);
  const sh = new Float64Array(18);
  for (let row = 0; row < rows; row++) {
    // Match the shader's quadratic altitude grid. The solid angle
    // Jacobian is 2*t, integrated over both halves of the sky.
    const t = (row + 0.5) / rows,
      y = t * t;
    const p = t * (views - 1),
      i = Math.floor(p),
      f = p - i;
    const sample = (offset) =>
      table[8 * i + offset] * (1 - f) + table[8 * i + offset + 8] * f;
    for (let col = 0; col < cols; col++) {
      const x = Math.sqrt(1 - y * y) * Math.cos(((col + 0.5) * Math.PI) / cols);
      const z2 = 1 - x * x - y * y,
        mu = sunX * x + sine * y;
      const ray = 0.75 * (1 + mu * mu);
      const haze = (1 - mieG * mieG) / (1 + mieG * mieG - 2 * mieG * mu) ** 1.5;
      for (let k = 0; k < 3; k++) {
        const weight =
          ((ray * sample(k) + haze * sample(k + 4)) * t) / (rows * cols);
        sh[k] += weight * (1 + 0.625 * (3 * z2 - 1));
        sh[k + 3] += weight * 2 * x;
        sh[k + 6] += weight * 2 * y;
        sh[k + 9] += weight * 1.875 * (x * x - z2);
        sh[k + 12] += weight * 1.875 * (y * y - z2);
        sh[k + 15] += weight * 3.75 * x * y;
      }
    }
  }
  for (let j = 0; j < sh.length; j++) table[19 + j * 4] = sh[j];
}

function integrate(sine) {
  const table = new Float32Array(darkSkyLut.length);
  // Approximate the solar elevation as constant along the view path,
  // allowing all views to reuse one profile of sunlight vs altitude.
  const sunlight = new Float32Array((heights + 1) * 3);
  for (let i = 0; i <= heights; i++)
    solarTransmission(shell * (i / heights) ** 2, sine, sunlight, 3 * i);
  for (let i = 0; i < views; i++) {
    const throughput = [1, 1, 1];
    const offset = i * 8;
    column(planet, (i / (views - 1)) ** 2, 32, (height, dr, dm, dOzone) => {
      const h = Math.sqrt(height / shell) * heights,
        j = Math.floor(h),
        f = h - j;
      for (let k = 0; k < 3; k++) {
        const ray = molecular[k] * dr,
          haze = aerosol * dm;
        const opticalDepth = ray + haze + ozone[k] * dOzone;
        if (opticalDepth === 0) continue;
        const loss = -Math.expm1(-opticalDepth);
        const light =
          sunlight[3 * j + k] * (1 - f) + sunlight[3 * j + 3 + k] * f;
        const energy =
          (solarGain * light * throughput[k] * loss) / opticalDepth;
        table[offset + k] += energy * ray;
        table[offset + 4 + k] += energy * haze * aerosolAlbedo;
        throughput[k] *= 1 - loss;
      }
    });
  }
  // Fourth channels carry the mix weight, direct solar tint, and SH.
  for (let k = 0; k < 3; k++) table[7 + k * 4] = sunlight[k];
  projectDiffuse(table, sine);
  return table;
}

// Two adjacent solar elevations suffice for a moving sun. The per-frame
// result never aliases cached data, including at exact bucket boundaries.
// Alternate even and odd indices to retain the shared endpoint in
// either direction, including descending sun angles in the afternoon.
const cache = [];
function lookup(index) {
  const slot = index % 2;
  if (cache[slot]?.index !== index)
    cache[slot] = { index, table: integrate(index / sunSteps) };
  return cache[slot].table;
}

export function daylight(sine) {
  const elevation = Math.max(0, Math.min(1, sine));
  const x = elevation * sunSteps;
  const i = Math.min(sunSteps - 1, Math.floor(x)),
    f = x - i;
  const low = lookup(i),
    high = lookup(i + 1);
  const skyLut = new Float32Array(low.length);
  for (let j = 0; j < low.length; j++)
    skyLut[j] = low[j] + (high[j] - low[j]) * f;
  skyLut[3] = 1;
  const direct = [skyLut[7], skyLut[11], skyLut[15]];
  // Keep subdued, azimuth-independent haze for fog, probes and clouds.
  // Surface diffuse lighting uses the cosine projection above.
  const ambient = (offset) =>
    [0, 1, 2].map(
      (k) => ambientGain * (skyLut[offset + k] + 0.25 * skyLut[offset + 4 + k]),
    );
  return {
    direct,
    zenith: ambient(8 * (views - 1)),
    horizon: ambient(0),
    skyLut,
  };
}

// Rayleigh and Henyey-Greenstein (g=0.76) with unit spherical mean.
// solarGain includes the common incident-radiance / 4 pi factor.
export function atmosphereShader(
  gpu,
  source = 'frame.skyLut',
  light = 'frame.lightDir.xyz',
) {
  const lut = gpu ? source : 'skyLut',
    sun = gpu ? light : 'uSunDir';
  const v = gpu ? 'vec3f' : 'vec3',
    decl = gpu ? 'let' : v,
    scalar = gpu ? 'let' : 'float';
  const sh = (i) =>
    `${v}(${[0, 1, 2].map((c) => `${lut}[${4 + i * 3 + c}].w`).join(',')})`;
  const last = views - 1;
  return `
${gpu ? 'fn skyDiffuse(n:vec3f)->vec3f' : 'vec3 skyDiffuse(vec3 n)'}{
  ${scalar} x=dot(n.xz,${sun}.xz)/max(length(${sun}.xz),.0001);
  ${scalar} y=n.y;
  ${decl} irradiance=${sh(0)}+${sh(1)}*x+${sh(2)}*y+
    ${sh(3)}*(x*x)+${sh(4)}*(y*y)+${sh(5)}*(x*y);
  return max(${v}(0.),irradiance)*${ambientGain.toFixed(6)};
}
${gpu ? 'fn skyRadiance(dir:vec3f, fallback:vec3f)->vec3f' : 'vec3 skyRadiance(vec3 dir, vec3 fallback)'}{
  ${scalar} amount=${lut}[0].w*smoothstep(-.12,0.,dir.y);
  if(amount<=0.){return fallback;}
  ${scalar} x=sqrt(clamp(dir.y,0.,1.))*${last}.;
  ${gpu ? 'let i=min(i32(x)' : 'int i=min(int(x)'},${last - 1});
  ${scalar} f=x-${gpu ? 'f32' : 'float'}(i);
  ${decl} ray=mix(${lut}[2*i].rgb,${lut}[2*i+2].rgb,f);
  ${decl} haze=mix(${lut}[2*i+1].rgb,${lut}[2*i+3].rgb,f);
  ${scalar} mu=clamp(dot(dir,${sun}),-1.,1.);
  ${scalar} phase=${(1 - mieG * mieG).toFixed(6)}/pow(${(1 + mieG * mieG).toFixed(6)}-${2 * mieG}*mu,1.5);
  return mix(fallback,.75*(1.+mu*mu)*ray+phase*haze,amount);
}
${gpu ? 'fn solarDisc(mu:f32, fallback:vec3f)->vec3f' : 'vec3 solarDisc(float mu, vec3 fallback)'}{
  ${decl} tint=${v}(${lut}[1].w,${lut}[2].w,${lut}[3].w);
  return mix(fallback,tint*22.*smoothstep(.99996,.999995,mu),${lut}[0].w);
}`;
}
