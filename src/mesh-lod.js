// Collapse adjacent, nearly coplanar vertices in the same spatial cell.
// Keep open edges fixed so independently authored tiles still meet.
export function meshLod(mesh, steps = 16) {
  const { positions: p, normals: n, indices: idx } = mesh;
  if (
    mesh.skinned ||
    mesh.revision != null ||
    !idx ||
    !n ||
    !p ||
    idx.length > 196608 ||
    p.length > 196608 ||
    idx.length < 12
  )
    return null;
  const count = p.length / 3,
    edges = new Map(),
    fixed = new Set();
  const min = [Infinity, Infinity, Infinity],
    max = min.map(() => -Infinity);
  for (let i = 0; i < p.length; i++) {
    min[i % 3] = Math.min(min[i % 3], p[i]);
    max[i % 3] = Math.max(max[i % 3], p[i]);
  }
  const size = Math.max(...max.map((v, i) => v - min[i])) / steps;
  if (!(size > 0)) return null;
  for (let i = 0; i < idx.length; i++) {
    const a = idx[i],
      b = idx[i - (i % 3) + ((i + 1) % 3)];
    const key = Math.min(a, b) * count + Math.max(a, b);
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  for (const [key, uses] of edges)
    if (uses !== 2) {
      fixed.add(Math.floor(key / count));
      fixed.add(key % count);
    }
  const parent = Uint32Array.from({ length: count }, (_, i) => i);
  const root = (i) => {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (const key of edges.keys()) {
    const a = root(Math.floor(key / count)),
      b = root(key % count);
    if (a === b || fixed.has(a) || fixed.has(b)) continue;
    let dot = 0,
      same = true;
    for (let k = 0; k < 3; k++) {
      if (
        Math.floor((p[3 * a + k] - min[k]) / size) !==
        Math.floor((p[3 * b + k] - min[k]) / size)
      )
        same = false;
      dot += n[3 * a + k] * n[3 * b + k];
    }
    if (same && dot > 0.95) parent[b] = a;
  }
  const reduced = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = root(idx[i]),
      b = root(idx[i + 1]),
      c = root(idx[i + 2]);
    if (a !== b && a !== c && b !== c) reduced.push(a, b, c);
  }
  if (!reduced.length || reduced.length === idx.length) return null;
  const coarse = new idx.constructor(reduced),
    live = p.slice();
  for (let i = 0; i < count; i++) parent[i] = root(i);
  mesh.positions = live;
  mesh.revision = 0;
  let last = 0;
  return {
    bytes: parent.byteLength + coarse.byteLength + p.byteLength,
    set(distance, range, renderer) {
      const t = Math.min(1, Math.max(0, (distance / range - 0.7) / 0.2));
      if (t === last) return;
      last = t;
      const blend = t * t * (3 - 2 * t);
      for (let i = 0; i < count; i++)
        for (let k = 0; k < 3; k++) {
          const j = i * 3 + k;
          live[j] = p[j] * (1 - blend) + p[3 * parent[i] + k] * blend;
        }
      const indices = t === 1 ? coarse : idx;
      if (mesh.indices !== indices) {
        renderer.releaseMesh(mesh);
        mesh.indices = indices;
      }
      mesh.revision++;
    },
  };
}
