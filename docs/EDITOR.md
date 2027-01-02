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

## Runtime details

Use `shot(project.keys, seconds)` from `src/world-project.js` to sample a validated project. The editor batches input and resize events and stops rendering when the paused scene finishes streaming. WebGPU requires a secure context and a compatible adapter.

**Directional bounce** and **Volumetric light** are scene-wide switches. The pier and valley use 48 diffuse probes. Each receiver accumulates a luminance-weighted incident direction over up to four bounces. Opposing contributions cancel. Three signed components fit into the spare 24 bits of integer precision in a probe’s fourth float. Both shader paths apply the surface normal to each corner before interpolation. This is a first-order approximation. One opaque box per placed object masks transport paths and can over-darken hollow geometry. Imported emissive surfaces do not become new bounce sources.

`poseModel(model, seconds, clipIndex, { clip, time, weight })` samples a second clip at its own time. A clip index of -1 selects the rest pose. Local rotations use shortest-arc spherical interpolation and missing tracks use the node defaults. Skinning runs on the CPU and updates visibility bounds in the vertex loop. The editor applies placement after posing, keeping the source joint hierarchy intact.

## Verify locally

Run `npm run check` and `npm test`. With Chromium and an external installation of `playwright-core`, run the optional browser checks from the checkout.

```sh
node tools/smoke-editor.cjs
node tools/smoke-editor.cjs --webgpu
```

Set `CHROMIUM` to override the executable, `WILDER_MODEL` to exercise a local textured GLB or GLB.gz, and `WILDER_RIG` to a different GLB with two animation clips to exercise blending. The checks use a localhost route inside Playwright and SwiftShader. They verify browser compatibility. Frame time, memory pressure, image quality and sustained performance still require physical device testing.
