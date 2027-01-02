// Offline static scan tiler. Reuse Wilder's GLB reader and seam-safe LOD
// simplifier. Position and normal data remain in node space in each GLB.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { GltfLoader } from '../src/gltf-loader.js';
import { meshLod } from '../src/mesh-lod.js';

function compact(mesh, indices) {
  const lookup = new Map();
  const faces = Uint16Array.from(indices, (i) => {
    if (!lookup.has(i)) lookup.set(i, lookup.size);
    return lookup.get(i);
  });
  const result = { indices: faces };
  for (const key of ['positions', 'normals', 'colors']) {
    if (!mesh[key]) continue;
    const values = (result[key] = new Float32Array(lookup.size * 3));
    for (const [old, id] of lookup)
      for (let k = 0; k < 3; k++) values[3 * id + k] = mesh[key][old * 3 + k];
  }
  return result;
}
function limits(points) {
  const min = [Infinity, Infinity, Infinity],
    max = min.map((v) => -v);
  for (let j = 0; j < points.length; j++) {
    const k = j % 3;
    if (!Number.isFinite(points[j])) throw Error('Non-finite scan geometry');
    min[k] = Math.min(min[k], points[j]);
    max[k] = Math.max(max[k], points[j]);
  }
  return { min, max };
}
export function encodeTile(mesh, matrix, pbr) {
  const views = [],
    accessors = [],
    parts = [];
  let bytes = 0;
  function append(array, type, extra = {}) {
    const i = views.length;
    views.push({ buffer: 0, byteOffset: bytes, byteLength: array.byteLength });
    parts.push(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
    bytes += array.byteLength;
    const pad = (4 - (bytes % 4)) % 4;
    if (pad) parts.push(Buffer.alloc(pad));
    bytes += pad;
    accessors.push({
      bufferView: i,
      type,
      count: array.length / (type === 'VEC3' ? 3 : 1),
      componentType: type === 'SCALAR' ? 5123 : 5126,
      ...extra,
    });
    return i;
  }
  const attributes = {
    POSITION: append(mesh.positions, 'VEC3', limits(mesh.positions)),
    NORMAL: append(mesh.normals, 'VEC3'),
  };
  if (mesh.colors) attributes.COLOR_0 = append(mesh.colors, 'VEC3');
  const indices = append(mesh.indices, 'SCALAR');
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'Wilder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, matrix: [...matrix] }],
    meshes: [{ primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: pbr }],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: bytes }],
  });
  const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  function words(...values) {
    const out = Buffer.alloc(4 * values.length);
    values.forEach((v, i) => out.writeUInt32LE(v, i * 4));
    return out;
  }
  return Buffer.concat([
    words(0x46546c67, 2, 28 + padded.length + bytes, padded.length, 0x4e4f534a),
    padded,
    words(bytes, 0x004e4942),
    ...parts,
  ]);
}

function worldPoints(points, m) {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3)
    for (let k = 0; k < 3; k++)
      out[i + k] =
        m[k] * points[i] +
        m[4 + k] * points[i + 1] +
        m[8 + k] * points[i + 2] +
        m[12 + k];
  return out;
}

export function packScan(model, metres = 16) {
  if (!Number.isFinite(metres) || metres <= 0)
    throw Error('Invalid tile width');
  if (model.motion || !model.entities.length)
    throw Error('Expected a static scan');
  const tiles = [],
    files = new Map();
  for (const { mesh, material, modelMatrix: m } of model.entities) {
    if (
      Object.keys(material.textures).length ||
      material.alphaMode !== 'OPAQUE' ||
      material.emissiveFactor.some(Boolean) ||
      material.transmission
    )
      throw Error('Bake sources to opaque vertex colours before tiling');
    const { baseColorFactor, roughnessFactor, metallicFactor } = material;
    const pbr = { baseColorFactor, roughnessFactor, metallicFactor };
    const points = worldPoints(mesh.positions, m);
    const cells = new Map(),
      idx = mesh.indices;
    // Assign each triangle exactly once. Use the full geometry bounds for
    // culling even when a triangle straddles its centroid's grid cell.
    for (let i = 0; i < idx.length; i += 3) {
      const cell = (k) =>
        Math.floor(
          (points[idx[i] * 3 + k] +
            points[idx[i + 1] * 3 + k] +
            points[idx[i + 2] * 3 + k]) /
            (3 * metres),
        );
      const key = cell(0) + ',' + cell(2);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(idx[i], idx[i + 1], idx[i + 2]);
      if (cells.size > 4096) throw Error('Increase tile width');
    }
    for (const faces of cells.values()) {
      // Even fully unshared triangles must fit 16-bit indices.
      for (let i = 0; i < faces.length; i += 65535) {
        const fine = compact(mesh, faces.slice(i, i + 65535));
        const { min, max } = limits(worldPoints(fine.positions, m));
        const center = max.map((v, k) => (v + min[k]) / 2);
        const radius = Math.hypot(...max.map((v, k) => v - center[k]));
        if (!(radius > 0)) throw Error('Empty scan bounds');
        const base = 'tile-' + tiles.length;
        const save = (name, data) => {
          const file = name + '.glb.gz';
          files.set(file, gzipSync(encodeTile(data, m, pbr)));
          return file;
        };
        const range = Math.max(160, 12 * radius);
        const tile = { center, radius, range };
        const coarse = { ...fine };
        const lod = meshLod(coarse, 12);
        if (lod) lod.set(1, 1, { releaseMesh() {} });
        if (lod && coarse.indices.length < 0.85 * fine.indices.length) {
          tile.file = save(base, compact(coarse, coarse.indices));
          tile.details = [
            {
              file: save(base + '-detail', fine),
              range: range * 0.72,
              minPixels: 96,
            },
          ];
        } else tile.file = save(base, fine);
        tiles.push(tile);
        if (tiles.length > 4096) throw Error('Too many tiles');
      }
    }
  }
  const manifest = JSON.stringify({ tiles });
  if (!tiles.length || Buffer.byteLength(manifest) > 1048576)
    throw Error('Manifest outside stream limits');
  files.set('scan.json', Buffer.from(manifest));
  return files;
}
if (import.meta.main) {
  const [input, output, metres] = process.argv.slice(2);
  if (!input || !output)
    throw Error(
      'Usage: node tools/pack-scan.js INPUT.glb NEW_DIRECTORY [TILE_METRES]',
    );
  const model = await new GltfLoader().loadFile(
    new File([readFileSync(input)], 'scan.glb'),
  );
  const files = packScan(model, metres === undefined ? 16 : Number(metres));
  mkdirSync(output);
  for (const [name, data] of files)
    writeFileSync(join(output, name), data, { flag: 'wx' });
  console.log(
    files.size - 1,
    'compressed GLBs and scan.json written to',
    output,
  );
}
