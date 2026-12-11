# AC40 v9 (build_ac40.py v11): reference sheet + front-on photo

Inputs: Grant's AC40 3D reference sheet (side, top, front, rear, 3/4; LOA 11.80, beam 3.38, draft 3.50, P 17.92, I 16.22, J 4.77, E 4.87) and a front-on ETNZ photo (shape only).

## Round 0 (main as of 179ec28) vs references
1. Foil arms (high): straight legs splaying 15° out of the hull bottom; sheet/photo show a near-level shoulder out of the topsides, a ~1 m knee, near-vertical leg.
2. Underbody (high): flat shelf under the chine over a deep narrow bustle (wineglass); sheet front view and photo show a straight, slightly rounded V.
3. Livery (high): topside band mapped onto the deck edge (weld in finalize_mesh renumbered vertices, index-based UV lookup); AC40 lettering showed mirrored on deck, topsides white.
4. Stern planform (medium): ~1.0 m transom, elliptic aft run; sheet top/rear views show near-parallel sides to a wide transom.
5. Forestay (medium): hounds at 0.84 P (15.05 m), tack on the stem head (J ~5.4 m); sheet I 16.22, J 4.77.
6. Arm root (low): 0.27 m white blister; sheet shows a slim dark lozenge.

## Round 1
V underbody (bustle 0.08 x 0.13, control points on the keel-chine chord +5 cm bulge), HB aft to 1.40 at the transom, arm shoulder/knee/leg, pivot pinned at (−0.05, ±0.716, 0.445), forestay I/J, dark root lozenge. Left: livery UV bug.

## Round 2
UV lookup by position (KD tree) instead of vertex index: black topsides and AC40 lettering now on the topsides as on the sheet.

## Round 3
Wing root set to 2.518 m off centreline (the sim's ac40 foil.main polyline). Transom round-over RF 0.10 → 0.04: removed the lip folds at the wider transom corners (also present on main).

## Round 4–5
Shoulder droop 84° → 78° to match the sheet front view and the photo's raised arm. Lint: 0 non-manifold, all volumes positive, 51,608 tris, pivots unchanged. GLB 1.70 MB (no Draco in this bpy build, same as the previous export).

## Open
- compare_front.png (sheet + photo beside the model) is kept outside the repo.
- Sheet shows white arms with dark tips; kept the existing white upper / carbon lower arm.
- Sheet side view puts the arm a little forward of the mast; arm station kept at x −0.05 (sim cant axis).
- Physics constants untouched; the jib in classBoats.js moved to the new tack (5.17) and head height (16.9).
