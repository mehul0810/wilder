const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const smooth=t=>t*t*(3-2*t);
function vector(a,b,c,d,t){const out=[];for(let i=0;i<a.length;i++){const p0=a[i],p1=b[i],p2=c[i],p3=d[i],m1=(p2-p0)*.5,m2=(p3-p1)*.5;out.push((2*t**3-3*t*t+1)*p1+(t**3-2*t*t+t)*m1+(-2*t**3+3*t*t)*p2+(t**3-t*t)*m2)}return out}

export class CinematicCamera {
  constructor(keyframes,{loop=false}={}){if(!Array.isArray(keyframes)||keyframes.length<2)throw new Error('A camera track needs at least two keyframes');this.keyframes=keyframes.map(k=>({...k}));this.loop=loop;this.time=0;this.playing=false;this.pose=this.sample(0);this.validate()}
  validate(){for(let i=0;i<this.keyframes.length;i++){const k=this.keyframes[i];if(!Number.isFinite(k.time)||!Array.isArray(k.position)||!Array.isArray(k.target)||k.position.length!==3||k.target.length!==3||!Number.isFinite(k.fov))throw new Error('Keyframes need time, 3D position, 3D target, and fov');if(i&&k.time<=this.keyframes[i-1].time)throw new Error('Keyframe times must increase')}}
  play(){this.playing=true;return this}
  pause(){this.playing=false;return this}
  seek(time){const start=this.keyframes[0].time,end=this.keyframes.at(-1).time,duration=end-start;this.time=this.loop?start+(((time-start)%duration)+duration)%duration:clamp(time,start,end);this.pose=this.sample(this.time);return this.pose}
  update(dt){if(this.playing)this.seek(this.time+Math.max(0,dt));return this.pose}
  sample(time){const frames=this.keyframes,start=frames[0].time,end=frames.at(-1).time,t=this.loop?start+(((time-start)%(end-start)+(end-start))%(end-start)):clamp(time,start,end);let i=0;while(i<frames.length-2&&t>frames[i+1].time)i++;const a=frames[i],b=frames[i+1],u=smooth((t-a.time)/(b.time-a.time)),prev=frames[Math.max(0,i-1)],next=frames[Math.min(frames.length-1,i+2)];return{position:vector(prev.position,a.position,b.position,next.position,u),target:vector(prev.target,a.target,b.target,next.target,u),fov:a.fov+(b.fov-a.fov)*u,time:t}}
}
