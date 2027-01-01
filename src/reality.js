import { Scene, GameEngine } from './engine.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { asphalt, loadAsphalt } from './asphalt.js';
import { buildSite, roadFallback } from './reference-site.js';
import { verticalFov, luminanceError, frameStats } from './reality-metrics.js';
const $ = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas'),
  controls = document.querySelector('fieldset');
const views = [
  [[-12, 2, 13], [0.4, 1.65, -2], 26],
  [[14.3, 1.35, 11.4], [5, 1.55, -3], 25],
  [[-13, 1.68, -7], [-6.6, 1, 1], 30],
  [[0, 108, 0.01], [0, 0, 0], 20],
  [[-9.55, 0.72, 4.5], [-8.85, 0.12, 1.4], 29],
];
const scene = new Scene(),
  camera = {},
  sky = {
    azimuth: 155,
    waterLevel: 0.21,
    fogDensity: 0.002,
    windSpeed: 0.65,
    cloudCover: 0.32,
  };
const renderer = new WebGL2Renderer({
  camera,
  atmosphere: sky,
  quality: 'ultra',
  adaptiveResolution: false,
  planarWater: true,
  fogEnabled: true,
  far: 210,
});
const engine = new GameEngine({ scene, renderers: [renderer] });
const pose = buildSite(scene);
const road = [...scene.entities.values()].find(
  (e) => e.material === roadFallback,
);
let time = 0,
  playing = false,
  previous,
  measuring = false;
const photo = $('photo'),
  status = $('status'),
  result = $('result');
