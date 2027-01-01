# Wilder foundation plan

## Product direction

Make browser game creation faster through reusable systems and editor tooling, while treating frame time, memory, startup time, and device coverage as product requirements. Open-world games are the first reference use case; broad genre support and photorealism are long-term targets, not first-milestone promises.

## Architecture

- **Runtime:** TypeScript, fixed-step simulation with bounded catch-up, explicit lifecycle and diagnostics.
- **Rendering:** feature probes for WebGPU and WebGL2; begin with a tiny reference scene and compare before selecting a renderer. Keep renderer behind an interface.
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
| 3D rendering | Not selected | Benchmark tiny scene on mature candidates, desktop/mobile |
| Open-world streaming | Planned | Test chunk residency, memory, and hitch budgets |
| Photorealism | Long-term | Visual quality target paired with device-specific frame budgets |

## Milestones

1. **Foundation:** runtime loop, capability probes, lifecycle contracts, instrumentation, and small playable scene.
2. **Renderer decision (in progress):** `benchmark.html` compares the same 1,000 moving sprites on Canvas 2D and WebGL2. WebGPU is a separate clear/triangle submission baseline and its timings are not comparable yet. Run on physical desktop and mobile browsers, then compare a matched scene in mature candidates such as Three.js, Babylon.js, and PlayCanvas before choosing a dependency. Capture startup, frame time percentiles, memory, browser, and graphics adapter details.
3. **Reusable gameplay:** input, camera, entities, interaction, and replaceable physics adapter.
4. **World scale:** chunk streaming, LOD, culling, asset pipeline, and stress tests.
5. **Creation tools:** scene authoring and guided/AI-assisted workflows informed by user research.

## Validation and risks

Use deterministic unit tests for the clock and lifecycle contracts, plus a browser smoke test for input/rendering and capability reporting. Record browser, device, and whether graphics are physical or software/virtual. The benchmark currently lacks GPU timing queries, memory measurement, matched WebGPU sprite workload, mobile measurements, and mature-engine comparison. Risk: WebGPU availability varies; WebGL2 fallback and graceful capability reporting are required. Risk: “any game” and photorealistic open worlds can expand scope; each milestone needs a bounded reference scene and numeric budgets.
