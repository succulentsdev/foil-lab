# Look pass 05: underwater (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look05/`. All values in `LOOK.underwater`.

## What changed (env.js)
- **Depth fog:** the submerged parts (hulls, foils, struts, rudders) and the lake bed already had a material hook
  that fades by the path length under the surface; its coefficients were far too weak (a foil kept ~60 % of its
  colour at 1.5 m). Now `fade = 1 − exp(−depth · 1.7)` toward the deep water colour, with red absorbed first
  (2.3 / 1.45 / 1.2 per m): clear but teal at 10–20 cm, mostly gone by ~1.5 m. The refraction pre-pass draws these
  same materials, so what the water shows behind its surface is faded too (one shared depth texture, no extra pass).
  With the camera under water the old gentle values still apply, so diving doesn't turn into fog.
- **Wobble:** the existing refraction offset (wave normals, clamped so it never pulls in anything above the water)
  now reads `LOOK.underwater.refraction` (0.03).
- **No shadows under water:** below 4 cm under the surface nothing receives shadows (the hook inlines the
  shadow-patched lights chunk with a depth-gated receiveShadow), so the foil shadows on the lake bed are gone.
  Pass 04 already removed the shadow shapes on the water surface itself.
- The strut-to-water transition is continuous (the fade starts from zero at the surface).

## Unverified (needs a GPU)
- How view C reads: the teal tint, how fast the foils fade, the wobble, the strut entry.
