# Glass Tarn world editor

Serve the checkout locally and open [WebGL2](../editor.html) or [WebGPU](../editor.html?backend=webgpu). Import, editing and save operations run in the browser. This first editor works on a fixed base world with editable objects, lighting and camera tracks. The pier and generated landscape are part of that base.

## Compose a shot

1. Drag the viewport to orbit. Shift-drag or choose the hand tool to pan. Scroll to dolly. The framing icon restores the opening camera at the current time.
2. Scrub the rail or choose a diamond. **Add key** stores the current interpolated camera and sky. Editing either also creates a key at the nearest tenth of a second. Remove interior keys with the bin beside **Add key**. The endpoints stay at 0 and 12 seconds.
3. Select **Environment** for sun angle, weather presets, cloud cover, fog, wetness and exposure. **Cine camera** controls field of view, aperture and focus distance. Camera curves use Wilder’s cinematic spline. Weather eases between adjacent keys, taking the short path across midnight and north. Check the path for collisions before recording.
4. Press Space to play or pause. **Preview** hides authoring controls and starts from zero. Escape returns to editing. On small screens use the layers and slider buttons above the viewport for the two side panels.

## Place objects and animate a model

- Pick a spruce, boulder or reed cluster. Drag its circular handle to move across the ground plane. Shift-drag changes elevation. Set precise coordinates, yaw and uniform scale in the inspector. Placement starts at water level. Use Y to meet the terrain.
- **Import GLB** accepts one self-contained GLB or compressed GLB tile at a time, up to 64 MiB expanded. For the full distance-streamed manifest workflow use [Glass Tarn survey](SURVEY.md#pack-a-scan-and-place-it-in-the-world). A single editor import uses the file’s own pivot.
- For an actor, select its primary clip and optional second clip or rest pose. Adjust **Blend** and **Playback speed**, then scrub or play. Both clips loop independently on the sequence clock. Transforms, clip selection, blend and speed apply to the entire sequence.
- Ctrl/Cmd+Z undoes a change. Add Shift to redo. History holds up to 60 edits. Save with Ctrl/Cmd+S or **Save**. The JSON stores transforms and local file names. Keep the original files and select them together with the JSON on **Open**. Missing models can be relinked with **Import GLB**. Use unique file names. There is one actor per file name, up to 16 model files and 64 objects. Deleted files remain available for undo until reopening the project.

## Build a standalone player

**Save** writes editable JSON with links to the original models. **Build** takes a snapshot of the current project and downloads a ZIP. It includes the player, both rendering backends, terrain and model workers, the scene manifest and the models currently placed in the world. Deleted models retained for undo are excluded. Resolve missing links before building. No files are uploaded.

1. Extract the archive into an empty folder. From that folder run `python3 -m http.server 8000 --bind 127.0.0.1` or use a static server that serves JavaScript modules with the correct MIME type.
2. Open `http://127.0.0.1:8000/` for WebGL2 or append `?backend=webgpu` for WebGPU. The player starts paused. Play, scrub or enter fullscreen. Playback pauses when the tab is hidden. Both backends draw glTF BLEND surfaces in back-to-front primitive order. Intersecting triangles can still sort incorrectly. Transparent surfaces are excluded from opaque shadows and mirror captures. Transmission remains a separate approximation. Check the target backend with the actual assets.
3. To edit a build, choose **Open** in the editor and select the extracted `world.json` and all adjacent GLBs together. Models have generated file names. Compressed inputs become ordinary GLBs to avoid server-dependent gzip handling.

The loader checks GLB lengths, clip references, unique names and resource budgets before replacing an open project. If loading fails, it releases staged uploads and keeps the existing world. The limits are 64 MiB per expanded GLB, 128 MiB total expanded models and 128 MiB total decoded mesh buffers. Textures have a separate renderer budget. Animation data, temporary staging buffers and driver allocations can increase peak memory further.

The ZIP uses stored entries and CRC-32. The exporter follows literal sibling `./name.js` references from `src/player.js`, including dynamic imports and workers. Keep the isolated archive smoke test current when adding dependencies. The player supports the Glass Tarn sequence and its placed objects. The export does not include editor history, arbitrary gameplay scripts or a hosting service.

## Profile an authored sequence

Pause the player, keep the viewport fixed and press **Measure**. After 12 warmup frames the player samples 120 evenly spaced poses from start to finish. **Report** saves JSON with the build ID, browser, adapter classification, output and internal dimensions, frame percentiles, GPU timer coverage, terrain and model sizes. Escape, resizing, hiding the tab or losing graphics cancels the measurement. The previous playhead is restored. Compare runs from the same ZIP and record device model, power mode and thermal conditions separately.

Software and unverified adapters provide compatibility checks only. The timer fields remain empty for those adapters. Even on hardware, the short player run cannot establish sustained frame rates or a production performance target. Use the [survey endurance protocol](SURVEY.md) for longer tests.

### Benchmark an exported build on hardware

Serve the extracted build as above. For a manual run, open `http://127.0.0.1:8000/?backend=webgpu&height=1080&frames=3600` and choose **Measure**. The long test samples the 12-second path five times at 720 poses per pass. It resets temporal history on each cut. The simulation advances one pose per presented frame, so elapsed time varies by machine. Heights 1080, 1440 and 2160 request a fixed 16:9 drawing buffer only on hardware-reported adapters.

For automated comparison use Chromium and an external installation of `playwright-core`. Run these commands from the checkout with a label describing the machine, OS, driver, display refresh rate, power and thermal conditions. Set `CHROMIUM` to the browser executable if needed.

```sh
export WILDER_URL=http://127.0.0.1:8000/
node tools/benchmark-device.cjs "device and conditions" webgpu 1080 player
node tools/benchmark-device.cjs "device and conditions" webgl2 1080 player
```

The runner disables software rasterization and checks the adapter first. It keeps three consecutive runs in one tab. A qualifying series needs the same build, browser, adapter and settings, exact output and internal dimensions, and valid GPU timestamps for at least 5% of the frames in **each** pass. The resulting JSON retains the individual runs. Ineligible series omit aggregate timings. A qualifying series describes this build on this device only. Compare distributions and repeat after thermal soak.

Use a build with an animated rig to exercise vertex deformation. Check `peakSkinning` for WebGPU dispatches, vertices, uploaded palette bytes, storage bytes and CPU fallback vertices. GPU timing starts at the skinning pass when active. CPU clip evaluation and queue writes are outside that timer. WebGL2 uses CPU skinning. Both paths report peak blended draws.

To exercise [streamed scans](SURVEY.md#stream-a-packed-scan-in-the-player), set `WILDER_SCAN=1` for the device runner or append `&scan=1` manually. Keep the scan files fixed across runs. The runner waits for a resident page. Transfer counters cover warmup and measurement, excluding initial scene setup. Completed bytes count file payloads and can include cache hits. Pending transfers at the end, failed tiles or missing coverage invalidate a streaming series. Use a separate cold-cache test for startup.

## Recover from graphics loss

When the browser restores a WebGL context, both pages rebuild the terrain, renderer and model resources from retained files. WebGPU retries one unexpected device loss. Playback stays paused. The editor keeps the project, selection, playhead and undo history in memory. If the browser cannot restore graphics, save the JSON before reloading. This recovery cannot survive a tab or browser process crash.

## Runtime details

Use `shot(project.keys, seconds)` from `src/world-project.js` to sample a validated project. The editor batches input and resize events and stops rendering when the paused scene finishes streaming. WebGPU requires a secure context and a compatible adapter.

**Directional bounce** and **Volumetric light** are scene-wide switches. The pier and valley use 48 diffuse probes. Each receiver accumulates a luminance-weighted incident direction over up to four bounces. Opposing contributions cancel. Three signed components fit into the spare 24 bits of integer precision in a probe’s fourth float. Both shader paths apply the surface normal to each corner before interpolation. This is a first-order approximation. One opaque box per placed object masks transport paths and can over-darken hollow geometry. Imported emissive surfaces do not become new bounce sources.

`poseModel(model, seconds, clipIndex, { clip, time, weight })` samples a second clip at its own time. A clip index of -1 selects the rest pose. Local rotations use shortest-arc spherical interpolation and missing tracks use the node defaults. In the WebGPU editor and player, the CPU evaluates clip tracks and sends 112 bytes per joint per skinned primitive. A compute pass deforms positions and inverse-transpose normals once before shadows and colour. The CPU bounds each pose using transformed joint boxes. The renderer caps bind and palette storage at 64 MiB, separate from render buffers. Meshes exceeding that cap or device limits use CPU skinning. The CPU path updates bounds directly during deformation. The editor applies placement after posing, keeping the source joint hierarchy intact.

## Verify locally

Run `npm run check` and `npm test`. With Chromium and an external installation of `playwright-core`, run the optional browser checks from the checkout.

```sh
node tools/smoke-editor.cjs
node tools/smoke-editor.cjs --webgpu
node tools/smoke-deformation.cjs
```

Set `CHROMIUM` to override the executable, `WILDER_MODEL` to exercise a local textured GLB or GLB.gz, and `WILDER_RIG` to a different GLB with two animation clips to exercise blending. The checks use a localhost route inside Playwright and SwiftShader. They verify browser compatibility. Frame time, memory pressure, image quality and sustained performance still require physical device testing.

### Verify a portable build

Run the two checks with the same optional model and rig variables. For this smoke test, set `WILDER_SCAN` to the **path** of a local packed GLB.gz tile to serve a two-tile fixture and verify that only the nearby tile loads. They export in Chromium, verify every file checksum and run the player from a separate origin backed solely by the archive. The WebGL2 check also forces context loss. Add `--profile` to complete and inspect the report instead of testing cancellation. Set `WILDER_ZIP` to save the archive locally or `WILDER_PLAYER_ZIP` to exercise an existing Wilder export from a trusted source.

```sh
node tools/smoke-world-build.cjs
node tools/smoke-world-build.cjs --webgpu
```
