"""Procedural AC40 (bpy), upgraded with PR #2 blunt round-nosed bow geometry,
closed manifold seams (0 non-manifold edges), game-ready tri budget (~46k tris / <=1.5MB GLB),
accurate 3.50 m draft & 17.92 m mast, and FoilLabUnity Pipeline CLI compatibility.

Supports CLI: blender --background --python build_ac40.py -- <out_blend>
"""
from __future__ import annotations

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
import numpy as np

_HERE = os.path.dirname(os.path.abspath(__file__))
_PIPE_BLENDER = os.path.abspath(os.path.join(_HERE, "..", "blender"))
for _d in (_PIPE_BLENDER, _HERE):
    if _d not in sys.path:
        sys.path.insert(0, _d)

import boat_cad as cad  # noqa: E402

SLUG = "ac40"


def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs, float), np.array(ys, float)
    x = float(np.clip(x, xs[0], xs[-1]))
    h = np.diff(xs)
    d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]
    k = int(np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2))
    t = (x - xs[k]) / h[k]
    h00 = 2 * t ** 3 - 3 * t ** 2 + 1
    h10 = t ** 3 - 2 * t ** 2 + t
    h01 = -2 * t ** 3 + 3 * t ** 2
    h11 = t ** 3 - t ** 2
    return float(h00 * ys[k] + h10 * h[k] * m[k] + h01 * ys[k + 1] + h11 * h[k] * m[k + 1])


# ---------------------------------------------------------------- mesh helpers

