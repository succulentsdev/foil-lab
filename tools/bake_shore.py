"""Pre-bake terrain.js's 1024x1024 shore SDF and beach field into static binary assets.

Outputs:
  assets/baked/shore-field.png  (1024x1024 RGBA8 PNG: R=offshore m, G=sand cover, B=inland m, A=beachShore)
  assets/baked/shore-sdf.bin    (1024x1024 int16 LE, d * 16.0 clamped to [-2047, 2047] m)
"""
from pathlib import Path
import time
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
OUT = ASSETS / "baked"

WORLD_SCALE = 0.7
LEVELS = [
    ("near", 1600, "cda-near.png"),
    ("mid", 8000, "cda-mid.png"),
    ("far", 40000, "cda-far.png"),
]
SHORE_FIELD = {"cx": 700.0, "cz": -100.0, "size": 4096.0, "res": 1024}
WIDEN = 1.35  # LOOK.nicBeach.widen


def clamp(v, a, b):
    return np.minimum(np.maximum(v, a), b)


def smooth(a, b, v):
    t = clamp((v - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def box(v, a, b, f):
    return smooth(a - f, a + f, v) * (1.0 - smooth(b - f, b + f, v))


def hash2(ix, iz):
    ix = ix.astype(np.int32)
    iz = iz.astype(np.int32)
    # Match JS Math.imul 32-bit signed overflow arithmetic
    h = (ix * np.int64(374761393) + iz * np.int64(668265263)) & 0xFFFFFFFF
    h = np.where(h >= 0x80000000, h - 0x100000000, h)
    t = (h ^ ((h & 0xFFFFFFFF) >> 13)) * np.int64(1274126177)
    t = t & 0xFFFFFFFF
    t = t ^ (t >> 16)
    return (t & 0xFFFFFFFF).astype(np.float64) / 4294967296.0


def vnoise(x, z):
    ix = np.floor(x)
    iz = np.floor(z)
    fx = x - ix
    fz = z - iz
    u = fx * fx * (3.0 - 2.0 * fx)
    v = fz * fz * (3.0 - 2.0 * fz)
    a = hash2(ix, iz)
    b = hash2(ix + 1, iz)
    c = hash2(ix, iz + 1)
    d = hash2(ix + 1, iz + 1)
    return (a + (b - a) * u) * (1.0 - v) + (c + (d - c) * u) * v


def beach_shore(x, z):
    return box(x, 70.0, 962.0, 16.0) * smooth(-452.0, -402.0, z) * (1.0 - smooth(-140.0, -110.0, z))


def sand_width(x, z):
    w = np.where(
        z < -300.0,
        6.0 + 12.0 * smooth(-360.0, -290.0, z),
        np.where(
            x < 200.0,
            24.0,
            np.where(
                x < 600.0,
                24.0 + (14.0 - 24.0) * smooth(200.0, 340.0, x),
                np.where(
                    x < 870.0,
                    14.0 + (17.0 - 14.0) * smooth(600.0, 680.0, x),
                    17.0 + (9.0 - 17.0) * smooth(870.0, 950.0, x),
                ),
            ),
        ),
    )
    w = np.where((z >= -300.0) & (x < 870.0), w * WIDEN, w)
    return w * (0.85 + 0.3 * vnoise(x / 55.0 + 3.1, z / 55.0))


def box_blur_2pass(arr, radius=6):
    # Exact 2-pass 13-texel clamped box blur matching terrain.js buildBeachField
    out = arr.copy()
    k = 2 * radius + 1
    for _ in range(2):
        pad_r = np.pad(out, ((0, 0), (radius, radius)), mode="edge")
        csum_r = np.cumsum(np.pad(pad_r, ((0, 0), (1, 0)), mode="constant"), axis=1)
        tmp = (csum_r[:, k:] - csum_r[:, :-k]) / k
        pad_c = np.pad(tmp, ((radius, radius), (0, 0)), mode="edge")
        csum_c = np.cumsum(np.pad(pad_c, ((1, 0), (0, 0)), mode="constant"), axis=0)
        out = (csum_c[k:, :] - csum_c[:-k, :]) / k
    return out


def main():
    t0 = time.perf_counter()
    OUT.mkdir(parents=True, exist_ok=True)

    levels = []
    for name, geo_half, fname in LEVELS:
        rgb = np.asarray(Image.open(ASSETS / fname).convert("RGB"))
        h_px, w_px = rgb.shape[:2]
        wf = (rgb[..., 2] > 127).astype(np.float64)
        half = geo_half * WORLD_SCALE
        px = (2.0 * half) / w_px
        levels.append({"name": name, "half": half, "w": w_px, "h": h_px, "px": px, "wf": wf})

    N = SHORE_FIELD["res"]
    size = SHORE_FIELD["size"]
    texel = size / N
    xs = SHORE_FIELD["cx"] - size / 2.0 + (np.arange(N) + 0.5) * texel
    zs = SHORE_FIELD["cz"] - size / 2.0 + (np.arange(N) + 0.5) * texel
    gx, gz = np.meshgrid(xs, zs)

    wf_grid = np.zeros((N, N), dtype=np.float64)
    assigned = np.zeros((N, N), dtype=bool)
    for lv in levels:
        mask = (~assigned) & (np.abs(gx) <= lv["half"]) & (np.abs(gz) <= lv["half"])
        if not np.any(mask):
            continue
        fx = np.clip((gx[mask] + lv["half"]) / lv["px"] - 0.5, 0.0, lv["w"] - 1.0001)
        fz = np.clip((gz[mask] + lv["half"]) / lv["px"] - 0.5, 0.0, lv["h"] - 1.0001)
        ix = fx.astype(np.int32)
        iz = fz.astype(np.int32)
        tx = fx - ix
        tz = fz - iz
        wf = lv["wf"]
        val = (
            (wf[iz, ix] * (1.0 - tx) + wf[iz, ix + 1] * tx) * (1.0 - tz)
            + (wf[iz + 1, ix] * (1.0 - tx) + wf[iz + 1, ix + 1] * tx) * tz
        )
        wf_grid[mask] = val
        assigned |= mask

    wet = wf_grid >= 0.5
    to_land = ndi.distance_transform_edt(wet)
    to_water = ndi.distance_transform_edt(~wet)
    sdf = np.where(wet, (to_land - 0.5) * texel, -(to_water - 0.5) * texel)
    sdf = np.minimum(sdf, 1e5)

    # Gradients for beachShore / sandWidth projection
    sdf_px_r = np.concatenate([sdf[:, 1:], sdf[:, -1:]], axis=1)
    sdf_px_l = np.concatenate([sdf[:, :1], sdf[:, :-1]], axis=1)
    sdf_pz_d = np.concatenate([sdf[1:, :], sdf[-1:, :]], axis=0)
    sdf_pz_u = np.concatenate([sdf[:1, :], sdf[:-1, :]], axis=0)
    grad_x = sdf_px_r - sdf_px_l
    grad_z = sdf_pz_d - sdf_pz_u
    gl = np.hypot(grad_x, grad_z)
    gl = np.where(gl > 0, gl, 1.0)

    in_band = np.abs(sdf) <= 700.0
    sx = np.where(in_band, gx - (grad_x / gl) * sdf, 0.0)
    sz = np.where(in_band, gz - (grad_z / gl) * sdf, 0.0)
    b_shore = np.where(in_band, beach_shore(sx, sz), 0.0)
    sand_w = np.where(in_band & (b_shore > 0.0), sand_width(sx, sz), 0.0)

    b_blur = clamp(box_blur_2pass(b_shore, radius=6), 0.0, 1.0)
    g_cov = np.where(sdf > 0.0, b_blur, b_blur * (1.0 - smooth(sand_w - 2.5, sand_w + 2.5, -sdf)))

    rgba = np.zeros((N, N, 4), dtype=np.uint8)
    rgba[..., 0] = np.where(sdf > 0.0, clamp(np.round(sdf), 0.0, 255.0), 0.0).astype(np.uint8)
    rgba[..., 1] = np.round(g_cov * 255.0).astype(np.uint8)
    rgba[..., 2] = np.where(sdf > 0.0, 0.0, clamp(np.round(-sdf), 0.0, 255.0)).astype(np.uint8)
    rgba[..., 3] = np.round(b_blur * 255.0).astype(np.uint8)

    png_path = OUT / "shore-field.png"
    bin_path = OUT / "shore-sdf.bin"
    Image.fromarray(rgba, "RGBA").save(png_path, optimize=False)

    sdf_i16 = np.round(clamp(sdf, -2047.0, 2047.0) * 16.0).astype("<i2")
    bin_path.write_bytes(sdf_i16.tobytes())

    # Sanity check coordinates
    def probe(label, wx, wz):
        ix = int(np.clip(round((wx - SHORE_FIELD["cx"]) / texel + N / 2 - 0.5), 0, N - 1))
        iz = int(np.clip(round((wz - SHORE_FIELD["cz"]) / texel + N / 2 - 0.5), 0, N - 1))
        print(f"  probe {label:16s} ({wx:5.0f}, {wz:5.0f}) -> sdf={sdf[iz, ix]:7.2f} m, R={rgba[iz, ix, 0]:3d}, G={rgba[iz, ix, 1]:3d}, B={rgba[iz, ix, 2]:3d}, A={rgba[iz, ix, 3]:3d}")

    print(f"Baked shore field in {time.perf_counter() - t0:.2f}s -> {png_path.name} ({png_path.stat().st_size} B), {bin_path.name} ({bin_path.stat().st_size} B)")
    probe("NIC Beach", 286, -253)
    probe("Lab Mooring", 361, -130)
    probe("Resort Spit", 1023, -178)
    probe("Tubbs Hill", 750, 200)


if __name__ == "__main__":
    main()
