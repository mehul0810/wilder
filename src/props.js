/**
 * Procedural 3D world prop archetypes with bent canopy normals, UVs, and vertex colors:
 * pine, oak, weathered boulder, wild grass tuft, shoreline reeds, and far-forest cross-quad impostors.
 *
 * Instance layout (8 floats per instance):
 * [posX, posY, posZ, scale, rotY, tintR, tintG, tintB]
 */

import { hash2D, noise2D, sampleHeight, sampleMoisture, sampleNormal } from './noise.js';

function finalizeGeometry(positions, normals, uvs, colors, indices) {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    colors: new Float32Array(colors),
    indices: new Uint16Array(indices),
  };
}

function pushVertex(out, p, n, uv, c) {
  const idx = out.positions.length / 3;
  out.positions.push(p[0], p[1], p[2]);
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  out.normals.push(n[0] / l, n[1] / l, n[2] / l);
  out.uvs.push(uv[0], uv[1]);
  out.colors.push(c[0], c[1], c[2]);
  return idx;
}

function addCylinder(out, rBot, rTop, y0, y1, segs, colBot, colTop) {
  const base = out.positions.length / 3;
  const slope = (rBot - rTop) / Math.max(0.001, y1 - y0);
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const a = u * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pushVertex(out, [ca * rBot, y0, sa * rBot], [ca, slope, sa], [u, 0], colBot);
    pushVertex(out, [ca * rTop, y1, sa * rTop], [ca, slope, sa], [u, 1], colTop);
  }
  for (let i = 0; i < segs; i++) {
    const a = base + i * 2;
    out.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
}

function addConeTier(out, radius, yBase, height, segs, droop, colRim, colTip, seed = 1) {
  const center = [0, yBase + height * 0.25, 0];
  const tipIdx = pushVertex(out, [0, yBase + height, 0], [0, 1, 0], [0.5, 1], colTip);
  const ring = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const a = u * Math.PI * 2;
    const jitter = 0.8 + 0.36 * hash2D(i, Math.round(yBase * 10), seed);
    const r = radius * jitter;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const py = yBase - droop * (jitter - 0.8);
    // Soft bent normal blending outward canopy silhouette with upward sky hemisphere.
    const bx = ca * r * 0.72;
    const by = (py + 1.1) - center[1];
    const bz = sa * r * 0.72;
    ring.push(
      pushVertex(out, [ca * r, py, sa * r], [bx, Math.max(0.55, by), bz], [u, 0], colRim),
    );
  }
  const underIdx = pushVertex(out, [0, yBase + height * 0.08, 0], [0, -0.85, 0], [0.5, 0.5], [
    colRim[0] * 0.38,
    colRim[1] * 0.42,
    colRim[2] * 0.38,
  ]);
  for (let i = 0; i < segs; i++) {
    out.indices.push(ring[i], tipIdx, ring[i + 1]);
    out.indices.push(ring[i + 1], underIdx, ring[i]);
  }
}

