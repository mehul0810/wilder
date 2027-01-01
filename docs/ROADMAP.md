# Cedar Court v6 · four-phase implementation review

[Reality Lab](../reality.html) exercises a synthetic 100 × 100 m site. The table separates working features from remaining engineering and evidence. The scene is experimental. No physical-device performance or photographic match has been established.

## 1. Rendering

| Priority | Available now | Remaining work |
| --- | --- | --- |
| 1. Glass | Gallery shows the furnished interior. WebGL2 samples opaque color and depth using IOR, thickness and tint. | Resolve overlapping layers, measure refraction against calibrated glass and handle off-screen objects. |
| 2. Reflections | Glass traces up to 18 screen-space samples with environment fallback. Pool retains planar reflection on WebGL2. | Rough reflection filtering and local probes for missing geometry. |
| 3. Temporal AA | Walking camera exercises jitter, reprojection and neighborhood clamping. Glass, water and deforming meshes reject stale background or rigid motion. | Accurate per-vertex motion and measured ghosting tests. |
| 4. Temporal upscaling | Temporal 1.5× shades at two thirds of each output dimension with full-size history. Unsupported targets fall back to native FXAA. | Test reconstruction quality and sustained cost on device at 4K output. |
| 5. Indirect light | Sun bounce combines a reflective shadow map with a four-patch pavilion estimate for diffuse bounces two through four. It updates with sun direction. | The probe uses fixed exposure factors. Dynamic visibility, spatial variation and general scene baking remain open. |
| 6. Materials | Scalar glTF extension inputs drive glass, clearcoat, sheen and anisotropic highlight approximations. | Extension textures, directional tangent-space anisotropy and calibrated skin scattering. |

## 2. GPU scaling

| Priority | Available now | Remaining work |
| --- | --- | --- |
| 7. Backend coverage | [WebGPU comparison](../reality.html?backend=webgpu) shares assets, animation, weather state, wetness, snow cover and clearcoat. It blends glass in linear HDR. | Match WebGL2 refraction, temporal modes, indirect light and particles. Compare matched frames across browsers. |
| 8. Geometry streaming | District drive streams building detail while moving, replacing each lot after upload. Nearby lots add projecting floors, awnings and railings. | Meshlet hierarchies, screen-error selection and transition smoothing. |
| 9. Texture streaming | Each lot owns a generated 32, 64 or 128 pixel facade with a solid fallback. | GPU page tables, tiled mip residency and sample feedback for large source textures. |
| 10. Visibility | WebGPU compute compacts balcony posts and vegetation for indirect draws. Static building bounds enter the spatial index. | Hierarchical depth occlusion and measured savings on dense scenes. |
| 11. Resource budgets | A 640 KiB estimate reserves coarse lots first and releases old scene entries, mesh buffers and maps on view changes. | Track peak CPU and GPU allocations including temporary decodes, driver padding, shadow maps and history separately. |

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
| 17. Animation | Joint hierarchy, inverse bind matrices, blended local poses, CPU skinning of the jacket and dynamic vertex uploads on both backends. | Import glTF skins and clips, GPU deformation, foot locking and motion matching. |
| 18. People | Walking mannequin has separate eyes, nose, neck and a skin lighting approximation. | Anatomical character assets, expressions, hair, gaze and reference motion. |
| 19. Physics | Fixed-step suspension, braking, buoyancy and a pinned fabric strip with distance constraints. | Tire forces, full cloth mesh, collision response and measured physical tolerances. |
| 20. Persistent world | Save and restore one resident, a signal-controlled vehicle, weather accumulation, banner and buoy state locally. | Navigation, agent interactions, population scaling, ecology and save migrations. |

## Verification

Run `npm run check` and `npm test`. The tests cover resource eviction, replay, constrained motion, optical inputs, diffuse transfer, temporal buffers and report compatibility. Follow [the device protocol](REALITY.md) for capture and timing. Record the build, hardware, browser, thermals, actual dimensions and backend with every performance result.

The v6 recovery checks passed on Linux Chromium using SwiftShader at 244 × 137. Both backends kept the simulation clock, restored the 20 lots, evicted and reloaded the district and produced a nonblank Gallery image. The WebGL2 run included a forced context loss during measurement. The WebGPU run cancelled measurement and then destroyed the device. A separate 120-frame WebGPU export passed the comparator against itself. Physical-device and cross-browser qualification remain open.

The v5 captures below used Linux Chromium with SwiftShader at 395 × 222. WebGL2 exercised Street, Gallery, rain, 263 × 148 temporal input and world restoration. WebGPU was checked through Save PNG because browser screenshots of its canvas appeared blank on this software setup. These checks establish integration only.

| WebGL2 Gallery | WebGPU Gallery |
| --- | --- |
| ![Refracted windows and lounge](images/cedar-v5-gallery.png) | ![Blended windows and lounge](images/cedar-v5-webgpu.png) |
