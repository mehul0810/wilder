// A small set of artist-authored boxes approximates nearby blockers. Keep
// storage fixed and allow animated contacts to update without allocating.
export const maxBlockers = 12;

export class LightBlockers {
  count = 0;
  centers = new Float32Array(4 * maxBlockers);
  extents = new Float32Array(4 * maxBlockers);
  colors = new Float32Array(3 * maxBlockers);

  add(center, size, reach, strength, color = [0, 0, 0]) {
    if (this.count >= maxBlockers)
      throw new RangeError('Light blocker budget exceeded');
    if (
      [center, size, color].some(
        (v) => v.length !== 3 || !v.every(Number.isFinite),
      ) ||
      !size.every((v) => v > 0) ||
      !Number.isFinite(reach) ||
      reach <= 0 ||
      !(strength >= 0 && strength <= 1) ||
      color.some((v) => v < 0 || v > 1)
    )
      throw new RangeError('Invalid light blocker');
    const index = this.count++;
    this.centers.set([...center, reach], 4 * index);
    this.extents.set([...size.map((v) => v / 2), strength], 4 * index);
    this.colors.set(color, 3 * index);
    return this.centers.subarray(4 * index, 4 * index + 3);
  }
}

export const localLight = `
uniform int blockerCount;
uniform vec4 blockerCenter[${maxBlockers}];
uniform vec4 blockerExtent[${maxBlockers}];
uniform vec3 blockerColor[${maxBlockers}];

// Approximate the angular coverage of nearby surfaces with a finite falloff.
// Attenuate sky light only. Cascaded shadows already handle the direct beam.
vec3 localIrradiance(vec3 p, vec3 n, vec3 l, inout float ao) {
  vec3 bounce = vec3(0.);
  for (int i = 0; i < blockerCount; ++i) {
    vec3 delta = blockerCenter[i].xyz - p;
    vec3 halfSize = blockerExtent[i].xyz;
    vec3 nearest = delta - clamp(delta, -halfSize, halfSize);
    float reach = blockerCenter[i].w;
    float d2 = dot(nearest,nearest);
    if (d2 >= reach*reach) continue;
    // Bias the sample into the box to handle grazing contact at the floor.
    vec3 dir = nearest + clamp(delta, -halfSize, halfSize) * 0.35;
    float facing = max(dot(dir,n),0.) * inversesqrt(max(0.00001,dot(dir,dir)));
    float weight = blockerExtent[i].w * facing * (1. - smoothstep(0.,reach,sqrt(d2)));
    ao *= 1. - weight;
    bounce += weight * blockerColor[i] * max(0., dot(-dir,l)) * inversesqrt(max(0.00001,dot(dir,dir)));
  }
  return bounce;
}`;
