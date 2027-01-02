# Cedar Court v16 · four-phase implementation review

[Reality Lab](../reality.html) exercises a synthetic 100 × 100 m site. The table separates working features from remaining engineering and evidence. The scene is experimental. No physical-device performance or photographic match has been established.

## 1. Rendering

| Priority | Available now | Remaining work |
| --- | --- | --- |
| 1. Glass | Gallery shows the furnished interior. WebGL2 samples opaque color and depth using IOR, thickness and tint. | Resolve overlapping layers, measure refraction against calibrated glass and handle off-screen objects. |
| 2. Reflections | Glass traces up to 18 screen-space samples with environment fallback. Both backends can mirror the pool or the polished lounge table. A six-direction probe supplies low-frequency lounge reflections. | Support multiple visible planes and transparent reflected surfaces. |
| 3. Temporal AA | Walking camera exercises jitter, reprojection and neighborhood clamping. Both backends track skinned vertex positions and reject depth mismatches per history sample. WebGPU also tracks tagged rigid meshes. | Wind motion on WebGPU and reference-sequence ghosting tests. |
| 4. Temporal upscaling | Temporal 1.5× shades at two thirds of each output dimension with full-size history, subpixel reprojection and variance clipping. WebGL2 falls back to FXAA on unsupported targets. | Test reconstruction quality and sustained cost on device at 4K output. |
| 5. Indirect light | Four volumes with 48 diffuse probes interpolate four diffuse bounces from 33 pavilion patches, with sun occlusion and emissive fixtures. Three disk lights add direct shading and approximate contact shadows. WebGL2 can source the first solar bounce from the reflective shadow map. Secondary cells follow wall proxies. | Automate imported scene extraction, reduce leakage at partitions and compare to path-traced reference frames. |
| 6. Materials | Lounge fabric and travertine use filtered procedural finishes. Scalar glTF extension inputs drive glass, clearcoat, sheen and anisotropic highlight approximations. Skin and foliage use shared diffuse scattering approximations. | Extension textures, directional tangent-space anisotropy and calibrated skin scattering. |

## 2. GPU scaling

| Priority | Available now | Remaining work |
| --- | --- | --- |
| 7. Backend coverage | [WebGPU comparison](../reality.html?backend=webgpu) shares the virtual detail cache, spatial probes, animation, weather state and clearcoat. Both renderers now sort glTF BLEND primitives and apply texture and factor opacity. | Match WebGL2 refraction, solar flux capture and particles. Test more browsers. |
| 8. Geometry streaming | Projected error and frustum tests select procedural facade clusters. WebGPU compacts instances of up to four shared meshes. WebGL2 batches by lot. CPU selection budgets 144 KiB. Local and same-origin player GLB tiles stream by proximity with up to six authored detail replacements and a coarse coverage budget. Optional sphere bounds and pixel thresholds drive WebGPU detail selection with CPU fallback. | Extend the generated two-level scan morph to offline hierarchies and authored replacements. |
| 9. Texture streaming | A GPU page table maps three levels of facade detail into 64 reusable tiles. WebGPU generates procedural texels in compute and optionally prioritizes sampled pages. Missing pages fall back to coarser levels and then the base map. | Filter across levels and test large datasets. Local gzip pages now feed both backends. |
| 10. Visibility | WebGPU compute compacts balcony posts and vegetation for indirect draws. Static building bounds enter the spatial index. WebGPU can reject occluded instances before drawing. | Measure the cost of the optional same-frame WebGPU depth hierarchy on dense scenes. |
| 11. Resource budgets | Reports distinguish the base lot estimate, cluster payloads and detail atlas. Context recovery rebuilds each cache. | Measure CPU staging, driver padding, shadows, history and peak device memory. |

## 3. Environment

| Priority | Available now | Remaining work |
| --- | --- | --- |
| 12. Reference assets | Metric furniture, glazing, lamps and exterior details complement the asphalt study. | Licensed scans, surveyed placement and registered photo comparisons. |
| 13. Vegetation | Seeded trees and instanced flowers with a moisture-dependent color change. | Species assets, seasonal structure and measured growth and wind models. |
| 14. Water | Pool buoy responds to gravity, immersion and damping. WebGL2 planar water uses the same wave derivatives. | Displaced surfaces, wakes, flow and collision coupling. |
| 15. Weather | Clear, mist, rain and snow drive lighting and accumulated surface state. | Shelter masks, drainage and snow redistribution. |
| 16. Architecture | A furnished pavilion and 20 modular lots exercise facade, interior and street views. | Navigable interiors, collision volumes, portals and authored variants. |

## 4. Characters and simulation

| Priority | Available now | Remaining work |
| --- | --- | --- |
| 17. Animation | [3D study](../3d-demo.html) imports glTF skins and transform clips. The editor and player blend clips and use WebGPU compute skinning with four influences and CPU fallback. | Measure rig scaling on hardware, add morph targets, foot locking, clip blending in the viewer and motion matching. |
| 18. People | Walking mannequin has separate eyes, nose, neck and a skin lighting approximation. | Anatomical character assets, expressions, hair, gaze and reference motion. |
| 19. Physics | Fixed-step suspension, braking, buoyancy and a pinned fabric strip with distance constraints. | Tire forces, full cloth mesh, collision response and measured physical tolerances. |
| 20. Persistent world | Save and restore one resident, a signal-controlled vehicle, weather accumulation, banner and buoy state locally. | Navigation, agent interactions, population scaling, ecology and save migrations. |

