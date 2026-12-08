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

Dec 8 upgrade to Grant's spec: hull beam 2.10 m, wings 3.58 m wing to wing (tubular frames, curved struts, mesh
trampolines), 1.70 m draft, bowsprit 1.6 m out with a bobstay, hard chine, cockpit over the aft ~53%, angled foil
trunks, 0.22 m chord V-foils with a radiused elbow, inverted T-rudder with a junction bulb, mid-mast spreaders.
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
HB = [(-3.45, 1.01), (-2.2, 1.04), (-1.1, 1.05), (-0.4, 1.04), (0.0, 1.00), (0.35, 0.94), (0.7, 0.86),
      (1.08, 0.76), (1.44, 0.65), (1.81, 0.55), (2.17, 0.44), (2.54, 0.34), (2.9, 0.23), (3.25, 0.11), (3.45, 0.035)]
# Sheer (deck edge) and keel (bottom centreline) heights: flat run aft, rocker forward, near-plumb stem
SHEER = [(-3.45, 0.33), (-1.5, 0.35), (0.5, 0.38), (2.0, 0.42), (3.45, 0.50)]   # low freeboard
KEEL = [(-3.45, -0.10), (-2.0, -0.14), (-0.5, -0.15), (1.0, -0.14), (2.0, -0.10), (2.7, -0.05), (3.1, -0.01),
        (3.33, 0.04), (3.45, 0.13)]
FLARE = [(-3.45, 0.08), (0.0, 0.10), (3.45, 0.06)]           # deck edge outboard of the chine (topside flare)
Z_BILGE = [(-3.45, 0.07), (-1.0, 0.10), (1.0, 0.13), (2.2, 0.17), (3.0, 0.22), (3.45, 0.27)]
R_BILGE = [(-3.45, 0.012), (3.45, 0.008)]                    # hard chine: only a hairline radius
P_BOTTOM = [(-3.45, 2.6), (-1.0, 2.2), (1.0, 1.8), (2.3, 1.4), (3.45, 1.2)]  # high = flat floor, low = V

# Open cockpit from the transom to just aft of the mast; crowned foredeck ahead of it
X_COCKPIT = 0.22                 # cockpit front wall: aft ~53% of the hull
COCKPIT_DEPTH = 0.27             # floor below the deck edge (bow drawing)
COCK_HALF = [(-3.45, 0.79), (X_COCKPIT, 0.58)]
CROWN = 0.17                     # foredeck crown at the centreline

# Appendage / rig stations (from the bow datum: daggerboard 3.67 m, foil bearings 4.07 m, mast 3.18 m)
X_DAGGER = X_BOW - 3.67
X_FOIL = X_BOW - 3.52
X_MAST = X_BOW - 3.18
MAST_LEN = 11.0
MAST_RAKE = math.radians(2.5)
GOOSENECK = 1.05                 # boom above the mast step
VANG_FOOT = 0.32                 # vang tang on the lower mast
BOOM_LEN = 3.43
SPREADER_H, SPREADER_LEN, SPREADER_SWEEP = 5.5, 0.66, math.radians(26)   # ~50% up, swept aft
HOUNDS = 9.3
X_CHAIN = X_STERN + 3.01         # shroud chainplates at the forward rack tube
X_RUDDER = X_STERN - 0.03        # rudder pin just aft of the transom
RUDDER_DEPTH = 1.18              # elevator below the hull bottom (bow drawing)
ELEV_SPAN = 1.13
TILLER = 1.27
BOWSPRIT = 1.60                  # deployed, forward of the stem
WING_X = (X_STERN + 0.22, X_STERN + 3.95)   # wings along the aft ~57% of the hull
WING_HALF = 1.79                 # outer tube centreline: 3.58 m wing to wing
WING_RISE = 0.20                 # outer tube above the gunwale (~13 deg dihedral)
WING_STRUTS = (X_STERN + 0.75, X_STERN + 1.75, X_STERN + 2.75, X_STERN + 3.55)
DAGGER_TIP = -1.70               # draft with the boards down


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


