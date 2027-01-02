import { GameEngine, Scene, Canvas2DRenderer } from './engine.js';
import { WebGPURenderer } from './webgpu-renderer.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { AdaptiveDetailController } from './adaptive-detail.js';
import { DEFAULT_WORLD_CONFIG, sampleBiome, sampleHeight } from './noise.js';
import { buildHeightmapRGBA, WorldStreamer } from './world.js';
import { createPropArchetypes } from './props.js';
import { TIME_PRESETS } from './sky.js';
import { WeatherSystem } from './weather.js';
import { TerrainPhysics } from './physics.js';
import { AmbientAudio } from './audio.js';
import { importModel } from './model-import.js';
import { deserializeWorldState, encodeWorldParams, parseWorldParams, serializeWorldState } from './scene-format.js';
import { WorldCameraController } from './world-controller.js';
import { planeMesh } from './mesh.js';

const canvas = document.querySelector('#world');
const hudStats = document.querySelector('#telemetry');
const hudBadge = document.querySelector('#badge');
const modeSelect = document.querySelector('#quality-mode');
const camSelect = document.querySelector('#camera-mode');
const weatherSelect = document.querySelector('#weather-mode');
const timeSlider = document.querySelector('#time-slider');
const timeLabel = document.querySelector('#time-label');
const timeToggle = document.querySelector('#time-play');
const cloudSlider = document.querySelector('#cloud-slider');
const fogSlider = document.querySelector('#fog-slider');
const windSlider = document.querySelector('#wind-slider');
const exposureSlider = document.querySelector('#exposure-slider');
const waterSlider = document.querySelector('#water-slider');
const fxaaToggle = document.querySelector('#fxaa-toggle');
const bloomToggle = document.querySelector('#bloom-toggle');
const audioBtn = document.querySelector('#audio-toggle');
const seedBtn = document.querySelector('#new-seed');
const placeGltfInput = document.querySelector('#place-gltf');
const shareBtn = document.querySelector('#copy-vista');
const saveBtn = document.querySelector('#save-scene');
const loadInput = document.querySelector('#load-scene');
const panelToggle = document.querySelector('#panel-toggle');
const panel = document.querySelector('#hud-panel');
const seedReadout = document.querySelector('#seed-label');

// Hydrate initial settings from URL query params (?seed=...&hour=...&mode=...&weather=...&cam=...&water=...)
const urlParams = parseWorldParams(globalThis.location?.search ?? '');
const worldConfig = {
  ...DEFAULT_WORLD_CONFIG,
  seed: urlParams.seed ?? DEFAULT_WORLD_CONFIG.seed,
  waterLevel: urlParams.waterLevel ?? DEFAULT_WORLD_CONFIG.waterLevel,
};
const detailController = new AdaptiveDetailController(urlParams.mode ?? 'adaptive', { targetFps: 60 });
const weather = new WeatherSystem(urlParams.weather ?? 'clear');
const physics = new TerrainPhysics(worldConfig);
const audio = new AmbientAudio();
const atmosphere = {
  hour: urlParams.hour ?? 16.95,
  azimuth: 232,
  cloudCover: weather.current.cloudCover,
  fogDensity: weather.current.fogDensity,
  windSpeed: weather.current.windSpeed,
  wetness: weather.current.wetness,
  sunDim: weather.current.sunDim,
  precipitation: weather.current.precipitation,
  precipKind: weather.current.precipKind,
  waterLevel: worldConfig.waterLevel,
  exposure: 1.02,
  time: 0,
};
let playTimeCycle = false;
let manualWeatherOverride = false;
const placedMeta = [];
const placedReleases = [];
const placedIds = [];

const scene = new Scene();
const camera = new WorldCameraController(canvas, worldConfig, {
  mode: urlParams.cam ?? 'cinematic',
  physics,
  onModeChange: (m) => { camSelect.value = m; },
});

