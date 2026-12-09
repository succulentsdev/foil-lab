#!/usr/bin/env python3
"""boat_qa.py — batch visual QA of the fleet's .glb boats with headless Blender + Pillow.

  python qa_pipeline/boat_qa.py --mode compare --all            # Pipeline A: reference comparison boards + audit
  python qa_pipeline/boat_qa.py --mode share --all              # Pipeline B: one contact sheet per boat
  python qa_pipeline/boat_qa.py --mode share --boat ac40        # re-shoot one boat after a fix

Boats are discovered in --models-dir (default: <repo>/assets/models/boats): <dir>/<boat>/model.glb (the
scripts/boat-pipeline layout) and loose <dir>/*.glb. Target specs come from <dir>/manifest.json (each boat's "spec":
loa, beam, draft, mastHeight), overridden per boat by qa_pipeline/boat_specs.json, which also takes framing fixes:

  { "ac40": { "deck_z": 1.4, "bow": "+x", "loa": 11.8, "beam": 3.38, "draft": 3.5, "mast_height": 17.92 } }

Blender: --blender, else BLENDER_PATH (environment or <repo>/.env), else `blender` on PATH, else the usual install
folders. Each boat renders in its own Blender process (--jobs N runs N at once); blender_renderer.py does the 3D side,
this script the 2D side (backdrop, contact sheets, comparison boards, audit files) with Pillow.

Outputs
  output/share/<boat>/<boat>_sheet.png     2400x1600: header (dims, triangles) + 2x3 grid of angles 01-06
  output/share/<boat>/angles/01..07.png    the clean renders on #B8BCC0
  output/share/_all_sheets/<boat>_sheet.png
  output/compare/<boat>/<boat>_compare.png renders left, references/<boat>/ photos right
  output/compare/<boat>/angles/01..07.png
  output/compare/<boat>/<boat>_audit_template.md
  output/compare/audit_manifest.json       every boat audited so far (merged run to run)
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import difflib
import json
import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import profile_audit

try:
    from PIL import Image, ImageDraw, ImageFont, ImageOps
except ImportError:  # pragma: no cover
    sys.exit("boat_qa: Pillow is required:  python -m pip install Pillow")

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DEFAULT_MODELS = ROOT / "assets" / "models" / "boats"
RENDERER = HERE / "blender_renderer.py"
BACKDROP = (0xB8, 0xBC, 0xC0)
INK, BAR, BAR2 = (24, 27, 31), (30, 34, 38), (52, 57, 63)
WHITE, MUTED = (245, 247, 249), (176, 184, 192)
ANGLES = [
    ("01_side_hull", "01  Side profile (ortho)"),
    ("02_bow_ortho", "02  Bow (ortho)"),
    ("03_stern_ortho", "03  Stern (ortho)"),
    ("04_hero_bow_34", "04  3/4 bow quarter"),
    ("05_hero_stern_34", "05  3/4 stern / deck"),
    ("06_top_planform", "06  Top planform (ortho)"),
    ("07_full_rig_iso", "07  Full rig 3/4"),
]
REF_EXT = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp"}
BLENDER_GUESSES = [
    r"D:\Blender\blender.exe", r"C:\Program Files\Blender Foundation\Blender\blender.exe",
    "/Applications/Blender.app/Contents/MacOS/Blender", "/usr/bin/blender", "/snap/bin/blender",
]
CHECKLIST = {
    "Bow & Rocker": [
        ("Stem profile and rake", ["01", "04"]),
        ("Rocker line, keel line and freeboard / sheer", ["01"]),
        ("Bow entry, flare and deck shape forward", ["02", "06"]),
    ],
    "Cross-Section / Chines": [
        ("Chine position and sharpness", ["02", "03"]),
        ("Tumblehome / flare, hull bottom (V, flat, scow)", ["02", "03"]),
        ("Bustle / skeg, transom shape", ["01", "03"]),
        ("Beam taper and planform (amas, wings, racks)", ["06"]),
    ],
    "Foils & Rudders": [
        ("Foil arm / board shape, anhedral, thickness and chord", ["02", "01"]),
        ("Rudder position, depth, elevator and rake", ["01", "03"]),
        ("Centreboard / daggerboard / keel position", ["01", "02"]),
    ],
    "Deck / Cockpit Hardware": [
        ("Cockpit layout and depth", ["03", "05"]),
        ("Winches, grinders, pedestals, tracks", ["05"]),
        ("Coachroof, deck camber, crossbeams and trampolines", ["05", "06"]),
    ],
    "Rig & Livery": [
        ("Mast / wing height and position", ["07", "01"]),
        ("Sail / wing proportions, boom, jib, bowsprit", ["07"]),
        ("Livery placement, colours and logos", ["04", "07"]),
    ],
}


# ---------------------------------------------------------------------------------------------------------------
def load_env():
    f = ROOT / ".env"
    if not f.is_file():
        return
    for line in f.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def find_blender(explicit):
    for c in [explicit, os.environ.get("BLENDER_PATH"), shutil.which("blender"), *BLENDER_GUESSES]:
        if c and Path(c).is_file():
            return c
    return None


def discover(models_dir):
    boats = {}
    if not models_dir.is_dir():
        return boats
    for sub in sorted(models_dir.iterdir()):
        if sub.is_dir() and (sub / "model.glb").is_file():
            boats[sub.name.lower()] = sub / "model.glb"
    for g in sorted(models_dir.glob("*.glb")):
        boats.setdefault(g.stem.lower(), g)
    return boats


def load_targets(models_dir):
    """manifest.json spec (scripts/boat-pipeline) + qa_pipeline/boat_specs.json overrides."""
    t = {}
    man = models_dir / "manifest.json"
    if man.is_file():
        try:
            for slug, b in json.loads(man.read_text(encoding="utf-8")).get("boats", {}).items():
                s = b.get("spec", {}) or {}
                e = {"name": b.get("name") or s.get("name") or slug, "type": s.get("type"),
                     "loa": s.get("loa"), "beam": s.get("beam"), "draft": s.get("draft"), "mast_height": s.get("mastHeight"),
                     "manifest_tris": b.get("tris"), "source": "assets/models/boats/manifest.json"}
                if s.get("hullDepth") is not None and s.get("waterlineOffsetY") is not None:
                    e["deck_hint"] = float(s["hullDepth"]) - float(s["waterlineOffsetY"])
                t[slug.lower()] = e
        except (ValueError, OSError) as ex:
            print(f"boat_qa: warning: could not read {man}: {ex}")
    over = HERE / "boat_specs.json"
    if over.is_file():
        try:
            for slug, o in json.loads(over.read_text(encoding="utf-8")).items():
                if slug.startswith("_"):
                    continue
                e = t.setdefault(slug.lower(), {"name": slug})
                e.update(o)
                e["source"] = (e.get("source", "") + " + qa_pipeline/boat_specs.json").strip(" +")
        except (ValueError, OSError) as ex:
            print(f"boat_qa: warning: could not read {over}: {ex}")
    return t


# ---------------------------------------------------------------------------------------------------------------
_FONT_CACHE = {}
FONT_FILES = {
    False: ["DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf",
            "/System/Library/Fonts/Helvetica.ttc"],
    True: ["DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", r"C:\Windows\Fonts\segoeuib.ttf",
           r"C:\Windows\Fonts\arialbd.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/Library/Fonts/Arial Bold.ttf",
           "/System/Library/Fonts/Helvetica.ttc"],
}


def font(size, bold=False):
    key = (size, bold)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    f = None
    for p in FONT_FILES[bold]:
        try:
            f = ImageFont.truetype(p, size)
            break
        except OSError:
            continue
    if f is None:
        try:
            f = ImageFont.load_default(size=size)   # Pillow >= 10.1
        except TypeError:
            f = ImageFont.load_default()
    _FONT_CACHE[key] = f
    return f


def text_w(d, s, f):
    return d.textbbox((0, 0), s, font=f)[2]


def fit(img, w, h):
    """Scale img to fit inside w x h (aspect kept, never upscaled past 2x)."""
    s = min(w / img.width, h / img.height, 2.0)
    return img.resize((max(1, int(img.width * s)), max(1, int(img.height * s))), Image.LANCZOS)


def fmt_m(v):
    return "—" if v is None else f"{v:.2f} m"


def header_text(name, metrics):
    d = metrics.get("dims", {})
    tris = d.get("triangles")
    return (f"{name}", "   ·   ".join([
        f"LOA {fmt_m(d.get('loa'))}", f"Beam {fmt_m(d.get('beam'))}", f"Draft {fmt_m(d.get('draft'))}",
        f"Mast {fmt_m(d.get('mast_height'))}", f"{tris:,} tris" if isinstance(tris, int) else "— tris"]))


def draw_header(img, h, name, metrics, right=""):
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, img.width, h], fill=BAR)
    title, dims = header_text(name, metrics)
    ft, fd, fs = font(int(h * 0.36), True), font(int(h * 0.26)), font(int(h * 0.2))
    y = (h - (ft.size + fd.size + 6)) // 2 if hasattr(ft, "size") else 8
    d.text((28, y), title, font=ft, fill=WHITE)
    d.text((28 + text_w(d, title, ft) + 28, y + int(h * 0.08)), dims, font=fd, fill=WHITE)
    stamp = f"{right}   {dt.date.today().isoformat()}   Blender {metrics.get('blender', '?')} {pretty_engine(metrics.get('engine'))}".strip()
    d.text((img.width - 28 - text_w(d, stamp, fs), h - fs.size - 10 if hasattr(fs, "size") else h - 20), stamp, font=fs, fill=MUTED)


def pretty_engine(e):
    return {"BLENDER_EEVEE_NEXT": "EEVEE Next", "BLENDER_EEVEE": "EEVEE", "CYCLES": "Cycles"}.get(e or "", e or "")


def cell(canvas, x, y, w, h, img, label, label_h=40, bg=BACKDROP):
    d = ImageDraw.Draw(canvas)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=bg)
    d.rectangle([x, y, x + w - 1, y + label_h - 1], fill=BAR2)
    fl = font(int(label_h * 0.5), True)
    d.text((x + 14, y + (label_h - fl.size) // 2 - 1 if hasattr(fl, "size") else y + 8), label, font=fl, fill=WHITE)
    if img is None:
        msg = "missing"
        fm = font(22)
        d.text((x + (w - text_w(d, msg, fm)) // 2, y + label_h + (h - label_h) // 2 - 12), msg, font=fm, fill=INK)
        return
    t = fit(img, w - 8, h - label_h - 8)
    canvas.paste(t, (x + (w - t.width) // 2, y + label_h + (h - label_h - t.height) // 2), t if t.mode == "RGBA" else None)


# ---------------------------------------------------------------------------------------------------------------
def render_boat(boat, glb, raw_dir, blender, args, target):
    raw_dir.mkdir(parents=True, exist_ok=True)
    cmd = [blender, "--background", "--factory-startup", "--python", str(RENDERER), "--",
           "--glb", str(glb), "--out", str(raw_dir), "--res", str(args.res), "--engine", args.engine,
           "--samples", str(args.samples), "--hull-margin", str(args.hull_margin)]
    for k, flag in (("deck_z", "--deck-z"), ("deck_hint", "--deck-hint"), ("bow", "--bow"), ("waterline_z", "--waterline-z")):
        if target.get(k) is not None:
            cmd += [flag, str(target[k])]
    log = raw_dir.parent / "blender.log"
    t0 = time.time()
    with open(log, "w", encoding="utf-8", errors="replace") as fh:
        p = subprocess.run(cmd, stdout=fh, stderr=subprocess.STDOUT, timeout=args.timeout)
    ok = p.returncode == 0 and (raw_dir / "metrics.json").is_file()
    return ok, time.time() - t0, log


def finish_angles(raw_dir, angles_dir):
    """RGBA renders -> clean PNGs on the #B8BCC0 backdrop. Returns {stem: Image}."""
    angles_dir.mkdir(parents=True, exist_ok=True)
    out = {}
    for stem, _ in ANGLES:
        src = raw_dir / f"{stem}.png"
        dst = angles_dir / f"{stem}.png"
        if src.is_file():
            im = Image.open(src).convert("RGBA")
            bg = Image.new("RGBA", im.size, BACKDROP + (255,))
            bg.alpha_composite(im)
            im = bg.convert("RGB")
            im.save(dst, optimize=True)
            out[stem] = im
        elif dst.is_file():
            out[stem] = Image.open(dst).convert("RGB")
    return out


