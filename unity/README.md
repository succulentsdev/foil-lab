# Foil Lab — Unity port

Branch `unity-port`. The web build on `main` is untouched; the Unity project lives in `unity/FoilLab/`.
Plan and audit: [`PHASE1_BLUEPRINT.md`](PHASE1_BLUEPRINT.md).

**Target:** Unity 6 LTS · URP · desktop + WebGL · Input System (phase 4) · UI Toolkit (phase 4) · glTFast for the glb boats (phase 3).

## Status

| Phase | State |
|---|---|
| 1 Audit and blueprint | done |
| 2 Core simulation | **done, awaiting first compile in Unity** (written without a C# compiler; see "First open") |
| 3a Water and sky (shader pipeline) | **done, awaiting first compile in Unity** |
| 3b-1 Atmosphere (day sky, clouds, environment reflection, sun / fog rig) | **done, awaiting first compile in Unity** |
| 3b-2a GPU wake field (V wakes, ripple trains, churn foam and bubbles) | **done, awaiting first compile in Unity** |
| 3b-2b Foam trails, fine foil spray | **done, awaiting first compile in Unity** |
| 3b-3a Shore field (water: shoreline swash, beach shallows, depth fall-off) | **done, awaiting first compile in Unity** |
| 3b-3b-1 Terrain ground geometry (DEM grids, lake bed, far bed), baked from terrain.js | **done, awaiting first compile in Unity** |
| 3b-3b-2 Ground shading (terrain.js's material patches: ortho albedo, ground layers, detail, haze) | next |
| 3b-3b-3 Trees, ridge forest, town and resort, shore lights, underwater life | |
| 3b-4 Boat materials (per-material tone mapping, hemisphere fill), refraction, planar reflection | |
| 4 Camera, input, HUD, course autopilot | |
| 5 Wiring guide and parity checklist | |

### Phase 2 contents (`Assets/FoilLab/`)

```
Runtime/Sim/            FoilLab.Sim assembly: pure C#, no UnityEngine (noEngineReferences)
  SimMath.cs            constants, V8-exact Math.hypot, JS Math.sign / `||` semantics, V3 (double) + Rz·Rx rotations
  BoatParams.cs         MASS / HULL / RIG / CREW / RUDDER (constants.js) and HYDRO (physics.js)
  BoatClasses.cs        the 10 BOAT_CLASSES, each built from the Hobie values plus its overrides (+ buoyZeta damping rule)
  Foils.cs              J / Z / T / N foils, Hobie rudder, classFoil (cant arms / retracting boards, ride-control defaults)
  WindField.cs          makeWindField with the PRNG ported bit-exactly (same seed = same puffs as the web build)
  WaveModel.cs          waves.js: JONSWAP sea, gerstner4, classic; heightAt / velocityAt / sample / uniforms
  SimTypes.cs           controls (+ ControlPatch = setControls), state, outputs, segments
  FoilSim.cs            physics.js createSim, expression for expression; Step allocates nothing
  TakeoffDemo.cs        demo.js and course.js trimFor
Runtime/Presentation/   FoilLab.Runtime assembly (UnityEngine)
  SimToUnity.cs         the only right-handed → left-handed conversion (mirror z, quaternion (−x, −y, z, w), winding)
  FoilLabSimSettings.cs ScriptableObject: boat class, controls, sea, demo
  SimRunner.cs          120 Hz FixedUpdate stepping, render interpolation, Inspector telemetry
  BoatDebugView.cs      procedural boat from the sim's own geometry (hulls, every foil segment, rig, sails, crew CG)
Tests/EditMode/
  GoldenParityTests.cs  C# vs traces recorded from the JS (20 scenarios, all 10 classes, waves, gusts, tiller, tack, advance)
  PhysicsGatesTests.cs  tests/_physics_gates.mjs, gate for gate (39 run; the shoreline autopilot gate waits for course.js)
  Golden/*.txt          written by `node tests/_unity_golden.mjs` from the repo root
```

### Phase 3a contents: water and sky

The web water is ~1,600 lines of GLSL built at load time from look tables. Instead of a hand port, a pipeline converts
the exact GLSL the browser compiles, so the Unity shaders compute the same thing and can be regenerated after any web
change:

```
unity/tools/
  build_shaders.sh       one command: extract -> convert -> generate (node >= 20, python3)
  extract_env.mjs        runs env.js in Node against stub/three-stub.mjs: final GLSL + the uniforms createEnvironment()
                         builds (night, and after setTimeOfDay('day'))
  glsl2hlsl.py           GLSL -> HLSL, maths text unchanged (types, splats, column-major matrices, M*v -> mul,
                         textures, atan2, mod, reserved names); test_glsl2hlsl.py pins every rewrite (18 cases)
  gen_varyings.py        the vertex -> fragment struct for each converted pair
  gen_envdata.py         the captured uniforms as C# (EnvLookData.cs)
Assets/FoilLab/Shaders/
  Water.shader, Sky.shader              URP wrappers (blend / cull / queue as three's materials)
  Include/FoilLabGlslCompat.hlsl        three.js built-ins for URP: cameraPosition, viewMatrix (with the z mirror),
                                        projectionMatrix, the sun shadow (URP main light), the PMREM (reflection probe)
  Generated/*.hlsl                      converted env.js WATER_VS / WATER_FS / WATER_FS_LITE / SKY_VS / SKY_FS
Assets/FoilLab/Runtime/Presentation/
  Generated/EnvLookData.cs   260 web uniform values (night / day water and sky), linear colours, web frame
  WaterUniformDriver.cs      env.update's water inputs per frame: clock, wind and ripple clock, Gerstner + micro
                             tables, glint roughness, noise, whitecaps, under-water, grid snap, boat clear zone,
                             foam contacts (piercings, hull contacts, ventilation flashes)
  EnvironmentView.cs         builds the 383² water grid and the sky dome, applies the look, feeds the materials,
                             aims the main light along env's moon / sun
Tests/EditMode/EnvironmentParityTests.cs   micro-wave table vs the web's (matches to 2e-15 in a Python cross-check),
                             water grid, look tables, generated sources free of GLSL
```

Wired now: Gerstner waves shared with the physics, micro waves, wind ripples and slicks, glitter, foam at contacts and
whitecaps, the depth-tinted body (shore field off: open water everywhere), fog, the procedural sky with moon / sun disc,
URP sun shadows on the water. Off until their producers are ported (the shader already has each switch): refraction
(USE_REFR), planar reflection (USE_PLANAR), the GPU wake field (USE_WAKE), the atmosphere's sky and fog by day
(uAtmOn; day uses env's own look until then), shore distance fields and lights (terrain).

### Phase 3b-1 contents: atmosphere (day)

atmosphere.js patches three r160's `Sky.js` by string match, so the pipeline now runs the real `createAtmosphere()` too
(against `tools/stub/vendor/Sky.js`, the exact r160 file the import map loads) and `env.setAtmosphere()`, as app.js does:

- `Shaders/Atmosphere.shader` + `Generated/AtmSky*.hlsl`, `AtmBakeFS.hlsl`: the patched Preetham sky with the lifted
  optical depth, chroma re-expansion, stylised gradient, cumulus + cirrus and horizon haze. The visible dome keeps three's
  `<tonemapping_fragment>` (AgX by day, in `FoilLabGlslCompat.hlsl`, the same code as env.js `atmTone`); the bake
  variant (`_FL_ATM_BAKE`: no sun disc, lake-teal ground, coarser cloud LOD, raw radiance) is set as
  `RenderSettings.skybox`, so Unity's environment reflection (`unity_SpecCube0`, what the water samples) holds the sky
  the web build bakes into its PMREM. `_FL_ATM_LOW` = atmosphere.js 'low'.
- `EnvLookData`: `WaterDayAtm` (the water by day with the atmosphere on: what the web build actually shows),
  `AtmSky`, `AtmBake`, and the rig (sun direction / colour / intensity, hemisphere, exposure, fog colour / density,
  cloud drift), all computed by atmosphere.js itself for the default sun (elevation 52°, bearing 215°).
- `EnvironmentView`: by day, above water, shows the atmosphere dome (env's own sky stays for night and under water),
  scrolls the clouds with the camera and the upper wind, sets the skybox, ambient and reflection source, ExponentialSquared
  fog (the same law as three's FogExp2) and the sun's colour and intensity.

Not yet: moving the sun or changing cloud cover at run time (the colours come from atmosphere.js's CPU sky model and
tone-map inversion, captured for the default sun; port them when a time-of-day control is wanted), the hemisphere
fill (3b-4, with the boat materials), the night environment probe.

### Phase 3b-2a contents: GPU wake field

wakefield.js's simulation (a damped 2D wave equation driven by moving pressure sources, with foam and bubbles) on a
64 m / 1024² window (48 m / 512² on small devices) that follows the boat in whole texels, 90 Hz substeps:

- `Shaders/WakeSim.shader` + `Generated/WakeSimFS.hlsl`: the converted SIM_FS. Texels are addressed from the blit's uv,
  so the ping-pong and the water's sampling agree on every graphics API.
- `WakeFieldStepper.cs` (plain C#): the window, the substep clock and the sources stamped along their path between
  frames, as wakefield.js step(). `WakeFieldView.cs`: two ARGBHalf targets, one command buffer per frame.
- `WaterUniformDriver`: env.js's wake sources (strut piercings with their position keys, every wet hull point, the
  ventilation bursts) and, with the field on, empty shader contacts (env.js: the field draws that foam).
- `Water.shader` `_FL_WAKE` turns on env.js's `USE_WAKE` (wake height in the vertex stage, slope and foam in the
  fragment stage); `EnvironmentView` enables it wherever half-float targets exist, as the web build does.
- `Tests/EditMode/WakeFieldParityTests.cs` replays `Golden/WakeSteps.txt`, every substep's uniforms recorded from the
  real wakefield.js (`node --import ./unity/tools/stub/register.mjs tests/_unity_wake_golden.mjs`).

### Phase 3b-2b contents: foam trails and fine foil spray

wake.js's two effects, fed by `WaterUniformDriver` in env.js's order (after the wake sources) and drawn by
`FoamSprayView` (owned by `EnvironmentView`):

- foam trails: a world-anchored ring of dropped points per wet hull stern and per piercing strut, rebuilt every frame
  into a 5-wide ribbon that rides the Gerstner surface; lace foam that splits into the Kelvin V and dissolves over
  10-25 s; a hull that leaves the water fades its trail over 0.8 s. `FoamTrails.cs` (plain C#, wake.js's Float32
  storage reproduced) + `FoamTrails.shader` (converted TRAIL_VS / TRAIL_FS).
- fine spray: droplets peeling off the struts above ~10 kt and in ventilation bursts, flown on the GPU with drag.
  `FoilSpray.cs` + `FineSpray.shader` (converted FINE_VS / FINE_FS); three's points become 4-vertex quads.
- `EnvLookData` `Foam*` / `Spray*` tables per mode (light colour, foam colour and albedo, lace settings) and the LOOK
  numbers the CPU side uses; a sim-clock reset now also clears the wake field, trails and spray, as env.js does.
- `Tests/EditMode/FoamSprayParityTests.cs` replays `Golden/FoamTrails.txt` and `Golden/FoilSpray.txt`, recorded from
  the real wake.js with Math.random swapped for mulberry32 (`node --import ./unity/tools/stub/register.mjs
  tests/_unity_foam_golden.mjs`), so even the random droplets match one for one.

### Phase 3b-3a contents: shore field

terrain.js's baked CdA shore field (`Data/Baked/shore-field.png.bytes`, `shore-sdf.bin.bytes`, copies of
`assets/baked/`) and env.js's far field, bound to the water the way `env.setShoreField(terrain.shoreField)` does:

- `ShoreField.cs` (plain C#): the 4096 m / 1024² field round (700, -100), the signed distance (int16 / 16 m) and
  `FarField`, env.js shoreFarField (4×4 block minimum, two-pass 5×5 chamfer, metres / 8 in a 256² R8 texture).
- `EnvironmentView`: assign the two `.bytes` assets (Shore Field Png, Shore Sdf); it decodes the PNG byte-exact,
  uploads both textures and sets `uShore`, `uShoreXf`, `uShoreOn`, `uShoreFar`, `uShoreFarOn`.
- `Tests/EditMode/ShoreFieldParityTests.cs`: Unity's decode against checksums of the file's bytes, and the far field
  against `Golden/ShoreFar.txt` from the real shoreFarField (`node --import ./unity/tools/stub/register.mjs
  tests/_unity_shore_golden.mjs`).

**Web bug found here, fixed on main (5b2a679):** terrain.js used to decode this PNG through a 2D canvas, which
premultiplies alpha, so every texel with A = 0 (93 % of the field) read R = G = B = 0 and the water saw "0 m from
shore" over most of the lake. It now decodes byte-exact (`decodePngRGBA`), as the port does, so both read the bake.

### Phase 3b-3b plan: terrain (not started)

terrain.js's ground is mostly data (DEM decode, masks, palettes, noise, LOOK values feeding vertex colours and tree
placement), so port it like the shaders: run the real `createTerrain()` in Node and bake what it builds.

1. `tools/extract_terrain.mjs`: emulate the browser loaders terrain.js uses (`fetch` on `file:` URLs, `createImageBitmap`
   + `OffscreenCanvas` decoding the 8-bit RGB DEMs; the shore bake already goes through `decodePngRGBA`), let the async
   path run (baked shore field, lidar trees), then write every mesh: name, material kind, attributes, index, and for
   InstancedMesh the instance matrices and colours, as binary files under `Data/Baked/terrain/`.
2. The stub needs three r160's real maths for the tree / rock geometry (Vector3, Quaternion, Euler, Matrix4.compose,
   Color, MathUtils) and a real BufferGeometry (attributes, index, `computeVertexNormals`): vendor those source files
   verbatim from cdn.jsdelivr.net/npm/three@0.160.0/src/math/ (MIT), as `stub/vendor/Sky.js` was.
3. Unity: load the baked meshes (web frame -> Unity via the z mirror), and write the ground / tree materials as URP PBR
   shaders whose albedo, roughness and normal come from terrain.js's patch snippets (FS_GROUND, FS_DETAIL, FS_HAZE,
   FS_FOG, curvature in VS_PROJECT), converted with glsl2hlsl.py. Lighting will be URP's, not three's
   MeshStandardMaterial (the same caveat as the boat materials in 3b-4). Ortho albedo JPGs from `assets/baked/`.
4. Parity tests: mesh checksums against the Node bake; `heightAt` / `distanceToShore` samples against the real module.

### Phase 3b-3b-1 contents: terrain ground geometry

Re-porting terrain.js's 1,200-line builder (DEM decode, chamfer fields, grids with skirts, the bathymetric beds,
surface colours) would be a second implementation to keep in step. Instead `tools/bake_terrain.mjs` runs the real
`createTerrain()` in Node (the three stub now has real geometry, transforms and instancing; the browser's image path
is backed by an exact PNG decoder) and writes the meshes it builds to `Data/Baked/terrain-ground.bytes` (10.7 MB gzip):
terrain.near / mid / far (with skirts), terrain.bed and terrain.bedFar, 354 K vertices.

