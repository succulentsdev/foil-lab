# Look pass 03: water surface (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look03/`. All values in `LOOK.water`.

## What changed (env.js water shader, sections now headed `[water: waves]`, `colour`, `reflection`,
`sun glitter`, `foam`, `underwater`)
- **Distance calm:** ripple slope (short wind waves, noise, detail layers, gusts) is full within 30 m and fades to
  6 % by 300 m, so the far lake is glassy instead of shimmering. The removed slope is handed to the sun lobe as
  width (`glowVar`), so far out the sun path becomes a soft glowing band rather than noise.
- **Fewer, bigger shapes:** short wind waves ×0.55, the two broad layers (~6 m, ~1.6 m) ×1.25. The finest layers
  (0.43 m octave and the 2.3/m noise) exist only within ~18–54 m of the camera.
- **Fresnel:** Schlick F0 0.045 (was 0.02), stylized a little higher so grazing water mirrors more sky.
- **Colour:** a lighter shallow band `#2d9a8a` in the first ~25 m off every shore (less on sand); the body takes a
  little of the horizon colour beyond ~60–900 m, with its brightness kept, so lake and sky meet.
- **Glitter:** sharp sparkles fade out between 25 m and 400 m (was 30–260 m).

## Checked
- GLSL parse/declaration check over all 82 shaders (`tests/_glsl.mjs`): no new problems. Env test passes.

## Unverified (needs a GPU)
- How calm the far lake looks, the sun path band, the shore band and the horizon tint on screen.
