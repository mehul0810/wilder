import {skyLutVectors} from './atmosphere.js';
// World-space wave packets outlive the motion that created them. Keep the
// ring on the simulation state so a benchmark cannot overwrite a paused run.
export const packetCount = 6;
export const skyOffset = 44 + 4 * packetCount;
export const frameBytes = 4 * skyOffset + 16 * skyLutVectors;
export const calmWater = new Float32Array(packetCount * 4);
export function emitRipple(state) {
  const t = state.elapsed;
  const trail = (state.trail ??= {
    points: new Float32Array(packetCount * 4),
    next: 0,
    last: -Infinity,
  });
  if (t - trail.last < 0.4 - 1e-6 || Math.abs(state.speed) < 0.35) return;
  const side = trail.next % 2 ? -0.55 : 0.55;
  trail.points.set(
    [
      state.x + side * Math.cos(state.yaw),
      state.z + side * Math.sin(state.yaw),
      t,
      Math.min(1, Math.abs(state.speed) / 5),
    ],
    4 * trail.next,
  );
  trail.next = (trail.next + 1) % packetCount;
  trail.last = t;
}

export function rippleSlopes(gpu, source) {
  const f = gpu ? 'let' : 'float',
    v = gpu ? 'vec2f' : 'vec2';
  return `
 if(d<30.){
 for(${gpu ? 'var' : 'int'} i=0;i<${packetCount};i++){
   ${gpu ? 'let' : 'vec4'} packet=${source}[i];
   ${f} age=t-packet.z;
   if(packet.w<=0. || age<0. || age>=2.4){continue;}
   ${gpu ? 'let' : v} axis=p-packet.xy;
   ${f} radius=length(axis);
   ${f} front=radius-age*1.8;
   if(abs(front)>1.2){continue;}
   ${f} envelope=packet.w*smoothstep(0.,.12,age)*(1.-smoothstep(.4,2.4,age))*
     exp(-4.*front*front)*(1.-smoothstep(18.,30.,d))/sqrt(1.+radius);
   disturbance+=axis/max(.08,radius)*(.094*envelope*sin(12.*front));
   froth=max(froth,.22*envelope);
 }
 }`;
}
