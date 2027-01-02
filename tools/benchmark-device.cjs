// Optional Playwright harness. Uses the installed browser's normal GPU settings.
const { chromium } = require('playwright-core');
const { readFile, writeFile } = require('node:fs/promises');
async function measurePlayer(page, url, options) {
  const { playerBaseline } = await import('../src/player-baseline.js');
  const runs = [];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.location().url.endsWith('/favicon.ico')) return;
    if (m.type() === 'error' || /validation error|INVALID_/i.test(m.text()))
      errors.push(m.text());
  });
  url.searchParams.set('height', options.height);
  url.searchParams.set('frames', '3600');
  if (options.scan) url.searchParams.set('scan', '1');
  await page.goto(url.href);
  await page.waitForSelector('body[data-ready]', { state: 'attached' });
  const label = await page.innerText('#backend');
  if (label !== options.backend + ' · hardware-reported')
    throw Error('Hardware required. ' + label);
  if (options.scan)
    await page.waitForFunction(
      () => Number(document.body.dataset.scanPages) > 0,
    );
  for (let i = 0; i < 3; i++) {
    await page.click('#measure');
    await page.waitForFunction(
      () => document.querySelector('#measure').textContent === 'Measure',
      null,
      { timeout: 1800000 },
    );
    if (errors.length) throw Error(errors.join('\n'));
    if (!(await page.isVisible('#report')))
      throw Error(await page.innerText('#status'));
    const download = page.waitForEvent('download');
    await page.click('#report');
    const result = JSON.parse(
      await readFile(await (await download).path(), 'utf8'),
    );
    if (result.build !== (await page.getAttribute('html', 'data-build')))
      throw Error('Build changed');
    runs.push(result);
  }
  const report = playerBaseline(runs, options);
  const name =
    'player-' +
    options.backend +
    '-' +
    options.height +
    '-' +
    Date.now() +
    '.json';
  await writeFile(name, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(name);
  if (!report.eligible) throw Error(report.issues.filter(Boolean).join(', '));
  console.log(
    'Median frame and GPU p95 (ms)',
    report.medianFrameP95Ms,
    report.medianGpuP95Ms,
  );
}
async function main() {
  const [label, backend = 'webgpu', height = '1080', frames = '120'] =
    process.argv.slice(2);
  if (
    !label ||
    !['webgpu', 'webgl2'].includes(backend) ||
    !['1080', '1440', '2160'].includes(height) ||
    !['120', '3600', '18000', 'player'].includes(frames)
  )
    throw Error(
      'Expected device label, backend, output height and frame count',
    );
  const player = frames === 'player';
  const browser = await chromium.launch({
    args: player ? ['--enable-gpu', '--disable-software-rasterizer'] : [],
    headless: process.env.WILDER_HEADLESS === '1',
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(120000);
    const url = new URL(
      player ? 'index.html' : 'reality.html',
      process.env.WILDER_URL || 'http://127.0.0.1:3142/',
    );
    url.searchParams.set('backend', backend);
    await page.goto(new URL('src/reality-metrics.js', url).href);
    if (backend === 'webgpu') {
      const info = await page.evaluate(async () => {
        const adapter = await navigator.gpu?.requestAdapter({
          powerPreference: 'high-performance',
        });
        return (
          adapter && {
            fallback: adapter.info?.isFallbackAdapter,
            name: adapter.info?.description || adapter.info?.vendor,
          }
        );
      });
      if (
        !info ||
        info.fallback ||
        /swiftshader|llvmpipe|software|warp/i.test(info.name)
      )
        throw Error(
          'No physical WebGPU adapter available. ' + JSON.stringify(info),
        );
    }
    if (player) {
      if (backend === 'webgl2') {
        const name = await page.evaluate(() => {
          const gl = document
            .createElement('canvas')
            .getContext('webgl2', { failIfMajorPerformanceCaveat: true });
          const ext = gl?.getExtension('WEBGL_debug_renderer_info');
          return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        });
        const { adapterClass } = await import('../src/survey-benchmark.js');
        if (adapterClass({ gpu: name }) !== 'hardware-reported')
          throw Error('No physical WebGL2 adapter available. ' + name);
      }
      await measurePlayer(page, url, {
        backend,
        height: Number(height),
        device: label,
        scan: process.env.WILDER_SCAN === '1',
      });
      return;
    }
    await page.goto(url.href);
    await page.waitForSelector('fieldset:enabled');
    const status = await page.innerText('#status');
    if (/software renderer/i.test(status) || !status.startsWith(backend))
      throw Error('No matching hardware candidate. ' + status);
    await page.selectOption('#view', 'District drive');
    await page.waitForSelector('fieldset:enabled');
    await page.fill('#device', label);
    await page.selectOption('#frames', frames);
    await page.selectOption('#outputHeight', height);
    const download = page.waitForEvent('download', {
      timeout: Math.max(120000, Number(frames) * 500),
    });
    await page.click('#run');
    const report = JSON.parse(
      await readFile(await (await download).path(), 'utf8'),
    );
    if (
      report.renderer.software ||
      report.size[1] !== Number(height) ||
      report.frames !== Number(frames) ||
      report.backend !== backend
    )
      throw Error('Unexpected adapter or workload');
    const file = 'cedar-' + backend + '-' + height + '-' + Date.now() + '.json';
    await writeFile(file, JSON.stringify(report, null, 2), { flag: 'wx' });
    console.log(file, report.renderer.gpu, report.stats, report.gpuTiming);
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
