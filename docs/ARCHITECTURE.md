# Foil Lab architecture

## Two halves

Foil Lab is split into a **physics core** that has no rendering dependency and a
**world** that draws it with three.js. The only data that crosses the line is the
boat state the physics publishes each step (pose, speed, per-foil lift and
ventilation, rudder angle, wind at the mast) and the shared wave model.

That split is the reason the sim is testable: `tests/_physics_gates.mjs` imports
`physics.js` directly in Node, with no browser and no GPU.

## The physics step

`createSim()` in `physics.js` returns a simulator advanced at a fixed 120 Hz
(`SIM.hz` in `constants.js`), independent of frame rate.

Each step:

1. **Foil segments.** At build time every appendage (main foils, rudders, elevators,
   boards) is split into short segments (`foils.js`, `sideSegments`). Each segment
   stores its span vector, normal and chord.
2. **Local flow.** For each segment, the water velocity at its midpoint is found
   from the boat's linear and angular velocity plus the orbital velocity of the
   wave surface (`waves.js`), so foils feel the same sea the shader draws.
3. **Forces.** Lift uses a finite-span lift slope with camber and a stall limit;
   drag is parasitic plus induced (`HYDRO` constants). Only the immersed length of
   each segment counts, so ride height changes lift continuously.
4. **Ventilation.** When a surface-piercing foil gets too close to the surface it
   ventilates: lift loss ramps in quickly and recovers more slowly, with
   hysteresis between entry and exit depth. This is what makes a fixed-rake T-foil
   porpoise, which a gate checks.
5. **Sails, hulls and crew.** Sail force from apparent wind and trim, hull
   buoyancy and drag from spring points, crew mass moved by the hiking
   controller.
6. **Integration.** Forces and moments are summed in the boat frame and
   integrated for heave, pitch, roll, surge, sway and (since the dynamic-yaw pass)
   yaw, including the rotating-frame cross terms.

Boat classes plug into the same step through profiles in `constants.js`
(`BOAT_CLASSES`): mass, hull, rig, crew lever and appendages. Class-specific
mechanisms (AC75 canting arms, AC50 retracting boards, IMOCA canting keel) are
expressed as data, not branches in the step.

## Testing strategy

| Suite | What it proves | Needs |
|---|---|---|
| `tests/_physics_gates.mjs` | 68 gates: steady ride height and speed per class, takeoff time, gust response, tacks, getting out of irons, ventilation behaviour | Node only |
| `tests/_fantasy_maps.mjs` | Every fantasy map builds, the boat sails its wind, and switching maps frees every GPU resource | Node + three |
| `tests/_app_smoke.mjs` and others | Rendering wiring checks | Copied to the repo root; see the developer guide |

`npm test` runs the first two, and CI runs them on every push and pull request.

## World and rendering

- **Terrain** is baked offline (`tools/bake_area_dem.py`) into PNG height maps,
  albedo images and a shoreline signed distance field, so the browser does no
  heavy geometry work at load.
- **Water** is a custom shader driven by the same wave spectrum as the physics,
  with optical presets per venue and time of day (`waterOptics.js`).
- **Look** is a stylised pass (`firewatchAtmosphere.js`): palette presets, a
  gradient skydome, fog, screen-space god rays and layered clouds.
- **Quality tiers** (`quality.js`) pick shadow, pixel ratio and effect settings
  from the detected GPU, with a Lite mode for weak machines.
