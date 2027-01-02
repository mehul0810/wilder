const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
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
  try {
    const backend = process.argv.includes('--webgpu') ? 'webgpu' : 'webgl2';
    const page = await browser.newPage({
      viewport: { width: 1260, height: 770 },
    });
    page.setDefaultTimeout(120000);
    const errors = [];
    page.on('pageerror', (e) => {
      console.error(e);
      errors.push(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' || /INVALID_|validation error/i.test(m.text())) {
        console.error(m.text());
        errors.push(m.text());
      }
    });
    // Use a localhost origin without serving the checkout on a port.
    await page.route('http://127.0.0.1:3271/**', (route) =>
      route.fulfill({
        path: path.join(
          __dirname,
          '..',
          new URL(route.request().url()).pathname,
        ),
      }),
    );
    await page.goto('http://127.0.0.1:3271/editor.html?backend=' + backend);
    await page.waitForSelector('body[data-ready]');
    await page.screenshot({
      path:
        process.env.WILDER_SCREENSHOT ||
        '/tmp/wilder-editor-' + backend + '.png',
    });
    console.log(await page.locator('#backend').innerText());
    await page.setViewportSize({ width: 832, height: 520 });
    await page.locator('#scrub').fill('3');
    await page.getByText('Storm', { exact: true }).click();
    assert.equal(await page.locator('#keys button').count(), 4);
    await page.click('#undo');
    assert.equal(await page.locator('#keys button').count(), 3);
    await page.click('#redo');
    await page.click('[data-kind=rock]');
    assert.equal(await page.locator('#markers button').count(), 1);
    await page.locator('#scale').fill('1.5');
    const file = process.env.WILDER_MODEL;
    if (file) {
      await page.setInputFiles('#model', file);
      await page.getByText(path.basename(file), { exact: true }).waitFor();
    }
    const download = page.waitForEvent('download');
    await page.click('#save');
    const out = await (await download).path();
    const buffer = fs.readFileSync(out);
    const doc = JSON.parse(buffer);
    assert.equal(doc.objects[0].scale, 1.5);
    assert.equal(doc.keys[1].precipitation, 1);
    await page.getByText('Delete object').click();
    await page.setInputFiles('#project', {
      name: 'world.json',
      buffer,
      mimeType: 'application/json',
    });
    await page.waitForFunction(
      (n) => document.querySelectorAll('#markers button').length === n,
      doc.objects.length,
    );
    if (file) {
      await page.setInputFiles('#model', file);
      await page.waitForSelector('#controls #scale');
      assert.equal(
        await page
          .locator('#controls')
          .innerText()
          .then((t) => t.includes('relink')),
        false,
      );
    }
    if (process.env.WILDER_RIG) {
      await page.setInputFiles('#model', process.env.WILDER_RIG);
      await page.selectOption('#clip', '0');
      await page.selectOption('#second', '1');
      await page.locator('#weight').fill('0.5');
      await page.locator('#scrub').fill('1');
      assert.equal(await page.locator('#weight').inputValue(), '0.5');
      console.log('Rig imported and blended');
    }
    await page.setViewportSize({ width: 390, height: 740 });
    await page.click('#inspectorPanel');
    await page.waitForSelector('#right.open');
    await page.click('#scenePanel');
    await page.waitForSelector('#left.open');
    await page.keyboard.press('Escape');
    await page.click('#preview');
    await page.waitForSelector('body.preview');
    await page.keyboard.press('Escape');
    await page.waitForSelector('body:not(.preview)');
    assert.deepEqual(errors, []);
    console.log(
      'Keyframes, undo/redo, placement, save, open and preview passed',
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
