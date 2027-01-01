export const lighting = `
const float PI=3.14159265;
uniform sampler2D panorama;
uniform bool hasPanorama;

vec3 radiance(vec3 d,float level){
  if(!hasPanorama)return mix(vec3(.04,.05,.07),vec3(.36,.5,.7),d.y*.5+.5);
  vec2 uv=vec2(.5+atan(d.z,d.x+1e-8)/(2.*PI),.5-asin(clamp(d.y,-1.,1.))/PI);
  return textureLod(panorama,uv,level).rgb;
}

// Cook-Torrance with GGX distribution, correlated Smith visibility and Schlick Fresnel.
vec3 shade(vec3 N,vec3 V,vec3 L,vec3 albedo,float metal,float rough,float shadow){
  vec3 H=normalize(V+L);
  float nv=max(dot(N,V),.001), nl=max(dot(N,L),0.);
  float nh=clamp(dot(N,H),0.,1.), vh=clamp(dot(V,H),0.,1.);
  rough=clamp(rough,.06,1.);
  float a2=rough*rough*rough*rough;
  float d=nh*nh*(a2-1.)+1.;
  float D=a2/(PI*d*d);
  float G=.5/max(nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2),1e-6);
  vec3 f0=mix(vec3(.04),albedo,metal);
  vec3 F=f0+(1.-f0)*pow(1.-vh,5.);
  vec3 diffuse=albedo*(1.-metal);
  vec3 direct=((1.-F)*diffuse/PI+D*G*F)*vec3(2.7,2.45,2.05)*nl*shadow;
  // Analytic approximation to the integrated split-sum environment BRDF.
  vec4 r=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
  float a004=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y;
  vec2 ab=vec2(-1.04,1.04)*a004+r.zw;
  vec3 specWeight=clamp(f0*ab.x+ab.y,0.,1.);
  return direct+(1.-specWeight)*diffuse*radiance(N,6.)+
    specWeight*radiance(reflect(-V,N),rough*5.);
}
`;
