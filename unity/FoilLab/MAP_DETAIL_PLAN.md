# Map Detail Plan (Phase 1: read-only audit, nothing in the project was changed)

Goal: make every real-world map recognisable and maritime-rich, with no change to sim, `TerrainQueries` / SDF, or the green EditMode tests.
Project root is `FoilLabUnity/FoilLab/` (the outer `FoilLabUnity/Assets` is a stale duplicate, see `AUDIT_REPORT.md` P0-1).
Evidence labels: **measured** (decoded from the baked DEM / bake files), **inferred** (read from DEM images or code comments), **guess**.

## 0. Findings that change the brief

1. **Only CdA is playable today** (measured). `TerrainView.lakes` is `[]` in all three scene instances and `FoilLabMenu.Baked = { "cda" }`. Tahoe, SF Bay, Garda and Hood River have baked DEMs, terrain bakes and `MapEnvironmentProfile` assets, but the menu cannot launch them. `FantasyMapView` is not in the scene either. The "wait for my Play Mode check" gate is impossible for those maps until they are wired. **Step 0 of Phase 5 is wiring `lakes[]` (one Inspector task, no new code).**
2. **No external-asset pipeline exists in this session** (measured). The project holds zero `.glb/.fbx/.blend` files. No Blender install was found. No Blender MCP or Unity MCP tool is exposed here (the Unity MCP package is in `manifest.json` but not callable). The brief's "build via Blender MCP" cannot run as written. See decision D1.
3. **Content is baked from the web build, not authored in Unity** (measured). Terrain, trees and CdA landmarks come from `.bytes` FLTB bakes made by `unity/tools/extract_*.mjs`. Landmark bakes for other lakes do not exist. New content must be additive (new bake or prefab), never an edit of the existing `.bytes`, so the parity and golden tests stay valid.
4. **The 24-test red baseline pre-exists** (`HANDOFF.md`: Clouds 1, ClassBake 9, FantasyBake 10, LakeQueries 4). "All tests stay green" can only mean "no new failures vs that baseline". Verification will diff against it.
5. **Fantasy maps already have 3+ authored focal structures each** (measured, table in section 4). Recommendation: do not touch them.

## 1. Scale, orientation, frame (all maps)

| Item | Value | Label |
|---|---|---|
| World scale | `WORLD_SCALE = 0.7`: every horizontal **and** vertical DEM metre is multiplied by 0.7 (`TerrainQueries.cs:14`, `Decode`). Proportions are true, absolute size is 70 %. Boats are not shrunk, so a boat looks about 1.43x larger against the land than reality. | measured |
| DEM levels | near ±1600 geo m (3.1 m/px), mid ±8000 (15.6 m/px), far ±40000 (156 m/px). World half-extents are 1120 / 5600 / 28000 m. | measured |
| North | Web frame: north = −z, east = +x (PNG row 0 is north). Unity applies `F = diag(1,1,-1)`, so **Unity north = +Z, east = +X**. Confirmed by geography: SF Golden Gate sits bottom-left (SW) of the Berkeley origin, Tahoe is N-S, Hood River runs E-W. | inferred, 5/5 consistent |
| Origin (0,0) | Centre of every DEM. cda: NIC / north-shore course. tahoe: Tahoe City (W shore). sfbay: about 2-3 km W of Berkeley shore ("Berkeley Circle"). garda: Riva / Torbole. hoodriver: Hood River waterfront. | inferred from menu subtitles + DEM |
| Relief | True to life. Far-DEM maxima in geo m above lake: CdA 1283 (Mt Spokane region), SFBay 1134 (Mt Diablo 1173), Garda 3400 (Adamello), Hood River 3346 (Mt Hood 3429). Not flat. | measured |
| Water datum | Land below lake level is clamped to 0 (`Math.Max(hh,0)`), `land h<0` fraction is 0.00 on all maps. Basins lower than the lake (Carson Valley east of Tahoe, Spokane valley) render as flat plains at lake level. | measured |

Placement rule for every new object: author at real metres, scale uniformly 0.7, position from a geo anchor (east km, north km from origin, converted by 0.7 and the Z flip), Y from `TerrainView.Queries.HeightAt()` (read-only). One `GeoAnchor` conversion lives in one place.

