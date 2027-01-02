import { rangeIndex } from './scan-index.js';
import { placeTiles, placeModel } from './scan-placement.js';
import { meshLod } from './mesh-lod.js';
import { scanView, selectScanLevels } from './scan-projection.js';
import { importModel } from './model-import.js';

// A separate expansion cap bounds gzip input before it reaches the glTF
// loader. Count actual bytes from the stream, never the untrusted trailer.
export async function expandTile(source, limit = 64 * 1024 * 1024) {
  if (!/\.glb\.gz$/i.test(source.name)) return source;
  if (!globalThis.DecompressionStream) throw Error('Gzip unavailable');
  const chunks = [];
  let bytes = 0;
  const reader = source
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw Error('Expanded scan exceeds budget');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new File(chunks, source.name.slice(0, -3), {
    type: 'model/gltf-binary',
  });
}

// Count unique backing stores for decoded mesh attributes within a page.
// Texture expansion, animation state and driver copies are outside this cap.
export function geometryBytes(entities) {
  const buffers = new Set();
  for (const entity of entities)
    for (const value of Object.values(entity.mesh ?? {}))
      if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
  let bytes = 0;
  for (const buffer of buffers) bytes += buffer.byteLength;
  return bytes;
}

// Each tile is authored in world coordinates and can be decoded independently.
export async function scanTiles(files) {
  const { local, manifest } = await scanProject(files);
  return placeTiles(local, manifest.placement);
}
export async function scanProject(files) {
  const index = files.filter((f) => /\.json$/i.test(f.name));
  const byName = new Map(files.map((f) => [f.name, f]));
  if (
    index.length !== 1 ||
    byName.size !== files.length ||
    index[0].size > 1024 * 1024
  )
    throw Error('Select one scan manifest and uniquely named GLB tiles');
  const manifest = JSON.parse(await index[0].text());
  const { tiles } = manifest;
  if (!Array.isArray(tiles) || !tiles.length || tiles.length > 4096)
    throw Error('Invalid scan manifest');
  const names = new Set();
  const local = tiles.map(
    ({ file, center, range, radius, autoLod, details = [] }) => {
      const source = byName.get(file);
      if (
        !source?.size ||
        !/\.glb(?:\.gz)?$/i.test(file) ||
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
      const positiveFloat = (n) =>
        Number.isFinite(n) &&
        Number.isFinite(Math.fround(n)) &&
        Math.fround(n) > 0;
      if (
        radius !== undefined &&
        (!positiveFloat(radius) ||
          !center.every((v) => Number.isFinite(Math.fround(v))))
      )
        throw Error('Invalid scan radius or center');
      if (
        autoLod !== undefined &&
        (!Number.isInteger(autoLod) ||
          autoLod < 2 ||
          autoLod > 128 ||
          details.length)
      )
        throw Error('Expected autoLod grid 2–128 without authored levels');
      let minimum = 0;
      let previous = range;
      const levels = details.map(({ file, range, minPixels }) => {
        if (radius !== undefined) {
          if (!positiveFloat(minPixels) || Math.fround(minPixels) <= minimum)
            throw Error('Expected increasing scan pixel thresholds');
          minimum = Math.fround(minPixels);
        } else if (minPixels !== undefined)
          throw Error('Scan pixel thresholds need a radius');
        const source = byName.get(file);
        if (
          !source?.size ||
          !/\.glb(?:\.gz)?$/i.test(file) ||
          names.has(file) ||
          !Number.isFinite(range) ||
          range <= 0 ||
          range >= previous
        )
          throw Error('Invalid scan detail ' + file);
        previous = range;
        names.add(file);
        return { source, range, minPixels };
      });
      return { source, center, range, levels, radius, autoLod };
    },
  );
  return { local, manifest };
}

export class ScanStream {
  constructor(
    scene,
    renderer,
    tiles,
    notify,
    limit = 32 * 1024 * 1024,
    decode = importModel,
    geometryLimit = 96 * 1024 * 1024,
  ) {
    if (tiles.some((t) => t.source.size > limit))
      throw Error('Scan tile exceeds stream budget');
    Object.assign(this, { scene, renderer, tiles, notify, limit, decode });
    if (!Number.isSafeInteger(geometryLimit) || geometryLimit <= 0)
      throw RangeError('Invalid geometry budget');
    this.geometryLimit = geometryLimit;
    this.nearby = rangeIndex(tiles);
    this.downloads = new Map();
    this.network = { requests: 0, aborts: 0, bytes: 0, peakInFlight: 0 };
    this.geometryBytes = 0;
    this.refined = 0;
    this.pages = new Map();
    this.failed = new Set();
    this.deferred = new Map();
    this.wanted = new Map();
    this.bytes = 0;
    this.projected = tiles.some((t) => t.radius && t.levels.length);
    if (this.projected) {
      try {
        this.selector = renderer.createScanSelector?.(tiles);
      } catch {
        this.selector = null;
      }
    }
  }
  update(eye, camera) {
    if (this.closed) return;
    const view = this.projected && camera ? scanView(eye, camera) : null;
    if (
      this.eye?.every((v, i) => v === eye[i]) &&
      (view === this.view || view?.every((v, i) => v === this.view?.[i]))
    )
      return this.selecting ?? this.pending;
    this.eye = [...eye];
    this.view = view;
    this.candidates = this.nearby(this.eye);
    if (!view || !this.selector) {
      this.mask = view
        ? selectScanLevels(this.tiles, view, this.candidates)
        : null;
      this.mode = view ? 'CPU' : 'range';
      return this.schedule();
    }
    // Enforce range changes immediately. Keep the last detail mask while
    // the GPU works so moving cameras don't repeatedly revert to coarse.
    this.schedule();
    if (!this.selecting) this.selecting = this.project(view);
    return this.selecting;
  }
  async project(view) {
    let mask;
    try {
      mask = await this.selector.select(view);
    } catch {
      if (this.closed) return;
      this.selector.destroy();
      this.selector = null;
    }
    this.selecting = null;
    if (this.closed || !this.view) return;
    // Coalesce camera changes during a readback. Never apply an obsolete
    // request or starve a continuously moving camera waiting for a match.
    const current = mask && view === this.view;
    const next = current
      ? mask
      : selectScanLevels(this.tiles, this.view, this.candidates);
    const changed = !this.mask || next.some((v, i) => v !== this.mask[i]);
    this.mask = next;
    this.mode = current ? 'GPU' : 'CPU';
    const pending = changed ? this.schedule() : this.pending;
    this.notify(false);
    return pending;
  }
  schedule() {
    this.plan();
    if (!this.pending && this.next())
      this.pending = this.drain().finally(() => {
        this.pending = null;
        // A readback can change demand just after drain finished.
        if (!this.closed && this.next()) return this.schedule();
      });
    return this.pending;
  }
  plan() {
    // Reconsider budget pressure separately from malformed data. A move
    // can evict enough pages to make an earlier rejection affordable.
    for (const tile of this.pages.keys()) {
      const distance = Math.hypot(
        ...tile.center.map((v, i) => v - this.eye[i]),
      );
      if (distance > tile.range) this.release(tile);
      else
        for (const lod of this.pages.get(tile).lods ?? [])
          lod.set(distance, tile.range, this.renderer);
    }
    for (const [level, { tile, geometry }] of this.deferred) {
      const replacing = this.pages.get(tile)?.geometry ?? 0;
      if (this.geometryBytes - replacing + geometry <= this.geometryLimit) {
        this.deferred.delete(level);
        if (!this.deferred.size) this.error = null;
      }
    }
    // Reserve coarse coverage first, then spend remaining bytes near the eye.
    // A resident page stays visible while a replacement is being prepared.
    const [x, y, z] = this.eye;
    const candidates = [];
    for (const { index, tile } of this.candidates) {
      const c = tile.center;
      const d = Math.hypot(c[0] - x, c[1] - y, c[2] - z);
      if (d <= tile.range && !this.failed.has(tile) && !this.deferred.has(tile))
        candidates.push({ tile, d, index });
    }
    candidates.sort((a, b) => a.d - b.d || a.index - b.index);
    let left = this.limit;
    this.wanted.clear();
    for (const { tile } of candidates) {
      if (tile.source.size > left) continue;
      left -= tile.source.size;
      this.wanted.set(tile, tile);
    }
    for (const { tile, d, index } of candidates) {
      if (!this.wanted.has(tile)) continue;
      let best = tile;
      for (const [j, level] of (tile.levels ?? []).entries()) {
        const leave = this.pages.get(tile)?.level === level ? 1.1 : 1;
        if (
          tile.radius &&
          !(this.mask?.[index] & (1 << (j + (leave > 1 ? 8 : 0))))
        )
          continue;
        if (
          d <= level.range * leave &&
          !this.failed.has(level) &&
          !this.deferred.has(level) &&
          level.source.size <= left + tile.source.size
        )
          best = level;
      }
      // A projected tile always stages its base first, even if compressed
      // detail happens to be smaller than that base.
      left +=
        tile.source.size -
        (tile.radius
          ? Math.max(tile.source.size, best.source.size)
          : best.source.size);
      this.wanted.set(tile, best);
    }
    for (const tile of this.pages.keys())
      if (!this.wanted.has(tile)) this.release(tile);
    for (const [level, request] of this.downloads) {
      if (!this.needed(request.tile, level)) this.cancel(level);
    }
  }
  needed(tile, level) {
    return (
      !this.closed &&
      (this.wanted.get(tile) === level ||
        (tile.radius &&
          level === tile &&
          this.wanted.has(tile) &&
          !this.pages.has(tile)))
    );
  }
  cancel(level) {
    const request = this.downloads.get(level);
    if (!request.done) {
      this.network.aborts++;
      request.controller.abort();
    }
    this.downloads.delete(level);
  }
  // Overlap one coarse transfer with decode/upload, but commit sequentially
  // to reserve geometry and swap levels atomically. Observe speculative
  // errors immediately even when the camera leaves before consumption.
  request(tile, level) {
    if (this.downloads.has(level)) return this.downloads.get(level);
    for (const key of this.downloads.keys()) {
      if (
        this.downloads.size < 2 &&
        key.source.size + level.source.size <= this.limit
      )
        break;
      this.cancel(key);
    }
    const controller = new AbortController();
    const request = { tile, controller };
    this.downloads.set(level, request);
    this.network.requests++;
    this.network.peakInFlight = Math.max(
      this.network.peakInFlight,
      this.downloads.size,
    );
    request.result = Promise.resolve()
      .then(() => level.source.load(controller.signal))
      .then(
        (file) => {
          this.network.bytes += file.size;
          return { file };
        },
        (error) => ({ error }),
      )
      .finally(() => {
        request.done = true;
      });
    return request;
  }
  async download(tile, level) {
    const request = this.request(tile, level);
    if (this.downloads.size < 2)
      for (const other of this.wanted.keys()) {
        if (
          other === tile ||
          this.pages.has(other) ||
          !other.source.load ||
          !this.needed(other, other)
        )
          continue;
        if (other.source.size + level.source.size <= this.limit)
          this.request(other, other);
        break;
      }
    const { file, error } = await request.result;
    this.downloads.delete(level);
    if (request.controller.signal.aborted) return null;
    if (error) throw error;
    return file;
  }
  next() {
    // Finish downgrades before upgrades so committed pages stay in budget.
    let candidate, base;
    for (const [tile, level] of this.wanted) {
      const old = this.pages.get(tile)?.level;
      if (old === level) continue;
      if (!old && tile.radius) {
        base ??= [tile, tile];
        continue;
      }
      if (old && old.source.size >= level.source.size) return [tile, level];
      candidate ??= [tile, level];
    }
    return base ?? candidate;
  }
  async drain() {
    while (!this.closed) {
      const request = this.next();
      if (!request) return;
      const [tile, level] = request;
      const valid = () => this.needed(tile, level);
      let free;
      const ids = [];
      try {
        const source = level.source.load
          ? await this.download(tile, level)
          : level.source;
        if (!source || !valid()) continue;
        const file = /\.gz$/i.test(source.name)
          ? await expandTile(source)
          : source;
        if (!valid()) continue;
        const model = await this.decode(file);
        if (!valid()) continue;
        if (!model.entities.length) throw Error('Empty scan tile');
        placeModel(model, tile.matrix);
        let geometry = geometryBytes(model.entities);
        const lods = [];
        if (tile.autoLod && !model.motion && geometry <= this.geometryLimit) {
          const meshes = new Set(model.entities.map((e) => e.mesh));
          for (const mesh of meshes) {
            const lod = meshLod(mesh, tile.autoLod);
            if (!lod) continue;
            geometry += lod.bytes;
            lods.push(lod);
            lod.set(
              Math.hypot(...tile.center.map((v, i) => v - this.eye[i])),
              tile.range,
              this.renderer,
            );
          }
        }
        const replacing = this.pages.get(tile)?.geometry ?? 0;
        if (this.geometryBytes - replacing + geometry > this.geometryLimit) {
          if (geometry <= this.geometryLimit)
            this.deferred.set(level, { tile, geometry });
          throw Error('Decoded geometry exceeds budget');
        }
        free = await this.renderer.prepareModel(model, (error) => {
          if (!this.closed && this.pages.get(tile)?.level === level) {
            if (error)
              this.error = level.source.name + ' — texture: ' + error.message;
            this.notify();
          }
        });
        if (!valid()) {
          free();
          continue;
        }
        for (const entity of model.entities) ids.push(this.scene.add(entity));
        if (this.pages.has(tile)) this.release(tile);
        this.pages.set(tile, { ids, free, level, geometry, lods });
        for (const lod of lods)
          lod.set(
            Math.hypot(...tile.center.map((v, i) => v - this.eye[i])),
            tile.range,
            this.renderer,
          );
        if (tile !== level) this.refined++;
        this.geometryBytes += geometry;
        this.bytes += level.source.size;
      } catch (error) {
        for (const id of ids) this.scene.remove(id);
        free?.();
        if (!valid()) continue;
        if (!this.deferred.has(level)) this.failed.add(level);
        this.error = level.source.name + ' — ' + error.message;
        this.plan();
      }
      this.notify();
    }
  }
  release(tile) {
    const { ids, free, level, geometry } = this.pages.get(tile);
    for (const id of ids) this.scene.remove(id);
    free();
    this.pages.delete(tile);
    if (tile !== level) this.refined--;
    this.geometryBytes -= geometry;
    this.bytes -= level.source.size;
  }
  dispose() {
    this.closed = true;
    for (const key of this.downloads.keys()) this.cancel(key);
    this.selector?.destroy();
    this.selector = null;
    this.wanted.clear();
    for (const tile of this.pages.keys()) this.release(tile);
  }
}
