// RGBA8 physical cache. The first 7 scanlines hold the indirection
// table (20 materials × 84 entries). Zero selects the coarser mip.
// Each 32² tile has a one-texel periodic border for bilinear filtering.
export const pitch = 34,
  columns = 8,
  capacity = 64,
  header = 7,
  width = columns * pitch,
  height = header + pitch * 8;
const offsets = [0, 4, 20];
export function address(id, level, x, y) {
  const n = 2 << level;
  return id * 84 + offsets[level] + y * n + x;
}
export function tilePixels({ id, level, x, y }) {
  const n = 32 * (2 << level);
  const pixels = new Uint8Array(pitch * pitch * 4);
  let i = 0;
  for (let v = -1; v <= 32; v++)
    for (let u = -1; u <= 32; u++) {
      const a = (x * 32 + u + n) % n,
        b = (y * 32 + v + n) % n;
      const px = ((a + 0.5) * 128) / n,
        py = ((b + 0.5) * 128) / n;
      const row = Math.floor(py / 5);
      const seam = py % 5 < 0.53 || (px + (row % 2) * 6) % 12 < 0.5;
      const glass = px % 64 > 10 && px % 64 < 53 && py > 21 && py < 89;
      const grain =
        ((Math.imul(a + id * 71, 1597334677) ^ Math.imul(b, 3812015801)) >>>
          24) /
          255 -
        0.5;
      const drip =
        Math.max(0, Math.sin(px * 0.95 + id)) ** 6 *
        Math.max(0, 1 - Math.abs(py - 90) / 24);
      // R modulates the fallback albedo, G modulates roughness.
      pixels[i++] = glass
        ? 128 + grain * 5
        : 132 + grain * 19 - (seam ? 31 : 0) - drip * 22;
      pixels[i++] = glass ? 47 : seam ? 246 : 191 + grain * 18;
      pixels[i++] = 0;
      pixels[i++] = 255;
    }
  return pixels;
}
export class TileCache {
  constructor() {
    this.slots = new Map();
    this.table = new Uint8Array(width * header * 4);
    this.dirty = new Map();
    this.uploads = 0;
    this.evictions = 0;
    this.changed = true;
  }
  acceptFeedback(words) {
    if (!words) {
      if (this.feedback) this.pending = true;
      this.feedback = null;
      this.sampled = 0;
      return;
    }
    if (this.feedback && words.every((v, i) => v === this.feedback[i])) return;
    this.feedback = words.slice();
    this.sampled = 0;
    for (let bits of words)
      while (bits) {
        bits &= bits - 1;
        this.sampled++;
      }
    this.pending = true;
  }
  update(visible, limit = 8) {
    const requests = [];
    for (const { id, pixels } of visible) {
      for (let level = 0; level < 3; level++) {
        const n = 2 << level;
        if (pixels < 24 * n) break;
        requests.push({ id, level, n, priority: pixels / n });
      }
    }
    requests.sort((a, b) => b.priority - a.priority || a.id - b.id);
    const target = [];
    // Coarse coverage stays first. Promote sampled detail within the
    // projected working set, then fill unused slots by screen error.
    const seen = new Set();
    const append = (id, level, x, y) => {
      const key = address(id, level, x, y);
      if (!seen.has(key)) {
        target.push({ key, id, level, x, y });
        seen.add(key);
      }
    };
    if (this.sampled) {
      for (const { id, level } of requests) {
        if (target.length >= capacity / 2) break;
        if (level !== 0) continue;
        for (let i = 0; i < 4 && target.length < capacity; i++)
          append(id, level, i % 2, i >> 1);
      }
      for (const { id, level, n } of requests) {
        if (target.length >= capacity) break;
        if (!level) continue;
        for (let i = 0; i < n * n && target.length < capacity; i++) {
          const key = address(id, level, 0, 0) + i;
          if (this.feedback[key >>> 5] & (1 << (key & 31)))
            append(id, level, i % n, Math.floor(i / n));
        }
      }
    }
    for (const { id, level, n } of requests) {
      for (let i = 0; i < n * n && target.length < capacity; i++)
        append(id, level, i % n, Math.floor(i / n));
      if (target.length === capacity) break;
    }
    const wanted = seen;
    for (const [key, slot] of this.slots) {
      if (wanted.has(key)) continue;
      this.slots.delete(key);
      this.dirty.delete(slot);
      this.table[key * 4] = 0;
      this.evictions++;
      this.changed = true;
    }
    const used = new Set(this.slots.values());
    let slot = 0;
    for (const request of target) {
      if (this.slots.has(request.key)) continue;
      if (limit-- <= 0) break;
      while (used.has(slot)) slot++;
      this.slots.set(request.key, slot);
      this.table[request.key * 4] = slot + 1;
      this.dirty.set(slot++, request);
      this.uploads++;
      this.changed = true;
    }
    this.source?.pump(this);
    this.pending = this.slots.size < target.length;
  }
  flush(write) {
    if (!this.changed) return;
    for (const [slot, request] of this.dirty)
      write(
        (slot % columns) * pitch,
        header + Math.floor(slot / columns) * pitch,
        pitch,
        pitch,
        request.pixels ?? tilePixels(request),
      );
    write(0, 0, width, header, this.table);
    this.dirty.clear();
    this.changed = false;
  }
}

