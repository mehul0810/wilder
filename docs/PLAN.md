# Wilder foundation plan

## Product direction

Make browser game creation faster through reusable systems and editor tooling, while treating frame time, memory, startup time, and device coverage as product requirements. Open-world games are the first reference use case; broad genre support and photorealism are long-term targets, not first-milestone promises.

## Architecture

- **Runtime:** fixed-step simulation with bounded catch-up, scene systems, explicit lifecycle, resource ownership, and diagnostics.
- **Rendering:** renderer contract with usable-backend initialization and fallback. Canvas 2D is integrated. WebGPU/WebGL2 remain candidate adapters pending real-hardware comparison.
- **Assets:** glTF for scene interchange; KTX2/Basis for compressed textures when asset tooling is introduced. No bundled third-party assets yet.
- **Physics:** replaceable interface; evaluate WASM physics only after gameplay needs and browser costs are measured.
- **World:** later add chunk streaming, LOD, visibility, and budgets, each validated in representative scenes.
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
| 3D rendering | Initial WebGL2 mesh renderer | Verify shader and material output on GPU, then benchmark mature candidates on desktop/mobile |
| Material study | Implemented as procedural demo | Use a GPU-capable browser to inspect the direct-light metallic-roughness output |
| glTF / GLB scene import | Geometry, material factors and four sampled maps | Import representative real-world glTF 2 assets with texture, transform, and malformed-file checks |
| Shadow maps | Initial directional map with 3×3 filtering | Verify acne, bias, and cost on diverse scenes and GPUs |
| Environment lighting | Procedural sky approximation | Add prefiltered image-based lighting with a fallback and measured memory cost |
| Open-world streaming | Planned | Test chunk residency, memory, and hitch budgets |
| Photorealism | Long-term | Visual quality target paired with device-specific frame budgets |

## Milestones

1. **Foundation:** runtime loop, capability probes, lifecycle contracts, instrumentation, and small playable scene.
2. **Renderer decision (in progress):** `benchmark.html` compares the same 1,000 moving square sprites on Canvas 2D, WebGL2, and WebGPU when available. `3d-demo.html` exercises the initial WebGL2 mesh, glTF import, material, and shadow path. Current timing is JavaScript callback time rather than GPU execution. Run on physical desktop and mobile browsers, then compare a matched scene in mature candidates such as Three.js, Babylon.js, and PlayCanvas before choosing a dependency. Capture startup, frame time percentiles, memory, browser, and graphics adapter details.
3. **Reusable gameplay (in progress):** input actions, camera and cinematic tracks, scene systems, entities, interaction, and replaceable physics adapter.
4. **World scale:** chunk streaming, LOD, culling, asset pipeline, and stress tests.
5. **Creation tools:** scene authoring and guided/AI-assisted workflows informed by user research.

## Validation and risks

Use deterministic unit tests for the clock and lifecycle contracts, plus a browser smoke test for input/rendering and capability reporting. Record browser, device, and whether graphics are physical or software/virtual. A cloud Chromium smoke run returned 21 animation frames over the nominal 10 second Canvas run, with 3.90 ms startup and 0.66 ms mean JavaScript callback time. The low callback count indicates throttling, so treat these as a wiring check only and discard them for performance comparison. WebGL2 was unavailable and WebGPU returned no adapter in this environment. The benchmark still needs GPU timing queries, memory measurement, mobile measurements, and mature-engine comparison on a physical GPU host. Risk: WebGPU availability varies; WebGL2 fallback and graceful capability reporting are required. Risk: “any game” and photorealistic open worlds can expand scope; each milestone needs a bounded reference scene and numeric budgets.

A separate headless Chromium smoke test forced ANGLE SwiftShader in the cloud Linux environment. The demo selected WebGL2. An indexed triangle with four texture slots and a red PNG returned RGBA (238, 33, 42, 255) at center with no GL error. This checks the combined shader and upload path only. Validate each map against reference assets and measure performance on physical devices.
