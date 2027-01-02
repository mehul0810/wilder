"""Bake the Poly Haven Rock 07 glTF buffer into two small indexed meshes.
Usage: python3 tools/pack-rock.py /path/to/rock_07.bin (offline NumPy only).
"""
from pathlib import Path
import sys
import numpy as np

raw = Path(sys.argv[1]).read_bytes()
if len(raw) != 468936:
    raise ValueError("Expected the Rock 07 glTF binary")
color = np.frombuffer(raw, '<f4', 7914*4).reshape(-1, 4)[:, :3]
pos = np.frombuffer(raw, '<f4', 7914*3, 126624).reshape(-1, 3)
normal = np.frombuffer(raw, '<f4', 7914*3, 221592).reshape(-1, 3)
tri = np.frombuffer(raw, '<u2', 44532, 379872).reshape(-1, 3)
for cells, name in [(10,'far'),(30,'near')]:
    # Weld UV seams too. The runtime uses vertex colour and world projection.
    grid = np.floor((pos-pos.min(0))*cells/np.ptp(pos,0).max())
    _, ids = np.unique(grid, axis=0, return_inverse=True)
    ids = ids.ravel()
    count = np.bincount(ids)
    def mean(a):
        return np.stack([np.bincount(ids, v)/count for v in a.T], axis=1)
    faces = ids[tri]
    faces = faces[(np.diff(np.sort(faces),axis=1)>0).all(1)]
    _, unique = np.unique(np.sort(faces), axis=0, return_index=True)
    faces = faces[unique]
    points = (mean(pos)-[0,.029,-.018])*6
    norms = mean(normal)
    norms /= np.maximum(np.linalg.norm(norms,axis=1,keepdims=True),1e-6)
    with open('assets/rock-'+name+'.bin','wb') as out:
        out.write(np.array([len(count),faces.size],'<u4').tobytes())
        for a in [points,norms,mean(color)]:
            out.write(a.astype('<f4').tobytes())
        out.write(faces.astype('<u2').tobytes())
