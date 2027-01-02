import { intersectsBoxFrustum } from './frustum.js';

export function measureInstances(mesh) {
  let radius = 0,
    bottom = Infinity,
    top = -Infinity;
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    radius = Math.max(radius, Math.hypot(p[i], p[i + 2]));
    bottom = Math.min(bottom, p[i + 1]);
    top = Math.max(top, p[i + 1]);
  }
  return { radius, bottom, top };
}

// Conservative world bounds for one immutable batch. Account for every
// yaw and the strongest bend in the weather cycle before indexing the tile.
export function instanceBounds(
  mesh,
  instances,
  maxWind,
  shape = measureInstances(mesh),
) {
  const { radius, bottom, top } = shape;
  const extent = radius + Math.max(top, 0) * 0.27 * Math.abs(maxWind);
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < instances.length; i += 8) {
    const scale = instances[i + 3],
      r = extent * Math.abs(scale);
    min[0] = Math.min(min[0], instances[i] - r);
    min[1] = Math.min(
      min[1],
      instances[i + 1] + Math.min(bottom * scale, top * scale),
    );
    min[2] = Math.min(min[2], instances[i + 2] - r);
    max[0] = Math.max(max[0], instances[i] + r);
    max[1] = Math.max(
      max[1],
      instances[i + 1] + Math.max(bottom * scale, top * scale),
    );
    max[2] = Math.max(max[2], instances[i + 2] + r);
  }
  return { min, max };
}

// Static batches keep their original order and storage for the shadow pass.
// Reuse a single compacted buffer per view while camera and wind are stable.
export class InstanceVisibility {
  constructor(mesh, instances) {
    this.mesh = mesh;
    this.source = instances;
    this.visible = new Float32Array(instances.length);
    this.vp = new Float32Array(16);
    Object.assign(this, measureInstances(mesh));
  }
  update(vp, wind) {
    if (this.wind === wind && this.vp.every((v, i) => v === vp[i]))
      return false;
    this.vp.set(vp);
    this.wind = wind;
    // Bound both sine terms and horizontal displacement in propPosition.
    const radius = this.radius + Math.max(0, this.top) * 0.27 * Math.abs(wind);
    const min = [0, 0, 0],
      max = [0, 0, 0],
      a = this.source;
    let write = 0;
    for (let i = 0; i < a.length; i += 8) {
      const scale = a[i + 3],
        r = radius * Math.abs(scale);
      min[0] = a[i] - r;
      max[0] = a[i] + r;
      min[1] = a[i + 1] + Math.min(this.bottom * scale, this.top * scale);
      max[1] = a[i + 1] + Math.max(this.bottom * scale, this.top * scale);
      min[2] = a[i + 2] - r;
      max[2] = a[i + 2] + r;
      if (!intersectsBoxFrustum(min, max, vp)) continue;
      for (let k = 0; k < 8; k++) this.visible[write++] = a[i + k];
    }
    this.count = write / 8;
    return true;
  }
}
