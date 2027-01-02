// Optional local integration check. Install playwright-core outside the app.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
async function main() {
  const sustained = process.argv.includes('--endurance');
  const baseline = sustained || process.argv.includes('--baseline');
  const deviceRun = baseline || process.argv.includes('--device');
  const height = Number(process.env.WILDER_HEIGHT || 1080);
  if (deviceRun && ![1080, 1440, 2160].includes(height))
    throw Error('WILDER_HEIGHT must be 1080, 1440 or 2160');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: deviceRun
      ? ['--enable-gpu']
      : [
          '--enable-unsafe-webgpu',
          '--enable-features=Vulkan',
          '--use-vulkan=swiftshader',
          '--disable-vulkan-surface',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
        ],
  });
  const backend = process.argv.includes('--webgpu') ? 'webgpu' : 'webgl2';
  const advanced = process.argv.includes('--advanced');
  const storm = process.argv.includes('--storm');
  const wide = process.argv.includes('--wide');
  const errors = [];
  try {
    const page = await browser.newPage({
      viewport: deviceRun
        ? { width: 1920, height: 1080 }
        : { width: 400, height: 320 },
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
          (advanced
            ? '&resolve=up&clouds=1&shafts=1&ssr=1&contact=1&gi=1&lens=1&pages=1&cull=1'
            : '') +
          (storm ? '&weather=rain&planar=1' : '') +
          (wide ? '&range=wide' : ''),
        process.env.WILDER_URL || 'http://127.0.0.1:3271/',
      ).href,
    );
    await page.waitForSelector('#launch:enabled');
    console.log(await page.textContent('main'));
    assert.match(
      await page.textContent('#launch'),
      /Launch/,
      await page.textContent('#info'),
    );
    if (deviceRun) {
      await page.click('#settings');
      const label = await page.textContent('#device');
      assert.match(
        label,
        /hardware-reported/,
        'Hardware adapter required. Detected ' + label,
      );
      await page.click('#close');
    }
    assert.equal(await page.getAttribute('body', 'data-backend'), backend);
    assert.ok(
      Number(await page.getAttribute('body', 'data-stumps')) > 0,
      'Missing woodland scan',
    );
    if (advanced) {
      assert.equal(await page.getAttribute('body', 'data-ssr'), 'true');
      assert.equal(await page.getAttribute('body', 'data-contact'), 'true');
    }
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
    if (advanced && !deviceRun && !process.argv.includes('--benchmark')) {
      await page.click('#settings');
      const device = await page.textContent('#device');
      console.log(device);
      assert.match(device, /173 × 139 → 260 × 208/);
      assert.match(device, /48 probes/);
      if (wide) assert.match(device, /448 m terrain radius/);
      assert.match(device, /[1-9]\d* material pages/);
      assert.equal(await page.isChecked('#lens'), true);
      assert.equal(await page.isChecked('#shafts'), true);
      assert.equal(await page.isChecked('#ssr'), true);
      assert.equal(await page.isChecked('#contact'), true);
      assert.equal(await page.isVisible('#pagesRow'), backend === 'webgpu');
      assert.equal(await page.isChecked('#depthCull'), backend === 'webgpu');
      assert.equal(await page.inputValue('#output'), '0');

      const mesh = Buffer.from(
        new Float32Array([-18, 1, 54, -17, 1, 54, -18, 2, 54]).buffer,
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

      const manifest = {
        tiles: [
          {
            file: 'test.glb.gz',
            center: [-17, 1, 54],
            radius: 1,
            range: 32,
            details: [{ file: 'near.glb', range: 20, minPixels: 6 }],
          },
        ],
      };
      await page.setInputFiles('#files', [
        { name: 'near.glb', mimeType: 'model/gltf-binary', buffer: glb },
        {
          name: 'test.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(manifest)),
        },
        {
          name: 'test.glb.gz',
          mimeType: 'application/gzip',
          buffer: require('node:zlib').gzipSync(glb),
        },
      ]);
      await page.waitForFunction(() =>
        document
          .querySelector('#scanStatus')
          .textContent.startsWith('1 tile · 1 refined'),
      );
      assert.equal(
        await page.isDisabled('#frames option[value="endurance"]'),
        true,
      );
      await page.click('#placement summary');
      await page.fill('#scanScale', '0');
      await page.click('#applyScan');
      assert.match(await page.textContent('#placementStatus'), /Invalid/);
      await page.fill('#scanScale', '1.25');
      await page.fill('#scanYaw', '30');
      await page.click('#aimScan');
      await page.waitForSelector('#graphics[open]', { state: 'hidden' });
      await page.click('#settings');
      await page.waitForFunction(() =>
        document.querySelector('#scanStatus').textContent.startsWith('1 tile'),
      );
      const downloadLayout = page.waitForEvent('download');
      await page.click('#saveScan');
      const layout = JSON.parse(
        require('node:fs').readFileSync(
          await (await downloadLayout).path(),
          'utf8',
        ),
      );
      assert.equal(layout.placement.yaw, 30);
      assert.equal(layout.placement.scale, 1.25);
      assert.deepEqual(layout.tiles, manifest.tiles);
      await page.click('#resetScan');
      assert.equal(await page.inputValue('#scanScale'), '1');
      await page.click('#removeScan');
      assert.equal(await page.textContent('#scanStatus'), '');
      await page.click('#run');
      await page.waitForSelector('#stop:visible');
      await page.click('#stop');
      await page.waitForSelector('#graphics[open]');
      assert.match(await page.textContent('#results'), /cancelled/);
      assert.ok(await page.isHidden('#save'));
      assert.deepEqual(errors, []);
      console.log('Scan and cancellation passed');
      return;
    }
    if (deviceRun || process.argv.includes('--benchmark')) {
      await page.click('#settings');
      if (deviceRun) {
        await page.selectOption('#output', String(height));
        await page.selectOption(
          '#frames',
          sustained ? 'endurance' : baseline ? 'baseline' : '3600',
        );
      }
      await page.click('#run');
      await page.waitForSelector('#graphics[open]', {
        timeout: sustained ? 10800000 : baseline ? 1800000 : 600000,
      });
      console.log(await page.textContent('#results'));
      const pending = page.waitForEvent('download');
      await page.click('#save');
      const download = await pending;
      const report = JSON.parse(
        require('node:fs').readFileSync(await download.path(), 'utf8'),
      );
      if (deviceRun) {
        console.log(JSON.stringify(report));
        if (process.env.WILDER_REPORT)
          require('node:fs').writeFileSync(
            process.env.WILDER_REPORT,
            JSON.stringify(report, null, 2) + '\n',
            { flag: 'wx' },
          );
      }
      if (baseline) {
        if (sustained) {
          assert.ok(report.runs.length >= 5 && report.runs.length <= 15);
          assert.ok(report.measuredMs >= 300000);
          assert.ok(Number.isFinite(report.gpuDriftPercent));
        } else assert.equal(report.runs.length, 3);
        assert.equal(report.eligible, true);
      }
      for (const data of baseline ? report.runs : [report]) {
        assert.equal(data.scene, 'glass-tarn-v10');
        if (advanced) assert.equal(data.screenReflections, true);
        else assert.equal(typeof data.screenReflections, 'boolean');
        assert.equal(data.contactShadows, advanced);
        assert.ok(data.stumpInstances > 0);
        assert.equal(
          data.gpuCoverage,
          (data.gpuTiming?.samples ?? 0) / data.pacing.frames,
        );
        assert.equal(data.submissionTiming.samples, data.pacing.frames);
        assert.equal(
          data.legs.reduce(
            (sum, leg) => sum + (leg.gpuTiming?.samples ?? 0),
            0,
          ),
          data.gpuTiming?.samples ?? 0,
        );
        if (backend === 'webgpu') {
          assert.ok(data.instancePool.peakIdleBytes <= 1048576);
          assert.ok(
            data.instancePool.allocations >= 0 && data.instancePool.reuses >= 0,
          );
        } else assert.equal(data.instancePool, null);
        assert.equal(
          data.legs.reduce((n, leg) => n + leg.frames, 0),
          data.pacing.frames,
        );
        assert.ok(
          data.legs.every(
            (leg) =>
              leg.pageUploads <= 4 * leg.frames &&
              leg.groupChanges <= 4 * leg.frames,
          ),
        );
        assert.equal(data.pacing.frames, deviceRun ? 3600 : 120);
        if (deviceRun) {
          assert.equal(data.classification, 'hardware-reported');
          assert.deepEqual(data.output, [(height * 16) / 9, height]);
          const { timingIssue } = await import('../src/survey-benchmark.js');
          assert.equal(timingIssue(data), null);

          assert.ok(data.gpuTiming?.samples > 0, 'No GPU timestamps available');
        } else {
          assert.equal(data.classification, 'software');
          assert.equal(data.gpuTiming, null);
        }
        assert.equal(data.backend, backend);
      }
      assert.deepEqual(errors, []);
      console.log('Benchmark export passed', backend);
      return;
    }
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
