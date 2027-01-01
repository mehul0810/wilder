import { intersectsBoxFrustum } from './frustum.js';

// Only opt-in immutable world-space bounds enter the hierarchy.
function build(items) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { bounds } of items)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], bounds.min[i]);
      max[i] = Math.max(max[i], bounds.max[i]);
    }
  if (items.length <= 4) return { min, max, items };
  const extent = max.map((v, i) => v - min[i]);
  const axis = extent.indexOf(Math.max(...extent));
  const center = (e) => e.bounds.min[axis] + e.bounds.max[axis];
  items.sort((a, b) => center(a) - center(b));
  const mid = items.length >> 1;
  return {
    min,
    max,
    left: build(items.slice(0, mid)),
    right: build(items.slice(mid)),
  };
}

function collect(node, matrix, result) {
  if (!intersectsBoxFrustum(node.min, node.max, matrix)) return;
  if (node.items) {
    for (const e of node.items) {
      if (intersectsBoxFrustum(e.bounds.min, e.bounds.max, matrix))
        result.push(e);
    }
  } else {
    collect(node.left, matrix, result);
    collect(node.right, matrix, result);
  }
}

export class VisibilityIndex {
  constructor(entities) {
    const fixed = [];
    this.dynamic = [];
    for (const e of entities)
      (e.staticBounds && e.bounds ? fixed : this.dynamic).push(e);
    this.root = fixed.length ? build(fixed) : null;
  }
  query(matrix) {
    if (!this.root) return this.dynamic;
    const result = this.dynamic.slice();
    collect(this.root, matrix, result);
    return result;
  }
}
