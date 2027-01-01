// Equirectangular linear RGBA8 pyramid. Reserve level 6 for cosine diffuse.
export function filterPanorama(pixels, width = 256) {
  if (width !== 256 || pixels.length !== width * width * 2)
    throw new Error('Expected 256 × 128 RGBA');
  const hdr = pixels instanceof Float32Array;
  const linear = hdr
    ? pixels
    : Uint8Array.from(pixels, (v, i) => {
        const c = v / 255;
        return i % 4 === 3
          ? 255
          : Math.round(
              255 * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
            );
      });
  const levels = [linear];
  const tau = 2 * Math.PI;
  for (let level = 1; level <= 6; level++) {
    const w = width >> level,
      h = w / 2;
    const out = new linear.constructor(w * h * 4);
    const alpha = (level / 5) ** 2;
    const samples = [];
    for (let i = 0; i < 64; i++) {
      const u = (i + 0.5) / 64,
        phi = i * 2.39996323;
      // GGX half-vector sampling with V=N, reflected into the light direction.
      const z =
        level === 6
          ? Math.sqrt(1 - u)
          : (2 * (1 - u)) / (1 + (alpha * alpha - 1) * u) - 1;
      if (z <= 0) continue;
      const r = Math.sqrt(1 - z * z);
      samples.push([
        r * Math.cos(phi),
        r * Math.sin(phi),
        z,
        level === 6 ? 1 : z,
      ]);
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const lon = tau * ((x + 0.5) / w - 0.5),
          lat = Math.PI * (0.5 - (y + 0.5) / h);
        const c = Math.cos(lat),
          s = Math.sin(lat);
        let red = 0,
          green = 0,
          blue = 0,
          total = 0;
        for (const [east, north, up, weight] of samples) {
          const longitude = lon + Math.atan2(east, c * up - s * north);
          const latitude = Math.asin(
            Math.min(1, Math.max(-1, s * up + c * north)),
          );
          const px = Math.floor(width * (longitude / tau + 1.5)) % width;
          const py = Math.min(
            127,
            Math.floor(128 * (0.5 - latitude / Math.PI)),
          );
          const p = 4 * (py * width + px);
          red += linear[p] * weight;
          green += linear[p + 1] * weight;
          blue += linear[p + 2] * weight;
          total += weight;
        }
        out.set(
          [
            hdr ? red / total : Math.round(red / total),
            hdr ? green / total : Math.round(green / total),
            hdr ? blue / total : Math.round(blue / total),
            hdr ? 1 : 255,
          ],
          4 * (y * w + x),
        );
      }
    levels.push(out);
  }
  return levels;
}

export function uploadPanorama(gl, image) {
  if (image.width !== 2 * image.height)
    throw new Error('Choose a 2:1 panorama');
  const hdr = image.pixels instanceof Float32Array;
  let pixels = image.pixels;
  if (!hdr) {
    const canvas = new OffscreenCanvas(256, 128);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, 256, 128);
    pixels = ctx.getImageData(0, 0, 256, 128).data;
  }
  const levels = filterPanorama(pixels);
  const map = gl.createTexture();
  if (!map) throw new Error('Cannot allocate environment');
  const target = gl.TEXTURE_2D;
  gl.bindTexture(target, map);
  gl.texStorage2D(target, levels.length, hdr ? gl.RGBA16F : gl.RGBA8, 256, 128);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
  levels.forEach((data, i) =>
    gl.texSubImage2D(
      target,
      i,
      0,
      0,
      256 >> i,
      128 >> i,
      gl.RGBA,
      hdr ? gl.FLOAT : gl.UNSIGNED_BYTE,
      data,
    ),
  );
  if (gl.getError() !== gl.NO_ERROR) {
    gl.deleteTexture(map);
    throw new Error('Environment upload failed');
  }
  return map;
}
