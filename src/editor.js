import { graphicsSession } from './graphics-session.js';
import { prepareWorld } from './world-assets.js';
import { buildWorld } from './world-build.js';
import { icon, landscapeIcon } from './editor-icons.js';
import {
  ProjectHistory,
  shot,
  keyAt,
  validateProject,
  duration,
  looks,
  limits,
  moveView,
  projectPoint,
  worldProject,
} from './world-project.js';

const $ = (id) => document.getElementById(id),
  canvas = document.querySelector('canvas');
document.querySelectorAll('[data-icon]').forEach((el) => icon(el));
const add = (parent, tag, text = '') => {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
};
function button(parent, name, action, symbol) {
  const el = add(parent, 'button');
  if (name) add(el, 'span', name);
  if (symbol) icon(el, symbol);
  el.onclick = action;
  return el;
}
const pressed = (el, active) => el.setAttribute('aria-pressed', active);
let stage,
  history = new ProjectHistory(),
  selection = -1,
  time = 0,
  playing = false,
  pan = false;
const doc = () => history.project;
const pose = () => shot(doc().keys, time);
let scheduled = false,
  busy = false,
  dirty = false,
  resizing = true,
  previous = 0,
  timeout;
function notice(message) {
  clearTimeout(timeout);
  $('notice').hidden = false;
  $('notice').textContent = message;
  timeout = setTimeout(() => ($('notice').hidden = true), 5500);
}
function fail(error) {
  console.error(error);
  play(false);
  notice(error.message);
}
function redraw() {
  dirty = true;
  if (!stage || busy || scheduled) return;
  scheduled = true;
  requestAnimationFrame(frame);
}
async function frame(now) {
  scheduled = false;
  const current = stage;
  if (!current) return;
  busy = true;
  dirty = false;
  if (playing) {
    time = Math.min(duration, time + Math.max(0, now - previous) / 1000);
    if (time === duration) play(false);
    updateTime();
  }
  previous = now;
  const resize = resizing;
  resizing = false;
  try {
    const pending = await stage.render(doc(), pose(), playing, resize);
    dirty ||= pending;
    if (stage === current) document.body.dataset.ready = 'true';
  } catch (error) {
    if (stage === current) fail(error);
  }
  busy = false;
  if (dirty || playing) redraw();
}
function play(active) {
  playing = active;
  if (playing) {
    if (time >= duration) time = 0;
    previous = performance.now();
    redraw();
  } else {
    document.body.classList.remove('preview');
    time = Math.round(time * 10) / 10;
    updateTime();
  }
  icon($('play'), playing ? 'pause' : 'play');
}
function seek(t) {
  play(false);
  time = Math.round(10 * t) / 10;
  inspector();
  updateTime();
  redraw();
}
function checkpoint() {
  if (playing) play(false);
  history.checkpoint();
  $('undo').disabled = false;
  $('redo').disabled = true;
}
function editKey() {
  const k = keyAt(doc(), time);
  if (doc().keys.length !== $('keys').childElementCount) timeline();
  return k;
}
function restore(redo) {
  play(false);
  history.restore(redo);
  select(-1);
}
function timeline() {
  $('keys').replaceChildren();
  for (const k of doc().keys) {
    const el = button($('keys'), '', () => seek(k.time));
    el.style.left = (k.time / duration) * 100 + '%';
    el.title = 'Key at ' + k.time + ' s';
  }
  updateTime();
}
function updateTime() {
  $('time').textContent = '00:' + time.toFixed(1).padStart(4, '0');
  $('cursor').style.left = (time / duration) * 100 + '%';
  $('scrub').value = time;
  const atKey = doc().keys.some((k) => k.time === time);
  $('key').disabled = atKey || playing;
  $('remove').disabled = !atKey || playing || time === 0 || time === duration;
  const camera = pose();
  for (const el of $('controls').querySelectorAll('[data-look]')) {
    const look = looks[el.dataset.look];
    pressed(
      el,
      Object.keys(look).every(
        (k) => typeof look[k] !== 'number' || camera[k] === look[k],
      ),
    );
  }
  for (const [i, marker] of [...$('markers').children].entries()) {
    const point = projectPoint(
      camera,
      canvas.clientWidth / canvas.clientHeight,
      doc().objects[i].translation,
    );
    marker.hidden = !point;
    if (point) {
      marker.style.left = 100 * point[0] + '%';
      marker.style.top = 100 * point[1] + '%';
    }
  }
  for (const input of $('controls').querySelectorAll('[data-track]'))
    input.refresh(camera[input.dataset.track]);
}
function select(index) {
  selection = index;
  const tree = $('tree'),
    markers = $('markers');
  tree.replaceChildren();
  markers.replaceChildren();
  const row = (name, i, symbol) => {
    const el = button(
      tree,
      name,
      () => {
        select(i);
        panel('right', true);
      },
      symbol,
    );
    pressed(el, selection === i);
  };
  row('Environment', -1, 'sun');
  row('Cine camera', -2, 'camera');
  doc().objects.forEach((o, i) => {
    const symbol = o.kind === 'pine' ? 'pine' : 'cube';
    row(o.name, i, symbol);
    const marker = button(markers, '', null, symbol);
    marker.title = 'Move ' + o.name;
    pressed(marker, i === index);
    marker.onpointerdown = (e) => drag(e, i);
    marker.onkeydown = (e) => {
      if (e.key === 'Enter') select(i);
    };
  });
  $('undo').disabled = !history.past.length;
  $('redo').disabled = !history.future.length;
  inspector();
  timeline();
  redraw();
}
function section(name) {
  const block = add($('controls'), 'section');
  add(block, 'h3', name);
  return block;
}
function slider(
  parent,
  key,
  label,
  step,
  format,
  object = null,
  range = limits[key],
) {
  const l = add(parent, 'label', label),
    out = add(l, 'output'),
    input = add(l, 'input');
  input.type = 'range';
  input.min = range[0];
  input.max = range[1];
  input.step = step;
  input.id = key;
  if (!object) input.dataset.track = key;
  input.refresh = (n) => {
    input.value = n;
    input.style.setProperty(
      '--pct',
      (100 * (n - range[0])) / (range[1] - range[0]) + '%',
    );
    out.value = format(n);
  };
  input.refresh((object ?? pose())[key]);
  let editing = false;
  input.oninput = () => {
    const n = input.valueAsNumber;
    if (!editing) {
      checkpoint();
      editing = true;
    }
    (object ?? editKey())[key] = n;
    input.refresh(n);
    updateTime();
    redraw();
  };
  input.onchange = () => {
    editing = false;
  };
}
const percent = (n) => Math.round(n * 100) + '%',
  degrees = (n) => Math.round(n) + '°';
