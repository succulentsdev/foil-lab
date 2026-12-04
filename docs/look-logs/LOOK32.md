# Look 32: lakebed floor, kelp tufts, granite cobbles, and the missing-water fix

## Missing water in v42 (fixed)
- Cause: look 31's `dwDeep()` (inside `DW_GLSL`) reads `vWorld`, but the water fragment shader declared
  `varying vec3 vWorld` a few lines *after* `${DW_GLSL}`. GLSL needs a declaration before use, so the water
  shader failed to compile on the GPU and the water surface wasn't drawn. The node parser our shader checks
  use accepts use-before-declare, so the tests passed.
- Fix: `vWorld` is now declared just before `${DW_GLSL}` (env.js).
- New check (tests/_glsl.mjs, tests/_terr_test.mjs): flags any uniform / varying used above its declaration.
  It flags v42's water shader and passes now.

## Lakebed floor (terrain.js FS_GROUND, under water; LOOK.lakebed.floor)
- Shared `weedMask(xz, depth)` (new weedMask.js): domain-warped fBM stretched along one axis, mixed with a band
  that follows the depth contours (beds run roughly parallel to the shore, sandy lanes between). The same code
  in GLSL and JS; integer lattice hash, so GPU and CPU agree.
- Depth gradient: shore sand #d6c29f → submerged sand #b59f7a (0.2–0.9 m) with grain noise and a few pebbles
  (0.2–4 m) → cool olive silt #2d3b38 over 5–9 m. The bed mesh's vertex colours follow the same gradient.
- Weed floor: weedMask > 0.45 in 0.6–6.5 m: #283b26 mottled with #3d5432 and a little brown.
- Ripples on the sand lanes: sin(x·3.5 + z·2.0 + fbm(xz·0.4)·5): colour ±8 %, normal from the analytic slope
  (3 cm height), faded before they alias, gone in the silt (high tier normal; low tier colour only).
- The water shader's older painted bed (look 16–26 ripples / weed patches) is off (`floor.waterPaint: false`),
  and its minimum bed brightness drops 0.45 → 0.05 × sunlit sand (it lifted dark weed back to sand).

## Kelp (underwaterLife.js; LOOK.underwaterLife.kelp)
- 850 tufts of 6 arched ribbons (0.18–0.26 m wide, 6 segments, 72 tris), fanning from one root, tapered to a
  rounded point; 0.8–2.2 m tall, 0.7–6.3 m deep, only where weedMask > 0.52.
- Colour: root #1e331f → emerald #4a8f45 → tip (emerald, #8fa33b or #b57a36). Roughness 0.75, double-sided,
  look 31's sway pinned at the root.
- Placement reads the drawn bed mesh's own triangles (meshDepthAt), so roots sit on it.

## Rocks
- ~70 clusters of 3–5 (one boulder, the rest cobbles), 0.3–3.5 m, ~60 % along weed-bed edges, none inside beds.
- Palette #8c857b #6e6a63 #9c9282 #525e46; y × 0.45–0.65; 35 % of each rock's height below the bed.

## Cost (high tier only)
- Underwater meshes: ~85k tris (kelp ~61k, rocks ~22k, fish ~1.6k), was ~41.7k; still 3 instanced draws per pass.
- The bed shader adds the mask (5 fBM) and ripples per pixel under water, near the camera only.
