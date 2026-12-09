# AC40 hull audit — Dec 8 2026

**What was checked.** The current `assets/models/boats/ac40/model.glb` (main @ e183f2e) was rendered in headless three.js. Its geometry was then measured station by station and compared with the photos in `refs/ac40/`: the ETNZ pair side photo, the American Magic side photo and the McConaghy hero.

**What the fixes were tested against.** I couldn't run Blender. Instead I ran `build_hull()` with bpy stubbed out and rendered the captured hull mesh. That mesh matches the shipped glb to the millimetre before the change.

## Measured dimensions (unchanged by the fix)

| | Model | Target | Status |
|---|---:|---:|---|
| LOA | 11.794 m | 11.80 m | ok |
| Beam | 3.378 m | 3.38 m | ok |
| Draft (foils down) | 3.494 m | 3.50 m | ok |
| Mast | 17.92 m | 17.92 m | ok |

## Defects found
1. **High: the forward hull is far too shallow and too sharp.**
   - **Profile.** In both side photos the keel runs almost level to a deep, blunt, round-nosed stem. The forefoot sits about 0.1 m above the deepest keel, and the stem is about 0.83 × the midships depth. The model's keel instead sweeps up 0.64 m into a knife forefoot, so the stem is only 0.49 × the midships depth.
   - **Plan.** The model's bow closes to a sharp point, where the photos and the hero show a full, round nose.
   - This undoes the Dec 8 "lean forward hull" change.
2. **Medium: the loft stopped 6 mm short of the stem.** The 12 mm de-duplication in `stations()` dropped the last stations. With the knife bow this was hidden. With any fuller nose it leaves a flat cap the full depth of the stem.
3. **Low, not fixed: over budget.** The hull alone is about 60k triangles, and the glb is 3.4 MB with roughly 105k triangles. The budget is ≤ 60k triangles and ≤ 1.5 MB.
4. **Open: transom width.** The model has a wide flat transom. No photo here shows the planform from above, so it is unverified. The hero hints at a narrower stern.

## Fix (`scripts/boat-pipeline/build_ac40.py`)
- **Switch.** `FORWARD_HULL = "reference"` is the new default. `"lean"` rebuilds Grant's Dec 8 bow exactly.
- **New lines tables (reference mode).**
  - `KEEL_R` holds the keel almost level to the stem.
  - `HB_R` ends in an elliptical nose, 0.30 m long by 0.42 m half-width.
  - The flank undercut and bustle go back to the base tables, matching the strong concave flank in the American Magic photo.
- **Rounded stem profile.** The forefoot rounds over `R_FORE = 0.30` m and the foredeck rolls down over `R_TOP = 0.22` m. Both are done by a smooth linear remap of each section, not by clamping.
- **Station spacing.** Stations are 3 mm apart over the last 0.3 m, and the loft closes at `X_BOW`.
- **Unchanged.** Everything aft of x = 0.9 m is untouched (the forward blend starts there), and so are the pivots, foils, rudder and rig.

**Result.**
- Stem depth is 1.18 m, 0.80 of midships (target from the photos: ~0.83).
- The forefoot sits 0.16 m above the deepest keel (photos: ~0.10).
- See `side_vs_photos.png`, `bow_quarter_before_after.png` and `planform_before_after.png`.

## To run
```
bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_ac40.py
blender -b build/ac40_sheet.blend -P tools/render_sheet.py -- renders/ac40/v9/
```
After the rebuild, refresh `bytes` and `tris` in the manifest. The pivots don't move.
