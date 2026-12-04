# Look pass 13: organic wake foam (Grant, 2026-11-30)

Scope: wake foam only (wake.js trails + the water shader's wake foam). Backup: hybrid/_backup-pre-look13/.
- Lace UVs domain-warped by 2 octaves of scrolling noise (LOOK.foam.lace.warp 0.9 cells, warpFreq 2.5/m).
- Lace × turbulence (7/m across, 2.6/m along the travel, 2 octaves); threshold rises with age -> sparse feathery patches.
- Softer falloff: line widths 0.8/0.07 -> 1.0/0.16, plus a smoothstep on the mask.
- Fresh foam behind the foils: soft turbulent aerated glow (no cells), handing over to the patchy lace.
- Unverified on screen (no GPU here).
