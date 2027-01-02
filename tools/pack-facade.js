// Input is a top-to-bottom 256² linear RGBA8 detail map, no image header.
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { pitch } from '../src/virtual-texture.js';
import { pathToFileURL } from 'node:url';
export async function packFacade(source, material, destination) {
  if (!source || !destination || !/^([0-9]|1[0-9])$/.test(material))
    throw Error('Expected source.rgba, facade ID 0–19 and a new directory');
  if ((await stat(source)).size !== 256 * 256 * 4)
    throw Error('Expected 256 × 256 RGBA8');
  const input = await readFile(source);
  await mkdir(destination);
  for (let level = 0; level < 3; level++) {
    const tiles = 2 << level;
    const scale = 4 >> level;
    for (let y = 0; y < tiles; y++)
      for (let x = 0; x < tiles; x++) {
        const page = Buffer.alloc(pitch * pitch * 4);
        for (let v = 0; v < pitch; v++)
          for (let u = 0; u < pitch; u++) {
            const a = ((x * 32 + u - 1) * scale + 256) % 256;
            const b = ((y * 32 + v - 1) * scale + 256) % 256;
            for (let k = 0; k < 4; k++) {
              let sum = 0;
              for (let j = 0; j < scale; j++)
                for (let i = 0; i < scale; i++)
                  sum += input[4 * ((b + j) * 256 + a + i) + k];
              page[4 * (v * pitch + u) + k] = Math.round(sum / (scale * scale));
            }
          }
        await writeFile(
          join(destination, [material, level, x, y].join('-') + '.rgba.gz'),
          gzipSync(page),
          { flag: 'wx' },
        );
      }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await packFacade(...process.argv.slice(2));
