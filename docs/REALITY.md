# Wilder Reality Lab

## Cedar Court v17

Serve the repository over HTTP and open [reality.html](../reality.html). One scene unit is one metre. The site spans −50 to +50 on X and Z, with Y up. It is an original synthetic scene for testing scale, materials, motion and browser performance. It has no surveyed counterpart.

The street is 8 m wide with two 2 m sidewalks. The pavilion has an 18 × 12 m roof. The pool measures 10 × 8 m between coping centres. The parked car is a static model. The pedestrian uses two 45 cm segments per leg, a one-second stride and a walking speed of 1.28 m/s. The pedestrian wraps at the ends of the path. The foliage is instanced and seeded. Static geometry is grouped by finish. Water uses an assumed depth and optionally reflects the opaque scene. The Gallery view exposes WebGL2 refraction and the [WebGPU comparison](../reality.html?backend=webgpu) uses blended glass. The pedestrian is a jointed mannequin with a skinned jacket.

Cedar Court v17 uses [two-link inverse kinematics](../src/locomotion.js) for elbows and knees. The solver clamps targets to the reachable annulus in the forward plane. During each 24-second circuit phase the resident accelerates for half a second, walks at full speed for 20.5 seconds, then decelerates for half a second. At rest, both feet stay on the sidewalk and the upper body breathes. Stride phase follows distance so slowing down preserves planted contacts. The rig assumes level ground. It has no terrain foot probes or motion-capture data. Compare v17 measurements only with v17 because the draw count and reflection filter changed.

Use **Play** to advance weather, traffic and the resident. **Save world** stores a snapshot in this browser for this origin. **Restore world** restores simulation and weather while keeping the current camera and render settings. **Reset time** restarts the simulation. Change **District** to compare scene load with and without the modular buildings. The displayed budget estimates district resources only.

Compare **FXAA** (WebGL2) or **Native** (WebGPU) with **Temporal AA** and **Temporal 1.5×** in **Walking camera** during playback. Read the actual internal and output dimensions in the status line. See the [20-priority review](ROADMAP.md) for current limitations.

### Indoor reflections and independent motion

| Table reflection off | Table reflection on |
| --- | --- |
| ![Travertine with diffuse lighting](images/cedar-v11-matte.jpg) | ![Polished table reflecting the dark books and vase](images/cedar-v11-polished.jpg) |

In **Table detail**, reset time and toggle **Table reflection**. Look below the books and vase. These 620 × 349 WebGPU captures used Linux Chromium 156 with SwiftShader. Enabling the reflection added 29 mirror draws. This measures submitted work only.

**Lounge** and **Table detail** give the table priority over the pool when the control is enabled. Each backend captures at most one horizontal plane per frame. Four samples soften the reflected image and a Fresnel term increases its contribution at grazing angles. The capture excludes translucent layers.

Select **Traffic** and reset time. Toggle **Object blur** with the camera held still. The car moves along negative Z at 4 m/s at the start of the simulation. Opaque entities can set a one-based `motionGroup` indexing up to eight world-space velocity vectors in `camera.velocities` (metres per second). The shader reads a group marker from HDR alpha, then combines translation with the camera shutter transform. WebGL2 requires a floating-point scene buffer for group markers. Rotation, skin deformation and motion outside the current silhouette remain unresolved.

