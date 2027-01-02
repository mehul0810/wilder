// A bounded room with downward-facing disk emitters and horizontal shadow
// proxies. Position/radius (metres), RGB radiance and blocker half extents
// share a vec4 layout across both APIs. No additional render targets.
const maxLights = 6,
  maxBoxes = 8,
  base = 2 + 2 * maxLights;
export const emptyRoom = new Float32Array((base + 2 * maxBoxes) * 4);
export function lightRoom(center, half, lights, boxes) {
  if (lights.length > maxLights || boxes.length > maxBoxes)
    throw RangeError('Room lighting budget exceeded');
  function vector(v, positive = false) {
    if (
      v.length !== 3 ||
      !v.every((n) => Number.isFinite(n) && (!positive || n > 0))
    )
      throw RangeError('Invalid room parameters');
    return v;
  }
  const data = emptyRoom.slice();
  data.set([...vector(center), lights.length]);
  data.set([...vector(half, true), boxes.length], 4);
  lights.forEach(({ position, radius, radiance }, i) => {
    if (
      !Number.isFinite(radius) ||
      radius <= 0 ||
      vector(radiance).some((c) => c < 0)
    )
      throw RangeError('Invalid disk light');
    data.set([...vector(position), radius], 8 + i * 8);
    data.set(radiance, 12 + i * 8);
  });
  boxes.forEach(({ position, half }, i) => {
    data.set(vector(position), base * 4 + 8 * i);
    data.set(vector(half, true), base * 4 + 8 * i + 4);
  });
  return data;
}
export const loungeCenter = [0.85, 1.81, -4.61];
export const loungeHalf = [3.79, 1.515, 3.03];
export const ceilingLights = [-1.5, 0.1, 1.7].map((x) => ({
  position: [x, 2.63, -5],
  radius: 0.265,
  radiance: [30, 16, 6.6],
}));

// Disk solid angle approximation, GGX lobe broadened by angular radius.
// Project each receiver-to-emitter segment onto a blocker plane. The
// penumbra grows with distance from the blocker.
export const roomGL = `
uniform vec4 room[30];
bool sheltered(vec3 p){
 return room[1].x>0.&&all(lessThan(abs(p-room[0].xyz),room[1].xyz));
}
// Intersect the reflected ray with the room envelope, then sample the
// directional probe from its center. Rough surfaces approach the face mean.
vec3 roomRadiance(vec3 p,vec3 r,float rough,vec3 fallback){
 if(!sheltered(p)||probes[1].x<=0.)return fallback;
 vec3 local=p-room[0].xyz;
 vec3 t=(room[1].xyz-sign(r)*local)/max(abs(r),vec3(.00001));
 vec3 d=normalize(local+r*min(t.x,min(t.y,t.z)));
 vec3 sharp=probes[d.x>=0.?26:27].rgb*d.x*d.x+probes[d.y>=0.?28:29].rgb*d.y*d.y+probes[d.z>=0.?30:31].rgb*d.z*d.z;
 vec3 mean=(probes[26]+probes[27]+probes[28]+probes[29]+probes[30]+probes[31]).rgb/6.;
 vec3 result=mix(sharp,mean,rough*rough);
 return mix(fallback,result,.8);
}
vec3 roomDiffuse(vec3 p){
 vec3 f=clamp((p-room[0].xyz)/room[1].xyz*.625+.5,0.,1.);
 vec3 low=mix(mix(probes[32],probes[33],f.x),mix(probes[34],probes[35],f.x),f.y).rgb;
 vec3 high=mix(mix(probes[36],probes[37],f.x),mix(probes[38],probes[39],f.x),f.y).rgb;
 return mix(low,high,f.z);
}
float contact(vec3 p,vec3 n){
 float a=1.;
 for(int i=0;i<int(room[1].w);i++){
   vec3 d=room[14+2*i].xyz-p;
   vec3 e=room[15+2*i].xyz;
   vec3 v=d-clamp(d,-e,e);
   float facing=clamp(dot(d,n)/max(.02,dot(abs(n),e)),0.,1.);
   a*=1.-.8*facing*(1.-smoothstep(.0,.48,length(v)));
 }
 return a;
}
vec3 diskLighting(vec3 p,vec3 n,vec3 v,vec3 albedo,float rough,float metal){
 vec3 sum=vec3(0.);
 for(int i=0;i<int(room[0].w);i++){
   vec4 light=room[2+2*i];
   vec3 d=light.xyz-p;
   if(d.y<=.001)continue;
   float d2=max(dot(d,d),.00001);
   vec3 l=d*inversesqrt(d2);
   float nl=max(dot(n,l),0.);
   if(nl<=0.)continue;
   float visibility=1.;
   for(int j=0;j<int(room[1].w);j++){
     vec3 c=room[14+j*2].xyz-p;
     float t=c.y/d.y;
     if(t<=0.||t>=1.)continue;
     vec2 gap=abs(c.xz-t*d.xz)-room[15+j*2].xz;
     float blur=.012+t*light.w;
     visibility*=smoothstep(-blur,blur,max(gap.x,gap.y));
   }
   float omega=light.w*light.w/(d2+light.w*light.w);
   vec3 h=normalize(l+v);
   float nh=clamp(dot(n,h),0.,1.);
   float a2=clamp(rough*rough*rough*rough+.5*omega,.002,1.);
   float den=nh*nh*(a2-1.)+1.;
   float nv=max(.001,dot(n,v));
   float g=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
   vec3 f0=mix(vec3(.04),albedo,metal);
   vec3 f=f0+(1.-f0)*pow(1.-clamp(dot(v,h),0.,1.),5.);
   sum+=room[3+2*i].xyz*visibility*omega*l.y*nl*((1.-f)*albedo*(1.-metal)+f*g*a2/(den*den));
 }
 return sum;
}`;

