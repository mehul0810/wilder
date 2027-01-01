import { bannerState, bannerMesh, poseBanner } from './banner.js';
import { roomProbe } from './radiosity.js';
import { LightBlockers } from './local-light.js';
import { siteGeometry } from './site-geometry.js';
import { createPropArchetypes, createSpruceMesh } from './props.js';
import { planeMesh, sphereMesh } from './mesh.js';
import { jointPalette, skin as deform } from './rig.js';
import { nodeMatrix } from './math3d.js';

export const plotSize = 100;
const stone = { roughnessFactor: 0.81, grain: true },
  trim = { anisotropy: 0.34, metallicFactor: 0.6, roughnessFactor: 0.33 },
  glass = { metallicFactor: 0.76, roughnessFactor: 0.12 },
  wood = { roughnessFactor: 0.64, timber: true };
const black = [0.022, 0.024, 0.025],
  white = [0.68, 0.64, 0.55],
  pane = [0.054, 0.1, 0.115];

function pavilion({ box }) {
  box(stone, white, 5, 0.15, -6, 18, 0.3, 12);
  box(trim, black, 5, 3.56, -6, 18, 0.32, 12);
  box(wood, [0.4, 0.18, 0.075], 5, 3.36, -6, 17.94, 0.08, 11.94);
  const windowGlass = {
    transmission: 0.91,
    ior: 1.52,
    thickness: 0.024,
    roughnessFactor: 0.1,
  };
  box(windowGlass, [0.44, 0.77, 0.81], 5, 1.81, -1.57, 16, 3.02, 0.03);
  box(windowGlass, [0.44, 0.77, 0.81], -2.97, 1.81, -6, 0.03, 3.02, 8.87);
  box(stone, white, 5, 1.81, -10.45, 16, 3.02, 0.1);
  box(stone, white, 12.95, 1.81, -6, 0.1, 3.02, 9);
  box(wood, [0.36, 0.19, 0.09], 4.8, 1.81, -7, 0.14, 3, 6);
  const linen = { sheen: 0.52, roughnessFactor: 0.74 };
  for (const x of [-1.5, 0.1, 1.7]) {
    box(linen, [0.34, 0.16, 0.08], x, 0.57, -6.4, 1.56, 0.5, 1.15);
    box(linen, [0.45, 0.21, 0.1], x, 1, -6.9, 1.56, 0.72, 0.24);
  }
  box(wood, [0.34, 0.14, 0.045], 0.1, 0.72, -4.5, 2.7, 0.1, 0.85);
  for (const x of [-1, 1.2]) box(trim, black, x, 0.48, -4.5, 0.07, 0.4, 0.58);
  for (const x of [-1.5, 0.1, 1.7])
    box({ emissiveFactor: [2, 1.3, 0.65] }, white, x, 3.1, -5, 0.6, 0.12, 0.6);
  for (let i = -3; i <= 13; i += 1.6)
    box(trim, black, i, 1.82, -1.48, 0.075, 3.04, 0.12);
  for (let i = -10.5; i <= -1.5; i += 1.5)
    box(trim, black, -3, 1.82, i, 0.12, 3.04, 0.075);
  for (const x of [-3, 2, 8, 13])
    box(trim, black, x, 1.82, -0.35, 0.14, 3.04, 0.14);
  for (let i = 0; i < 44; i++) {
    const t = 0.85 + 0.15 * Math.sin(i * 13);
    box(
      wood,
      [0.42 * t, 0.173 * t, 0.069 * t],
      5 + i * 0.18,
      1.82,
      -1.24,
      0.12,
      3.04,
      0.39,
    );
  }
  box(stone, [0.44, 0.42, 0.36], 2.8, 2.42, -3, 1.65, 4.84, 4.6);
  box(trim, black, 2.8, 4.88, -3, 1.77, 0.08, 4.73);
  box(stone, white, 0.1, 0.135, 0.4, 3, 0.27, 0.8);
  box(stone, white, 0.1, 0.075, 1.15, 3, 0.15, 0.7);
  // Coping and a recessed reflecting pool.
  for (const x of [3, 13]) box(stone, white, x, 0.14, 5, 0.35, 0.28, 8.35);
  for (const z of [1, 9]) box(stone, white, 8, 0.14, z, 10, 0.28, 0.35);
}
export const roadFallback = {
  ...stone,
  baseColorFactor: [0.047, 0.048, 0.05, 1],
  tileMetres: 3,
};
function street({ box }) {
  box(roadFallback, [1, 1, 1], -10, 0.02, 0, 8, 0.04, 100);
  for (let z = -48; z < 50; z += 6)
    box(stone, white, -10, 0.043, z, 0.12, 0.006, 3);
  for (const side of [-1, 1]) {
    box(stone, white, -10 + side * 3.78, 0.043, 0, 0.09, 0.006, 100);
    for (let z = -49; z < 50; z += 2)
      box(stone, [0.4, 0.39, 0.37], -10 + side * 5, 0.08, z, 2, 0.16, 1.982);
  }
  for (const z of [-26, -12, 12, 26]) {
    box(trim, black, -5.78, 2.63, z, 0.095, 5.1, 0.095);
    box(trim, black, -6.51, 5.19, z, 1.57, 0.09, 0.16);
    box(trim, white, -7, 5.125, z, 0.58, 0.04, 0.135);
  }
  for (let i = 0; i < 6; i++)
    box(stone, white, -13.25 + i * 1.3, 0.044, -7, 0.64, 0.008, 3);
}
function vehicle({ box, prism }) {
  const x = -7.6;
  const paint = {
      clearcoat: 0.86,
      metallicFactor: 0.53,
      roughnessFactor: 0.24,
    },
    red = [0.45, 0.059, 0.024];
  prism(paint, red, x, 1.87, [
    [0.29, -2.19],
    [0.91, -2.19],
    [1.02, -1.9],
    [1, 1.25],
    [0.85, 2.22],
    [0.29, 2.22],
  ]);
  prism(glass, pane, x, 1.78, [
    [0.98, -1.94],
    [1.57, -1.49],
    [1.57, 0.42],
    [0.98, 1.26],
  ]);
  box(paint, red, x, 1.58, -0.54, 1.8, 0.08, 2.03);
  box(trim, black, x, 0.57, 2.225, 1.45, 0.33, 0.04);
  box(trim, black, x, 0.305, 0, 1.91, 0.09, 4.48);
  const alloy = [0.42, 0.43, 0.43];
  // Bumpers, plates, radiator slats, tailgate and window surrounds.
  box(trim, black, x, 0.43, -2.2, 1.88, 0.17, 0.085);
  box(trim, black, x, 0.9, -2.19, 1.83, 0.046, 0.065);
  box(trim, black, x, 1.01, -1.99, 1.83, 0.06, 0.07);
  box(trim, black, x, 1.584, -1.53, 1.84, 0.064, 0.19);
  for (let i = 0; i < 4; i++)
    box(trim, [0.13, 0.14, 0.14], x, 0.45 + i * 0.072, 2.25, 1.38, 0.015, 0.02);
  for (const s of [-1, 1]) {
    box(trim, white, x, 0.58, s * 2.265, 0.46, 0.116, 0.026);
    box(trim, black, x, 0.58, s * 2.28, 0.32, 0.038, 0.005);
    box(
      trim,
      [0.65, 0.009, 0.003],
      x + s * 0.66,
      0.785,
      -2.204,
      0.51,
      0.14,
      0.051,
    );
    box(trim, white, x + s * 0.58, 0.785, -2.233, 0.16, 0.041, 0.01);
    box(trim, black, x + s * 0.938, 0.443, 0, 0.033, 0.083, 2.02);
    box(trim, black, x + s * 0.934, 1, 0, 0.012, 0.042, 3.72);
    box(trim, black, x + s * 0.74, 1.66, -0.5, 0.042, 0.045, 1.99);
    for (const z of [-1.03, 0.2]) {
      box(trim, alloy, x + s * 0.947, 0.9, z, 0.04, 0.035, 0.19);
      box(trim, black, x + s * 0.937, 0.7, z + 0.22, 0.012, 0.52, 0.013);
    }
    for (const z of [-1.38, 1.38]) {
      for (let n = 0; n < 8; n++) {
        const a = (n * Math.PI) / 4;
        prism(
          trim,
          alloy,
          x + s * 1.011,
          0.018,
          Array.from({ length: 8 }, (_, k) => [
            0.4 + 0.129 * Math.cos(a) + 0.033 * Math.cos((k * Math.PI) / 4),
            z + 0.129 * Math.sin(a) + 0.033 * Math.sin((k * Math.PI) / 4),
          ]),
        );
      }
    }
    box(trim, black, x + 0.89 * s, 1.26, -0.49, 0.046, 0.6, 0.11);
    box(paint, red, x + s * 0.96, 1.08, 0.87, 0.25, 0.116, 0.19);
    box(glass, white, x + s * 0.68, 0.8, 2.23, 0.45, 0.117, 0.04);
    for (const z of [-1.38, 1.38]) {
      for (const [r, c, w] of [
        [0.36, [0.012, 0.012, 0.014], 0.24],
        [0.225, [0.38, 0.39, 0.4], 0.26],
        [0.13, black, 0.27],
        [0.065, white, 0.28],
      ]) {
        prism(
          trim,
          c,
          x + s * 0.87,
          w,
          Array.from({ length: 28 }, (_, i) => [
            0.4 + r * Math.cos((i * Math.PI) / 14),
            z + r * Math.sin((i * Math.PI) / 14),
          ]),
        );
      }
    }
  }
}
function garden(scene) {
  const props = createPropArchetypes();
  props.pine.mesh = createSpruceMesh();
  let seed = 37;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [kind, count] of [
    ['pine', 175],
    ['oak', 55],
    ['grass', 4400],
    ['reeds', 96],
  ]) {
    const data = [];
    for (let i = 0; i < count; i++) {
      const x = kind === 'reeds' ? 13.35 + rand() * 0.4 : rand() * 88 - 44;
      const z = kind === 'reeds' ? 1 + rand() * 6 : rand() * 88 - 44;
      if (
        kind !== 'reeds' &&
        (Math.abs(x + 25) < 6 ||
          Math.abs(x - 27) < 6 ||
          (x > -19 && x < -4) ||
          (x >= -4 && x < 17 && z > -16 && z < 19))
      )
        continue;
      data.push(
        x,
        0,
        z,
        (kind === 'reeds' ? 0.35 : 1) * (0.68 + rand() * 0.52),
        rand() * 6.28,
        0.75 + rand() * 0.45,
        0.76 + rand() * 0.29,
        0.8,
      );
    }
    scene.add({
      ...props[kind],
      staticInstances: true,
      reflect: kind !== 'grass',
      instances: new Float32Array(data),
    });
  }
}

