import test from 'node:test';import assert from 'node:assert/strict';import {GltfLoader} from './gltf-loader.js';
function fixture(){const data=new ArrayBuffer(42),v=new DataView(data);[0,0,0,1,0,0,0,1,0].forEach((n,i)=>v.setFloat32(i*4,n,true));[0,1,2].forEach((n,i)=>v.setUint16(36+i*2,n,true));return{asset:{version:'2.0'},buffers:[{byteLength:42}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:6}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'},{bufferView:1,componentType:5123,count:3,type:'SCALAR'}],materials:[{pbrMetallicRoughness:{baseColorFactor:[.5,.4,.3,1],metallicFactor:.2,roughnessFactor:.8}}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],nodes:[{name:'triangle',mesh:0,translation:[1,2,3]}],scenes:[{nodes:[0]}],scene:0}}
const binary=()=>{const a=new ArrayBuffer(42),v=new DataView(a);[0,0,0,1,0,0,0,1,0].forEach((n,i)=>v.setFloat32(i*4,n,true));[0,1,2].forEach((n,i)=>v.setUint16(36+i*2,n,true));return a}
test('loads glTF geometry, computes missing normals and maps PBR material',()=>{const json=fixture(),model=new GltfLoader().parse(json,[binary()]);assert.equal(model.entities.length,1);const e=model.entities[0];assert.equal(e.name,'triangle:0');assert.deepEqual([...e.mesh.normals.slice(0,3)],[0,0,1]);assert.equal(e.material.metallicFactor,.2);assert.deepEqual([e.modelMatrix[12],e.modelMatrix[13],e.modelMatrix[14]],[1,2,3])});
test('loads GLB 2 JSON and binary chunks from URL and File',async()=>{const json=fixture();json.buffers[0]={byteLength:42};const text=JSON.stringify(json),j=new TextEncoder().encode(text),jpad=(j.length+3)&~3,b=binary(),bpad=(b.byteLength+3)&~3,total=12+8+jpad+8+bpad,glb=new ArrayBuffer(total),v=new DataView(glb),bytes=new Uint8Array(glb);v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,total,true);v.setUint32(12,jpad,true);v.setUint32(16,0x4e4f534a,true);bytes.fill(0x20,20,20+jpad);bytes.set(j,20);const bo=20+jpad;v.setUint32(bo,bpad,true);v.setUint32(bo+4,0x004e4942,true);bytes.set(new Uint8Array(b),bo+8);const loader=new GltfLoader(),model=await loader.load('scene.glb',{baseUrl:'https://assets.test/',fetchImpl:async()=>({ok:true,url:'https://assets.test/scene.glb',arrayBuffer:async()=>glb})}),fileModel=await loader.loadFile(new Blob([glb]));assert.equal(model.entities.length,1);assert.equal(fileModel.entities.length,1)});
test('rejects unsupported sparse accessors and malformed asset versions',()=>{const json=fixture();json.accessors[0].sparse={count:1};assert.throws(()=>new GltfLoader().parse(json,[binary()]),/sparse accessor/);assert.throws(()=>new GltfLoader().parse({asset:{version:'1.0'}},[]),/glTF 2/)});

import { normalMatrix3 } from './math3d.js';

test('quarter turn preserves normal orientation under nonuniform scaling',()=>{
  const matrix=normalMatrix3([0,2,0,0,-4,0,0,0,0,0,1,0,0,0,0,1]);
  assert.equal(matrix[1],0.5);
  assert.equal(matrix[3],-0.25);
});

test('loads normalized UVs and embedded image bytes',async()=>{
  const json=fixture();
  const data=new Uint8Array(54);
  data.set(new Uint8Array(binary()));
  data.set([0,0,0,0,255,0,0,0,0,255],44);
  json.buffers[0].byteLength=data.length;
  json.bufferViews.push({buffer:0,byteOffset:44,byteStride:4,byteLength:10});
  json.accessors.push({bufferView:2,componentType:5121,normalized:true,count:3,type:'VEC2'});
  json.meshes[0].primitives[0].attributes.TEXCOORD_0=2;
  json.materials[0].pbrMetallicRoughness.baseColorTexture={index:0};
  json.textures=[{source:0}];
  json.images=[{bufferView:1,mimeType:'image/png'}];
  const model=await new GltfLoader().load({json,binary:data});
  assert.deepEqual([...model.entities[0].mesh.uvs],[0,0,1,0,0,1]);
  assert.equal(model.images.get('gltf-buffer-view:1').size,6);
});

test('rejects out-of-view accessors and out-of-range indices',()=>{
  const json=fixture(),loader=new GltfLoader(),bytes=binary();
  json.bufferViews[0].byteLength=35;
  assert.throws(()=>loader.parse(json,[bytes]),/bounds/);
  new DataView(bytes).setUint16(36,3,true);
  assert.throws(()=>loader.parse(fixture(),[bytes]),/POSITION range/);
});

test('local imports cannot fetch sidecar files',async()=>{
  const json=fixture();
  json.buffers[0].uri='outside.bin';
  await assert.rejects(new GltfLoader().loadFile(new Blob([JSON.stringify(json)])),/self-contained/);
});

import { restoreMaterials } from './model-import.js';
test('worker transfer restores shared immutable material descriptors',()=>{
  const model = new GltfLoader().parse(fixture(),[binary()]);
  const restored = restoreMaterials(structuredClone(model));
  assert.equal(restored.entities[0].material,restored.materials[0]);
  assert.ok(Object.isFrozen(restored.materials[0].baseColorFactor));
});
