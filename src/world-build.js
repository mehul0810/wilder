import { validateProject } from './world-project.js';

// A flat, stored ZIP32 archive. Keep original File slices instead of making
// another contiguous copy of the full scene or recompressing gzip and JPEG.
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
async function crc32(blob) {
  let crc = -1;
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return ~crc >>> 0;
      for (const byte of value) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
    }
  } finally {
    reader.releaseLock();
  }
}
function fields(...values) {
  const buffer = new DataView(
    new ArrayBuffer(values.reduce((n, v) => n + (Array.isArray(v) ? 4 : 2), 0)),
  );
  let offset = 0;
  for (const value of values) {
    if (Array.isArray(value)) {
      buffer.setUint32(offset, value[0], true);
      offset += 4;
    } else {
      buffer.setUint16(offset, value, true);
      offset += 2;
    }
  }
  return buffer;
}
async function archive(entries) {
  const files = [],
    directory = [];
  let offset = 0,
    bytes = 0;
  for (const [path, file] of entries) {
    const name = new TextEncoder().encode(path);
    const common = [
      20,
      0x800,
      0,
      0,
      33,
      [await crc32(file)],
      [file.size],
      [file.size],
      name.length,
      0,
    ];
    const local = fields([0x04034b50], ...common);
    const central = fields([0x02014b50], 20, ...common, 0, 0, 0, [0], [offset]);
    files.push(local, name, file);
    directory.push(central, name);
    offset += local.byteLength + name.length + file.size;
    bytes += central.byteLength + name.length;
  }
  const end = fields(
    [0x06054b50],
    0,
    0,
    entries.size,
    entries.size,
    [bytes],
    [offset],
    0,
  );
  return new Blob([...files, ...directory, end], { type: 'application/zip' });
}

async function runtimeSource(path) {
  const response = await fetch(new URL('../' + path, import.meta.url), {
    mode: 'same-origin',
  });
  if (!response.ok) throw Error('Missing runtime file ' + path);
  return response.text();
}
// The runtime uses flat, literal sibling module URLs for static imports,
// dynamic renderer selection and module workers. Only traverse engine code.
async function runtime(read) {
  const files = new Map();
  const [html, css] = await Promise.all([
    read('player.html'),
    read('src/player.css'),
  ]);
  if (!html.includes('data-world="demo"'))
    throw Error('Invalid player template');
  files.set(
    'index.html',
    new Blob([
      html.replace(
        'data-world="demo"',
        `data-world="build" data-build="${crypto.randomUUID()}"`,
      ),
    ]),
  );
  files.set('src/player.css', new Blob([css]));
  const names = new Set(['player.js']);
  while (true) {
    const batch = [...names].filter((name) => !files.has('src/' + name));
    if (!batch.length) return files;
    const sources = await Promise.all(batch.map((name) => read('src/' + name)));
    sources.forEach((source, i) => {
      if (/^\s*</.test(source) || !source.trim())
        throw Error('Invalid module ' + batch[i]);
      files.set('src/' + batch[i], new Blob([source]));
      for (const [, name] of source.matchAll(/['"]\.\/([a-z0-9-]+\.js)['"]/gi))
        names.add(name);
    });
  }
}

export async function buildWorld(doc, assets, read = runtimeSource) {
  const project = structuredClone(validateProject(doc));
  const entries = new Map();
  let total = 0;
  for (const o of project.objects) {
    if (o.kind !== 'model') continue;
    const file = assets.get(o.file)?.file;
    if (!file?.size) throw Error('Relink before building: ' + o.file);
    total += file.size;
    if (total > 128 * 1024 ** 2)
      throw Error('Build exceeds 128 MiB of model files');
    // Never derive archive paths from user input. Store expanded GLBs so
    // hosts cannot silently double-decompress a .gz asset.
    o.file = 'model-' + (entries.size + 1) + '.glb';
    entries.set(o.file, file);
  }
  const manifest = new Blob([JSON.stringify(project, null, 2)]);
  if (manifest.size > 1024 ** 2) throw Error('World manifest exceeds 1 MiB');
  entries.set('world.json', manifest);
  for (const [name, file] of await runtime(read)) entries.set(name, file);
  return archive(entries);
}
