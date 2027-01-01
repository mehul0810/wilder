import { streamETC2 } from './ktx2.js';
const slots = ['baseColor', 'metallicRoughness', 'normal', 'emissive'];

export class MaterialTextures {
  constructor(gl) {
    this.gl = gl;
    this.bindings = new Map();
    this.owned = new Set();
  }
  async prepare(model) {
    const gl = this.gl,
      cache = new Map(),
      bindings = new Map();
    try {
      for (const { material } of model.entities) {
        if (bindings.has(material)) continue;
        const maps = [];
        bindings.set(material, maps);
        for (const slot of slots) {
          const ref = material.textures[slot];
          if (!ref) {
            maps.push(null);
            continue;
          }
          const blob = model.images.get(ref.uri);
          const key = [ref.encoding,ref.wrapS,ref.wrapT,ref.uri].join(':');
          if (!cache.has(key) && (blob.type==='image/ktx2' || /\.ktx2(?:[?#]|$)/i.test(ref.uri))) {
            cache.set(key,await streamETC2(gl,blob,ref));
          }
          if (!cache.has(key)) {
            const image = await createImageBitmap(blob, {
              colorSpaceConversion: 'none',
              premultiplyAlpha: 'none',
            });
            try {
              if (
                Math.max(image.width, image.height) >
                gl.getParameter(gl.MAX_TEXTURE_SIZE)
              )
                throw new Error('Texture exceeds device limit');
              const texture = gl.createTexture();
              if (!texture) throw new Error('Texture allocation failed');
              cache.set(key, texture);
              gl.bindTexture(gl.TEXTURE_2D, texture);
              gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                ref.encoding === 'srgb' ? gl.SRGB8_ALPHA8 : gl.RGBA8,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                image,
              );
              if (ref.wrapS) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, ref.wrapS);
              if (ref.wrapT) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, ref.wrapT);
              gl.generateMipmap(gl.TEXTURE_2D);
              if (gl.getError() !== gl.NO_ERROR)
                throw new Error('Texture upload failed');
            } finally {
              image.close();
            }
          }
          maps.push(cache.get(key));
        }
      }
    } catch (error) {
      for (const texture of cache.values()) gl.deleteTexture(texture);
      throw error;
    }
    for (const [material, maps] of bindings) this.bindings.set(material, maps);
    for (const texture of cache.values()) this.owned.add(texture);
    return () => {
      for (const [material, maps] of bindings)
        if (this.bindings.get(material) === maps)
          this.bindings.delete(material);
      for (const texture of cache.values())
        if (this.owned.delete(texture)) gl.deleteTexture(texture);
    };
  }
  bind(material, locations) {
    const gl = this.gl,
      maps = this.bindings.get(material);
    let mask = 0;
    for (let i = 0; i < slots.length; i++) {
      if (!maps?.[i]) continue;
      mask |= 1 << i;
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_2D, maps[i]);
    }
    gl.uniform1i(locations.mapMask, mask);
    gl.uniform3fv(locations.emissive, material.emissiveFactor ?? [0, 0, 0]);
  }
  dispose() {
    for (const texture of this.owned) this.gl.deleteTexture(texture);
    this.owned.clear();
    this.bindings.clear();
  }
}
