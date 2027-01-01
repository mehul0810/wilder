import test from 'node:test';import assert from 'node:assert/strict';import {lookAt,normalMatrix3,perspective,transform} from './math3d.js';import {sphereMesh} from './mesh.js';
test('perspective matrix uses finite perspective terms',()=>{const p=perspective(60,16/9);assert.ok(p[0]>0&&p[5]>0&&p[11]===-1&&p.every(Number.isFinite))});
test('look-at matrix places camera eye at view origin',()=>{const m=lookAt([2,3,4],[0,0,0]);const x=m[0]*2+m[4]*3+m[8]*4+m[12],y=m[1]*2+m[5]*3+m[9]*4+m[13],z=m[2]*2+m[6]*3+m[10]*4+m[14];assert.ok(Math.abs(x)<1e-6&&Math.abs(y)<1e-6&&Math.abs(z)<1e-6)});
test('procedural sphere mesh has consistent finite buffers',()=>{const m=sphereMesh(8,12);assert.equal(m.positions.length,m.normals.length);assert.equal(m.positions.length/3,9*13);assert.ok(m.indices.length===8*12*6&&m.normals.every(Number.isFinite))});
test('model transform preserves translation and scale',()=>{const m=transform([1,2,3],[4,5,6]);assert.deepEqual([m[0],m[5],m[10],m[12],m[13],m[14]],[4,5,6,1,2,3])});
test('normal matrix corrects nonuniform scale',()=>{const m=normalMatrix3(transform([0,0,0],[2,4,8]));assert.deepEqual([...m],[.5,0,0,0,.25,0,0,0,.125])});
