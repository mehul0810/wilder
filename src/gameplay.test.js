import test from 'node:test';
import assert from 'node:assert/strict';
import { Camera2D } from './camera.js';
import { InputManager } from './input.js';

test('camera transforms round-trip at its zoom and center',()=>{
  const camera=new Camera2D({width:800,height:600,x:20,y:40,zoom:2});
  const world={x:15,y:90},screen=camera.worldToScreen(world),again=camera.screenToWorld(screen);
  assert.deepEqual(again,world);assert.deepEqual(camera.worldToScreen({x:20,y:40}),{x:400,y:300});
});

test('input actions map keys, axes and release listeners',()=>{
  const listeners=new Map(),target={addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n)};
  const input=new InputManager(target).bind('right',['d','ArrowRight']).bind('left',['a','ArrowLeft']);
  let prevented=false;listeners.get('keydown')({key:'D',preventDefault(){prevented=true}});
  assert.equal(input.axis('right','left'),1);assert.equal(prevented,true);
  listeners.get('keyup')({key:'d'});assert.equal(input.axis('right','left'),0);
  input.dispose();assert.equal(listeners.size,0);
});
