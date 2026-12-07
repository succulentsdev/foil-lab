# Foil Lab → Unity port — Phase 1: audit and architecture blueprint

Branch: `unity-port`. No C# is written until this plan is approved.

How this audit was done: the import graph and every module header across ~24k lines of root JS, plus `src/maps/fantasy`. A shader-by-shader line audit (uniform lists, exact GLSL) happens at the start of Phase 3, where it is needed.

---

## 1. What exists today

### Simulation (pure math, no three.js; runs headless in Node)
| Module | Lines | Role | Port difficulty |
|---|---|---|---|
| `physics.js` | 813 | 120 Hz fixed-step VPP: hulls, sails (CE/CLR, backed jib), foils, rudder stall, ventilation, Kirchhoff yaw, helmsman PID, capsize/righting | Low: straight C# |
| `constants.js` | 317 | `HULL/RIG/CREW/RUDDER/HYDRO`, 10 `BOAT_CLASSES` profiles | Low → ScriptableObjects |
| `foils.js` | 150 | foil geometry + per-class foil params | Low |
| `waves.js` | 282 | 14-slot Gerstner/JONSWAP sea, **shared by physics and the water shader** | Low (CPU) + must match HLSL exactly |
| `demo.js`, `course.js` | 117 / 606 | autopilot demo, NIC→Resort course, shore keeper | Medium |
| `world.js`, `areas.js` | — | geo frame (+x = bearing 100°, +z = bearing 190°), `WORLD_SCALE`, lake areas | Low |
| `tests/_physics_gates.mjs` | — | 40 physics gates | Port as NUnit EditMode tests: **the parity oracle** |

### Scene and rendering
| Module | Lines | Contents |
|---|---|---|
| `env.js` | 3892 | night/day water `ShaderMaterial` (Gerstner VS, 12 FS wind waves, bathymetry curve, shore SDF, 10 foam contacts), sky, stars, moon, spray (3000 pts), foam collars |
| `terrain.js` | 2470 | 3 nested DEM height grids, instanced pine/fir forest, shore SDF, town lights; `MeshStandardMaterial` + `onBeforeCompile` (earth curvature, aerial fog) |
| `landmarks.js` | 1710 | Resort, Hagadone, NIC, pilings, buildings from JSON |
| `boat.js` / `classBoats.js` | 1757 / 519 | procedural Hobie and 9 other classes, sails, crew, rigging; `mergeGeometries` |
| `atmosphere.js` | 916 | three `Sky` (Preetham), fBM cumulus, PMREM env bake, light rig, FogExp2 |
| `firewatchAtmosphere.js`, `palette.js`, `look.js` | 322 / 216 / 493 | the art-direction layer and tuning tables |
| `refractiveWater.js`, `waterOptics.js` | 521 / 273 | hull/foil refraction, water optics presets |
| `wake.js`, `wakefield.js` | 548 / 241 | foam trails, foil spray, wake height field |
| `underwaterLife.js`, `weedMask.js` | 593 / 76 | lakebed props, weed mask GLSL |
| `post.js`, `godrays.js`, `tonemap.js` | 473 / 728 / 59 | MSAA HalfFloat target → UnrealBloom → OutputPass; shadow-map volumetric godrays; inverse ACES |
| `shadows.js`, `fog.js`, `clouds.js`, `sky.js`, `buoys.js` | — | shadow rig, fog, clouds, sky, marks |
| `cameras.js` | 611 | Follow / Foil / Orbit (OrbitControls) / Intro; critically damped spring in a boat-relative frame |
| `ui.js`, `menu.js`, `style.css`, `menu.css` | 998 / 353 | DOM HUD, segmented controls, telemetry, boat/lake/map menu |
| `src/maps/fantasy/*` | — | 10 fantasy/psychedelic maps, each with `windField(x,z,t)`, `distanceToShore`, `buildScene(group, kit)`, water and atmosphere uniforms |
| `quality.js`, `devtools.js` | — | quality tiers (phones get no post), perf meter |

### External libraries
- **Runtime:** only `three@0.160.0` (importmap, jsdelivr). No physics engine and no GUI library.
- **three addons used:** `OrbitControls`, `EffectComposer`/`Pass`/`ShaderPass`/`UnrealBloomPass`/`OutputPass`, `BufferGeometryUtils.mergeGeometries`, `Sky`, `GLTFLoader` with **Draco** and **KTX2**, and an HDR loader for `.hdr` envs.

### Assets
- Draco `.glb` boats with `Pivot_*` empties and `manifest.json` (classId, `glbWaterlineY`), plus optional HDRIs, pines and buildings.
- DEM PNGs (`cda-near/mid/far`, 4 other lakes), baked albedo JPGs, `shore-field.png`, **`shore-sdf.bin`** (custom binary), `cda-buildings.json`, `cda-trees.json`, menu JPGs.

---

## 2. Translation gotchas specific to this codebase