- Checked against the live site: the same `createTerrain()` run in Chrome (real three.js, the deployed files) gives
  identical vertex and index counts, attribute sums and index hashes for all five meshes. `Golden/TerrainGround.txt`
  keeps those numbers and `Tests/EditMode/TerrainGroundBakeTests.cs` holds the bake to them; rerun the bake (and that
  check) whenever terrain.js, look.js or the DEM changes: `node --import ./unity/tools/stub/register.mjs
  unity/tools/bake_terrain.mjs`.
- `TerrainGroundView.cs` loads it (z mirrored, winding flipped; terrain.js's shadow flags), `TerrainGround.shader`
  draws it with the MeshStandardMaterial terrain.js starts from (vertex colours, roughness 0.96, env 0.5), URP PBR
  lighting, then three's tone mapping and fog order. EnvironmentView: assign Terrain Ground; the camera's far plane goes
  to 42 km (the web draws the far ring in a second camera pass).
- The branch now tracks main (merged), so every extraction and bake reads the current web code.

First-compile risks in this phase (nothing here has been through a shader compiler):
- each stage includes only its half of the converted code (`SHADER_STAGE_VERTEX` / fragment), as three compiles them
  as separate programs; if your Unity version objects, the fallback is merging the two halves' uniforms
- the generated HLSL is mechanically converted; a compiler error will name a line in `Generated/*.hlsl`, which maps
  back to one GLSL construct to add to `glsl2hlsl.py` (and a test)
- the skybox draw: the atmosphere shader rebuilds the view direction from `UNITY_MATRIX_M` and the mesh position, which
  holds for a camera-following mesh and for Unity's skybox cube. If the environment reflection looks wrong, check that
  `DynamicGI.UpdateEnvironment()` re-renders a custom skybox shader on your Unity version (Lighting window → Environment
  → Generate Lighting once is the manual fallback)
- the wake blit: `CommandBuffer.Blit` with a custom material on URP. If the field stays flat, check the Frame Debugger
  for the "FoilLab Wake Field" buffer. `Hidden/FoilLab/WakeSim` must ship in builds: assign it on Environment View
  (Wake Shader) or add it to Always Included Shaders
- the spray quads: point size comes from `projectionMatrix[1][1]`, which Unity flips when rendering into a texture;
  FineSpray.shader takes the flip out for the converted code and puts it back on the clip position. If droplets are
  all one pixel, that sign is the place to look
- the 42 km far plane: fine with reversed-Z (D3D11/12, Vulkan, Metal); on WebGL (no reversed-Z) distant ground may
  z-fight, and the web's two-pass camera (near / far) is the fix to port
- light units: three r160's lights are physically based (Lambert carries 1/π), URP's aren't, so the sun's intensity
  is set to 3.8/π; its colour and the fog colour are converted to Unity's sRGB-authored colours
- these shaders are display-referred, like the web's: keep URP tonemapping off. Boat and terrain materials will look
  untonemapped until 3b adds the web's per-material ACES

## First open (one time)

The repo holds `Assets/` only; Unity's `Packages/` and `ProjectSettings/` come from a fresh template so the package
versions match your editor exactly.

1. Unity Hub → **New project** → Unity 6 LTS → **Universal 3D** template → name `FoilLabTemplate`, any folder outside this repo → Create. Close the editor once it opens.
2. Copy `FoilLabTemplate/Packages/` and `FoilLabTemplate/ProjectSettings/` into `unity/FoilLab/`.
3. Unity Hub → **Add** → **Add project from disk** → `unity/FoilLab` → open it.
4. **Window → Package Manager** → check **Test Framework** is installed (the URP template includes it).
5. **Edit → Project Settings → Player → Other Settings**: Color Space **Linear** (the template default; phase 3 depends on it).
6. Commit `unity/FoilLab/Packages`, `unity/FoilLab/ProjectSettings` and the `.meta` files Unity generated.

If the console shows compile errors on first import, they are in code that has never been through a C# compiler:
paste them back and they get fixed first.

## Run the parity tests

**Window → General → Test Runner → EditMode → Run All.**

- `GoldenParityTests` — every scenario steps the C# sim exactly as `tests/_unity_golden.mjs` stepped the JS one and
  compares 38 state and output columns. A failure names the first-worst column, row and both values.
  Tolerances: 1e-7 relative for 3 s traces, looser for the 30 s, tack and TWA-change runs (the two sides use different
  sin / exp / pow libraries, which can differ in the last bit).
- `PhysicsGatesTests` — the web build's acceptance gates with the same thresholds. These run 25–120 s of sim each, so
  the suite takes a few minutes.

To regenerate the golden traces after a physics change on the web side: `node tests/_unity_golden.mjs` (repo root).

## Phase 2 scene (sim check)

1. **File → New Scene → Basic (URP)**, save as `Assets/FoilLab/Scenes/SimCheck.unity`.
2. **Assets → Create → Foil Lab → Sim Settings**, save as `Assets/FoilLab/Data/SimSettings.asset`. In it: Boat Class `hobie`, Controls (TWS 15, TWA 100, sheets 78, Crew Mode Trapeze, Crew X −1, Foil J, Auto Rake on), Start Speed 3, Waves on.
3. **GameObject → Create Empty** → name `Sim` → **Add Component → Sim Runner** → drag `SimSettings.asset` into **Settings**.
4. **GameObject → Create Empty** → name `Boat` → **Add Component → Boat Debug View** → drag `Sim` into **Runner**. Materials can stay empty (URP Lit is created at runtime).
5. **GameObject → 3D Object → Plane** → name `Water` → position (0, 0, 0), scale (200, 1, 200), a flat blue URP Lit material (stand-in until the phase 3 water shader).
6. Select `Main Camera` → position (−12, 6, −14), rotation (15, 40, 0) or simply watch from the Scene view (the boat sails off along +X, wind blowing toward +Z).
7. Press Play. The `Sim` Inspector shows live telemetry: at 15 kt / 100° the Hobie lifts onto her foils and settles in the gate band (15–18.5 kt, 0.35–0.5 m ride) within about 30 s. Edit the settings' controls during Play to drive her (Live Controls on).

### Phase 3a scene additions (water and sky)

1. Delete the stand-in `Water` plane.
2. **GameObject → Create Empty** → name `Environment` → **Add Component → Environment View**: Runner = `Sim`, View Camera = `Main Camera`, Main Light = `Directional Light`, Day on, Quality High.
3. Select `Global Volume` → its profile → **Tonemapping** override: Mode **None** (or remove the override).
4. `Directional Light`: Shadow Type **Soft Shadows** (the water shows the boat's shadow by day). Its rotation is set every frame.
5. `Main Camera`: Rendering → Post Processing on, HDR on; Environment → Background Type **Solid Color** (the sky domes draw the sky; Environment View sets the skybox, ambient and fog itself).
6. Play: the lake and sky are the web build's; switch Day off on `Environment` for the moonlit look.

Expected frames: the bow points roughly toward +X, the wind comes from −Z (it blows toward +Z, the web's −z mirrored), so on starboard tack the crew sits on the boat's starboard side, which is local −Z in Unity (+z in the sim frame).

## Port rules kept

- The sim runs in the web build's frame and units, in doubles, with physics.js's expression order; only `SimToUnity` converts.
- JS semantics that change results are kept: `??` vs `||` fallbacks, state that survives `reset()` (rollI, the wind
  field, shiftNow, the previous step's flight / ride, the cant array `cgBoat` reads), V8's `Math.hypot` and `Math.round`.
- One deliberate difference: the takeoff demo has text for the no-foils (`N`) setup, where demo.js would throw.
