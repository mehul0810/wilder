// Same-frame max-depth hierarchy. Each workgroup reduces a 16x16 block
// into sixteen 4x4 maxima and one coarse maximum. Missing pixels are sky.
export function pyramidSize(w, h) {
  return Math.ceil(w / 16) * Math.ceil(h / 16) * 17 * 4;
}
const reduce = `
@group(0) @binding(0) var depth:texture_depth_2d;
@group(0) @binding(1) var<storage,read_write> levels:array<f32>;
var<workgroup> local:array<f32,16>;
@compute @workgroup_size(4,4)
fn build(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) i:u32,
         @builtin(global_invocation_id) id:vec3u){
  let size=textureDimensions(depth);
  let base=17u*(group.y*((size.x+15u)/16u)+group.x);
  var z=0.;
  for(var y=0u;y<4u;y++){
    for(var x=0u;x<4u;x++){
      let p=id.xy*4u+vec2u(x,y);
      if(any(p>=size)){z=1.;}
      else{z=max(z,textureLoad(depth,p,0));}
    }
  }
  levels[base+i]=z;
  local[i]=z;
  workgroupBarrier();
  if(i==0u){
    for(var j=1u;j<16u;j++){z=max(z,local[j]);}
    levels[base+16u]=z;
  }
}`;

export const depthTest = `
@group(1) @binding(0) var depth:texture_depth_2d;
@group(1) @binding(1) var<storage,read> levels:array<f32>;
fn hidden(center:vec4f,r:f32)->bool{
  let clip=vp*center;
  let rows=transpose(vp);
  let spread=r*vec4f(length(rows[0].xyz),length(rows[1].xyz),length(rows[2].xyz),length(rows[3].xyz));
  let nearW=clip.w-spread.w;
  if(nearW<=0. || clip.z-spread.z<=-nearW){return false;}
  // Bound the perspective divide over the whole enclosing sphere.
  let ndc=clip.xyz/clip.w;
  let extent=(spread.xyz+abs(ndc)*spread.w)/nearW;
  let nearest=.5*(ndc.z-extent.z+1.)-.0001;
  if(nearest<=0.){return false;}
  let size=textureDimensions(depth);
  let uv=ndc.xy*vec2f(.5,-.5)+.5;
  let a=max(vec2f(0.),floor((uv-.5*extent.xy)*vec2f(size))-1.);
  let b=min(vec2f(size)-1.,ceil((uv+.5*extent.xy)*vec2f(size))+1.);
  if(any(a>b) || any(b-a>vec2f(48.))){return false;}
  let stride=select(4u,16u,any(b-a>vec2f(12.)));
  let lo=vec2u(a)/stride;
  let hi=vec2u(b)/stride;
  for(var y=lo.y;y<=hi.y;y++){
    for(var x=lo.x;x<=hi.x;x++){
      let block=vec2u(x,y)*stride/16u;
      let base=17u*(block.y*((size.x+15u)/16u)+block.x);
      let index=select((y%4u)*4u+x%4u,16u,stride==16u);
      if(nearest<=levels[base+index]){return false;}
    }
  }
  return true;
}`;

export class DepthHierarchy {
  constructor(device, cullCode) {
    this.device = device;
    const pipeline = (code, entryPoint) =>
      device.createComputePipeline({
        layout: 'auto',
        compute: { module: device.createShaderModule({ code }), entryPoint },
      });
    this.reduce = pipeline(reduce, 'build');
    this.cull = pipeline(cullCode, 'main');
  }
  build(encoder, depth) {
    if (this.depth !== depth) {
      this.destroy();
      this.depth = depth;
      this.levels = this.device.createBuffer({
        size: pyramidSize(depth.width, depth.height),
        usage: GPUBufferUsage.STORAGE,
      });
      const entries = [
        { binding: 0, resource: depth.createView() },
        { binding: 1, resource: { buffer: this.levels } },
      ];
      this.output = this.device.createBindGroup({
        layout: this.reduce.getBindGroupLayout(0),
        entries,
      });
      this.input = this.device.createBindGroup({
        layout: this.cull.getBindGroupLayout(1),
        entries,
      });
    }
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.reduce);
    pass.setBindGroup(0, this.output);
    pass.dispatchWorkgroups(
      Math.ceil(depth.width / 16),
      Math.ceil(depth.height / 16),
    );
    pass.end();
  }
  destroy() {
    this.levels?.destroy();
    this.depth = null;
  }
}
