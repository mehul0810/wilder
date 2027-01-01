# Wilder architecture

## Goal

Wilder is one browser game engine with a clear, reusable core. It can adopt proven ideas from PlayCanvas, Babylon.js, and Three.js while keeping its own runtime and creator workflow. Features should earn their cost through measured creator speed, capability coverage, or frame and memory results.

## Runtime layers

```text
Creator tools and project format
          ↓
Game APIs: scenes, entities, systems, input, assets, physics
          ↓
Runtime services: fixed clock, resource ownership, diagnostics
          ↓
Renderer contract: WebGPU → WebGL2 → Canvas2D fallback
          ↓
Browser APIs and device
```

The renderer is selected through a contract and can be replaced without changing scenes or gameplay systems. Canvas 2D is the reliable fallback. A first WebGL2 renderer now draws indexed meshes with a PBR-style direct-light shader and filmic output curve. WebGPU remains a future backend. Every candidate must pass initialization before selection. Capability presence alone does not prove that an adapter or context is usable.

## Contracts and ownership

- `Scene` owns entity records and systems. Systems update during the fixed simulation step and release their resources when the scene is disposed.
- `GameEngine` owns the clock and selected renderer. It initializes once, starts only after a successful backend setup, and disposes owned services on shutdown.
- A renderer implements `initialize(canvas)`, `render(scene, interpolation, metrics)`, and `dispose()`.
- Input, assets, audio, and physics will become services behind similarly small contracts. Gameplay code should not retain renderer-specific objects.
- `InputManager` maps keys to named actions and axes. `Camera2D` converts between world and screen coordinates.
- Scene data uses stable IDs and serializable values. Runtime handles stay outside saved scene data.

## Feature direction

| Area | Direction | First proof |
|---|---|---|
| Renderer | Replaceable backends, device feature tiers, graceful fallback | Equivalent scene benchmark on real GPU hardware |
| Visual workflow | Visual scene and material editing inspired by browser-first editors | Import and edit one glTF scene, then run it without build tooling |
| Engine services | Useful built-ins for common 3D game needs | Camera, input, transform, animation, and debug view |
| Lean use | Optional systems and no mandatory heavyweight layer | Small runtime with unused services omitted |
| Open worlds | Streamed chunks, asset budgets, LOD, visibility | Repeatable traversal without memory growth or frame hitches |
| AI support | Structured scene and asset operations with validation | Generate a scene change that can be reviewed and replayed |

## Cinematics and visual quality

- `CinematicCamera` samples time-based 3D position, target, and field-of-view keyframes with smooth interpolation, seek, pause, and looping. The meadow maps these camera poses to its 2D canvas view. A 3D backend can consume the same pose directly.
- `AdaptiveResolution` defines performance, balanced, and ultra profiles. Ultra caps backing resolution at 3840 × 2160. It lowers render scale after sustained frame-budget misses and restores quality in smaller steps when headroom returns. A 4K cap is a maximum output size, not a promise of 4K rendering on every device.
- The WebGL2 path now renders glTF-style metallic-roughness factors, a procedural sky approximation, a directional shadow map, and filmic tone mapping. GGX direct lighting and optional prefiltered panorama lighting share the material shader.
- `GltfLoader` accepts glTF 2 JSON and GLB 2 binary scenes, triangle primitives, common float position/normal attributes, unsigned indices, node hierarchy transforms, and core metallic-roughness factors. Sparse accessors, non-triangle primitives, skinning, morph targets, animation, and required texture extensions are unsupported. KTX2/Basis texture decode needs a decoder integration with explicit fallback policy.
- Keep KTX2/Basis texture use optional to reduce transfer and GPU memory on capable clients. Require object motion vectors and ghosting checks before enabling temporal AA in the open world.
- `createPbrMaterial` is the first immutable material data contract. It follows glTF's metallic-roughness values and keeps texture URIs and color encoding separate from GPU resources.
- Photo-real output depends on asset quality, lighting, material response, camera, and post processing together. The Canvas 2D scene is a camera and resolution API demo, not a photoreal renderer.
- The [3D material study](../3d-demo.html) demonstrates the first WebGL2 material/shadow path and glTF/GLB geometry import. It supports local lighting panoramas. Experimental temporal AA is available for opaque rigid meshes.

## Research references

