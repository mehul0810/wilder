# Glass Tarn graphics and device runs

Serve the repository over HTTPS or localhost. Open [WebGL2](../survey.html) or [WebGPU](../survey.html?backend=webgpu). Use **Graphics** before launching or while paused. The first line identifies the renderer, adapter, internal and output sizes and active probe count. On device loss the survey offers a restart or a switch to WebGL2.

## Weather, camera and terrain

Try the [wide guided survey](../survey.html?range=wide&lens=1&shafts=1&clouds=1) and select **Guided tour**. Route weather changes from clear to mist, rain, overcast and clear again. Cloud cover and wind respond faster than precipitation. Rain tapers after the front passes and wet surfaces dry more slowly. The weather label identifies the destination preset. A fixed weather URL disables the route changes.

**Cinematic tracking & lens** follows turns with damped heading and moves back up to 4.2 m as the kayak accelerates. It lifts the view and widens the field of view from 54 to 59 degrees. A water and pier clearance check shortens the camera arm. Reduced motion retains the forward view without bob or shutter trails.

**Volumetric light shafts** integrates six samples of height fog along each view ray. Shadow maps and an approximation of the moving cloud layer attenuate direct sunlight. The additional pass cost depends on visible surface area. The effect defaults off on software adapters and devices reporting 4 GiB of system memory or less.

The wider setting streams seven 64 m tile rings around the kayak, including a distant mountain range. **Graphics** reports the nominal terrain radius. Software rendering defaults to three rings and low-memory hardware to four. Use `range=compact` for the smaller radius or `range=wide` to force seven. Travel velocity drives worker prefetch for up to three terrain meshes. The 6 MiB tile budget excludes static assets, renderer allocations and temporary worker memory. The playable route remains within the lake.

Spruce groves vary with moisture, slope and elevation. Neighboring trees share a world-space gust direction. Flutter and height-dependent flex are applied in both renderers and the shadow passes.

## Shoreline rendering

Near the waterline, both renderers use a gravel layer that varies albedo, surface normals, roughness and ambient occlusion. Hollows darken and become more reflective in wet weather. Detail fades with slope, altitude and projected pixel size to limit distant shimmer. This is a procedural material, independent of the scanned rocks.


Glass Tarn includes two packed meshes derived from [Poly Haven Rock 07](../assets/rock-LICENSE.md). Both load at startup (84,022 bytes combined). If a request fails, the route remains playable. The scene selects up to 24 visible shoreline groups and up to six high-detail groups. It adds or replaces at most four per view update. Detail enters at 30 m and stays until 36 m when there is capacity. This is instance-level streaming with shared meshes. Large scenes still need independently streamable geometry tiles.

The nearest six candidate groups request procedural mineral colour and roughness detail once resident. Requests cover the projected footprints of the rocks in both detail levels. If two groups map to the same cache slot, the nearer group wins. A repeating 512 m region addresses 8192 × 8192 virtual texels. The physical cache holds 64 pages of 32 × 32 texels with one-texel borders and builds up to four per update. Both renderers check page tags and fall back to vertex colour on a miss. This cache does not contain 8K photography. The lake uses filtered planar reflections with an edge fade. Spruce crowns vary in branch height and droop, and foliage transmits light when backlit.

### GPU detail and water interaction

For up to six near shoreline groups, WebGPU packs the two rock meshes into adjacent index ranges. The CPU chooses resident groups. During culling the GPU selects the detailed range for a group if any rock has an estimated diameter of at least 24 internal pixels. Orthographic shadows keep the detailed range. The indirect draw reads the selected range and visible count without a CPU round trip. WebGL2 continues to use distance thresholds.

WebGPU reuses retired instance buffers in power-of-two size classes. The idle pool holds up to 64 batches and 1 MiB, reduced to 256 KiB on software adapters and devices reporting at most 4 GiB of system memory. Active storage is additional. Browser memory hints are approximate and do not measure VRAM.

On both renderers, paddling produces a V-shaped wake. Velocity controls wave slopes and foam. Reversing reverses the wake, and stopping fades it out. The main wake follows the current heading. Alternating paddle ripples remain at their emission locations through turns and braking. Six wave packets expand at 1.8 m/s and fade over 2.4 seconds. Their influence fades between 18 m and 30 m from the camera. Both the mesh and reflection passes use the same wave slopes. These are analytic waves without fluid transport or shore collisions.

