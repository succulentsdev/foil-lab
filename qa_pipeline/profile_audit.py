"""Quantitative side-profile audit for boat_qa.py --mode compare.

Reads references/<boat>/ref_meta.json, normalises the reference hull and the 3D 01_side_hull render to the same
1600 px length (stern x=0, bow x=1600), then writes
  <boat>_overlay_diff.png     3D silhouette over the reference photo (red = 3D overflow, cyan = missing) + edge trace
  <boat>_profile_errors.json  err_top / err_bot / err_depth at 11 stations (x/LOA = 0.0 ... 1.0) + IoU
and prints an ASCII table with FAIL lines naming the stations to adjust.

ref_meta.json (one per references/<boat>/ folder):
  {
    "image": "etnz_pair_side.png",          # full-length side view, hull only is what counts (masts, sails ignored)
    "box":   [x_stern, x_bow, y_top, y_bottom],   # pixel box of the hull in that image
    "bow":   "right",                       # which side the bow is on in the photo (default right; renders are bow-right)
    "mask":  "etnz_hull_mask.png",          # optional: cut-out of the hull, same size as image (alpha, else white = hull)
    "outline": {"top": [[x,y],...], "bottom": [[x,y],...]}   # optional: traced sheer/keel polylines in image pixels
  }
Reference silhouette priority: mask > outline > automatic (border-colour keying; unreliable on busy photos, so it
prints a warning and you should check the overlay). Vertical datum: both hulls are centred on their box middle.

Percent errors are relative to the reference hull depth at that station (floored at 15 % of its maximum so the
pointed ends do not blow up): err_top > 0 = deck too high, err_bot > 0 = keel too deep, err_depth > 0 = hull too deep.
"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W = 1600
STATIONS = [i / 10 for i in range(11)]
IOU_MIN = 0.88
STATION_TOL = 6.0
BACKDROP = (184, 188, 192)


def _open_ndimage():
    from scipy import ndimage          # only needed for hole filling / opening; falls back if absent
    return ndimage


def load_meta(ref_dir):
    f = Path(ref_dir) / "ref_meta.json"
    if not f.is_file():
        return None
    m = json.loads(f.read_text(encoding="utf-8"))
    for k in ("image", "box"):
        if k not in m:
            raise SystemExit(f"profile_audit: {f}: missing '{k}'")
    if len(m["box"]) != 4:
        raise SystemExit(f"profile_audit: {f}: box must be [x_stern, x_bow, y_top, y_bottom]")
    m["_dir"] = Path(ref_dir)
    return m


def _poly_mask(size, top, bottom):
    im = Image.new("L", size, 0)
    ImageDraw.Draw(im).polygon([tuple(p) for p in top] + [tuple(p) for p in reversed(bottom)], fill=255)
    return np.array(im) > 127


def _auto_mask(rgb):
    """Key the hull out by colour distance from the median border colour; keep the biggest blob."""
    a = rgb.astype(float)
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    bg = np.median(border, axis=0)
    m = np.linalg.norm(a - bg, axis=2) > 38
    try:
        nd = _open_ndimage()
        m = nd.binary_closing(m, iterations=3)
        m = nd.binary_fill_holes(m)
        lab, n = nd.label(m)
        if n > 1:
            sizes = nd.sum(m, lab, range(1, n + 1))
            m = lab == (1 + int(np.argmax(sizes)))
    except ImportError:
        pass
    return m


def reference(meta):
    """-> (RGB crop of the reference hull box, bool mask of the hull in that crop, method)."""
    img = Image.open(meta["_dir"] / meta["image"]).convert("RGB")
    x0, x1, y0, y1 = [int(round(v)) for v in meta["box"]]
    method = "auto"
    if meta.get("mask"):
        mk = Image.open(meta["_dir"] / meta["mask"])
        if mk.mode in ("RGBA", "LA") and np.array(mk.getchannel("A")).min() < 250:
            mm = np.array(mk.getchannel("A")) > 127
        else:
            mm = np.array(mk.convert("L")) > 127
        method = "mask"
    elif meta.get("outline"):
        mm = _poly_mask(img.size, meta["outline"]["top"], meta["outline"]["bottom"])
        method = "outline"
    else:
        mm = _auto_mask(np.array(img.crop((x0, y0, x1, y1))))
        mm = np.pad(mm, ((y0, img.height - y1), (x0, img.width - x1)))
    crop = img.crop((x0, y0, x1, y1))
    mm = mm[y0:y1, x0:x1]
    if meta.get("bow", "right") == "left":
        crop = crop.transpose(Image.FLIP_LEFT_RIGHT)
        mm = mm[:, ::-1]
    return crop, mm, method


def render_mask(png):
    """Hull silhouette of 01_side_hull.png: alpha channel (raw render) else distance from the #B8BCC0 backdrop."""
    im = Image.open(png)
    if im.mode == "RGBA" and np.array(im.getchannel("A")).min() < 250:
        m = np.array(im.getchannel("A")) > 16
    else:
        a = np.array(im.convert("RGB")).astype(int)
        m = np.abs(a - np.array(BACKDROP)).sum(axis=2) > 24
    # foil arms / rudder blades are thin: a horizontal opening removes anything narrower than ~1.2 % of the hull length
    try:
        nd = _open_ndimage()
        k = max(3, int(m.any(0).sum() * 0.012))
        m = nd.binary_opening(m, structure=np.ones((1, k), bool))
    except ImportError:
        pass
    return m


