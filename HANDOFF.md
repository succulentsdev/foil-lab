# Handoff
- **constants.js** — BOAT_CLASSES '49er', skiff18, jclass (+ BOAT_CLASS_IDS); J: hull.glbWaterlineY 1.30, ceAftX −2.5 (lead), strutSlope 3.2, hullCf 0.0025, cd0 0.006
- **physics.js** — helmsman rudder capped at stall + r·x/u (heavy boats no longer drag to a halt in a turn)
- **classBoats.js** — buildSoftMono() + 49er / 18ft / J models (glb Pivot_Boom swings, Pivot_Rudder turns)
- **boatAssetLoader.js** — honours hull.glbWaterlineY · **manifest.json** — classId for 49er, 18ft-skiff, j-class
- **app.js** — S.rudder drives the drawn rudders; auto-trim follows the actual TWA; class toasts · **ui.js / style.css** — boat picker 2 × 4
- **Nacra 17** — class nacra17 (curved boards, T rudders, elevatorRake −3.5°), buildNacra17(); per-class auto-rake gains (foil.rakeFly) supported
- **tests** — 39/39
- **Next:** browser check of the three new models (glb alignment, sails, crew); spinnakers; capsize/righting
