import {poseModel} from './gltf-motion.js'
import { createPropArchetypes } from './props.js';
import { decodeRadiance } from './radiance.js';
import { GameEngine, Scene, Canvas2DRenderer } from './engine.js';
import { WebGL2Renderer } from './webgl2-renderer.js';
import { sphereMesh, planeMesh } from './mesh.js';
import { createPbrMaterial } from './material.js';
import { CinematicCamera } from './cinematic-camera.js';
import { importModel } from './model-import.js';
const canvas = document.querySelector('#scene3d'),
  stats = document.querySelector('#stats'),
  scene = new Scene(),
  assetInput = document.querySelector('#asset');
const camera = new CinematicCamera(
  [
    { time: 0, position: [0, 3.2, 8], target: [0, 1, 0], fov: 42 },
    { time: 5, position: [5, 2.7, 6], target: [0, 1, 0], fov: 38 },
    { time: 10, position: [0, 3.2, 8], target: [0, 1, 0], fov: 42 },
  ],
  { loop: true },
).play();
const animate = document.querySelector('#animate');
let phase = 0, activeModel, clipTime=0
const clips=document.querySelector('#clips')
function sampleClip(index){
 try {poseModel(activeModel,clipTime,index)}
 catch(error){
   // A singular keyframe must not stop the rest of the scene.
   clips.value='-1'
   poseModel(activeModel)
   stats.textContent='Clip stopped. '+error.message
 }
}
clips.onchange=()=>{
 clipTime=0
 sampleClip(Number(clips.value))
 renderer.post.invalidateHistory()
}
scene.addSystem({
  update(_scene, dt) {
    camera.update(dt);
    phase += dt;
    const index=Number(clips.value)
    const clip=activeModel?.motion?.clips[index]
    if(clip?.duration){
      clipTime=(clipTime+dt)%clip.duration
      sampleClip(index)
    }
    _scene.entities.get('copper').position[1] = animate.checked ? 1.4 + .4*Math.sin(phase*2) : 1;
  },
  dispose() {
    camera.pause();
  },
});
const sphere = sphereMesh(32, 48),
  floor = planeMesh(),
  materials = [
    createPbrMaterial({
      name: 'Porcelain',
      baseColorFactor: [0.72, 0.78, 0.8, 1],
      metallicFactor: 0,
      roughnessFactor: 0.16,
    }),
    createPbrMaterial({
      name: 'Brushed copper',
      baseColorFactor: [0.78, 0.24, 0.09, 1],
      metallicFactor: 0.88,
      roughnessFactor: 0.32,
    }),
    createPbrMaterial({
      name: 'Dark stone',
      baseColorFactor: [0.12, 0.18, 0.22, 1],
      metallicFactor: 0.05,
      roughnessFactor: 0.82,
    }),
  ];
for (let i = 0; i < 3; i++)
  scene.add({
    id: i === 1 ? 'copper' : undefined,
    mesh: sphere,
    material: materials[i],
    position: [(i - 1) * 2.4, 1, 0],
    scale: [1, 1, 1],
  });
scene.add({
  mesh: floor,
  material: createPbrMaterial({
    name: 'Ground',
    baseColorFactor: [0.18, 0.24, 0.2, 1],
    metallicFactor: 0,
    roughnessFactor: 0.9,
  }),
  position: [0, 0, 0],
  scale: [7, 1, 5],
});
function fallback(ctx) {
  ctx.fillStyle = '#101923';
  ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = '#d7dfe6';
  ctx.font = '24px system-ui';
  ctx.fillText('WebGL2 is unavailable on this device', 40, 100);
  ctx.font = '16px system-ui';
  ctx.fillText(
    'The renderer contract selected the Canvas 2D fallback.',
    40,
    136,
  );
}
const renderer = new WebGL2Renderer({
    camera,
    quality: 'ultra',
    bloom: true,
    atmosphere: { hour: 15.8, azimuth: 228, cloudCover: 0.35, fogDensity: 0, windSpeed: 0, waterLevel: -10, exposure: 1.05 },
  }),
  engine = new GameEngine({
    scene,
    renderers: [renderer, new Canvas2DRenderer(fallback, { quality: 'ultra' })],
  });
