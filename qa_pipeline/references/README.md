# Reference photos

Drop real-world photos of each boat into its folder (`references/<boat>/`, the same name as
`assets/models/boats/<boat>/`). JPG, PNG, WebP, TIFF and BMP work; up to 12 per boat go on the comparison board, in
file-name order (prefix them `01_`, `02_`… to choose the order). Side, bow, stern and 3/4 shots line up best with the
renders. A boat with no photos still gets its renders and audit files, with a note on the board.

## ref_meta.json — quantitative side-profile audit (`--mode compare`)

Put one `ref_meta.json` in `references/<boat>/` to turn the side comparison into numbers. Pick the best **full-length
side view** (hull only counts; masts, sails and crew are ignored) and give the hull's pixel box:

```json
{
  "image": "01_side.png",
  "box": [120, 1480, 310, 520],
  "bow": "right",
  "mask": "01_side_mask.png"
}
```

- `box` = `[x_stern, x_bow, y_top, y_bottom]` in pixels of `image`.
- `bow` = `"right"` (default) or `"left"`; renders are always bow-right.
- Hull silhouette, in priority order: `mask` (a cut-out the size of `image`: alpha, else white = hull; name it
  `*_mask.png` so it is not drawn on the board), `outline` (`{"top": [[x,y],...], "bottom": [[x,y],...]}` traced
  along the sheer and keel in image pixels), else automatic border-colour keying (only trustworthy on clean photos).
- Reference hull and the 3D `01_side_hull.png` (alpha, foils/rudder blades stripped) are both scaled to 1600 px,
  stern x=0 to bow x=1600, and centred on their box middle.

Outputs next to the board: `<boat>_overlay_diff.png` (red = 3D too big, cyan = missing, yellow = 3D edge) and
`<boat>_profile_errors.json` (11 stations x/LOA = 0.0 … 1.0: `err_top`, `err_bot`, `err_depth` as % of the reference
depth, plus IoU). FAIL if IoU < 0.88 or any `err_top` / `err_bot` is beyond ±6 % (`--iou-min`, `--station-tol`);
the run then exits non-zero and names the stations, e.g. `FAIL at x=0.50: deck +19% too high; x=0.80: keel -12% too shallow`.
Fix by editing that station in the boat's `Z_SHEER_ST` / `Z_KEEL_ST` / `Z_DECK_ST` arrays (see `build_ac40.py`).
