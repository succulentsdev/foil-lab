"""Procedural ILCA 7 / Laser Dinghy (bpy).
1 unit = 1 m, +X bow, -X stern, +Y port, +Z up, Z = 0 static waterline.

Dimensions matching FoilLab & ILCA class rules:
  LOA = 4.19 m, Beam = 1.39 m, Hull Depth = 0.40 m (keel -0.12 m .. bow crown +0.28 m),
  Draft = 0.92 m, Unstayed Mast = 6.45 m.

Run standalone or via BoatPipeline:
  python3 Tools/BoatPipeline/boat_pipeline.py build laser-dinghy
"""
from __future__ import annotations

import math
import os
import sys
from pathlib import Path

import bpy
import numpy as np

_HERE = str(Path(__file__).resolve().parent)
BOAT_BLENDER_DIR = os.environ.get("BOAT_BLENDER_DIR") or str(Path(__file__).resolve().parents[1] / "blender")
for _d in (BOAT_BLENDER_DIR, _HERE):
    if _d not in sys.path:
        sys.path.insert(0, _d)

import boat_cad  # noqa: E402


LOA = 4.19
X_STERN = -LOA / 2.0  # -2.095
X_BOW = LOA / 2.0     # +2.095

# PCHIP stations over u in [-1 (stern), +1 (bow)]
U_TBL = [-1.00, -0.80, -0.50, -0.20, 0.05, 0.35, 0.65, 0.85, 0.96, 1.00]
HB_TBL = list(zip(U_TBL, [0.47, 0.56, 0.655, 0.695, 0.692, 0.63, 0.48, 0.30, 0.12, 0.006]))
KEEL_TBL = list(zip(U_TBL, [-0.03, -0.075, -0.105, -0.118, -0.120, -0.110, -0.075, -0.015, 0.07, 0.19]))
SHEER_TBL = list(zip(U_TBL, [0.195, 0.202, 0.212, 0.222, 0.232, 0.244, 0.256, 0.264, 0.268, 0.270]))
CHINE_FRAC_TBL = list(zip(U_TBL, [0.86, 0.87, 0.88, 0.89, 0.89, 0.87, 0.83, 0.76, 0.66, 0.55]))
CROWN_TBL = list(zip(U_TBL, [0.015, 0.018, 0.020, 0.022, 0.025, 0.028, 0.025, 0.018, 0.012, 0.010]))

SPEC_PIVOTS_GLTF = {
    "Pivot_Mast": [0.75, 0.28, 0.0],
    "Pivot_Rudder": [-2.1201, 0.22, 0.0],
    "Pivot_Centerboard": [0.3017, 0.0, 0.0],
    "Pivot_Boom": [0.70, 0.78, 0.0],
}


def tube_along(
    pts: list[tuple[float, float, float]] | list[np.ndarray],
    radii: float | list[float],
    n_rad: int = 12,
    cap_start: bool = True,
    cap_end: bool = True,
) -> tuple[list[tuple[float, float, float]], list[tuple[int, ...]], list[tuple[float, float]]]:
    P = [np.asarray(p, dtype=float) for p in pts]
    if isinstance(radii, (int, float)):
        r_arr = [float(radii)] * len(P)
    elif len(radii) == len(P):
        r_arr = [float(r) for r in radii]
    else:
        r_arr = [float(v) for v in np.interp(np.linspace(0.0, 1.0, len(P)), np.linspace(0.0, 1.0, len(radii)), radii)]
    rings = []
    for i, p in enumerate(P):
        if i == 0:
            tan = P[1] - P[0]
        elif i == len(P) - 1:
            tan = P[-1] - P[-2]
        else:
            tan = P[i + 1] - P[i - 1]
        tan = tan / max(float(np.linalg.norm(tan)), 1e-9)
        up = np.array([0.0, 0.0, 1.0]) if abs(tan[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
        side = np.cross(up, tan)
        side = side / max(float(np.linalg.norm(side)), 1e-9)
        ortho = np.cross(tan, side)
        r = r_arr[i]
        ring = []
        for k in range(n_rad):
            a = 2.0 * math.pi * k / n_rad
            pt = p + side * (r * math.cos(a)) + ortho * (r * math.sin(a))
            ring.append((float(pt[0]), float(pt[1]), float(pt[2])))
        rings.append(ring)
    verts, faces, uvs, _ = boat_cad.loft_rings(rings, close_ring=True, cap_start=cap_start, cap_end=cap_end)
    return verts, faces, uvs


def merge_parts(
    parts: list[tuple[list[tuple[float, float, float]], list[tuple[int, ...]], list[tuple[float, float]], int]],
) -> tuple[list[tuple[float, float, float]], list[tuple[int, ...]], list[tuple[float, float]], list[int]]:
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, ...]] = []
    uvs: list[tuple[float, float]] = []
    mat_idx: list[int] = []
    for pv, pf, puv, mi in parts:
        off = len(verts)
        verts.extend(pv)
        uvs.extend(puv)
        for f in pf:
            faces.append(tuple(idx + off for idx in f))
            mat_idx.append(mi)
    return verts, faces, uvs, mat_idx


