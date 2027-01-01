import { createPbrMaterial } from './material.js';

const arm = { uri: 'arm.webp' };
export const asphalt = createPbrMaterial({
  name: 'Asphalt 02',
  metallicFactor: 0,
  roughnessFactor: 1,
  textures: {
    baseColor: { uri: 'diff.webp' },
    normal: { uri: 'nor_gl.webp' },
    metallicRoughness: arm,
    occlusion: arm,
  },
});

// Supply one image per URI even when multiple channels share a file.
export async function loadAsphalt(renderer, road, fetchImpl = fetch) {
  const uris = new Set(Object.values(asphalt.textures).map((t) => t.uri));
  const images = new Map(
    await Promise.all(
      [...uris].map(async (uri) => {
        const response = await fetchImpl(
          new URL('../assets/asphalt/' + uri, import.meta.url),
        );
        if (!response.ok) throw new Error('Asphalt map unavailable: ' + uri);
        return [uri, await response.blob()];
      }),
    ),
  );
  return renderer.prepareModel({
    images,
    entities: [{ mesh: road.mesh, material: asphalt }],
  });
}
