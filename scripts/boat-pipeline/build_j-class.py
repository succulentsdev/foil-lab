"""Procedural J-class yacht (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_j-class.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_j-class.py
Writes build/j-class.blend, build/j-class_hull.blend (rig hidden, for hull render sheets)
and assets/j-class.glb (+Y up), copied to assets/models/boats/j-class/ for the sim.

Sources: Wikipedia J Class table (Ranger 1937: LOA 41.2, LWL 26.5, beam 6.35, draft 4.6; Endeavour II LWL 26.5),
Dykstra J5 Ranger (LOA 41.65, beam 6.41, draft 4.9), Wikipedia "165 ft masts". Profile, overhangs, keel, rudder and
rig proportions measured off Wikipedia's J_Class_sail_plan.svg (refs/j-class/). Deck layout from Endeavour and
Velsheda photos (flush teak deck, low varnished deckhouses, dark topsides, narrow raked transom).
"""
import math, os
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "j-class"

# ---------------------------------------------------------------- principal dimensions
LOA = 41.2
X_STERN, X_BOW = -LOA / 2, LOA / 2
N_STATIONS = 96
TRANSOM_RAKE = 0.9                       # transom face: top sits aft of its lower edge (dx per dz)

# Sheer (deck edge) z(x): low, nearly straight sheer rising to the spoon bow
SHEER = [(-20.6, 1.70), (-14.0, 1.66), (-6.0, 1.72), (2.0, 1.84), (10.0, 2.02), (16.0, 2.22), (20.6, 2.45)]
# Canoe body (hull bottom on the centreline, keel excluded): long counter aft, spoon bow forward
CANOE = [(-20.6, 1.10), (-17.0, 0.60), (-13.5, 0.00), (-11.0, -0.42), (-8.0, -0.85), (-4.0, -1.20), (0.0, -1.30),
         (4.0, -1.20), (8.0, -0.85), (11.0, -0.45), (13.9, 0.00), (16.0, 0.55), (18.0, 1.15), (19.6, 1.80),
         (20.6, 2.30)]
# Half-breadth at the sheer
HALF_B = [(-20.6, 0.55), (-19.0, 1.10), (-17.0, 1.65), (-14.0, 2.35), (-10.0, 2.90), (-5.0, 3.15), (-1.0, 3.20),
          (3.0, 3.17), (7.0, 3.00), (11.0, 2.60), (14.0, 2.10), (17.0, 1.35), (19.0, 0.75), (20.6, 0.18)]
# Section fullness exponent along the hull (fraction stern->bow): broad flat counter, round midships, fine V bow
# a: how long the topsides stay near full beam before the bilge turns; c: bottom shape (0.5 flat, 1 straight V)
SEC_A = [(0.0, 2.5), (0.25, 2.2), (0.5, 1.95), (0.75, 1.75), (1.0, 1.5)]
SEC_C = [(0.0, 0.55), (0.2, 0.65), (0.35, 0.82), (0.6, 0.86), (0.85, 0.95), (1.0, 1.0)]
CROWN = 0.10                            # deck crown at full beam

# Keel: rudder hinge line (keel trailing edge) and the long sloping keel bottom / forefoot line
HINGE_TOP = (-9.8, -0.55)
HINGE_BOT = (-6.6, -4.62)               # aft lower corner of the keel = max draft
KEEL_LINE = [(-6.6, -4.62), (-5.0, -4.55), (-3.0, -4.38), (-1.0, -4.08), (1.5, -3.50), (4.5, -2.55),
             (7.5, -1.45), (9.5, -0.78)]
KEEL_T = 0.45                           # max keel half-thickness (lead ballast keel)
KEEL_TC = 0.20                          # cap: half-thickness / chord
KEEL_TE_T = 0.09                        # half-thickness at the hinge (rudder stock fairing)
KF = 1.8                                # garboard fillet size (x keel half-thickness)

