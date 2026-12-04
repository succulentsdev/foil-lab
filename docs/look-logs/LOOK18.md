# Look 18: daylight HDR (bright PNW afternoon, AgX by day)

Scope: tone mapping, day sky and sun, HDRI hook, water colour, weed beds, haze, sand and turf. Physics untouched. Backup: `_backup-pre-look18/`.

## Lighting
- Day tone mapping ACES → AgX (`LOOK.toneMapping`), exposure 1.01 → 1.05; night stays ACES (`LOOK.toneMappingNight`).
- New `tonemap.js`: CPU twins of three r160 ACES and AgX plus an inverse, so the painted sky stops, fog colour and the water's sky reflection stay exact under AgX (water shader gets an AgX branch).
- Sun #fff7e8, intensity 3.8, elevation 14° → 40° (shorter, crisper shadows).
- HDRI: `assets/manifest.json` day entry → `env/daylight.hdr`, intensity 1, background true (drives scene.environment and the visible sky). Until the file is there the procedural sky stays (the browser logs one 404).

## Fallback sky (`LOOK.daylight`)
- Stops: zenith #6da4d8, mid #a8c7e4, horizon #dce8f2, toward the sun #e9eef0; turbidity 2.6 → 2.0, Mie 0.0055 → 0.0035.
- Clouds 0.3 → 0.18 cover, white tops and blue-grey bases (were coral-peach and rose-grey); sun wisp off; golden sun core 0.8 → 0.35.

## Water
- Depth anchors: 1 m #2d8a7e, 3 m #1f8075, 5 m #1b7a72 (jade), 9 m #125f6a, 14 m+ #0d4a5e (Pacific teal); far palette to match.
- F0 0.015 → 0.02, glint roughness 0.08 → 0.05, reflection desaturation 0.25 → 0.1 (pale-blue sky Fresnel toward the horizon).
- Weed beds 0.6–3.2 m (was 1–4 m), dark olive-green #2e3a1e, stretched 3.2× along the shore from the shore-distance gradient; underwater sand #c8bb9e.

## Haze and shore
- FogExp2 colour → #a6bfd4 cool blue (density unchanged: under 0.2 % inside 300 m); sun-side warming 0.21 → 0.08.
- Beach sand #cfc2a8 (shader pair #d5c8ae/#c7baa0); wet strip 0.6 dark over 1.8 m (was 0.66 over 1.4 m); dock lawn #5a8a3a.

Unverified on a GPU: all of the visuals.