- [Khronos glTF KHR_texture_basisu](https://github.com/KhronosGroup/glTF/blob/af88c0b9fedcdbf3357edf47b1155fa0d3a7c1e0/extensions/2.0/Khronos/KHR_texture_basisu/README.md) defines KTX 2.0/Basis Universal texture use in glTF.
- [Three.js OutputShader](https://github.com/mrdoob/three.js/blob/6006eb97abfe460881948f421f78b2bb7b7c84e7/examples/jsm/shaders/OutputShader.js) performs tone mapping and color-space conversion in the output stage.
- [PlayCanvas renderer](https://github.com/playcanvas/engine/blob/c76b6ff5c608484d46be0047803697ef97634b68/src/scene/renderer/renderer.js) includes temporal-upscaling jitter support, a reference for making temporal quality features optional and renderer-owned.
- [Babylon.js image processing](https://github.com/BabylonJS/Babylon.js/blob/5ea8ffcd4f4dedbffd2ddadb8a4717a171aba718/packages/dev/core/src/Materials/imageProcessing.ts) exposes tone mapping as configurable image processing.
- [WebGPU Samples](https://github.com/webgpu/webgpu-samples) are practical examples for browser GPU API capability and rendering patterns. Adapter availability remains browser and device dependent.

## Renderer decision rules

Compare equivalent workloads on the same browser and device. Record initialization and shader warmup, median and tail CPU/GPU frame time, memory, visual output, and feature gaps. Do not choose from average FPS alone. Keep a fallback backend and document unsupported features. Compare Wilder against PlayCanvas and Babylon.js as complete-engine workflow candidates, and Three.js as a flexible rendering baseline. Avoid recreating mature features until a specific Wilder requirement justifies it.

## Current limits

The runtime has Canvas 2D and an initial WebGL2 renderer. The WebGL2 material demo has an optional temporal resolve. Renderer benchmark measurements from virtualized or throttled browsers are wiring checks only.

### Textured model lifecycle

Use `await loader.loadFile(file)` for self-contained GLB or glTF. URL loads can also resolve sidecar files. Call `const release = await renderer.prepareModel(model)` before adding the entities. Remove those entities and call `release()` when replacing the model. Decoding happens during preparation, outside the draw loop. Bitmaps close after upload. Textures are shared per model by URI and encoding.

The opaque path samples PNG/JPEG images on TEXCOORD_0 with repeat wrapping and mipmaps. Base color and emissive use sRGB decoding. Metallic-roughness uses linear green and blue channels respectively for roughness and metalness. Normal mapping derives a tangent frame from screen derivatives. Authored tangents, normal scale, custom sampler settings, occlusion, alpha modes and additional UV sets remain unsupported.

### Environment lighting

Pass a 2:1 sRGB bitmap or the output of `decodeRadiance(bytes)` to `renderer.setEnvironment(image)`. Pass null to restore the procedural sky. The WebGL2 material study accepts PNG, JPEG and Radiance .hdr. Maps affect mesh lighting, leaving the sky unchanged. Standard -Y +X RGBE files from 256 to 8192 pixels wide support flat and modern RLE scanlines. The decoder averages source pixels into 256 × 128 linear bins and clamps to half-float range. Levels 0–5 approximate GGX reflections and level 6 stores cosine-weighted diffuse light. Seven RGBA16F levels use 349,504 bytes for HDR and RGBA8 uses 174,752 bytes for LDR before driver overhead. Filtering is synchronous and may stall large imports.

### Visibility

Camera and directional shadow passes test mesh bounds independently before binding geometry. Local bounds are cached by positions array identity. Treat uploaded meshes as immutable. Replace the mesh and its positions array for changed geometry.

### Open-world streaming, atmosphere, and adaptive detail

- **`src/noise.js`**: Seeded deterministic gradient noise, fBM, ridged multifractal noise, domain-warped continuous elevation (`sampleHeight`), moisture, analytic normals, and biome classification (`seabed`, `shore`, `meadow`, `forest`, `alpine`, `cliff`, `alpine-cliff`, `snow`).
- **`src/world.js`**: `WorldStreamer` divides the world into `64m` chunks with four skirted LOD tiers (`32×32`, `16×16`, `8×8`, `4×4` quads) to prevent T-junction cracks across LOD seams, per-frame build budgets, hysteresis ring eviction, and explicit GPU buffer release hooks.
- **`src/props.js`**: Procedural archetype meshes with soft bent canopy normals (pine, oak, boulder, grass, shoreline reeds, and far-forest cross-quad impostors) scattered deterministically per chunk into typed `Float32Array` buffers (`pos.xyz, scale, rotY, tint.rgb`).
- **`src/adaptive-detail.js`**: `AdaptiveDetailController` dynamically adjusts resolution scale (up to 4K in `ultra`), chunk view radius, terrain LOD distance scale, instanced foliage density and fade range, shadow map size/distance, and bloom based on rolling p90 frame times (using `EXT_disjoint_timer_query_webgl2` GPU frame duration when available, otherwise CPU callback time).
- **`src/sky.js` & `src/lighting.js`**: Rayleigh/Mie atmospheric sky dome with 24-hour sun/moon ephemeris, dual-layer high cirrus + lower sculpted cumulus clouds, twilight stars, height-based aerial fog with sun in-scattering, GGX direct lighting, sky-sampled IBL fallback, and foliage subsurface wrap translucency.
- **`src/weather.js`**: Smoothly interpolated presets (`clear`, `overcast`, `mist`, `rain`, `snow`) driving clouds, fog, wind, sky dimming, wet-surface roughness sheen, and GPU point-sprite rain/snow particles.
- **`src/webgl2-renderer.js` & `src/postprocess.js`**: 2-cascade texel-snapped CSM shadows, triplanar cliff projection, heightmap-driven Beer-Lambert water depth/absorption/shoreline foam/wet shoreline darkening, snow-dusted high-altitude foliage, batched global prop instancing with AABB frustum culling and cross-quad impostor rings, HDR `RGBA16F` rendering (`RGBA8` fallback), separable Gaussian bloom, screen-space crepuscular sun shafts, ACES tone mapping, vignette, and toggleable FXAA.
- **`src/webgpu-renderer.js`**: Experimental WGSL backend implementing the shared renderer contract (`webgpu → webgl2 → canvas2d`). Rejects initialization cleanly when no adapter is available so fallback stays automatic.
- **`src/world-worker.js`**: Zero-copy ES-module Web Worker generating terrain chunks and prop scatter off the main thread with automatic synchronous fallback.
- **`src/physics.js`, `src/audio.js`, `src/scene-format.js`**: Replaceable `TerrainPhysics` service (slope sliding, gravity/jump, prop colliders, terrain raycasting), opt-in procedural Web Audio soundscape (wind, shoreline waves, rain, biome footsteps), and versioned JSON + URL query-param scene serialization.
- **`world.html` & `src/world-app.js`**: Full-viewport open-world viewer with cinematic/fly/walk camera modes (`src/world-controller.js`), weather/time/post controls, in-world `.glb`/`.gltf` placement, JSON save/load, shareable vista links, and live telemetry.



### Runtime timing

The world HUD reports browser animation callback cadence over the latest 120 intervals. FPS uses elapsed time, including stalls, even when simulation catch-up is capped. It does not measure presented frames. FixedStepLoop exposes interval p95 as `frameP95` and CPU render callback p95 as `p95`, both in milliseconds. Adaptive quality keeps using render cost so display refresh limits alone do not lower quality. WebGL2 also uses the latest available GPU duration. A disjoint timer event clears that duration and all outstanding samples.

### Experimental temporal AA

In 3d-demo.html enable Temporal AA to replace FXAA on WebGL2 with HDR and float filtering. Eight centered subpixel offsets repeat across frames. The resolve reconstructs positions from depth, reprojects opaque rigid meshes using the previous frame’s per-entity model-view-projection, rejects sky, offscreen samples and depth mismatches, then clamps history to the current 3×3 color range before bloom. Two RGBA16F history buffers and one previous-clip buffer add 24 bytes per pixel (about 190 MiB at 3840 × 2160). They are released on disable or resize.

Enable Animate copper sphere to inspect moving geometry. For instanced grass the shader evaluates wind twice, using the current and previous time and wind speed. Keep instance arrays immutable. Replacing a batch rejects its history. Transparent surfaces, skinning and morph targets are unsupported. Call `renderer.post.invalidateHistory()` on camera cuts or scene edits. The demo resets on model and lighting swaps. The open world retains FXAA pending transparent water handling and ghosting checks. Headless Linux Chromium with SwiftShader rendered four temporal frames and returned to FXAA without WebGL errors. Compare trails, shimmer and GPU time on physical devices before considering default enablement.

### Streamed collisions and WebGPU props

TerrainPhysics indexes prop centers by eight-unit XZ cells and checks a 3×3 neighborhood for the existing six-unit collision window. Chunk replacement, eviction and world reset update the index. This covers player collision queries only.

The experimental WebGPU path stores one batch per prop entity. Replace the instance array on changes. Each frame the compute shader tests scaled mesh spheres against the camera frustum and compacts surviving records into a vertex buffer. An atomic counter supplies the indirect instance count without CPU readback. The HUD counts input candidates and excludes indirect triangles. WebGPU supports vertex colors, terrain tinting, wind, opaque Fresnel water and distance fog. The WebGPU sky pass uses a directional gradient, sun disc and drifting procedural clouds. WebGPU now renders two directional shadow cascades and a linear HDR scene with optional bloom and water reflections. Its effects differ from WebGL2.

Linux Chromium with Vulkan SwiftShader rendered the world with 2,947 input prop candidates. A separate two-frame test returned one visible instance from two inputs and no WebGPU validation errors. A synthetic RGBE map returned linear RGB [4, 2, 1] from the WebGL2 diffuse mip. These software checks do not establish hardware throughput or image quality on physical devices.

### Terrain hierarchy

Scene.visible queries a bounding volume hierarchy shared by WebGPU and WebGL2. Set staticBounds only for immutable world-space boxes. Scene.add and Scene.remove invalidate the hierarchy. Terrain tiles opt in. Moving entities and prop batches bypass the hierarchy. Camera and light queries are independent.

### Compressed texture uploads

WebGL2 and WebGPU accept native ETC2 RGB, ETC2 RGBA and BC7 KTX2 blobs. WebGL2 uses `streamKTX2` with `WEBGL_compressed_texture_etc` or `EXT_texture_compression_bptc`. WebGPU requests supported `texture-compression-etc2` and `texture-compression-bc` features at device creation. Its uploader requires base dimensions divisible by four and rounds smaller mip copies to whole blocks. The material loader recognizes .ktx2 URLs and image/ktx2 blobs as a Wilder extension. On WebGL2, supply an onLevel callback to inspect successive mip levels, smallest first. For external .ktx2 URLs the loader requests a header and then individual mip ranges, smallest first. Range servers must expose Content-Range and allow If-Range if a strong ETag is exposed. HTTP 200 falls back to a cached full response. Embedded files stay local. Model preparation waits for all levels. Basis Universal transcoding remains unsupported. Supply PNG or JPEG for devices without the required compression feature.

### Atmospheric effects

The material demo’s optional Volumetric clouds switch uses twelve samples through a height slab, Beer–Lambert attenuation, a directional phase function and one approximate light-visibility sample per occupied step. The effect covers the sky, without cloud shadows on terrain or multiple scattering. WebGL2 fog integrates an exponential height profile over the eye-to-surface segment.

### WebGPU materials

World placement uses the selected renderer. The WebGPU path supports opaque and masked glTF materials, base color, normal, metallic-roughness, occlusion and emissive maps, GGX direct light and approximate ambient light. PNG and JPEG imports use repeat wrapping, mipmaps generated in linear light, trilinear sampling and up to 4× anisotropy. Custom samplers and blended materials still require other handling. Both backends apply glTF occlusion strength to indirect lighting. When occlusion and metallic-roughness share a map, the shader reads red, green and blue with one lookup. WebGL2 remains the more complete backend.

### Fixed-resolution terrain runs

The terrain benchmark holds resolution constant and draws a deterministic 4 × 4 tile scene. The full run uses 30 warmup frames and 120 measured frames. The JSON records callback intervals and CPU submission durations in milliseconds. These are not GPU execution times. Record device, power mode and driver alongside each report. Compare like-for-like backend, scene and resolution. Adapter strings alone cannot establish physical GPU access.

Linux Chromium with Vulkan SwiftShader passed the five-frame 640 × 360 export check for both backends. A textured WebGPU indirect draw passed validation and a separate WebGL2 run enabled temporal AA, moving geometry, grass and clouds together. No physical GPU measurements were available.


### WebGPU lighting and adaptive quality

The camera and two texel-snapped light views run independent visibility queries and compute compaction. Each consumes the compacted instance buffer before the next pass overwrites it. The two depth layers share a comparison sampler. Shadow boundaries blend into the next cascade or unshadowed light. Masked geometry currently casts solid shadows.

The scene and sky write linear RGBA16F. The water mask in alpha selects a 16-step screen-space reflection search using camera depth. Misses retain the procedural sky reflection. Offscreen objects cannot appear in screen-space reflections. Water is opaque. Bloom extracts highlights at quarter width and height. The presentation pass applies exposure, optional glow, filmic tone mapping and display encoding. This path does not implement WebGL2 FXAA or temporal AA.

The world uses one detail controller across both graphics backends. Adaptive starts from browser memory, logical core count and software-renderer hints, then adjusts scale and detail from measurements. Fixed quality settings override those adjustments. On WebGPU, optional timestamp queries span the first shadow render pass through presentation, excluding initial culling. Readback skips busy samples. When timestamps are unavailable, slow callback intervals above 20 ms supplement CPU submission time and may include browser throttling. Reflections run at adaptive detail 0.7 and above or on balanced and ultra. The benchmark has independent fixed resolution settings.

### Streaming budgets and asset loading

Startup and world regeneration synchronously build a radius-one landing area. The worker takes over with one, two or four jobs per update and up to eight outstanding jobs including stale work. Late results are ignored after changes to visibility, LOD, density or world generation. A margin of 8% of tile width around LOD thresholds reduces mesh churn. Old geometry remains visible during replacement when the tile fits the budget.

The 2, 4 or 6 MiB terrain budget covers resident CPU geometry and prop arrays only. Admission reserves mesh bytes and 12 KiB per prop-bearing tile based on the maximum scatter density. Closer tiles take priority over the eviction ring. The budget excludes GPU allocations, workers, transient merged batches, collisions, JS metadata and user imports. Local glTF parsing uses a separate module worker with transferable geometry and restores immutable material descriptors. The main thread handles texture upload. Browsers without module workers fall back to local parsing.
