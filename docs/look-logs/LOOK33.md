# Look 33: seamless water depth, shoreline weed beds, fuller kelp, midday light

Nothing in this pass is verified on a GPU. Shaders parse (GLSL scan baseline 46 unchanged; sky, kelp, rock and fish
shaders parsed on their own) and the node test suite passes. Physics, boat dynamics and cameras are untouched.

## Water (env.js, LOOK.depthWater)
- Depth curves are exponentials only: shallow tint → #0c8f8a (1 − e^(−0.30 d)) → #04395e (1 − e^(−0.10 d)).
- Transmittance exp(−d · [0.40, 0.065, 0.038]); scatter strength 1 − e^(−0.22 d); volume = bed·T + scatter·strength.
- Caustics tinted (1.0, 0.96, 0.82), 65 % weaker over dark weed (bed-brightness ratio), soft tail to 14 m.
- The water's old painted bed stays gated off (LB_PAINT 0).
- Possible seam left: the "no bed hit" switch (past) is still binary.

## Lakebed (terrain.js, weedMask.js, LOOK.lakebed)
- Sand: #d9c193 over 0 to −3.5 m, then #b59f7a, then silt, all exponential ramps (shader and vertex colours).
- Weed beds stretched along the shore; edge smoothstep(0.32, 0.75, mask) · (0.4 + 0.6 · ~3 m dapple).
- Inside the beds: #2b3821 / #4d5428 with sand (#b59f7a) patches; ripples fade out inside the beds.

## Kelp and rocks (underwaterLife.js, LOOK.underwaterLife)
- 1100 tufts in clusters of 4–9 within 1.6 m, ~2.2x wider, mostly 0.5–3.5 m, some on bed edges; only on painted cover > 0.4.
- Four root → tip palettes per cluster: 45 % #2f5c2e→#5c8c3a, 25 % #6e521e→#c49430, 15 % #6b2e1e→#b55632, 15 % #4d7a29→#94bd3c.
- Tips stay ≥ 0.27 m under the surface (wider tufts clamped for tilt). 72 tris per tuft (~79k).
- Rocks: one 0.5–1.2 m boulder per cluster (+25 % more), cobbles 0.15–0.4 m, 0.4–2.5 m deep, #9e937d / #787565.

## Lighting (atmosphere.js, shadows.js, assetLoader.js, LOOK)
- Sky: turbidity 2.0, rayleigh 2.2, mie 0.003, g 0.82, sun 52°; PMREM re-baked from the sky scene (fromScene).
- Cirrus: anisotropic fBM layer at 7000 m, white, alpha-blended under the cumulus, in the dome and the IBL bake.
- Sun #fff7e8 at 4.2; hemisphere #4da6ff / #c4a878 at 0.45 (no AmbientLight exists).
- Shadows: PCFSoft; shoreline cascade ±180 m, 4096² where the GPU allows, bias −0.0004, normalBias 0.03;
  boat map stays ±5.2 m at 2048² with normalBias 0.03.
- FogExp2 3.5e-4 in #cce8ff; AgX, exposure 1.12. A dropped-in day HDRI is scaled ×0.85.
- The water's Fresnel sky already samples the baked PMREM, so it picks up the new sky and cirrus.
