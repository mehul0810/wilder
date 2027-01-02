import { nodeMatrix, multiplyMat4 } from './math3d.js';

export function placementMatrix(placement = {}) {
  const { translation = [0, 0, 0], yaw = 0, scale = 1 } = placement ?? {};
  if (
    !placement ||
    typeof placement !== 'object' ||
    Array.isArray(placement) ||
    !Array.isArray(translation) ||
    translation.length !== 3 ||
    !translation.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e6) ||
    !Number.isFinite(yaw) ||
    Math.abs(yaw) > 3600 ||
    !Number.isFinite(scale) ||
    scale < 0.001 ||
    scale > 1000
  )
    throw Error('Invalid scan placement');
  const a = (yaw * Math.PI) / 360;
  return nodeMatrix({
    translation,
    rotation: [0, Math.sin(a), 0, Math.cos(a)],
    scale: [scale, scale, scale],
  });
}
function point(m, [x, y, z]) {
  return [0, 1, 2].map(
    (i) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i],
  );
}
// Bounds are transformed in the same space as the decoded primitive.
// Ranges stay in world metres. Pixel thresholds stay in output pixels.
export function placeTiles(local, placement = {}) {
  const matrix = placementMatrix(placement);
  return local.map((tile) => {
    const center = point(matrix, tile.center);
    const radius =
      tile.radius === undefined
        ? undefined
        : tile.radius * (placement.scale ?? 1);
    if (
      !center.every((v) => Number.isFinite(Math.fround(v))) ||
      (radius !== undefined &&
        (!Number.isFinite(Math.fround(radius)) || Math.fround(radius) <= 0))
    )
      throw Error('Scan placement exceeds precision limits');
    return { ...tile, center, radius, matrix };
  });
}
export function placeModel(model, matrix) {
  if (!matrix) return;
  for (const entity of model.entities) {
    const placed = multiplyMat4(matrix, entity.modelMatrix ?? nodeMatrix());
    if (!placed.every(Number.isFinite)) throw Error('Invalid placed node');
    entity.modelMatrix = placed;
  }
}
export function centerPlacement(tiles, target, yaw, scale) {
  const matrix = placementMatrix({ yaw, scale });
  const min = [Infinity, Infinity, Infinity],
    max = min.map((x) => -x);
  for (const { center, radius = 0 } of tiles)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], center[k] - radius);
      max[k] = Math.max(max[k], center[k] + radius);
    }
  const pivot = point(
    matrix,
    min.map((v, i) => (v + max[i]) * 0.5),
  );
  return { translation: target.map((x, i) => x - pivot[i]), yaw, scale };
}
