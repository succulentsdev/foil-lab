# Look 15: natural jade-teal lake, calmer daytime tint (real NIC photos)

Scope: water shader, shoreline edge, daytime lighting tint. Physics untouched. Backup: `_backup-pre-look15/`.

## Continuous jade-teal ramp
- `LOOK.depthWater.anchors`: 1 m #2e7a6d → 8 m #1e6664 → 12 m+ #134b5c (one hue family, no navy).
- `dwAnchor` now interpolates in u = pow(depth, 0.6) (`rampPow`), a continuous eased ramp with no steep band.
- `shelf` 0.11 → 0.037: the estimated depth grows 3× slower with distance from shore.
- `DAY_WATER` far palette: shallow #2e7a6d, teal #27706a, tealDeep #1e6664, navy #185a66, abyss #134b5c; every range ×3 (shallow 54–450 m … navy 3–5.7 km).
- Waterline: alpha = smoothstep(0, 0.35 m, depth) (`waterlineFade`), so the water feathers onto the wet sand.

## Shoreline edge and surface
- Beach swash foam ×0.1 (`LOOK.dayCalm.shoreFoam`).
- The pale 0.7–3.7 m sandy swash tint is replaced by a narrow 1.4 m darker wet edge (`dayCalm.wetBand`).
- The terrain's wet-sand strip is narrower and darker: 2.2 m / 0.72 → 1.4 m / 0.66 (`LOOK.shore`).
- Wind chop: capillary wavelengths 0.9 / 0.22 m → 0.55 / 0.13 m (`glintHDR.capLambda`), slopes 0.05 / 0.034 → 0.085 / 0.06, range 260 → 380 m.

## Daytime tint (40 % less orange, `LOOK.dayCalm.amount`)
- Sun #ffa458 → 40 % toward #fff3df.
- Sky stops: horizonSun → warm gold, horizon → pale cream, mid → pale blue, zenith → clear blue (each 40 %).
- Skyline haze tint/colour 40 % calmer, haze amount 0.55 → 0.33; fog sun-warming 0.35 → 0.21 (land and water); water fog warm tint (1.22, 1, 0.72) → (1.13, 1, 0.83); hemisphere sky fill lilac → 40 % toward pale blue.

Unverified on a GPU: all of the visuals.
