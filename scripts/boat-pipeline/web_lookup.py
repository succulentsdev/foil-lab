"""Free web lookups for the boat pipeline (standard library + Pillow; rembg used if installed).

  lookup_spec(name)            -> dict of whatever real dimensions Wikipedia / Wikidata give (may be empty)
  class_fallback(name)         -> built-in dimensions for common classes when there is no specs/*.json preset
  fetch_reference(name, work)  -> work/ref_raw.<ext> + work/ref.png (background removed, centred on 1024x1024 RGBA)

Every network call is best-effort: failures return None / {} and the pipeline carries on.
"""
import io
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

from common import log

UA = {"User-Agent": "foil-lab-boat-studio/1.0 (local tool)"}

# Built-in class table for boats without a specs/*.json preset (metres; draft = boards/foils down).
CLASS_TABLE = {
    "hobie 14": {"aliases": ["hobie14", "hobie 14 turbo", "hobie-14"], "type": "catamaran", "loa": 4.27, "beam": 2.31,
                 "mastHeight": 7.92, "draft": 0.76, "foilType": "centerboard", "rudderCount": 2, "sailType": "soft_main"},
    "hobie 16": {"aliases": ["hobie16", "hobie-16"], "type": "catamaran", "loa": 5.04, "beam": 2.41,
                 "mastHeight": 8.08, "draft": 0.76, "foilType": "centerboard", "rudderCount": 2, "sailType": "soft_main"},
    "international moth": {"aliases": ["moth", "foiling moth"], "type": "foiling_monohull", "loa": 3.355, "beam": 2.25,
                           "mastHeight": 6.25, "draft": 1.1, "foilType": "T-foil", "rudderCount": 1, "sailType": "soft_main"},
    "49er": {"aliases": ["49er skiff", "49erfx", "49er fx"], "type": "monohull", "loa": 4.99, "beam": 1.93,
             "mastHeight": 8.1, "draft": 1.5, "foilType": "centerboard", "rudderCount": 1, "sailType": "soft_main"},
    "optimist": {"aliases": ["oppie", "optimist dinghy", "opti"], "type": "monohull", "loa": 2.31, "beam": 1.13,
                 "mastHeight": 2.26, "draft": 0.84, "foilType": "centerboard", "rudderCount": 1, "sailType": "soft_main"},
}


