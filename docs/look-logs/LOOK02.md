# Look pass 02: light foundation (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look02/`.

## What changed
- **Tone mapping: ACES kept, AgX one switch away** (`LOOK.toneMapping = 'agx'`). Numeric check of both curves
  (ported from three r160) on the sunset sky stops: AgX keeps the orange hue ~6–9° redder but greys every colour
  20–30 %, e.g. horizon glow ACES `#f8c07b` (sat 0.51) vs AgX `#e1aa85` (sat 0.41). The sky gradient is also
  inverted through ACES in `atmosphere.js`, so AgX would shift the whole palette. Exposure is in `LOOK`.
- **Sky light:** the sky was already baked to `scene.environment` with PMREM once per sun change (old map disposed);
  day/night swap pre-baked maps, so no hitch. `envMapIntensity` per material type now comes from
  `LOOK.envMapIntensity` (hull, sail, tramp, metal, foil, crew).
- **Hemisphere fill:** sky = the zenith lilac `#8d7fae`, ground = dark lake teal `#10262f`, intensity 0.24
  (was a neutral blue-grey at 0.28), `LOOK.hemi`.
- **Shadows:** boat map 2048 on high (was 4096), 1024 on low, PCF soft, bias / normal bias in `LOOK.shadow`
  (normal bias added against acne on the curved hull and sail). Parts with a bounding radius under 15 cm (fittings,
  crew details) and all stays/rods thinner than 6 mm cast no shadow.
- **Materials:** hull roughness 0.35, clearcoat 0.5 (MeshPhysical); sail roughness 0.8, no metal; trampoline 0.9;
  crew suit 0.8. Pure white / black replaced with `#f2ede6` / `#151515`. Colour textures were already sRGB.

## Unverified (needs a GPU)
- The warm/cool split on hull and sail in view B, acne and shimmer, PMREM bake time, frame budget.
