# Look 19: physical water colour from the sunlit lakebed

Scope: water shader and lake-bed mesh. Physics untouched. Backup: `_backup-pre-look19/`.

## Sloping lake-bed mesh (`LOOK.lakebed.bathy`, terrain.js `buildLakebed`)
- New `terrain.bed` mesh (8 m grid, ~96k triangles, 'high' only) over all water within 300 m of shore, under the DEM's old flat −2.1 m floor.
- Depth from shore distance: 0 → 2.5 m over the first 40 m, a sandbar (up to 0.35 m shallower at ~24 m, varying along the shore), 15 cm undulation, then a steady slope to 12 m at 260 m. Joins the refraction pre-pass; no shadows.
- Bed albedo: the beach sand #cfc2a8 everywhere (was dark silt off rocky shores and a painted darkening with depth).
- Dark olive-brown #34341c rock / weed patches in 0.5–4 m (was 0.6–3.2 m), full cover weight, crisper edges, still stretched along the shore.

## Strictly physical body (`LOOK.depthWater.physical`)
- `T = exp(-waterDepth · (0.45, 0.14, 0.08))`, `body = mix((0.025, 0.16, 0.24), refractedBed · T, T.g)`, with the true depth from the depth buffer wherever the bed mesh is drawn; the same bathymetry profile estimates it elsewhere.
- Removed from the body: the painted depth-colour anchors, the shallow glow, the weed-water tint and the in-scatter ramp; the facet teal-shadow paint and most of the crest SSS teal are off over it.
- Far lake (past the 150–300 m depth-water fade) uses the same deep body colour: palette #2c6f86 → #276479.
- Kept on top: sky Fresnel (F0 0.02, exponent 5), GGX sun glints (roughness 0.05), caustics on the bed, refraction 0.05.

Unverified on a GPU: all of the visuals.
