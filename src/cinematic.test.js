import test from 'node:test';import assert from 'node:assert/strict';
import {CinematicCamera} from './cinematic-camera.js';
import {AdaptiveResolution,QUALITY_PROFILES} from './render-quality.js';
import {createPbrMaterial} from './material.js';
const track=[{time:0,position:[0,0,4],target:[0,0,0],fov:60},{time:2,position:[8,2,6],target:[1,0,0],fov:45},{time:4,position:[10,5,4],target:[0,1,0],fov:50}];
test('cinematic camera samples and seeks a smooth bounded pose',()=>{const c=new CinematicCamera(track);assert.deepEqual(c.seek(0).position,[0,0,4]);const middle=c.seek(1);assert.ok(middle.position[0]>0&&middle.position[0]<8);assert.equal(middle.fov,52.5);assert.equal(c.seek(99).time,4)});
test('cinematic playback advances and loops',()=>{const c=new CinematicCamera(track,{loop:true}).play();assert.equal(c.update(5).time,1);c.pause();assert.equal(c.update(1).time,1)});
test('ultra profile caps output to 4K and adapts scale in bounded steps',()=>{const q=new AdaptiveResolution('ultra');assert.deepEqual(q.dimensions(3840,2160,1),{width:3840,height:2160,scale:1});for(let i=0;i<30;i++)q.update(30);assert.equal(q.scale,.9);assert.ok(q.dimensions(1920,1080,2).width<=3840);assert.ok(q.scale>=QUALITY_PROFILES.ultra.minScale)});
test('PBR material data is immutable and validates glTF-style factors',()=>{const m=createPbrMaterial({baseColorFactor:[.8,.6,.4,1],metallicFactor:.1,roughnessFactor:.7,textures:{baseColor:{uri:'albedo.ktx2',fallbackUri:'albedo.png'}}});assert.equal(m.workflow,'metallic-roughness');assert.equal(m.textures.baseColor.encoding,'srgb');assert.equal(Object.isFrozen(m.textures),true);assert.throws(()=>createPbrMaterial({roughnessFactor:2}),RangeError)});
