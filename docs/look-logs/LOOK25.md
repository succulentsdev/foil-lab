# Look 25: golden-hour reflections and glitter, no ripple tiling

Backup: `_backup-pre-look25/`. On top of v35; trees, sunset sky, smooth lakebed and the foil refraction kept.

## Golden hour (lighting, water specular/contrast, foam, bloom)
- Mirror back from the earlier stylized passes:
  - F0 0.02 → 0.045 (pre-look 12).
  - Near sky-reflection cap 0.38 → 0.62 (look 16).
  - Reflection desaturation 0.1 → 0 (pre-look 14).
- Sun 14° calm-blended #ffa458 → 12° #ffcf8c (`daylight.sunsetSun`).
- GGX glints: roughness 0.05, gain 2.2 → 3.4, reach 380 → 600 m.
- Bloom: threshold 0.92 → 0.85, strength 0.38 → 0.4, radius 0.5 → 0.6.
- Deep and trough tone:
  - Deep volume ramps #15705f (v35 jade) → #072233 over 6–24 m.
  - Trough tint #0f4a5e → #072233, now 60 % over the physical body (was off).
- Wake foam takes 65 % of the sun colour (was 35 %).
- Boat shadow on the water: glitter cut 0.35 → 0.85, body darkening 0.05 → 0.22.
- Hull bounce unchanged.

## Ripple anti-tiling (normal/ripple code only)
- Four gradient-noise octaves at 1, 1.73, 2.91, 4.67 × 1/3.1 m.
  - Rotations 29°, 73°, 137°, 211°, each with its own drift.
  - Footprint-filtered; the two finest are near-camera only.
- Periodic sinusoid micro-waves 0.82 → 0.6 weight; their distance floor 0.3 → 0.15.
- Slow large-scale domain warp, ~29–41 m cells, ±3 m, added to the existing ~12 m warp.
- Procedural capillary micro-noise (0.19 m, 137°), fading with distance.

GPU look unverified here.