## 2. Shoreline and navigable water (how placement stays safe)

- `TerrainQueries.IsWater / DistanceToShore / HeightAt / BeachAt` are the only shore truth. CdA uses the baked 1024² SDF (4 m texels, 4096 m square about (700,-100)). The four other lakes build an EDT at load (`BuildLakeSdf`, 4096 m square about the origin). Beyond that square it falls back to DEM chamfer distances (coarser).
- Rule: a prop on water needs `DistanceToShore > +clearance`, a prop on land needs `< −clearance`, checked in an Editor validator, not at runtime.
- Keep-out for sailing lanes: CdA `course.json` obstacles (boardwalk piles, r = 6 m, x ≈ 1031-1046) and the NIC → Resort reach (x 295 → 1023, z ≈ -216 → -178). No new geometry inside 30 m of that line or inside the spawn radius (~100 m). Other lakes have no course data, so their lane is "origin ± 600 m" (guess) until the user confirms.
- Colliders: the sim is a custom 6-DOF solver, not Rigidbody. Nothing in `TerrainQueries` knows about meshes, so a new collider would not stop the boat. Piers and bridges that must block need a `CourseView`-style circle obstacle list, not a Unity collider. This is a scope question (D3). Default: visual only, plus circle obstacles for piers a boat can actually reach.
- Existing mast-height reference: the boat classes top out near IMOCA 29 m. Golden Gate world clearance is 67 m × 0.7 = 47 m, so it never collides.

## 3. Per-map plan (real-world lakes)

Existing bake content per map (measured). Every non-CdA lake uses the **same** fir / ponderosa tree set.

| Map | Terrain tris | Tree/ridge instances | Landmark bake | Underwater |
|---|---|---|---|---|
| cda | 577k | 103k | yes: resort, boardwalk, piers, boats, lamps, pines (x 85…1331, z −570…173 web) + buoys | rocks, kelp, bush |
| tahoe | 460k | 107k | none | yes |
| sfbay | 351k | 69k | none | none (near level is 100 % water) |
| garda | 567k | 107k | none | yes + fish |
| hoodriver | 607k | 107k | none | yes + fish |

Distances below are read off the DEM images (±1 km) and are the starting coordinates for Phase 2 anchor-fitting, not final.

### 3.1 Lake Coeur d'Alene (`cda`), the only one wired
- **Geographic fixes:** none to scale or relief. Shape verified against the far DEM (lake bends south, Spokane River arm west, Pend Oreille north). Missing: Tubbs Hill is only DEM + generic pines (no rocky shoreline, no trail), Independence Point, Sanders Beach, Spokane River outlet, NIC dyke have no geometry.
- **Hero landmarks (6):** Tubbs Hill (forest cap + rock shoreline apron, about 1.5-2 km E of NIC, inferred); Resort tower and boardwalk (**already baked**, keep); Independence Point (sandy spit); NIC beach and dyke; Spokane River outlet and bridge (west end); layered ridge silhouette (already ridge trees; add atmosphere layers only).
- **Props:** mooring field and docks near Sanders Beach, 3-4 channel buoys, a swim-platform, shoreline boulders on Tubbs.
- **Assets:** reuse the existing landmarks bake as the base. New: Tubbs rock apron (instanced boulders), Independence Point spit mesh, Spokane bridge (parametric), NIC dyke.
- **Risk:** the course reach passes NIC → Resort; Tubbs and Independence Point sit just east of NIC, so they must stay outside the 30 m lane clearance.

