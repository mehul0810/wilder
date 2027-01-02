const paths = {
  undo: 'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
  redo: 'M15 5l6 6-6 6m6-6H10a6 6 0 0 0-6 6v2',
  folder: 'M2 19V5h7l2 3h10v4M2 19l3-8h18l-3 8Z',
  save: 'M4 3h13l4 4v14H3V3Zm3 18v-8h10v8M8 3v5h8V3',
  play: 'M6 3v18l15-9Z',
  pause: 'M7 4h3v16H7zm8 0h3v16h-3z',
  layers: 'm2 7 10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5',
  sliders: 'M3 7h4m5 0h9M3 17h10m5 0h3M7 5h5v4H7zm6 10h5v4h-5Z',
  sun: 'M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0',
  camera: 'M2 5h14v14H2ZM16 10l6-4v12l-6-4Z',
  cube: 'm3 7 9-5 9 5v10l-9 5-9-5Zm0 0 9 5 9-5m-9 5v10',
  pine: 'm12 2 6 9h-3l5 7H4l5-7H6ZM12 18v4',
  upload: 'M12 16V3m-6 6 6-6 6 6M3 15v6h18v-6',
  film: 'M2 4h20v16H2Zm5 0v16M17 4v16M2 9h5m10 0h5M2 15h5m10 0h5',
  start: 'M5 4v16m14-16v16L7 12Z',
  key: 'M14 4 6 12l8 8 8-8ZM2 5v6M-1 8h6',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  orbit:
    'M3 15a9 9 0 0 1 16-8l2 3m0-6v6h-6M21 14a9 9 0 0 1-16 3l-2-3m0 6v-6h6M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  hand: 'M7 12V5a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 3 0v6-3a2 2 0 0 1 3 0v8a7 7 0 0 1-7 6c-5 0-7-3-12-10q0-4 5 0Z',
  focus: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  close: 'm5 5 14 14M5 19 19 5',
};
export function icon(el, name = el.dataset.icon) {
  el.querySelector('.icon')?.remove();
  el.insertAdjacentHTML(
    'afterbegin',
    '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="' +
      paths[name] +
      '"/></svg>',
  );
}
export function landscapeIcon(el, i) {
  const [top, bottom, far, near] = [
    ['#849cbc', '#ffd197', '#8b7163', '#433f3e'],
    ['#778c9b', '#e0e4de', '#97aaad', '#506569'],
    ['#363d4c', '#a1b4c1', '#4c6574', '#1a303c'],
  ][i];
  el.insertAdjacentHTML(
    'afterbegin',
    `<svg viewBox="0 0 65 42" preserveAspectRatio="none" aria-hidden="true"><linearGradient id="sky${i}" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".75" stop-color="${bottom}"/></linearGradient><path fill="url(#sky${i})" d="M0 0h65v42H0z"/>${i === 0 ? '<circle cx="39" cy="19" r="6" fill="#fff2ba"/>' : ''}<path fill="${far}" d="m0 21 12 4 9-7 7 5 9 5 11-6 4 2 13-11v19H0Z"/><path fill="${near}" d="m0 15 15 8 6 5 14 4H0Zm65 6L42 33h23ZM0 38l18-2 7 2 40-3v7H0Z"/></svg>`,
  );
}
