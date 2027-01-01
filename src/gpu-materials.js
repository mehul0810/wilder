const slots = ['baseColor', 'metallicRoughness', 'normal', 'emissive'];

export class GpuMaterials {
  constructor(device, layout) {
    this.device = device;
    this.layout = layout;
    this.bindings = new WeakMap();
    this.sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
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
          resource: (maps[i] ?? this.white).createView(),
        })),
      ],
    });
  }
  async prepare(model) {
    const cache = new Map(),
      groups = new Map();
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
          if (blob.type === 'image/ktx2' || /\.ktx2$/i.test(ref.uri))
            throw new Error('Use PNG or JPEG with WebGPU');
          const key = ref.encoding + ':' + ref.uri;
          if (!cache.has(key)) {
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
              const texture = this.allocate(
                image.width,
                image.height,
                ref.encoding === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm',
              );
              cache.set(key, texture);
              this.device.queue.copyExternalImageToTexture(
                { source: image },
                { texture },
                [image.width, image.height],
              );
            } finally {
              image.close();
            }
          }
          maps.push(cache.get(key));
        }
        groups.set(material, this.group(maps));
      }
    } catch (error) {
      for (const t of cache.values()) t.destroy();
      throw error;
    }
    for (const [m, g] of groups) this.bindings.set(m, g);
    return () => {
      for (const [m, g] of groups)
        if (this.bindings.get(m) === g) this.bindings.delete(m);
      for (const t of cache.values()) t.destroy();
    };
  }
}
