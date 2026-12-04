# Look pass 12: oasis-reference fixes (Grant, 2026-11-30)

Scope: water shader, lake bed (depth model), wake foam. Foil absorption and close-up GGX glints kept.
Backup: hybrid/_backup-pre-look12/.

- Clear shallows: in-scatter 0.16/m in the first 2.5 m (ramps to 0.75/m by 4 m), so the sand shows to the shoreline.
- Sandbars: ±45 % depth noise (17 m and 5.5 m scales) between 0.3 m and 12 m.
- Caustics: strength 0.6 → 1.5, to 5 m deep (was 4), out to 140 m (was 90), crisper lines (width 0.22).
- Fresnel: F0 0.045 → 0.02, exponent 5 → 4.5. Sky-hue body tint 0.35 → 0.2 and only from 250 m (was 60 m).
- Deep anchors: 8 m #073552, 14 m #041f38 (sapphire-teal; were #041a2e / #031222).
- Ripples: 0.9 m and 0.22 m layers 0.028/0.016 → 0.05/0.034, now outside the distance calm and without the 18 m fine-layer cut, so they hold from high cameras.
- Wake foam (wake.js trails and the water's own wake foam): two-octave Worley lace, wide lines when fresh, 0.07 when old, translucent (≤ 0.6) once it's a web; averaged where the pixel is too coarse.
- Foam colour: albedo #e6edf0 (cool, was #e9e0d0), takes 35 % of the sunset light colour (was 100 %).
- Unverified: no GPU here; visuals and fps unseen.
