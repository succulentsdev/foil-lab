# Look 23: perf 01 reverted, smooth bathymetry, sunset sky fallback

Backup: `_backup-pre-look23/`. Looks 21/22 kept.

## Perf 01 reverted (git revert 441e0cf)
- All trees back: no 350 m cap, no cone LOD, no chunking, ridge forest restored, far canopy tint gone.
- Shadow distances, reflection hide/proxy lists, and the far plane back to before perf 01. `PERF01.md` kept for history.

## Smooth lakebed falloff
- Bathymetry is one curve, depth = 12·(1 − e^(−d/171 m)), through 2.5 m at 40 m. Replaces the 2.5 m shelf plus straight slope.
- Depths along the curve: 5.3 m at 100 m, 8.3 m at 200 m, 9.9 m at 300 m, 11.4 m at 500 m.
- Same formula in terrain.js `bathyDepth` and in the water shader's new `baDepth()` (`BA_K`). The bed mesh and the water's depth estimate agree.
- `lakebed.bathy.smooth: false` brings the old profile back.

## Sunset sky fallback
- `LOOK.daylight.sunsetSky: true`: atmosphere.js ignores the daylight block (except the `hdr` hook). This restores the look 15–17 calm sunset: 14° sun #ffa458 → 40 % toward #fff3df, 4.25, peach/blue stops, warm haze, clouds 0.3 with the wisp.
- Day tone mapping back to ACES, the tone mapper those stops were tuned and inverted for. Exposure stays 1.0 (look 17 was 1.01).
- `LB_SUNK` follows the sunset sun's 4.25.
- `daylight.hdr` hook unchanged.

## Checks
- `_app_smoke` now follows `LOOK.toneMapping` instead of assuming AgX.
- No duplicate `#define`s; GLSL scan at baseline (46).

GPU look unverified here.
