import { MaterialBudget, rgbaMipBytes } from './material-budget.js';
import { MipGenerator } from './gpu-mips.js';
import { uploadGpuKTX2 } from './ktx2.js';
const slots = [
  'baseColor',
  'metallicRoughness',
  'normal',
  'emissive',
  'occlusion',
];

export class GpuMaterials {
  constructor(device, layout, limit) {
    this.device = device;
    this.layout = layout;
    this.mips = new MipGenerator(device);
    this.budget = new MaterialBudget(limit);
    this.bindings = new WeakMap();
    this.sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 4,
    });
    this.white = this.allocate(1, 1, 'rgba8unorm');
    device.queue.writeTexture(
      { texture: this.white },
      new Uint8Array([255, 255, 255, 255]),
      {},
      [1, 1],
    );
    this.fallback = this.group([]);
  }
  allocate(width, height, format) {
    const U = GPUTextureUsage;
    return this.device.createTexture({
      size: [width, height],
      mipLevelCount: 1 + Math.floor(Math.log2(Math.max(width, height))),
      format,
      usage: U.TEXTURE_BINDING | U.COPY_DST | U.RENDER_ATTACHMENT,
    });
  }
  group(maps) {
    return this.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: this.sampler },
        ...slots.map((_, i) => ({
          binding: i + 1,
          resource:
            maps[i]?.view ?? (maps[i]?.texture ?? this.white).createView(),
        })),
      ],
    });
  }
  async prepare(model, onChange = () => {}) {
    this.budget ??= new MaterialBudget();
    const cache = new Map(),
      groups = new Map();
    let active = true,
      published = false;
    let resume;
    const gate = new Promise((resolve) => {
      resume = resolve;
    });
    const rebuild = (entry, error) => {
      if (!active || !published) return;
      let changed = false;
      for (const [material, state] of groups) {
        if (
          !state.maps.includes(entry) ||
          this.bindings.get(material) !== state.group
        )
          continue;
        state.group = this.group(state.maps);
        this.bindings.set(material, state.group);
        changed = true;
      }
      if (changed) onChange(error);
    };
    const controller = new AbortController();
    const release = () => {
      if (!active) return;
      active = false;
      controller.abort();
      resume();
      for (const [material, state] of groups)
        if (this.bindings.get(material) === state.group)
          this.bindings.delete(material);
      for (const entry of cache.values()) {
        if (entry.complete) entry.texture?.destroy();
        entry.free?.();
      }
    };
    try {
      for (const { material } of model.entities) {
        if (groups.has(material)) continue;
        if (material.alphaMode === 'BLEND')
          throw new Error('Blended glTF materials require WebGL2');
        const maps = [];
        for (const slot of slots) {
          const ref = material.textures?.[slot];
          if (!ref) {
            maps.push(null);
            continue;
          }
          const blob = model.images.get(ref.uri);
          const key = ref.encoding + ':' + ref.uri;
          if (!cache.has(key)) {
            const entry = { view: null, texture: null, complete: false };
            cache.set(key, entry);
            if (
              blob.type === 'image/ktx2' ||
              /\.ktx2(?:[?#]|$)/i.test(ref.uri)
            ) {
              let resolveFirst, rejectFirst;
              const first = new Promise((resolve, reject) => {
                resolveFirst = resolve;
                rejectFirst = reject;
              });
              let seen = false;
              entry.task = uploadGpuKTX2(
                this.device,
                blob,
                ref,
                async (view, level, texture) => {
                  if (!active) throw Error('Texture stream cancelled');
                  entry.view = view;
                  entry.texture = texture;
                  if (!seen) {
                    seen = true;
                    resolveFirst();
                    await gate;
                  } else rebuild(entry);
                  if (!active) throw Error('Texture stream cancelled');
                },
                (bytes) => {
                  entry.free = this.budget.reserve(bytes);
                },
                controller.signal,
              ).then(
                (texture) => {
                  entry.complete = true;
                  if (!active) {
                    texture.destroy();
                    entry.free?.();
                  }
                },
                (error) => {
                  entry.free?.();
                  entry.texture = null;
                  entry.view = null;
                  if (!seen) rejectFirst(error);
                  else rebuild(entry, error);
                },
              );
              await first;
            } else {
              const image = await createImageBitmap(blob, {
                colorSpaceConversion: 'none',
                premultiplyAlpha: 'none',
              });
              try {
                if (
                  Math.max(image.width, image.height) >
                  this.device.limits.maxTextureDimension2D
                )
                  throw new Error('Texture exceeds device limit');
                entry.free = this.budget.reserve(
                  rgbaMipBytes(image.width, image.height),
                );
                entry.complete = true;
                const texture = this.allocate(
                  image.width,
                  image.height,
                  ref.encoding === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm',
                );
                entry.texture = texture;
                this.device.queue.copyExternalImageToTexture(
                  { source: image },
                  { texture },
                  [image.width, image.height],
                );
                this.mips.generate(texture);
              } finally {
                image.close();
              }
            }
          }
          maps.push(cache.get(key));
        }
        groups.set(material, { maps, group: this.group(maps) });
      }
      for (const [material, state] of groups)
        this.bindings.set(material, state.group);
      published = true;
      resume();
      return release;
    } catch (error) {
      release();
      throw error;
    }
  }
}
