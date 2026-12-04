# Look pass 08: forest, shore and atmosphere

Tunables: `LOOK.forest`, `LOOK.haze`, `LOOK.shore`, `LOOK.windows` in look.js.

## Changes
- **Trees (terrain.js):** base→tip colour gradient in the conifer shader (trunk end × `baseDark`, tips × `tipWarm`, lighter and warmer) and ground AO over the bottom `aoHeight` of each tree (`aoStrength`), replacing the fixed 0.7 lower-bough darkening. New shared uniforms `uTreeGrad`, `uTreeTip` on `TREE_LIGHT`, so landmarks' trees get them too.
- **Instance variation:** lean ±`leanJitter` rad (was ±0.03), whole-tree scale ±`scaleJitter` from a position hash (clamped to the 13–42 m real-size range the tests guard), one of three `hues` tints per tree. No extra `rand()` calls, so the forest layout is unchanged.
- **Haze:** FogExp2 density `densityDay` 1.25e-4 (was 8e-5, atmosphere.js). By day the height haze now uses a 140 m scale height (`heightFalloff`, was 910 m) and ×`heightBoost` density at the waterline: thick over the lake, thinning fast up the hills. Night keeps the legacy haze. Land and water share the same uniforms, so the far shore still fades as one.
- **Sun-warmed fog:** land and water fog colour warms (×1.22, 1.0, 0.72) looking toward the sun, by `sunWarm` × (view·sun)^4.
- **Wet sand:** a darker, glossier strip `wetSandWidth` m wide above the waterline on beaches, × `wetSandDark`.
- **Windows:** lit-pane brightness spans `minGlow`..`maxGlow` (material intensity × maxGlow), warmth spread by `warmJitter`.
- **Buoys:** a warm day rim (LOOK.boat rim colour, strength and power), off at night.

## Not done / limits
- Docks: no rim added (their materials are merged into landmark geometry with vertex colours; a rim there would recompile every landmark material).
- Nothing here is checked on a GPU. GLSL parses (same 39/46 harness-only warnings as the baseline); _terr_test, _terrain_guard, _trees_preview, _app_ui, _app_smoke, _envtest pass.