const selected = await engine.initialize(canvas);
const rs = renderer.renderStats;
stats.textContent = `Renderer: ${selected} (${rs.hdr ? 'HDR RGBA16F' : 'RGBA8'} · ${rs.software ? 'software' : 'GPU'}) · ultra 4K cap · 2-cascade CSM · CPU frame timing only`;
engine.start();
let imported = [],
  release;
assetInput.disabled = selected !== 'webgl2';
assetInput.addEventListener('change', async () => {
  const file = assetInput.files?.[0];
  if (!file) return;
  stats.textContent = `Loading ${file.name}…`;
  assetInput.disabled = true;
  try {
    const model = await importModel(file);
    const next = await renderer.prepareModel(model);
    renderer.post.invalidateHistory();
    release?.();
    release = next;
    for (const id of imported) scene.remove(id);
    activeModel=model
    clipTime=0
    clips.replaceChildren(new Option('Rest pose','-1'))
    model.motion?.clips.forEach((clip,i)=>clips.add(new Option(clip.name,String(i))))
    clips.disabled=clips.length===1
    if(!clips.disabled)clips.value='0'
    imported = model.entities.map((entity) => scene.add(entity));
    stats.textContent = `Loaded ${imported.length} mesh primitives from ${file.name} · ${model.images.size} texture images`;
    if(!clips.disabled)sampleClip(0)
  } catch (error) {
    stats.textContent = `Could not load ${file.name}: ${error.message}`;
  } finally {
    assetInput.disabled = false;
  }
});

const panorama = document.querySelector('#panorama');
const sky = document.querySelector('#sky');
panorama.disabled = sky.disabled = selected !== 'webgl2';
panorama.onchange = async () => {
  const file = panorama.files[0];
  if (!file) return;
  panorama.disabled = sky.disabled = true;
  let image;
  try {
    image = /[.]hdr$/i.test(file.name)
      ? decodeRadiance(new Uint8Array(await file.arrayBuffer()))
      : await createImageBitmap(file);
    renderer.setEnvironment(image);
    stats.textContent = 'Lighting from ' + file.name;
  } catch (error) {
    stats.textContent = error.message;
  } finally {
    image?.close?.();
    panorama.value = '';
    panorama.disabled = sky.disabled = false;
  }
};
sky.onclick = () => {
  renderer.setEnvironment(null);
  stats.textContent = 'Procedural sky lighting';
};

const taa = document.querySelector('#taa');
taa.disabled = selected !== 'webgl2' || !renderer.post.isHdr || !renderer.post.floatLinear;
taa.onchange = () => {
  renderer.temporalEnabled = taa.checked;
  requestAnimationFrame(() => {
    taa.checked = Boolean(renderer.post.history);
    stats.textContent = taa.checked ? 'Temporal AA · mesh and wind motion' : 'FXAA';
  });
};

const clouds = document.querySelector('#clouds');
clouds.disabled = selected !== 'webgl2';
clouds.onchange = () => {
  renderer.atmosphere.volumetric = clouds.checked;
  renderer.post.invalidateHistory();
};

const foliage = document.querySelector('#foliage');
foliage.disabled = selected !== 'webgl2';
let grass;
foliage.onchange = () => {
  if (foliage.checked) {
    const instances = new Float32Array(48*8);
    for (let i=0;i<48;i++) {
      instances.set([(i%16-7.5)*.31,0,1.65+.21*Math.floor(i/16),1.15,i*.73,1,1,1],i*8);
    }
    grass = scene.add({...createPropArchetypes().grass,instances});
    renderer.atmosphere.windSpeed = 1.6;
  } else {
    const e=scene.entities.get(grass);
    renderer.releaseInstances(e.instances);
    renderer.releaseMesh(e.mesh);
    scene.remove(grass);
    renderer.atmosphere.windSpeed = 0;
  }
  renderer.post.invalidateHistory();
};
