import { placeTiles, centerPlacement } from './scan-placement.js';
import { AdaptiveResolution, streamBudget } from './render-quality.js';
import { adapterClass } from './survey-benchmark.js';

const $ = (q) => document.querySelector(q);
export function surveyControls({
  scene,
  camera,
  renderer,
  options,
  refresh,
  benchmark,
}) {
  const dialog = $('#graphics'),
    files = $('#files'),
    status = $('#scanStatus'),
    results = $('#results');
  const resolve = $('#resolve'),
    gi = $('#gi'),
    volume = $('#volume'),
    shafts = $('#shafts'),
    ssr = $('#ssr'),
    contact = $('#contact'),
    canvas = renderer.canvas;
  const stats = renderer.renderStats;
  const budget = streamBudget(navigator.deviceMemory, stats.software);
  const gpu = renderer.name === 'webgpu',
    lens = $('#lens'),
    pages = $('#shadowPages'),
    depth = $('#depthCull');
  $('#pagesRow').hidden = $('#depthRow').hidden = !gpu;
  lens.checked = options.get('lens') === '1';
  pages.checked = gpu && options.get('pages') === '1';
  depth.checked =
    gpu &&
    (options.has('cull') ? options.get('cull') === '1' : !stats.software);
  const output = $('#output'),
    adaptive = renderer.quality;
  const switchBackend = $('#switchBackend');
  switchBackend.textContent = gpu ? 'Reload in WebGL2' : 'Reload in WebGPU';
  switchBackend.onclick = () => {
    const query = new URLSearchParams(options);
    query.set('backend', gpu ? 'webgl2' : 'webgpu');
    query.set('resolve', resolve.value);
    for (const [key, input] of [
      ['gi', gi],
      ['clouds', volume],
      ['shafts', shafts],
      ['ssr', ssr],
      ['contact', contact],
      ['lens', lens],
    ])
      query.set(key, Number(input.checked));
    location.search = query.toString();
  };
  let scans,
    project,
    epoch = 0,
    report;
  const reset = () => renderer.post?.invalidateHistory();
  function display() {
    $('#device').textContent = [
      renderer.name,
      adapterClass(stats),
      stats.gpu,
      stats.internalSize?.join(' × ') +
        ' → ' +
        canvas.width +
        ' × ' +
        canvas.height,
      (stats.probes ?? 0) + ' probes',
      scene.terrainRadius ? scene.terrainRadius * 64 + ' m terrain radius' : '',
      budget.geometryBytes / 1048576 + ' MiB scan budget',
      scene.virtualAtlas
        ? scene.virtualAtlas.slots.size + ' material pages'
        : 'Scan unavailable',
      stats.reflectionCaptureFailed ? 'Screen reflections unavailable' : '',
      renderer.temporalEnabled && !stats.temporal ? 'Temporal unavailable' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function scanStatus() {
    if (!scans) return;
    const message =
      scans.error ||
      [
        scans.pages.size + (scans.pages.size === 1 ? ' tile' : ' tiles'),
        scans.refined + ' refined',
        (scans.geometryBytes / 1048576).toFixed(1) + ' MiB geometry',
        scans.mode,
      ].join(' · ');
    if (status.textContent !== message) status.textContent = message;
  }
  function update() {
    if (!scans) return;
    const count = scans.pages.size;
    scans.update(camera.position, {
      target: camera.target,
      fov: camera.fov,
      width: canvas.width,
      height: canvas.height,
    });
    if (count !== scans.pages.size) reset();
    scanStatus();
  }
  function unload() {
    epoch++;
    scans?.dispose();
    scans = project = null;
    $('#save').hidden = true;
    results.textContent = '';
    $('#placement').hidden = true;
    files.value = '';
    status.textContent = '';
    $('#removeScan').hidden = true;
    reset();
  }
  const axes = ['#scanX', '#scanY', '#scanZ'].map($);
  const message = $('#placementStatus');
  function setPlacement(next, placement = {}) {
    const { ScanStream } = next;
    const tiles = placeTiles(next.local, placement);
    const replacement = new ScanStream(
      scene,
      renderer,
      tiles,
      (changed = true) => {
        scanStatus();
        if (changed) {
          reset();
          refresh();
        }
      },
      undefined,
      undefined,
      budget.geometryBytes,
    );
    scans?.dispose();
    scans = replacement;
    $('#removeScan').hidden = false;
    project = next;
    scans.placement = placement;
    axes.forEach((el, i) => (el.value = placement.translation?.[i] ?? 0));
    $('#scanYaw').value = placement.yaw ?? 0;
    $('#scanScale').value = placement.scale ?? 1;
    $('#save').hidden = true;
    results.textContent = '';
    message.textContent = '';
    reset();
    update();
    refresh();
  }
  for (const id of ['aimScan', 'applyScan', 'resetScan', 'saveScan']) {
    $('#' + id).onclick = () => {
      if (!project) return;
      try {
        const yaw = $('#scanYaw').valueAsNumber,
          scale = $('#scanScale').valueAsNumber;
        const placement =
          id === 'resetScan'
            ? project.manifest.placement
            : id === 'aimScan'
              ? centerPlacement(project.local, camera.target, yaw, scale)
              : { translation: axes.map((el) => el.valueAsNumber), yaw, scale };
        if (id === 'saveScan') {
          placeTiles(project.local, placement);
          const json = JSON.stringify({ ...project.manifest, placement });
          const blob = new Blob([json], { type: 'application/json' });
          if (blob.size > 1048576)
            throw Error('Layout exceeds manifest size limit');
          const link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = 'layout.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          message.textContent = 'Load layout.json with the same GLB files.';
        } else {
          setPlacement(project, placement);
          if (id !== 'resetScan') dialog.close();
        }
      } catch (e) {
        message.textContent = e.message;
      }
    };
  }
  files.onchange = async () => {
    const selection = [...files.files];
    if (!selection.length) return;
    const id = ++epoch;
    $('#run').disabled = true;
    files.disabled = true;
    try {
      const { scanProject, ScanStream } = await import('./scan-stream.js');
      const next = await scanProject(selection);
      if (id !== epoch) return;
      setPlacement({ ...next, ScanStream }, next.manifest.placement);
      $('#placement').hidden = false;
    } catch (e) {
      if (id === epoch) status.textContent = e.message;
    } finally {
      files.value = '';
      files.disabled = false;
      $('#run').disabled = false;
    }
  };
  $('#removeScan').onclick = () => {
    unload();
    refresh();
  };
  function apply() {
    adaptive.resetFeedback();
    renderer.quality =
      output.value === '0' ? adaptive : new AdaptiveResolution('ultra');
    renderer.adaptiveResolution = renderer.quality === adaptive;
    renderer.quality.fixedHeight = Number(output.value);
    canvas.style.objectFit = renderer.adaptiveResolution ? 'fill' : 'contain';
    scene.cinematic = lens.checked;
    scene.shadowPages = pages.checked;
    renderer.occlusion = depth.checked;
    renderer.indirectLight = gi.checked;
    renderer.atmosphere.volumetric = volume.checked;
    renderer.atmosphere.shaftFog = shafts.checked;
    renderer.screenReflections = ssr.checked;
    renderer.contactShadows = contact.checked;
    renderer.temporalEnabled = resolve.value !== 'native';
    renderer.temporalScale = resolve.value === 'up' ? 2 / 3 : 1;
    renderer.resize();
    reset();
    $('#save').hidden = true;
    results.textContent = '';
  }
  shafts.checked = options.has('shafts')
    ? options.get('shafts') === '1'
    : !stats.software && (navigator.deviceMemory ?? 8) > 4;
  ssr.checked = options.has('ssr')
    ? options.get('ssr') === '1'
    : gpu && !stats.software;
  contact.checked = options.get('contact') === '1';
  gi.checked = options.get('gi') !== '0';
  volume.checked = options.has('clouds')
    ? options.get('clouds') === '1'
    : !stats.software;
  resolve.value = ['up', 'taa'].includes(options.get('resolve'))
    ? options.get('resolve')
    : 'native';
  apply();
  for (const control of [
    output,
    resolve,
    gi,
    volume,
    shafts,
    ssr,
    contact,
    lens,
    pages,
    depth,
  ])
    control.onchange = () => {
      apply();
      refresh();
      display();
    };
  $('#settings').onclick = () => {
    display();
    dialog.showModal();
  };
  $('#close').onclick = () => dialog.close();
  const baselineOption = $('#frames option[value="baseline"]');
  baselineOption.disabled = adapterClass(stats) !== 'hardware-reported';
  const enduranceOption = $('#frames option[value="endurance"]');
  enduranceOption.disabled = baselineOption.disabled;
  if (enduranceOption.disabled)
    enduranceOption.textContent = 'Endurance · hardware required';
  if (baselineOption.disabled)
    baselineOption.textContent = 'Baseline · hardware required';
  $('#run').onclick = async () => {
    dialog.close();
    $('#save').hidden = true;
    $('#measuring').hidden = false;
    $('#measuring span').textContent = 'Preparing…';
    try {
      const value = $('#frames').value;
      report =
        value === 'endurance'
          ? await benchmark(3600, scans, 'endurance')
          : value === 'baseline'
            ? await benchmark(3600, scans, 3)
            : await benchmark(Number(value), scans);
      results.textContent = report.runs
        ? [
            report.eligible
              ? 'Hardware-reported · ' + report.runs.length + ' runs'
              : report.issues.find(Boolean),
            report.medianP95Ms.toFixed(1) + ' ms median p95',
            report.worstP95Ms.toFixed(1) + ' ms worst p95',
            report.measuredMs
              ? Math.round(report.measuredMs / 1000) + ' s measured'
              : '',
            report.gpuDriftPercent != null
              ? report.gpuDriftPercent.toFixed(1) + '% GPU p95 change'
              : '',
            report.eligible
              ? report.targetHz
                ? report.targetHz + ' Hz pacing target met'
                : 'Below 30 Hz pacing target'
              : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : [
            report.classification,
            report.pacing.meanFps.toFixed(1) + ' FPS',
            report.pacing.p95Ms.toFixed(1) + ' ms p95',
            report.submissionTiming.p95Ms.toFixed(2) + ' ms submission p95',
            report.gpuTiming
              ? report.gpuTiming.medianMs.toFixed(2) + ' ms median GPU'
              : 'No verified GPU timing',
          ].join(' · ');
      $('#save').hidden = false;
    } catch (e) {
      results.textContent = e.message;
    } finally {
      $('#measuring').hidden = true;
      if (!$('#settings').disabled) {
        display();
        dialog.showModal();
      }
    }
  };
  $('#save').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    );
    link.download = 'glass-tarn-' + renderer.name + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return { update, dispose: unload };
}
