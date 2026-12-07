# Foil Lab — Unity port

Branch `unity-port`. The web build on `main` is untouched; the Unity project lives in `unity/FoilLab/`.
Plan and audit: [`PHASE1_BLUEPRINT.md`](PHASE1_BLUEPRINT.md).

**Target:** Unity 6 LTS · URP · desktop + WebGL · Input System (phase 4) · UI Toolkit (phase 4) · glTFast for the glb boats (phase 3).

## Status

| Phase | State |
|---|---|
| 1 Audit and blueprint | done |
| 2 Core simulation | **done, awaiting first compile in Unity** (written without a C# compiler; see "First open") |
| 3 Rendering, water, terrain, shaders | next |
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

Expected frames: the bow points roughly toward +X, the wind comes from −Z (it blows toward +Z, the web's −z mirrored), so on starboard tack the crew sits on the boat's starboard side, which is local −Z in Unity (+z in the sim frame).

## Port rules kept

- The sim runs in the web build's frame and units, in doubles, with physics.js's expression order; only `SimToUnity` converts.
- JS semantics that change results are kept: `??` vs `||` fallbacks, state that survives `reset()` (rollI, the wind
  field, shiftNow, the previous step's flight / ride, the cant array `cgBoat` reads), V8's `Math.hypot` and `Math.round`.
- One deliberate difference: the takeoff demo has text for the no-foils (`N`) setup, where demo.js would throw.
