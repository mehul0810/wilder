// The opaque scene must be copied before sampling. Reading an attached
// texture from its own framebuffer causes a WebGL feedback loop.
export class OpaqueSnapshot {
  constructor(gl) {
    this.gl = gl;
  }
  capture(scene, hdr) {
    const gl = this.gl,
      { width, height } = scene;
    if (this.width !== width || this.height !== height || this.hdr !== hdr) {
      this.dispose();
      Object.assign(this, { width, height, hdr });
      this.fbo = gl.createFramebuffer();
      if (!this.fbo) return false;
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo);
      const attach = (format, attachment, filter) => {
        const tex = gl.createTexture();
        if (!tex) return null;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
        for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
          gl.texParameteri(gl.TEXTURE_2D, param, filter);
        for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
          gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(
          gl.DRAW_FRAMEBUFFER,
          attachment,
          gl.TEXTURE_2D,
          tex,
          0,
        );
        return tex;
      };
      this.color = attach(
        hdr ? gl.RGBA16F : gl.RGBA8,
        gl.COLOR_ATTACHMENT0,
        gl.LINEAR,
      );
      this.depth = attach(
        gl.DEPTH_COMPONENT24,
        gl.DEPTH_ATTACHMENT,
        gl.NEAREST,
      );
      this.ready = !!(
        this.color &&
        this.depth &&
        gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) ===
          gl.FRAMEBUFFER_COMPLETE
      );
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fbo);
    }
    if (!this.ready) return false;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo);
    gl.blitFramebuffer(
      0,
      0,
      width,
      height,
      0,
      0,
      width,
      height,
      gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT,
      gl.NEAREST,
    );
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fbo);
    return true;
  }
  dispose() {
    const gl = this.gl;
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.depth) gl.deleteTexture(this.depth);
    if (this.color) gl.deleteTexture(this.color);
    this.fbo = this.color = this.depth = null;
    this.width = this.height = 0;
    this.ready = false;
  }
}

export const opticsShader = `
uniform sampler2D opaqueColor;
uniform highp sampler2D opaqueDepth;
uniform mat4 opticsVP;
uniform vec4 optics; // transmission, IOR, thickness in metres, clearcoat
uniform vec3 fabric; // sheen, anisotropy, skin wrap
vec3 glazing(vec3 p, vec3 n, vec3 v, vec3 tint, vec3 base) {
  n=faceforward(n,-v,n);
  float facing=clamp(dot(n,v),0.,1.);
  float f0=pow((optics.y-1.)/(optics.y+1.),2.);
  float F=f0+(1.-f0)*pow(1.-facing,5.);
  vec3 r=reflect(-v,n);
  vec3 reflected=radiance(r,0.);
  // Reject off-screen samples and depth discontinuities.
  for(int i=1;i<=18;i++){
    float t=float(i);
    vec4 clip=opticsVP*vec4(p+r*(.055*t*t),1.);
    if(clip.w<=.25)break;
    vec3 q=clip.xyz/clip.w*.5+.5;
    if(any(lessThan(q.xy,vec2(0.)))||any(greaterThan(q.xy,vec2(1.))))break;
    float gap=(q.z-textureLod(opaqueDepth,q.xy,0.).r)*clip.w*clip.w*4.;
    if(gap>0. && gap<.09+.06*t){
      // Refine only a candidate hit, keeping misses at the original cost.
      float lo=.055*(t-1.)*(t-1.), hi=.055*t*t;
      for(int j=0;j<4;j++){
        float mid=(lo+hi)*.5;
        vec4 c=opticsVP*vec4(p+r*mid,1.);
        vec3 uvz=c.xyz/c.w*.5+.5;
        if(uvz.z>textureLod(opaqueDepth,uvz.xy,0.).r){
          hi=mid;
          q=uvz;
        }else lo=mid;
      }
      vec2 edge=min(q.xy,1.-q.xy);
      reflected=mix(reflected,textureLod(opaqueColor,q.xy,0.).rgb,smoothstep(0.,.07,min(edge.x,edge.y)));
      break;
    }
  }
  vec3 ray=refract(-v,n,1./optics.y);
  float path=optics.z/max(.1,abs(dot(ray,n)));
  vec4 back=opticsVP*vec4(p+ray*path,1.);
  vec2 uv=back.xy/back.w*.5+.5;
  vec3 transmitted=textureLod(opaqueColor,uv,0.).rgb*pow(max(tint,vec3(.001)),vec3(path));
  return mix(base,mix(transmitted,reflected,F),optics.x);
}`;
