// Share frame uniforms with the mesh shader. Derive world rays from the
// orthogonal rows of the symmetric perspective view-projection matrix.
export const gpuSky = `
struct SkyVertex {
  @builtin(position) position: vec4f,
  @location(0) ray: vec3f,
}
@vertex fn skyVS(@builtin(vertex_index) i:u32) -> SkyVertex {
  let p = vec2f(select(-1.,3.,i==1u),select(-1.,3.,i==2u));
  let rows = transpose(frame.vp);
  let x = rows[0].xyz;
  let y = rows[1].xyz;
  let ray = rows[3].xyz + x*p.x/dot(x,x) + y*p.y/dot(y,y);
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
@fragment fn skyFS(in:SkyVertex) -> @location(0) vec4f {
  let d=normalize(in.ray);
  let mu=clamp(dot(d,frame.lightDir.xyz),0.,1.);
  var sky=mix(frame.skyHorizon.rgb,frame.skyZenith.rgb,1.-pow(1.-max(d.y,0.),3.6));
  sky+=frame.lightColor.rgb*(smoothstep(.9998,.99997,mu)*5.+.15*pow(mu,18.));
  if(d.y>.02 && frame.weather.w>0.){
    let p=d.xz*2.4/(d.y+.14)+frame.weather.x*vec2f(.013,.006);
    let f=cloudNoise(p)*.62+cloudNoise(p*2.3)*.26+cloudNoise(p*5.7)*.12;
    let coverage=smoothstep(.82-.62*frame.weather.w,1.-.48*frame.weather.w,f);
    let cloud=frame.skyHorizon.rgb*.68+frame.lightColor.rgb*(.14+.35*pow(mu,5.));
    sky=mix(sky,cloud,coverage*smoothstep(.02,.18,d.y));
  }
  let mapped=(sky*(2.51*sky+.03))/(sky*(2.43*sky+.59)+.14);
  return vec4f(pow(clamp(mapped,vec3f(0.),vec3f(1.)),vec3f(1./2.2)),1.);
}
`;
