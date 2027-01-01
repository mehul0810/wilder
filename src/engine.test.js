import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine, Scene } from './engine.js';

test('engine selects first renderer that initializes', async () => {
  const seen=[];
  const failed={name:'webgpu',async initialize(){seen.push('webgpu');throw Error('adapter missing')},dispose(){seen.push('dispose webgpu')}};
  const good={name:'webgl2',async initialize(){seen.push('webgl2')},render(){},dispose(){seen.push('dispose webgl2')}};
  const engine=new GameEngine({renderers:[good,failed]});
  assert.equal(await engine.initialize({}), 'webgl2');
  assert.deepEqual(seen,['webgpu','dispose webgpu','webgl2']);
  engine.dispose(); assert.equal(engine.state,'disposed');
  assert.equal(seen.at(-1),'dispose webgl2');
});

test('scene updates systems and removes entities', () => {
  const scene=new Scene();let calls=0;
  const id=scene.add({x:1});scene.addSystem({update(s,dt){calls++;s.entities.get(id).x+=dt}});
  scene.update(.5);assert.equal(calls,1);assert.equal(scene.entities.get(id).x,1.5);
  assert.equal(scene.remove(id),true);assert.equal(scene.remove(id),false);
});
