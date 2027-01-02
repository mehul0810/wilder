// 20 authored facades, each with 4 + 16 + 64 virtual pages.
export const feedbackBytes = Math.ceil((20 * 84) / 32) * 4;

export class PageFeedback {
  constructor(device) {
    this.device = device;
    this.bits = device.createBuffer({
      size: feedbackBytes,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC |
        GPUBufferUsage.COPY_DST,
    });
    this.readback = device.createBuffer({
      size: feedbackBytes,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this.frame = 0;
  }
  begin(encoder, cache) {
    if (cache !== this.cache) {
      this.cache?.acceptFeedback(null);
      this.cache = cache;
      this.epoch = (this.epoch ?? 0) + 1;
      this.frame = 0;
      if (cache) encoder.clearBuffer(this.bits);
    }
    return cache && !this.busy && this.frame++ % 4 === 0;
  }
  encode(encoder) {
    encoder.copyBufferToBuffer(this.bits, 0, this.readback, 0, feedbackBytes);
    encoder.clearBuffer(this.bits);
  }
  collect() {
    this.busy = true;
    const epoch = this.epoch;
    return this.readback
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        try {
          if (epoch === this.epoch)
            this.cache?.acceptFeedback(
              new Uint32Array(this.readback.getMappedRange()),
            );
        } finally {
          this.readback.unmap();
        }
      })
      .catch(() => {
        /* Device loss leaves the projected demand path available. */
      })
      .finally(() => {
        this.busy = false;
      });
  }
  destroy() {
    this.epoch++;
    this.bits.destroy();
    this.readback.destroy();
  }
}
