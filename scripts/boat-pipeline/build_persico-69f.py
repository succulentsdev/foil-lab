"""Procedural Persico 69F foiling one-design monohull (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port,
Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_persico-69f.py
Writes build/persico-69f.blend, build/persico-69f_sheet.blend (clay colours for render sheets) and
assets/persico-69f.glb (+Y up), copied to assets/models/boats/persico-69f/ for the sim.

Sources (refs/persico-69f/SOURCES.md): 69F class rules (10 Jan 2024): mast 10.96-11.0 m, boom 3.41-3.44 m,
bowsprit 1.49 m max past the hull exit, assembled beam over the racks 3.86-3.87 m, daggerboard datum 3.67-3.68 m
aft of the bow datum and 1.65 m below the hull bottom, forestay 9.8 m, tiller 1.27 m. 69fsailing.com: hull
6.90 m, beam 2.1 m, draft 1.70 m, 380 kg. Planform, cockpit, foil bearings and rack stations measured from the
owner manual deck plans; hull section, foil shape, rack dihedral and elevator span from the bow-on drawings in
the class "Foiling Basics" guide. Two V-foils slide through a top bearing on the side deck and a lower bearing at
the bilge; a central daggerboard; T-rudder hung on a rudder tower on the transom.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "persico-69f"

# ---------------------------------------------------------------- principal dimensions
LOA = 6.90
X_STERN, X_BOW = -LOA / 2, LOA / 2
N_STATIONS = 96

# Deck-edge half-breadth, traced off the owner manual deck plan: near-parallel aft with the maximum about
# 1.1 m aft of amidships, then a long taper from the mast to a fine plumb bow.
HB = [(-3.45, 1.00), (-2.2, 1.03), (-1.1, 1.04), (-0.4, 1.03), (0.0, 0.99), (0.35, 0.93), (0.7, 0.85),
      (1.08, 0.75), (1.44, 0.64), (1.81, 0.54), (2.17, 0.43), (2.54, 0.34), (2.9, 0.23), (3.25, 0.11), (3.45, 0.035)]
# Sheer (deck edge) and keel (bottom centreline) heights: flat run aft, rocker forward, near-plumb stem
SHEER = [(-3.45, 0.36), (-1.5, 0.38), (0.5, 0.41), (2.0, 0.45), (3.45, 0.52)]
KEEL = [(-3.45, -0.10), (-2.0, -0.14), (-0.5, -0.15), (1.0, -0.14), (2.0, -0.10), (2.7, -0.05), (3.1, -0.01),
        (3.33, 0.04), (3.45, 0.13)]
FLARE = [(-3.45, 0.06), (0.0, 0.08), (3.45, 0.05)]           # deck edge outboard of the bilge (topside flare)
Z_BILGE = [(-3.45, 0.07), (-1.0, 0.10), (1.0, 0.13), (2.2, 0.17), (3.0, 0.22), (3.45, 0.27)]
R_BILGE = [(-3.45, 0.11), (0.0, 0.14), (2.5, 0.10), (3.45, 0.05)]  # turn of the bilge radius
P_BOTTOM = [(-3.45, 2.6), (-1.0, 2.2), (1.0, 1.8), (2.3, 1.4), (3.45, 1.2)]  # high = flat floor, low = V

# Open cockpit from the transom to just aft of the mast; crowned foredeck ahead of it
X_COCKPIT = 0.12                 # cockpit front wall
COCKPIT_DEPTH = 0.27             # floor below the deck edge (bow drawing)
COCK_HALF = [(-3.45, 0.75), (X_COCKPIT, 0.55)]
CROWN = 0.17                     # foredeck crown at the centreline

# Appendage / rig stations (from the bow datum: daggerboard 3.67 m, foil bearings 4.07 m, mast 3.18 m)
X_DAGGER = X_BOW - 3.67
X_FOIL = X_BOW - 3.52
Y_FOIL_TOP = 0.56                # top bearing, on the side deck
X_MAST = X_BOW - 3.18
MAST_LEN = 11.0
MAST_RAKE = math.radians(2.5)
GOOSENECK = 1.05                 # boom above the mast step
BOOM_LEN = 3.43
SPREADER_H, SPREADER_LEN, SPREADER_SWEEP = 4.9, 0.62, math.radians(22)
HOUNDS = 9.3
X_CHAIN = X_STERN + 3.01         # shroud chainplates at the forward rack tube
X_RUDDER = X_STERN - 0.03        # rudder pin just aft of the transom
RUDDER_DEPTH = 1.18              # elevator below the hull bottom (bow drawing)
ELEV_SPAN = 1.13
TILLER = 1.27
BOWSPRIT = 0.25                  # retracted, as photographed (1.49 m max out)
RACK_TUBES = (X_STERN + 0.79, X_STERN + 3.01)
RACK_PAD = (X_STERN + 0.46, X_STERN + 3.34)
RACK_HALF = 1.84                 # pad centreline; 3.87 m over the pads
RACK_RISE = 0.22                 # pad above the deck edge (~15 deg dihedral)


def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs, float), np.array(ys, float)
    x = float(np.clip(x, xs[0], xs[-1]))
    if len(xs) == 2:
        return float(ys[0] + (ys[1] - ys[0]) * (x - xs[0]) / (xs[1] - xs[0]))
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
def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, parent=None, sharp_deg=40):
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


def box(center, half, n_round=0):
    cx, cy, cz = center; hx, hy, hz = half
    rings = []
    for z in (cz - hz, cz + hz):
        rings.append([(cx + sx * hx, cy + sy * hy, z) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    return loft(rings)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv
        f += [tuple(i + off for i in face) for face in pf]; mi += [m] * len(pf)
    return v, f, uv, mi


# ---------------------------------------------------------------- hull
NT, NF, NB = 5, 7, 12                     # topside, bilge fillet and bottom points per half-section


def deck_hb(x):
    return interp(HB, x)


def bilge_hb(x):
    hb = deck_hb(x)
    return hb - interp(FLARE, x) * min(1.0, hb / 0.5)


def cockpit_half(x):
    return interp(COCK_HALF, x) * min(1.0, deck_hb(x) / 0.96)


def cockpit_depth(x):
    """Full depth aft of the front wall, a steep wall over 0.08 m, open through the transom."""
    t = (x - (X_COCKPIT - 0.04)) / 0.08
    return COCKPIT_DEPTH * (1 - min(max(t, 0.0), 1.0))


def crown(x, y):
    hb = deck_hb(x)
    ramp = min(max((x - X_COCKPIT + 0.04) / 0.6, 0.0), 1.0)
    ramp = ramp * ramp * (3 - 2 * ramp)
    return CROWN * ramp * min(1.0, hb / 0.7) * (1 - min(abs(y) / hb, 1.0) ** 2)


def deck_z(x, y=0.0):
    return interp(SHEER, x) + crown(x, y)


def half_section(x):
    """Port half polyline from deck centre to bottom centreline: (points, deck flags)."""
    zk, zs, zc = interp(KEEL, x), interp(SHEER, x), interp(Z_BILGE, x)
    ys, yc = deck_hb(x), bilge_hb(x)
    p = interp(P_BOTTOM, x)
    r = interp(R_BILGE, x) * min(1.0, ys / 0.6)
    dep = cockpit_depth(x)
    y_out = cockpit_half(x)
    y_in = y_out - 0.05 * min(1.0, ys / 0.9)
    pts, deck = [], []
    for y in np.linspace(0, y_in, 5):                    # cockpit floor (deck where there is none)
        pts.append((x, y, deck_z(x, y) - dep)); deck.append(True)
    pts.append((x, y_out, deck_z(x, y_out))); deck.append(True)   # top of the cockpit wall
    for y in np.linspace(y_out, ys, 5)[1:-1]:             # side deck
        pts.append((x, y, deck_z(x, y))); deck.append(True)
    S, C = np.array([ys, zs]), np.array([yc, zc])
    L = np.linalg.norm(S - C)
    P1 = C + (S - C) * min(r, 0.8 * L) / L
    def bottom(y):
        return zk + (zc - zk) * max(y / yc, 0.0) ** p
    y2 = yc - r
    P2 = np.array([y2, bottom(y2)])
    for i in range(NT):                                  # flared topside: sheer -> start of the bilge turn
        q = S + (P1 - S) * (i / NT)
        pts.append((x, q[0], q[1])); deck.append(False)
    for i in range(NF):                                  # rounded bilge (quadratic Bezier on the corner)
        t = i / NF
        q = (1 - t) ** 2 * P1 + 2 * (1 - t) * t * C + t * t * P2
        pts.append((x, q[0], q[1])); deck.append(False)
    for i in range(NB + 1):                              # bottom: bilge -> centreline
        s_ = 1 - (1 - math.cos(math.pi * i / NB)) / 2
        y = y2 * s_
        pts.append((x, y, bottom(y))); deck.append(False)
    return pts, deck


def full_section(x):
    half, deck = half_section(x)
    mirror = [(px, -py, pz) for px, py, pz in half[1:-1]][::-1]
    return half + mirror, deck + deck[1:-1][::-1]


def build_hull(mats, parent):
    xb = X_BOW - 0.9
    xs = [X_STERN + (xb - X_STERN) * t for t in np.linspace(0, 1, N_STATIONS)]
    xs += [xb + 0.9 * math.sin(0.5 * math.pi * t) for t in np.linspace(0, 1, 22)[1:]]   # fine bow
    rings, flags = [], None
    for x in xs:
        r, flags = full_section(x)
        rings.append(r)
    u = [(xx - X_STERN) / LOA for xx in xs]
    v, f, uv, fv = loft(rings, cap_start="ngon", cap_end="ngon", u_vals=u)
    n = len(rings[0])
    mi = [0 if j < 0 else (1 if (flags[j] or flags[(j + 1) % n]) else 0) for j in fv]
    ob = new_obj("Hull", v, f, uv, [mats["livery"], mats["deck"]], mi, parent=parent, sharp_deg=60)
    me = ob.data
    crisp = {5, 9, n - 5, n - 9}                          # cockpit wall top and sheer
    for e in me.edges:
        a, b = e.vertices
        if a // n != b // n and a % n == b % n and a % n in crisp:
            e.use_edge_sharp = True
    wn = ob.modifiers.new("WeightedNormals", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    return ob


# ---------------------------------------------------------------- appendages
# V-foil in the bow plane, (outboard from the centreline, z) from the class drawing; the strut runs through the
# top bearing on the side deck and the lower bearing at the bilge, then bends into a V with the tip rising outboard.
FOIL_CTRL = [(0.49, 0.80), (0.70, 0.41), (0.93, 0.02), (1.20, -0.40), (1.47, -0.74), (1.70, -0.98),
             (1.84, -1.07), (1.98, -1.00), (2.34, -0.72), (2.70, -0.42)]
FOIL_EXIT = 2                                              # index of the lower bearing (pivot origin)


def build_foil(name, side, mats, parent):
    ex, ez = FOIL_CTRL[FOIL_EXIT]
    ctrl = [(0.0, side * (o - ex), z - ez) for o, z in FOIL_CTRL]
    path = smooth_path(ctrl, 8)
    n = len(path)
    t = np.linspace(0, 1, n)
    ch = []
    for tt in t:
        c = 0.25 if tt < 0.55 else 0.25 - 0.07 * (tt - 0.55) / 0.45
        if tt > 0.95:
            c *= math.sqrt(max(1 - ((tt - 0.95) / 0.05) ** 2, 0.1))
        ch.append(c)
    v, f, uv, _ = sweep(path, ch, 0.12, le_frac=0.35, n=18)
    ob = new_obj(name, v, f, uv, [mats["foil"]], parent=parent, sharp_deg=60)
    ob.location = (X_FOIL, side * ex, ez)
    return ob


def build_daggerboard(mats, parent):
    zk = interp(KEEL, X_DAGGER)
    path = [(0.0, 0, z) for z in np.linspace(0.30, -1.65, 22)]
    t = np.linspace(0, 1, len(path))
    ch = []
    for tt in t:
        c = 0.30 - 0.07 * tt
        if tt > 0.92:
            c *= math.sqrt(max(1 - ((tt - 0.92) / 0.08) ** 2, 0.1))
        ch.append(c)
    v, f, uv, _ = sweep(path, ch, 0.12, le_frac=0.35, n=18)
    ob = new_obj("Pivot_Centerboard", v, f, uv, [mats["foil"]], parent=parent, sharp_deg=60)
    ob.location = (X_DAGGER, 0, zk)
    return ob


def build_rudder(mats, parent):
    """T-rudder: origin on the pin axis at the top bearing; strut, elevator and tiller turn together."""
    z_top = interp(SHEER, X_STERN) + 0.06
    depth = z_top - interp(KEEL, X_STERN) + RUDDER_DEPTH
    path = [(0.0, 0, z) for z in np.linspace(0.12, -depth, 20)]
    strut = sweep(path, [0.20] * len(path), 0.12, le_frac=0.30, n=16)
    # elevator: chord 0.17 at the root to 0.10 at the tips, leading edge a little ahead of the strut
    ys = np.linspace(-ELEV_SPAN / 2, ELEV_SPAN / 2, 25)
    epath = [(0.0, y, -depth - 0.01) for y in ys]
    ech = []
    for y in ys:
        k = abs(y) / (ELEV_SPAN / 2)
        c = 0.17 - 0.06 * k
        if k > 0.9:
            c *= math.sqrt(max(1 - ((k - 0.9) / 0.1) ** 2, 0.15))
        ech.append(c)
    elev = sweep(epath, ech, 0.13, le_frac=0.42, n=16)
    # tiller forward from the rudder head over the cockpit
    tiller = tube((0.02, 0, 0.10), (TILLER, 0, 0.16), 0.024, 0.016)
    head = box((0.0, 0, 0.07), (0.07, 0.04, 0.07))
    v, f, uv, mi = merge([(strut, 0), (elev, 0), (tiller, 1), (head, 1)])
    ob = new_obj("Pivot_Rudder", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent, sharp_deg=60)
    ob.location = (X_RUDDER, 0, z_top)
    return ob


# ---------------------------------------------------------------- rig
def build_mast(mats, parent):
    path = [(0, 0, z) for z in np.linspace(0.0, MAST_LEN, 34)]
    t = np.linspace(0, 1, len(path))
    ch = [0.135 if tt < 0.62 else 0.135 - 0.06 * ((tt - 0.62) / 0.38) ** 1.2 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.62, le_frac=0.45)
    # single swept spreader pair
    parts = [((v, f, uv, None), 0)]
    for side in (1, -1):
        tip = (-SPREADER_LEN * math.sin(SPREADER_SWEEP), side * SPREADER_LEN * math.cos(SPREADER_SWEEP), SPREADER_H + 0.05)
        sp = sweep([(0.0, side * 0.03, SPREADER_H), tip], [0.07, 0.04], 0.25, chord_dir=(1, 0, 0), le_frac=0.5, n=10)
        parts.append((sp, 0))
    v, f, uv, mi = merge(parts)
    ob = new_obj("Pivot_Mast", v, f, uv, [mats["hardware"]], mi, parent=parent)
    ob.location = (X_MAST, 0, deck_z(X_MAST) + 0.02)
    ob.rotation_euler = (0, -MAST_RAKE, 0)
    # boom: gooseneck over the cockpit, tapering aft, vang under it
    rings = []
    for k in range(14):
        s = k / 13
        hgt = 0.12 - 0.04 * s; wid = 0.06 - 0.015 * s
        rings.append([(-0.07 - BOOM_LEN * s, wid * math.cos(a), -hgt * 0.5 * math.sin(a))
                      for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
    bv, bf, buv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", bv, bf, buv, [mats["hardware"]], parent=ob)
    boom.location = (0, 0, GOOSENECK)
    boom.rotation_euler = (0, MAST_RAKE + math.radians(1.5), 0)
    return ob


def build_rigging(mats, mast):
    """Forestay, uppers over the spreader tips, D1 lowers and the vang. Parented to the mast; ends are placed
    from world positions so they land on the chainplates."""
    from mathutils import Vector
    bpy.context.view_layer.update()
    mw = mast.matrix_world.copy()
    inv = mw.inverted()
    def on_mast(x, y, h):
        return mw @ Vector((x, y, h))
    stem = Vector((X_BOW - 0.05, 0, deck_z(X_BOW - 0.05) + 0.01))
    stays = [(on_mast(0.06, 0, HOUNDS), stem)]
    for side in (1, -1):
        chain = Vector((X_CHAIN, side * (deck_hb(X_CHAIN) - 0.03), interp(SHEER, X_CHAIN) + 0.02))
        tip = on_mast(-SPREADER_LEN * math.sin(SPREADER_SWEEP), side * SPREADER_LEN * math.cos(SPREADER_SWEEP), SPREADER_H + 0.05)
        stays += [(chain, tip), (tip, on_mast(0, side * 0.03, HOUNDS)), (chain, on_mast(0, side * 0.04, 2.2))]
    parts = [(tube(inv @ a, inv @ b, 0.0045, n=8), 0) for a, b in stays]
    boom_vang = (on_mast(0.0, 0, 0.30), on_mast(-0.95, 0, GOOSENECK - 0.05))
    parts.append((tube(inv @ boom_vang[0], inv @ boom_vang[1], 0.018), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=mast)


# ---------------------------------------------------------------- racks and deck gear
def build_racks(mats, parent):
    """Crew racks: two tubes each side slide into the hull, carry a padded seat at 3.87 m overall, and a
    trampoline net from the deck edge to the seat."""
    parts = []
    x0, x1 = RACK_PAD
    for side in (1, -1):
        def edge(x):                                         # deck-edge end of the net / tubes
            return (x, side * (deck_hb(x) - 0.02), interp(SHEER, x) + 0.01)
        def inner(x):                                        # seat inner edge
            return (x, side * (RACK_HALF - 0.10), interp(SHEER, x) + RACK_RISE - 0.02)
        for xt in RACK_TUBES:
            a = (xt, side * (deck_hb(xt) - 0.15), interp(SHEER, xt) - 0.05)       # socket inside the hull
            parts.append((tube(a, inner(xt), 0.028), 0))
        # padded seat: rounded box lofted along X with rounded ends
        rings = []
        nr = 26
        for k in range(nr):
            s_ = k / (nr - 1)
            x = x0 + (x1 - x0) * s_
            e = min(s_, 1 - s_) / 0.05
            sc = math.sqrt(max(min(e, 1.0) * (2 - min(e, 1.0)), 0.04))
            cz = interp(SHEER, x) + RACK_RISE + 0.03
            ring = []
            for j in range(20):
                a = 2 * math.pi * j / 20
                ca, sa = math.cos(a), math.sin(a)
                yy = 0.11 * sc * math.copysign(abs(ca) ** 0.35, ca)
                zz = 0.07 * sc * math.copysign(abs(sa) ** 0.35, sa)
                ring.append((x, side * RACK_HALF + yy, cz + zz))
            rings.append(ring)
        parts.append((loft(rings), 1))
        # net: edge ropes and strands
        xa, xb = x0 + 0.12, x1 - 0.12
        parts.append((tube(edge(xa), edge(xb), 0.012, n=8), 0))
        parts.append((tube(inner(xa), inner(xb), 0.012, n=8), 0))
        rings = []                                           # trampoline: one sagging surface (double-sided)
        for x in np.linspace(xa, xb, 14):
            e, q = np.array(edge(x)), np.array(inner(x))
            ring = []
            for w in np.linspace(0, 1, 9):
                p = e * (1 - w) + q * w
                p[2] -= 0.05 * math.sin(math.pi * w) * math.sin(math.pi * (x - xa) / (xb - xa)) ** 0.5
                ring.append(tuple(p))
            rings.append(ring if side < 0 else ring[::-1])
        parts.append((loft(rings, close_ring=False, cap_start=False, cap_end=False), 2))
    v, f, uv, mi = merge(parts)
    return new_obj("Racks", v, f, uv, [mats["hardware"], mats["pad"], mats["net"]], mi, parent=parent)


def build_deck_gear(mats, parent):
    parts = []
    # retractable bowsprit out of the stem, tack fitting at its tip
    root = (X_BOW - 0.9, 0, deck_z(X_BOW - 0.9) - 0.06)
    tip = (X_BOW + BOWSPRIT, 0, interp(SHEER, X_BOW) - 0.05)
    parts.append((tube(root, tip, 0.032, 0.024), 0))
    parts.append((tube((tip[0] - 0.03, 0, tip[2]), (tip[0] + 0.02, 0, tip[2]), 0.034), 0))
    # foil top bearings on the side decks
    for side in (1, -1):
        y = side * (Y_FOIL_TOP + 0.08)
        parts.append((box((X_FOIL, y, deck_z(X_FOIL, y) + 0.03), (0.22, 0.09, 0.04)), 0))
    # rudder tower on the transom: carries the top and bottom bearings
    zs, zk = interp(SHEER, X_STERN), interp(KEEL, X_STERN)
    rings = []
    for z in np.linspace(zk + 0.05, zs + 0.10, 6):
        ring = []
        for j in range(16):
            a = 2 * math.pi * j / 16
            ring.append((X_STERN - 0.01 - 0.06 * (0.5 - 0.5 * math.cos(a)), 0.09 * math.sin(a), z))
        rings.append(ring)
    parts.append((loft(rings), 0))
    # mast step block, jib track across the foredeck, daggerboard case cap on the cockpit floor
    parts.append((box((X_MAST, 0, deck_z(X_MAST) + 0.01), (0.09, 0.07, 0.025)), 0))
    xj = X_MAST + 1.15
    parts.append((box((xj, 0, deck_z(xj) + 0.01), (0.025, 0.32, 0.012)), 0))
    zf = deck_z(X_DAGGER) - COCKPIT_DEPTH
    parts.append((box((X_DAGGER, 0, zf + 0.025), (0.24, 0.07, 0.03)), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"]], mi, parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Hull_Livery", (0.92, 0.92, 0.90), 0.3),
        "deck": material("Deck_NonSkid", (0.12, 0.13, 0.14), 0.85),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.5),
        "foil": material("Foil_Carbon", (0.07, 0.07, 0.08), 0.3, 0.3),
        "pad": material("Rack_Pad", (0.10, 0.12, 0.16), 0.8),
        "net": material("Rack_Net", (0.03, 0.03, 0.035), 0.9),
    }
    root = bpy.data.objects.new("Persico69F", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_deck_gear(mats, root)
    build_racks(mats, root)
    build_daggerboard(mats, root)
    build_rudder(mats, root)
    build_foil("Pivot_Foil_Port", 1, mats, root)
    build_foil("Pivot_Foil_Stbd", -1, mats, root)
    mast = build_mast(mats, root)
    build_rigging(mats, mast)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    # mid-tone clay so curvature reads against the light render-sheet background
    for name, rgb in (("Hull_Livery", (0.42, 0.47, 0.52)), ("Deck_NonSkid", (0.62, 0.55, 0.45))):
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
    tris = sum(len(p.vertices) - 2 for ob in scn.objects if ob.type == 'MESH' for p in ob.data.polygons)
    print("tris", tris)
    print("built", SLUG)


main()