function inspector() {
  $('controls').replaceChildren();
  if (selection === -1) {
    const sky = section('Atmosphere');
    const presets = add(sky, 'div');
    presets.className = 'looks';
    Object.entries(looks).forEach(([name, look], i) => {
      const el = button(presets, name, () => {
        checkpoint();
        Object.assign(editKey(), look);
        updateTime();
        redraw();
      });
      landscapeIcon(el, i);
      el.dataset.look = name;
    });
    slider(sky, 'hour', 'Time of day', 0.01, (n) =>
      new Date(Math.round(n * 60) * 60000).toISOString().slice(11, 16),
    );
    slider(sky, 'azimuth', 'Sun azimuth', 1, degrees);
    slider(sky, 'cloudCover', 'Cloud cover', 0.01, percent);
    slider(sky, 'fogDensity', 'Fog density', 0.0001, (n) => percent(n / 0.012));
    slider(sky, 'wetness', 'Wetness', 0.01, percent);
    const lighting = section('Lighting');
    slider(lighting, 'exposure', 'Exposure', 0.01, (n) => n.toFixed(2) + '×');
    for (const [key, label] of [
      ['gi', 'Directional bounce'],
      ['shafts', 'Volumetric light'],
    ]) {
      const input = add(add(lighting, 'label', label), 'input');
      input.type = 'checkbox';
      input.checked = doc()[key];
      input.id = key;
      input.onchange = () => {
        checkpoint();
        doc()[key] = input.checked;
        redraw();
      };
    }
  } else if (selection === -2) {
    const lens = section('Lens');
    slider(lens, 'fov', 'Field of view', 1, degrees);
    slider(lens, 'aperture', 'Aperture', 0.1, (n) => 'ƒ / ' + n.toFixed(1));
    slider(lens, 'focus', 'Focus distance', 0.1, (n) => n.toFixed(1) + ' m');
    add(
      lens,
      'p',
      'Orbit or pan to set the camera at the playhead. Changes create keys automatically.',
    );
  } else {
    const o = doc().objects[selection];
    const block = section('Transform');
    const name = add(add(block, 'label', 'Name'), 'input');
    name.type = 'text';
    name.maxLength = 128;
    name.value = o.name;
    name.onchange = () => {
      checkpoint();
      o.name = name.value.trim() || o.name;
      select(selection);
    };
    const row = add(block, 'div');
    row.className = 'row';
    ['X', 'Y', 'Z'].forEach((axis, i) => {
      const input = add(add(row, 'label', axis), 'input');
      input.type = 'number';
      input.step = 0.1;
      input.value = o.translation[i].toFixed(2);
      input.onchange = () => {
        if (Math.abs(input.valueAsNumber) <= 10000) {
          checkpoint();
          o.translation[i] = input.valueAsNumber;
          updateTime();
          redraw();
        }
        input.value = o.translation[i].toFixed(2);
      };
    });
    slider(block, 'yaw', 'Yaw', 1, degrees, o, [-180, 180]);
    slider(
      block,
      'scale',
      'Scale',
      0.01,
      (n) => n.toFixed(2) + '×',
      o,
      [0.01, 20],
    );
    if (o.kind === 'model') {
      const model = stage?.assets.get(o.file)?.model;
      if (!model) add(block, 'p', 'Use Import GLB to relink ' + o.file);
      const clips = model?.motion?.clips;
      if (clips?.length) {
        const anim = section('Animation');
        for (const [key, label] of [
          ['clip', 'Clip'],
          ['second', 'Blend with'],
        ]) {
          const input = add(add(anim, 'label', label), 'select');
          input.id = key;
          input.add(new Option('Rest pose', -1));
          clips.forEach((c, i) => input.add(new Option(c.name, i)));
          input.value = o[key];
          input.onchange = () => {
            checkpoint();
            o[key] = Number(input.value);
            redraw();
          };
        }
        slider(anim, 'weight', 'Blend', 0.01, percent, o, [0, 1]);
        slider(
          anim,
          'speed',
          'Playback speed',
          0.05,
          (n) => n.toFixed(2) + '×',
          o,
          [0, 4],
        );
      }
    }
    button(
      block,
      'Delete object',
      () => {
        checkpoint();
        doc().objects.splice(selection, 1);
        select(-1);
      },
      'trash',
    );
  }
}

