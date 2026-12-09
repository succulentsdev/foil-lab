# Foil Lab Unity: scene wiring and parity checklist

Everything on `unity-port` was written without a Unity editor or compiler. This is the one-pass setup for the first open,
then the checks that say whether the port matches the web build. Details per phase are in [`README.md`](README.md).

## 1. Project

1. Unity 6 LTS, **Universal 3D** template, new project. Copy this repo's `unity/FoilLab/Assets/FoilLab` into its `Assets/`.
2. Packages: Input System (optional; without it the legacy Input Manager is used). When asked, enable the new input backend
   or set Active Input Handling to **Both**.
3. Player → Other Settings: Color Space **Linear**; API Compatibility Level **.NET Standard 2.1**.
4. URP asset (the template's PC renderer asset):
   - **Depth Texture** on, **Opaque Texture** on, Opaque Downsampling **None** (water refraction)
   - HDR on; Main Light shadows on, Soft Shadows on; shadow distance ~1200 m (the web casts tree shadows within ~1.1 km)
5. Global Volume: **Tonemapping None** (every FoilLab shader tone-maps itself, as three does per material). Bloom may stay.
   Renderer asset (PC renderer): **Add Renderer Feature → Full Screen Pass Renderer Feature**, name `Firewatch Grade`,
   Injection Point **After Rendering Post Processing**, Requirements **Color**, Pass Material = a new material on
   `FoilLab/FwGrade` (Pass 0). It passes the frame through untouched unless the Firewatch View is on.
   Also **Add Renderer Feature → Foil Lab Godrays Feature** (Shader = `Hidden/FoilLab/Godrays`). It needs the URP asset's
   Depth Texture (step 4) and main-light shadows, and Render Graph (Unity 6's default; not Compatibility Mode).
6. Graphics → Always Included Shaders: add `FoilLab/BoatLit`, `FoilLab/TerrainLights`, `Hidden/FoilLab/WakeSim`, `FoilLab/FwSky`, `FoilLab/FwClouds`, `Hidden/FoilLab/Godrays`, `FoilLab/LandmarkGlows` (found by
   name or assigned at runtime, so a build would strip them otherwise).

## 2. Scene

| Object | Component | Fields |
|---|---|---|
| `Sim` | Sim Runner | Settings = a new **Sim Settings** asset (Create → Foil Lab → Sim Settings) |
| `Boat` | Boat Debug View | Runner = `Sim` (materials may stay empty: BoatLit is used) |
| `Boat` (same object) | Boat Bake View | Bake = `Data/Baked/boat/boat-hobie.bytes`, Runner = `Sim` (phase 6a: boat.js's own Hobie hull, tramp and fittings; Boat Debug View then leaves its stand-in hull out) |
| `Boat` (same object) | Boat Sails View | Runner = `Sim` (phase 6b-1: boat.js's mast, mainsail and jib; Boat Debug View then leaves its stand-in rig and sails out) |
| `Boat` (same object) | Boat Rig View | Runner = `Sim` (phase 6b-2/3: standing rigging, sheets, tiller bar, fittings, telltales, windex, crew; needs Boat Sails View on the same object) |
| `Boat` (same object) | Boat Look Driver | Runner = `Sim`, Environment = the EnvironmentView (phase 6c: bounce, rim, nav lights, caustic clock; Sun optional) |
| `Boat` (same object) | Class Boat View | Runner = `Sim`, Bakes = the nine `Data/Baked/boat/class-*.bytes` (phase 7a: the class boats' own models; Hobie 14 stays with Boat Bake View) |
| `Boat` (same object) | Glb Boat View | Runner = `Sim`, Manifest = `Data/Baked/boat/glb-boats.json`, Class View = the Class Boat View (phase 7b; optional: needs glTFast and `StreamingAssets/boats`) |
| `Main Camera` | Camera Rig (add) | Runner = `Sim`, Cam = `Main Camera`, Preset Follow. Camera: Post Processing on, HDR on, Background **Solid Color** |
| `Directional Light` | — | Soft Shadows. Its rotation and intensity are driven by Environment View |
| `Environment` | Environment View | Runner = `Sim`, View Camera = `Main Camera`, Main Light = `Directional Light`, Day on, Quality High; shaders: Water, Sky, Atmosphere, WakeSim, FoamTrails, FineSpray, Terrain Shader = `FoilLab/TerrainGround`; Shore Field Png / Shore Sdf = `Data/Baked/shore-field.png.bytes` / `shore-sdf.bin.bytes`; Terrain Ground = `Data/Baked/terrain-ground.bytes`; Ortho Near / Mid = `Data/Baked/cda-near-albedo.jpg.bytes` / `cda-mid-albedo.jpg.bytes`; Refraction on, Planar Reflection on, No Reflect Layer 4 |
| `Terrain` (at the origin) | Terrain View | Bake = `Data/Baked/terrain/terrain-high.bytes`, Terrain Shader = `FoilLab/Terrain`, Lights Shader = `FoilLab/TerrainLights`, Dem Near / Mid / Far = `Data/Baked/cda-*.png.bytes`, Shore Field Png / Shore Sdf as above, Environment = `Environment`, Draw Ground off |
| `Landmarks` (at the origin) | Terrain View | Bake = `Data/Baked/landmarks/landmarks-high.bytes` (`-low` for a Lite build), Terrain Shader = `FoilLab/Terrain`, Glows Shader = `FoilLab/LandmarkGlows`, Environment = `Environment`, Draw Ground off, no DEMs |
| `Buoys` (at the origin) | Buoys View | Bake = `Data/Baked/landmarks/buoys-high.bytes`, Terrain Shader = `FoilLab/Terrain`, Runner = `Sim`, Environment = `Environment` |
| `Helm` | Manual Helm | Runner = `Sim`, Manual on, Assist Full |
| `Course` | Course View | Runner = `Sim`, Terrain = `Terrain`, Helm = `Helm`, Course Json = `Data/Baked/course.json`, Auto On Load on |
| `UI` | UI Document + Foil Lab Panel | Panel Settings = a new Panel Settings asset (Create → UI Toolkit → Panel Settings Asset); Runner, Helm, Course, Environment = `Environment`, Rig = `Main Camera` |
| `HUD` | Foil Lab Hud | Runner = `Sim`, Helm = `Helm`, Rig = `Main Camera`, Course = `Course` |
| `Firewatch` | Firewatch View | Sky Shader = `FoilLab/FwSky`, Cloud Shader = `FoilLab/FwClouds`, Volume = the Global Volume, On on. Then Environment View → Firewatch = `Firewatch`, Foil Lab Panel → Firewatch = `Firewatch` |
| `Menu` | UI Document + Foil Lab Menu | Same Panel Settings, **Sort Order 10** (above the panel); Runner = `Sim`, Panel = `UI`, Graphics = `Graphics`, Title On Start on. Add the scene to Build Settings (Sail reloads it) |
| `Telemetry` | UI Document + Foil Lab Telemetry | Same Panel Settings; Runner = `Sim` |
| `Graphics` | UI Document + Foil Lab Graphics Panel | Same Panel Settings; Environment = `Environment`, Volume = the Global Volume (needs a Bloom override for the Bloom rows) |

Keys: M Manual / Auto (the course loop; in Manual the shore keeper), G gybe now, W/A/S/D helm, Q/E tiller trim, R/V crew and Z/X rake (Sim assist), 1/2/3 assists, M manual / autopilot,
C camera, H hide the HUD.

## 3. Tests

Window → General → Test Runner → EditMode → Run All. Every test replays data recorded from the real web modules:

| Test | Holds |
|---|---|
| PhysicsGatesTests, GoldenParityTests | the 40 physics gates and the golden runs (Phase 2) |
| EnvironmentParityTests | micro-wave table, water grid, look tables, generated HLSL free of GLSL |
| WakeFieldParityTests, FoamSprayParityTests | wake stepper, foam trails and spray against traces of wake.js / wakefield.js |
| ShoreFieldParityTests | byte-exact shore field decode and env.js's far field |
| TerrainGroundBakeTests | the ground bake against what Chrome builds on the live site |
| TerrainParityTests | every array of the full terrain bake, and 700 heightAt / isWater / distanceToShore / beachAt samples |
| CourseParityTests | the course marks and bounds, and two open-loop replays of course.js (every step's commands) |

A failure names the field and the frame or sample; the README section for that phase says where the data came from.

## 4. Parity checklist (side by side with the live site)

Use the same course start, wind 15 kt, Hobie 14 J foils, Follow camera, then repeat at night (Environment View → Day off,
Terrain View follows).

**Physics and helm**
- [ ] Takeoff at about the same speed and time as the web (HUD speed / ride / flight against the web HUD)
- [ ] A/D on the tiller: the bow turns the same way and as fast; letting go eases back to the trim
- [ ] Full / Sport / Sim assists: W/S does power vs sheets; Sim's R/V and Z/X act; the crew steps out as she heels

- [ ] Auto: the loop east, the touch-down gybe short of the boardwalk, back west, the gybe off the NIC spit
- [ ] Manual toward the shore: the keeper heads her up or gybes away; straight at the beach, Auto takes over

**Camera**
- [ ] The intro: wide view, swoop down astern, waits for takeoff, stern orbit to the foil, bow pass, arc into Follow
- [ ] Follow sits off the windward quarter and swings round the stern through a gybe without a cut
- [ ] Foil preset looks back at the leeward foil from just above the water; Orbit drags and zooms, follows the boat

**Water and sky** (day, then night)
- [ ] Wave pattern, glitter and fog colour match; no seams in the water grid as the camera moves
- [ ] Wake V, ripple trains and churn foam behind the boat; foam trails off the sterns; spray at the foils
- [ ] Refraction: the lake bed shows through the shallows, bends with the waves, darkens with depth (not offset or flipped)
- [ ] Planar reflection: the shore trees and the boat mirrored, soft with distance; nothing from under the water mirrored
- [ ] Day sky, clouds and sun disc as the web's; night moon and stars

**Terrain**
- [ ] Shoreline swash and beach shallows line up with the drawn shore (shore field registration)
- [ ] Ground: sand, pebbles, berm grass, wet band at the waterline, cliffs on Tubbs Hill, the aerial photo blend
- [ ] Forest: trees in the same places (lidar), canopy colour and relief on the far ridges, haze toward the horizon
- [ ] Lake bed: golden shallows to olive silt, weed beds, kelp swaying, mossy boulders with moving caustics by day
- [ ] Night: shore lights twinkle far out; ground and trees dim to moonlight

**Menu and HUD**
- [ ] Title → Lake Sim → setup: boat, lake (only Coeur d'Alene live), graphics; Sail reloads into the sim with those picks
- [ ] In game: Menu / M opens the side panel; boat switches in place; Lite / Firewatch reloads; Back to title; Esc closes
- [ ] Telemetry reads as the web's at the same moment (speed, ride chip, lift bar and vent, rudder / wind, sparkline)
- [ ] Graphics sliders move the same things as the web's (glitter radius, reflection blur, foam); Calm / Chop builds the sea

**Firewatch** (day)
- [ ] Sky picker: each look's dome, sun disc and horizon band match the web; the water's body colour and far-horizon tint follow
- [ ] Water picker colours (Alpine, Lagoon, Tannin…) and Glassy / Mirror flatness; Classic brings back the green body
- [ ] Shore foam tinted toward the horizon colour by day only
- [ ] Clouds: cumulus band over the horizon, the wide-sky field, stratocumulus and cirrus, drifting east; violet flat
      undersides, warm rims toward a low sun; same layout as the web from the start position
- [ ] Ground and trees take the palette (sand / grass / cliff, dark-to-warm tree crowns with a sun rim) and the banded
      fog; rocks / kelp shadows lean blue / plum, never black; the boat unchanged
- [ ] Grade: lift / split-tone, vignette and grain as the web's desktop; on Lite (phone) only the vignette
- [ ] Landmarks: the resort tower, downtown, the marina (boats, masts, pilings, cats on the beach), the boardwalk, riprap
      and pines where the web has them; windows dark by day, lit warm by night with the bloom halo and glows; the beach
      props' contact shadows on the shore drape; Firewatch fog / matte on them like the terrain
- [ ] Buoys: three reds, a green and the ambers where the web has them (screenshot the same mark), bobbing and rocking
      with the swell, a warm rim by day, blinking beacons by night
- [ ] God rays: warm shafts through the shoreline trees toward a low sun, none in the first 14 m or below the horizon,
      tinted by the Sky look (stronger at sunset); a cloud crossing the sun breaks them; blue and faint by night; the
      God rays slider (Post-Processing) thins / thickens them; none on Lite

**Performance** (the web's 'high' tier as the bar)
- [ ] Frame time at the course start, Follow camera, day; then with Planar Reflection off and Refraction off for comparison

## 5. Known gaps (not ported yet)

- On the landmarks: the terrain's ground layers on the shore drape (patchGround), env.tintUnderwater, the night
  reflection columns of their lights (env.setNightLights; not ported for the terrain's lights either).
- boat.js's detailed Hobie model (and so the helm station for first person) and the glb boats; other lakes and the
  fantasy maps (Phase 6).
- The rock contact-shadow decals under the boulders; env.js's underwater tint on submerged objects seen without refraction.

**Other lakes (7c):** on Terrain View and Environment View fill `Lakes` (id, bake = `terrain/terrain-high-<id>.bytes`, demNear/Mid/Far = `areas/<id>-near|mid|far.png.bytes`, ground = `terrain-ground-<id>.bytes`; Environment View needs only id + ground) for tahoe, sfbay, garda, hoodriver. The menu lists a lake once Terrain View has it. Those lakes have no shore field, ortho, landmarks or course.

**Fantasy maps (7d-2a):** add `Fantasy Map View` (Runner, View Camera, `Maps` = id + `Data/Baked/fantasy/fantasy-<id>.bytes` + `.json` for the ten maps; the two shaders are found by name). It starts when `FoilLabLaunch.Map` (or `Map Id`) names a map, and switches the lake's Environment View and Terrain View off. Water, wind particles and the trail are in (`FantasyWater`, `FantasyParticles`, `FantasyTrail` found by name); the planar mirror, each map's animation and its `windField` (the particles and the sim use a straight wind) are not. Regenerate its HLSL with `unity/tools/build_fantasy_shaders.sh`.

**Lists (7d-2e):** instead of dragging each file in, open the scene and run `FoilLab > Fill Lake and Map Lists`: it fills `Lakes` on Terrain View and Environment View and `Maps` on Fantasy Map View from `Data/Baked`. Save the scene.
