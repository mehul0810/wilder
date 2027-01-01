// Decode standard top-down Radiance RGBE scanlines into a bounded lighting map.
// Accumulate in linear space so small bright emitters contribute to their whole bin.
export function decodeRadiance(bytes) {
  let offset = 0;
  const read = () => {
    if (offset >= bytes.length) throw new Error('Truncated Radiance panorama');
    return bytes[offset++];
  };
  const line = () => {
    let text = '';
    while (true) {
      if (offset >= 8192) throw new Error('Invalid Radiance header');
      const b = read();
      if (b === 10) return text.trim();
      text += String.fromCharCode(b);
    }
  };
  if (!/^#\?(RADIANCE|RGBE)$/.test(line()))
    throw new Error('Expected Radiance HDR');
  let format = false;
  for (let s = line(); s; s = line())
    if (s === 'FORMAT=32-bit_rle_rgbe') format = true;
  const match = /^-Y\s+(\d+)\s+\+X\s+(\d+)$/.exec(line());
  if (!format || !match) throw new Error('Expected -Y +X RGBE panorama');
  const h = Number(match[1]),
    w = Number(match[2]);
  if (w !== 2 * h || w < 256 || w > 8192)
    throw new Error('Use a 2:1 HDR panorama 256–8192 pixels wide');
  const row = new Uint8Array(w * 4);
  const pixels = new Float32Array(256 * 128 * 4);
  for (let y = 0; y < h; y++) {
    if (
      bytes[offset] === 2 &&
      bytes[offset + 1] === 2 &&
      bytes[offset + 2] < 128
    ) {
      offset += 2;
      if (read() * 256 + read() !== w)
        throw new Error('Invalid RGBE scanline width');
      for (let channel = 0; channel < 4; channel++) {
        let x = 0;
        while (x < w) {
          const code = read(),
            count = code > 128 ? code - 128 : code;
          if (!count || x + count > w) throw new Error('Invalid RGBE run');
          const value = code > 128 ? read() : null;
          for (let i = 0; i < count; i++)
            row[4 * x++ + channel] = value ?? read();
        }
      }
    } else {
      for (let i = 0; i < row.length; i++) row[i] = read();
    }
    for (let x = 0; x < w; x++) {
      const p =
        4 * (Math.floor((y * 128) / h) * 256 + Math.floor((x * 256) / w));
      const exponent = row[4 * x + 3];
      const scale = exponent ? 2 ** (exponent - 136) : 0;
      for (let c = 0; c < 3; c++)
        pixels[p + c] += Math.min(65504, row[4 * x + c] * scale);
      pixels[p + 3]++;
    }
  }
  for (let p = 0; p < pixels.length; p += 4) {
    for (let c = 0; c < 3; c++) pixels[p + c] /= pixels[p + 3];
    pixels[p + 3] = 1;
  }
  return { width: 256, height: 128, pixels };
}
