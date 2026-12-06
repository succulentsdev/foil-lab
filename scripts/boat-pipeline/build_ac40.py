"""Procedural AC40 (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_ac40.py
  or  python3 scripts/boat-pipeline/build_ac40.py   (pip bpy)
Writes build/ac40.blend, build/ac40_sheet.blend (clay colours for render sheets) and
assets/ac40.glb (+Y up), copied to assets/models/boats/ac40/ for the sim.

Sources: AC40 class figures (Wikipedia, McConaghy Boats): hull 11.80 m, beam 3.38 m, draft 3.50 m
foil down, mast 17.92 m, ~2000 kg, crew of four. Canting ballasted T-wing foil arms on deck-edge
bearings, centreline T rudder hung at the stern under a tripod A-frame, D-section mast, twin-skin
main, self-tacking jib. Lines follow ETNZ's Te Rehutai family as seen in the McConaghy render and
side photos in refs/ac40: full round blunt bow, stern tapering to a narrow transom, flat sheer,
tall topsides turning under at a rounded edge into a concave underside round a deep centreline
bustle under the forward 60%, and four recessed crew pods (trimmers forward, helms aft).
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
BOW_ROUND = 0.55                 # planform: full round nose over the last BOW_ROUND m
NOSE_TOP = 0.10                  # profile radius where the deck rolls over into the stem
NOSE_FOOT = 0.32                 # profile radius where the forefoot rolls up into the stem
CROWN = 0.06                     # deck camber at the centreline
SPINE = 0.07                     # low raised centre spine along the deck
SPINE_W = 0.45

# Half-breadth at the widest point (the rounded edge): widest just aft of midships, stern tapering
# to a narrow transom, bow carried full into a round nose
HB = [(-5.90, 0.80), (-5.00, 1.20), (-4.00, 1.45), (-2.50, 1.64), (-1.00, 1.69), (0.50, 1.68),
      (2.00, 1.58), (3.30, 1.38), (4.40, 1.10), (5.20, 0.82), (5.90, 0.62)]
SHEER = [(-5.90, 0.84), (-3.00, 0.90), (0.00, 0.95), (3.00, 0.96), (5.00, 0.94), (5.90, 0.92)]
Z_EDGE = [(-5.90, 0.52), (-4.00, 0.36), (-2.00, 0.22), (0.00, 0.16), (2.50, 0.16), (4.50, 0.20), (5.90, 0.30)]
# underside level at the centreline before the bustle, bustle depth below it, bustle half-width
Z_FLAT = [(-5.90, 0.40), (-4.00, 0.20), (-2.00, 0.03), (0.00, -0.04), (2.50, -0.05), (4.50, -0.03), (5.90, 0.04)]
BUSTLE = [(-5.90, 0.00), (-4.50, 0.04), (-3.00, 0.15), (-1.00, 0.33), (1.50, 0.38), (3.50, 0.36), (5.00, 0.28), (5.90, 0.20)]
BUSTLE_W = [(-5.90, 0.30), (-3.00, 0.55), (0.00, 0.75), (3.00, 0.75), (5.90, 0.45)]

# Crew pods (x0, x1, depth): trimmers just aft of the mast, helms aft
PODS = [(-1.55, -0.25, 0.55), (-4.05, -2.65, 0.45)]
POD_WALL = 0.06
# Deck columns at a nominal 1.55 m half-deck: centre spine, pod inner wall (5 top, 6 floor),
# pod floor, pod outer wall (10 floor, 11 top), side deck to the edge round
DECK_N = [0.0, 0.12, 0.24, 0.34, 0.42, 0.50, 0.55, 0.70, 0.86, 1.02, 1.17, 1.22, 1.30, 1.38, 1.46, 1.55]
POD_COLS = range(6, 11)
NU = 24                          # underside points per half-section

# Appendage / rig stations
X_FOIL = -0.10                   # cant axis, on the deck-edge bearing just aft of the mast
X_MAST = 0.40
MAST_LEN = 17.90
MAST_RAKE = math.radians(3.0)
GOOSENECK = 0.48
BOOM_LEN = 4.60
X_RUD = -5.40                    # rudder stock axis
RUD_TIP_Z = -2.45
FOIL_TIP_DZ = -4.05              # arm tip (bulb centre) below the cant axis: 3.5 m draft foil down
X_TACK = 5.15


# ---------------------------------------------------------------- hull
def bow_factor(x):
    x0 = X_BOW - BOW_ROUND
    if x <= x0:
        return 1.0
    return max(math.sqrt(max(1 - ((x - x0) / BOW_ROUND) ** 2, 0.0)), 0.02)


def edge_hb(x):
    return interp(HB, x) * bow_factor(x)


def radii(x):
    s = min(1.0, edge_hb(x) / 0.7)
    return 0.06 * s, 0.16 * s, 0.05 * s          # deck-edge radius, under-edge radius, topside flare


def deck_hb(x):
    return edge_hb(x) - radii(x)[2]


def deck_z(x, y=0.0):
    yd = deck_hb(x)
    c = CROWN * min(1.0, yd / 0.8) * (1 - min(abs(y) / yd, 1.0) ** 2)
    q = abs(y) / SPINE_W
    fade = min(max((x - X_STERN - 0.3) / 1.2, 0.0), 1.0) * min(max((X_BOW - 0.9 - x) / 1.5, 0.0), 1.0)
    sp = SPINE * fade * (1 - q * q) ** 2 if q < 1 else 0.0
    return interp(SHEER, x) + c + sp


POD_CORNER = 0.24                # plan radius of the pod corners


def pod_depth(x):
    for x0, x1, d in PODS:
        if x0 <= x <= x1:
            t = min((x - x0) / POD_WALL, (x1 - x) / POD_WALL, 1.0)
            return d * max(t, 0.0)
    return 0.0


def pod_inset(x):
    """How far the pod opening's sides pull in near its ends, so the corners are round in plan."""
    for x0, x1, _ in PODS:
        if x0 <= x <= x1:
            e = min(x - x0, x1 - x)
            if e < POD_CORNER:
                return POD_CORNER * (1 - math.sqrt(max(1 - (1 - e / POD_CORNER) ** 2, 0.0)))
    return 0.0


