// Sample without waiting on the render loop. A busy readback skips the next sample.
export class GpuTimer {
  constructor(device) {
    this.querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
    const U = GPUBufferUsage;
    this.resolve = device.createBuffer({
      size: 16,
      usage: U.QUERY_RESOLVE | U.COPY_SRC,
    });
    this.read = device.createBuffer({
      size: 16,
      usage: U.COPY_DST | U.MAP_READ,
    });
    this.busy = false;
    this.ms = null;
  }
  begin() {
    if (this.busy) return null;
    this.busy = true;
    return {
      start: { querySet: this.querySet, beginningOfPassWriteIndex: 0 },
      end: { querySet: this.querySet, endOfPassWriteIndex: 1 },
    };
  }
  encode(encoder) {
    encoder.resolveQuerySet(this.querySet, 0, 2, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, this.read, 0, 16);
  }
  async collect(onSample) {
    try {
      await this.read.mapAsync(GPUMapMode.READ);
      const [start, end] = new BigUint64Array(this.read.getMappedRange());
      this.ms = end > start ? Number(end - start) / 1e6 : null;
      this.read.unmap();
      if(this.ms)onSample?.(this.ms);
    } catch {
      this.ms = null;
    } finally {
      this.busy = false;
    }
  }
}