def _tight(mask):
    ys, xs = np.where(mask)
    if not len(xs):
        raise SystemExit("profile_audit: empty silhouette")
    return xs.min(), xs.max() + 1, ys.min(), ys.max() + 1


def _normalise(mask, rgb=None):
    """Crop to the mask's own x-extent, scale to W px long (uniform scale), keep the vertical extent of the box."""
    h, w = mask.shape
    s = W / w
    hh = max(2, int(round(h * s)))
    m = np.array(Image.fromarray((mask * 255).astype(np.uint8)).resize((W, hh), Image.BILINEAR)) > 127
    im = rgb.resize((W, hh), Image.LANCZOS) if rgb is not None else None
    return m, im


def _centre(arr, H, fill=False):
    out = np.zeros((H,) + arr.shape[1:], arr.dtype) if arr.dtype != bool else np.zeros((H, arr.shape[1]), bool)
    o = (H - arr.shape[0]) // 2
    out[o:o + arr.shape[0]] = arr
    return out


def _column(mask, x, H, win=4):
    """(top, bottom) height in LOA units above the vertical centre (+up) at normalised x; None where empty."""
    c = int(round(x * (W - 1)))
    sub = mask[:, max(0, c - win):c + win + 1]
    rows = np.where(sub.any(1))[0]
    if not len(rows):
        return None
    return ((H / 2 - rows.min()) / W, (H / 2 - (rows.max() + 1)) / W)


