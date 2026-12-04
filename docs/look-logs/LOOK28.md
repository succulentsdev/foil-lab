# Look 28: smooth top-down water, clean reflections

Water shader, planar reflection sampling and material tunables only. Physics, boat and camera untouched.

## Stippling
- N·L on the water body removed: look 16 per-facet sun shading (`waterChop.facet` 0.9 → 0, which also drops its trough shadow and AO), the macro `clamp(1 + 0.45(N·L − L.y))` day term, and the night `uBodyLight × N·L` (now its mean). Foam keeps its own sun lighting.
- Octave wavelengths ×2.5 (base 6.1 → 15 m; ratios unchanged).
- Normal scale capped 0.06–0.16, wind mapped inside the cap (was 0.07–0.28), × distance fade × `viewAtten = mix(0.35, 1, 1 − |V.y|)`.

## Reflections
- `R.y = max(R.y, 0.02)` before the sky/IBL lookup, day and night (was `max(|R.y|, 0.002)`).
- Planar UV bend × 0.35 (−65 %); UV clamp 0.002–0.998 (was 0.001–0.999).
- Fresnel `clamp(0.02 + 0.80(1 − N·V)^4, 0.02, 0.78)`, N·V ≥ 0.001, day and night. Replaces look 27's Schlick 0.02/0.98/5 capped 0.85.

## Planar pass audit
- Reflection is blended with `mix`, never multiplied by the body colour: confirmed, unchanged.
- Target was already `HalfFloatType`, `LinearSRGBColorSpace`, flagged as an XR target so materials tone-map once; same scene, environment, sun and shadow maps as the main camera. Unchanged.
- `mix(ibl, planar, a × 0.85)`; planar colour desaturated 10 % with a 0.03 shadow lift.
- Near reflectance cap removed (`waterChop.reflNear` 0.62 → 1.0): this cap was what darkened near reflections.

GPU look unverified.
