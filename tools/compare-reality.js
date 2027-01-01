import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { frameStats } from '../src/reality-metrics.js';

function readRun(path) {
  const report = JSON.parse(readFileSync(path, 'utf8'));
  const {
    scene,
    view,
    camera,
    sky,
    backend,
    browser,
    size,
    renderer,
    intervals,
  } = report;
  const { gpu, software, shadowSize, hdr } = renderer;
  if (
    !['cedar-v1', 'cedar-v2', 'cedar-v3', 'cedar-v4'].includes(scene) ||
    (scene !== 'cedar-v1' && typeof report.planarWater !== 'boolean') ||
    (scene === 'cedar-v4' && typeof report.asphaltMaps !== 'boolean') ||
    (['cedar-v3', 'cedar-v4'].includes(scene) &&
      (typeof renderer.softShadows !== 'boolean' ||
        ![0, 16].includes(renderer.bounceSamples))) ||
    !view ||
    !camera?.position ||
    !sky?.hour ||
    !backend ||
    !browser ||
    !gpu ||
    typeof software !== 'boolean' ||
    size?.length !== 2 ||
    !size.every((x) => Number.isInteger(x) && x > 0) ||
    !Array.isArray(intervals) ||
    intervals.length !== 120 ||
    !intervals.every((x) => Number.isFinite(x) && x > 0)
  ) {
    throw Error('Invalid Cedar Court report in ' + path);
  }
  return {
    context: {
      asphaltMaps: report.asphaltMaps,
      planarWater: report.planarWater,
      softShadows: renderer.softShadows,
      bounceSamples: renderer.bounceSamples,
      scene,
      view,
      camera,
      sky,
      backend,
      browser,
      size,
      gpu,
      software,
      shadowSize,
      hdr,
    },
    stats: frameStats(intervals),
  };
}
try {
  const [baseline, candidate, limit = '10'] = process.argv.slice(2);
  if (
    !baseline ||
    !candidate ||
    !Number.isFinite(Number(limit)) ||
    Number(limit) < 0
  )
    throw Error(
      'Usage: node tools/compare-reality.js baseline.json candidate.json [allowed-percent]',
    );
  const a = readRun(baseline),
    b = readRun(candidate);
  deepStrictEqual(
    a.context,
    b.context,
    'Mismatched scenes, views, lighting, devices or render settings',
  );
  const change = (100 * (b.stats.p95Ms - a.stats.p95Ms)) / a.stats.p95Ms;
  console.log(
    JSON.stringify(
      {
        context: a.context,
        baseline: a.stats,
        candidate: b.stats,
        p95ChangePercent: change,
        allowedPercent: Number(limit),
      },
      null,
      2,
    ),
  );
  if (a.context.software)
    console.warn('Software renderer. Use for integration checks only.');
  if (change > Number(limit)) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
