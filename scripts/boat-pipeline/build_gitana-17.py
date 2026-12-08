"""Procedural Gitana 17 / Maxi Edmond de Rothschild (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 waterline.

Run:  blender -b --python scripts/boat-pipeline/build_gitana-17.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_gitana-17.py
Writes build/gitana-17.blend, build/gitana-17_hull.blend (rig removed, clay colours, for render sheets)
and assets/gitana-17.glb (+Y up), copied to assets/models/boats/gitana-17/ for the sim.

Sources: LOA 32 m, beam 23 m, mast 35 m, 15.5 t (guillaumeverdier.com, multihulls-world.com test sail).
L-foils ~5.5 m tall with a 3 m horizontal; T daggerboard with a skate wing; three T-rudders, the float
rudders in tall housings; flat-bottomed hulls with inverted bows and high freeboard; straight wing-section
arms; streamlined cockpit cuddy (mysailing.com.au launch report, 2017). Profile and proportions from
Commons dock photos in refs/gitana-17/.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "gitana-17"
N_HALF = 33                       # points on each half section, keel -> deck centre
N_STATIONS = 64

# ---------------------------------------------------------------- principal dimensions
LOA = 32.0
BEAM_OA = 23.0
FLOAT_Y = 10.35                   # float centreline (port +, stbd -)

# Each hull: keel (bottom centre) z, sheer (deck edge) z, deck half-breadth, bottom half-breadth
# (flat run to the bilge), deadrise (deg), bilge radius. Inverted bow: the keel climbs to a sharp
# nose high on the stem and the deck edge drops back to it.
MAIN = dict(
    x0=-16.0, x1=16.0,
    keel=[(-16.0, -0.10), (-12.0, -0.42), (-6.0, -0.70), (0.0, -0.78), (5.0, -0.72), (9.0, -0.55),
          (12.0, -0.25), (14.0, 0.05), (15.0, 0.75), (15.6, 1.45), (16.0, 1.95)],
    sheer=[(-16.0, 2.15), (-8.0, 2.25), (0.0, 2.40), (8.0, 2.58), (12.0, 2.70), (15.0, 2.78),
           (15.6, 2.62), (16.0, 2.05)],
    wd=[(-16.0, 1.42), (-10.0, 1.62), (-2.0, 1.66), (5.0, 1.56), (10.0, 1.22), (13.0, 0.82),
        (15.0, 0.40), (15.7, 0.15), (16.0, 0.04)],
    wb=[(-16.0, 1.08), (-8.0, 1.16), (0.0, 1.12), (6.0, 0.95), (10.0, 0.62), (13.0, 0.30),
        (15.0, 0.09), (16.0, 0.03)],
    dead=[(-16.0, 2.0), (0.0, 5.0), (8.0, 10.0), (13.0, 24.0), (16.0, 35.0)],
    rb=0.38, crown=0.10)

FLOAT = dict(
    x0=-15.2, x1=12.8,
    keel=[(-15.2, 0.02), (-10.0, -0.18), (-3.0, -0.28), (3.0, -0.26), (8.0, -0.10), (10.5, 0.22),
          (12.0, 0.90), (12.5, 1.50), (12.8, 1.95)],
    sheer=[(-15.2, 2.20), (-6.0, 2.32), (2.0, 2.42), (8.0, 2.52), (11.8, 2.62), (12.4, 2.45),
           (12.8, 2.05)],
    wd=[(-15.2, 0.82), (-8.0, 1.02), (0.0, 1.06), (6.0, 0.94), (10.0, 0.62), (12.0, 0.25),
        (12.6, 0.10), (12.8, 0.03)],
    wb=[(-15.2, 0.64), (-6.0, 0.72), (2.0, 0.66), (8.0, 0.44), (11.0, 0.16), (12.8, 0.03)],
    dead=[(-15.2, 2.0), (0.0, 6.0), (8.0, 12.0), (11.5, 28.0), (12.8, 38.0)],
    rb=0.26, crown=0.06)

# arm centrelines (root at the main hull, tip at the float): forward arm square, aft arm swept aft so it
# lands on the float just ahead of the rudder housing (dock photos)
FWD_ARM = (4.6, 4.2)
AFT_ARM = (-9.0, -11.9)
ARM_CHORD = (2.1, 1.6)            # root, tip
MAST_X = 4.2                      # mast step, just aft of the forward arm
MAST_LEN = 35.0
MAST_RAKE = math.radians(2.5)
BOARD_X = 1.6                     # central daggerboard
FOIL_X = 2.9                      # L-foil cases, just aft of the forward arms
RUDDER_X_MAIN, RUDDER_X_FLOAT = -15.2, -14.5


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


def empty(name, parent, loc):
    ob = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = parent; ob.location = loc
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


class Parts:
    """Accumulates lofted pieces into one mesh with per-face material indices."""
    def __init__(self):
        self.v, self.f, self.uv, self.mi = [], [], [], []

    def add(self, piece, mat=0, face_mat=None):
        v, f, uv, fv = piece
        off = len(self.v)
        self.v += v; self.uv += uv
        self.f += [tuple(i + off for i in face) for face in f]
        self.mi += [face_mat(j) for j in fv] if face_mat else [mat] * len(f)

    def obj(self, name, mats, parent, smooth=True):
        return new_obj(name, self.v, self.f, self.uv, mats, self.mi, smooth=smooth, parent=parent)


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def foil_section(chord, thick, n=28):
    """NACA 00xx, leading edge at +0.4 chord, trailing edge at -0.6 chord (a = chordwise, b = thickness)."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1036 * xc**4)
        pts.append((xc * chord - 0.6 * chord, math.copysign(yt * chord, math.sin(a))))
    return pts


