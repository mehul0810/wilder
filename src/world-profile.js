import { duration, shot } from './world-project.js';
import { measureSurvey } from './survey-benchmark.js';

// A fixed camera path makes the same project repeatable across refresh rates.
// Use the survey timer plumbing, with a distinct scene and no route verdict.
export async function profileWorld(
  stage,
  project,
  { signal, progress, build, browser, next },
) {
  const frames = 120;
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
  };
  return measureSurvey({
    renderer: stage.renderer,
    frames,
    signal,
    progress,
    context,
    next,
    draw(i) {
      const t = (Math.max(0, i) * duration) / (frames - 1);
      stage.submit(project, shot(project.keys, t), i !== -12, false);
      return { ...stage.stats(), scanBytes: geometry, leg: 'Sequence' };
    },
  });
}
