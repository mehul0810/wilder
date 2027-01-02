import { ceilingLights, loungeCenter, loungeHalf } from './interior-light.js';
// A small CPU radiosity solve shared by both backends. Pack center, half
// extents and 32 diffuse samples and six directional lobes into 40 vec4s.
export const darkGrid = new Float32Array(40 * 4);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const delta = (a, b) => a.map((v, i) => b[i] - v);
export function occluded(origin, ray, boxes) {
  for (const { min, max } of boxes) {
    let near = 0.0001,
      far = 0.9999;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(ray[i]) < 1e-8) {
        if (origin[i] < min[i] || origin[i] > max[i]) {
          far = -1;
          break;
        }
      } else {
        const a = (min[i] - origin[i]) / ray[i],
          b = (max[i] - origin[i]) / ray[i];
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
    }
    if (near <= far) return true;
  }
  return false;
}
function weights(point, normal, patches, boxes) {
  const row = patches.map((p) => {
    const ray = delta(point, p.p);
    const d = Math.hypot(...ray);
    if (d < 0.001 || occluded(point, ray, boxes)) return 0;
    const incident = normal ? Math.max(0, dot(normal, ray) / d) : 1;
    return (
      (incident * Math.max(0, -dot(p.n, ray) / d) * p.area) /
      (Math.PI * d * d + p.area)
    );
  });
  const sum = Math.max(
    1,
    row.reduce((a, b) => a + b, 0),
  );
  return row.map((v) => v / sum);
}
export function probeGrid(center, half, patches, boxes = [], room = null) {
  const rays = patches.map((p) => weights(p.p, p.n, patches, boxes));
  const samples = [];
  for (let z = 0; z < 3; z++)
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 4; x++) {
        const xyz = [x / 3, y, z / 2];
        const p = center.map((v, i) => v + (xyz[i] * 2 - 1) * half[i] * 0.86);
        samples.push(weights(p, null, patches, boxes));
      }
  // Six cosine-weighted hemispheres at the local room center. Reuse
  // cached visibility and the same transport solve as the diffuse grid.
  if (room) {
    for (let face = 0; face < 6; face++) {
      const axis = [0, 0, 0];
      axis[face >> 1] = face % 2 ? -1 : 1;
      samples.push(weights(room.center, axis, patches, boxes));
    }
    // A separate interpolation cell keeps the rear partition between
    // probes rather than mixing the unlit back room into the lounge.
    for (let i = 0; i < 8; i++) {
      const point = room.center.map(
        (v, k) => v + room.half[k] * (i & (1 << k) ? 0.8 : -0.8),
      );
      samples.push(weights(point, null, patches, boxes));
    }
  }
  const data = darkGrid.slice();
  data.set(center);
  data.set(half, 4);
  let key = '';
  return {
    data,
    count: room ? 32 : 24,
    solves: 0,
    sample(light, color, firstBounce = true, occluders = [], lamps = true) {
      const signature = JSON.stringify([
        light,
        color,
        firstBounce,
        occluders,
        lamps,
      ]);
      if (signature === key) return data;
      key = signature;
      this.solves++;
      data.fill(0, 8);
      const ray = light.map((v) => v * 100);
      let outgoing = patches.map((p) => {
        const direct =
          occluded(p.p, ray, boxes) || occluded(p.p, ray, occluders)
            ? 0
            : Math.max(0, dot(p.n, light)) * p.exposure;
        return p.color.map(
          (c, k) =>
            c * direct * color[k] +
            (!p.disk || lamps ? (p.emission?.[k] ?? 0) : 0),
        );
      });
      for (let bounce = 1; bounce <= 4; bounce++) {
        for (let i = 0; i < samples.length; i++) {
          samples[i].forEach((w, j) => {
            if (!w) return;
            // The fragment shader already evaluates the disks directly.
            // Keep other emitters when the flux map supplies the solar bounce.
            for (let k = 0; k < 3; k++)
              data[8 + i * 4 + k] +=
                w *
                (bounce === 1 && patches[j].disk
                  ? 0
                  : bounce === 1 && (i < 24 || i >= 30) && !firstBounce
                    ? (patches[j].emission?.[k] ?? 0)
                    : outgoing[j][k]);
          });
        }
        if (bounce < 4)
          outgoing = patches.map((p, i) =>
            p.color.map(
              (c, k) =>
                c * rays[i].reduce((s, w, j) => s + w * outgoing[j][k], 0),
            ),
          );
      }
      return data;
    },
  };
}
export function pavilionGrid() {
  const surfaces = [];
  for (const x of [-1, 3, 7, 11]) {
    for (const z of [-9, -6, -3]) {
      surfaces.push({
        p: [x, 0.35, z],
        n: [0, 1, 0],
        color: [0.68, 0.64, 0.55],
        area: 12,
        exposure: 0.89,
      });
      surfaces.push({
        p: [x, 3.26, z],
        n: [0, -1, 0],
        color: [0.4, 0.18, 0.075],
        area: 12,
        exposure: 0,
      });
    }
    surfaces.push({
      p: [x, 1.8, -10.35],
      n: [0, 0, 1],
      color: [0.68, 0.64, 0.55],
      area: 12,
      exposure: 0.9,
    });
  }
  for (const x of [-1, 2.7])
    surfaces.push({
      p: [x, 1.8, -7.45],
      n: [0, 0, 1],
      color: [0.28, 0.105, 0.038],
      area: 10,
      exposure: 0,
    });
  for (const { position, radius, radiance } of ceilingLights)
    surfaces.push({
      p: position,
      n: [0, -1, 0],
      area: Math.PI * radius ** 2,
      exposure: 0,
      color: [0, 0, 0],
      disk: true,
      emission: radiance,
    });
  return probeGrid(
    [5, 1.8, -6],
    [8, 1.6, 4.6],
    surfaces,
    [
      { min: [-2.9, 0.3, -7.71], max: [4.7, 3.32, -7.5] },
      { min: [-4, 3.32, -12], max: [14, 3.72, 0] },
      { min: [4.73, 0.3, -10], max: [4.87, 3.32, -4] },
      { min: [12.9, 0.3, -10.5], max: [13, 3.32, -1.5] },
      { min: [-3, 0.3, -10.51], max: [13, 3.32, -10.4] },
    ],
    { center: loungeCenter, half: loungeHalf },
  );
}
// Identical trilinear reconstruction, including a fade at the volume edges.
export const gridGL = `
uniform vec4 probes[40];
vec3 probeLighting(vec3 world){
 if(probes[1].x<=0.)return vec3(0.);
 vec3 p=(world-probes[0].xyz)/probes[1].xyz;
 float edge=max(max(abs(p.x),abs(p.y)),abs(p.z));
 if(edge>=1.1)return vec3(0.);
 vec3 q=clamp(p/.86*.5+.5,0.,1.)*vec3(3.,1.,2.);
 ivec3 a=min(ivec3(q),ivec3(2,0,1));
 vec3 f=q-vec3(a);
 int i=2+a.x+4*a.y+8*a.z;
 vec3 low=mix(mix(probes[i],probes[i+1],f.x),mix(probes[i+4],probes[i+5],f.x),f.y).rgb;
 i+=8;
 vec3 high=mix(mix(probes[i],probes[i+1],f.x),mix(probes[i+4],probes[i+5],f.x),f.y).rgb;
 return mix(low,high,f.z)*(1.-smoothstep(.94,1.1,edge));
}`;
export const gridGPU = `
@group(0) @binding(2) var<uniform> probes:array<vec4f,40>;
fn probeLighting(world:vec3f)->vec3f{
 if(probes[1].x<=0.){return vec3f(0.);}
 let p=(world-probes[0].xyz)/probes[1].xyz;
 let edge=max(max(abs(p.x),abs(p.y)),abs(p.z));
 if(edge>=1.1){return vec3f(0.);}
 let q=clamp(p/.86,vec3f(-1.),vec3f(1.))*.5*vec3f(3.,1.,2.)+vec3f(1.5,.5,1.);
 let a=min(vec3i(q),vec3i(2,0,1));
 let f=q-vec3f(a);
 var i=2+a.x+4*a.y+8*a.z;
 let low=mix(mix(probes[i],probes[i+1],f.x),mix(probes[i+4],probes[i+5],f.x),f.y).rgb;
 i+=8;
 let high=mix(mix(probes[i],probes[i+1],f.x),mix(probes[i+4],probes[i+5],f.x),f.y).rgb;
 return mix(low,high,f.z)*(1.-smoothstep(.94,1.1,edge));
}`;
