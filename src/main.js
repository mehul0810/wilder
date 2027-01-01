import { Canvas2DRenderer, GameEngine, Scene } from './engine.js';

const canvas=document.querySelector('#scene'),stats=document.querySelector('#stats'),keys=new Set();
const graphics={webgpu:!!navigator.gpu,webgl2:!!document.createElement('canvas').getContext('webgl2')};
const scene=new Scene(),playerId=scene.add({kind:'player',x:480,y:270});
addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key))e.preventDefault();keys.add(e.key.toLowerCase())});
addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
scene.addSystem({update(world,dt){const p=world.entities.get(playerId),speed=170;p.x+=((keys.has('d')||keys.has('arrowright'))-(keys.has('a')||keys.has('arrowleft')))*speed*dt;p.y+=((keys.has('s')||keys.has('arrowdown'))-(keys.has('w')||keys.has('arrowup')))*speed*dt;p.x=Math.max(14,Math.min(946,p.x));p.y=Math.max(14,Math.min(526,p.y))}});
function draw(ctx,world,_alpha,metrics){ctx.fillStyle='#91b86d';ctx.fillRect(0,0,960,540);ctx.fillStyle='#b8cc82';ctx.fillRect(0,355,960,185);ctx.strokeStyle='#d8c99a';ctx.lineWidth=22;ctx.beginPath();ctx.moveTo(0,440);ctx.quadraticCurveTo(360,370,530,470);ctx.quadraticCurveTo(730,540,960,410);ctx.stroke();for(let i=0;i<90;i++){const x=(i*137)%960,y=(i*83)%540;ctx.fillStyle=i%3?'#547f4d':'#e8d98e';ctx.beginPath();ctx.arc(x,y,2+(i%3),0,Math.PI*2);ctx.fill()}const p=world.entities.get(playerId);ctx.fillStyle='#2e4b38';ctx.beginPath();ctx.arc(p.x,p.y,12,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f0c96a';ctx.beginPath();ctx.arc(p.x+3,p.y-3,4,0,Math.PI*2);ctx.fill();stats.textContent=`${metrics.fps} FPS · render p95 ${metrics.p95.toFixed(2)} ms · Canvas 2D · WebGPU API ${graphics.webgpu?'present':'absent'} · WebGL2 ${graphics.webgl2?'present':'absent'}`}
const engine=new GameEngine({scene,renderers:[new Canvas2DRenderer(draw)]});
await engine.initialize(canvas);engine.start();
