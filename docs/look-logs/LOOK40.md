# Look 40: spectral lake chop, lake optics, azure sky, glint-only bloom, freshwater reef, lacy wake

Grant's 16:41 plan, with the four reference photos (16:43) and two shots of the current water (16:43).

Playbooks read first, from the `threejs-*` folders in this project:
- spectral-ocean (with `horizon-and-slope-optics.md`, the cascade reference and `ocean-spectrum-check.mjs`)
- water-optics (with `water-surface-system.md` and `photoreal-water.md`)
- lighting-and-gi (with `sun-sky-and-hdri-lighting.md`)
- atmosphere-aerial-perspective (with `sky-veil-and-participating-media.md`)
- exposure-color-grading (with `tonemapping-grading-and-lens.md`)
- bloom (with `hdr-bloom-system.md`)
- terrain-and-landscapes
- procedural-vegetation (with `botanical-archetypes-lod-and-wind.md`)
- procedural-vfx
- reference-reading
- visual-validation
- skill-router

## What the references and current shots said
**References:**
- Offshore water is deep emerald-teal to blue, never grey.
- A bright caustic net lies on tan sand and slabs.
- Olive and golden kelp, with a few warm reef accents on the rocks.
- Crisp blue sky.
- The real Lake CdA aerials show dark weed patches and a white V-shaped wake.

**Current shots:**
- Uniform pale cyan water, from look 39's ×4 shallow glow.
- The bed smeared into horizontal streaks at grazing angles.
- Purple clump blotches.
- Parallel dark wave bands: the Calm sea was only 4 waves.

## 1. Waves (waves.js, env.js, app.js)
### Why not the FFT
The spectral-ocean playbook's FFT cascades target WebGPU and would need GPU→CPU readback every physics step. Instead the sea is the playbook's JONSWAP spectrum, sampled into a shared analytic wave list. This is water-optics' "multi-wave displacement and normals" contract: the shader, `heightAt`, `velocityAt` and `sampleWaveSurface` all evaluate the same list.

### The new default spectrum, `jonswap`
- **Sea state:** fetch-limited at 10 kt over 8 km of NW fetch.
  - ωp 3.0 rad/s, Tp 2.1 s, λp 6.85 m.
  - Hs is 0.276 m for the full spectrum.