function addDeformedBlob(out, cx, cy, cz, rx, ry, rz, rings, segs, colLow, colHigh, seed, craggy = 0.16, bendUp = 0.0) {
  const base = out.positions.length / 3;
  for (let y = 0; y <= rings; y++) {
    const v = y / rings;
    const phi = v * Math.PI;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    for (let x = 0; x <= segs; x++) {
      const u = x / segs;
      const theta = u * Math.PI * 2;
      const nx = sp * Math.cos(theta);
      const ny = cp;
      const nz = sp * Math.sin(theta);
      const wob =
        1 +
        craggy *
          (Math.sin(nx * 3.1 + seed) * Math.cos(ny * 2.7 - seed * 0.4) * Math.sin(nz * 3.4 + 0.8));
      const p = [cx + nx * rx * wob, cy + ny * ry * wob, cz + nz * rz * wob];
      const t = Math.max(0, Math.min(1, ny * 0.55 + 0.5));
      const c = [
        colLow[0] + (colHigh[0] - colLow[0]) * t,
        colLow[1] + (colHigh[1] - colLow[1]) * t,
        colLow[2] + (colHigh[2] - colLow[2]) * t,
      ];
      // Optional bent normal keeps tree crowns lushly shaded from sky hemisphere.
      pushVertex(
        out,
        p,
        [nx / Math.max(0.2, rx), ny / Math.max(0.2, ry) + bendUp, nz / Math.max(0.2, rz)],
        [u, v],
        c,
      );
    }
  }
  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < segs; x++) {
      const a = base + y * (segs + 1) + x;
      const b = a + segs + 1;
      out.indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

export function createPineMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  addCylinder(out, 0.36, 0.13, -0.4, 4.0, 7, [0.14, 0.09, 0.06], [0.22, 0.14, 0.09]);
  addConeTier(out, 2.55, 1.45, 2.75, 10, 0.65, [0.05, 0.13, 0.06], [0.12, 0.25, 0.1], 11);
  addConeTier(out, 2.15, 2.9, 2.55, 10, 0.55, [0.06, 0.15, 0.07], [0.14, 0.28, 0.11], 23);
  addConeTier(out, 1.75, 4.35, 2.35, 9, 0.48, [0.07, 0.17, 0.08], [0.16, 0.31, 0.12], 37);
  addConeTier(out, 1.32, 5.75, 2.15, 9, 0.4, [0.09, 0.2, 0.08], [0.19, 0.34, 0.14], 53);
  addConeTier(out, 0.88, 7.0, 1.95, 8, 0.28, [0.11, 0.22, 0.09], [0.22, 0.38, 0.16], 71);
  addConeTier(out, 0.45, 8.15, 1.65, 7, 0.16, [0.13, 0.25, 0.1], [0.26, 0.42, 0.18], 89);
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createOakMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  addCylinder(out, 0.44, 0.2, -0.4, 2.9, 8, [0.15, 0.1, 0.07], [0.24, 0.17, 0.11]);
  const darkLeaf = [0.09, 0.19, 0.055];
  const litLeaf = [0.25, 0.4, 0.1];
  addDeformedBlob(out, 0, 4.25, 0, 2.35, 1.75, 2.25, 7, 10, darkLeaf, litLeaf, 1.3, 0.22, 0.45);
  addDeformedBlob(out, -1.25, 3.65, 0.65, 1.4, 1.2, 1.35, 5, 8, darkLeaf, litLeaf, 3.1, 0.24, 0.4);
  addDeformedBlob(out, 1.3, 3.75, -0.55, 1.45, 1.22, 1.4, 5, 8, darkLeaf, litLeaf, 5.4, 0.24, 0.4);
  addDeformedBlob(out, 0.35, 5.2, 0.35, 1.4, 1.18, 1.3, 5, 8, darkLeaf, litLeaf, 7.2, 0.22, 0.55);
  addDeformedBlob(out, -0.6, 4.9, -0.8, 1.15, 0.95, 1.1, 5, 8, darkLeaf, litLeaf, 9.1, 0.24, 0.5);
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createRockMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  addDeformedBlob(
    out,
    0,
    0.35,
    0,
    1.22,
    0.76,
    1.05,
    6,
    9,
    [0.16, 0.17, 0.18],
    [0.39, 0.38, 0.35],
    2.7,
    0.29,
    0.0,
  );
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createGrassMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  const bladeCount = 6;
  for (let i = 0; i < bladeCount; i++) {
    // Golden-angle phyllotaxis breaks the circular silhouette. Reuse the
    // same five vertices per blade and vary curvature, width and maturity.
    const a = i * 2.399963 + .25;
    const radius = .22 * Math.sqrt((i + .5) / bladeCount);
    const width = .046 + .04 * hash2D(i, 1);
    const lean = .09 + .26 * hash2D(i, 2);
    const h = .62 + .47 * hash2D(i, 3);
    const dry = hash2D(i, 4);
    const x = Math.cos(a), z = Math.sin(a);
    function blade(t, side, color) {
      const r = radius + lean * t * t;
      const w = side * width * (1 - t * .8);
      const bend = .26 + .63 * t * lean / h;
      return pushVertex(out, [x*r-z*w, (h+.05)*t-.05, z*r+x*w],
        [x*bend, Math.sqrt(1-bend*bend), z*bend], [.5+.5*side, t], color);
    }
    const root = [.064, .125, .036];
    const mid = [.15+.11*dry, .33, .072];
    const i0 = blade(0, -1, root);
    const i1 = blade(0, 1, root);
    const i2 = blade(.55, -1, mid);
    const i3 = blade(.55, 1, mid);
    const i4 = blade(1, 0, [.27+.23*dry, .49, .11+.06*dry]);
    out.indices.push(i0, i1, i2, i1, i3, i2, i2, i3, i4);
  }
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createReedMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  const stalks = 6;
  for (let i = 0; i < stalks; i++) {
    const a = (i / stalks) * Math.PI * 2 + 0.4;
    const ox = Math.cos(a) * 0.22;
    const oz = Math.sin(a) * 0.22;
    const tx = -Math.sin(a) * 0.055;
    const tz = Math.cos(a) * 0.055;
    const leanX = Math.cos(a) * 0.24;
    const leanZ = Math.sin(a) * 0.24;
    const h = 1.45 + (i % 3) * 0.35;
    const rootCol = [0.11, 0.14, 0.06];
    const stemCol = [0.24, 0.32, 0.11];
    const headCol = [0.34, 0.26, 0.12];
    const i0 = pushVertex(out, [ox - tx, -0.1, oz - tz], [0, 1, 0], [0, 0], rootCol);
    const i1 = pushVertex(out, [ox + tx, -0.1, oz + tz], [0, 1, 0], [1, 0], rootCol);
    const i2 = pushVertex(out, [ox - tx * 0.65 + leanX * 0.5, h * 0.72, oz - tz * 0.65 + leanZ * 0.5], [0, 1, 0], [0, 0.7], stemCol);
    const i3 = pushVertex(out, [ox + tx * 0.65 + leanX * 0.5, h * 0.72, oz + tz * 0.65 + leanZ * 0.5], [0, 1, 0], [1, 0.7], stemCol);
    const i4 = pushVertex(out, [ox + leanX, h, oz + leanZ], [0, 1, 0], [0.5, 1], headCol);
    out.indices.push(i0, i1, i2, i1, i3, i2, i2, i3, i4);
  }
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

/**
 * Low-poly cross-plane silhouette impostor (6 triangles total) for distant mountain forests.
 */
export function createTreeImpostorMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  const dark = [0.035, 0.085, 0.035];
  const mid = [0.055, 0.125, 0.048];
  const tip = [0.09, 0.17, 0.065];
  // 3 stacked tapered conifer tiers across two crossed planes for natural skyline silhouettes.
  const tiers = [
    { y0: 0.6, y1: 3.1, w: 1.55, c0: dark, c1: mid },
    { y0: 2.3, y1: 4.9, w: 1.22, c0: dark, c1: mid },
    { y0: 4.0, y1: 6.4, w: 0.85, c0: mid, c1: tip },
  ];
  for (let p = 0; p < 2; p++) {
    const a = (p * Math.PI) / 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nx = -sa * 0.45;
    const nz = ca * 0.45;
    for (const t of tiers) {
      const i0 = pushVertex(out, [-ca * t.w, t.y0, -sa * t.w], [nx, 0.88, nz], [0, 0], t.c0);
      const i1 = pushVertex(out, [ca * t.w, t.y0, sa * t.w], [nx, 0.88, nz], [1, 0], t.c0);
      const i2 = pushVertex(out, [0, t.y1, 0], [nx * 0.4, 0.96, nz * 0.4], [0.5, 1], t.c1);
      out.indices.push(i0, i1, i2);
    }
  }
  return finalizeGeometry(out.positions, out.normals, out.uvs, out.colors, out.indices);
}

