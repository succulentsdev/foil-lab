# Look pass 06: foam, wake, spray (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look06/`. Values in `LOOK.foam` and `LOOK.spray`.

## What changed
- **Soft foam (env.js, wake.js):** the Worley "cracked glass" lace is gone everywhere (wake field, beach swash,
  foam trails). Foam is now two octaves of smooth drifting value noise through a soft-edged smoothstep: rounded
  blobs. The edge rises with age, so fresh foam by the struts is dense and old foam breaks into islands and fades.
- **Lit, not emissive:** by day foam is albedo `#e9e0d0` × (sky fill + sun on its slope) in the sunset's own
  colours, capped at 0.82 so the glints stay the brightest thing. At night it keeps the dim blue-grey moonlit
  path (pass 09 tunes it).
- **Wake as a V (wake.js):** each trail's half width now grows at the Kelvin half-angle (tan 19.5° × speed × age,
  up to 5.5 m for hulls, 3 m for struts), and across the trail the foam moves out to the two arms as it ages: a
  bright line at the source that splits into two spreading lines with a clearing middle.
- **Displacement vs flying:** hull wakes are wide and soft and (fix list) fade out when the hulls lift; flying, the
  strut lines are all that's left, at 45 % strength. Take-off shows in the foam.
- **Spray:** the 30 ms motion blur that drew streaks is off (`LOOK.spray.streak` 0): drops are soft round sprites
  with the existing gravity and drag. Emission is thinned to 30 % (tens of drops), life clamped to 0.5–1 s, size
  to 1.2–7 cm. The fine foil mist is thinned the same way.

## Unverified (needs a GPU)
- The blob shapes and break-up in views B and C, the V's look, the foam brightness against the sunset.
