# Wilder

Wilder explores a modular, AI-native, hardware-adaptive game engine for browser games. The long-term target is performant, photorealistic open-world simulation; the first goal is a compact, measurable browser foundation.

## Start

Serve this folder with any static HTTP server and open `index.html`. The reference scene uses Canvas 2D so it remains runnable without a rendering dependency. The 3D examples below use the WebGL2 and WebGPU renderers.

## World editor

Open [World Editor](editor.html) or [World Editor with WebGPU](editor.html?backend=webgpu) on localhost or HTTPS. Scrub to 3 seconds and choose **Storm**, then press **Preview** to see the camera and sky transition through your new key. Press Escape to edit again.

Place scenery, import a textured GLB or a skinned actor, and save a local project. **Build** downloads a ZIP with the authored sequence, its referenced models and a standalone player. Extract it and serve the folder over localhost or HTTPS. The [editor guide](docs/EDITOR.md) covers controls, animation, export, graphics recovery and testing.

Try the [standalone player](player.html) or [WebGPU player](player.html?backend=webgpu). Pause and choose **Measure** for a repeatable 120-frame run. The downloaded report distinguishes browser frame pacing from available GPU timer samples. The player supports WebGPU skeletal deformation, glTF transparency and [on-demand scan tiles](docs/SURVEY.md#stream-a-packed-scan-in-the-player). Use the [hardware benchmark](docs/EDITOR.md#benchmark-an-exported-build-on-hardware) for three runs of the same exported build at fixed 1080p, 1440p or 4K.

## Glass Tarn survey

Open [Play Glass Tarn](survey.html) with WebGL2 or try the [WebGPU survey](survey.html?backend=webgpu) over HTTPS or localhost. Launch at Cedar Pier, follow the arrow to four buoys in order and return to the dock. Stop within 5 m for 1.5 seconds to record each reading. The last leg directs you around the pier before docking.

- Paddle forward or reverse with W/S and turn with A/D. Arrow keys and touch controls also work. Hold Space or Brake to stop.
- Escape pauses and resumes. Pause also offers a restart at the pier.
- **Guided tour** steers the same kayak through the same collision and sampling rules. Any steering, paddle or brake input takes over. Times use simulation seconds, so stalls can extend wall-clock duration.

Try the [wide cinematic route](survey.html?range=wide&lens=1&shafts=1&ssr=1&contact=1) for tracking camera movement, shadowed fog, contact shadows and screen-space water reflections. The lake and surrounding alpine terrain share a daylight model across WebGL2 and WebGPU. The route streams procedural terrain and instanced foliage under the world streamer's 6 MiB tile budget. This excludes the renderer, static landmarks and GPU targets. Each tile uses detailed spruce branches nearby and simpler crowns in the distance. The renderer checks the bounds of each group, including its maximum wind displacement, before testing individual plants.

For an authored environment, [pack and place a local scan](docs/SURVEY.md#pack-a-scan-and-place-it-in-the-world). Glass Tarn can save the layout separately from the geometry. The **Endurance** benchmark checks sustained frame pacing and GPU timing on recognized hardware.

Glass Tarn now includes [scanned shoreline rocks](assets/rock-LICENSE.md), [scanned tree stumps](assets/stump-LICENSE.md), terrain-aware valley lighting, temporal water reflections and an optional cinematic lens. Use **Graphics** on the title or pause screen to select WebGL2 or WebGPU, set output up to 3840 × 2160, load a tiled photogrammetry scan, toggle volumetric clouds and indirect light, enable temporal upscaling or run a guided device benchmark. See the [graphics and measurement guide](docs/SURVEY.md) for the scan manifest, comparison links and JSON reports.

### Compare rendering paths

Use [WebGL2 in rain](survey.html?weather=rain&planar=1&ssr=1&contact=1) and [WebGPU in rain](survey.html?backend=webgpu&weather=rain&planar=1&ssr=1&contact=1) to compare the same camera and weather. Omit `weather` for the normal transitions, or lock it to `clear`, `mist`, `rain` or `overcast`. Set `planar=0` to disable the extra reflection pass. The browser console reports the adapter and initial draw counts.

Both renderers use the same tilted rock strata, wave slopes and packed lakebed elevations. The water path uses depth-dependent absorption and shoreline foam. Lighting, anti-aliasing and reflection filtering still differ. Software adapters reduce foliage and draw distance and skip planar reflections by default. WebGPU on software adapters stages the finished frame through one asynchronous buffer to avoid a black image in headless Chromium. Hardware adapters present directly.

### Verify the survey

Run `node --test src/survey.test.js` for the guided trip, terrain lifecycle and full-density geometry checks. Across the starting point and four stations the test counted 6,132 spruce instances including repeated views of the same trees. The previous meshes required 1,189,608 triangles across those views. The two detail levels use 651,216 before visibility culling. These counts exclude shadows and reflections.

For optional browser checks, serve this directory at port 3271 and make an external installation of `playwright-core` available through `NODE_PATH`. Override `CHROMIUM` and `WILDER_URL` as needed.

```sh
node tools/smoke-survey.cjs
node tools/smoke-survey.cjs --webgpu
node tools/smoke-survey.cjs --storm
node tools/smoke-survey.cjs --webgpu --storm
```

The default checks sample the visible image with the interface hidden, then exercise paddling, pause and guided takeover. Storm checks verify the rain preset, reflection draws and visible image. These checks use Chromium with SwiftShader. In Chromium 156 on Linux with SwiftShader at a 400 × 320 viewport, the initial WebGPU storm frame reported 315 draws before enabling group bounds and 203 after, including 73 and 35 reflection draws respectively. Physical GPU timing and visual review on target devices remain outstanding.

## Reality Lab

See the [four-phase implementation review](docs/ROADMAP.md) for the status of all 20 priorities. Try **Gallery** for glass, **East gallery** for indirect light across rooms, **Walking camera** for temporal reconstruction, **Crossing** for animated motion vectors and **District drive** for streaming. See the [device and recovery tests](docs/REALITY.md) for sustained runs. The [WebGPU comparison](reality.html?backend=webgpu) requires a compatible secure context. In **District drive**, try **Depth culling** and **Texture feedback** independently. Both WebGPU options start off so you can measure their cost on your device.

Open [Cedar Court](reality.html) for a 100 m × 100 m WebGL2 reference scene. Select **Table detail** to compare tabletop reflections and f/1.4 focus, **Traffic** for object blur with a stationary camera, **Pool** for dynamic reflections or **District drive** for camera blur and volumetric fog. Try [Local scan](docs/REALITY.md#load-a-tiled-scan) for pre-tiled GLB or gzip-compressed GLB files with optional screen-size detail selection. Set **Output** to 1080p, 1440p or 4K and compare **Temporal 1.5×** on both backends. **Native 4K** locks the input and output to 3840 × 2160. Compare a local photo or offline render, save frames and export a fixed-resolution frame pacing report. See the [test protocol and realism roadmap](docs/REALITY.md).

### Animated glTF imports

Open the [3D study](3d-demo.html) and load a self-contained glTF 2.0 or GLB. The first transform clip plays automatically. Choose **Rest pose** or another clip under **Animation**. The loader supports one JOINTS_0 and WEIGHTS_0 set per primitive, inverse bind matrices, STEP, LINEAR and CUBICSPLINE transform channels. Skinning runs on the CPU. Morph weight tracks are skipped.

## Glass Tarn

Open [showcase.html](showcase.html) on the same server for a one-minute WebGL2 flight over an alpine lake. Select a shot to jump between morning light, mist, overcast skies and sunset. Drag the timeline to pause and inspect a frame. Playback starts paused when reduced motion is enabled.

## First milestone

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for runtime boundaries and design rules. See [docs/PLAN.md](docs/PLAN.md) for capability status and milestones.

The first gameplay APIs are in `src/input.js` and `src/camera.js`. The reference scene uses them through the scene system loop. Open [3d-demo.html](3d-demo.html) to see the early WebGL2 material study and renderer fallback.

### 3D checks

- [World explorer](world.html) streams terrain and supports local glTF placement on WebGPU and WebGL2.
- [Material study](3d-demo.html) lets you compare temporal AA on the animated copper sphere and wind-blown grass.
- [Terrain benchmark](terrain-benchmark.html) runs a fixed scene at 1080p, 1440p or 2160p. Select a backend, keep the tab visible and download the JSON report. Use the five-frame option only as a wiring check.
