# Look 14: NIC Beach recalibration (aerial photos)

Scope: water colour, NIC shoreline terrain and props, tree assets. Physics untouched. Backup: `_backup-pre-look14/`.

## Water (look.js, env.js)
- `LOOK.depthWater.anchors`: 0.3 m #5b7c68 · 1 m #297a70 · 5 m #1f696b · 6.5 m #144e66 · 12 m #0f3d56 (was #179994 … #041f38).
- `DAY_WATER` far palette: shallow #297a70, teal #1f696b, tealDeep #195c6a, navy #144e66, abyss #0f3d56; beach edge olive #5b7c68, amber #657a62.
- `LOOK.reflDark` 0.72 → 0.9; new `LOOK.reflDesat` 0.4 pulls near/mid reflections toward neutral teal (day only), removing the purple Fresnel crush.

## Shoreline (look.js `nicBeach`, terrain.js, landmarks.js)
- Sand #c9ba9f: terrain `PAL.sand`, ground-shader sand pair #cfc0a5/#c1b296, landmark drape dry/dry2/wet.
- Sand strip ×1.35 (`nicBeach.widen`) on the NIC and City Park beaches, in both `sandWidth` (terrain) and `sandW` (landmarks); shader beach mask reach 26–38 → 34–48 m.
- Dock root: bright mown lawn pad (#6fb03f, stripes along the dock) on the sand, `padW` 24 m west of the dock, with a low grey riprap edge (seaward and west ends). Registered as a footprint so trees and the sand drape keep off it.
- Beached cats in one neat row starting 9 m east of the dock (7.5 m apart), kayaks right after (2.4 m apart), square to the shore.
- Rental shack moved from west of the dock to the back of the sand behind the cat row; pavilion on its east side.

## Trees (terrain.js, landmarks.js, look.js)
- Ponderosa geometry: crown base 0.11 → 0.34 (high bare trunk), base radius 0.215 → 0.165; greens #173020/#36643a/#86ab5c.
- Douglas fir: crown base 0.07 → 0.2, radius 0.165 → 0.14; greens #12291f/#2b573e/#6e9c68.
- `conferTint`: warm cedar-olive and muted sage replaced by sunlit sage and bright pine; `LOOK.forest.hues` fresher.
- Forest: height ×1.12 (`forest.tall`, real-size 42 m cap kept), width ×0.72 (`forest.slim`), ponderosa share 55 → 57 %.
- Beach pines: height ×1.2, width ×0.62; only 20 % kept behind the beach and dock (was 50 %), the west spit stays dense. Lawn firs: 60 % of the count, ×1.15 tall, ×0.7 wide.

Unverified on a GPU: all of the visuals.

## 14b
- Rental shack repainted to match the photo: barn-red walls #b3322a, dark roof #4a4644, red/white awning (was yellow, teal roof, blue/white awning).
