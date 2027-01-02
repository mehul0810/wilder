// Apply the gust after yaw so neighboring trees bend in the same world
// direction. The same expression drives shadow and motion passes.
export function canopyWind(gpu) {
  const scalar = gpu ? 'let' : 'float',
    pair = gpu ? 'vec2f' : 'vec2';
  const time = gpu ? 'frame.weather.x' : 'time',
    speed = gpu ? 'frame.weather.y' : 'speed';
  const center = gpu ? 'pose' : 'instPosScale',
    amp = gpu ? 'obj.surface.y' : 'uWindAmp';
  return `
 ${scalar} phase=dot(${center}.xz,${pair}(.13,.17));
 ${scalar} gust=.7+.3*sin(phase*.48+${time}*.62);
 ${scalar} bend=sin(${time}*1.7+phase+position.y*.55);
 ${scalar} flutter=sin(${time}*5.2+position.x*3.+phase*2.);
 ${scalar} strength=max(local.y,0.)*${amp}*${speed}*gust;
 local.x+=strength*(.085*bend+.016*flutter);
 local.z+=strength*.045*sin(${time}*1.3+phase);
 `;
}
