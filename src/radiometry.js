// Analytic split-sum environment BRDF. The view angle matters even when
// the light source is behind the viewer. Both languages use linear RGB.
export function environmentWeight(gpu) {
  const v = gpu ? 'vec4f' : 'vec4';
  return `
  ${gpu ? 'let' : v} fit = rough * ${v}(-1.0, -0.0275, -0.572, 0.022) + ${v}(1.0, 0.0425, 1.04, -0.04);
  ${gpu ? 'let' : 'float'} a004 = min(fit.x * fit.x, exp2(-9.28 * nv)) * fit.x + fit.y;
  ${gpu ? 'let' : 'vec2'} ab = ${gpu ? 'vec2f' : 'vec2'}(-1.04, 1.04) * a004 + fit.zw;
  ${gpu ? 'let' : 'vec3'} specWeight = clamp(f0 * ab.x + ab.y, ${gpu ? 'vec3f(0.), vec3f(1.)' : '0., 1.'});
  `;
}

// Threshold luminance once and apply the same gain to all channels.
// Per-channel thresholds change the hue of warm light sources.
export function bloomSample(gpu) {
  const v = gpu ? 'vec3f' : 'vec3';
  const scalar = gpu ? 'let' : 'float';
  return `
  ${scalar} threshold = ${gpu ? '1.05' : 'uThreshold'};
  ${scalar} luma = dot(c, ${v}(0.2126, 0.7152, 0.0722));
  ${scalar} soft = clamp((luma - threshold) / max(threshold * 0.75, 0.001), 0.0, 1.0);
  ${gpu ? 'let' : v} bloom = min(c * (soft * soft), ${v}(12.0));
  `;
}
