"""Stage 1: boat name (+ optional overrides) -> work/<slug>/boat-spec.json.

Known boats come from specs/*.json (matched by slug or alias). Any other name needs at least --loa and --beam
(and usually --type); the rest is estimated from typical ratios for that type, so check the result.

Pivots are normalized: x = fraction of LOA from midships (+ = bow), z = fraction of overall beam from the centreline
(+ = starboard), y = metres above the waterline. The sim frame is +X bow, +Y up, +Z starboard (boat.js).
"""
from common import SPECS, WORK, log, read_json, slugify, write_json

TYPES = ("monohull", "catamaran", "foiling_monohull", "foiling_catamaran")


def find_preset(name: str):
    key = name.strip().lower()
    for f in sorted(SPECS.glob("*.json")):
        s = read_json(f)
        if key == f.stem or slugify(name) == f.stem or key in [a.lower() for a in s.get("aliases", [])]:
            return s
    return None


def estimate(name: str, o: dict) -> dict:
    """Generic spec for a boat without a preset, from --loa/--beam/--type."""
    t = o.get("type") or "monohull"
    if t not in TYPES:
        raise SystemExit(f"add-boat: --type must be one of {', '.join(TYPES)}")
    loa, beam = float(o["loa"]), float(o["beam"])
    cat, foil = "catamaran" in t, t.startswith("foiling")
    depth = round(loa * (0.087 if cat else 0.095), 2)
    s = {
        "name": name, "classId": None, "type": t, "loa": loa, "beam": beam, "hullDepth": depth,
        "mastHeight": round(loa * (1.55 if cat else 1.45), 2), "draft": round(loa * (0.18 if foil else 0.22), 2),
        "waterlineOffsetY": round(depth * 0.3, 2), "hasFoils": foil,
        "foilType": ("J-foil" if cat else "T-foil") if foil else "centerboard",
        "rudderCount": 2 if cat else 1, "sailType": "soft_main", "hasJib": loa > 4.5,
        "hull": {"rockerBow": round(loa * 0.035, 3), "rockerStern": round(loa * 0.007, 3), "transom": 0.6 if cat else 0.75,
                 "bowP": 1.4, "flat": 0.45, "sheerBow": 0.0, "sheerStern": 0.0},
    }
    if cat:
        s["hullBeam"] = round(min(beam * 0.16, loa * 0.07), 2)
        s["hullCenterOffset"] = round(0.5 - s["hullBeam"] / beam / 2, 3)
    s["pivots"] = default_pivots(s)
    return s


def default_pivots(s: dict) -> dict:
    cat, d = "catamaran" in s["type"], s["hullDepth"] - s["waterlineOffsetY"]
    p = {"Pivot_Mast": {"x": 0.12, "y": round(d, 2), "z": 0}}
    if s["rudderCount"] == 2:
        zc = s.get("hullCenterOffset", 0.45)
        p["Pivot_Rudder_Port"] = {"x": -0.5, "y": round(d * 0.5, 2), "z": -zc}
        p["Pivot_Rudder_Stbd"] = {"x": -0.5, "y": round(d * 0.5, 2), "z": zc}
    else:
        p["Pivot_Rudder"] = {"x": -0.5, "y": round(d * 0.5, 2), "z": 0}
    if s["hasFoils"]:
        zf = (s.get("hullCenterOffset", 0.45) - 0.03) if cat else 0.28
        p["Pivot_Foil_Port"] = {"x": 0.04, "y": round(d * 0.6, 2), "z": -zf}
        p["Pivot_Foil_Stbd"] = {"x": 0.04, "y": round(d * 0.6, 2), "z": zf}
    elif not cat:
        p["Pivot_Centerboard"] = {"x": 0.07, "y": 0.0, "z": 0}
    return p


def run(name: str, overrides: dict | None = None, web: bool = False):
    o = {k: v for k, v in (overrides or {}).items() if v is not None}
    preset = find_preset(name)
    found = {}
    if web:   # Wikipedia / Wikidata (free); also supplies the lead image for stage 2's reference search
        import web_lookup
        found = web_lookup.lookup_spec(name)
        if found:
            log("spec: web " + ", ".join(f"{k}={found[k]}" for k in ("wikiTitle", "loa", "beam", "mastHeight", "draft", "type") if k in found))
        if not preset and not ("loa" in o and "beam" in o):
            table = web_lookup.class_fallback(name)
            src = table or found
            if table:
                log("spec: built-in class table")
            for k in ("type", "loa", "beam", "mastHeight", "draft", "foilType", "rudderCount", "sailType"):
                if k in src and k not in o:
                    o[k] = src[k]
    if preset:
        s = {k: v for k, v in preset.items() if k != "aliases"}
        log(f"spec: preset '{s['name']}'")
    elif "loa" in o and "beam" in o:
        s = estimate(name, o)
        log("spec: estimated from --loa/--beam/--type (no preset); review boat-spec.json")
    else:
        known = ", ".join(read_json(f)["name"] for f in sorted(SPECS.glob("*.json")))
        raise SystemExit(f"add-boat: no preset for '{name}'. Known: {known}. "
                         f"For another boat pass --loa <m> --beam <m> [--type {'|'.join(TYPES)}], "
                         f"or add specs/{slugify(name)}.json.")
    for k in ("loa", "beam", "mastHeight", "draft", "waterlineOffsetY"):
        if k in o:
            s[k] = float(o[k])
    if not preset:   # estimate() guesses these; keep real values from the table / web when known
        for k in ("foilType", "rudderCount", "sailType"):
            if k in o:
                s[k] = o[k]
        s["pivots"] = default_pivots(s)
    if found:
        s["_lookup"] = {k: found[k] for k in ("wikiTitle", "wikiUrl", "leadImage") if k in found}
    s["name"] = s.get("name") or name
    s["slug"] = slugify(s["name"])
    work = WORK / s["slug"]
    write_json(work / "boat-spec.json", s)
    log(f"spec: {work / 'boat-spec.json'}")
    return s, work
