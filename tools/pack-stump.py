"""Bake Poly Haven tree_stump_01 glTF to a clustered vertex-colour mesh.
Usage: python3 tools/pack-stump.py DIRECTORY  (offline NumPy + Pillow)
"""
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image

source = Path(sys.argv[1])
gltf = json.loads((source / 'tree_stump_01_1k.gltf').read_text())
raw = (source / 'tree_stump_01.bin').read_bytes()
if len(raw) != 965380:
    raise ValueError('Expected the tree_stump_01 glTF binary')


def attribute(i, width):
    accessor = gltf['accessors'][i]
    offset = gltf['bufferViews'][accessor['bufferView']]['byteOffset']
    dtype = {5123: '<u2', 5126: '<f4'}[accessor['componentType']]
    return np.frombuffer(raw, dtype, accessor['count'] * width, offset).reshape(-1, width)


points, uv, normals = attribute(0, 3), attribute(1, 2), attribute(2, 3)
tri = attribute(3, 1).reshape(-1, 3)
# Bake the sRGB diffuse map in linear space before welding UV seams.
with Image.open(source / 'tree_stump_01_diff_1k.jpg') as image:
    coords = np.floor(uv * image.size).astype(int) % image.size
    rgb = np.asarray(image)[coords[:, 1], coords[:, 0], :3] / 255
linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)

_, ids = np.unique(np.floor((points - points.min(axis=0)) / .060),
                   axis=0, return_inverse=True)
ids = ids.ravel()
counts = np.bincount(ids)


def average(data):
    return np.stack([np.bincount(ids, v) / counts for v in data.T], axis=1)


pos, normal, color = map(average, [points, normals, linear])
normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-8)
faces = ids[tri]
faces = faces[np.all(np.diff(np.sort(faces, axis=1), axis=1) > 0, axis=1)]
_, keep = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)
faces = faces[keep]
if len(pos) > 65535 or len(pos)*36 + faces.size*2 + 8 > 65536:
    raise ValueError('Stump exceeds the 64 KiB geometry budget')
with open('assets/stump.bin', 'wb') as out:
    out.write(np.array([len(pos), faces.size], '<u4').tobytes())
    for data in [pos, normal, color]:
        out.write(data.astype('<f4').tobytes())
    out.write(faces.astype('<u2').tobytes())
print(len(pos), 'vertices,', len(faces), 'triangles')
