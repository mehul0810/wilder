import { createStage } from './editor-stage.js';

// Keep file references independent of GPU handles and restore into a fresh
// stage. A late device notification must never replace a newer session.
export function graphicsSession(
  canvas,
  { gpu, ready, pause, error, redraw, create = createStage },
) {
  let active = null,
    generation = 0,
    closed = false,
    backup = [],
    recovering = false;
  function lose() {
    if (!active || closed) return;
    generation++;
    recovering = true;
    backup = Array.from(active.assets, ([name, asset]) => [name, asset.file]);
    const prior = active;
    active = null;
    pause();
    prior.renderer.abandonContext?.();
    prior.dispose();
  }
  function lost(e) {
    e.preventDefault();
    lose();
  }
  function restored() {
    if (recovering && !closed) start();
  }
  async function start() {
    const token = ++generation;
    let next;
    try {
      next = await create(canvas, gpu, error, redraw);
      if (closed || token !== generation) {
        next.dispose();
        return;
      }
      for (const [name, file] of backup) {
        const asset = await next.load(file);
        next.attach(name, asset);
        if (closed || token !== generation) {
          next.dispose();
          return;
        }
      }
      const wasLost = recovering;
      active = next;
      backup = [];
      recovering = false;
      next.renderer.device?.lost.then((info) => {
        if (info.reason === 'destroyed' || closed || active !== next) return;
        lose();
        // Avoid an unbounded retry loop on a failing adapter.
        if (wasLost) error(Error('Repeated graphics loss. Save and reload.'));
        else start();
      });
      ready(next, wasLost);
    } catch (e) {
      if (next !== active) next?.dispose();
      if (!closed && token === generation) error(e);
    }
  }
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  start();
  return () => {
    closed = true;
    generation++;
    backup = [];
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    active?.dispose();
    active = null;
  };
}
