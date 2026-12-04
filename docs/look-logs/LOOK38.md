# Look 38: crisp water, caustics back, no dot grid, no sawtooth, no curved seam

Brief from Grant (15:48), after comparing the website build with an older one.

Scope: `refractiveWater.js` and the lakebed/terrain ground shader, plus `look.js` data. Nothing in physics, the boat, wave geometry or the cameras was changed.

Checked in the browser (localhost, `?water=refractive`, RTX 3080) at three views: overhead at 55 m, high at 160 m and the normal follow camera.

## Why the website build looked worse
1. **No caustics.**
   - In `?water=refractive` mode, app.js turns env.js's water off in the near pass.
   - env.js's water is what drew the sunlit caustic lace on the bed.
   - refractiveWater.js never drew caustics, and its `addCaustics` export is unused.
2. **Look 37's 5-tap blur and haze veil.** Together they muddied the bed.
3. **A dot grid over the shallows.** The ripple normal map (app.js) is 7 sines with integer frequencies, so it repeats on an exact lattice. Two things turned that lattice into dots:
   - The sun glints lit every lattice peak.
   - The shoreline swash foam thresholded the same lattice. It also covered everything under 0.35 m of water, which is about 19 m of the gentle look 37 shelf.
4. **A sawtooth wet-sand band.** The shore field stores whole metres on 4 m texels, clamped to 0 on the water side. The 1–2 m wet-band contours therefore stair-stepped along the texel grid.
5. **The curved seam.**
   - From 280 m out (`farCam.near`), the far pass draws env.js's water into the same depth buffer first.
   - That water has no depth model, so it is a flat deep body even over the 5 m shelf.
   - It hides the bed and the refractive water past 280 m, which shows as a circle around the camera. Look 37's unmatched colours made the line stronger.

## Changes
### refractiveWater.js
- Single refraction sample again: the blur and the haze are removed.
- `refracted` = bed·T + volume·(1 − T).
- `uAbsorb` is (0.55, 0.125, 0.155).
- Colours: shallow #1a7052, mid #09736b, deep #032b45.
- Volume ramps are back to look 35/36: 0.24, 0.085, and full `distDarken`. These equal env.js `dwVolume`.
- **Caustics.** env.js's dual-layer drifting Worley lace is ported into this shader.
  - Settings: scale 0.68, speed 0.5, width 0.22, mean 0.2, contrast 0.9, strength 1.62, warm tint (1, 0.95, 0.82), and ±0.015 chromatic dispersion.
  - They sit on the bed point reconstructed from the depth buffer.
  - They fade with depth (exp(−0.28 d), gone by 14 m) and with distance (gone by 140 m), and need the sun above the horizon.
  - The new uniform is `uCausticStrength`.
- **Ripple normals.**
  - A slow ~90 m domain warp.
  - A third layer at an incommensurate scale (0.3719 m⁻¹, rotated 71°).
  - Weights 0.8 / 0.6 / 0.45.
  - The result is quasi-periodic, so the dot lattice and straight banding are gone.
- **Foam:**
  - The noise source is two incommensurate samples.
  - `uFoamWidth` is 0.12, down from 0.35.
  - `thick` is broken with ±9 cm of world noise before every threshold.
  - `edgeAlpha` is `smoothstep(0, 0.18, thickN)`.
- **Far fade.** Between 150 and 270 m from the camera, bed transmission goes to 0 and the volume to the deep colour. The hand-off to env.js's far water at 280 m no longer shows.

### terrain.js (ground/lakebed FS)
- The wet bands use `gLs`: the mean of 4 shore-field taps at ±0.75 texel of (inland − offshore), so the signed distance is smooth through the waterline.
- ±0.45 m of noise at ~11 m and ±0.35 m at ~3 m is added on top.

### look.js
- `depthWater` absorption and colours mirror refractiveWater.js again, so near and far water are one body. This also changes the default (non-refractive) water.
- Submerged sand is #a89268 (was #9c8862) for `floor.shore`, `floor.shallow`, `floor.weedSand` and `paleSand`.
- Sand ripple contrast is 0.05 (was 0.08) and height 0.02 m (was 0.03).

## Not changed / found
- The dot grid was never in the sand. With the water hidden, the bed is clean. The lakebed does not receive shadows (`receiveShadow = false`), so shadow acne was not the cause.
- **PERF01's tree culling is no longer in the code.**
  - There is no `LOOK.perf` in look.js, so terrain.js builds 33.5k trees plus 40k ridge trees.
  - That is 3.35 M triangles, against PERF01's 0.89 M.
  - It probably came back with a later pass.
