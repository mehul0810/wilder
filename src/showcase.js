import { Scene, GameEngine } from './engine.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { WorldStreamer, buildHeightmapRGBA } from './world.js';
import { createPropArchetypes, createSpruceMesh } from './props.js';
import { planeMesh } from './mesh.js';
import { shots, tarn, duration, sampleReel } from './tarn.js';

const $ = (selector) => document.querySelector(selector);
const caption = $('#caption'),
  scrub = $('#scrub'),
  play = $('#play');
const scene = new Scene();
const camera = {},
  atmosphere = {};
const renderer = new WebGL2Renderer({
  camera,
  atmosphere,
  quality: 'ultra',
  far: 900,
});
const engine = new GameEngine({ scene, renderers: [renderer] });
let seconds = 0,
  playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let active = -1;

// The four views share one bounded set of terrain tiles. Finish streaming it
// before playback so cuts need neither geometry uploads nor a second world.
async function prepare() {
  const stream = new WorldStreamer({
    config: tarn,
    useWorker: true,
    maxBuildsPerFrame: 3,
  });
  const settings = {
    viewRadius: 4,
    lodScale: 1.65,
    propDistance: 200,
    propDensity: 1.25,
  };
  try {
    while (true) {
      const count = stream.update(0, -64, settings);
      if (!count && !stream.pending.size) break;
      caption.textContent =
        'Building the valley · ' + stream.chunks.size + ' tiles';
      await new Promise(requestAnimationFrame);
    }
    const terrain = {
      terrain: true,
      baseColorFactor: [1, 1, 1, 1],
      roughnessFactor: 0.9,
    };
    for (const chunk of stream.chunks.values()) {
      scene.add({
        mesh: chunk.mesh,
        bounds: chunk.bounds,
        staticBounds: true,
        material: terrain,
      });
    }
    const props = createPropArchetypes();
    props.pine.mesh = createSpruceMesh();
    for (const [kind, arch] of Object.entries(props)) {
      const arrays = Array.from(
        stream.chunks.values(),
        (c) => c.props?.[kind],
      ).filter((a) => a?.length);
      const instances = new Float32Array(
        arrays.reduce((n, a) => n + a.length, 0),
      );
      let offset = 0;
      for (const a of arrays) {
        instances.set(a, offset);
        offset += a.length;
      }
      if (offset) scene.add({ ...arch, instances });
    }
    renderer.setHeightmap(buildHeightmapRGBA(0, 0, 384, 192, tarn));
    scene.add({
      mesh: planeMesh(),
      scale: [220, 1, 220],
      castShadow: false,
      material: {
        water: true,
        baseColorFactor: [0.08, 0.22, 0.28, 1],
        roughnessFactor: 0.06,
      },
    });
  } finally {
    stream.dispose();
  }
}

function seek(t) {
  seconds = t % duration;
  const { index, pose, atmosphere: sky } = sampleReel(seconds);
  Object.assign(camera, pose);
  Object.assign(atmosphere, sky);
  if (index !== active) {
    active = index;
    caption.textContent =
      shots[index].name + ' · ' + shots[index].weather + ' · WebGL2';
    Array.from($('#shots').children, (button, i) =>
      button.setAttribute('aria-current', String(index === i)),
    );
  }
  if (!playing) redraw();
  scrub.value = seconds;
  $('time').textContent =
    '00:' + String(Math.floor(seconds)).padStart(2, '0') + ' / 01:00';
}
let pending = false;
function redraw() {
  if (playing || pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    if (!playing) renderer.render(scene, 0, { p95: 0 });
  });
}
function toggle() {
  playing = !playing;
  if (playing) engine.loop.start();
  else engine.loop.stop();
  play.textContent = playing ? 'Pause' : 'Play';
}
$('#full').hidden = !document.fullscreenEnabled;
$('#full').onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
document.onfullscreenchange = () =>
  ($('#full').textContent = document.fullscreenElement
    ? 'Exit fullscreen'
    : 'Fullscreen');
async function start() {
  await engine.initialize($('canvas'));
  if (renderer.renderStats.software) renderer.createShadowTargets(1024);
  await prepare();
  shots.forEach((shot, i) => {
    const button = document.createElement('button');
    button.textContent = '0' + (i + 1) + '  ' + shot.name;
    button.onclick = () => seek(i * 15);
    $('#shots').append(button);
  });
  play.onclick = toggle;
  play.textContent = playing ? 'Pause' : 'Play';
  scrub.oninput = () => {
    if (playing) toggle();
    seek(Number(scrub.value));
  };
  seek(0);
  $('section').hidden = false;
  scene.addSystem({
    update(_, dt) {
      if (playing) seek(seconds + dt);
    },
  });
  engine.start();
  if (!playing) engine.loop.stop();
  new ResizeObserver(redraw).observe($('canvas'));
}
start().catch((error) => {
  caption.textContent = 'Glass Tarn requires WebGL2. ' + error.message;
  console.error(error);
});
