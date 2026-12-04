# Look pass 07: boat shading (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look07/`. Values in `LOOK.boat`.

## What changed (boat.js)
- **Sail backlight:** the brief's term is added on top of the existing cloth transmission:
  `pow(sat(view·−sun), 2.5) · sat(−n·sun) × sun × cloth colour × 1.35`. Each stripe glows in its own dye, and the
  seams, tapes and battens (already double cloth) stay darker lines. The sails are double-sided and three flips the
  normal on the back face, so from the sun side the term is 0 and the sail is normally lit. By day only.
- **Rim light:** a warm `#ffb070` fresnel rim (strength 0.55, power 3) on the hull, trampoline, crossbars, foils,
  crew and sails, strongest when the sun is behind the boat, so the silhouette separates from the water. At night
  the existing cool moon rim takes over.
- **Hull:** the clearcoat from pass 02 catches the sky; a wetter, darker band (×0.78) in the 9 cm above the water.
- **Rigging:** stays and sheets fade from full opacity at 8 m to 25 % at 60 m, so they stay visible without
  aliasing into a shimmer.
- **Crew:** same rim; pass 02 already lets the crew cast its soft shadow on the trampoline.

## Unverified (needs a GPU)
- The glow and stripe colours in view B, the rim strength, and whether the rigging still flickers when moving.
