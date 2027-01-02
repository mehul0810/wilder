import { Scene } from './engine.js';
import { FixedStepLoop } from './runtime.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { WeatherSystem, WEATHER_PRESETS } from './weather.js';
import { launch, advance, routeBearing, stations } from './survey.js';
import { landscape, boathouse } from './tarn-shore.js';

const $ = (selector) => document.querySelector(selector);
const scene = new Scene(),
  camera = {},
  weather = new WeatherSystem();
const atmosphere = { waterLevel: 0, exposure: 1.03, azimuth: 282 };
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
  const { x, z, yaw, elapsed: t, index } = state;
  const aboard = mode === 'play' || mode === 'pause';
  const bob = reduced.matches ? 0 : 0.035 * Math.sin(t * 2);
  Object.assign(
    camera,
    aboard
      ? {
          position: [x, 1.16 + bob, z],
          target: [x + 10 * Math.sin(yaw), 0.38 + bob, z - 10 * Math.cos(yaw)],
          fov: 54,
        }
      : { position: [-21, 2.45, 66], target: [-13, 4, 42], fov: 54 },
  );
  animate(state, t, aboard);
  Object.assign(atmosphere, weather.current, {
    hour: 7.6 + Math.min(t / 45, 2),
    time: t,
  });
  $('#weather').textContent = WEATHER_PRESETS[weather.presetName].label;
  if (!aboard) return;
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
function redraw() {
  view();
  renderer.render(scene, 0, { p95: 0 });
}
function panel(next) {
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
  state = launch();
  guided = auto;
  weather.setPreset('clear', { instant: true });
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
  weather.setPreset(stations[state.index].weather);
  weather.update(dt);
}
function draw(alpha) {
  if (pending || Math.hypot(state.x - lastX, state.z - lastZ) > 3) {
    lastX = state.x;
    lastZ = state.z;
    pending = world.sync(lastX, lastZ);
  }
  view();
  renderer.render(scene, alpha, loop.metrics());
}
function failure(error) {
  loop?.stop();
  mode = 'error';
  $('main').hidden = false;
  $('section').hidden = true;
  $('#info').textContent = error.message;
  $('#launch').disabled = false;
  $('#launch').onclick = () => location.reload();
  $('#launch').textContent = 'Reload';
  $('#tour').hidden = true;
}
async function start() {
  renderer = new WebGL2Renderer({
    camera,
    atmosphere,
    quality: 'balanced',
    far: 650,
    planarWater: true,
    softShadows: true,
    fogEnabled: true,
    adaptiveResolution: true,
  });
  loop = new FixedStepLoop({ update, render: draw, maxSteps: 12 });
  await renderer.initialize($('canvas'));
  if (renderer.renderStats.software) {
    renderer.createShadowTargets(512);
    renderer.quality.scale = 0.65;
    renderer.planarWater = false;
    renderer.resize();
  }
  animate = boathouse(scene);
  world = landscape(scene, renderer);

  while (world.sync(state.x, state.z)) {
    $('#info').textContent =
      'Preparing the valley · ' + world.stream.chunks.size + ' tiles';
    await new Promise(requestAnimationFrame);
  }

  panel('intro');
  bind();
  $('#launch').disabled = $('#tour').disabled = false;
  new ResizeObserver(() => {
    if (mode !== 'play' && mode !== 'error') redraw();
  }).observe($('canvas'));
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      loop.stop();
      world.dispose();
      renderer.dispose();
    }
  });
  $('canvas').addEventListener('webglcontextlost', () =>
    failure(new Error('Graphics context lost. Reload to restart.')),
  );
}
start().catch(failure);
