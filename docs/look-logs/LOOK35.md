# Look 35: no drop-off line, Lake CdA freshwater optics (part 1: optics + lakebed)

## The curved blue line (Grant's top-down screenshot)
- Cause: the default water (env.js) used two different formulas. Near the camera (depth-buffer model, fading out
  150–300 m from the camera) the body was `bed·T + deep·(1 − e^(−0.22 d))`; past that, the "physical body" was
  `bed·T + deep·(1 − T)` over pale sand. Same depth, very different brightness, so the bright cyan near water met the
  dark navy far body along a ring around the camera: the curved line.
- Fix: one function, `dwBody(bed, depth, viewY)`, used by both (Grant's refractiveWater.js model, below). The far and
  unmeasured bed now use the floor's own depth ramp (`lbFloorCol`), not pale sand.
- refractiveWater.js (opt-in, `?water=refractive`): where the floor ran past the camera's 320 m far plane, the depth
  read 1.0 and the thickness jumped to ~300 m (a hard line). Thickness is capped at 60 m now.

## Bathymetry (look.js `lakebed.bathy`)
- `reach: 165, channel: 22`: one eased curve 0 → −22 m over 165 m (25 % ease-out + 75 % smoothstep). Depths:
  10 m → 0.8, 20 m → 1.9, 30 m → 3.2, 50 m → 6.4, 80 m → 11.9, 120 m → 18.6, 140 m → 20.8, 165 m+ → 22.
- terrain.js `bathyDepth` and env.js `baDepth` share it. The bed mesh already spans the 4 km shore field; DEM lake
  quads sink to −24 m under it.

## Optics (Grant's values)
- refractiveWater.js: `uAbsorb (0.58, 0.145, 0.185)`, new `uShallowTint #2a6b48`, mid `#0a6e63`, deep `#042c40`,
  g1 = 1 − e^(−0.24 t), g2 = 1 − e^(−0.085 t), `refracted = bottom·T + volumeColor·(1 − T)` (no 0.55..1 factor).
  `addCaustics` intensity 0.38, `pow(c, 2.8)`.
- env.js default water: the same absorption, colours and gradient (LOOK.depthWater absorption / shallowTint / midTeal /
  deepEdge), thickness along the refracted ray (Snell, capped 60 m), distance darkening smoothstep(55, 220 m)·0.45.

## Lakebed
- Floor: wet golden-ochre #8f7b56 at the waterline, → #5d5a3f from 2 m, → dark olive silt #223023 from 2.5 m
  (mostly silt by 5 m). paleSand and weedSand #8f7b56.
- env caustics: strength 2.2 → 1.1, contrast 0.78 → 0.9 (thinner ribbons).

# Look 35 part 2: Grant's four Gerstner swells, physics on the same surface (v47)

## waves.js
- `WAVES` (exported): 28 m / Q 0.28 / 0.42 m / (0.85, 0.52); 17 m / 0.22 / 0.24 m / (0.42, −0.91);
  9.5 m / 0.18 / 0.11 m / (−0.78, 0.62); 4.8 m / 0.14 / 0.05 m / (0.95, −0.31).
- Amplitude × mix(0.25, 1.35, windFactor), windFactor = clamp((kt − 4) / 16, 0, 1), eased over ~2.5 s.
  Horizontal amplitude = Q / k × the same scale; Σ k·ha capped at 0.85 (sharp crests, never looping).
  Crest heights: 4 kt 0.21 m, 8 kt 0.43 m, 12 kt 0.66 m, 20 kt 1.11 m (Hs 0.35 / 0.74 / 1.13 / 1.90 m).
- Shallow fade: smoothstep over 0–1.8 m of water depth (app.js gives waves.js the lakebed depth from the shore
  distance; the water vertex shader uses the same bathymetry), so the beach is calm.
- `sampleWaveSurface(x, z, time, windKt[, depth])` → { height, normal, orbitalVelocity }, stateless, same equations.
  Instances also have `sample(x, z, t)`.
- Sea toggle: "calm" = the swell alone; "chop" = swell + the classic short chop (λ ≤ 5.2 m) at 60 %.
- `?waves=classic` (or createWaves({ spectrum: 'classic' })): the old 10-component sea and the old physics coupling.

## Water mesh / shader (env.js)
- Already a 383² camera-following grid (~0.25 m at the boat, finer than 256²) with Gerstner displacement from the same
  uniforms, vWaveHeight, Jacobian (vWaveSteepness), geometric + ripple normals, crest SSS and wind-gated crest foam.
- Crest SSS colour #18e0cc (look.water.crestSSS and depthWater.sss). The vertex shore fade is now depth-based (1.8 m).

## Physics (physics.js, on with the new swell only)
- Hull buoyancy and immersion, main-foil submergence and ventilation / breach, rudder T-foil immersion and the spray /
  foam emitters already read the shared wave surface (waves.heightAt); submergence = wave height − foil y.
- New: orbital flow blended at 42 % (HYDRO.orbitalBlend); heave and pitch rate damped (2.5 / 3.0 per s) for 0.4 s
  after a hull touches down on a crest or a ventilated main foil bites again.

## Tests (headless, 90 s straight reach at TWA 100, J / Z / T)
- No capsizes and no NaNs at 4, 12, 16 or 20 kt. 4 kt floats and bobs ±0.17 m. 12–20 kt foil (J 98–100 %).
- At 20 kt the swell is ~1.1 m: pitch swings reach 19–23°, the T foil flies 66 % of the time.
- Course autopilot (3 min, 12 kt): no capsizes, foiling as before. 20 kt: the J foil capsized once per run (old sea: 0).
  8 kt: the autopilot capsizes in both the old and new sea (old 0–4 per run, new 2–7).
- _look01_test view B ("liftoff state") and _app_smoke's helm-status timing fail with the swell (the boat sits in a
  trough at the snapshot / reaches the leg later); both pass with ?waves=classic.
