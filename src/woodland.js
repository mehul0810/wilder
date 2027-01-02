import { decodeStaticMesh } from './shore-detail.js';
import { instanceBounds } from './instance-visibility.js';
import { hash2D, sampleHeight, sampleNormal } from './noise.js';
import { tarn } from './tarn.js';

export async function loadStump() {
  const response = await fetch(new URL('../assets/stump.bin', import.meta.url));
  if (!response.ok) throw Error('Stump scan unavailable');
  return decodeStaticMesh(await response.arrayBuffer());
}

// Group fallen timber by shore sector. Only nearby sectors enter the scene,
// and their static instance arrays survive a turn away and back.
export function woodland(scene, renderer, mesh) {
  const material = {
    name: 'Weathered stump',
    roughnessFactor: 0.88,
    baseColorFactor: [1, 1, 1, 1],
  };
  const groups = [];
  let count = 0;
  for (let sector = 0; sector < 12; sector++) {
    const records = [];
    for (let j = 0; j < 3; j++) {
      const i = sector * 3 + j;
      const angle = ((i + 0.55 * hash2D(i, 3, 88)) * Math.PI) / 18;
      const dx = Math.cos(angle),
        dz = Math.sin(angle);
      for (let r = 24; r < 118; r++) {
        const x = dx * r,
          z = dz * r;
        const h = sampleHeight(x, z, tarn);
        if (h < 0.32) continue;
        if (h > 5 || (x > -16 && x < 4 && z > 45)) break;
        if (sampleNormal(x, z, tarn, 1)[1] < 0.96) continue;
        const scale = 0.95 + 0.8 * hash2D(i, 14, 31);
        const tint = 0.87 + 0.25 * hash2D(i, 4, 7);
        records.push(
          x,
          h - 0.09 * scale,
          z,
          scale,
          hash2D(i, 1, 23) * 6.28,
          tint,
          tint,
          tint,
        );
        count++;
        break;
      }
    }
    if (!records.length) continue;
    const instances = new Float32Array(records);
    groups.push({
      instances,
      bounds: instanceBounds(mesh, instances, 0),
      id: null,
    });
  }
  function drop(group) {
    if (group.id === null) return;
    scene.remove(group.id);
    renderer.releaseInstances?.(group.instances);
    group.id = null;
  }
  return {
    count,
    update([x, , z]) {
      for (const group of groups) {
        const { min, max } = group.bounds;
        const dx = Math.max(min[0] - x, x - max[0], 0);
        const dz = Math.max(min[2] - z, z - max[2], 0);
        const d = dx * dx + dz * dz;
        if (d > 64 ** 2) drop(group);
        else if (group.id === null && d < 54 ** 2)
          group.id = scene.add({
            mesh,
            material,
            instances: group.instances,
            bounds: group.bounds,
            staticInstances: true,
            staticBounds: true,
          });
      }
    },
    dispose() {
      for (const group of groups) drop(group);
      renderer.releaseMesh(mesh);
    },
  };
}