function drag(event, index = -1) {
  if (event.button !== 0 || document.body.classList.contains('preview')) return;
  play(false);
  let x = event.clientX,
    y = event.clientY,
    started = false;
  if (index >= 0) select(index);
  canvas.setPointerCapture(event.pointerId);
  canvas.onpointermove = (e) => {
    if (e.pointerId !== event.pointerId) return;
    const dx = (e.clientX - x) / canvas.clientHeight,
      dy = (e.clientY - y) / canvas.clientHeight;
    if (!dx && !dy) return;
    x = e.clientX;
    y = e.clientY;
    if (!started) {
      checkpoint();
      started = true;
    }
    if (index < 0) moveView(editKey(), dx * 2, dy * 2, pan || event.shiftKey);
    else {
      const camera = pose(),
        item = doc().objects[index];
      const [a, b, c] = camera.position.map((v, i) => v - camera.target[i]);
      const angle = Math.atan2(a, c);
      const d = Math.hypot(a, b, c);
      const depth = item.translation.reduce(
        (sum, n, i) =>
          sum +
          ((n - camera.position[i]) * (camera.target[i] - camera.position[i])) /
            d,
        0,
      );
      const scale = depth * 2 * Math.tan((camera.fov * Math.PI) / 360);
      // Map the horizontal gesture along camera right. Vertical movement
      // follows the ground heading, or world elevation with Shift.
      const dz = e.shiftKey ? 0 : dy * Math.sign(b || 1);
      item.translation[0] +=
        scale * (dx * Math.cos(angle) + dz * Math.sin(angle));
      item.translation[2] +=
        scale * (-dx * Math.sin(angle) + dz * Math.cos(angle));
      if (e.shiftKey) item.translation[1] -= dy * scale;
      inspector();
    }
    updateTime();
    redraw();
  };
  canvas.onlostpointercapture = () => {
    canvas.onpointermove = null;
  };
}
canvas.onpointerdown = (e) => drag(e);
let wheelEnd;
canvas.onwheel = (e) => {
  e.preventDefault();
  if (document.body.classList.contains('preview')) return;
  if (!wheelEnd) checkpoint();
  clearTimeout(wheelEnd);
  wheelEnd = setTimeout(() => (wheelEnd = null), 220);
  moveView(editKey(), 0, 0, false, Math.exp(e.deltaY * 0.001));
  updateTime();
  redraw();
};
function place(kind, name, extra = {}) {
  if (doc().objects.length >= 64) throw Error('Scene object limit reached');
  checkpoint();
  const { position, target } = pose();
  const translation = position.map((n, i) => n + 0.35 * (target[i] - n));
  translation[1] = 0;
  doc().objects.push({ kind, name, translation, yaw: 0, scale: 1, ...extra });
  select(doc().objects.length - 1);
  panel('right', true);
}
document.querySelectorAll('[data-kind]').forEach(
  (el) =>
    (el.onclick = () => {
      try {
        place(el.dataset.kind, el.textContent.trim());
      } catch (e) {
        notice(e.message);
      }
    }),
);
function panel(id, force) {
  if (force && !matchMedia('(max-width: 800px)').matches) return;
  $(id === 'left' ? 'right' : 'left').classList.remove('open');
  $(id).classList.toggle('open', force);
}
$('scenePanel').onclick = () => panel('left');
$('inspectorPanel').onclick = () => panel('right');
$('orbit').onclick = $('pan').onclick = (e) => {
  pan = e.currentTarget === $('pan');
  pressed($('pan'), pan);
  pressed($('orbit'), !pan);
};
$('reset').onclick = () => {
  checkpoint();
  const { position, target, fov } = worldProject().keys[0];
  Object.assign(editKey(), { position, target, fov });
  updateTime();
  redraw();
};
$('undo').onclick = () => restore(false);
$('redo').onclick = () => restore(true);
$('start').onclick = () => seek(0);
$('play').onclick = () => {
  play(!playing);
  updateTime();
};
$('preview').onclick = () => {
  document.body.classList.add('preview');
  time = 0;
  play(true);
};
$('exit').onclick = () => seek(time);
for (let i = 0; i <= duration; i++) add($('ticks'), 'span', i + 's');
$('scrub').oninput = (e) => seek(e.target.valueAsNumber);
$('key').onclick = () => {
  checkpoint();
  editKey();
  timeline();
};
$('remove').onclick = () => {
  checkpoint();
  doc().keys = doc().keys.filter((k) => k.time !== time);
  select(selection);
};
function download(name, file) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(file);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
let building = false;
function fileControls() {
  $('open').disabled = $('import').disabled = !stage || loading || building;
  $('build').disabled = !stage || loading || building;
}
$('build').onclick = async () => {
  try {
    building = true;
    fileControls();
    notice('Preparing standalone player…');
    const zip = await buildWorld(doc(), stage.assets);
    download('glass-tarn.zip', zip);
    notice(
      'Build ready. Extract the ZIP and serve index.html on localhost or HTTPS.',
    );
  } catch (e) {
    notice(e.message);
  } finally {
    building = false;
    fileControls();
  }
};
$('save').onclick = () => {
  try {
    const data = JSON.stringify(validateProject(doc()), null, 2);
    download(
      'glass-tarn.wilder.json',
      new Blob([data], { type: 'application/json' }),
    );
    if (doc().objects.some((o) => o.file))
      notice(
        'Keep the GLB files with your project. Select them together when opening.',
      );
  } catch (e) {
    notice(e.message);
  }
};
let loading = false;
async function openFiles(input) {
  const files = [...input.files];
  input.value = '';
  if (!files.length || loading || !stage) return;
  loading = true;
  fileControls();
  const current = stage,
    original = JSON.stringify(doc());
  let pending = new Map();
  try {
    if (input === $('project')) {
      const [json, ...extra] = files.filter((f) => /\.json$/i.test(f.name));
      const byName = new Map(files.map((f) => [f.name, f]));
      if (extra.length || byName.size !== files.length)
        throw Error('Select one project and uniquely named models');
      if (!json || json.size > 1024 ** 2)
        throw Error('Choose a Wilder JSON project and optional model files');
      const next = new ProjectHistory(JSON.parse(await json.text()));
      pending = await prepareWorld(
        current,
        next.project,
        (name) => byName.get(name),
        true,
      );
      if (stage !== current || JSON.stringify(doc()) !== original)
        throw Error('Scene changed during loading. Reopen the project.');
      play(false);
      stage.clear();
      history = next;
      time = 0;
      for (const [name, asset] of pending) stage.attach(name, asset);
      pending.clear();
      select(-1);
      const missing = doc().objects.filter(
        (o) => o.file && !stage.assets.has(o.file),
      );
      if (missing.length)
        notice('Import to relink: ' + missing.map((o) => o.file).join(', '));
    } else {
      const file = files[0];
      const index = doc().objects.findIndex((o) => o.file === file.name);
      if (stage.assets.has(file.name) && index >= 0) {
        select(index);
        return;
      }
      if (index < 0 && doc().objects.length >= 64)
        throw Error('Scene object limit reached');
      if (!stage.assets.has(file.name)) {
        if (stage.assets.size >= 16)
          throw Error('Save and reopen to clear unused model files');
        const asset = await current.load(
          file,
          current.assets,
          doc().objects[index],
        );
        if (stage !== current || JSON.stringify(doc()) !== original) {
          asset.free();
          throw Error('Scene changed during loading. Import again.');
        }
        current.attach(file.name, asset);
      }
      if (index >= 0) select(index);
      else
        place('model', file.name.slice(0, 128), {
          file: file.name,
          clip: stage.assets.get(file.name).model.motion?.clips.length ? 0 : -1,
          second: -1,
          weight: 0,
          speed: 1,
        });
    }
  } catch (e) {
    for (const asset of pending.values()) asset.free();
    notice(e.message);
  } finally {
    loading = false;
    fileControls();
  }
}
for (const [id, input] of [
  ['open', 'project'],
  ['import', 'model'],
]) {
  $(id).onclick = () => $(input).click();
  $(input).onchange = () => openFiles($(input));
  $(id).disabled = true;
}
document.onkeydown = (e) => {
  if (e.key === 'Escape') {
    seek(time);
    panel('right', false);
    return;
  }
  if (e.target.matches('input,select')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    $('play').click();
  }
  if (e.ctrlKey || e.metaKey) {
    if (e.code === 'KeyZ') {
      e.preventDefault();
      restore(e.shiftKey);
    }
    if (e.code === 'KeyS') {
      e.preventDefault();
      $('save').click();
    }
  }
};
select(-1);
fileControls();
const close = graphicsSession(canvas, {
  gpu: new URLSearchParams(location.search).get('backend') === 'webgpu',
  error(e) {
    fail(e);
    if (!stage) $('backend').textContent = 'Renderer unavailable';
  },
  redraw,
  pause() {
    play(false);
    stage = null;
    delete document.body.dataset.ready;
    fileControls();
    $('backend').textContent = 'Restoring graphics…';
  },
  ready(next, recovered) {
    stage = next;
    $('backend').textContent =
      (next.renderer.name === 'webgpu' ? 'WebGPU' : 'WebGL2') +
      (next.renderer.renderStats.software ? ' · Software' : '');
    fileControls();
    resizing = true;
    select(selection);
    if (recovered) notice('Graphics restored. Playback paused.');
  },
});
const observer = new ResizeObserver(() => {
  resizing = true;
  updateTime();
  redraw();
});
observer.observe(canvas);
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) {
    observer.disconnect();
    close();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) play(false);
});
