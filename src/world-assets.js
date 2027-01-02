import { expandTile, geometryBytes } from './scan-stream.js';
import { importModel } from './model-import.js';
import { validateProject } from './world-project.js';

const MiB = 1024 ** 2;
export const maxFile = 64 * MiB,
  maxWorld = 128 * MiB;

export function checkClips(item, model) {
  const count = model.motion?.clips.length ?? 0;
  if (item && (item.clip >= count || item.second >= count))
    throw Error('Missing animation clip in ' + item.file);
}

export async function loadAsset(
  file,
  renderer,
  onChange,
  assets,
  item,
  decode = importModel,
) {
  if (!/\.glb(\.gz)?$/i.test(file.name) || !file.size || file.size > maxFile)
    throw Error('Select a self-contained GLB or GLB.gz up to 64 MiB');
  let bytes = 0,
    geometry = 0;
  for (const asset of assets.values()) {
    bytes += asset.file.size;
    geometry += asset.geometry;
  }
  const expanded = await expandTile(file, Math.min(maxFile, maxWorld - bytes));
  if (bytes + expanded.size > maxWorld)
    throw Error('Expanded world models exceed 128 MiB');
  const header = new DataView(await expanded.slice(0, 12).arrayBuffer());
  if (
    header.byteLength !== 12 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== expanded.size
  )
    throw Error('Invalid GLB header or length in ' + file.name);
  const model = await decode(expanded);
  if (!model.entities.length) throw Error('The model contains no meshes');
  checkClips(item, model);
  const size = geometryBytes(model.entities);
  if (geometry + size > maxWorld)
    throw Error('World mesh buffers exceed 128 MiB');
  const free = await renderer.prepareModel(model, onChange);
  return { model, free, geometry: size, file: expanded };
}

// Build a complete replacement first. Failed imports leave the live scene
// and its undo history intact. Callers may explicitly allow missing links.
export async function prepareWorld(
  stage,
  project,
  resolve,
  allowMissing = false,
) {
  validateProject(project);
  const pending = new Map();
  try {
    for (const item of project.objects) {
      if (item.kind !== 'model') continue;
      const file = await resolve(item.file);
      if (!file && allowMissing) continue;
      if (!file) throw Error('Missing model ' + item.file);
      pending.set(item.file, await stage.load(file, pending, item));
    }
    return pending;
  } catch (error) {
    for (const asset of pending.values()) asset.free();
    throw error;
  }
}

export async function readWorldFile(name, signal) {
  if (!/^(world\.json|model-([1-9]|1[0-6])\.glb)$/.test(name))
    throw Error('Invalid build filename');
  const response = await fetch('./' + name, {
    signal,
    mode: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok || !response.body) throw Error('Cannot read ' + name);
  const limit = name === 'world.json' ? MiB : maxFile;
  const reader = response.body.getReader(),
    parts = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw Error(name + ' exceeds the size limit');
      }
      parts.push(value);
    }
    return new File(parts, name);
  } finally {
    reader.releaseLock();
  }
}
