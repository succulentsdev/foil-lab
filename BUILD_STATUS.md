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
- [ ] **M4** Organic geometry library + material realism
- [ ] **M5** Biome separation, active culling, mobile/desktop scaling
