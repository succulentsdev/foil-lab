# Foil Lab

**A browser-based, physics-driven sailing simulator for foiling boats, validated by 68 automated physics tests.**

![Hobie 14 Turbo flying on its hydrofoils on Lake Coeur d'Alene at sunset](assets/menu/lake-cda.jpg)

<!-- TODO (Grant): add the live link once GitHub Pages is on, e.g.
**[▶ Play it in your browser](https://succulentsdev.github.io/foil-lab/)** · and a 20-second GIF of a takeoff right under it. -->

[![CI](https://github.com/succulentsdev/foil-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/succulentsdev/foil-lab/actions/workflows/ci.yml)
![three.js r160](https://img.shields.io/badge/three.js-r160-black)
![no build step](https://img.shields.io/badge/build-none%20(ES%20modules)-blue)

I sail a Hobie 14 Turbo on Lake Coeur d'Alene and designed a hydrofoil conversion
for it ([Hobie-14-Hydrofoil-V1](https://github.com/succulentsdev/Hobie-14-Hydrofoil-V1)).
Before cutting carbon, I wanted to know whether it would fly, at what wind
speed, and how it would handle. Foil Lab started as that question and grew into a
full simulator: a rigid-body force model for the boat, a real-terrain lake built
from elevation and lidar data, and a stylised renderer that runs in a browser tab.

## At a glance

| | |
|---|---|
| **Physics** | Fixed-step 120 Hz rigid-body model: lift and drag per foil segment, ventilation, stall, sail forces, crew hiking, dynamic yaw with rotating-frame terms |
| **Boats** | 16 classes with physics profiles built from published specs, from a Hobie 14 and an ILCA dinghy to the AC75, F50 and a 16-tonne Ultim trimaran |
| **Venues** | 10 real-world waters (Coeur d'Alene, Tahoe, SF Bay, Garda, Sydney, San Diego Bay, Race to Alaska…) baked from DEM, OpenStreetMap and lidar data, plus 10 procedural fantasy maps |
| **Tests** | 68 headless physics gates (takeoff speed, ride height, tacks, gusts, capsize) and a map test that builds every map and checks that every GPU resource is freed |
| **Stack** | Plain ES modules, three.js r160, WebGL2, custom GLSL water. No bundler, no framework |

## How it works

```mermaid
flowchart LR
    subgraph Input
        UI[ui.js / menu.js<br/>keys, sliders, URL params]
        AP[course.js / demo.js<br/>autopilot and takeoff demo]
    end

    subgraph Physics["Physics (pure JS, no three.js, runs in Node)"]
        C[constants.js<br/>16 boat class profiles]
        F[foils.js<br/>foil geometry, NACA segments]
        P[physics.js<br/>120 Hz rigid-body step]
        W[waves.js<br/>JONSWAP sea spectrum]
    end

    subgraph World["World (three.js)"]
        T[terrain.js / areas.js<br/>DEM lakebed, shoreline SDF]
        E[env.js / waterOptics.js<br/>water shader, sky, lighting]
        FW[firewatchAtmosphere.js<br/>palette, fog, god rays, clouds]
        B[boat.js / boatAssetLoader.js<br/>procedural and glTF boats]
        WK[wake.js<br/>foam trails, foil spray]
    end

    UI --> P
    AP --> P
    C --> P
    F --> P
    W --> P
    W --> E
    P -->|pose, speed, foil states| B
    P --> WK
    T --> E
    FW --> E
    B --> R[app.js<br/>render loop + cameras]
    E --> R
    WK --> R
```

The key design decision is the split down the middle: **the physics never imports
three.js.** The same `physics.js` that steers the boat in the browser runs
headless in Node, which is what makes it testable. Each physics gate sails a boat
for simulated minutes and checks the outcome against a real-world expectation,
for example:

```
PASS  H14 J 15kt/100: ride 0.35–0.50, 15–18.5 kt, pitch 1.0–2.3°, leeward > 55 %, no steady vent
PASS  H14 J takeoff demo lifts off in 10–22 s
PASS  H14 gust 15→21 kt: heels dynamically (peak 8–14°), no capsize
68/68 gates pass
```

More on the model in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Engineering highlights

- **Physics you can test.** Every boat class has its own gates (float height,
  speed, flight, tacks); a change that breaks a takeoff or a tack fails CI.
- **Real geography.** Terrain is baked offline from AWS Terrain Tiles and OSM by
  `tools/bake_area_dem.py`; San Diego's 7,950 building footprints and its
  detailed downtown (~100k triangles) load progressively after the scene is up.
- **Performance budget.** Adaptive quality tiers (Firewatch / Lite), instanced
  scenery, deferred loading, and a dispose test that proves map switching leaks
  nothing.
- **One sim, two engines.** The model was ported to Unity
  ([FoilLabUnity](https://github.com/succulentsdev/FoilLabUnity)) with terrain
  parity tests against golden files baked from this version.

## Run it

```bash
git clone https://github.com/succulentsdev/foil-lab && cd foil-lab
python3 -m http.server 8000      # any static server works
# open http://localhost:8000 (needs WebGL2)
```

Deep links skip the menu: `?boat=ac75&lake=tahoe`, `?boat=hobie&lake=sandiego`.

## Test it

```bash
npm ci
npm test        # 68 physics gates + every fantasy map built and disposed
```

## How I built it

<!-- TODO (Grant): rewrite this in your own words. Hiring managers will ask about it. -->

I built Foil Lab with Claude Code as a pair programmer, which is why many commits
carry its name. My part was the engineering direction: what the boat should do
and why, the physics gates that define "correct", the reference data and specs
for each class, and the call on every trade-off between realism and frame rate.
I can walk through any part of the force model in an interview.

## Repository map

| Path | What it is |
|---|---|
| `physics.js`, `foils.js`, `constants.js` | Force model, foil geometry, class profiles |
| `waves.js`, `wake.js` | Sea surface and wake |
| `terrain.js`, `areas.js`, `harbors.js` | Venues and landmarks |
| `env.js`, `firewatchAtmosphere.js`, `palette.js`, `sky.js`, `godrays.js`, `clouds.js` | Rendering and look |
| `src/maps/fantasy/` | Procedural fantasy maps |
| `tests/` | Physics gates, map and smoke tests |
| `tools/`, `scripts/` | Offline bakers (DEM, OSM, boat models) |
| `docs/DEVELOPER_GUIDE.md` | Full feature log, venue pipelines, test notes |

## Data and credits

Terrain: AWS Terrain Tiles. Buildings and shorelines: © OpenStreetMap contributors (ODbL).
Detail meshes: OSM2World (MIT). Textures: ambientCG (CC0).
