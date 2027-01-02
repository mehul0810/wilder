# Glass Tarn graphics and device runs

Serve the repository over HTTPS or localhost. Open [WebGL2](../survey.html) or [WebGPU](../survey.html?backend=webgpu). Use **Graphics** before launching or while paused. The first line identifies the renderer, adapter, internal and output sizes and active probe count. On device loss the survey offers a restart or a switch to WebGL2.

## Weather, camera and terrain

Try the [wide guided survey](../survey.html?range=wide&lens=1&shafts=1&clouds=1) and select **Guided tour**. Route weather changes from clear to mist, rain, overcast and clear again. Cloud cover and wind respond faster than precipitation. Rain tapers after the front passes and wet surfaces dry more slowly. The weather label identifies the destination preset. A fixed weather URL disables the route changes.

**Cinematic tracking & lens** follows turns with damped heading and moves back up to 4.2 m as the kayak accelerates. It lifts the view and widens the field of view from 54 to 59 degrees. A water and pier clearance check shortens the camera arm. Reduced motion retains the forward view without bob or shutter trails.

The **Volumetric light shafts** option integrates six samples of height fog along each view ray. Shadow maps and an approximation of the moving cloud layer attenuate direct sunlight. The additional pass cost depends on visible surface area. The effect defaults off on software adapters and devices reporting 4 GiB of system memory or less.

The wider setting streams seven 64 m tile rings around the kayak, including a distant mountain range. **Graphics** reports the nominal terrain radius. Software rendering defaults to three rings and low-memory hardware to four. Use `range=compact` for the smaller radius or `range=wide` to force seven. Travel velocity drives worker prefetch for up to three terrain meshes. The 6 MiB tile budget excludes static assets, renderer allocations and temporary worker memory. The playable route remains within the lake.

Glass Tarn terrain uses a common 32-segment perimeter on every 64 m tile. Neighboring meshes share positions, normals and UVs even while streaming different detail levels. Interior grids use 32, 16, 12 or 10 cells per side. The two nearest tiers compare both diagonals of each interior cell against its sampled center and add a displaced vertex if both miss by more than 3% of the cell width. Deeply submerged cells skip this test. The fixed border adds work on distant tiles. The streamer reserves a worst-case mesh size before dispatching work. Other landforms retain skirted grids.

Spruce groves vary with moisture, slope and elevation. Neighboring trees share a world-space gust direction. Flutter and height-dependent flex are applied in both renderers and the shadow passes.

## Shoreline rendering

Above 22 m the terrain generator cuts channels along warped rock fractures. Both shaders vary snow accumulation with slope, shelter and projected pixel size. Near Cedar Pier a single instanced marsh mesh adds curved, tapering leaves and seed heads. The 30 clumps switch from 462 triangles each to 18 beyond 36 m and return to full detail inside 29 m. Both levels share placement and culling bounds.

Near the waterline, both renderers use a gravel layer that varies albedo, surface normals, roughness and ambient occlusion. Hollows darken and become more reflective in wet weather. Detail fades with slope, altitude and projected pixel size to limit distant shimmer. This is a procedural material, independent of the scanned rocks.

Cedar Pier uses three reusable material flags. Choose `timber` for axis-aligned vertical boards or horizontal decking, `standingSeam` for metal panels with half-metre seams along world Z, or `frostedPane` with an emissive colour for a lit translucent appearance. These are world-space finishes for static meshes. The pane is opaque and does not simulate transmission. Both backends use a split-sum approximation for environment reflectance and threshold bloom by luminance to preserve the hue of bright windows. Shadow maps, bloom filtering and sky fallbacks still differ.

One [tree stump scan](../assets/stump-LICENSE.md) adds 56,216 bytes at startup. Vertex colours replace the original texture. Deterministic clusters on low, dry ground share this mesh, enter within 54 m and leave beyond 64 m. The placement count in `stumpInstances` includes dormant clusters. A missing or invalid scan disables this layer.

