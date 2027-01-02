import { AdaptiveResolution } from './render-quality.js';
import { networkTiles } from './scan-network.js';
import { graphicsSession } from './graphics-session.js';
import {
  worldProject,
  validateProject,
  shot,
  duration,
} from './world-project.js';
import { prepareWorld, readWorldFile } from './world-assets.js';
import { profileWorld } from './world-profile.js';
import { adapterClass } from './survey-benchmark.js';

const $ = (id) => document.getElementById(id),
  canvas = document.querySelector('canvas');
const { world, build = 'demo' } = document.documentElement.dataset;
const params = new URLSearchParams(location.search);
const frames = params.get('frames') === '3600' ? 3600 : 120;
let stage,
  project,
  time = 0,
  previous = null,
  playing = false,
  requested = false,
  busy = false,
  dirty = false,
  resize = true,
  run,
  report,
  load;
function status(message) {
  $('status').textContent = message;
  $('status').hidden = !message;
}
function controls() {
  $('play').disabled = $('scrub').disabled = !stage || !!run;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('play')
    .querySelector('path')
    .setAttribute('d', playing ? 'M6 4h4v16H6zm8 0h4v16h-4z' : 'M6 3v18l15-9Z');
  $('measure').disabled =
    !stage || (!run && (busy || playing || !document.body.dataset.ready));
  $('measure').textContent = run ? 'Cancel' : 'Measure';
}
function pause() {
  playing = false;
  previous = null;
  controls();
}
function error(e) {
  pause();
  status(e.message);
  console.error(e);
}
function redraw() {
  dirty = true;
  if (!stage || run || busy || requested || document.hidden) return;
  requested = true;
  requestAnimationFrame(frame);
}
async function frame(now) {
  requested = false;
  if (!stage || run || document.hidden) return;
  busy = true;
  dirty = false;
  const current = stage;
  if (playing) {
    if (previous !== null)
      time = Math.min(duration, time + (now - previous) / 1000);
    previous = now;
    if (time === duration) pause();
  }
  $('scrub').value = time;
  $('time').textContent = time.toFixed(1) + ' s';
  const change = resize;
  resize = false;
  controls();
  try {
    const pending = await current.render(
      project,
      shot(project.keys, time),
      playing,
      change,
    );
    if (stage === current) {
      if (!document.body.dataset.ready) {
        document.body.dataset.ready = 'true';
        document.body.dataset.gpuVertices =
          current.renderer.renderStats.skinning?.vertices ?? 0;
        status('');
      }
      if (current.scans)
        document.body.dataset.scanPages = current.scans.pages.size;
      if (current.scans?.error) status('Scan: ' + current.scans.error);
      dirty ||= pending;
    }
  } catch (e) {
    if (current === stage) error(e);
  } finally {
    busy = false;
    controls();
    if (playing || dirty) redraw();
  }
}
$('play').onclick = () => {
  if (playing) pause();
  else {
    if (time === duration) time = 0;
    playing = true;
    controls();
    status('');
    redraw();
  }
};
$('scrub').oninput = (e) => {
  pause();
  time = e.target.valueAsNumber;
  redraw();
};
$('fullscreen').hidden = !document.fullscreenEnabled;
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (e) {
    status(e.message);
  }
};
$('measure').onclick = async () => {
  if (run) {
    run.abort();
    return;
  }
  const current = stage;
  run = new AbortController();
  controls();
  if (report) {
    URL.revokeObjectURL(report);
    report = null;
    $('report').hidden = true;
  }
  status('Warming up…');
  try {
    const result = await profileWorld(current, project, {
      signal: run.signal,
      build,
      frames,
      browser: navigator.userAgent,
      progress: (i) => {
        if (i >= 0) status('Measuring ' + i + ' / ' + frames + ' frames');
      },
    });
    report = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
    );
    $('report').href = report;
    $('report').hidden = false;
    const label =
      result.classification === 'hardware-reported'
        ? 'Frame pacing'
        : 'Compatibility only';
    status(
      label +
        ' · p95 ' +
        result.pacing.p95Ms.toFixed(1) +
        ' ms · ' +
        result.classification,
    );
  } catch (e) {
    if (current === stage)
      status(run.signal.aborted ? 'Measurement cancelled' : e.message);
  } finally {
    run = null;
    controls();
    redraw();
  }
};
document.onkeydown = (e) => {
  if (e.code === 'Space' && !e.target.matches('button,input,a')) {
    e.preventDefault();
    $('play').click();
  }
  if (e.key === 'Escape') run?.abort();
};
const observer = new ResizeObserver(() => {
  run?.abort();
  resize = true;
  redraw();
});
observer.observe(canvas);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pause();
    run?.abort();
  } else redraw();
});
const close = graphicsSession(canvas, {
  gpu: params.get('backend') === 'webgpu',
  redraw,
  error,
  pause() {
    stage = null;
    run?.abort();
    load?.abort();
    pause();
    delete document.body.dataset.ready;
    status('Restoring graphics…');
  },
  async ready(next) {
    load = new AbortController();
    const { signal } = load;
    try {
      if (!project) {
        const read = (name) => readWorldFile(name, signal);
        const doc =
          world === 'demo'
            ? worldProject()
            : validateProject(
                JSON.parse(await (await read('world.json')).text()),
              );
        const pending = await prepareWorld(next, doc, read);
        if (signal.aborted) {
          for (const asset of pending.values()) asset.free();
          return;
        }
        for (const [name, asset] of pending) next.attach(name, asset);
        project = doc;
      }
      if (params.get('scan') === '1') {
        const tiles = await networkTiles(signal);
        if (signal.aborted) return;
        next.stream(tiles);
      }
      stage = next;
      const label = adapterClass(stage.renderer.renderStats);
      const height = Number(params.get('height'));
      if (
        label === 'hardware-reported' &&
        [1080, 1440, 2160].includes(height)
      ) {
        stage.renderer.quality = new AdaptiveResolution('ultra');
        stage.renderer.quality.fixedHeight = height;
        canvas.style.objectFit = 'contain';
      }
      $('backend').textContent = stage.renderer.name + ' · ' + label;
      resize = true;
      controls();
      redraw();
    } catch (e) {
      if (!signal.aborted) error(e);
    }
  },
});
window.addEventListener('pagehide', (e) => {
  if (e.persisted) return;
  load?.abort();
  run?.abort();
  observer.disconnect();
  close();
  if (report) URL.revokeObjectURL(report);
});
