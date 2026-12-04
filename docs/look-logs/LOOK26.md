# Look 26: clear water to ~6 m, no bands or seams; crest glow, aqua caustics, lacy shore foam, real rocks and weed

Backup: `_backup-pre-look26/` (env.js, look.js, terrain.js). On top of v36. Physics untouched.

## Clarity and seams
- Absorption 0.45/0.085/0.13 → 0.55/0.055/0.065 per m (Grant): lakebed readable to ~6 m.
- Clear shallows: absorption eased in over the first ~1.5 m by an exponential (`shallowClear 0.7`), no threshold.
- Deep colour settles exponentially past 6 m (was a 6–24 m smoothstep band).
- F0 0.045 → 0.02, exponent 5 (Grant; v36 had brought back 0.045).
- Grazing bands: Fresnel and the mirror ray use a normal eased 60 % toward the macro wave normal at grazing angles.
- Diagonal blocks:
  - DEM shoreline quads' lake corners now sink below the channel when the bed mesh is on, so they no longer cut through the bed at −2.1 m.
  - Lakebed patches, edge breakup, pebbles, tufts, sandbars, depth jitter and shoals use gradient noise (value-noise grid squares gone).
  - Weed-bed shore-angle bins removed (they jumped across the shore field's ridges and at the wrap); two fixed frames blended by a slow world-space weight.
  - v36 anti-tiling octaves and capillary noise: value noise → gradient noise.
  - Shore-field edge blend 0.02 → 0.1.
- Refraction edges: bend scaled down on steep normals, 30 % unbent sample mixed in, soft brightness floor on the bed; caustics ease off under steep ripples.

## Crest glow, caustics, foam, rocks
- Crest SSS: `pow(dot(V, normalize(-L + N·0.6)), 3) · clamp(y·2.5 + 0.3)` × vec3(0.05, 0.42, 0.40), near 600 m.
- Troughs #072233 → #072c3d.
- Caustics: domain-warped, counter-scrolling Worley layers, aqua #6be8d4 tint, exp(−0.35·depth), to 6 m.
- Lacy shore foam: two Worley webs gated by fBM, where < 0.4 m deep; wet edge sand #8f7a58.
- Crest whitecaps: smoothstep(0.55, 0.85, slope / 0.35) on crests in wind cells (no Jacobian in this wave model; ripple slope stands in).
- Grazing distant reflections lean to slate-blue #7ba1b8 (up to 55 %).
- Geometry (terrain.js, high tier with the bed mesh): ~730 low-poly rocks (20 tris) in 150 clusters and ~1700 weed tufts (#243829, 10 tris) in 110 beds, 0.5–5 m deep, tops ≥ 0.3 m under the surface, 2 instanced draw calls, in the refraction pre-pass.

GPU look unverified here.
