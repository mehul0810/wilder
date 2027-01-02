import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeTile, packScan, packTexturedScan } from '../tools/pack-scan.js';
import { nodeMatrix } from './math3d.js';
import { GltfLoader } from './gltf-loader.js';
import { Scene } from './engine.js';
import { scanTiles, ScanStream, expandTile } from './scan-stream.js';
import {
  placeTiles,
  placementMatrix,
  centerPlacement,
} from './scan-placement.js';

function grid() {
  const pos = [],
    normal = [],
    color = [],
    indices = [];
  for (let z = 0; z <= 24; z++)
    for (let x = 0; x <= 48; x++) {
      pos.push(x / 24, 0, z / 24);
      normal.push(0, 1, 0);
      color.push(x / 48, 0, z / 24);
      const i = x + 49 * z;
      if (x < 48 && z < 24)
        indices.push(i, i + 49, i + 1, i + 1, i + 49, i + 50);
    }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(normal),
    colors: new Float32Array(color),
    indices: new Uint16Array(indices),
  };
}

test('pack and stream coloured GLB with shared coarse edges and transformed bounds', async () => {
  const source = grid();
  const blob = encodeTile(source, nodeMatrix({ translation: [4, 1, 0] }), {
    metallicFactor: 0,
  });
  const loader = new GltfLoader();
  const model = await loader.loadFile(new File([blob], 'cliff.glb'));
  assert.deepEqual(model.entities[0].mesh.colors, source.colors);
  const packed = packScan(model, 1);
  assert.equal(packed.size, 5);
  const doc = JSON.parse(packed.get('scan.json'));
  doc.placement = { translation: [-2, 0, 5], scale: 2, yaw: 90 };
  packed.set('scan.json', Buffer.from(JSON.stringify(doc)));
  const tiles = await scanTiles(
    [...packed].map(([name, b]) => new File([b], name)),
  );
  assert.equal(tiles.length, 2);
  assert.ok(Math.abs(tiles[0].center[0] + 1) < 1e-6);
  assert.equal(tiles[0].center[1], 2);
  assert.ok(Math.abs(tiles[0].center[2] + 4) < 1e-6);
  assert.ok(Math.abs(tiles[0].radius - Math.SQRT2) < 1e-6);
  let total = 0;
  for (const t of tiles) {
    const read = async (level) =>
      (await loader.loadFile(await expandTile(level.source))).entities[0].mesh;
    const coarse = await read(t),
      fine = await read(t.levels[0]);
    total += fine.indices.length;
    assert.ok(coarse.indices.length < fine.indices.length);
    for (const mesh of [fine, coarse]) {
      const border = new Set();
      for (let i = 0; i < mesh.positions.length; i += 3)
        if (mesh.positions[i] === 1) border.add(mesh.positions[i + 2]);
      assert.equal(border.size, 25);
      assert.equal(mesh.positions.length, mesh.colors.length);
    }
  }
  assert.equal(total, source.indices.length);
  const scene = new Scene();
  const stream = new ScanStream(
    scene,
    { prepareModel: async () => () => {} },
    tiles,
    () => {},
  );
  await stream.update([-1, 2, 1], {
    target: [-1, 2, -5],
    fov: 50,
    width: 960,
    height: 540,
  });
  assert.equal(stream.refined, 2);
  for (const entity of scene.entities.values()) {
    const m = entity.modelMatrix;
    assert.ok(Math.abs(m[12] + 2) < 1e-5);
    assert.equal(m[13], 2);
    assert.ok(Math.abs(m[14] + 3) < 1e-5);
  }
  await stream.update([-1, 2, 90], {
    target: [-1, 2, -5],
    fov: 50,
    width: 960,
    height: 540,
  });
  assert.equal(stream.refined, 0);
  assert.equal(scene.entities.size, 2);
  stream.dispose();
  assert.equal(scene.entities.size, 0);
  assert.throws(() => packScan(model, 0));
  assert.throws(() => packScan({ ...model, motion: {} }));
});

test('scan placement is absolute and validated before replacing a live scene', () => {
  const local = [{ center: [2, 3, -5], radius: 1, range: 60 }];
  const placement = centerPlacement(local, [11, 20, -4], 45, 1.25);
  const [tile] = placeTiles(local, placement);
  assert.ok(
    Math.hypot(...tile.center.map((v, i) => v - [11, 20, -4][i])) < 1e-5,
  );
  assert.deepEqual(local[0].center, [2, 3, -5]);
  assert.equal(tile.range, 60);
  for (const bad of [
    { scale: 0 },
    { yaw: NaN },
    { translation: [1, '2', 3] },
    { translation: [1] },
    null,
  ])
    assert.throws(() => placementMatrix(bad));
});

test('normalized glTF vertex colours decode to linear RGB and reject invalid accessors', async () => {
  const json = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: 48 }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, type: 'VEC3', componentType: 5126, count: 3 },
      {
        bufferView: 1,
        type: 'VEC4',
        componentType: 5121,
        count: 3,
        normalized: true,
      },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 } }] }],
    nodes: [{ mesh: 0 }],
  };
  const binary = new Uint8Array(48);
  binary.set([255, 128, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255], 36);
  const load = () => new GltfLoader().load({ json, binary });
  assert.deepEqual(
    (await load()).entities[0].mesh.colors,
    new Float32Array([1, 128 / 255, 0, 0, 0, 1, 0, 1, 0]),
  );
  json.accessors[1].normalized = false;
  await assert.rejects(load(), /COLOR_0/);
});

test('atlas bytes, UVs, shared ORM and sampler settings survive both detail levels', async () => {
  const mesh = grid();
  mesh.uvs = Float32Array.from(mesh.positions.filter((_, i) => i % 3 !== 1));
  const loader = new GltfLoader();
  const model = await loader.loadFile(
    new File([encodeTile(mesh, nodeMatrix(), {})], 'source.glb'),
  );
  const material = (model.entities[0].material = {
    ...model.entities[0].material,
  });
  const map = { uri: 'atlas', wrapS: 33071, wrapT: 33648 };
  material.textures = {
    baseColor: map,
    occlusion: map,
    metallicRoughness: map,
    normal: map,
  };
  material.normalScale = 0.3;
  material.occlusionStrength = 0.8;
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  model.images.set('atlas', new Blob([png], { type: 'image/png' }));
  const files = await packTexturedScan(model, 1);
  assert.equal(files.size, 5);
  for (const tile of JSON.parse(files.get('scan.json')).tiles)
    for (const level of [tile, ...tile.details])
      assert.equal(level.bytes, files.get(level.file).length);
  for (const [name, bytes] of files) {
    if (name === 'scan.json') continue;
    const tile = await loader.loadFile(
      await expandTile(new File([bytes], name)),
    );
    const { mesh: m, material: p } = tile.entities[0];
    assert.deepEqual(
      m.uvs,
      m.positions.filter((_, i) => i % 3 !== 1),
    );
    assert.equal(p.textures.baseColor.encoding, 'srgb');
    assert.equal(p.textures.normal.encoding, 'linear');
    assert.equal(p.textures.occlusion.wrapT, 33648);
    assert.equal(p.textures.metallicRoughness.wrapS, 33071);
    assert.equal(p.normalScale, 0.3);
    assert.equal(p.occlusionStrength, 0.8);
    assert.equal(tile.images.size, 1);
    assert.deepEqual(
      Buffer.from(await tile.images.values().next().value.arrayBuffer()),
      png,
    );
  }
  model.images.clear();
  await assert.rejects(packTexturedScan(model), /embedded/);
});