def deck_cols(x, k):
    ys = [yn * k for yn in DECK_N]
    a = pod_inset(x)
    if a > 0:
        ys[5] += a; ys[6] += a; ys[10] -= a; ys[11] -= a
        for c in (7, 8, 9):
            ys[c] = ys[6] + (ys[10] - ys[6]) * (c - 6) / 4
    return ys


def half_section(x):
    """Port half polyline from the deck centre to the bottom centreline."""
    zs, ze, zfl = interp(SHEER, x), interp(Z_EDGE, x), interp(Z_FLAT, x)
    D = interp(BUSTLE, x)
    ysE = edge_hb(x)
    rt, re, fl = radii(x)
    yd = ysE - fl
    wb = min(interp(BUSTLE_W, x), 0.75 * ysE)
    k = (yd - rt) / DECK_N[-1]
    dep = pod_depth(x)
    pts = []
    for c, y in enumerate(deck_cols(x, k)):              # deck, with the pods sunk into it
        pts.append((x, y, deck_z(x, y) - (dep if c in POD_COLS else 0.0)))
    zt = zs - rt
    for a in np.linspace(90, 0, 5)[1:]:                  # rounded deck-edge lip
        r = math.radians(a)
        pts.append((x, yd - rt + rt * math.cos(r), zt + rt * math.sin(r)))
    z_top, z_bot = zt, ze + re                           # tall topside, flaring out to the edge
    for t in np.linspace(0, 1, 6)[1:]:
        pts.append((x, yd + fl * math.sin(0.5 * math.pi * t), z_top + (z_bot - z_top) * t))
    for a in np.linspace(0, -90, 6)[1:]:                 # edge turns under like a wingtip
        r = math.radians(a)
        pts.append((x, ysE - re + re * math.cos(r), z_bot + re * math.sin(r)))
    yu = ysE - re
    for i in range(1, NU + 1):                           # concave underside round the centreline bustle
        s_ = (1 + math.cos(math.pi * i / NU)) / 2
        y = yu * s_
        zf = zfl + (ze - zfl) * s_ ** 2.0
        q = y / wb
        bell = (1 - q * q) ** 2 if q < 1 else 0.0
        pts.append((x, y, zf - D * bell))
    def roll(r):                                         # circular roll-off over the last r m
        u = (x - (X_BOW - r)) / r
        return r * (1 - math.sqrt(max(1 - u * u, 0.0))) if u > 0 else 0.0
    dt, db = roll(NOSE_TOP), roll(NOSE_FOOT)
    if dt or db:                                         # blunt stem: round its top and foot in profile
        zt_, zb_ = zs + CROWN, zfl - D
        out = []
        for px, py, pz in pts:
            h = min(max((pz - zb_) / (zt_ - zb_), 0.0), 1.0)
            out.append((px, py, pz - dt * h ** 2 + db * (1 - h) ** 2))
        pts = out
    return pts


