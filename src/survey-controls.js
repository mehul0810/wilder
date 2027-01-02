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
    canvas = renderer.canvas;
  const stats = renderer.renderStats;
  let scans,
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
    scans = null;
    files.value = '';
    status.textContent = '';
    $('#removeScan').hidden = true;
    reset();
  }
  files.onchange = async () => {
    const selection = [...files.files];
    if (!selection.length) return;
    const id = ++epoch;
    $('#run').disabled = true;
    files.disabled = true;
    try {
      const { scanTiles, ScanStream } = await import('./scan-stream.js');
      const tiles = await scanTiles(selection);
      if (id !== epoch) return;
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
      );
      scans?.dispose();
      scans = replacement;
      $('#removeScan').hidden = false;
      reset();
      update();
      refresh();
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
    renderer.indirectLight = gi.checked;
    renderer.atmosphere.volumetric = volume.checked;
    renderer.temporalEnabled = resolve.value !== 'native';
    renderer.temporalScale = resolve.value === 'up' ? 2 / 3 : 1;
    renderer.resize();
    reset();
    $('#save').hidden = true;
    results.textContent = '';
  }
  gi.checked = options.get('gi') !== '0';
  volume.checked = options.has('clouds')
    ? options.get('clouds') === '1'
    : !stats.software;
  resolve.value = ['up', 'taa'].includes(options.get('resolve'))
    ? options.get('resolve')
    : 'native';
  apply();
  for (const control of [resolve, gi, volume])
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
  $('#run').onclick = async () => {
    dialog.close();
    $('#save').hidden = true;
    $('#measuring').hidden = false;
    $('#measuring span').textContent = 'Preparing…';
    try {
      report = await benchmark(Number($('#frames').value), scans);
      results.textContent = [
        report.classification,
        report.pacing.meanFps.toFixed(1) + ' FPS',
        report.pacing.p95Ms.toFixed(1) + ' ms p95',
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