def build_laser_hull(mats: dict[str, bpy.types.Material], parent: bpy.types.Object) -> bpy.types.Object:
    """Watertight Bruce Kirby ILCA/Laser hull with gunwale flange lip, crowned decks & enclosed cockpit tub."""
    n_u = 168
    n_out = 18  # 0 (keel) .. 17 (outer gunwale flange lip)
    n_in = 18   # 18 (flange top) .. 35 (centerline deck / cockpit sole)
    h_cnt = n_out + n_in  # 36
    ring_len = 2 * h_cnt - 2  # 70

    us = np.linspace(-1.0, 1.0, n_u)
    rings: list[list[tuple[float, float, float]]] = []
    u_uvs: list[float] = []

    for u in us:
        x = float(u * 0.5 * LOA)
        hb = max(0.005, boat_cad.pchip_interp(HB_TBL, float(u)))
        zk = boat_cad.pchip_interp(KEEL_TBL, float(u))
        zs = max(zk + 0.025, boat_cad.pchip_interp(SHEER_TBL, float(u)))
        cf = float(np.clip(boat_cad.pchip_interp(CHINE_FRAC_TBL, float(u)), 0.50, 0.95))
        cr = max(0.0, boat_cad.pchip_interp(CROWN_TBL, float(u)))
        zc = zk + 0.42 * (zs - zk)

        # Classic soft-chined dinghy bottom: subtle V forward, gently rounded bilge, flared topsides
        flank_flare = max(0.012, min(0.022, 0.03 * hb))  # protruding gunwale roll lip
        port_out: list[tuple[float, float]] = []
        for k in range(n_out):
            s = k / (n_out - 1)
            if s <= 0.55:
                t = s / 0.55
                y = (hb * cf) * (t ** 0.88)
                z = zk + (zc - zk) * (t ** 1.65)
            elif s <= 0.90:
                t = (s - 0.55) / 0.35
                y = (hb * cf) + ((hb - flank_flare * 0.4) - hb * cf) * (t ** 0.92)
                z = zc + (zs - 0.016 - zc) * t
            else:
                # Rolled Laser hull-deck gunwale flange lip protruding outward slightly to hb
                t = (s - 0.90) / 0.10
                y = (hb - flank_flare * 0.4) + flank_flare * 0.4 * math.sin(math.pi * 0.5 * t)
                z = (zs - 0.016) + 0.016 * t
            port_out.append((y, z))

        # Enclosed self-draining cockpit tub: x in [-1.56, -0.22], width y_cockpit ~ 0.31 m
        cockpit_blend = 0.0
        if -1.58 < x < -0.18:
            b_aft = float(np.clip((x - (-1.58)) / 0.08, 0.0, 1.0))
            b_fwd = float(np.clip(((-0.18) - x) / 0.08, 0.0, 1.0))
            cockpit_blend = min(b_aft, b_fwd)

        sole_z = max(zk + 0.115, 0.015)
        port_in: list[tuple[float, float]] = []
        for k in range(1, n_in + 1):
            t = k / n_in  # 0 (gunwale outer lip) -> 1 (CL y=0)
            y = hb * (1.0 - t)
            # Crowned foredeck / aft deck
            z_deck = zs + cr * math.sin(math.pi * 0.5 * t)
            # Recessed circular mast-step cup around x=0.75, y<0.07
            d_mast = math.hypot(x - 0.75, y)
            if d_mast < 0.095:
                z_deck = max(zk + 0.14, z_deck - 0.045 * (0.5 * (1.0 + math.cos(math.pi * d_mast / 0.095))))

            if cockpit_blend > 0.0:
                # Wide Laser hike-out side deck (outer ~54% of half-beam) then drop smoothly into cockpit tub
                cockpit_w = 0.31
                shoulder_t = max(0.35, 1.0 - cockpit_w / max(hb, 0.40))
                if t <= shoulder_t:
                    sd_u = t / shoulder_t
                    z_cockpit = zs + 0.022 * math.sin(math.pi * 0.5 * sd_u)
                elif t <= shoulder_t + 0.11:
                    wt = (t - shoulder_t) / 0.11
                    z_cockpit = (zs + 0.020) * (1.0 - wt) + sole_z * wt
                else:
                    # Flat non-skid cockpit floor (slight center drain ridge)
                    z_cockpit = sole_z + 0.005 * (1.0 - (t - shoulder_t))
                z = z_deck * (1.0 - cockpit_blend) + z_cockpit * cockpit_blend
            else:
                z = z_deck

            z = max(z, zk + 0.012 if u > 0.96 else zk + 0.022)
            port_in.append((y, z))

        port_out[0] = (0.0, port_out[0][1])
        port_in[-1] = (0.0, port_in[-1][1])

        port_half = port_out + port_in
        stbd_half = [(-y, z) for (y, z) in reversed(port_half)][1:-1]
        sec = port_half + stbd_half
        rings.append([(x, y, z) for (y, z) in sec])
        u_uvs.append(0.5 * (float(u) + 1.0))

    verts: list[tuple[float, float, float]] = []
    uvs: list[tuple[float, float]] = []
    faces: list[tuple[int, ...]] = []
    mat_idx: list[int] = []  # 0=Hull_Gelcoat, 1=Gunwale_Trim_Red, 2=Deck_Nonskid

    for i, ring in enumerate(rings):
        u_uv = u_uvs[i]
        for j, p in enumerate(ring):
            verts.append(p)
            uvs.append((u_uv, j / ring_len))

    for i in range(n_u - 1):
        x_val = float(us[i] * 0.5 * LOA)
        for j in range(ring_len):
            a = i * ring_len + j
            b = i * ring_len + (j + 1) % ring_len
            faces.append((a, b, b + ring_len, a + ring_len))
            p_j = j if j < h_cnt else (ring_len - j)
            if p_j in (13, 14):
                mat_idx.append(1)  # Classic red ILCA speed/boot band below gunwale
            elif -1.56 <= x_val <= -0.20 and p_j >= 26:
                mat_idx.append(2)  # Matte non-skid cockpit tub
            elif p_j in (18, 19, 20, 21, 22, 23, 24, 25):
                mat_idx.append(2)  # Textured side/foredeck non-skid
            else:
                mat_idx.append(0)

    def _cap_ring_strips(ring_start: int, reverse: bool) -> None:
        for k in range(16):
            q = (ring_start + k, ring_start + 35 - k, ring_start + 34 - k, ring_start + k + 1)
            faces.append(tuple(reversed(q)) if reverse else q)
            mat_idx.append(0)
        q_pc = (ring_start + 16, ring_start + 19, ring_start + 18, ring_start + 17)
        faces.append(tuple(reversed(q_pc)) if reverse else q_pc)
        mat_idx.append(0)
        stbd_top = [35] + list(range(36, 52))
        stbd_bot = [0] + list(range(69, 53, -1))
        for k in range(16):
            q = (ring_start + stbd_bot[k], ring_start + stbd_bot[k + 1], ring_start + stbd_top[k + 1], ring_start + stbd_top[k])
            faces.append(tuple(reversed(q)) if reverse else q)
            mat_idx.append(0)
        q_sc = (ring_start + 54, ring_start + 53, ring_start + 52, ring_start + 51)
        faces.append(tuple(reversed(q_sc)) if reverse else q_sc)
        mat_idx.append(0)

    _cap_ring_strips(0, reverse=False)
    _cap_ring_strips((n_u - 1) * ring_len, reverse=True)

    ob = boat_cad.new_mesh_obj(
        "Hull",
        verts,
        faces,
        uvs=uvs,
        mats=[mats["hull"], mats["stripe"], mats["nonskid"]],
        mat_idx=mat_idx,
        parent=parent,
        sharp_deg=35.0,
    )
    ob.data.polygons.foreach_set("use_smooth", [True] * len(ob.data.polygons))
    ob.data.update()
    boat_cad.fix_normals_and_volume(ob)
    return ob


