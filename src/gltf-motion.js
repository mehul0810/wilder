import { nodeMatrix, multiplyMat4, normalMatrix3 } from './math3d.js';
import { skin } from './rig.js';

// Keep the decoded data plain so the import worker can transfer it.
// Entities and the Scene share stable modelMatrix and mesh references.
export function decodeMotion(json, read, bindings, entities) {
  if (!bindings.some((b) => b.skin != null) && !json.animations?.length)
    return null;
  const nodes = json.nodes.map(({ translation, rotation, scale, matrix }) => ({
    translation,
    rotation,
    scale,
    matrix,
  }));
  const parents = nodes.map(() => -1);
  for (const [i, node] of json.nodes.entries())
    for (const child of node.children ?? []) {
      if (!nodes[child] || parents[child] !== -1)
        throw Error('Invalid animation node hierarchy');
      parents[child] = i;
    }
  const order = parents.flatMap((p, i) => (p < 0 ? [i] : []));
  for (let i = 0; i < order.length; i++)
    for (const child of json.nodes[order[i]].children ?? []) order.push(child);
  if (order.length !== nodes.length) throw Error('Cyclic animation hierarchy');
  function access(index, type, components, count) {
    const a = json.accessors?.[index];
    if (
      a?.type !== type ||
      !components.includes(a.componentType) ||
      (count != null && a.count !== count)
    )
      throw Error('Invalid animation accessor ' + index);
    const data = read(index);
    if (!data.every(Number.isFinite)) throw Error('Non-finite animation value');
    return data;
  }
  const skins = (json.skins ?? []).map((s) => {
    if (
      !s.joints?.length ||
      s.joints.some((j) => !nodes[j]) ||
      new Set(s.joints).size !== s.joints.length
    )
      throw Error('Invalid skin joints');
    const bind =
      s.inverseBindMatrices == null
        ? null
        : access(s.inverseBindMatrices, 'MAT4', [5126], s.joints.length);
    return s.joints.map((node, i) => ({
      node,
      inverse: bind?.subarray(i * 16, i * 16 + 16),
    }));
  });
  const parts = bindings.map(({ node, skin, attributes }, i) => {
    if (skin == null) return { node };
    const joints = skins[skin];
    if (!joints || attributes.JOINTS_1 != null || attributes.WEIGHTS_1 != null)
      throw Error('Expected one set of four skin influences');
    const mesh = entities[i].mesh;
    const count = mesh.positions.length / 3;
    const ids = access(attributes.JOINTS_0, 'VEC4', [5121, 5123], count);
    const raw = access(attributes.WEIGHTS_0, 'VEC4', [5121, 5123, 5126], count);
    if (
      json.accessors[attributes.JOINTS_0].normalized ||
      ids.some((id) => id >= joints.length)
    )
      throw Error('Invalid skin joint index');
    if (
      !(raw instanceof Float32Array) &&
      !json.accessors[attributes.WEIGHTS_0].normalized
    )
      throw Error('Expected normalized joint weights');
    const weights = new Float32Array(raw.length);
    for (let j = 0; j < raw.length; j += 4) {
      const sum = raw[j] + raw[j + 1] + raw[j + 2] + raw[j + 3];
      if (sum <= 0) throw Error('Skin weights sum to zero');
      for (let k = j; k < j + 4; k++) {
        if (raw[k] < 0) throw Error('Negative joint weight');
        weights[k] = raw[k] / sum;
      }
    }
    return {
      node,
      skin,
      ids,
      weights,
      bind: {
        positions: mesh.positions.slice(),
        normals: mesh.normals.slice(),
      },
    };
  });
  const clips = (json.animations ?? [])
    .map((clip, i) => {
      const channels = [];
      let duration = 0;
      for (const channel of clip.channels) {
        const { node, path } = channel.target;
        if (path === 'weights' || node == null) continue;
        if (
          !nodes[node] ||
          nodes[node].matrix ||
          !['translation', 'scale', 'rotation'].includes(path)
        )
          throw Error('Invalid animation target');
        const {
          input,
          output,
          interpolation = 'LINEAR',
        } = clip.samplers[channel.sampler];
        if (!['LINEAR', 'STEP', 'CUBICSPLINE'].includes(interpolation))
          throw Error('Unknown glTF interpolation');
        const times = access(input, 'SCALAR', [5126]);
        if (times.some((t, j) => t < 0 || (j > 0 && times[j - 1] >= t)))
          throw Error('Invalid keyframe times');
        const values = access(
          output,
          path === 'rotation' ? 'VEC4' : 'VEC3',
          [5126],
          times.length * (interpolation === 'CUBICSPLINE' ? 3 : 1),
        );
        duration = Math.max(duration, times.at(-1));
        channels.push({ node, path, times, values, interpolation });
      }
      return { name: clip.name ?? 'Clip ' + (i + 1), duration, channels };
    })
    .filter((c) => c.channels.length);
  return { nodes, parents, order, parts, skins, clips };
}
export function sampleChannel({ times, values, path, interpolation }, t) {
  let left = 0,
    right = times.length - 1;
  while (right - left > 1) {
    const m = (left + right) >> 1;
    if (times[m] <= t) left = m;
    else right = m;
  }
  if (t >= times[right]) left = right;
  const dt = times[right] - times[left];
  const u =
    !dt || interpolation === 'STEP' ? 0 : Math.max(0, (t - times[left]) / dt);
  const rotation = path === 'rotation',
    n = rotation ? 4 : 3;
  const a = left * n,
    b = right * n,
    out = [];
  if (interpolation === 'CUBICSPLINE') {
    for (let k = 0; k < n; k++)
      out.push(
        (2 * u - 3) * u * u * (values[3 * a + n + k] - values[3 * b + n + k]) +
          values[3 * a + n + k] +
          dt *
            u *
            (1 - u) *
            ((1 - u) * values[3 * a + 2 * n + k] - u * values[3 * b + k]),
      );
  } else {
    return interpolate(values, a, values, b, u, rotation);
  }
  return rotation ? unit(out) : out;
}

