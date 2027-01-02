import { duration, shot } from './world-project.js';
import { measureSurvey } from './survey-benchmark.js';

// A fixed camera path makes the same project repeatable across refresh rates.
// Use the survey timer plumbing, with a distinct scene and no route verdict.
export async function profileWorld(
  stage,
  project,
  { signal, progress, build, browser, next, frames = 120 },
) {
  const span = frames === 3600 ? 720 : 120;
  const { scans } = stage;
  const before = { ...scans?.network };
  const peak = {
    vertices: 0,
    fallbackVertices: 0,
    dispatches: 0,
    paletteBytes: 0,
    residentBytes: 0,
  };
  let blendedDraws = 0,
    scanPages = 0,
    sourceBytes = 0;
  const assets = [...stage.assets.values()];
  const geometry = assets.reduce((n, a) => n + a.geometry, 0);
  const context = {
    scene: 'wilder-player-v1',
    build,
    browser,
    objects: project.objects.length,
    keys: project.keys.length,
    modelBytes: assets.reduce((n, a) => n + a.file.size, 0),
    gi: project.gi,
    sequenceSeconds: duration,
    passes: frames / span,
  };
  const report = await measureSurvey({
    renderer: stage.renderer,
    frames,
    signal,
    progress,
    context,
    next,
    draw(i) {
      const t = ((Math.max(0, i) % span) * duration) / (span - 1);
      stage.submit(
        project,
        shot(project.keys, t),
        i !== -12 && !(i > 0 && i % span === 0),
        false,
      );
      const stats = stage.renderer.renderStats;
      if (i >= 0) {
        for (const k in peak)
          peak[k] = Math.max(peak[k], stats.skinning?.[k] ?? 0);
        blendedDraws = Math.max(blendedDraws, stats.blendedDraws ?? 0);
        scanPages = Math.max(scanPages, scans?.pages.size ?? 0);
        sourceBytes = Math.max(sourceBytes, scans?.bytes ?? 0);
      }
      return {
        ...stage.stats(),
        scanBytes: geometry + (scans?.geometryBytes ?? 0),
        leg: frames === 120 ? 'Sequence' : 'Pass ' + (1 + Math.floor(i / span)),
      };
    },
  });
  report.peakSkinning = peak;
  report.peakBlendedDraws = blendedDraws;
  if (scans)
    report.streaming = {
      tiles: scans.tiles.length,
      peakPages: scanPages,
      peakSourceBytes: sourceBytes,
      requests: scans.network.requests - before.requests,
      aborts: scans.network.aborts - before.aborts,
      completedBytes: scans.network.bytes - before.bytes,
      error: scans.error ?? null,
      failed: scans.failed.size,
      pending: !!scans.pending,
    };
  return report;
}
