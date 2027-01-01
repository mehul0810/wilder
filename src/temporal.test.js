import test from 'node:test';
import assert from 'node:assert/strict';
import { jitterProjection } from './temporal.js';
import { PostProcessor } from './postprocess.js';

test('eight subpixel samples repeat without mean drift at 4K', () => {
  let x = 0, y = 0;
  const samples = new Set();
  for (let i = 0; i < 8; i++) {
    const p = new Float32Array(16);
    jitterProjection(p, i, 3840, 2160);
    const next = new Float32Array(16);
    jitterProjection(next, i + 8, 3840, 2160);
    assert.deepEqual(p, next);
    assert.ok(Math.abs(p[8] * 1920) < .5 && Math.abs(p[9] * 1080) < .5);
    x += p[8]; y += p[9];
    samples.add(p[8]);
  }
  assert.equal(samples.size, 8);
  assert.ok(Math.abs(x) + Math.abs(y) < 1e-9);
});

test('releasing temporal buffers on resize also discards the old camera', () => {
  const post = Object.create(PostProcessor.prototype);
  const deleted = [];
  post.deleteTarget = t => deleted.push(t);
  post.history = [1, 2];
  post.previousVP = new Float32Array(16);
  post.frameIndex = 5;
  post.releaseTargets();
  assert.deepEqual(deleted, [1, 2]);
  assert.equal(post.previousVP, null);
  assert.equal(post.frameIndex, 0);
  assert.equal(post.history, null);
});

test('temporal scaling keeps full output history and recovers from an incomplete attachment', () => {
  let checks = 0, failure = -1;
  const gl = new Proxy({
    FRAMEBUFFER_COMPLETE:1,
    checkFramebufferStatus:()=>++checks===failure?0:1,
  }, {get:(target,key)=>target[key]??(()=>({}))});
  const post = Object.assign(Object.create(PostProcessor.prototype), {
    gl, hdrSupported:true, floatLinear:true, temporalProgram:{}
  });
  post.allocate(3840,2160,true,2/3);
  assert.equal(post.width,2560);
  assert.equal(post.motion.height,1440);
  assert.equal(post.history[0].width,3840);
  assert.equal(post.history[1].height,2160);
  failure=checks+4;
  post.allocate(1200,900,true,2/3);
  assert.equal(post.history,null);
  assert.equal(post.width,1200);
  const count=checks;
  post.allocate(1200,900,true,2/3);
  assert.equal(checks,count);
  post.allocate(960,540,true,2/3);
  assert.equal(post.width,640);
  assert.equal(post.history.length,2);
});

test('planar depth stays a renderbuffer with temporal history active', () => {
  const renderbuffer = {};
  const released = [];
  const gl = new Proxy({
    FRAMEBUFFER_COMPLETE: 1,
    checkFramebufferStatus: () => 1,
    createRenderbuffer: () => renderbuffer,
    deleteRenderbuffer: v => released.push(v),
    deleteTexture: v => assert.notEqual(v, renderbuffer),
  }, {get:(target,key)=>target[key]??(()=>({}))});
  const post = Object.assign(Object.create(PostProcessor.prototype), {
    gl, hdrSupported:true, floatLinear:true, temporalProgram:{}
  });
  post.allocate(960,540,true);
  assert.equal(post.bindReflection(),true);
  post.releaseTargets();
  assert.deepEqual(released,[renderbuffer]);
});
