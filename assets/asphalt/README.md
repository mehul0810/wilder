# Asphalt 02

[Rob Tuytel, Asphalt 02, Poly Haven](https://polyhaven.com/a/asphalt_02) · [CC0](https://polyhaven.com/license)

The original [metadata](https://api.polyhaven.com/info/asphalt_02) gives a 3 m × 3 m tile. The three local files are 512 × 512 WebP derivatives of the [1K JPG maps](https://api.polyhaven.com/files/asphalt_02). Source checksums were checked against the catalogue before resizing. No network connection to Poly Haven is required at runtime.

| Local file | Source | Interpretation |
| --- | --- | --- |
| diff.webp | asphalt_02_diff_1k.jpg | sRGB base color |
| nor_gl.webp | asphalt_02_nor_gl_1k.jpg | Linear tangent-space normal, OpenGL orientation |
| arm.webp | asphalt_02_arm_1k.jpg | Linear red occlusion, green roughness and blue metallic. Metallic factor is zero for asphalt. |

To regenerate a derivative, use ImageMagick with the corresponding source and output paths.

```sh
convert asphalt_02_diff_1k.jpg -resize 512x512 -strip -define webp:method=6 -quality 83 diff.webp
```