def superellipse(w, h, e=2 / 5.0, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def sweep(path, chords, thick, chord_axis=(1, 0, 0), cap_start=True, cap_end=True, n=28):
    """Foil section swept along a polyline whose tangent is perpendicular to chord_axis."""
    X = np.array(chord_axis, float)
    path = [np.array(p, float) for p in path]
    rings = []
    for i, p in enumerate(path):
        t = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
        t /= np.linalg.norm(t)
        nrm = np.cross(X, t); nrm /= np.linalg.norm(nrm)
        rings.append([tuple(p + X * a + nrm * b) for a, b in foil_section(chords[i], thick, n)])
    return loft(rings, cap_start=cap_start, cap_end=cap_end)


def extrude(p0, p1, section, stations=4):
    """Straight extrusion of a 2D section (a sideways, b up) from p0 to p1."""
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0; L = np.linalg.norm(d); d /= L
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d); side /= np.linalg.norm(side)
    up = np.cross(d, side)
    rings = [[tuple(p0 + d * L * t + side * a + up * b) for a, b in section] for t in np.linspace(0, 1, stations)]
    return loft(rings)


# ---------------------------------------------------------------- hull sections
def fillet_polyline(pts, radii, seg=6):
    """Round interior corners of a 2D polyline. radii[i] applies to pts[i] (ends ignored)."""
    out = [np.array(pts[0], float)]
    for i in range(1, len(pts) - 1):
        a, b, c = (np.array(p, float) for p in (pts[i - 1], pts[i], pts[i + 1]))
        r = radii[i]
        u1, u2 = (a - b), (c - b)
        l1, l2 = np.linalg.norm(u1), np.linalg.norm(u2)
        if r <= 0 or l1 < 1e-6 or l2 < 1e-6:
            out.append(b); continue
        u1, u2 = u1 / l1, u2 / l2
        ang = math.acos(float(np.clip(np.dot(u1, u2), -1, 1)))
        if ang > math.pi - 1e-3:
            out.append(b); continue
        d = min(r / math.tan(ang / 2), 0.45 * l1, 0.45 * l2)
        p1, p2 = b + u1 * d, b + u2 * d
        # quadratic Bezier through the corner (smooth, tangent-continuous)
        for k in range(seg + 1):
            t = k / seg
            out.append((1 - t) ** 2 * p1 + 2 * (1 - t) * t * b + t ** 2 * p2)
    out.append(np.array(pts[-1], float))
    return out