export const virtualGL = `
uniform sampler2D pageAtlas;
uniform int facadeId;
vec2 pageSample(vec2 uv,float pixels){
  for(int l=2;l>=0;l--){
    int n=2<<l;
    if(pixels<24.*float(n))continue;
    vec2 cell=fract(uv)*float(n);
    int index=facadeId*84+(l==2?20:l==1?4:0)+int(cell.y)*n+int(cell.x);
    int slot=int(texelFetch(pageAtlas,ivec2(index%272,index/272),0).r*255.+.5)-1;
    if(slot<0)continue;
    vec2 origin=vec2(slot%8,slot/8)*34.+vec2(1.,8.);
    return textureLod(pageAtlas,(origin+fract(cell)*32.)/vec2(272.,279.),0.).rg;
  }
  return vec2(.5,.73);
}`;
export const virtualGPU = `
@group(0) @binding(1) var pageAtlas:texture_2d<f32>;
@group(0) @binding(4) var<storage,read_write> demand:array<atomic<u32>>;
fn pageSample(uv:vec2f,id:i32,pixels:f32,screen:vec2u)->vec2f{
  var record=arrayLength(&demand)>1u && all((screen%4u)==vec2u(0u));
  for(var l=2;l>=0;l--){
    let n=2<<u32(l);
    if(pixels<24.*f32(n)){continue;}
    let cell=fract(uv)*f32(n);
    let index=id*84+select(select(0,4,l==1),20,l==2)+i32(cell.y)*n+i32(cell.x);
    if(record){
      atomicOr(&demand[u32(index)>>5u],1u<<(u32(index)&31u));
      record=false;
    }
    let slot=i32(textureLoad(pageAtlas,vec2i(index%272,index/272),0).r*255.+.5)-1;
    if(slot<0){continue;}
    let origin=vec2f(f32(slot%8),f32(slot/8))*34.+vec2f(1.,8.);
    return textureSampleLevel(pageAtlas,materialSampler,(origin+fract(cell)*32.)/vec2f(272.,279.),0.).rg;
  }
  return vec2f(.5,.73);
}`;

// Direct-mapped shoreline pages. A tag mismatch uses the scan colour.
export const shoreGL = `
vec2 shoreSample(vec2 world){
  vec2 cell=world*.5+128.;
  ivec2 page=ivec2(floor(cell))&ivec2(255);
  int index=(page.x&7)+8*(page.y&7);
  ivec3 tag=ivec3(texelFetch(pageAtlas,ivec2(index,0),0).rgb*255.+.5);
  if(tag.x==0||any(notEqual(tag.yz,page)))return vec2(.5,.8);
  vec2 origin=vec2(index%8,index/8)*34.+vec2(1.,8.);
  return textureLod(pageAtlas,(origin+fract(cell)*32.)/vec2(272.,279.),0.).rg;
}`;
export const shoreGPU = `
fn shoreSample(world:vec2f)->vec2f{
 let cell=world*.5+128.;
 let page=vec2i(floor(cell))&vec2i(255);
 let index=(page.x&7)+8*(page.y&7);
 let tag=vec3i(textureLoad(pageAtlas,vec2i(index,0),0).rgb*255.+.5);
 if(tag.x==0||any(tag.yz!=page)){return vec2f(.5,.8);}
 let origin=vec2f(f32(index%8),f32(index/8))*34.+vec2f(1.,8.);
 return textureSampleLevel(pageAtlas,materialSampler,(origin+fract(cell)*32.)/vec2f(272.,279.),0.).rg;
}`;