1. **Handedness.** Three's world is right-handed, Y-up. The sim's boat-local frame is +x bow, +y up, +z starboard; heading is yaw about +y with forward `(cos h, 0, −sin h)`.
   - **Rule: mirror Z at one boundary only.**
     - Position: `(x, y, −z)`
     - Quaternion: `(−qx, −qy, qz, qw)`
     - Euler angles: x and y negate, z keeps its sign
   - Procedural meshes get reversed triangle winding (or the mirror is baked in the mesh builder).
   - In Unity, boat-local starboard becomes −Z. The Unity transform therefore uses bow = +X, starboard = −Z, so no physics sign changes leak out.
2. **Keep the simulation in its native frame.** `FoilSim` (C#) uses exactly physics.js's axes and signs. Only `SimToUnity.cs` converts, once per frame.
   - The 40 gates then port with the same numbers.
   - "Preserve exact math" then means literally the same expressions.
   - Physics uses doubles in JS. The port uses `double` in the core sim, not `float`/`Mathf`, or the gates drift.
3. **Timing.** physics.js runs fixed 120 Hz substeps.
   - `Time.fixedDeltaTime = 1/120`, one `sim.Step(dt)` per `FixedUpdate`.
   - Render-side pose interpolation happens in `LateUpdate`.
   - The wind field uses `makeWindField(seed)`; its PRNG must be ported bit-exact, with no `UnityEngine.Random`.
4. **Colour pipeline (biggest visual-parity risk).** The project applies ACES *inside* materials and writes display-referred values. Water, wake, night sky and terrain fog are `toneMapped:false` and hand-tuned in display space. Three's fog mixes *after* tonemapping. The sRGB transfer runs once in OutputPass.
   - URP tonemaps the whole HDR buffer in post, so these shaders would be tonemapped twice.
   - Plan:
     - URP tonemapping off (Neutral/None) and color grading in LDR off.
     - Port three's `ACESFilmicToneMapping` (r160 fit) as an HLSL include, applied per material exactly where three does.
     - Unity linear color space, so sRGB conversion matches.
   - This reproduces the original instead of re-tuning every palette.
5. **`onBeforeCompile` patches to `MeshStandardMaterial`** (curvature drop, aerial fog, weed mask, bathy) have no URP equivalent. They become hand-written URP Lit-compatible HLSL shaders (Shader Graph can't express the fog-after-tonemap order).
6. **Water shader ↔ CPU waves.** The same 14 Gerstner components drive physics and the vertex shader. In Unity, `WaveModel` (C#) fills a `GraphicsBuffer`/uniform array each frame from the same struct, so they can't diverge.
7. **Instancing.** The forest, underwater life, spray and landmark repeats move to `Graphics.RenderMeshInstanced`, with matrices in reused `NativeArray`s (no GC).
8. **glTF.** Unity doesn't import `.glb` natively. This needs **glTFast** (`com.unity.cloud.gltfast`, Unity's official package), the one dependency that can't be avoided. Draco and KTX2 need its optional `com.unity.cloud.draco` and `com.unity.cloud.ktx` packages. Alternative: convert the glbs to FBX in the existing Blender pipeline (`scripts/boat-pipeline`) and skip all three.
9. **Data files.**
   - DEM PNGs: these must be read as raw texel data (`isReadable`, no sRGB, no compression, no mipmaps) or heights shift. Their encoding (8-bit vs 16-bit, packed RG) gets checked in Phase 2 against `terrain.js`.
   - `shore-sdf.bin`: a `.bytes` TextAsset.
   - JSON: `JsonUtility` where flat, otherwise a small hand parser (avoids adding Newtonsoft).
10. **Fantasy maps** are JS closures (`windField`, `buildScene`), loaded with dynamic `import()`.
    - Each map becomes a `FantasyMapDefinition` ScriptableObject (uniforms, particles, trail) plus a `FantasyMapBehaviour` subclass for `windField`/`buildScene`, in its own scene or prefab.
    - On-demand loading: additive scene load (no Addressables dependency).
11. **UI.** The DOM HUD and segmented controls map most closely to **UI Toolkit** (UXML/USS mirror HTML/CSS, including the mobile media-query behaviour via USS classes toggled by width).

---

## 3. Proposed Unity project layout

The Unity project lives in `unity/FoilLab/` on this branch, so the web build on `main` is untouched. Add a Unity `.gitignore` (Library/, Temp/, Logs/, UserSettings/) and Git LFS for `.glb/.png/.hdr/.bytes` under `unity/`.

```
unity/FoilLab/Assets/FoilLab/
  Runtime/
    Sim/            FoilSim.cs, SimState.cs, SimControls.cs, SimOutput.cs, Hydro.cs, SailModel.cs,
                    FoilModel.cs, Helmsman.cs, WindField.cs, WaveModel.cs, BoatClass.cs, Units.cs
                    (asmdef FoilLab.Sim: noEngineReferences = true; pure C#, mirrors physics.js / waves.js / constants.js)
    Course/         CourseLogic.cs, DemoAutopilot.cs, ShoreKeeper.cs, GeoFrame.cs (world.js, areas.js)
    Presentation/   SimToUnity.cs, BoatView.cs, BoatBuilder.cs (boat.js + classBoats.js meshes), BoatGlbAttacher.cs,
                    WaterView.cs, WakeView.cs, SprayView.cs, TerrainView.cs, ForestRenderer.cs, LandmarksView.cs,
                    UnderwaterLifeView.cs, SkyView.cs, AtmosphereRig.cs, LookProfile.cs (look.js), Palette.cs
    Camera/         CameraRig.cs (follow / foil / intro, critically damped spring), OrbitController.cs
    Input/          FoilLabInput.inputactions, HelmInput.cs (A/D tiller, q/e trim, r/v crew, z/x rake, touch)
    UI/             Hud.uxml, Hud.uss, Menu.uxml, Menu.uss, HudController.cs, MenuController.cs
    Fantasy/        FantasyMapDefinition.cs (SO), FantasyMapBehaviour.cs, one folder per map
    Rendering/      GodraysFeature.cs (URP ScriptableRendererFeature), BloomSettings, QualityTiers.cs
  Shaders/          Include/ACESThree.hlsl, Waves.hlsl, Bathy.hlsl, Curvature.hlsl, FogThree.hlsl
                    Water.shader, WaterNight.shader, Terrain.shader, Foam.shader, Spray.shader, Sky.shader,
                    Clouds.shader, Godrays.shader, Refractive.shader, UnderwaterLife.shader
  Data/             BoatClasses/*.asset (10), LookProfile.asset, WaterLooks/*.asset, Areas/*.asset
  Art/              Boats/ (glb), Terrain/ (DEMs, SDF .bytes, baked albedo), Menu/
  Scenes/           Boot.unity, Lake_CdA.unity (+ other lakes), Fantasy_*.unity
  Tests/EditMode/   PhysicsGates.cs (40 gates from tests/_physics_gates.mjs), WaveParityTests.cs
```

### Scene hierarchy (Lake_CdA)
```
Boot (persistent)    SimRunner (FixedUpdate → FoilSim), InputRouter, QualityManager, UIDocument (HUD + menu)
World                AtmosphereRig (Directional "Sun", Moon, ambient), SkyDome, Water, Wake, Spray
Terrain              TerrainView (near / mid / far grids), ForestRenderer, Landmarks, UnderwaterLife, Buoys
Boat                 BoatView → Hull(s), Mast(Pivot), Boom(Pivot), Sails, Foils, Rudder(Pivot), Crew
CameraRig            Main Camera (URP, HDR on, MSAA ×2) + CameraRig, OrbitController
Global Volume        Bloom (threshold 0.9 display-referred), tonemapping None (see gotcha 4)
```

---

## 4. Phase plan and size

| Phase | Contents | Notes |
|---|---|---|
| 2 | `FoilSim` + waves + wind + 10 boat classes + 40 gates as tests; procedural Hobie mesh; SimRunner; minimal scene with a flat plane | Done when all 40 gates pass in Unity with the same tolerances |
| 3 | ACES include, water (day + night), terrain + forest, sky/clouds, wake/spray, godrays feature, bloom, refraction, underwater life | Largest phase (env + terrain ≈ 6.4k lines of JS); may need splitting into 3a (water + sky) and 3b (terrain + FX) |
| 4 | Camera rig, input (keyboard + touch), HUD/menu in UI Toolkit, assist levels | |
| 5 | Wiring guide, parity checklist (gates, side-by-side screenshots per preset/time of day) | |
| 6 (proposed) | Other lakes + 10 fantasy maps + 9 glb boats | Kept separate so the core sim and CdA reach parity first |

---

> Phase 3a delivered as a conversion pipeline (unity/tools) instead of hand-ported shaders: see README.

## 5. Decisions needed before Phase 2

1. **Unity version:** recommend Unity 6 LTS (6000.0).
2. **Render pipeline:** recommend URP (closest to three's forward renderer; runs on WebGL/mobile).
3. **Target platforms:** desktop only, or also WebGL and/or mobile? This decides whether Phase 3 needs a "low" tier without post, like `quality.js` today.
4. **Input:** recommend the new Input System (keyboard, gamepad and touch from one action map).
5. **UI:** recommend UI Toolkit.
6. **glb boats:** add glTFast (+ Draco/KTX2) packages, or convert to FBX in the Blender pipeline instead?
7. **Scope:** do the fantasy maps, the other four lakes and the 9 extra boat classes belong in this port now, or after CdA + Hobie reach parity (Phase 6)?
8. **Project location:** OK with `unity/FoilLab/` inside this repo on the `unity-port` branch (with Git LFS), or a separate repo?