MAST_X = 2.4
MASTHEAD_Z = 49.5
BOOM_LEN = 20.5
BOOM_Z = 4.0
FORESTAY_X = 18.3

# ring layout (per half section): deck, gunwale fillet, topside, boot top, bottom+keel
N_DECK, N_FIL, N_TOP, N_BOOT, N_BOT = 10, 5, 16, 3, 34
BOOT_H = 0.18                           # boot-top stripe height above the waterline


def pchip(table):
    xs, ys = (np.array(v, dtype=float) for v in zip(*table))
    h = np.diff(xs); d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]

    def f(x):
        k = int(np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2))
        t = (x - xs[k]) / h[k]
        h00, h10, h01, h11 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t, -2*t**3 + 3*t**2, t**3 - t**2
        return float(h00*ys[k] + h10*h[k]*m[k] + h01*ys[k+1] + h11*h[k]*m[k+1])
    return f


sheer, canoe, half_b, keel_line = pchip(SHEER), pchip(CANOE), pchip(HALF_B), pchip(KEEL_LINE)
sec_a, sec_c = pchip(SEC_A), pchip(SEC_C)
_kl_x = np.linspace(KEEL_LINE[0][0], KEEL_LINE[-1][0], 400)
_kl_z = np.array([keel_line(x) for x in _kl_x])


def hinge_x(z):
    return HINGE_BOT[0] + (HINGE_TOP[0] - HINGE_BOT[0]) * (z - HINGE_BOT[1]) / (HINGE_TOP[1] - HINGE_BOT[1])


def keel_le_x(z):
    return float(np.interp(z, _kl_z, _kl_x))


def keel_depth(x):
    """Bottom of the profile at x: keel bottom / hinge line where the keel is, else the canoe body."""
    zc = canoe(x)
    if HINGE_TOP[0] <= x <= HINGE_BOT[0]:
        return min(zc, HINGE_BOT[1] + (x - HINGE_BOT[0]) * (HINGE_TOP[1] - HINGE_BOT[1]) / (HINGE_TOP[0] - HINGE_BOT[0]))
    if HINGE_BOT[0] < x <= KEEL_LINE[-1][0]:
        return min(zc, keel_line(x))
    return zc


def naca_norm(xi):
    xi = min(max(xi, 0.0), 1.0)
    y = 0.2969 * math.sqrt(xi) - 0.1260 * xi - 0.3516 * xi**2 + 0.2843 * xi**3 - 0.1036 * xi**4
    return y / 0.1002


def keel_t(x, z):
    """Keel half-thickness at (x, z): horizontal NACA-like waterlines between the forefoot line and the hinge."""
    le, te = keel_le_x(z), hinge_x(z)
    chord = le - te
    if chord <= 1e-3 or x > le:
        return 0.0
    xi = (le - x) / chord
    tmax = KEEL_T - 0.035 * max(0.0, -1.3 - z)      # wineglass: keel thins with depth
    t = min(tmax, KEEL_TC * chord) * naca_norm(xi)
    if xi > 0.5:
        t = max(t, KEEL_TE_T * min(1.0, chord / 0.6))
    return t


def smax(a, b, k):
    return 0.5 * (a + b + math.sqrt((a - b) ** 2 + k * k)) if k > 0 else max(a, b)


def resample(poly, n, cluster=0.0):
    """n points along polyline poly (list of (y,z)) by arc length; cluster>0 packs points at both ends."""
    p = np.array(poly)
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, 1, n)
    if cluster:
        t = (1 - cluster) * t + cluster * (0.5 - 0.5 * np.cos(np.pi * t))
    tgt = t * s[-1]
    return list(zip(np.interp(tgt, s, p[:, 0]), np.interp(tgt, s, p[:, 1])))