Use **Temporal 1.5×** on either backend and play the sequence. Subpixel history coordinates preserve output sample offsets within each input pixel. Both backends check the four surrounding history samples against the expected previous depth before blending. Samples outside the viewport or more than 1.5% away in depth contribute nothing. The remaining weights determine confidence, so a half-covered edge gets at most half the usual history weight. Neighborhood variance limits history in YCoCg. Large changes in chroma or brightness outside those bounds reduce history further. Upscaling applies bounded luma sharpening. Compare edges against native output while moving. WebGPU reprojects static pixels using camera matrices and linear depth. For skinned meshes, rigid objects marked `animated` and opaque motion groups, a depth-tested pass reconstructs the previous clip position per vertex. Select **Crossing**, enable temporal AA and press **Play**. The motion draw counter reports submissions after the first pose. Wind and glass still reject history. [Water](SURVEY.md#compare-rendering-features) reprojects separately, with signed depth and a 65% limit on history weight. The motion target adds eight bytes per internal pixel when animated draws are present, about 28 MiB for a 2560 × 1440 input. It persists until temporal processing is disabled or resized. Large unmarked object movement can leave trails. Two full-size RGBA16F history buffers cost about 127 MiB at 3840 × 2160. Switching to Native releases them.

The [WebGL2 material study](../3d-demo.html) also supports per-vertex temporal reprojection for skinned meshes. Load a self-contained animated glTF, enable Temporal AA and switch between rest pose and an animation clip. Two position buffers swap on pose changes. Clip changes clear history.

The v17 report records both controls and the actual internal resolution. Compare runs with identical settings and scene versions.

### Exposure and reflections

**Exposure** adjusts the sky estimate by −2 to +2 stops. +1 EV doubles scene-linear light before tone mapping. Both renderers apply the same default white material multiplier, ACES approximation, vignette, saturation and sRGB transfer function. Bloom, ambient light and shadowing still differ. The renderers accept a manual EV100 through the atmosphere settings. With calibrated scene luminance, use `atmosphere.ev100 = ev100(4, 1/64, 100)` from `src/camera-response.js` for f/4, 1/64 s and ISO 100. Delete the property to restore sky adaptation. The synthetic lighting uses relative units. Browser output remains SDR.

With **Indirect light** on, a 24-sample pavilion grid and three eight-sample cells collect four diffuse bounces. The lounge, rear room and east gallery use separate interpolation corners to limit light leaking through the walnut partitions. Compare **East gallery** at Afternoon and Sunset, then switch **Indirect light** off. The solver updates with sun direction, sky light, pendant state and vehicle shadow proxies. Patch visibility between rooms is precomputed. Six directional samples at the room center reuse patch visibility. Reflected rays intersect the room box, then sample those lobes with roughness filtering. This approximates broad reflected light and cannot show sharp images of individual furnishings. The combined uniform block occupies 960 bytes. WebGL2 glass and WebGPU water refine candidate screen-space hits with four binary steps. Off-screen rays still require fallback lighting.

### Cinematic controls

| Deep focus | f/1.4 at the camera target |
| --- | --- |
| ![Books, vase and sofa in deep focus](images/cedar-v10-deep.jpg) | ![Sharp vase with softer books and sofa](images/cedar-v10-focus.jpg) |

Matched 41 mm Table detail frames from WebGPU in Linux Chromium with SwiftShader at 620 × 349. These JPEGs show the focus change. Use PNG captures for numerical comparisons.

- In **Table detail**, choose **f/1.4** and change **Focus** between **2 m** and **6 m**. **Camera target** uses the distance to the current aim point. The thin-lens calculation uses a 36 mm gate and keeps exposure independent of aperture for comparisons.
- In **District drive** or **Walking camera**, enable **Camera blur** and press **Play**. The lab samples the same camera path 1/120 second earlier, approximating a 180° shutter at 60 fps. The renderer accepts a `shutterPose` with a position and target.
- In **Street**, try **Mist** and **Volumetric fog** together. Six segments use quadratic spacing to put more samples near the camera. Each segment integrates exponential height density between endpoints and jitters the shadow lookup within the segment to soften banding. The far shadow cascade tests visibility. The approximation can show banding and does not march through empty sky or the reflected view.
- The lens pass takes up to 12 extra taps, caps blur radius at 14 pixels and camera travel at 24 pixels, and rejects nearer foreground samples. WebGL2 applies FXAA to unblurred pixels when temporal AA is off. The single depth layer can leave hard foreground silhouettes. Camera blur and depth of field default to off.

### Inspect interior lighting

![Earlier v8 Cedar Court lounge, WebGL2 at 846 × 476 in Chromium with SwiftShader](images/cedar-lounge.jpg)

Choose **Lounge** (20 mm) or **Table detail** (41 mm) in [WebGL2](../reality.html) or [WebGPU](../reality.html?backend=webgpu). Pause playback, reset time and turn off **Indirect light**. Toggle **Pendant lights** and inspect the table, vase, sofa and shadows underneath. Leave the pendants on and restore **Indirect light** to see the extra diffuse bounce. The WebGL2 setting also controls the solar flux map.

The three downward-facing disks share their positions, radii and linear radiance with the fixture meshes and probe solver. The shader approximates the solid angle and broadens the GGX highlight with the disk's apparent size. The probes skip direct disk emission to avoid counting it twice. A room holds up to six lights and eight box proxies in 480 bytes. Projected rectangles approximate soft shadows and the boxes darken nearby surfaces. Thin objects, silhouettes and surfaces crossing the room boundary can show errors. The room excludes wetness and snow from surface shading. It does not simulate precipitation collision.

The furnishings use nine static batches and 8,648 triangles. Rounded edges and turned profiles supply geometry for close shots. Fabric and travertine use world-space procedural color and roughness with pixel-size filtering. Use these finishes on stationary geometry to avoid sliding patterns.

### Inspect virtual detail and lighting

1. Select **District drive**, enable **District**, reset time and switch **Virtual detail** off and on. Look at the window sills, jambs, lintels and brickwork. The base lot stays drawable. Use playback to cross lot boundaries.
2. The CPU projects a 25 cm error using vertical FOV, output height and bay distance. A sill becomes eligible at 1.25 pixels and a full frame above four pixels. Each cluster has up to 48 triangles. WebGL2 builds one indexed batch per refined lot. WebGPU shares up to four local meshes by facing direction and detail level. Compute shaders compact the instance list for each view before indirect drawing. The CPU still selects resident clusters within a conservative 144 KiB budget. The WebGPU payload estimate includes vertex and index streams, both instance buffers, radius uniforms and indirect draw arguments. CPU copies and transient replacements cost extra.
3. Visible lots request 64, 128 and 256 pixel material detail levels by projected density. A 272 × 279 RGBA8 atlas holds the page table and 64 physical 32 × 32 tiles with one-texel gutters. Playback admits up to eight new tiles per draw. Paused views can populate all slots. The shaders use derivatives to choose a level, walk to coarser pages on misses and finally retain the base facade. The atlas adds procedural color variation and roughness. WebGL2 generates the texels on the CPU. WebGPU sends 16 bytes per dirty tile plus the page table and generates the texels in a compute pass before drawing. Use total frame pacing to include this work because the shadow-to-presentation timestamp interval starts later. Its 303,552 bytes are separate from the lot budget.
4. Choose **Gallery**, switch between Afternoon and Sunset and toggle **Indirect light**. A 4 × 2 × 3 grid collects light from floor, ceiling, wall and fixture patches. The solver caches static patch visibility, tests direct sun against building boxes and a metre-quantized vehicle box, and interpolates irradiance across the room. WebGL2 omits the first solar bounce from the grid when its flux map is active. Occlusion uses proxies, and interpolation may leak light across partitions.

### Stream custom facade detail

Run `node tools/pack-facade.js wall.rgba 0 wall-pages` to create 84 individually gzipped pages for facade 0 in a new directory. Use a headerless 256 × 256 RGBA8 image in linear space. Red scales the existing albedo by twice the normalized channel value and green sets roughness. The other channels are reserved. Use IDs 0 through 19. The packer averages each lower mip and wraps the one-pixel gutters around the image.

In **District drive**, enable **Virtual detail** and select the files together under **Facade pages**. File names follow `id-level-x-y.rgba.gz`. Each file can occupy at most 8 KiB and must expand to exactly 4,624 bytes. The loader decodes at most two pages concurrently and checks slot ownership before uploading. While waiting or after a failed page, the procedural surface remains visible. Both backends use the existing 64-slot RGBA8 atlas. Compression saves file bytes only. Unload custom pages and scans before recording a comparable benchmark.

WebGL2 and WebGPU each default to a 256 MiB material texture budget. Each model reserves the full RGBA mip chain or declared native KTX2 block payload before allocation. Pending replacements count alongside resident materials. The estimate excludes shadows, render targets, the page atlas, geometry and driver overhead. Lower the limit with the texture manager constructor when targeting smaller devices.

### Load a tiled scan

The WebGPU KTX2 uploader accepts an optional async `onLevel(view, level, texture)` callback. It receives a view restricted to the mip levels already uploaded, starting with the coarsest. The callback is awaited before the next level is fetched, so a consumer can publish each view in order. The uploader owns the texture until it resolves and destroys it on failure, including callback failure. Consumers must stop using published views if the promise rejects. WebGPU glTF material preparation returns after the coarsest levels are ready and updates material bindings as finer levels arrive. Local scan views redraw when a level changes. If a later level fails, the material returns to its fallback texture. Full texture storage is allocated up front, so progressive loading reduces initial transfer and wait time but does not reduce the GPU allocation.

Under **Local scan**, select a JSON manifest and all its self-contained GLB tiles together. Use either `.glb` or `.glb.gz` filenames in the manifest, including detail levels. Gzip requires browser support for DecompressionStream. Each compressed page may expand to at most 64 MiB. The default 96 MiB mesh budget counts unique backing buffers for committed vertex and index data within each page. Budget checks happen after decode and before upload. An oversized detail can fall back to its coarse mesh. Moving away from other resident pages can free space for another attempt. Bake every tile into the same Y-up metre coordinate system as the scene. The center and range control residency. An optional bounding sphere controls projected detail. For example, these two tiles load near the lounge and street cameras respectively.

```json
{"tiles":[
  {"file":"table.glb","center":[0,1,-4],"range":6,"radius":0.25,"details":[{"file":"table-near.glb","range":3,"minPixels":48}]},
  {"file":"curb.glb","center":[-12,2,13],"range":12}
]}
```

Each optional `details` list accepts up to six replacement GLBs in decreasing range order. Give each level a unique filename and identical world placement. Coarse coverage takes priority, then nearer tiles get the remaining budget. A loaded detail level stays eligible for another 10% of its range to limit camera jitter. The previous mesh remains visible during preparation. Failed levels are skipped until reimport.

To request screen-size selection, set `radius` in metres to enclose all versions of a tile around `center`. Give each detail a positive `minPixels` in strictly increasing order. Omit both fields for the original distance-only policy. A projected tile loads its base first. Its replacements must pass both the distance limit and the screen-size test. The base remains available outside the main view while the tile is in range and fits the budget.

The selector checks the sphere against the camera sides and rejects spheres entirely behind the eye. It estimates diameter in output pixels using vertical field of view and depth to the nearest point. The current level can stay until the estimate drops below its threshold divided by 1.1. This reduces changes near a boundary. A narrow lens or taller output can request finer geometry from the same position.

WebGPU uploads a 48-byte record per tile once, then sends an 80-byte camera block per changed view. One asynchronous readback returns four bytes per tile. WebGL2 uses the CPU equivalent. If a readback fails or the camera moves before completion, the CPU evaluates the latest view. The scan status shows the selection path and number of refined tiles. The CPU still enforces residency budgets, schedules file decoding and swaps prepared pages. This path does not generate mesh hierarchies or issue indirect draws for imported tiles.

Run `node tools/smoke-reality.cjs --scan` with and without `--webgpu` using the browser setup below. The fixture switches from Table detail to Lounge to Street, checking upgrade, downgrade and eviction. Run `node tools/smoke-gpu.cjs` to check GPU and CPU selection across two views and 67 tiles.

For a static tile without authored detail levels, try `{"file":"floor.glb","center":[0,0,0],"range":40,"autoLod":16}`. The grid resolution accepts 2 through 128. The loader builds one reduced index buffer by clustering connected vertices with similar normals, preserving open boundaries. Vertex positions move smoothly between 70% and 90% of the range. The renderer switches index buffers at the end of the morph. It keeps the original vertex count. Generated buffers count against the scan geometry budget. Animated models and primitives above 65,536 vertices or triangles skip generation. Inspect texture stretching and thin features on individual assets. Authored GLB replacements still switch directly.

The loader selects nearest tiles within a 32 MiB encoded-file budget and decodes one at a time using the existing model importer. CPU arrays, texture expansion, pending loads and GPU allocations can exceed that figure. Limits are 4,096 unique tiles and a 1 MiB manifest. This path consumes pre-tiled scans. It does not reconstruct scans from photos or generate LODs. **Unload scan** releases the pages and re-enables standard measurements. Device loss also unloads local files.

### Reproduce a comparison

1. Choose a view and light, then reset time. Save the canvas PNG. Each view uses a 36 mm wide sensor cropped to 16:9. The focal length is in millimetres. Camera position, target and vertical FOV are included in the performance JSON. Angles are in degrees.
2. Match the camera and lighting in an offline renderer or register a photograph to the same frame. Use opaque sRGB images. Correct lens distortion and crop to 16:9 before import. The lab does no automatic registration. The three light settings use an approximate sun model.
3. Select the local image and move Reveal to inspect edges, contact shadows, reflections and silhouettes. The image stays in the browser. Changing view or light, playing or benchmarking clears the reference.
4. Record the displayed root mean square error of linear relative luminance, sampled at 512 × 288. The metric decodes sRGB and weights RGB by 0.2126, 0.7152 and 0.0722. Zero indicates equal sampled luminance. Different hues can still score zero. Framing and exposure differences can dominate the result. Use matched inputs and inspect visually.

### Collect device evidence

Choose **Output** independently of display size. For each row, compare the same shot with temporal upscaling off and on. **Native 4K** overrides both controls and disables temporal processing.

| Output | Temporal 1.5× input |
| --- | --- |
| 1920 × 1080 | 1280 × 720 |
| 2560 × 1440 | 1707 × 960 |
| 3840 × 2160 | 2560 × 1440 |

A v17 comparison rejects mismatches between requested and actual internal dimensions. Record physical adapter evidence separately. SwiftShader results only check functionality.

Choose **Run length** and select **Measure**. A 120-frame run checks integration. The 3,600 and 18,000 frame options simulate one and five minutes respectively. Elapsed wall time depends on the device. The optional device and power mode label goes into the downloaded JSON. Avoid personal identifiers. Keep the tab visible and window size stable. The lab advances simulation by 1/60 s per frame, warms up for 12 frames, then measures the selected number of animation-frame intervals at fixed scale. Each run starts at the same scene time. The JSON includes raw intervals, median and p95 milliseconds, average FPS, browser, renderer string, software heuristic, render dimensions, camera, atmosphere and render stats. These intervals include browser scheduling and refresh limits. The renderer's last GPU timer sample is separate. WebGPU limits queued work to two submissions. Summaries include p99, worst interval, counts above 33⅓ and 50 ms, and p95 change from the first to the last 120 samples. Both windows are identical on the shortest run.

Use **District drive** with **District** enabled to traverse the west sidewalk. The loader reevaluates detail at four-metre stations. Playback keeps drawing while one replacement is staged. Measurement waits for each sampled station so uploads contribute to frame pacing. Reports include peak estimated resident bytes, the maximum number of fallback facades at a station and page swaps. These figures exclude staging, driver allocations and other scene resources.

**Cancel measurement**, visibility changes, resizing and graphics loss abort the run. The page restores the previous simulation time. After graphics recovery it rebuilds the renderer, district and asphalt bindings and leaves playback paused. A failed recovery can require a reload. Save the world before long tests.

Record device model, OS, power mode, refresh rate, browser version, build commit and thermal conditions alongside the JSON. Verify the active adapter independently. Compare at least three runs under equivalent conditions and retain the raw files. Compare like resolutions, light, view and shadow settings. Report 4K only for a measured 3840 × 2160 drawing buffer. The default fits the viewport and caps device pixel ratio at two. Select **Native 4K** to request a 3840 × 2160 buffer regardless of display size. This disables temporal upscaling. Check the on-screen dimensions and the exported report. High-resolution targets can exceed a mobile memory budget. Short samples do not establish sustained throughput. Use longer device tests to check heat, memory and recovery. SwiftShader only checks browser integration.

### WebGPU visibility and residency

Open [District drive in the WebGPU lab](../reality.html?backend=webgpu), choose **District drive**, enable district detail and press **Play**. Start with both options off. Repeat the same camera path with each option separately, then together. The v17 report records both flags. The comparison tool requires matching settings for regression checks.

- **Depth culling** draws opaque non-instanced geometry first. A compute pass reduces its current depth into 4 × 4 and 16 × 16 maxima. The main camera can skip indirect instances behind every covered block. Near-plane intersections and objects spanning more than 48 pixels on either axis after padding bypass this test. At native 4K the hierarchy needs 2,203,200 bytes. Splitting the render pass adds work even when nothing is hidden.
- **Texture feedback** samples one pixel in each 4 × 4 grid to request the finest eligible page, including missing pages. A 212-byte bitset covers 20 facades with 84 pages each. One asynchronous readback runs every fourth available frame. The HUD counts distinct requests, which can include overdraw and miss thin details. Projected demand still controls eligibility and fills the 64-slot cache while readback is pending.

Run `node tools/smoke-reality.cjs --webgpu --visibility` with the browser setup below to check both switches and asynchronous requests. Run `node tools/smoke-gpu.cjs` to check indirect instance counts with and without a depth occluder.

The pavilion derives up to two secondary probe cells from axis-aligned wall proxies and a reserved primary room. Imported interiors still need bounds and wall data. Both renderers approximate skin with per-channel diffuse wrap and foliage with shadowed backlighting. These effects need calibrated reference images.

## Engineering direction

Build around six goals. Measure visual fidelity, adapt to hardware budgets, persist world state, drive interactions through physics, expose structured creation APIs and require reproducible production evidence. Keep renderer, simulation, asset and audio interfaces replaceable. The stages below are proposed work. Each stage includes a check that can fail.

| Stage | Engineering scope | Evidence to collect |
| --- | --- | --- |
| 1. Production foundation | WebGPU and WebGL2 parity, loss and recovery, worker streaming, memory eviction, KTX2/Basis delivery, shader caching, GPU culling and indirect draws | Run browser CI on a fixed scene, force context loss and record peak resources and frame tails on physical desktop and mobile devices. |
| 2. Light and materials | Compare probe-based indirect lighting and screen-space techniques. Add contact shadows, reflections with off-screen fallbacks, transmission and thickness, clearcoat, sheen and anisotropy. Evaluate temporal reconstruction and meshlets against measured costs. | Compare matched path-traced frames for glass, paint, fabric, stone and wet asphalt. Check ghosting, disocclusion, exposure adaptation and motion in sequences. |
| 3. Environment | Replace synthetic geometry with licensed, dimensioned assets, survey control points and elevation data. Couple vegetation, erosion, drainage, currents and accumulation to seasons and weather. | Match several camera stations, measure landmark reprojection error, inspect shoreline depth, wind response and transitions between detail levels. |
| 4. Digital humans | Import skinned glTF characters, facial blend shapes, hair cards and layered eyes and skin. Add motion matching, foot and hand constraints, gaze, lip sync and cloth. | Measure proportions, contact slip, joint limits and timing against consented reference motion. Check close and distant views. |
| 5. Physical simulation | Evaluate WASM solvers for rigid bodies, continuous collision detection, vehicle suspension and friction. Budget cloth, fluid, fracture and soft-body effects separately. Drive HRTF audio, occlusion, reverb and impact sounds from geometry and materials. | Compare drop, braking, suspension, buoyancy, attenuation and impulse-response measurements with controlled tests. |
| 6. Living world | Persistent identities, schedules, navigation, traffic signals, ecosystems and economic state. Use simpler updates at distance and optional inference for selected interactions. | Replay seeded events across unload, save and restoration. Verify agent continuity and bound CPU cost per distance band. |
| 7. AI-native creation | Versioned scene descriptions, validated asset imports, camera and capture APIs, deterministic rebuilds and visual regression review | Rebuild a scene from a description and compare transforms, resource usage and images. |
| 8. Qualification | Cross-browser matrix, sustained performance, photographic, cinematic and human-vision profiles with exposure, shutter, aperture and white balance | Archive matched images, perceptual comparisons, motion clips, device logs and failures by build. |

Start with material, lighting, nature, urban, character and performance checks at this site. Add dedicated weather, vehicle, physics and living-world fixtures as their simulations arrive. Before expanding to 1 km², agree on device-specific budgets and image and physical tolerances, collect registered photographs and surveyed dimensions, and demonstrate repeatable results within those limits. Preserve the same camera stations after expansion to detect regressions.

### Check a frame-time regression

Run `node tools/compare-reality.js baseline.json candidate.json 10` on two exported reports from the same device. Reports retain their original scene version. Version 10 checks camera aperture, focus, shutter and volumetric fog. Version 9 includes EV compensation, native 4K selection and the new probe count. Version 8 checks that both runs used the same pendant light setting. The v7 comparison also checks detail settings, probe count, cluster and tile peaks, payload estimates and uploads. The v6 comparison adds sample count, device label, pixel ratio and streaming results to the v5 checks for weather, district settings and bytes, resolve mode and effective renderer settings. The tool recalculates p95 from the raw intervals. Exit code 1 flags a p95 increase above the supplied percentage (default 10). Exit code 2 indicates invalid input or mismatched recorded context. The threshold is a starting point for investigation. Confirm any regression across repeated runs. Browser identification strings may mask hardware differences.

For three or more sustained runs, use `node tools/compare-reality.js --series run1.json run2.json run3.json`. The tool prints each run and the median and worst p95 frame times. It requires matching contexts, device labels and at least 3,600 samples per run. It rejects duplicate interval sets and software or unidentified adapters. A browser string alone cannot establish which GPU rendered the scene.

## Pool rendering study

| Sky only | Planar reflections |
| --- | --- |
| ![Pool reflecting only the sky](images/cedar-sky.jpg) | ![The pavilion and trees reflected in the pool](images/cedar-planar.jpg) |

These v2 captures predate the v3 shadow changes. For a similar comparison, disable Indirect light and Soft shadows, select **Pool**, **Afternoon**, **Reset time** and toggle **Pool reflections**. Both images use the same timber, lighting and camera. The reflection pass also changes ripple scale and water Fresnel response. These compressed screenshots document the visual difference. Use PNG exports for numerical comparison.

Linux headless Chromium with ANGLE Vulkan SwiftShader at 628 × 353 submitted 40,683 triangles for the main view and 22,751 for the reflection. Before instance filtering the same views submitted 111,475 and 54,413 respectively. The pool screenshot encoded identically before and after culling at JPEG quality 88. These counts include sky draws and exclude shadow and post-processing passes. They describe geometry workload only. Physical GPU timings and sustained mobile memory use remain unverified.

### Integration and limits

- WebGPU now uses a separate half-width, half-height HDR capture with depth. **Pool reflections** mirrors the camera and clips opaque geometry below the surface. The pass excludes water, transparent materials and objects with `reflect: false`. It skips the capture outside the pool view and releases the textures when disabled. The fallback uses screen-space tracing and sky lighting. One water plane is supported.
- WebGL2 opts in with `planarWater: true`, a horizontal `scene.waterBounds` rectangle in world space at `atmosphere.waterLevel`, and `material.water` plus `material.planar` on the receiver. One shared height is supported. The mirror clips objects below the surface. It omits transparent geometry, water and entities with `reflect: false`. The sky is the fallback outside the view, below water or if depth allocation fails.
- The WebGL2 reflection reuses the half-width, half-height bloom color target before bloom starts. A depth attachment persists until resize or disposal. A padded screen rectangle restricts fragment work. The main and mirrored views independently compact opt-in immutable `staticInstances` batches. Replace and release the source array when editing a batch. Each shadow cascade independently filters static instances against its own light frustum.
- `LightBlockers` accepts up to 12 world-space boxes. Position, full size and influence distance are in metres. Strength and linear diffuse reflectance are in [0,1]. Cedar Court updates shoe positions each frame. Nearby boxes approximate reduced sky illumination and diffuse color transfer. The method does not trace visibility or solve multi-bounce illumination. The timber shader assumes upright boards.
- Reports record the reflection setting, draws and scissor area. WebGL2 also records reflected triangles. The regression tool rejects comparisons across scene versions and reflection settings. Benchmark both modes independently on your target device.

## Sun bounce and soft shadows

Open [Reality Lab](../reality.html), select **Street**, **Afternoon** and **Reset time**. Keep the camera, resolution and reflection settings fixed. Switch **Indirect light** off and on to inspect illumination below the roof and beside the facade. Switch **Soft shadows** independently and inspect the lamp posts and vehicle. Save a PNG for each setting. Use **Measure 120 frames** for separate device runs. The comparison tool checks the effective bounce sample count and soft shadow mode so a change in quality cannot silently pass as a speedup.

### Rendering scope

- WebGL2 accepts `indirectLight: true`. The near sun cascade captures diffuse vertex color, material factors and quantized geometric normals in one RGBA8 target. A 16-sample reflective shadow map estimates one diffuse bounce within a 3.2 m projected radius. The reflected pool view shares this data. Local blockers still attenuate ambient light. Color transfer falls back to the local model if the attachment fails or the feature is disabled.
- Extra storage is 4 MiB at 1024² and 16 MiB at 2048². Disabling the setting releases the attachment on the next rendered frame. Sampling adds fragment cost. Only shadow casters visible from the light contribute. Texture maps and procedural shading are omitted from the capture. Missing secondary visibility can cause light leaks. Sparse samples can cause noise, and the estimate fades at the cascade edge. This is a local approximation of indirect illumination.
- WebGL2 and WebGPU accept `softShadows: true`. The world explorer enables the filter in its Ultra detail mode. The near cascade uses six blocker samples and twelve depth comparisons with a separation-dependent radius capped at four texels. WebGPU uses a linear comparison sampler. The far cascade retains its cheaper filter. WebGPU has no reflective shadow map yet.
- WebGL2 uses the same wind deformation in color and shadow passes. Static foliage has separate visibility buffers for the main camera, reflected camera and two light frusta. Shadow triangle totals are recorded separately from camera geometry.

### Software verification

Linux Chromium with ANGLE Vulkan SwiftShader rendered Cedar Court at 583 × 328 with 1024² shadow cascades. The Street view submitted 95,708 shadow triangles and skipped 9,660. The Pool view submitted 95,996 and skipped 9,372. The Street PNG matched byte for byte before and after enabling cascade culling. Switching bounce and soft shadows independently changed the rendered pixels. Chromium WebGPU also validated the soft-shadow pipeline and an instanced draw on SwiftShader. Physical GPU frame times and image agreement with a calibrated reference remain unmeasured.

## Road material study

Select **Road detail** and **Afternoon** in [Cedar Court](../reality.html). Reset time and toggle **Asphalt maps** to compare the same view. Benchmark reports include the active material setting. A failed fetch, decode or upload leaves the procedural road available and disables the switch.

| Procedural | Asphalt 02 |
| --- | --- |
| ![Procedural road at 29 mm](images/road-procedural.png) | ![Road with aggregate and surface cracks at 29 mm](images/road-maps.png) |

The [CC0 material](../assets/asphalt/README.md) repeats every three metres. The three 512² WebP files total 212,630 bytes on disk. Once decoded, RGBA8 storage with complete mip chains takes about 4 MiB before driver overhead. The toggle keeps the maps resident for quick comparisons. The road is a separate draw in both modes. The bounce pass uses an average road color. Repeating crack patterns and the simplified car remain visible.

Linux Chromium with ANGLE Vulkan SwiftShader at 583 × 328 submitted 23,979 camera triangles and 96,272 shadow triangles in each view. Blocking one map request confirmed the fallback. A separate WebGPU smoke test generated mipmaps for the WebP material and uploaded native BC7 and ETC2 KTX2 test payloads with three mip levels. These checks establish rendering and API behavior only. Measure frame time and memory on physical devices before choosing production texture budgets.


## Repeatable graphics recovery test

Serve the repository on loopback with `python3 -m http.server 3142 --bind 127.0.0.1`. With Chromium and an optional development install of `playwright-core` available to Node, run the following from the repository root.

```sh
node tools/smoke-reality.cjs
node tools/smoke-reality.cjs --webgpu
node tools/smoke-reality.cjs --lounge
node tools/smoke-reality.cjs --lounge --webgpu
node tools/smoke-reality.cjs --cinema
node tools/smoke-reality.cjs --cinema --webgpu
node tools/smoke-reality.cjs --layers
node tools/smoke-reality.cjs --layers --webgpu
node tools/smoke-gpu.cjs
node tools/smoke-reality.cjs --uhd
node tools/smoke-reality.cjs --uhd --webgpu
```

Set `CHROMIUM` for a different executable or `WILDER_URL` for a different local base URL. The checks force SwiftShader. The GPU readback check compares 64 tiles including their borders against the CPU reference with a tolerance of one 8-bit code value. It also checks previous clip coordinates for a translated triangle and rejection behind nearer depth. The same script checks WebGL2 and WebGPU temporal output against five synthetic cases with a tolerance of 0.001 in linear red. The layers checks toggle east gallery lighting, fog, tabletop reflections and traffic blur before exercising temporal playback. The lounge runs verify brightness changes when switching lights and exposure, plus load and eviction of a generated gzip-compressed GLB tile. The cinema runs compare frame pixels before and after enabling each of four effects. The UHD runs read back one frame and check pixel dimensions and variation. The default runs exercise drive playback, cancellation, WebGL context loss or WebGPU device destruction, clock restoration, district eviction and a nonblank gallery capture. They are integration checks only.

### Device timing in v17

With the local server and optional Playwright setup above, run `node tools/benchmark-device.cjs "Device name and power mode" webgpu 1080 120`. Use `CHROMIUM` to specify an installed browser. The runner uses normal browser settings, checks for a matching backend, rejects detected software renderers and saves a District drive JSON report. Supported heights are 1080, 1440 and 2160. Frame counts are 120, 3600 and 18000. Verify the physical adapter separately.

The report includes the largest observed material payload during measured draws and the GPU timer sample count, median and p95 when available. Only completed timer results for measured draws are included. Skipped, late and invalid queries can reduce coverage. GPU timing excludes parts of loading and presentation. Use wall-clock pacing for frame budgets.

Run `node tools/smoke-reality.cjs --production` with and without `--webgpu` for a software browser check of page loading, unloading and rainy pool rendering.
