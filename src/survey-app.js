import { loadStump, woodland } from './woodland.js';
import { emitRipple } from './lake-interaction.js';
import { surveyCamera, trackingStep } from './survey-camera.js';
import { kayakWake } from './water-optics.js';
import { lakeLight } from './lake-light.js';
import { loadRocks, shoreline } from './shore-detail.js';
import { surveyLens } from './survey-lens.js';
import { surveyControls } from './survey-controls.js';
import {
  measureSurvey,
  baseline,
  endurance,
  continueEndurance,
} from './survey-benchmark.js';
import { Scene } from './engine.js';
import { FixedStepLoop } from './runtime.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { WeatherSystem, WEATHER_PRESETS } from './weather.js';
import { launch, advance, routeBearing, stations } from './survey.js';
import { landscape, boathouse } from './tarn-shore.js';

const $ = (selector) => document.querySelector(selector);
const options = new URLSearchParams(location.search);
const fixedWeather = ['clear', 'mist', 'rain', 'overcast'].find(
  (k) => k === options.get('weather'),
);
const scene = new Scene(),
  camera = {};
let weather = new WeatherSystem(fixedWeather);
let controls, run, shore, wood, previousPose;
const atmosphere = {
  physicalSky: true,
  waterLevel: 0,
  exposure: 1.03,
  azimuth: 282,
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const keys = new Set(),
  fingers = new Map();
const actions = {
  KeyW: 'ArrowUp',
  KeyS: 'ArrowDown',
  KeyA: 'ArrowLeft',
  KeyD: 'ArrowRight',
};
const down = (k) => keys.has(k) || [...fingers.values()].includes(k);
let loop,
  renderer,
  world,
  animate,
  state = launch(),
  guided = false,
  mode = 'loading';
let lastX = Infinity,
  lastZ = Infinity,
  pending = false;
function view() {
  const { elapsed: t, index } = state;
  const aboard = mode === 'play' || mode === 'pause' || mode === 'bench';
  Object.assign(
    camera,
    aboard
      ? surveyCamera(state, scene.cinematic, reduced.matches)
      : { position: [-21, 2.45, 66], target: [-13, 4, 42], fov: 54 },
  );
  animate(state, t, aboard, camera.position);
  scene.ripples = aboard ? state.trail?.points : null;
  scene.wake = kayakWake(state, aboard, scene.wake);
  Object.assign(atmosphere, weather.current, {
    hour: 7.6 + Math.min(t / 45, 2),
    time: t,
  });
  $('#weather').textContent = WEATHER_PRESETS[weather.presetName].label;
  wood?.update(camera.position);
  shore?.update(camera.position, camera.target);
  previousPose = surveyLens(
    camera,
    atmosphere,
    previousPose,
    t,
    aboard ? routeBearing(state).distance : 14,
    scene.cinematic,
    aboard && !reduced.matches,
  );
  controls?.update();
  if (!aboard || mode === 'bench') return;
  const { angle, distance } = routeBearing(state);
  $('#arrow').style.transform = 'rotate(' + angle + 'rad)';
  $('#target').textContent = stations[index].name;
  $('#progress').textContent =
    index === 4 ? 'RETURN TO DOCK' : 'STATION 0' + (index + 1) + ' / 04';
  $('#hint').textContent = state.blocked
    ? 'Shallows · reverse or turn'
    : distance > 5
      ? Math.ceil(distance) + ' m away'
      : state.hold
        ? 'Hold still…'
        : 'Brake to stop';
  $('progress').value = state.hold;
  $('output').textContent =
    (guided ? 'Guided · ' : '') + Math.abs(state.speed).toFixed(1) + ' m/s';
}
let busy = false,
  queued = false;
function render(alpha, metrics) {
  if (busy) {
    queued = true;
    return;
  }
  renderer.render(scene, alpha, metrics);
  if (!renderer.presenter) return;
  busy = true;
  renderer.presented.then(() => {
    busy = false;
    if (queued && mode !== 'error' && mode !== 'play') redraw();
    queued = false;
  }, failure);
}
function redraw() {
  view();
  render(0, { p95: 0 });
}
function panel(next) {
  previousPose = null;
  if (next === 'done' || next === 'intro') renderer.post.invalidateHistory();
  mode = next;
  keys.clear();
  fingers.clear();
  const playing = mode === 'play',
    paused = mode === 'pause',
    done = mode === 'done';
  document.body.classList.toggle('play', playing);
  $('main').hidden = playing;
  $('section').hidden = !playing;
  if (playing) {
    view();
    loop.start();
    return;
  }
  loop.stop();
  $('h1').textContent = paused
    ? 'Paused'
    : done
      ? 'Survey complete'
      : 'Glass Tarn';
  $('#tag').textContent = done
    ? '04 / 04   ·   CEDAR PIER'
    : 'FIELD SURVEY  /  01';
  $('#info').textContent = paused
    ? 'Next stop · ' + stations[state.index].name
    : done
      ? Math.round(state.travel) +
        ' m paddled in ' +
        state.elapsed.toFixed(1) +
        ' s · All four readings recorded.'
      : 'Follow the arrow to four buoys and return to Cedar Pier. Stop within 5 m for 1.5 seconds at each site.';
  $('#launch').textContent = paused
    ? 'Resume'
    : done
      ? 'Paddle again'
      : 'Launch kayak';
  $('#tour').textContent = paused ? 'Restart at pier' : 'Guided tour';
  if (!paused) redraw();
}
function reset(auto) {
  renderer.post.invalidateHistory();
  state = launch();
  guided = auto;
  weather.setPreset(fixedWeather ?? 'clear', { instant: true });
  panel('play');
}
function pause() {
  if (mode === 'play') panel('pause');
}
function bind() {
  $('#launch').onclick = () =>
    mode === 'pause' ? panel('play') : reset(false);
  $('#tour').onclick = () => reset(mode !== 'pause' || guided);
  $('#pause').onclick = pause;
  window.onblur = pause;
  document.onvisibilitychange = () => {
    if (document.hidden) pause();
  };
  window.onkeydown = (e) => {
    if ($('#graphics').open) return;
    if (run) {
      if (e.code === 'Escape') $('#stop').click();
      return;
    }
    if (e.code === 'Escape' && !e.repeat) {
      if (mode === 'pause') panel('play');
      else pause();
      return;
    }
    if (mode !== 'play') return;
    const k = actions[e.code] ?? e.code;
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)
    ) {
      e.preventDefault();
      guided = false;
      keys.add(k);
    }
  };
  window.onkeyup = (e) => keys.delete(actions[e.code] ?? e.code);
  for (const button of document.querySelectorAll('[data-key]')) {
    button.onpointerdown = (e) => {
      button.setPointerCapture(e.pointerId);
      guided = false;
      fingers.set(e.pointerId, button.dataset.key);
    };
    button.onlostpointercapture = (e) => fingers.delete(e.pointerId);
  }
}
function stepEnvironment(dt) {
  trackingStep(state, dt);
  emitRipple(state);
  weather.setPreset(fixedWeather ?? stations[state.index]?.weather ?? 'clear');
  weather.update(dt, true);
}
function update(dt) {
  advance(
    state,
    {
      guided,
      turn: down('ArrowRight') - down('ArrowLeft'),
      throttle: down('ArrowUp') - down('ArrowDown'),
      brake: down('Space'),
    },
    dt,
  );
  if (state.index === stations.length) {
    panel('done');
    return;
  }
  stepEnvironment(dt);
}
function streamView() {
  if (pending || Math.hypot(state.x - lastX, state.z - lastZ) > 3) {
    lastX = state.x;
    lastZ = state.z;
    pending = world.sync(lastX, lastZ, [
      state.speed * Math.sin(state.yaw),
      -state.speed * Math.cos(state.yaw),
    ]);
  }
  view();
}
function draw(alpha) {
  streamView();
  render(alpha, loop.metrics());
}
function refresh() {
  if (!['play', 'bench', 'error', 'loading'].includes(mode)) redraw();
}
async function benchmark(frames, scans, repeats = 1) {
  const original = { state, mode, weather };
  const controller = new AbortController();
  run = controller;
  const cancel = () =>
    controller.abort(new Error('Benchmark cancelled. No report saved.'));
  $('#stop').onclick = cancel;
  window.addEventListener('resize', cancel);
  document.addEventListener('visibilitychange', cancel);
  try {
    const reports = [];
    const sustained = repeats === 'endurance';
    for (
      let pass = 1;
      sustained ? continueEndurance(reports) : pass <= repeats;
      pass++
    ) {
      controller.signal.throwIfAborted();
      previousPose = null;
      mode = 'bench';
      state = launch();
      weather = new WeatherSystem(fixedWeather);
      $('main').hidden = true;
      $('#settings').hidden = true;
      document.body.classList.add('play');
      await renderer.presented;
      renderer.post.invalidateHistory();
      lastX = Infinity;
      reports.push(
        await measureSurvey({
          renderer,
          frames,
          signal: controller.signal,
          context: {
            browser: navigator.userAgent,
            indirectLight: renderer.indirectLight,
            logicalCores: navigator.hardwareConcurrency ?? null,
            deviceMemoryGiB: navigator.deviceMemory ?? null,
            dpr: devicePixelRatio,
            viewport: [innerWidth, innerHeight],
            reducedMotion: reduced.matches,
            weather: fixedWeather ?? 'route',
            scanPlacement: scans?.placement ?? null,
            scanTiles: scans?.tiles.length ?? 0,
            scanBudgetBytes: scans?.geometryLimit ?? null,
            shoreline: !!shore,
            stumpInstances: wood?.count ?? 0,
            cinematic: scene.cinematic,
            shaftFog: atmosphere.shaftFog,
            terrainRadius: world.radius,
            shadowPages: scene.shadowPages ? 2 : 0,
            occlusion: renderer.occlusion,
          },
          progress: (i) =>
            ($('#measuring span').textContent =
              (sustained
                ? 'Endurance · route ' + pass + ' · '
                : repeats > 1
                  ? 'Run ' + pass + ' / ' + repeats + ' · '
                  : '') + (i < 0 ? 'Warming up…' : i + ' / ' + frames)),
          draw(i) {
            const leg = stations[state.index]?.name ?? 'Docked';
            const before = shore?.pages.uploads ?? 0,
              changes = shore?.changes ?? 0;
            if (i >= 0) {
              advance(state, { guided: true }, 1 / 60);
              stepEnvironment(1 / 60);
            }
            streamView();
            renderer.render(scene, 0, { p95: 0, frameP95: 0 });
            return {
              ...world.stream.stats(),
              leg,
              pageUploads: (shore?.pages.uploads ?? 0) - before,
              groupChanges: (shore?.changes ?? 0) - changes,
              scanBytes: scans?.geometryBytes ?? 0,
              clusters: shore?.active.size ?? 0,
              pages: shore?.pages.slots.size ?? 0,
            };
          },
        }),
      );
    }
    if (sustained) return endurance(reports);
    return repeats === 1 ? reports[0] : baseline(reports);
  } finally {
    window.removeEventListener('resize', cancel);
    document.removeEventListener('visibilitychange', cancel);
    $('#stop').onclick = null;
    run = null;
    if (mode !== 'error') {
      state = original.state;
      weather = original.weather;
      await renderer.presented;
      renderer.post.invalidateHistory();
      mode = original.mode;
      lastX = Infinity;
      $('main').hidden = false;
      $('#settings').hidden = false;
      document.body.classList.remove('play');
      streamView();
      render(0, { p95: 0 });
    }
  }
}
function failure(error) {
  $('#settings').disabled = true;
  $('#graphics').close();
  run?.abort(error);
  loop?.stop();
  mode = 'error';
  $('main').hidden = false;
  $('section').hidden = true;
  $('#info').textContent = error.message;
  $('#launch').disabled = false;
  $('#launch').onclick = () => location.reload();
  const fallback = options.get('backend') === 'webgpu';
  if (fallback)
    $('#launch').onclick = () => {
      options.delete('backend');
      location.search = options.toString();
    };
  $('#launch').textContent = fallback ? 'Use WebGL2' : 'Reload';
  $('#tour').hidden = true;
}
async function start() {
  const gpu = options.get('backend') === 'webgpu';
  const Renderer = gpu
    ? (await import('./webgpu-renderer.js')).WebGPURenderer
    : WebGL2Renderer;
  renderer = new Renderer({
    camera,
    atmosphere,
    softwarePresenter: gpu
      ? (await import('./software-present.js')).SoftwarePresenter
      : null,
    quality: 'balanced',
    far: 650,
    planarWater: options.get('planar') !== '0',
    softShadows: true,
    fogEnabled: true,
    adaptiveResolution: true,
  });
  loop = new FixedStepLoop({ update, render: draw, maxSteps: 12 });
  await renderer.initialize($('canvas'));
  if (renderer.renderStats.software) {
    renderer.createShadowTargets?.(512);
    renderer.quality.scale = 0.65;
    renderer.planarWater = options.get('planar') === '1';
    renderer.resize();
  }
  document.body.dataset.backend = renderer.name;
  renderer.device?.lost.then((info) => {
    if (info.reason !== 'destroyed')
      failure(new Error('WebGPU device lost. Reload to restart.'));
  });
  scene.probe = lakeLight();
  const stump = loadStump().catch((error) => {
    console.warn('Woodland scan unavailable', error);
    return null;
  });
  const rocks = loadRocks().catch((error) => {
    console.warn('Shoreline scan unavailable', error);
    return null;
  });
  controls = surveyControls({
    scene,
    camera,
    renderer,
    options,
    refresh,
    benchmark,
  });
  animate = boathouse(scene);
  world = landscape(scene, renderer, options.get('range'));
  scene.terrainRadius = world.radius;

  while (world.sync(state.x, state.z)) {
    $('#info').textContent =
      'Preparing the valley · ' + world.stream.chunks.size + ' tiles';
    await new Promise(requestAnimationFrame);
  }

  const [meshes, stumpMesh] = await Promise.all([rocks, stump]);
  if (stumpMesh) wood = woodland(scene, renderer, stumpMesh);
  document.body.dataset.stumps = String(wood?.count ?? 0);
  if (meshes) shore = shoreline(scene, renderer, meshes);
  panel('intro');
  await renderer.presented;
  const stats = renderer.renderStats;
  console.info(
    'Glass Tarn',
    renderer.name,
    stats.gpu,
    stats.software ? 'software' : 'adapter',
    stats.drawCalls,
    'draw calls',
    stats.reflectionDraws,
    'reflection draws',
  );
  document.body.dataset.ssr = String(stats.screenReflections);
  document.body.dataset.contact = String(stats.contactShadows);
  document.body.dataset.reflections = String(stats.reflectionDraws ?? 0);
  bind();
  $('#settings').disabled = $('#launch').disabled = $('#tour').disabled = false;
  new ResizeObserver(() => {
    refresh();
  }).observe($('canvas'));
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      loop.stop();
      mode = 'error';
      run?.abort();
      controls.dispose();
      wood?.dispose();
      shore?.dispose();
      world.dispose();
      renderer.dispose();
    }
  });
  $('canvas').addEventListener('webglcontextlost', () =>
    failure(new Error('Graphics context lost. Reload to restart.')),
  );
}
start().catch(failure);
