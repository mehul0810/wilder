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
  return tiles.map(({ file, center, range, details = [] }) => {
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
    if (!Array.isArray(details) || details.length > 6)
      throw Error('Invalid scan detail list');
    let previous = range;
    const levels = details.map(({ file, range }) => {
      const source = byName.get(file);
      if (
        !source?.size ||
        !/\.glb$/i.test(file) ||
        names.has(file) ||
        !Number.isFinite(range) ||
        range <= 0 ||
        range >= previous
      )
        throw Error('Invalid scan detail ' + file);
      previous = range;
      names.add(file);
      return { source, range };
    });
    return { source, center, range, levels };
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
    this.wanted = new Map();
    this.bytes = 0;
  }
  update(eye) {
    if (this.closed) return;
    if (this.eye && this.eye.every((v, i) => v === eye[i])) return this.pending;
    this.eye = [...eye];
    this.plan();
    if (!this.pending && this.next())
      this.pending = this.drain().finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
  plan() {
    // Reserve coarse coverage first, then spend remaining bytes near the eye.
    // A resident page stays visible while a replacement is being prepared.
    const [x, y, z] = this.eye;
    const candidates = [];
    for (const tile of this.tiles) {
      const c = tile.center;
      const d = Math.hypot(c[0] - x, c[1] - y, c[2] - z);
      if (d <= tile.range && !this.failed.has(tile))
        candidates.push({ tile, d });
    }
    candidates.sort((a, b) => a.d - b.d);
    let left = this.limit;
    this.wanted.clear();
    for (const { tile } of candidates) {
      if (tile.source.size > left) continue;
      left -= tile.source.size;
      this.wanted.set(tile, tile);
    }
    for (const { tile, d } of candidates) {
      if (!this.wanted.has(tile)) continue;
      let best = tile;
      for (const level of tile.levels ?? []) {
        const leave = this.pages.get(tile)?.level === level ? 1.1 : 1;
        if (
          d <= level.range * leave &&
          !this.failed.has(level) &&
          level.source.size <= left + tile.source.size
        )
          best = level;
      }
      left += tile.source.size - best.source.size;
      this.wanted.set(tile, best);
    }
    for (const tile of this.pages.keys())
      if (!this.wanted.has(tile)) this.release(tile);
  }
  next() {
    // Finish downgrades before upgrades so committed pages stay in budget.
    let candidate;
    for (const [tile, level] of this.wanted) {
      const old = this.pages.get(tile)?.level;
      if (old === level) continue;
      if (old && old.source.size >= level.source.size) return [tile, level];
      candidate ??= [tile, level];
    }
    return candidate;
  }
  async drain() {
    while (!this.closed) {
      const request = this.next();
      if (!request) return;
      const [tile, level] = request;
      const valid = () => this.wanted.get(tile) === level;
      let free;
      const ids = [];
      try {
        const model = await this.decode(level.source);
        if (!valid()) continue;
        if (!model.entities.length) throw Error('Empty scan tile');
        free = await this.renderer.prepareModel(model);
        if (!valid()) {
          free();
          continue;
        }
        for (const entity of model.entities) ids.push(this.scene.add(entity));
        if (this.pages.has(tile)) this.release(tile);
        this.pages.set(tile, { ids, free, level });
        this.bytes += level.source.size;
      } catch (error) {
        for (const id of ids) this.scene.remove(id);
        free?.();
        if (!valid()) continue;
        this.failed.add(level);
        this.error = level.source.name + ' — ' + error.message;
        this.plan();
      }
      this.notify();
    }
  }
  release(tile) {
    const { ids, free, level } = this.pages.get(tile);
    for (const id of ids) this.scene.remove(id);
    free();
    this.pages.delete(tile);
    this.bytes -= level.source.size;
  }
  dispose() {
    this.closed = true;
    this.wanted.clear();
    for (const tile of this.pages.keys()) this.release(tile);
  }
}