## Verification

Run `npm run check` and `npm test`. The tests cover resource eviction, replay, constrained motion, optical inputs, diffuse transfer, temporal buffers and report compatibility. Follow [the device protocol](REALITY.md) for capture and timing. Record the build, hardware, browser, thermals, actual dimensions and backend with every performance result.

The v7 integration run used Linux Chromium with SwiftShader. Both renderers exercised **District drive**, virtual detail and lighting toggles, forced loss, recovery and a nonblank gallery readback at 244 × 137. At the initial drive station each reported seven refinement clusters, 44 resident tiles and 24 lighting probes. A separate 150 × 85 WebGPU run exported 120 intervals and passed a self-comparison. A synthetic skinned triangle loaded via the import worker and switched between its clip and rest pose. These checks do not establish hardware throughput or fidelity.

The v6 recovery checks passed on Linux Chromium using SwiftShader at 244 × 137. Both backends kept the simulation clock, restored the 20 lots, evicted and reloaded the district and produced a nonblank Gallery image. The WebGL2 run included a forced context loss during measurement. The WebGPU run cancelled measurement and then destroyed the device. A separate 120-frame WebGPU export passed the comparator against itself. Physical-device and cross-browser qualification remain open.

The v5 captures below used Linux Chromium with SwiftShader at 395 × 222. WebGL2 exercised Street, Gallery, rain, 263 × 148 temporal input and world restoration. WebGPU was checked through Save PNG because browser screenshots of its canvas appeared blank on this software setup. These checks establish integration only.

| WebGL2 Gallery | WebGPU Gallery |
| --- | --- |
| ![Refracted windows and lounge](images/cedar-v5-gallery.png) | ![Blended windows and lounge](images/cedar-v5-webgpu.png) |

### v8 interior checks

Linux Chromium with SwiftShader rendered both lounge cameras at 244 × 137. The smoke test downsamples to 100 × 60 and averages weighted RGB code values (0–255) over a 60 × 22 region below the lights. Higher values confirm the fixtures affect nearby surfaces. The absolute values depend on shading and tone mapping, and the two backends still differ in brightness.

| View | WebGL2 off → on | WebGPU off → on |
| --- | ---: | ---: |
| Lounge | 73.7 → 117.1 | 55.4 → 91.7 |
| Table detail | 80.3 → 118.1 | 53.9 → 89.6 |

Next, match exposure and material response against the same offline reference and measure sustained frame times on physical devices.


### v9 interior checks

Linux Chromium with SwiftShader, 244 × 137, using the same region and code-value metric as v8. These are shading comparisons on one browser, with no physical GPU timing or calibrated photographic reference.

| View | WebGL2 off → on | WebGPU off → on | WebGL2 / WebGPU on at −1 EV |
| --- | ---: | ---: | ---: |
| Lounge | 67.4 → 114.5 | 66.2 → 113.1 | 74.8 / 73.7 |
| Table detail | 69.3 → 113.9 | 59.7 → 106.5 | 76.3 / 70.5 |

The lit lounge difference fell from 25.5 to 1.4 code values. The close-up still differs by 7.5. Both backends also loaded and evicted a generated single-triangle GLB. Test a textured multi-tile scan and check memory during repeated traversals before setting production budgets.

Chromium 156.0.8078.79 on Debian 13 with SwiftShader returned one nonblank 3840 × 2160 Lounge frame through each backend. The 80 × 45 readback check found 236 distinct channel values on WebGL2 and 235 on WebGPU. This verifies buffer size and pixel variation only. Sustained 4K performance remains unmeasured on physical hardware.


### v10 cinematic checks

Linux Chromium 156 with SwiftShader at 244 × 137 produced pixel changes for pool reflections, f/1.4 focus, volumetric fog and camera shutter on WebGL2 and WebGPU. The Pool view submitted 47 mirrored draws on WebGL2 and 50 on WebGPU. Table detail submitted zero on both. These checks exercise rendering and culling. They do not quantify image quality or hardware speed.

Next, measure sustained runs on physical adapters and compare the lens pass to a matched offline shot. Remaining limits include foreground blur, object motion, coarse shadow sampling, transparent reflection layers and decoded scan memory. The series tool reports the median and worst p95 across matching device runs.


### v11 rendering and world checks