### 3.2 San Francisco Bay (`sfbay`)
- **Geographic fixes:** wrong biome (conifers on Marin and the East Bay hills; should be grass, coastal oak, eucalyptus, scrub). Near DEM is 100 % water so `terrain.near` has 0 tris and nothing sits close; every landmark is 6-14 km away and needs far-range culling (`hideBeyond` on the CdA bake is 3500 m).
- **Hero landmarks (6, offsets from origin in geo km, E+/N+, inferred):** Alcatraz (≈ 6.2 W, 4.8 S; DEM shows it as an 8 ha island) cellhouse + water tower + lighthouse; Golden Gate Bridge (≈ 11 W, 6 S; towers 227 m, deck clearance 67 m; strait is only ≈ 10 far-DEM pixels wide); Bay Bridge + Yerba Buena (≈ 1.8 W, 4.2 S); SF skyline (Transamerica, Salesforce, Coit, ≈ 4.4 W, 8.3 S); Angel Island (≈ 7 W, 1 N, **already in DEM**, needs only vegetation); Marin Headlands (north of the Gate, DEM only).
- **Props:** red/green channel buoys on the Berkeley Circle approach, Berkeley breakwater, ferry-lane markers, moored ships off Oakland (instanced).
- **Assets:** parametric GG (two towers, cable catenaries, deck, lighting), Bay Bridge (one eastern span + one tower set), skyline as a **single merged vertex-colour mesh** with 12-15 simple towers (silhouette distance 12 km makes detail pointless), Alcatraz as a small hand-built group.

### 3.3 Lake Garda (`garda`)
- **Geographic fix (important):** the DEM is **rotated about 90° CCW** against reality (inferred): the real lake is N-S with the narrow fjord at the north; here the narrow end (Riva) is at the west and the lake widens eastward. Real east (Monte Baldo) is therefore the **north** side. Needs a per-map `northYawDeg` in the geo anchor table, found by fitting two anchors, before any landmark is placed. Confirm against the web `areas.js` (not in this repo).
- Biome: current fir/ponderosa is wrong for the Mediterranean shore. Needs cypress, olive, stone pine and terracotta towns.
- **Hero landmarks (6):** Limone / Riva limestone cliffs (steep walls from the DEM: near-DEM land reaches 608 m); Monte Baldo ridge (DEM, add rock/scrub colour band); Scaliger Castle, Malcesine (about 12 km from Riva in real life, so it lands near the mid/far edge); Torbole wind-gap with surf beach; Riva town cluster; Sirmione (far south, probably outside ±28 km, so cut).
- **Props:** cypress rows, terracotta village clusters (instanced, ≤ 8 building variants), harbour breakwaters, small ferries at distance.
- **Assets:** castle parametric (tower + curtain wall + keep), town = 8 house prefabs instanced on slope-aware points.

### 3.4 Lake Tahoe (`tahoe`)
- **Geographic fixes:** one bad DEM pixel, a far-DEM max of 2300 m at ≈ 9 km E, 9 km N of origin on the north shoreline (measured). Real maximum is ≈ 1400 m above the lake, and the terrain mesh bbox agrees (960 world m ≈ 1371 geo). It must be despiked in the *loader-side sanitiser*, not by editing the baked PNG (parity tests). Snow line missing on the Sierra crest.
- **Hero landmarks (4):** Emerald Bay + Fannette Island (≈ 24 km S of Tahoe City, so in the far level only; reads as a bay notch, the tea house is 10 m tall = invisible, **cut the tea house**); Sierra crest with snow cap (shader/vertex tint above ≈ 800 m world); Mt Rose and the NE ridge (DEM); timber piers around Tahoe City.
- **Props:** timber piers, channel buoys, granite boulders along the west shore (Jeffrey pine/fir are the right biome, keep).
- **Assets:** one pier module, one boulder set, snow-tint via existing terrain shader parameter if available (check in Phase 2).

### 3.5 Columbia Gorge / Hood River (`hoodriver`)
- **Geographic fixes:** none to scale. Mt Hood present in the far DEM (3346 m). River flows W (picture). Dry east side should shift to oak/grass; fir + ponderosa is acceptable on the west.
- **Hero landmarks (5):** Hood River bridge (an actual truss bridge at the origin, ≈ 1.4 km, **measure span against DEM water width at Hood River**); layered basalt gorge cliffs (DEM + rock tint); Mt Hood on the south horizon (DEM; add snow tint and haze); Event Site / sandbar launch (a sand strip, check that the DEM has it at 3.1 m resolution); Bonneville-direction ridge line (DEM).
- **Props:** windsurf-launch beach, channel markers, a barge dock.
- **Assets:** truss bridge parametric (10 repeated bays, trivially instanced).