def half_section(x):
    """Port half of a station from the deck centre to the bottom centre: list of (y, z) and a segment id per point
    (0 deck, 1 fillet, 2 topside, 3 boot top, 4 bottom). The counts per segment are fixed so material borders run
    clean along the hull."""
    zs, zc, B = sheer(x), canoe(x), max(half_b(x), 0.02)
    zk = keel_depth(x)
    D0 = max(zs - zc, 0.02)
    r = min(0.07, 0.25 * B, 0.3 * D0)
    zt = zs - r
    D = max(zt - zc, 0.01)
    fr = (x - X_STERN) / LOA
    a_e, c_e = sec_a(fr), sec_c(fr)
    crown = CROWN * (B / 3.2)
    pts = []
    # deck
    for k in range(N_DECK):
        y = (B - r) * k / N_DECK
        pts.append(((y, zs + crown * (1 - (y / B) ** 2)), 0))
    # gunwale fillet
    for k in range(N_FIL):
        a = 0.5 * math.pi * (1 - k / (N_FIL - 1))
        pts.append(((B - r + r * math.cos(a), zt + r * math.sin(a) + crown * (1 - ((B - r) / B) ** 2) * math.sin(a)), 1))
    # canoe body (dense), blended into the keel with a fillet (hollow garboards, wineglass section)
    keel = zk < zc - 0.02
    t_root = keel_t(x, zc) if keel else 0.0
    curve = []
    for tt in np.linspace(0, 1, 260)[1:]:
        u = 1 - (1 - tt) ** 2                            # depth fraction, packed toward the bottom
        y = B * max(1 - u ** a_e, 0.0) ** c_e
        z = zt - D * u
        if keel:
            y = smax(y, t_root, KF * t_root)
        curve.append((y, z))
    if keel:
        HF = 1.1
        for z in np.linspace(zc, zk, 160)[1:]:
            t = keel_t(x, z)
            kf = KF * t * max(0.0, 1 - (zc - z) / HF)
            curve.append((smax(0.0, t, kf), z))
        tb = curve[-1][0]
        if tb > 1e-3:                                    # rounded keel bottom
            z0 = curve[-1][1]
            for a in np.linspace(0, 0.5 * math.pi, 8)[1:]:
                curve.append((tb * math.cos(a), z0 - tb * 0.6 * math.sin(a)))
    if curve[-1][0] > 1e-4:
        curve.append((0.0, curve[-1][1]))
    curve = [(B, zt)] + curve
    # split the side curve at the boot top and the waterline (z falls monotonically along it)
    arr = np.array(curve)
    seg = np.linalg.norm(np.diff(arr, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    L = s[-1]

    def s_at(zc_):
        zz = arr[:, 1]
        if zz[-1] >= zc_:
            return None
        i = int(np.argmax(zz < zc_))
        f = (zz[i - 1] - zc_) / (zz[i - 1] - zz[i])
        return s[i - 1] + f * (s[i] - s[i - 1])
    eps = max(L * 1e-3, 1e-4)
    sa, sb = s_at(BOOT_H), s_at(0.0)
    if sb is None:
        sb = L - eps
    if sa is None:
        sa = sb - eps
    sa = min(max(sa, eps), L - 2 * eps)
    sb = min(max(sb, sa + eps * 0.5), L - eps)

    def sub(s0, s1, n, cluster=0.0, include_end=False):
        tt = np.linspace(0, 1, n + (1 if include_end else 0))
        if not include_end:
            tt = tt[:n]
        if cluster:
            tt = (1 - cluster) * tt + cluster * (0.5 - 0.5 * np.cos(np.pi * tt))
        tg = s0 + (s1 - s0) * tt
        return list(zip(np.interp(tg, s, arr[:, 0]), np.interp(tg, s, arr[:, 1])))
    for q in sub(0, sa, N_TOP, 0.3):
        pts.append((q, 2))
    for q in sub(sa, sb, N_BOOT):
        pts.append((q, 3))
    for q in sub(sb, L, N_BOT, 0.5, include_end=True):
        pts.append((q, 4))
    return pts


HALF_N = N_DECK + N_FIL + N_TOP + N_BOOT + N_BOT + 1
RING_N = 2 * HALF_N - 2


def station(x):
    half = half_section(x)
    port = [((x, y, z), sid) for (y, z), sid in half]
    stbd = [((x, -y, z), sid) for (y, z), sid in reversed(half[1:-1])]
    ring = port + stbd                                   # deck centre -> port -> keel -> stbd -> back to deck
    assert len(ring) == RING_N
    return ring


# ---------------------------------------------------------------- blender helpers
def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, smooth=True, parent=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    me.validate()
    if uvs is not None:
        uvl = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    if mats:
        for m in mats:
            me.materials.append(m)
        if mat_idx is not None:
            for poly, mi in zip(me.polygons, mat_idx):
                poly.material_index = mi
    for poly in me.polygons:
        poly.use_smooth = smooth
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
        if cap:
            c = len(verts)
            verts.append(tuple(np.array(rings[i]).mean(axis=0))); uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b)); fv.append(-1)
    return verts, faces, uvs, fv