def resample(poly, n):
    poly = np.array(poly)
    seg = np.linalg.norm(np.diff(poly, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    # cluster points a little toward both ends (keel and deck centre stay sharp enough)
    tt = np.linspace(0, 1, n)
    targets = s[-1] * tt
    out = np.empty((n, 2))
    for k, st in enumerate(targets):
        i = int(np.clip(np.searchsorted(s, st) - 1, 0, len(seg) - 1))
        f = 0 if seg[i] == 0 else (st - s[i]) / seg[i]
        out[k] = poly[i] + (poly[i + 1] - poly[i]) * f
    return out, s[-1]


def half_profile(x, H):
    """(y, z) points from the keel centre round the bilge, up the flared topside, over the deck edge to the
    deck centre, plus the arc-length fraction where the deck begins."""
    zk, zs = interp(H["keel"], x), interp(H["sheer"], x)
    wd, wb = max(interp(H["wd"], x), 0.012), max(interp(H["wb"], x), 0.008)
    wb = min(wb, wd * 0.92)
    dead = math.radians(interp(H["dead"], x))
    depth = max(zs - zk, 0.02)
    zb = zk + wb * math.tan(dead)                     # bilge corner height
    zb = min(zb, zk + depth * 0.45)
    edge = min(0.10, wd * 0.25, depth * 0.08)         # deck-edge chamfer
    crown = H["crown"] * min(1.0, wd / 1.0)
    corners = [(0.0, zk), (wb, zb), (wd, zs - edge), (wd - edge * 0.8, zs), (0.0, zs + crown)]
    rb = min(H["rb"], depth * 0.35, wb * 0.9)
    poly = fillet_polyline(corners, [0, rb, edge * 0.8, edge * 0.8, 0], seg=8)
    # arc fraction where the deck starts (after the deck-edge fillet)
    arr = np.array(poly)
    seglen = np.linalg.norm(np.diff(arr, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seglen)])
    i_deck = int(np.argmax(arr[:, 1] >= zs - 1e-6)) if np.any(arr[:, 1] >= zs - 1e-6) else len(arr) - 1
    pts, total = resample(poly, N_HALF)
    return pts, s[i_deck] / s[-1]


def hull_ring(x, H, yc):
    half, deck_frac = half_profile(x, H)
    # ring: keel -> +y side -> deck centre -> -y side -> (back to keel)
    ring = [(x, yc + y, z) for y, z in half]
    ring += [(x, yc - y, z) for y, z in half[-2:0:-1]]
    flags = [k / (N_HALF - 1) > deck_frac + 0.02 for k in range(N_HALF)]
    flags += flags[-2:0:-1]
    return ring, flags


def stations(H):
    t = np.linspace(0, 1, N_STATIONS)
    s = t - 0.10 * np.sin(2 * math.pi * t) / (2 * math.pi) * 2.2   # denser at both ends
    s = (s - s.min()) / (s.max() - s.min())
    return H["x0"] + (H["x1"] - H["x0"]) * s


def build_hull_shell(H, yc, parts):
    rings, flags = [], None
    xs = stations(H)
    for x in xs:
        r, flags = hull_ring(float(x), H, yc)
        rings.append(r)
    u_vals = [(x - H["x0"]) / (H["x1"] - H["x0"]) for x in xs]
    n = len(rings[0])
    parts.add(loft(rings, u_vals=u_vals),
              face_mat=lambda j: 0 if j < 0 else (1 if flags[j] and flags[(j + 1) % n] else 0))


def deck_z(H, x):
    return interp(H["sheer"], x) + H["crown"] * min(1.0, interp(H["wd"], x))


# ---------------------------------------------------------------- platform
def build_main_hull(mats, parent):
    p = Parts()
    build_hull_shell(MAIN, 0.0, p)
    # streamlined cockpit cuddy carried back from the hull, roughly between the arms
    rings, xs = [], np.linspace(-5.4, 2.8, 24)
    for x in xs:
        t = (x - xs[0]) / (xs[-1] - xs[0])               # 0 aft, 1 forward
        hw = 1.30 * math.sin(math.pi * min(1.0, 0.18 + 0.82 * t)) ** 0.35 * (0.92 + 0.08 * t)
        hgt = 1.55 * (1 - (2 * t - 0.85) ** 2 * 0.55) * (1 - max(0, t - 0.75) ** 2 * 6)
        hgt = max(hgt, 0.05); hw = max(hw, 0.05)
        zb = deck_z(MAIN, x) - 0.05
        sec = superellipse(2 * hw, 2 * hgt, e=2 / 4.5, n=32)
        rings.append([(x, a, zb + max(b, 0.0) if b >= 0 else zb + b * 0.02) for a, b in sec])
    v, f, uv, fv = loft(rings, cap_start=True, cap_end=True)
    # roof = yellow accent, upper side band in the forward 60% = glass, rest = deck colour
    p0 = len(p.v)
    p.add((v, f, uv, fv), mat=1)
    for k in range(len(f)):
        face = f[k]
        zs = [v[i][2] for i in face]; xs_ = [v[i][0] for i in face]
        zc, xc = sum(zs) / len(zs), sum(xs_) / len(xs_)
        tc = min(1.0, max(0.0, (xc - xs[0]) / (xs[-1] - xs[0])))
        hloc = max(0.05, 1.55 * (1 - (2 * tc - 0.85) ** 2 * 0.55) * (1 - max(0, tc - 0.75) ** 2 * 6))
        rel = (zc - (deck_z(MAIN, xc) - 0.05)) / hloc
        if rel > 0.86:
            p.mi[len(p.mi) - len(f) + k] = 2
        elif 0.50 < rel < 0.80 and -2.0 < xc < 2.3:
            p.mi[len(p.mi) - len(f) + k] = 3
    return p.obj("Hull", [mats["livery"], mats["deck"], mats["accent"], mats["glass"]], parent)


def build_floats(mats, parent):
    p = Parts()
    for side in (1, -1):
        yc = FLOAT_Y * side
        build_hull_shell(FLOAT, yc, p)
        # tall rudder housing on the float stern (the float rudders retract into it)
        xr = RUDDER_X_FLOAT
        zd = deck_z(FLOAT, xr)
        rings = []
        for k, z in enumerate(np.linspace(zd - 0.3, zd + 2.5, 8)):
            t = k / 7
            rings.append([(xr + 0.05 + a, yc + b, z) for a, b in superellipse(1.25 - 0.30 * t, 0.55 - 0.10 * t, 2 / 5.0, 24)])
        p.add(loft(rings, cap_start=False, cap_end=False), mat=0)
        cap = []
        for k, z in enumerate(np.linspace(zd + 2.5, zd + 2.75, 3)):
            sc = 1.0 - 0.15 * (k / 2) ** 2
            cap.append([(xr + 0.05 + a * sc, yc + b * sc, z) for a, b in superellipse(0.95, 0.45, 2 / 5.0, 24)])
        p.add(loft(cap, cap_start=False, cap_end=True), mat=2)
        # foil case fairing on the float deck
        zf = deck_z(FLOAT, FOIL_X)
        yf = yc - side * 0.25
        p.add(extrude((FOIL_X, yf, zf - 0.2), (FOIL_X, yf, zf + 0.22), superellipse(1.3, 0.55, 2 / 4.0)), mat=1)
    return p.obj("Floats", [mats["livery"], mats["deck"], mats["accent"]], parent)


def arm_x(arm, y):
    t = (abs(y) - 0.6) / (FLOAT_Y - 0.8)
    return arm[0] + (arm[1] - arm[0]) * t


def arm_rings(arm, side):
    """Straight wing-section arm from inside the main hull to the float centreline."""
    y0 = 0.6 * side
    y1 = (FLOAT_Y - 0.2) * side
    z0 = deck_z(MAIN, arm[0]) - 0.22
    z1 = deck_z(FLOAT, arm[1]) - 0.10
    path, chords = [], []
    for k in range(12):
        t = k / 11
        path.append((arm[0] + (arm[1] - arm[0]) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t))
        chords.append(ARM_CHORD[0] + (ARM_CHORD[1] - ARM_CHORD[0]) * t)
    return path, chords


def build_beams(mats, parent):
    p = Parts()
    for arm in (FWD_ARM, AFT_ARM):
        for side in (1, -1):
            path, chords = arm_rings(arm, side)
            # wing section lying flat: chord along +X, thickness vertical (sweep normal = X x tangent)
            p.add(sweep(path, chords, 0.24))
    return p.obj("Beams", [mats["beams"]], parent)


def build_nets(mats, parent):
    p = Parts()
    for side in (1, -1):
        nx, ny = 10, 16
        ya, yb = 1.55, FLOAT_Y - 0.95
        verts, uvs, faces = [], [], []
        for i in range(nx + 1):
            for j in range(ny + 1):
                u, v = i / nx, j / ny
                y = ya + (yb - ya) * v
                x0 = arm_x(AFT_ARM, y) + ARM_CHORD[0] * 0.35
                x1 = arm_x(FWD_ARM, y) - ARM_CHORD[0] * 0.50
                za = deck_z(MAIN, 0.0) - 0.05
                zb = deck_z(FLOAT, 0.0)
                sag = 0.15 * math.sin(math.pi * u) * math.sin(math.pi * v)
                verts.append((x0 + (x1 - x0) * u, y * side, za + (zb - za) * v - sag)); uvs.append((u, v))
        for i in range(nx):
            for j in range(ny):
                a = i * (ny + 1) + j
                f = (a, a + ny + 1, a + ny + 2, a + 1)
                faces.append(f if side > 0 else f[::-1])
        p.add((verts, faces, uvs, [0] * len(faces)))
    return p.obj("Trampoline", [mats["tramp"]], parent)


# ---------------------------------------------------------------- appendages (animated)
def build_foil(side, mats, parent):
    """L-foil: vertical shaft through the float case, rounded elbow, 3 m horizontal pointing inboard.
    Origin on the case top (slide / rake axis)."""
    yc = FLOAT_Y * side - side * 0.25
    zt = deck_z(FLOAT, FOIL_X) + 0.25
    piv = empty(f"Pivot_Foil_{'Port' if side > 0 else 'Stbd'}", parent, (FOIL_X, yc, zt))
    z_elbow = -2.4 - zt                              # local
    r = 0.55
    path, chords = [], []
    for z in np.linspace(0.0, z_elbow + r, 10):
        path.append((0, 0, z)); chords.append(0.90)
    for k in range(1, 9):                            # elbow, turning inboard (-side in y)
        a = 0.5 * math.pi * k / 8
        path.append((0, -side * r * (1 - math.cos(a)), z_elbow + r - r * math.sin(a)))
        chords.append(0.90 - 0.05 * k / 8)
    span = 3.0 - r
    dihedral = math.radians(4.0)
    for k in range(1, 11):
        t = k / 10
        path.append((0, -side * (r + span * t), z_elbow + span * t * math.sin(dihedral)))
        chords.append(0.85 - 0.33 * t ** 1.3)
    ob = new_obj(f"Foil_{'Port' if side > 0 else 'Stbd'}", *sweep(path, chords, 0.12)[:3],
                 mats=[mats["foil"]], parent=piv)
    return piv


def build_daggerboard(mats, parent):
    zt = deck_z(MAIN, BOARD_X)
    piv = empty("Pivot_Centerboard", parent, (BOARD_X, 0.0, zt))
    p = Parts()
    tip = -4.6 - zt
    path = [(0, 0, z) for z in np.linspace(-0.4, tip, 12)]
    p.add(sweep(path, [1.0 - 0.15 * k / 11 for k in range(12)], 0.12))
    # skate wing at the tip, slight anhedral
    path, chords = [], []
    for k in range(13):
        t = k / 12 * 2 - 1
        path.append((0.05, 1.30 * t, tip + 0.10 - 0.12 * abs(t)))
        chords.append(0.75 - 0.30 * abs(t) ** 1.5)
    p.add(sweep(path, chords, 0.12))
    p.obj("Daggerboard", [mats["foil"]], piv)
    return piv


def build_rudder(name, x, yc, H, mats, parent, blade=2.7, elev=1.7):
    zk = interp(H["keel"], x)
    piv = empty(name, parent, (x, yc, zk + 0.25))       # stock axis, vertical
    p = Parts()
    path = [(0, 0, z) for z in np.linspace(0.0, -0.25 - blade, 12)]
    p.add(sweep(path, [0.80 - 0.18 * k / 11 for k in range(12)], 0.12))
    path, chords = [], []
    for k in range(11):
        t = k / 10 * 2 - 1
        path.append((0.0, elev / 2 * t, -0.25 - blade + 0.06))
        chords.append(0.55 - 0.22 * abs(t) ** 1.5)
    p.add(sweep(path, chords, 0.12))
    p.obj(name.replace("Pivot_", ""), [mats["foil"]], piv)
    return piv


# ---------------------------------------------------------------- rig
def wing_mast_section(chord, width, n=28):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        if c >= 0:
            x = 0.32 * chord * c; y = width / 2 * s
        else:
            x = 0.68 * chord * c; y = width / 2 * s * (1 + c * 0.70)
        pts.append((x, y))
    return pts


def build_mast(mats, parent):
    zs = deck_z(MAIN, MAST_X) + 0.15
    piv = empty("Pivot_Mast", parent, (MAST_X, 0.0, zs))
    piv.rotation_euler = (0, -MAST_RAKE, 0)
    rings = []
    for k in range(40):
        t = k / 39
        taper = 1.0 if t < 0.72 else 1.0 - 0.55 * ((t - 0.72) / 0.28) ** 1.4
        sec = wing_mast_section(1.05 * taper, 0.40 * (1.0 if t < 0.72 else 1.0 - 0.35 * ((t - 0.72) / 0.28)))
        rings.append([(a, b, MAST_LEN * t) for a, b in sec])
    new_obj("Mast", *loft(rings)[:3], mats=[mats["hardware"]], parent=piv)
    # two pairs of swept spreaders on the wing mast (rotate with it)
    sp = Parts()
    for zf, span in ((0.42, 2.6), (0.68, 1.9)):
        for side in (1, -1):
            path = [(-0.05, side * (0.18 + span * t), MAST_LEN * zf) for t in np.linspace(0, 1, 6)]
            path = [(x - 0.35 * abs(y), y, z) for x, y, z in path]
            sp.add(sweep(path, [0.22 - 0.08 * k / 5 for k in range(6)], 0.18))
    sp.obj("Mast_Spreaders", [mats["hardware"]], piv)
    # boom low over the cuddy, swinging about the mast axis
    gz = 2.0
    boom = empty("Pivot_Boom", piv, (0, 0, gz))
    boom.rotation_euler = (0, MAST_RAKE, 0)
    L = 11.5
    rings = []
    for k in range(24):
        t = k / 23
        sc = 1.0 - 0.35 * t ** 2
        rings.append([(-0.35 - L * t, a * sc, b * sc) for a, b in superellipse(0.34, 0.62, 2 / 4.0, 20)])
    new_obj("Boom", *loft(rings)[:3], mats=[mats["hardware"]], parent=boom)
    return piv


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.035, 0.07, 0.22), 0.30),
        "deck": material("Deck_NonSkid", (0.86, 0.87, 0.88), 0.70),
        "beams": material("Livery_Beams", (0.90, 0.91, 0.92), 0.35),
        "accent": material("Accent_Yellow", (0.95, 0.72, 0.05), 0.40),
        "glass": material("Cockpit_Glass", (0.03, 0.04, 0.06), 0.08, 0.2),
        "hardware": material("Hardware_Carbon", (0.04, 0.05, 0.10), 0.40, 0.5),
        "tramp": material("Trampoline_Mesh", (0.06, 0.06, 0.08), 0.90),
        "foil": material("Foil_Carbon", (0.08, 0.08, 0.09), 0.30, 0.3),
    }
    root = bpy.data.objects.new("Gitana17", None)
    scn.collection.objects.link(root)
    build_main_hull(mats, root)
    build_floats(mats, root)
    build_beams(mats, root)
    build_nets(mats, root)
    build_mast(mats, root)
    build_daggerboard(mats, root)
    build_foil(1, mats, root)
    build_foil(-1, mats, root)
    build_rudder("Pivot_Rudder", RUDDER_X_MAIN, 0.0, MAIN, mats, root)
    build_rudder("Pivot_Rudder_Port", RUDDER_X_FLOAT, FLOAT_Y, FLOAT, mats, root, blade=2.4, elev=1.4)
    build_rudder("Pivot_Rudder_Stbd", RUDDER_X_FLOAT, -FLOAT_Y, FLOAT, mats, root, blade=2.4, elev=1.4)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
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
    # hull-only sheet: drop the rig so the diagnostic cameras frame the platform; clay colours
    for n in ("Boom", "Mast", "Mast_Spreaders"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    for name, rgb in (("Livery_Hull", (0.42, 0.47, 0.52)), ("Livery_Beams", (0.60, 0.62, 0.64)),
                      ("Deck_NonSkid", (0.66, 0.60, 0.50)), ("Foil_Carbon", (0.55, 0.40, 0.38))):
        m = bpy.data.materials[name]
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
