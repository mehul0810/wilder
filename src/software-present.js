// Some software adapters produce valid GPU textures but the compositor
// displays black. Use one bounded, asynchronous staging buffer in that case.
export class SoftwarePresenter {
  constructor(device, canvas) {
    this.device = device;
    this.context = canvas.getContext('2d', { alpha: false });
    if (!this.context) throw new Error('Software canvas unavailable');
  }
  getCurrentTexture() {
    const { width, height } = this.context.canvas;
    if (this.texture?.width !== width || this.texture.height !== height) {
      this.dispose();
      this.texture = this.device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      this.pitch = Math.ceil(width / 64) * 256;
      this.buffer = this.device.createBuffer({
        size: this.pitch * height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
    }
    return this.texture;
  }
  encode(encoder) {
    const { width, height } = this.texture;
    encoder.copyTextureToBuffer(
      { texture: this.texture },
      { buffer: this.buffer, bytesPerRow: this.pitch },
      [width, height],
    );
  }
  async present() {
    const { buffer, pitch, context, texture } = this;
    await buffer.mapAsync(GPUMapMode.READ);
    try {
      if (texture !== this.texture) return;
      const pixels = new Uint8ClampedArray(buffer.getMappedRange());
      const image = new ImageData(pixels, pitch / 4, texture.height);
      context.putImageData(image, 0, 0, 0, 0, texture.width, texture.height);
    } finally {
      buffer.unmap();
    }
  }
  dispose() {
    this.texture?.destroy();
    this.buffer?.destroy();
    this.texture = null;
  }
}
