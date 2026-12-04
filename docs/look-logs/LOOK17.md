# Look 17: clear-down depth, value drop, macro wind lanes

Scope: water shader and lakebed. Physics untouched. Backup: `_backup-pre-look17/`.

## Fresnel and troughs
- F0 0.02 → 0.015, Fresnel exponent 4.5 → 5.0; near sky-reflection cap 0.62 → 0.5 (bright reflections at grazing angles and crests only).
- Trough self-shadowing: back slopes darker by up to 35 % (`waterChop.troughAO`), on top of the look 16 facet shading.

## Shallow-to-deep value drop
- Depth anchors: 1 m #2d8a7e → 2.5 m #217469 → 5 m #1c6b66 (CDA jade) → 8 m #0a364a → 14 m+ #07283b.
- Far palette: shallow #1f706a, teal #155a62, tealDeep #0d4254, navy #0a364a, abyss #07283b.
- Shallows (0–2.5 m): fine pebbles and weed tufts on the bed (`lakebed.pebbles` 0.35), bed refraction 0.03 → 0.05.
- All bed noise fades out by 5 m (`lakebed.fadeOut`): bathymetry noise (was to 12 m), weed/rock patches; the old far weed mottling is off where the depth model runs.

## Macro wind lanes (`LOOK.windLanes`)
- Two-octave world-space mask, 80 m along the wind × 30 m across, drifting slowly.
- Scales every ripple slope ×0.4 (glassy) to ×1.3 (ruffled) and the GGX roughness with it; glassy lanes 10 % darker.

Unverified on a GPU: all of the visuals.
