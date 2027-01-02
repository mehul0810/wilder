import {decodeMotion,poseModel} from './gltf-motion.js'
import { openTexture } from './texture-source.js';
import { createPbrMaterial } from './material.js';
import { multiplyMat4, nodeMatrix, normalMatrix3 } from './math3d.js';

const COMPONENTS = {
  5120: [1, 'getInt8'],
  5121: [1, 'getUint8'],
  5122: [2, 'getInt16'],
  5123: [2, 'getUint16'],
  5125: [4, 'getUint32'],
  5126: [4, 'getFloat32'],
};
const TYPES = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};
function bytesOf(value) {
  return ArrayBuffer.isView(value) ? new Uint8Array(value.buffer,value.byteOffset,value.byteLength) : new Uint8Array(value);
}
function decodeBase64(text) {
  const raw = atob(text);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function fetchResource(uri, baseUrl, fetchImpl) {
  const url = new URL(uri, baseUrl).href;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
function splitGlb(input) {
  const bytes = bytesOf(input),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length < 20 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2
  )
    throw new Error('Invalid or unsupported GLB 2.0 file');
  const total = view.getUint32(8, true);
  if (total > bytes.length)
    throw new Error('GLB declares a length beyond the provided data');
  let offset = 12,
    json = null,
    binary = null;
  while (offset + 8 <= total) {
    const length = view.getUint32(offset, true),
      type = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + length > total)
      throw new Error('GLB chunk exceeds file length');
    const chunk = bytes.slice(offset, offset + length);
    if (type === 0x4e4f534a)
      json = JSON.parse(
        new TextDecoder().decode(chunk).replace(/[\u0000\u0020]+$/, ''),
      );
    if (type === 0x004e4942) binary = chunk;
    offset += length;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, binary };
}

function accessorData(gltf, buffers, index) {
  const a = gltf.accessors?.[index];
  if (!a || a.sparse)
    throw new Error(`Missing or sparse accessor ${index} is not supported`);
  const bv = gltf.bufferViews?.[a.bufferView],
    meta = COMPONENTS[a.componentType],
    components = TYPES[a.type];
  if (!bv || !meta || !components)
    throw new Error(`Unsupported accessor ${index}`);
  const src = buffers[bv.buffer];
  if (!src) throw new Error(`Missing buffer ${bv.buffer}`);
  const bytes = bytesOf(src),
    itemBytes = meta[0],
    stride = bv.byteStride ?? itemBytes * components,
    start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0),
    count = a.count;
  if (
    ![
      count,
      stride,
      bv.byteLength,
      bv.byteOffset ?? 0,
      a.byteOffset ?? 0,
    ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !count ||
    stride < itemBytes * components ||
    (bv.byteOffset ?? 0) + bv.byteLength > bytes.byteLength ||
    (a.byteOffset ?? 0) + (count - 1) * stride + itemBytes * components >
      bv.byteLength
  )
    throw new Error(`Accessor ${index} reads beyond buffer bounds`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    out = new Array(count * components),
    getter = meta[1];
  for (let i = 0; i < count; i++)
    for (let c = 0; c < components; c++)
      out[i * components + c] = view[getter](
        start + i * stride + c * itemBytes,
        true,
      );
  if (a.componentType === 5126) return new Float32Array(out);
  if (a.componentType === 5125) return new Uint32Array(out);
  if (a.componentType === 5123) return new Uint16Array(out);
  if (a.componentType === 5121) return new Uint8Array(out);
  throw new Error(
    `Accessor component type ${a.componentType} is not supported`,
  );
}
// glTF vertex colours are linear multipliers, including normalized integers.
// The current shader attribute carries RGB only. Alpha remains material-wide.
function vertexColors(json, buffers, index, count) {
  if (index === undefined) return;
  const a = json.accessors?.[index];
  if (a?.count !== count || !['VEC3', 'VEC4'].includes(a.type) ||
      !(a.componentType === 5126 ? !a.normalized :
        [5121, 5123].includes(a.componentType) && a.normalized))
    throw Error('Invalid COLOR_0');
  const raw = accessorData(json, buffers, index);
  const max = a.componentType === 5121 ? 255 : a.componentType === 5123 ? 65535 : 1;
  const rgb = new Float32Array(3 * count);
  for (let i = 0; i < count; i++)
    for (let k = 0; k < 3; k++) {
      const value = raw[i * TYPES[a.type] + k] / max;
      if (!(value >= 0 && value <= 1)) throw Error('Invalid COLOR_0 value');
      rgb[i * 3 + k] = value;
    }
  return rgb;
}

function computeNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3,
      ib = indices[i + 1] * 3,
      ic = indices[i + 2] * 3,
      ab = [
        positions[ib] - positions[ia],
        positions[ib + 1] - positions[ia + 1],
        positions[ib + 2] - positions[ia + 2],
      ],
      ac = [
        positions[ic] - positions[ia],
        positions[ic + 1] - positions[ia + 1],
        positions[ic + 2] - positions[ia + 2],
      ],
      n = [
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0],
      ];
    for (const k of [ia, ib, ic])
      for (let c = 0; c < 3; c++) normals[k + c] += n[c];
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= l;
    normals[i + 1] /= l;
    normals[i + 2] /= l;
  }
  return normals;
}

