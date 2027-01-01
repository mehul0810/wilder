import { GeometryPages, selectDetail } from './virtual-detail.js';
import { TileCache } from './virtual-texture.js';
import { siteGeometry } from './site-geometry.js';

// Pages own geometry and its unique facade map together. Distance bands
// determine the level, nearest lots take priority under a hard memory cap.
export class PageCache {
  constructor(limit) {
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new RangeError('Invalid page budget');
    this.limit = limit;
    this.pages = new Map();
    this.bytes = 0;
  }
  remove(key) {
    const page = this.pages.get(key);
    if (!page) return;
    this.pages.delete(key);
    this.bytes -= page.bytes;
    page.release();
  }
  retain(keys) {
    const keep = new Set(keys);
    for (const key of this.pages.keys()) if (!keep.has(key)) this.remove(key);
  }
  add(key, page) {
    if (
      this.pages.has(key) ||
      !Number.isSafeInteger(page.bytes) ||
      page.bytes < 0 ||
      this.bytes + page.bytes > this.limit
    ) {
      page.release();
      return false;
    }
    this.pages.set(key, page);
    this.bytes += page.bytes;
    return true;
  }
}

export const lots = Array.from({ length: 20 }, (_, i) => ({
  id: i,
  x: i < 10 ? -25 : 27,
  z: (i % 10) * 9 - 40.5,
  height: 8 + 4 * ((i * 7) % 3),
}));
export function districtPlan([x, , z], budget) {
  const sorted = lots
    .map((lot) => ({ ...lot, d: Math.hypot(lot.x - x, lot.z - z) }))
    .sort((a, b) => a.d - b.d);
  const plan = [];
  const minimum = Math.ceil((32 * 32 * 16) / 3) + 4096;
  const count = Math.min(sorted.length, Math.floor(budget / minimum));
  for (const lot of sorted.slice(0, count)) {
    // Keep all admitted lots visible before upgrading nearby facades.
    const reserve = (count - plan.length - 1) * minimum;
    for (const size of [128, 64, 32]) {
      if ((size === 128 && lot.d > 25) || (size === 64 && lot.d > 52)) continue;
      const cost =
        Math.ceil((size * size * 16) / 3) + (size === 128 ? 24576 : 4096);
      if (cost + reserve > budget) continue;
      budget -= cost;
      plan.push({ ...lot, size, key: lot.id + '-' + size, cost });
      break;
    }
  }
  return plan;
}
function building(lot) {
  const { id, x, z, height, size } = lot;
  const material = {
    facadeId: id,
    tileMetres: 4,
    roughnessFactor: 0.73,
    metallicFactor: 0,
    textures: { baseColor: { uri: 'facade', encoding: 'srgb' } },
  };
  const entities = [];
  const g = siteGeometry({ add: (e) => entities.push(e) });
  const tint = [0.88, 0.9, 0.91];
  g.box(material, tint, x, height / 2, z, 10, height, 7);
  g.box(material, [0.28, 0.26, 0.24], x, height + 0.12, z, 10.4, 0.24, 7.4);
  if (size === 128) {
    for (let y = 4; y < height; y += 4)
      g.box(material, [0.56, 0.54, 0.52], x, y, z, 10.6, 0.16, 7.3);
    for (let y = 4; y < height; y += 4)
      g.box(
        material,
        [0.13, 0.11, 0.09],
        x + Math.sign(-x) * 5.25,
        y + 0.95,
        z,
        0.065,
        0.065,
        6.52,
      );
    g.box(
      material,
      [0.38, 0.33, 0.31],
      x + Math.sign(-x) * 5.38,
      2.55,
      z,
      0.88,
      0.2,
      3.5,
    );
  }
  g.flush();
  const entity = entities[0];
  // Map the street elevation in local coordinates. Roof, awning and
  // balconies sample an unpatterned corner of the base material.
  const { positions, normals, uvs } = entity.mesh;
  for (let i = 0; i < positions.length / 3; i++) {
    if (i >= 24 || normals[i * 3 + 1] !== 0) {
      uvs[i * 2] = uvs[i * 2 + 1] = 0.015;
    } else if (normals[i * 3] !== 0)
      uvs[i * 2] = (positions[i * 3 + 2] - z + 3) / 4;
  }
  entity.bounds = { min: [x - 6, 0, z - 4], max: [x + 6, height + 0.3, z + 4] };
  entity.staticBounds = true;
  return entity;
}
// Thin balcony posts share one draw per near lot. WebGPU compacts
// these instances in compute for camera and shadow passes.
function railings({ x, z, height }) {
  const parts = [];
  const g = siteGeometry({ add: (e) => parts.push(e) });
  g.box(
    { metallicFactor: 0.63, roughnessFactor: 0.35 },
    [0.1, 0.09, 0.08],
    0,
    0.47,
    0,
    0.045,
    0.94,
    0.045,
  );
  g.flush();
  const side = x < 0 ? 1 : -1;
  const posts = [];
  for (let y = 4; y < height; y += 4) {
    for (let i = -7; i <= 7; i++)
      posts.push(x + side * 5.25, y, z + i * 0.46, 1, 0, 1, 1, 1);
  }
  return {
    ...parts[0],
    instances: new Float32Array(posts),
    staticInstances: true,
  };
}
async function facade({ size, id }) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.scale(size / 128, size / 128);
  ctx.fillStyle = ['#b19c87', '#d2cbbd', '#797875', '#ab8061'][id % 4];
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 128; i += 8) {
    ctx.fillStyle = 'rgba(0,0,0,.11)';
    ctx.fillRect(0, i, 128, 1);
  }
  for (let x = 10; x < 128; x += 64) {
    ctx.fillStyle = '#403d39';
    ctx.fillRect(x, 21, 43, 68);
    ctx.fillStyle = id % 5 === 0 ? '#edc18a' : '#405261';
    ctx.fillRect(x + 3, 25, 37, 60);
    ctx.fillStyle = '#212a31';
    ctx.fillRect(x + 20, 23, 2, 64);
    ctx.fillStyle = '#e4d6c4';
    ctx.fillRect(x - 3, 87, 49, 4);
  }
  return canvas.convertToBlob();
}

