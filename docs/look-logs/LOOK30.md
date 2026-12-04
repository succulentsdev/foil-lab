# Look 30: midday overhaul

Sun/sky, water mesh, refraction pass and water shaders. Physics, boat, camera untouched.

## Sun and sky
- Midday: `daylight.sunsetSky` false (replaces the v34 sunset sky), sun 52°, #fff8eb, intensity 3.0 (was 40°, #fff6e5, 3.6).
- Sky stops zenith #3d82c4, mid #8dbde6, horizon #d8ecfa, sun-side horizon #e8f4fc. The PMREM environment is built from this sky.
- Day tone mapping AgX (was ACES), exposure 1.05 (was 1.0). Night stays ACES.

## Refraction pass
- Reused the look 20 opaque pre-pass (same layer, same depth texture); target upgraded to HalfFloat linear (was UnsignedByte sRGB). Low tier keeps 8-bit.
- Depth rejection and bed world-position reconstruction already existed (bed = camera − V·(dist + depth along ray), equivalent to the inverse-matrix route).
- Refraction offset 0.035 × clamp(depth·0.5) (was 0.05 × clamp(depth)).

## Waves and mesh
- Gerstner surface unchanged: it is `waves.js`, shared with the boat physics and already wind-scaled. The brief's 6/11/19/34 m set is not applied, so hull and water stay in agreement.
- Drawn displacement fades to 0 at the waterline over 8 m (visual only; physics differs only inside that strip, where the boat would be aground).
- High tier grid 383² (Uint32 indices), ~2.3 m spacing at the boat (was 255², ~5 m).
- Jacobian stays the finite-difference one from look 27; the analytic Gerstner normal is the existing per-pixel `Nm`.

## Shader
- Volume `refracted·T + scatter·(1 − T)`; scatter `mix(#064e78, #14d4c8, exp(−0.18 d))` (was #0a5882/#16c4be, 0.16, and a `mix(deep, bed·T, exp(−0.14 d))` composite). Absorption 0.42/0.068/0.038 (was 0.38/0.062/0.040).
- Caustics: fade `smoothstep(0.05, 0.5, d)·exp(−0.22 d)`, soft cut at 12 m (was a 6 m cut), R/B ±0.015 dispersion along the normal. Look 29's ×1.35 kept.
- SSS #22f0d8, `sssMask = clamp(h·1.4 + (1 − J)·0.8)`, backLight N·0.4, (0.9·bl + 0.2); wind scaling kept.
- Normals: 3 octaves (finest off), 0.08–0.14 (was 4 octaves, 0.06–0.16), with distance and overhead fades.
- Sky Fresnel `clamp(0.02 + 0.48(1 − N·V)^5, 0.02, 0.50)` (was 0.015/0.42/5.5); R.y ≥ 0.03 (was 0.02).
- Planar reflection kept: mixed into the sky sample at a × 0.85, 25 % desaturation, then the Fresnel blend.
- Sparkle `pow(N·H, 360) × 4.0` (was 320 × 3.5), after the Fresnel mix; wind scaling kept.
- Shoreline swash under 1.2 m on beaches; crest foam driven by the new sssMask (height + 1 − J) with the wind threshold.
- Waterline alpha `smoothstep(0, 0.08 m)` (was 0.35 m).

GPU look unverified.