Glass Tarn includes two packed meshes derived from [Poly Haven Rock 07](../assets/rock-LICENSE.md). Both load at startup (84,022 bytes combined). If a request fails, the route remains playable. The scene selects up to 24 visible shoreline groups and up to six high-detail groups. It adds or replaces at most four per view update. Detail enters at 30 m and stays until 36 m when there is capacity. This is instance-level streaming with shared meshes. Large scenes still need independently streamable geometry tiles.

The nearest six candidate groups request procedural mineral colour and roughness detail once resident. Requests cover the projected footprints of the rocks in both detail levels. If two groups map to the same cache slot, the nearer group wins. A repeating 512 m region addresses 8192 × 8192 virtual texels. The physical cache holds 64 pages of 32 × 32 texels with one-texel borders and builds up to four per update. Both renderers check page tags and fall back to vertex colour on a miss. This cache does not contain 8K photography. The lake uses filtered planar reflections with an edge fade. Spruce crowns vary in branch height and droop, and foliage transmits light when backlit.

### GPU detail and water interaction

For up to six near shoreline groups, WebGPU packs the two rock meshes into adjacent index ranges. The CPU chooses resident groups. During culling the GPU selects the detailed range for a group if any rock has an estimated diameter of at least 24 internal pixels. Orthographic shadows keep the detailed range. The indirect draw reads the selected range and visible count without a CPU round trip. WebGL2 continues to use distance thresholds.

WebGPU reuses retired instance buffers in power-of-two size classes. The idle pool holds up to 64 batches and 1 MiB, reduced to 256 KiB on software adapters and devices reporting at most 4 GiB of system memory. Active storage is additional. Browser memory hints are approximate and do not measure VRAM.

On both renderers, paddling produces a V-shaped wake. Velocity controls wave slopes and foam. Reversing reverses the wake, and stopping fades it out. The main wake follows the current heading. Alternating paddle ripples remain at their emission locations through turns and braking. Six wave packets expand at 1.8 m/s and fade over 2.4 seconds. Their influence fades between 18 m and 30 m from the camera. Both the mesh and reflection passes use the same wave slopes. These are analytic waves without fluid transport or shore collisions.

At launch, look toward the reed beds along Cedar Pier. The kayak pushes flexible foliage away as it passes within 7.5 m. This speed-dependent bend shares the wind displacement budget and also affects shadow geometry. The planted floats stay inside the existing pier exclusion area. WebGPU uses the same slopes for water shading and reflection sampling.

## Daylight and screen-space effects

The physical daylight model integrates single scattering through a spherical atmosphere. Molecular scattering, aerosols and ozone affect direct sunlight and sky colour. Twelve view elevations share a cached solar transmission profile. Both renderers interpolate the same 384-byte table. Water and polished materials sample directional sky radiance. Diffuse materials use a second-order spherical harmonic approximation to reduce glare.

The atmosphere assumes a sea-level observer, fixed aerosol density and constant solar elevation along each sight line. It omits multiple scattering. Fog and ambient intensity use separate scene calibration. Twilight blends into the existing artistic sky.

Compare [WebGL2](../survey.html?weather=clear&planar=1&ssr=1&contact=1&range=wide) and [WebGPU](../survey.html?backend=webgpu&weather=clear&planar=1&ssr=1&contact=1&range=wide) with the same weather and scene settings.

