import { FilePages } from './file-pages.js';
import { ScanStream, scanTiles } from './scan-stream.js';
import {
  width as atlasWidth,
  height as atlasHeight,
} from './virtual-texture.js';
import { WebGPURenderer } from './webgpu-renderer.js';
import { District, districtCamera } from './district.js';
import { initialLife, advanceLife, restoreLife, step } from './life.js';
import { WEATHER_PRESETS } from './weather.js';
import { Scene, GameEngine } from './engine.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { asphalt, loadAsphalt } from './asphalt.js';
import { buildSite, roadFallback } from './reference-site.js';
import {
  frameStats,
  verticalFov,
  luminanceError,
  pacingStats,
} from './reality-metrics.js';
const $ = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas'),
  controls = document.querySelector('fieldset');
const views = [
  [[-12, 2, 13], [0.4, 1.65, -2], 26],
  [[14.3, 1.35, 11.4], [5, 1.55, -3], 25],
  [[-13, 1.68, -7], [-6.6, 1, 1], 30],
  [[0, 108, 0.01], [0, 0, 0], 20],
  [[-9.55, 0.72, 4.5], [-8.85, 0.12, 1.4], 29],
  [[-3.7, 1.62, 3.2], [0.28, 1.46, -4.6], 31],
  [[-6, 1.65, 8], [0, 1.6, -4], 28],
  [[-15, 1.68, -12], [-10, 1.2, -2], 31],
  [[-15, 2.8, 38], [-25, 3, 32], 25],
  [[0.18, 1.49, -1.9], [0.06, 1.51, -6.36], 20],
  [[-1.44, 1.1, -3.23], [0.29, 0.93, -4.94], 41],
  [[-16.7, 1.2, 6], [-11.7, 0.91, 6], 32],
  [[11.8, 1.55, -9.2], [6.1, 1.45, -2.2], 24],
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
const gpu = new URLSearchParams(location.search).get('backend') === 'webgpu';
const Backend = gpu ? WebGPURenderer : WebGL2Renderer;
function createRenderer() {
  return new Backend({
    camera,
    atmosphere: sky,
    quality: 'ultra',
    adaptiveResolution: false,
    planarWater: true,
    fogEnabled: true,
    far: 210,
  });
}
let renderer = createRenderer(),
  ready = false,
  generation = 0,
  abortRun;

const pose = buildSite(scene);
let district = new District(scene, renderer);
let life = initialLife();
function resetLife() {
  life = initialLife();
  time = 0;
  renderer.post?.invalidateHistory?.();
}
function driving() {
  return $('view').value === 'District drive';
}
function streamCity() {
  const eye = driving()
    ? districtCamera(time).station
    : views[$('view').selectedIndex][0];
  return district.move($('city').checked ? eye : null);
}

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
let scans;
function unloadScan() {
  scans?.dispose();
  scans = null;
  $('scans').value = '';
  $('run').disabled = !!district.tiles.source;
  $('unload').disabled = true;
  $('scanStatus').textContent = '';
  renderer.post?.invalidateHistory?.();
}
function poseAt(t) {
  const [position, target] = views[$('view').selectedIndex];
  if (driving()) {
    const drive = districtCamera(t);
    return { position: drive.position, target: drive.target };
  }
  if ($('view').selectedIndex === 6)
    return {
      position: [
        -5.7 + Math.sin(t * 0.4) * 0.8,
        1.65 + 0.028 * Math.sin(t * 10),
        5 + 4 * Math.cos(t * 0.36),
      ],
      target,
    };
  return { position, target };
}
function draw() {
  const mm = views[$('view').selectedIndex][2];
  const { position, target } = poseAt(time);
  Object.assign(camera, {
    position,
    target,
    mm,
    fov: verticalFov(mm),
    aperture: Number($('lens').value),
    focus:
      Number($('focus').value) ||
      Math.hypot(...target.map((v, i) => v - position[i])),
    shutterPose:
      $('shutter').checked && (driving() || $('view').selectedIndex === 6)
        ? poseAt(time - 1 / 120)
        : null,
  });
  sky.shaftFog = $('shaftFog').checked;
  if (scans) {
    scans.update(camera.position, {
      target,
      fov: camera.fov,
      width: canvas.width,
      height: canvas.height,
    });
    $('scanStatus').textContent =
      scans.pages.size +
      (scans.pages.size === 1 ? ' scan tile · ' : ' scan tiles · ') +
      (scans.bytes / 1048576).toFixed(1) +
      ' MiB encoded · ' +
      (scans.geometryBytes / 1048576).toFixed(1) +
      ' MiB mesh ' +
      (scans.projected
        ? '· ' +
          (scans.mode ?? 'pending') +
          ' LOD · ' +
          scans.refined +
          ' refined '
        : '') +
      (scans.error ?? '');
  }
  const weather = $('weather').value;
  if (Math.round(time / step) < life.tick) life = initialLife();
  while (life.tick < Math.round(time / step)) advanceLife(life, weather);
  Object.assign(sky, WEATHER_PRESETS[weather], {
    wetness: life.wet,
    snowDepth: life.snow,
    volumetric: weather !== 'clear',
  });
  sky.hour = [15.7, 8.4, 17.45][$('light').selectedIndex];
  sky.time = time;
  sky.compensationEV = Number($('ev').value);
  pose(time, life);
  scene.tableMirror =
    $('polish').checked && ['Lounge', 'Table detail'].includes($('view').value)
      ? scene.tableBounds
      : null;
  camera.velocities = $('objects').checked
    ? [[0, life.traffic.velocity, -life.traffic.speed]]
    : [];
  road.material = $('asphalt').checked ? asphalt : roadFallback;
  road.bounceColor = road.material === asphalt ? [0.11, 0.11, 0.1] : null;
  renderer.planarWater = $('reflection').checked;
  renderer.indirectLight = $('bounce').checked;
  scene.setLamps($('lamps').checked);
  renderer.softShadows = $('soft').checked;
  renderer.occlusion = gpu && $('occlusion').checked;
  const feedback = gpu && $('feedback').checked;
  if (renderer.textureFeedback && !feedback) {
    district.tiles.acceptFeedback(null);
  }
  renderer.textureFeedback = feedback;
  district.refine(
    camera,
    canvas.width,
    canvas.height,
    $('city').checked && $('detail').checked,
    playing || measuring,
  );
  renderer.render(scene, 0, { p95: 0 });
  const source = district.tiles.source;
  if (source)
    $('pageStatus').textContent =
      source.loaded.size +
      ' file pages resident · ' +
      source.failed.size +
      ' failed';
  const { software, triangles } = renderer.renderStats;
  status.textContent = [
    renderer.name,
    mm + ' mm',
    district.cache.pages.size +
      ' lots · ' +
      Math.round(district.cache.bytes / 1024) +
      ' KiB budgeted',
    district.geometry.pages.size +
      ' clusters · ' +
      district.tiles.slots.size +
      ' tiles · ' +
      renderer.renderStats.probes +
      ' probes',
    renderer.renderStats.reflectionDraws + ' mirror draws',
    'Wet ' +
      Math.round(life.wet * 100) +
      '% · snow ' +
      Math.round(life.snow * 100) +
      '%',
    time.toFixed(2) + ' s',
    canvas.width + ' × ' + canvas.height,
    ...(gpu
      ? [
          renderer.renderStats.drawCalls + ' GPU draws',
          ...(renderer.occlusion
            ? [
                Math.ceil(renderer.renderStats.hiZBytes / 1024) +
                  ' KiB depth hierarchy',
              ]
            : []),
          ...(renderer.textureFeedback
            ? [renderer.renderStats.sampledPages + ' requested pages']
            : []),
          renderer.renderStats.motionDraws + ' motion draws',
          renderer.renderStats.internalSize.join('×') +
            (renderer.renderStats.temporal
              ? ' → temporal ' + renderer.renderStats.historyFrames
              : ' → native'),
        ]
      : [
          renderer.renderStats.internalSize.join('×') +
            ' → ' +
            (renderer.renderStats.temporal ? 'temporal' : 'FXAA'),
          triangles +
            ' triangles (' +
            renderer.renderStats.reflectionTriangles +
            ' reflected)',
          renderer.renderStats.shadowTriangles +
            ' shadow triangles (' +
            renderer.renderStats.shadowTrianglesSkipped +
            ' skipped)',
          renderer.renderStats.bounceSamples
            ? renderer.renderStats.bounceBytes / 1048576 + ' MiB bounce map'
            : 'Local lighting',
        ]),
    renderer.renderStats.softShadows ? 'Soft shadows' : 'Fixed shadows',
    software ? 'Software renderer' : 'Hardware unverified',
  ].join('  ·  ');
}
function resizeOutput() {
  renderer.quality.fixedHeight = Number($('outputHeight').value);
  renderer.quality.native4K = $('uhd').checked;
  renderer.temporalScale = $('resolve').value === 'up' ? 2 / 3 : 1;
  renderer.temporalEnabled = $('resolve').value !== 'off';
  renderer.resize();
}
function refresh() {
  if (!ready || playing || measuring) return;
  resizeOutput();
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
  time += Math.min(0.25, (now - (previous ?? now)) / 1000);
  previous = now;
  if (driving() && $('city').checked) {
    const { station } = districtCamera(time);
    if (district.station !== station.join(','))
      streamCity()
        .then(refresh)
        .catch((e) => {
          pause();
          result.textContent = e.message;
        });
  }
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
  const runGeneration = generation;
  const frames = Number($('frames').value);
  const saved = life;
  life = initialLife();
  renderer.post?.invalidateHistory?.();
  const start = time,
    intervals = [];
  $('stop').hidden = false;
  let last,
    aborted = false;
  let cancelFrame;
  const abort = () => {
    aborted = true;
    // A hidden tab can suspend requestAnimationFrame indefinitely.
    cancelFrame?.();
    life = saved;
    time = start;
  };
  abortRun = abort;
  $('stop').onclick = abort;
  document.addEventListener('visibilitychange', abort);
  window.addEventListener('resize', abort);
  try {
    time = 0;
    await streamCity();
    district.resetDetail();
    const initial = {
      ...district.stats,
      tiles: district.tiles.uploads,
      batches: district.geometry.uploads,
    };
    let peakClusters = 0,
      peakGeometryBytes = 0,
      peakTiles = 0;
    let peakBytes = district.cache.bytes,
      fallbackLots = district.fallbacks;
    resizeOutput();
    const size = [canvas.width, canvas.height];
    const gpuTimes = [];
    const sample = (ms) => {
      if (Number.isFinite(ms) && ms > 0) gpuTimes.push(ms);
    };
    const materialBudget = (renderer.materials ?? renderer.textures)?.budget;
    let peakMaterials = 0;
    let previousSubmission;
    for (let i = -12; i <= frames; i++) {
      if (aborted) throw Error('Measurement cancelled.');
      const now = await new Promise((resolve) => {
        const frame = requestAnimationFrame(resolve);
        cancelFrame = () => {
          cancelAnimationFrame(frame);
          resolve(0);
        };
      });
      cancelFrame = null;
      if (aborted || canvas.width !== size[0] || canvas.height !== size[1])
        throw Error('Measurement cancelled or view changed. No report saved.');
      if (i > 0) intervals.push(now - last);
      last = now;
      if (i === frames) break;
      time = (i + 12) / 60;
      if (driving() && $('city').checked) {
        await streamCity();
        if (aborted) throw Error('Measurement cancelled.');
        peakBytes = Math.max(peakBytes, district.cache.bytes);
        fallbackLots = Math.max(fallbackLots, district.fallbacks);
      }
      renderer.onGpuSample = i >= 0 ? sample : null;
      draw();
      peakMaterials = Math.max(peakMaterials, materialBudget?.used ?? 0);
      if (renderer.temporalEnabled && !renderer.renderStats.temporal)
        throw Error('Temporal resolve unavailable. No report saved.');
      if (
        $('uhd').checked &&
        (size[0] !== 3840 ||
          size[1] !== 2160 ||
          renderer.renderStats.internalSize?.[0] !== 3840 ||
          renderer.renderStats.internalSize?.[1] !== 2160)
      )
        throw Error('Native 4K target unavailable. No report saved.');
      peakClusters = Math.max(peakClusters, district.geometry.pages.size);
      peakGeometryBytes = Math.max(peakGeometryBytes, district.geometry.bytes);
      peakTiles = Math.max(peakTiles, district.tiles.slots.size);
      if (gpu) {
        // Bound the submission queue so a fast CPU cannot run far
        // ahead of a slow adapter throughout a sustained test.
        const completion = renderer.device.queue.onSubmittedWorkDone().then(
          () => true,
          () => false,
        );
        if (previousSubmission && !(await previousSubmission))
          throw Error('GPU queue interrupted.');
        previousSubmission = completion;
        if (aborted) throw Error('Measurement cancelled.');
      }
      status.textContent =
        i < 0 ? 'Warming up…' : 'Measuring ' + i + ' / ' + frames;
    }
    if (previousSubmission && !(await previousSubmission))
      throw Error('GPU queue interrupted.');
    if (aborted) throw Error('Measurement cancelled.');
    const stats = pacingStats(intervals);
    const report = {
      scene: 'cedar-v16',
      gpuTiming: gpuTimes.length
        ? {
            samples: gpuTimes.length,
            medianMs: frameStats(gpuTimes).medianMs,
            p95Ms: frameStats(gpuTimes).p95Ms,
          }
        : null,
      materialTextures: {
        peakBytes: peakMaterials,
        limitBytes: materialBudget?.limit,
      },
      evidence: renderer.renderStats.software
        ? 'software'
        : 'adapter-unverified',
      occlusion: renderer.occlusion,
      feedback: renderer.textureFeedback,
      polish: $('polish').checked,
      objects: $('objects').checked,
      shutter: $('shutter').checked,
      native4K: $('uhd').checked,
      lamps: scene.lamps,
      detail: {
        enabled: $('detail').checked,
        probes: renderer.renderStats.probes,
        peakClusters,
        peakGeometryBytes,
        peakTiles,
        atlasBytes: peakTiles ? atlasWidth * atlasHeight * 4 : 0,
        batches: district.geometry.uploads - initial.batches,
        tiles: district.tiles.uploads - initial.tiles,
      },
      frames,
      deviceLabel: $('device').value.trim(),
      pixelRatio: window.devicePixelRatio,
      streaming: {
        peakBytes,
        fallbackLots,
        uploads: district.stats.uploads - initial.uploads,
        evictions: district.stats.evictions - initial.evictions,
      },
      resolve: $('resolve').value,
      weather: $('weather').value,
      city: $('city').checked,
      districtBytes: district.cache.bytes,
      asphaltMaps: $('asphalt').checked,
      planarWater: renderer.planarWater,
      view: $('view').value,
      camera,
      sky,
      backend: renderer.name,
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
      ' ms · p99 ' +
      stats.p99Ms.toFixed(2) +
      ' ms · ' +
      stats.over50ms +
      ' frames over 50 ms · ' +
      renderer.renderStats.gpu;
  } catch (e) {
    result.textContent = e.message;
  } finally {
    renderer.onGpuSample = null;
    document.removeEventListener('visibilitychange', abort);
    window.removeEventListener('resize', abort);
    life = saved;
    time = start;
    abortRun = null;
    $('stop').hidden = true;
    measuring = false;
    if (runGeneration === generation) {
      renderer.post?.invalidateHistory?.();
      await streamCity();
      controls.disabled = !ready;
      refresh();
    }
  }
}
// Preserve the CPU scene, world clock and controls across device loss.
// A fresh backend owns every new GPU object, including material bindings.
async function initializeGraphics(first) {
  const epoch = generation;
  const current = renderer;
  const engine = new GameEngine({ scene, renderers: [current] });
  await engine.initialize(canvas);
  if (epoch !== generation) return;
  if (gpu)
    current.device.lost.then(() => {
      if (current !== renderer || epoch !== generation) return;
      loseGraphics();
      recoverGraphics();
    });
  await streamCity();
  if (epoch !== generation) return;
  if (!gpu && current.renderStats.software) current.createShadowTargets(1024);
  try {
    await loadAsphalt(current, road);
    if (epoch !== generation) return;
    $('asphalt').disabled = false;
    if (first) $('asphalt').checked = true;
  } catch (error) {
    if (epoch !== generation) return;
    $('asphalt').checked = false;
    $('asphalt').disabled = true;
    console.warn(error);
  }
  ready = true;
}
function setPages(source) {
  district.resetDetail();
  district.tiles.source = source;
  $('clearPages').disabled = !source;
  $('run').disabled = !!(scans || source);
  $('pageStatus').textContent = '';
  $('pages').value = '';
  renderer.post?.invalidateHistory?.();
  refresh();
}
function loseGraphics() {
  generation++;
  ready = false;
  pause();
  abortRun?.();
  controls.disabled = true;
  setPages(null);
  unloadScan();
  renderer.observer?.disconnect();
  renderer.abandonContext?.();
  status.textContent = 'Graphics connection lost. Waiting for recovery…';
}
async function recoverGraphics() {
  try {
    await district.move(null);
    const old = renderer;
    renderer = createRenderer();
    old.dispose();
    district = new District(scene, renderer);
    await initializeGraphics(false);
    if (!ready) return;
    refresh();
    controls.disabled = false;
    result.textContent = 'Graphics restored. Playback paused.';
  } catch (error) {
    console.error(error.stack);
    status.textContent = 'Recovery failed. Reload to retry. ' + error.message;
  }
}
async function start() {
  if (gpu) {
    $('depthControl').hidden = $('pageControl').hidden = false;
    $('switch').textContent = 'Use WebGL2';
    $('switch').href = '?backend=webgl2';
    $('resolve').options[0].textContent = 'Native';
    document.querySelector('main p').textContent =
      '100 × 100 m / WebGPU comparison · blended glazing, dynamic pool reflections, no precipitation particles';
  }
  if (!gpu) {
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      loseGraphics();
    });
    canvas.addEventListener('webglcontextrestored', recoverGraphics);
  }
  await initializeGraphics(true);

  $('unload').onclick = () => {
    unloadScan();
    refresh();
  };
  let pageFrame;
  function redrawPages() {
    if (!pageFrame && !playing)
      pageFrame = requestAnimationFrame(() => {
        pageFrame = null;
        if (district.tiles.source) refresh();
      });
  }
  $('pages').onchange = () => {
    try {
      if ($('pages').files.length)
        setPages(new FilePages($('pages').files, redrawPages));
    } catch (e) {
      $('pageStatus').textContent = e.message;
    }
  };
  $('clearPages').onclick = () => setPages(null);
  $('scans').onchange = async () => {
    const files = [...$('scans').files];
    if (!files.length) return;
    const epoch = generation;
    pause();
    controls.disabled = true;
    try {
      const tiles = await scanTiles(files);
      if (epoch !== generation) return;
      const stream = new ScanStream(
        scene,
        renderer,
        tiles,
        (changed = true) => {
          if (changed) renderer.post?.invalidateHistory?.();
          refresh();
        },
      );
      unloadScan();
      scans = stream;
      $('run').disabled = true;
      $('unload').disabled = false;
      refresh();
    } catch (e) {
      $('scanStatus').textContent = e.message;
    } finally {
      if (epoch === generation) controls.disabled = false;
    }
  };
  $('outputHeight').onchange = $('uhd').onchange = () => {
    $('outputHeight').disabled = $('uhd').checked;
    pause();
    if ($('uhd').checked) $('resolve').value = 'off';
    $('resolve').disabled = $('uhd').checked;
    renderer.post?.invalidateHistory?.();
    refresh();
  };
  $('lens').onchange =
    $('focus').onchange =
    $('polish').onchange =
    $('objects').onchange =
    $('shutter').onchange =
    $('shaftFog').onchange =
    $('ev').onchange =
    $('lamps').onchange =
    $('occlusion').onchange =
    $('feedback').onchange =
    $('detail').onchange =
    $('resolve').onchange =
    $('asphalt').onchange =
    $('bounce').onchange =
    $('soft').onchange =
    $('reflection').onchange =
      () => {
        pause();
        renderer.post?.invalidateHistory?.();
        refresh();
      };
  $('weather').onchange = () => {
    renderer.post?.invalidateHistory?.();
    refresh();
  };
  $('save').onclick = () => {
    try {
      localStorage.setItem(
        'wilder-cedar-v5',
        JSON.stringify({ life, weather: $('weather').value }),
      );
      result.textContent = 'World saved on this device.';
    } catch {
      result.textContent = 'Local storage unavailable.';
    }
  };
  $('load').onclick = () => {
    try {
      const saved = JSON.parse(localStorage.getItem('wilder-cedar-v5'));
      if (
        !Array.from($('weather').options).some((o) => o.value === saved.weather)
      )
        throw Error();
      const next = restoreLife(JSON.stringify(saved.life));
      pause();
      life = next;
      time = life.tick * step;
      $('weather').value = saved.weather;
      streamCity().then(refresh);
      renderer.post?.invalidateHistory?.();
      refresh();
      result.textContent = 'World restored.';
    } catch {
      result.textContent = 'No valid saved world found.';
    }
  };
  $('view').onchange =
    $('city').onchange =
    $('light').onchange =
      async () => {
        renderer.post?.invalidateHistory?.();
        pause();
        clear();
        controls.disabled = true;
        try {
          await streamCity();
          refresh();
        } finally {
          controls.disabled = !ready;
        }
      };
  $('reset').onclick = () => {
    pause();
    resetLife();
    streamCity().then(refresh);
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
      controls.disabled = !ready;
    }
  };
  $('run').onclick = () => {
    clear();
    measure();
  };
  new ResizeObserver(refresh).observe(canvas);
  refresh();
  controls.disabled = !ready;
}
start().catch((e) => {
  status.textContent = e.message;
  console.error(e);
});
