# Look 39: water brief, Phase 1 and fix list 1–9

From Grant's `foil-lab-water-prompt.md` (16:16).

Decisions:
- Keep look 37's shelf curve.
- Do all nine fix-list items plus Phase 1 now.
- Edit the files directly and check with node tests. Nothing was looked at in a browser.

Every new tuning value is in the frozen `DAY_WATER_OPTICS` in **waterOptics.js**, each with a one-line comment.

## How the brief maps onto this code
- **The lakebed is a real mesh.** terrain.js draws it into env.js's refraction pre-pass, and the water reads it back through the depth buffer.
  - So `bedSample` (1.2) lives in **terrain.js's lakebed shader**. That is also where the kelp placement's weed mask already was.
  - The water shader does the looking-through: refraction, march, blur, absorption, caustics and shadows.
- **"Ray-march the bed heightfield" (1.3)** is a march of the refracted ray through the pre-pass depth buffer. The drawn bed, rocks, struts and hulls give the parallax.
- **The `?waterdebug` B view** shows the bed as drawn and lit, with no water. It is not raw unlit albedo.
- **Presets:** `?water=reef` (the default) or `?water=cda`. Any other `?water=` value, such as `refractive`, keeps the default.

## Files and functions
### waterOptics.js (new, no three.js)
- `DAY_WATER_OPTICS`: the two presets, plus refraction, blur, caustic, shadow, stripe, milkiness, foam, bed and bathymetry constants.
- `WATER_PRESET`, `WATER_DEBUG`: read from the URL.
- `bathyCurve` and `bathyDepth` moved here from terrain.js unchanged. terrain.js re-exports both. `bedDepth` is an alias.
- `bathyDepth` adds the brief's variation:
  - ±25 % of depth on 80 m and 33 m cells, so the drop-off edge wanders.
  - ±0.4 m humps on 11 m and 5 m cells over the shelf.
  - Both ease in from the waterline, so the shoreline does not move.
- `waterColorJS`: the JS twin of the shader's `woBody`, used by the tests.

### env.js
- **`DW_GLSL`:** `dwVolume` and the old `dwBody` are replaced by `woScatter`, `woSunY`, `woLit` and `woBody`:
  - `body = bed·Tb + scatter(d)·lit·(1 − Tv)`
  - `Tv = e^(−σ·Lv)`
  - `Tb = e^(−σ·(Lv + d/sunRefr.y))`
  - `dwBody(bed, d, vy)` keeps its signature for every caller, so the near and far water stay one body.
- **`GLSL_DAYWATER`:**
  - `lakeBody` is deleted.
  - `sunShadowR` and `wideShadowR` are new: shadow lookups with a filter radius.
- **`GLSL_WAVE_NORMAL` `waveNormal`, shading only:**
  - Short crests: each wave's slope varies ±45 % along its crest.
  - Components from 5 to 9 m lose up to 55 % of their share of the normal.
- **`WATER_FS` main, day branch:**
  - The whole lake is the physical body. The `shoal` stretch, `lakeBody`, look 03's painted shallow band and the pass 2 far weed mottling are deleted.
  - **Refraction:**
    - `refract(−V, macro + 60 % detail, 1/1.333)`.
    - High: a 5-step march plus one binary refine. Low: a flat plane at the measured depth.
    - Warp: `detail.xz × 0.06 × depth`, capped at 0.35 m.
  - **Bed depth blur (high):** 4 jittered taps on a rotated cross, 2 cm per metre of water path, at most 6 px. A tap that lands on something above the surface is rejected.
  - **Bed shadow (high):** looked up where the refracted sun ray leaves the surface.
    - The radius grows by 1.5 texels + 0.9 texel per metre of depth, at most 8 texels extra.
    - It darkens the bed's sunlit share (up to 85 %), never the reflection.
  - **Caustics:** new `woCauRidge` and `woCaustic`. They replace the Worley lace on the bed.
    - Two drifting ridged-noise layers, combined with `min()` and raised to a power.
    - Brightness 0.85× between filaments, up to 1.5× on them.
    - They blur and dim from 0.8 m and are gone by 6.5 m.
    - High has a ±1.5 % chroma split. Low uses one channel.
  - **Deep water:** the deep colour goes in under the reflection, × 0.6 × (1 − F), from 80 to 600 m out where the depth estimate passes 6 m. Look 22's far grazing silver is cut to 35 %.
  - **Milkiness:**
    - The crest SSS has no unlit 0.2 floor.
    - Per-facet sun brightening is at most 1.25× (was 1.55×).
    - Only 15 % of the bed sample is unbent (was 30 %).
  - The 6.1 m normal octave is kept at 0.6 weight.
  - **Wake foam:** the solid sheet fill is gone, the froth is × 0.35, and coverage is capped at 0.75.
  - **`?waterdebug`:** the uniform is `uWaterDebug`.
    - Depth shows white (0 m) to dark blue (30 m), and grey where nothing was measured.
    - Key B toggles to the bed with no water.
