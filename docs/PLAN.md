# Wilder foundation plan

## Product direction

Make browser game creation faster through reusable systems and editor tooling, while treating frame time, memory, startup time, and device coverage as product requirements. Open-world games are the first reference use case; broad genre support and photorealism are long-term targets, not first-milestone promises.

## Architecture

- **Runtime:** fixed-step simulation with bounded catch-up, scene systems, explicit lifecycle, resource ownership, and diagnostics.
- **Rendering:** renderer contract with usable-backend initialization and fallback. Canvas 2D is integrated. WebGPU/WebGL2 remain candidate adapters pending real-hardware comparison.
- **Assets:** glTF for scene interchange with native ETC2 and BC7 KTX2 uploads. Cedar Court includes [CC0 asphalt textures](../assets/asphalt/README.md). Basis Universal transcoding remains open.
- **Physics:** replaceable interface; evaluate WASM physics only after gameplay needs and browser costs are measured.
- **World:** validate chunk streaming, LOD transitions, visibility and memory budgets in representative scenes.
- **Tooling:** editor and AI-assisted workflows follow once runtime contracts are stable.

## Capability matrix

| Capability | Foundation state | Acceptance measure |
|---|---|---|
| Fixed-step simulation | Implemented | Stable step count under variable frame cadence; catch-up bounded |
| Resource lifecycle | Interfaces implemented | Create/dispose ownership contract documented |
| Feature detection | WebGPU/WebGL2 probes | Correctly reports available APIs without claiming backend readiness |
| Performance instrumentation | Frame and simulation timing | Rolling FPS and frame-time percentiles visible |
| Browser reference scene | Small original Canvas scene | Keyboard movement and visible frame diagnostics |
| Engine architecture | Implemented | Scene, systems, renderer contract, fallback order, lifecycle tests |
| Cinematic camera | Foundation implemented | Smooth timed 3D camera keyframes with seek, pause, and looping |
| Resolution scaling | Foundation implemented | Adaptive scale with defined performance, balanced, and 4K-capped ultra profiles |
| PBR scene data | Foundation implemented | Immutable metallic-roughness material description with texture color-space metadata |
| 3D rendering | WebGL2 and WebGPU mesh renderers | Verify shader and material output on GPU, then benchmark mature candidates on desktop/mobile |
| Material study | Implemented as procedural demo | Use a GPU-capable browser to inspect the direct-light metallic-roughness output |
| glTF / GLB scene import | Geometry, material factors and four sampled maps | Import representative real-world glTF 2 assets with texture, transform, and malformed-file checks |
| Shadow maps | Initial directional map with 3×3 filtering | Verify acne, bias, and cost on diverse scenes and GPUs |
| Environment lighting | Prefiltered Radiance HDR and LDR panoramas with procedural fallback | Validate filtering quality and physical GPU costs |
| Open-world streaming | Implemented | `WorldStreamer` streams skirted 4-LOD terrain chunks (`32×32`..`6×6`) via optional Web Worker (`world-worker.js`) with AABBs & hysteresis eviction |
| Adaptive dynamic detail | Implemented | `AdaptiveDetailController` scales resolution, chunk radius, LOD rings, prop density/distance, shadows, and bloom from `max(CPU, GPU)` p90 |
| Atmospheric sky & weather | Implemented | Rayleigh/Mie sky, dual-layer cirrus+cumulus clouds, crepuscular shafts, `clear`/`overcast`/`mist`/`rain`/`snow` + 3D particle pass |
| Water & cliffs | Implemented | Heightmap-driven real water depth, Beer-Lambert absorption, animated shoreline foam, wet-shore sheen, and triplanar cliff strata |
| Foliage & impostors | Implemented | Soft bent-normal pines/oaks, shoreline reeds, snow-dusted high-altitude foliage, batched instancing, and far-forest cross-quad impostors |
| HDR post-processing | Implemented | `RGBA16F` offscreen target (`RGBA8` fallback), separable bloom, crepuscular shafts, ACES tone mapping, vignette, and toggleable FXAA |
| Physics & audio | Implemented | Replaceable `TerrainPhysics` (slope slide, gravity/jump, prop colliders, raycast) and opt-in procedural Web Audio soundscape |
| Scene format & glTF | Implemented | Versioned JSON save/load, URL query vista presets, in-world `.glb`/`.gltf` placement, `MASK`/`BLEND`, `normalScale`, sampler wrapping |
| WebGPU backend | Experimental | `src/webgpu-renderer.js` satisfies the renderer contract (`webgpu → webgl2 → canvas2d`); unverified on physical WebGPU hardware |
| Photorealism | Long-term | Visual quality target paired with authored assets and device-specific GPU frame budgets |

## Milestones

