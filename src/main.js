import { Canvas2DRenderer, GameEngine, Scene } from './engine.js';
import { Camera2D } from './camera.js';
import { InputManager } from './input.js';
import { CinematicCamera } from './cinematic-camera.js';

const canvas=document.querySelector('#scene'),stats=document.querySelector('#stats');
const graphics={webgpu:!!navigator.gpu,webgl2:!!document.createElement('canvas').getContext('webgl2')};
const scene=new Scene(),playerId=scene.add({kind:'player',x:480,y:270});
const input=new InputManager().bind('right',['d','arrowright']).bind('left',['a','arrowleft']).bind('down',['s','arrowdown']).bind('up',['w','arrowup']);
const camera=new Camera2D({width:960,height:540,x:480,y:270});
const shots=new CinematicCamera([{time:0,position:[480,270,4],target:[480,270,0],fov:60},{time:6,position:[580,245,4],target:[580,245,0],fov:47},{time:12,position:[480,270,4],target:[480,270,0],fov:60}],{loop:true}).play();
scene.addSystem({update(world,dt){const p=world.entities.get(playerId),speed=170;p.x+=input.axis('right','left')*speed*dt;p.y+=input.axis('down','up')*speed*dt;p.x=Math.max(14,Math.min(946,p.x));p.y=Math.max(14,Math.min(526,p.y));const pose=shots.update(dt);camera.x=pose.position[0];camera.y=pose.position[1];camera.zoom=60/pose.fov},dispose(){input.dispose()}});
function draw(ctx,world,_alpha,metrics){ctx.save();ctx.translate(480-camera.x*camera.zoom,270-camera.y*camera.zoom);ctx.scale(camera.zoom,camera.zoom);ctx.fillStyle='#91b86d';ctx.fillRect(0,0,960,540);ctx.fillStyle='#b8cc82';ctx.fillRect(0,355,960,185);ctx.strokeStyle='#d8c99a';ctx.lineWidth=22;ctx.beginPath();ctx.moveTo(0,440);ctx.quadraticCurveTo(360,370,530,470);ctx.quadraticCurveTo(730,540,960,410);ctx.stroke();for(let i=0;i<90;i++){const x=(i*137)%960,y=(i*83)%540;ctx.fillStyle=i%3?'#547f4d':'#e8d98e';ctx.beginPath();ctx.arc(x,y,2+(i%3),0,Math.PI*2);ctx.fill()}const p=world.entities.get(playerId);ctx.fillStyle='#2e4b38';ctx.beginPath();ctx.arc(p.x,p.y,12,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f0c96a';ctx.beginPath();ctx.arc(p.x+3,p.y-3,4,0,Math.PI*2);ctx.fill();ctx.restore();stats.textContent=`${metrics.fps} FPS · render p95 ${metrics.p95.toFixed(2)} ms · ${canvas.width}×${canvas.height} · Canvas 2D · WebGPU API ${graphics.webgpu?'present':'absent'} · WebGL2 ${graphics.webgl2?'present':'absent'}`}
const engine=new GameEngine({scene,renderers:[new Canvas2DRenderer(draw,{quality:'ultra'})]});
await engine.initialize(canvas);engine.start();
