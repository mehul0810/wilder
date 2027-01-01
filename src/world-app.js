import { GameEngine, Scene, Canvas2DRenderer } from './engine.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { AdaptiveDetailController } from './adaptive-detail.js';
import { DEFAULT_WORLD_CONFIG, sampleBiome, sampleHeight } from './noise.js';
import { WorldStreamer } from './world.js';
import { createPropArchetypes } from './props.js';
import { TIME_PRESETS } from './sky.js';
import { WorldCameraController } from './world-controller.js';
import { planeMesh } from './mesh.js';

const canvas = document.querySelector('#world');
const hudStats = document.querySelector('#telemetry');
const hudBadge = document.querySelector('#badge');
const modeSelect = document.querySelector('#quality-mode');
const camSelect = document.querySelector('#camera-mode');
const timeSlider = document.querySelector('#time-slider');
const timeLabel = document.querySelector('#time-label');
const timeToggle = document.querySelector('#time-play');
const cloudSlider = document.querySelector('#cloud-slider');
const fogSlider = document.querySelector('#fog-slider');
const windSlider = document.querySelector('#wind-slider');
const exposureSlider = document.querySelector('#exposure-slider');
const waterSlider = document.querySelector('#water-slider');
const seedBtn = document.querySelector('#new-seed');
const panelToggle = document.querySelector('#panel-toggle');
const panel = document.querySelector('#hud-panel');
const seedReadout = document.querySelector('#seed-label');

const worldConfig = { ...DEFAULT_WORLD_CONFIG };
const detailController = new AdaptiveDetailController('adaptive', { targetFps: 60 });
const atmosphere = {
  hour: 16.95, // Golden late-afternoon light right on launch for strong shadows & atmospheric warmth
  azimuth: 232,
  cloudCover: 0.44,
  fogDensity: 0.0021,
  windSpeed: 1.0,
  waterLevel: worldConfig.waterLevel,
  exposure: 1.02,
  time: 0,
};
let playTimeCycle = false;

const scene = new Scene();
const camera = new WorldCameraController(canvas, worldConfig, {
  mode: 'cinematic',
  onModeChange: (m) => {
    camSelect.value = m;
  },
});

const renderer = new WebGL2Renderer({
  camera,
  quality: 'ultra',
  shadows: true,
  detailController,
  atmosphere,
  fogEnabled: true,
  bloom: true,
  far: 1200,
});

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
const chunkEntityIds = new Map();
const waterPlane = planeMesh();
const waterEntityId = scene.add({
  mesh: waterPlane,
  material: waterMaterial,
  position: [0, worldConfig.waterLevel, 0],
  scale: [1200, 1, 1200],
  castShadow: false,
});

function releaseChunkEntities(chunk) {
  const ids = chunkEntityIds.get(chunk.key);
  if (ids) {
    for (const id of ids) scene.remove(id);
    chunkEntityIds.delete(chunk.key);
  }
  renderer.releaseMesh(chunk.mesh);
  if (chunk.props) {
    for (const arr of Object.values(chunk.props)) renderer.releaseInstances(arr);
  }
}

const streamer = new WorldStreamer({
  chunkSize: 64,
  config: worldConfig,
  maxBuildsPerFrame: 4,
  onEvictChunk: releaseChunkEntities,
});

