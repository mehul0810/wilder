// Diffuse wrap is normalized over the sphere for each colour channel.
// Red extends farther across the skin terminator than green and blue.
// Keep specular reflection separate and attenuate both lobes in shadow.
export function scattering(gpu) {
  const v = gpu ? 'vec3f' : 'vec3';
  const decl = gpu ? 'let' : v;
  const scalar = gpu ? 'let' : 'float';
  const skin = gpu ? 'obj.fabric.z' : 'fabric.z';
  const leaf = gpu ? 'obj.fabric.w' : 'uFoliageWrap';
  const sun = gpu ? 'frame.lightColor.rgb' : 'effLightColor';
  const shadow = gpu ? 'lit' : 'sh';
  const out = gpu ? 'col' : 'color';
  const metal = gpu ? 'mr.y' : 'metal';
  return `
  if(${skin}>0. || ${leaf}>0.){
    ${scalar} cosine=dot(N,L);
    ${decl} wrap=${v}(.48,.24,.15);
    ${decl} transmitted=max(${v}(cosine)+wrap,${v}(0.))/((1.+wrap)*(1.+wrap));
    ${scalar} forward=pow(clamp(dot(V,-L),0.,1.),4.);
    ${scalar} thickness=clamp(albedo.g*4.,0.,1.);
    ${decl} leafLight=mix(${v}(.28,.45,.18),${v}(.86,1.,.53),thickness)*max(-cosine,0.)*(.32+.68*forward);
    ${decl} deltaLight=${skin}*(transmitted-${v}(max(0.,cosine)))+
      ${leaf}*(leafLight-.12*max(0.,cosine));
    ${out}+=albedo*(1.-${metal})*deltaLight*${sun}*${shadow}/3.14159;
  }`;
}
