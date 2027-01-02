import { localBounds } from './frustum.js';
import { Scene } from './engine.js';
import { landscape, boathouse } from './tarn-shore.js';
import { lakeLight } from './lake-light.js';
import { createPropArchetypes, createSpruceMesh } from './props.js';
import { poseModel } from './gltf-motion.js';
import { importModel } from './model-import.js';
import { expandTile } from './scan-stream.js';
import { placementMatrix } from './scan-placement.js';
import { multiplyMat4 } from './math3d.js';

// One conservative proxy per opaque object, independent of primitive count.
// Skip vegetation and transparent surfaces where a full box over-occludes.
export function blocker(parts) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (const { mesh, material, modelMatrix: m } of parts) {
    if (
      material.foliage ||
      material.transmission ||
      (material.alphaMode && material.alphaMode !== 'OPAQUE')
    )
      continue;
    const box = localBounds(mesh.positions);
    for (let i = 0; i < 3; i++) {
      let lo = m[12 + i],
        hi = lo;
      for (let k = 0; k < 3; k++) {
        const a = m[4 * k + i] * box.min[k],
          b = m[4 * k + i] * box.max[k];
        lo += Math.min(a, b);
        hi += Math.max(a, b);
      }
      min[i] = Math.min(min[i], lo);
      max[i] = Math.max(max[i], hi);
    }
  }
  if (min.every((v, i) => max[i] - v > 0.02)) return { min, max };
}

export async function createStage(canvas, gpu, onError, onChange) {
  const scene = new Scene(),
    camera = {},
    atmosphere = { physicalSky: true, waterLevel: 0 };
  const Renderer = gpu
    ? (await import('./webgpu-renderer.js')).WebGPURenderer
    : (await import('./webgl2-renderer.js')).WebGL2Renderer;
  const renderer = new Renderer({
    camera,
    atmosphere,
    quality: 'balanced',
    far: 650,
    planarWater: true,
    softShadows: true,
    fogEnabled: true,
    adaptiveResolution: false,
    softwarePresenter: gpu
      ? (await import('./software-present.js')).SoftwarePresenter
      : null,
  });
  await renderer.initialize(canvas);
  // The editor batches resizes with draws, including asynchronous readback.
  renderer.observer?.disconnect();
  if (renderer.renderStats.software) {
    renderer.createShadowTargets?.(512);
    renderer.quality.scale = 0.75;
    renderer.planarWater = false;
  }
  renderer.device?.lost.then((info) => {
    if (info.reason !== 'destroyed')
      onError(Error('WebGPU device lost. Save and reload.'));
  });
  canvas.addEventListener('webglcontextlost', () =>
    onError(Error('WebGL context lost. Save and reload.')),
  );
  scene.probe = lakeLight();
  scene.cinematic = true;
  const animate = boathouse(scene);
  const world = landscape(scene, renderer);
  scene.terrainRadius = world.radius;
  while (world.sync(-21, 66)) await new Promise(requestAnimationFrame);
  const props = createPropArchetypes();
  props.pine.mesh = createSpruceMesh();
  const assets = new Map();
  let mounted = [],
    identity = '';
  async function load(file) {
    if (!/\.glb(\.gz)?$/i.test(file.name) || file.size > 64 * 1024 ** 2)
      throw Error('Select a self-contained GLB or GLB.gz up to 64 MiB');
    const model = await importModel(await expandTile(file));
    if (!model.entities.length) throw Error('The model contains no meshes');
    const free = await renderer.prepareModel(model, (error) =>
      error ? onError(error) : onChange(),
    );
    return { model, free };
  }
  function unmount() {
    for (const part of mounted) for (const e of part) scene.remove(e.id);
    mounted = [];
    identity = '';
  }
  function update(objects, time) {
    const id = JSON.stringify(objects.map((o) => [o.kind, o.file]));
    if (identity !== id) {
      unmount();
      mounted = objects.map((o) => {
        const source =
          o.kind === 'model'
            ? (assets.get(o.file)?.model.entities ?? [])
            : [props[o.kind]];
        return source.map((e) =>
          scene.entities.get(scene.add({ ...e, animated: true })),
        );
      });
      identity = id;
    }
    objects.forEach((o, i) => {
      const root = placementMatrix(o);
      const model = o.kind === 'model' ? assets.get(o.file)?.model : null;
      if (model?.motion) {
        const clock = (index) =>
          (time * o.speed) % (model.motion.clips[index]?.duration || 1);
        poseModel(model, clock(o.clip), o.clip, {
          clip: o.second,
          time: clock(o.second),
          weight: o.weight,
        });
      }
      mounted[i].forEach((entity, j) => {
        entity.modelMatrix = model
          ? multiplyMat4(root, model.entities[j].modelMatrix)
          : root;
      });
    });
  }
  function clear() {
    unmount();
    for (const asset of assets.values()) asset.free();
    assets.clear();
  }
  return {
    renderer,
    assets,
    load,
    clear,
    attach(file, asset) {
      unmount();
      assets.set(file, asset);
    },
    async render(project, pose, playing, resize) {
      if (resize) renderer.resize();
      if (!playing || resize) renderer.post?.invalidateHistory?.();
      Object.assign(camera, pose, {
        mm: 12 / Math.tan((pose.fov * Math.PI) / 360),
      });
      Object.assign(atmosphere, pose, {
        shaftFog: project.shafts,
        volumetric: project.shafts,
      });
      renderer.indirectLight = project.gi;
      animate(
        { x: -17, z: 54, yaw: 0, index: 0 },
        pose.time,
        false,
        camera.position,
      );
      const pending = world.sync(pose.position[0], pose.position[2]);
      update(project.objects, pose.time);
      scene.probeBlockers = project.gi
        ? mounted.map(blocker).filter(Boolean)
        : [];
      renderer.render(scene, 0, { p95: 0, frameP95: 0 });
      await renderer.presented;
      return pending;
    },
    dispose() {
      clear();
      world.dispose();
      scene.dispose();
      renderer.dispose();
    },
  };
}
