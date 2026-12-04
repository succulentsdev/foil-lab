# Look 37: Lake CdA turbidity, smoother 3-zone gradient, seamless bathymetry

Brief from Grant (15:38). Scope is `refractiveWater.js` and the lakebed bathymetry only. The hydrofoil physics, boat dynamics, wave geometry and cameras are unchanged.

## refractiveWater.js
- **Turbidity blur.** The single `tScene` sample is replaced by a 5-tap disc: the centre tap plus 4 diagonal taps.
  - Radius = `clamp(rThick · 0.00075, 0, 0.0042)` in UV, corrected for aspect ratio.
  - It reaches its full radius at about 5.6 m of water. At 1.2 m of water it is only 0.0009, so the shallows stay crisp.
  - Diagonal taps whose depth is in front of the water surface are rejected, so hulls, foils and crew never bleed into the bed.
- **Extinction.** `uAbsorb` is now (0.54, 0.135, 0.165), up from (0.46, 0.095, 0.125). The bed now fades out at about 6–8 m.
- **Palette:**

  | Zone | New | Was |
  |---|---|---|
  | Shallow | #286e4c | #2a6b48 |
  | Mid | #0c7a72 | #0a6e63 |
  | Deep | #053854 | #042c40 |

- **Gradient:**
  - `tMid` = 1 − e^(−0.22 t)
  - `tDeep` = 1 − e^(−0.075 t) + 0.35 · distDarken (was 0.24 / 0.085 / full distDarken)
- **Particulate veil.** haze = 1 − e^(−0.14 t), and refracted = mix(bed·T + vol·(1 − T), vol·1.08, haze·0.22).

## Bathymetry (terrain.js `bathyCurve` / `bathyDepth`, env.js `BATHY_GLSL`, look.js `lakebed.bathy`)
- **The seam.** In look 36 the shelf and the Hermite only met C¹ at 85 m. The curvature jumped about 7× there, and it jumped again at 205 m, where the Hermite stopped.
- **The new curve:**
  - p = 22 · (d/180)^1.85, landed on the 22 m channel by a soft minimum (k = 2.5 m), so there is no slope break at 180 m.
  - It is smooth everywhere past the waterline and monotone. Its maximum slope is 0.18 (look 36: 0.21).
  - The JS and GLSL copies agree to within 1e-9 m.

  | Distance (m) | Depth (m) | Look 36 (m) |
  |---|---|---|
  | 20 | 0.38 | 0.53 |
  | 40 | 1.36 | 1.35 |
  | 60 | 2.88 | 2.44 |
  | 85 | 5.49 | 4.20 |
  | 120 | 10.4 | 9.25 |
  | 150 | 15.5 | 15.3 |
  | 180 | 20.3 | 20.3 |
  | 200 | 21.7 | 21.9 |
- **Relief.** `bathyDepth` adds ±0.4 m of low-frequency 2D relief from two value-noise octaves, at about 90 m and 39 m.
  - It is eased in over the first 30 m from shore, so the waterline does not move.
  - The GLSL twin stays noise-free, as before; it only estimates depth from distance to shore.
- **Parameters.** The new `look.js` keys are `powReach` 180, `powExp` 1.85, `landK` 2.5, `lowNoise` 0.4 and `lowNoiseScale` 90. Setting `powReach: 0` restores the look 36 shelf.

## Side effects to watch
- The wave depth fade (under 0.5 m of water) now starts about 23 m from shore instead of about 19 m. The boat sails 36–55 m off, so physics should not notice.
- Underwater life (placed 0.4–4.5 m deep) now ends at about 77 m from shore instead of about 85 m.

## Checks
- `node --check` passes on all four files.
- A standalone numeric check confirmed the bathymetry curve values, its continuity, and that the JS and GLSL copies match.
- **Not run here:** the three.js test suite (`tests/_terr_test.mjs` etc.), because `three` and the glsl-parser are not installed in this environment. Run those locally.