const glRenderer = new WebGL2Renderer({
  camera,
  quality: 'ultra',
  shadows: true,
  detailController,
  atmosphere,
  fogEnabled: true,
  bloom: true,
  fxaa: true,
  far: 1200,
});
const gpuRenderer = new WebGPURenderer({ camera, quality: 'ultra', atmosphere, detailController });

const terrainMaterial = {
  name: 'WorldTerrain',
  terrain: true,
  baseColorFactor: [1, 1, 1, 1],
  metallicFactor: 0,
  roughnessFactor: 0.88,
};
const waterMaterial = {
  name: 'WorldWater',
  water: true,
  baseColorFactor: [0.08, 0.22, 0.28, 1],
  metallicFactor: 0,
  roughnessFactor: 0.06,
};

const archetypes = createPropArchetypes();
const propKeys = Object.keys(archetypes);
const chunkEntityIds = new Map();
const batchedPropIds = new Map(); // kind -> entityId
const batchedPropArrays = new Map(); // kind -> Float32Array
let lastChunkSignature = '';

const waterPlane = planeMesh();
const waterEntityId = scene.add({
  mesh: waterPlane,
  material: waterMaterial,
  position: [0, worldConfig.waterLevel, 0],
  scale: [1200, 1, 1200],
  castShadow: false,
});

function releaseChunkEntities(chunk) {
  const id = chunkEntityIds.get(chunk.key);
  if (id !== undefined) {
    scene.remove(id);
    chunkEntityIds.delete(chunk.key);
  }
  physics.removeChunkColliders(chunk.key);
  glRenderer.releaseMesh(chunk.mesh);
  gpuRenderer.releaseMesh(chunk.mesh);
}

const streamer = new WorldStreamer({
  chunkSize: 64,
  config: worldConfig,
  maxBuildsPerFrame: 4,
  useWorker: true,
  onEvictChunk: releaseChunkEntities,
});

let lastHmCenter = [Infinity, Infinity];
function refreshHeightmap(force = false) {
  if (!glRenderer.gl) return;
  const px = camera.position[0];
  const pz = camera.position[2];
  if (!force && Math.hypot(px - lastHmCenter[0], pz - lastHmCenter[1]) < 48) return;
  lastHmCenter = [px, pz];
  const hm = buildHeightmapRGBA(px, pz, 640, 192, worldConfig);
  glRenderer.setHeightmap(hm);
}

function rebuildPropBatches() {
  for (const kind of propKeys) {
    let total = 0;
    for (const chunk of streamer.chunks.values()) {
      const arr = chunk.props?.[kind];
      if (arr && arr.length >= 8) total += arr.length;
    }
    const prevArr = batchedPropArrays.get(kind);
    const prevId = batchedPropIds.get(kind);
    if (prevId !== undefined) scene.remove(prevId);
    if (prevArr) glRenderer.releaseInstances(prevArr);
    batchedPropArrays.delete(kind);
    batchedPropIds.delete(kind);

    if (total < 8) continue;
    const merged = new Float32Array(total);
    let offset = 0;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const chunk of streamer.chunks.values()) {
      const arr = chunk.props?.[kind];
      if (!arr || arr.length < 8) continue;
      merged.set(arr, offset);
      offset += arr.length;
      if (chunk.bounds) {
        for (let a = 0; a < 3; a++) {
          if (chunk.bounds.min[a] < min[a]) min[a] = chunk.bounds.min[a];
          if (chunk.bounds.max[a] > max[a]) max[a] = chunk.bounds.max[a];
        }
      }
    }
    max[1] += 18;
    const arch = archetypes[kind];
    const id = scene.add({
      mesh: arch.mesh,
      material: arch.material,
      instances: merged,
      bounds: Number.isFinite(min[0]) ? { min, max } : null,
      castShadow: arch.castShadow,
    });
    batchedPropArrays.set(kind, merged);
    batchedPropIds.set(kind, id);
  }
}

