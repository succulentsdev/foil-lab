"""Bake extra sailing areas (areas.js) into the sim's heightmap format from public DEM tiles.

  python -I tools/bake_area_dem.py RAW_DIR [area ...]

Source: AWS Terrain Tiles (Mapzen "terrarium" PNG, public, no key):
  https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png   h = R*256 + G + B/256 - 32768
  (USGS 3DEP / NED in the US, SRTM elsewhere, bathymetry in the sea). Tiles are cached under RAW_DIR/<area>/.

Output (same format as CDABlenderProject/pipeline/export_sim_dem.py for cda-*.png):
  assets/areas/<id>-near|mid|far.png, frame = areas.js origin/bearing, pixel (i, j) centre =
  (-half + (i+.5)*px, -half + (j+.5)*px), R*256+G = (h - lakeLevel + 200) * 10, B > 127 = water.
Water = flood fill from the origin through pixels within `tol` m of the lake level sampled at the origin
(hydro-flattened lakes/rivers in the DEM), so other basins and low fields stay land.
"""
import io
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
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
    "hoodriver": dict(lat=45.6760, lon=-121.8960, bearing=60, tol=1.0),
}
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


def bake(aid, raw):
    a = AREAS[aid]
    OUT.mkdir(parents=True, exist_ok=True)
    level = a.get("level")
    for name, (half, n, z, wclamp) in LEVELS.items():
        px = 2 * half / n
        c = -half + (np.arange(n) + 0.5) * px
        gx, gz = np.meshgrid(c, c)  # rows run along +z
        lat, lon = geo_to_latlon(a, gx, gz)
        h = sample(raw, lat, lon, z)
        ci = n // 2
        if level is None:  # lake level = median DEM height in ~100 m around the origin (near level)
            r = max(1, int(100 / px))
            level = float(np.median(h[ci - r:ci + r, ci - r:ci + r]))
            print(f"  lake level {level:.2f} m")
        h = h - level
        lab, _ = ndi.label(h <= a["tol"])
        seed = lab[ci, ci]
        water = (lab == seed) if seed else np.zeros_like(h, bool)
        hh = np.where(water, wclamp if wclamp is not None else np.minimum(h, 0.0), np.maximum(h, 0.0))
        v = np.clip(np.round((hh + 200.0) * 10.0), 0, 65535).astype(np.int64)
        rgb = np.stack([v >> 8, v & 255, np.where(water, 255, 0)], -1).astype(np.uint8)
        Image.fromarray(rgb, "RGB").save(OUT / f"{aid}-{name}.png", optimize=True)
        msg = f"  {name}: {n}px @ {px:.1f} m/px, water {water.mean() * 100:.1f}%, land max {hh.max():.0f} m"
        if name == "near":  # world capsule ±400 m along x, r 250 (world = geo * 0.7) must be open water
            cap = (np.abs(gx) <= 400 / 0.7 + 250 / 0.7) & (np.hypot(np.maximum(np.abs(gx) - 400 / 0.7, 0), gz) <= 250 / 0.7)
            msg += f", capsule water {water[cap].mean() * 100:.1f}%"
        print(msg)


if __name__ == "__main__":
    raw_dir = Path(sys.argv[1])
    for aid in (sys.argv[2:] or AREAS):
        print(aid)
        bake(aid, raw_dir / aid)
