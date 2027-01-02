// Static geometry shares local bounds across instances and render passes.
const bounds = new WeakMap();

// Skinning mutates the same position buffer between frames. Populate the
// cache in the existing vertex loop so all passes use the current pose.
export function updateBounds(positions, min, max) {
  bounds.set(positions, { min, max });
}

export function localBounds(positions) {
  if (bounds.has(positions)) return bounds.get(positions);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3;
    min[axis] = Math.min(min[axis], positions[i]);
    max[axis] = Math.max(max[axis], positions[i]);
  }
  const box = { min, max };
  bounds.set(positions, box);
  return box;
}

// Test the most positive box corner against each local-space clip plane.
// Matrix is projection * view * model, in column-major order.
export function intersectsBoxFrustum(min, max, m) {
  for (let row = 0; row < 3; row++) {
    for (let sign = -1; sign <= 1; sign += 2) {
      let distance = m[15] + sign * m[12 + row];
      for (let axis = 0; axis < 3; axis++) {
        const n = m[4 * axis + 3] + sign * m[4 * axis + row];
        distance += n * (n >= 0 ? max[axis] : min[axis]);
      }
      if (distance < -1e-5) return false;
    }
  }
  return true;
}

export function intersectsFrustum(positions, m) {
  const { min, max } = localBounds(positions);
  return intersectsBoxFrustum(min, max, m);
}