- The **Screen-space reflections** option traces up to 16 depth samples per water pixel and refines a crossing five times. Successful hits reconstruct colour from up to four texels. Contributions fade between 0.6% and 2.5% relative inverse-depth difference, keeping foreground colour out of background reflections. Wetness broadens the filter within this footprint. WebGPU excludes water and wet-surface markers from the taps. This adds depth and colour reads at hits without another render target. Hits fade at screen edges and near the distance limit. Misses retain the planar reflection or sky. Set `planar=0` to isolate the depth trace. Both renderers use the Fresnel equations for an air–water interface. WebGPU also traces wet horizontal surfaces.
- WebGPU reuses the current colour and depth buffers and enables the trace by default on non-software adapters. WebGL2 shares a copy of the opaque scene with glass transmission and defaults the trace off. Budget about 12 bytes per internal pixel for the HDR copy with depth, roughly 95 MiB at native 3840 × 2160. If allocation fails, play continues with fallback reflections and a requested benchmark stops.
- The **Contact shadows** option defaults off. It checks up to eight positions along 0.8 m toward the light, tests likely blockers against the opposite depth sample and fades out between 20 m and 36 m of view depth. This short-range approximation supplements shadow maps. It reuses the depth buffer. Both effects can miss thin or occluded objects and anything outside the camera view.

## Compare rendering features

- **Output** defaults to adaptive sizing. The scale drops by 0.10 when at least 20 of 30 samples exceed 110% of the frame budget. Recovery raises scale by 0.05 after two consecutive windows with at least 27 samples each below 72% of budget. Scaling applies after the display cap, so the first adjustment reduces pixels on high-DPI displays. Fixed 1080p, 1440p and 2160p modes lock the canvas to 16∶9. Start small on memory-constrained devices. Switching renderer reloads the scene, clears local scans and restores adaptive sizing.
- **Cinematic tracking & lens** also adds f/2.4 focus tracking, weather-dependent exposure compensation and a simulated 1/120 s shutter.
- **Fine shadow pages** on WebGPU refreshes two additional depth layers for nearby 16 m cells. They blend into the two existing cascades. This costs two extra shadow passes and is opt-in. **GPU depth culling** uses the WebGPU depth hierarchy for instanced draws. It defaults off on software adapters. WebGL2 retains its existing shadows and CPU visibility path.

- **Reconstruction** selects native rendering, temporal anti-aliasing or 1.5× temporal upscaling. At 1920 × 1080 output the upscaler shades 1280 × 720 and reconstructs at output resolution. The output can itself be scaled by adaptive resolution. Both renderers constrain history colour along the line from the local variance box centre to the previous sample to limit hue shifts at edges. History resets on camera cuts, changed settings and scan page replacement. WebGL2 needs floating-point render targets and linear filtering. If unavailable, the view stays native and a requested temporal benchmark stops.
- With temporal reconstruction enabled, water reflections share the existing HDR history buffer. Signed depth separates water from opaque surfaces. The filter rejects a depth mismatch above 1.5%, limits the previous contribution to 65% and reduces it with camera motion and colour changes. It reprojects the water surface, so reflected objects in fast motion may still shimmer. Wet-ground screen traces on WebGPU remain outside this filter.
- The **Volumetric clouds** option samples 12 points through a 120 m layer. For each occupied point, three samples estimate optical depth toward the sun. Direct light on the scene samples the same moving cloud density field at a projected altitude of 275 m. This single sample approximates cloud shadows. Software adapters start with the cheaper cloud layer and omit projected shadows.
- **Indirect lighting** uses 24 probes around Cedar Pier and 24 across the valley. The valley samples terrain patches and responds to sun and sky changes. Each patch estimates the surrounding horizon in 16 directions out to 252 m. Ridges attenuate low sun and block sky light. During setup the valley checks paths between patches and from each probe to each contributing patch at intervals up to 5 m. It raises buried receivers at least 1 m above terrain and water for these tests. Only visible links enter the four-bounce solve. The grid caches static sky visibility and still tests moving occluders at solve time. Narrow features between terrain samples may be missed. The cabin blocks light paths between the windows, timber and water. Slowly changing sun and sky inputs are quantized so the solver can reuse its previous result. Arbitrary imported geometry is excluded from the solve. WebGL2 also uses its reflective shadow pass when available.