def audit(boat, meta, render_png, out_dir, iou_min=IOU_MIN, tol=STATION_TOL):
    out_dir = Path(out_dir)
    rcrop, rmask, method = reference(meta)
    # reference: the user's box already limits the hull; renders are tight-cropped on the silhouette
    rmask_n, rimg_n = _normalise(rmask, rcrop)
    sil = render_mask(render_png)
    x0, x1, y0, y1 = _tight(sil)
    smask_n, _ = _normalise(sil[y0:y1, x0:x1])
    H = max(rmask_n.shape[0], smask_n.shape[0]) + 4
    R, S = _centre(rmask_n, H), _centre(smask_n, H)
    photo = Image.new("RGB", (W, H), BACKDROP)
    photo.paste(rimg_n, (0, (H - rimg_n.height) // 2))

    iou = float((R & S).sum() / max((R | S).sum(), 1))
    rows, fails = [], []
    dmax = 0.0
    cols = {x: (_column(R, x, H), _column(S, x, H)) for x in STATIONS}
    for r, _ in cols.values():
        if r:
            dmax = max(dmax, r[0] - r[1])
    for x in STATIONS:
        r, s = cols[x]
        r = r or (0.0, 0.0)
        s = s or (0.0, 0.0)
        den = max(r[0] - r[1], 0.15 * dmax)
        e_top = (s[0] - r[0]) / den * 100
        e_bot = (r[1] - s[1]) / den * 100          # + = 3D keel deeper than the reference
        e_dep = ((s[0] - s[1]) - (r[0] - r[1])) / den * 100
        rows.append({"x": x, "ref_top": round(r[0], 4), "ref_bot": round(r[1], 4), "hull_top": round(s[0], 4),
                     "hull_bot": round(s[1], 4), "err_top": round(e_top, 1), "err_bot": round(e_bot, 1),
                     "err_depth": round(e_dep, 1)})
        if abs(e_top) > tol:
            fails.append(f"x={x:.2f}: deck {e_top:+.0f}% too {'high' if e_top > 0 else 'low'}")
        if abs(e_bot) > tol:
            fails.append(f"x={x:.2f}: keel {e_bot:+.0f}% too {'deep' if e_bot > 0 else 'shallow'}")
    reasons = ([f"IoU {iou:.3f} < {iou_min}"] if iou < iou_min else []) + fails
    result = {"boat": boat, "reference": meta["image"], "reference_mask": method, "iou": round(iou, 4),
              "iou_min": iou_min, "station_tol_pct": tol, "status": "FAIL" if reasons else "PASS",
              "fail_reasons": reasons, "stations": rows,
              "units": "heights in LOA fractions about each hull's box centre; err_* in % of reference depth"}
    (out_dir / f"{boat}_profile_errors.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    _overlay(boat, photo, R, S, H, out_dir / f"{boat}_overlay_diff.png", iou, result["status"])
    return result


def _overlay(boat, photo, R, S, H, path, iou, status):
    base = np.array(photo).astype(float)
    layer = np.zeros_like(base)
    over, miss = S & ~R, R & ~S
    layer[over] = (255, 40, 40)       # 3D hull outside the reference
    layer[miss] = (0, 220, 255)       # reference hull the 3D model does not cover
    both = S & R
    a = np.zeros(R.shape)
    a[over | miss] = 0.5
    a[both] = 0.12
    layer[both] = (255, 255, 255)
    out = base * (1 - a[..., None]) + layer * a[..., None]
    edge = Image.fromarray((S * 255).astype(np.uint8)).filter(ImageFilter.FIND_EDGES).filter(ImageFilter.MaxFilter(3))
    e = np.array(edge) > 60
    out[e] = (255, 235, 0)           # bright trace of the 3D hull outline
    im = Image.fromarray(out.clip(0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    for x in STATIONS:
        px = int(x * (W - 1))
        d.line([(px, 0), (px, H)], fill=(255, 255, 255), width=1)
        d.text((min(px + 3, W - 28), 3), f"{x:.1f}", fill=(255, 255, 255))
    d.rectangle([0, H - 18, 560, H], fill=(20, 20, 24))
    d.text((6, H - 15), f"{boat}  IoU {iou:.3f}  {status}   red = 3D too big, cyan = missing, yellow = 3D edge",
           fill=(255, 255, 255))
    im.save(path, optimize=True)


def table(res):
    L = [f"profile audit {res['boat']}: IoU {res['iou']:.3f} (min {res['iou_min']})   reference mask: {res['reference_mask']}",
         "  x/LOA   ref_top  ref_bot   3d_top   3d_bot | err_top% err_bot% err_depth%",
         "  -----  -------- --------  -------- -------- + -------- -------- ----------"]
    for r in res["stations"]:
        flag = "  <" if abs(r["err_top"]) > res["station_tol_pct"] or abs(r["err_bot"]) > res["station_tol_pct"] else ""
        L.append(f"  {r['x']:.2f}   {r['ref_top']:+8.3f} {r['ref_bot']:+8.3f}  {r['hull_top']:+8.3f} {r['hull_bot']:+8.3f} |"
                 f" {r['err_top']:+8.1f} {r['err_bot']:+8.1f} {r['err_depth']:+10.1f}{flag}")
    L.append(("FAIL at " + "; ".join(res["fail_reasons"])) if res["status"] == "FAIL" else
             f"PASS  (IoU >= {res['iou_min']}, every station within +/-{res['station_tol_pct']:g} %)")
    return "\n".join(L)


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="profile audit of one render against references/<boat>/ref_meta.json")
    ap.add_argument("--ref-dir", required=True)
    ap.add_argument("--render", required=True, help="01_side_hull.png (RGBA raw render, or the finished PNG)")
    ap.add_argument("--boat", required=True)
    ap.add_argument("--out", default=".")
    ap.add_argument("--iou-min", type=float, default=IOU_MIN)
    ap.add_argument("--station-tol", type=float, default=STATION_TOL)
    a = ap.parse_args()
    meta = load_meta(a.ref_dir)
    if meta is None:
        raise SystemExit(f"no ref_meta.json in {a.ref_dir}")
    res = audit(a.boat, meta, a.render, a.out, a.iou_min, a.station_tol)
    print(table(res))
    raise SystemExit(2 if res["status"] == "FAIL" else 0)