function syncChunkEntities() {
  for (const chunk of streamer.chunks.values()) {
    const existing = chunkEntityIds.get(chunk.key);
    const sig = `${chunk.lod}:${chunk.densityKey}`;
    if (existing && existing.sig === sig) continue;
    if (existing) {
      for (const id of existing) scene.remove(id);
    }
    const ids = [];
    ids.sig = sig;
    ids.push(
      scene.add({
        mesh: chunk.mesh,
        material: terrainMaterial,
        position: [0, 0, 0],
        scale: [1, 1, 1],
      }),
    );
    if (chunk.props) {
      const center = [
        (chunk.cx + 0.5) * streamer.chunkSize,
        (chunk.cz + 0.5) * streamer.chunkSize,
      ];
      for (const [kind, instances] of Object.entries(chunk.props)) {
        if (!instances || instances.length < 8) continue;
        const arch = archetypes[kind];
        ids.push(
          scene.add({
            mesh: arch.mesh,
            material: arch.material,
            instances,
            chunkCenter: center,
            castShadow: arch.castShadow,
          }),
        );
      }
    }
    chunkEntityIds.set(chunk.key, ids);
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
  ctx.fillText('WebGL2 is unavailable on this browser.', 40, 96);
  ctx.font = '15px system-ui';
  ctx.fillText('Open-world 3D rendering requires WebGL2; Canvas 2D fallback is active.', 40, 130);
}

// Initial warm-start world population right around the launch camera vista.
streamer.update(camera.position[0], camera.position[2], {
  ...detailController.settings(),
  immediate: true,
});
syncChunkEntities();

let hudTimer = 0;
scene.addSystem({
  update(_scene, dt) {
    atmosphere.time += dt;
    if (playTimeCycle) {
      atmosphere.hour = (atmosphere.hour + dt * 0.45) % 24;
      timeSlider.value = atmosphere.hour.toFixed(2);
      timeLabel.textContent = formatHour(atmosphere.hour);
    }
    camera.update(dt);

    // Keep water plane centered on camera X/Z so horizon stays seamless.
    const waterEntity = scene.entities.get(waterEntityId);
    if (waterEntity) {
      waterEntity.position[0] = camera.position[0];
      waterEntity.position[1] = worldConfig.waterLevel;
      waterEntity.position[2] = camera.position[2];
    }

    const d = detailController.settings();
    streamer.update(camera.position[0], camera.position[2], d);
    syncChunkEntities();

    hudTimer += dt;
    if (hudTimer >= 0.25) {
      hudTimer = 0;
      const m = engine.loop?.metrics() ?? { fps: 0, p95: 0 };
      const ws = streamer.stats();
      const rs = renderer.renderStats;
      const px = camera.position[0];
      const pz = camera.position[2];
      const groundH = sampleHeight(px, pz, worldConfig);
      const biome = sampleBiome(px, pz, worldConfig, groundH);
      const adapterLabel = rs.software ? 'software renderer' : 'hardware GPU';
      hudBadge.textContent = `${m.fps} FPS · ${d.mode.toUpperCase()} · ${Math.round(d.resolutionScale * 100)}% · ${ws.chunksLoaded} chunks · ${biome}`;
      hudStats.textContent = [
        `Renderer: ${selected} (${rs.hdr ? 'HDR RGBA16F' : 'RGBA8'} · ${adapterLabel})`,
        `Adapter: ${rs.gpu.slice(0, 62)}`,
        `Frame: ${m.fps} FPS · p95 ${m.p95.toFixed(2)} ms · ${canvas.width}×${canvas.height} (cap ${d.maxOutput})`,
        `Adaptive: detail ${Math.round(d.detailFactor * 100)}% · res ${Math.round(d.resolutionScale * 100)}% (${d.lastAction}, #${d.adjustments})`,
        `World: ${ws.chunksLoaded} chunks · LOD [${ws.lodCounts.join('/')}] · evicted ${ws.evicted}`,
        `Budgets: view ${d.viewRadius} ch · LOD ×${d.lodScale} · props ${Math.round(d.propDensity * 100)}% @ ${d.propDistance}m`,
        `Shadows: 2-cascade CSM ${rs.shadowSize}px @ ${d.shadowDistance}m · bloom ${d.bloomEnabled ? 'on' : 'off'}`,
        `Draw: ${rs.drawCalls} calls · ${rs.triangles.toLocaleString()} tris · ${rs.instances.toLocaleString()} inst · ${rs.culled} culled`,
        `Memory (CPU est.): ${ws.estimatedMB} MB · build ${ws.lastBuildMs} ms`,
        `Camera: (${px.toFixed(1)}, ${camera.position[1].toFixed(1)}, ${pz.toFixed(1)}) · ${biome}`,
        `Timing note: JS callback time only; not GPU hardware benchmark.`,
      ].join('\n');
    }
  },
  dispose() {
    camera.dispose();
    streamer.clear();
  },
});

const engine = new GameEngine({
  scene,
  renderers: [renderer, new Canvas2DRenderer(fallback, { quality: 'ultra' })],
});
const selected = await engine.initialize(canvas);
engine.start();

// Wire UI controls
seedReadout.textContent = `Seed #${worldConfig.seed}`;
timeSlider.value = atmosphere.hour.toFixed(2);
timeLabel.textContent = formatHour(atmosphere.hour);

modeSelect.addEventListener('change', () => {
  detailController.setMode(modeSelect.value);
  renderer.resize();
});
camSelect.addEventListener('change', () => camera.setMode(camSelect.value));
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
cloudSlider.addEventListener('input', () => { atmosphere.cloudCover = parseFloat(cloudSlider.value); });
fogSlider.addEventListener('input', () => { atmosphere.fogDensity = parseFloat(fogSlider.value); });
windSlider.addEventListener('input', () => { atmosphere.windSpeed = parseFloat(windSlider.value); });
exposureSlider.addEventListener('input', () => { atmosphere.exposure = parseFloat(exposureSlider.value); });
waterSlider.addEventListener('input', () => {
  worldConfig.waterLevel = parseFloat(waterSlider.value);
  atmosphere.waterLevel = worldConfig.waterLevel;
  streamer.setConfig(worldConfig);
  streamer.update(camera.position[0], camera.position[2], { ...detailController.settings(), immediate: true });
  syncChunkEntities();
});
seedBtn.addEventListener('click', () => {
  worldConfig.seed = Math.floor(1000 + Math.random() * 89999);
  seedReadout.textContent = `Seed #${worldConfig.seed}`;
  streamer.setConfig(worldConfig);
  camera.setWorldConfig(worldConfig);
  streamer.update(camera.position[0], camera.position[2], { ...detailController.settings(), immediate: true });
  syncChunkEntities();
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