export const roomGPU = `
@group(0) @binding(3) var<uniform> room:array<vec4f,30>;
fn sheltered(p:vec3f)->bool{
 return room[1].x>0.&&all(abs(p-room[0].xyz)<room[1].xyz);
}
fn roomRadiance(p:vec3f,r:vec3f,rough:f32,fallback:vec3f)->vec3f{
 if(!sheltered(p)||probes[1].x<=0.){return fallback;}
 let local=p-room[0].xyz;
 let t=(room[1].xyz-sign(r)*local)/max(abs(r),vec3f(.00001));
 let d=normalize(local+r*min(t.x,min(t.y,t.z)));
 let sharp=probes[select(27,26,d.x>=0.)].rgb*d.x*d.x+probes[select(29,28,d.y>=0.)].rgb*d.y*d.y+probes[select(31,30,d.z>=0.)].rgb*d.z*d.z;
 let mean=(probes[26]+probes[27]+probes[28]+probes[29]+probes[30]+probes[31]).rgb/6.;
 let result=mix(sharp,mean,rough*rough);
 return mix(fallback,result,.8);
}
fn roomDiffuse(p:vec3f)->vec3f{
 let f=clamp((p-room[0].xyz)/room[1].xyz*.625+.5,vec3f(0.),vec3f(1.));
 let low=mix(mix(probes[32],probes[33],f.x),mix(probes[34],probes[35],f.x),f.y).rgb;
 let high=mix(mix(probes[36],probes[37],f.x),mix(probes[38],probes[39],f.x),f.y).rgb;
 return mix(low,high,f.z);
}
fn contact(p:vec3f,n:vec3f)->f32{
 var a:f32=1.;
 for(var i=0;i<i32(room[1].w);i++){
   var d:vec3f=room[14+2*i].xyz-p;
   var e:vec3f=room[15+2*i].xyz;
   var v:vec3f=d-clamp(d,-e,e);
   var facing:f32=clamp(dot(d,n)/max(.02,dot(abs(n),e)),0.,1.);
   a*=1.-.8*facing*(1.-smoothstep(.0,.48,length(v)));
 }
 return a;
}
fn diskLighting(p:vec3f,n:vec3f,v:vec3f,albedo:vec3f,rough:f32,metal:f32)->vec3f{
 var sum:vec3f=vec3f(0.);
 for(var i=0;i<i32(room[0].w);i++){
   var light:vec4f=room[2+2*i];
   var d:vec3f=light.xyz-p;
   if(d.y<=.001){continue;}
   var d2:f32=max(dot(d,d),.00001);
   var l:vec3f=d*inverseSqrt(d2);
   var nl:f32=max(dot(n,l),0.);
   if(nl<=0.){continue;}
   var visibility:f32=1.;
   for(var j=0;j<i32(room[1].w);j++){
     var c:vec3f=room[14+j*2].xyz-p;
     var t:f32=c.y/d.y;
     if(t<=0.||t>=1.){continue;}
     var gap:vec2f=abs(c.xz-t*d.xz)-room[15+j*2].xz;
     var blur:f32=.012+t*light.w;
     visibility*=smoothstep(-blur,blur,max(gap.x,gap.y));
   }
   var omega:f32=light.w*light.w/(d2+light.w*light.w);
   var h:vec3f=normalize(l+v);
   var nh:f32=clamp(dot(n,h),0.,1.);
   var a2:f32=clamp(rough*rough*rough*rough+.5*omega,.002,1.);
   var den:f32=nh*nh*(a2-1.)+1.;
   var nv:f32=max(.001,dot(n,v));
   var g:f32=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
   var f0:vec3f=mix(vec3f(.04),albedo,metal);
   var f:vec3f=f0+(1.-f0)*pow(1.-clamp(dot(v,h),0.,1.),5.);
   sum+=room[3+2*i].xyz*visibility*omega*l.y*nl*((1.-f)*albedo*(1.-metal)+f*g*a2/(den*den));
 }
 return sum;
}`;