def build_deck_gear(mats: dict[str, bpy.types.Material], parent: bpy.types.Object) -> None:
    """Laser padded hiking strap, transom traveler bridle, mainsheet swivel block, and control cleats."""
    parts = []
    # Centerline padded webbing hiking strap inside cockpit
    hv, hf, huv = tube_along([(-1.42, 0.0, 0.03), (-0.85, 0.0, 0.08), (-0.28, 0.0, 0.035)], [0.022, 0.030, 0.022], n_rad=10)
    parts.append((hv, hf, huv, 0))
    # Mainsheet swivel turret & block on aft face of cockpit forward wall
    mv, mf, muv = tube_along([(-0.34, 0.0, 0.02), (-0.34, 0.0, 0.14)], [0.032, 0.026], n_rad=10)
    parts.append((mv, mf, muv, 0))
    # Daggerboard slot lip gasket on bridgedeck (x in [0.02, 0.56])
    for sy in (-0.022, 0.022):
        sv, sf, suv = tube_along([(0.04, sy, 0.258), (0.54, sy, 0.268)], 0.008, n_rad=6)
        parts.append((sv, sf, suv, 0))
    # Aft deck transom traveler bridle & fairlead cleats
    tv, tf, tuv = tube_along([(-2.04, -0.38, 0.215), (-2.04, 0.0, 0.30), (-2.04, 0.38, 0.215)], 0.007, n_rad=6)
    parts.append((tv, tf, tuv, 1))
    # Vang/Cunningham/Outhaul cam cleat deck plate behind mast step
    cv, cf, cuv = tube_along([(0.56, -0.14, 0.268), (0.56, 0.14, 0.268)], 0.014, n_rad=8)
    parts.append((cv, cf, cuv, 0))
    # Bow stainless painter / grab loop at stem
    bv, bf, buv = tube_along([(2.05, -0.02, 0.275), (2.09, 0.0, 0.295), (2.05, 0.02, 0.275)], 0.007, n_rad=6)
    parts.append((bv, bf, buv, 1))

    dv, df, duv, dmi = merge_parts(parts)
    boat_cad.new_mesh_obj("DeckGear", dv, df, uvs=duv, mats=[mats["grip"], mats["metal"]], mat_idx=dmi, parent=parent)