def contact_sheet(name, metrics, imgs, path):
    W, H, HEAD = 2400, 1600, 96
    sheet = Image.new("RGB", (W, H), BACKDROP)
    draw_header(sheet, HEAD, name, metrics, "boat_qa share")
    cw, ch = W // 3, (H - HEAD) // 2
    for i, (stem, label) in enumerate(ANGLES[:6]):
        r, c = divmod(i, 3)
        cell(sheet, c * cw, HEAD + r * ch, cw - (2 if c < 2 else 0), ch - (2 if r == 0 else 0), imgs.get(stem), label)
    sheet.save(path, optimize=True)


def reference_images(ref_dir):
    if not ref_dir.is_dir():
        return []
    return sorted(p for p in ref_dir.iterdir()
                  if p.is_file() and p.suffix.lower() in REF_EXT and not p.stem.lower().endswith("_mask"))


def compare_board(name, metrics, imgs, refs, ref_dir, target, path):
    W, HEAD, SUB = 3600, 110, 54
    half = W // 2
    cw, ch = half // 2, 600
    H = HEAD + SUB + 4 * ch
    board = Image.new("RGB", (W, H), BACKDROP)
    draw_header(board, HEAD, name, metrics, "boat_qa compare")
    d = ImageDraw.Draw(board)
    d.rectangle([0, HEAD, W, HEAD + SUB], fill=INK)
    fs = font(28, True)
    d.text((24, HEAD + 12), "3D RENDERS  (glb)", font=fs, fill=WHITE)
    rtitle = f"REFERENCE PHOTOS  ({len(refs)})  references/{ref_dir.name}/"
    d.text((half + 24, HEAD + 12), rtitle, font=fs, fill=WHITE)
    top = HEAD + SUB
    for i, (stem, label) in enumerate(ANGLES):
        r, c = divmod(i, 2)
        cell(board, c * cw, top + r * ch, cw - 2, ch - 2, imgs.get(stem), label)
    # the eighth cell: measured vs target
    x0, y0 = cw, top + 3 * ch
    d.rectangle([x0, y0, x0 + cw - 3, y0 + ch - 3], fill=(226, 229, 232))
    d.rectangle([x0, y0, x0 + cw - 3, y0 + 39], fill=BAR2)
    d.text((x0 + 14, y0 + 8), "Measured vs target", font=font(20, True), fill=WHITE)
    fr = font(26)
    y = y0 + 70
    for key, lab in (("loa", "LOA"), ("beam", "Beam"), ("draft", "Draft"), ("mast_height", "Mast height")):
        m, tg = metrics.get("dims", {}).get(key), target.get(key)
        delta = "" if m is None or not tg else f"   ({(m - tg) / tg * 100:+.1f} %)"
        d.text((x0 + 30, y), f"{lab:<12} {fmt_m(m):>10}   target {fmt_m(tg)}{delta}", font=fr, fill=INK)
        y += 52
    tris = metrics.get("dims", {}).get("triangles")
    d.text((x0 + 30, y), f"Triangles    {tris:,}" if isinstance(tris, int) else "Triangles    —", font=fr, fill=INK)
    y += 52
    d.text((x0 + 30, y), f"deck_z {metrics.get('deck_z', 0):.2f} m  ({metrics.get('deck_source', '')})", font=font(18), fill=INK)
    # right half: the reference photos
    d.rectangle([half - 2, HEAD, half + 1, H], fill=BAR)
    area_h = H - top
    if not refs:
        msg = [f"No reference photos in references/{ref_dir.name}/",
               "Drop JPG / PNG / WebP photos there and rerun:",
               f"python qa_pipeline/boat_qa.py --mode compare --boat {ref_dir.name}"]
        fm = font(30)
        yy = top + area_h // 2 - 70
        for s in msg:
            d.text((half + (half - text_w(d, s, fm)) // 2, yy), s, font=fm, fill=INK)
            yy += 50
    else:
        n = min(len(refs), 12)
        cols = 1 if n == 1 else 2 if n <= 4 else 3
        rows = math.ceil(n / cols)
        rw, rh = half // cols, area_h // rows
        for i, p in enumerate(refs[:n]):
            r, c = divmod(i, cols)
            try:
                im = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
            except Exception as ex:  # unreadable photo: label it, keep going
                print(f"boat_qa: warning: {p}: {ex}")
                im = None
            cell(board, half + 2 + c * rw, top + r * rh, rw - 2, rh - 2, im, p.name, bg=(158, 163, 168))
    board.save(path, optimize=True)


def audit(boat, name, metrics, target, board, angles_dir, refs, tolerance):
    dims = metrics.get("dims", {})
    rows = {}
    for key in ("loa", "beam", "draft", "mast_height"):
        m, tg = dims.get(key), target.get(key)
        e = {"measured_m": None if m is None else round(m, 3), "target_m": tg}
        if m is not None and tg:
            e["delta_m"] = round(m - tg, 3)
            e["delta_pct"] = round((m - tg) / tg * 100, 2)
            e["flag"] = abs(m - tg) / tg > tolerance
        rows[key] = e
    rel = lambda p: os.path.relpath(p, ROOT).replace("\\", "/")
    return {
        "boat": boat, "name": name, "type": target.get("type"),
        "audited": dt.datetime.now().isoformat(timespec="seconds"),
        "glb": rel(metrics["glb"]) if metrics.get("glb") else None,
        "renderer": {"blender": metrics.get("blender"), "engine": metrics.get("engine")},
        "dimensions": rows, "tolerance_pct": tolerance * 100,
        "triangles": dims.get("triangles"), "manifest_triangles": target.get("manifest_tris"),
        "deck_z": metrics.get("deck_z"), "deck_source": metrics.get("deck_source"),
        "orientation": metrics.get("orientation"), "warnings": metrics.get("warnings", []),
        "target_source": target.get("source"),
        "comparison_board": rel(board),
        "angles": {stem: rel(angles_dir / f"{stem}.png") for stem, _ in ANGLES if (angles_dir / f"{stem}.png").is_file()},
        "references": [rel(p) for p in refs],
        "checklist": {sec: [{"item": it, "angles": an, "status": "unchecked", "notes": ""} for it, an in items]
                      for sec, items in CHECKLIST.items()},
    }


def audit_markdown(a, path):
    L = [f"# {a['name']} — visual audit", "",
         f"- Comparison board: `{a['comparison_board']}`",
         f"- Model: `{a['glb']}`  ·  rendered with Blender {a['renderer']['blender']} {pretty_engine(a['renderer']['engine'])}",
         f"- Reference photos: {len(a['references'])}" + ("" if a["references"] else "  (none yet: add some to `qa_pipeline/references/" + a["boat"] + "/`)"),
         f"- Targets: {a.get('target_source') or 'none'}", "",
         "## Dimensions", "",
         f"| | Measured | Target | Δ | Within {a['tolerance_pct']:.0f} % |", "|---|---:|---:|---:|:---:|"]
    for key, lab in (("loa", "LOA"), ("beam", "Beam"), ("draft", "Draft"), ("mast_height", "Mast height")):
        r = a["dimensions"][key]
        dl = f"{r['delta_m']:+.2f} m ({r['delta_pct']:+.1f} %)" if "delta_m" in r else "—"
        ok = "" if "flag" not in r else ("❌" if r["flag"] else "✅")
        L.append(f"| {lab} | {fmt_m(r['measured_m'])} | {fmt_m(r['target_m'])} | {dl} | {ok} |")
    L += [f"| Triangles | {a['triangles']:,} | {a['manifest_triangles'] or '—'} (manifest) | | |" if isinstance(a["triangles"], int) else "| Triangles | — | | | |", ""]
    if a["warnings"]:
        L += ["**Renderer warnings**", ""] + [f"- {w}" for w in a["warnings"]] + [""]
    L += ["## Checklist", "", "Look at the angle(s) named for each item on the comparison board, tick it or describe the "
          "discrepancy.", ""]
    for sec, items in a["checklist"].items():
        L += [f"### {sec}", ""]
        for it in items:
            L.append(f"- [ ] {it['item']}  — angles {', '.join(it['angles'])}")
            L.append("  - Observed: ")
        L.append("")
    L += ["## Fix prompts", "",
          "One per discrepancy, ready to paste:", "",
          "```",
          f"Boat: {a['name']} ({a['boat']}) — assets/models/boats/{a['boat']}/",
          "Section: <checklist section>   Angle: <01..07>",
          "Observed in the render: <what the glb shows>",
          "Reference shows: <what the photo shows, which photo>",
          "Change: <the geometry / material change wanted, with numbers where possible>",
          "```", ""]
    Path(path).write_text("\n".join(L), encoding="utf-8")


# ---------------------------------------------------------------------------------------------------------------
def process(boat, glb, args, blender, targets):
    mode_dir = Path(args.out) / args.mode
    bdir = mode_dir / boat
    raw, angles_dir = bdir / "_raw", bdir / "angles"
    target = targets.get(boat, {})
    name = target.get("name") or boat
    t0 = time.time()
    if args.reuse_renders and (raw / "metrics.json").is_file():
        pass
    else:
        if blender is None:
            return boat, False, "Blender not found (use --blender or set BLENDER_PATH)", 0
        ok, secs, log = render_boat(boat, glb, raw, blender, args, target)
        if not ok:
            return boat, False, f"Blender failed — see {log}", secs
    metrics = json.loads((raw / "metrics.json").read_text(encoding="utf-8"))
    imgs = finish_angles(raw, angles_dir)
    (bdir / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    missing = [s for s, _ in ANGLES if s not in imgs]
    note = f"{len(imgs)}/7 angles" + (f", missing {', '.join(missing)}" if missing else "")
    result = {"boat": boat, "metrics": metrics}
    if args.mode == "share":
        sheet = bdir / f"{boat}_sheet.png"
        contact_sheet(name, metrics, imgs, sheet)
        alls = mode_dir / "_all_sheets"
        alls.mkdir(parents=True, exist_ok=True)
        shutil.copy2(sheet, alls / sheet.name)
    else:
        ref_dir = Path(args.references) / boat
        refs = reference_images(ref_dir)
        if not refs:
            print(f"boat_qa: warning: {boat}: no reference photos in {ref_dir} — rendering the 3D side only")
        board = bdir / f"{boat}_compare.png"
        compare_board(name, metrics, imgs, refs, ref_dir, target, board)
        a = audit(boat, name, metrics, target, board, angles_dir, refs, args.tolerance / 100)
        audit_markdown(a, bdir / f"{boat}_audit_template.md")
        meta = profile_audit.load_meta(ref_dir)
        side = next((p for p in (raw / "01_side_hull.png", angles_dir / "01_side_hull.png") if p.is_file()), None)
        if meta is None:
            print(f"boat_qa: warning: {boat}: no {ref_dir.name}/ref_meta.json — silhouette overlay and 10-station audit skipped")
        elif side is None:
            print(f"boat_qa: warning: {boat}: no 01_side_hull render — profile audit skipped")
        else:
            pr = profile_audit.audit(boat, meta, side, bdir, args.iou_min, args.station_tol)
            print(profile_audit.table(pr))
            a["profile"] = {k: pr[k] for k in ("status", "iou", "fail_reasons", "reference", "reference_mask")}
            result["profile_status"] = pr["status"]
        result["audit"] = a
    if not args.keep_raw and not args.reuse_renders:
        shutil.rmtree(raw, ignore_errors=True)
    for w in metrics.get("warnings", []):
        print(f"boat_qa: warning: {boat}: {w}")
    result["note"] = note
    return boat, True, result, time.time() - t0


def main():
    ap = argparse.ArgumentParser(description="Batch visual QA of the fleet's .glb boats (headless Blender + Pillow).")
    ap.add_argument("--mode", required=True, choices=["compare", "share"],
                    help="compare: comparison boards + audit files; share: contact sheets + clean PNGs")
    who = ap.add_mutually_exclusive_group(required=True)
    who.add_argument("--all", action="store_true", help="every .glb found in --models-dir")
    who.add_argument("--boat", help="one boat (folder name, e.g. ac40), or a comma list")
    ap.add_argument("--models-dir", default=str(DEFAULT_MODELS), help=f"default: {DEFAULT_MODELS}")
    ap.add_argument("--references", default=str(HERE / "references"))
    ap.add_argument("--out", default=str(HERE / "output"))
    ap.add_argument("--blender", default=None, help="Blender executable (else BLENDER_PATH, PATH, usual folders)")
    ap.add_argument("--res", type=int, default=1280, help="render width in pixels (default 1280)")
    ap.add_argument("--engine", default="auto", help="auto (EEVEE Next > EEVEE > Cycles), or an engine id")
    ap.add_argument("--samples", type=int, default=32)
    ap.add_argument("--hull-margin", type=float, default=2.5, help="Hull & Foils BBox: vertices up to deck + this (m)")
    ap.add_argument("--tolerance", type=float, default=5.0, help="audit: flag dimensions off target by more than this %%")
    ap.add_argument("--iou-min", type=float, default=profile_audit.IOU_MIN, help="profile audit: FAIL below this silhouette IoU")
    ap.add_argument("--station-tol", type=float, default=profile_audit.STATION_TOL,
                    help="profile audit: FAIL if any station's err_top / err_bot exceeds +/- this %%")
    ap.add_argument("--jobs", type=int, default=1, help="boats rendered at once (each Blender is multi-threaded)")
    ap.add_argument("--timeout", type=int, default=900, help="seconds per boat")
    ap.add_argument("--keep-raw", action="store_true", help="keep the transparent renders in <boat>/_raw")
    ap.add_argument("--reuse-renders", action="store_true",
                    help="rebuild sheets / boards from a kept _raw folder without Blender (needs an earlier --keep-raw)")
    args = ap.parse_args()

    load_env()
    models = Path(args.models_dir)
    found = discover(models)
    if not found:
        sys.exit(f"boat_qa: no .glb boats in {models} (expected <dir>/<boat>/model.glb or <dir>/*.glb)")
    if args.all:
        boats = list(found)
    else:
        boats = []
        for b in (s.strip().lower() for s in args.boat.split(",") if s.strip()):
            if b not in found:
                near = difflib.get_close_matches(b, found, n=3)
                sys.exit(f"boat_qa: no boat '{b}' in {models}" + (f" — did you mean {', '.join(near)}?" if near else
                         f"; found: {', '.join(found)}"))
            boats.append(b)
    blender = find_blender(args.blender)
    if blender is None and not args.reuse_renders:
        sys.exit("boat_qa: Blender not found. Pass --blender <path>, or set BLENDER_PATH in the environment or in "
                 f"{ROOT / '.env'} (e.g. BLENDER_PATH=D:\\Blender\\blender.exe).")
    targets = load_targets(models)
    print(f"boat_qa: {args.mode}: {len(boats)} boat(s), Blender {blender or '(reusing renders)'}, {args.res}px")

    results, failed = [], []
    with cf.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        futs = {pool.submit(process, b, found[b], args, blender, targets): b for b in boats}
        for fut in cf.as_completed(futs):
            b = futs[fut]
            try:
                boat, ok, res, secs = fut.result()
            except Exception as ex:
                boat, ok, res, secs = b, False, f"{type(ex).__name__}: {ex}", 0
            if ok:
                results.append(res)
                print(f"  ✓ {boat:<14} {res['note']}  ({secs:.0f} s)")
            else:
                failed.append(boat)
                print(f"  ✗ {boat:<14} {res}")

    out = Path(args.out) / args.mode
    if args.mode == "compare" and results:
        mf = out / "audit_manifest.json"
        man = {"boats": {}}
        if mf.is_file():
            try:
                man = json.loads(mf.read_text(encoding="utf-8"))
            except ValueError:
                pass
        for r in results:
            man.setdefault("boats", {})[r["boat"]] = r["audit"]
        man["updated"] = dt.datetime.now().isoformat(timespec="seconds")
        man["checklist_sections"] = list(CHECKLIST)
        mf.write_text(json.dumps(man, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"boat_qa: audit manifest -> {mf}")
    if args.mode == "share" and results:
        print(f"boat_qa: every sheet in {out / '_all_sheets'}")
    bad = [r["boat"] for r in results if r.get("profile_status") == "FAIL"]
    if bad and not failed:
        sys.exit(f"boat_qa: PROFILE FAIL: {', '.join(bad)} — adjust the flagged stations in each build script, rebuild, rerun")
    if failed:
        sys.exit(f"boat_qa: {len(failed)} failed: {', '.join(failed)}")


if __name__ == "__main__":
    main()
