"""Procedural AC40 (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_ac40.py
  or  python3 scripts/boat-pipeline/build_ac40.py   (pip bpy)
Writes build/ac40.blend, build/ac40_sheet.blend (clay colours for render sheets) and
assets/ac40.glb (+Y up), copied to assets/models/boats/ac40/ for the sim.

Sources: AC40 class figures (Wikipedia, McConaghy Boats): hull 11.80 m, beam 3.38 m, draft 3.50 m
foil down, mast 17.92 m, ~2000 kg, crew of four. Canting straight wide-chord foil arms
pivoting on the midships hull sides (about 35 deg from vertical when down) with high-aspect T-wings
and tapered bulbs, centreline T rudder at the transom, boomless D-section mast with one set of swept
spreaders, cap and lower shrouds and a headstay to the stem, flush self-tacking jib track and
mainsheet traveller. Lines follow Grant's notes against the McConaghy/ETNZ boat: sharp slightly
reverse-raked stem, flat scow forefoot, wineglass underside into a centreline bustle, raised aero
deck spine, two deep crew trenches (trimmer fwd, helm aft) with coamings and tinted windscreens,
wide sharp vertical transom.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "ac40"
def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs, float), np.array(ys, float)
    x = float(np.clip(x, xs[0], xs[-1]))
    h = np.diff(xs); d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]
    k = int(np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2))
    t = (x - xs[k]) / h[k]
    h00, h10, h01, h11 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t, -2*t**3 + 3*t**2, t**3 - t**2
    return float(h00*ys[k] + h10*h[k]*m[k] + h01*ys[k+1] + h11*h[k]*m[k+1])


# ---------------------------------------------------------------- mesh helpers
def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, parent=None, sharp_deg=38):
    me = bpy.data.meshes.new(name)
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
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(sharp_deg))
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    return ob


def loft(rings, close_ring=True, cap_start=True, cap_end=True, u_vals=None):
    nr, n = len(rings), len(rings[0])
    verts, uvs, faces, fv = [], [], [], []
    for i, r in enumerate(rings):
        u = u_vals[i] if u_vals is not None else i / (nr - 1)
        for j, p in enumerate(r):
            verts.append(tuple(p)); uvs.append((u, j / n))
    seg = n if close_ring else n - 1
    for i in range(nr - 1):
        for j in range(seg):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n)); fv.append(j)
    for cap, i, flip in ((cap_start, 0, True), (cap_end, nr - 1, False)):
        if cap == "ngon":
            ring = [i * n + j for j in range(n)]
            faces.append(tuple(ring[::-1]) if flip else tuple(ring)); fv.append(-1)
        elif cap:
            c = len(verts)
            verts.append(tuple(np.array(rings[i]).mean(axis=0)))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b)); fv.append(-1)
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


def naca(n=14, t=0.12):
    """Closed symmetric section, unit chord, x 0 (LE) .. 1 (TE): list of (x, y)."""
    xs = [(1 - math.cos(math.pi * k / n)) / 2 for k in range(n + 1)]
    yt = [5 * t * (0.2969 * math.sqrt(x) - 0.1260 * x - 0.3516 * x**2 + 0.2843 * x**3 - 0.1036 * x**4) for x in xs]
    upper = [(x, y) for x, y in zip(xs, yt)][::-1]            # TE -> LE
    lower = [(x, -y) for x, y in zip(xs, yt)][1:-1]           # LE -> TE (no duplicates)
    return upper + lower


def smooth_path(ctrl, per_seg=8):
    """Catmull-Rom through control points."""
    P = [np.array(p, float) for p in ctrl]
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per_seg):
            t = k / per_seg
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2*p0 - 5*p1 + 4*p2 - p3) * t**2 + (-p0 + 3*p1 - 3*p2 + p3) * t**3))
    out.append(P[-2])
    return out


def sweep(path, chords, thick, chord_dir=(1, 0, 0), le_frac=0.3, n=14, cap=True):
    """Sweep a NACA section along path; chord stays as close to chord_dir as the path allows."""
    sec = naca(n, thick)
    D = np.array(chord_dir, float)
    rings = []
    for i, p in enumerate(path):
        a = path[max(i - 1, 0)]; b = path[min(i + 1, len(path) - 1)]
        T = np.array(b) - np.array(a); T /= np.linalg.norm(T)
        Dp = D - D.dot(T) * T; Dp /= np.linalg.norm(Dp)
        N = np.cross(T, Dp)
        c = chords[i]
        rings.append([np.array(p) + Dp * (le_frac - x) * c + N * y * c for x, y in sec])
    return loft(rings, cap_start=cap, cap_end=cap)


def tube(p0, p1, r0, r1=None, n=12):
    r1 = r0 if r1 is None else r1
    p0, p1 = np.array(p0, float), np.array(p1, float)
    T = p1 - p0; T /= np.linalg.norm(T)
    U = np.cross(T, [0, 0, 1]) if abs(T[2]) < 0.9 else np.cross(T, [1, 0, 0])
    U /= np.linalg.norm(U); V = np.cross(T, U)
    rings = []
    for p, r in ((p0, r0), (p1, r1)):
        rings.append([p + r * (math.cos(2 * math.pi * k / n) * U + math.sin(2 * math.pi * k / n) * V) for k in range(n)])
    return loft(rings)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv
        f += [tuple(i + off for i in face) for face in pf]; mi += [m] * len(pf)
    return v, f, uv, mi




# ---------------------------------------------------------------- principal dimensions
LOA = 11.80
X_STERN, X_BOW = -LOA / 2, LOA / 2
BOW_REV = 0.20                   # reverse rake: the stem head sits this far aft of the forefoot
CROWN = 0.04                     # deck camber
SPINE_W = 0.48                   # half-width of the raised centre spine

# Half-breadth at the chine (widest point): sharp fine entry, widest just aft of midships,
# wide, clean, sharp-edged vertical transom
HB = [(-5.90, 1.40), (-4.50, 1.55), (-2.50, 1.66), (-0.50, 1.69), (1.50, 1.62), (3.00, 1.40),
      (4.20, 1.05), (5.00, 0.66), (5.50, 0.34), (5.90, 0.012)]
SHEER = [(-5.90, 0.87), (-3.00, 0.89), (0.00, 0.90), (3.00, 0.88), (5.00, 0.83), (5.90, 0.80)]
Z_EDGE = [(-5.90, 0.30), (-4.00, 0.27), (-2.00, 0.24), (0.00, 0.22), (2.50, 0.24), (4.50, 0.28), (5.90, 0.36)]
# underside level at the centreline before the bustle: flat scow forefoot rising to the stem
Z_FLAT = [(-5.90, 0.17), (-4.00, 0.10), (-2.00, 0.04), (0.00, 0.00), (2.50, 0.00), (3.80, 0.02),
          (4.90, 0.07), (5.50, 0.12), (5.90, 0.18)]
# centreline bustle (skeg) depth below that level, fading out into the flat forefoot
BUSTLE = [(-5.90, 0.00), (-4.50, 0.04), (-3.00, 0.15), (-1.00, 0.26), (1.50, 0.27), (3.00, 0.21),
          (4.20, 0.10), (5.20, 0.02), (5.90, 0.00)]
BUSTLE_W = [(-5.90, 0.24), (-3.00, 0.40), (0.00, 0.46), (3.00, 0.44), (5.90, 0.24)]
SPINE_H = [(-5.90, 0.10), (-4.50, 0.19), (-1.00, 0.24), (2.00, 0.22), (4.50, 0.13), (5.90, 0.05)]

# Crew trenches either side of the spine, each split by a seat back into trimmer (fwd) and helm (aft)
X_T0, X_T1 = -4.35, -0.40
X_DIV = -2.30
TRENCH_D = 0.55
DIV_D = 0.25                     # trench depth over the seat back between the two seats
POD_WALL = 0.06
POD_CORNER = 0.22
COAM = 0.06                      # raised aero coaming along the trench's outer edge
# Deck columns at a nominal 1.55 m half-deck: spine (0-5), trench floor (6-11), coaming (12-13),
# side deck (14-17)
DECK_N = [0.0, 0.10, 0.20, 0.30, 0.38, 0.45, 0.50, 0.62, 0.74, 0.86, 0.98, 1.08,
          1.13, 1.17, 1.23, 1.32, 1.42, 1.55]
ND = len(DECK_N)
POD_COLS = range(6, 12)
NU = 24

# Appendage / rig stations
X_FOIL = -0.05                   # cant axis just aft of the mast
ARM_ANG = math.radians(35)       # deployed arm angle from vertical
FOIL_TIP_Z = -3.34               # bulb centre: 3.50 m draft to the bulb and wing tips
X_MAST = 0.40
MAST_LEN = 17.92
MAST_RAKE = math.radians(3.0)
SPREADER_H = 9.30
SPREADER_L = 1.00
SPREADER_SWEEP = math.radians(25)
X_RUD = X_STERN + 0.32           # rudder stock axis, just inside the transom
RUD_TIP_Z = -2.45


# ---------------------------------------------------------------- hull
def edge_hb(x):
    return max(interp(HB, x), 0.02)


def radii(x):
    s = min(1.0, edge_hb(x) / 0.6)
    return 0.05 * s, 0.10 * s, 0.04 * s          # deck-edge radius, chine radius, topside flare


def deck_hb(x):
    return edge_hb(x) - radii(x)[2]


def deck_z(x, y=0.0):
    yd = deck_hb(x)
    c = CROWN * min(1.0, yd / 0.8) * (1 - min(abs(y) / yd, 1.0) ** 2)
    q = abs(y) / SPINE_W
    sp = interp(SPINE_H, x) * math.cos(0.5 * math.pi * q) ** 2 if q < 1 else 0.0
    return interp(SHEER, x) + c + sp


def ramp(v, a, b):
    return min(max((v - a) / (b - a), 0.0), 1.0)


def pod_depth(x):
    if not X_T0 <= x <= X_T1:
        return 0.0
    d = TRENCH_D * min((x - X_T0) / POD_WALL, (X_T1 - x) / POD_WALL, 1.0)
    g = 1 - ramp(abs(x - X_DIV), 0.06, 0.10)          # seat back between trimmer and helm
    return d * (1 - (1 - DIV_D / TRENCH_D) * g)


def coaming(x):
    return COAM * ramp(x, X_T0 - 0.20, X_T0) * (1 - ramp(x, X_T1, X_T1 + 0.20))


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
        ys[6] += a; ys[11] -= a; ys[12] -= a; ys[13] -= a
        for c in (7, 8, 9, 10):
            ys[c] = ys[6] + (ys[11] - ys[6]) * (c - 6) / 5
    return ys


def under_z(x, y):
    """Hull underside height at half-breadth y (same curve raw_half uses)."""
    ze, zfl, D = interp(Z_EDGE, x), interp(Z_FLAT, x), interp(BUSTLE, x)
    yu = edge_hb(x) - radii(x)[1]
    wb = min(interp(BUSTLE_W, x), 0.75 * edge_hb(x))
    s_ = min(max(y / yu, 0.0), 1.0)
    q = y / wb
    return zfl + (ze - zfl) * math.sin(0.5 * math.pi * s_) - (D * (1 - q * q) ** 2 if q < 1 else 0.0)


def raw_half(x):
    """Port half polyline from the deck centre to the bottom centreline (before the stem rake)."""
    zs, ze, zfl = interp(SHEER, x), interp(Z_EDGE, x), interp(Z_FLAT, x)
    D = interp(BUSTLE, x)
    ysE = edge_hb(x)
    rt, re, fl = radii(x)
    yd = ysE - fl
    wb = min(interp(BUSTLE_W, x), 0.75 * ysE)
    k = (yd - rt) / DECK_N[-1]
    dep, cm = pod_depth(x), coaming(x)
    pts = []
    for c, y in enumerate(deck_cols(x, k)):              # spine, trench floor, coaming, side deck
        z = deck_z(x, y)
        if c in POD_COLS:
            z = max(z - dep, under_z(x, y) + 0.12) if dep > 0 else z
        elif c in (12, 13):
            z += cm
        pts.append((x, y, z))
    zt = zs - rt
    for a in np.linspace(90, 0, 5)[1:]:                  # rounded deck-edge lip
        r = math.radians(a)
        pts.append((x, yd - rt + rt * math.cos(r), zt + rt * math.sin(r)))
    z_bot = ze + re
    for t in np.linspace(0, 1, 6)[1:]:                   # topside, flaring out to the chine
        pts.append((x, yd + fl * math.sin(0.5 * math.pi * t), zt + (z_bot - zt) * t))
    for a in np.linspace(0, -90, 6)[1:]:                 # chine turns under
        r = math.radians(a)
        pts.append((x, ysE - re + re * math.cos(r), z_bot + re * math.sin(r)))
    yu = ysE - re
    for i in range(1, NU + 1):                           # wineglass: hollow flank into a round bustle
        s_ = (1 + math.cos(math.pi * i / NU)) / 2
        y = yu * s_
        zf = zfl + (ze - zfl) * math.sin(0.5 * math.pi * s_)
        q = y / wb
        bell = (1 - q * q) ** 2 if q < 1 else 0.0
        pts.append((x, y, zf - D * bell))
    return pts


def half_section(x):
    pts = raw_half(x)
    x0 = X_BOW - 1.2
    if x > x0:                                           # slightly reverse-raked stem
        w = ((x - x0) / 1.2) ** 2
        zb, zt = pts[-1][2], pts[0][2]
        pts = [(px - BOW_REV * w * min(max((pz - zb) / (zt - zb), 0.0), 1.0), py, pz) for px, py, pz in pts]
    return pts


def full_section(x):
    half = half_section(x)
    return half + [(px, -py, pz) for px, py, pz in half[1:-1]][::-1]


def stations():
    xs = list(np.linspace(X_STERN, X_BOW - 1.0, 160))
    xs += [X_BOW - 1.0 + 1.0 * math.sin(0.5 * math.pi * t) for t in np.linspace(0, 1, 26)[1:]]
    walls = [X_T0, X_T0 + POD_WALL, X_T1 - POD_WALL, X_T1,
             X_DIV - 0.10, X_DIV - 0.06, X_DIV + 0.06, X_DIV + 0.10]
    for t in (0.25, 0.5, 0.75, 1.0):
        walls += [X_T0 + POD_WALL + (POD_CORNER - POD_WALL) * t, X_T1 - POD_WALL - (POD_CORNER - POD_WALL) * t]
    xs = [x for x in xs if min(abs(x - w) for w in walls) > 0.025] + walls
    return sorted(xs)


def build_hull(mats, parent):
    xs = stations()
    rings = [full_section(x) for x in xs]
    u = [(xx - X_STERN) / LOA for xx in xs]
    v, f, uv, fv = loft(rings, cap_start=False, cap_end="ngon", u_vals=u)
    n = len(rings[0]); nh = n // 2 + 1
    kh = lambda j: j if j < nh else n - j
    pod = [pod_depth(x) > 0 or coaming(x) > 0 for x in xs]
    mi = []
    for fi, j in enumerate(fv):
        if j < 0:
            mi.append(0); continue
        i = fi // n
        lo, hi = sorted((kh(j), kh((j + 1) % n)))
        inpod = pod[i] or pod[i + 1]
        if hi <= ND - 1:
            if inpod and lo >= 5 and hi <= 12:
                mi.append(3)                             # trench interior: matte carbon
            elif inpod and lo >= 12 and hi <= 14:
                mi.append(2)                             # coaming
            else:
                mi.append(1)
        elif lo >= ND - 1 and hi <= ND + 3:
            mi.append(2)                                 # deck-edge lip
        else:
            mi.append(0)
    # flat vertical transom: horizontal strips port-to-starboard (the stern half-section falls
    # monotonically, so the strips tile it without overlaps)
    m = lambda k: k if k in (0, nh - 1) else n - k
    for k in range(nh - 1):
        a, b = k, k + 1
        quad = (a, m(a), m(b), b) if m(a) != a else (a, m(b), b)
        if m(b) == b and m(a) != a:
            quad = (a, m(a), b)
        f.append(quad); mi.append(0)
    ob = new_obj("Hull", v, f, uv, [mats["livery"], mats["deck"], mats["trim"], mats["cockpit"]], mi,
                 parent=parent, sharp_deg=48)
    wn = ob.modifiers.new("WeightedNormals", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    return ob


def build_windscreens(mats, parent):
    """Small raked, tinted aero windscreens across the front of each crew trench."""
    rt = radii(X_T1)[0]
    k = (deck_hb(X_T1) - rt) / DECK_N[-1]
    yi, yo = 0.56 * k, 1.10 * k
    yc, hw = (yi + yo) / 2, (yo - yi) / 2
    R, C = 9, 13
    verts, faces = [], []
    for side in (1, -1):
        base = len(verts)
        for r in range(R):
            t = r / (R - 1)
            for c in range(C):
                uu = 2 * c / (C - 1) - 1
                y = yc + hw * uu * (1 - 0.30 * t ** 2)
                x = X_T1 + 0.03 - 0.26 * t + 0.05 * (1 - uu * uu) * (1 - 0.6 * t)
                z = deck_z(X_T1 + 0.03, y) - 0.01 + 0.16 * t
                verts.append((x, side * y, z))
        for r in range(R - 1):
            for c in range(C - 1):
                a = base + r * C + c
                faces.append((a, a + 1, a + C + 1, a + C) if side > 0 else (a, a + C, a + C + 1, a + 1))
    ob = new_obj("Windscreens", verts, faces, None, [mats["window"]], parent=parent, sharp_deg=70)
    sol = ob.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.012
    return ob


# ---------------------------------------------------------------- appendages
def foil_pivot(side):
    return (X_FOIL, side * (edge_hb(X_FOIL) - 0.08), interp(Z_EDGE, X_FOIL) + 0.28)


def pivot_empty(name, loc, parent, rot=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.parent = parent; e.location = loc; e.rotation_euler = rot
    e.empty_display_size = 0.3
    return e


def build_foil(side, mats, parent):
    """Straight wide-chord canting arm, deployed 35 deg from vertical, T wing and ballast bulb at the
    tip. Pivot_Foil_* sits on the longitudinal cant axis; FoilArm_* is its mesh."""
    name = "Port" if side > 0 else "Stbd"
    piv = pivot_empty(f"Pivot_Foil_{name}", foil_pivot(side), parent)
    L = (foil_pivot(side)[2] - FOIL_TIP_Z) / math.cos(ARM_ANG)
    d = np.array([0.0, side * math.sin(ARM_ANG), -math.cos(ARM_ANG)])
    ts = np.linspace(-0.40, L, 26)
    path = [d * t for t in ts]
    frac = (ts - ts[0]) / (ts[-1] - ts[0])
    arm = sweep(path, list(0.80 - 0.22 * frac), 0.14, le_frac=0.40, n=18)
    tip = d * L
    W, span = 28, 3.00                                   # high-aspect T wing, gull droop to the tips
    wp, wc = [], []
    for i in range(W + 1):
        q = 2 * i / W - 1; a = abs(q)
        wp.append((tip[0] - 0.06 * a, tip[1] + q * span / 2, tip[2] - 0.15 * a ** 1.6))
        c = 0.45 - 0.27 * a
        if a > 0.93:
            c *= math.sqrt(max(1 - ((a - 0.93) / 0.07) ** 2, 0.1))
        wc.append(c)
    wing = sweep(wp, wc, 0.12, le_frac=0.35, n=16)
    Lb, Rb = 1.50, 0.15
    rings = []
    for kk in range(1, 44):
        s_ = kk / 44
        r = Rb * math.sqrt(1 - (1 - s_ / 0.25) ** 2) if s_ < 0.25 else Rb * (1 - ((s_ - 0.25) / 0.75) ** 2.0) ** 0.9
        r = max(r, 0.008)
        rings.append([(0.62 - Lb * s_, tip[1] + r * math.cos(2 * math.pi * j / 20), tip[2] + r * math.sin(2 * math.pi * j / 20))
                      for j in range(20)])
    v, f, uv, mi = merge([(arm, 0), (wing, 0), (loft(rings), 1)])
    new_obj(f"FoilArm_{name}", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=piv, sharp_deg=60)
    return piv


def build_rudder(mats, parent):
    """Centreline T rudder at the transom: Pivot_Rudder on the vertical stock axis at deck level;
    Rudder_Pivot is its mesh (round stock through the hull, slim NACA blade, T elevator)."""
    zd = deck_z(X_RUD)
    piv = pivot_empty("Pivot_Rudder", (X_RUD, 0, zd), parent)
    zb = half_section(X_RUD)[-1][2] - zd                 # hull bottom at the stock, local
    stock = tube((0, 0, -0.02), (0, 0, zb - 0.02), 0.055)
    path = smooth_path([(0, 0, zb + 0.06), (0, 0, zb - 1.0), (-0.02, 0, RUD_TIP_Z - zd)], 8)
    t = np.linspace(0, 1, len(path))
    blade = sweep(path, list(0.40 - 0.10 * t), 0.12, le_frac=0.33, n=16)
    zt = RUD_TIP_Z - zd + 0.05
    W, span = 18, 1.40
    wp, wc = [], []
    for i in range(W + 1):
        q = 2 * i / W - 1; a = abs(q)
        wp.append((-0.02 - 0.04 * a, q * span / 2, zt))
        c = 0.30 - 0.15 * a
        if a > 0.9:
            c *= math.sqrt(max(1 - ((a - 0.9) / 0.1) ** 2, 0.1))
        wc.append(c)
    elev = sweep(wp, wc, 0.12, le_frac=0.35, n=14)
    rings = []
    for kk in range(1, 30):
        s_ = kk / 30
        r = 0.055 * (math.sqrt(1 - (1 - s_ / 0.25) ** 2) if s_ < 0.25 else (1 - ((s_ - 0.25) / 0.75) ** 2) ** 0.8)
        rings.append([(0.24 - 0.62 * s_, max(r, 0.006) * math.cos(2 * math.pi * j / 16), zt + max(r, 0.006) * math.sin(2 * math.pi * j / 16))
                      for j in range(16)])
    v, f, uv, mi = merge([(stock, 1), (blade, 0), (elev, 0), (loft(rings), 1)])
    new_obj("Rudder_Pivot", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=piv, sharp_deg=60)
    return piv


# ---------------------------------------------------------------- rig and deck gear
def stem_head():
    x, y, z = half_section(X_BOW - 0.03)[0]
    return (x - 0.02, 0.0, z - 0.02)


def build_mast(mats, parent):
    """Boomless rig: D-section wing mast (Mast_Pivot) on Pivot_Mast, one set of swept spreaders,
    cap and lower shrouds to deck-edge chainplates, headstay to the stem head."""
    from mathutils import Vector
    piv = pivot_empty("Pivot_Mast", (X_MAST, 0, deck_z(X_MAST)), parent, (0, -MAST_RAKE, 0))
    path = [(0, 0, z) for z in np.linspace(-0.25, MAST_LEN, 36)]
    t = np.linspace(0, 1, len(path))
    ch = [0.50 if tt < 0.6 else 0.50 - 0.26 * ((tt - 0.6) / 0.4) ** 1.3 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.42, le_frac=0.25)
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
        parts.append((sweep(sp, list(np.linspace(0.13, 0.08, len(sp))), 0.24, le_frac=0.35, n=12), 0))
        cap = (-0.05, 0.0, MAST_LEN * 0.86)
        parts.append((tube(cap, tipp, 0.011), 0))
        parts.append((tube(tipp, chain, 0.011), 0))
        parts.append((tube((-0.05, 0.0, SPREADER_H - 0.25), chain, 0.010), 0))
    parts.append((tube((0.05, 0.0, MAST_LEN * 0.84), loc(stem_head()), 0.013), 0))
    v, f, uv, mi = merge(parts)
    new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=piv)
    return piv


def deck_track(xc, bow, half, z_lift=0.008):
    pts = [(xc - bow * (1 - (y / half) ** 2), y, deck_z(xc - bow * (1 - (y / half) ** 2), abs(y)) + z_lift)
           for y in np.linspace(-half, half, 21)]
    return sweep(pts, [0.06] * len(pts), 0.40, le_frac=0.5, n=10)


def build_deck_gear(mats, parent):
    parts = []
    parts.append((deck_track(1.40, -0.22, 0.85), 0))     # self-tacking jib track, curved aft
    parts.append((deck_track(-4.72, 0.18, 0.95), 0))     # mainsheet traveller across the aft deck
    sx, sy, sz = stem_head()
    parts.append((tube((sx - 0.05, 0, sz - 0.03), (sx - 0.05, 0, sz + 0.06), 0.03), 0))   # headstay tack
    # helm wheels at the front of each helm seat, shaft into the seat back
    k = (deck_hb(X_DIV) - radii(X_DIV)[0]) / DECK_N[-1]
    x0 = X_DIV - 0.30
    for side in (1, -1):
        yc = side * 0.79 * k
        zc_ = deck_z(x0, abs(yc)) - 0.16
        R, rr = 0.22, 0.02
        rings = []
        for kk in range(25):
            a = 2 * math.pi * kk / 24
            c = np.array([x0, yc + R * math.cos(a), zc_ + R * math.sin(a)])
            rad = np.array([0, math.cos(a), math.sin(a)])
            rings.append([c + rr * (math.cos(b) * np.array([1.0, 0, 0]) + math.sin(b) * rad)
                          for b in np.linspace(0, 2 * math.pi, 10, endpoint=False)])
        parts.append((loft(rings, cap_start=False, cap_end=False), 0))
        for a in (0.0, 2.094, 4.189):
            parts.append((tube((x0, yc, zc_), (x0, yc + R * math.cos(a), zc_ + R * math.sin(a)), 0.011), 0))
        parts.append((tube((x0, yc, zc_), (X_DIV - 0.05, yc, zc_ + 0.03), 0.032), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"]], mi, parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.86, 0.87, 0.88), 0.30),
        "deck": material("Deck_NonSkid", (0.20, 0.21, 0.23), 0.8),
        "trim": material("Trim_DeckEdge", (0.04, 0.04, 0.045), 0.4),
        "cockpit": material("Cockpit_Carbon", (0.03, 0.03, 0.035), 0.75),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "foil": material("Foil_Carbon", (0.08, 0.08, 0.09), 0.3, 0.3),
        "window": material("Window_Tint", (0.02, 0.025, 0.03), 0.06, 0.3),
    }
    root = bpy.data.objects.new("AC40", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_windscreens(mats, root)
    build_deck_gear(mats, root)
    build_rudder(mats, root)
    build_foil(1, mats, root)
    build_foil(-1, mats, root)
    build_mast(mats, root)

    import bmesh, shutil
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    for name, rgb in (("Livery_Hull", (0.42, 0.47, 0.52)), ("Deck_NonSkid", (0.27, 0.29, 0.32))):
        bpy.data.materials[name].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_sheet.blend"))
    from mathutils import Vector
    dg = bpy.context.evaluated_depsgraph_get()
    pts = [ob.matrix_world @ Vector(c) for ob in scn.objects if ob.type == 'MESH' for c in ob.bound_box]
    hull = bpy.data.objects["Hull"]
    hp = [hull.matrix_world @ v.co for v in hull.data.vertices]
    print("hull x %.2f..%.2f  y +-%.2f  z %.2f..%.2f" % (min(p.x for p in hp), max(p.x for p in hp),
          max(p.y for p in hp), min(p.z for p in hp), max(p.z for p in hp)))
    print("all  x %.2f..%.2f  y +-%.2f  z %.2f..%.2f" % (min(p.x for p in pts), max(p.x for p in pts),
          max(p.y for p in pts), min(p.z for p in pts), max(p.z for p in pts)))
    for ob in scn.objects:
        if ob.name.startswith("Pivot_"):
            print("pivot", ob.name, tuple(round(c, 3) for c in ob.matrix_world.translation))
    print("tris", sum(len(p.vertices) - 2 for ob in scn.objects if ob.type == 'MESH'
                      for p in ob.evaluated_get(dg).data.polygons))
    print("built", SLUG)


main()
