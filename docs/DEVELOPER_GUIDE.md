# Foil Lab: developer guide

The detailed feature log, venue pipelines and test notes. For the overview, see the [README](../README.md).

A 3D simulator of a Hobie 14 Turbo foiling catamaran on Lake Coeur d'Alene,
Idaho. It is built with three.js r160 and runs in the browser. The course
runs from the NIC waterfront to City Park and the Resort, with an autopilot
loop and a four stage takeoff demo. It has a day mode and a night mode
(moonlit, with stars).

This is the sim that is embedded on the portfolio sailing page. The page
loads it in an iframe only when the visitor clicks Launch.

Firewatch style pass (Dec 2026): a world pass over the sim with four
palette presets (morning, midday, golden, dusk), a gradient skydome,
stylised fog, and matte material unification. Volumetric god rays
(`godrays.js`, a screen-space shaft pass off the sun) and stylised 3D
clouds (`clouds.js`, flat-shaded lobe clusters in three layers) were
added in the newest update; clouds crossing the sun break the shafts.
It is on by default
(`?fw=0` turns it off, `?tod=0..3` picks the start time of day). The
lakebed and the night port are carried over from the live version. The
building footprints and trees are now real data baked from lidar/OSM, not
placeholders, and the terrain ships pre-baked assets under
`assets/baked/`. The controls panel has a Water style toggle (Firewatch /
Classic) that switches the water between the palette-flattened firewatch
water and the classic green see-through body. Classic is the default;
`?water=firewatch` starts on firewatch. The water lab is in the in-game Menu: "Water lab" in normal
mode, "Back to the normal sim" in lab mode.

Physics pass (Dec 2026): the heading is now dynamic. Yaw rate comes from
forces (rudder, boards, hulls, sails) with the rotating-frame cross terms,
so she skids into turns and carries a real helm. In Manual, A/D move the
tiller (less travel and a slower hand at speed), Q/E set a helm trim it
eases back to, and dragging the TWA slider hands the heading to the
built-in helmsman until you steer again. The autopilot, demo and G gybe
steer through that helmsman. You can tack through the wind; she can stall
in irons and drift astern, and the jib backs to help her across. Crew and
boards cross when the wind does. Ventilation now ramps instead of
stepping. `?yaw=classic` brings back the old kinematic heading.

Physics pass 2: tacks carry through (hull lateral grip was ~20× a low-AR
hull's real lift), and the panel has two new rows. **Assists** (Manual
only): Full is the old behaviour (W/S = power, the crew trims, hikes,
sets the rake and dumps the main); Sport hands you the sheets (W/S trim
in / out); Sim also hands you the crew (R/V out / in) and rake (Z/X),
and the crew only dumps the main as a last resort. **Wind**: Steady,
Gusty (seeded puffs about 25 % over the mean, drifting down the lake) or
Shifty (puffs plus slow shifts up to about 10°). URL: `?assist=sim`,
`?wind=shifty`. The telemetry bar shows rudder angle and the wind at the
mast (puff / lull / shift); it is hidden on phones.

Six more classes (Dec 8): the F50 (SailGP, T-foils) and AC72 (2013 Cup) wing cats, the AC40 (four-crew AC75),
the Persico 69F (fixed V foils, crew on racks), Gitana 17 (16 t flying Ultim trimaran) and the Corsair F27 (folding
trimaran). Trimarans use `hull.springPointsY` (the floats' keel above the main hull's) and a centreline board split
into half-struts stays down with `foil.cant.fixedLines`; wing-cat builds whose appendages are their `Pivot_*` objects
opt in with `foil.glbPivots`. Each has gates in `tests/_physics_gates.mjs`.

Boat classes (Dec 2026): the Nacra 17 (foiling Olympic cat), the 49er (twin-trapeze
skiff), the 18ft skiff (three on the wire), the IMOCA 60 (foiling ocean racer: the
canting keel is the crew lever, the windward C/J foil retracts) and the J-Class (Rainbow, 40 m, 170 t keelboat) now sail with
physics profiles in `constants.js` (BOAT_CLASSES) built from their real specs,
and are wired to the pipeline's glb models through the manifest's `classId`.
The J's physics origin is the canoe-body bottom (`hull.glbWaterlineY`), so the
lead keel rights her like a pendulum. A new model needs a class profile,
a `classBoats.js` builder (`buildSoftMono` covers soft-rig monohulls) and its
manifest `classId`.

## Run it

Serve this folder over http, then open index.html. Do not open it from
file://, the modules and the data files will not load.

```
python3 -m http.server 8000
```

Then open http://localhost:8000 in the browser. It needs WebGL2. The
title screen picks the game (Lake Sim or Fantasy Voyages), then the boat,
the lake or map and the graphics (Firewatch or Lite). If the scene is blank
white on a weak machine, pick Lite. A link can skip the title:
`?boat=ac75&lake=tahoe&quality=high` or `?boat=hobie&map=cloud-sea`.

**Harbours and open ocean** (`?lake=ocean`, `sydney`, `goldengate`): coastlines, hills and
landmarks live in `assets/harbors.json`. `python -I tools/bake_area_dem.py /tmp/dem sydney` bakes
them offline (no DEM tiles) and `harbors.js` builds the landmarks (bridges, Opera House, towers,
lighthouses, forts, skylines). The ocean level starts in the Deep ocean water preset with chop on.
Coastlines are stylised, not surveyed. To add a harbour: an entry in `areas.js` and in
`tools/bake_area_dem.py` AREAS (same origin and bearing), then its block in `harbors.json`.