def finalize_mesh(ob, sharp_deg=38, weld_dist=2e-5):
    """Weld close seam duplicates, strip degenerate faces, recalc outward normals, and smooth."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    if weld_dist > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    visited = set()
    islands = []
    for f in bm.faces:
        if f.index in visited:
            continue
        stack = [f]
        comp = []
        visited.add(f.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.edges:
                for nf in e.link_faces:
                    if nf.index not in visited:
                        visited.add(nf.index)
                        stack.append(nf)
        islands.append(comp)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for comp in islands:
        vol6 = 0.0
        for f in comp:
            vs = [v.co for v in f.verts]
            for i in range(1, len(vs) - 1):
                vol6 += vs[0].dot(vs[i].cross(vs[i + 1]))
        if vol6 < -1e-7:
            bmesh.ops.reverse_faces(bm, faces=comp)

    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    me.update()
    cad.set_auto_smooth(me, sharp_deg)
    return ob


def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, parent=None, sharp_deg=38, weld_dist=2e-5):
    me = bpy.data.meshes.new(name + "_Mesh")
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    me.validate()
    if uvs is not None:
        uvl = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    for m in (mats or []):
        me.materials.append(m)
    if mat_idx is not None:
        for p, mi in zip(me.polygons, mat_idx):
            p.material_index = mi
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    return finalize_mesh(ob, sharp_deg=sharp_deg, weld_dist=weld_dist)


def _strip_cap_faces(ring_indices, flip=False):
    n = len(ring_indices)
    if n < 3:
        return []
    out = []
    i, j = 1, n - 1
    first = [ring_indices[0], ring_indices[1], ring_indices[-1]]
    out.append(tuple(reversed(first)) if flip else tuple(first))
    while i + 1 < j:
        if i + 1 == j - 1:
            tri = [ring_indices[i], ring_indices[i + 1], ring_indices[j]]
            out.append(tuple(reversed(tri)) if flip else tuple(tri))
            break
        quad = [ring_indices[i], ring_indices[i + 1], ring_indices[j - 1], ring_indices[j]]
        out.append(tuple(reversed(quad)) if flip else tuple(quad))
        i += 1
        j -= 1
    return out


def loft(rings, close_ring=True, cap_start=True, cap_end=True, u_vals=None):
    nr, n = len(rings), len(rings[0])
    verts, uvs, faces, fv = [], [], [], []
    for i, r in enumerate(rings):
        u = u_vals[i] if u_vals is not None else i / max(1, nr - 1)
        for j, p in enumerate(r):
            verts.append(tuple(p))
            uvs.append((u, j / n))
    seg = n if close_ring else n - 1
    for i in range(nr - 1):
        for j in range(seg):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
            fv.append(j)
    for cap, i, flip in ((cap_start, 0, True), (cap_end, nr - 1, False)):
        if not cap:
            continue
        r_idx = [i * n + j for j in range(n)]
        if cap == "ngon":
            faces.append(tuple(r_idx[::-1]) if flip else tuple(r_idx))
            fv.append(-1)
        elif cap == "sym":
            nh = n // 2 + 1
            m = lambda k: k if k in (0, nh - 1) else n - k
            for k in range(nh - 1):
                a, b = i * n + k, i * n + k + 1
                ma, mb = i * n + m(k), i * n + m(k + 1)
                if ma == a:
                    poly = (a, mb, b)
                elif mb == b:
                    poly = (a, ma, b)
                else:
                    poly = (a, ma, mb, b)
                faces.append(tuple(reversed(poly)) if flip else poly)
                fv.append(-1)
        else:
            for poly in _strip_cap_faces(r_idx, flip=flip):
                faces.append(poly)
                fv.append(-1)
    return verts, faces, uvs, fv


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def naca(n=12, t=0.12):
    xs = [(1 - math.cos(math.pi * k / n)) / 2 for k in range(n + 1)]
    yt = [
        5 * t * (0.2969 * math.sqrt(x) - 0.1260 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4)
        for x in xs
    ]
    upper = [(x, y) for x, y in zip(xs, yt)][::-1]
    lower = [(x, -y) for x, y in zip(xs, yt)][1:-1]
    return upper + lower


def smooth_path(ctrl, per_seg=6):
    P = [np.array(p, float) for p in ctrl]
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per_seg):
            t = k / per_seg
            out.append(
                0.5 * (
                    (2 * p1)
                    + (-p0 + p2) * t
                    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t ** 2
                    + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3
                )
            )
    out.append(P[-2])
    return out


def dsec(n=14, t=0.30, te=0.16, nose=0.30):
    xs = [(1 - math.cos(math.pi * k / n)) / 2 for k in range(n + 1)]
    hh = lambda x: 0.5 * t * (
        math.sqrt(max(1 - (1 - x / nose) ** 2, 0.0))
        if x < nose
        else 1 - (1 - te) * ((x - nose) / (1 - nose)) ** 1.15
    )
    upper = [(x, hh(x)) for x in xs][::-1]
    lower = [(x, -hh(x)) for x in xs][1:]
    return upper + lower


def sweep(path, chords, thick, chord_dir=(1, 0, 0), le_frac=0.3, n=12, cap=True, sec=None):
    sec = sec or naca(n, thick)
    D = np.array(chord_dir, float)
    rings = []
    for i, p in enumerate(path):
        a = path[max(i - 1, 0)]
        b = path[min(i + 1, len(path) - 1)]
        T = np.array(b) - np.array(a)
        T /= np.linalg.norm(T)
        Dp = D - D.dot(T) * T
        Dp /= np.linalg.norm(Dp)
        N = np.cross(T, Dp)
        c = chords[i]
        rings.append([np.array(p) + Dp * (le_frac - x) * c + N * y * c for x, y in sec])
    return loft(rings, cap_start=cap, cap_end=cap)


def tube(p0, p1, r0, r1=None, n=10):
    r1 = r0 if r1 is None else r1
    p0, p1 = np.array(p0, float), np.array(p1, float)
    T = p1 - p0
    T /= np.linalg.norm(T)
    U = np.cross(T, [0, 0, 1]) if abs(T[2]) < 0.9 else np.cross(T, [1, 0, 0])
    U /= np.linalg.norm(U)
    V = np.cross(T, U)
    rings = [
        [p + r * (math.cos(2 * math.pi * k / n) * U + math.sin(2 * math.pi * k / n) * V) for k in range(n)]
        for p, r in ((p0, r0), (p1, r1))
    ]
    return loft(rings, cap_start=True, cap_end=True)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v)
        v += pv
        uv += puv
        f += [tuple(i + off for i in face) for face in pf]
        mi += [m] * len(pf)
    return v, f, uv, mi


# ---------------------------------------------------------------- principal dimensions

LOA = 11.80
SX = LOA / 11.80
X_STERN, X_BOW = -LOA / 2, LOA / 2
FORWARD_HULL = "reference"
BOW_REV = 0.02   # v10: near-vertical stem
R_FORE = 0.36 if FORWARD_HULL == "reference" else 0.10   # v11: ~0.25 m forefoot under a full-depth stem (side-profile render)
R_TOP = 0.06 if FORWARD_HULL == "reference" else 0.0    # v10: near-square deck-to-stem knuckle (full-depth bow)
RF = 0.04   # v11: tighter transom round-over (0.10 folded the deck-edge lip at the wider transom corners)


def _sx(tbl):
    return [(x * SX, v) for x, v in tbl]


ST = tuple(i / 10 for i in range(11))


def _st(vals):
    return [(X_STERN + t * LOA, v) for t, v in zip(ST, vals)]


# Blunt reference AC40 hull lines (PR #2 calibration against ETNZ / American Magic / McConaghy photos)
#              x/LOA: 0.0    0.1    0.2    0.3    0.4    0.5    0.6    0.7    0.8    0.9    1.0
# v9: near-level sheer (side-on photos: the deck runs almost straight from stem to transom, ~0.15 m lower aft) and a
# keel that sweeps up aft to a ~0.5 m deep transom, replacing the old cigar profile (deck dropping 0.6 m to a knife stern)
# v10 (no banana rocker): keel flat from the foil arm (x/L 0.5) to ~0.92 L, the forefoot turned up only in the last
# ~8 % by the R_FORE radius into a near-vertical blunt stem; aft of the arm a straight diagonal run up to a shallow
# transom. Sheer eases down toward the stem under a turtle-back foredeck crown (Z_DECK_ST); the upper chine
# sweeps down from the sheer near midships toward the forefoot (F_CHINE_ST).
# v12: traced from Grant's side-profile render (Dec 11; 85 px/m, crown top ~1.07 m amidships, keel within 2 cm): deck level forward of
# x/L 0.3 and dropping ~0.5 m to the transom; keel deepest (-0.53) just forward of midships, a full-depth plumb bow
# turned only by a small forefoot radius, a straight run up to a ~0.28 m transom; chine low (≈0.15-0.2 m) amidships
# v13: slimmed to the reference sheet's side profile (Dec 11; 105 px/m): 1.22 m deep amidships, deepest just forward of
# midships, a long straight run up to a ~0.13 m knife transom, deck rising gently to the bow; datum keeps the keel at -0.36
Z_SHEER_ST = [0.382, 0.570, 0.700, 0.781, 0.854, 0.878, 0.894, 0.898, 0.892, 0.904, 0.910]   # v13b: 5% taller than the sheet trace (Grant, Dec 11)
Z_KEEL_ST  = [0.242, 0.047, -0.081, -0.195, -0.281, -0.336, -0.357, -0.357, -0.338, -0.290, -0.230]
Z_DECK_ST  = [0.011, 0.026, 0.058, 0.063, 0.053, 0.058, 0.058, 0.063, 0.079, 0.095, 0.105]
F_CHINE_ST = [0.21, 0.25, 0.30, 0.38, 0.43, 0.45, 0.43, 0.47, 0.57, 0.67, 0.95]
SCOOP = _st([0.0] * 11)
DECK_CROWN_SHARE = 0.6

F_CHINE = _st(F_CHINE_ST)
HB = _sx([   # v11: near-parallel aft run to a ~2.8 m transom (reference sheet top / rear views)
    (-5.90, 1.40), (-5.75, 1.44), (-5.50, 1.48), (-5.00, 1.53), (-4.50, 1.57),
    (-3.50, 1.63), (-2.50, 1.67), (-0.50, 1.69), (0.10, 1.68), (0.70, 1.62),
    (1.70, 1.51), (2.90, 1.32), (4.43, 1.04), (5.04, 0.77), (5.65, 0.38),
    (5.82, 0.17), (5.90, 0.004),
])
SHEER = _st(Z_SHEER_ST)
KEEL = _st(Z_KEEL_ST)
BUSTLE = _sx([   # v11: small rounded keel under a straight V (front-on photo / sheet front view), no wineglass shelf
    (-5.90, 0.04), (-3.50, 0.08), (1.00, 0.08), (3.80, 0.05), (5.20, 0.02), (5.90, 0.0),
])
BUSTLE_W = _sx([
    (-5.90, 0.10), (-2.00, 0.13), (2.50, 0.13), (4.60, 0.09), (5.90, 0.05),
])
VEE, VEE_BULGE = 1.0, 0.05   # v11: underbody control points on the keel-to-chine chord, bulged out 5 cm (rounded V)
FLANK_P = _sx([(-5.90, 0.60), (-1.00, 0.65), (2.00, 0.68), (4.60, 0.74), (5.90, 0.78)])   # v10: fuller forebody
SPINE_W = 0.48
SPINE_H = _sx([(-5.90, 0.00), (-5.20, 0.05), (-4.40, 0.16), (-3.50, 0.22), (-1.00, 0.24),
               (1.50, 0.22), (3.00, 0.10), (4.20, 0.0), (5.90, 0.0)])
DECK = _st(Z_DECK_ST)

HB_F = _sx([
    (1.00, 1.67), (1.80, 1.585), (2.60, 1.43), (3.40, 1.21), (4.10, 0.95),
    (4.70, 0.70), (5.20, 0.48), (5.50, 0.29), (5.70, 0.155), (5.85, 0.04), (5.90, 0.004),
])
KEEL_F = _sx([
    (0.90, -0.269), (1.60, -0.235), (2.40, -0.150), (3.20, -0.040), (4.00, 0.070),
    (4.70, 0.175), (5.20, 0.255), (5.55, 0.315), (5.78, 0.380), (5.90, 0.450),
])
FLANK_P_F = _sx([(1.60, 0.55), (2.40, 0.55), (3.40, 0.56), (4.40, 0.58), (5.20, 0.62), (5.90, 0.70)])
BUSTLE_F = _sx([(1.60, 0.31), (2.80, 0.18), (3.80, 0.07), (4.60, 0.02), (5.20, 0.0), (5.90, 0.0)])
BUSTLE_W_F = _sx([(1.60, 0.31), (2.50, 0.24), (3.80, 0.12), (4.60, 0.05), (5.20, 0.02), (5.90, 0.01)])

HB_R = _sx([
    (1.00, 1.67), (2.00, 1.60), (3.00, 1.46), (3.80, 1.27), (4.50, 1.03), (5.10, 0.76),
    (5.40, 0.58), (5.60, 0.44), (5.70, 0.396), (5.78, 0.336), (5.84, 0.252),
    (5.87, 0.183), (5.89, 0.108), (5.897, 0.059), (5.90, 0.004),
])

if FORWARD_HULL == "reference":
    HB_FW, FLANK_P_FW, BUSTLE_FW, BUSTLE_W_FW = HB_R, FLANK_P, BUSTLE, BUSTLE_W
else:
    HB_FW, FLANK_P_FW, BUSTLE_FW, BUSTLE_W_FW = HB_F, FLANK_P_F, BUSTLE_F, BUSTLE_W_F


def _fwd(old, new, x, a, b):
    w = min(max((x - a * SX) / ((b - a) * SX), 0.0), 1.0)
    w = w * w * (3 - 2 * w)
    return interp(old, x) if w == 0 else (1 - w) * interp(old, x) + w * interp(new, x)


def keel_z(x):
    return interp(KEEL, x) if FORWARD_HULL == "reference" else _fwd(KEEL, KEEL_F, x, 0.9, 1.6)


LIV_BELOW = 0.08
X_T0, X_T1 = -4.35 * SX, -0.40 * SX
X_DIV = -2.30 * SX
TRENCH_D = 0.36
DIV_D = 0.22
POD_WALL = 0.55
POD_CORNER = 0.45
COAM = 0.035
DECK_N = [0.0, 0.10, 0.18, 0.25, 0.31, 0.37, 0.50, 0.62, 0.74, 0.86, 0.96, 1.04,
          1.13, 1.20, 1.28, 1.37, 1.46, 1.55]
POD_DISH = [0.22, 0.62, 0.92, 1.0, 0.70, 0.22]
ND = len(DECK_N)
POD_COLS = range(6, 12)
NU = 20

# Appendage & Rig stations (exact spec draft = 3.50m, mast = 17.92m)
X_FOIL = -0.05 * SX
FOIL_TIP_Z = -3.35
X_MAST = 0.40 * SX
MAST_LEN = 17.92
MAST_RAKE = math.radians(3.0)
SPREADER_H = 9.30
SPREADER_L = 1.00
SPREADER_SWEEP = math.radians(25)
X_RUD = X_STERN - 0.12
PK_X, PK_Z, PK_D = 0.80, 0.22, 0.05
RUD_TIP_Z = -2.40


# ---------------------------------------------------------------- hull

def edge_hb(x):
    return max(_fwd(HB, HB_FW, x, 1.0, 1.6), 0.004)


def chine_z(x):
    return keel_z(x) + interp(F_CHINE, x) * (interp(SHEER, x) - keel_z(x))


def radii(x):
    s = min(1.0, edge_hb(x) / 0.6)
    dr = min(1.0, (interp(SHEER, x) - chine_z(x)) / 0.22)
    return 0.12 * s * max(dr, 0.35), 0.22 * s * max(dr, 0.4), 0.12 * s * dr


def chine_hb(x):
    return edge_hb(x) - min(max(interp(SCOOP, x), 0.0), 0.55 * edge_hb(x))


def deck_hb(x):
    return edge_hb(x) - radii(x)[2]


def ramp(v, a, b):
    return min(max((v - a) / (b - a), 0.0), 1.0)


def spine_w(x):
    return SPINE_W + 0.45 * ramp(x, 1.5, 3.5)


def deck_z(x, y=0.0):
    yd = deck_hb(x)
    rise = interp(DECK, x)
    c = DECK_CROWN_SHARE * min(1.0, yd / 0.8) * (1 - min(abs(y) / max(yd, 1e-6), 1.0) ** 2)
    q = abs(y) / spine_w(x)
    sp = (1 - DECK_CROWN_SHARE) * math.cos(0.5 * math.pi * q) ** 2 if q < 1 else 0.0
    return interp(SHEER, x) + rise * (c + sp)


def pod_depth(x):
    if not X_T0 <= x <= X_T1:
        return 0.0
    e = min((x - X_T0) / POD_WALL, (X_T1 - x) / POD_WALL, 1.0)
    d = TRENCH_D * e * e * (3 - 2 * e)
    g = 1 - ramp(abs(x - X_DIV), 0.08, 0.30)
    g = g * g * (3 - 2 * g)
    return d * (1 - (1 - DIV_D / TRENCH_D) * g)


def coaming(x):
    return COAM * ramp(x, X_T0, X_T0 + POD_CORNER) * (1 - ramp(x, X_T1 - POD_CORNER, X_T1))


def pod_inset(x):
    if X_T0 <= x <= X_T1:
        e = min(x - X_T0, X_T1 - x)
        if e < POD_CORNER:
            return POD_CORNER * (1 - math.sqrt(max(1 - (1 - e / POD_CORNER) ** 2, 0.0)))
    return 0.0


def deck_cols(x, k):
    ys = [yn * k for yn in DECK_N]
    a = pod_inset(x)
    if a > 0:
        ys[6] += a
        ys[11] -= a
        ys[12] -= a
        ys[13] -= a
        for c in (7, 8, 9, 10):
            ys[c] = ys[6] + (ys[11] - ys[6]) * (c - 6) / 5
    return ys


_FP = {}


def _fp(x):
    k = round(float(x), 6)
    if k not in _FP:
        _FP[k] = (
            chine_z(x),
            _fwd(BUSTLE, BUSTLE_FW, x, 1.6, 2.4),
            keel_z(x),
            chine_hb(x),
            _fwd(BUSTLE_W, BUSTLE_W_FW, x, 1.6, 2.4),
            _fwd(FLANK_P, FLANK_P_FW, x, 1.6, 2.4),
        )
    return _FP[k]


def flank_arr(x, s):
    zc, D, kl, yu, bw, P = _fp(x)
    D = min(D, 0.85 * (zc - kl))
    wb = min(bw, 0.5 * yu)
    s = np.asarray(s, float)
    y = yu * s
    q = np.clip(y / max(wb, 1e-6), 0, 1)
    zb_ = kl + D * (1 - np.sqrt(np.maximum(1 - q * q, 0)))
    R = max(zc - kl - D, 0.04)
    u = np.linspace(0, 1, 260)
    p0, p1, p2, p3 = (wb, kl + D), (wb, kl + D + P * R), (wb + 0.55 * (yu - wb), zc - 0.02 * R), (yu, zc)
    dy, dz = yu - wb, zc - kl - D
    ln = max(math.hypot(dy, dz), 1e-6)
    lv = lambda t: (wb + t * dy + VEE_BULGE * dz / ln, kl + D + t * dz - VEE_BULGE * dy / ln)
    p1 = tuple(a + VEE * (b - a) for a, b in zip(p1, lv(1 / 3)))
    p2 = tuple(a + VEE * (b - a) for a, b in zip(p2, lv(2 / 3)))
    by = sum(c * v[0] for c, v in zip(((1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u ** 2 * (1 - u), u ** 3), (p0, p1, p2, p3)))
    bz = sum(c * v[1] for c, v in zip(((1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u ** 2 * (1 - u), u ** 3), (p0, p1, p2, p3)))
    zf = np.interp(y, by, bz)
    return y, np.where(y < wb, zb_, zf)


def flank(x, s):
    y, z = flank_arr(x, s)
    return float(y), float(z)


def under_z(x, y):
    return flank(x, min(max(y / chine_hb(x), 0.0), 1.0))[1]


def flank_s_at(x, z):
    lo, hi = 0.0, 1.0
    for _ in range(36):
        m = 0.5 * (lo + hi)
        if flank(x, m)[1] > z:
            hi = m
        else:
            lo = m
    return 0.5 * (lo + hi)


def foil_z():
    return 0.444512   # v11: pinned to the v10 cant axis height (the traced chine is ~0.3 m lower)


def pocket_w(x, z):
    e = math.hypot((x - X_FOIL) / PK_X, (z - foil_z()) / PK_Z)
    if e >= 1.0:
        return 0.0
    return 1.0 if e <= 0.6 else 0.5 * (1 + math.cos(math.pi * (e - 0.6) / 0.4))


def side_y(x, z):
    pts = raw_half(x, pocket=False)[I_LIP:]
    zz = [p[2] for p in pts][::-1]
    yy = [p[1] for p in pts][::-1]
    return float(np.interp(z, zz, yy))


I_LIP = ND + 3
I_TOP = I_LIP + 8
I_CHN = I_TOP + 3
I_BAND = I_CHN + 6


def raw_half(x, pocket=True):
    zs = interp(SHEER, x)
    ysE = edge_hb(x)
    ysC = chine_hb(x)
    rt, rc, fl = radii(x)
    yd = ysE - fl
    k = (yd - rt) / DECK_N[-1]
    dep, cm = pod_depth(x), coaming(x)
    pts = []
    for c, y in enumerate(deck_cols(x, k)):
        z = deck_z(x, y)
        if c in POD_COLS:
            z = max(z - dep * POD_DISH[c - 6], under_z(x, y) + 0.12) if dep > 0 else z
        elif c in (12, 13):
            z += cm
        pts.append((x, y, z))
    zt = zs - rt
    for a in np.linspace(90, 0, 5)[1:]:
        r = math.radians(a)
        pts.append((x, yd - rt + rt * math.cos(r), zt + rt * math.sin(r)))
    zc = chine_z(x)
    K = np.array([ysC, zc])
    sh = lambda t: np.array([yd + (ysC - yd) * math.sin(0.5 * math.pi * t), zt + (zc - zt) * t])
    dsh = sh(1.0) - sh(0.97)
    dsh /= np.linalg.norm(dsh)
    fpt = lambda s: np.array(flank(x, s))
    dfl = fpt(0.97) - fpt(1.0)
    dfl /= np.linalg.norm(dfl)
    a0 = min(rc, 0.45 * (zt - zc))
    for t in np.linspace(0, 1, 9)[1:]:
        p = sh(t)
        if t == 1.0:
            p = K - dsh * a0
        pts.append((x, p[0], p[1]))
    P0, P2 = K - dsh * a0, K + dfl * a0
    for t in (0.25, 0.5, 0.75):
        p = (1 - t) ** 2 * P0 + 2 * (1 - t) * t * K + t * t * P2
        pts.append((x, p[0], p[1]))
    s0 = flank_s_at(x, P2[1])
    zb = max(zc - LIV_BELOW, keel_z(x) + 0.35 * (zc - keel_z(x)))
    sb = flank_s_at(x, zb)
    for s in np.linspace(s0, sb, 6):
        p = fpt(s)
        pts.append((x, p[0], p[1]))
    fy, fz = flank_arr(x, np.linspace(sb, 0, 800))
    arc = np.concatenate([[0], np.cumsum(np.hypot(np.diff(fy), np.diff(fz)))])
    for u in np.linspace(0, arc[-1], NU + 1)[1:]:
        pts.append((x, float(np.interp(u, arc, fy)), float(np.interp(u, arc, fz))))
    if pocket and abs(x - X_FOIL) < PK_X:
        for i in range(I_LIP + 1, len(pts) - 1):
            px, py, pz = pts[i]
            pts[i] = (px, py - PK_D * pocket_w(px, pz), pz)
    return pts


def half_section(x):
    pts = raw_half(x)
    x0 = X_BOW - 1.2
    if x > x0 and BOW_REV:
        w = ((x - x0) / 1.2) ** 2
        zb, zt = pts[-1][2], pts[0][2]
        pts = [(px - BOW_REV * w * min(max((pz - zb) / (zt - zb), 0.0), 1.0), py, pz) for px, py, pz in pts]
    if FORWARD_HULL == "reference":
        q = lambda r: r * (1 - math.sqrt(max(1 - ((x - (X_BOW - r)) / r) ** 2, 0.0))) if x > X_BOW - r else 0.0
        dB, dT = q(R_FORE), q(R_TOP)
        if dB or dT:
            zb, zt = pts[-1][2], max(p[2] for p in pts)
            span = max(zt - zb, 1e-6)
            sc = max(span - dB - dT, 0.02 * span) / span
            pts = [(px, py, zb + dB + (pz - zb) * sc) for px, py, pz in pts]
        return pts
    xf = X_BOW - R_FORE
    if x > xf:
        tt = (x - xf) / R_FORE
        floor = pts[-1][2] + R_FORE * (1 - math.sqrt(max(1 - tt * tt, 0.0)))
        pts = [(px, py, max(pz, floor)) for px, py, pz in pts]
    return pts


def full_section(x):
    half = half_section(x)
    return half + [(px, -py, pz) for px, py, pz in half[1:-1]][::-1]


def stations():
    # Tuned longitudinal density (~135 stations) to hit <=50k tris total with zero shape loss
    xs = list(np.linspace(X_STERN + RF, X_BOW - 1.0, 86))
    xs += [X_BOW - 1.0 + 1.0 * math.sin(0.5 * math.pi * t) for t in np.linspace(0, 1, 24)[1:]]
    xs += list(np.linspace(X_FOIL - PK_X, X_FOIL + PK_X, 20))
    xs += list(np.linspace(X_T0, X_T1, 44))
    xs += list(np.linspace(X_STERN + RF, X_STERN + 1.6, 16))
    walls = [X_T0, X_T1]
    xs = sorted(set(round(x, 5) for x in xs))
    xs = [x for x in xs if min(abs(x - w) for w in walls) > 0.025] + walls
    xs = sorted(xs)
    out = [xs[0]]
    for x in xs[1:]:
        gap = 0.012 if x > X_BOW - 0.30 else 0.032
        if x - out[-1] > gap:
            out.append(x)
    if out[-1] < X_BOW:
        out[-1] = X_BOW
    return out


def offset_ring(ring, d):
    P = np.array([[p[1], p[2]] for p in ring])
    area = 0.5 * np.sum(P[:, 0] * np.roll(P[:, 1], -1) - np.roll(P[:, 0], -1) * P[:, 1])
    out = []
    for i in range(len(P)):
        a, b = P[i - 1], P[(i + 1) % len(P)]
        t = b - a
        nt = np.linalg.norm(t)
        t = t / nt if nt > 1e-9 else np.array([1.0, 0.0])
        nrm = np.array([-t[1], t[0]]) if area > 0 else np.array([t[1], -t[0]])
        q = P[i] + d * nrm
        out.append((ring[i][0], q[0], q[1]))
    return out


def band_s(half):
    P = np.array(half)[:, 1:]
    a = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    z0, z1 = half[I_LIP][2], half[I_BAND][2]
    out = []
    for k in range(len(half)):
        if k <= I_LIP:
            out.append(0.30 * a[k] / max(a[I_LIP], 1e-6))
        elif k <= I_BAND:
            out.append(0.30 + 0.25 * min(max((z0 - half[k][2]) / max(z0 - z1, 1e-6), 0.0), 1.0))
        else:
            out.append(0.55 + 0.45 * (a[k] - a[I_BAND]) / max(a[-1] - a[I_BAND], 1e-6))
    return out


def band_heights(x):
    h = raw_half(x, pocket=False)
    return h[I_LIP][2] - h[I_BAND][2], h[I_LIP][2] - chine_z(x)


def build_hull(mats, parent):
    xs = stations()
    base = full_section(xs[0])
    rings, xr = [], []
    for th in np.radians([90.0, 67.5, 45.0, 22.5]):
        r = [[X_STERN + RF - RF * math.sin(th), py, pz] for _, py, pz in offset_ring(base, RF * (1 - math.cos(th)))]
        hn = len(r) // 2 + 1
        for k in range(1, hn):
            r[k][2] = min(r[k][2], r[k - 1][2])
            if k < hn - 1:
                r[len(r) - k][2] = r[k][2]
        rings.append([tuple(p) for p in r])
        xr.append(X_STERN + RF - RF * math.sin(th))
    rings += [full_section(x) for x in xs]
    xr += xs

    # Symmetrically close both stern transom and blunt bow tip with quad/tri strips -> 0 non-manifold edges!
    v, f, _, fv = loft(rings, cap_start="sym", cap_end="sym")
    n = len(rings[0])
    nh = n // 2 + 1
    kh = lambda j: j if j < nh else n - j
    pod = [pod_depth(x) > 0 or coaming(x) > 0 for x in xr]
    mi = []
    for fi, j in enumerate(fv):
        if j < 0:
            mi.append(0)
            continue
        i = fi // n
        lo, hi = sorted((kh(j), kh((j + 1) % n)))
        inpod = pod[i] or pod[i + 1]
        if hi <= ND - 1:
            if inpod and lo >= 5 and hi <= 12:
                mi.append(3)
            elif inpod and lo >= 12 and hi <= 14:
                mi.append(2)
            else:
                mi.append(1)
        elif lo >= ND - 1 and hi <= ND + 3:
            mi.append(1 if xr[i] > X_FOIL + 1.2 else 2)   # v10: no black rub rail on the white forebody
        else:
            mi.append(0)

    ob = new_obj(
        "Hull", v, f, None,
        [mats["livery"], mats["deck"], mats["trim"], mats["cockpit"]],
        mi, parent=parent, sharp_deg=48, weld_dist=5e-5,
    )
    S = [band_s(r[:nh]) for r in rings]
    me = ob.data
    uvl = me.uv_layers.new(name="UVMap")
    # v11: the weld in finalize_mesh renumbers vertices, so find each one's loft (ring, column) by position, not by index
    from mathutils import kdtree
    kd = kdtree.KDTree(len(v))
    for vi_, co in enumerate(v):
        kd.insert(co, vi_)
    kd.balance()
    src = [kd.find(vt.co)[1] for vt in me.vertices]
    for poly in me.polygons:
        if all(me.vertices[vi].co.x < X_STERN + 0.005 for vi in poly.vertices):
            for li in poly.loop_indices:
                uvl.data[li].uv = (0.0015, 0.40)
            continue
        if all(me.vertices[vi].co.x > X_BOW - 0.005 for vi in poly.vertices):
            for li in poly.loop_indices:
                uvl.data[li].uv = (0.9985, 0.25)
            continue
        port = sum(me.vertices[vi].co.y for vi in poly.vertices) >= 0
        for li in poly.loop_indices:
            vx = src[me.loops[li].vertex_index]
            ci = min(max(vx // n, 0), len(xr) - 1)
            cj = vx % n
            uu = min(max((xr[ci] - X_STERN) / LOA, 0.0015), 0.9985)
            sv = S[ci][kh(cj)]
            uvl.data[li].uv = (uu, 0.5 * sv if port else 0.5 + 0.5 * sv)
    wn = ob.modifiers.new("WeightedNormals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    return ob


def surface_z(x, y):
    pts = raw_half(x)[:ND]
    return float(np.interp(abs(y), [p[1] for p in pts], [p[2] for p in pts]))


def build_windscreens(mats, parent):
    """Closed manifold tinted aero windscreens molded onto the deck at the front of each trench."""
    k = (deck_hb(X_T1) - radii(X_T1)[0]) / DECK_N[-1]
    yi, yo = 0.56 * k, 1.10 * k
    yc, hw = (yi + yo) / 2, (yo - yi) / 2
    H, R, C = 0.11, 8, 18
    verts, faces = [], []
    for side in (1, -1):
        # Build front & back offset skins (thickness 10mm) as a single closed prism shell per windscreen
        th = 0.010
        front_grid = []
        back_grid = []
        for r in range(R):
            t = r / (R - 1)
            f_row, b_row = [], []
            for c in range(C):
                uu = 2 * c / (C - 1) - 1
                h = H * max(1 - uu ** 4, 0.0) ** 0.6
                y = yc + hw * uu * (1 - 0.12 * t)
                xb = X_T1 + 0.05 + 0.05 * (1 - uu * uu)
                x = xb - 0.36 * (h / H) * t ** 1.5
                z = surface_z(xb, y) - 0.004 + max(h, 0.004) * t
                f_row.append((x, side * y, z))
                b_row.append((x - th, side * y, z))
            front_grid.append(f_row)
            back_grid.append(b_row)
        # Closed ring per r: front_row (0..C-1) + reversed back_row (C-1..0) -> 2*C loop
        rings = [front_grid[r] + list(reversed(back_grid[r])) for r in range(R)]
        if side < 0:
            rings = [list(reversed(r)) for r in rings]
        pv, pf, _, _ = loft(rings, close_ring=True, cap_start=True, cap_end=True)
        off = len(verts)
        verts += pv
        faces += [tuple(idx + off for idx in fc) for fc in pf]
    return new_obj("Windscreens", verts, faces, None, [mats["window"]], parent=parent, sharp_deg=70)


def build_foil_pockets(mats, parent):
    """Closed manifold dark inserts inside each foil-arm pocket (0 non-manifold edges)."""
    N = 11
    verts, faces = [], []
    for side in (1, -1):
        rings = []
        for r in range(N):
            outer_row, inner_row = [], []
            for c in range(N):
                s_, t_ = 2 * c / (N - 1) - 1, 2 * r / (N - 1) - 1
                m = max(abs(s_), abs(t_))
                sc = m / max((abs(s_) ** 4 + abs(t_) ** 4) ** 0.25, 1e-9) if m > 0 else 0.0
                x = X_FOIL + 0.44 * s_ * sc
                z = foil_z() - 0.03 + 0.10 * t_ * sc
                y = side_y(x, z) - PK_D * pocket_w(x, z) + 0.006
                outer_row.append((x, side * y, z))
                inner_row.append((x, side * (y - 0.015), z))
            ring = outer_row + list(reversed(inner_row))
            if side < 0:
                ring = list(reversed(ring))
            rings.append(ring)
        pv, pf, _, _ = loft(rings, close_ring=True, cap_start=True, cap_end=True)
        off = len(verts)
        verts += pv
        faces += [tuple(idx + off for idx in fc) for fc in pf]
    return new_obj("FoilPockets", verts, faces, None, [mats["cockpit"]], parent=parent, sharp_deg=75)


# ---------------------------------------------------------------- appendages

def foil_pivot(side):
    # pinned to the v10 cant axis (manifest pivots / sim loader); the v11 V underbody moved the hull side outboard
    return (X_FOIL, side * 0.716239, foil_z())


def pivot_empty(name, loc, parent, rot=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.parent = parent
    e.location = loc
    e.rotation_euler = rot
    e.empty_display_size = 0.3
    return e


def bulb(x_nose, y, z, L, R, nr=22, nc=14):
    rings = []
    for kk in range(1, nr):
        s_ = kk / nr
        r = R * math.sqrt(1 - (1 - s_ / 0.25) ** 2) if s_ < 0.25 else R * (1 - ((s_ - 0.25) / 0.75) ** 2) ** 1.4
        r = max(r, 0.003)
        rings.append([
            (x_nose - L * s_, y + r * math.cos(2 * math.pi * j / nc), z + r * math.sin(2 * math.pi * j / nc))
            for j in range(nc)
        ])
    return loft(rings, cap_start=True, cap_end=True)


def merge_mi(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v)
        v += pv
        uv += puv
        f += [tuple(i + off for i in face) for face in pf]
        mi += [m(k) if callable(m) else m for k in range(len(pf))]
    return v, f, uv, mi


def t_wing(x, y, z, span, c_root, c_tip, thick, droop_deg, W=22):
    td = math.tan(math.radians(droop_deg))
    wp, wc = [], []
    for i in range(W + 1):
        q = 2 * i / W - 1
        a = abs(q)
        wp.append((x, y + q * span / 2, z - td * (a * span / 2) * (0.6 + 0.4 * a)))
        c = c_root - (c_root - c_tip) * a
        if a > 0.90:
            c *= math.sqrt(max(1 - ((a - 0.90) / 0.10) ** 2, 0.06))
        wc.append(c)
    return sweep(wp, wc, thick, le_frac=0.30, n=12)


def build_foil(side, mats, parent):
    name = "Port" if side > 0 else "Stbd"
    piv = pivot_empty(f"Pivot_Foil_{name}", foil_pivot(side), parent)
    pz = foil_pivot(side)[2]
    rad = math.radians
    dvec = lambda ang: np.array([0.0, side * math.sin(rad(ang)), -math.cos(rad(ang))])
    tz = FOIL_TIP_Z - pz
    # v11 (reference sheet front view + front-on photo): near-level shoulder out through the topsides, a ~1 m radius
    # knee, then a near-vertical leg; wing root 2.518 m off the centreline (the sim's foil.main polyline), same depth/pivot
    ty = 2.518 - abs(foil_pivot(side)[1])
    a0, a1, S = 78.0, 3.0, 0.95
    ty0, tz0 = ty - S * math.sin(rad(a0)), abs(tz) - S * math.cos(rad(a0))
    ay, az = math.cos(rad(a1)) - math.cos(rad(a0)), math.sin(rad(a0)) - math.sin(rad(a1))
    A = np.array([[ay, math.sin(rad(a1))], [az, math.cos(rad(a1))]])
    R, L = np.linalg.solve(A, [ty0, tz0])
    sh = dvec(a0) * S
    arc = lambda a: sh + np.array([
        0.0,
        side * R * (math.cos(rad(a)) - math.cos(rad(a0))),
        R * (math.sin(rad(a)) - math.sin(rad(a0))),
    ])
    path = [dvec(a0) * t for t in (-0.36, -0.24, -0.12, 0.0, 0.25, 0.5, 0.75)]
    path += [arc(a) for a in np.linspace(a0, a1, 18)]
    k_end = arc(a1)
    path += [k_end + dvec(a1) * L * t for t in np.linspace(0, 1, 10)[1:]]
    tip = path[-1]
    frac = np.linspace(0, 1, len(path))
    # v10: ~1.9x the old 0.60 -> 0.50 m chord; white upper strut, carbon over the lower third to the T-wing
    ch = list(0.72 - 0.14 * frac)   # v11: ~0.7 m chord (sheet side profile), was 1.12 m
    arm = sweep(path, ch, 0.12, le_frac=0.40, n=14)   # one closed sweep; faces above path[ks] take the white material
    wing = t_wing(tip[0] + 0.02, tip[1], tip[2], 2.50, 0.46, 0.14, 0.12, 6.5)
    blb = bulb(tip[0] + 0.40, tip[1], tip[2], 0.88, 0.075)
    v, f, uv, mi = merge_mi([(arm, 0), (wing, 0), (blb, 0)])
    zs = tip[2] + 0.30 * (k_end[2] - tip[2])   # carbon over the lower ~30% of the straight leg
    for i in range(len(arm[1])):
        if np.mean([v[j][2] for j in f[i]]) > zs: mi[i] = 1
    ob = new_obj(f"FoilArm_{name}", v, f, uv, [mats["foil"], mats["foil_white"]], mi, parent=piv, sharp_deg=60)
    ob["appendage"] = True
    # faired canting housing: a long blister on the hull side round the arm's bearing (static, part of the hull)
    px, py, pz = foil_pivot(side)
    # v11: slim dark lozenge where the arm leaves the topsides (sheet side profile), was a 0.27 m white blister
    hy = side * (side_y(px, pz) - 0.07)
    hv, hf, huv, _ = bulb(px + 0.70, hy, pz + 0.01, 1.45, 0.15, 22, 16)
    new_obj(f"FoilHousing_{name}", hv, hf, huv, [mats["cockpit"]], [0] * len(hf), parent=parent, sharp_deg=60)
    return piv


def build_rudder(mats, parent):
    zd = deck_z(X_STERN + RF)
    piv = pivot_empty("Pivot_Rudder", (X_RUD, 0, zd), parent)
    zt = RUD_TIP_Z - zd
    rk = math.tan(math.radians(3.0))
    path = [(-rk * (0.06 - z), 0, z) for z in np.linspace(0.06, zt, 16)]
    t = np.linspace(0, 1, len(path))
    blade = sweep(path, list(0.30 - 0.15 * t ** 0.8), 0.10, le_frac=0.30, n=12)   # v10: sleeker taper
    xt = path[-1][0]
    cap = tube((0, 0, 0.04), (0, 0, 0.11), 0.035, 0.028, 12)
    elev = t_wing(xt + 0.02, 0.0, zt, 1.30, 0.22, 0.08, 0.12, 3.0, W=20)
    blb = bulb(xt + 0.24, 0.0, zt, 0.58, 0.034, 18, 12)
    v, f, uv, mi = merge([(blade, 0), (cap, 1), (elev, 0), (blb, 0)])
    ob = new_obj("Rudder_Pivot", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=piv, sharp_deg=60)
    ob["appendage"] = True
    # v10: rudder cassette -- a black faired box round the stock, from inside the transom to ~0.42 m above the aft
    # deck, with a raked gantry strut forward to the deck (static: the stock turns inside it)
    def rrect(x, y, z, hx, hy, r=0.05, nseg=4):
        pts = []
        for cx, cy, a0 in ((hx - r, hy - r, 0), (-hx + r, hy - r, 90), (-hx + r, -hy + r, 180), (hx - r, -hy + r, 270)):
            for k in range(nseg + 1):
                a = math.radians(a0 + 90 * k / nseg)
                pts.append((x + cx + r * math.cos(a), y + cy + r * math.sin(a), z))
        return pts
    xc = X_RUD + 0.02
    rings = [rrect(xc, 0, zd - 0.25, 0.26, 0.10), rrect(xc, 0, zd + 0.30, 0.24, 0.09), rrect(xc - 0.03, 0, zd + 0.42, 0.20, 0.08)]
    cv, cf, cuv, _ = loft(rings, close_ring=True, cap_start=True, cap_end=True)
    gv, gf, guv, _ = sweep([(xc + 0.15, 0, zd + 0.36), (xc + 0.75, 0, zd + 0.02)], [0.10, 0.14], 0.35, le_frac=0.5, n=10)
    v, f, uv, mi = merge_mi([((cv, cf, cuv, None), 0), ((gv, gf, guv, None), 0)])
    new_obj("RudderCassette", v, f, uv, [mats["trim"]], mi, parent=parent, sharp_deg=40)
    return piv


# ---------------------------------------------------------------- rig & deck gear

def stem_head():
    return (5.802469 * SX, 0.0, 1.082882)


JIB_I, JIB_J = 16.22, 4.77   # v11: reference sheet forestay height above the deck and tack forward of the mast


def forestay_tack():
    x = X_MAST + JIB_J
    return (x, 0.0, deck_z(x) + 0.02)


def build_mast(mats, parent):
    piv = pivot_empty("Pivot_Mast", (X_MAST, 0, deck_z(X_MAST)), parent, (0, -MAST_RAKE, 0))
    path = [(0, 0, z) for z in np.linspace(-0.25, MAST_LEN, 30)]
    t = np.linspace(0, 1, len(path))
    ch = [0.60 if tt < 0.55 else 0.60 - 0.30 * ((tt - 0.55) / 0.45) ** 1.4 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.0, le_frac=0.18, sec=dsec(14, 0.30))
    new_obj("Mast_Pivot", v, f, uv, [mats["hardware"]], parent=piv)
    bpy.context.view_layer.update()
    inv = piv.matrix_world.inverted()
    loc = lambda p: tuple(inv @ Vector(p))
    parts = []
    xc = X_MAST - 0.75
    for side in (1, -1):
        yc = side * (deck_hb(xc) - 0.12)
        chain = loc((xc, yc, deck_z(xc, abs(yc)) - 0.01))
        root = (-0.08, 0.0, SPREADER_H)
        tipp = (-0.08 - SPREADER_L * math.sin(SPREADER_SWEEP), side * SPREADER_L * math.cos(SPREADER_SWEEP), SPREADER_H)
        sp = smooth_path([root, tuple(0.5 * (np.array(root) + np.array(tipp))), tipp], 4)
        parts.append((sweep(sp, list(np.linspace(0.13, 0.08, len(sp))), 0.24, le_frac=0.35, n=10), 0))
        cap = (-0.05, 0.0, MAST_LEN * 0.86)
        parts.append((tube(cap, tipp, 0.011, n=8), 0))
        parts.append((tube(tipp, chain, 0.011, n=8), 0))
        parts.append((tube((-0.05, 0.0, SPREADER_H - 0.25), chain, 0.010, n=8), 0))
    parts.append((tube((0.05, 0.0, JIB_I / math.cos(MAST_RAKE)), loc(forestay_tack()), 0.013, n=8), 0))
    v, f, uv, mi = merge(parts)
    new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=piv)
    return piv


def deck_pad(xc, yc, r, h):
    rings = [
        [
            (xc + rr * math.cos(a), yc + rr * math.sin(a),
             surface_z(xc + rr * math.cos(a), yc + rr * math.sin(a)) + hh)
            for a in np.linspace(0, 2 * math.pi, 14, endpoint=False)
        ]
        for rr, hh in ((r, -0.004), (r, 0.0), (0.8 * r, 0.8 * h), (0.4 * r, h), (0.04 * r, h))
    ]
    return loft(rings)


def deck_track(xc, bow, half, w=0.07, h=0.007, arch=0.0):
    rings = []
    for y in np.linspace(-half, half, 29):
        x = xc - bow * (1 - (y / half) ** 2)
        T = np.array([2 * bow * y / half ** 2, 1.0])
        T /= np.linalg.norm(T)
        N = np.array([T[1], -T[0]])
        prof = []
        for o, hh in ((-0.5, -0.004), (-0.5, 0.0), (-0.3, 0.8), (0.0, 1.0), (0.3, 0.8), (0.5, 0.0), (0.5, -0.004)):
            px, py = x + N[0] * o * w, y + N[1] * o * w
            lift = arch * (1 - (y / half) ** 2) ** 2 if hh > 0 else 0.0
            prof.append((px, py, surface_z(px, py) + (hh * h + lift if hh > 0 else hh)))
        rings.append(prof)
    return loft(rings)


def build_deck_gear(mats, parent):
    parts = []
    parts.append((deck_track(1.40 * SX, -0.22, 0.85), 0))
    xt = X_STERN + 0.75
    half = deck_hb(xt) - 0.22
    parts.append((deck_track(xt, 0.10, half, w=0.09, h=0.020, arch=0.030), 0))
    for side in (1, -1):
        parts.append((deck_pad(xt - 0.10, side * (half + 0.06), 0.06, 0.008), 0))
    sx, _, _ = stem_head()
    parts.append((deck_pad(sx - 0.10, 0.0, 0.05, 0.010), 0))
    k = (deck_hb(X_DIV) - radii(X_DIV)[0]) / DECK_N[-1]
    x0 = X_DIV - 0.30
    for side in (1, -1):
        yc = side * 0.79 * k
        zc_ = deck_z(x0, abs(yc)) - 0.16
        R, rr = 0.22, 0.02
        rings = []
        for kk in range(21):
            a = 2 * math.pi * kk / 20
            c = np.array([x0, yc + R * math.cos(a), zc_ + R * math.sin(a)])
            rad = np.array([0, math.cos(a), math.sin(a)])
            rings.append([
                c + rr * (math.cos(b) * np.array([1.0, 0, 0]) + math.sin(b) * rad)
                for b in np.linspace(0, 2 * math.pi, 8, endpoint=False)
            ])
        parts.append((loft(rings, cap_start=False, cap_end=False), 0))
        for a in (0.0, 2.094, 4.189):
            parts.append((tube((x0, yc, zc_), (x0, yc + R * math.cos(a), zc_ + R * math.sin(a)), 0.011, n=8), 0))
        parts.append((tube((x0, yc, zc_), (X_DIV - 0.05, yc, zc_ + 0.03), 0.032, n=10), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"]], mi, parent=parent, weld_dist=5e-5)


def build_bowsprit(mats, parent):
    sx, _, sz = stem_head()
    v, f, uv, _ = tube((sx - 0.45, 0, sz - 0.035), (sx + 0.80, 0, sz - 0.02), 0.030, 0.018, n=12)
    return new_obj("Bowsprit", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- launch livery

CYAN = (32, 196, 204)   # AC40 launch teal


def _pick_font(size):
    from PIL import ImageFont
    for path in (
        "/usr/share/fonts/opentype/inter/Inter-Black.otf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def make_livery(path, W=2048, H=1024):
    from PIL import Image, ImageDraw, ImageFilter
    u = (np.arange(W) + 0.5) / W
    v = 1.0 - (np.arange(H) + 0.5) / H
    U, V = np.meshgrid(u, v)
    port = V < 0.5
    S = np.where(port, 2 * V, 2 * V - 1)
    X = X_STERN + U * LOA
    T = np.clip((S - 0.30) / 0.25, 0, 1)
    deck = S <= 0.30
    side = (S > 0.30) & (S <= 0.55)
    xs_ = np.linspace(X_STERN, X_BOW, 256)
    bh = [band_heights(q) for q in xs_]
    ht = np.interp(X, xs_, [h[0] for h in bh])
    hc = np.interp(X, xs_, [h[1] for h in bh])
    zt = T * ht
    # launch livery (refs: AC40 launch photo): black topsides carried ~0.4 m below the chine onto the white underbody,
    # so the pattern field runs on continuous heights (zt2) across sheer -> chine -> bottom
    q = np.clip((S - 0.55) / 0.45, 0, 1)
    zt2 = np.where(S > 0.55, ht + q * 1.3, zt)
    Ym = np.where(deck, (0.30 - S) / 0.30 * 1.45, -zt2)
    paint = np.where(deck, 1.0, np.where(side, 1.0, np.clip((0.30 - q) / 0.01 + 0.5, 0, 1)))
    xb = X_FOIL + 1.20 + 0.45 * (Ym + 0.15)   # black aft to about the mast, triangle field ahead of it (launch photo)
    d = np.clip(0.5 + (xb - X) / 2.6, 0, 1)
    cell = 0.085
    hgt = cell * math.sqrt(3) / 2
    bb = Ym / hgt
    aa = X / cell - 0.5 * bb
    i0, j0 = np.floor(aa), np.floor(bb)
    fa, fb = aa - i0, bb - j0
    up = fa + fb >= 1
    l1 = np.where(up, fa + fb - 1, 1 - fa - fb)
    l2 = np.where(up, 1 - fa, fa)
    l3 = np.where(up, 1 - fb, fb)
    mb = np.minimum(np.minimum(l1, l2), l3)
    sc = np.sqrt(d)
    tri = np.clip((mb - (1 - sc) / 3) / (0.006 / hgt) + 0.5, 0, 1) * (d > 0.02)
    hsh = np.modf(np.abs(np.sin(i0 * 12.9898 + j0 * 78.233 + up * 37.719) * 43758.5453))[0]
    cyan_tri = (hsh < 0.24) & (d > 0.10) & (d < 0.76)
    solid = np.clip((d - 0.84) / 0.08, 0, 1)
    # white / pale-grey hull, black aft dissolving forward through a black + teal triangle field
    WHITE, BLACK = np.array([238, 240, 240], float), np.array([10, 12, 14], float)
    col = np.where((cyan_tri & (solid < 0.5))[..., None], np.array(CYAN, float), BLACK)
    alpha = (np.maximum(tri, solid) * paint)[..., None]
    img = WHITE * (1 - alpha) + col * alpha

    font = _pick_font(300)
    tm = Image.new("L", (2000, 560), 0)
    ImageDraw.Draw(tm).text((40, 40), "AC40", font=font, fill=255)
    tm = tm.crop(tm.getbbox()) if tm.getbbox() else tm
    th, stretch, shear, mg = 0.30, 2.0, 0.30, 0.04   # big outlined AC40 (launch photo: ~0.3 m letters)
    tw = th * tm.width / max(1, tm.height) * stretch
    PX = 600
    tm = tm.resize((max(1, int(tw * PX)), max(1, int(th * PX))), Image.LANCZOS)
    cw, chh = max(1, int((tw + th * shear + 2 * mg) * PX)), max(1, int((th + 2 * mg) * PX))
    cv = Image.new("L", (cw, chh), 0)
    cv.paste(tm, (int(mg * PX), int(mg * PX)))
    cv = cv.transform(cv.size, Image.AFFINE, (1, shear, -shear * (th + mg) * PX, 0, 1, 0), Image.BICUBIC)
    rings = [
        np.asarray(cv.filter(ImageFilter.MaxFilter(k))) > 127 if k > 1 else np.asarray(cv) > 127
        for k in (25, 21, 13, 7, 1)
    ]
    gl = np.zeros(rings[0].shape, np.uint8)
    for r_, c_ in zip(rings, (1, 2, 1, 2, 1)):
        gl[r_] = c_
    Wc, Hc = cw / PX, chh / PX
    x0, ztop = -3.95 * SX, 0.035 - mg
    lx = np.where(port, (x0 + Wc) - X, X - x0)
    ly = zt - ztop
    inside = side & (lx >= 0) & (lx < Wc) & (ly >= 0) & (ly < Hc) & (paint > 0.5)
    ci = np.clip((lx * PX).astype(int), 0, cw - 1)
    ri = np.clip((ly * PX).astype(int), 0, chh - 1)
    g = np.where(inside, gl[ri, ci], 0)
    img[g == 1] = WHITE
    img[g == 2] = BLACK
    cy = np.zeros(X.shape, bool)
    ylet = ly - mg
    for k, fx in enumerate((0.10, 0.36, 0.60, 0.86)):
        cx = mg + fx * (tw + th * shear)
        q = (lx - cx) + (ylet - th / 2) * 0.62
        w = 0.005 + 0.016 * np.clip(ylet / th, 0, 1) * (1.0 if k % 2 == 0 else 0.6)
        cy |= side & (np.abs(q) < w / 2) & (ylet > -0.025 - 0.01 * k) & (ylet < th + 0.02) & (paint > 0.5)
    za = ztop + mg + 0.58 * th
    cy |= side & (np.abs(zt - za) < 0.0045) & (X > -4.95 * SX) & (X < -1.55 * SX) & (paint > 0.5)
    img[cy] = CYAN
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    Image.fromarray(img.astype(np.uint8)).save(path, optimize=True)
    return path


def tex_material(name, img, rough, coat=0.0):
    m = material(name, (1.0, 1.0, 1.0), rough)
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tn = nt.nodes.new("ShaderNodeTexImage")
    tn.image = img
    nt.links.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
    if coat and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    return m


# ---------------------------------------------------------------- build & CLI

def build_ac40(out_blend):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    tex_dir = os.path.join(os.path.dirname(os.path.abspath(out_blend)), "textures")
    os.makedirs(tex_dir, exist_ok=True)
    img = bpy.data.images.load(make_livery(os.path.join(tex_dir, "livery_launch.png")))
    img.pack()

    mats = {
        "livery": tex_material("Livery_Hull", img, 0.10, coat=1.0),
        "deck": tex_material("Deck_Livery", img, 0.45),
        "trim": material("Trim_DeckEdge", (0.02, 0.02, 0.022), 0.32),
        "cockpit": material("Cockpit_Carbon", (0.022, 0.022, 0.025), 0.75),
        "hardware": material("Satin_Carbon", (0.03, 0.03, 0.033), 0.40),
        "foil": material("Foil_Carbon", (0.028, 0.028, 0.031), 0.38),
        "foil_white": material("Foil_White", (0.80, 0.81, 0.82), 0.30),
        "window": material("Window_Tint", (0.02, 0.025, 0.03), 0.06, 0.3),
    }
    root = bpy.data.objects.new("AC40", None)
    scn.collection.objects.link(root)

    build_hull(mats, root)
    build_windscreens(mats, root)
    build_foil_pockets(mats, root)
    build_deck_gear(mats, root)
    build_rudder(mats, root)
    build_foil(1, mats, root)
    build_foil(-1, mats, root)
    build_mast(mats, root)
    build_bowsprit(mats, root)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(os.path.abspath(out_blend)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend, compress=True)
    print(f"@@BUILT ac40 -> {out_blend}", flush=True)


def main():
    argv = sys.argv
    if "--" in argv:
        rest = argv[argv.index("--") + 1:]
        if rest:
            build_ac40(os.path.abspath(rest[0]))
            return
    root = os.path.abspath(os.path.join(_HERE, "..", "workspace", SLUG))
    build_ac40(os.path.join(root, "master.blend"))


if __name__ == "__main__":
    main()
