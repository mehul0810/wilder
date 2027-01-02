// Optional local integration check. Install playwright-core outside the app.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
async function main() {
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
  const backend = process.argv.includes('--webgpu') ? 'webgpu' : 'webgl2';
  const storm = process.argv.includes('--storm');
  const errors = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 400, height: 320 },
    });
    page.setDefaultTimeout(90000);
    page.on('pageerror', (e) => {
      console.error(e);
      errors.push(e.message);
    });
    page.on('console', (m) => {
      if (m.text().startsWith('Glass Tarn')) console.log(m.text());
      if (m.type() === 'error' || /INVALID_|validation error/i.test(m.text()))
        errors.push(m.text());
    });
    await page.goto(
      new URL(
        'survey.html?backend=' +
          backend +
          (storm ? '&weather=rain&planar=1' : ''),
        process.env.WILDER_URL || 'http://127.0.0.1:3271/',
      ).href,
    );
    await page.waitForSelector('#launch:enabled');
    console.log(await page.textContent('main'));
    assert.match(await page.textContent('#launch'), /Launch/);
    assert.equal(await page.getAttribute('body', 'data-backend'), backend);
    if (storm) {
      assert.equal(await page.textContent('#weather'), 'Rainstorm');
      assert.ok(
        Number(await page.getAttribute('body', 'data-reflections')) > 0,
      );
    }
    // Sample the actual compositor output without HUD or background gradients.
    const style = await page.addStyleTag({
      content: 'main,header,body:before{display:none!important}',
    });
    const shot = await page.screenshot();
    const lit = await page.evaluate(
      async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 80;
        c.height = 64;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 80, 64);
        const data = ctx.getImageData(0, 0, 80, 64).data;
        const green = data.filter((_, i) => i % 4 === 1);
        return {
          range: Math.max(...green) - Math.min(...green),
          bright: green.filter((v) => v > 65).length / green.length,
        };
      },
      'data:image/png;base64,' + shot.toString('base64'),
    );
    console.log(backend, lit);
    assert.ok(
      lit.range > 60 && lit.bright > 0.2,
      'missing or flat presentation',
    );
    await style.evaluate((e) => e.remove());
    if (process.env.CAPTURE)
      await page.screenshot({ path: process.env.CAPTURE });
    if (storm) {
      assert.deepEqual(errors, []);
      return;
    }
    await page.locator('#launch').dispatchEvent('click');
    await page.keyboard.down('w');
    await page.waitForFunction(
      () => parseFloat(document.querySelector('output').textContent) > 0,
    );
    await page.keyboard.up('w');
    await page.keyboard.press('Escape');
    await page.waitForSelector('main:visible');
    assert.equal(await page.textContent('h1'), 'Paused');
    await page.reload();
    await page.locator('#tour:enabled').dispatchEvent('click');
    await page.waitForFunction(() =>
      document.querySelector('output').textContent.includes('Guided'),
    );
    await page.keyboard.down('ArrowLeft');
    await page.waitForFunction(
      () => !document.querySelector('output').textContent.includes('Guided'),
    );
    assert.deepEqual(errors, []);
    console.log('Survey controls passed');
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