def superellipse(a, b, n_pts=32, e=4.0):
    out = []
    for k in range(n_pts):
        t = 2 * math.pi * k / n_pts
        c, s = math.cos(t), math.sin(t)
        out.append((a * math.copysign(abs(c) ** (2 / e), c), b * math.copysign(abs(s) ** (2 / e), s)))
    return out


def tube(p0, p1, r0, r1=None, n=10):
    """Round tube between two points (rigging, posts)."""
    r1 = r0 if r1 is None else r1
    p0, p1 = Vector(p0), Vector(p1)
    d = (p1 - p0).normalized()
    a = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(a).normalized(); v = d.cross(u)
    rings = []
    for p, r in ((p0, r0), (p1, r1)):
        rings.append([tuple(p + r * (math.cos(2 * math.pi * k / n) * u + math.sin(2 * math.pi * k / n) * v)) for k in range(n)])
    return loft(rings)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv; f += [tuple(i + off for i in face) for face in pf]; mi += [m] * len(pf)
    return v, f, uv, mi


# ---------------------------------------------------------------- hull
def station_xs():
    t = np.linspace(0, 1, N_STATIONS)
    s = 0.55 * t + 0.45 * (0.5 - 0.5 * np.cos(np.pi * t))   # denser at both ends
    x0 = X_STERN + 0.5                                    # the raked transom adds ~0.5 m aft
    return x0 + (X_BOW - x0) * s


SEG_MAT = {0: 3, 1: 0, 2: 0, 3: 1, 4: 2}           # deck teak, topsides livery, boot top, antifouling


def build_hull(mats, parent):
    xs = station_xs()
    rings, segs = [], None
    for x in xs:
        st = station(float(x))
        pts = [list(p) for p, _ in st]
        segs = [sid for _, sid in st]
        # raked transom: shear the last stations so the top of the transom sits aft of its lower edge
        w = max(0.0, 1.0 - (x - X_STERN) / 1.2)
        if w > 0:
            zmin = min(p[2] for p in pts)
            for p in pts:
                p[0] -= TRANSOM_RAKE * w * (p[2] - zmin)
        rings.append(pts)
    u_vals = [(x - X_STERN) / LOA for x in xs]
    v, f, uv, fv = loft(rings, u_vals=u_vals)
    mi = []
    for j in fv:
        if j < 0:
            mi.append(0)                                  # transom and stem caps take the livery
        else:
            a, b = segs[j], segs[(j + 1) % RING_N]
            mi.append(SEG_MAT[max(a, b)] if a != 0 or b != 0 else 3)
    return new_obj("Hull", v, f, uv, [mats["livery"], mats["boot"], mats["bottom"], mats["deck"]], mi, parent=parent)


