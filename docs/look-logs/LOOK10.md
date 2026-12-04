# Look pass 10: finish and performance

Tunables: `LOOK.bloom`, `LOOK.grade`, `LOOK.vignette`, `LOOK.adaptive` in look.js. three's EffectComposer only (no new libraries).

## Changes
- **Bloom (post.js):** values now come from `LOOK.bloom`: day threshold 0.92, knee 0.06, strength 0.28, radius 0.35; night threshold 0.62, strength 0.34, radius 0.5. The high threshold should keep the sky, foam and sails out and let glints, nav lights, lamps and windows bloom.
- **Colour grade:** lift / gamma / gain + saturation per time of day (`LOOK.grade.day` warm highlights and slightly cool shadows, `LOOK.grade.night` cool-blue), applied in display space inside the existing final output draw, so there is no extra pass or render target.
- **Vignette:** darkness 0.2, offset 1.05, same draw.
- **Anti-aliasing:** unchanged: the high tier already renders through a 4× MSAA target. No SMAA added.
- **Adaptive resolution (app.js):** if frames run over `budgetMs` (≈18 ms) for `holdS` 2 s, the pixel ratio steps down by 0.25 (floor 1). It steps back up after 8 s under budget, at most once every 10 s after a step down, so it doesn't see-saw. The existing frame-rate guard (drops the planar reflection) now only acts once resolution is at the floor. Off for ?view= screenshots, or with `opts.adaptive = false`.
- **Test update:** `_sky_post_test` now checks the bloom against `LOOK.bloom` instead of hard-coded 0.25s (its night check was already failing before this pass).

## Not done / limits
- The low tier still draws without post (no bloom, grade or vignette), as before, so `LOOK.bloom.lowScale` is unused. Giving phones half-resolution bloom would cost two float targets there.
- No AO (N8AO would be a new library; not added without asking).
- Leak check was a code read only: the env and sky PMREM targets, the planar and refraction targets are disposed before they're rebuilt, and resizes reuse the composer's targets. I couldn't run the 20-switch GPU memory test or record fps / draw calls for views A–D: there's no GPU browser here.
- The grade shader parses with the GLSL checker; nothing in this pass has been seen on a screen.
