"""Resample CDABlenderProject's aerial ortho textures into the Foil Lab sim's terrain frame.

Reads from C:\\Users\\Grant\\Desktop\\CDABlenderProject\\data\\processed:
  core_texture.png, regional_texture.png, far_texture.png (+ *_meta.json)
And uses assets/cda-near.png, cda-mid.png water flags to dilate dry-land colors across
shoreline water pixels so bilinear filtering never bleeds satellite-water blue onto dry land.

Outputs:
  assets/baked/cda-near-albedo.jpg  (2048x2048, geo half = 1600 m)
  assets/baked/cda-mid-albedo.jpg   (2048x2048, geo half = 8000 m)
"""
import sys
import json
import time
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

Image.MAX_IMAGE_PIXELS = None

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
OUT = ASSETS / "baked"
CDA_ROOT = Path(r"C:\Users\Grant\Desktop\CDABlenderProject")

sys.path.insert(0, str(CDA_ROOT / "pipeline"))
from geo import Geo, load_config  # noqa: E402

GEO_ORIGIN = (47.67251, -116.80418)
R_EARTH = 6371000.0
B = np.radians(100.0)


def geo_to_latlon(x, z):
    east = x * np.sin(B) + z * np.sin(B + np.pi / 2)
    north = x * np.cos(B) + z * np.cos(B + np.pi / 2)
    lat = GEO_ORIGIN[0] + np.degrees(north / R_EARTH)
    lon = GEO_ORIGIN[1] + np.degrees(east / (R_EARTH * np.cos(np.radians(GEO_ORIGIN[0]))))
    return lat, lon


def load_tier_tex(proc, name):
    meta_p = proc / f"{name}_meta.json"
    tex_p = proc / f"{name}_texture.png"
    if not meta_p.exists() or not tex_p.exists():
        return None
    meta = json.loads(meta_p.read_text(encoding="utf-8"))
    img = np.asarray(Image.open(tex_p).convert("RGB"))
    return {"name": name, "meta": meta, "img": img}


def sample_tier_rgb(tier, E, N):
    m = tier["meta"]
    img = tier["img"]
    th, tw = img.shape[:2]
    x0, y1, W, H = float(m["x0"]), float(m["y1"]), float(m["W"]), float(m["H"])
    fx = (E - x0) / W * tw - 0.5
    fy = (y1 - N) / H * th - 0.5
    inside = (fx >= 0.0) & (fx <= tw - 1.0) & (fy >= 0.0) & (fy <= th - 1.0)
    out = np.zeros(E.shape + (3,), dtype=np.float32)
    if np.any(inside):
        coords = np.stack([fy[inside], fx[inside]], axis=0)
        for ch in range(3):
            out[inside, ch] = ndi.map_coordinates(img[..., ch], coords, order=1, mode="nearest")
    return out, inside


def sample_water_mask(half_m, res, dem_files):
    c = -half_m + (np.arange(res) + 0.5) * (2.0 * half_m / res)
    gx, gz = np.meshgrid(c, c)
    water = np.zeros((res, res), dtype=bool)
    assigned = np.zeros((res, res), dtype=bool)
    for lv_half, fname in dem_files:
        rgb = np.asarray(Image.open(ASSETS / fname).convert("RGB"))
        dh, dw = rgb.shape[:2]
        px = (2.0 * lv_half) / dw
        m = (~assigned) & (np.abs(gx) <= lv_half) & (np.abs(gz) <= lv_half)
        if not np.any(m):
            continue
        fx = np.clip((gx[m] + lv_half) / px - 0.5, 0.0, dw - 1.0001)
        fz = np.clip((gz[m] + lv_half) / px - 0.5, 0.0, dh - 1.0001)
        wf = (rgb[..., 2] > 127).astype(np.float32)
        val = ndi.map_coordinates(wf, [fz, fx], order=1, mode="nearest")
        water[m] = val >= 0.40
        assigned |= m
    return water


