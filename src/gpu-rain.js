// Two vertices per drop, wrapped around the eye in world space. Preserve
// the HDR alpha channel used for surface IDs and reflection masks.
export const rainShader = `
struct Drop {
 @builtin(position) clip:vec4f,
 @location(0) opacity:f32,
}
fn seedDrop(i:f32)->f32{return fract(sin(i)*43758.5453);}
@vertex fn rainVertex(@builtin(vertex_index) vertex:u32)->Drop {
 let id=f32(vertex/2u);
 let t=frame.weather.x;
 let velocity=vec3f(frame.weather.y*4.5,-26.-10.*seedDrop(id*5.1),0.);
 let size=vec3f(90.,42.,90.);
 let seed=vec3f(seedDrop(id*1.17)-.5,seedDrop(id*2.31),seedDrop(id*3.73)-.5);
 let delta=(fract(seed+(velocity*t-frame.eye.xyz)/size)-vec3f(.5,.35,.5))*size;
 let head=f32(vertex%2u);
 let point=frame.eye.xyz+delta+velocity*(head*.008);
 var clip=frame.vp*vec4f(point,1.);
 clip.z=(clip.z+clip.w)*.5;
 return Drop(clip,(.1+.32*head)*(1.-smoothstep(18.,48.,length(delta))));
}
@fragment fn rainFragment(drop:Drop)->@location(0) vec4f {
 return vec4f(.72,.82,.92,drop.opacity);
}`;

export async function rainPass(device, module, frame) {
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'rainVertex' },
    primitive: { topology: 'line-list' },
    depthStencil: {
      format: 'depth24plus',
      depthWriteEnabled: false,
      depthCompare: 'less',
    },
    fragment: {
      module,
      entryPoint: 'rainFragment',
      targets: [
        {
          format: 'rgba16float',
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'zero', dstFactor: 'one' },
          },
        },
      ],
    },
  });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: frame } }],
  });
  return (pass, amount) => {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind);
    pass.draw(2 * Math.round(1200 * Math.min(1, amount)));
  };
}