The [comparison frames and test steps](REALITY.md#indoor-reflections-and-independent-motion) cover the lounge reflection and independent vehicle motion. Linux Chromium 156 with SwiftShader at 244 × 137 showed pixel changes for both controls on WebGL2 and WebGPU. WebGL2 also played the Traffic shot using 163 × 91 input. The next quality checks are motion trails around wheels, foreground edges and temporal stability at 4K on physical devices.

In [World](../world.html), grass now varies in curvature, width and color at 18 triangles per tuft. WebGPU terrain shades shoreline, meadow, rock and snow before lighting. Both renderers fade small ground details with pixel footprint.

With a worker, the streamer predicts up to two seconds of travel, capped at one chunk. Up to three candidate meshes follow visible requests in each update. They share the existing byte and build budgets and leave two of eight worker slots available. The HUD counts resident speculative meshes as **ahead**. Props, colliders and draws wait for promotion. Unit tests cover direction changes, late replies, promotion and budget pressure. Production qualification still needs long traversals with measured memory, frame stalls and network-backed assets.


### v12 temporal rendering and asset checks

Both backends offer temporal AA and 1.5× reconstruction. In Linux Chromium 156 with SwiftShader, WebGPU processed 163 × 91 input at 244 × 137 output and recovered from device loss with the selected mode intact. WebGL2 exercised a skinned glTF with temporal AA and streamed a gzip-compressed GLB. The lounge probe now blends toward the mean of all six faces as roughness rises. This avoids changing the rough component abruptly when a reflected direction crosses a coordinate axis.

The [device protocol](REALITY.md#collect-device-evidence) covers fixed 1080p, 1440p and 4K outputs. Collect physical adapter runs and matched reference frames before making performance or fidelity claims. Remaining work includes WebGPU deformation vectors, dynamic multi-room light transport, texture memory accounting and larger scan traversals.


### v13 animation, lighting and streaming checks

Linux Chromium 156 with SwiftShader exercised 244 × 137 output and 163 × 91 temporal input. Both backends showed pixel changes for the East gallery indirect-light toggle and District drive fog. WebGPU readback confirmed prior vertex coordinates and depth rejection. All 64 procedural tiles matched the CPU implementation within one 8-bit code value. See the [reproduction steps](REALITY.md#repeatable-graphics-recovery-test).

For the seven facade clusters selected by the District drive start fixture at 44° vertical FOV, estimated buffer payload fell from 33,600 bytes to 5,284 bytes with WebGPU instancing. The fixture counts geometry and instance data. It excludes transient allocations and driver overhead. This is a memory estimate, and hardware frame time remains unmeasured.

### v14 visibility and residency checks

Linux Chromium 156 with SwiftShader ran a 65 × 65 depth fixture. Of six instances, one was outside the frustum. Three survived with the occluder present and five survived after clearing depth. At 244 × 137, District drive reported 29 distinct page requests in one sample. These checks establish functional behavior only.

Next priorities include physical-device profiling at fixed output sizes, temporal error measurements against reference sequences and extraction of wall proxies for imported interiors.

### v15 temporal edge checks

Linux Chromium 156 with SwiftShader ran the same 4 × 4 RGBA16F test against v14 (7ea8b28) and v15. WebGL2 and WebGPU agreed to within 0.001. A grey pixel at depth 1 reprojects halfway between two history texels. The table shows the resolved linear red channel.

| History samples | v14 | v15 |
| --- | ---: | ---: |
| Depths 0.5 and 1.5 | 0.680 | 0.250 |
| Depths 1 and 1.5 with a bright highlight at 1.5 | 0.250 | 0.465 |
| Both at depth 1 | 0.680 | 0.680 |
| Both sky | 0.250 | 0.250 |
| Both at depth 1 with incompatible chroma | 0.680 | 0.250 |

Run `node tools/smoke-gpu.cjs` with the [browser test setup](REALITY.md#repeatable-graphics-recovery-test). The depth filter uses four explicit history reads in place of one hardware-filtered sample. It reuses the current colour in the variance calculation and allocates no extra targets. Measure bandwidth and frame pacing on physical devices before drawing performance conclusions. The fixture isolates an edge case. Full-scene temporal accuracy still needs reference sequences.

### Imported geometry selection

Linux Chromium 156 with SwiftShader matched CPU detail masks for 67 synthetic tiles across two camera views. The first view requested detail for 35 tiles and the second for 12. The fixture includes six levels, a partial compute workgroup and a turn across the scene. [Local scan](REALITY.md#load-a-tiled-scan) exercises file loading and replacement separately. Hardware cost and visual transitions on large scanned assets remain unmeasured.

### v16 rendering and streaming

Both backends now account for material mip storage, load compressed facade files and support generated scan detail with a distance morph. The shared four-bounce lighting solver checks moving blockers between patches and probes and estimates sky visibility along five directions. It still depends on authored patch geometry.

WebGPU adds 12-step cloud integration for volumetric weather, gusts and flutter for wind-enabled instances, and screen-space reflection tracing on nearly horizontal wet surfaces. Water uses matching wave slopes in shading and reflection tracing, unpolarized Fresnel reflectance at index 1.333 and absorption along an estimated refracted path. Water depth defaults to 1.5 metres and can be overridden with `material.waterDepth`. The wet reflection approximation uses an upward normal. Off-screen rays can miss, and the water path does not reconstruct submerged geometry.

Physical-device profiling remains open. The [device timing procedure](REALITY.md#device-timing-in-v16) records renderer context and partial GPU timing coverage.
