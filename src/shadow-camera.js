import { lookAt, multiplyMat4, orthographic } from './math3d.js';
export function buildSnappedLightVP(
  focus,
  lightDir,
  halfExtent,
  shadowSize,
  depthHalf = 190,
) {
  const lightPos = [
    focus[0] + lightDir[0] * depthHalf * 0.5,
    focus[1] + lightDir[1] * depthHalf * 0.5,
    focus[2] + lightDir[2] * depthHalf * 0.5,
  ];
  const up = Math.abs(lightDir[1]) > 0.96 ? [0, 0, 1] : [0, 1, 0];
  const view = lookAt(lightPos, focus, up);
  const worldPerTexel = (halfExtent * 2) / Math.max(1, shadowSize);
  view[12] = Math.round(view[12] / worldPerTexel) * worldPerTexel;
  view[13] = Math.round(view[13] / worldPerTexel) * worldPerTexel;
  const proj = orthographic(
    -halfExtent,
    halfExtent,
    -halfExtent,
    halfExtent,
    -depthHalf,
    depthHalf,
  );
  return multiplyMat4(proj, view);
}
