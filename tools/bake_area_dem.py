"""Bake extra sailing areas (areas.js) into the sim's heightmap format from public DEM tiles.

  python -I tools/bake_area_dem.py RAW_DIR [area ...] [--offline]

r2ak (Race to Alaska) is a composite, not one place: procedural Inside-Passage channels along the compressed
course (areas.js AREAS.r2ak.race), with the real terrain around each checkpoint (Port Townsend, Victoria,
Seymour Narrows, Bella Bella, Ketchikan) pasted in, rotated so the real channel lines up with the course legs.
--offline skips the DEM tiles (procedural channels only); the checked-in r2ak PNGs are that offline bake.

Source: AWS Terrain Tiles (Mapzen "terrarium" PNG, public, no key):
  https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png   h = R*256 + G + B/256 - 32768
  (USGS 3DEP / NED in the US, SRTM elsewhere, bathymetry in the sea). Tiles are cached under RAW_DIR/<area>/.

Output (same format as CDABlenderProject/pipeline/export_sim_dem.py for cda-*.png):
  assets/areas/<id>-near|mid|far.png, frame = areas.js origin/bearing, pixel (i, j) centre =
  (-half + (i+.5)*px, -half + (j+.5)*px), R*256+G = (h - lakeLevel + 200) * 10, B > 127 = water.
Harbours (assets/harbors.json, offline): coastlines + hills are hand-authored (lat/lon polygons, gaussian hills), no DEM
tiles needed. Areas listed there are baked by harbor_height(); see areas.js for the matching entries.
Water = flood fill from the origin through pixels within `tol` m of the lake level sampled at the origin
(hydro-flattened lakes/rivers in the DEM), so other basins and low fields stay land.
"""
import io
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "areas"
R_EARTH = 6371000.0
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

# keep in sync with areas.js (origin, bearing); tol = flood tolerance above the lake level (m)
AREAS = {
    "tahoe": dict(lat=39.1700, lon=-120.1200, bearing=100, tol=0.6),
    "sfbay": dict(lat=37.8600, lon=-122.3450, bearing=100, tol=0.6, level=0.0),
    "garda": dict(lat=45.8450, lon=10.8550, bearing=200, tol=1.0),
    "hoodriver": dict(lat=45.7190, lon=-121.5000, bearing=90, tol=1.0),
    # harbours: coastline / hills in assets/harbors.json (keep origin + bearing in sync with areas.js)
    "ocean": dict(lat=36.0, lon=-125.0, bearing=0, tol=0.3, level=0.0),
    "sydney": dict(lat=-33.8545, lon=151.2340, bearing=265, tol=0.3, level=0.0),
    "goldengate": dict(lat=37.8280, lon=-122.4480, bearing=252, tol=0.3, level=0.0),
    # race: keep course (geo m, x north / z east) in sync with areas.js AREAS.r2ak.race.gates
    "r2ak": dict(lat=50.1367, lon=-125.3533, bearing=0, tol=1.0, level=0.0, race=dict(
        course=[(-2100, 1900), (-900, 300), (700, -500), (1300, -2100), (2250, -2250)],
        width=[900, 560, 380, 300],  # channel half-width per leg (geo m): Juan de Fuca → Tongass Narrows
        # real checkpoint (lat, lon, compass heading of the route through it, paste radius geo m)
        vignettes=[(48.1160, -122.7420, 330, 900), (48.4105, -123.3900, 315, 850), (50.1367, -125.3533, 340, 800),
                   (52.1600, -128.1330, 345, 750), (55.3370, -131.6470, 315, 750)])),
}
OFFLINE = False
HARBORS = json.loads((ROOT / "assets" / "harbors.json").read_text()) if (ROOT / "assets" / "harbors.json").exists() else {}
# name: (half geo m, pixels, zoom, water clamp m) - as export_sim_dem.py
LEVELS = {"near": (1600, 1024, 14, -0.2), "mid": (8000, 1024, 12, -1.0), "far": (40000, 512, 10, None)}


def geo_to_latlon(a, x, z):
    B = np.radians(a["bearing"])
    east = x * np.sin(B) + z * np.sin(B + np.pi / 2)
    north = x * np.cos(B) + z * np.cos(B + np.pi / 2)
    lat = a["lat"] + np.degrees(north / R_EARTH)
    lon = a["lon"] + np.degrees(east / (R_EARTH * np.cos(np.radians(a["lat"]))))
    return lat, lon


def merc(lat, lon, z):
    n = 2 ** z * 256
    x = (lon + 180) / 360 * n
    s = np.sin(np.radians(lat))
    y = (0.5 - np.log((1 + s) / (1 - s)) / (4 * np.pi)) * n
    return x, y


