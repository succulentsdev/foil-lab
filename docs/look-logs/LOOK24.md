# Look 24: greener, brighter water

Backup: `_backup-pre-look24/`. Trees, sunset sky, smooth lakebed kept.

## Why the old build read better in the distance
- The old build is from before look 19 (strong orange sky, so before look 15). It painted the water a fixed bright teal by distance, whatever the light.
- Since look 19 the colour is physical: absorption over the real depth, then a deep volume colour. With look 22's dark #084052 and the low 14° sunset sun, mid and far water went dark slate, and the pink sky reflection over it read muddy.

## Changes
- Deep volume #084052 → jade #15705f near, lit teal #116470 by 20 m (`deepRange` [4, 20]).
- Absorption (0.46, 0.13, 0.15) → (0.45, 0.085, 0.13): green carries furthest, so sand under 1–5 m reads emerald-jade.
- Bed sky fill `LB_AMB` 0.12 → 0.2, so the bed isn't dim under the low sun.
- Silver horizon mix 0.55 → 0.3.

GPU look unverified here.
