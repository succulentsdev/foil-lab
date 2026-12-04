# Look 43: live gradient and caustics back, clean lakebed, mossy 3D rocks

Base: look 42 (testing build). Source of the restored look: `foil-lab-sunsetlive` (look 36). Originals are in `Claude outputs/backup-pre-water-refactor/`.

## What changed
- **Water body (env.js, refractiveWater.js, look.js):** look 39's per-channel `woBody` (smoothstep to a saturated deep colour) is replaced by look 35/36's `dwVolume` / `dwBodyT` (shallow tint to mid teal to deep edge). The near model still passes the refracted ray length, so refraction is unchanged. `refractiveWater.js` now reads its palette from `LOOK.depthWater`, so the near water and env.js's far water stay one body.
- **Tint:** shallow and mid tints x `tintMul` (linear R,G,B), about 2.3 % darker and bluer.
- **Caustics (env.js):** live's dual-layer Worley lace (`laceW`), sampled at the refracted bed point, back in place of the look 39 ridge filaments. `woCaustic` / `woCauRidge` and the `cau*` constants in waterOptics.js are now unused.
- **Lakebed (terrain.js):** the look 39 painted rock / weed-clump / silt-patch block and its helpers (`terVor`, `terRockPal`) are removed. The painted weed floor is scaled by `weedPaint`.
- **Props (underwaterLife.js, look.js):** rocks get slope-driven moss on up-facing faces; palette gains browns and mossy greens; rock depth reaches 5.5 m; kelp 1600 to 900, bush 1000 to 600.

## Tuning constants
| What | Where | Value |
|---|---|---|
| Shallow / mid tint gain (linear R,G,B) | look.js `depthWater.tintMul` | `[0.95, 0.975, 1.05]` |
| Tint base colours | look.js `depthWater` | `shallowTint 0x2a6b48`, `midTeal 0x0a6e63`, `deepEdge 0x042c40` |
| Absorption per metre (`uAbsorption`) | look.js `depthWater.absorption` | `[0.46, 0.095, 0.125]` |
| Gradient rates (`DW_VG1`, `DW_VG2`, `DW_VDIST`) | look.js `depthWater.volume` | `0.24`, `0.085`, `0.45` |
| Far deep tint under reflections | waterOptics.js `deepUnder` | `0.25` |
| Caustic strength (`DW_CSTR`) | look.js `depthWater.caustics` | `strength 1.2 x shallowBoost 1.35` |
| Caustic depth fade, size, edge width | look.js `depthWater.caustics` | `attenuation 0.28`, `maxDepth`, `near`, `scale`, `width`, `mean 0.2`, `contrast 0.9`, `weedCut 0.65` |
| Refractive-mode caustic strength (`uCausticStrength`) | refractiveWater.js `causticStrength` | `1.5` |
| Painted weed floor share | look.js `lakebed.floor.weedPaint` | `0.35` |
| Rock moss | look.js `underwaterLife.rocks.moss` | `colors [0x5b6e2f, 0x3f5426]`, `cover 0.75`, `ramp [0.35, 0.85]` |
| Rock palette / depth | look.js `underwaterLife.rocks` | `palette`, `depth [0.4, 5.5]` |
| Plant counts | look.js `underwaterLife.kelp.count` / `bush.count` | `900` / `600` |

## Not verified
Checked with Node syntax checks and the browser console for shader compile errors only. No pixels were compared against the target render, because the browser pane was hidden. `tests/_water_optics.mjs` still checks the old per-channel model and is expected to fail its colour calibration.