For repeat comparisons start with [WebGL2](../survey.html?resolve=up&clouds=1&gi=1&weather=clear&planar=1&ssr=0&contact=0) and [WebGPU](../survey.html?backend=webgpu&resolve=up&clouds=1&gi=1&weather=clear&planar=1&ssr=0&contact=0). Toggle one setting at a time. URL options include `resolve=native|taa|up`, `clouds=0|1`, `gi=0|1`, `planar=0|1`, `ssr=0|1`, `contact=0|1`, `shafts=0|1`, `lens=0|1`, `range=compact|wide`, `pages=0|1`, `cull=0|1` and `weather=clear|mist|rain|overcast`.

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

### Pack a scan and place it in the world

For a static self-contained GLB with embedded textures or vertex colours, use Node 24.2 or newer. The last argument is the tile width in metres. Choose a new output directory.

```sh
node tools/pack-scan.js cliff.glb cliff-tiles 16
```

The offline tool groups triangles by their world-space XZ centroid and splits large groups to keep indices within 16 bits. It computes enclosing spheres from all vertices, preserves node transforms and normals and writes gzipped GLBs plus `scan.json`. Open boundaries stay fixed during simplification. A separate detail level is generated when triangle count falls by more than 15%. The default refinement threshold is 96 projected pixels. The tool holds the source and output in memory. Split very large surveys upstream.

The packer accepts opaque core metallic-roughness materials. Each level keeps the surviving vertices’ `TEXCOORD_0` coordinates and embeds original PNG/JPEG bytes for base colour, metallic-roughness, normal, occlusion and emissive maps. Shared channels reference one copy of the image per GLB. Tiling a single large atlas duplicates its bytes across files. Split large scans by atlas first or increase tile width. The packer limits each image to 16 MiB, each tile to 32 MiB compressed and 64 MiB expanded, and the compressed set to 256 MiB. GPU residency depends on decoded dimensions and device budgets. Bake unsupported material extensions and UV transforms before packing.

The loader accepts floating-point and normalized unsigned 8- or 16-bit `COLOR_0` attributes. It uses RGB from VEC3 or VEC4. Opacity remains material-wide.

1. In **Graphics**, select the manifest and all of its compressed tiles together.
2. Expand **Place scan in world**. **Centre in view** moves the bounds centre to the camera target using the current yaw and scale. This point may be above the terrain. Adjust Y to seat the scan.
3. **Apply** sets absolute X, Y and Z offsets in metres, rotation about local Y in degrees and positive uniform scale. Transform order is scale, rotation, translation. Bounds follow the geometry, while loading ranges stay in world metres. **Reset** restores the imported layout.
4. **Save layout** downloads a new manifest with the entered values. To reload, choose `layout.json` and the original tile files together. Omit the old manifest. Geometry stays local.

An optional top-level field such as `"placement": {"translation": [-19, 0, 59], "yaw": 62, "scale": 3.1}` applies to all tiles. Scale accepts 0.001 to 1000, yaw accepts ±3600 degrees and offsets accept ±1,000,000 m. The editor replaces a scan layer, without altering navigation or adding collision shapes.

## Record a device benchmark

1. Choose a renderer and settings. Keep browser zoom, viewport, display refresh, device power mode and scan set consistent between runs. For a baseline unload scans. Record the device model, OS and thermal conditions alongside each report.
2. Select **Launch** for 120 frames or **Full route** for 3,600. The benchmark freezes adaptive scaling, warms up for 12 frames, then advances the guided simulation by 1/60 second per frame. After docking the camera holds until the sample ends. Changing visibility or window size cancels the run.
3. Choose **Save JSON**. Compare the internal and output dimensions before comparing timing. The report includes browser, adapter, settings, refresh intervals, frame-time percentiles, stalls, draw counts and peak tile and scan geometry bytes. Sampling includes streaming work. Scans may be at different stages of loading across runs.
4. Frame pacing includes display scheduling and CPU work. GPU timer samples are asynchronous, can skip busy frames and are reported separately. A browser-reported hardware name is a heuristic. Software and unidentified adapters always return `gpuTiming: null`. A hardware run can also lack timestamps when the browser restricts timer queries. Never infer GPU execution time from FPS.