export function createPropArchetypes() {
  return {
    pine: {
      mesh: createPineMesh(),
      material: { name: 'Pine', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.78, foliage: true, windAmp: 0.22, snowCap: true },
      castShadow: true,
    },
    oak: {
      mesh: createOakMesh(),
      material: { name: 'Oak', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.74, foliage: true, windAmp: 0.16, snowCap: false },
      castShadow: true,
    },
    rock: {
      mesh: createRockMesh(),
      material: { name: 'Boulder', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.02, roughnessFactor: 0.88, foliage: false, windAmp: 0.0, snowCap: true },
      castShadow: true,
    },
    grass: {
      mesh: createGrassMesh(),
      material: { name: 'Grass', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.72, foliage: true, windAmp: 0.26, snowCap: false },
      castShadow: false,
    },
    reeds: {
      mesh: createReedMesh(),
      material: { name: 'Reeds', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.78, foliage: true, windAmp: 0.34, snowCap: false },
      castShadow: false,
    },
    impostor: {
      mesh: createTreeImpostorMesh(),
      material: { name: 'DistantForest', baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.88, foliage: true, windAmp: 0.04, snowCap: false, impostor: true },
      castShadow: false,
    },
  };
}

/**
 * Deterministic biome-aware prop scatter for a single terrain chunk.
 * Returns { pine, oak, rock, grass, reeds, impostor } Float32Arrays with stride 8 floats per instance.
 */