At launch, look toward the reed beds along Cedar Pier. The kayak pushes flexible foliage away as it passes within 7.5 m. This speed-dependent bend shares the wind displacement budget and also affects shadow geometry. The planted floats stay inside the existing pier exclusion area. WebGPU uses the same slopes for water shading and reflection sampling.

## Compare rendering features

- **Output** defaults to adaptive sizing. Fixed 1080p, 1440p and 2160p modes lock the canvas to 16∶9. Start small on memory-constrained devices. Switching renderer reloads the scene, clears local scans and restores adaptive sizing.
- **Cinematic tracking & lens** also adds f/2.4 focus tracking, weather-dependent exposure compensation and a simulated 1/120 s shutter.
- **Fine shadow pages** on WebGPU refreshes two additional depth layers for nearby 16 m cells. They blend into the two existing cascades. This costs two extra shadow passes and is opt-in. **GPU depth culling** uses the WebGPU depth hierarchy for instanced draws. It defaults off on software adapters. WebGL2 retains its existing shadows and CPU visibility path.

- **Reconstruction** selects native rendering, temporal anti-aliasing or 1.5× temporal upscaling. At 1920 × 1080 output the upscaler shades 1280 × 720 and reconstructs at output resolution. The output can itself be scaled by adaptive resolution. Both renderers constrain history colour along the line from the local variance box centre to the previous sample to limit hue shifts at edges. History resets on camera cuts, changed settings and scan page replacement. WebGL2 needs floating-point render targets and linear filtering. If unavailable, the view stays native and a requested temporal benchmark stops.
- **Volumetric clouds** samples 12 points through a 120 m layer. For each occupied point, three samples estimate optical depth toward the sun. Both renderers use the same single-scattering approximation for sunlight and sky endpoints. This uses a sea-level air mass model and three wavelength bands. It omits multiple atmospheric scattering and local altitude corrections. Direct light on the scene samples the same moving cloud density field at a projected altitude of 275 m. This single sample approximates cloud shadows. Software adapters start with the cheaper cloud layer and omit projected shadows.
- **Indirect lighting** uses 24 probes around Cedar Pier and 24 across the valley. The valley samples terrain patches and responds to sun and sky changes. Each patch estimates the surrounding horizon in 16 directions out to 252 m. Ridges attenuate low sun and block sky light. The grid caches static sky visibility and still tests moving occluders at solve time. Narrow features between terrain samples may be missed. The cabin blocks light paths between the windows, timber and water. Slowly changing sun and sky inputs are quantized so the solver can reuse its previous result. Arbitrary imported geometry is excluded from the solve. WebGL2 also uses its reflective shadow pass when available.

For repeat comparisons start with [WebGL2](../survey.html?resolve=up&clouds=1&gi=1&weather=clear&planar=1) and [WebGPU](../survey.html?backend=webgpu&resolve=up&clouds=1&gi=1&weather=clear&planar=1). Toggle one setting at a time. URL options include `resolve=native|taa|up`, `clouds=0|1`, `gi=0|1`, `planar=0|1`, `shafts=0|1`, `lens=0|1`, `range=compact|wide`, `pages=0|1`, `cull=0|1` and `weather=clear|mist|rain|overcast`.

## Stream a photogrammetry scan

Choose one JSON manifest and all referenced GLB or GLB.GZ files together under **Local scan**. The browser reads these files locally. Prepare static, self-contained tiles in Y-up metres, baking transforms into the same coordinate system. Cedar Pier is near (-17, 0, 54). The manifest center controls selection and does not translate a mesh.

```json
{
  "tiles": [{
    "file": "shore.glb.gz",
    "center": [-17, 1, 54],
    "radius": 3,
    "range": 80,
    "details": [{"file": "shore-near.glb", "range": 30, "minPixels": 64}]
  }]
}
```