1. **Foundation:** runtime loop, capability probes, lifecycle contracts, instrumentation, and small playable scene.
2. **Renderer decision (in progress):** `benchmark.html` compares the same 1,000 moving square sprites on Canvas 2D, WebGL2, and WebGPU when available. `3d-demo.html` exercises the WebGL2 mesh, glTF import, material, atmospheric sky, and 2-cascade CSM shadow path. `world.html` exercises chunked open-world streaming, procedural biomes, instanced wind-animated props, reflective water, HDR bloom, and adaptive dynamic detail. Current timing is JavaScript callback time rather than GPU execution. Run on physical desktop and mobile browsers, then compare a matched scene in mature candidates such as Three.js, Babylon.js, and PlayCanvas before choosing a dependency. Capture startup, frame time percentiles, memory, browser, and graphics adapter details.
3. **Reusable gameplay (in progress):** input actions, camera and cinematic tracks, free-fly / ground-walk explorer, scene systems, entities, interaction, and replaceable physics adapter.
4. **World scale (in progress):** chunk streaming, skirted LODs, frustum culling, instanced biome scatter, adaptive detail budgets; prop collision grid implemented, terrain visibility hierarchy implemented, authored assets remain future work.
5. **Creation tools:** scene authoring and guided/AI-assisted workflows informed by user research.

## Validation and risks

Use deterministic unit tests for the clock, lifecycle, noise, chunk streaming, sky ephemeris, and adaptive detail contracts, plus browser visual checks for rendering and capability reporting. Record browser, device, and whether graphics are physical or software/virtual. A cloud Chromium smoke run returned 21 animation frames over the nominal 10 second Canvas run, with 3.90 ms startup and 0.66 ms mean JavaScript callback time. The low callback count indicates throttling, so treat these as a wiring check only and discard them for performance comparison.

A subsequent headless Chromium verification (ANGLE Vulkan SwiftShader software renderer) confirmed `world.html` rendered WebGL2 `HDR RGBA16F` with zero console/GLSL errors (~99–103 streamed chunks, 2-cascade 2048px CSM shadows, ~81k triangles, ~1,156 instanced props, atmospheric sky/clouds, snow-capped alpine peaks, rippled reflective water, and dynamic `Noon`/`Golden` transitions). Also identified and fixed an infinite `ResizeObserver` growth loop on bordered `height:auto` canvases (`clientWidth`/`clientHeight` + `aspect-ratio: 16/9`) that caused `3d-demo.html` to clear black on resize. Treat all SwiftShader outputs as wiring/visual checks only, never physical GPU performance evidence.



### Milestones 2–4 validation

Linux Chromium with Vulkan SwiftShader exercised WebGPU HDR, two shadow cascades, indirect drawing, worker imports, seed changes and the adaptive-to-balanced switch. The HUD switched from 1024 to 2048 shadow resolution, enabled screen-space reflections and reflected the bloom toggle. WebGL2 also rendered the world. Both backends exported five-frame reports at 640 × 360. These are software wiring checks. Physical GPU image comparisons, sustained traversal, frame pacing, 4K performance and mobile memory pressure remain to be measured.

### Glass Tarn cinematic showcase

The WebGL2 showcase shares a bounded terrain set across four shots. It builds the valley before playback to keep tile generation out of camera cuts. The lake, mountains and spruce stands are procedural. Automated tests sample the route at 30 Hz for ground and water clearance. Linux Chromium with Vulkan SwiftShader rendered all four shot selections at 640 × 510 with reduced motion enabled. This validates the software rendering path only.

Next, measure startup, peak memory and sustained frame times on physical desktop and mobile GPUs. Review the cliff materials, shoreline reflections and vegetation transitions on those devices before increasing scene density.

### Reality Lab and the first metric site

[Cedar Court](../reality.html) establishes the synthetic 100 m × 100 m baseline. The [realism roadmap](REALITY.md) defines the reference capture protocol and evidence needed before scaling to 1 km². Physical-device tests and matched photography are outstanding.

### Cedar Court v2

[Pool rendering study and matched views](REALITY.md#pool-rendering-study) covers WebGL2 planar reflections, static instance filtering, procedural timber and approximate contact lighting. Next compare GPU times and sustained frame pacing on physical devices, then evaluate WebGPU parity and off-screen reflections for glazing.

### Cedar Court v3

[Lighting and shadow study](REALITY.md#sun-bounce-and-soft-shadows) adds near-cascade soft shadows on both backends, WebGL2 single-bounce lighting and per-cascade foliage filtering. Next measure device cost at fixed quality, compare against a matched reference, and evaluate compressed, licensed PBR surface sets.

### Cedar Court v4

The [road study](REALITY.md#road-material-study) exercises packed material maps and mip filtering. Both renderers support native BC7 and ETC2 on compatible devices. Next investigate off-screen reflections for the glazing, then compare temporal stability during a moving close-up.

### Cedar Court v5

The [four-phase review](ROADMAP.md) tracks rendering, GPU scaling, environment and simulation work against 20 priorities. Use the [device protocol](REALITY.md) to qualify the experimental features before enabling them in other scenes.

### Cedar Court v6

District drive exercises continuous streaming. WebGL2 and WebGPU recovery preserve the CPU world. Long-run reports add frame tails, drift, streaming counts and device labels. See [test instructions](REALITY.md) for reproducible checks.

### Cedar Court v7

[Virtual detail and spatial lighting](REALITY.md) now run on both backends. The 3D study plays imported transform clips and skins. The [priority review](ROADMAP.md) separates these scoped implementations from remaining work on generic assets, physical-device performance and photographic comparisons.