def material(name, rgb, rough=0.5, metal=0.0, coat=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        m.surface_render_method = 'BLENDED'
    m.diffuse_color = (*rgb, alpha)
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


def obox(center, u, w, half):
    """Box centred on center with long axis w, first cross axis u (made normal to w)."""
    w = np.array(w, float); w /= np.linalg.norm(w)
    u = np.array(u, float); u = u - u.dot(w) * w; u /= np.linalg.norm(u)
    v = np.cross(w, u); c = np.array(center, float)
    hu, hv, hw = half
    rings = [[c + sw * hw * w + su * hu * u + sv * hv * v for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
             for sw in (-1, 1)]
    return loft(rings)


def pipe(path, r, n=10, cap=True):
    """Round tube along a polyline, parallel-transported frames (no twist)."""
    P = [np.array(p, float) for p in path]
    T = [P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)] for i in range(len(P))]
    T = [t / np.linalg.norm(t) for t in T]
    U = np.cross(T[0], [0, 0, 1]) if abs(T[0][2]) < 0.9 else np.cross(T[0], [1, 0, 0])
    U /= np.linalg.norm(U)
    rings = []
    for i, p in enumerate(P):
        if i:
            U = U - U.dot(T[i]) * T[i]; U /= np.linalg.norm(U)
        V = np.cross(T[i], U)
        rr = r(i / (len(P) - 1)) if callable(r) else r
        rings.append([p + rr * (math.cos(2 * math.pi * k / n) * U + math.sin(2 * math.pi * k / n) * V) for k in range(n)])
    return loft(rings, cap_start=cap, cap_end=cap)


