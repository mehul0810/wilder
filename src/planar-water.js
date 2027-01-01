import { multiplyMat4, transform } from './math3d.js';
import { intersectsBoxFrustum } from './frustum.js';

// Post-multiply the view so points on the water project to identical screen
// coordinates in both passes. The reflected basis reverses winding (two-sided).
export function reflectedView(view, eye, level) {
  return {
    view: multiplyMat4(view, transform([0, 2 * level, 0], [1, -1, 1])),
    eye: [eye[0], 2 * level - eye[1], eye[2]],
  };
}

// Conservative screen rectangle. If the near plane cuts the pool, avoid
// dividing by zero or losing visible fragments behind a clipped corner.
export function waterRegion(bounds, vp, width, height) {
  const { min, max } = bounds;
  if (!intersectsBoxFrustum(min, max, vp)) return null;
  let left = 1,
    right = 0,
    bottom = 1,
    top = 0;
  for (const x of [min[0], max[0]])
    for (const z of [min[2], max[2]]) {
      const clip = (i) =>
        vp[i] * x + vp[i + 4] * min[1] + vp[i + 8] * z + vp[i + 12];
      const w = clip(3);
      if (w <= 0.25) return [0, 0, width, height];
      const u = 0.5 + (0.5 * clip(0)) / w,
        v = 0.5 + (0.5 * clip(1)) / w;
      left = Math.min(left, u);
      right = Math.max(right, u);
      bottom = Math.min(bottom, v);
      top = Math.max(top, v);
    }
  // Include the shader's bounded wave offset and the linear filtering footprint.
  const x = Math.max(0, Math.floor((left - 0.025) * width) - 1);
  const y = Math.max(0, Math.floor((bottom - 0.025) * height) - 1);
  return [
    x,
    y,
    Math.min(width, Math.ceil((right + 0.025) * width) + 1) - x,
    Math.min(height, Math.ceil((top + 0.025) * height) + 1) - y,
  ];
}

// Map the scissor to the full clip cube for visibility queries only.
export function croppedFrustum(vp, [x, y, w, h], width, height) {
  const crop = transform(
    [(width - 2 * x - w) / w, (height - 2 * y - h) / h, 0],
    [width / w, height / h, 1],
  );
  return multiplyMat4(crop, vp);
}