### 3.6 `OpenOcean_Template`
A profile with empty `mapIds`; no map uses it. No landmark work. Leave as is.

## 4. Fantasy maps: no change recommended

All ten maps already contain authored, tile-wrapped focal structures (measured from the bakes), for example: sunken-megacity 245 building meshes + viaduct + masts, cloud-sea 64 peaks + chains + waterfalls, volcanic-caldera amphitheatre + organ pipes + arches, prismatic-salt-flats bismuth + arches + monoliths, clockwork-lotus 18 torii + 8 great structures, antarctic-labyrinth 112 bergs + 87 cathedral pieces. They wrap every 1600-3000 m, so they already act as navigation references. They are not in the scene and 10 FantasyBake tests are red. Adding more geometry would raise the count of unverifiable changes. Revisit only after `FantasyMapView` is wired and the FantasyBake failures are fixed.

## 5. Biome and foliage strategy (Phase 3)

- Use the existing GPU-instanced tree path (`TerrainView` already batches with `ComputeBuffer` instancing, about 100k instances per map). Add species by adding **new instanced batches**, not by editing the baked ones. Budget: total instances per map stay ≤ today's ≈ 107k, so new species replace conifers on the wrong-biome slopes (SF, Garda) instead of adding to them.
- Species table: cda/tahoe/hoodriver keep fir + ponderosa; sfbay = oak, eucalyptus, grass-scrub; garda = cypress, olive, stone pine.
- Buoys: `BuoysView` and `buoys-high.bytes` exist (CdA only). Bobbing: sample `WaveModel` through the same interface `BoatRigView` uses (CPU/GPU already synced, `WaveProfileSyncTests` guards it). No new wave code.

## 6. Performance budget (Phase 4)