def build_appendages(
    mats: dict[str, bpy.types.Material],
    pivots: dict[str, bpy.types.Object],
) -> None:
    """ILCA white fiberglass daggerboard (draft 0.92 m) and transom-hung rudder + black tiller."""
    piv_cb = pivots["Pivot_Centerboard"]
    cb = boat_cad.build_swept_foil(
        "Centerboard_Blade",
        [(0.02, 0.0, 0.33), (0.0, 0.0, -0.35), (-0.03, 0.0, -0.92)],
        [0.34, 0.31, 0.23],
        [0.10, 0.10, 0.09],
        le_fraction=0.35,
        n_chord=24,
        mat=mats["hull"],
        collection="Appendages",
    )
    cb.parent = piv_cb

    # Daggerboard top grip stopper block
    hv, hf, huv = tube_along([(0.02, -0.07, 0.335), (0.02, 0.07, 0.335)], 0.022, n_rad=14)
    hb = boat_cad.new_mesh_obj("Centerboard_Cap", hv, hf, uvs=huv, mats=[mats["stripe"]], parent=piv_cb)
    hb.parent = piv_cb

    # Transom rudder under Pivot_Rudder at (-2.1201, 0.0, 0.22)
    piv_rud = pivots["Pivot_Rudder"]
    rud = boat_cad.build_swept_foil(
        "Rudder_Blade",
        [(-0.04, 0.0, 0.12), (-0.05, 0.0, -0.78)],
        [0.24, 0.17],
        [0.10, 0.09],
        le_fraction=0.35,
        n_chord=24,
        mat=mats["hull"],
        collection="Appendages",
    )
    rud.parent = piv_rud

    # Rudder cheeks, pintles, straight black aluminum tiller + centered extension along cockpit CL
    rparts = []
    # Cheek stock cheeks port/stbd
    for sy in (-0.022, 0.022):
        cv, cf, cuv = tube_along([(0.01, sy, 0.0), (-0.06, sy, 0.12)], [0.032, 0.030], n_rad=12)
        rparts.append((cv, cf, cuv, 0))
    # Pintle pins onto transom
    for pz in (-0.02, 0.07):
        pv, pf, puv = tube_along([(0.03, 0.0, pz), (-0.01, 0.0, pz)], 0.012, n_rad=12)
        rparts.append((pv, pf, puv, 1))
    # Tiller forward under traveler (passes near z=+0.05..+0.07 over stern deck)
    tv, tf, tuv = tube_along([(-0.04, 0.0, 0.11), (0.55, 0.0, 0.06), (1.12, 0.0, 0.07)], [0.018, 0.016, 0.015], n_rad=12)
    rparts.append((tv, tf, tuv, 0))
    # Hinged black tiller extension resting symmetrically along cockpit CL
    ev, ef, euv = tube_along([(1.12, 0.0, 0.07), (1.76, 0.0, 0.085)], 0.010, n_rad=12)
    rparts.append((ev, ef, euv, 0))

    rv, rf, ruv, rmi = merge_parts(rparts)
    rh = boat_cad.new_mesh_obj("Rudder_Head", rv, rf, uvs=ruv, mats=[mats["grip"], mats["metal"]], mat_idx=rmi, parent=piv_rud)
    rh.parent = piv_rud


