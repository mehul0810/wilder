// Native ETC2 payloads only. Basis Universal needs a separate transcoder.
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
    ![147, 148, 151, 152].includes(format) ||
    word(16) !== 1 ||
    word(28) ||
    word(32) ||
    word(36) !== 1 ||
    word(44)
  )
    throw new Error('Expected native ETC2 RGB or RGBA KTX2');
  if (
    !width ||
    !height ||
    Math.max(width, height) > limit ||
    !count ||
    count > 1 + Math.floor(Math.log2(Math.max(width, height))) ||
    bytes.length < 80 + 24 * count
  )
    throw new Error('Invalid KTX2 dimensions or level count');
  const block = format >= 151 ? 16 : 8;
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
  return { levels, alpha: block === 16 };
}

export async function streamETC2(gl, blob, ref, onLevel) {
  const ext = gl.getExtension('WEBGL_compressed_texture_etc');
  if (!ext) throw new Error('ETC2 unavailable on this device');
  const header = new Uint8Array(
    await blob.slice(0, 80 + 24 * 32).arrayBuffer(),
  );
  const { levels, alpha } = readLevels(
    header,
    blob.size,
    gl.getParameter(gl.MAX_TEXTURE_SIZE),
  );
  const srgb = ref.encoding === 'srgb';
  const format = alpha
    ? srgb
      ? ext.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC
      : ext.COMPRESSED_RGBA8_ETC2_EAC
    : srgb
      ? ext.COMPRESSED_SRGB8_ETC2
      : ext.COMPRESSED_RGB8_ETC2;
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
      const data = new Uint8Array(
        await blob.slice(offset, offset + length).arrayBuffer(),
      );
      gl.bindTexture(target, texture);
      gl.compressedTexSubImage2D(target, i, 0, 0, w, h, format, data);
      gl.texParameteri(target, gl.TEXTURE_BASE_LEVEL, i);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('ETC2 upload failed');
      await onLevel?.(texture, i);
    }
    return texture;
  } catch (error) {
    gl.deleteTexture(texture);
    throw error;
  }
}