On recognized hardware, select **Baseline** to repeat the full route three times. Each pass restarts the camera, weather and temporal history and runs its own warmup. Streaming caches carry over between runs. Use a fixed output, close other workloads and keep the tab visible. The report retains all three passes and checks the worst of the three p95 frame times against the pacing targets. Each pass must cover all five destinations and the docked interval, with positive GPU timer data on at least 5% of frames overall and in each leg. Sample counts must agree across the report. The 5% floor is a reporting rule and does not eliminate sampling bias. A missing leg, insufficient coverage or unidentified adapter suppresses the pacing target. See `issues` for the reason per run. Runs with different settings are rejected. The targets describe frame pacing, not GPU execution time.

**Endurance** repeats the guided route on recognized hardware for at least five passes and 300 seconds of measured frame intervals. It stops at 15 passes and withholds a pacing target if that cap is reached too early. Warmup and time between passes are excluded. The report compares the mean p95 of the final two routes with the first two for both frame pacing and sampled GPU time. Positive drift means slower timing. Cache state, display scheduling and thermal conditions can all influence drift. Each destination also reports its worst per-pass p95 frame time. A valid result describes one workload on one device. Keep the device model, OS, driver, browser, refresh rate and power mode with each report.

Reports marked `glass-tarn-v10` separate frame pacing, synchronous submission time and GPU execution time for the entire route and for each leg. `submissionTiming` measures elapsed time inside the draw callback, including simulation, streaming, rendering commands and synchronous driver stalls. It excludes asynchronous presentation waits. GPU timer samples are assigned to the leg that submitted the frame. Missing samples are omitted and a leg without valid hardware timings has `gpuTiming: null`. Compare `gpuCoverage` (fraction of measured frames with a timer result) and `timerScope` before interpreting percentiles. WebGPU timestamps span the first shadow pass through the presentation pass. They exclude display scheduling and earlier work. WebGL2 uses an elapsed-time query around rendering.

Baseline runs must match the `screenReflections` and `contactShadows` settings. These reports include the terrain radius in tiles, peak prefetched tiles, the light shaft setting, peak active shoreline groups and material pages. WebGPU reports batch allocations, reuses and peak idle buffer bytes after warmup in `instancePool`. The field is null on WebGL2. Each entry in `legs` includes frame pacing, page uploads and group additions or replacements for one destination. Frames after the last station are grouped under Docked. Counts exclude warmup. Browser-reported logical cores and approximate memory appear when available. Scan geometry bytes count local tiles separately from the bundled rocks. Compare like-for-like runs at the same resolution and scene revision. For 60 Hz, check whether p95 frame time stays below 16.7 ms, and for 30 Hz use 33.3 ms. These are targets, not measured results.

### Reproducible terrain check

Run `node src/terrain-relief.test.js` for tile (−1, −3). The test compares two triangulations of the same procedural height field against independent samples midway between each interior cell corner and center. It excludes the transition strip.

| Grid | Samples | Fixed diagonal RMS error | Adaptive RMS error | Adaptive triangles |
| --- | ---: | ---: | ---: | ---: |
| 32 × 32 | 3,600 | 0.236 m | 0.171 m | 3,336 |
| 16 × 16 | 784 | 0.561 m | 0.316 m | 890 |

The root mean square (RMS) error measures mesh interpolation on one mountain tile. It cannot predict frame time or accuracy elsewhere. On the same Linux x86-64 cloud VM (Xeon Platinum 8573C, Node 24.22.3), the four-position wide traversal in `node src/survey.test.js` reached 199 resident tiles and a peak of 2,978,452 bytes of terrain and prop arrays under the 6 MiB limit. This excludes temporary buffers and renderer memory.

### Reproducible streaming check