def deck_z(x, y):
    B = max(half_b(x), 0.02)
    return sheer(x) + CROWN * (B / 3.2) * (1 - (y / B) ** 2)


def deckhouse(x0, x1, half_w, h, r_plan=0.5, top_round=0.12):
    """Low varnished deckhouse: superellipse planform lofted up from below the deck, rounded top edge."""
    cx, a = 0.5 * (x0 + x1), 0.5 * (x1 - x0)
    plan = superellipse(a, half_w, 40, 7.0)
    base = min(deck_z(cx + px, py) for px, py in plan) - 0.1
    top = max(deck_z(cx + px, py) for px, py in plan) + h
    rings = []
    for k, (zz, sc) in enumerate([(base, 1.0), (top - top_round, 1.0), (top - top_round * 0.35, 0.985),
                                  (top, 0.95)]):
        rings.append([(cx + px * sc - (0 if sc == 1 else (1 - sc) * 0), py * sc, zz) for px, py in plan])
    return loft(rings, cap_start=False)


def build_deck_gear(mats, parent):
    parts = []
    # deckhouses (aft to fwd): doghouse/companionway, saloon house, skylights forward of the mast
    parts.append((deckhouse(-9.2, -6.4, 1.15, 0.58, top_round=0.07), 0))
    parts.append((deckhouse(-4.8, -1.2, 0.95, 0.36, top_round=0.06), 0))
    parts.append((deckhouse(4.4, 6.0, 0.55, 0.32), 0))
    parts.append((deckhouse(8.5, 9.6, 0.45, 0.28), 0))
    # sheet winches along both sides
    for wx, wy in ((-12.8, 2.3), (-11.2, 2.55), (-5.8, 2.75), (0.2, 2.8), (3.6, 2.6)):
        for s in (1, -1):
            zb = deck_z(wx, wy)
            parts.append((tube((wx, s * wy, zb - 0.05), (wx, s * wy, zb + 0.42), 0.21, 0.17, 14), 1))
    # steering pedestal + wheel
    wx = -14.6
    zb = deck_z(wx, 0)
    parts.append((tube((wx, 0, zb - 0.05), (wx + 0.05, 0, zb + 0.95), 0.12, 0.09, 12), 1))
    hub = Vector((wx + 0.12, 0, zb + 1.05))
    R, n = 0.95, 36
    for k in range(n):
        a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        p0 = hub + Vector((0, R * math.cos(a0), R * math.sin(a0)))
        p1 = hub + Vector((0, R * math.cos(a1), R * math.sin(a1)))
        parts.append((tube(p0, p1, 0.035, n=8), 1))
    for k in range(8):
        a = 2 * math.pi * k / 8
        parts.append((tube(hub, hub + Vector((0, R * math.cos(a), R * math.sin(a))), 0.025, n=6), 1))
    # varnished capping rail along the sheer
    rings = []
    for x in np.linspace(X_STERN + 0.75, X_BOW - 0.35, 140):
        B = half_b(x)
        rings.append((x, B))
    for s in (1, -1):
        rr = []
        for x, B in rings:
            yc, zb = s * (B - 0.07), deck_z(x, B - 0.07)
            rr.append([(x, yc + s * py, zb - 0.03 + pz) for py, pz in superellipse(0.065, 0.085, 12, 3.0)])
        parts.append((loft(rr), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("Deck_Fittings", v, f, uv, [mats["varnish"], mats["hardware"]], mi, parent=parent)


# ---------------------------------------------------------------- rig
def build_mast(mats, parent):
    """Pivot_Mast: mast with spreaders and standing rigging, origin at the mast step on deck. Pivot_Boom is a child
    with its origin on the gooseneck."""
    step_z = deck_z(MAST_X, 0)
    H = MASTHEAD_Z - step_z
    rings = []
    n_st = 28
    for k in range(n_st):
        t = k / (n_st - 1)
        taper = 1.0 if t < 0.72 else 1.0 - 0.55 * ((t - 0.72) / 0.28) ** 1.4
        chord, width = 0.78 * taper, 0.48 * taper
        z = -0.4 + (H + 0.4) * t
        sec = []
        for j in range(24):                               # pear-shaped mast section, round leading edge
            a = 2 * math.pi * j / 24
            c, s = math.cos(a), math.sin(a)
            xx = 0.5 * chord * c + (0.12 * chord if c < 0 else 0) * c
            yy = 0.5 * width * s * (1.0 - 0.25 * max(0.0, -c))
            sec.append((xx, yy, z))
        rings.append(sec)
    parts = [(loft(rings), 0)]
    # four spreader sets and shrouds
    chain_x = -0.6
    yb = half_b(MAST_X + chain_x) - 0.15
    zc = deck_z(MAST_X + chain_x, yb) - step_z
    spr = [(0.22, 2.9), (0.42, 2.55), (0.61, 2.1), (0.79, 1.55)]
    for s in (1, -1):
        prev = (chain_x, s * yb, zc)
        for frac, L in spr:
            z = H * frac
            tip = (0.0, s * L, z + 0.25)
            parts.append((tube((0, s * 0.2, z), tip, 0.07, 0.04, 8), 0))
            parts.append((tube(prev, tip, 0.022, n=6), 1))
            prev = tip
        parts.append((tube(prev, (0.0, s * 0.18, H * 0.93), 0.02, n=6), 1))
        # lowers straight to the chainplates
        parts.append((tube((chain_x + 0.4, s * yb, zc), (0, s * 0.22, H * 0.22), 0.022, n=6), 1))
    # forestay, backstay
    fz = deck_z(FORESTAY_X, 0) - step_z
    parts.append((tube((0.35, 0, H * 0.9), (FORESTAY_X - MAST_X, 0, fz + 0.1), 0.03, n=8), 1))
    sz = deck_z(X_STERN + 0.4, 0) - step_z
    parts.append((tube((-0.3, 0, H - 0.2), (X_STERN + 0.4 - MAST_X, 0, sz + 0.1), 0.025, n=8), 1))
    v, f, uv, mi = merge(parts)
    mast = new_obj("Pivot_Mast", v, f, uv, [mats["spar"], mats["rigging"]], mi, parent=parent)
    mast.location = (MAST_X, 0, step_z)
    # boom: deep box section, tapering at both ends
    rings = []
    n_b = 20
    for k in range(n_b):
        t = k / (n_b - 1)
        hgt = 0.62 * (1 - 0.35 * abs(2 * t - 0.75) ** 2)
        wid = 0.40 * (1 - 0.25 * abs(2 * t - 0.75) ** 2)
        x = -0.35 - BOOM_LEN * t
        rings.append([(x, py, pz) for py, pz in superellipse(wid / 2, hgt / 2, 24, 5.0)])
    v, f, uv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["spar"]], parent=mast)
    boom.location = (0, 0, BOOM_Z - step_z)
    return mast


