// Optional local integration check. Install playwright-core outside the app.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
async function main() {
  const gpu = process.argv.includes('--webgpu');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-vulkan=swiftshader',
      '--disable-vulkan-surface',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
  const errors = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 260, height: 800 },
    });
    page.setDefaultTimeout(120000);
    page.on('pageerror', (e) => {
      console.error(e.message);
      errors.push(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' || /INVALID_|validation error/i.test(m.text()))
        errors.push(m.text());
    });
    page.on('download', () =>
      errors.push('Cancelled measurement produced a report'),
    );
    const url = new URL(
      'reality.html',
      process.env.WILDER_URL || 'http://127.0.0.1:3142/',
    );
    if (gpu) url.searchParams.set('backend', 'webgpu');
    if (gpu)
      await page.addInitScript(() => {
        const request = GPUAdapter.prototype.requestDevice;
        GPUAdapter.prototype.requestDevice = async function (...args) {
          const device = await request.apply(this, args);
          window.loseTestDevice = () => device.destroy();
          return device;
        };
      });
    await page.goto(url.href);
    await page.waitForFunction(
      () =>
        !document.querySelector('fieldset').disabled ||
        !document.querySelector('#status').textContent.includes('Preparing'),
    );
    if (await page.locator('fieldset').isDisabled())
      throw Error(await page.innerText('#status'));
    const ready = async () => {
      await page.waitForSelector('fieldset:enabled');
      console.log(await page.innerText('#status'));
    };
    await ready();
    assert.match(await page.innerText('#status'), /20 lots/);
    if (process.argv.includes('--production')) {
      await page.selectOption('#view', 'District drive');
      await ready();
      const payload = require('node:zlib').gzipSync(
        Buffer.alloc(34 * 34 * 4, 190),
      );
      await page.setInputFiles(
        '#pages',
        Array.from({ length: 80 }, (_, i) => ({
          name: [i >> 2, 0, i % 2, (i >> 1) % 2].join('-') + '.rgba.gz',
          mimeType: 'application/gzip',
          buffer: payload,
        })),
      );
      await page.waitForFunction(() =>
        /^[1-9]/.test(document.querySelector('#pageStatus').textContent),
      );
      console.log(await page.innerText('#pageStatus'));
      assert.ok(await page.isDisabled('#run'));
      await page.click('#clearPages');
      assert.ok(await page.isEnabled('#run'));
      await page.selectOption('#view', 'Pool');
      await page.selectOption('#weather', 'rain');
      await page.uncheck('#reflection');
      await page.click('#play');
      await page.waitForFunction(() =>
        /Wet (?:[2-9]\d|100)%/.test(
          document.querySelector('#status').textContent,
        ),
      );
      await page.click('#play');
      await ready();
      const colors = await page.evaluate(async () => {
        const c = document.querySelector('canvas');
        document.querySelector('#soft').click();
        const img = await createImageBitmap(
          await new Promise((r) => c.toBlob(r)),
        );
        const ctx = new OffscreenCanvas(100, 60).getContext('2d');
        ctx.drawImage(img, 0, 0, 100, 60);
        img.close();
        return new Set(ctx.getImageData(0, 0, 100, 60).data).size;
      });
      assert.ok(colors > 32);
      assert.deepEqual(errors, []);
      return;
    }
    if (gpu && process.argv.includes('--visibility')) {
      await page.check('#occlusion');
      await page.check('#feedback');
      await page.selectOption('#view', 'District drive');
      await ready();
      assert.match(
        await page.innerText('#status'),
        /[1-9]\d* KiB depth hierarchy/,
      );
      await page.click('#play');
      await page.waitForFunction(() =>
        /[1-9]\d* requested pages/.test(
          document.querySelector('#status').textContent,
        ),
      );
      await page.click('#play');
      await ready();
      await page.uncheck('#feedback');
      await page.uncheck('#occlusion');
      await ready();
      assert.doesNotMatch(
        await page.innerText('#status'),
        /depth hierarchy|requested pages/,
      );
      assert.deepEqual(errors, []);
      return;
    }
    const layers = process.argv.includes('--layers');
    if (layers || process.argv.includes('--cinema')) {
      for (const [view, id, setting] of layers
        ? [
            ['East gallery', 'bounce', true],
            ['District drive', 'shaftFog', true],
            ['Table detail', 'polish', true],
            ['Traffic', 'objects', true],
          ]
        : [
            ['Pool', 'reflection', true],
            ['Table detail', 'lens', '1.4'],
            ['Street', 'shaftFog', true],
            ['Walking camera', 'shutter', true],
          ]) {
        await page.selectOption('#view', view);
        await ready();
        const result = await page.evaluate(
          async ({ id, setting }) => {
            const canvas = document.querySelector('canvas');
            const ctx = new OffscreenCanvas(
              canvas.width,
              canvas.height,
            ).getContext('2d', { willReadFrequently: true });
            const control = document.getElementById(id);
            async function frame(value) {
              if (typeof value === 'boolean') control.checked = value;
              else control.value = value;
              control.dispatchEvent(new Event('change'));
              const image = await createImageBitmap(
                await new Promise((resolve) => canvas.toBlob(resolve)),
              );
              ctx.drawImage(image, 0, 0);
              image.close();
              return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            }
            const off = await frame(typeof setting === 'boolean' ? false : '0');
            const on = await frame(setting);
            let sum = 0;
            for (let i = 0; i < on.length; i++) sum += Math.abs(on[i] - off[i]);
            if (id === 'lens') control.value = '0';
            else control.checked = id === 'reflection' || id === 'bounce';
            return {
              sum,
              status: document.querySelector('#status').textContent,
            };
          },
          { id, setting },
        );
        console.log(view, id, result.sum);
        if (id === 'reflection' || id === 'polish')
          assert.match(result.status, /[1-9]\d* mirror draws/);
        assert.ok(result.sum > 0, 'No change from ' + id);
      }
      if (layers) {
        await page.selectOption('#resolve', 'up');
        await ready();
        assert.match(await page.innerText('#status'), /→ temporal/);
        await page.click('#play');
        await page.waitForFunction(
          () =>
            !document.querySelector('#status').textContent.includes('0.00 s'),
        );
        await page.click('#play');
        await ready();
        if (gpu)
          assert.match(
            await page.innerText('#status'),
            /→ temporal ([2-9]|[1-9]\d+)/,
          );
        if (gpu)
          assert.match(
            await page.innerText('#status'),
            /[1-9][0-9]* motion draws/,
          );
        await page.selectOption('#resolve', 'off');
        await ready();
      }
      assert.deepEqual(errors, []);
      return;
    }
    if (process.argv.includes('--uhd')) {
      await page.selectOption('#view', 'Lounge');
      await ready();
      const frame = await page.evaluate(async () => {
        document.querySelector('#uhd').click();
        const canvas = document.querySelector('canvas');
        const image = await createImageBitmap(
          await new Promise((resolve) => canvas.toBlob(resolve)),
        );
        const small = new OffscreenCanvas(80, 45);
        const context = small.getContext('2d');
        context.drawImage(image, 0, 0, 80, 45);
        const colors = new Set(context.getImageData(0, 0, 80, 45).data).size;
        const result = { width: image.width, height: image.height, colors };
        image.close();
        return result;
      });
      console.log(frame);
      assert.equal(frame.width, 3840);
      assert.equal(frame.height, 2160);
      assert.ok(frame.colors > 32);
      assert.ok(await page.isDisabled('#resolve'));
      assert.deepEqual(errors, []);
      return;
    }
    const scanOnly = process.argv.includes('--scan');
    if (process.argv.includes('--lounge') || scanOnly) {
      if (scanOnly) {
        await page.selectOption('#view', 'Table detail');
        await ready();
      }
      for (const view of scanOnly ? [] : ['Lounge', 'Table detail']) {
        await page.selectOption('#view', view);
        await ready();
        const [off, on, stoppedDown] = await page.evaluate(async () => {
          const canvas = document.querySelector('canvas');
          const out = document.createElement('canvas');
          out.width = 100;
          out.height = 60;
          const ctx = out.getContext('2d', { willReadFrequently: true });
          async function brightness(dim = false) {
            if (dim) {
              const ev = document.querySelector('#ev');
              ev.value = '-1';
              ev.dispatchEvent(new Event('change'));
            } else document.querySelector('#lamps').click();
            const frame = await createImageBitmap(
              await new Promise((resolve) => canvas.toBlob(resolve)),
            );
            ctx.drawImage(frame, 0, 0, 100, 60);
            frame.close();
            // Exclude the emitters and the window. Sample the sofa and table.
            const pixels = ctx.getImageData(20, 30, 60, 22).data;
            let sum = 0;
            for (let i = 0; i < pixels.length; i += 4)
              sum +=
                0.2126 * pixels[i] +
                0.7152 * pixels[i + 1] +
                0.0722 * pixels[i + 2];
            return (sum * 4) / pixels.length;
          }
          return [
            await brightness(),
            await brightness(),
            await brightness(true),
          ];
        });
        console.log(view, { off, on, stoppedDown });
        assert.ok(stoppedDown < on - 3, 'Exposure did not decrease');
        await page.selectOption('#ev', '0');
        assert.ok(
          off > 0 && on > off + 3,
          'Expected brighter surfaces in ' + view,
        );
      }
      // Generate a minimal embedded triangle and exercise the file picker,
      // worker decode, GPU preparation, camera eviction and teardown.
      const mesh = Buffer.from(
        new Float32Array([0, 1, -4, 0.1, 1, -4, 0, 1.1, -4]).buffer,
      );
      const json = JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ byteLength: mesh.length }],
        bufferViews: [{ buffer: 0, byteLength: mesh.length }],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
      });
      const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
      const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
      const glb = Buffer.concat([
        words(
          0x46546c67,
          2,
          28 + padded.length + mesh.length,
          padded.length,
          0x4e4f534a,
        ),
        padded,
        words(mesh.length, 0x004e4942),
        mesh,
      ]);
      const manifest = JSON.stringify({
        tiles: [
          {
            file: 'tiny.glb.gz',
            center: [0, 1, -4],
            range: 5,
            radius: 0.25,
            details: [{ file: 'near.glb', range: 3, minPixels: 48 }],
          },
        ],
      });
      await page.setInputFiles('#scans', [
        { name: 'near.glb', mimeType: 'model/gltf-binary', buffer: glb },
        {
          name: 'tiles.json',
          mimeType: 'application/json',
          buffer: Buffer.from(manifest),
        },
        {
          name: 'tiny.glb.gz',
          mimeType: 'application/gzip',
          buffer: require('node:zlib').gzipSync(glb),
        },
      ]);
      await page.waitForFunction(() =>
        document.querySelector('#scanStatus').textContent.startsWith('1 scan'),
      );
      await page.waitForFunction(
        (mode) =>
          document
            .querySelector('#scanStatus')
            .textContent.includes(mode + ' LOD · 1 refined'),
        gpu ? 'GPU' : 'CPU',
      );
      console.log(await page.innerText('#scanStatus'));
      assert.ok(await page.isDisabled('#run'));
      await page.selectOption('#view', 'Lounge');
      await page.waitForFunction(() =>
        /^1 scan tile .* 0 refined/.test(
          document.querySelector('#scanStatus').textContent,
        ),
      );
      console.log(await page.innerText('#scanStatus'));
      await page.selectOption('#view', 'Street');
      await ready();
      assert.match(await page.innerText('#scanStatus'), /^0 scan/);
      await page.click('#unload');
      assert.ok(await page.isEnabled('#run'));
      assert.deepEqual(errors, []);
      return;
    }
    if (gpu) {
      await page.check('#occlusion');
      await page.check('#feedback');
    }
    await page.selectOption('#resolve', 'up');
    await page.selectOption('#view', 'District drive');
    await ready();
    assert.match(
      await page.innerText('#status'),
      /[1-9]\d* clusters · [1-9]\d* tiles · 48 probes/,
    );
    await page.uncheck('#detail');
    assert.match(await page.innerText('#status'), /0 clusters · 0 tiles/);
    await page.check('#detail');
    await page.uncheck('#bounce');
    assert.match(await page.innerText('#status'), / · 0 probes/);
    await page.check('#bounce');
    await page.click('#play');
    await page.waitForFunction(
      () => !document.querySelector('#status').textContent.includes('0.00 s'),
    );
    await page.click('#play');
    const clock = await page.evaluate(
      () =>
        document.querySelector('#status').textContent.match(/[0-9.]+ s /)[0],
    );
    await page.selectOption('#frames', '3600');
    await page.click('#run');
    await page.waitForSelector('#stop:visible');
    console.log('Cancelling measurement');
    if (gpu) {
      await page.click('#stop');
      await ready();
      assert.match(await page.innerText('#result'), /cancelled/);
      await page.evaluate(() => window.loseTestDevice());
    } else {
      await page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        const ext = canvas
          .getContext('webgl2')
          .getExtension('WEBGL_lose_context');
        canvas.addEventListener(
          'webglcontextlost',
          () => setTimeout(() => ext.restoreContext(), 300),
          { once: true },
        );
        ext.loseContext();
      });
    }
    await page.waitForFunction(
      () =>
        document
          .querySelector('#result')
          .textContent.includes('Graphics restored') ||
        document
          .querySelector('#status')
          .textContent.includes('Recovery failed'),
    );
    if ((await page.innerText('#status')).includes('Recovery failed'))
      throw Error(await page.innerText('#status'));
    console.log(await page.innerText('#status'));
    await ready();
    console.log(await page.innerText('#result'));
    assert.match(await page.innerText('#result'), /Graphics restored/);
    const status = await page.innerText('#status');
    assert.ok(status.includes(clock), status);
    assert.match(status, /20 lots/);
    assert.match(status, /temporal/);
    await page.uncheck('#city');
    await ready();
    assert.match(await page.innerText('#status'), /0 lots/);
    await page.check('#city');
    await ready();
    await page.selectOption('#view', 'Gallery');
    await ready();
    const colors = await page.evaluate(async () => {
      const canvas = document.querySelector('canvas');
      const out = document.createElement('canvas');
      const ctx = out.getContext('2d');
      document.querySelector('#soft').click();
      const frame = await createImageBitmap(
        await new Promise((resolve) => canvas.toBlob(resolve)),
      );
      ctx.drawImage(frame, 0, 0, 100, 60);
      frame.close();
      return new Set(ctx.getImageData(0, 0, 100, 60).data).size;
    });
    assert.ok(colors > 32, 'Blank canvas');
    console.log(await page.innerText('#status'));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
