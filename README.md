# Wilder

Wilder explores a modular, AI-native, hardware-adaptive game engine for browser games. The long-term target is performant, photorealistic open-world simulation; the first goal is a compact, measurable browser foundation.

## Start

Serve this folder with any static HTTP server and open `index.html`. The reference scene uses Canvas 2D so it remains runnable without a rendering dependency. WebGPU/WebGL2 capability detection is exposed separately; it does not claim either backend is implemented.

## First milestone

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for runtime boundaries and design rules. See [docs/PLAN.md](docs/PLAN.md) for capability status and milestones.

The first gameplay APIs are in `src/input.js` and `src/camera.js`. The reference scene uses them through the scene system loop. Open [3d-demo.html](3d-demo.html) to see the early WebGL2 material study and renderer fallback.