def bezier(p0, p1, p2, k=12):
    p0, p1, p2 = (np.array(p, float) for p in (p0, p1, p2))
    return [(1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2 for t in np.linspace(0, 1, k)]


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv
        f += [tuple(i + off for i in face) for face in pf]; mi += [m] * len(pf)
    return v, f, uv, mi


# ---------------------------------------------------------------- hull
NT, NF, NB = 5, 3, 12                     # topside, chine fillet and bottom points per half-section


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
    crisp = {5, 9, 15, n - 5, n - 9, n - 15}              # cockpit wall top, sheer and the hard chine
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
FOIL_CTRL = [(0.52, 0.72), (0.70, 0.41), (0.93, 0.02), (1.20, -0.40), (1.43, -0.72), (1.60, -0.92),
             (1.73, -1.02), (1.85, -1.06), (1.97, -1.03), (2.11, -0.94), (2.40, -0.70), (2.72, -0.44)]
FOIL_EXIT = 2                                              # index of the lower bearing (pivot origin)
FOIL_CHORD = 0.22


def foil_world(side):
    """Foil centreline in boat coordinates (boards down)."""
    return [np.array((X_FOIL, side * o, z)) for o, z in smooth_path(FOIL_CTRL, 10)]


def build_foil(name, side, mats, parent):
    """Sculpted V-foil: NACA 0015 at 0.22 m chord along the strut, a radiused elbow, tapering to a rounded tip."""
    ex, ez = FOIL_CTRL[FOIL_EXIT]
    ctrl = [(0.0, side * (o - ex), z - ez) for o, z in FOIL_CTRL]
    path = smooth_path(ctrl, 10)
    L = np.concatenate([[0], np.cumsum([np.linalg.norm(np.array(path[i + 1]) - np.array(path[i]))
                                         for i in range(len(path) - 1)])])
    t = L / L[-1]
    ch = []
    for tt in t:
        c = FOIL_CHORD if tt < 0.62 else FOIL_CHORD - 0.08 * ((tt - 0.62) / 0.38) ** 1.3
        if tt > 0.965:
            c *= math.sqrt(max(1 - ((tt - 0.965) / 0.035) ** 2, 0.12))
        ch.append(c)
    v, f, uv, _ = sweep(path, ch, 0.15, le_frac=0.35, n=22)
    ob = new_obj(name, v, f, uv, [mats["foil"]], parent=parent, sharp_deg=70)
    ob.location = (X_FOIL, side * ex, ez)
    return ob


def build_daggerboard(mats, parent):
    """High-aspect centreline board, NACA 0012, 0.26 m chord tapering to 0.17 m, tip at the 1.70 m draft."""
    zk = interp(KEEL, X_DAGGER)
    path = [(0.0, 0, z) for z in np.linspace(0.30, DAGGER_TIP - zk, 26)]
    t = np.linspace(0, 1, len(path))
    ch = []
    for tt in t:
        c = 0.26 - 0.09 * tt ** 1.2
        if tt > 0.94:
            c *= math.sqrt(max(1 - ((tt - 0.94) / 0.06) ** 2, 0.12))
        ch.append(c)
    v, f, uv, _ = sweep(path, ch, 0.12, le_frac=0.35, n=20)
    ob = new_obj("Pivot_Centerboard", v, f, uv, [mats["foil"]], parent=parent, sharp_deg=70)
    ob.location = (X_DAGGER, 0, zk)
    return ob


def build_rudder(mats, parent):
    """Inverted T-rudder: origin on the pin axis at the top bearing. The blade stops at the elevator, a small
    torpedo fairs the junction; blade, elevator, bulb and tiller turn together."""
    z_top = interp(SHEER, X_STERN) + 0.06
    depth = z_top - interp(KEEL, X_STERN) + RUDDER_DEPTH
    path = [(0.0, 0, z) for z in np.linspace(0.12, -depth, 22)]
    strut = sweep(path, [0.20 - 0.02 * k / 21 for k in range(22)], 0.12, le_frac=0.30, n=18, cap=False)
    # elevator at the very tip: chord 0.18 at the root to 0.10, rounded tips, NACA 0013
    ys = np.linspace(-ELEV_SPAN / 2, ELEV_SPAN / 2, 29)
    epath = [(0.0, y, -depth) for y in ys]
    ech = []
    for y in ys:
        k = abs(y) / (ELEV_SPAN / 2)
        c = 0.18 - 0.08 * k
        if k > 0.9:
            c *= math.sqrt(max(1 - ((k - 0.9) / 0.1) ** 2, 0.15))
        ech.append(c)
    elev = sweep(epath, ech, 0.13, le_frac=0.40, n=18)
    # torpedo bulb at the T-junction (blade spans x +0.054 .. -0.126 at its tip)
    rings = []
    xs = np.linspace(0.17, -0.22, 18)
    for x in xs:
        s_ = (x - xs[0]) / (xs[-1] - xs[0])
        r = 0.034 * math.sqrt(max(math.sin(math.pi * s_ ** 0.8), 0.0)) + 1e-4
        rings.append([(x, r * math.cos(a), -depth + r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 14, endpoint=False)])
    bulb = loft(rings)
    tiller = tube((0.02, 0, 0.10), (TILLER, 0, 0.16), 0.024, 0.016)
    head = box((0.0, 0, 0.07), (0.07, 0.04, 0.07))
    v, f, uv, mi = merge([(strut, 0), (elev, 0), (bulb, 0), (tiller, 1), (head, 1)])
    ob = new_obj("Pivot_Rudder", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent, sharp_deg=70)
    ob.location = (X_RUDDER, 0, z_top)
    return ob


# ---------------------------------------------------------------- rig
def build_mast(mats, parent):
    from mathutils import Vector
    path = [(0, 0, z) for z in np.linspace(0.0, MAST_LEN, 34)]
    t = np.linspace(0, 1, len(path))
    ch = [0.135 if tt < 0.62 else 0.135 - 0.06 * ((tt - 0.62) / 0.38) ** 1.2 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.62, le_frac=0.45)
    parts = [((v, f, uv, None), 0)]
    # swept-back spreader pair, faired section, with tip caps for the uppers
    for side in (1, -1):
        tip = (-SPREADER_LEN * math.sin(SPREADER_SWEEP), side * SPREADER_LEN * math.cos(SPREADER_SWEEP), SPREADER_H + 0.05)
        sp = sweep([(0.0, side * 0.03, SPREADER_H), tip], [0.075, 0.04], 0.25, chord_dir=(1, 0, 0), le_frac=0.5, n=12)
        parts.append((sp, 0))
    # gooseneck: bracket on the aft face and the pin collar the boom hangs on
    parts.append((box((-0.085, 0, GOOSENECK), (0.03, 0.03, 0.05)), 0))
    parts.append((tube((-0.10, 0, GOOSENECK - 0.05), (-0.10, 0, GOOSENECK + 0.05), 0.016), 0))
    # vang foot: tang on the lower mast
    parts.append((box((-0.075, 0, VANG_FOOT), (0.025, 0.022, 0.04)), 0))
    v, f, uv, mi = merge(parts)
    ob = new_obj("Pivot_Mast", v, f, uv, [mats["hardware"]], mi, parent=parent)
    ob.location = (X_MAST, 0, deck_z(X_MAST) + 0.02)
    ob.rotation_euler = (0, -MAST_RAKE, 0)
    # boom: jaw on the gooseneck pin, tapering aft, end cap
    rings = []
    for k in range(16):
        s = k / 15
        hgt = 0.12 - 0.04 * s; wid = 0.06 - 0.015 * s
        rings.append([(-0.13 - BOOM_LEN * s, wid * math.cos(a), -hgt * 0.5 * math.sin(a))
                      for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
    bv, bf, buv, _ = loft(rings)
    parts = [((bv, bf, buv, None), 0), (box((-0.11, 0, 0), (0.035, 0.035, 0.045)), 0)]
    v, f, uv, mi = merge(parts)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["hardware"]], mi, parent=ob)
    boom.location = (-0.10, 0, GOOSENECK)
    boom.rotation_euler = (0, MAST_RAKE + math.radians(1.5), 0)
    # vang (kicker): from the mast tang up to a strop under the boom; lives on the boom so it swings with it
    bpy.context.view_layer.update()
    inv = boom.matrix_world.inverted()
    foot = inv @ (ob.matrix_world @ Vector((-0.09, 0, VANG_FOOT)))
    head = Vector((-0.95, 0, -0.045))
    vv, vf, vuv, vmi = merge([(tube(foot, head, 0.016, 0.014), 0),
                              (box((head.x, 0, head.z - 0.01), (0.03, 0.02, 0.015)), 0)])
    new_obj("Boom_Vang", vv, vf, vuv, [mats["hardware"]], vmi, parent=boom)
    return ob


def build_rigging(mats, mast):
    """Forestay to the stem; uppers from the hounds over the spreader tips to the chainplates at the wing roots;
    lowers from under the spreaders to the same chainplates. Parented to the mast; ends are placed from world
    positions so they land exactly on the fittings."""
    from mathutils import Vector
    bpy.context.view_layer.update()
    mw = mast.matrix_world.copy()
    inv = mw.inverted()
    def on_mast(x, y, h):
        return mw @ Vector((x, y, h))
    stem = Vector((X_BOW - 0.05, 0, deck_z(X_BOW - 0.05) + 0.01))
    stays = [(on_mast(0.06, 0, HOUNDS), stem)]
    for side in (1, -1):
        chain = Vector(chainplate(side))
        tip = on_mast(-SPREADER_LEN * math.sin(SPREADER_SWEEP), side * SPREADER_LEN * math.cos(SPREADER_SWEEP), SPREADER_H + 0.05)
        stays += [(chain, tip), (tip, on_mast(0, side * 0.03, HOUNDS)), (chain, on_mast(-0.02, side * 0.05, SPREADER_H - 0.08))]
    parts = [(tube(inv @ a, inv @ b, 0.0045, n=8), 0) for a, b in stays]
    v, f, uv, mi = merge(parts)
    return new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=mast)


