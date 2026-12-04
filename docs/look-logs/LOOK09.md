# Look pass 09: night

Tunables: `LOOK.night` in look.js (new: `foamLight`; `moonGlitter` now means "night glint gain × (1 + this)").

## Changes
- **Moon light:** the night DirectionalLight takes `moonColor` (#b8c8ec) and `moonIntensity` 1.1 (was #c6d1e6 at 0.7). It still casts the boat shadow. The moon disc, halo and night sky bake were already there and follow the same direction.
- **Moon glitter:** night glint gain × 1.55 (`moonGlitter`).
- **Foam at night:** albedo `foamAlbedo` lit by the moon and sky, × `foamLight` 0.5 on the water and on the wake trails (was a flat slate colour that read as glowing). It should now sit well under the glitter and the shore lights.
- **Sails:** a faint floor of `sailFloor` × the cloth colour at night (shader term, off by day), so the stripes read as dim colours, not a black cutout. The fix list's moonlit transmission and moon rim stay.
- **Nav lights:** red and green now light the hull and nearby boat parts (two short-range point lights computed inside the boat's own shader, `navRange` m, `navIntensity`, no shadows), and tint the water around the bows. They are not scene PointLights, so no other material pays for them and switching day/night recompiles nothing.
- **Stars:** fade into the horizon between sin(elevation) `starsHorizonFade` 0.02 and 0.22 (was 2.5°–10°).
- **Day/night switch:** the canvas rises out of a quick dip to dark over `fadeTime` 0.6 s (CSS animation, nothing extra rendered), so the new sky, fog and environment map don't pop.

## Not done / limits
- `LOOK.night.rimColor` is not wired: the fix list's tuned moon rim (1.75×) stays as it is.
- Window brightness and warmth variation was done in pass 08; lamp/window glow is picked up by bloom in pass 10.
- Not checked on a GPU. GLSL parses (baseline 39/46 harness-only warnings); _boat_test, _boat_glsl, _boat_inv, _envtest, _intlit, _wake_test, _app_smoke, _app_ui pass.
