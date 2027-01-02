const factor = (value, name) => {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new RangeError(`${name} must be between 0 and 1`);
  return value;
};
const vec = (value, length, name) => {
  if (
    !Array.isArray(value) ||
    value.length !== length ||
    value.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw new TypeError(
      `${name} must be an array of ${length} non-negative numbers`,
    );
  return Object.freeze([...value]);
};

/** glTF metallic-roughness material data. GPU objects and decoded bitmaps stay backend-owned. */
export function createPbrMaterial({
  name = 'Material',
  baseColorFactor = [1, 1, 1, 1],
  metallicFactor = 1,
  roughnessFactor = 1,
  emissiveFactor = [0, 0, 0],
  textures = {},
  alphaMode = 'OPAQUE',
  alphaCutoff = 0.5,
  occlusionStrength = 1,
  normalScale = 1.0,
  transmission = 0,
  ior = 1.5,
  thickness = 0,
  clearcoat = 0,
  sheen = 0,
  skin = 0,
  foliage = false,
  anisotropy = 0,
} = {}) {
  if (!['OPAQUE', 'MASK', 'BLEND'].includes(alphaMode))
    throw new Error(`Unsupported alpha mode: ${alphaMode}`);
  if (
    !Number.isFinite(ior) ||
    ior < 1 ||
    !Number.isFinite(thickness) ||
    thickness < 0
  )
    throw new RangeError('Invalid IOR or thickness');
  const bindings = {};
  for (const [slot, binding] of Object.entries(textures)) {
    if (!binding || typeof binding.uri !== 'string' || !binding.uri)
      throw new TypeError(`Texture ${slot} needs a URI`);
    bindings[slot] = Object.freeze({
      uri: binding.uri,
      fallbackUri: binding.fallbackUri ?? null,
      encoding:
        binding.encoding ??
        (slot === 'baseColor' || slot === 'emissive' ? 'srgb' : 'linear'),
      wrapS: binding.wrapS ?? null,
      wrapT: binding.wrapT ?? null,
    });
  }
  return Object.freeze({
    name,
    transmission: factor(transmission, 'transmission'),
    ior,
    thickness,
    clearcoat: factor(clearcoat, 'clearcoat'),
    sheen: factor(sheen, 'sheen'),
    skin: factor(skin, 'skin'),
    foliage: !!foliage,
    anisotropy: factor(anisotropy, 'anisotropy'),
    workflow: 'metallic-roughness',
    baseColorFactor: vec(baseColorFactor, 4, 'baseColorFactor'),
    metallicFactor: factor(metallicFactor, 'metallicFactor'),
    roughnessFactor: factor(roughnessFactor, 'roughnessFactor'),
    emissiveFactor: vec(emissiveFactor, 3, 'emissiveFactor'),
    alphaMode,
    alphaCutoff: factor(alphaCutoff, 'alphaCutoff'),
    occlusionStrength: factor(occlusionStrength, 'occlusionStrength'),
    normalScale:
      Number.isFinite(normalScale) && normalScale >= 0 ? normalScale : 1.0,
    textures: Object.freeze(bindings),
  });
}
