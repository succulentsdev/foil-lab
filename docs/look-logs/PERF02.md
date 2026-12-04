# Perf 02: boot time (measured 2026-11-30, built-in browser, `?water=refractive`, 'high')

First paint: **15.7–23 s**. Where it goes:

| Cost | Time | How it was measured |
|---|---|---|
| `env_water` shader compile (95 KB fragment shader, 1,569 lines) | **~9 s per compile** | fresh renderer, each material rendered alone |
| `env_water` compiled **3 times** with different defines | ×3 (partly overlapped by parallel compile) | `renderer.info.programs`: 3 `env_water` programs |
| All other shaders together (80 materials) | ~6 s (terrain.far 1.2 s, landmarks.shore 1.1 s, sky 0.4 s, rest 0.1–0.2 s each) | same |
| terrain.js CPU build (heightmaps, shore field, 52 k trees, ridge forest) | ~2.0 s, already split into yielding steps | `createTerrain()` timed in page |
| Downloads (heightmaps, trees json, modules) | < 0.3 s on localhost | resource timing |

## Why `env_water` compiles three times

The program cache key changes after the first render:
1. First: `USE_PLANAR`, no env map.
2. Then: `USE_PLANAR` + `USE_ATM_ENV` + `ENVMAP_TYPE_CUBE_UV`/`CUBEUV_*`, added when the atmosphere env map arrives (env.js ~line 2569).
3. Then: `USE_PLANAR` removed, because the frame-rate guard dropped the planar reflection (`perf.dropped: ['planar']`, app.js ~line 1127; env.js `setPlanarDefine`).

Each define change sets `waterMat.needsUpdate`, so the 9 s compile runs again. `USE_REFR` toggling (env.js ~2788) can add a fourth.

## Fix, in order of payoff

1. **Compile the water once.** Decide the final define set before the first render:
   - Set `USE_ATM_ENV` and the `CUBEUV_*` defines up front. The cube-UV texel sizes are fixed by the PMREM size, so the values are known before the env map exists. Bind a 1×1 placeholder env until the real one is ready.
   - Don't start with `USE_PLANAR` on tiers where the guard usually drops it, or keep the define and switch planar with a uniform (`uPlanarOn`) instead of a define. That's a branch instead of a recompile.
   - Same for `USE_REFR`: use a uniform, not a define.
   - Expected saving: **~9–18 s**.
2. **Don't freeze while compiling.** Call `await renderer.compileAsync(scene, camera)` (three r158+, uses `KHR_parallel_shader_compile`, which this GPU has) behind the veil, before the first `render()`. The veil spinner keeps animating and all programs compile in parallel.
3. **Make `env_water` cheaper to compile.** ANGLE on Windows turns loops that call heavy functions into huge HLSL. The `for (i < NW)` wave loops calling `waveDisp`/`waveNormal`, and the 3×3 neighbourhood loops, are the usual suspects. Smaller `NW` on 'low', or moving per-wave work to a texture, cuts compile time on every load.
4. **Baked map bundle (terrain/trees/buildings as GLB): at most ~2 s saved.** That's worth doing later for the art pipeline (real buildings, lidar trees), not for boot time.
