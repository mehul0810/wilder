/**
 * Background Web Worker for off-main-thread terrain mesh and biome prop generation.
 * Uses transferable ArrayBuffers for zero-copy delivery to the main thread.
 */

import { buildChunkMesh, LOD_SEGMENTS } from './world.js';
import { scatterChunkProps } from './props.js';

self.onmessage = (event) => {
  const { id, cx, cz, chunkSize, lod, config, wantsProps, density, needMesh } = event.data;
  const transfer = [];
  let mesh = null;
  let props = null;

  if (needMesh) {
    mesh = buildChunkMesh(cx, cz, chunkSize, LOD_SEGMENTS[lod], config);
    transfer.push(mesh.positions.buffer, mesh.normals.buffer, mesh.uvs.buffer, mesh.indices.buffer);
  }
  if (wantsProps) {
    props = scatterChunkProps(cx, cz, chunkSize, config, { density });
    for (const arr of Object.values(props)) {
      if (arr && arr.buffer) transfer.push(arr.buffer);
    }
  }

  self.postMessage({ id, cx, cz, lod, mesh, props }, transfer);
};