def full_section(x):
    half = half_section(x)
    mirror = [(px, -py, pz) for px, py, pz in half[1:-1]][::-1]
    return half + mirror


def stations():
    xs = list(np.linspace(X_STERN, X_BOW - 0.8, 150))
    walls = []
    for x0, x1, _ in PODS:
        walls += [x0, x0 + POD_WALL, x1 - POD_WALL, x1]
        walls += [x0 + POD_WALL + (POD_CORNER - POD_WALL) * t for t in (0.25, 0.5, 0.75, 1.0)]
        walls += [x1 - POD_WALL - (POD_CORNER - POD_WALL) * t for t in (0.25, 0.5, 0.75, 1.0)]
    xs = [x for x in xs if min(abs(x - w) for w in walls) > 0.025] + walls
    xs += [X_BOW - 0.8 + 0.8 * math.sin(0.5 * math.pi * t) for t in np.linspace(0, 1, 34)[1:]]
    return sorted(xs)


def build_hull(mats, parent):
    xs = stations()
    rings = [full_section(x) for x in xs]
    u = [(xx - X_STERN) / LOA for xx in xs]
    v, f, uv, fv = loft(rings, cap_start="ngon", cap_end="ngon", u_vals=u)
    n = len(rings[0]); nh = n // 2 + 1
    kh = lambda j: j if j < nh else n - j
    pod_ring = [pod_depth(x) > 0 for x in xs]
    mi = []
    for fi, j in enumerate(fv):
        if j < 0:
            mi.append(0); continue
        i = fi // n
        lo, hi = sorted((kh(j), kh((j + 1) % n)))
        if hi <= 15:
            in_pod = (pod_ring[i] or pod_ring[i + 1]) and lo >= 5 and hi <= 11
            mi.append(3 if in_pod else 1)
        elif lo >= 15 and hi <= 19:
            mi.append(2)
        else:
            mi.append(0)
    ob = new_obj("Hull", v, f, uv, [mats["livery"], mats["deck"], mats["trim"], mats["cockpit"]], mi,
                 parent=parent, sharp_deg=48)
    wn = ob.modifiers.new("WeightedNormals", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    return ob


# ---------------------------------------------------------------- appendages
def foil_pivot(side):
    return (X_FOIL, side * (deck_hb(X_FOIL) - 0.10), interp(SHEER, X_FOIL) - 0.24)


# (outboard, dz) from the cant axis, modelled canted down. The first point runs back inside the
# hull to the bearing. Short outboard run, smooth elbow, long vertical leg to the ballast bulb.
FOIL_OUT = 1.00                  # arm tip outboard of the cant axis
FOIL_CTRL = [(-0.35, 0.04), (0.0, 0.0), (0.40, -0.09), (0.74, -0.40), (0.93, -1.00), (1.00, -1.80),
             (1.01, -2.80), (1.005, -3.60), (FOIL_OUT, FOIL_TIP_DZ)]


def build_foil(name, side, mats, parent):
    path = smooth_path([(0.0, side * o, d) for o, d in FOIL_CTRL], 10)
    t = np.linspace(0, 1, len(path))
    arm = sweep(path, list(0.62 - 0.14 * t), 0.15, le_frac=0.40, n=18)
    tip = np.array([0.0, side * FOIL_OUT, FOIL_TIP_DZ])
    # T wing across the boat, slight anhedral to the tips, through the ballast bulb
    W, span = 24, 2.80
    wp, wc = [], []
    for i in range(W + 1):
        q = 2 * i / W - 1
        a = abs(q)
        wp.append((tip[0] - 0.05 * a, tip[1] + side * q * span / 2, tip[2] - 0.10 * a ** 1.6))
        c = 0.40 - 0.20 * a
        if a > 0.92:
            c *= math.sqrt(max(1 - ((a - 0.92) / 0.08) ** 2, 0.1))
        wc.append(c)
    wing = sweep(wp, wc, 0.12, chord_dir=(1, 0, 0), le_frac=0.35, n=16)
    L, R = 1.40, 0.14
    rings = []
    for kk in range(1, 40):
        s_ = kk / 40
        r = R * math.sqrt(1 - (1 - s_ / 0.25) ** 2) if s_ < 0.25 else R * (1 - ((s_ - 0.25) / 0.75) ** 2.2) ** 0.8
        r = max(r, 0.01)
        rings.append([(0.62 - L * s_, tip[1] + r * math.cos(2 * math.pi * j / 20), tip[2] + r * math.sin(2 * math.pi * j / 20))
                      for j in range(20)])
    bulb = loft(rings)
    v, f, uv, mi = merge([(arm, 0), (wing, 0), (bulb, 1)])
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent, sharp_deg=60)
    ob.location = foil_pivot(side)
    return ob