export function scatterChunkProps(cx, cz, chunkSize, config, { density = 1.0 } = {}) {
  const seed = config.seed ?? 4219;
  const waterLevel = config.waterLevel ?? 0;
  const x0 = cx * chunkSize;
  const z0 = cz * chunkSize;
  const dScale = Math.max(0.15, Math.min(1.25, density));

  const pine = [];
  const oak = [];
  const rock = [];
  const grass = [];
  const reeds = [];
  const impostor = [];

  const treeCells = Math.max(3, Math.round(7 * Math.sqrt(dScale)));
  const cellW = chunkSize / treeCells;
  for (let gz = 0; gz < treeCells; gz++) {
    for (let gx = 0; gx < treeCells; gx++) {
      const ix = cx * treeCells + gx;
      const iz = cz * treeCells + gz;
      const r0 = hash2D(ix, iz, seed + 701);
      const r1 = hash2D(ix, iz, seed + 733);
      const r2 = hash2D(ix, iz, seed + 769);
      const r3 = hash2D(ix, iz, seed + 797);
      const px = x0 + (gx + 0.14 + r0 * 0.72) * cellW;
      const pz = z0 + (gz + 0.14 + r1 * 0.72) * cellW;
      const h = sampleHeight(px, pz, config);
      const n = sampleNormal(px, pz, config, 0.9);
      const slope = 1 - n[1];
      const moisture = sampleMoisture(px, pz, config);
      const rot = r2 * Math.PI * 2;

      if (h >= waterLevel + 0.05 && h < waterLevel + 1.35) {
        if (r3 < 0.42 && slope < 0.25) {
          reeds.push(px, h - 0.12, pz, 0.85 + r2 * 0.6, rot, 0.9 + r0 * 0.2, 0.95 + r1 * 0.15, 0.75 + r2 * 0.2);
        } else if (r3 > 0.78) {
          const s = 0.55 + r1 * 1.1;
          rock.push(px, h - 0.18 * s, pz, s, rot, 0.62, 0.63, 0.62);
        }
        continue;
      }
      if (h < waterLevel + 1.05) continue;

      if (config.landform === 'tarn' && (h > 20 || slope > 0.22)) continue;
      if (slope > 0.22 && slope < 0.62 && r3 < 0.45) {
        const s = 0.85 + r2 * 2.4;
        const shade = 0.72 + r0 * 0.36;
        rock.push(px, h - 0.2 * s, pz, s, rot, shade, shade * 0.98, shade * 0.94);
        continue;
      }

      if (slope > 0.28 || h > waterLevel + 32) {
        if (r3 < 0.14 && h < waterLevel + 46) {
          const s = 0.7 + r2 * 1.6;
          const shade = 0.76 + r1 * 0.32;
          rock.push(px, h - 0.18 * s, pz, s, rot, shade * 0.97, shade * 0.98, shade);
        }
        continue;
      }

      const treeChance = (moisture > 0.45 ? 0.68 : 0.38) * (h > waterLevel + 20 ? 0.68 : 1.0);
      // Broad groves and exposed gaps share a continuous field across tiles.
      const alpine=config.landform==='tarn';
      const grove=alpine?noise2D(px*.034,pz*.034,seed+1073):0;
      const exposure=alpine?Math.min(1,slope*2+Math.max(0,h-12)/13):0;
      const chance=alpine?Math.min(.96,.79+.24*grove+.12*moisture-.26*exposure):treeChance;
      if (r3 < chance) {
        const tint = 0.72 + r0 * 0.36;
        if (config.landform === 'tarn' || h > waterLevel + 8.5 || moisture > 0.48) {
          const vitality=alpine?(.85+.24*moisture+.12*grove-.26*exposure):1;
          const s = (1.05 + r2 * 1.35)*vitality;
          pine.push(px,h-.15,pz,s,rot,tint*(.86+.15*exposure),tint*(1.02+.09*grove),tint*(.84-.12*exposure));
          if(config.treeImpostors !== false) impostor.push(px, h - 0.2, pz, s * 0.98, rot, tint * 0.84, tint * 0.98, tint * 0.82);
        } else {
          const s = 0.92 + r2 * 0.9;
          oak.push(px, h - 0.12, pz, s, rot, tint * 0.98, tint * 0.96, tint * 0.78);
          if(config.treeImpostors !== false) impostor.push(px, h - 0.2, pz, s * 0.75, rot, tint * 0.96, tint * 0.94, tint * 0.76);
        }
      } else if (r3 > 0.89) {
        const s = 0.6 + r1 * 1.25;
        const shade = 0.78 + r0 * 0.3;
        rock.push(px, h - 0.15 * s, pz, s, rot, shade, shade * 0.99, shade * 0.95);
      }
    }
  }

  const grassCells = Math.max(5, Math.round(13 * Math.sqrt(dScale)));
  const gCell = chunkSize / grassCells;
  for (let gz = 0; gz < grassCells; gz++) {
    for (let gx = 0; gx < grassCells; gx++) {
      const ix = cx * grassCells + gx;
      const iz = cz * grassCells + gz;
      const r0 = hash2D(ix, iz, seed + 911);
      const r1 = hash2D(ix, iz, seed + 947);
      const r2 = hash2D(ix, iz, seed + 977);
      if (r2 < 0.38) continue;
      const px = x0 + (gx + 0.08 + r0 * 0.84) * gCell;
      const pz = z0 + (gz + 0.08 + r1 * 0.84) * gCell;
      const h = sampleHeight(px, pz, config);
      if (h < waterLevel + 1.1 || h > waterLevel + 21) continue;
      const n = sampleNormal(px, pz, config, 0.9);
      if (1 - n[1] > 0.22) continue;
      const s = 0.7 + r2 * 1.05;
      const warm = 0.82 + r0 * 0.36;
      grass.push(px, h - 0.04, pz, s, r1 * Math.PI * 2, warm, 0.92 + r2 * 0.2, 0.74 + r1 * 0.2);
    }
  }

  return {
    pine: new Float32Array(pine),
    oak: new Float32Array(oak),
    rock: new Float32Array(rock),
    grass: new Float32Array(grass),
    reeds: new Float32Array(reeds),
    impostor: new Float32Array(impostor),
  };
}

