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

The renderer is selected through a contract and can be replaced without changing scenes or gameplay systems. Canvas 2D is the current working backend. WebGPU and WebGL2 candidates must pass initialization before selection. Capability presence alone does not prove that an adapter or context is usable.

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

## Renderer decision rules

Compare equivalent workloads on the same browser and device. Record initialization and shader warmup, median and tail CPU/GPU frame time, memory, visual output, and feature gaps. Do not choose from average FPS alone. Keep a fallback backend and document unsupported features. Compare Wilder against PlayCanvas and Babylon.js as complete-engine workflow candidates, and Three.js as a flexible rendering baseline. Avoid recreating mature features until a specific Wilder requirement justifies it.

## Current limits

The first runtime contracts and Canvas 2D adapter are implemented. There are no 3D renderer adapters, editor, asset loader, input service, physics integration, or saved scene format yet. Renderer benchmark measurements from virtualized or throttled browsers are wiring checks only.
