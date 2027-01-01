// Bake static architecture into one indexed mesh per finish. Profiles run
// counterclockwise in the YZ plane, extruded along X. Colours are linear.
export function siteGeometry(scene) {
  const groups = new Map();
  function prism(finish, color, x, width, profile) {
    if (!groups.has(finish))
      groups.set(finish, {
        positions: [],
        normals: [],
        colors: [],
        indices: [],
      });
    const group = groups.get(finish);
    const { positions, normals, colors, indices } = group;
    if (finish.tileMetres) group.uvs ??= [];
    function face(points, normal) {
      const start = positions.length / 3;
      for (const p of points) {
        positions.push(...p);
        if (group.uvs) {
          const [x, y, z] = p,
            tile = finish.tileMetres;
          if (normal[1]) group.uvs.push(x / tile, z / tile);
          else group.uvs.push((normal[0] ? z : x) / tile, -y / tile);
        }
        normals.push(...normal);
        colors.push(...color);
      }
      for (let i = 2; i < points.length; i++)
        indices.push(start, start + i - 1, start + i);
    }
    const left = profile.map(([y, z]) => [x - width / 2, y, z]);
    const right = profile.map(([y, z]) => [x + width / 2, y, z]);
    face(right, [1, 0, 0]);
    face([...left].reverse(), [-1, 0, 0]);
    profile.forEach(([y, z], i) => {
      const j = (i + 1) % profile.length,
        dy = profile[j][0] - y,
        dz = profile[j][1] - z,
        l = Math.hypot(dy, dz);
      face([left[i], left[j], right[j], right[i]], [0, dz / l, -dy / l]);
    });
  }
  function box(f, c, x, y, z, w, h, d) {
    prism(f, c, x, w, [
      [y - h / 2, z - d / 2],
      [y + h / 2, z - d / 2],
      [y + h / 2, z + d / 2],
      [y - h / 2, z + d / 2],
    ]);
  }
  function flush() {
    for (const [material, data] of groups) {
      const mesh = {};
      for (const [key, values] of Object.entries(data))
        mesh[key] =
          key === 'indices'
            ? new Uint32Array(values)
            : new Float32Array(values);
      scene.add({ mesh, material });
    }
    groups.clear();
  }
  return { box, prism, flush };
}