The camera requests coarse coverage before projected detail. The panel shows resident and refined tiles and decoded mesh memory. **Unload scan** releases the pages. Scans add visual detail and do not change shoreline collision. The encoded tile budget is 32 MiB, the decoded mesh budget is 96 MiB (48 MiB under the constrained memory policy above) and each gzip tile can expand to 64 MiB. Textures and driver copies need additional memory. See [scan preparation](REALITY.md#load-a-tiled-scan) for generated levels and file limits.

## Record a device benchmark

1. Choose a renderer and settings. Keep browser zoom, viewport, display refresh, device power mode and scan set consistent between runs. For a baseline unload scans. Record the device model, OS and thermal conditions alongside each report.
2. Select **Launch** for 120 frames or **Full route** for 3,600. The benchmark freezes adaptive scaling, warms up for 12 frames, then advances the guided simulation by 1/60 second per frame. After docking the camera holds until the sample ends. Changing visibility or window size cancels the run.
3. Choose **Save JSON**. Compare the internal and output dimensions before comparing timing. The report includes browser, adapter, settings, refresh intervals, frame-time percentiles, stalls, draw counts and peak tile and scan geometry bytes. Sampling includes streaming work. Scans may be at different stages of loading across runs.
4. Frame pacing includes display scheduling and CPU work. GPU timer samples are asynchronous, can skip busy frames and are reported separately. A browser-reported hardware name is a heuristic. Software and unidentified adapters always return `gpuTiming: null`. A hardware run can also lack timestamps when the browser restricts timer queries. Never infer GPU execution time from FPS.

On recognized hardware, select **Baseline** to repeat the full route three times. Each pass restarts the camera, weather and temporal history and runs its own warmup. Streaming caches carry over between runs. Use a fixed output, close other workloads and keep the tab visible. The report retains all three passes and checks the worst of the three p95 frame times against the pacing targets. A target is reported only when all passes have positive GPU timer data and matching settings. The targets describe frame pacing, not GPU execution time.

Reports marked `glass-tarn-v7` separate frame pacing, synchronous submission time and GPU execution time for the entire route and for each leg. `submissionTiming` measures elapsed time inside the draw callback, including simulation, streaming, rendering commands and synchronous driver stalls. It excludes asynchronous presentation waits. GPU timer samples are assigned to the leg that submitted the frame. Missing samples are omitted and a leg without valid hardware timings has `gpuTiming: null`. Compare sample counts before interpreting percentiles.

These reports include the terrain radius in tiles, peak prefetched tiles, the light shaft setting, peak active shoreline groups and material pages. WebGPU reports batch allocations, reuses and peak idle buffer bytes after warmup in `instancePool`. The field is null on WebGL2. Each entry in `legs` includes frame pacing, page uploads and group additions or replacements for one destination. Frames after the last station are grouped under Docked. Counts exclude warmup. Browser-reported logical cores and approximate memory appear when available. Scan geometry bytes count local tiles separately from the bundled rocks. Compare like-for-like runs at the same resolution and scene revision. For 60 Hz, check whether p95 frame time stays below 16.7 ms, and for 30 Hz use 33.3 ms. These are targets, not measured results.

### Reproducible streaming check

The 3,600-step guided simulation starts from an empty shoreline cache without a renderer. On a Linux x86-64 cloud VM (Xeon Platinum 8573C, 5 logical CPUs, Node 24.22.3), the route generated 848 pages compared with 2,085 at `b6a0cb5`. Both versions added or replaced 213 groups. These counts include the initial cache fill and measure CPU-side requests only. They do not establish GPU speed or frame rate. Run `node --test src/shore-detail.test.js` to check the route budget.

### Automated checks

Use the [optional Playwright setup](../README.md#verify-the-survey). Append `--webgpu` to change backend.

- `node tools/smoke-props.cjs` runs the WebGPU compute shader on SwiftShader and checks indirect index ranges and live instance counts after reuse.
- `node tools/smoke-survey.cjs --advanced` checks the visible output, reconstruction dimensions, probe count, gzip base tile, projected detail, unload and cancellation. Add `--wide` to check the expanded radius. The synthetic GLB verifies the loading path only.
- `node tools/smoke-survey.cjs --benchmark` runs a software launch and validates the downloaded JSON.
- `node tools/smoke-survey.cjs --device` uses Chromium without forced SwiftShader flags. It requires a recognized hardware adapter, a 1920 × 1080 output, a full 3,600-frame route and positive GPU timestamp samples. Add `--advanced` for clouds and temporal upscaling. The device check prints the JSON report. A failed hardware or timer check cannot qualify a device.
- `node tools/smoke-survey.cjs --baseline` requires three full hardware runs at 1080p. It validates per-leg frame totals and streaming limits and prints the combined JSON. Add `--webgpu` to test WebGPU.
