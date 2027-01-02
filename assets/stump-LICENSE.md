# Tree Stump 01

`stump.bin` is derived from [Tree Stump 01](https://polyhaven.com/a/tree_stump_01)
by Rob Tuytel, distributed by Poly Haven under [CC0](https://polyhaven.com/license).

Wilder clusters vertices in 6 cm cells, averages sampled diffuse colour in
linear space and removes collapsed and duplicate triangles. The packed mesh
has 1,173 vertices and 2,330 triangles and occupies 56,216 bytes. Only this
mesh is loaded by the browser.

To rebuild, save the original [glTF](https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/tree_stump_01/tree_stump_01_1k.gltf),
[binary buffer](https://dl.polyhaven.org/file/ph-assets/Models/gltf/8k/tree_stump_01/tree_stump_01.bin)
and [diffuse JPEG](https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/tree_stump_01/tree_stump_01_diff_1k.jpg)
in one directory under their original filenames. From the repository root
run `python3 tools/pack-stump.py /path/to/directory` with NumPy and Pillow
installed. These are offline conversion dependencies only.
