# Look pass 11: depth-buffer water (Grant's brief, 2026-11-30)

Tunables: `LOOK.depthWater`, `LOOK.glintHDR`, `LOOK.reflDark`, `LOOK.grain`, `LOOK.bloom.radius` in look.js.
Physics untouched. Backup: hybrid/_backup-pre-look11/.

## Done
- Pre-pass (existing opaque RT + DepthTexture, full res; half on low) now also draws the terrain near/mid grids (lake bed, shoreline). Low tier: off (`terrainInPrepassLow`), so phones use the estimated depth.
- Pre-pass skips the per-material underwater tint (`uUwTint`) while the water does the absorption; shadow gating unchanged.
- Water FS: scene depth and gl_FragCoord.z linearised with the near camera; ray thickness and vertical depth.
- Beer-Lambert `exp(-ray * [0.48, 0.16, 0.085])` on the bed / foils, mixed toward depth anchors
  0.5 m #179994, 2.5 m #127882, 5 m #0a4663, 8 m #041a2e, 14 m #031222 by `1 - exp(-ray * 0.6)`.
- The terrain's bed stops ~2 m down (quads below are culled): past it a shelf estimate (0.11 m per m from shore) takes over smoothly.
- Screen-space refraction: view-space normal × 0.03 × clamp(depth, 0, 1); rejected where the bent pixel is above the water.
- Caustics: two drifting Worley layers on the reconstructed bed position, < 4 m deep, < 90 m away, sunlit only. Not on low.
- Depth model fades into the old shore-distance palette 150–300 m out (the near pass ends at 320 m); skipped in the far pass (projection check).
- Backlit crest tint #1ca8a2 at 15 %.
- Two more ripple layers near the camera (0.9 m chop, 0.22 m capillaries, non-aligned). Not on low.
- GGX crest glint, roughness 0.06, soft-clamped peak 3.2 (bloom threshold 0.92). Not on low.
- Near/mid Fresnel reflections × 0.82 (darker contrast), back to 1 by 2.5 km.
- Film grain 1.7 % in the grade pass (post only, so never on the low tier). Bloom radius 0.35 → 0.42.

## Not done / unverified
- No reference demo was attached, so nothing was matched against it.
- Normals are procedural layers (the water never used normal-map textures); no textures added.
- Night water unchanged (depth model is day only).
- Visuals, fps and the extra pre-pass cost (terrain drawn twice) are unseen: no GPU browser here.

## 11b (after Grant's oasis reference pictures)
- depthWater.scatter 0.6 → 0.75; new depthWater.shallowGlow 0.35 (sunlit 0.5–2 m shallows brighten).
- glintHDR peak 3.2 → 4.0, gain 1.0 → 1.6, near 160 → 260 m (sparkle clusters across the near lake).
- reflDark 0.82 → 0.72 (darker centre). Weed mottling kept at 70 % on the depth water (was 30 %).
- Bloom strength 0.28 → 0.38, radius 0.42 → 0.5 (soft halos round the glints).
- Anchors left 15 % under the reference's neon, as briefed.
