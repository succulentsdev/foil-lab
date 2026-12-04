# Look 20 — lakebed rings, deeper water, refraction bleed

- Lakebed: removed the sin() sand ripple, the shore-gradient (8-bit uShore) frame for weed beds, and the tight 0.5–0.6 smoothstep. Patches are now 2-octave value-noise fBM in world space (`patchScale` 14 m), blended with smoothstep(0.35, 0.75), tinted #3a422b (`patchCol`) × 0.85–1.15, never black.
- Sand grain, pebbles and tufts soften (wider bands) and fade out 12→40 m from the camera (`grainFade`).
- Bed mesh sits ≥ 0.15 m under the y = 0 water plane everywhere (`bedMinDepth`), so no shoreline z-fight.
- Absorption 0.52/0.14/0.11 per m; deep body #063547 → #042536 over 4–14 m depth (`deepTop`, `deepBottom`, `deepRange`).
- Near sky reflection cap 0.5 → 0.38 (`waterChop.reflNear`). Far palette (past 150–300 m) moved to dark teal 0f5a5e → 053044.
- Refraction: both refraction lookups fall back to the un-bent screen UV unless the bent pixel is ≥ 8 cm (+0.2 % of range) below the water surface (`refrMargin`), and never bend in sky/background.