def _get(url, timeout=25, raw=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        data = r.read()
    return data if raw else json.loads(data)


def class_fallback(name: str):
    k = name.strip().lower()
    for key, v in CLASS_TABLE.items():
        if k == key or k in v["aliases"]:
            return {kk: vv for kk, vv in v.items() if kk != "aliases"}
    return None


# ---- spec lookup ------------------------------------------------------------------------------------------------
_UNITS = {"Q11573": 1.0, "Q174728": 0.01, "Q174789": 0.001, "Q3710": 0.3048, "Q218593": 0.0254}
_WD_PROPS = {"loa": "P2043", "beam": "P2261", "draft": "P2262", "height": "P2048"}


def _wd_quantity(claims, prop):
    for c in claims.get(prop, []):
        v = (c.get("mainsnak", {}).get("datavalue") or {}).get("value") or {}
        unit = str(v.get("unit", "")).rsplit("/", 1)[-1]
        if "amount" in v and unit in _UNITS:
            return round(float(v["amount"]) * _UNITS[unit], 3)
    return None


def _infobox_len(text, keys):
    """First length in metres from an infobox field like '| loa = {{convert|4.23|m|ft}}' or '| beam = 4 ft 6 in'."""
    for k in keys:
        m = re.search(r"\|\s*" + k + r"\s*=\s*([^\n]+)", text, re.I)
        if not m:
            continue
        v = m.group(1)
        c = re.search(r"convert\|([\d.]+)\|(m|ft|cm|mm)\b", v)
        if c:
            n, u = float(c.group(1)), c.group(2)
        else:
            c = re.search(r"([\d.]+)\s*(m|ft|cm|mm|metres|meters|feet)\b", v)
            if not c:
                continue
            n, u = float(c.group(1)), c.group(2)
        return round(n * {"m": 1, "metres": 1, "meters": 1, "cm": 0.01, "mm": 0.001, "ft": 0.3048, "feet": 0.3048}[u], 3)
    return None


def lookup_spec(name: str) -> dict:
    """Wikipedia search -> page wikitext infobox + Wikidata claims. Returns {} if nothing usable."""
    out = {}
    try:
        q = urllib.parse.quote(f"{name} sailing")
        hits = _get(f"https://en.wikipedia.org/w/rest.php/v1/search/page?q={q}&limit=5").get("pages", [])
        if not hits:
            return out
        title = hits[0]["key"]
        out["wikiTitle"] = hits[0]["title"]
        summ = _get(f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(title)}")
        out["wikiUrl"] = (summ.get("content_urls") or {}).get("desktop", {}).get("page")
        out["leadImage"] = (summ.get("originalimage") or {}).get("source")
        text = _get(f"https://en.wikipedia.org/w/index.php?title={urllib.parse.quote(title)}&action=raw", raw=True).decode("utf-8", "replace")
        body = summ.get("extract", "").lower()   # type from the lead paragraph only (articles mention other classes)
        out["loa"] = _infobox_len(text, ["loa", "hull_length", "length", "length_overall"])
        out["beam"] = _infobox_len(text, ["beam", "hull_beam"])
        out["draft"] = _infobox_len(text, ["draft", "draught", "board_down"])
        out["mastHeight"] = _infobox_len(text, ["mast_height", "mast_length"])
        wd = summ.get("wikibase_item")
        if wd:
            claims = _get(f"https://www.wikidata.org/wiki/Special:EntityData/{wd}.json")["entities"][wd]["claims"]
            for k, p in _WD_PROPS.items():
                v = _wd_quantity(claims, p)
                if v and not out.get("mastHeight" if k == "height" else k):
                    out["mastHeight" if k == "height" else k] = v
        loa = out.get("loa")
        if loa:   # drop implausible infobox matches
            if out.get("mastHeight") and not loa * 0.6 < out["mastHeight"] < loa * 3:
                out.pop("mastHeight")
            if out.get("draft") and not 0.05 < out["draft"] < loa * 0.6:
                out.pop("draft")
            if out.get("beam") and not loa * 0.15 < out["beam"] < loa:
                out.pop("beam")
        cat, foil = "catamaran" in body or "multihull" in body, "hydrofoil" in body or "foiling" in body
        out["type"] = ("foiling_" if foil else "") + ("catamaran" if cat else "monohull")
        out["foilType"] = ("J-foil" if cat else "T-foil") if foil else "centerboard"
        out["sailType"] = "rigid_wingsail" if "wingsail" in body or "wing sail" in body else ("twin_skin" if "twin-skin" in body or "twin skin" in body else "soft_main")
        out["rudderCount"] = 2 if cat else 1
    except Exception as e:
        log(f"lookup: Wikipedia/Wikidata unavailable ({e})")
    return {k: v for k, v in out.items() if v not in (None, "")}


# ---- reference image ------------------------------------------------------------------------------------------------
_BAD = re.compile(r"logo|flag|map|diagram|plan|drawing|sketch|svg|icon|chart|crest|emblem|sail_?number|trophy|portrait|print|art\b|poster|painting|model|kit|toy|half.?hull|render|\bcad\b|blueprint", re.I)
_GOOD = re.compile(r"side|profile|sailing|underway|racing|regatta|foiling", re.I)
# Hull-only references: the sim draws mast and sail in three.js, so image-to-3D only needs the hull.
_HULL = re.compile(r"hull|trailer|dolly|trolley|beach|ashore|launch|boatyard|cradle|capsiz", re.I)
_SAILSHOT = re.compile(r"\bsails?\b|mainsail|spinnaker|sail ?number|sail ?plan|rig\b", re.I)


def _commons_candidates(name, what="boat"):
    q = urllib.parse.quote(f"{name} {what}")
    url = ("https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6"
           f"&gsrlimit=25&gsrsearch={q}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280")
    pages = (_get(url).get("query") or {}).get("pages", {}).values()
    out = []
    for p in pages:
        ii = (p.get("imageinfo") or [{}])[0]
        if ii.get("mime") not in ("image/jpeg", "image/png"):
            continue
        out.append({"title": p.get("title", ""), "url": ii.get("thumburl") or ii.get("url"),
                    "w": ii.get("width", 0), "h": ii.get("height", 0), "src": "commons"})
    return out


def _ddg_candidates(name, what="sailboat hull side view"):
    q = urllib.parse.quote(f"{name} {what}")
    html = _get(f"https://duckduckgo.com/?q={q}&iax=images&ia=images", raw=True).decode("utf-8", "replace")
    m = re.search(r"vqd=['\"]?([\d-]+)", html)
    if not m:
        return []
    res = _get(f"https://duckduckgo.com/i.js?l=us-en&o=json&q={q}&vqd={m.group(1)}&f=,,,&p=1").get("results", [])
    return [{"title": r.get("title", ""), "url": r.get("image"), "w": r.get("width", 0), "h": r.get("height", 0), "src": "ddg"}
            for r in res[:25] if r.get("image")]


def _score(c, tokens, lead):
    w, h, t = c["w"] or 0, c["h"] or 1, c["title"]
    s = min(w, 2400) / 400                                   # resolution
    s -= abs(w / h - 1.5) * 2                                # side profiles are landscape ~3:2
    s += 3 * sum(tok in t.lower() for tok in tokens)         # names the boat
    s += 2 if _GOOD.search(t) else 0
    s += 4 if _HULL.search(t) else 0
    s -= 6 if _SAILSHOT.search(t) else 0
    s -= 10 if _BAD.search(t) else 0
    s += 8 if c["src"] == "wikipedia" else 0                # the article's own lead photo is usually the class boat
    return s - (0 if w >= 600 else 6)


def _remove_bg(img):
    """rembg if installed, else flood-fill the border colour (sky / water) to transparent."""
    try:
        from rembg import remove   # optional: pip install rembg
        return remove(img).convert("RGBA"), "rembg"
    except Exception:
        pass
    import numpy as np
    from PIL import Image, ImageFilter
    im = img.convert("RGB")
    im.thumbnail((768, 768))
    a = np.asarray(im).astype(np.float32)
    h, w, _ = a.shape
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    # per-row background estimate (sky above, water below) from the left/right edge columns
    rowbg = (a[:, :4].mean(1) + a[:, -4:].mean(1)) / 2
    dist = np.minimum(np.linalg.norm(a - rowbg[:, None, :], axis=2), np.linalg.norm(a - np.median(border, 0), axis=2))
    bgish = dist < max(28.0, float(np.percentile(dist, 35)))
    # keep only background regions connected to the border
    from collections import deque
    seen = np.zeros_like(bgish)
    dq = deque([(y, x) for y in range(h) for x in (0, w - 1) if bgish[y, x]] + [(y, x) for x in range(w) for y in (0, h - 1) if bgish[y, x]])
    for y, x in dq:
        seen[y, x] = True
    while dq:
        y, x = dq.popleft()
        for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= ny < h and 0 <= nx < w and bgish[ny, nx] and not seen[ny, nx]:
                seen[ny, nx] = True
                dq.append((ny, nx))
    alpha = Image.fromarray(np.where(seen, 0, 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))
    out = im.convert("RGBA")
    out.putalpha(alpha)
    return out, "border-flood"


def _hull_band(bb, img_size, spec, alpha=None):
    """Bottom band of the subject's box that holds the hull (side view), or None if the photo can't show a whole hull.
    The sail and mast above it are cropped away; the sim draws them in three.js."""
    import numpy as np
    W, H = img_size
    x0, y0, x1, y1 = bb
    if alpha is not None:   # the cut-out often keeps water / shore: drop bottom rows that span (almost) the whole photo
        m = np.asarray(alpha) > 24
        while y1 - 1 > y0 and m[y1 - 1].mean() > 0.8:
            y1 -= 1
        cols = np.nonzero(m[y0:y1].any(0))[0]
        if cols.size:
            x0, x1 = int(cols[0]), int(cols[-1]) + 1
    w, h = x1 - x0, y1 - y0
    if y1 >= H - 2:
        return None, "boat cut off by the bottom edge"
    if w > 0.97 * W:
        return None, f"boat runs off both sides ({w}/{W} px)"
    if w < 0.25 * W:
        return None, f"boat too small or a close-up ({w}/{W} px wide)"
    loa = float(spec.get("loa") or 4)
    ratio = min(0.4, max(0.14, 2.0 * float(spec.get("hullDepth") or loa * 0.1) / loa))
    if spec.get("mastHeight") and w / max(h, 1) < 0.35 * loa / float(spec["mastHeight"]):
        return None, f"far taller than a whole boat ({w}x{h} px): a sail or mast close-up"
    top = max(y0, int(y1 - w * ratio))
    if alpha is not None:   # tighten to the hull's top edge: going up, the first row much narrower than the hull
        rows = (np.asarray(alpha.crop((x0, top, x1, y1))) > 24).sum(1)
        if rows.size and rows.max() > 0:
            full = rows.max()
            for i in range(rows.size - 1, -1, -1):
                if rows.size - i > 0.35 * rows.size and rows[i] < 0.6 * full:
                    top += i + 1
                    break
    return (x0, top, x1, y1), ""


def fetch_reference(name: str, work: Path, lead: str | None = None, spec: dict | None = None):
    """Pick the best photo that shows the whole hull, cut out the boat, crop the sail off, centre it on 1024x1024 RGBA.
    Returns (ref.png path, info) or (None, info)."""
    from PIL import Image
    spec = spec or {}
    tokens = [t for t in re.split(r"[^a-z0-9]+", name.lower()) if len(t) > 1]
    cands = []
    for fn, what in ((_commons_candidates, "hull"), (_commons_candidates, "boat"), (_ddg_candidates, "sailboat hull side view")):
        try:
            cands += fn(name, what)
        except Exception as e:
            log(f"reference: {fn.__name__[1:].split('_')[0]} '{what}' search failed ({e})")
        if len(cands) >= 12:
            break
    if lead:
        cands.append({"title": "wikipedia lead image " + name, "url": lead, "w": 1600, "h": 1066, "src": "wikipedia"})
    cands.sort(key=lambda c: _score(c, tokens, lead), reverse=True)
    seen = set()
    cands = [c for c in cands if not (c["url"] in seen or seen.add(c["url"]))]
    for c in cands[:10]:
        try:
            data = _get(c["url"], timeout=40, raw=True)
            img = Image.open(io.BytesIO(data))
            img.load()
            if min(img.size) < 300:
                continue
        except Exception as e:
            log(f"reference: skip {c['url'][:80]} ({e})")
            continue
        work.mkdir(parents=True, exist_ok=True)
        (work / "ref_raw.jpg").write_bytes(data)
        cut, method = _remove_bg(img)
        bb = cut.getchannel("A").point(lambda v: 255 if v > 24 else 0).getbbox()
        if not bb or (bb[2] - bb[0]) * (bb[3] - bb[1]) < 0.02 * cut.size[0] * cut.size[1]:
            log(f"reference: skip '{c['title'][:60]}' (couldn't cut the boat out)")
            continue
        hb, why = _hull_band(bb, cut.size, spec, cut.getchannel("A"))
        if not hb:
            log(f"reference: skip '{c['title'][:60]}' (no whole hull in view: {why})")
            continue
        log(f"reference: hull band {int(hb[2] - hb[0])}x{int(hb[3] - hb[1])} px of a {int(bb[2] - bb[0])}x{int(bb[3] - bb[1])} px boat (sail cropped)")
        bb = tuple(int(v) for v in hb)
        f = img.size[0] / cut.size[0]
        cut = cut.crop(bb)
        cut.thumbnail((900, 900), Image.LANCZOS)
        canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        canvas.paste(cut, ((1024 - cut.size[0]) // 2, (1024 - cut.size[1]) // 2), cut)
        canvas.save(work / "ref.png")
        inp = work / "ref.png"
        if method != "rembg":
            # The built-in cut-out leaves shore / water scraps that image-to-3D turns into geometry. The Spaces run their
            # own background removal on an opaque photo, so send them only the hull band of the photo (a little margin,
            # no sail above it) on a plain white square.
            x0, y0, x1, y1 = [v * f for v in bb]
            m = 0.04 * (x1 - x0)
            box = [int(max(0, x0 - m)), int(max(0, y0 - m)), int(min(img.size[0], x1 + m)), int(min(img.size[1], y1 + m))]
            band = img.convert("RGB").crop(box)
            side = int(max(band.size) * 1.1)
            sq = Image.new("RGB", (side, side), (255, 255, 255))
            sq.paste(band, ((side - band.size[0]) // 2, (side - band.size[1]) // 2))
            sq.resize((1024, 1024), Image.LANCZOS).save(work / "ref_input.png")
            inp = work / "ref_input.png"
        info = {"url": c["url"], "title": c["title"], "source": c["src"], "bg": method, "input": inp.name}
        log(f"reference: {c['src']} '{c['title'][:70]}' (background: {method}; sending {inp.name} to image-to-3D)")
        return inp, info
    log("reference: no usable image found")
    return None, {}
