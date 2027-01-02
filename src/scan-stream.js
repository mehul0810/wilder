import { importModel } from './model-import.js';

// The budget counts encoded bytes, not expanded textures or driver memory.
// Each tile is authored in world coordinates and can be decoded independently.
export async function scanTiles(files) {
  const index = files.filter((f) => /\.json$/i.test(f.name));
  const byName = new Map(files.map((f) => [f.name, f]));
  if (
    index.length !== 1 ||
    byName.size !== files.length ||
    index[0].size > 1024 * 1024
  )
    throw Error('Select one scan manifest and uniquely named GLB tiles');
  const { tiles } = JSON.parse(await index[0].text());
  if (!Array.isArray(tiles) || !tiles.length || tiles.length > 4096)
    throw Error('Invalid scan manifest');
  const names = new Set();
  return tiles.map(({ file, center, range }) => {
    const source = byName.get(file);
    if (
      !source?.size ||
      !/\.glb$/i.test(file) ||
      names.has(file) ||
      !Array.isArray(center) ||
      center.length !== 3 ||
      !center.every(Number.isFinite) ||
      !Number.isFinite(range) ||
      range <= 0
    )
      throw Error('Invalid or missing scan tile ' + file);
    names.add(file);
    return { source, center, range };
  });
}

export class ScanStream {
  constructor(
    scene,
    renderer,
    tiles,
    notify,
    limit = 32 * 1024 * 1024,
    decode = importModel,
  ) {
    if (tiles.some((t) => t.source.size > limit))
      throw Error('Scan tile exceeds stream budget');
    Object.assign(this, { scene, renderer, tiles, notify, limit, decode });
    this.pages = new Map();
    this.failed = new Set();
    this.wanted = new Set();
    this.bytes = 0;
  }
  update(eye) {
    if (this.closed) return;
    if (this.eye && this.eye.every((v, i) => v === eye[i])) return this.pending;
    this.eye = [...eye];
    const candidates = this.tiles
      .map((tile) => ({
        tile,
        d: Math.hypot(
          tile.center[0] - eye[0],
          tile.center[1] - eye[1],
          tile.center[2] - eye[2],
        ),
      }))
      .filter(({ tile, d }) => d <= tile.range && !this.failed.has(tile))
      .sort((a, b) => a.d - b.d);
    let left = this.limit;
    this.wanted.clear();
    for (const { tile } of candidates) {
      if (tile.source.size > left) continue;
      left -= tile.source.size;
      this.wanted.add(tile);
    }
    for (const tile of this.pages.keys())
      if (!this.wanted.has(tile)) this.release(tile);
    if (!this.pending && this.wanted.size > this.pages.size)
      this.pending = this.drain().finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
  async drain() {
    // Read the latest plan after every await. Only one decoder/upload at a time.
    while (!this.closed) {
      const tile = [...this.wanted].find((t) => !this.pages.has(t));
      if (!tile) return;
      let free;
      const ids = [];
      try {
        const model = await this.decode(tile.source);
        if (!this.wanted.has(tile)) continue;
        if (!model.entities.length) throw Error('Empty scan tile');
        free = await this.renderer.prepareModel(model);
        if (!this.wanted.has(tile)) {
          free();
          continue;
        }
        for (const entity of model.entities) ids.push(this.scene.add(entity));
        this.pages.set(tile, { ids, free });
        this.bytes += tile.source.size;
      } catch (error) {
        for (const id of ids) this.scene.remove(id);
        free?.();
        if (!this.wanted.has(tile)) continue;
        this.eye = null;
        this.failed.add(tile);
        this.wanted.delete(tile);
        this.error = tile.source.name + ' — ' + error.message;
      }
      this.notify();
    }
  }
  release(tile) {
    const { ids, free } = this.pages.get(tile);
    for (const id of ids) this.scene.remove(id);
    free();
    this.pages.delete(tile);
    this.bytes -= tile.source.size;
  }
  dispose() {
    this.closed = true;
    this.wanted.clear();
    for (const tile of this.pages.keys()) this.release(tile);
  }
}
