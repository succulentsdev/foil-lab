# AC75 (Luna Rossa) hull audit — Dec 8 2026

**What was checked.** The current `assets/models/boats/ac75/model.glb` (main @ e183f2e) was rendered in headless three.js and measured station by station. It was compared against the AC75 class rule as reported by Sail-World (hull length 20.6–20.7 m, beam 5.0 m, at most 1.6 m and 1.0 m off centreline at 17 m and 19 m from the transom, draft at most 5.0 m at full cant) and against Wikipedia's AC75 infobox (mast 26.5 m).

**What the fixes were tested against.** I couldn't run Blender. Instead I ran `parametric_hull.lines_hull()` with bpy stubbed out. Its output matches the shipped glb before the change.

**Limits of this audit.** There are no AC75 reference photos in `refs/` yet, so the overall hull shape (profile, sections) was **not** checked against photos. Only rule limits and geometry errors were checked.

## Measured dimensions

| | Model | Target | Status |
|---|---:|---:|---|
| Hull length | 20.70 m | 20.6–20.7 m | ok |
| Beam | 4.99 m | 5.0 m | ok |
| Half-breadth at 17 m from the transom | 1.54 m | ≤ 1.60 m | ok |
| Half-breadth at 19 m from the transom | 0.92 m | ≤ 1.00 m | ok |
| Draft | 3.47 m | spec 4.05 m | **−14 %, open** |
| `mastHeight` | 28.5 → 26.5 m | 26.5 m | fixed |

## Defects found and fixed (`scripts/boat-pipeline/specs/ac75.json`)
1. **High: the three aft crew pits broke through the hull bottom.** At each pit's outboard wall the floor sat below the hull skin of the thin outer edge: −0.17 m and −0.21 m for the two aft pits, and +0.01 m for the third. That showed as dark slivers under the deck edge. The outboard walls now sit at 1.55 m off centre, and the two aft floors are raised to 1.31 m and 1.46 m, so at least 6 cm of hull stays under every pit. Checked numerically on every pit.
2. **High: `Pivot_Rudder` was 0.6 m aft of the rudder stock** (x = −10.60 m against the stock at −10.0 m), so the rudder swung around a point behind the boat. It is now at x = −0.48309 × LOA, which is −10.0 m.
3. **Medium: the foil-arm pocket read as a boxed step** with a vertical aft wall. Its `edge` goes from 0.14 to 0.35 to fair it in. It is softer but still faceted. A finer station count near the pocket would help further.
4. **Low: the bowsprit lay 1.75 m along the foredeck.** `prod.x0` goes from 8.6 to 9.9 so the sprit leaves through the stem.
5. **Spec:** `mastHeight` goes from 28.5 to 26.5, because the other boats use mast length here.

## Open
- **Draft.** The geometry gives 3.47 m but the spec says 4.05 m, about 0.6 m short. Either lengthen the arm or wing drop, or correct the spec. This needs a decision and a photo.
- **Photos.** Add side, bow and stern photos of Luna Rossa's 2024 AC75 to `qa_pipeline/references/ac75/` for a real profile and section check.

## To run
```
python scripts/boat-pipeline/add_boat.py "AC75" --auto --no-ai     # preset spec, parametric hull
python qa_pipeline/boat_qa.py --mode compare --boat ac75 --tolerance 2
```