export class GltfLoader {
  async loadFile(file, options = {}) {
    if (!file?.arrayBuffer) throw new TypeError('Expected a File or Blob');
    options = {
      ...options,
      fetchImpl: async () => {
        throw new Error('Local files must be self-contained');
      },
    };
    const data = new Uint8Array(await file.arrayBuffer());
    if (
      data.length >= 4 &&
      new DataView(data.buffer, data.byteOffset).getUint32(0, true) ===
        0x46546c67
    ) {
      const parsed = splitGlb(data);
      return this.load({ json: parsed.json, binary: parsed.binary }, options);
    }
    return this.load(
      { json: JSON.parse(new TextDecoder().decode(data)) },
      options,
    );
  }
  async load(
    source,
    {
      fetchImpl = globalThis.fetch,
      signal,
      baseUrl = globalThis.location?.href ?? 'http://localhost/',
    } = {},
  ) {
    let json,
      binary = null,
      root = baseUrl;
    if (typeof source === 'string') {
      const response = await fetchImpl(source);
      if (!response.ok)
        throw new Error(`Failed to load ${source}: ${response.status}`);
      root = new URL('.', response.url || new URL(source, baseUrl).href).href;
      const data = new Uint8Array(await response.arrayBuffer());
      if (
        data.length >= 4 &&
        new DataView(data.buffer, data.byteOffset).getUint32(0, true) ===
          0x46546c67
      )
        ({ json, binary } = splitGlb(data));
      else json = JSON.parse(new TextDecoder().decode(data));
    } else {
      json = source.json;
      binary = source.binary ? bytesOf(source.binary) : null;
    }
    if (json?.asset?.version?.split('.')[0] !== '2')
      throw new Error('Only glTF 2.x assets are supported');
    const buffers = [];
    for (let i = 0; i < (json.buffers ?? []).length; i++) {
      const b = json.buffers[i];
      if (b.uri?.startsWith('data:'))
        buffers.push(decodeBase64(b.uri.slice(b.uri.indexOf(',') + 1)));
      else if (b.uri) buffers.push(await fetchResource(b.uri, root, fetchImpl));
      else if (i === 0 && binary) buffers.push(binary);
      else throw new Error(`Buffer ${i} has no URI or GLB binary chunk`);
    }
    const model = this.parse(json, buffers);
    model.images = new Map();
    for (const { material } of model.entities)
      for (const { uri } of Object.values(material.textures)) {
        if (model.images.has(uri)) continue;
        let bytes, type;
        if (uri.startsWith('gltf-buffer-view:')) {
          const v = json.bufferViews?.[Number(uri.split(':')[1])],
            src = buffers[v?.buffer],
            start = v?.byteOffset ?? 0;
          if (
            !src ||
            !Number.isSafeInteger(start) ||
            start < 0 ||
            !Number.isSafeInteger(v.byteLength) ||
            v.byteLength <= 0 ||
            start + v.byteLength > src.length
          )
            throw new Error('Invalid image buffer view');
          type = json.images?.find(image=>image.bufferView===Number(uri.split(":")[1]))?.mimeType;
          bytes = src.subarray(start, start + v.byteLength);
        } else if (uri.startsWith('data:')) {
          if (!/^data:image\/(png|jpeg|ktx2);base64,/i.test(uri))
            throw new Error('Expected base64 PNG, JPEG or native ETC2 or BC7 KTX2');
          type = uri.slice(5,uri.indexOf(";"));
          bytes = decodeBase64(uri.slice(uri.indexOf(',') + 1));
        } else if (/\.ktx2(?:[?#]|$)/i.test(uri)) {
          model.images.set(uri, await openTexture(new URL(uri,root).href,fetchImpl,signal));
          continue;
        } else bytes = await fetchResource(uri, root, fetchImpl);
        model.images.set(uri, new Blob([bytes],{type:type??""}));
      }
    return model;
  }
  parse(json, buffers) {
    if (json?.asset?.version?.split('.')[0] !== '2')
      throw new Error('Only glTF 2.x assets are supported');
    if (Array.isArray(json.extensionsRequired) && json.extensionsRequired.includes('KHR_texture_basisu')) {
      throw new Error('KHR_texture_basisu (KTX2) requires an external decoder plugin');
    }
    const materials = (json.materials ?? []).map((m, i) => {
      const p = m.pbrMetallicRoughness ?? {},
        textures = {};
      for (const [slot, ref] of [
        ['baseColor', p.baseColorTexture],
        ['metallicRoughness', p.metallicRoughnessTexture],
        ['normal', m.normalTexture],
        ['occlusion', m.occlusionTexture],
        ['emissive', m.emissiveTexture],
      ])
        if (ref) {
          if ((ref.texCoord ?? 0) !== 0)
            throw new Error('Only TEXCOORD_0 is supported');
          const t = json.textures?.[ref.index],
            sampler = json.samplers?.[t?.sampler],
            image = json.images?.[t?.source];
          if (!image) throw new Error('Missing core texture image');
          const meta = {
            encoding: slot === 'baseColor' || slot === 'emissive' ? 'srgb' : 'linear',
            wrapS: sampler?.wrapS ?? null,
            wrapT: sampler?.wrapT ?? null,
          };
          if (image?.uri) textures[slot] = { uri: image.uri, ...meta };
          else if (image?.bufferView !== undefined)
            textures[slot] = { uri: `gltf-buffer-view:${image.bufferView}`, ...meta };
        }
      return createPbrMaterial({
        name: m.name ?? `Material ${i}`,
        baseColorFactor: p.baseColorFactor ?? [1, 1, 1, 1],
        metallicFactor: p.metallicFactor ?? 1,
        roughnessFactor: p.roughnessFactor ?? 1,
        emissiveFactor: m.emissiveFactor ?? [0, 0, 0],
        alphaMode: m.alphaMode ?? 'OPAQUE',
        alphaCutoff: m.alphaCutoff ?? 0.5,
        occlusionStrength: m.occlusionTexture?.strength ?? 1,
        transmission:m.extensions?.KHR_materials_transmission?.transmissionFactor,
        ior:m.extensions?.KHR_materials_ior?.ior,
        thickness:m.extensions?.KHR_materials_volume?.thicknessFactor,
        clearcoat:m.extensions?.KHR_materials_clearcoat?.clearcoatFactor,
        anisotropy:m.extensions?.KHR_materials_anisotropy?.anisotropyStrength,
        sheen:Math.max(...(m.extensions?.KHR_materials_sheen?.sheenColorFactor??[0])),
        normalScale: m.normalTexture?.scale ?? 1.0,
        textures,
      });
    });
    const fallback = createPbrMaterial({ name: 'Default material' }),
      scene = json.scenes?.[json.scene ?? 0],
      roots =
        scene?.nodes ??
        (json.nodes ?? [])
          .map((_, i) => i)
          .filter(
            (i) => !(json.nodes ?? []).some((n) => n.children?.includes(i)),
          ),
      entities = [], bindings=[];
    const visit = (index, parent, stack) => {
      if (stack.has(index)) throw new Error('Cyclic glTF node hierarchy');
      const node = json.nodes?.[index];
      if (!node) throw new Error(`Missing glTF node ${index}`);
      const world = multiplyMat4(parent, nodeMatrix(node));
      if (node.mesh !== undefined) {
        normalMatrix3(world); // Reject singular transforms before replacing the live scene.
        const source = json.meshes?.[node.mesh];
        if (!source) throw new Error(`Missing glTF mesh ${node.mesh}`);
        for (const [primitiveIndex, primitive] of source.primitives.entries()) {
          if ((primitive.mode ?? 4) !== 4)
            throw new Error('Only triangle-list glTF primitives are supported');
          const posIndex = primitive.attributes?.POSITION,
            posAccessor = json.accessors?.[posIndex];
          if (
            !posAccessor ||
            posAccessor.type !== 'VEC3' ||
            posAccessor.componentType !== 5126
          )
            throw new Error('POSITION must be a float VEC3 accessor');
          const pos = accessorData(json, buffers, posIndex),
            normIndex = primitive.attributes?.NORMAL,
            normAccessor =
              normIndex !== undefined ? json.accessors?.[normIndex] : null;
          if (
            normIndex !== undefined &&
            (!normAccessor ||
              normAccessor.type !== 'VEC3' ||
              normAccessor.componentType !== 5126)
          )
            throw new Error('NORMAL must be a float VEC3 accessor');
          const norm =
            normIndex !== undefined
              ? accessorData(json, buffers, normIndex)
              : null;
          if (norm && norm.length !== pos.length)
            throw new Error('POSITION and NORMAL counts do not match');
          const uvIndex = primitive.attributes.TEXCOORD_0;
          let uvs;
          if (uvIndex !== undefined) {
            const a = json.accessors?.[uvIndex];
            if (
              a?.type !== 'VEC2' ||
              a.count !== pos.length / 3 ||
              !(a.componentType === 5126
                ? !a.normalized
                : [5121, 5123].includes(a.componentType) && a.normalized)
            )
              throw new Error('Invalid TEXCOORD_0');
            const raw = accessorData(json, buffers, uvIndex);
            uvs = a.normalized
              ? Float32Array.from(
                  raw,
                  (n) => n / (a.componentType === 5121 ? 255 : 65535),
                )
              : raw;
          }
          if (
            primitive.indices !== undefined &&
            json.accessors?.[primitive.indices]?.type !== 'SCALAR'
          )
            throw new Error('Indices must be SCALAR');
          let indices =
            primitive.indices !== undefined
              ? accessorData(json, buffers, primitive.indices)
              : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
          if (!(
            indices instanceof Uint8Array ||
            indices instanceof Uint16Array ||
            indices instanceof Uint32Array
          ))
            throw new Error(
              'Indices must use an unsigned integer component type',
            );
          if (indices.some((i) => i >= pos.length / 3))
            throw new Error('Index outside POSITION range');
          if (indices.length % 3)
            throw new Error('Triangle indices must be divisible by three');
          const material =
            primitive.material !== undefined
              ? materials[primitive.material]
              : fallback;
          if (!material)
            throw new Error(`Missing glTF material ${primitive.material}`);
          if (!uvs && Object.keys(material.textures).length)
            throw new Error('Missing TEXCOORD_0');
          bindings.push({node:index,skin:node.skin,attributes:primitive.attributes})
          entities.push({
            name: `${node.name ?? source.name ?? 'Mesh'}:${primitiveIndex}`,
            mesh: {
              uvs,
              positions: pos,
              colors: vertexColors(json, buffers, primitive.attributes.COLOR_0, pos.length / 3),
              normals: norm ?? computeNormals(pos, indices),
              indices,
            },
            material,
            modelMatrix: world,
          });
        }
      }
      const next = new Set(stack);
      next.add(index);
      for (const child of node.children ?? []) visit(child, world, next);
    };
    const identity = new Float32Array([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    ]);
    for (const root of roots) visit(root, identity, new Set());
    const motion=decodeMotion(json,i=>accessorData(json,buffers,i),bindings,entities)
    const model={entities,materials,asset:json.asset,motion}
    poseModel(model)
    return model
  }
}
