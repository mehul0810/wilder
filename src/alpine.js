// Project across tilted bedding planes, so cliff detail survives near-vertical
// slopes. Suppress individual seams once their spacing falls below two pixels.
export function bedrock(gpu) {
  const scalar = gpu ? 'let' : 'float';
  const vec = gpu ? 'vec3f' : 'vec3';
  const noise = gpu ? 'cloudNoise' : 'skyNoise';
  const pos = gpu ? 'p' : 'worldPosition';
  const size = gpu ? 'worldPixel' : 'max(length(dx),length(dy))';
  return `
    ${scalar} fold = dot(${pos},${vec}(.28,.91,-.17)) + 2.4*${noise}(${pos}.xz*.09);
    ${scalar} joints = abs(fract(fold*.38)-.5);
    ${scalar} widthM = clamp(.38*${size},.012,.23);
    ${scalar} seam = (1.-smoothstep(.0,widthM,joints))*(.012/widthM);
    ${scalar} ledge = smoothstep(.14,.35,slope);
    ${scalar} band = sin(fold*2.3876)*(1.-smoothstep(.4,1.3,${size}));
    granite *= 1.+ledge*(.14*band-.55*seam);
    N = normalize(N+${vec}(.025,.12,-.04)*ledge*band);
  `;
}
