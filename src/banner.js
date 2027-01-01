// Vertical strips on a pinned, wind-driven fabric sign, in metres.
const columns = 10,
  spacing = 0.13;
export function bannerState() {
  return Array.from({ length: columns }, (_, i) => ({
    x: i * spacing,
    y: 0,
    z: 0,
    px: i * spacing,
    py: 0,
    pz: 0,
  }));
}
export function advanceBanner(points, t, dt, wind) {
  for (let i = 1; i < columns; i++) {
    const p = points[i];
    const force = wind * (8 + 5 * Math.sin(6 * t - 0.9 * i));
    const x = p.x,
      y = p.y,
      z = p.z;
    p.x += 0.97 * (x - p.px) + force * dt * dt;
    p.y += 0.97 * (y - p.py) - 5 * dt * dt;
    p.z += 0.96 * (z - p.pz) + wind * 9 * Math.sin(8 * t - i * 0.65) * dt * dt;
    p.px = x;
    p.py = y;
    p.pz = z;
  }
  for (let k = 0; k < 8; k++) {
    for (let i = 1; i < columns; i++) {
      const a = points[i - 1],
        b = points[i];
      const x = b.x - a.x,
        y = b.y - a.y,
        z = b.z - a.z;
      const scale =
        (1 - spacing / (Math.hypot(x, y, z) || spacing)) * (i === 1 ? 1 : 0.5);
      b.x -= x * scale;
      b.y -= y * scale;
      b.z -= z * scale;
      if (i > 1) {
        a.x += x * scale;
        a.y += y * scale;
        a.z += z * scale;
      }
    }
  }
}
export function bannerMesh() {
  const indices = [];
  for (let i = 0; i < 2 * columns - 2; i += 2)
    indices.push(
      i,
      i + 1,
      i + 2,
      i + 2,
      i + 1,
      i + 3,
      i + 2,
      i + 1,
      i,
      i + 3,
      i + 1,
      i + 2,
    );
  return {
    positions: new Float32Array(columns * 6),
    normals: new Float32Array(columns * 6),
    indices: new Uint16Array(indices),
  };
}
export function poseBanner(mesh, points) {
  points.forEach(({ x, y, z }, i) => {
    const a = points[Math.max(0, i - 1)],
      b = points[Math.min(columns - 1, i + 1)];
    const dx = b.x - a.x,
      dz = b.z - a.z,
      l = Math.hypot(dx, dz) || 1;
    mesh.positions.set([x, y, z, x, y - 0.58, z], 6 * i);
    mesh.normals.set([-dz / l, 0, dx / l, -dz / l, 0, dx / l], 6 * i);
  });
  mesh.revision = (mesh.revision ?? 0) + 1;
}