def rudder_head_z():
    return deck_z(X_RUD) + 0.62


def build_rudder(mats, parent):
    """Centreline T rudder: origin on the stock axis at the A-frame bearing; balanced spade blade."""
    zh = rudder_head_z()
    zd = deck_z(X_RUD) - zh                                # deck level in local z
    stock = tube((0, 0, 0.10), (0, 0, zd - 0.05), 0.055)
    path = smooth_path([(0, 0, zd + 0.02), (0, 0, zd - 1.2), (-0.02, 0, RUD_TIP_Z - zh)], 8)
    t = np.linspace(0, 1, len(path))
    blade = sweep(path, list(0.42 - 0.10 * t), 0.13, le_frac=0.35, n=16)
    zt = RUD_TIP_Z - zh + 0.06
    W, span = 16, 1.40
    wp, wc = [], []
    for i in range(W + 1):
        q = 2 * i / W - 1; a = abs(q)
        wp.append((-0.02 - 0.03 * a, q * span / 2, zt))
        c = 0.30 - 0.14 * a
        if a > 0.9:
            c *= math.sqrt(max(1 - ((a - 0.9) / 0.1) ** 2, 0.1))
        wc.append(c)
    elev = sweep(wp, wc, 0.12, le_frac=0.35, n=14)
    rings = []
    for kk in range(1, 30):
        s_ = kk / 30
        r = 0.06 * (math.sqrt(1 - (1 - s_ / 0.25) ** 2) if s_ < 0.25 else (1 - ((s_ - 0.25) / 0.75) ** 2) ** 0.8)
        r = max(r, 0.008)
        rings.append([(0.22 - 0.62 * s_, r * math.cos(2 * math.pi * j / 16), zt + r * math.sin(2 * math.pi * j / 16)) for j in range(16)])
    v, f, uv, mi = merge([(stock, 1), (blade, 0), (elev, 0), (loft(rings), 1)])
    ob = new_obj("Pivot_Rudder", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent, sharp_deg=60)
    ob.location = (X_RUD, 0, zh)
    return ob


