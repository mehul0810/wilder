import { GltfLoader } from './gltf-loader.js';

self.onmessage = async ({ data: file }) => {
  try {
    const model = await new GltfLoader().loadFile(file);
    const transfer = new Set();
    for (const { mesh, modelMatrix } of model.entities) {
      transfer.add(modelMatrix.buffer);
      for (const array of Object.values(mesh)) {
        if (ArrayBuffer.isView(array)) transfer.add(array.buffer);
      }
    }
    self.postMessage({ model }, [...transfer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
