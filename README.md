# Wilder

Wilder explores a modular, AI-native, hardware-adaptive game engine for browser games. The long-term target is performant, photorealistic open-world simulation; the first goal is a compact, measurable browser foundation.

## Start

Serve this folder with any static HTTP server and open `index.html`. The reference scene uses Canvas 2D so it remains runnable without a rendering dependency. WebGPU/WebGL2 capability detection is exposed separately; it does not claim either backend is implemented.

## Glass Tarn survey

Open [Play Glass Tarn](survey.html) on a WebGL2 device. Launch at Cedar Pier, follow the arrow to four buoys in order and return to the dock. Stop within 5 m for 1.5 seconds to record each reading. The last leg directs you around the pier before docking.

- Paddle forward or reverse with W/S and turn with A/D. Arrow keys and touch controls also work. Hold Space or Brake to stop.
- Escape pauses and resumes. Pause also offers a restart at the pier.
- **Guided tour** steers the same kayak through the same collision and sampling rules. Any steering, paddle or brake input takes over. Times use simulation seconds, so stalls can extend wall-clock duration.

The route streams procedural terrain and instanced foliage under the world streamer's 6 MiB tile budget. This excludes the renderer, static landmarks and GPU targets. Weather changes with the route. Software rendering reduces vegetation, shadow resolution and draw distance and skips planar reflections.

Run `node --test src/survey.test.js` for the complete guided trip and tile lifecycle checks. For the optional Chromium controls check, serve the repository at port 3271, make an external installation of `playwright-core` available through `NODE_PATH`, then run `node tools/smoke-survey.cjs`. Override `CHROMIUM` and `WILDER_URL` as needed. The smoke test uses SwiftShader and does not measure device performance.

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
