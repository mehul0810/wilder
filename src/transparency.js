import { localBounds } from './frustum.js';
import { transform } from './math3d.js';

// Use view-space depth of each transformed primitive's centre. Sorting by
// distance alone gets the order wrong near the edges of a wide lens.
export function backToFront(entities, view) {
  if (entities.length < 2) return entities;
  const depth = new Map();
  for (const entity of entities) {
    const m = entity.modelMatrix ?? transform(entity.position, entity.scale);
    const { min, max } = localBounds(entity.mesh.positions);
    let z = view[14];
    for (let i = 0; i < 3; i++) {
      let p = m[12 + i];
      for (let k = 0; k < 3; k++) p += m[4 * k + i] * (min[k] + max[k]) * 0.5;
      z += p * view[4 * i + 2];
    }
    depth.set(entity, z);
  }
  return entities.sort((a, b) => depth.get(a) - depth.get(b));
}

// Explicit layouts allow opaque and transparent pipelines to share all
// material groups, including streamed texture replacements.
export function meshLayout(device) {
  const f = GPUShaderStage.FRAGMENT,
    both = f | GPUShaderStage.VERTEX;
  const uniform = { buffer: {} },
    texture = { texture: {} };
  const group = (...specs) =>
    device.createBindGroupLayout({
      entries: specs.map((spec, binding) => ({
        binding,
        visibility: f,
        ...spec,
      })),
    });
  return device.createPipelineLayout({
    bindGroupLayouts: [
      group(
        { ...uniform, visibility: both },
        texture,
        uniform,
        uniform,
        { buffer: { type: 'storage' } },
        texture,
        uniform,
      ),
      group({ ...uniform, visibility: both }),
      group({ sampler: {} }, texture, texture, texture, texture, texture),
      group(
        { texture: { viewDimension: '2d-array', sampleType: 'depth' } },
        { sampler: { type: 'comparison' } },
        uniform,
      ),
    ],
  });
}
