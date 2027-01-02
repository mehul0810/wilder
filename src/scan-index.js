// Build a hierarchy over each tile's range, retaining manifest indices for
// projected LOD masks. The exact sphere test still runs on leaf candidates.
export function rangeIndex(tiles) {
  const records = tiles.map((tile, index) => ({ tile, index }));
  function build(items) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    for (const { tile } of items)
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], tile.center[i] - tile.range);
        max[i] = Math.max(max[i], tile.center[i] + tile.range);
      }
    if (items.length <= 16) return { min, max, items };
    const spans = max.map((x, i) => x - min[i]),
      axis = spans.indexOf(Math.max(...spans));
    items.sort((a, b) => a.tile.center[axis] - b.tile.center[axis]);
    const mid = items.length >> 1;
    return {
      min,
      max,
      left: build(items.slice(0, mid)),
      right: build(items.slice(mid)),
    };
  }
  if (records.length <= 16) return () => records;
  const root = build(records);
  return (eye) => {
    const result = [];
    function visit(node) {
      for (let i = 0; i < 3; i++)
        if (eye[i] < node.min[i] || eye[i] > node.max[i]) return;
      if (node.items) result.push(...node.items);
      else {
        visit(node.left);
        visit(node.right);
      }
    }
    visit(root);
    return result;
  };
}