function syncChunkEntities() {
  let changed = false;
  let sig = '';
  for (const chunk of streamer.chunks.values()) {
    if (chunk.prefetched) continue;
    const v = `${chunk.key}:${chunk.version}`;
    sig += v + ';';
    const existingId = chunkEntityIds.get(chunk.key);
    const existing = existingId !== undefined ? scene.entities.get(existingId) : null;
    if (existing && existing.chunkVersion === chunk.version) continue;
    if (existingId !== undefined) scene.remove(existingId);
    const id = scene.add({
      mesh: chunk.mesh,
      material: terrainMaterial,
      bounds: chunk.bounds,
      staticBounds: true,
      chunkVersion: chunk.version,
      position: [0, 0, 0],
      scale: [1, 1, 1],
    });
    chunkEntityIds.set(chunk.key, id);
    physics.setChunkColliders(chunk.key, chunk.props);
    changed = true;
  }
  if (changed || sig !== lastChunkSignature) {
    lastChunkSignature = sig;
    rebuildPropBatches();
  }
}

function formatHour(h) {
  const hh = Math.floor(((h % 24) + 24) % 24);
  const mm = Math.floor((((h % 1) + 1) % 1) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function fallback(ctx) {
  ctx.fillStyle = '#0c151c';
  ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = '#e5edf0';
  ctx.font = '24px system-ui';
  ctx.fillText('WebGL2 and WebGPU are unavailable on this browser.', 40, 96);
  ctx.font = '15px system-ui';
  ctx.fillText('Canvas 2D fallback is active.', 40, 130);
}

// Limit the synchronous landing area. Subsequent ticks expand it asynchronously.
function warmStart(){
  streamer.update(camera.position[0],camera.position[2],{...detailController.settings(),viewRadius:1,immediate:true});
  syncChunkEntities();
}

let hudTimer = 0;
scene.addSystem({
  update(_scene, dt) {
    atmosphere.time += dt;
    if (playTimeCycle) {
      atmosphere.hour = (atmosphere.hour + dt * 0.45) % 24;
      timeSlider.value = atmosphere.hour.toFixed(2);
      timeLabel.textContent = formatHour(atmosphere.hour);
    }

    const wState = weather.update(dt);
    if (!manualWeatherOverride) {
      atmosphere.cloudCover = wState.cloudCover;
      atmosphere.fogDensity = wState.fogDensity;
      atmosphere.windSpeed = wState.windSpeed;
      cloudSlider.value = wState.cloudCover.toFixed(2);
      fogSlider.value = wState.fogDensity.toFixed(4);
      windSlider.value = wState.windSpeed.toFixed(2);
    }
    atmosphere.wetness = wState.wetness;
    atmosphere.sunDim = wState.sunDim;
    atmosphere.precipitation = wState.precipitation;
    atmosphere.precipKind = wState.precipKind;

    const [oldX, , oldZ] = camera.position;
    camera.update(dt);

    const waterEntity = scene.entities.get(waterEntityId);
    if (waterEntity) {
      waterEntity.position[0] = camera.position[0];
      waterEntity.position[1] = worldConfig.waterLevel;
      waterEntity.position[2] = camera.position[2];
    }

    refreshHeightmap(false);
    const d = detailController.settings();
    const dx = camera.position[0] - oldX, dz = camera.position[2] - oldZ;
    const velocity = dt > 0 && Math.hypot(dx,dz) < streamer.chunkSize
      ? [dx / dt, dz / dt] : [0, 0];
    streamer.update(camera.position[0], camera.position[2], { ...d, velocity });
    syncChunkEntities();

    const px = camera.position[0];
    const pz = camera.position[2];
    const groundH = sampleHeight(px, pz, worldConfig);
    const biome = sampleBiome(px, pz, worldConfig, groundH);
    audio.update({
      dt,
      altitude: camera.position[1] - worldConfig.waterLevel,
      windSpeed: atmosphere.windSpeed,
      waterDist: Math.max(0, groundH - worldConfig.waterLevel),
      rainAmount: atmosphere.precipKind === 'rain' ? atmosphere.precipitation : 0,
      moving: camera.moving && camera.mode === 'walk',
      biome,
    });

    hudTimer += dt;
    if (hudTimer >= 0.25) {
      hudTimer = 0;
      const m = engine.loop?.metrics() ?? { fps: 0, p95: 0, frameP95: 0 };
      const ws = streamer.stats();
      const rs = selected === 'webgpu' ? gpuRenderer.renderStats : glRenderer.renderStats;
      const adapterLabel = rs.software ? "software renderer" : "GPU type unverified";
      const gpuLine = rs.gpuMs !== null && rs.gpuMs !== undefined ? ` · GPU ${rs.gpuMs.toFixed(2)} ms` : '';
      hudBadge.textContent = `${m.fps} FPS · ${d.mode.toUpperCase()} · ${rs.drawCalls} calls · ${weather.presetName} · ${biome}`;
      hudStats.textContent = [
        `Renderer: ${selected} (${rs.hdr ? 'HDR RGBA16F' : 'RGBA8'} · ${adapterLabel})`,
        `Adapter: ${String(rs.gpu).slice(0, 62)}`,
        `Frame: ${m.fps} FPS · interval p95 ${m.frameP95.toFixed(2)} ms · CPU render p95 ${m.p95.toFixed(2)} ms${gpuLine} · ${canvas.width}×${canvas.height}`,
        `Adaptive: detail ${Math.round(d.detailFactor * 100)}% · res ${Math.round(d.resolutionScale * 100)}% (${d.lastAction}, #${d.adjustments})`,
        `World: ${ws.chunksLoaded} ch · LOD [${ws.lodCounts.join('/')}] · ${ws.workerActive ? `worker(${ws.pendingJobs}) · ${ws.prefetched} ahead` : 'sync'} · ev ${ws.evicted}`,
        `Budgets: view ${d.viewRadius} ch · LOD ×${d.lodScale} · props ${Math.round(d.propDensity * 100)}% @ ${d.propDistance}m`,
        selected === "webgpu" ? `Post: CSM ${rs.shadowSize}px · bloom ${rs.bloom ? 'on':'off'} · SSR ${rs.reflections?'on':'off'} · HDR` : `Post: CSM ${rs.shadowSize}px · bloom ${d.bloomEnabled && glRenderer.bloomEnabled ? 'on' : 'off'} · FXAA ${glRenderer.fxaaEnabled ? 'on' : 'off'}`,
        selected === "webgpu" ? `Draw: ${rs.drawCalls} calls · ${rs.triangles} non-instanced tris · ${rs.instances} prop candidates` : `Draw: ${rs.drawCalls} calls · ${rs.triangles.toLocaleString()} tris · ${rs.instances.toLocaleString()} inst · ${rs.culled} culled`,
        `Weather: ${weather.presetName} (wet ${Math.round(wState.wetness * 100)}%) · Terrain: ${ws.estimatedMB}/${ws.budgetMB} MiB`,
        `Camera: (${px.toFixed(1)}, ${camera.position[1].toFixed(1)}, ${pz.toFixed(1)}) · ${biome}`,
        `FPS tracks browser callbacks. GPU time appears when available.`,
      ].join('\n');
    }
  },
  dispose() {
    camera.dispose();
    audio.dispose();
    streamer.dispose();
    for (const rel of placedReleases) rel();
  },
});

const engine = new GameEngine({
  scene,
  renderers: [gpuRenderer, glRenderer, new Canvas2DRenderer(fallback, { quality: 'ultra' })],
});
const selected = await engine.initialize(canvas);
const budget=detailController.configureDevice({
  hardwareConcurrency:navigator.hardwareConcurrency,
  deviceMemory:navigator.deviceMemory,
  software:engine.renderer.renderStats?.software,
});
streamer.maxResidentBytes=budget.terrainMiB*1048576;
streamer.maxBuildsPerFrame=budget.builds;
engine.renderer.resize();
warmStart();
if (selected === 'webgl2') refreshHeightmap(true);
fxaaToggle.disabled=selected!=='webgl2';
engine.start();

// Reflect initial URL-hydrated controls
modeSelect.value = detailController.mode;
camSelect.value = camera.mode;
weatherSelect.value = weather.presetName;
seedReadout.textContent = `Seed #${worldConfig.seed}`;
timeSlider.value = atmosphere.hour.toFixed(2);
timeLabel.textContent = formatHour(atmosphere.hour);
waterSlider.value = String(worldConfig.waterLevel);
if (globalThis.innerWidth < 760) {
  panel.classList.add('collapsed');
  panelToggle.textContent = 'Controls';
}

function regenerateWorld(newSeed) {
  worldConfig.seed = newSeed;
  seedReadout.textContent = `Seed #${worldConfig.seed}`;
  streamer.setConfig(worldConfig);
  camera.setWorldConfig(worldConfig);
  lastChunkSignature = '';
  warmStart();
  refreshHeightmap(true);
}

modeSelect.addEventListener('change', () => {
  detailController.setMode(modeSelect.value);
  if (selected === "webgpu") gpuRenderer.resize();
  else if (selected === "webgl2") glRenderer.resize();
});
camSelect.addEventListener('change', () => camera.setMode(camSelect.value));
weatherSelect.addEventListener('change', () => {
  manualWeatherOverride = false;
  weather.setPreset(weatherSelect.value);
});
timeSlider.addEventListener('input', () => {
  atmosphere.hour = parseFloat(timeSlider.value);
  timeLabel.textContent = formatHour(atmosphere.hour);
});
timeToggle.addEventListener('click', () => {
  playTimeCycle = !playTimeCycle;
  timeToggle.textContent = playTimeCycle ? 'Pause Sun' : 'Cycle Sun';
});
for (const btn of document.querySelectorAll('[data-preset]')) {
  btn.addEventListener('click', () => {
    const h = TIME_PRESETS[btn.dataset.preset];
    if (h === undefined) return;
    atmosphere.hour = h;
    timeSlider.value = h.toFixed(2);
    timeLabel.textContent = formatHour(h);
  });
}
cloudSlider.addEventListener('input', () => { manualWeatherOverride = true; atmosphere.cloudCover = parseFloat(cloudSlider.value); });
fogSlider.addEventListener('input', () => { manualWeatherOverride = true; atmosphere.fogDensity = parseFloat(fogSlider.value); });
windSlider.addEventListener('input', () => { manualWeatherOverride = true; atmosphere.windSpeed = parseFloat(windSlider.value); });
exposureSlider.addEventListener('input', () => { atmosphere.exposure = parseFloat(exposureSlider.value); });
fxaaToggle.addEventListener('change', () => { glRenderer.fxaaEnabled = fxaaToggle.checked; });
bloomToggle.addEventListener('change', () => { gpuRenderer.bloomEnabled = glRenderer.bloomEnabled = bloomToggle.checked; });
audioBtn.addEventListener('click', async () => {
  const on = await audio.toggle();
  audioBtn.textContent = on ? 'Audio On' : 'Audio Off';
});
waterSlider.addEventListener('input', () => {
  worldConfig.waterLevel = parseFloat(waterSlider.value);
  atmosphere.waterLevel = worldConfig.waterLevel;
  streamer.setConfig(worldConfig);
  physics.setWorldConfig(worldConfig);
  lastChunkSignature = '';
  warmStart();
  refreshHeightmap(true);
});
seedBtn.addEventListener('click', () => regenerateWorld(Math.floor(1000 + Math.random() * 89999)));

placeGltfInput.addEventListener('change', async () => {
  const file = placeGltfInput.files?.[0];
  if (!file || selected === 'canvas2d') return;
  try {
    placeGltfInput.disabled = true;
    const model = await importModel(file);
    const release = await engine.renderer.prepareModel(model);
    placedReleases.push(release);
    const dir = camera.forwardVector();
    const hit = physics.raycastTerrain(camera.position, dir, { maxDistance: 120 });
    const placePos = hit ? hit.point : [
      camera.position[0] + dir[0] * 14,
      sampleHeight(camera.position[0] + dir[0] * 14, camera.position[2] + dir[2] * 14, worldConfig),
      camera.position[2] + dir[2] * 14,
    ];
    for (const ent of model.entities) {
      const m = new Float32Array(ent.modelMatrix ?? [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
      m[12] += placePos[0];
      m[13] += placePos[1];
      m[14] += placePos[2];
      placedIds.push(scene.add({ ...ent, modelMatrix: m }));
    }
    placedMeta.push({ name: file.name, position: placePos, scale: 1 });
  } catch (err) {
    hudBadge.textContent = `glTF error: ${err.message}`;
  } finally {
    placeGltfInput.value = '';
    placeGltfInput.disabled = false;
  }
});

shareBtn.addEventListener('click', async () => {
  const query = encodeWorldParams({
    seed: worldConfig.seed,
    hour: atmosphere.hour,
    mode: detailController.mode,
    weather: weather.presetName,
    cam: camera.mode,
    waterLevel: worldConfig.waterLevel,
  });
  const url = `${location.origin}${location.pathname}${query}`;
  history.replaceState(null, '', query || location.pathname);
  try { await navigator.clipboard?.writeText(url); } catch {}
  shareBtn.textContent = 'Copied!';
  setTimeout(() => { shareBtn.textContent = 'Copy Vista'; }, 1200);
});

saveBtn.addEventListener('click', () => {
  const json = JSON.stringify(
    serializeWorldState({
      worldConfig,
      atmosphere,
      weather: weather.presetName,
      qualityMode: detailController.mode,
      camera,
      fxaa: glRenderer.fxaaEnabled,
      bloom: glRenderer.bloomEnabled,
      placed: placedMeta,
    }),
    null,
    2,
  );
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `wilder-world-${worldConfig.seed}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

loadInput.addEventListener('change', async () => {
  const file = loadInput.files?.[0];
  if (!file) return;
  try {
    const state = deserializeWorldState(await file.text());
    worldConfig.waterLevel = state.world.waterLevel;
    atmosphere.waterLevel = state.world.waterLevel;
    waterSlider.value = String(state.world.waterLevel);
    Object.assign(atmosphere, state.atmosphere);
    timeSlider.value = atmosphere.hour.toFixed(2);
    timeLabel.textContent = formatHour(atmosphere.hour);
    manualWeatherOverride = false;
    weather.setPreset(state.weather, { instant: true });
    weatherSelect.value = state.weather;
    detailController.setMode(state.qualityMode);
    modeSelect.value = state.qualityMode;
    glRenderer.fxaaEnabled = state.post.fxaa;
    fxaaToggle.checked = state.post.fxaa;
    gpuRenderer.bloomEnabled = glRenderer.bloomEnabled = state.post.bloom;
    bloomToggle.checked = state.post.bloom;
    engine.renderer.resize();
    camera.applyState(state.camera);
    regenerateWorld(state.world.seed);
    camSelect.value = camera.mode;
  } catch (err) {
    hudBadge.textContent = `Load error: ${err.message}`;
  } finally {
    loadInput.value = '';
  }
});

panelToggle.addEventListener('click', () => {
  const collapsed = panel.classList.toggle('collapsed');
  panelToggle.textContent = collapsed ? 'Controls' : 'Hide';
});
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'g') camera.setMode(camera.mode === 'walk' ? 'fly' : 'walk');
  if (k === 't') camera.setMode(camera.mode === 'cinematic' ? 'fly' : 'cinematic');
});
