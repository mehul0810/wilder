export const QUALITY_PROFILES=Object.freeze({
  performance:Object.freeze({maxWidth:1920,maxHeight:1080,maxDevicePixelRatio:1.5,minScale:.65,targetFrameMs:16.7}),
  balanced:Object.freeze({maxWidth:2560,maxHeight:1440,maxDevicePixelRatio:2,minScale:.5,targetFrameMs:16.7}),
  ultra:Object.freeze({maxWidth:3840,maxHeight:2160,maxDevicePixelRatio:2,minScale:.5,targetFrameMs:16.7})
});

export class AdaptiveResolution {
  constructor(profile='balanced'){if(!QUALITY_PROFILES[profile])throw new Error(`Unknown quality profile: ${profile}`);this.profile=QUALITY_PROFILES[profile];this.scale=1;this.samples=0}
  update(frameMs){if(!Number.isFinite(frameMs)||frameMs<=0)return false;this.samples++;if(this.samples<30)return false;this.samples=0;const p=this.profile,old=this.scale;if(frameMs>p.targetFrameMs*1.1)this.scale=Math.max(p.minScale,this.scale-.1);else if(frameMs<p.targetFrameMs*.72)this.scale=Math.min(1,this.scale+.05);return old!==this.scale}
  dimensions(cssWidth,cssHeight,devicePixelRatio=1){const p=this.profile,dpr=Math.max(1,Math.min(devicePixelRatio,p.maxDevicePixelRatio));let width=Math.max(1,Math.round(cssWidth*dpr*this.scale)),height=Math.max(1,Math.round(cssHeight*dpr*this.scale));const fit=Math.min(1,p.maxWidth/width,p.maxHeight/height,Math.sqrt((p.maxWidth*p.maxHeight)/(width*height)));width=Math.max(1,Math.floor(width*fit));height=Math.max(1,Math.floor(height*fit));return{width,height,scale:this.scale}}
}