# ---------------------------------------------------------------- rig and deck gear
def build_mast(mats, parent):
    path = [(0, 0, z) for z in np.linspace(-0.25, MAST_LEN, 34)]
    t = np.linspace(0, 1, len(path))
    ch = [0.50 if tt < 0.6 else 0.50 - 0.26 * ((tt - 0.6) / 0.4) ** 1.3 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.42, le_frac=0.25)     # D section: fat round leading edge
    ob = new_obj("Pivot_Mast", v, f, uv, [mats["hardware"]], parent=parent)
    ob.location = (X_MAST, 0, deck_z(X_MAST))
    ob.rotation_euler = (0, -MAST_RAKE, 0)
    rings = []
    for k in range(14):
        s = k / 13
        hgt = 0.22 - 0.08 * s; wid = 0.09 - 0.02 * s
        rings.append([(-0.28 - BOOM_LEN * s, wid * math.cos(a), hgt * 0.5 * math.sin(a))
                      for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
    bv, bf, buv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", bv, bf, buv, [mats["hardware"]], parent=ob)
    boom.location = (0, 0, GOOSENECK)
    boom.rotation_euler = (0, MAST_RAKE + math.radians(1.5), 0)
    return ob


def build_rigging(mats, mast):
    """Jib stay to the tack, cap shrouds to the deck edge. Parented to the mast; ends placed from
    world positions so each wire runs from inside the mast section to just under the deck."""
    from mathutils import Vector
    mw = mast.matrix_world.copy(); inv = mw.inverted()
    on_mast = lambda h: mw @ Vector((0, 0, h))
    tack = Vector((X_TACK, 0, deck_z(X_TACK) + 0.06))
    stays = [(on_mast(MAST_LEN * 0.84), tack)]
    xs = X_MAST - 0.55
    for side in (1, -1):
        ys = side * (deck_hb(xs) - 0.10)
        stays.append((on_mast(MAST_LEN * 0.86), Vector((xs, ys, deck_z(xs, ys) - 0.01))))
    parts = [(tube(inv @ a, inv @ b, r), 0) for (a, b), r in zip(stays, (0.014, 0.012, 0.012))]
    v, f, uv, mi = merge(parts)
    return new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=mast)


def build_deck_gear(mats, parent):
    parts = []
    zh = rudder_head_z()
    zc = zh - 0.05
    # rudder bearing collar and tripod A-frame down to the aft deck
    parts.append((tube((X_RUD, 0, zh + 0.04), (X_RUD, 0, zh - 0.14), 0.085), 0))
    for side in (1, -1):
        p0 = (X_RUD + 1.05, side * 0.40, deck_z(X_RUD + 1.05, 0.40) - 0.01)
        parts.append((tube(p0, (X_RUD + 0.07, side * 0.04, zc), 0.040, 0.030), 0))
    p0 = (X_STERN + 0.12, 0, deck_z(X_STERN + 0.12) - 0.01)
    parts.append((tube(p0, (X_RUD - 0.07, 0, zc - 0.03), 0.035, 0.028), 0))
    # self-tacking jib track: an arc across the deck ahead of the mast
    track = [(1.32 - 0.25 * (y / 0.9) ** 2, y, deck_z(1.32 - 0.25 * (y / 0.9) ** 2, y) + 0.012)
             for y in np.linspace(-0.9, 0.9, 19)]
    parts.append((sweep(track, [0.07] * len(track), 0.5, le_frac=0.5, n=10), 0))
    # helm wheels at the front wall of each aft pod (the helms steer with wheels)
    x0 = PODS[1][1] - 0.22
    for side in (1, -1):
        yc = side * 0.86 * deck_hb(x0) / 1.62
        zc_ = deck_z(x0, abs(yc)) - 0.12
        R, rr = 0.24, 0.022
        rings = []
        for kk in range(25):
            a = 2 * math.pi * kk / 24
            c = np.array([x0, yc + R * math.cos(a), zc_ + R * math.sin(a)])
            n1, n2 = np.array([1.0, 0, 0]), np.array([0, -math.sin(a), math.cos(a)])
            rings.append([c + rr * (math.cos(b) * n1 + math.sin(b) * np.array([0, math.cos(a), math.sin(a)]))
                          for b in np.linspace(0, 2 * math.pi, 10, endpoint=False)])
        parts.append((loft(rings, cap_start=False, cap_end=False), 0))
        for a in (0.0, 2.094, 4.189):                      # three spokes to the hub
            parts.append((tube((x0, yc, zc_), (x0, yc + R * math.cos(a), zc_ + R * math.sin(a)), 0.012), 0))
        parts.append((tube((x0, yc, zc_), (x0 + 0.24, yc, zc_ + 0.05), 0.035), 0))   # shaft into the pod wall
    # jib tack fitting
    parts.append((tube((X_TACK, 0, deck_z(X_TACK) - 0.02), (X_TACK, 0, deck_z(X_TACK) + 0.08), 0.035), 0))
    # foil-arm bearing housings: low faired blisters where the arms enter the topside
    for side in (1, -1):
        px, py, pz = foil_pivot(side)
        yo = side * (deck_hb(X_FOIL) + 0.01)
        rings = []
        for kk in range(1, 30):
            s_ = kk / 30
            hx = 0.80 * math.cos(math.pi * (1 - s_))       # long, low fairing along x
            r = 0.15 * math.sin(math.pi * s_) ** 0.7
            rings.append([(px + hx, yo - side * 0.05 + side * r * max(math.cos(a), -0.3) * 0.40,
                           pz + r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 20, endpoint=False)])
        parts.append((loft(rings), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"]], mi, parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.86, 0.87, 0.88), 0.30),
        "deck": material("Deck_NonSkid", (0.30, 0.31, 0.33), 0.8),
        "trim": material("Trim_DeckEdge", (0.04, 0.04, 0.045), 0.4),
        "cockpit": material("Cockpit_Interior", (0.05, 0.05, 0.055), 0.7),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "foil": material("Foil_Carbon", (0.08, 0.08, 0.09), 0.3, 0.3),
    }
    root = bpy.data.objects.new("AC40", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_deck_gear(mats, root)
    build_rudder(mats, root)
    build_foil("Pivot_Foil_Port", 1, mats, root)
    build_foil("Pivot_Foil_Stbd", -1, mats, root)
    mast = build_mast(mats, root)
    bpy.context.view_layer.update()
    build_rigging(mats, mast)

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
    for name, rgb in (("Livery_Hull", (0.42, 0.47, 0.52)), ("Deck_NonSkid", (0.62, 0.55, 0.45))):
        bpy.data.materials[name].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_sheet.blend"))
    from mathutils import Vector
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
    print("tris", sum(len(p.vertices) - 2 for ob in scn.objects if ob.type == 'MESH' for p in ob.data.polygons))
    print("built", SLUG)


main()
