# Look 34: Grant's refractiveWater.js (opt-in), clear summer sky, one smooth slope, dry bed, 4x kelp

Nothing here is verified on a GPU. Physics, boat dynamics and cameras are untouched.

## refractiveWater.js
- The sim had no refractiveWater.js: its water is env.js's shader (depth pre-pass, planar reflections, waves,
  night water, quality tiers), which already reads the sim's wind in knots each frame.
- refractiveWater.js is added exactly as Grant sent it. It is opt-in so nothing is lost: open the page with
  ?water=refractive (or #water=refractive). By day its plane then replaces env.js's water inside the near pass
  (320 m); env.js's water stays past that, and at night.
- Each frame: water.update(elapsedTime, currentWindKnots), with the sim's true wind (S.wind.tws ÷ KT).
- It needs a normal map: a tileable procedural ripple map (256²) is generated in app.js (no downloads).
- addCaustics is not used (it needs a caustics texture; env.js's caustics stay on the bed).
- While it is on, env.setUnderwaterTint(0): bed, rocks and kelp render in their natural dry colours, no cyan.

## Sky, fog, light (LOOK.daylight / haze / hemi / exposureDay)
- Sky stops: zenith #1868c4, mid #67a6e6, horizon #b5dfff; the PMREM environment is re-baked from it.
- FogExp2 1.8e-4 in #c4e4ff; exposure 0.95; hemisphere 0.30; sun #fff8eb at 3.8.

## Bathymetry (LOOK.lakebed.bathy)
- The profile was already one exponential curve (no clamp or step in bathyDepth). Removed the 0.35 m sandbar bump
  at 24 m, halved the undulation, and deepened the channel to 16 m: 0 m at the beach → −16 m offshore.
  The DEM's lake quads sink below it automatically (−18 m). The water's estimate (baDepth) follows the same curve.

## Lakebed colours and kelp
- Sand #c8b48a (shore and shallows), warm-brown silt #5a5040 (was a dark teal); weed #1b2b18 / #3b421c.
- Kelp 4400 tufts (~317k tris), clusters of 6–12 within 1.3 m, only inside the beds at 0.4–3.5 m;
  olive (50 %), golden-amber (30 %), russet-copper (20 %). Very shallow tufts are made smaller to stay ≥ 0.25 m under.
