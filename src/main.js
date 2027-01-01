import { FixedStepLoop, detectGraphics } from './runtime.js';
const canvas = document.querySelector('#scene'), ctx = canvas.getContext('2d'), stats = document.querySelector('#stats');
const keys = new Set(), player = { x: 480, y: 270 }, graphics = detectGraphics();
addEventListener('keydown', e => { if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)) e.preventDefault(); keys.add(e.key.toLowerCase()); });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
function update(dt) { const speed = 170; player.x += ((keys.has('d')||keys.has('arrowright'))-(keys.has('a')||keys.has('arrowleft')))*speed*dt; player.y += ((keys.has('s')||keys.has('arrowdown'))-(keys.has('w')||keys.has('arrowup')))*speed*dt; player.x=Math.max(14,Math.min(946,player.x)); player.y=Math.max(14,Math.min(526,player.y)); }
function render() { ctx.fillStyle='#91b86d'; ctx.fillRect(0,0,960,540); ctx.fillStyle='#b8cc82'; ctx.fillRect(0,355,960,185); ctx.strokeStyle='#d8c99a'; ctx.lineWidth=22; ctx.beginPath(); ctx.moveTo(0,440);ctx.quadraticCurveTo(360,370,530,470);ctx.quadraticCurveTo(730,540,960,410);ctx.stroke();
 for(let i=0;i<90;i++){const x=(i*137)%960,y=(i*83)%540;ctx.fillStyle=i%3?'#547f4d':'#e8d98e';ctx.beginPath();ctx.arc(x,y,2+(i%3),0,Math.PI*2);ctx.fill();}
 ctx.fillStyle='#2e4b38';ctx.beginPath();ctx.arc(player.x,player.y,12,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f0c96a';ctx.beginPath();ctx.arc(player.x+3,player.y-3,4,0,Math.PI*2);ctx.fill(); const m=loop.metrics(); stats.textContent=`${m.fps} FPS · render p95 ${m.p95.toFixed(2)} ms · ${graphics.preferred}`; }
const loop = new FixedStepLoop({ update, render }); loop.start();
