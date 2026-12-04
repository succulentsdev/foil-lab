# Looks 21 + 22: colour lock, seam, foil bleed, weed beds

Combined pass (look 22's colours win where they differ from look 21).

## Colour locks (look.js)
- Dry sand #cbb796 + gravel noise #917b5c; wet/submerged bed #8a7656; weed beds #2f4734.
- Water volume #084052 (deepTop = deepBottom); absorption (0.46, 0.13, 0.15).
- Grazing silver #b8d0de, pow(1 - N·V, 4.5), 250–1500 m, mix 0.55 (`depthWater.horizon*`).
- Sun #fff6e5 @ 3.6; hemi ground #2b383d; sky zenith #9ab9d4, mid #bbcfe0, horizon #dce5ec, horizonSun #e6ebef; haze #7e9bb3.
- Grass pad + berm #6d8c32. Pines #3a5228 → #4e6835 (foliage vertices re-hued, luminance kept; blue-green spruce tint removed).
- exposureDay 1.0; grade saturation 1.08, contrast 1.06 (new uContrast in post.js).

## Linear space
- Audit: water/lakebed colours already go through dwVec (sRGB→linear), terrain through lin()/g3, sky stops through the tone-map inverse. No hardcoded sRGB colour floats found; nothing changed here.

## Seam
- Bed mesh spans the whole shore field (bandMax 6000, 12 m grid; was 300 m / 8 m).
- One physical body for the whole lake: past the depth model's 150–300 m fade and in the far pass, the same bathymetry + sunlit-sand bed + Beer-Lambert replaces the painted far palette.
- Unmeasured-bed brightness = the mesh's own lighting estimate (ambient 0.12 + sun/π · L.y).
- The far shallow band and most of the far weed mottle are off over the physical body.

## Foil bleed
- Cause: lakebed texture, caustics and the waterline alpha fade applied to every pre-pass hit, foil included.
- onBed mask (measured depth vs the shore-distance bathymetry): objects get no lakebed texture or caustics, a luminance cap, and an opaque body.

## Weed beds
- Elongated ×3.5 along the shore, domain-warped 7 m, rocky edge breakup 0.22.
- Frame: along-shore angle from the shore field (±24 m) blends 2 of 8 fixed global frames, so no contour rings.

GPU look unverified here.

## Fix (v33, after v31 showed no water on GPU)
- Cause: `#define LB_ELONG` was added a second time with a new value; look 19 already defines it (`lakebed.elong`). A macro redefinition fails the water shader on a real GPU, so the lake rendered as the bare bed mesh. The node GLSL check doesn't catch this.
- Fix: the weed-bed stretch is now `LB_BEDLEN`. New test `tests/_define_dup.mjs` fails on any repeated `#define` (guarded `#ifndef` defaults excepted).
