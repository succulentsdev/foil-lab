# Handoff
- **physics.js** — pass 2: HYDRO.hullLatK 0.2 (AC75 1.0) scales hull lateral grip; jibHoldDeg; makeWindField() + ctl.gust / shift / windSeed (out.windKt, windShiftDeg, puff); ctl.autoEase true | 'late' | false (easeLateDeg 6, easeLateGain 0.5); helmsman tracks shifts.
- **constants.js** — AC75 hydro.hullLatK 1.0
- **app.js** — assist levels Full / Sport / Sim (default Full), wind Steady / Gusty / Shifty, Sim keys R/V crew, Z/X rake, `?assist=` `?wind=`; telemetry gets rudder + wind
- **ui.js / style.css** — Assists + Wind rows; Helm / Wind telemetry cell (hidden on phones)
- **tests/_physics_gates.mjs** — 33/33. Tack gate: crew across < 5 s; irons < 12 s; turn entry-skid < 18°
- **Next:** visible puffs on the water (shader), audio cues, capsize/righting sequence, browser check of the new UI rows
