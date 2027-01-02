// Apply the gust after yaw so neighboring trees bend in the same world
// direction. The same expression drives shadow and motion passes.
export function canopyWind(gpu) {
  const scalar = gpu ? 'let' : 'float',
    pair = gpu ? 'vec2f' : 'vec2';
  const time = gpu ? 'frame.weather.x' : 'time',
    speed = gpu ? 'frame.weather.y' : 'speed';
  const center = gpu ? 'pose' : 'instPosScale',
    amp = gpu ? 'obj.surface.y' : 'uWindAmp';
  const hull = gpu ? 'frame.wake' : 'hull';
  return `
 ${scalar} phase=dot(${center}.xz,${pair}(.13,.17));
 ${scalar} gust=.7+.3*sin(phase*.48+${time}*.62);
 ${scalar} bend=sin(${time}*1.7+phase+position.y*.55);
 ${scalar} flutter=sin(${time}*5.2+position.x*3.+phase*2.);
 ${scalar} strength=max(local.y,0.)*${amp}*${speed}*gust;
 ${gpu ? 'let' : pair} away=${center}.xz-${hull}.xy;
 ${scalar} rangeHull=length(away);
 ${scalar} push=(1.-smoothstep(2.,7.5,rangeHull))*smoothstep(.15,3.,length(${hull}.zw))*smoothstep(.21,.31,${amp});
 ${gpu ? 'let' : pair} shift=mix(${pair}(.085*bend+.016*flutter,.045*sin(${time}*1.3+phase)),.115*away/max(rangeHull,.1),push);
 local.x+=strength*shift.x;
 local.z+=strength*shift.y;
 `;
}
