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
- [ ] **M2** Cinematic HDR pipeline, lens/film finish, dynamic IBL (desktop ultra)
- [ ] **M3** Volumetric atmosphere + physical-stylized water
- [ ] **M4** Organic geometry library + material realism
- [ ] **M5** Biome separation, active culling, mobile/desktop scaling
