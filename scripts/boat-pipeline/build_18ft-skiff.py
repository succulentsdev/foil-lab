"""Procedural 18ft Australian skiff (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_18ft-skiff.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_18ft-skiff.py
Writes build/18ft-skiff.blend, build/18ft-skiff_hull.blend (rig hidden, for hull render sheets)
and assets/18ft-skiff.glb (+Y up), copied to assets/models/boats/18ft-skiff/ for the sim.

Sources: hull 5.5 m (18 ft rule), hull beam ~1.8 m, LOA 8.9 m with prod and rudder gantry, wings 18 ft
(5.5 m) overall, mast ~33 ft (10 m), rudder ~0.5 m aft of the transom (Wikipedia "18ft Skiff",
boatdesign.net). Profile from File:18foot_skiff_Kiel2008.jpg (Wikimedia Commons, CC BY-SA 3.0).
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "18ft-skiff"

# ---------------------------------------------------------------- principal dimensions
LOA_HULL = 5.50
X_STERN, X_BOW = -LOA_HULL / 2, LOA_HULL / 2
WING_HALF = 2.75                        # 18 ft overall beam across the wings
N_STATIONS = 48
N_SIDE = 18                             # points down each side, gunwale -> keel
N_DECK = 8                              # points across each half deck

# Keel (rocker) z(x): flat run aft, transom just immersed, forefoot rising to the waterline at the plumb stem.
KEEL = [(-2.75, -0.055), (-2.2, -0.095), (-1.4, -0.125), (-0.6, -0.135), (0.2, -0.128),
        (1.0, -0.105), (1.7, -0.068), (2.2, -0.032), (2.55, -0.005), (2.75, 0.03)]
# Sheer z(x): low freeboard, rising toward the bow.
SHEER = [(-2.75, 0.295), (-1.8, 0.300), (-0.8, 0.312), (0.2, 0.330), (1.2, 0.365),
         (2.0, 0.405), (2.5, 0.435), (2.75, 0.450)]
# Half-breadth at the gunwale: wide flat stern, max beam aft of midships, fine plumb-stemmed entry.
HALF_W = [(-2.75, 0.780), (-2.2, 0.845), (-1.4, 0.895), (-0.6, 0.900), (0.2, 0.860),
          (0.9, 0.765), (1.5, 0.610), (2.0, 0.430), (2.4, 0.240), (2.65, 0.090), (2.75, 0.012)]
# Bottom deadrise (deg): V entry forward, nearly flat planing run aft.
DEADRISE = [(-2.75, 3.0), (-1.5, 5.0), (0.0, 9.0), (1.0, 15.0), (1.8, 22.0), (2.4, 30.0), (2.75, 36.0)]
FLARE = 0.10                            # topside flare: chine is this fraction narrower than the gunwale
CROWN = 0.03

MAST_X = 0.10                           # mast step, 2.65 m aft of the stem (Kiel photo)
MAST_LEN = 10.8                         # rig-to-hull ratio from the Kiel photo
MAST_RAKE = math.radians(3.0)
CB_X = -0.05                            # centreboard case just aft of the mast
PROD_LEN = 2.90                         # bowsprit beyond the stem (LOA 8.9 m with the gantry)
GANTRY_X = X_STERN - 0.50               # rudder axis 0.5 m aft of the transom

# Wings: tube racks with a little dihedral, outer rail swept aft past the transom.
WING_IN_FWD, WING_IN_AFT = 0.45, -2.35  # inboard attachment along the gunwale
WING_OUT_FWD, WING_OUT_AFT = -0.75, -3.30  # swept aft past the transom
WING_DIHEDRAL = math.radians(5.0)
TUBE_R = 0.024


def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs, float), np.array(ys, float)
    h = np.diff(xs); d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]
    x = float(np.clip(x, xs[0], xs[-1]))
    k = int(np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2))
    t = (x - xs[k]) / h[k]
    h00, h10, h01, h11 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t, -2*t**3 + 3*t**2, t**3 - t**2
    return float(h00*ys[k] + h10*h[k]*m[k] + h01*ys[k+1] + h11*h[k]*m[k+1])


# ---------------------------------------------------------------- mesh helpers
def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, smooth=True, parent=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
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
            for p, mi in zip(me.polygons, mat_idx):
                p.material_index = mi
    for p in me.polygons:
        p.use_smooth = smooth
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
            ring = np.array(rings[i]); verts.append(tuple(ring.mean(axis=0)))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b)); fv.append(-1)
    return verts, faces, uvs, fv


def merge(parts):
    v, f, uv = [], [], []
    for pv, pf, puv, _ in parts:
        off = len(v); v += pv; uv += puv; f += [tuple(i + off for i in face) for face in pf]
    return v, f, uv


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def circle(r, n=12):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rounded_rect(w, h, n=20, e=2 / 5.0):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def tube(p0, p1, section, stations=2):
    """Straight extrusion of a 2D section (a, b) from p0 to p1; a horizontal-perp, b up."""
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0; L = np.linalg.norm(d); d /= L
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d); side /= np.linalg.norm(side)
    up = np.cross(d, side)
    rings = [[tuple(p0 + d * L * t + side * a + up * b) for a, b in section] for t in np.linspace(0, 1, stations)]
    return loft(rings)


# ---------------------------------------------------------------- hull
def bezier(p0, p1, p2, p3, t):
    s = 1 - t
    return tuple(s**3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t**3 * d for a, b, c, d in zip(p0, p1, p2, p3))


def half_section(x):
    """Port half of a station from deck centreline to keel: [(y, z)], deck flags."""
    zk, zs, w = interp(KEEL, x), interp(SHEER, x), max(interp(HALF_W, x), 0.004)
    dr = math.radians(interp(DEADRISE, x))
    h = zs - zk
    wc = w * (1 - FLARE)                                   # chine half-breadth
    zc = zk + wc * math.tan(dr)                            # chine height on the deadrise line
    zc = min(zc, zk + 0.75 * h)
    pts, deck = [], []
    for k in range(N_DECK):                                # crowned deck, centre -> gunwale
        y = w * k / N_DECK
        pts.append((y, zs + CROWN * (1 - (y / w) ** 2))); deck.append(True)
    # topside + bilge + bottom as one cubic: gunwale -> chine -> keel. Harder bilge aft, softer forward.
    tf = (x - X_STERN) / LOA_HULL
    hard = 0.85 - 0.45 * tf
    P0 = (w, zs)
    P1 = (wc + (w - wc) * 0.2, zc + (zs - zc) * (1 - hard))
    P2 = (wc * (0.35 + 0.5 * hard), zk + wc * (0.35 + 0.5 * hard) * math.tan(dr))
    P3 = (0.0, zk)
    for k in range(N_SIDE):
        t = k / N_SIDE
        t = 0.5 - 0.5 * math.cos(math.pi * t)              # cluster at gunwale and keel
        pts.append(bezier(P0, P1, P2, P3, t)); deck.append(k == 0)
    return pts, deck


def station_xs():
    t = np.linspace(0, 1, N_STATIONS)
    s = 1 - (1 - t) ** 1.25                                # denser toward the stem
    return X_STERN + LOA_HULL * s


def build_hull(mats, parent):
    rings, flags_ring = [], None
    xs = station_xs()
    for x in xs:
        half, flags = half_section(float(x))
        port = [(float(x), y, z) for y, z in half]                     # deck centre -> keel
        keel = [(float(x), 0.0, interp(KEEL, float(x)))]
        stbd = [(float(x), -y, z) for y, z in reversed(half[1:])]      # keel -> deck centre (excl. centre)
        rings.append(port + keel + stbd)
        flags_ring = flags + [False] + list(reversed(flags[1:]))
    u_vals = [(x - X_STERN) / LOA_HULL for x in xs]
    v, f, uv, fv = loft(rings, cap_start=True, cap_end=True, u_vals=u_vals)
    n = len(rings[0])
    mi = [0 if j < 0 else (1 if flags_ring[j] and flags_ring[(j + 1) % n] else 0) for j in fv]
    return new_obj("Hull", v, f, uv, [mats["livery"], mats["deck"]], mi, parent=parent)


def deck_z(x, y=0.0):
    w = max(interp(HALF_W, x), 0.004)
    return interp(SHEER, x) + CROWN * (1 - min(abs(y) / w, 1) ** 2)


# ---------------------------------------------------------------- wings (racks) and trampolines
def wing_pts(side):
    def inner(x):
        return (x, side * interp(HALF_W, x), interp(SHEER, x) + 0.02)
    z_out = interp(SHEER, -1.0) + 0.02 + (WING_HALF - 0.9) * math.tan(WING_DIHEDRAL)
    return (inner(WING_IN_FWD), inner(WING_IN_AFT),
            (WING_OUT_FWD, side * WING_HALF, z_out), (WING_OUT_AFT, side * WING_HALF, z_out))


def build_wings(mats, parent):
    parts = []
    sec = circle(TUBE_R)
    for s in (1, -1):
        fi, ai, fo, ao = wing_pts(s)
        parts.append(tube(fi, fo, sec))                    # front tube
        parts.append(tube(ai, ao, sec))                    # rear tube
        parts.append(tube(fo, ao, circle(TUBE_R * 1.15)))  # outer rail (crew sit/trapeze here)
        mi_ = tuple((np.array(fi) + np.array(ai)) / 2)
        mo_ = tuple((np.array(fo) + np.array(ao)) / 2)
        parts.append(tube(mi_, mo_, circle(TUBE_R * 0.8)))  # middle spoke
        # under-braces: from low on the topside up to the outer rail (compression struts)
        for pin, pout in ((fi, fo), (ai, ao)):
            low = (pin[0], s * (abs(pin[1]) - 0.04), pin[2] - 0.20)
            mid = tuple(np.array(pin) + (np.array(pout) - np.array(pin)) * 0.62)
            parts.append(tube(low, mid, circle(TUBE_R * 0.7)))
        # gunwale bar the racks bolt to
        parts.append(tube(fi, ai, rounded_rect(0.05, 0.035)))
    v, f, uv = merge(parts)
    return new_obj("Wings", v, f, uv, [mats["hardware"]], parent=parent)


def build_wing_tramps(mats, parent):
    verts, uvs, faces = [], [], []
    nu, nv = 12, 10
    for s in (1, -1):
        fi, ai, fo, ao = [np.array(p) for p in wing_pts(s)]
        base = len(verts)
        for i in range(nu + 1):
            u = i / nu
            pin, pout = fi + (ai - fi) * u, fo + (ao - fo) * u
            for j in range(nv + 1):
                t = j / nv
                p = pin + (pout - pin) * t
                sag = 0.03 * math.sin(math.pi * u) * math.sin(math.pi * t)
                verts.append((p[0], p[1], p[2] - sag + 0.005)); uvs.append((u, t))
        for i in range(nu):
            for j in range(nv):
                a = base + i * (nv + 1) + j
                q = (a, a + nv + 1, a + nv + 2, a + 1)
                faces.append(q if s > 0 else q[::-1])
    return new_obj("WingTramps", verts, faces, uvs, [mats["tramp"]], parent=parent)


# ---------------------------------------------------------------- bowsprit, gantry
def build_bowsprit(mats, parent):
    z0 = deck_z(1.6) + 0.04
    tip = (X_BOW + PROD_LEN, 0, interp(SHEER, X_BOW) + 0.16)
    parts = [tube((1.6, 0, z0), tip, circle(0.035, 14), 6)]
    parts.append(tube(tip, (X_BOW - 0.01, 0, interp(KEEL, X_BOW) + 0.08), circle(0.005, 6)))   # bobstay
    v, f, uv = merge(parts)
    return new_obj("Bowsprit", v, f, uv, [mats["hardware"]], parent=parent)


def build_gantry(mats, parent):
    zt = interp(SHEER, X_STERN)
    head = (GANTRY_X + 0.04, 0, zt + 0.02)
    parts = []
    for s in (1, -1):
        parts.append(tube((X_STERN + 0.25, s * 0.55, zt + 0.01), head, circle(0.022)))
        parts.append(tube((X_STERN + 0.02, s * 0.45, zt - 0.20), head, circle(0.016)))
    v, f, uv = merge(parts)
    return new_obj("RudderGantry", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- rig
def mast_section(chord, width, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        x = (0.35 if c >= 0 else 0.65) * chord * c
        y = width / 2 * s * (1 + min(c, 0) * 0.5)
        pts.append((x, y))
    return pts


def build_mast(mats, parent):
    piv = bpy.data.objects.new("Pivot_Mast", bpy.data.meshes.new("Pivot_Mast"))
    rings = []
    for k in range(40):
        t = k / 39
        taper = 1.0 if t < 0.6 else 1.0 - 0.45 * ((t - 0.6) / 0.4) ** 1.4
        rings.append([(a, b, MAST_LEN * t) for a, b in mast_section(0.110 * taper, 0.070 * taper)])
    parts = [loft(rings)]
    hz = 0.72 * MAST_LEN                                   # hounds (jib/shroud attachment)
    # spreaders, swept aft
    for s in (1, -1):
        parts.append(tube((-0.02, s * 0.03, 0.48 * MAST_LEN), (-0.22, s * 0.62, 0.48 * MAST_LEN),
                          rounded_rect(0.045, 0.014)))
    v, f, uv = merge(parts)
    piv.data.from_pydata(v, [], f)
    uvl = piv.data.uv_layers.new(name="UVMap")
    for p in piv.data.polygons:
        p.use_smooth = True
        for li in p.loop_indices:
            uvl.data[li].uv = uv[piv.data.loops[li].vertex_index]
    piv.data.materials.append(mats["hardware"])
    bpy.context.scene.collection.objects.link(piv)
    piv.parent = parent
    step_z = deck_z(MAST_X) + 0.02
    piv.location = (MAST_X, 0, step_z)                     # origin on the mast-step ball
    piv.rotation_euler = (0, -MAST_RAKE, 0)
    # standing rigging in mast space so it follows the mast pivot
    rig = []
    cm, sm = math.cos(MAST_RAKE), math.sin(MAST_RAKE)

    def to_mast(p):                                        # world (relative to step) -> mast local
        dx, dy, dz = p[0] - MAST_X, p[1], p[2] - step_z
        return (dx * cm - dz * sm, dy, dx * sm + dz * cm)
    hound = (0, 0, hz)
    stem = to_mast((X_BOW - 0.05, 0, interp(SHEER, X_BOW) + 0.03))
    rig.append(tube(hound, stem, circle(0.004, 6)))         # forestay
    for s in (1, -1):
        chain = to_mast((MAST_X - 0.45, s * (interp(HALF_W, MAST_X - 0.45) - 0.02), interp(SHEER, MAST_X - 0.45) + 0.02))
        tip = (-0.22, s * 0.62, 0.48 * MAST_LEN)
        rig.append(tube(hound, tip, circle(0.003, 6)))
        rig.append(tube(tip, chain, circle(0.003, 6)))      # cap shrouds over the spreaders
    # trapeze wires (three per side) from just below the hounds, hanging free
    for s in (1, -1):
        for k in range(3):
            rig.append(tube((0, s * 0.03, hz - 0.1 - 0.15 * k), to_mast((MAST_X - 0.8 - 0.25 * k, s * 2.0, 1.15)),
                            circle(0.0025, 5)))
    v, f, uv = merge(rig)
    new_obj("Rig_Stays", v, f, uv, [mats["hardware"]], parent=piv)
    # boom on the gooseneck
    L = 3.05
    rings = []
    for k in range(20):
        t = k / 19
        sc = 1.0 - 0.3 * t ** 2
        rings.append([(-0.06 - L * t, a * sc, b * sc) for a, b in rounded_rect(0.06, 0.09)])
    v, f, uv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["hardware"]], parent=piv)
    boom.location = (0, 0, 1.25)
    boom.rotation_euler = (0, MAST_RAKE + math.radians(2.0), 0)
    return piv


def foil_section(chord, thick, n=28):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1036 * xc**4)
        pts.append((xc * chord, math.copysign(yt * chord, math.sin(a))))
    return pts


def blade(chord_root, chord_tip, span, z0, sweep, thick=0.11, le_frac=0.3):
    rings = []
    for k in range(28):
        t = min(1 - (1 - k / 27) ** 1.5 if k else 0.0, 0.999)
        c0 = chord_root + (chord_tip - chord_root) * t
        fe = 1.0 if t < 0.85 else math.sqrt(max(1 - ((t - 0.85) / 0.15) ** 2, 0.03))
        c = c0 * fe
        xl = le_frac * chord_root + sweep * t - 0.5 * (c0 - c)      # leading edge x (axis at 0)
        rings.append([(xl - a, b, z0 - span * t) for a, b in foil_section(c, thick)])
    return loft(rings)


def build_rudder(mats, parent):
    zt = interp(SHEER, X_STERN)
    head_z = zt + 0.02
    parts = [tube((0.02, 0, 0.05), (0.02, 0, -0.30), rounded_rect(0.07, 0.05))]   # stock in the gantry head
    parts.append(tube((0.02, 0, 0.04), (1.05, 0, 0.10), circle(0.016)))           # tiller
    v, f, uv = merge(parts)
    mi = [0] * len(f)
    bv, bf, buv, _ = blade(0.25, 0.15, 1.02, -0.28, -0.05)
    off = len(v); v += bv; uv += buv; f += [tuple(i + off for i in face) for face in bf]; mi += [1] * len(bf)
    ob = new_obj("Pivot_Rudder", v, f, uv, [mats["hardware"], mats["foil"]], mi, parent=parent)
    ob.location = (GANTRY_X, 0, head_z)                   # origin on the rudder axis at the gantry head
    return ob


def build_centreboard(mats, parent):
    zk = interp(KEEL, CB_X)
    bv, bf, buv, _ = blade(0.34, 0.24, 1.30, 0.0, -0.06, 0.10, 0.35)
    ob = new_obj("Pivot_Centerboard", bv, bf, buv, [mats["foil"]], parent=parent)
    ob.location = (CB_X, 0, zk)                            # origin where the board leaves the hull bottom
    return ob


def build_case(mats, parent):
    """Centreboard case trunk and mast-step block on the cockpit floor."""
    z = deck_z(CB_X)
    parts = [tube((CB_X + 0.15, 0, z), (CB_X - 0.30, 0, z), rounded_rect(0.07, 0.10)),
             tube((MAST_X + 0.10, 0, deck_z(MAST_X)), (MAST_X - 0.10, 0, deck_z(MAST_X)), rounded_rect(0.12, 0.05))]
    v, f, uv = merge(parts)
    return new_obj("CaseTrunk", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.93, 0.93, 0.92), 0.35),
        "deck": material("Deck_NonSkid", (0.78, 0.79, 0.80), 0.75),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "tramp": material("Trampoline_Mesh", (0.16, 0.17, 0.18), 0.9),
        "foil": material("Foil_Blade", (0.93, 0.93, 0.92), 0.3),
    }
    root = bpy.data.objects.new("Skiff18", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_wings(mats, root)
    build_wing_tramps(mats, root)
    build_bowsprit(mats, root)
    build_gantry(mats, root)
    build_case(mats, root)
    build_mast(mats, root)
    build_rudder(mats, root)
    build_centreboard(mats, root)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH' and ob.name != "WingTramps":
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
    # hull-only sheet: drop the rig and the prod so the diagnostic cameras frame the hull and wings
    for n in ("Rig_Stays", "Pivot_Boom", "Pivot_Mast"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    for name, rgb in (("Livery_Hull", (0.42, 0.47, 0.52)), ("Deck_NonSkid", (0.62, 0.55, 0.45)), ("Foil_Blade", (0.55, 0.42, 0.40))):
        bpy.data.materials[name].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
