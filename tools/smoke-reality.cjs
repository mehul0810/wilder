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
    if (process.argv.includes('--lounge')) {
      for (const view of ['Lounge', 'Table detail']) {
        await page.selectOption('#view', view);
        await ready();
        const [off, on] = await page.evaluate(async () => {
          const canvas = document.querySelector('canvas');
          const out = document.createElement('canvas');
          out.width = 100;
          out.height = 60;
          const ctx = out.getContext('2d', { willReadFrequently: true });
          async function brightness() {
            document.querySelector('#lamps').click();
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
          return [await brightness(), await brightness()];
        });
        console.log(view, { off, on });
        assert.ok(
          off > 0 && on > off + 3,
          'Expected brighter surfaces in ' + view,
        );
      }
      assert.deepEqual(errors, []);
      return;
    }
    if (!gpu) await page.selectOption('#resolve', 'up');
    await page.selectOption('#view', 'District drive');
    await ready();
    assert.match(
      await page.innerText('#status'),
      /[1-9]\d* clusters · [1-9]\d* tiles · 24 probes/,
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
    if (!gpu) assert.match(status, /temporal/);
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
