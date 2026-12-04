# Look 27: optics, Sea of Thieves crests, wind-scaled water

Water shader and uniforms only. Physics, boat dynamics, camera and wind math untouched.

## Brief 1: optics and normals
- Absorption `uAbsorption = (0.42, 0.082, 0.048)`; transmittance strictly `exp(-depth*absorption)`.
- Body `mix(uDeepScatterColor, refracted*T, exp(-depth*0.14))`, deep scatter linear #083b54. Continuous depth, no smoothstep splits.
- Replaces v37: shallow-clear easing, 6 m jade→navy curve, 60% grazing normal blend (`grazingSmooth 0`), #7ba1b8 slate lean (`mix 0`), sine facets and single-direction detail layers (`microSines 0`, `legacyNoise 0`).
- Four rotated world-space gradient-noise octaves (0, 0.65, 1.38, 2.21 rad; ratios 1, 2.13, 4.37, 8.91) on a slow domain warp, faded with camera distance.
- Schlick F0 0.02, exponent 5, clamped to 0.85.
- Seam audit: hash lattice wraps at 4096 cells (continuous); water casts/receives no shadow; wake mask edge fade widened (0.04 → 0.15).

## Brief 2: Sea of Thieves look
- VS passes `vWaveHeight` (Gerstner + wake) and `vWaveSteepness` (1 − Jacobian of the horizontal displacement, finite differences at 0.35 m; new, none existed before).
- Finest octave 40% weaker (0.25 → 0.15).
- Crest SSS `uSSSColor` linear #19e0c8, `uSSSIntensity 0.6`, Grant's backLight/crestMask formula, added to the body before Fresnel. Replaces the look 26 #18b8a8 glow.
- Dual-lobe sun spec: sheen Blinn 60 (≈ roughness 0.18) × 0.08, sparkle `pow(N·H,320)*3.5`, in the warm glint colour.
- Webbed crest foam: two counter-scrolling Worley webs, `smoothstep(th, th+0.12, foamMask*crestMask)`, tint `mix((0.65,0.78,0.85), (1,0.98,0.94), N·L)`. Look 26 crest caps off.

## Brief 3: wind
- `uWindSpeed` (knots) = `S.wind.tws` (m/s) ÷ `KT` (0.514444), read-only in `env.update` each frame.
- windFactor `clamp((kt-4)/16, 0, 1)`; normal scale `mix(0.07, 0.28, wf)` × distance fade; ripple clock advances at `mix(0.45, 1.35, wf)`.
- SSS × `mix(0.15, 1.15, smoothstep(0.15, 0.85, wf))`; crest foam threshold `mix(0.92, 0.42, smoothstep(0.25, 0.9, wf))`; shore foam × `mix(0.75, 1.25, wf)`; sparkle × `mix(0.35, 1, wf)`; pass-2 micro whitecaps off below ~8 kt.
- Vertex displacement not rescaled here: it is the shared physics surface and `waves.js` already scales it with wind.

GPU look unverified.
