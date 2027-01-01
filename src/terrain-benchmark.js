import { Scene } from './engine.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { WebGPURenderer } from './webgpu-renderer.js';
import { buildChunkMesh } from './world.js';
import { createPropArchetypes, scatterChunkProps } from './props.js';
import { DEFAULT_WORLD_CONFIG } from './noise.js';

function terrain() {
  const scene = new Scene(),
    props = createPropArchetypes();
  for (let x = -2; x < 2; x++)
    for (let z = -2; z < 2; z++) {
      const mesh = buildChunkMesh(x, z, 64, 32);
      scene.add({
        mesh,
        bounds: mesh.bounds,
        staticBounds: true,
        material: { terrain: true, baseColorFactor: [1, 1, 1, 1] },
      });
      const batches = scatterChunkProps(x, z, 64, DEFAULT_WORLD_CONFIG, {
        density: 0.8,
      });
      for (const [kind, instances] of Object.entries(batches)) {
        if (props[kind] && instances.length)
          scene.add({ ...props[kind], instances });
      }
    }
  return scene;
}
const $ = (id) => document.getElementById(id);
const tick = () => new Promise((resolve) => requestAnimationFrame(resolve));
function summarize(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}
$('run').onclick = async () => {
  const height = Number($('height').value),
    width = (height * 16) / 9;
  const frames = Number($('length').value),
    warmup = frames === 5 ? 2 : 30;
  const Renderer =
    $('backend').value === 'WebGPU' ? WebGPURenderer : WebGL2Renderer;
  const camera = { position: [0, 65, 90], target: [0, 10, 0], fov: 55 };
  const renderer = new Renderer({
    camera,
    quality: 'ultra',
    atmosphere: { hour: 16, windSpeed: 1, time: 0 },
  });
  renderer.quality = {
    dimensions: () => ({ width, height }),
    update: () => false,
  };
  const canvas = $('view').cloneNode(false);
  $('view').replaceWith(canvas);
  for (const control of document.querySelectorAll('select,button'))
    control.disabled = true;
  if ($('save').href) URL.revokeObjectURL($('save').href);
  $('save').hidden = true;
  $('report').textContent = '';
  $('progress').textContent = 'Preparing terrain…';
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
  };
  document.addEventListener('visibilitychange', interrupt);
  try {
    await renderer.initialize(canvas);
    const scene = terrain(),
      intervals = [],
      cpu = [];
    let last;
    for (let i = -warmup; i <= frames; i++) {
      const now = await tick();
      if (interrupted || document.hidden)
        throw new Error('Visibility changed. Restart the run.');
      if (i > 0) intervals.push(now - last);
      if (i === frames) break;
      last = now;
      camera.position[0] = Math.sin((i * 2 * Math.PI) / frames) * 45;
      renderer.atmosphere.time = i / 60;
      const start = performance.now();
      renderer.render(scene, 0, { p95: 0 });
      if (i >= 0) cpu.push(performance.now() - start);
      if (i % 10 === 0)
        $('progress').textContent = i < 0 ? 'Warming up…' : i + ' / ' + frames;
    }
    if (renderer.device) await renderer.device.queue.onSubmittedWorkDone();
    const gl = renderer.gl;
    if (
      canvas.width !== width ||
      canvas.height !== height ||
      (gl &&
        (gl.drawingBufferWidth !== width ||
          gl.drawingBufferHeight !== height ||
          gl.getError() !== gl.NO_ERROR))
    )
      throw new Error('Requested resolution or draw failed');
    const cadence = summarize(intervals);
    const report = {
      backend: renderer.name,
      width,
      height,
      frames,
      warmup,
      seed: DEFAULT_WORLD_CONFIG.seed,
      browser: navigator.userAgent,
      adapter: renderer.renderStats.gpu,
      hardware: renderer.renderStats.software ? 'software' : 'unverified',
      callbackFPS: 1000 / cadence.mean,
      intervalMs: cadence,
      cpuSubmissionMs: summarize(cpu),
    };
    $('report').textContent = JSON.stringify(report, null, 2);
    $('save').href = URL.createObjectURL(
      new Blob([JSON.stringify({ ...report, intervals, cpu })], {
        type: 'application/json',
      }),
    );
    $('save').hidden = false;
    $('progress').textContent =
      frames === 5 ? 'Wiring check complete' : 'Benchmark complete';
  } catch (error) {
    $('progress').textContent = 'Failed — ' + error.message;
  } finally {
    document.removeEventListener('visibilitychange', interrupt);
    for (const control of document.querySelectorAll('select,button'))
      control.disabled = false;
    renderer.dispose();
  }
};
