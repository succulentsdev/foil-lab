# Handoff
- **physics.js** — dynamic yaw (ctl.yaw 'dynamic' | 'classic'), rudder (ctl.helm 'twa' helmsman | 'rudder' tiller), Kirchhoff cross terms (no Munk moment), forward-weighted speed-scaled hull grip, reversed flow, backed jib, ventilation ramp. New HYDRO keys documented inline.
- **constants.js** — RIG.ceAftX 0.25 (Hobie mast-rake helm balance, dynamic only; 0 for other classes)
- **app.js** — tiller on A/D, Q/E helm trim, TWA slider = heading hold, `?yaw=classic`
- **tests/_physics_gates.mjs** — 30/30 pass. H14 J/Z speed band 15–18.5 kt and Z leeway < 2.5° (rudder now carries helm load)
- **Next:** tiller tacks take ~12 s at 12 kt TWS (slow); assist ladder (Full/Sport/Sim) + wind texture together; HUD + audio cues; capsize/righting