def harmonize_albedo(rgb_f32):
    # Gentle PBR albedo normalization: lift deep shadows slightly and compress blown-out roof whites
    # so aerial ortho sits naturally under Three.js directional sun + AgX tone mapping.
    x = np.clip(rgb_f32 / 255.0, 0.0, 1.0)
    # Soft highlight roll-off above 0.72 and gentle shadow floor lift
    x = np.where(x > 0.72, 0.72 + (x - 0.72) * 0.55, x)
    x = x * 0.90 + 0.035
    # Slight saturation boost (+10%) to avoid washed-out aerial look
    lum = 0.2126 * x[..., 0:1] + 0.7152 * x[..., 1:2] + 0.0722 * x[..., 2:3]
    x = np.clip(lum + (x - lum) * 1.10, 0.0, 1.0)
    return np.round(x * 255.0).astype(np.uint8)


def bake_ortho(name, half_m, res, geo, tiers, dem_files, out_path):
    t0 = time.perf_counter()
    c = -half_m + (np.arange(res) + 0.5) * (2.0 * half_m / res)
    gx, gz = np.meshgrid(c, c)
    lat, lon = geo_to_latlon(gx, gz)
    E, N = geo.lonlat_to_local(lon, lat)
    E = np.asarray(E, dtype=np.float64)
    N = np.asarray(N, dtype=np.float64)

    rgb = np.zeros((res, res, 3), dtype=np.float32)
    covered = np.zeros((res, res), dtype=bool)
    for tier in tiers:
        if tier is None:
            continue
        t_rgb, inside = sample_tier_rgb(tier, E, N)
        # Skip unfilled black border pixels inside a tier
        valid = inside & (t_rgb.sum(axis=-1) > 6.0)
        take = (~covered) & valid
        rgb[take] = t_rgb[take]
        covered |= take

    # Fill uncovered corners with muted PNW forest green
    if not np.all(covered):
        rgb[~covered] = np.array([58.0, 74.0, 48.0], dtype=np.float32)

    # Dilate dry-land pixels into water pixels (eroding 2 px inside shore too so shallow satellite-water tint never bleeds onto beaches)
    water = sample_water_mask(half_m, res, dem_files)
    blue_water = (rgb[..., 2] > rgb[..., 0] + 18.0) & (rgb[..., 2] > rgb[..., 1] + 6.0)
    mask_dilate = ndi.binary_dilation(water, iterations=3) | blue_water
    if np.any(~mask_dilate) and np.any(mask_dilate):
        dist, indices = ndi.distance_transform_edt(mask_dilate, return_indices=True)
        near_shore = mask_dilate & (dist <= 32.0)
        rgb[near_shore] = rgb[indices[0][near_shore], indices[1][near_shore]]
        # Far open water fallback color (neutral dark silt)
        far_w = mask_dilate & (~near_shore)
        rgb[far_w] = np.array([48.0, 56.0, 44.0], dtype=np.float32)

    out_u8 = harmonize_albedo(rgb)
    Image.fromarray(out_u8, "RGB").save(out_path, format="JPEG", quality=88, optimize=True)
    print(f"  {name}: {res}x{res} @ {2*half_m/res:.2f} m/px, covered {covered.mean()*100:.1f}%, saved {out_path.name} ({out_path.stat().st_size//1024} KB) in {time.perf_counter()-t0:.2f}s")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cfg = load_config(CDA_ROOT / "config.json")
    geo = Geo(cfg)
    proc = CDA_ROOT / "data" / "processed"
    core = load_tier_tex(proc, "core")
    regional = load_tier_tex(proc, "regional")
    far = load_tier_tex(proc, "far")
    dem_files = [(1600.0, "cda-near.png"), (8000.0, "cda-mid.png"), (40000.0, "cda-far.png")]

    print("Baking aerial ortho ground textures from CDABlenderProject...")
    bake_ortho("near-albedo", 1600.0, 2048, geo, [core, regional], dem_files, OUT / "cda-near-albedo.jpg")
    bake_ortho("mid-albedo", 8000.0, 2048, geo, [core, regional, far], dem_files, OUT / "cda-mid-albedo.jpg")


if __name__ == "__main__":
    main()