- Existing tris per map: 350k-607k terrain + instanced trees. New budget per map: **+150k tris and +40 draw calls max** on `high`, **+60k / +15** on the `mobile` (Lite) quality (guess, to be replaced by a measured frame time on the user's machine in Phase 5).
- The project culls with a custom `hideBeyond` radius, with no `LODGroup`. Use `LODGroup` for landmark prefabs (3 LODs: full / 40 % / billboard-or-box silhouette), keep `hideBeyond` for instanced props.
- Instanced props: shadow casting off beyond 300 m, tiny props (buoys, pilings) never cast.
- Compound colliders only where the boat can touch; **no MeshColliders** (and see D3 above: the sim does not read Unity colliders at all).

## 7. Tests and safety rails

- Do not edit: `TerrainQueries.cs`, `ShoreField.cs`, any `Data/Baked/*` file, `WaveModel`, `FoilSim`. New code goes in a new folder (`Runtime/Landmarks/`) plus an Editor-only validator.
- New EditMode test per map (cheap): every anchor resolves to land/water as declared and clears the lane keep-out. This is the one new behavioural test the work earns.
- After each map: compile check, EditMode run diffed against the 24-failure baseline, then your Play Mode check. Unity MCP is not callable in this session, so compile and test results will come from the Unity Editor batch mode or from you (D2).

## 8. Open decisions (defaults chosen, tell me to flip)

- **D1 Asset pipeline.** Default: **parametric C# mesh generators** (towers, bridges, castle, houses, piers) baked to Mesh assets in the Editor, vertex-colour trim material, three LODs by segment count. No Blender needed, deterministic, testable, matches the project's bake style. Alternative: install Blender (plus its MCP) and use the `foil-lab-boat-modeler` style loop for organic hero pieces (Alcatraz, Tubbs rocks). The GLB loader (`GlbTFastLoader`) already exists if you take that route.
- **D2 Verification channel.** Default: Unity batch-mode compile + EditMode test run from the CLI. Alternative: you enable the Unity MCP tools in the session.
- **D3 Collisions.** Default: visual-only plus circle obstacles (the project's own `CourseView` mechanism) for reachable piers. Alternative: add a generic obstacle list to the sim, which touches physics and is out of the brief.
- **D4 Rollout order.** CdA first, as asked. SF Bay needs the lake wiring and far-range culling work, so it also carries the most risk; Garda needs the rotation fit. Suggest: CdA → Tahoe (simplest wiring + data despike) → Hood River → SF Bay → Garda, unless you want SF second.
- **D5 Cuts.** I recommend cutting: Fannette tea house (invisible at 24 km), Sirmione (outside the far DEM), all fantasy maps this pass.

## 9. What I did not verify

- Exact geo coordinates (no georeference file in the repo; `areas.js` is web-side). Offsets above are read from DEM images, ±1 km.
- Garda's 90° rotation and Hood River bridge span are inferences from DEM shape.
- The Tahoe spike location is from the far DEM only; the near/mid levels were not scanned.
- Console and compile state: Unity was not opened.
- Draw-call and frame-time baselines: not measured (would need Play Mode).

---

## Addendum: Phase 5 progress and corrections (2026-12-09)

**Corrections to section 1** (found in `foil-lab-src/areas.js`, which has real georeferencing):
- North is **not** -z / +x east. Each frame has an origin lat/lon and a bearing for +x: cda 100°, tahoe 100°, sfbay 100°, garda **200°**, hoodriver now **60°**. `Runtime/Landmarks/GeoFrame.cs` converts lat/lon to world metres and gives the north vector. This confirms the Garda rotation inferred earlier.
- The earlier "Tahoe despike" was dropped: the baked mesh already tops out at about 1,371 m.

**Done**
- CdA: Tubbs Hill shore boulders (one merged mesh, one draw call, `LODGroup`).
- Scene wiring: `lakes[]` filled for tahoe, sfbay, garda, hoodriver on the terrain `TerrainView` and `EnvironmentView`. CdA-only content (landmarks `TerrainView`, `BuoysView`) now skips other lakes.
- Tahoe: west-shore boulders and three timber piers.
- Hood River map **re-centred on Cascade Locks** (user request): `areas.js` + `tools/bake_area_dem.py` origin 45.6760, -121.8960, bearing 60; DEM, terrain high/low, ground bakes and the hoodriver golden files regenerated with the repo's own tools and copied in. Lake level 23.58 m, start capsule 99.8 % water.
- Bridge of the Gods at the river neck, world (-1520, 1160) in the web frame (about 260 m span in the DEM; picked from the DEM, so real position is only good to about 1 km). Truss, deck 29.5 m, piers every 140 m at most. Visual only.

**Changed outside the Unity project:** `foil-lab-src` (branch `unity-compile-fixes`): `areas.js`, `tools/bake_area_dem.py`, `assets/areas/hoodriver-*.png`, and the hoodriver bakes and goldens under `unity/FoilLab`. All tracked; `git checkout` reverts them. Previous Unity-side hoodriver files are backed up in the session scratchpad (`hood-backup`).

**Next:** SF Bay (new biome, far-range landmarks), then Garda. Tahoe snow tint still open.

### Addendum 2: SF Bay and Garda (2026-12-09)
- All positions come from real lat/lon through `GeoFrame`, first checked against the baked DEMs (water / land / height agree at every anchor).
- **SF Bay** (`LakeShoreProps.SfBay`): Golden Gate (suspension builder, 159 m towers, 47 m deck), Bay Bridge west crossing (simplified truss), 15-tower skyline incl. Transamerica / Salesforce / Coit, Alcatraz buildings. The bake's conifers are skipped for `sfbay` only; oak/grass vegetation is not added yet (hills will look bare).
- **Garda** (`LakeShoreProps.Garda`): Scaliger Castle (Malcesine, 6.7 km out), terracotta villages at Riva, Torbole, Limone, Malcesine, cypress groves, limestone shore rocks. Cliffs, Monte Baldo and the Torbole wind gap are DEM only. The bake's conifers are kept (montane forest is plausible; the lakeside cypress is added on top).
- Not done: Tahoe snow tint, SF oak/grass trees, Garda olive groves and limestone cliff tint (both need terrain shader or new tree batches). Nothing seen in Play Mode yet.
- EditMode: 146 tests, 145 passed, 0 failed, 1 skipped.
