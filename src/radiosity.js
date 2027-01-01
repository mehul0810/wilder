// A single diffuse volume for small interiors. Areas are represented by
// oriented discs. Clamp the row sums to conserve energy in tight rooms.
export function roomProbe(center, halfSize, patches) {
  const transfer = patches.map((a) => {
    const row = patches.map((b) => {
      if (a === b) return 0;
      const d = b.p.map((v, i) => v - a.p[i]);
      const distance = Math.hypot(...d);
      if (!distance) return 0;
      const facing = (n, sign) =>
        Math.max(0, n.reduce((s, v, i) => s + sign * v * d[i], 0) / distance);
      return (
        (facing(a.n, 1) * facing(b.n, -1) * b.area) /
        (Math.PI * distance * distance + b.area)
      );
    });
    const sum = Math.max(
      1,
      row.reduce((s, v) => s + v, 0),
    );
    return row.map((v) => v / sum);
  });
  const area = patches.reduce((s, p) => s + p.area, 0);
  let last, result;
  return {
    center,
    halfSize,
    sample(light) {
      if (last && last.every((v, i) => v === light[i])) return result;
      last = [...light];
      result = [0, 0, 0];
      let outgoing = patches.map((p) =>
        p.color.map(
          (c) =>
            c *
            p.exposure *
            Math.max(
              0,
              p.n.reduce((s, v, i) => s + v * light[i], 0),
            ),
        ),
      );
      // First bounce is already supplied by the reflective shadow map.
      for (let bounce = 2; bounce <= 4; bounce++) {
        outgoing = patches.map((p, i) =>
          p.color.map(
            (c, k) =>
              c * transfer[i].reduce((s, w, j) => s + w * outgoing[j][k], 0),
          ),
        );
        outgoing.forEach((rgb, i) =>
          rgb.forEach((v, k) => (result[k] += (v * patches[i].area) / area)),
        );
      }
      return result;
    },
  };
}