// A narrow alpine spruce with irregular, overlapping fans along a golden-angle spiral.
export function createSpruceMesh(distant=false) {
  const out = {positions:[],normals:[],uvs:[],colors:[],indices:[]};
  addCylinder(out,.19,.04,-1,8.8,6,[.08,.045,.025],[.15,.085,.046]);
  const fans=distant?30:88;
  for(let i=0;i<fans;i++){
    const t=i/fans, a=i*2.39996;
    const width=(.78+.5*hash2D(i,1,61))*Math.pow(1-t,.72)*1.8+.1;
    const y=1+t*8.6+.17*(hash2D(i,5,81)-.5);
    const shade=.55+.5*hash2D(i,2,17)+t*.25;
    const vertex=(angle,r,h,f)=>{
      const x=Math.cos(angle),z=Math.sin(angle);
      return pushVertex(out,[x*r,y+h,z*r],[x,.55+f*.4,z],[0,0],
        [.04*shade*f,.113*shade*f,.073*shade*f]);
    };
    const tip=vertex(a,0,.9*(1-t)+.26,.54);
    const left=vertex(a-.62,width*.69,-.21-.24*(1-t),.72);
    const end=vertex(a,width,-.33+hash2D(i,4,13)*.52,1.25);
    const right=vertex(a+.64,width*.72,-.26,.84);
    out.indices.push(tip,left,end,tip,end,right);
    // Drooping lateral shoots break up the smooth diamond silhouette.
    if(!distant && i%2===0){
      const low=vertex(a-.26,width*.93,-.48,.68);
      const high=vertex(a+.25,width*.9,-.36,.93);
      out.indices.push(left,low,end,end,high,right);
    }
  }
  return finalizeGeometry(out.positions,out.normals,out.uvs,out.colors,out.indices);
}
// Detailed near-field reeds share one instanced mesh. Curve each blade
// outwards and down from the stem, taper its tip and rotate the normal.
export function createMarshMesh() {
  const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
  const vertex = (x, y, z, n, c) => pushVertex(out, [x, y, z], n, [0, y], c);
  for (let i = 0; i < 7; i++) {
    const a = i * 2.39996,
      x = 0.23 * Math.cos(a),
      z = 0.23 * Math.sin(a);
    const height = 1.2 + 0.94 * hash2D(i, 13, 41);
    const bend = 0.12 + 0.18 * hash2D(i, 55, 31);
    const stem = (t) => [
      x + Math.cos(a) * bend * t * t,
      height * t,
      z + Math.sin(a) * bend * t * t,
    ];
    const shade = 0.76 + 0.4 * hash2D(i, 7, 11);
    const green = [0.13 * shade, 0.23 * shade, 0.054 * shade];
    function ring(t, width, color) {
      const [px, y, pz] = stem(t);
      const first = out.positions.length / 3;
      for (let k = 0; k < 3; k++) {
        const theta = a + (2 * Math.PI * k) / 3,
          dx = Math.cos(theta),
          dz = Math.sin(theta);
        vertex(px + dx * width, y, pz + dz * width, [dx, 0.32, dz], color);
      }
      return first;
    }
    const join = (lo, hi) => {
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        out.indices.push(lo + k, hi + k, lo + j, lo + j, hi + k, hi + j);
      }
    };
    const root = ring(-0.08, 0.022, [0.057, 0.078, 0.018]);
    const mid = ring(0.55, 0.016, green);
    const end = ring(0.89, 0.012, green);
    join(root, mid);
    join(mid, end);
    const seed = ring(0.93, 0.031, [0.24, 0.12, 0.04]);
    const tip = ring(1, 0.008, [0.54, 0.38, 0.16]);
    join(end, seed);
    join(seed, tip);
    for (let leaf = 0; leaf < 3; leaf++) {
      const angle = a + leaf * 2.4,
        dx = Math.cos(angle),
        dz = Math.sin(angle);
      const [px, y, pz] = stem(0.08 + leaf * 0.15);
      const length = 0.44 + 0.31 * hash2D(i, leaf, 71);
      let last;
      for (let j = 0; j <= 4; j++) {
        const t = j / 4,
          r = length * t * t;
        const width = 0.034 * (1 - t * t),
          h = length * (1.75 * t - 1.22 * t * t);
        const n = [dx * (2.44 * t - 1.75), 2 * t + 0.2, dz * (2.44 * t - 1.75)];
        const c = green.map((v) => v * (0.55 + 0.86 * t));
        const id = vertex(
          px + dx * r - dz * width,
          y + h,
          pz + dz * r + dx * width,
          n,
          c,
        );
        if (j < 4)
          vertex(
            px + dx * r + dz * width,
            y + h,
            pz + dz * r - dx * width,
            n,
            c,
          );
        if (j) {
          out.indices.push(last, id, last + 1, last + 1, id, last);
          if (j < 4)
            out.indices.push(last + 1, id, id + 1, id + 1, id, last + 1);
        }
        last = id;
      }
    }
  }
  return finalizeGeometry(
    out.positions,
    out.normals,
    out.uvs,
    out.colors,
    out.indices,
  );
}
