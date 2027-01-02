import { instanceBounds, measureInstances } from './instance-visibility.js';
import { WEATHER_PRESETS } from './weather.js';
import { siteGeometry } from './site-geometry.js';
import { sphereMesh, planeMesh } from './mesh.js';
import { nodeMatrix } from './math3d.js';
import { stations } from './survey.js';
import { WorldStreamer, buildHeightmapRGBA } from './world.js';
import {
  createPropArchetypes,
  createSpruceMesh,
  createMarshMesh,
  createReedMesh,
} from './props.js';
import { tarn } from './tarn.js';

export function landscape(scene, renderer, range = 'auto') {
  const ids = new Map(),
    props = createPropArchetypes();
  props.pine.mesh = createSpruceMesh();
  const maxWind = Math.max(
    ...Object.values(WEATHER_PRESETS).map((w) => w.windSpeed),
  );
  const distantPine = createSpruceMesh(true);
  // Each spruce uses exactly one representation on both backends.
  scene.propDistance = 280;
  const ground = {
    terrain: true,
    roughnessFactor: 0.92,
    baseColorFactor: [1, 1, 1, 1],
  };
  function remove(key, replacement) {
    for (const id of ids.get(key)?.ids ?? []) {
      const data = scene.entities.get(id)?.instances;
      if (data && !Object.values(replacement?.props ?? {}).includes(data))
        renderer.releaseInstances?.(data);
      scene.remove(id);
    }
    ids.delete(key);
  }
  const stream = new WorldStreamer({
    config: { ...tarn, treeImpostors: false },
    useWorker: true,
    maxBuildsPerFrame: 5,
    onEvictChunk(chunk) {
      renderer.releaseMesh(chunk.mesh);
    },
  });
  renderer.setHeightmap?.(buildHeightmapRGBA(0, 0, 256, 192, tarn));
  scene.waterBounds = { min: [-105, 0, -65], max: [95, 0, 88] };
  scene.add({
    mesh: planeMesh(),
    scale: [115, 1, 100],
    castShadow: false,
    material: {
      water: true,
      planar: true,
      waterDepth: 3,
      roughnessFactor: 0.09,
      baseColorFactor: [0.06, 0.27, 0.28, 1],
    },
  });
  const settings = renderer.renderStats?.software
    ? { viewRadius: 3, lodScale: 1.25, propDensity: 0.35, propDistance: 105 }
    : { viewRadius: 4, lodScale: 1.45, propDensity: 1, propDistance: 185 };
  const constrained =
    renderer.renderStats?.software ||
    (globalThis.navigator?.deviceMemory ?? 8) <= 4;
  if (range === 'wide' || (range !== 'compact' && !constrained))
    settings.viewRadius = 7;
  function sync(x, z, velocity = [0, 0]) {
    const count = stream.update(x, z, { ...settings, velocity });
    // An LOD upgrade can reuse the previous tile’s foliage buffers.
    for (const key of ids.keys()) if (!stream.chunks.has(key)) remove(key);
    for (const chunk of stream.chunks.values()) {
      const current = ids.get(chunk.key);
      if (
        chunk.prefetched ||
        (current?.chunk === chunk && current.version === chunk.version)
      )
        continue;
      remove(chunk.key, chunk);
      const entities = [
        scene.add({
          mesh: chunk.mesh,
          material: ground,
          bounds: chunk.bounds,
          staticBounds: true,
        }),
      ];
      for (const [kind, instances] of Object.entries(chunk.props ?? {})) {
        if (!instances.length || !props[kind] || kind === 'impostor') continue;
        if (chunk.lod > 0 && kind === 'grass') continue;
        const prop = props[kind];
        const mesh = kind === 'pine' && chunk.lod > 0 ? distantPine : prop.mesh;
        entities.push(
          scene.add({
            ...prop,
            mesh,
            instances,
            staticInstances: true,
            staticBounds: true,
            bounds: instanceBounds(
              mesh,
              instances,
              maxWind * prop.material.windAmp,
            ),
          }),
        );
      }
      ids.set(chunk.key, { chunk, version: chunk.version, ids: entities });
    }
    return count > 0 || stream.pending.size > 0;
  }
  return {
    sync,
    stream,
    radius: settings.viewRadius,
    dispose() {
      for (const key of ids.keys()) remove(key);
      stream.dispose();
    },
  };
}