**San Diego Bay** (`?lake=sandiego`) is ported from the Unity port (FoilLabUnity `Tools/VenueBake`): the terrain PNGs are its
real DEM + OSM shoreline bake (same format, so it is not in `bake_area_dem.py`), `assets/skylines/sandiego.bin` is its OSM
building skyline (FLSK, ~7,950 footprints extruded by `harbors.js`), plus the Coronado Bridge, USS Midway, Old and New Point Loma
lights and three marinas kept clear of the race legs. The race (`areas.js` `race`, timed by `r2ak.js`) is Navy Pier → Coronado
Ferry → under the Coronado Bridge → South Bay, with the WNW sea breeze (wind always blows from +z = bearing + 90 = 292.5°).
`trees: 0.02` thins the conifer forest for the dry urban shore. The detailed downtown (setbacks, stepped and pyramid tops, window
decals) is the Unity port's OSM2World bake, `assets/skylines/sandiego-detail.bin.gz` (FLDT, its `bake_venue_detail.py`, ~100k
triangles, 15 meshes, one per texture under `assets/skylines/detail/`): it loads after the scene is up and replaces the boxes listed
in `sandiego-detail.json`; if it can't load, the boxes stay. Data: © OpenStreetMap contributors (ODbL), AWS Terrain Tiles; detail
meshes by OSM2World (MIT); textures from ambientCG (CC0) and OSM2World (MIT).

**Race to Alaska** (`?lake=r2ak`): Port Townsend → Victoria → Seymour Narrows →
Bella Bella → Ketchikan, compressed into one channel. Sail through the start
gate to start the clock; the light beam marks the next gate. The checked-in
terrain is procedural (`--offline`). For the real coastline at each
checkpoint, run on a machine with internet:
`python -I tools/bake_area_dem.py ~/dem-cache r2ak`.

## Layout

One module per file, each doing one job:

- `menu.js` / `menu.css` are the page entry: the title and setup screens,
  then `app.js` and the in-game Menu (gear). `assets/menu/` holds their
  preview pictures.
- `app.js` wires everything together and starts the sim.
- `physics.js` is the foil and boat physics. `waves.js` is the sea.
- `terrain.js` builds the lakebed from the DEMs. `env.js` is the water
  and sky lighting. `waterOptics.js` holds the water colour presets
  (day and night).
- `look.js` holds the look tunables. `atmosphere.js` is the sky.
- `firewatchAtmosphere.js`, `palette.js`, `sky.js`, `fog.js`,
  `godrays.js`, and `clouds.js` are the Firewatch world pass:
  palette presets, skydome, fog, the water hookup, god rays, and
  clouds. `models/` holds the procedural models (seagrass) as
  source; it is not deployed to the site.
- `assets/` holds the lake data: the DEM images (`cda-near.png`,
  `cda-mid.png`, `cda-far.png`), the building footprints
  (`cda-buildings.json`), the trees (`cda-trees.json`), and
  `manifest.json`. `assets/baked/` holds the pre-baked terrain:
  near/mid albedo images, the shore field, and the shore signed
  distance field.
- `src/maps/fantasy/` holds the fantasy maps, switched in without a
  reload: Scene ▸ Lake ▸ Fantasy & Mystical, `?map=<id>`, or `[` / `]`
  to cycle and `\` to go back to the lake. `index.js` is the registry,
  `runtime.js` the host, `core.js` and `materials.js` the shared kit and
  shaders, one file per map.
- `tests/` holds the Node checks. See below.

## Rules

Do not edit `physics.js` or `waves.js`. The sea state and the foil physics
are the owner's, and the water shader depends on the sea the way it is.

Do not merge this into the portfolio page. The sim takes over the viewport
and has its own CSS, so it stays in its own folder and the site embeds it
in an iframe.

## Tests

The tests need three.js, so install it first:

```
npm install
```

The test files live in `tests/`, but several of them import the sim files
with a relative path, so they only run next to `app.js`. Copy them to the
repo root and run them from there:

```
cp tests/*.mjs .
node _app_smoke.mjs
```

The root copies are not committed (`.gitignore` keeps them out). To run
more, use the same pattern: `node _foil_behaviour.mjs`,
`node _intro_test.mjs`, `node _look01_test.mjs`, `node _wave_sync.mjs`,
`node _sky_post_test.mjs`. Those pass. `_water_optics.mjs` has three
failing colour checks at depth, where the water colour has drifted a
little from the values in the design brief. `_assets_test.mjs` and
`_render_trace.mjs` need a `_terr_png.mjs` helper that is not in this
repo. `_terr_test.mjs` and `_sky_test.mjs` need the
`@shaderfrog/glsl-parser` package, which is not installed.

`tests/_fantasy_maps.mjs` runs from `tests/` as is:
`node tests/_fantasy_maps.mjs` builds each fantasy map, sails the physics
through its wind, and checks that switching maps frees everything.

`node tests/_physics_gates.mjs` runs headless (no three.js) and holds 40
physics gates: the steady states, takeoffs, autopilot gybes and AC boards
of every class, plus the dynamic-yaw gates (classic mode unchanged, turn
response, helm balance through the takeoff, hard rudder cost, a tiller
tack, getting out of irons) the wind-field / Sim-assist gates, and float / speed / helm / tack gates for the Nacra 17, 49er, 18ft skiff, IMOCA 60 and J-Class, and speed / flight / board gates for the F50, AC72, AC40, Persico 69F, Gitana 17 and Corsair F27.
