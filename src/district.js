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
  retain(keys) {
    const keep = new Set(keys);
    for (const [key, page] of this.pages)
      if (!keep.has(key)) {
        page.release();
        this.bytes -= page.bytes;
        this.pages.delete(key);
      }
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
  height: 5 + 3 * ((i * 7) % 4),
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
    for (let y = 3; y < height; y += 3)
      g.box(material, [0.56, 0.54, 0.52], x, y, z, 10.6, 0.16, 7.3);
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
  for (let y = 3; y < height; y += 3) {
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
export class District {
  constructor(scene, renderer, limit = 640 * 1024) {
    this.scene = scene;
    this.renderer = renderer;
    this.cache = new PageCache(limit);
  }
  async move(eye) {
    const plan = districtPlan(eye, this.cache.limit);
    this.cache.retain(plan.map((p) => p.key));
    for (const lot of plan) {
      if (this.cache.pages.has(lot.key)) continue;
      const entity = building(lot);
      let free;
      try {
        const image = await facade(lot);
        free = await this.renderer.prepareModel({
          entities: [entity],
          images: new Map([['facade', image]]),
        });
      } catch {
        entity.material = { baseColorFactor: [0.48, 0.39, 0.33, 1] };
        free = () => this.renderer.releaseMesh(entity.mesh);
      }
      const id = this.scene.add(entity);
      const rail = lot.size === 128 ? railings(lot) : null;
      const railId = rail && this.scene.add(rail);
      this.cache.add(lot.key, {
        bytes: lot.cost,
        release: () => {
          if (rail) {
            this.scene.remove(railId);
            this.renderer.releaseInstances?.(rail.instances);
            this.renderer.releaseMesh(rail.mesh);
          }
          this.scene.remove(id);
          free();
        },
      });
    }
  }
}