def chainplate(side):
    return (X_CHAIN, side * (deck_hb(X_CHAIN) - 0.04), interp(SHEER, X_CHAIN) + 0.03)


# ---------------------------------------------------------------- racks and deck gear
def wing_out(x):
    """Outer wing tube in plan: rounded ends that sweep back into the gunwale, straight between."""
    x0, x1 = WING_X
    hb = deck_hb(x) - 0.02
    d = min(x - x0, x1 - x)
    L = 0.55
    s_ = 1.0 if d >= L else math.sqrt(max(1 - ((L - d) / L) ** 2, 0.0))
    y = hb + (WING_HALF - hb) * s_
    z = interp(SHEER, x) + 0.02 + WING_RISE * s_
    return y, z


def build_racks(mats, parent):
    """Wings: a continuous outer carbon tube from gunwale to gunwale at 3.58 m overall, a gunwale tube, four
    curved support struts per side under it, and a mesh trampoline between gunwale and outer tube."""
    parts = []
    x0, x1 = WING_X
    for side in (1, -1):
        xs = list(np.linspace(x0, x0 + 0.55, 16)) + list(np.linspace(x0 + 0.6, x1 - 0.6, 20)) + \
             list(np.linspace(x1 - 0.55, x1, 16))
        outer = [(x, side * wing_out(x)[0], wing_out(x)[1]) for x in xs]
        parts.append((pipe(outer, 0.032, n=14), 0))
        inner = [(x, side * (deck_hb(x) - 0.02), interp(SHEER, x) + 0.02) for x in np.linspace(x0, x1, 30)]
        parts.append((pipe(inner, 0.022, n=10), 0))
        # curved struts: from the topside below the gunwale, out and up under the outer tube
        for xs_ in WING_STRUTS:
            y_o, z_o = wing_out(xs_)
            yb = deck_hb(xs_) - interp(FLARE, xs_) * 0.55
            zb = interp(SHEER, xs_) - 0.20
            p0 = (xs_, side * (yb + 0.01), zb)
            p2 = (xs_, side * (y_o - 0.01), z_o - 0.025)
            p1 = (xs_, side * (yb + 0.55 * (y_o - yb)), zb + 0.02)
            parts.append((pipe(bezier(p0, p1, p2, 16), lambda t: 0.024 - 0.006 * t, n=10), 0))
            parts.append((box((xs_, side * (yb + 0.005), zb), (0.04, 0.012, 0.03)), 0))       # hull socket
        # trampoline: one gently sagging mesh surface from the gunwale tube to the outer tube
        rings = []
        for x in np.linspace(x0 + 0.02, x1 - 0.02, 40):
            y_o, z_o = wing_out(x)
            e = np.array((x, side * (deck_hb(x) - 0.02), interp(SHEER, x) + 0.02))
            q = np.array((x, side * (y_o - 0.025), z_o))
            span = abs(q[1] - e[1])
            ring = []
            for w in np.linspace(0, 1, 10):
                pt = e * (1 - w) + q * w
                pt[2] -= min(0.05, 0.06 * span) * math.sin(math.pi * w)
                ring.append(tuple(pt))
            rings.append(ring if side < 0 else ring[::-1])
        parts.append((loft(rings, close_ring=False, cap_start=False, cap_end=False), 1))
    v, f, uv, mi = merge(parts)
    return new_obj("Racks", v, f, uv, [mats["hardware"], mats["net"]], mi, parent=parent, sharp_deg=70)


