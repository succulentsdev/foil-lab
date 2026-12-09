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
| 3b-3b-3a Trees, ridge tree lines, underwater life (full createTerrain bake, instanced); terrain queries | **done, awaiting first compile in Unity** |
| 3b-3b-2 Ground shading (terrain.js's material patches: ortho albedo, ground layers, canopy, haze / fog), converted | **done, awaiting first compile in Unity** |
| 3b-3b-3b Tree / underwater materials (conifer light, haze / fog, kelp sway, moss, caustics), night shore lights | **done, awaiting first compile in Unity** |
| 3b-4 Refraction / depth water, planar reflection, boat lighting (hemisphere fill, tone mapping) | **done, awaiting first compile in Unity** |
| 4a Camera rig, input, manual helm with assists, minimal HUD | **done, awaiting first compile in Unity** |
| 4b-1 Course autopilot and shore keeper (course.js) on the baked terrain and landmarks | **done, awaiting first compile in Unity** |
| 4b-2 Control panel (ui.js) in UI Toolkit, intro cinematic | **done, awaiting first compile in Unity** |
| 4b-3 Start menu (menu.js), graphics panel, telemetry strip, sea state and water size pickers | **done, awaiting first compile in Unity** |
| 4c-1 Firewatch palette (palette.js), sky dome (sky.js), day light / hemi / exposure / bloom, water flatten and shore-foam tint; Sky, Water and Firewatch / Classic pickers | **done, awaiting first compile in Unity** |
| 4c-2 clouds.js cumulus field, flattenTerrain on the ground / trees and unifyMaterial on the other terrain materials (fwFog, matte, shadow tint), terrain day fog, grade pass and phone vignette | **done, awaiting first compile in Unity** |
| 4d-1 godrays.js volumetric godrays (raymarch, bilateral blur, depth-aware composite) with the palette shaft tint, clouds.js occlusion and the God rays slider | **done, awaiting first compile in Unity** |
| 4d-2 landmarks.js meshes (maps, night windows, glows, accent lights, far-prop culling, contact AO, unifyMaterial) and buoys.js channel buoys | **done, awaiting first compile in Unity** |
| 5 Wiring guide and parity checklist | **written** ([`WIRING.md`](WIRING.md)); checklist to be run on first open |
| 6a Detailed boat model, static part: boat.js's Hobie hulls (vertex colours), tramp, crossbars and fittings baked from createBoat() | **done, awaiting first compile in Unity** |
| 6b-1 Mast, mainsail, jib: boat.js's sail dynamics and surfaces (HobieSails), replayed against boat.js | **done, awaiting first compile in Unity** |
| 6b-2 Foil sets and rudders (baked, rudder pivots turned by the sim), standing rigging, mainsheet, jib sheet, tiller bar and fittings (HobieRig) | **done, awaiting first compile in Unity** |
| 6b-3 Battens, telltales, jib roll, windex, crew and its tiller extension / sheet tail / trapeze wires (HobieSails, HobieCrew, BoatCrewDraw) | **done, awaiting first compile in Unity** |
| 6c Sail cloth shader (BoatSail), boat.js's bounce / caustic / rim / nav-light / wet-band patch (BoatLit + BoatLookDriver) | **done, awaiting first compile in Unity** |
| 7a Class boats (classBoats.js, nine models): node-tree bake + animation tracks (extract_class_boats.mjs), ClassBoatView playback | **done, awaiting first compile in Unity** |
| 7b glb boats (manifest + optional glTFast loader, GlbBoatView) | **done, awaiting first compile in Unity** |
| 7c Other lakes (tahoe, sfbay, garda, hoodriver): per-lake terrain / ground / DEM bakes (`extract_terrain.mjs` and `bake_terrain.mjs` take a lake id), `LakeAssets` on Terrain View and Environment View, menu lists wired lakes, course off | **done, awaiting first compile in Unity** |
| 7d-1 Fantasy maps, bake: all ten `buildScene()` tiles + fx material options + map metadata + windField samples (`extract_fantasy.mjs`) | **done, awaiting first compile in Unity** |
| 7d-2a Fantasy maps, props and sky: FantasyFx (fx fragment converted from GLSL, features as a run-time bitmask), FantasySky, FantasyMapView (tile wrap, atmosphere globals) | **done, awaiting first compile in Unity** |
| 7d-2b Fantasy maps, water (FantasyWater: polar grid on the boat's 14 waves, sky reflection), wind particles and the Kelvin-V trail (FantasyEffects) | **done, awaiting first compile in Unity** |
| 7d-2c Fantasy maps: props that ride with the boat (horizon rings, far volcano; found by running `update()` at two boat positions) | **done, awaiting first compile in Unity** |
| 7d-2d Fantasy maps: the ten `windField`s in C# (`FantasyWinds.cs`, data from `extract_fantasy_wind.mjs`, golden-checked); `FantasyMapView.WindField` uses them. The menu now has a fantasy map picker (maps listed once `FantasyMapView.Maps` is filled). Plain meshes that `update()` animates (cloud-sea islands, salt-flat gates, lotus rings ...) play back as 48 sampled frames, 2 s apart, looping (a spin pops once per 96 s). Instanced props (birds, jellies, embers, koi ...) play the same way from `fantasy-<id>-anim.bytes` (`Maps[].anim`, optional), instance matrices re-uploaded each frame. Planar mirror: `FantasyMapView.RenderMirror` (half-res mirrored camera, oblique near plane, everything but water and trail; `uMirror` per map). `FoilLab > Fill Lake and Map Lists` (Editor) fills the `Lakes` and `Maps` Inspector lists from Data/Baked. Wind into the sim: `SimRunner.WindBegin` hook (no change to `FoilSim`), set by `FantasyMapView` (port of runtime.js `windBegin`: smoothed field at the boat scales TWS, a direction shift moves TWA, undone after each step). Nothing left in 7d-2 | **done, awaiting first compile in Unity** |
| 7d-2d Fantasy maps, the rest: time-animated props (bobbing islands, birds, thermals), `windField` in C# (wind into the sim), the planar mirror, menu picker | next |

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

### Phase 3b-3b-3a contents: trees, ridge tree lines, underwater life; terrain queries

Built in parallel with 3b-3b-1 and on the same idea, but baking everything `createTerrain()` builds, not only the ground.
The ground meshes are in this bake too, but TerrainView leaves them to TerrainGroundView (Draw Ground off), whose shader
already carries three's tone mapping and fog; the bakes agree on them because both run the same terrain.js.

```
unity/tools/
  extract_terrain.mjs        runs createTerrain() down its browser path (fetch / createImageBitmap / OffscreenCanvas
                             emulated on file: URLs, DEM PNGs decoded byte-exact, baked shore field, lidar trees) and
                             writes every mesh: attributes, index, groups, matrix, instance matrices and colours, materials
  stub/three-terrain.mjs     three for the bake: three r160's real source (stub/vendor/three, 47 files verbatim from
  stub/register-terrain.mjs  three@0.160.0/src, MIT), so geometry, instance matrices and colours are the browser's arrays
Assets/FoilLab/Data/Baked/
  terrain/terrain-high.bytes 145 meshes (gzip, 16 MB; 28 MB raw): near / mid / far DEM grids, lakebed + far bed, 1.7k
                             rocks, 2.4k kelp, 1.5k bushes, 56k trees in 125 culling tiles, 40k ridge-line trees
  terrain/terrain-low.bytes  the 'low' quality build (30 meshes, 3 MB)
  cda-near / mid / far.png.bytes   copies of assets/cda-*.png (TerrainQueries)
Assets/FoilLab/Runtime/Presentation/
  TerrainBake.cs             plain C# reader for the bake (web frame, three's column-major matrices, linear colours)
  TerrainQueries.cs          terrain.js heightAt / isWater / distanceToShore / beachAt: decodeLevel, chamfer and the
                             samplers ported with the web's float32 storage
  TerrainView.cs             builds the meshes (z mirror, winding reversed, shared geometry de-duplicated), draws the
                             instanced tiles with Graphics.RenderMeshPrimitives from per-tile instance buffers, applies
                             terrain.js applyMode (night tint 0.8 / 0.9 / 1.05 on ground and trees, uLightScale 0.07)
Assets/FoilLab/Shaders/Terrain.shader   URP PBR: vertex × material × instance colour, roughness / metalness, the curvature
                             drop (GLSL_CURVATURE), FS_LIGHTSCALE, sun shadows (double-sided casters), flat-shaded rocks
Tests/EditMode/TerrainParityTests.cs    every baked array's FNV-1a hash as read back (Golden/TerrainBake-high.txt,
                             -low.txt) and 700 query samples against the real module (Golden/TerrainQueries.txt)
```

Checked here: its five ground meshes give exactly the counts and attribute sums Chrome measured on the live site
(Golden/TerrainGround.txt, 3b-3b-1), so the real-three stub reproduces the browser; the bake is deterministic (two runs, identical hashes); Python mirrors of TerrainBake.Read and of
TerrainQueries match the golden files exactly (all 700 samples to the last bit). The C# itself has not been compiled.
Regenerate after any terrain.js / underwaterLife.js / look.js change:
`node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_terrain.mjs high` (and `low`).

Not here (3b-3b-2 / 3b-3b-3b): the material look. Terrain.shader is plain URP PBR on the baked vertex colours; terrain.js
patches MeshStandardMaterial with FS_GROUND / FS_DETAIL / FS_ORTHO (sand, pebbles, grass, wet stone, the ortho albedo
JPGs), the canopy normals and TREE_LIGHT, FS_HAZE / FS_FOG, and underwaterLife.js adds kelp sway and rock caustics / moss.
Those go through glsl2hlsl.py. Also left: `terrain.lights` (night Points shader) and `terrain.uwRockShadows` (it
needs its generated texture). The town (buildResort) is off in app.js (`resort: false`), so it is not baked.

### Phase 3b-3b-2 contents: ground shading

terrain.js's ground look is ~420 lines of GLSL spliced into MeshStandardMaterial (patchMaterial) with look tables baked
into the text, so it goes through the converter like the water:

```
unity/tools/
  build_terrain_shaders.sh   one command: extract -> convert -> generate
  extract_terrain_glsl.mjs   loads a copy of terrain.js that exports its snippets, wraps them in three's chunk order as
                             ter_surface(diffuseColor, roughnessFactor, normal, terWet) (FS_DETAIL, FS_ORTHO, FS_GROUND,
                             FS_GROUND_ROUGH, FS_CANOPY_NORMAL, FS_GROUND_NORMAL) and ter_post() (FS_HAZE, FS_FOG), and
                             reads terrainMat's uniforms after app.js's night / day calls (setAtmosphere / setFog)
  glsl2hlsl.py               + mat3(M) of a matrix -> its upper-left block (FL_float3x3_M macro, so M * v still -> mul);
                             a 19th regression case
Assets/FoilLab/Shaders/Generated/TerrainGroundFS.hlsl, TerrainGroundFSLite.hlsl   (GROUND_LITE = 'low')
Assets/FoilLab/Runtime/Presentation/Generated/TerrainLookData.cs                  ground uniforms, night / day
```

- `TerrainGround.shader`: VS_PROJECT by hand (the varyings in the web frame, so the world-anchored noise lattices match;
  the curvature drop moves the drawn surface, lighting and shadows use the true one); the fragment builds three's
  diffuseColor / roughnessFactor / view-space normal, runs ter_surface, lights with URP PBR, then light scale, tone
  mapping, ter_post. FS_GROUND_SPEC (wet band × (1 + terWet) on the sky reflection) rides on URP's occlusion, which
  also scales the indirect diffuse: close, not exact.
- `TerrainGroundView`: ApplyLook (table per mode; atmosphere.js's fog colour / density by day as setFog; night tint;
  shore field; GROUND_LITE with uGroundFar 450), SetOrtho (the aerial albedo JPGs, flipped to the web's row order,
  sRGB), SetSun (uFogSunDir). EnvironmentView: assign Ortho Near / Mid = `Data/Baked/cda-near-albedo.jpg.bytes` /
  `cda-mid-albedo.jpg.bytes`; Quality Low / Lite selects GROUND_LITE.
- Checked here: the composed GLSL (both variants) compiles in headless Chrome WebGL2 (a canary with an error fails), and
  the converter tests pass. The HLSL itself has not been through a compiler.
- Known difference: the converter samples every texture at mip 0, so the ortho albedo will shimmer at a distance where
  three uses mipmaps with anisotropy. If it is visible, the fix is a SAMPLE_TEXTURE2D (with derivatives) for these two.
- Trees (Terrain.shader) are now tone-mapped like the ground; their haze / fog and canopy light are 3b-3b-3b.

### Phase 3b-3b-3b contents: tree and underwater materials, night lights

- The bake now records each material's patch parameters (extract_terrain.mjs runs its onBeforeCompile on a stand-in
  shader with three's chunk markers): TREE_LIGHT for the trees, the sway amplitudes for kelp (0.28 / 0.20, aH^1.6) and
  bushes (0.07 / 0.05, aH^1.3), moss and caustic uniforms for the boulders (cover 0.82, ramp 0.3–0.78, caustic strength
  1.65, the 'sunGate' variant).
- `Terrain.shader` variants: `_FL_TREE` (TREE_FS_AO gradient, RE_Direct_Tree wrap 0.4, TREE_FS_RIM, uLightScale, then
  FS_HAZE / FS_FOG converted as `Generated/TerrainTreeFS.hlsl`), `_FL_KELP` (root-pinned sway in the shadow and depth
  passes too; root colour aKBase → tip instance colour), `_FL_MOSS` (moss on up-facing faces, Worley caustics gated by
  the sun's direct diffuse). Ported by hand where they hook three's lighting internals; same formulas.
- `TerrainLights.shader`: the 2,340 night lights as screen quads (point size, sub-pixel dimming, twinkle beyond 700 m,
  haze extinction with the ground's night uHazeDensity), additive, night only.
- `TerrainView`: kelp aH -> uv1, aKBase -> a per-instance buffer; tree uniforms per mode (as the ground); optional
  Environment reference to follow its Day switch and the sun direction. Assign Lights Shader = `FoilLab/TerrainLights`.
- Underwater materials get no light scale and no tint (the web does not patch them); env.js's underwater absorption on
  them belongs to the refraction pass (3b-4). Not drawn: `terrain.uwRockShadows` (contact decals from a generated
  texture).
- Checked: the tree haze / fog GLSL compiles in headless Chrome; the bake and its golden file were regenerated together
  and the reader mirror still matches.

### Phase 3b-4 contents: refraction, planar reflection, boat lighting

- `Water.shader` `_FL_REFR` (USE_REFR: the refraction / depth-water blocks env.js compiles in): URP's `_CameraOpaqueTexture`
  and `_CameraDepthTexture` stand in for env.js's pre-pass target, aliased onto `uSceneTex` / `uSceneDepth`. Two
  frame fixes keep the converted maths as written: `gl_FragCoord.xy` is fed as `GetNormalizedScreenSpaceUV × uBufSize`,
  and in the fragment stage `projectionMatrix` is `UNITY_MATRIX_P` with its y unflipped by `_ProjectionParams.x`, so
  every screen uv the GLSL computes is Unity's. On reversed-Z platforms `uCamNF = (far, near)`: then `dwLinZ()` of a raw
  reversed depth equals three's of a GL depth (1 − d), and so does the `sceneDist` formula.
- `Water.shader` `_FL_PLANAR` (USE_PLANAR) and `PlanarAndRefraction.cs`: env.js's half-res HDR mirror with mips, from a
  camera at the mirrored eye / target / up (a real camera, no winding flip), oblique near plane on y = −0.02, cleared to
  alpha 0, near 0.5 / far 60000 (LOOK.reflection), rendered before the main camera with
  `RenderPipeline.SubmitRenderRequest`. `uPlanarMat = bias · projection · view · F` (projection before the oblique
  change, as env.js). Off below 0.02 m eye height.
- The no-reflect layer (Environment View → No Reflect Layer, default 4 = Unity's built-in "Water"): water, both skies,
  foam trails, fine spray (env.js PLANAR_HIDE) and the terrain meshes flagged noReflect (lake bed, under-water life).
- `BoatLit.shader`: URP PBR + env.js's HemisphereLight fill (atmosphere.js's rig by day: sky / ground × 0.3; LOOKS.night:
  #232a5c / #05070e × 0.5) + three's per-material tone mapping. BoatDebugView's default materials use it.
- Setup: URP asset → Opaque Texture on (Opaque Downsampling None), Depth Texture on. Add `FoilLab/BoatLit` and
  `FoilLab/TerrainLights` to Always Included Shaders for builds (they are found by name or assigned at runtime).
- Runtime asmdef now references `Unity.RenderPipelines.Core.Runtime` and `Unity.RenderPipelines.Universal.Runtime`.

### Phase 4a contents: camera, input, manual helm, HUD

- `CameraRig.cs`: cameras.js's Follow, Foil ('bow'), First person and Orbit presets in the web frame: critStep, the target
  spring and the (azimuth, elevation, log distance) offset spring (glides arc round the boat), smoothed heading / tack
  side / true-wind side, the narrow-screen back-off (fitW 5.2 m in 86 % of the width), speed FOV (+4° from ~6 to ~20 kt),
  water clamp (0.15 / 0.25 / 0.08 m), skim shake, look-at slerp (9 gliding / 16 settled), FOV glide (ω 3.5). Orbit uses a
  small OrbitControls stand-in (drag, wheel; 2.5–90 m; carried with the boat). C cycles presets. Not ported: playIntro;
  first person uses cameras.js's crew-station fallback until boat.js's helm station is baked.
- `ManualHelm.cs`: app.js manualStep / syncSimHelm / manualTrim: tiller steering (A/D; travel 30° at rest shrinking with
  speed, returns to the Q/E trim at 12°/s) or target-TWA steering (classic yaw), Full / Sport / Sim assists (power vs
  sheets, auto weight, R/V crew, Z/X rake, the 'late' main dump), the trim table. Writes the runner's control settings.
- `FoilLabInput.cs`: Input System package when present (asmdef version define FOILLAB_INPUT_SYSTEM), else the legacy
  Input Manager.
- `FoilLabHud.cs`: IMGUI stand-in for the HUD (speed, TWA, ride, heel, lift, flight, app.js's manual status line); M
  manual / autopilot, 1 / 2 / 3 assists, H hide. The UI Toolkit panels replace it in 4b.

### Phase 4b-1 contents: course autopilot

- `tools/extract_course.mjs` builds the terrain and landmarks.js in Node (the real-three stub now also carries
  PointsMaterial, SphereGeometry, PointLight, CatmullRomCurve3; the browser loaders moved to `stub/browser-loaders.mjs`)
  and writes `Data/Baked/course.json`: the course's points (NIC beach, Lake Tower, boardwalk), its 34 obstacles (docks,
  boardwalk, marina, Hagadone), COURSE, and the marks / bounds createCourse computed (xW 245.5, xE 831.7). It also records
  two runs with the real physics.js + course.js, every 120 Hz step's inputs and actions: `Golden/CourseReplay-auto.txt.gz`
  (start() and 200 s of the loop, both gybes) and `CourseReplay-keeper.txt.gz` (Manual broad reaching at the City Park
  shore, the keeper heading her up).
- `CourseAutopilot.cs`: course.js line for line (pure-pursuit leg helm on the shore-distance corridor, the touch-down gybe
  stages depower → bear-away → square → flip → carve with every rescue branch, crew by feel, take-over, the Manual shore
  keeper and hand-back, capsize / grounding recovery). JS's Math.round is kept (floor(x + 0.5), not banker's rounding).
- `CourseView.cs`: the wiring (FoilSim through an adapter that also mirrors the controls into the runner's settings,
  TerrainView.Queries for the shore, one update per physics step); G gybes now; Manual on ManualHelm = keeper, off = Auto
  (start on load, or take over where she is). The HUD shows the phase, gybe stage and keeper.
- `Tests/EditMode/CourseParityTests.cs`: marks and bounds recomputed from TerrainQueries; both replays open loop through a
  fake sim (every control, setTackSide, reset, hand-back, phase and gybe stage, each step).
- Checked here: course.js replayed open loop against its own recordings reproduces all 34,800 steps exactly, so the
  recordings carry everything it reads. The C# port has not been compiled or run.
- Scene: add `Course` → Course View (Runner, Terrain = `Terrain`, Helm = `Helm`, Course Json = `Data/Baked/course.json`);
  Foil Lab Hud → Course = `Course`.

### Phase 4c-1 contents: Firewatch palette, sky, water

- `tools/extract_fw.mjs` (three r160's real maths, after extract_env.mjs in `build_shaders.sh`): palette.js's tables and
  24 golden looks (every Sky picker look, two water looks, the phone grade, a time-of-day lerp); fog.js FOG_GLSL; and
  env.js's water fragment shaders run through firewatchAtmosphere.js flattenWater's own onBeforeCompile. `gen_palette.py`
  writes `Generated/PaletteData.cs` and `Tests/EditMode/Golden/Palette.txt`. `WaterFS.hlsl` / `WaterFSLite.hlsl` are now
  the patched versions (shore foam tinted toward the horizon at ~70 %, palette body flatten, fwFog), gated by
  `uFwWater * uDay` exactly as on the web, so uFwWater 0 (or no FirewatchView) is the old water unchanged.
- `Palette.cs`: applyPreset, setTimeOfDay, setWaterLook, setCpuGrade, the 64-texel fog ramp, published as the global
  uniforms (uP_*, uFwSunDir, uFwRamp, uFwWater). Cross-checked here with a Python transliteration of the C# against the
  golden file (0 mismatches); `PaletteParityTests.cs` runs the same check in Unity.
- `FwSky.shader` (sky.js) and `FirewatchView.cs` (fw.update by day: Firewatch dome replaces atmosphere.js's and env's
  skies; light along the palette sun, with env.moonDir and so the water's uMoonDir; sun colour / intensity; hemisphere
  skyMid / bounce x hemiIntensity (x1.35 on phones); ACES at the palette exposure; Volume bloom from the palette). As on
  the web, by day this overrides the graphics panel's exposure and bloom sliders every frame. Phones grade the palette.
- `FoilLabPanel.cs`: Sky picker (SKY_PRESETS; switches to day first), Water now sets colours and flatness too, and
  Firewatch / Classic water. `EnvironmentView` calls `FirewatchView.ApplyFrame` from LateUpdate.
- Known difference: atmosphere.js's environment bake (reflections) keeps its own sun.

### Phase 4c-2 contents: clouds, terrain re-shade, grade

- `tools/extract_fw.mjs` now also runs firewatchAtmosphere.js `flattenTerrain` ('ground', 'tree') and `unifyMaterial` on
  stand-in shaders, so their spliced blocks come out verbatim (`Generated/FwFlatGround.hlsl`, `FwFlatTree.hlsl`:
  `fw_flat(fwAlb)`; `FwUnify.hlsl`: fwFog + `fw_shadowTint`), converts clouds.js's fragment shader (`FwCloudsFS.hlsl`)
  and records the cloud field makeClouds builds (lobes per cloud, cluster placement and drift, three's unit icosahedra):
  `gen_clouds.py` writes `Generated/CloudData.cs` and `Tests/EditMode/Golden/Clouds.txt`.
- `FwClouds.cs` rebuilds every cluster mesh as addCloud does (detail 1 on phones, as `makeClouds({ lite })`) and drifts
  them; `FwClouds.shader`. Cross-checked here with a Python transliteration against three's own vertices and positions
  (0 difference); `CloudParityTests.cs` runs the check in Unity.
- `uFwOn` (FirewatchView) turns on, day and night as on the web: in `TerrainGround.shader` and the tree variant of
  `Terrain.shader`, roughness 1, envMapIntensity 0 plus env.js's hemisphere fill, then the palette ground / tree mix and
  fwFog after terrain.js's own haze; in the rock / kelp / moss / bush variants, roughness 1, metalness 0, the indirect
  diffuse re-hued toward `uP_shadowTint`, and fwFog. The boat is left alone, as app.js's `exclude: boat.group`.
- Terrain day fog = (fogFar, 1/9000) under the layer (terrain.setFog in fw.update). Difference: applied on every day look
  here; the web does it once, on the first frame.
- `FwGrade.shader` (post.js createGradePass: lift / gain, gamma, saturation, split-tone, vignette, grain) in URP's Full
  Screen Pass Renderer Feature after post-processing (so after Bloom, as on the web); on phones it draws only the CSS
  vignette overlay. Not ported, all off on the web by default or with nothing to drive: the grade's shafts / sun halo
  (?gradesun=1), ShaftsPass (?shafts=1), the .cube LUT (no look sets one), the godrays tint (no godrays pass here).
- Clouds farther than the camera's 42 km far plane are clipped (the web draws them in its 90 km far pass).

### Phase 6a contents: boat.js static geometry

- `tools/extract_boat.mjs` (run: `node --import ./unity/tools/stub/register-boat.mjs unity/tools/extract_boat.mjs`) builds
  `createBoat({merge:true})` in Node and bakes the Hobie root's direct children that boat.js's own `dynamic` set does not
  move, in fltb v2 (`Data/Baked/boat/boat-hobie.bytes`, 10 meshes, 8 materials, 0.23 MiB gz; `Golden/BoatBake-hobie.txt`):
  `hullStbd` / `hullPort` (4150 vertices each, linear vertex colours), `tramp`, and the seven merged crossbar / casting /
  fitting meshes. Matrices are the rest pose in the boat frame (+x bow, +y up, +z starboard).
- `tools/stub/three-boat.mjs`, `hooks-boat.mjs`, `register-boat.mjs`, `BufferGeometryUtils-shim.mjs`: three for this bake
  (three-terrain.mjs plus a `mergeGeometries` shim and TorusGeometry, LatheGeometry, CapsuleGeometry, CircleGeometry,
  MeshPhysicalMaterial, ShaderChunk, Raycaster stand-ins). The stand-ins follow r160's algorithms but are not its verbatim
  source (no network to fetch it); none of them is in the baked set (they build the crew, trapeze rings, pod nacelle).
- `BoatBakeView.cs`: builds the meshes (bake matrix applied, z mirrored, winding reversed) under the boat's transform, on
  `FoilLab/BoatLit`, which gains a `_VertexColors` switch. Hobie class only; other classes hide it. `BoatDebugView` leaves its
  stand-in hull out while the bake is shown; its mast, sails, foils, rudders and crew CG stay until 6b.
- Not yet: boat.js's material patches (waterline wet band, bounce light, warm rim, rig fade), shadow-caster trimming rules.
- `TerrainParityTests.BoatBakeReadsAsWritten` checks every array's hash as read back.

### Phase 6b-1 contents: mast and sails

- `Runtime/Sim/HobieSails.cs`: boat.js's updateSailDynamics (sheet spring, camber side, luff, camber depth), the mast (NACA 0062
  section, bend, rotation), mainPoint / updateMain, jibPoint / updateJib, normalsInPlace, orientOutward, line for line, in
  doubles with float32 storage. Pure maths, no Unity types.
- `tools/extract_boat_sails.mjs` drives boat.js's real `update(S)` through a 201-frame scenario (trim, a tack, eased and
  luffing with the jib half furled, a hard-sheeted gust) and writes `Golden/BoatSails-hobie.txt` (inputs, index hashes, mast /
  main / jib positions at 11 frames, normals at 4). `BoatSailsParityTests` replays it (positions 3e-4 m, normals 1e-2).
  Without a C# compiler here, a line-by-line JS transliteration of HobieSails.cs was checked against the same golden: 0 difference.
- `BoatSailsView.cs`: feeds HobieSails from the sim's output each frame (the dt of the render frame, as app.js's tick), uploads
  dynamic meshes (z mirrored, winding reversed); the main's five bands are submeshes. `BoatDebugView` leaves its stand-in mast
  and sails out while it is shown. Hobie class only.
- Fix to 6a: `BoatBakeView` now poses its root from the runner's interpolated pose in LateUpdate, as BoatDebugView does (its own
  transform does not move, so the baked hull would have stayed at the origin).
- Not yet: battens, telltales, sheets, the jib's furled roll, fittings and standing rigging, the sail cloth shader (seams, tapes,
  weave, transmission: boat.js patchSailShader); cloth here is BoatLit double-sided in the band colours.

### Phase 6b-2 contents: foils, rudders, rigging

- `extract_boat.mjs` now also bakes the four foil sets (`extra.foil`, world matrices) and the rudder pivots' meshes (`extra.rudder`,
  pivot-local matrices; `root.pivots`: position and tiller arm tip): 19 meshes. `BoatBakeView` shows the sim's foil, turns each pivot
  by the rudder angle (S.rudder = -RudderDeg, clamped 0.6 rad), and now transforms normals by the matrix's cofactors (rods, bulbs).