// A planted foot travels backwards relative to the hip during stance.
// Solve the two equal leg segments in the sagittal plane.
export function walkPose(t, side) {
  const cycle = t + side * 0.25,
    phase = cycle - Math.floor(cycle);
  const swing = phase >= 0.5;
  const u = swing ? (phase - 0.5) * 2 : phase * 2;
  const ankleZ = swing ? -0.32 + 0.64 * u * u * (3 - 2 * u) : 0.32 - 0.64 * u;
  const ankleY = 0.08 + (swing ? 0.13 * Math.sin(Math.PI * u) : 0);
  const hipY = 0.89 - 0.038 * Math.cos(phase * 4 * Math.PI);
  const dy = hipY - ankleY,
    len = Math.hypot(dy, ankleZ);
  const bend = Math.sqrt(0.45 ** 2 - len ** 2 / 4);
  return {
    hipY,
    ankleY,
    ankleZ,
    kneeY: (hipY + ankleY) / 2 + (bend * ankleZ) / len,
    kneeZ: ankleZ / 2 + (bend * dy) / len,
  };
}
function walker(scene) {
  const mesh = sphereMesh(10, 14);
  const jacket = [0.69, 0.28, 0.035],
    jeans = [0.034, 0.054, 0.086],
    skin = [0.39, 0.17, 0.096];
  function part(color, geometry = mesh) {
    const id = scene.add({
      mesh: geometry,
      material: {
        baseColorFactor: [...color, 1],
        skin: color === skin ? 0.58 : 0,
        sheen: color === jacket ? 0.38 : 0,
      },
    });
    return (x, y, z, w, h, d, a = 0) => {
      scene.entities.get(id).modelMatrix = nodeMatrix({
        translation: [x - 5, y + 0.16, z],
        scale: [w, h, d],
        rotation: [Math.sin(a / 2), 0, 0, Math.cos(a / 2)],
      });
    };
  }
  const torso = {
    ...mesh,
    positions: mesh.positions.slice(),
    normals: mesh.normals.slice(),
  };
  const joints = new Uint8Array((mesh.positions.length / 3) * 4),
    weights = new Float32Array(joints.length);
  for (let i = 0; i < weights.length / 4; i++) {
    const top = (mesh.positions[i * 3 + 1] + 1) * 0.5;
    joints[4 * i + 1] = 1;
    weights[4 * i] = 1 - top;
    weights[4 * i + 1] = top;
  }
  const hips = { rotation: [0, 0, 0, 1], translation: [0, 0, 0] };
  const lean = (angle) => [
    hips,
    {
      rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)],
      translation: [0, 0, 0],
    },
  ];
  const eyes = [part(black), part(black)],
    nose = part(skin),
    neck = part(skin);
  const body = part(jacket, torso),
    head = part(skin),
    hair = part(black);
  const sides = [-1, 1].map((s) => {
    const thigh = part(jeans),
      shin = part(jeans),
      foot = part(black),
      arm = part(jacket),
      hand = part(skin);
    const shoe = scene.lightBlockers.add(
      [0, 0, 0],
      [0.14, 0.09, 0.26],
      0.19,
      0.88,
    );
    return (t, z) => {
      const { hipY, ankleY, ankleZ, kneeY, kneeZ } = walkPose(t, s);
      const x = s * 0.095;
      thigh(
        x,
        (hipY + kneeY) / 2,
        z + kneeZ / 2,
        0.09,
        0.27,
        0.095,
        -Math.atan2(kneeZ, hipY - kneeY),
      );
      shin(
        x,
        (ankleY + kneeY) / 2,
        z + (kneeZ + ankleZ) / 2,
        0.065,
        0.26,
        0.07,
        -Math.atan2(ankleZ - kneeZ, kneeY - ankleY),
      );
      shoe[0] = x - 5;
      shoe[1] = 0.16 + ankleY - 0.025;
      shoe[2] = z + ankleZ + 0.055;
      foot(x, ankleY - 0.025, shoe[2], 0.075, 0.055, 0.14);
      arm(
        s * 0.215,
        hipY + 0.26,
        z - ankleZ * 0.43,
        0.071,
        0.32,
        0.076,
        ankleZ * 1.5,
      );
      hand(s * 0.215, hipY - 0.035, z - ankleZ * 0.86, 0.05, 0.08, 0.05);
      return hipY;
    };
  });
  return (t) => {
    const z = ((t * 1.28 + 49) % 96) - 48;
    const y = sides[0](t, z);
    sides[1](t, z);
    deform(
      torso,
      mesh,
      joints,
      weights,
      jointPalette(
        [{}, { parent: 0 }],
        lean(-0.12),
        lean(0.12),
        0.5 + 0.5 * Math.sin(t * 6.283),
      ),
    );
    eyes.forEach((eye, i) =>
      eye(i * 0.078 - 0.039, y + 0.748, z + 0.138, 0.012, 0.009, 0.008),
    );
    nose(0, y + 0.718, z + 0.144, 0.019, 0.027, 0.021);
    neck(0, y + 0.61, z, 0.071, 0.086, 0.072);
    body(0, y + 0.28, z, 0.207, 0.37, 0.148);
    head(0, y + 0.734, z + 0.03, 0.106, 0.15, 0.12);
    hair(0, y + 0.8, z + 0.006, 0.113, 0.101, 0.12);
  };
}
export function buildSite(scene) {
  const geometry = siteGeometry(scene);
  geometry.box(
    stone,
    [0.086, 0.153, 0.045],
    0,
    -0.1,
    0,
    plotSize,
    0.2,
    plotSize,
  );
  pavilion(geometry);
  scene.probe = roomProbe(
    [5, 1.8, -6],
    [8, 1.6, 4.6],
    [
      {
        p: [5, 0.3, -5],
        n: [0, 1, 0],
        color: white,
        area: 140,
        exposure: 0.32,
      },
      {
        p: [5, 3.3, -6],
        n: [0, -1, 0],
        color: [0.4, 0.18, 0.075],
        area: 140,
        exposure: 0,
      },
      {
        p: [5, 1.8, -10.4],
        n: [0, 0, 1],
        color: white,
        area: 48,
        exposure: 0.23,
      },
      {
        p: [12.9, 1.8, -6],
        n: [-1, 0, 0],
        color: white,
        area: 27,
        exposure: 0.25,
      },
    ],
  );
  street(geometry);
  vehicle(geometry);
  geometry.flush();
  scene.waterBounds = { min: [3, 0.21, 1], max: [13, 0.21, 9] };
  scene.add({
    mesh: planeMesh(),
    position: [8, 0.21, 5],
    scale: [5, 1, 4],
    material: { water: true, planar: true },
    castShadow: false,
  });
  garden(scene);
  const blockers = (scene.lightBlockers = new LightBlockers());
  blockers.add([5, 3.54, -6], [18, 0.36, 12], 3.6, 0.81, [0.38, 0.14, 0.055]);
  blockers.add([5, 1.81, -6], [16, 3.02, 9], 1.65, 0.68, [0.06, 0.085, 0.11]);
  blockers.add(
    [8.9, 1.82, -1.24],
    [7.9, 3.04, 0.39],
    1.4,
    0.54,
    [0.42, 0.17, 0.07],
  );
  blockers.add(
    [-7.6, 0.61, 0],
    [1.87, 0.64, 4.4],
    0.95,
    0.86,
    [0.38, 0.045, 0.017],
  );
  for (const x of [-8.47, -6.73])
    for (const z of [-1.38, 1.38])
      blockers.add([x, 0.24, z], [0.24, 0.39, 0.38], 0.31, 0.91);
  const pose = walker(scene);
  const moving = [];
  const traffic = siteGeometry({
    add: (e) => moving.push(scene.entities.get(scene.add(e))),
  });
  vehicle(traffic);
  traffic.flush();
  const buoy = scene.entities.get(
    scene.add({
      mesh: sphereMesh(12, 18),
      material: { baseColorFactor: [0.87, 0.19, 0.045, 1], clearcoat: 0.45 },
      position: [7, 0.28, 5],
      scale: [0.12, 0.12, 0.12],
    }),
  );
  const lamp = { emissiveFactor: [1, 0, 0] };
  const banner = bannerMesh();
  poseBanner(banner, bannerState());
  scene.add({
    mesh: banner,
    position: [-3.55, 3.16, -0.34],
    material: { baseColorFactor: [0.84, 0.17, 0.042, 1], sheen: 0.62 },
  });
  const signal = siteGeometry(scene);
  signal.box(trim, black, -3.55, 1.75, -0.34, 0.055, 3, 0.055);
  signal.box(trim, black, -13.94, 1.58, -5, 0.11, 3, 0.11);
  signal.box(lamp, white, -13.94, 3, -5, 0.28, 0.31, 0.24);
  signal.flush();
  const flowers = scene.entities.get(
    scene.add({
      mesh: sphereMesh(5, 7),
      material: { baseColorFactor: [0.93, 0.46, 0.1, 1], foliage: true },
      instances: new Float32Array(8 * 48),
    }),
  );
  for (let i = 0; i < 48; i++)
    flowers.instances.set(
      [14.6 + Math.sin(i * 1.4), 0.18, 1 + i * 0.14, 0.07, 0, 1, 1, 1],
      8 * i,
    );
  return (t, life) => {
    pose(life ? life.resident.distance / 1.28 : t);
    if (life) poseBanner(banner, life.banner);
    const car = life?.traffic;
    const matrix = nodeMatrix({
      translation: [-19.3, car?.heave ?? 0, car?.z ?? 6],
      rotation: [0, 1, 0, 0],
    });
    for (const e of moving) e.modelMatrix = matrix;
    buoy.position[1] = life?.float.y ?? 0.28;
    lamp.emissiveFactor = t % 18 < 7 ? [3, 0.02, 0.01] : [0.02, 2, 0.08];
    flowers.material.baseColorFactor = [
      0.4 + (life?.growth ?? 0.6) * 0.55,
      0.4,
      0.09,
      1,
    ];
  };
}
