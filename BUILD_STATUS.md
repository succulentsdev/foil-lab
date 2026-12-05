# BUILD_STATUS — Dreaming River "Hyper-Real Stylized" overhaul

Branch: `claude/dreaming-river-raft` (live site deploys `claude/dreaming-river`). No build step: the game ships as ES
modules, so "build green" = `node --check` on every changed module + `tests/_river.mjs` + `tests/_fantasy_maps.mjs`
+ a headless Chrome render with no shader / page errors.

- [x] **M1** Review & QA pathway + HUD cleanup — `src/maps/fantasy/runtime.js`
  - Voyage panel moved bottom-right (collapsed on screens < 760 px); the biome badge keeps top-left, Menu bottom-left.
  - Review Mode folder: 10 hero bookmarks (pause at a clear vantage), visual tier switcher (mobile / stylized-high /
    ultra-cinematic — reloads, since modules bake their tier; `?vx=` keeps your place), isolate current biome,
    diagnostics (FPS · draw calls · triangles · tier · pixel ratio, in the panel's title bar: never overlaps; on by
    default on mobile, `?diag=1` elsewhere; totals read after the frame renders).
- [x] **M2** Cinematic HDR pipeline, lens/film finish, dynamic IBL — `src/maps/fantasy/trip.js`, `runtime.js`
  - Already in place (ultra tier, kept): HalfFloat HDR composer, selective HDR bloom (threshold just above 1.0),
    ACES in the materials with per-biome exposure, sky→scene PMREM IBL baked per biome and re-baked as a crossing blends.
  - Added to the desktop trip pass (high + ultra; never mobile): corner-weighted lens dispersion (0.0015, up to 0.003
    on a crossing), per-biome split-tone (shadows → the biome's zenith, highlights → its sun; luminance-normalised,
    clamped 0.6–1.5, 14% mix), 2% animated film grain + ½-LSB dither against sky banding.
- [x] **M3** Volumetric atmosphere + physical-stylized water — `src/maps/fantasy/raft.js`, `runtime.js`
  - Already in place (kept): stylized 4-stop fog ramp + height mist + warm sun in-scatter (core.js FOG_GLSL STYLIZED),
    ultra height fog, god-ray shafts on Canopy / Lotus / Mirage / Trench (their atmosphere `shafts`), ultra depth
    pre-pass → contact foam + Beer-Lambert shallows, water detail-normal chop (all tiers) + ultra micro-normal octaves,
    water iridescence / caustics glow modes.
  - Added: raft grounding — a foam skirt on the water round both pontoons with speed-scaled wake streaks behind each
    hull, tinted with the biome's foam colour (the ultra hull froth follows the hidden Hobie's hulls, so it also trails
    the raft). The raft has no sail, so sailcloth SSS does not apply; its pennant is cloth-lit.
- [x] **M4** Organic geometry library + material realism — `organicGeometry.js` (new), `setpieces.js`, `cloud-sea.js`, `materials.js`, `runtime.js`
  - organicGeometry.js: createCraggySpireGeometry, createNaturalArchGeometry (never narrower than CORRIDOR_CLEARANCE
    = 14 m), createFloatingIslandGeometry, createTabularIcebergGeometry, createFissureRingGeometry — seeded 3D fbm
    displacement, flat-shaded (creased), merge-ready.
  - Replaced: every torus arch / portal arch → natural arches; Caldera basalt → multi-tier craggy spires with magma
    fissures at the waterline, volcano → jagged caldera rim round a glowing crater; Antarctic spikes + cyan rings →
    tabular icebergs and an ice shelf; Trench ribcage + spine tube → three wide, high basalt sea-arches set well back;
    Sky Islands inverted cones → terraced floating islands (set pieces + the Cloud Sea's far horizon), the horizon's
    horn "picket fence" → soft cloud-banked mesas on a smooth ridge profile; two scrolling billow planes over the
    cloud surface; Coral's glowing ring portal → a sculpted coral arch.
  - Materials: wet band (rock darkens 38% within 1.5 m of its water line, every fx prop, lone maps too); thin-film
    iridescence (IRID) on Salt Flats crystals and coral; ICE (backlit rim) on icebergs; glowing VEINS through the
    Trench / Caldera basalt; matte rock range 0.82–0.95. Trench water calmed (chop ×0.4, spec ×0.5, mirror ×0.5).
  - Not done: Astral Coral's own underwater coral tufts (map scatter) were left as they are.
- [x] **M5** Biome separation, active culling, mobile/desktop scaling — `voyage.js`, `runtime.js`, `materials.js`, `setpieces.js`, `quality.js`, `tests/_river.mjs`
  - Strict active window: the current biome only; the next from ~130 m before its boundary (before the crossfade
    starts), the previous until 20 m past the transition. Others are hidden and their updates, particles and gorge
    segments paused. Measured in the ride test: ≤ 2 worlds placed (was 3).
  - Bleed-through: props sink 6 m below their own water line and dissolve organically (fbm) over a biome's last 55 m —
    no slope walls, no cut line. Verified: no Canopy hill over the Megacity, no Megacity skyline behind the Salt Flats.
  - Mobile: pixel ratio capped 1.25 (start 1.1, floor 0.85); particles ×0.35 (−65%); trip pass / bloom / depth
    pre-pass / planar mirror already never built on mobile.
  - Draw calls: set pieces merged per material — 266 → 54 for all ten biomes (~27 → ~5 a biome). Headless phone
    readout (SwiftShader, so fps is not meaningful): 80–86 draw calls, 410–550 k triangles per frame.
  - Final verification: `node --check` on every module, `tests/_river.mjs` OK, `tests/_fantasy_maps.mjs` OK, headless
    renders on mobile / stylized-high / ultra with no shader or page errors.

## Notes / fallbacks
- No build step exists (ES modules served as-is), so "build green" is the checks above.
- Tier switching reloads the page (modules bake their tier in when built); `?vx=` restores your place.
- Real-device FPS still needs measuring on an iPhone: the diagnostics readout is on by default on mobile.
- Astral Coral's own underwater tufts were not re-scattered.
