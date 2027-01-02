// Optional browser round-trip. The player origin can only read ZIP entries.
const { chromium } = require('playwright-core');
const { crc32 } = require('node:zlib');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');

function entries(buffer) {
  const files = new Map();
  let i = 0;
  while (buffer.readUInt32LE(i) === 0x04034b50) {
    const size = buffer.readUInt32LE(i + 18),
      start = i + 30 + buffer.readUInt16LE(i + 26);
    const name = buffer.toString('utf8', i + 30, start);
    assert.equal(buffer.readUInt16LE(i + 8), 0);
    const data = buffer.subarray(start, start + size);
    assert.equal(crc32(data), buffer.readUInt32LE(i + 14));
    assert(!files.has(name));
    files.set(name, data);
    i = start + size;
  }
  return files;
}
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
  try {
    const page = await browser.newPage({
      viewport: { width: 826, height: 462 },
    });
    page.setDefaultTimeout(120000);
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' || /INVALID_|validation error/i.test(m.text())) {
        console.error(m.text());
        errors.push(m.text());
      }
    });
    let zip;
    if (process.env.WILDER_PLAYER_ZIP) {
      zip = entries(fs.readFileSync(process.env.WILDER_PLAYER_ZIP));
    } else {
      await page.route('http://127.0.0.1:3271/**', (r) =>
        r.fulfill({
          path: path.join(__dirname, '..', new URL(r.request().url()).pathname),
        }),
      );
      await page.goto('http://127.0.0.1:3271/editor.html?backend=' + backend);
      await page.waitForSelector('body[data-ready]', { state: 'attached' });
      console.log('Editor', await page.innerText('#backend'));
      await page.click('[data-kind=rock]');
      const fixtures = [
        process.env.WILDER_MODEL,
        process.env.WILDER_RIG,
      ].filter(Boolean);
      for (const file of fixtures) {
        await page.setInputFiles('#model', file);
        await page.getByText(path.basename(file), { exact: true }).waitFor();
      }
      if (process.env.WILDER_RIG) {
        await page.selectOption('#second', '1');
        await page.locator('#weight').fill('0.5');
      }
      if (backend === 'webgl2') {
        await page.evaluate(() => {
          const ext = document
            .querySelector('canvas')
            .getContext('webgl2')
            .getExtension('WEBGL_lose_context');
          if (!ext) throw Error('Missing context loss extension');
          window.restore = () => ext.restoreContext();
          ext.loseContext();
        });
        await page.waitForSelector('body:not([data-ready])');
        await page.evaluate(() => window.restore());
        await page.waitForSelector('body[data-ready]', { state: 'attached' });
        if (process.env.WILDER_RIG)
          assert.equal(await page.inputValue('#weight'), '0.5');
        console.log('WebGL context restored');
      }
      const download = page.waitForEvent('download');
      await page.click('#build');
      const bytes = fs.readFileSync(await (await download).path());
      zip = entries(bytes);
      assert.equal(
        JSON.parse(zip.get('world.json')).objects.length,
        1 + fixtures.length,
      );
      assert(!zip.has('src/editor.js'));
      if (process.env.WILDER_ZIP)
        fs.writeFileSync(process.env.WILDER_ZIP, bytes);
      console.log('Archive', zip.size, 'entries', bytes.length, 'bytes');
    }
    const scan = process.env.WILDER_SCAN;
    if (scan) {
      const page = fs.readFileSync(scan);
      const base = { bytes: page.length, range: 100 };
      zip.set(
        'scans/scan.json',
        Buffer.from(
          JSON.stringify({
            placement: { translation: [-18, 0, 57] },
            tiles: [
              { ...base, file: 'near.glb.gz', center: [0, 0, 0] },
              { ...base, file: 'far.glb.gz', center: [2000, 0, 0] },
            ],
          }),
        ),
      );
      zip.set('scans/near.glb.gz', page);
    }
    const requests = [];
    await page.route('http://127.0.0.1:3272/**', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1);
      const body = zip.get(name);
      requests.push(name);
      if (!body) return route.fulfill({ status: 404 });
      const contentType =
        {
          '.js': 'text/javascript',
          '.css': 'text/css',
          '.html': 'text/html',
          '.json': 'application/json',
        }[path.extname(name)] || 'application/octet-stream';
      return route.fulfill({ body, contentType });
    });
    await page.setViewportSize({ width: 420, height: 270 });
    await page.goto(
      'http://127.0.0.1:3272/index.html?backend=' +
        backend +
        (scan ? '&scan=1' : ''),
    );
    await page.waitForSelector('body[data-ready]', { state: 'attached' });
    console.log('Player', await page.innerText('#backend'));
    if (
      backend === 'webgpu' &&
      process.env.WILDER_RIG &&
      !process.env.WILDER_PLAYER_ZIP
    ) {
      const vertices = Number(
        await page.getAttribute('body', 'data-gpu-vertices'),
      );
      assert(vertices > 0, 'Expected a skinned fixture in the WebGPU player');
      console.log('GPU skinned vertices', vertices);
    }
    if (scan) {
      await page.waitForSelector('body[data-scan-pages="1"]', {
        state: 'attached',
      });
      assert.deepEqual(
        requests.filter((s) => s.startsWith('scans/')),
        ['scans/scan.json', 'scans/near.glb.gz'],
      );
      console.log('On-demand scan loaded');
    }
    assert(requests.includes('world.json'));
    assert(requests.includes('src/world-worker.js'));
    for (
      let i = 1;
      i <= [...zip.keys()].filter((name) => name.endsWith('.glb')).length;
      i++
    )
      assert(requests.includes('model-' + i + '.glb'));
    if (process.env.WILDER_PLAYER_SCREENSHOT)
      await page.screenshot({ path: process.env.WILDER_PLAYER_SCREENSHOT });
    await page.locator('#scrub').fill('4.5');
    await page.click('#play');
    await page.waitForFunction(
      () => Number(document.querySelector('#scrub').value) > 4.5,
    );
    await page.locator('#scrub').fill('5');
    console.log('Scrub and play passed');
    await page.click('#measure');
    await page.waitForSelector('#measure:text("Cancel")');
    if (process.argv.includes('--profile')) {
      await page.waitForSelector('#report', { timeout: 600000 });
      const download = page.waitForEvent('download');
      await page.click('#report');
      const result = JSON.parse(fs.readFileSync(await (await download).path()));
      assert.equal(result.classification, 'software');
      assert.equal(result.gpuTiming, null);
      assert.equal(result.pacing.frames, 120);
      assert.equal(result.build, await page.getAttribute('html', 'data-build'));
      console.log('Software profile report verified');
    } else {
      await page.keyboard.press('Escape');
      await page.waitForSelector('text=Measurement cancelled');
    }
    assert.deepEqual(errors, []);
    console.log('Standalone playback and profile checks passed');
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
