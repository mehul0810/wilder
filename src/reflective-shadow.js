// Reuse the sun's near depth cascade. One RGBA8 texel stores linear diffuse
// reflectance and an octahedral face normal (two 4-bit components).
export function setReflectiveTarget(gl, target, size, enabled) {
  if (Boolean(target.flux) === enabled || (enabled && target.unsupported))
    return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  const attach = (texture) => {
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    gl.drawBuffers([texture ? gl.COLOR_ATTACHMENT0 : gl.NONE]);
  };
  if (enabled) {
    const texture = gl.createTexture();
    if (texture) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      attach(texture);
    }
    if (
      texture &&
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    ) {
      target.flux = texture;
    } else {
      attach(null);
      gl.deleteTexture(texture);
      target.unsupported = true;
    }
  } else {
    attach(null);
    gl.deleteTexture(target.flux);
    target.flux = null;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

export const captureFragment = `#version 300 es
precision highp float;
in vec3 diffuseColor;
in vec3 surface;
uniform bool capture;
out vec4 reflected;
void main() {
  if (!capture) return;
  // Winding in light space makes this geometric normal face the light.
  vec3 n = cross(dFdx(surface), dFdy(surface));
  n /= max(dot(abs(n),vec3(1.0)),1e-12);
  vec2 oct = n.xy;
  if(n.z < 0.) oct = (1.-abs(oct.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),oct));
  vec2 code = round((oct*.5+.5)*15.);
  reflected = vec4(diffuseColor, dot(code,vec2(1.,16.))/255.);
}`;

export const shadowLighting = `
uniform bool useBounce;
uniform bool softShadows;
uniform sampler2D fluxMap;
uniform mat4 lightToWorld;
uniform vec2 shadowSpan; // full width and depth in metres

// Equal-area golden-angle samples, stable across frames.
vec2 diskPoint(int i, float count) {
  float theta = float(i)*2.39996323;
  return vec2(cos(theta),sin(theta))*sqrt((float(i)+.5)/count);
}
vec3 unpackNormal(float value) {
  float b = round(value*255.);
  vec2 p = vec2(mod(b,16.),floor(b/16.))*(2./15.)-1.;
  vec3 n = vec3(p,1.-abs(p.x)-abs(p.y));
  n.xy -= clamp(-n.z,0.,1.)*mix(vec2(-1.),vec2(1.),step(vec2(0.),n.xy));
  return normalize(n);
}

vec3 incidentBounce(vec3 n) {
  vec2 center = shadowPos0.xy*.5+.5;
  float edge = max(abs(shadowPos0.x),abs(shadowPos0.y));
  if(edge>=.99) return vec3(0.);
  ivec2 size = textureSize(fluxMap,0);
  const float radius = 3.2;
  vec3 sum = vec3(0.);
  for(int i=0;i<16;++i){
    vec2 uv = center + diskPoint(i,16.)*(radius/shadowSpan.x);
    if(any(lessThan(uv,vec2(0.))) || any(greaterThanEqual(uv,vec2(1.)))) continue;
    ivec2 pixel = ivec2(uv*vec2(size));
    float depth = texelFetch(shadowMap0,pixel,0).r;
    if(depth>=1.) continue;
    vec2 snapped = (vec2(pixel)+.5)/vec2(size);
    vec3 source = (lightToWorld*vec4(vec3(snapped,depth)*2.-1.,1.)).xyz;
    vec3 delta = source-worldPosition;
    float d2 = dot(delta,delta);
    vec3 dir = delta*inversesqrt(max(.0001,d2));
    vec4 sampleData = texelFetch(fluxMap,pixel,0);
    float receive = max(0.,dot(n,dir)-.025);
    float emit = max(0.,dot(unpackNormal(sampleData.a),-dir));
    sum += sampleData.rgb * (receive*emit/(d2+.16));
  }
  // Each texel represents projected area, already including the solar cosine.
  return min(vec3(.65),sum*(radius*radius/16.))*(1.-smoothstep(.78,.99,edge));
}

// Contact-hardening shadows. Search a small neighbourhood for blockers,
// then convert receiver separation to a filter radius in shadow texels.
float contactShadow(vec3 uvz, float ndl, float texel) {
  float metres = shadowSpan.x*texel;
  float bias = metres*(.22+.76*(1.-ndl))/shadowSpan.y;
  float separation = 0., count = 0.;
  for(int i=0;i<6;++i){
    float z = textureLod(shadowMap0,uvz.xy+diskPoint(i,6.)*texel*2.,0.).r;
    float gap = uvz.z-z;
    if(gap>2.*bias){separation+=gap;count++;}
  }
  float distanceM = shadowSpan.y*separation/max(count,1.);
  float radius = clamp(.85+distanceM*.012/metres,.85,4.);
  float lit=0.;
  for(int i=0;i<12;++i){
    vec2 offset=diskPoint(i,12.)*texel*radius;
    float z=textureLod(shadowMap0,uvz.xy+offset,0.).r;
    lit += step(uvz.z-bias*max(1.,radius*.65),z);
  }
  return lit/12.;
}
`;
