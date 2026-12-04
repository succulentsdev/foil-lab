# Look 16: crisp wave-normal lighting and a textured lakebed

Scope: water shader and lakebed material. Physics untouched. Backup: `_backup-pre-look16/`.

## Wave-normal contrast
- Day ripple layers (6.1 m, 1.6 m) slope ×2.6 (`LOOK.waterChop.detailGain`).
- Near chop layers: 1.1 m / 0.32 m / 0.16 m (new third layer) at slopes 0.2 / 0.17 / 0.11 (look 15: 0.55 / 0.13 m at 0.085 / 0.06).
- New per-facet sun shading from the detailed normal (`waterChop.facet` 0.9): sun-facing slopes up to ×1.55, back slopes pulled toward teal-blue #0f4a5e; fades out by 900 m.

## Specular
- GGX roughness 0.06 → 0.08 (sharp, but spread over the steeper facets), glint peak 4 → 5, gain 1.6 → 2.2.
- Sky Fresnel: near reflection cap 0.45 → 0.62 (`waterChop.reflNear`), reflection darkening off (`reflDark` 1.0), desaturation 0.4 → 0.25.

## Lakebed (`LOOK.lakebed`)
- Procedural bed under the Beer-Lambert transmission, at the refracted bed point:
  - pale sand ripples (0.38 m, ±35 %) toward #b8a786 in 0–1.5 m;
  - 3-octave noise patches of olive-brown weed #3a3a24 and grey-brown rock #5a5444 in 1–4 m (cover 0.85), fading with depth;
  - the water over a weed bed is pulled toward #123d3b (55 %).
- Caustics strength 1.5 → 2.2.
- Terrain bed sand #7a6c50 → #8f7f60 (paler sunlit bed).

## Colour contrast
- Depth anchors: 1 m #2d8a7e → 5 m #1e6664 → 12 m+ #0b3e54.
- Far palette: shallow #2d8a7e, teal #237470, tealDeep #185b63, navy #10495a, abyss #0b3e54.

Unverified on a GPU: all of the visuals.
