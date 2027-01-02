import { address, pitch } from './virtual-texture.js';

export async function decodePage(file) {
  const bytes = new Uint8Array(pitch * pitch * 4);
  const reader = file
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  let n = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > bytes.length) {
        await reader.cancel();
        throw Error('Oversized texture page');
      }
      bytes.set(value, n);
      n += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (n !== bytes.length) throw Error('Truncated texture page');
  return bytes;
}

// Procedural pages cover misses while at most two file reads run.
export class FilePages {
  constructor(files, notify, decode = decodePage) {
    this.files = new Map();
    this.notify = notify;
    this.decode = decode;
    this.loading = new Set();
    this.loaded = new Set();
    this.failed = new Set();
    if (!files.length || files.length > 1680)
      throw Error('Select 1–1680 facade pages');
    for (const f of files) {
      const match = /^(\d+)-([0-2])-(\d+)-(\d+)\.rgba\.gz$/.exec(f.name);
      if (!match || !f.size || f.size > 8192)
        throw Error('Invalid facade page ' + f.name);
      const [id, l, x, y] = match.slice(1).map(Number);
      const key = address(id, l, x, y);
      if (id >= 20 || x >= 2 << l || y >= 2 << l || this.files.has(key))
        throw Error('Duplicate or out-of-range page ' + f.name);
      this.files.set(key, f);
    }
  }
  pump(cache) {
    for (const key of this.loaded)
      if (!cache.slots.has(key)) this.loaded.delete(key);
    for (const [key, slot] of cache.slots) {
      if (this.loading.size >= 2) break;
      if (
        !this.files.has(key) ||
        this.loaded.has(key) ||
        this.loading.has(key) ||
        this.failed.has(key)
      )
        continue;
      this.loading.add(key);
      this.decode(this.files.get(key))
        .then(
          (pixels) => {
            if (cache.source !== this || cache.slots.get(key) !== slot) return;
            cache.dirty.set(slot, { pixels });
            cache.changed = true;
            this.loaded.add(key);
          },
          () => this.failed.add(key),
        )
        .finally(() => {
          this.loading.delete(key);
          if (cache.source !== this) return;
          this.pump(cache);
          this.notify();
        });
    }
  }
}
