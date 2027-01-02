import {atmosphereShader} from './atmosphere.js';
// Remove temporal projection jitter from the basis before unprojecting.
// Clip w is positive view depth, so the returned ray has forward component 1.
export const viewRay = `
fn viewRay(vp:mat4x4f,ndc:vec2f)->vec3f{
  let rows=transpose(vp);
  let forward=rows[3].xyz;
  let offset=vec2f(dot(rows[0].xyz,forward),dot(rows[1].xyz,forward));
  let x=rows[0].xyz-forward*offset.x;
  let y=rows[1].xyz-forward*offset.y;
  return forward+x*(ndc.x-offset.x)/dot(x,x)+y*(ndc.y-offset.y)/dot(y,y);
}`;
export const gpuSky = `
${viewRay}
${atmosphereShader(true)}
struct SkyVertex {
  @builtin(position) position: vec4f,
  @location(0) ray: vec3f,
}
@vertex fn skyVS(@builtin(vertex_index) i:u32) -> SkyVertex {
  let p = vec2f(select(-1.,3.,i==1u),select(-1.,3.,i==2u));
  let ray = viewRay(frame.vp,p);
  return SkyVertex(vec4f(p,1.,1.),ray);
}
fn skyHash(p:vec2f) -> f32 {
  let q = fract(p*vec2f(.1031,.11369));
  let r = q+dot(q,q.yx+19.19);
  return fract(r.x*r.y);
}
fn cloudNoise(p:vec2f) -> f32 {
  let b=floor(p);
  let t=smoothstep(vec2f(0.),vec2f(1.),fract(p));
  return mix(mix(skyHash(b),skyHash(b+vec2f(1.,0.)),t.x),
             mix(skyHash(b+vec2f(0.,1.)),skyHash(b+1.),t.x),t.y);
}
// Negative weather.w selects the volume path. Absolute value is coverage.
fn density(p:vec3f,cover:f32)->f32{
 let h=(p.y-220.)/120.;
 let q=(p.xz+frame.weather.x*vec2f(3.,1.2))*.004;
 let field=.65*cloudNoise(q)+.25*cloudNoise(q*2.6+h)+.1*cloudNoise(q*6.3-2.*h);
 return smoothstep(0.,.25,h)*(1.-smoothstep(.55,1.,h))*smoothstep(.83-.56*cover,.98-.4*cover,field);
}
fn volumeSky(bg:vec3f,d:vec3f,mu:f32)->vec3f{
 let eye=frame.eye.xyz;
 let start=max(0.,(220.-eye.y)/d.y);
 let stepSize=((340.-eye.y)/d.y-start)/12.;
 let phase=.6975/pow(1.3025-1.1*mu,1.5);
 var trans=1.;
 var sum=vec3f(0.);
 for(var i=0;i<12;i++){
   let p=eye+d*(start+(f32(i)+.5)*stepSize);
   let rho=density(p,-frame.weather.w);
   if(rho<=.001){continue;}
   let absorbed=1.-exp(-rho*.035*stepSize);
   let ds=min(80.,(340.-p.y)/max(.12,frame.lightDir.y)/3.);
   var tau=0.;
   for(var j=0;j<3;j++){
     tau+=density(p+frame.lightDir.xyz*((f32(j)+.5)*ds),-frame.weather.w);
   }
   let sun=exp(-.035*ds*tau);
   sum+=trans*absorbed*(frame.skyHorizon.rgb*.42+frame.lightColor.rgb*phase*sun*.22);
   trans*=1.-absorbed;
   if(trans<.01){break;}
 }
 return mix(bg,sum+bg*trans,smoothstep(.025,.16,d.y));
}
@fragment fn skyFS(in:SkyVertex) -> @location(0) vec4f {
  let d=normalize(in.ray);
  let mu=clamp(dot(d,frame.lightDir.xyz),0.,1.);
  var sky=mix(frame.skyHorizon.rgb,frame.skyZenith.rgb,1.-pow(1.-max(d.y,0.),3.6));
  sky=skyRadiance(d,sky+frame.lightColor.rgb*.15*pow(mu,18.));
  sky+=solarDisc(mu,frame.lightColor.rgb*smoothstep(.9998,.99997,mu)*5.);
  if(d.y>.025 && frame.weather.w < -.01 && frame.eye.y<340.){
    sky=volumeSky(sky,d,dot(d,frame.lightDir.xyz));
  }
  if(d.y>.02 && frame.weather.w>0.){
    let p=d.xz*2.4/(d.y+.14)+frame.weather.x*vec2f(.013,.006);
    let f=cloudNoise(p)*.62+cloudNoise(p*2.3)*.26+cloudNoise(p*5.7)*.12;
    let coverage=smoothstep(.82-.62*frame.weather.w,1.-.48*frame.weather.w,f);
    let cloud=frame.skyHorizon.rgb*.68+frame.lightColor.rgb*(.14+.35*pow(mu,5.));
    sky=mix(sky,cloud,coverage*smoothstep(.02,.18,d.y));
  }
  return vec4f(sky,1.);
}
`;
