---
name: water-and-shaders
description: Pipeline lock and CPU/GPU wave sync rules for water, shaders and Shader Graph. Read before editing shaders or buoyancy/ride-height code.
---

# Water & Shaders

## Pipeline Lock
- Detect the pipeline from `Packages/manifest.json` (`com.unity.render-pipelines.universal` = URP, `...high-definition` = HDRP) in the Unity project root (`unity/FoilLab` here; the project's `Packages/` is created by Unity, not tracked in git yet).
- Declared target for this project: **Unity 6 LTS, URP**. Confirm against the manifest once it exists.
- Lock all shader / Shader Graph work to that pipeline: URP `Lit`/`Unlit` includes, `UniversalPipeline` tags, no HDRP nodes or `HDRP/*` shaders.

## CPU/GPU Wave Sync
- Any buoyancy or hydrofoil ride-height script must query the exact same wave height/normal function (Gerstner or FFT parameters) that the water shader renders.
- Keep one source of truth for wave parameters (a ScriptableObject or shared constants block) fed to both the material and the C# sampler. Never duplicate numbers by hand.
- When wave parameters or time handling change in the shader, update the C# sampler in the same change and verify height parity at several sample points.
