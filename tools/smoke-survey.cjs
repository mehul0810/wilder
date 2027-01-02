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
      if (m.type() === 'error') console.log(m.text());
    });
    await page.goto(
      new URL('survey.html', process.env.WILDER_URL || 'http://127.0.0.1:3271/')
        .href,
    );
    await page.waitForSelector('#launch:enabled');
    console.log(await page.textContent('main'));
    assert.match(await page.textContent('#launch'), /Launch/);
    if (process.env.CAPTURE)
      await page.screenshot({ path: process.env.CAPTURE });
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
