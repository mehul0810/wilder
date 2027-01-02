// Partition a floor envelope using tall, thin wall proxies. Allow openings
// in a wall, but ignore furniture, roof slabs and perimeter walls.
export function placeProbeCells(bounds, boxes, reserved) {
  const axes = [0, 2];
  function valid(box) {
    return (
      box?.min?.length === 3 &&
      box.max?.length === 3 &&
      box.min.every(
        (n, k) =>
          Number.isFinite(n) && Number.isFinite(box.max[k]) && box.max[k] > n,
      )
    );
  }
  if (
    !valid(bounds) ||
    !boxes.every(valid) ||
    reserved?.length !== 3 ||
    !reserved.every(Number.isFinite)
  )
    throw RangeError('Invalid probe placement bounds');
  const regions = [bounds];
  while (regions.length < 3) {
    let best;
    for (const region of regions) {
      const { min, max } = region;
      const coverage = (wall, k) =>
        (Math.min(max[k], wall.max[k]) - Math.max(min[k], wall.min[k])) /
        (max[k] - min[k]);
      for (const wall of boxes) {
        if (coverage(wall, 1) < 0.85) continue;
        for (const k of axes) {
          if (
            wall.max[k] - wall.min[k] > 0.5 ||
            wall.min[k] - min[k] < 1 ||
            max[k] - wall.max[k] < 1
          )
            continue;
          const score = coverage(wall, 2 - k);
          if (score >= 0.6 && (!best || best.score < score))
            best = { region, wall, k, score };
        }
      }
    }
    if (!best) break;
    const { region, wall, k } = best;
    const left = region.max.slice(),
      right = region.min.slice();
    left[k] = wall.min[k];
    right[k] = wall.max[k];
    regions.splice(
      regions.indexOf(region),
      1,
      { min: region.min, max: left },
      { min: right, max: region.max },
    );
  }
  // The primary room has its own directional reflection and lighting data.
  return regions
    .filter(
      ({ min, max }) => !reserved.every((v, k) => v >= min[k] && v <= max[k]),
    )
    .filter(
      ({ min, max }) =>
        !boxes.some((wall) => {
          // Reject remaining partitions and probe corners embedded in solids.
          const overlaps = min.every(
            (v, k) => wall.max[k] > v && wall.min[k] < max[k],
          );
          if (!overlaps) return false;
          if (wall.max[1] - wall.min[1] >= 0.85 * (max[1] - min[1]))
            return true;
          return min.every((v, k) =>
            [0.1, 0.9].some((f) => {
              const p = v + f * (max[k] - v);
              return p >= wall.min[k] && p <= wall.max[k];
            }),
          );
        }),
    )
    .slice(0, 2)
    .map(({ min, max }) => ({
      center: min.map((v, i) => (v + max[i]) / 2),
      half: min.map((v, i) => (max[i] - v) / 2),
    }));
}
