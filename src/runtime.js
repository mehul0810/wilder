const WINDOW = 120;

function record(samples, ms) {
  samples.push(ms);
  if (samples.length > WINDOW) samples.shift();
}

function p95(samples) {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

export class FixedStepLoop {
  constructor({ step = 1 / 60, maxSteps = 5, update, render, now = () => performance.now() }) {
    Object.assign(this, { step, maxSteps, update, render, now });
    this.intervals = [];
    this.frameTimes = [];
    this.running = false;
    this.previous = null;
    this.accumulator = 0;
  }

  frame = (time) => {
    if (!this.running) return;
    this.request = null;
    if (this.previous !== null) {
      const elapsed = time - this.previous;
      if (elapsed > 0) {
        // Only simulation catch-up is capped. Keep real stalls visible in telemetry.
        record(this.intervals, elapsed);
        this.accumulator += Math.min(elapsed / 1000, this.step * this.maxSteps);
      }
    }
    this.previous = time;
    this.snapshot = null;
    for (let i = 0; this.accumulator >= this.step && i < this.maxSteps; i++) {
      this.update(this.step);
      this.accumulator -= this.step;
      if (!this.running) return;
    }
    const start = this.now();
    this.render(this.accumulator / this.step);
    record(this.frameTimes, this.now() - start);
    this.snapshot = null;
    if (this.running) this.request = requestAnimationFrame(this.frame);
  };

  start() {
    if (this.running) return;
    this.running = true;
    this.previous = null;
    this.intervals.length = this.frameTimes.length = 0;
    this.snapshot = null;
    this.request = requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    if (this.request != null) globalThis.cancelAnimationFrame?.(this.request);
    this.request = null;
  }

  metrics() {
    if (!this.snapshot) {
      const total = this.intervals.reduce((sum, ms) => sum + ms, 0);
      this.snapshot = Object.freeze({
        fps: total ? Math.round(1000 * this.intervals.length / total) : 0,
        frameP95: p95(this.intervals),
        p95: p95(this.frameTimes), // CPU render cost used by adaptive quality
      });
    }
    return this.snapshot;
  }
}

export function detectGraphics() {
  let webgpu = false;
  try { webgpu = typeof navigator !== 'undefined' && !!navigator.gpu; } catch {}
  let webgl2 = false;
  try { webgl2 = !!document.createElement('canvas').getContext('webgl2'); } catch {}
  return { webgpu, webgl2, preferred: webgpu ? 'webgpu-candidate' : webgl2 ? 'webgl2-candidate' : 'canvas2d' };
}

export class ResourceScope {
  constructor() { this.resources = new Set(); this.disposed = false; }
  own(resource) { if (this.disposed) throw new Error('scope disposed'); this.resources.add(resource); return resource; }
  release(resource) { if (this.resources.delete(resource)) resource.dispose?.(); }
  dispose() { if (!this.disposed) { this.disposed = true; for (const r of this.resources) r.dispose?.(); this.resources.clear(); } }
}
