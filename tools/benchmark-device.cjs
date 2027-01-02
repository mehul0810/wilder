// Optional Playwright harness. Uses the installed browser's normal GPU settings.
const { chromium } = require('playwright-core');
const { readFile, writeFile } = require('node:fs/promises');
async function main() {
  const [label, backend = 'webgpu', height = '1080', frames = '120'] =
    process.argv.slice(2);
  if (
    !label ||
    !['webgpu', 'webgl2'].includes(backend) ||
    !['1080', '1440', '2160'].includes(height) ||
    !['120', '3600', '18000'].includes(frames)
  )
    throw Error(
      'Expected device label, backend, output height and frame count',
    );
  const browser = await chromium.launch({
    headless: process.env.WILDER_HEADLESS === '1',
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(120000);
    const url = new URL(
      'reality.html',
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