The 3,600-step guided simulation starts from an empty shoreline cache without a renderer. On a Linux x86-64 cloud VM (Xeon Platinum 8573C, 5 logical CPUs, Node 24.22.3), the route generated 848 pages compared with 2,085 at `b6a0cb5`. Both versions added or replaced 213 groups. These counts include the initial cache fill and measure CPU-side requests only. They do not establish GPU speed or frame rate. Run `node --test src/shore-detail.test.js` to check the route budget.

### Automated checks

Use the [optional Playwright setup](../README.md#verify-the-survey). Append `--webgpu` to change backend.

- `node tools/smoke-screen-space.cjs` runs the production reflection and contact shaders against synthetic depth data on both SwiftShader backends. It checks refined hit coordinates, depth discontinuities, clear and blocked receivers, and reflection masks. It needs no server.
- `node tools/smoke-props.cjs` runs the WebGPU compute shader on SwiftShader and checks indirect index ranges and live instance counts after reuse.
- `node tools/smoke-survey.cjs --advanced` checks the visible output, reflection and contact settings, reconstruction dimensions, probe count, gzip base tile, projected detail, unload and cancellation. Add `--wide` to check the expanded radius. The synthetic GLB verifies the loading path only.
- `node tools/smoke-survey.cjs --benchmark` runs a software launch and validates the downloaded JSON.
- `node tools/smoke-survey.cjs --device` uses Chromium without forced SwiftShader flags. It requires a recognized hardware adapter, a fixed output (default 1920 × 1080), a full 3,600-frame route and positive GPU timestamp samples. Add `--advanced` for clouds, contact shadows, screen-space reflections and temporal upscaling. The device check prints the JSON report. A failed hardware or timer check cannot qualify a device.
- `node tools/smoke-survey.cjs --baseline` requires three full hardware runs at the selected output. It validates per-leg frame totals and streaming limits and prints the combined JSON. Add `--webgpu` to test WebGPU.
- `node tools/smoke-survey.cjs --endurance --advanced --webgpu --wide` requires the five-minute hardware check to qualify. Each hardware command accepts `WILDER_REPORT` to save JSON.

For hardware checks, set `WILDER_HEIGHT` to 1080, 1440 or 2160. Set `WILDER_REPORT` to a new file path to retain JSON, including a report that fails timing validation. Existing files are protected. With the local server running, this example requests 3840 × 2160 output and 2560 × 1440 internal shading.

```sh
WILDER_HEIGHT=2160 WILDER_REPORT=survey-4k-up.json node tools/smoke-survey.cjs --baseline --advanced --webgpu --wide
```

Inspect `internal` and `output` before describing a result as native 4K. SwiftShader runs exercise correctness only.


## Stream a packed scan in the player

Use the current [scan packer](#pack-a-scan-and-place-it-in-the-world) to write a new `scans/` directory beside `player.html` or an extracted player’s `index.html`. The export ZIP does not embed this directory. Add placement to `scans/scan.json` if the survey’s coordinates differ from the scene. Open `player.html?scan=1` in the checkout or `index.html?backend=webgpu&scan=1` in an extracted build. Leave off the flag to skip all scan requests.

Serve each `.glb.gz` as binary bytes without HTTP `Content-Encoding: gzip`. Each base and detail record requires a `bytes` field equal to its actual stored file length. The player accepts flat GLB and GLB.gz names made of letters, digits, underscores and hyphens. Requests stay on the same origin and reject redirects. The index is limited to 1 MiB and 4,096 tiles. A tile may have six detail levels. The reader enforces declared lengths during transfer and a 60-second timeout.

A spatial index prunes distant groups before range and CPU projection tests. The scheduler can overlap two transfers within the 32 MiB download budget. Moving away cancels stale requests. Decode and upload remain serial so replacements can keep the previous page visible until the new one succeeds. A failed level stays excluded for that session. Reload to retry. The separate resident source, mesh, texture and expansion budgets do not bound total process or GPU memory. See the [device benchmark](EDITOR.md#benchmark-an-exported-build-on-hardware) for telemetry.
