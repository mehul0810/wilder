import { GltfLoader } from './gltf-loader.js';
import { createPbrMaterial } from './material.js';

// Structured cloning preserves shared references but loses the immutable descriptors.
export function restoreMaterials(model) {
  const restored = new Map();
  function material(source) {
    if (!restored.has(source)) restored.set(source, createPbrMaterial(source));
    return restored.get(source);
  }
  model.materials = model.materials.map(material);
  for (const entity of model.entities)
    entity.material = material(entity.material);
  return model;
}

export async function importModel(file) {
  let worker;
  try {
    worker = new Worker(new URL('./model-worker.js', import.meta.url), {
      type: 'module',
    });
  } catch {
    return new GltfLoader().loadFile(file);
  }
  try {
    const reply = await new Promise((resolve, reject) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        resolve(null);
      };
      worker.onmessageerror = () => reject(new Error('Model transfer failed'));
      worker.postMessage(file);
    });
    if (!reply) return new GltfLoader().loadFile(file);
    if (reply.error) throw new Error(reply.error);
    return restoreMaterials(reply.model);
  } finally {
    worker.terminate();
  }
}
