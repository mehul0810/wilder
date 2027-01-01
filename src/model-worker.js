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
    // Transfer bind poses and keyframes with the mesh streams. Views of
    // the same inverse-bind buffer must only appear once in the list.
    const collect = value => {
      if (ArrayBuffer.isView(value)) transfer.add(value.buffer);
      else if (value && typeof value === 'object')
        for (const entry of Object.values(value)) collect(entry);
    };
    collect(model.motion);
    self.postMessage({ model }, [...transfer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
