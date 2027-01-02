// Native ETC2 and BC7 payloads only. Basis Universal needs a separate transcoder.
const magic = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 13, 10, 26, 10];

export function readLevels(bytes, size, limit) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 80 || !magic.every((b, i) => bytes[i] === b))
    throw new Error('Invalid KTX2 header');
  const word = (i) => v.getUint32(i, true);
  const format = word(12),
    width = word(20),
    height = word(24),
    count = word(40);
  if (
    ![145, 146, 147, 148, 151, 152].includes(format) ||
    word(16) !== 1 ||
    word(28) ||
    word(32) ||
    word(36) !== 1 ||
    word(44)
  )
    throw new Error('Expected native ETC2 or BC7 KTX2');
  if (
    !width ||
    !height ||
    Math.max(width, height) > limit ||
    !count ||
    count > 1 + Math.floor(Math.log2(Math.max(width, height))) ||
    bytes.length < 80 + 24 * count
  )
    throw new Error('Invalid KTX2 dimensions or level count');
  const bc7 = format === 145 || format === 146;
  const block = bc7 || format >= 151 ? 16 : 8;
  const levels = [];
  let end = size;
  for (let i = 0; i < count; i++) {
    const w = Math.max(1, width >> i),
      h = Math.max(1, height >> i);
    const expected = Math.ceil(w / 4) * Math.ceil(h / 4) * block;
    const start = 80 + 24 * i;
    const offset = Number(v.getBigUint64(start, true));
    if (
      offset < 80 + 24 * count ||
      offset % block ||
      offset + expected > end ||
      v.getBigUint64(start + 8, true) !== BigInt(expected) ||
      v.getBigUint64(start + 16, true) !== BigInt(expected)
    )
      throw new Error('Invalid KTX2 mip range');
    levels.unshift({ i, w, h, offset, length: expected });
    end = offset;
  }
  return { levels, alpha: block === 16, bc7, block };
}

async function describe(blob, limit) {
  const header = new Uint8Array(
    await blob.slice(0, 80 + 24 * 32).arrayBuffer(),
  );
  return readLevels(header, blob.size, limit);
}

async function payload(blob, { offset, length }) {
  const data = new Uint8Array(
    await blob.slice(offset, offset + length).arrayBuffer(),
  );
  if (data.byteLength !== length) throw new Error('Truncated KTX2 mip');
  return data;
}

export async function streamKTX2(gl, blob, ref, onLevel, reserve) {
  const { levels, alpha, bc7 } = await describe(
    blob,
    gl.getParameter(gl.MAX_TEXTURE_SIZE),
  );
  const ext = gl.getExtension(
    bc7 ? 'EXT_texture_compression_bptc' : 'WEBGL_compressed_texture_etc',
  );
  if (!ext)
    throw new Error((bc7 ? 'BC7' : 'ETC2') + ' unavailable on this device');
  const srgb = ref.encoding === 'srgb';
  const format = bc7
    ? srgb
      ? ext.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT
      : ext.COMPRESSED_RGBA_BPTC_UNORM_EXT
    : alpha
      ? srgb
        ? ext.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC
        : ext.COMPRESSED_RGBA8_ETC2_EAC
      : srgb
        ? ext.COMPRESSED_SRGB8_ETC2
        : ext.COMPRESSED_RGB8_ETC2;
  reserve?.(levels.reduce((total, l) => total + l.length, 0));
  const texture = gl.createTexture(),
    target = gl.TEXTURE_2D;
  if (!texture) throw new Error('Texture allocation failed');
  try {
    gl.bindTexture(target, texture);
    gl.texStorage2D(
      target,
      levels.length,
      format,
      levels.at(-1).w,
      levels.at(-1).h,
    );
    gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
    if (ref.wrapS) gl.texParameteri(target, gl.TEXTURE_WRAP_S, ref.wrapS);
    if (ref.wrapT) gl.texParameteri(target, gl.TEXTURE_WRAP_T, ref.wrapT);
    for (const { i, w, h, offset, length } of levels) {
      const data = await payload(blob, { offset, length });
      gl.bindTexture(target, texture);
      gl.compressedTexSubImage2D(target, i, 0, 0, w, h, format, data);
      gl.texParameteri(target, gl.TEXTURE_BASE_LEVEL, i);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('KTX2 upload failed');
      await onLevel?.(texture, i);
    }
    return texture;
  } catch (error) {
    gl.deleteTexture(texture);
    throw error;
  }
}

// Preserve the original WebGL entry point.
export { streamKTX2 as streamETC2 };

// onLevel receives a view containing only uploaded mip levels. The texture
// remains owned by this function until completion and is destroyed on failure.
export async function uploadGpuKTX2(
  device,
  blob,
  ref,
  onLevel,
  reserve,
  signal,
) {
  const { levels, alpha, bc7, block } = await describe(
    blob,
    device.limits.maxTextureDimension2D,
  );
  signal?.throwIfAborted();
  const feature = bc7 ? 'texture-compression-bc' : 'texture-compression-etc2';
  if (!device.features.has(feature))
    throw new Error('Missing WebGPU feature: ' + feature);
  const { w, h } = levels.at(-1);
  if (w % 4 || h % 4)
    throw new Error(
      'WebGPU compressed base dimensions must be multiples of four',
    );
  const codec = bc7 ? 'bc7-rgba' : alpha ? 'etc2-rgba8' : 'etc2-rgb8';
  const format =
    codec +
    (bc7 ? '-unorm' : 'unorm') +
    (ref.encoding === 'srgb' ? '-srgb' : '');
  reserve?.(levels.reduce((total, l) => total + l.length, 0));
  const texture = device.createTexture({
    size: [w, h],
    mipLevelCount: levels.length,
    format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const cancel = () => texture.destroy();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for (const level of levels) {
      const data = await payload(blob, level);
      signal?.throwIfAborted();
      // WebGPU copies use physical block extents, even for the 2x2 and 1x1 tail.
      const columns = Math.ceil(level.w / 4);
      device.queue.writeTexture(
        { texture, mipLevel: level.i },
        data,
        { bytesPerRow: columns * block },
        [columns * 4, Math.ceil(level.h / 4) * 4],
      );
      if (onLevel) {
        const view = texture.createView({
          baseMipLevel: level.i,
          mipLevelCount: levels.length - level.i,
        });
        await onLevel(view, level.i, texture);
        signal?.throwIfAborted();
      }
    }
    return texture;
  } catch (error) {
    if (!signal?.aborted) texture.destroy();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