export function boathouse(scene) {
  const { box, prism, flush } = siteGeometry(scene);
  const cedar = { timber: true, roughnessFactor: 0.72 },
    roof = { standingSeam: true, metallicFactor: 0.72, roughnessFactor: 0.49 },
    windowPane = {
      frostedPane: true,
      emissiveFactor: [2.6, 1.1, 0.3],
      roughnessFactor: 0.27,
    },
    metal = { metallicFactor: 0.48, roughnessFactor: 0.46 },
    lamp = { emissiveFactor: [2.6, 1.1, 0.3] };
  const wood = [0.32, 0.135, 0.048],
    dark = [0.042, 0.051, 0.05],
    trim = [0.12, 0.058, 0.022],
    light = [1, 0.6, 0.25];
  // Raised deck, cross beams and planked shore walk.
  for (let i = 0; i < 110; i++) {
    const z = 48 + i * 0.3;
    box(
      cedar,
      wood.map((v) => v * (0.84 + 0.15 * Math.sin(i * 33))),
      -6,
      0.66,
      z,
      z < 60 ? 11 : 2.4,
      0.16,
      0.288,
    );
  }
  for (let z = 48; z <= 80; z += 3)
    for (const side of [-1, 1]) {
      const x = -6 + side * (z < 60 ? 5.35 : 1.08);
      box(cedar, trim, x, -1.4, z, 0.22, 5.1, 0.22);
      box(metal, dark, x, 1.18, z, 0.24, 0.08, 0.24);
    }
  for (const x of [-10, -2]) box(cedar, trim, x, 0.39, 54, 0.25, 0.35, 12);
  prism(cedar, wood, -6, 7, [
    [0.74, 50],
    [0.74, 58],
    [4, 58],
    [6.25, 54],
    [4, 50],
  ]);
  for (let i = 0; i < 32; i++) {
    const z = 50.12 + i * 0.25;
    box(cedar, trim, -9.51, 2.36, z, 0.07, 3.22, 0.035);
  }
  for (const side of [-1, 1]) {
    const z = 54 + side * 4.65;
    prism(
      roof,
      dark,
      -6,
      8.5,
      side > 0
        ? [
            [3.69, z],
            [6.31, 54],
            [6.5, 54],
            [3.88, z],
          ]
        : [
            [6.31, 54],
            [3.69, z],
            [3.88, z],
            [6.5, 54],
          ],
    );
  }
  // Ridge cap, eaves and fascia cast real shadows without extra batches.
  box(roof, dark, -6, 6.51, 54, 8.58, 0.12, 0.24);
  for (const side of [-1, 1]) {
    box(cedar, trim, -6, 3.74, 54 + side * 4.61, 8.52, 0.22, 0.13);
    const end = 54 + side * 4.64;
    const profile = [
      [3.65, end],
      [6.25, 54],
      [6.39, 54],
      [3.79, end],
    ];
    prism(cedar, trim, -10.26, 0.11, side > 0 ? profile : profile.reverse());
  }
  for (const z of [51.65, 54, 56.35]) {
    box(metal, dark, -9.59, 2.58, z, 0.14, 1.93, 1.88);
    box(cedar, trim, -9.68, 1.59, z, 0.32, 0.11, 2.03);
    box(cedar, trim, -9.68, 3.58, z, 0.24, 0.12, 2.03);
    box(windowPane, [0.095, 0.072, 0.056], -9.67, 2.58, z, 0.025, 1.73, 1.68);
    for (const dz of [-0.35, 0.35])
      box(cedar, trim, -9.7, 2.58, z + dz, 0.08, 1.73, 0.055);
    box(cedar, trim, -9.7, 2.78, z, 0.08, 0.055, 1.72);
  }
  box(metal, dark, -4.4, 5.89, 55, 0.55, 3, 0.58);
  for (const x of [-8.6, -6, -3.4])
    box(cedar, trim, x, 2.3, 49.96, 0.16, 3.2, 0.13);
  for (const z of [49, 59]) {
    box(lamp, light, -11.34, 1.41, z, 0.15, 0.34, 0.15);
    box(metal, dark, -11.34, 1.04, z, 0.1, 0.7, 0.1);
  }
  // Moored planting beds stay inside the pier's exclusion rectangle.
  const clumps = [];
  for (const z of [50.5, 54, 57.5]) {
    box(cedar, dark, -12.21, 0.06, z, 1.32, 0.21, 2.94);
    for (const side of [-1, 1]) {
      box(cedar, wood, -12.21 + side * 0.61, 0.2, z, 0.1, 0.12, 2.94);
      box(cedar, wood, -12.21, 0.2, z + side * 1.42, 1.12, 0.12, 0.1);
    }
    for (let i = 0; i < 10; i++) {
      const vigor = 0.64 + 0.17 * Math.sin(i * 4 + z);
      clumps.push(
        -12.21 + (i % 2 ? -0.27 : 0.27),
        0.2,
        z + (Math.floor(i / 2) - 2) * 0.54,
        vigor,
        i * 2.4,
        0.84 + vigor * 0.3,
        0.85 + 0.2 * vigor,
        0.76,
      );
    }
  }
  const mesh = createMarshMesh(),
    distant = createReedMesh(),
    instances = new Float32Array(clumps);
  const windAmp = 0.34;
  const nearShape = measureInstances(mesh);
  const farShape = measureInstances(distant);
  const reedId = scene.add({
    mesh,
    instances,
    staticInstances: true,
    staticBounds: true,
    material: {
      name: 'Pier reeds',
      foliage: true,
      roughnessFactor: 0.78,
      windAmp,
      baseColorFactor: [1, 1, 1, 1],
    },
    bounds: instanceBounds(
      mesh,
      instances,
      windAmp * WEATHER_PRESETS.rain.windSpeed,
      {
        radius: Math.max(nearShape.radius, farShape.radius),
        top: Math.max(nearShape.top, farShape.top),
        bottom: Math.min(nearShape.bottom, farShape.bottom),
      },
    ),
  });
  const reeds = scene.entities.get(reedId);
  flush();
  const globe = sphereMesh(10, 18),
    beacons = [];
  for (const { x, z } of stations.slice(0, -1)) {
    const parts = [];
    for (const [y, w, h, color] of [
      [0.12, 0.59, 0.35, [1, 0.18, 0.015]],
      [0.56, 0.13, 0.64, [1, 0.82, 0.46]],
      [1.18, 0.18, 0.21, [1, 0.24, 0.02]],
    ]) {
      const id = scene.add({
        mesh: globe,
        scale: [w, h, w],
        position: [x, y, z],
        material: {
          baseColorFactor: [...color, 1],
          roughnessFactor: 0.27,
          emissiveFactor: y > 1 ? [3, 0.7, 0.04] : [0, 0, 0],
        },
      });
      parts.push({ entity: scene.entities.get(id), y });
    }
    beacons.push(parts);
  }
  // Tapered kayak deck, gunwales, hatch and crossed deck lines.
  const before = new Set(scene.entities.keys());
  const hull = { roughnessFactor: 0.32 };
  for (let i = 0; i < 42; i++) {
    const f = i / 42,
      z = -0.25 - i * 0.055,
      w = 0.72 * (1 - f * f);
    const y = 0.26 + 0.13 * f * f;
    box(hull, [0.92, 0.145, 0.012], 0, y, z, w, 0.26, 0.057);
    for (const sign of [-1, 1])
      box(metal, dark, sign * w * 0.48, y + 0.116, z, 0.023, 0.044, 0.057);
    if (i >= 16 && i <= 27)
      for (const sign of [-1, 1])
        box(
          metal,
          dark,
          sign * (i - 21.5) * 0.036,
          y + 0.136,
          z,
          0.035,
          0.021,
          0.058,
        );
  }
  box(metal, dark, 0, 0.41, -1.07, 0.28, 0.05, 0.31);
  flush();
  const kayak = [...scene.entities.values()].filter((e) => !before.has(e.id));
  for (const e of kayak) {
    e.reflect = false;
    e.castShadow = false;
    e.animated = true;
  }
  return (s, t, playing, eye) => {
    // Retain the instance array and conservative bounds across both LODs.
    const dx = (eye?.[0] ?? s.x) + 12.21;
    const dz = (eye?.[2] ?? s.z) - 54;
    const distanceSq = dx * dx + dz * dz;
    if (distanceSq > 36 ** 2) reeds.mesh = distant;
    else if (distanceSq < 29 ** 2) reeds.mesh = mesh;
    const matrix = nodeMatrix({
      translation: [s.x, 0.03 * Math.sin(t * 2), s.z],
      rotation: [0, -Math.sin(s.yaw / 2), 0, Math.cos(s.yaw / 2)],
    });
    for (const e of kayak) {
      e.modelMatrix = matrix;
      e.position = playing ? [s.x, 0, s.z] : [0, -30, 0];
      if (!playing) e.modelMatrix = nodeMatrix({ translation: e.position });
    }
    beacons.forEach((parts, i) => {
      for (const { entity, y } of parts) {
        entity.position[1] = y + 0.05 * Math.sin(2 * t + i);
        if (y > 1)
          entity.material.emissiveFactor =
            i < s.index
              ? [0.1, 1, 0.52]
              : [2 + 0.85 * Math.sin(t * 3), 0.55, 0.05];
      }
    });
  };
}
