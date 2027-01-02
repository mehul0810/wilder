import { scanProject } from './scan-stream.js';
import { placeTiles } from './scan-placement.js';

const MiB = 1024 ** 2;
async function read(name, limit, signal, fetcher, exact) {
  // A stalled speculative transfer must not block subsequent uploads forever.
  const timeout = AbortSignal.timeout(60000);
  signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetcher('./scans/' + name, {
    mode: 'same-origin',
    redirect: 'error',
    signal,
  });
  if (!response.ok || !response.body)
    throw Error('Cannot load ' + name + ' (' + response.status + ')');
  const reader = response.body.getReader(),
    parts = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw Error(name + ' exceeds declared budget');
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (exact && bytes !== limit) throw Error('Unexpected tile length: ' + name);
  return new File(parts, name);
}

// Only the index is fetched here. Level demand and eviction are shared
// with local survey imports. Never follow URLs from a scan document.
export async function networkTiles(signal, fetcher = fetch) {
  const index = await read('scan.json', MiB, signal, fetcher, false);
  const { tiles } = JSON.parse(await index.text());
  if (!Array.isArray(tiles) || tiles.length > 4096)
    throw Error('Invalid network tile count');
  const files = [index];
  for (const tile of tiles) {
    const levels = tile.details ?? [];
    if (!Array.isArray(levels) || levels.length > 6)
      throw Error('Invalid network detail count');
    for (const { file: name, bytes: size } of [tile, ...levels]) {
      if (
        typeof name !== 'string' ||
        !/^[a-z0-9_-]+\.glb(?:\.gz)?$/i.test(name) ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > 32 * MiB
      )
        throw Error('Expected a flat GLB name and compressed byte count');
      files.push({
        name,
        size,
        load: (signal) => read(name, size, signal, fetcher, true),
      });
    }
  }
  const { local, manifest } = await scanProject(files);
  return placeTiles(local, manifest.placement);
}