- **Sampling:**
  - 14 log-spaced bins from 10 m to 0.8 m, each with a = √(2·S·Δω). This gives Hs 0.268 m (look 36's Calm was 0.267 m).
  - Directions come from a frequency-dependent cos^(2s) lobe around the NW (s ≤ 10 at the peak).
  - Phases are seeded (seed 40).
- **Slopes:** the resolved slope variance is 0.013. The rest of Cox–Munk's 0.029 at 10 kt is left to the shader's detail normals and glint lobe, which is the playbook's roughness hand-off.
- **Wind and mode:**
  - Chop mode is ×1.35 over Calm.
  - `chopScale(wind)` works as before.
  - Σk·ha is capped at 0.7.
  - The boat's filtered view (`physResponse`) and `physicsSync` coupling are unchanged.
- `NW` is now 14. `?waves=gerstner4` brings back look 36's sea, and `?waves=classic` still works.
- The shading cut on long waves is eased from 0.55 to 0.3, since they now carry the shape.
- The shader's wave depth fade now applies to the new spectrum.
- The Calm/Chop toast text is updated.

### Checks (tests/_wave_sync.mjs, new, three.js-free)
- **CPU ↔ shader formula:** |Δh| = 0 over 500 probes. `sampleWaveSurface` ↔ live sea: 0.
- **Physics in waves:**
  - The takeoff demo ran with J, Z and T at 10, 15 and 20 kt, in Calm and Chop (18 runs).
  - No NaN and no capsize. The worst pitch range is 18.5° (old sea: 18.9°).
  - Liftoff takes 12.0–14.6 s (old sea: 10.8–13.2 s).
- `tests/_foil_behaviour.mjs` (flat water) still passes.

## 2. Optics (waterOptics.js, env.js)
### New default preset, `?water=lake`
The values were fitted to its own table: 1 m #9cae86, 3 m #4fa290, 6 m #22887f, 12 m #136a74, 30 m #0b4a6a.

| | Value |
|---|---|
| σ (R / G / B) | 0.353 / 0.086 / 0.45 |
| scatter | #16707e |
| deep | #0c4f6e |
| glow | ×2.0, gone by 8.9 m |

- `reef` and `cda` keep look 39's calibration.
- `tests/_water_optics.mjs` checks all three presets, including monotonically darker and bluer with depth.
- The lake clump palette is olive, golden-amber, moss, russet-copper and a rare muted rose. There is no magenta.

### Refraction at grazing angles
- No bend below view y 0.12; full from 0.35.
- The screen offset is capped at 0.045 uv.
- The march is skipped where the bend is off.

This fixes the horizontal bed streaks.

### Caustics
- The line power is 9 (was 7).
- The filaments are tinted warm (1, 0.93, 0.78).
- Brightness is 0.85× between filaments and up to 1.5× on them, so the shallows don't bleach.

## 3. Sky, haze, reflection, bloom (look.js, tests/_sky_post_test.mjs)
- **Sky stops:** zenith #1561c9, mid #4e98e3, horizon #9fd0f6, horizon toward the sun #c6e6ff.
  - The PMREM bakes from this same sky with the same sun, so there is one sun, and the playbook's rule against an HDRI second sun holds.
- **Haze:**
  - Colour #a8d2f4.
  - FogExp2 day density 1.2e-4 (was 1.8e-4).
  - Waterline boost ×1.4 (was ×1.8).
- **Reflection:** sky desaturation 0.06 (was 0.25). That was the grey on grazing reflections.
- **Bloom:**
  - Day threshold 1.2, knee 0.12, strength 0.5, radius 0.45.
  - Every tone-mapped surface is ≤ 1 in this display-referred buffer, so only the additive HDR water glints bloom. Sails, hulls, clouds and sky don't.
  - `_sky_post_test` now asserts a threshold above 1.
- **Exposure:** day 1.0 (was 0.95). It is still a single AgX tone map.

## 4. Freshwater reef (look.js, underwaterLife.js)
These are back after look 39 removed them, and they are high tier only:
- **Kelp:** 1,900 tufts in olive-green, golden-amber, russet-copper and olive-lime.
- **Bushy weed:** 950.
- **Reef and sponge accents:** 480, only beside rocks. Colours are coral-peach, golden-ochre, muted rose and violet.
- **Granite boulders:** 200 clusters, 0.6–1.4 m, half-buried (sink 0.45), in speckled greys and tans.
- **Sandy channels:** a new `channels` setting keeps winding open-sand lanes free of kelp, bush and rocks (and so of the reef accents beside the rocks).
  - Lanes are 7 m wide, every 26 m, at 1.2 rad, with ±9 m of warp.

## 5. Wake and spray (wake.js, look.js)
- The froth right behind the foils is now broken by the same turbulence as the lace. It was a smooth glow, which was the flat white smear.
- Coverage is 0.55–0.85.
- Lace lines are finer (0.75 / 0.12), with more warp (1.15) and turbulence (9 / 3.2), and they catch the sun.
- Foam is capped at 0.88, still below the glints.
- Foil spray rate is 0.42, with smaller drops.

## Not verified here (no GPU)
- **Looks:** colours on screen, caustic density, reef density along the course, wake lace and bloom amount were not seen.
- **GLSL:** every module was loaded through a stand-in for three.js. The generated shaders balance and contain no `undefined`. They were not run through a compiler or the parser.
- **Tests to run locally:** `_water_optics`, `_terr_test`, `_sky_post_test` and `_app_smoke`.
- **Not done:** the playbook's slope-integrated 4–16 sample sky reflection and measured AgX metering. The water still uses one Fresnel reflection ray, and exposure is a fixed value.
