# Look 36: Lake CdA 10 kt NW chop, clear 60–90 m shelf, fuller freshwater reef

Two briefs from Grant (22:21), shipped as one update.

## Waves (waves.js, env.js)
- `WAVES` is now four short NW chop waves. The look 35 ocean swells were 28, 17, 9.5 and 4.8 m.

  | λ (m) | amplitude (m) | Q | direction |
  |---|---|---|---|
  | 5.2 | 0.075 | 0.16 | (0.71, 0.71) |
  | 3.4 | 0.048 | 0.14 | (0.86, 0.51) |
  | 2.1 | 0.028 | 0.12 | (0.52, 0.85) |
  | 1.3 | 0.015 | 0.10 | (0.78, 0.62) |

- `chopScale(kt)` is 1.0 at 10 kt, 0.38 at 4 kt and 2.0 at 20 kt. Crest to trough measures 0.30 m at 10 kt, 0.45 m at 15 kt and 0.61 m at 20 kt.
- `sampleWaveSurface` and the water vertex shader use the same equations, through `uWaveA` / `uWaveB`.
- `SHALLOW_FADE` is 0.5 m (was 1.8), so the chop runs onto the shelf and only fades at the waterline.
- New `PHYS_L` / `physResponse`. The boat feels each component × 1 / (1 + (2.6 / λ)²), because a 4.3 m hull and 1 m foils average out waves shorter than themselves. `physics.js` passes `phys = true` to `heightAt` / `velocityAt`. The drawn water is unfiltered. Classic mode is unchanged (factor 1).
- `?waves=classic` still restores the 10-component sea and the old physics coupling.

## Foam (env.js)
- The Worley `laceW` crest-foam web is deleted. `LOOK.foam.crestFoam.strength` is now 0 and documents the removal.
- In its place is a soft 3-octave fBM wind-streak mist, stretched 9 m along the wind and 1.1 m across.
  - Gated by `smoothstep(13, 20, uWindSpeed)` × `LOOK.foam.windStreaks.strength` (0.22).
  - Rides the crest mask and fades out by 400 m.
- The micro-cap streaks are gated by the same `smoothstep(13, 20)`, so 10 kt is clean.
- Boat-wake foam and shore lace are unchanged.

## Bathymetry (terrain.js `bathyCurve`, env.js `BATHY_GLSL`)
- On the shelf: shelfTo · (0.4u + 0.6u²), with u = d / 85.
  - Depths: 0.53 m at 20 m, 1.35 m at 40 m, 2.44 m at 60 m, 4.2 m at 85 m.
- Past the shelf: a cubic Hermite down to the 22 m channel over 120 m, starting at the shelf's own slope (0.079 on both sides). It is C¹ and monotone.
- `LOOK.lakebed.bathy`: `shelfTo` 4.2, `shelfAt` 85, `deepReach` 120, `reach` 205.
- One GLSL copy (`BATHY_GLSL`) feeds both the water VS depth fade and the FS `baDepth`.

## Optics
- `refractiveWater.js`: `uAbsorb` (0.46, 0.095, 0.125), caustics 0.42, still with the warm (1.0, 0.95, 0.82) tint.
- `look.js` depthWater absorption uses the same values. Caustic strength is 1.2 (was 1.1) and `warmTint` is (1.0, 0.95, 0.82).

## Lakebed shader (terrain.js FS, weedMask.js)
- Weed mask warp follows q = p + fbm(p·0.04)·8 (`warpScale` 25, `warp` 8).
- Cover is `smoothstep(0.18, 0.88)` followed by a second smoothstep. The dapple only thins it (0.72 + 0.28·dapple).
- The JS twin in weedMask.js matches, so the kelp is still placed exactly on the painted beds.
- Three-step floor: open sand #9c8862 → mottled sandy-olive gravel #5e6345 (at 0.5) → core weed #283823.
  - The blend gets ±0.12 fine grain, applied only where it is already turning.
- Sand stays sand across the shelf: deep sand from 3 m, silt from 4.5 m (were 2 m and 2.5 m).

## Underwater life (underwaterLife.js)
The whole 15–85 m shelf, bed 0.4–4.5 m deep. Everything is named `terrain.uw*`, so it renders in the refraction pre-pass.

| Item | Count | Size | Placement | Colours |
|---|---|---|---|---|
| Kelp | 1,800 tufts of 5–7 arched blades (one mesh per blade count) | 0.8–2.2 m tall | In the weed beds, sway pinned at the root | Emerald #3d8c4a, olive-lime #7aa838, golden-amber #c99732, bronze #9c632b, each over a dark root |
| Bushy / fan seaweed | 900 low star clusters (9 fronds, a third standing up) | 0.6–1.1 m wide, 0.35–0.75 m tall | Half at rock bases, half on the feathered bed edges (cover 0.12–0.6); gentle sway | Russet #a84232, amber-orange #cc6e2d, chartreuse #8cb835, sea-teal #2b8a7e |
| Coral / sponge | 450 clusters of 4–6 tapered or flared tubes with knobbed tips | 0.35–0.85 m | Only beside rocks 0.5–3.8 m deep | #d96b52, #dba53b, #7d4e7a, #3eb09c; roughness 0.8, metalness 0 |
| Rocks | 150 clusters (was 80) | — | 0.4–4.2 m deep | — |
| Fish | 8 schools (was 5) | — | 0.6–4.2 m deep | — |

Triangles on the high tier: kelp 129k, bush 65k, coral 60k, rocks 48k, fish 2k, about **304k** in total. Look 34/35 was about 350k (4,400 kelp × 72). The synthetic check confirms that every top stays at or below y ≈ −0.25 m.

## Spawn and demo path
- `course.js`:
  - offset 45 (was 75), startOffset 40 (was 75), offsetPreGybe 80 (was 120).
  - Manual keeper: keepNear 30, handBackNear 22.
- `demo.js` `DEMO_START` = { x: 480, offset: 50 }. `app.js` turns this into a pose through `course.corridorZ` and uses it for the demo and for Reset. Before the course loads, the boat starts at the origin as before.
- `demo.js`: stage 0 only counts liftPct > 30 % once t > 8.5 s. Without this, the chop's orbital flow could send the crew onto the wire unpowered and roll her in.

## Checks (headless; nothing here is rendered)
- Course autopilot (DEM shore), 6 min per foil per sea:
  - 12 kt and 20 kt: 0 capsizes. Shore distance on the legs is about 36–55 m (gybes swing out to about 100 m), with a minimum of 21 m at 20 kt.
  - 8 kt: J 3 and T 7 capsizes (same as the baseline: 0–4 with the old sea, 2–7 in look 35).
- Demo at 10, 15 and 20 kt with J, Z and T: all fly, none capsize. Liftoff takes 10–12 s.
- From the near-shore start, the demo stays 41–56 m off at x 480.
- Straight reach for 90 s: pitch is at most 10° (look 35: 19–23°).
  - One regression: J at 11–12 kt with fixed trapeze crew lifts, ventilates one foil and capsizes. Classic sits on its hulls there, and J at 13 kt or more is fine.
- Main suite: all pass, including `_app_smoke` and `_look01`, which failed in look 35. `_define_dup` is clean, and the GLSL scan is at its baseline (91 shaders, 46 three.js-injected names).
