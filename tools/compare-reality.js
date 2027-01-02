import { summarizeSeries } from './reality-series.js';
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import {
  frameStats,
  pacingStats,
  sampleCounts,
} from '../src/reality-metrics.js';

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
  const v14 =
    scene === 'cedar-v14' || scene === 'cedar-v15' || scene === 'cedar-v16' || scene === 'cedar-v17';
  const v12 = v14 || scene === 'cedar-v13' || scene === 'cedar-v12';
  const layers = v12 || scene === 'cedar-v11';
  const cinema = layers || scene === 'cedar-v10';
  const calibrated = cinema || scene === 'cedar-v9';
  const lounge = calibrated || scene === 'cedar-v8';
  const virtual = lounge || scene === 'cedar-v7';
  const sustained = virtual || scene === 'cedar-v6';
  const current = sustained || scene === 'cedar-v5';
  const gl = backend === 'webgl2';
  if (
    (v14 &&
      (typeof report.feedback !== 'boolean' ||
        typeof report.occlusion !== 'boolean' ||
        (gl && (report.occlusion || report.feedback)))) ||
    (v12 &&
      (!Array.isArray(size) ||
        !Array.isArray(renderer.internalSize) ||
        renderer.internalSize.length !== 2 ||
        typeof renderer.temporal !== 'boolean' ||
        renderer.temporal !== (report.resolve !== 'off') ||
        size.some(
          (v, i) =>
            renderer.internalSize[i] !==
            Math.max(
              gl ? 2 : 1,
              Math.round(v * (report.resolve === 'up' ? 2 / 3 : 1)),
            ),
        ))) ||
    (layers &&
      (typeof report.polish !== 'boolean' ||
        typeof report.objects !== 'boolean')) ||
    (cinema &&
      (typeof report.shutter !== 'boolean' ||
        typeof sky?.shaftFog !== 'boolean' ||
        ![0, 1.4, 2.8].includes(camera?.aperture) ||
        !Number.isFinite(camera.focus) ||
        camera.focus <= 0)) ||
    (calibrated &&
      (typeof report.native4K !== 'boolean' ||
        ![-2, -1, 0, 1, 2].includes(sky?.compensationEV) ||
        (report.native4K &&
          (size?.[0] !== 3840 ||
            size?.[1] !== 2160 ||
            report.resolve !== 'off' ||
            (gl &&
              (renderer.internalSize?.[0] !== 3840 ||
                renderer.internalSize?.[1] !== 2160)))))) ||
    (lounge && typeof report.lamps !== 'boolean') ||
    (virtual &&
      (typeof report.detail?.enabled !== 'boolean' ||
        ![0, v14 || scene === 'cedar-v13' ? 48 : calibrated ? 32 : 24].includes(
          report.detail.probes,
        ) ||
        report.detail.probes !== renderer.probes ||
        ![
          'peakClusters',
          'peakGeometryBytes',
          'peakTiles',
          'atlasBytes',
          'batches',
          'tiles',
        ].every(
          (k) =>
            Number.isSafeInteger(report.detail[k]) && report.detail[k] >= 0,
        ))) ||
    (sustained &&
      (!sampleCounts.includes(report.frames) ||
        typeof report.deviceLabel !== 'string' ||
        report.deviceLabel.length > 100 ||
        !Number.isFinite(report.pixelRatio) ||
        report.pixelRatio <= 0 ||
        !['uploads', 'evictions', 'fallbackLots', 'peakBytes'].every(
          (key) =>
            Number.isSafeInteger(report.streaming?.[key]) &&
            report.streaming[key] >= 0,
        ) ||
        report.streaming.peakBytes < report.districtBytes ||
        typeof renderer.transmission !== 'boolean')) ||
    (current &&
      (!['webgpu', 'webgl2'].includes(backend) ||
        !['clear', 'mist', 'rain', 'snow'].includes(report.weather) ||
        !(gl || v12 ? ['off', 'taa', 'up'] : ['off']).includes(
          report.resolve,
        ) ||
        typeof report.city !== 'boolean' ||
        !Number.isSafeInteger(report.districtBytes) ||
        report.districtBytes < 0 ||
        typeof renderer.softShadows !== 'boolean' ||
        (gl &&
          (![0, 16].includes(renderer.bounceSamples) ||
            typeof renderer.temporal !== 'boolean' ||
            typeof renderer.transmission !== 'boolean' ||
            !Array.isArray(renderer.internalSize) ||
            renderer.internalSize.length !== 2 ||
            !renderer.internalSize.every(
              (v) => Number.isInteger(v) && v > 0,
            ))))) ||
    ![
      'cedar-v1',
      'cedar-v2',
      'cedar-v3',
      'cedar-v4',
      'cedar-v5',
      'cedar-v6',
      'cedar-v7',
      'cedar-v8',
      'cedar-v9',
      'cedar-v10',
      'cedar-v11',
      'cedar-v12',
      'cedar-v13',
      'cedar-v14',
      'cedar-v15',
      'cedar-v16',
      'cedar-v17',
    ].includes(scene) ||
    (scene !== 'cedar-v1' && typeof report.planarWater !== 'boolean') ||
    ((current || scene === 'cedar-v4') &&
      typeof report.asphaltMaps !== 'boolean') ||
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
    intervals.length !== (sustained ? report.frames : 120) ||
    !intervals.every((x) => Number.isFinite(x) && x > 0)
  ) {
    throw Error('Invalid Cedar Court report in ' + path);
  }
  return {
    context: {
      ...(v14
        ? { occlusion: report.occlusion, feedback: report.feedback }
        : {}),
      ...(layers ? { polish: report.polish, objects: report.objects } : {}),
      ...(cinema ? { shutter: report.shutter } : {}),
      ...(calibrated ? { native4K: report.native4K } : {}),
      ...(lounge ? { lamps: report.lamps } : {}),
      ...(virtual ? { detail: report.detail } : {}),
      ...(sustained
        ? {
            frames: report.frames,
            deviceLabel: report.deviceLabel,
            pixelRatio: report.pixelRatio,
            streaming: report.streaming,
          }
        : {}),
      ...(current
        ? {
            weather: report.weather,
            resolve: report.resolve,
            city: report.city,
            districtBytes: report.districtBytes,
            internalSize: renderer.internalSize,
            temporal: renderer.temporal,
            transmission: renderer.transmission,
          }
        : {}),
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
    intervals,
    stats: sustained ? pacingStats(intervals) : frameStats(intervals),
  };
}
function series(paths) {
  const summary = summarizeSeries(paths.map(readRun));
  console.warn(
    'Verify the physical adapter, thermal state and power mode independently.',
  );
  console.log(JSON.stringify(summary, null, 2));
}

function compare() {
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
  if (!a.context.software)
    console.warn('Check physical adapter and device conditions independently.');
  if (change > Number(limit)) process.exitCode = 1;
}
try {
  if (process.argv[2] === '--series') series(process.argv.slice(3));
  else compare();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