- `Runtime/Sim/HobieRig.cs`: boat.js's update() for the standing rigging (shrouds, adjusters, forestay, jib halyard), hounds ring,
  mast cap, clew block, traveller car and block, the four mainsheet rods, the jib clew ring, fairlead and sheet, and the tiller bar and
  joint, as rods (two ends, radius) and points. `BoatRigView` draws them (stretched cylinders, primitives).
- The sail golden gained a rudder column and `R` records (every rod and fitting at 11 frames); `BoatSailsParityTests` checks them to
  3e-6. The JS transliteration check (0 difference) covers them too.
- Not yet: windex, battens, telltales, the jib roll, crew (and with it the tiller extension, sheet tail, trapeze wires).

### Phase 6b-3 contents: battens, telltales, roll, windex, crew

- `HobieSails.cs` gained the battens, the three telltale rods and the jib roll (vertices, normals, colours); `BoatSailsView` draws the
  battens and the roll (`_VertexColors`). `extract_boat.mjs` bakes the windex (`extra.windex`), which `BoatRigView` pivots to the wind.
- `Runtime/Sim/HobieCrew.cs`: updateCrew (pose blend, tack mirror, two-bone IK, torso to shades) as 28 parts in the crew group's frame, plus
  the hand, hook and eye points. `HobieRig` takes the crew and adds the tiller extension and knob, mainsheet tail and trapeze wires.
  `BoatCrewDraw` draws the parts as Unity primitives (hiding the CG ball). The trapeze rings are balls, not tori.
