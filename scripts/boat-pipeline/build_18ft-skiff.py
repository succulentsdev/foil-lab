"""Procedural 18ft Australian skiff (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_18ft-skiff.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_18ft-skiff.py
Writes build/18ft-skiff.blend, build/18ft-skiff_hull.blend (rig hidden, for hull render sheets)
and assets/18ft-skiff.glb (+Y up), copied to assets/models/boats/18ft-skiff/ for the sim.

Sources: hull 5.49 m (18 ft rule), hull beam ~1.86 m, 1.81 m max chainplate width, racks 4.25 m tip to
tip, 3.75 m pole, gantry 0.65 m aft, No. 1 rig ~10.2 m above the sheer (Grant's spec, Dec 6; Wikipedia
"18ft Skiff", boatdesign.net). Profile from File:18foot_skiff_Kiel2008.jpg (Wikimedia Commons, CC BY-SA 3.0).
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "18ft-skiff"

# ---------------------------------------------------------------- principal dimensions
LOA_HULL = 5.49                          # 18 ft hull
X_STERN, X_BOW = -LOA_HULL / 2, LOA_HULL / 2
WING_HALF = 2.125                       # 4.25 m tip to tip across the racks
N_STATIONS = 110
N_SIDE = 18                             # points down each side, gunwale -> keel
N_DECK = 8                              # points across each half deck

# Hull lines are written over t = (x - X_STERN) / LOA_HULL (0 transom, 1 bow tip), sampled densely for interp().
KEEL_Z, KEEL_AFT_RISE, T_MID = -0.13, 0.04, 0.55
SHEER_AFT, SHEER_RISE = 0.36, 0.07      # straight sheer, 7 cm rise transom -> bow
T_FWD = 0.50                            # forefoot starts rising just ahead of the centreboard
FOREFOOT_A, STEM_N = 0.40, 28          # keel rise aft of T_BOW (unchanged from the previous loft)
T_BOW = 0.70                            # forward 30 %: straight forefoot run to a crisp corner, straight stem
STEM_RAKE = math.radians(18.0)          # straight stem, raked aft 18 deg from vertical
FOREFOOT_Z = 0.10                       # height of the forefoot corner where the keel meets the stem
T_CHINE_FADE = (0.65, 0.88)             # hard chine aft of 65 %, faded out to a smooth V by 88 %
CROWN = 0.05                            # foredeck camber at the centreline
W_PINCH = 0.30                          # gunwale rises into the deck crown where the bow narrows below this
CHINE_R_BOW = 0.50                      # forward chine height as a fraction of local depth at the stem


def _t(x):
    return min(max((x - X_STERN) / LOA_HULL, 0.0), 1.0)


def sheer_line(x):
    return SHEER_AFT + SHEER_RISE * _t(x)


def _keel_aft(t):
    return KEEL_Z + KEEL_AFT_RISE * (max(T_MID - t, 0.0) / T_MID) ** 2


def keel_line(x):
    """Flat planing run (a hair of rocker toward the transom) to just ahead of the board, a gently
    rising forefoot, then from a crisp forefoot corner a straight stem raked 18 deg to the deck tip."""
    t = _t(x)
    if t <= T_FWD:
        return _keel_aft(t)                                # locked aft run
    if t <= T_BOW:
        return _keel_mid(x)
    x1, z1, k1, xc, a = _BOW
    if x < xc:
        return z1 + k1 * (x - x1) + a * (x - x1) ** 2      # straight-ish rising run, tangent to the loft aft
    return FOREFOOT_Z + (min(x, X_BOW) - xc) / math.tan(STEM_RAKE)


def _keel_mid(x):
    x0, z0 = X_STERN + T_FWD * LOA_HULL, _keel_aft(T_FWD)
    s = (x - x0) / (X_BOW - x0)
    return z0 + (sheer_line(X_BOW) - z0) * ((1 - FOREFOOT_A) * s * s + FOREFOOT_A * s ** STEM_N)


def _bow_keel():
    x1 = X_STERN + T_BOW * LOA_HULL
    z1, k1 = _keel_mid(x1), (_keel_mid(x1 + 1e-4) - _keel_mid(x1 - 1e-4)) / 2e-4
    zt = sheer_line(X_BOW) + CROWN                          # stem meets the deck centreline at the tip
    xc = X_BOW - (zt - FOREFOOT_Z) * math.tan(STEM_RAKE)   # forefoot corner
    a = (FOREFOOT_Z - z1 - k1 * (xc - x1)) / (xc - x1) ** 2
    return x1, z1, k1, xc, a


_BOW = _bow_keel()
_XS = [X_STERN + LOA_HULL * (1 - (1 - k / 240) ** 1.6) for k in range(241)]   # denser toward the stem
KEEL = [(x, keel_line(x)) for x in _XS]
SHEER = [(x, sheer_line(x)) for x in _XS]
# Half-breadth at the gunwale: 1.86 m max beam, wide flat stern, fine sharp entry.
HALF_W = [(-2.745, 0.800), (-2.2, 0.870), (-1.4, 0.920), (-0.6, 0.930), (0.2, 0.900),
          (0.9, 0.795), (1.5, 0.620), (2.0, 0.420), (2.4, 0.220), (2.65, 0.080), (2.745, 0.004)]
# Bottom deadrise (deg): flat hard-chined run through the aft 65 %, fine V in the forward 35 %.
DEADRISE = [(X_STERN + LOA_HULL * t,
             3.0 + 47.0 * (lambda u: u * u * (3 - 2 * u))(min(max((t - T_MID) / (1 - T_MID), 0.0), 1.0)) ** 1.3)
            for t in np.linspace(0, 1, 41)]
FLARE_T = [(-2.745, 0.08), (0.0, 0.10), (1.5, 0.16), (2.745, 0.20)]   # topside flare, more in the flared bow
FLARE = 0.10                            # nominal (strut feet)
KNUCKLE = (0.030, 0.030)                # chine flat (width, height) from the transom to midships

MAST_X = 0.30                           # mast step, 2.45 m aft of the stem (side photos)
MAST_LEN = 10.15                        # masthead ~10.2 m above the sheer (No. 1 rig)
MAST_RAKE = math.radians(3.0)
CP_X = -0.35                            # chainplates / front wing mounts
CP_Y = 0.90                             # 1.81 m class max chainplate width
BOOM_LEN = 3.95
GOOSENECK_Z = 0.55                      # above the step: boom ~0.6 m above the sheer
CB_X = -0.25                            # centreboard axis, in the cockpit aft of the mast
PROD_X0, PROD_LEN = 1.45, 4.40          # pole tip at PROD_X0 + PROD_LEN, ~3.1 m beyond the stem (side photo)
PROD_TIP_Z = 0.36 + 0.07 + 0.12         # pole nearly level, exiting just over the stem tip
GANTRY_X = X_STERN - 0.65               # rudder axis 0.65 m aft of the transom
COCKPIT_FWD, COCKPIT_AFT = MAST_X - 0.25, X_STERN + 0.06
COCKPIT_D, SIDE_DECK = 0.17, 0.22

WING_DIHEDRAL = math.radians(12.0)              # racks rise outboard (Grant's photos)
TUBE_R = 0.028
WEB_PITCH, WEB_W = 0.080, 0.017        # trampoline weave spacing and strand width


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


def smooth01(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def crown(x):
    """Deck camber: constant, so the foredeck centreline runs dead straight to the tip."""
    return CROWN


def gunwale_z(x, w):
    """Deck edge: on the straight sheer, rising into the crown only where the bow pinches to a point."""
    return sheer_line(x) + CROWN * (1 - smooth01(w / W_PINCH))


def cockpit_depth(x):
    """Recess of the open cockpit below the deck, ramped into the forward and aft bulkheads."""
    return COCKPIT_D * smooth01((COCKPIT_FWD - x) / 0.12)   # floor runs straight out the open transom


def half_section(x):
    """Port half of a station from deck centreline to keel: [(y, z)], deck flags."""
    zs0, w = sheer_line(x), max(interp(HALF_W, x), 0.004)
    zs = gunwale_z(x, w)
    zk = min(keel_line(x), zs - 0.002)
    dr = math.radians(interp(DEADRISE, x))
    h = zs - zk
    wc = w * (1 - interp(FLARE_T, x))                      # chine half-breadth
    zc = min(zk + wc * math.tan(dr), zk + 0.75 * h)        # chine on the straight deadrise line (aft run)
    t = _t(x)
    if t > T_FWD:                                          # forward: chine at a rising fraction of the depth,
        r0 = _CHINE_R0                                     # so it climbs monotonically into the V bow
        zc = zk + h * (r0 + (CHINE_R_BOW - r0) * smooth01((t - T_FWD) / (1 - T_FWD)))
    pts, deck = [], []
    # deck: crowned foredeck; aft of the mast the inner part drops into the open cockpit, leaving side decks
    cw = max(w - SIDE_DECK, 0.3 * w)
    d = cockpit_depth(x)
    ys = [cw * k / 5 for k in range(6)] + [cw + min(0.012, 0.25 * (w - cw)), cw + 0.5 * (w - cw)]
    for k, y in enumerate(ys[:N_DECK]):
        zd = zs + (zs0 + CROWN - zs) * (1 - min(y / w, 1.0) ** 2)
        pts.append((y, zd - (d if k <= 5 else 0.0))); deck.append(True)
    # straight flared topside -> crisp chine (a chine flat from midships aft) -> straight V bottom
    kf = smooth01((0.9 - x) / 0.9)                         # 1 aft of midships, 0 at x >= 0.9
    fw, fh = KNUCKLE[0] * kf, KNUCKLE[1] * kf
    G, K = np.array([w, zs]), np.array([0.0, zk])
    T = np.array([wc, zc + fh])                            # foot of the topside
    R = np.array([wc + fw, zc])                            # outer edge of the chine flat: the hard chine
    for k in range(6):
        pts.append(tuple(G + (T - G) * (k / 6))); deck.append(k == 0)
    for k in range(4):
        pts.append(tuple(T + (R - T) * (k / 4))); deck.append(False)
    pts.append(tuple(R)); deck.append(False)
    for tt in (0.04, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 0.93):
        pts.append(tuple(R + (K - R) * tt)); deck.append(False)
    # forward 35 %: fade the hard chine into a widening round turn between a flat flared topside and a
    # flat V bottom; the side is resampled evenly along that curve and blended in, so no crease survives
    b = smooth01((t - T_CHINE_FADE[0]) / (T_CHINE_FADE[1] - T_CHINE_FADE[0]))
    if b > 0:
        f = 0.55 * b
        Pa, Pb = G + (R - G) * (1 - f), R + (K - R) * f     # fillet ends on the topside and the bottom
        curve = [G + (Pa - G) * v for v in np.linspace(0, 1, 40, endpoint=False)]
        curve += [(1 - v) ** 2 * Pa + 2 * (1 - v) * v * R + v * v * Pb for v in np.linspace(0, 1, 60, endpoint=False)]
        Pe = R + (K - R) * 0.93                            # last side point before the keel, as in the hard section
        curve += [Pb + (Pe - Pb) * v for v in np.linspace(0, 1, 40)]
        C = np.array(curve)
        S = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
        side = [np.array(p) for p in pts[N_DECK:]]
        H = np.concatenate([[0.0], np.cumsum([np.linalg.norm(q - p) for p, q in zip(side[:-1], side[1:])])])
        u = (1 - b) * H / H[-1] + b * np.linspace(0, 1, len(side))   # even spacing as the chine fades
        for i, ui in enumerate(u):                         # same arc fraction on the new curve
            sv = ui * S[-1]
            k = min(int(np.searchsorted(S, sv)), len(S) - 1)
            q = C[k] if k == 0 else C[k - 1] + (C[k] - C[k - 1]) * ((sv - S[k - 1]) / max(S[k] - S[k - 1], 1e-9))
            pts[N_DECK + i] = tuple((1 - b) * side[i] + b * q)
    return pts, deck


def _chine_r0():
    x = X_STERN + T_FWD * LOA_HULL
    zk, zs, w = keel_line(x), sheer_line(x), interp(HALF_W, x)
    wc = w * (1 - interp(FLARE_T, x))
    return wc * math.tan(math.radians(interp(DEADRISE, x))) / (zs - zk)


_CHINE_R0 = _chine_r0()


def station_xs():
    t = np.linspace(0, 1, N_STATIONS)
    s = 1 - (1 - t) ** 1.7                                 # much denser toward the stem
    xs = X_STERN + LOA_HULL * s
    return np.unique(np.append(xs, [_BOW[3]]))            # a station on the forefoot corner keeps it crisp


def build_hull(mats, parent):
    rings, flags_ring = [], None
    xs = station_xs()
    for x in xs:
        half, flags = half_section(float(x))
        port = [(float(x), y, z) for y, z in half]                     # deck centre -> keel
        keel = [(float(x), 0.0, keel_line(float(x)))]
        stbd = [(float(x), -y, z) for y, z in reversed(half[1:])]      # keel -> deck centre (excl. centre)
        rings.append(port + keel + stbd)
        flags_ring = flags + [False] + list(reversed(flags[1:]))
    u_vals = [(x - X_STERN) / LOA_HULL for x in xs]
    v, f, uv, fv = loft(rings, cap_start=False, cap_end=True, u_vals=u_vals)
    n = len(rings[0])
    mi = [0 if j < 0 else (1 if flags_ring[j] and flags_ring[(j + 1) % n] else 0) for j in fv]
    # transom panel around the open cockpit (concave outline, so tessellate rather than fan)
    from mathutils import Vector
    from mathutils.geometry import tessellate_polygon
    for tri in tessellate_polygon([[Vector(p) for p in rings[0]]]):
        f.append(tuple(tri)); mi.append(0)
    ob = new_obj("Hull", v, f, uv, [mats["livery"], mats["deck"]], mi, parent=parent)
    ob.data.set_sharp_from_angle(angle=math.radians(28))   # crisp chines, stem and deck edge
    return ob


def deck_z(x, y=0.0):
    w = max(interp(HALF_W, x), 0.004)
    ze = gunwale_z(x, w)
    return ze + (sheer_line(x) + CROWN - ze) * (1 - min(abs(y) / w, 1) ** 2)


# ---------------------------------------------------------------- wings (racks) and trampolines
def chaikin(pts, it=4):
    for _ in range(it):
        out = [pts[0]]
        for a, b in zip(pts[:-1], pts[1:]):
            a, b = np.array(a, float), np.array(b, float)
            out += [tuple(0.75 * a + 0.25 * b), tuple(0.25 * a + 0.75 * b)]
        out.append(pts[-1]); pts = out
    return pts


def pipe(pts, r, n=10, section=None):
    """Swept circular tube along a polyline (smooth bends, no joints)."""
    P = np.array(pts, float); rings = []
    for i in range(len(P)):
        t = P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]; t /= np.linalg.norm(t)
        up = np.array([0, 0, 1.0]) if abs(t[2]) < 0.9 else np.array([1.0, 0, 0])
        sd = np.cross(up, t); sd /= np.linalg.norm(sd); up = np.cross(t, sd)
        rings.append([tuple(P[i] + sd * a + up * b) for a, b in (section or circle(r, n))])
    return loft(rings)


def wing_z(x, y):
    return sheer_line(x) + 0.03 + max(abs(y) - CP_Y, 0.0) * math.tan(WING_DIHEDRAL)


def wing_outline():
    """Port rack in plan: curved perimeter from the front mount out, aft and back in flush with the transom,
    and the inboard gunwale rail back to the front mount."""
    hw = lambda x: interp(HALF_W, x)
    ctrl = [(CP_X, hw(CP_X)), (-0.68, 1.60), (-0.98, WING_HALF), (-1.10, WING_HALF), (-2.40, WING_HALF),
            (-2.62, WING_HALF), (X_STERN, WING_HALF - 0.22), (X_STERN, hw(X_STERN))]
    outer = chaikin(ctrl, 4)
    inner = [(float(x), hw(float(x)) - 0.015) for x in np.linspace(CP_X, X_STERN, 24)]
    return outer, inner


def outer_at(outer, xt):
    """Outboard crossing of the perimeter at station xt."""
    best = None
    for a, b in zip(outer[:-1], outer[1:]):
        if (a[0] - xt) * (b[0] - xt) <= 0 and a[0] != b[0]:
            t = (xt - a[0]) / (b[0] - a[0]); y = a[1] + (b[1] - a[1]) * t
            best = y if best is None else max(best, y)
    return best


RUNG_X = (-1.05, -1.70, -2.35)


def build_wings(mats, parent):
    parts = []
    outer, inner = wing_outline()
    for s in (1, -1):
        o3 = [(x, s * y, wing_z(x, y)) for x, y in outer]
        parts.append(pipe(o3, TUBE_R))                     # perimeter: front tube, outer rail, aft tube
        parts.append(pipe([(x, s * y, wing_z(x, y)) for x, y in inner], TUBE_R * 0.9))   # gunwale rail
        for xt in RUNG_X:
            yi, yo = interp(HALF_W, xt) - 0.015, outer_at(outer, xt)
            parts.append(tube((xt, s * yi, wing_z(xt, yi)), (xt, s * yo, wing_z(xt, yo)), circle(TUBE_R * 0.8)))   # rung
            low = (xt, s * (interp(HALF_W, xt) * (1 - FLARE * 0.6)), 0.03)
            parts.append(tube(low, (xt, s * (yo - 0.03), wing_z(xt, yo) - 0.02), circle(TUBE_R * 0.65)))   # under-strut
    v, f, uv = merge(parts)
    return new_obj("Wings", v, f, uv, [mats["hardware"]], parent=parent)


def build_wing_tramps(mats, parent):
    """Open-weave trampoline: thin criss-cross strands clipped to the rack outline, so it reads see-through."""
    outer, inner = wing_outline()
    poly = np.array(outer + list(reversed(inner))[1:-1])
    edges = list(zip(poly, np.roll(poly, -1, axis=0)))
    verts, uvs, faces = [], [], []
    for s in (1, -1):
        for ang in (math.radians(45), math.radians(-45)):
            d = np.array([math.cos(ang), math.sin(ang)]); nrm = np.array([-d[1], d[0]])
            proj = poly @ nrm
            for c in np.arange(proj.min() + WEB_PITCH / 2, proj.max(), WEB_PITCH):
                hits = []
                for a, b in edges:
                    sa, sb = a @ nrm - c, b @ nrm - c
                    if sa * sb < 0:
                        hits.append(a + (b - a) * (sa / (sa - sb)))
                hits.sort(key=lambda p: p @ d)
                for p, q in zip(hits[0::2], hits[1::2]):
                    base = len(verts)
                    for e, (x, y) in enumerate((p - nrm * WEB_W / 2, q - nrm * WEB_W / 2, q + nrm * WEB_W / 2, p + nrm * WEB_W / 2)):
                        verts.append((x, s * y, wing_z(x, y) + 0.006 + (0.002 if ang > 0 else 0.0)))
                        uvs.append(((x - X_STERN) / LOA_HULL, y / WING_HALF))
                    fc = (base, base + 1, base + 2, base + 3)
                    faces.append(fc if s > 0 else fc[::-1])
    return new_obj("WingTramps", verts, faces, uvs, [mats["tramp"]], smooth=False, parent=parent)


# ---------------------------------------------------------------- bowsprit, gantry
def prod_exit():
    """Pole centreline where it leaves the bow: top of the pole flush with the deck tip."""
    return (X_BOW - 0.02, 0.0, sheer_line(X_BOW) + CROWN - 0.035)


def prod_point(x):
    """Point on top of the spinnaker pole at station x."""
    x0, _, z0 = prod_exit()
    tip_x = PROD_X0 + PROD_LEN
    return (x, 0.0, z0 + (PROD_TIP_Z - z0) * (x - x0) / (tip_x - x0) + 0.035)


def bobstay_anchor():
    """At the forefoot corner, where the straight stem meets the keel."""
    return (_BOW[3] + 0.006, 0.0, FOREFOOT_Z + 0.008)


def build_bowsprit(mats, parent):
    tip = (PROD_X0 + PROD_LEN, 0, PROD_TIP_Z)
    parts = [tube(prod_exit(), tip, circle(0.035, 14), 6)]   # carbon pole straight out of the bow tip
    parts.append(tube(tip, bobstay_anchor(), circle(0.005, 6)))   # bobstay
    fx = X_BOW + 0.55                                       # forestay tang on the pole
    fp = prod_point(fx)
    parts.append(tube((fx - 0.03, 0, fp[2] - 0.02), (fx + 0.03, 0, fp[2] - 0.02), rounded_rect(0.02, 0.05)))
    v, f, uv = merge(parts)
    return new_obj("Bowsprit", v, f, uv, [mats["hardware"]], parent=parent)


def build_foredeck(mats, parent):
    """Recessed spinnaker chute mouth on the clean foredeck (the pole runs inside and exits at the tip)."""
    parts, mi = [], []
    # chute mouth: carbon lip around a dark opening on the foredeck
    cx, ax, ay = PROD_X0 - 0.40, 0.17, 0.11
    loop = [(cx + ax * math.cos(a), ay * math.sin(a), deck_z(cx, 0.0) + 0.012)
            for a in np.linspace(0, 2 * math.pi, 41)]
    parts.append(pipe(loop, 0.014)); mi += [0] * len(parts[-1][1])
    ring = [(cx + ax * math.cos(a) * 0.95, ay * math.sin(a) * 0.95, deck_z(cx, 0.0) + 0.006) for a in np.linspace(0, 2 * math.pi, 41)[:-1]]
    c = (cx, 0.0, deck_z(cx, 0.0) + 0.004)                  # dark opening of the chute bucket
    dv = [c] + ring
    df = [(0, 1 + k, 1 + (k + 1) % len(ring)) for k in range(len(ring))]
    parts.append((dv, df, [(0.5, 0.5)] * len(dv), None)); mi += [1] * len(df)
    v, f, uv = merge(parts)
    return new_obj("Foredeck", v, f, uv, [mats["hardware"], mats["chute"]], mi, parent=parent)


def gantry_head():
    zt = sheer_line(X_STERN)
    return (GANTRY_X + 0.03, 0, zt + 0.04), (GANTRY_X + 0.03, 0, zt - 0.22)


def build_gantry(mats, parent):
    """Minimal A-frame: two upper tubes and two lower struts meeting at one vertical rudder-stock tube."""
    zt = sheer_line(X_STERN)
    ht, hb = gantry_head()
    parts = [tube((ht[0], 0, ht[2] + 0.03), (hb[0], 0, hb[2] - 0.03), circle(0.034, 16))]   # rudder-stock tube
    yo = interp(HALF_W, X_STERN) - 0.10                     # on the side decks either side of the open cockpit
    for s in (1, -1):
        parts.append(tube((X_STERN + 0.03, s * yo, zt + 0.02), ht, circle(0.026, 14)))   # upper tubes
        parts.append(tube((X_STERN + 0.01, s * 0.36, 0.04), hb, circle(0.022, 14)))       # lower struts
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
        return (dx * cm + dz * sm, dy, -dx * sm + dz * cm)   # inverse of the pivot rotation (0, -rake, 0)
    hound = (0, 0, hz)
    stem = to_mast(prod_point(X_BOW + 0.55))               # forestay down to the tang on the pole
    rig.append(tube(hound, stem, circle(0.004, 6)))         # forestay
    for s in (1, -1):
        chain = to_mast((CP_X, s * CP_Y, deck_z(CP_X, CP_Y)))
        tip = (-0.22, s * 0.62, 0.48 * MAST_LEN)
        rig.append(tube(hound, tip, circle(0.003, 6)))
        rig.append(tube(tip, chain, circle(0.003, 6)))      # cap shrouds over the spreaders to the chainplates
    v, f, uv = merge(rig)
    new_obj("Rig_Stays", v, f, uv, [mats["hardware"]], parent=piv)
    # chainplate fittings on the deck edge, where the shrouds land
    cps = [tube((CP_X + 0.03, s * CP_Y, deck_z(CP_X, CP_Y) - 0.01), (CP_X - 0.03, s * CP_Y, deck_z(CP_X, CP_Y) - 0.01),
                rounded_rect(0.025, 0.03)) for s in (1, -1)]
    v, f, uv = merge(cps)
    new_obj("Chainplates", v, f, uv, [mats["hardware"]], parent=parent)
    # boom, level, on a low gooseneck, with a vang strut from the mast base to its underside
    rings = []
    for k in range(20):
        t = k / 19
        sc = 1.0 - 0.3 * t ** 2
        rings.append([(-0.06 - BOOM_LEN * t, a * sc, b * sc) for a, b in rounded_rect(0.06, 0.09)])
    parts = [loft(rings)]
    cr, sr = math.cos(MAST_RAKE), math.sin(MAST_RAKE)

    def mast_to_boom(p):                                    # mast local -> boom local (boom rotated +rake)
        x, y, z = p[0], p[1], p[2] - GOOSENECK_Z
        return (x * cr - z * sr, y, x * sr + z * cr)
    base = mast_to_boom((-0.08, 0, 0.15))
    parts.append(tube(base, (-1.0, 0, -0.04), rounded_rect(0.045, 0.035)))
    parts.append(tube(base, (base[0] - 0.08, 0, base[2] + 0.03), rounded_rect(0.05, 0.05)))   # vang foot
    v, f, uv = merge(parts)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["hardware"]], parent=piv)
    boom.location = (0, 0, GOOSENECK_Z)
    boom.rotation_euler = (0, MAST_RAKE, 0)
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
    ht, hb = gantry_head()
    parts = [tube((0.0, 0, 0.06), (0.0, 0, hb[2] - ht[2] - 0.04), circle(0.022))]   # stock through the head tube
    parts.append(tube((0.0, 0, 0.05), (1.30, 0, 0.12), rounded_rect(0.03, 0.035)))   # tiller bar
    v, f, uv = merge(parts)
    mi = [0] * len(f)
    bv, bf, buv, _ = blade(0.20, 0.11, 1.10, hb[2] - ht[2] - 0.02, -0.03, 0.10, 0.25)  # slim high-aspect blade
    off = len(v); v += bv; uv += buv; f += [tuple(i + off for i in face) for face in bf]; mi += [1] * len(bf)
    ob = new_obj("Pivot_Rudder", v, f, uv, [mats["hardware"], mats["foil"]], mi, parent=parent)
    ob.location = (ht[0] - 0.03, 0, ht[2])                # origin on the rudder axis at the top of the head
    return ob


def floor_z(x, y=0.0):
    return deck_z(x, y) - cockpit_depth(x)


CASE_TOP = 0.20                                             # case height above the cockpit floor


def build_centreboard(mats, parent):
    zk = keel_line(CB_X)
    bv, bf, buv, _ = blade(0.30, 0.17, 1.40, 0.0, -0.03, 0.09, 0.30)   # high-aspect NACA 0009
    mi = [0] * len(bf)
    top = floor_z(CB_X) + CASE_TOP - zk                     # case top, in board space
    hv, hf, huv = merge([tube((0.0, 0, -0.02), (0.0, 0, top + 0.02), rounded_rect(0.16, 0.022)),     # head in the slot
                         tube((0.06, 0, top + 0.07), (-0.10, 0, top + 0.07), circle(0.013)),         # handle
                         tube((0.05, 0, top + 0.01), (0.05, 0, top + 0.07), circle(0.010)),
                         tube((-0.09, 0, top + 0.01), (-0.09, 0, top + 0.07), circle(0.010))])
    off = len(bv); bv += hv; buv += huv; bf += [tuple(i + off for i in fc) for fc in hf]; mi += [1] * len(hf)
    ob = new_obj("Pivot_Centerboard", bv, bf, buv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (CB_X, 0, zk)                            # origin where the board leaves the hull bottom
    return ob


def build_case(mats, parent):
    """Sculpted centreboard case filleted into the cockpit floor, carbon rim; mast-step block on the foredeck."""
    z0 = floor_z(CB_X); cx = CB_X - 0.05
    rings = []
    for k in range(10):
        t = k / 9
        fil = (1 - t) ** 3
        L, W = 0.62 + 0.14 * fil, 0.09 + 0.10 * fil
        rings.append([(cx + a, b, z0 - 0.01 + (CASE_TOP + 0.01) * t) for a, b in rounded_rect(L, W, 28, 0.25)])
    parts = [loft(rings, cap_start=False)]
    mi = [0] * len(parts[0][1])
    rim = [(cx + a, b, z0 + CASE_TOP) for a, b in rounded_rect(0.62, 0.09, 28, 0.25)]
    parts.append(pipe(rim + [rim[0]], 0.010)); mi += [1] * len(parts[-1][1])
    parts.append(tube((MAST_X + 0.10, 0, deck_z(MAST_X)), (MAST_X - 0.10, 0, deck_z(MAST_X)), rounded_rect(0.12, 0.05)))
    mi += [1] * len(parts[-1][1])
    v, f, uv = merge(parts)
    return new_obj("CaseTrunk", v, f, uv, [mats["deck"], mats["hardware"]], mi, parent=parent)


def build_cockpit_fittings(mats, parent):
    """Footstraps, mainsheet turret, cleats, side-deck lips and grip pads."""
    parts, mi = [], []

    def add(part, m):
        parts.append(part); mi.extend([m] * len(part[1]))
    for ys in (0.28, 0.56):                                 # padded footstraps, fore and aft, anchored every 0.5 m
        for s in (1, -1):
            xs = np.linspace(-1.05, -2.55, 61)
            path = [(float(x), s * ys, floor_z(float(x), ys) + 0.010 + 0.040 * abs(math.sin(math.pi * (x + 1.05) / 0.5)) ** 0.7)
                    for x in xs]
            add(pipe(path, 0, section=rounded_rect(0.05, 0.016, 12, 0.3)), 2)
    tx = CB_X - 0.55                                        # mainsheet swivel turret aft of the case
    fz = floor_z(tx)
    add(tube((tx, 0, fz - 0.01), (tx, 0, fz + 0.05), circle(0.075, 20)), 1)
    add(tube((tx, 0, fz + 0.05), (tx, 0, fz + 0.30), circle(0.024, 14)), 1)
    add(tube((tx, 0, fz + 0.29), (tx, 0, fz + 0.38), rounded_rect(0.06, 0.05)), 1)
    zt = floor_z(CB_X) + CASE_TOP                           # control-line cleats on the case flanks
    for s in (1, -1):
        for x in (CB_X + 0.12, CB_X - 0.08):
            add(tube((x + 0.04, s * 0.052, zt - 0.05), (x - 0.04, s * 0.052, zt - 0.05), rounded_rect(0.02, 0.03)), 1)
    for s in (1, -1):                                       # raised lips along the cockpit edge, grip pads on the side decks
        xs = np.linspace(COCKPIT_FWD - 0.02, X_STERN + 0.01, 40)
        lip = []
        for x in xs:
            w = interp(HALF_W, float(x)); cw = max(w - SIDE_DECK, 0.3 * w)
            lip.append((float(x), s * (cw + 0.012), deck_z(float(x), cw) + 0.008))
        add(pipe(lip, 0, section=rounded_rect(0.018, 0.020, 12, 0.3)), 1)
        rings = []
        for x in np.linspace(-0.35, X_STERN + 0.08, 24):
            w = interp(HALF_W, float(x)); cw = max(w - SIDE_DECK, 0.3 * w)
            yi, yo = cw + 0.035, w - 0.03
            z = deck_z(float(x), (yi + yo) / 2) + 0.003
            rings.append([(float(x), s * yi, z), (float(x), s * yo, z), (float(x), s * yo, z + 0.004), (float(x), s * yi, z + 0.004)])
        add(loft(rings), 3)
    v, f, uv = merge(parts)
    return new_obj("CockpitFittings", v, f, uv, [mats["deck"], mats["hardware"], mats["strap"], mats["grip"]], mi, parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.93, 0.93, 0.92), 0.35),
        "deck": material("Deck_NonSkid", (0.78, 0.79, 0.80), 0.75),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "tramp": material("Trampoline_Mesh", (0.03, 0.03, 0.035), 0.9),
        "foil": material("Foil_Blade", (0.93, 0.93, 0.92), 0.3),
        "strap": material("Footstrap_Padded", (0.02, 0.02, 0.025), 0.85),
        "grip": material("Grip_Pad", (0.22, 0.23, 0.24), 0.95),
        "chute": material("Chute_Mouth", (0.012, 0.012, 0.015), 0.9),
    }
    root = bpy.data.objects.new("Skiff18", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_wings(mats, root)
    build_wing_tramps(mats, root)
    build_bowsprit(mats, root)
    build_gantry(mats, root)
    build_case(mats, root)
    build_foredeck(mats, root)
    build_cockpit_fittings(mats, root)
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
