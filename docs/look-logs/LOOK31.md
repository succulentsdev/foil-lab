# Look 31: three-zone water and underwater life

Water fragment shader, a new `underwaterLife.js`, its terrain hook and the pre-pass filter. Physics, boat, camera untouched.

## Water colour
- Three-zone in-scatter replaces look 30's two colours: #2ec4b6 → #0c8c8e over smoothstep(1.2, 5.5 m), → #03243b over smoothstep(5, 14 m); × 0.85 navy toward the far lake (55 % over 45–180 m from the camera); still lit from within.
- Beer-Lambert unchanged (absorption 0.42 / 0.068 / 0.038): body = bed·T + scatter·(1 − T), so the gradient is only the in-scatter; over sand in 0–2.5 m T stays high and the bed shows, the gradient takes over as T falls.
- Caustics: cells ×1.25 (scale 0.85 → 0.68), contrast 0.78 about 0.2, exp(−0.28 d) (was 0.22), out by 6.5 m (was 12). They now fall on kelp, rocks and fish too (were bed only).

## Underwater life (high tier only; low skips the whole lakebed builder)
- Replaces look 26's ~730 rock clusters and ~1,700 cone tufts (both off when `underwaterLife.on`).
- Kelp: 1,000 crossed tapered ribbons (24 tris), elongated noise patches with sandy lanes, 0.4–6.5 m, tips ≤ −0.29 m, sway in the vertex shader (aH^1.6), green / lime / russet / amber per instance.
- Rocks: 200 flattened icosahedra (detail 1, 80 tris), 0.3–4 m, tops ≤ −0.25 m, granite / mossy grey.
- Fish: 5 schools × 30 (11 tris), figure-8 paths in 1.6 m+ water near NIC Beach, City Park and the Resort, y between bed + 0.35 m and −0.7 m, tail wag in the vertex shader, silver-blue / golden-olive / coral.
- All three named `terrain.uw*` and added to the refraction pre-pass layer; no shadows.
- Cost: ~41.7k tris (was ~31.9k), 3 instanced draws per pass (was 2), drawn in the main pass, the pre-pass and the planar pass.

GPU look unverified.