- The sail golden gained crew inputs (mode, x per frame) and `G` / `W` records; `BoatSailsParityTests` replays them (the sails, battens,
  telltales and roll were checked against a JS transliteration at 0 difference; the crew has no transliteration check, only the golden test).

### Phase 6c contents: sail cloth and boat material patches

- `Shaders/BoatSail.shader`: boat.js's patched sail cloth in URP: seams and tapes, the 2.8 cm weave bump, back-lit transmission, sunset rim,
  glow and per-stripe back-light, night floor, camber breathing and leech flutter. `HobieSails.MainCoord / JibCoord` are boat.js's `sailCoord`
  (UV1); `BoatSailsView` builds one material per band (panels, slope, phase as boat.js) and feeds the pressure, flutter and jib furl each frame.
- `Shaders/Include/FoilLabBoatPatch.hlsl` (used by BoatLit and BoatSail): water bounce, caustics, moon and sun rim, the two nav lights, and the
  hull's waterline band (`_Wet`, set on the baked gelcoat). `BoatLookDriver` sets its globals (daylight from `EnvironmentView.Day`, sun from the
  scene's directional light, nav lights from the pose). Not ported: the rig fade, the shadow normal offset, and the clearcoat on the hull.
- No new golden: the cloth coordinates and shaders are unverified until Unity opens them.

