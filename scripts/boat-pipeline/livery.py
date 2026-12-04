"""Livery texture generator: a 2048x2048 base colour map and a matching roughness map for a parametric hull.

    python3 scripts/boat-pipeline/livery.py --team etnz                 # every boat in BOATS
    python3 scripts/boat-pipeline/livery.py --team etnz --boat ac75     # one boat

Team colours, text and stripes live in scripts/boat-pipeline/liveries/<team>.json (copy one to add a team).
Output: assets/models/boats/<boat>/livery_<team>_basecolor.png and livery_<team>_roughness.png, for the
Hull_Livery material. Needs Pillow only.

UV layout (parametric_hull.py lofts it): U 0 transom -> 1 bow. V 0 port deck edge -> 0.325 keel -> 0.65 stbd deck
edge (sides and bottom), then 0.65 stbd deck edge -> 1.0 port deck edge (deck). glTF flips V, so image row = (1-V)*H.
"""
import argparse, json, math, os
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SIZE = 2048
# per boat: flank = side fraction f (0 keel .. 1 deck edge) where the flank (t = 0) starts, below it the
# waterline / bustle band; aspect = texels per metre along V over texels per metre along U (keeps text square)
BOATS = {
    "ac75": {"flank": 0.25, "aspect": 2.0},
    "ac50": {"flank": 0.2, "aspect": 3.0},
}
FONT_DIRS = ["/usr/share/fonts/opentype/inter", "/usr/share/fonts/truetype/dejavu", "C:/Windows/Fonts",
             "/Library/Fonts", "/System/Library/Fonts/Supplemental"]
FALLBACK_FONTS = ["DejaVuSans-BoldOblique.ttf", "arialbi.ttf", "Arial Bold Italic.ttf"]


def rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def font(name, px):
    for d in FONT_DIRS:
        for f in [name + ext for ext in (".otf", ".ttf")] + FALLBACK_FONTS:
            if os.path.exists(os.path.join(d, f)):
                return ImageFont.truetype(os.path.join(d, f), px)
    return ImageFont.load_default(px)


def paint(team, layer, boat):
    """layer 'color' -> RGB, 'rough' -> L. Same drawing for both, so the maps always match."""
    C, R = team["colors"], team["roughness"]
    val = (lambda k: rgb(C[k])) if layer == "color" else (lambda k: round(255 * R[k]))
    mode = "RGB" if layer == "color" else "L"
    W, H = SIZE, SIZE
    sh = round(0.325 * H)                                   # one side (keel -> deck edge) in rows
    f0 = BOATS[boat]["flank"]

    # ---- one side, row 0 = deck edge (f 1), last row = keel (f 0): exactly the starboard band of the map ----
    side = Image.new(mode, (W, sh), val("topside"))
    d = ImageDraw.Draw(side)
    row = lambda f: (1 - f) * sh
    d.rectangle([0, row(f0), W, sh], fill=val("bottom"))     # waterline / bustle contrast band
    d.rectangle([0, row(f0) - team.get("boot", 0.012) * sh, W, row(f0) + 2], fill=val("boot"))
    fl = lambda t: f0 + (1 - f0) * t                         # flank t -> side fraction f
    for s in team["stripes"]:
        d.polygon([(u * W, row(fl(t))) for u, t in s["points"]], fill=val(s["color"]))
    stbd, port = side, ImageOps.flip(side)                   # port band runs keel -> deck edge going down

    # ---- deck, row 0 = port edge (V 1.0) -> last row = stbd edge (V 0.65) ----
    dh = H - 2 * sh
    deck = Image.new(mode, (W, dh), val("deck"))
    dd = ImageDraw.Draw(deck)
    dk = team.get("deck", {})
    if dk.get("carbonWeave"):                                # 2x2 twill, low contrast, tiles cleanly
        base, step = (rgb(C["deck"]) if layer == "color" else round(255 * R["deck"])), 8
        for y in range(0, dh, step):
            for x in range(0, W, step):
                if ((x // step) + (y // step)) % 4 < 2:
                    dd.rectangle([x, y, x + step - 1, y + step - 1],
                                 fill=tuple(min(255, c + 7) for c in base) if layer == "color" else max(0, base - 10))
    e, p = dk.get("edgeBand", 0.05) * dh, dk.get("pinstripe", 0.006) * dh
    for y0 in (0, dh - e):
        dd.rectangle([0, y0, W, y0 + e], fill=val("deckEdge"))
    for y0 in (e, dh - e - p):
        dd.rectangle([0, y0, W, y0 + p], fill=val("pinstripe"))

    img = Image.new(mode, (W, H))
    img.paste(deck, (0, 0))
    img.paste(stbd, (0, dh))
    img.paste(port, (0, dh + sh))

    # ---- lettering: square on the hull (aspect), upright from outside on both sides ----
    asp = BOATS[boat]["aspect"]
    for tx in team["text"]:
        hpx = round(tx["height"] * (1 - f0) * sh)
        fnt = font(tx.get("font", ""), 200)
        x0, y0, x1, y1 = fnt.getbbox(tx["string"])
        glyph = Image.new("L", (x1 - x0 + 8, y1 - y0 + 8), 0)
        ImageDraw.Draw(glyph).text((4 - x0, 4 - y0), tx["string"], font=fnt, fill=255)
        glyph = glyph.resize((max(1, round(glyph.width / glyph.height * hpx / asp)), hpx), Image.LANCZOS)
        cx, cf = tx["u"] * W, fl(tx["t"])
        ink = Image.new(mode, glyph.size, val(tx["color"]))
        img.paste(ink, (round(cx - glyph.width / 2), round(dh + row(cf) - hpx / 2)), glyph)          # starboard
        g2 = glyph.rotate(180)                                                                        # port: bow on the left
        img.paste(ink, (round(cx - g2.width / 2), round(dh + sh + (sh - row(cf)) - hpx / 2)), g2)
    return img


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--team", default="etnz")
    ap.add_argument("--boat", choices=sorted(BOATS), action="append")
    ap.add_argument("--out", help="output folder (default assets/models/boats/<boat>)")
    a = ap.parse_args()
    team = json.load(open(os.path.join(HERE, "liveries", a.team + ".json"), encoding="utf-8"))
    for boat in a.boat or sorted(BOATS):
        out = a.out or os.path.join(ROOT, "assets", "models", "boats", boat)
        os.makedirs(out, exist_ok=True)
        for layer, tag in (("color", "basecolor"), ("rough", "roughness")):
            path = os.path.join(out, f"livery_{a.team}_{tag}.png")
            paint(team, layer, boat).save(path, optimize=True)
            print(f"livery: wrote {path}")


if __name__ == "__main__":
    main()