- `export const WATER_SHADERS` is new, for the test's parser check.

### terrain.js
- `FS_DECL` gains:
  - `terVor`: Voronoi distances F1 and F2, the cell id, and the vector to the nearest point.
  - `terRockPal`: tan, ochre, slate, blue-grey and rust.
- `FS_GROUND` lakebed (high only, after the weed floor):
  - **Rocks:**
    - Boulders and slabs on 4.5 m cells (65 % of cells) and cobbles on 1.05 m cells.
    - Rounded domes 0.5 m tall feed the normal, with dark cracks along the cell borders.
    - Cover is 55 % off rocky shores and 22 % off beaches.
  - **Clumps:**
    - Speckled weed and algae on 1.3 m noise over about 32 % of the shelf.
    - reef palette: olive, mustard and moss, plus 12 % rust and magenta.
    - cda palette: olive, brown and moss.
  - **Silt:** large dark patches on the floor past 10 m.
  - **Blur by depth:** each octave cross-fades to its average with the refracted view path.
    - Flecks and cracks fade over 0.8–4 m.
    - Cobbles over 3–8 m.
    - Boulders flatten by 10–18 m.

### look.js
- `underwaterLife` kelp, bush and coral counts are 0. This is fix 8 (floating weed); coral goes per the brief's realism note. Rocks and fish stay.

### tests/_water_optics.mjs (new)
- Prints the depth profile and the calibration table.
- Asserts the tolerance and that colour gets darker and bluer with depth.
- Parses four water shader variants through the GLSL parser when `three` and the parser are installed.

## Calibration
The brief's starting values could not reach its own table over a mid-tan bed. For example, reef at 2 m came out #4f9371 against #5fbfb0.

Two changes fixed that:
- A bed-lit glow on the in-scatter: shallow water over sunlit sand scatters more light, fading out by about 7–8 m.
- A refit of σ, the scatter colour and the deep colour.

Both presets now pass within 10 % per channel, or 5/255 on dark channels, and both get monotonically darker and bluer from 0.25 to 30 m.

| Preset | σ (R / G / B) | scatter | deep | glow | glow ends |
|---|---|---|---|---|---|
| reef | 0.47 / 0.169 / 0.252 | #16948d | #0d5e64 | ×4.08 | 7.8 m |
| cda | 0.598 / 0.164 / 0.244 | #167078 | #0f526b | ×5.33 | 7.2 m |

## Not verified (no GPU here)
- **Looks:** filament density, rock and clump sizes on screen, blur strength, shadow softness and the stripe reduction were all judged from the maths only.
- **GLSL:** both shader modules were loaded through a stub of three.js. Their generated GLSL has balanced brackets, no `undefined` or `NaN`, and functions declared before use. It was not run through a compiler or the parser; run `node _water_optics.mjs` locally for that.

## GLSL compile risks
1. **`uniform mat4 projectionMatrix;` in the water fragment shader.** three r160 declares it in the vertex prefix only. If your build also declares it in the fragment prefix, that is a redefinition error.
2. **`textureLod(uSceneDepth, …)` on the depth texture inside the march loop.** It is WebGL2-only, as is the existing refraction.
3. **terrain.js `terVor`**: a 9-cell loop called twice per bed pixel, on high only. Its cost on mobile GPUs is unmeasured; low skips it.