### Phase 7 survey: class boats

- `createClassBoats` runs in the Node stub as is (9 models, 19 to 69 nodes, 3k to 11k triangles each). `tools/probe_class_boats.mjs` shows the
  animation is small: per model 2 to 6 nodes move, driven by `sail.mainAngle` (rig group + sail mesh, whose z scale flips with the sign),
  `sail.jibAngle`, the crew mode (tramp vs hike / trapeze), the crew side (a smoothed flip, tau 0.4 or 0.8 s per model) and `rudder`
  (49er, skiff18, jclass, nacra17, imoca). AC75's crew group also reads `crew.lever` / `crew.x`, and `S.ac` is used once.
- Plan for 7a: bake each model as a node tree (`extra.node` per mesh, local matrices, FLTB root JSON) plus per-node track tables sampled from
  the real `update(S)` over the driver ranges (nearest sample for the sign flip), play them in a `ClassBoatView`, hide the debug stand-in, and
  replay a few tracks in an EditMode test. Needs the physics class id -> model id mapping from `BoatClasses.cs`.

### Phase 7a contents: class boats

- `tools/extract_class_boats.mjs`: per model a bake `class-<id>.bytes` (9 files, 40 to 100 KiB gz): meshes hang off animated nodes (`extra.node`),
  root JSON has the node tree, the tracks (a node's matrix relative to its animated parent at each driver value, from the real `update(S)`) and the
  crew-side smoothing `tau` (0.4 s; AC50 0.8; AC75 measures 1.66). Every moving node answers to exactly one driver: mainAngle, jibAngle, rudder,
  crew mode or crew side.
- `ClassBoatView` (Boat object, `bakes` = the nine .bytes): shows the model for the sim's boat id, poses it from the runner, plays the tracks
  (slerp between samples, nearest across the sail's z-flip, side blended by the smoothed side). `BoatDebugView` hides its stand-in then.
  `BoatBakeView.BuildMesh` / `Mat` are shared. `TerrainParityTests.ClassBakeReadsAsWritten` checks the bakes (hashes, tree, tracks).
- Not yet: the AC foil flaps and anything `update(S)` drives beyond those five inputs, the refractive hull pass, the class sails' cloth shader.

### Phase 7b contents: glb boats

- `tools/extract_boat_manifest.mjs`: `assets/models/boats/manifest.json` -> `Data/Baked/boat/glb-boats.json` (nine class stand-ins: slug, class, model path,
  replaced class meshes, waterline y from `glbWaterlineY` or the spec). The .glb files are never read or baked.
- `GlbBoatView` (needs the class view): for the sim's class, loads `StreamingAssets/boats/<slug>/model.glb` (copy or symlink `assets/models/boats`),
  hides the class meshes the glb replaces, raises it to the waterline, and swaps its materials for BoatLit. Loading is `FoilLab.Glb`'s
  `GlbTFastLoader`, compiled only when glTFast (and, for Draco files, Draco for Unity) is installed; otherwise the procedural hull stays.
- Assumption to check on first load: glTFast's X flip, undone by a 180 degree turn about y. Not yet: the glb's foil arms / rudders driven in place
  of the class model's drawn foils (`glbFoils`), livery, per-material overrides, underwater tint, and the standalone `ac72` / `ac40` boats.

### Phase 4d-2 contents: landmarks and buoys

- `tools/fltb.mjs`: the FLTB bake writer, moved out of extract_terrain.mjs (terrain bakes unchanged, byte for byte) and
  given a version 2: per-mesh extra JSON, the materials' DataTextures, a root JSON. `TerrainBake.cs` reads both.
- `tools/extract_landmarks.mjs`: createLandmarks (high / low) and createBuoys (on course.json's marks) in Node, recording
  day and night (applyMode's emissive intensities, the night-only glows), update()'s far-prop culling, the accent
  PointLights, the contact-AO texture; `Golden/LandmarksBake-*.txt`, `BuoysBake-*.txt`, checked by `TerrainParityTests`.
- A second Terrain View draws the landmarks bake: `Terrain.shader` gains map / emissiveMap / rm map (own uv matrices),
  the shore drape's contact AO, three's scene fog, a curvature switch (off for landmarks, as on the web), additional
  lights, and `_FwLandmark` (unifyMaterial for every landmark material, the pines included). `LandmarkGlows.shader`
  draws the window glows.
- `BuoysView.cs`: the buoys, their swell float and rock, the rim by day, the beacon blink by night. buoys.js never adds
  its PointLights (that line is inside a comment), so there are none here either; the buoys are not Firewatch-patched.
- Differences: no terrain ground layers on the shore drape; three's point-light decay 2.6 becomes URP's falloff; the
  contact AO's direct share comes off the sun's diffuse only; landmark pines under Firewatch get fwFog and the matte
  settings but not the shadow tint (their variant carries flattenTerrain's code).

### Phase 4d-1 contents: godrays

- `Godrays.shader` (Hidden/FoilLab/Godrays): godrays.js's three passes (1/4-res raymarch, 7x7 bilateral, 4x4 joint-
  bilateral upsample and composite with three's dithering), hand-ported line for line.
- `FoilLabGodraysFeature.cs`: a RenderGraph renderer feature, before post-processing (the web's order: scene, godrays,
  bloom, grade), for the view camera only.
- `Godrays.cs` (owned by EnvironmentView): the on / off rule (not Lite, the light casts shadows), LOOK.godrays and the
  night parameters, Firewatch's shaft tint, the sun from env.moonDir, and shadows.js's wide cascade box rebuilt from its
  rule (boat + 70 m ahead, ±180 m, texel-snapped, 50 .. 1000 m from a light 700 m up-sun) for godrays.js's six planes,
  edge fade and distance attenuation. Cloud ellipsoids (CLOUD_U) come from `FwClouds`; the occluder list is in
  `CloudData.cs` and checked by `CloudParityTests.cs` against clouds.js.
- Differences: the shadow test reads URP's main-light map (the cascade covering the point) instead of the wide
  cascade's own 4096² map, so the boat's own shadow joins the shafts; back from night, the day density / colour come
  back (the web keeps the night values); app.js's frame-rate shedding of the godrays is not ported.

### Phase 4b-3 contents: start menu, telemetry, graphics panel, sea pickers

- `FoilLabMenu.cs`: menu.js on its own UIDocument. Fresh start = title (Lake Sim | Fantasy Voyages) → setup (Boat, Lake,
  Graphics Firewatch / Lite with "Best here" from quality.js detectTier, the Sail bar with the summary), sim paused behind.
  Sail writes `FoilLabLaunch` (the web's address) and PlayerPrefs `foillab.menu.*` / `foillab.quality` (its localStorage),
  then reloads the scene; a reload with picks goes straight in. In game: Menu button and M open the side panel (boat live,
  lake and graphics reload, Fine-tune graphics, Back to title), Esc closes. `EnvironmentView` reads `FoilLabLaunch.Gfx`
  in Awake (mobile → Lite water). Only Coeur d'Alene is baked, so the other four lakes and Fantasy Voyages show disabled
  ("Phase 6"). Menu art copied to `Assets/FoilLab/Resources/FoilLabMenu/` (21 jpgs; boats without art show plain cards,
  as on the web). The web's Water lab row is left out (a web debug mode). With the menu present, M opens it (the 4a HUD's
  M manual toggle steps aside, as on the web, where M is the menu); `FoilLabInput` gains Esc.
- `FoilLabTelemetry.cs`: ui.js's strip fed as app.js does every 100 ms: speed, ride with the in water / skimming / flying
  chip (out.flight), pitch / roll (+ = to leeward), lift / weight with the 150 % bar, the 100 % mark and leeward "vent",
  rake in use with "auto", rudder / wind with puff / lull / shift, the 10 s ride sparkline (Painter2D, ~15 Hz, dashed
  calm-water line). JS rounding and U+2212 minus kept; culture-invariant number formatting.
- `FoilLabGraphicsPanel.cs`: ui.js's Graphics dialog (labels, ranges, defaults, hints, Reset). Each slider writes the
  water uniform component env.refreshLook writes (uLkWave2.w sky tint, uSSSIntensity, uLkGlit.xy, uLkRefl.xyw,
  uLkRefl2.w, uLkRefl3.y, uLkFoam.xw); exposure is the day toneMappingExposure; bloom and threshold go to the URP Volume's
  Bloom (threshold spaces differ slightly). Re-applied after Day / Night. God rays left out (no godrays pass yet).
- `FoilLabPanel.cs`: Conditions gains Calm / Chop (waves.setMode, app.js's per-spectrum toasts); a Scene section with the
  Water picker, which sets the sea size (WATER_LOOKS amp) only. Its builders are now `internal` for the new components.
- Not done, and why: the sky picker and the water colours drive palette.js through the Firewatch pass, which is on by
  default on the web but not in this port (the Unity day look is atmosphere.js's). That is phase 4c.

### Phase 4b-2 contents: control panel, intro

- `FoilLabPanel.cs`: ui.js's "Foil Lab" panel built in code on a UIDocument (collapsible glass card, the web's section
  names, labels and tooltips): Boat (ten classes), Foil design (J / Z / T / N), Wind & heading (4–22 kt, 40–180° with
  the point-of-sail name), Conditions (Night / Day, Auto loop / Manual, Full / Sport / Sim, Steady / Gusty / Shifty:
  gust 0 / 0.25 / 0.25, shift 0 / 0 / 10°), Camera (Follow, Foil, Helm, Orbit, Intro), Trim, Crew weight position
  (fore / aft, Tramp / Hike / Trapeze), Foil rake (−2…+6°, Auto / Fixed rake), and a toast line with app.js's messages.
  Sliders follow the sim when the helm or autopilot moves them; helm controls take the boat off the autopilot, as app.js.
  Setup: GameObject → UI Toolkit → UI Document; give it a Panel Settings asset (Create → UI Toolkit → Panel Settings
  Asset, which also makes the default runtime theme); add Foil Lab Panel (Runner, Helm, Course, Environment, Rig).
- `CameraRig.cs`: cameras.js playIntro: wide hold 1.6 s → swoop 10 s → takeoff wait (1.2–12 s, until flight > 0.35) →
  stern orbit 6.5 s into the Foil pose → hold 2.6 s → bow pass 6.5 s → side arc 5.5 s into Follow (0.8 s hand-off);
  smootherstep along uniform Catmull-Rom keys in the smoothed-heading frame; a drag over 6 px hands over to Orbit.
  Plays on start (Intro On Load), or from the panel's Intro button.
- Takeoff demo: the panel's Play runs the ported demo.js (SimRunner.PlayDemo, controls mirrored into the settings),
  with its stage line, toasts and camera calls; Reset rebuilds the boat. ManualHelm and the autopilot stand aside while it
  plays (app.js demoActive).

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
- terrain trees: `Graphics.RenderMeshPrimitives` with `SV_InstanceID` indexing `_FlInstMatrix`. If trees all draw at the
  origin or not at all, check the instance buffers are bound (Frame Debugger → the draw's properties)
- flat-shaded rocks: the face normal is `cross(ddy, ddx)` of the world position; if rocks look lit from below, swap it
- the terrain bake is read with `System.IO.Compression.GZipStream` (API Compatibility Level .NET Standard 2.1 has it)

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

### Phase 3b-3b-3a scene additions (trees, underwater life)

1. **GameObject → Create Empty** at the origin → name `Terrain` → **Add Component → Terrain View**.
2. Bake = `Data/Baked/terrain/terrain-high.bytes`, Terrain Shader = `FoilLab/Terrain`, Dem Near / Mid / Far =
   `Data/Baked/cda-near.png.bytes` etc., Shore Field Png / Shore Sdf as on Environment View. Keep Day in step with
   Environment View. Leave Draw Ground off while Environment View draws Terrain Ground.
3. `Directional Light` shadow distance decides how far tree shadows reach (the web casts them within ~1.1 km of the
   course on 'high').

Expected frames: the bow points roughly toward +X, the wind comes from −Z (it blows toward +Z, the web's −z mirrored), so on starboard tack the crew sits on the boat's starboard side, which is local −Z in Unity (+z in the sim frame).

## Port rules kept

- The sim runs in the web build's frame and units, in doubles, with physics.js's expression order; only `SimToUnity` converts.
- JS semantics that change results are kept: `??` vs `||` fallbacks, state that survives `reset()` (rollI, the wind
  field, shiftNow, the previous step's flight / ride, the cant array `cgBoat` reads), V8's `Math.hypot` and `Math.round`.
- One deliberate difference: the takeoff demo has text for the no-foils (`N`) setup, where demo.js would throw.