def build_deck_gear(mats, parent):
    parts = []
    # bowsprit: housing tube through the stem, carbon pole 1.6 m out, tack fitting, bobstay to the forefoot
    zb = interp(SHEER, X_BOW) - 0.08
    root = (X_BOW - 1.0, 0, zb - 0.02)
    tip = (X_BOW + BOWSPRIT, 0, zb + 0.03)
    parts.append((tube(root, tip, 0.034, 0.026), 0))
    parts.append((tube((X_BOW - 0.30, 0, zb - 0.005), (X_BOW + 0.05, 0, zb), 0.048, 0.044), 0))   # housing
    parts.append((tube((tip[0] - 0.04, 0, tip[2]), (tip[0] + 0.02, 0, tip[2]), 0.036), 0))
    stem_low = (X_BOW - 0.015, 0, interp(KEEL, X_BOW - 0.05) + 0.06)
    parts.append((tube((tip[0] - 0.02, 0, tip[2] - 0.02), stem_low, 0.006, n=8), 0))
    parts.append((box(stem_low, (0.02, 0.012, 0.025)), 0))
    # foil-case trunks: angled boxes on the side decks at the forward cockpit, aligned with each foil strut
    for side in (1, -1):
        fw = foil_world(side)
        k = next(i for i in range(len(fw) - 1) if fw[i + 1][2] < deck_z(X_FOIL, fw[i + 1][1]))
        a, b = fw[k], fw[k + 1]
        w = (a - b) / np.linalg.norm(a - b)                    # up along the strut
        c = b + w * 0.10
        parts.append((obox(c, (1, 0, 0), w, (0.19, 0.06, 0.17)), 0))
        parts.append((obox(c + w * 0.17, (1, 0, 0), w, (0.16, 0.035, 0.012)), 0))     # bearing collar
        # lower bearing fairing where the strut leaves the hull bottom
        e = np.array((X_FOIL, side * FOIL_CTRL[FOIL_EXIT][0], FOIL_CTRL[FOIL_EXIT][1]))
        d = fw[min(range(len(fw)), key=lambda i: np.linalg.norm(fw[i] - e)) + 1] - e
        parts.append((obox(e + np.array((0, 0, 0.03)), (1, 0, 0), d, (0.17, 0.045, 0.05)), 0))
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
    # mast step block, jib track across the foredeck, daggerboard case cap, chainplates
    parts.append((box((X_MAST, 0, deck_z(X_MAST) + 0.01), (0.09, 0.07, 0.025)), 0))
    xj = X_MAST + 1.15
    parts.append((box((xj, 0, deck_z(xj) + 0.01), (0.025, 0.32, 0.012)), 0))
    zf = deck_z(X_DAGGER) - COCKPIT_DEPTH
    parts.append((box((X_DAGGER, 0, zf + 0.025), (0.22, 0.06, 0.03)), 0))
    for side in (1, -1):
        cx, cy, cz = chainplate(side)
        parts.append((box((cx, cy, cz - 0.01), (0.03, 0.012, 0.035)), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"]], mi, parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Hull_Livery", (0.93, 0.93, 0.92), 0.12, coat=0.7),        # gloss white topsides
        "deck": material("Deck_NonSkid", (0.10, 0.105, 0.11), 0.92),                    # matte non-skid
        "hardware": material("Hardware_Carbon", (0.022, 0.022, 0.025), 0.38, coat=0.25),  # spars, tubes, sprit
        "foil": material("Foil_Carbon", (0.025, 0.025, 0.028), 0.32, coat=0.3),          # hydrofoils
        "net": material("Rack_Net", (0.025, 0.027, 0.03), 0.9, alpha=0.85),               # mesh trampolines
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