def tile(raw, z, x, y):
    p = raw / str(z) / str(x) / f"{y}.png"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(URL.format(z=z, x=x, y=y), headers={"User-Agent": "foil-lab-dem-bake"})
        p.write_bytes(urllib.request.urlopen(req, timeout=60).read())
    a = np.asarray(Image.open(io.BytesIO(p.read_bytes())).convert("RGB")).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def sample(raw, lat, lon, z):
    X, Y = merc(lat, lon, z)
    tx0, tx1 = int(np.floor(X.min() / 256)), int(np.floor(X.max() / 256))
    ty0, ty1 = int(np.floor(Y.min() / 256)), int(np.floor(Y.max() / 256))
    mos = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            mos[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(raw, z, tx, ty)
    print(f"    z{z}: {(tx1 - tx0 + 1) * (ty1 - ty0 + 1)} tiles")
    return ndi.map_coordinates(mos, [Y - ty0 * 256 - 0.5, X - tx0 * 256 - 0.5], order=1, mode="nearest")


def _noise(gx, gz, seed, lo=300.0, hi=4000.0):
    """Smooth deterministic fBm in about [-1, 1]: cubic value noise on world-fixed lattices (same at every level)."""
    rng = np.random.default_rng(seed)
    acc, tot, lam = np.zeros_like(gx), 0.0, hi
    while lam >= lo * 0.999:
        m = int(130000 / lam) + 4
        grid = rng.uniform(-1, 1, (m, m))
        acc += lam ** 0.5 * ndi.map_coordinates(grid, [gz / lam + m / 2, gx / lam + m / 2], order=3, mode="wrap")
        tot += lam ** 0.5
        lam /= 2
    return np.clip(acc / tot * 2.2, -1, 1)


def race_height(a, raw, gx, gz, z):
    """r2ak composite heights (m above sea) on the geo grid gx, gz."""
    R = a["race"]
    P = np.array(R["course"], float)
    d = np.full(gx.shape, np.inf)
    ws, wn = np.zeros(gx.shape), np.zeros(gx.shape)
    for i in range(len(P) - 1):
        (ax, az), (bx, bz) = P[i], P[i + 1]
        ux, uz = bx - ax, bz - az
        t = np.clip(((gx - ax) * ux + (gz - az) * uz) / (ux * ux + uz * uz), 0, 1)
        di = np.hypot(gx - ax - ux * t, gz - az - uz * t)
        d = np.minimum(d, di)
        k = np.exp(-di / 500.0)  # soft blend of the leg widths (no seams where the nearest leg changes)
        ws, wn = ws + k * R["width"][i], wn + k
    w = ws / np.maximum(wn, 1e-300)
    w[wn < 1e-300] = R["width"][-1]
    n1, n2, n3 = _noise(gx, gz, 1), _noise(gx, gz, 2, 150, 1500), _noise(gx, gz, 3, 800, 9000)
    shore = w * (1 + 0.35 * n1)
    land = 1100 * np.tanh(((d - shore) * 0.45 * (0.75 + 0.25 * n2) + 12 + 380 * np.clip(n3, 0, 1) * np.clip((d - shore) / 900, 0, 1)) / 1100)
    h = np.where(d < shore, np.maximum(-30 * (1 - d / shore), -30) - 2, land)
    if not OFFLINE:  # paste the real checkpoints
        for i, (lat0, lon0, real, r) in enumerate(R["vignettes"]):
            cx, cz = P[i]
            dirs = [P[j] - P[i] if j > i else P[i] - P[j] for j in (i - 1, i + 1) if 0 <= j < len(P)]
            v = sum(q / np.hypot(*q) for q in dirs)
            frame = np.degrees(np.arctan2(v[1], v[0]))  # compass heading of the course legs through the gate
            wt = np.clip((r - np.hypot(gx - cx, gz - cz)) / (0.45 * r), 0, 1)
            wt = wt * wt * (3 - 2 * wt)
            m = wt > 0
            if not m.any():
                continue
            lat, lon = geo_to_latlon(dict(lat=lat0, lon=lon0, bearing=real - frame), gx[m] - cx, gz[m] - cz)
            h[m] = h[m] * (1 - wt[m]) + sample(raw / f"cp{i}", lat, lon, z) * wt[m]
    cw = np.maximum(0.4 * w, 140)  # always-navigable channel down the course
    t = np.clip((d - cw) / (0.6 * cw), 0, 1)
    return h * t + np.minimum(h, -6) * (1 - t)


def latlon_to_geo(a, lat, lon):
    north = np.radians(np.asarray(lat) - a["lat"]) * R_EARTH
    east = np.radians(np.asarray(lon) - a["lon"]) * R_EARTH * np.cos(np.radians(a["lat"]))
    B = np.radians(a["bearing"])
    return east * np.sin(B) + north * np.cos(B), east * np.sin(B + np.pi / 2) + north * np.cos(B + np.pi / 2)


def harbor_height(a, H, gx, gz, px):
    """Procedural harbour heights (m above sea) on the geo grid gx, gz (rows run along +z, columns along +x)."""
    n = gx.shape[0]
    half = -gx[0, 0] + px / 2
    water = np.full((n, n), H.get("base", "land") == "water")
    for op in H.get("ops", []):  # polygons in order: later ones paint over earlier ones
        pts = [latlon_to_geo(a, la, lo) for la, lo in op["p"]]
        img = Image.new("L", (n, n), 0)
        ImageDraw.Draw(img).polygon([((x + half) / px - 0.5, (z + half) / px - 0.5) for x, z in pts], fill=1)
        m = np.asarray(img, bool)
        water = np.where(m, op["t"] == "water", water)
    dl = ndi.distance_transform_edt(~water) * px  # land: distance from the water
    dw = ndi.distance_transform_edt(water) * px   # water: distance from the land
    base = H.get("baseH", 20.0)
    n1, n2 = _noise(gx, gz, 11, 120, 1200), _noise(gx, gz, 12, 400, 4000)
    land = 0.8 + np.minimum(dl * 0.05, 3.0) + base * np.clip((dl - 40) / 700, 0, 1) * (0.7 + 0.3 * n2) + 2.0 * n1 * np.clip(dl / 100, 0, 1)
    for lat, lon, h, r, *e in H.get("hills", []):
        x0, z0 = latlon_to_geo(a, lat, lon)
        k = e[0] if e else 2.0
        land = land + h * np.exp(-(np.hypot(gx - x0, gz - z0) / r) ** k) * np.clip(dl / 60, 0, 1)
    sea = -np.minimum(0.5 + dw * 0.04, 25.0)
    return np.where(water, sea, land)


def bake(aid, raw):
    a = AREAS[aid]
    OUT.mkdir(parents=True, exist_ok=True)
    level = a.get("level")
    harb = HARBORS.get(aid)
    for name, (half, n, z, wclamp) in LEVELS.items():
        px = 2 * half / n
        c = -half + (np.arange(n) + 0.5) * px
        gx, gz = np.meshgrid(c, c)  # rows run along +z
        lat, lon = geo_to_latlon(a, gx, gz)
        if harb is not None:
            h = harbor_height(a, harb, gx, gz, px)
        else:
            h = race_height(a, raw, gx, gz, z) if "race" in a else sample(raw, lat, lon, z)
        ci = n // 2
        if level is None:  # lake level = median DEM height in ~100 m around the origin (near level)
            r = max(1, int(100 / px))
            level = float(np.median(h[ci - r:ci + r, ci - r:ci + r]))
            print(f"  lake level {level:.2f} m")
        h = h - level
        lab, _ = ndi.label(h <= a["tol"])
        seeds = [(ci, ci)]
        if "race" in a:  # every gate (rows run along +z, columns along +x)
            seeds = [(int((cz + half) / px), int((cx + half) / px)) for cx, cz in a["race"]["course"]]
        ids = {lab[r, c] for r, c in seeds if 0 <= r < n and 0 <= c < n and lab[r, c]}
        water = np.isin(lab, list(ids)) if ids else np.zeros_like(h, bool)
        hh = np.where(water, wclamp if wclamp is not None else np.minimum(h, 0.0), np.maximum(h, 0.0))
        v = np.clip(np.round((hh + 200.0) * 10.0), 0, 65535).astype(np.int64)
        rgb = np.stack([v >> 8, v & 255, np.where(water, 255, 0)], -1).astype(np.uint8)
        Image.fromarray(rgb, "RGB").save(OUT / f"{aid}-{name}.png", optimize=True)
        msg = f"  {name}: {n}px @ {px:.1f} m/px, water {water.mean() * 100:.1f}%, land max {hh.max():.0f} m"
        if name == "near" and "race" not in a:  # world capsule ±400 m along x, r 250 (world = geo * 0.7) must be open water
            cap = (np.abs(gx) <= 400 / 0.7 + 250 / 0.7) & (np.hypot(np.maximum(np.abs(gx) - 400 / 0.7, 0), gz) <= 250 / 0.7)
            msg += f", capsule water {water[cap].mean() * 100:.1f}%"
        print(msg)


if __name__ == "__main__":
    OFFLINE = "--offline" in sys.argv
    args = [x for x in sys.argv[1:] if x != "--offline"]
    raw_dir = Path(args[0])
    for aid in (args[1:] or AREAS):
        if aid in HARBORS:
            OFFLINE = True
        print(aid)
        bake(aid, raw_dir / aid)