def build_rig(
    mats: dict[str, bpy.types.Material],
    pivots: dict[str, bpy.types.Object],
) -> None:
    """Unstayed 6.45 m ILCA 7 two-piece aluminum/carbon mast, boom & kicker/vang."""
    piv_mast = pivots["Pivot_Mast"]
    mast_h = 6.32
    rake_rad = math.radians(2.2)

    # Lower anodized section (0..2.95 m, radius 0.032 m) + upper tapered section (2.95..6.32 m)
    m_pts = []
    m_rads = []
    for i in range(28):
        t = i / 27.0
        dz = t * mast_h
        dx = -math.sin(rake_rad) * dz
        m_pts.append((dx, 0.0, dz))
        r = 0.032 if dz <= 2.95 else (0.030 - 0.013 * ((dz - 2.95) / (mast_h - 2.95)))
        m_rads.append(r)
    mv, mf, muv = tube_along(m_pts, m_rads, n_rad=24)
    # Gooseneck & lower mast joint collar
    jv, jf, juv = tube_along([(0.0, 0.0, 2.90), (-math.sin(rake_rad) * 3.00, 0.0, 3.00)], 0.035, n_rad=20)
    all_v, all_f, all_uv, all_mi = merge_parts([(mv, mf, muv, 0), (jv, jf, juv, 1)])
    mast_ob = boat_cad.new_mesh_obj("Mast", all_v, all_f, uvs=all_uv, mats=[mats["spar"], mats["grip"]], mat_idx=all_mi, parent=piv_mast)
    mast_ob.parent = piv_mast

    # Boom under Pivot_Boom at (0.70, 0.0, 0.78) + diagonal kicker/vang strut to mast base
    piv_boom = pivots["Pivot_Boom"]
    bv, bf, buv = tube_along([(0.0, 0.0, 0.0), (-2.74, 0.0, -0.02)], [0.030, 0.025], n_rad=20)
    kv, kf, kuv = tube_along([(-0.02, 0.0, -0.34), (-0.78, 0.0, -0.02)], 0.013, n_rad=8)
    bov, bof, bouv, bomi = merge_parts([(bv, bf, buv, 0), (kv, kf, kuv, 1)])
    boom_ob = boat_cad.new_mesh_obj("Boom", bov, bof, uvs=bouv, mats=[mats["spar"], mats["grip"]], mat_idx=bomi, parent=piv_boom)
    boom_ob.parent = piv_boom


def main() -> None:
    out_blend = None
    if "--" in sys.argv:
        tail = sys.argv[sys.argv.index("--") + 1:]
        if tail:
            out_blend = os.path.abspath(tail[0])
    if out_blend is None:
        out_blend = str(Path(__file__).resolve().parents[1] / "workspace" / "laser-dinghy" / "master.blend")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"

    mats = {
        "hull": boat_cad.mat_gelcoat("Hull_Gelcoat", (0.95, 0.96, 0.97), rough=0.14, coat=0.85),
        "stripe": boat_cad.mat_gelcoat("Hull_Stripe_Red", (0.68, 0.08, 0.06), rough=0.18, coat=0.80),
        "nonskid": boat_cad.mat_nonskid_deck("Deck_Nonskid", (0.86, 0.87, 0.89), rough=0.78),
        "spar": boat_cad.mat_metal("Anodized_Spar", (0.76, 0.78, 0.81), rough=0.28, metallic=0.88),
        "grip": boat_cad.mat_nonskid_deck("Black_Hardware", (0.04, 0.04, 0.045), rough=0.82),
        "metal": boat_cad.mat_metal("Stainless_Fittings", (0.80, 0.82, 0.85), rough=0.22),
    }

    root = bpy.data.objects.new("LaserDinghy", None)
    scn.collection.objects.link(root)

    piv_list = boat_cad.place_pivots(SPEC_PIVOTS_GLTF, parent=root, loa=LOA)
    pivots = {p.name: p for p in piv_list}

    build_laser_hull(mats, root)
    build_deck_gear(mats, root)
    build_appendages(mats, pivots)
    build_rig(mats, pivots)

    os.makedirs(os.path.dirname(out_blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend, compress=True)
    print(f"built laser-dinghy -> {out_blend}", flush=True)


main()
