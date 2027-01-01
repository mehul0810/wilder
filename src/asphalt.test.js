import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from './engine.js';
import { asphalt, loadAsphalt } from './asphalt.js';
import { buildSite, roadFallback } from './reference-site.js';
import { MaterialTextures } from './gl-textures.js';
import { GltfLoader } from './gltf-loader.js';

test('asphalt maps tile every three metres, share ARM and keep colour space separate', async () => {
  const scene = new Scene();
  buildSite(scene);
  const road = [...scene.entities.values()].find(
    (e) => e.material === roadFallback,
  );
  const { positions, uvs, normals } = road.mesh;
  assert.equal(uvs.length * 3, positions.length * 2);
  for (let i = 0; i < positions.length / 3; i++)
    if (normals[i * 3 + 1] === 1) {
      assert.ok(Math.abs(uvs[i * 2] * 3 - positions[i * 3]) < 1e-5);
      assert.ok(Math.abs(uvs[i * 2 + 1] * 3 - positions[i * 3 + 2]) < 1e-5);
    }
  const urls = [];
  const model = await loadAsphalt(
    { prepareModel: (m) => m },
    road,
    async (url) => {
      urls.push(url.href);
      return new Response(new Blob(['map']));
    },
  );
  assert.equal(urls.length, 3);
  assert.equal(model.images.size, 3);
  assert.equal(asphalt.textures.baseColor.encoding, 'srgb');
  assert.equal(asphalt.textures.normal.encoding, 'linear');
  assert.deepEqual(
    asphalt.textures.metallicRoughness,
    asphalt.textures.occlusion,
  );
  await assert.rejects(
    loadAsphalt({}, road, async () => ({ ok: false })),
    /unavailable/,
  );
});

test('core glTF occlusion strength is linear and validated', () => {
  const json = {
    asset: { version: '2.0' },
    materials: [{ occlusionTexture: { index: 0, strength: 0.4 } }],
    textures: [{ source: 0 }],
    images: [{ uri: 'ao.png' }],
  };
  const loader = new GltfLoader();
  const [m] = loader.parse(json, []).materials;
  assert.equal(m.textures.occlusion.encoding, 'linear');
  assert.equal(m.occlusionStrength, 0.4);
  json.materials[0].occlusionTexture.strength = 2;
  assert.throws(() => loader.parse(json, []), /occlusionStrength/);
});

test('WebGL reuses packed red channel and binds separate AO without clobbering environment', () => {
  const units = [];
  let mask;
  const maps = new MaterialTextures({
    getExtension() {
      return null;
    },
    TEXTURE1: 1,
    TEXTURE10: 10,
    activeTexture(i) {
      units.push(i);
    },
    bindTexture() {},
    uniform1i(_, v) {
      mask = v;
    },
    uniform1f() {},
    uniform3fv() {},
  });
  maps.bindings.set(asphalt, [1, 2, 3, null, 2]);
  maps.bind(asphalt, {});
  assert.equal(mask, 1 | 2 | 4 | 32);
  assert.deepEqual(units, [1, 2, 3]);
  maps.bindings.set(asphalt, [1, 2, 3, null, 4]);
  maps.bind(asphalt, {});
  assert.equal(mask, 1 | 2 | 4 | 16);
  assert.equal(units.at(-1), 10);
});
