import { localBounds } from './frustum.js';
import { finishMesh } from './finish-mesh.js';
import { siteGeometry } from './site-geometry.js';
import {
  ceilingLights,
  lightRoom,
  loungeCenter,
  loungeHalf,
} from './interior-light.js';

export function furnish(scene) {
  scene.tableBounds = {
    min: [-1.18, 0.775, -5.155],
    max: [1.38, 0.775, -4.145],
  };
  const { cushion, turn, surface, flush } = finishMesh(scene);
  const g = siteGeometry({
    add: (e) =>
      scene.add({
        ...e,
        staticBounds: true,
        bounds: localBounds(e.mesh.positions),
      }),
  });
  const ash = { timber: true, roughnessFactor: 0.48 },
    fabric = { weave: true, sheen: 0.12, roughnessFactor: 0.88 },
    brass = { metallicFactor: 0.86, roughnessFactor: 0.28 },
    stone = { roughnessFactor: 0.38, clearcoat: 0.12 },
    light = { emissiveFactor: [0, 0, 0] };
  const walnut = [0.28, 0.105, 0.038],
    bronze = [0.58, 0.31, 0.1],
    charcoal = [0.028, 0.023, 0.019],
    ivory = [0.82, 0.68, 0.47],
    sage = [0.06, 0.154, 0.12];
  // Walnut acoustic wall and recessed display ledge.
  g.box(ash, charcoal, 0.9, 1.81, -7.65, 7.6, 3.02, 0.12);
  for (let i = 0; i < 74; i++) {
    const tone = 0.78 + 0.25 * Math.sin(i * 19.4);
    g.box(
      ash,
      walnut.map((v) => tone * v),
      -2.89 + i * 0.103,
      1.81,
      -7.545,
      0.082,
      3.02,
      0.09,
    );
  }
  g.box(brass, bronze, 0.1, 1.56, -7.44, 4.35, 0.026, 0.15);
  // Framed relief in ochre, cream and charcoal.
  g.box(brass, bronze, 0.1, 2.29, -7.447, 2.74, 1.31, 0.065);
  g.box(fabric, ivory, 0.1, 2.29, -7.406, 2.67, 1.24, 0.026);
  surface(
    fabric,
    [0.73, 0.178, 0.038],
    [0.58, 2.49, -7.383],
    48,
    1,
    (u, v) => {
      const t = (u * Math.PI * 2) / 48;
      return [
        [0.3 * Math.cos(t) * v, -0.3 * Math.sin(t) * v, 0],
        [0, 0, 1],
      ];
    },
    0,
    true,
  );
  function ridge(color, z, height) {
    surface(fabric, color, [0.1, 1.756, z], 80, 1, (u, v) => {
      const x = u / 32 - 1.25;
      return [
        [x, v * height(x), 0],
        [0, 0, 1],
      ];
    });
  }
  ridge(
    [0.18, 0.102, 0.075],
    -7.372,
    (x) => 0.37 + 0.085 * Math.sin(3 * x) + 0.09 * Math.cos(4.8 * x),
  );
  ridge(
    [0.03, 0.06, 0.057],
    -7.364,
    (x) => 0.21 + 0.11 * Math.cos(2.7 * x + 1.2),
  );
  // Low upholstered sofa with rolled edges, loose cushions and legs.
  cushion(ash, charcoal, [0.1, 0.487, -6.4], [4.58, 0.16, 1.06], 0.035);
  for (const x of [-2, 0.1, 2.2])
    for (const z of [-6.79, -6.01])
      turn(
        brass,
        bronze,
        [x, 0.307, z],
        [
          [0.037, 0],
          [0.054, 0.13],
        ],
        12,
      );
  for (const x of [-1.44, 0.1, 1.64]) {
    cushion(
      fabric,
      [0.52, 0.28, 0.13],
      [x, 0.689, -6.34],
      [1.526, 0.278, 1.08],
      0.104,
    );
    cushion(
      fabric,
      [0.46, 0.22, 0.103],
      [x, 1.07, -6.876],
      [1.528, 0.91, 0.33],
      0.134,
      -0.15,
    );
  }
  for (const side of [-1, 1]) {
    cushion(
      fabric,
      [0.39, 0.175, 0.07],
      [0.1 + side * 2.465, 0.816, -6.42],
      [0.3, 0.65, 1.26],
      0.088,
    );
    cushion(
      fabric,
      sage,
      [0.1 + side * 1.87, 1.085, -6.49],
      [0.65, 0.6, 0.265],
      0.125,
      -0.25,
    );
    cushion(
      fabric,
      ivory,
      [0.1 + side * 1.36, 1.027, -6.385],
      [0.49, 0.44, 0.22],
      0.103,
      -0.31,
    );
  }
  // Bordered rug, turned walnut plinths and travertine slab.
  for (const [i, c] of [charcoal, ivory, walnut, [0.56, 0.425, 0.27]].entries())
    g.box(
      fabric,
      c,
      0.1,
      0.31 + i * 0.003,
      -4.99,
      4.85 - i * 0.105,
      0.012,
      2.87 - i * 0.105,
    );
  for (const x of [-0.75, 0.95]) {
    turn(
      ash,
      walnut,
      [x, 0.33, -4.65],
      [
        [0.221, 0],
        [0.21, 0.028],
        [0.17, 0.29],
        [0.192, 0.32],
      ],
    );
    turn(
      brass,
      bronze,
      [x, 0.33, -4.65],
      [
        [0.223, 0],
        [0.223, 0.021],
      ],
    );
  }
  cushion(
    { ...stone, travertine: true },
    [0.69, 0.54, 0.39],
    [0.1, 0.711, -4.65],
    [2.56, 0.128, 1.01],
    0.058,
  );
  for (const [i, color] of [sage, ivory, charcoal].entries())
    g.box(
      fabric,
      color,
      -0.49,
      0.802 + i * 0.053,
      -4.55,
      0.54 - i * 0.04,
      0.052,
      0.36,
    );
  turn(
    stone,
    [0.059, 0.105, 0.095],
    [0.65, 0.775, -4.74],
    [
      [0.1, 0],
      [0.121, 0.018],
      [0.14, 0.052],
      [0.15, 0.099],
      [0.153, 0.158],
      [0.15, 0.207],
      [0.14, 0.246],
      [0.12, 0.28],
      [0.071, 0.336],
      [0.061, 0.35],
      [0.057, 0.37],
      [0.057, 0.45],
      [0.043, 0.45],
      [0.043, 0.31],
    ],
  );
  turn(
    brass,
    bronze,
    [0.236, 0.775, -4.53],
    [
      [0.075, 0],
      [0.14, 0.045],
      [0.14, 0.057],
      [0.13, 0.057],
      [0.068, 0.014],
      [0, 0.014],
    ],
  );
  // Brass pendants share the same disk dimensions as the direct light pass.
  for (const {
    position: [x, y, z],
    radius: r,
  } of ceilingLights) {
    turn(
      brass,
      charcoal,
      [x, y, z],
      [
        [0.007, 0.15],
        [0.007, 3.32 - y],
      ],
      8,
    );
    turn(
      brass,
      bronze,
      [x, y, z],
      [
        [r + 0.009, 0],
        [r + 0.009, 0.026],
        [0.113, 0.114],
        [0.048, 0.12],
        [0.044, 0.168],
        [0, 0.168],
      ],
      40,
    );
    turn(
      light,
      ivory,
      [x, y, z],
      [
        [0, -0.006],
        [r, -0.006],
        [r, 0.006],
      ],
      40,
    );
  }
  g.flush();
  flush();
  const boxes = [
    { position: [0.1, 0.613, -6.41], half: [2.54, 0.213, 0.59] },
    { position: [0.1, 0.711, -4.65], half: [1.28, 0.064, 0.505] },
    ...[-0.75, 0.95].map((x) => ({
      position: [x, 0.49, -4.65],
      half: [0.19, 0.16, 0.19],
    })),
    { position: [0.65, 0.95, -4.74], half: [0.135, 0.174, 0.135] },
    { position: [-0.49, 0.852, -4.55], half: [0.24, 0.072, 0.16] },
    { position: [0.1, 1.05, -6.88], half: [2.3, 0.44, 0.16] },
  ];
  const pack = (lights) => lightRoom(loungeCenter, loungeHalf, lights, boxes);
  const on = pack(ceilingLights),
    off = pack([]);
  scene.setLamps = (enabled) => {
    if (scene.room === (enabled ? on : off)) return;
    scene.room = enabled ? on : off;
    light.emissiveFactor = enabled ? ceilingLights[0].radiance : [0, 0, 0];
    scene.lamps = enabled;
  };
  scene.setLamps(true);
}
