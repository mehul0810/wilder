// Slopes from the same two wave components as the floating body in life.js.
export const waterOptics = `
fn waterNormal(p:vec2f,t:f32,wind:f32,d:f32)->vec3f{
 let slope=vec2f(.0462*cos(p.x*2.2+t*2.),.0372*cos(p.y*3.1-t*2.4));
 let ripple=vec2f(cos(dot(p,vec2f(8.,3.))+4.*t),sin(dot(p,vec2f(-4.,9.))-5.*t));
 let gradient=slope+.012*min(wind,3.)*ripple*(1.-smoothstep(5.,32.,d));
 return normalize(vec3f(-gradient.x,1.,-gradient.y));
}
fn interfaceReflectance(c:f32)->f32{
 let cosine=clamp(c,0.,1.);
 let transmitted=sqrt(1.-(1.-cosine*cosine)/(1.333*1.333));
 let s=(cosine-1.333*transmitted)/(cosine+1.333*transmitted);
 let p=(1.333*cosine-transmitted)/(1.333*cosine+transmitted);
 return .5*(s*s+p*p);
}`;