function interpolate(from, a, to, b, u, rotation) {
  const out = [],
    n = rotation ? 4 : 3;
  let wa = 1 - u,
    wb = u;
  if (rotation) {
    let dot = 0;
    for (let k = 0; k < 4; k++) dot += from[a + k] * to[b + k];
    if (Math.abs(dot) < 0.9995) {
      const angle = Math.acos(Math.abs(dot));
      wa = Math.sin((1 - u) * angle) / Math.sin(angle);
      wb = Math.sin(u * angle) / Math.sin(angle);
    }
    if (dot < 0) wb = -wb;
  }
  for (let k = 0; k < n; k++) out.push(wa * from[a + k] + wb * to[b + k]);
  return rotation ? unit(out) : out;
}
function unit(out) {
  const length = Math.hypot(...out);
  return length ? out.map((v) => v / length) : [0, 0, 0, 1];
}

export function poseModel(
  model,
  seconds = 0,
  clipIndex = -1,
  blend = null,
  skinner = null,
) {
  const motion = model.motion;
  if (!motion) return;
  const { nodes, parents, order, parts, skins, clips } = motion;
  const local = nodes.map((n) => ({ ...n }));
  const clip = clips[clipIndex];
  if (clip)
    for (const c of clip.channels)
      local[c.node][c.path] = sampleChannel(c, seconds);
  // Resolve missing tracks against the authored rest pose. Blend before
  // parent composition so interpolated rotations preserve bone lengths.
  if (blend && blend.weight > 0) {
    const second = clips[blend.clip];
    const weight = Math.min(1, blend.weight);
    const target = nodes.map((n) => ({ ...n }));
    for (const c of second?.channels ?? [])
      target[c.node][c.path] = sampleChannel(c, blend.time ?? seconds);
    const rest = {
      rotation: [0, 0, 0, 1],
      translation: [0, 0, 0],
      scale: [1, 1, 1],
    };
    for (const i of order)
      for (const path of Object.keys(rest)) {
        const a = local[i][path],
          b = target[i][path];
        if (a !== b)
          local[i][path] = interpolate(
            a ?? rest[path],
            0,
            b ?? rest[path],
            0,
            weight,
            path === 'rotation',
          );
      }
  }
  const world = [];
  for (const i of order) {
    const m = nodeMatrix(local[i]);
    world[i] = parents[i] < 0 ? m : multiplyMat4(world[parents[i]], m);
  }
  const palettes = new Map();
  parts.forEach((part, i) => {
    const { mesh, modelMatrix } = model.entities[i];
    if (part.skin == null) {
      normalMatrix3(world[part.node]);
      modelMatrix.set(world[part.node]);
      return;
    }
    if (!palettes.has(part.skin)) {
      const matrices = skins[part.skin].map(({ node, inverse }) =>
        inverse ? multiplyMat4(world[node], inverse) : world[node],
      );
      palettes.set(part.skin, {
        matrices,
        normals: matrices.map(normalMatrix3),
      });
    }
    const { matrices, normals } = palettes.get(part.skin);
    // World-space skin matrices already contain the skeleton's root.
    modelMatrix.set(nodeMatrix());
    if (!skinner?.stage(mesh, part, matrices, normals))
      skin(mesh, part.bind, part.ids, part.weights, matrices, normals);
  });
}
