# Wilder Reality Lab

## Cedar Court v1

Serve the repository over HTTP and open [reality.html](../reality.html). One scene unit is one metre. The site spans −50 to +50 on X and Z, with Y up. It is an original synthetic scene for testing scale, materials, motion and browser performance. It has no surveyed counterpart.

The street is 8 m wide with two 2 m sidewalks. The pavilion has an 18 × 12 m roof. The pool measures 10 × 8 m between coping centres. The parked car is a static model. The pedestrian uses two 45 cm segments per leg, a one-second stride and a walking speed of 1.28 m/s. The pedestrian wraps at the ends of the path. The foliage is instanced and seeded. Static geometry is grouped by finish. Water uses the existing sky reflection shader and an assumed depth. Glazing is opaque and reflective. The pedestrian is a jointed mannequin.

### Reproduce a comparison

1. Choose a view and light, then reset time. Save the canvas PNG. Each view uses a 36 mm wide sensor cropped to 16:9. The focal length is in millimetres. Camera position, target and vertical FOV are included in the performance JSON. Angles are in degrees.
2. Match the camera and lighting in an offline renderer or register a photograph to the same frame. Use opaque sRGB images. Correct lens distortion and crop to 16:9 before import. The lab does no automatic registration. The three light settings use an approximate sun model.
3. Select the local image and move Reveal to inspect edges, contact shadows, reflections and silhouettes. The image stays in the browser. Changing view or light, playing or benchmarking clears the reference.
4. Record the displayed root mean square error of linear relative luminance, sampled at 512 × 288. The metric decodes sRGB and weights RGB by 0.2126, 0.7152 and 0.0722. Zero indicates equal sampled luminance. Different hues can still score zero. Framing and exposure differences can dominate the result. Use matched inputs and inspect visually.

### Collect device evidence

Select **Measure 120 frames**. Keep the tab visible and window size stable. The lab advances simulation by 1/60 s per frame, warms up for 12 frames, then measures 120 animation-frame intervals at fixed scale. Each run starts at the same scene time. The JSON includes raw intervals, median and p95 milliseconds, average FPS, browser, renderer string, software heuristic, render dimensions, camera, atmosphere and render stats. These intervals include browser scheduling and refresh limits. The renderer's last GPU timer sample is separate.

Record device model, OS, power mode, refresh rate, browser version, build commit and thermal conditions alongside the JSON. Verify the active adapter independently. Compare at least three runs under equivalent conditions and retain the raw files. Compare like resolutions, light, view and shadow settings. Report 4K only for a measured 3840 × 2160 drawing buffer. The current page fits the viewport and caps device pixel ratio at two. Short samples do not establish sustained throughput. Use longer device tests to check heat, memory and recovery. SwiftShader only checks browser integration.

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

Run `node tools/compare-reality.js baseline.json candidate.json 10` on two exported reports from the same device. The tool recalculates p95 from the raw intervals. Exit code 1 flags a p95 increase above the supplied percentage (default 10). Exit code 2 indicates invalid input or mismatched recorded context. The threshold is a starting point for investigation. Confirm any regression across repeated runs. Browser identification strings may mask hardware differences.
