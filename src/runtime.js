export class FixedStepLoop {
  constructor({ step = 1 / 60, maxSteps = 5, update, render, now = () => performance.now() }) {
    Object.assign(this, { step, maxSteps, update, render, now });
    this.previous = 0; this.accumulator = 0; this.frameTimes = []; this.running = false;
  }
  frame = (time) => {
    if (!this.running) return;
    if (this.previous) this.accumulator += Math.min((time - this.previous) / 1000, this.step * this.maxSteps);
    this.previous = time;
    let count = 0;
    while (this.accumulator >= this.step && count++ < this.maxSteps) { this.update(this.step); this.accumulator -= this.step; }
    const start = this.now(); this.render(this.accumulator / this.step); this.frameTimes.push(this.now() - start);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
    requestAnimationFrame(this.frame);
  };
  start() { if (!this.running) { this.running = true; this.previous = 0; requestAnimationFrame(this.frame); } }
  stop() { this.running = false; }
  metrics() { const a = [...this.frameTimes].sort((x,y) => x-y); return { fps: a.length ? Math.round(1000 / (a.reduce((s,x)=>s+x,0) / a.length)) : 0, p95: a.length ? a[Math.floor((a.length-1)*.95)] : 0 }; }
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