function draw() {
  const [position, target, mm] = views[$('view').selectedIndex];
  Object.assign(camera, { position, target, mm, fov: verticalFov(mm) });
  sky.hour = [15.7, 8.4, 17.45][$('light').selectedIndex];
  sky.time = time;
  pose(time);
  road.material = $('asphalt').checked ? asphalt : roadFallback;
  road.bounceColor = road.material === asphalt ? [0.11, 0.11, 0.1] : null;
  renderer.planarWater = $('reflection').checked;
  renderer.indirectLight = $('bounce').checked;
  renderer.softShadows = $('soft').checked;
  renderer.render(scene, 0, { p95: 0 });
  const { software, triangles } = renderer.renderStats;
  status.textContent = [
    mm + ' mm',
    time.toFixed(2) + ' s',
    canvas.width + ' × ' + canvas.height,
    triangles +
      ' triangles (' +
      renderer.renderStats.reflectionTriangles +
      ' reflected)',
    renderer.renderStats.reflectionDraws + ' reflection draws',
    renderer.renderStats.shadowTriangles +
      ' shadow triangles (' +
      renderer.renderStats.shadowTrianglesSkipped +
      ' skipped)',
    renderer.renderStats.bounceSamples
      ? renderer.renderStats.bounceBytes / 1048576 + ' MiB bounce map'
      : 'Local lighting',
    renderer.renderStats.softShadows ? 'Soft shadows' : 'Fixed shadows',
    software ? 'Software renderer' : 'Hardware unverified',
  ].join('  ·  ');
}
function refresh() {
  if (playing || measuring) return;
  renderer.resize();
  draw();
  if (photo.hidden) return;
  const sample = document.createElement('canvas');
  sample.width = 512;
  sample.height = 288;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  function pixels(source) {
    ctx.drawImage(source, 0, 0, 512, 288);
    return ctx.getImageData(0, 0, 512, 288).data;
  }
  result.textContent =
    'Linear luminance RMSE at 512 × 288: ' +
    luminanceError(pixels(canvas), pixels(photo)).toFixed(5) +
    '  ·  0 means equal luminance. Check alignment before interpreting.';
}
function download(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = 'cedar-' + $('view').value + '-' + name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function pause() {
  playing = false;
  previous = undefined;
  $('play').textContent = 'Play';
  cancelAnimationFrame(animation);
}
let animation;
function animate(now) {
  time += (now - (previous ?? now)) / 1000;
  previous = now;
  draw();
  animation = requestAnimationFrame(animate);
}
function wipe() {
  photo.style.clipPath = 'inset(0 ' + (100 - $('wipe').value) + '% 0 0)';
}
function clear() {
  photo.hidden = true;
  $('clear').disabled = $('wipe').disabled = true;
  $('file').value = '';
  result.textContent =
    'Use a matched 16:9 photo or offline render. Images stay on this device.';
}
async function measure() {
  pause();
  measuring = true;
  controls.disabled = true;
  const start = time,
    intervals = [];
  let last,
    aborted = false;
  const abort = () => {
    aborted = true;
  };
  document.addEventListener('visibilitychange', abort);
  window.addEventListener('resize', abort);
  try {
    renderer.resize();
    const size = [canvas.width, canvas.height];
    for (let i = -12; i <= 120; i++) {
      const now = await new Promise(requestAnimationFrame);
      if (aborted || canvas.width !== size[0] || canvas.height !== size[1])
        throw Error('View changed. Repeat the measurement.');
      if (i > 0) intervals.push(now - last);
      last = now;
      time = (i + 12) / 60;
      draw();
      status.textContent = i < 0 ? 'Warming up…' : 'Measuring ' + i + ' / 120';
    }
    const stats = frameStats(intervals);
    const report = {
      scene: 'cedar-v4',
      asphaltMaps: $('asphalt').checked,
      planarWater: renderer.planarWater,
      view: $('view').value,
      camera,
      sky,
      backend: 'webgl2',
      browser: navigator.userAgent,
      size,
      renderer: renderer.renderStats,
      stats,
      intervals,
    };
    download(
      URL.createObjectURL(
        new Blob([JSON.stringify(report, null, 2)], {
          type: 'application/json',
        }),
      ),
      'report.json',
    );
    result.textContent =
      stats.meanFps.toFixed(1) +
      ' FPS · p95 ' +
      stats.p95Ms.toFixed(2) +
      ' ms · ' +
      renderer.renderStats.gpu;
  } catch (e) {
    result.textContent = e.message;
  } finally {
    document.removeEventListener('visibilitychange', abort);
    window.removeEventListener('resize', abort);
    time = start;
    measuring = false;
    controls.disabled = false;
    refresh();
  }
}
async function start() {
  await engine.initialize(canvas);
  if (renderer.renderStats.software) renderer.createShadowTargets(1024);
  try {
    await loadAsphalt(renderer, road);
    $('asphalt').checked = true;
  } catch (error) {
    $('asphalt').checked = false;
    $('asphalt').disabled = true;
    $('asphalt').parentElement.append(' (unavailable)');
    console.warn(error);
  }
  $('asphalt').onchange =
    $('bounce').onchange =
    $('soft').onchange =
    $('reflection').onchange =
      () => {
        pause();
        refresh();
      };
  $('view').onchange = $('light').onchange = () => {
    pause();
    clear();
    refresh();
  };
  $('reset').onclick = () => {
    pause();
    time = 0;
    refresh();
  };
  $('play').onclick = () => {
    if (playing) {
      pause();
      refresh();
      return;
    }
    clear();
    playing = true;
    $('play').textContent = 'Pause';
    animation = requestAnimationFrame(animate);
  };
  $('capture').onclick = () => {
    pause();
    refresh();
    canvas.toBlob((blob) => download(URL.createObjectURL(blob), 'frame.png'));
  };
  $('wipe').oninput = wipe;
  $('clear').onclick = clear;
  $('file').onchange = async () => {
    const file = $('file').files[0];
    if (!file) return;
    pause();
    controls.disabled = true;
    try {
      const image = await createImageBitmap(file);
      try {
        if (Math.abs(image.width / image.height - 16 / 9) > 0.005)
          throw Error('Crop the reference to 16:9 first.');
        photo.width = canvas.width;
        photo.height = canvas.height;
        photo
          .getContext('2d', { alpha: false })
          .drawImage(image, 0, 0, photo.width, photo.height);
      } finally {
        image.close();
      }
      photo.hidden = $('clear').disabled = $('wipe').disabled = false;
      wipe();
      refresh();
    } catch (e) {
      clear();
      result.textContent = e.message;
    } finally {
      controls.disabled = false;
    }
  };
  $('run').onclick = () => {
    clear();
    measure();
  };
  new ResizeObserver(refresh).observe(canvas);
  refresh();
  controls.disabled = false;
}
start().catch((e) => {
  status.textContent = e.message;
  console.error(e);
});
