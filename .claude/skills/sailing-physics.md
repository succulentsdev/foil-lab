---
name: sailing-physics
description: Rules for sailing/foiling physics in Unity (forces, wind, foils, buoyancy). Read before editing any physics script.
---

# Sailing Physics

## Axes & Units
- Unity is left-handed, Y-up, `+Z` forward. Units are meters, seconds, kilograms.
- Speeds in m/s. 1 knot = 0.514444 m/s. Convert only at UI/telemetry boundaries.
- The web sim is right-handed; the only conversion lives in `SimToUnity.cs`. Do not add ad-hoc axis flips elsewhere.

## Physics Loop
- All aerodynamic lift/drag, apparent wind, keel/foil forces and buoyancy run in `FixedUpdate`.
- Zero per-tick heap allocations: no LINQ, no `new` collections or closures, no string building. Prefer structs and Burst-friendly math (`Unity.Mathematics`).
- Cache `Rigidbody`/component references in `Awake`. Apply forces with `AddForceAtPosition` at the center of effort.

## Realism Guardrails
- Respect center-of-mass vs. center-of-effort offsets; never apply forces at the CoM to "simplify".
- Use polar and lift/drag curves as data (tables or `AnimationCurve` baked to arrays); do not hard-code fudge factors.
- Do not add fake arcade stabilization (auto-righting torque, angular drag hacks) unless explicitly requested.
