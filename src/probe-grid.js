import { placeProbeCells } from './probe-placement.js';
import { ceilingLights, loungeCenter, loungeHalf } from './interior-light.js';
// A small CPU radiosity solve shared by both backends. Pack center, half
// extents, up to 48 diffuse samples, six directional lobes and the
// bounds of two additional trilinear cells. Keep the first 40 slots stable.
export const darkGrid = new Float32Array(60 * 4);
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
function weights(point, normal, patches, boxes, blocked) {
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
  // Compile the visibility graph once. Blocked paths lose their energy
  // instead of concentrating it on the remaining surfaces.
  const links = [];
  row.forEach((v, j) => {
    if (v > 0 && !blocked?.(point, patches[j].p)) links.push({ j, w: v / sum });
  });
  return links;
}
export function probeGrid(
  center,
  half,
  patches,
  boxes = [],
  room = null,
  { blocked, placeReceiver, directional = false } = {},
) {
  // Static sky visibility is invariant across weather and sun changes.
  const skyRays = [
    [0, 100, 0],
    [80, 60, 0],
    [-80, 60, 0],
    [0, 60, 80],
    [0, 60, -80],
  ];
  const skyWeights = patches.map((p) =>
    skyRays.map((ray) =>
      occluded(p.p, ray, boxes)
        ? 0
        : (Math.max(0, dot(p.n, ray) / 100) * (p.visibility?.(ray) ?? 1)) /
          skyRays.length,
    ),
  );
  const skyFactors = skyWeights.map((row) => row.reduce((a, b) => a + b, 0));
  const rays = patches.map((p) => weights(p.p, p.n, patches, boxes, blocked));
  const origins = [];
  function sampleWeights(point, normal, patches, boxes) {
    const receiver = placeReceiver?.(point) ?? point;
    origins.push(receiver);
    const links = weights(receiver, normal, patches, boxes, blocked);
    if (directional && !room)
      for (const link of links) {
        const d = delta(receiver, patches[link.j].p);
        const length = Math.hypot(...d);
        link.dir = d.map((v) => v / length);
      }
    return links;
  }
  const samples = [];
  for (let z = 0; z < 3; z++)
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 4; x++) {
        const xyz = [x / 3, y, z / 2];
        const p = center.map((v, i) => v + (xyz[i] * 2 - 1) * half[i] * 0.86);
        samples.push(sampleWeights(p, null, patches, boxes));
      }
  // Six cosine-weighted hemispheres at the local room center. Reuse
  // cached visibility and the same transport solve as the diffuse grid.
  if (room) {
    for (let face = 0; face < 6; face++) {
      const axis = [0, 0, 0];
      axis[face >> 1] = face % 2 ? -1 : 1;
      samples.push(sampleWeights(room.center, axis, patches, boxes));
    }
    // A separate interpolation cell keeps the rear partition between
    // probes rather than mixing the unlit back room into the lounge.
    for (let i = 0; i < 8; i++) {
      const point = room.center.map(
        (v, k) => v + room.half[k] * (i & (1 << k) ? 0.8 : -0.8),
      );
      samples.push(sampleWeights(point, null, patches, boxes));
    }
  }
  const cells = room?.cells ?? [];
  if (cells.length > 2) throw RangeError('Two secondary probe cells supported');
  const data = darkGrid.slice();
  for (const [i, cell] of cells.entries()) {
    if (
      cell.center?.length !== 3 ||
      cell.half?.length !== 3 ||
      !cell.center.every(Number.isFinite) ||
      !cell.half.every((x) => Number.isFinite(x) && x > 0)
    )
      throw RangeError('Invalid probe cell');
    data.set(cell.center, 4 * (56 + i * 2));
    data.set(cell.half, 4 * (57 + i * 2));
    for (let corner = 0; corner < 8; corner++) {
      const point = cell.center.map(
        (v, k) => v + cell.half[k] * (corner & (1 << k) ? 0.8 : -0.8),
      );
      samples.push(sampleWeights(point, null, patches, boxes));
    }
  }
  data.set(center);
  data.set(half, 4);
  const points = patches.map((p) => p.p);
  const flux = () => new Float64Array(3 * patches.length);
  const source = flux(),
    scratch = flux(),
    skyFlux = flux();
  // First angular moment of incident luminance. Preserve cancellation
  // from opposing sources and keep the existing vec4 uniform footprint.
  const moments =
    directional && !room ? new Float64Array(samples.length * 4) : null;
  let key = '';
  return {
    data,
    count: (room ? 32 : 24) + 8 * cells.length,
    solves: 0,
    sample(
      light,
      color,
      firstBounce = true,
      occluders = [],
      lamps = true,
      sky = [0, 0, 0],
    ) {
      const signature = JSON.stringify([
        light,
        color,
        firstBounce,
        occluders,
        lamps,
        sky,
      ]);
      if (signature === key) return data;
      key = signature;
      this.solves++;
      moments?.fill(0);
      data.fill(0, 8, 56 * 4);
      // Mask cached links without redistributing blocked energy.
      const mask = (rows, points) =>
        occluders.length
          ? rows.map((row, i) =>
              row.filter(
                ({ j }) =>
                  !occluded(
                    points[i],
                    delta(points[i], patches[j].p),
                    occluders,
                  ),
              ),
            )
          : rows;
      const links = mask(rays, points);
      const receivers = mask(samples, origins);
      const ray = light.map((v) => v * 100);
      patches.forEach((p, i) => {
        const visibility = occluders.length
          ? skyWeights[i].reduce(
              (sum, w, k) =>
                sum + (w && !occluded(p.p, skyRays[k], occluders) ? w : 0),
              0,
            )
          : skyFactors[i];

        const direct =
          occluded(p.p, ray, boxes) || occluded(p.p, ray, occluders)
            ? 0
            : Math.max(0, dot(p.n, light)) *
              p.exposure *
              (p.visibility?.(light) ?? 1);
        for (let k = 0; k < 3; k++) {
          const slot = 3 * i + k;
          const diffuse = p.color[k];
          const emission = !p.disk || lamps ? (p.emission?.[k] ?? 0) : 0;
          skyFlux[slot] = sky[k] * visibility * diffuse + emission;
          source[slot] = diffuse * direct * color[k] + skyFlux[slot];
        }
      });
      let outgoing = source,
        next = scratch;
      for (let bounce = 1; bounce <= 4; bounce++) {
        for (let i = 0; i < receivers.length; i++) {
          // The reflective shadow map can supply the first solar bounce.
          const incoming =
            bounce === 1 && (i < 24 || i >= 30) && !firstBounce
              ? skyFlux
              : outgoing;
          for (const { w, j, dir } of receivers[i]) {
            if (bounce === 1 && patches[j].disk) continue;
            if (moments) {
              const energy =
                w *
                (0.2126 * incoming[3 * j] +
                  0.7152 * incoming[3 * j + 1] +
                  0.0722 * incoming[3 * j + 2]);
              for (let k = 0; k < 3; k++) moments[4 * i + k] += dir[k] * energy;
              moments[4 * i + 3] += energy;
            }
            for (let k = 0; k < 3; k++)
              data[8 + i * 4 + k] += w * incoming[3 * j + k];
          }
        }
        if (bounce === 4) break;
        next.fill(0);
        let peak = 0;
        for (let i = 0; i < links.length; i++) {
          for (const { w, j } of links[i])
            for (let k = 0; k < 3; k++)
              next[3 * i + k] += w * outgoing[3 * j + k];
          for (let k = 0; k < 3; k++) {
            next[3 * i + k] *= patches[i].color[k];
            peak = Math.max(peak, next[3 * i + k]);
          }
        }
        if (peak === 0) break;
        const swap = outgoing;
        outgoing = next;
        next = swap;
      }
      if (moments)
        for (let i = 0; i < moments.length; i += 4) {
          const sum = moments[i + 3];
          if (sum > 0)
            for (let k = 0; k < 3; k++)
              data[11 + i] +=
                Math.round(127 + (127 * moments[i + k]) / sum) * 256 ** k;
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
  const boxes = [
    { min: [-2.9, 0.3, -7.71], max: [4.7, 3.32, -7.5] },
    { min: [-4, 3.32, -12], max: [14, 3.72, 0] },
    { min: [4.73, 0.3, -10], max: [4.87, 3.32, -4] },
    { min: [12.9, 0.3, -10.5], max: [13, 3.32, -1.5] },
    { min: [-3, 0.3, -10.51], max: [13, 3.32, -10.4] },
  ];
  const cells = placeProbeCells(
    { min: [-2.94, 0.295, -10.4], max: [12.9, 3.32, -1.58] },
    boxes,
    loungeCenter,
  );
  return probeGrid([5, 1.8, -6], [8, 1.6, 4.6], surfaces, boxes, {
    center: loungeCenter,
    half: loungeHalf,
    cells,
  });
}
// Use the same eight-corner order for each secondary cell on both APIs.
// A zero half extent disables unused cells. No blending through solid walls.
function cellLookup(gpu) {
  const v = gpu ? 'vec3f' : 'vec3';
  const decl = gpu ? 'let' : v;
  return [0, 1]
    .map((i) => {
      const b = 56 + i * 2,
        j = 40 + i * 8;
      return `{
      ${decl} offset=world-probes[${b}].xyz;
      ${decl} extent=probes[${b + 1}].xyz;
      if(${gpu ? 'all(abs(offset)<extent)' : 'all(lessThan(abs(offset),extent))'}){
        ${decl} blend=clamp(offset/extent*.625+.5,${v}(0.),${v}(1.));
        ${decl} a0=mix(mix(probes[${j}],probes[${j + 1}],blend.x),mix(probes[${j + 2}],probes[${j + 3}],blend.x),blend.y).rgb;
        ${decl} a1=mix(mix(probes[${j + 4}],probes[${j + 5}],blend.x),mix(probes[${j + 6}],probes[${j + 7}],blend.x),blend.y).rgb;
        return mix(a0,a1,blend.z);
      }
    }`;
    })
    .join('\n');
}
function probeSample(gpu) {
  const v = gpu ? 'vec3f' : 'vec3',
    decl = gpu ? 'let' : v;
  return `${gpu ? 'fn sampleProbe(p:vec4f,n:vec3f)->vec3f' : 'vec3 sampleProbe(vec4 p,vec3 n)'}{
    if(p.a==0.){return p.rgb;}
    ${decl} bytes=floor(${v}(p.a)/${v}(1.,256.,65536.));
    ${decl} moment=(bytes-floor(bytes/256.)*256.-${v}(127.))/127.;
    return p.rgb*clamp(1.+.85*dot(moment,n),.15,1.85);
  }`;
}
// Identical trilinear reconstruction, including a fade at the volume edges.
export const gridGL = `
uniform vec4 probes[60];
${probeSample(false)}
vec3 volumeLight(vec3 world,int base,vec3 normal){
 vec3 p=(world-probes[base].xyz)/probes[base+1].xyz;
 float edge=max(max(abs(p.x),abs(p.y)),abs(p.z));
 if(edge>=1.1)return vec3(0.);
 vec3 q=clamp(p/.86*.5+.5,0.,1.)*vec3(3.,1.,2.);
 ivec3 a=min(ivec3(q),ivec3(2,0,1));
 vec3 f=q-vec3(a);
 int i=base+2+a.x+4*a.y+8*a.z;
 vec3 low=mix(mix(sampleProbe(probes[i],normal),sampleProbe(probes[i+1],normal),f.x),mix(sampleProbe(probes[i+4],normal),sampleProbe(probes[i+5],normal),f.x),f.y).rgb;
 i+=8;
 vec3 high=mix(mix(sampleProbe(probes[i],normal),sampleProbe(probes[i+1],normal),f.x),mix(sampleProbe(probes[i+4],normal),sampleProbe(probes[i+5],normal),f.x),f.y).rgb;
 return mix(low,high,f.z)*(1.-smoothstep(.94,1.1,edge));
}
vec3 probeLighting(vec3 world,vec3 normal){
 if(probes[1].x<=0.)return vec3(0.);
 ${cellLookup(false)}
 if(probes[0].w>0.){return volumeLight(world,0,normal)+volumeLight(world,26,normal);}
 return volumeLight(world,0,normal);
}`;
export const gridGPU = `
@group(0) @binding(2) var<uniform> probes:array<vec4f,60>;
${probeSample(true)}
fn volumeLight(world:vec3f,base:i32,normal:vec3f)->vec3f{
 let p=(world-probes[base].xyz)/probes[base+1].xyz;
 let edge=max(max(abs(p.x),abs(p.y)),abs(p.z));
 if(edge>=1.1){return vec3f(0.);}
 let q=clamp(p/.86,vec3f(-1.),vec3f(1.))*.5*vec3f(3.,1.,2.)+vec3f(1.5,.5,1.);
 let a=min(vec3i(q),vec3i(2,0,1));
 let f=q-vec3f(a);
 var i=base+2+a.x+4*a.y+8*a.z;
 let low=mix(mix(sampleProbe(probes[i],normal),sampleProbe(probes[i+1],normal),f.x),mix(sampleProbe(probes[i+4],normal),sampleProbe(probes[i+5],normal),f.x),f.y).rgb;
 i+=8;
 let high=mix(mix(sampleProbe(probes[i],normal),sampleProbe(probes[i+1],normal),f.x),mix(sampleProbe(probes[i+4],normal),sampleProbe(probes[i+5],normal),f.x),f.y).rgb;
 return mix(low,high,f.z)*(1.-smoothstep(.94,1.1,edge));
}
fn probeLighting(world:vec3f,normal:vec3f)->vec3f{
 if(probes[1].x<=0.){return vec3f(0.);}
 ${cellLookup(true)}
 if(probes[0].w>0.){return volumeLight(world,0,normal)+volumeLight(world,26,normal);}
 return volumeLight(world,0,normal);
}`;