def build_rudder(mats, parent):
    """Rudder hung on the keel trailing edge. Rudder_Axis (empty) carries the raked hinge; its child Pivot_Rudder
    turns about its own local up axis (glTF +Y) with the helm."""
    top, bot = Vector((HINGE_TOP[0], 0, HINGE_TOP[1])), Vector((HINGE_BOT[0], 0, HINGE_BOT[1]))
    up = (top - bot).normalized()
    fwd = Vector((0, 1, 0)).cross(up).normalized()        # perpendicular to the hinge, pointing forward
    if fwd.x < 0:
        fwd = -fwd
    frame = Matrix((fwd, Vector((0, 1, 0)), up)).transposed().to_4x4()   # local X fwd-ish, Y port, Z along hinge
    frame.translation = top
    inv = frame.inverted()
    # horizontal foil waterlines from the keel bottom up into the counter
    z_top = canoe(HINGE_TOP[0] - 1.8) + 0.06
    rings = []
    n_st = 26
    for k in range(n_st):
        t = k / (n_st - 1)
        z = HINGE_BOT[1] + 0.02 + (z_top - HINGE_BOT[1] - 0.02) * t
        le = hinge_x(z) - 0.02
        c = 1.65 + 0.6 * ((z - HINGE_BOT[1]) / (HINGE_TOP[1] - HINGE_BOT[1])) ** 0.7
        tip = 1.0 if t > 0.08 else 0.55 + 0.45 * (t / 0.08) ** 0.5
        c *= tip
        sec = []
        n = 28
        for j in range(n):
            a = 2 * math.pi * j / n
            xi = 0.5 - 0.5 * math.cos(a)
            yy = 0.5 * 0.13 * c * naca_norm(xi) * (1 if j <= n // 2 else -1) * max(tip, 0.7)
            yy = max(min(yy, KEEL_TE_T + 0.01), -KEEL_TE_T - 0.01) if xi < 0.15 else yy
            sec.append(inv @ Vector((le - xi * c, yy, z)))
        rings.append([tuple(p) for p in sec])
    v, f, uv, _ = loft(rings)
    axis = bpy.data.objects.new("Rudder_Axis", None)
    bpy.context.scene.collection.objects.link(axis)
    axis.parent = parent
    axis.matrix_world = frame
    rud = new_obj("Pivot_Rudder", v, f, uv, [mats["bottom"]], parent=axis)
    return rud


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Hull_Livery", (0.02, 0.05, 0.13), 0.25),      # dark navy topsides
        "boot": material("Boot_Top", (0.92, 0.91, 0.86), 0.3),
        "bottom": material("Antifouling", (0.35, 0.06, 0.05), 0.7),
        "deck": material("Deck_Teak", (0.55, 0.38, 0.22), 0.7),
        "varnish": material("Varnish_Mahogany", (0.36, 0.14, 0.06), 0.25),
        "hardware": material("Hardware_Chrome", (0.75, 0.75, 0.76), 0.2, 1.0),
        "spar": material("Spar_Silver", (0.72, 0.73, 0.74), 0.35, 0.6),
        "rigging": material("Rigging_Rod", (0.2, 0.2, 0.22), 0.4, 0.8),
    }
    root = bpy.data.objects.new("JClass", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_deck_gear(mats, root)
    build_mast(mats, root)
    build_rudder(mats, root)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    bpy.context.view_layer.update()
    # report principal dimensions
    hull = bpy.data.objects["Hull"]
    co = np.array([hull.matrix_world @ v.co for v in hull.data.vertices])
    rud = bpy.data.objects["Pivot_Rudder"]
    rco = np.array([rud.matrix_world @ v.co for v in rud.data.vertices])
    mast = bpy.data.objects["Pivot_Mast"]
    mco = np.array([mast.matrix_world @ v.co for v in mast.data.vertices])
    wl = co[np.abs(co[:, 2]) < 0.04]
    print(f"DIMS LOA {np.ptp(co[:,0]):.2f}  beam {np.ptp(co[:,1]):.2f}  draft {-min(co[:,2].min(), rco[:,2].min()):.2f}  "
          f"LWL~{np.ptp(wl[:,0]):.2f}  masthead {mco[:,2].max():.2f}  tris~{sum(len(p.vertices)-2 for o in scn.objects if o.type=='MESH' for p in o.data.polygons)}")
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "assets"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    # hull-only sheet: drop the rig so the diagnostic cameras frame the hull
    for n in ("Pivot_Boom", "Pivot_Mast"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    for name, rgb in (("Hull_Livery", (0.30, 0.36, 0.45)), ("Deck_Teak", (0.62, 0.50, 0.36)),
                      ("Antifouling", (0.55, 0.32, 0.30))):
        bpy.data.materials[name].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
