# Look pass 04: water reflections and shadows (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look04/`. All values in `LOOK.reflection`.

## What changed (env.js)
- **Soft reflections:** the planar mirror (already half resolution) now has mipmaps and is read at a mip level that
  grows from 0.6 near to 3.2 by 900 m, with three taps smeared along the screen vertical. Its colour is
  un-premultiplied after the blur so edges don't go dark. Nothing in it is mirror-sharp.
- **Wobble:** the wave-normal bend (`distortion`, the brief's reflectionDistortion) grows ×2 with distance, so far
  shore reflections still wobble on the lake that pass 03 calmed.
- **No cut-off line:** the reflection camera's far plane was 6000 m, and with the oblique clip plane that cut a
  straight line across the lake. It is now 60 km (near 0.5 m). The reflection also draws the far pass's layer, so
  the far-only terrain and trees no longer end in a jagged edge. The mirror fades into the sky reflection between
  900 m and 5 km. Fog is the scene's own, so it matches the main camera.
- **Shadow on the water:** the body no longer darkens in the boat's shadow (was ~45 % darker and cool blue; now
  5 %). The boat's shadow only cuts the glitter by up to 35 %. Hill and tree shadows still take all the glitter
  (the sun is really gone there) but leave the body alone. The water mesh never had receiveShadow; it samples the
  shadow maps itself.
- **Contact darkening:** the dark patch under the boat now sits right under the hulls (it was pushed away from the
  light, which read as a hard shadow, and covered the trampoline too). It fades as the hulls lift clear. Each
  strut and hull contact also gets a soft dark ring where it enters the water.
- **Low tier:** planar was already off there (the sky's environment reflection only).

## Checked
- GLSL declarations with every optional define on (planar, sun shadow, wake, refraction): no new problems.

## Unverified (needs a GPU)
- The blur amount, the wobble, that the cut-off line is gone, the shadow, and the reflection pass's cost on mobile
  (it now also draws the far terrain; the frame guard still drops planar if fps sags).