// Travel along the west sidewalk. Sample detail every four metres to
// avoid uploading a new set of textures for subpixel camera motion.
export function districtCamera(seconds) {
  const z = 38 * Math.cos(seconds * 0.22);
  return {
    position: [-15, 2.8, z],
    target: [-25, 3, z - 6],
    station: [-15, 2.8, 4 * Math.round(z / 4)],
  };
}

export class District {
  constructor(scene, renderer, limit = 640 * 1024, makeImage = facade) {
    this.scene = scene;
    this.renderer = renderer;
    this.cache = new PageCache(limit);
    this.makeImage = makeImage;
    this.geometry = new GeometryPages(scene, renderer);
    this.tiles = new TileCache();
    this.stats = {
      uploads: 0,
      evictions: 0,
      discarded: 0,
      peakBytes: 0,
      peakStagedBytes: 0,
    };
  }
  resetDetail() {
    this.geometry.update({ selected: new Map(), bytes: 0 });
    this.tiles.update([]);
    this.scene.virtualAtlas = null;
    this.viewKey = null;
  }
  refine(camera, width, height, enabled, playing) {
    const key = [
      this.stats.uploads,
      this.stats.evictions,
      width,
      height,
      camera.fov,
      ...camera.position,
      ...camera.target,
      enabled,
    ].join(',');
    if (key !== this.viewKey) {
      this.viewKey = key;
      const lots = enabled
        ? [...this.cache.pages.values()]
            .filter((p) => !p.fallback)
            .map((p) => p.lot)
        : [];
      const selection = selectDetail(lots, camera, width, height);
      this.geometry.update(selection);
      this.demand = selection.textures;
    } else if (!this.tiles.pending) return;
    this.tiles.update(this.demand, playing ? 8 : 64);
    this.scene.virtualAtlas = this.tiles.slots.size ? this.tiles : null;
  }
  get fallbacks() {
    return [...this.cache.pages.values()].filter((p) => p.fallback).length;
  }
  // A single worker owns publication. Multiple moves during a decode
  // collapse into the latest request, with at most one staged page.
  move(eye) {
    const key = eye?.join(',') ?? 'off';
    if (key === this.station) return this.pending ?? Promise.resolve();
    this.station = key;
    if (!eye) this.resetDetail();
    this.request = eye ? districtPlan(eye, this.cache.limit) : [];
    if (!this.pending)
      this.pending = Promise.resolve().then(() => this.drain());
    return this.pending;
  }
  async drain() {
    try {
      while (this.request) {
        const plan = this.request;
        this.request = null;
        const wanted = new Set(plan.map((p) => p.id));
        const resident = new Map();
        for (const [key, page] of this.cache.pages) {
          if (!wanted.has(page.lot.id)) this.cache.remove(key);
          else resident.set(page.lot.id, page.lot);
        }
        // Downgrade first so upgrades fit. Keep the previous version
        // drawable until its replacement has finished uploading.
        const changes = plan.filter((p) => !this.cache.pages.has(p.key));
        const upgrade = (p) => Number(p.cost > (resident.get(p.id)?.cost ?? 0));
        changes.sort((a, b) => upgrade(a) - upgrade(b));
        for (const lot of changes) {
          const entity = building(lot);
          let free,
            fallback = false;
          this.stats.peakStagedBytes = Math.max(
            this.stats.peakStagedBytes,
            this.cache.bytes + lot.cost,
          );
          try {
            const image = await this.makeImage(lot);
            if (this.request) break;
            free = await this.renderer.prepareModel({
              entities: [entity],
              images: new Map([['facade', image]]),
            });
          } catch {
            fallback = true;
            entity.material = { baseColorFactor: [0.48, 0.39, 0.33, 1] };
            free = () => this.renderer.releaseMesh(entity.mesh);
          }
          if (this.request) {
            free();
            this.stats.discarded++;
            break;
          }
          const old = resident.get(lot.id);
          if (old) this.cache.remove(old.key);
          this.publish(lot, entity, free, fallback);
        }
      }
    } catch (error) {
      this.station = null;
      throw error;
    } finally {
      this.pending = null;
    }
  }
  publish(lot, entity, free, fallback) {
    const id = this.scene.add(entity);
    const rail = lot.size === 128 ? railings(lot) : null;
    const railId = rail && this.scene.add(rail);
    const accepted = this.cache.add(lot.key, {
      lot,
      fallback,
      bytes: lot.cost,
      release: () => {
        this.stats.evictions++;
        if (rail) {
          this.scene.remove(railId);
          this.renderer.releaseInstances?.(rail.instances);
          this.renderer.releaseMesh(rail.mesh);
        }
        this.scene.remove(id);
        free();
      },
    });
    if (!accepted) throw Error('District exceeded its planned residency');
    this.stats.uploads++;
    this.stats.peakBytes = Math.max(this.stats.peakBytes, this.cache.bytes);
  }
}
