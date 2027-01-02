// Logical payload only. Driver alignment and render targets are separate.
export function rgbaMipBytes(w, h) {
  let bytes = 0;
  while (true) {
    bytes += w * h * 4;
    if (w === 1 && h === 1) return bytes;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
}
export class MaterialBudget {
  constructor(limit = 256 * 1024 * 1024) {
    if (!Number.isSafeInteger(limit) || limit <= 0)
      throw RangeError('Invalid texture budget');
    this.limit = limit;
    this.used = 0;
    this.peak = 0;
  }
  reserve(bytes) {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      this.used + bytes > this.limit
    )
      throw RangeError('Material texture budget exceeded');
    this.used += bytes;
    this.peak = Math.max(this.peak, this.used);
    return () => {
      this.used -= bytes;
      bytes = 0;
    };
  }
}
