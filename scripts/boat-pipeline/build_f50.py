"""Procedural SailGP F50 foiling catamaran (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_f50.py
  or  blender -b --python scripts/boat-pipeline/build_f50.py
Writes build/f50.blend and assets/f50.glb (+Y up), copied to assets/models/boats/f50/ for the sim.

Sources (refs/f50/SOURCES.md): LOA 15.0 m, beam 8.8 m, wings 18 / 24 / 27.5 / 29 m (24 m all-purpose wing built here),
T-foil boards and rudders fleetwide since Jan 2025 (Wikipedia "F50 (catamaran)", SailGP media hub). Hull depth, beam and
board stations, cockpit trench, bowsprit and wing chord scaled from the Commons line drawing "F50 Catamaran.png" and
race photos (Sydney 2025, New York): wing step and boards near mid-length, rudders at the transom, jib tacked on a
centreline sprit ending ~1.6 m short of the bows, convex foredeck sloping into a rounded snout low on the stem,
open crew trench in the aft 40 % of each hull, big front-beam fairing with a centre pod under the wing.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "f50"

# ---------------------------------------------------------------- principal dimensions
LOA = 15.0
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 8.8
HALF_W = 0.46                          # hull half-width at the gunwale (0.92 m wide hulls)
HULL_Y = BEAM_OA / 2 - HALF_W          # 3.94 hull centreline
NOSE_R = 0.40                          # bow rounding length (plan and profile)
Z_TIP = 0.10                           # height of the rounded snout

# Keel z(x): gentle rocker, lowest just aft of mid-length, transom foot clear of the water, forefoot rising to the snout.
KEEL = [(-7.5, 0.07), (-6.0, -0.01), (-4.5, -0.11), (-3.0, -0.20), (-1.5, -0.26), (0.0, -0.27), (2.6, -0.27),
        (4.5, -0.23), (6.0, -0.18), (7.0, -0.12), (7.5, 0.05)]
# Gunwale z(x), traced from the class line drawing: level deck to the front beam, then a long straight
# down-slope over the foredeck that rolls into the rounded snout.
SHEER = [(-7.5, 0.98), (-6.0, 0.99), (-3.0, 1.0), (0.0, 1.0), (1.0, 0.995), (2.0, 0.93), (3.0, 0.865), (4.0, 0.81),
         (5.0, 0.745), (5.8, 0.685), (6.4, 0.60), (6.9, 0.46), (7.25, 0.32), (7.5, 0.20)]
# Half-breadth at the gunwale: full aft, fine entry.
W = [(-7.5, 0.37), (-7.0, 0.41), (-5.5, 0.45), (-3.0, 0.46), (0.0, 0.46), (2.0, 0.44), (3.5, 0.39), (5.0, 0.31),
     (6.0, 0.23), (6.8, 0.15), (7.5, 0.07)]

# Platform stations
FB_X, FB_CHORD, FB_THICK = 0.55, 1.10, 0.30     # front (main) beam: streamlined section, LE at 1.10
RB_X, RB_CHORD, RB_THICK = -6.35, 0.62, 0.20    # rear beam
POD_X0, POD_X1 = -3.3, 1.5                      # centre pod under the wing
POD_Z0, POD_TOP = 0.95, 1.42
WING_X = -0.58                                  # wing rotation axis (0.12 m aft of the wing LE at -0.70)
WING_H = 24.0                                   # 24 m all-purpose wing
WING_ROOT_CHORD = 4.6
WING_RAKE = math.radians(2.5)
BOARD_X = 0.40                                  # board case under the front beam
RUDDER_X = -7.15
SPRIT_TIP = (5.75, 0.0, 1.22)
TACK_X = 4.30                                   # jib tack on the sprit (forestay foot)
JIB_CLEW_X = 0.15                               # jib clew and sheet track, 0.85 m ahead of the wing LE
COCKPIT = (-6.75, -1.55)                        # crew trench extent in each hull
TRENCH_W, TRENCH_D, TRENCH_C = 0.48, 0.55, -0.07   # width, depth, centre offset (negative = inboard)
BOARD_DRAFT = 2.85                              # T-wing below the waterline, boards down
RUDDER_DRAFT = 2.05

N_SIDE, N_FIL = 16, 4


def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs), np.array(ys)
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


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- mesh helpers (as build_nacra-17.py)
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


def new_empty(name, loc, parent=None, rot=(0, 0, 0)):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = 'ARROWS'
    ob.empty_display_size = 0.5
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = rot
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
    for pv, pf, puv, *_ in parts:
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


def rounded_rect(w, h, n=24, e=2 / 6.0):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def oval(w, h, n=28):
    return [(w / 2 * math.cos(2 * math.pi * k / n), h / 2 * math.sin(2 * math.pi * k / n)) for k in range(n)]


def frame_of(d):
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d); side /= np.linalg.norm(side)
    return side, np.cross(d, side)


def beam_along(p0, p1, section, stations=4, taper=None):
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0; L = np.linalg.norm(d); d /= L
    side, up = frame_of(d)
    rings = []
    for t in np.linspace(0, 1, stations):
        c = p0 + d * L * t
        s = taper(t) if taper else 1.0
        rings.append([tuple(c + side * a * s + up * b * s) for a, b in section])
    return loft(rings)


def foil_section(chord, thick, n=32):
    """NACA 00tt, leading edge at x = chord (+X), trailing edge at 0."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1015 * xc**4)
        pts.append((xc * chord, math.copysign(max(yt, 0.0012 / max(chord, 0.05)) * chord, math.sin(a) if k else 1)))
    return pts


def end_round(t, e=0.03):
    d = min(t, 1 - t) / e
    return 1.0 if d >= 1 else 0.35 + 0.65 * math.sqrt(max(0.0, 1 - (1 - d) ** 2))


# ---------------------------------------------------------------- hull geometry
def nose_f(x):
    d = X_BOW - x
    if d >= NOSE_R:
        return 1.0
    t = max(d, 0.0) / NOSE_R
    return math.sqrt(max(0.0, 1 - (1 - t) ** 2))


def hull_lines(x):
    f = nose_f(x)
    zk = Z_TIP + (interp(KEEL, x) - Z_TIP) * f
    zs = Z_TIP + (interp(SHEER, x) - Z_TIP) * f
    w = max(interp(W, x) * f, 0.0015)
    return zk, zs, w


def gunwale_r(w, depth):
    return max(min(0.06, 0.3 * w, 0.25 * depth), 0.0006)


def crown_h(w, depth):
    return 0.04 * min(1.0, w / 0.4) * min(1.0, depth / 0.5)


def deck_z(x, v=0.0):
    """Deck height at station x, v from the hull centreline (ignores the trench)."""
    zk, zs, w = hull_lines(x)
    r = gunwale_r(w, zs - zk)
    tt = max(-1.0, min(1.0, v / max(w - r, 1e-3)))
    return zs + crown_h(w, zs - zk) * (1 - tt * tt)


def trench_at(x):
    """(width, depth) of the crew trench at station x: semicircular ends in plan, steep end walls."""
    x0, x1 = COCKPIT
    if x <= x0 or x >= x1:
        return 0.0, 0.0
    d = min(x - x0, x1 - x)
    R = TRENCH_W / 2
    wf = 1.0 if d >= R else math.sqrt(max(0.0, 1 - (1 - d / R) ** 2))
    return TRENCH_W * wf, TRENCH_D * smoothstep(d / 0.05)


def deck_profile(x, zs, w, r, crown, tw, td):
    """Deck polyline (v, z, is_pit) from the inboard deck edge to the outboard one, with the crew trench.
    Fixed point count whatever the trench size (a zero trench collapses to one point on the deck)."""
    v0, v1 = -(w - r), (w - r)
    dz = lambda v: zs + crown * (1 - (v / max(v1, 1e-4)) ** 2)
    hw = tw / 2
    tc = TRENCH_C
    if hw > 0:
        tc = max(v0 + hw + 0.05, min(v1 - hw - 0.05, tc))
    s = min(1.0, tw / 0.30)
    rl, rf = 0.035 * s, 0.07 * s
    a0, a1 = tc - hw - rl, tc + hw + rl
    ztop = dz(tc)
    fz = ztop - td
    pts = []
    nA = 7
    for i in range(nA):
        v = v0 + (a0 - v0) * i / (nA - 1)
        pts.append((v, dz(v), False))
    # inboard lip, wall, floor fillet
    for ph in (30, 60, 90):
        p = math.radians(ph)
        pts.append((a0 + rl * math.sin(p), dz(a0) - rl + rl * math.cos(p), True))
    pts.append((tc - hw, fz + rf + (ztop - rl - fz - rf) * 0.5, True))
    for ph in (0, 30, 60, 90):
        p = math.radians(ph)
        pts.append((tc - hw + rf * (1 - math.cos(p)), fz + rf * (1 - math.sin(p)), True))
    nF = 4
    for i in range(1, nF + 1):
        pts.append((tc - hw + rf + (2 * hw - 2 * rf) * i / (nF + 1), fz, True))
    for ph in (90, 60, 30, 0):
        p = math.radians(ph)
        pts.append((tc + hw - rf * (1 - math.cos(p)), fz + rf * (1 - math.sin(p)), True))
    pts.append((tc + hw, fz + rf + (ztop - rl - fz - rf) * 0.5, True))
    for ph in (90, 60, 30):
        p = math.radians(ph)
        pts.append((a1 - rl * math.sin(p), dz(a1) - rl + rl * math.cos(p), True))
    nE = 7
    for i in range(nE):
        v = a1 + (v1 - a1) * i / (nE - 1)
        pts.append((v, dz(v), False))
    return pts


def hull_section(x, side):
    zk, zs, w = hull_lines(x)
    depth = max(zs - zk, 0.002)
    r = gunwale_r(w, depth)
    crown = crown_h(w, depth)
    tw, td = trench_at(x)
    tf = (x - X_STERN) / LOA
    a = 2.6 + (1.7 - 2.6) * tf ** 1.5          # full U aft, finer V forward
    b = 0.50 + 0.22 * tf ** 2
    zt = zs - r
    hd = max(zt - zk, 0.001)

    def half(u):
        return w * max(0.0, 1.0 - u ** a) ** b

    pts = list(deck_profile(x, zs, w, r, crown, tw, td))
    for k in range(1, N_FIL + 1):                          # outboard gunwale
        th = math.radians(90.0 * k / N_FIL)
        pts.append((w - r + r * math.sin(th), zt + r * math.cos(th), False))
    for k in range(1, N_SIDE):                             # outboard topside and bilge
        u = 0.5 - 0.5 * math.cos(math.pi * k / N_SIDE)
        pts.append((half(u), zt - hd * u, False))
    pts.append((0.0, zk, False))                           # keel
    for k in range(N_SIDE - 1, -1, -1):                    # inboard bilge and topside
        u = 0.5 - 0.5 * math.cos(math.pi * k / N_SIDE)
        pts.append((-half(u), zt - hd * u, False))
    for k in range(1, N_FIL):                              # inboard gunwale
        th = math.radians(90.0 * (N_FIL - k) / N_FIL)
        pts.append((-(w - r + r * math.sin(th)), zt + r * math.cos(th), False))
    ring = [(x, HULL_Y * side + side * v, z) for v, z, _ in pts]
    pit = [p for _, _, p in pts]
    return ring, pit


def station_xs():
    t = np.linspace(0, 1, 64)
    base = X_STERN + (X_BOW - NOSE_R - X_STERN) * (0.55 * (0.5 - 0.5 * np.cos(np.pi * t)) + 0.45 * t)
    extra = []
    for xe in COCKPIT:                                     # dense through the trench ends
        extra += list(xe + np.linspace(-0.04, TRENCH_W / 2 + 0.06, 14))
        extra += [xe - 0.12, xe - 0.25]
    nose = X_BOW - NOSE_R * (1 - np.sin(np.linspace(0, np.pi / 2, 18)))
    xs = np.unique(np.round(np.concatenate([base, extra, nose[:-1], [X_BOW - 0.004]]), 5))
    return xs


def mound(cx, cy, z0, z1, rx, ry, n=28, flare=0.05):
    """Molded landing pad: elliptic collar from below the deck up to z1, flared into the deck at its foot."""
    rings = []
    for t in np.linspace(0, 1, 8):
        f = flare * (1 - t) ** 3
        rings.append([(cx + (rx + f) * math.cos(a), cy + (ry + f) * math.sin(a), z0 + (z1 - z0) * t)
                      for a in np.linspace(0, 2 * math.pi, n, endpoint=False)])
    v, f, uv, _ = loft(rings, cap_start=False, cap_end=True)
    return v, f, uv


def build_hull(mats, parent):
    all_v, all_f, all_uv, all_mi = [], [], [], []
    xs = station_xs()
    for side in (1, -1):
        rings, pits = [], []
        for x in xs:
            p, k = hull_section(float(x), side)
            rings.append(p); pits.append(k)
        v, f, uv, fv = loft(rings, u_vals=[(x - X_STERN) / LOA for x in xs])
        off = len(all_v)
        all_v += v; all_uv += uv
        all_f += [tuple(i + off for i in face) for face in f]
        n = len(rings[0])
        ndeck = 7 + 3 + 1 + 4 + 4 + 4 + 1 + 3 + 7
        for fi, j in enumerate(fv):
            if j < 0:
                all_mi.append(0); continue
            st = fi // n
            jn = (j + 1) % n
            if pits[st][j] and pits[st][jn] and pits[min(st + 1, len(xs) - 1)][j]:
                all_mi.append(2)
            elif j < ndeck - 1:
                all_mi.append(1)
            else:
                all_mi.append(0)
        # molded landing for the board case head (beams run into the inboard topsides, see wing_beam)
        extra = []
        _, _, wb = hull_lines(BOARD_X)
        extra.append(mound(BOARD_X - 0.04, HULL_Y * side, deck_z(BOARD_X) - 0.02, deck_z(BOARD_X) + 0.03,
                           0.30, 0.12, flare=0.03))
        for pv, pf, puv in extra:
            off = len(all_v)
            all_v += pv; all_uv += puv
            all_f += [tuple(i + off for i in face) for face in pf]; all_mi += [1] * len(pf)
    return new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["deck"], mats["cockpit"]], all_mi, parent=parent)


# ---------------------------------------------------------------- platform
def beam_z(bx, thick):
    """Beam centre height: the beam top sits just under the deck edge, so it reads as let into the hull."""
    _, zs, _ = hull_lines(bx)
    return zs - 0.02 - thick / 2


def beam_end(bx):
    """Beam ends 0.10 m inside the inboard topside: through the hull skin, short of the crew trench."""
    _, _, w = hull_lines(bx)
    return HULL_Y - w + 0.10


def wing_beam(x_c, chord, thick, z, ye, stations=64, flare=0.40):
    """Streamlined beam along Y from -ye to ye, LE forward. The last 0.5 m before each hull grows into a
    molded root fillet (chord and thickness swell, top held flush), then runs through the topside."""
    sec = foil_section(chord, thick / chord, 36)
    yh = ye - 0.10                                   # inboard topside
    rings = []
    ys = np.concatenate([np.linspace(-ye, -yh + 0.5, 14)[:-1], np.linspace(-yh + 0.5, yh - 0.5, stations // 2),
                         np.linspace(yh - 0.5, ye, 14)[1:]])
    for y in ys:
        d = max(0.0, abs(y) - (yh - 0.5)) / 0.5
        g = 1.0 + flare * smoothstep(min(d, 1.0)) ** 2
        top = z + thick / 2
        rings.append([(x_c + (a - chord / 2) * g, y, top - (thick / 2 - b) * g) for a, b in sec])
    return loft(rings)


def pod_body():
    """Centre pod: streamlined body on the front beam that carries the wing step and the sprit root."""
    rings, L = [], POD_X1 - POD_X0
    for t in np.linspace(0, 1, 40):
        x = POD_X0 + L * t
        # fuller ogive nose forward, long tail aft
        s = math.sin(math.pi * min(1.0, t / 0.62) * 0.5) if t < 0.62 else math.cos(math.pi * (t - 0.62) / 0.38 * 0.5) ** 0.55
        s = max(s, 0.04)
        hw = 0.50 * s
        z_top = POD_Z0 + (POD_TOP - POD_Z0) * (0.35 + 0.65 * s)
        z_bot = POD_Z0 + 0.05 * (1 - s)
        zc, hz = (z_top + z_bot) / 2, (z_top - z_bot) / 2
        rings.append([(x, hw * math.copysign(abs(math.cos(a)) ** 0.7, math.cos(a)),
                       zc + hz * math.copysign(abs(math.sin(a)) ** 0.7, math.sin(a)))
                      for a in np.linspace(0, 2 * math.pi, 32, endpoint=False)])
    return loft(rings)


SPRIT_ROOT = (POD_X1 - 0.25, 0.0, POD_Z0 + 0.26)


def sprit_z(x):
    t = (x - SPRIT_ROOT[0]) / (SPRIT_TIP[0] - SPRIT_ROOT[0])
    return SPRIT_ROOT[2] + (SPRIT_TIP[2] - SPRIT_ROOT[2]) * t


def build_frame(mats, parent):
    parts = []
    parts.append(wing_beam(FB_X, FB_CHORD, FB_THICK, beam_z(FB_X, FB_THICK), beam_end(FB_X)))
    parts.append(wing_beam(RB_X, RB_CHORD, RB_THICK, beam_z(RB_X, RB_THICK), beam_end(RB_X)))
    parts.append(pod_body())
    # wing step bearing on the pod top
    parts.append(beam_along((WING_X, 0, POD_TOP - 0.06), (WING_X, 0, POD_TOP + 0.10), oval(0.34, 0.34), 3))
    # bowsprit from the pod nose to the tack, rising slightly, with the tack post at its tip
    parts.append(beam_along(SPRIT_ROOT, SPRIT_TIP, oval(0.17, 0.15), 10, taper=lambda t: 1.0 - 0.45 * t))
    # upturned tip post, and the jib tack fitting where the forestay lands
    parts.append(beam_along((SPRIT_TIP[0] - 0.03, 0, SPRIT_TIP[2] - 0.02), (SPRIT_TIP[0] + 0.22, 0, SPRIT_TIP[2] + 0.34),
                            oval(0.06, 0.06), 3, taper=lambda t: 1.0 - 0.4 * t))
    zt = sprit_z(TACK_X)
    parts.append(beam_along((TACK_X, 0, zt - 0.02), (TACK_X, 0, zt + 0.17), rounded_rect(0.06, 0.04), 2))
    # jib track on the pod nose and shroud chainplates on each hull
    parts.append(beam_along((JIB_CLEW_X, -0.30, POD_TOP - 0.02), (JIB_CLEW_X, 0.30, POD_TOP - 0.02),
                            rounded_rect(0.06, 0.04), 2))
    for s in (1, -1):
        cx = WING_X - 0.35
        z = deck_z(cx)
        parts.append(beam_along((cx, s * HULL_Y, z - 0.02), (cx, s * HULL_Y, z + 0.06), rounded_rect(0.10, 0.05), 2))
    v, f, uv = merge(parts)
    return new_obj("Frame", v, f, uv, [mats["hardware"]], parent=parent)


def build_trampoline(mats, parent):
    nx, ny = 24, 24
    x0, x1 = RB_X + RB_CHORD * 0.5 - 0.03, FB_X - FB_CHORD * 0.5 + 0.03     # laced to the beam trailing edges
    verts, uvs, faces = [], [], []
    for i in range(nx + 1):
        u = i / nx
        x = x0 + (x1 - x0) * u
        _, zs, w = hull_lines(x)
        yi = HULL_Y - w + 0.004                              # laced to the inboard topside
        ze = zs - 0.10
        for j in range(ny + 1):
            v = j / ny
            y = -yi + 2 * yi * v
            sag = 0.05 * math.sin(math.pi * u) * math.sin(math.pi * v)
            verts.append((x, y, ze - sag)); uvs.append((u, v))
    for i in range(nx):
        for j in range(ny):
            a = i * (ny + 1) + j
            faces.append((a, a + ny + 1, a + ny + 2, a + 1))
    return new_obj("Trampoline", verts, faces, uvs, [mats["tramp"]], parent=parent)


def build_cockpit_hardware(mats, parent):
    """Helm wheel and two grinder pedestals standing on each trench floor."""
    parts = []
    for s in (1, -1):
        yc = s * (HULL_Y + TRENCH_C)
        # helm wheel: rim in the X-Z plane, hub axle to the inboard trench wall
        xw = -5.95
        floor = deck_z(xw, TRENCH_C) - TRENCH_D
        zc = floor + 0.80
        rim = []
        for a in np.linspace(0, 2 * math.pi, 40):
            rim.append([(xw + 0.30 * math.cos(a) + 0.022 * math.cos(b) * math.cos(a), yc + 0.022 * math.sin(b),
                         zc + 0.30 * math.sin(a) + 0.022 * math.cos(b) * math.sin(a))
                        for b in np.linspace(0, 2 * math.pi, 10, endpoint=False)])
        parts.append(loft(rim, cap_start=False, cap_end=False))
        for a in np.linspace(0, 2 * math.pi, 5, endpoint=False):
            parts.append(beam_along((xw, yc, zc), (xw + 0.29 * math.cos(a), yc, zc + 0.29 * math.sin(a)),
                                    rounded_rect(0.025, 0.025), 2))
        parts.append(beam_along((xw, yc, zc), (xw, yc - s * (TRENCH_W / 2 - 0.01), zc), oval(0.07, 0.07), 2))
        parts.append(beam_along((xw, yc, floor), (xw, yc, zc - 0.05), rounded_rect(0.09, 0.09), 2))
        # grinder pedestals with crank handles
        for xg in (-4.30, -3.20):
            fl = deck_z(xg, TRENCH_C) - TRENCH_D
            top = fl + 0.92
            parts.append(beam_along((xg, yc, fl), (xg, yc, top), oval(0.20, 0.20), 3, taper=lambda t: 1.0 - 0.35 * t))
            for d in (1, -1):
                parts.append(beam_along((xg, yc, top - 0.04), (xg + d * 0.26, yc, top - 0.04), rounded_rect(0.04, 0.04), 2))
                parts.append(beam_along((xg + d * 0.26, yc, top - 0.04), (xg + d * 0.26, yc + s * d * 0.12, top - 0.04),
                                        oval(0.04, 0.04), 2))
    # flush deck hatches (foredeck and aft of the board case), proud by 1 cm with a rim
    for s in (1, -1):
        for xh, rx, ry in ((3.4, 0.24, 0.16), (-2.30, 0.22, 0.15)):
            z = deck_z(xh)
            for r0, z0, z1 in ((1.0, z - 0.02, z + 0.012), (0.82, z + 0.012, z + 0.018)):
                ring_lo = [(xh + rx * r0 * math.cos(a), s * HULL_Y + ry * r0 * math.sin(a), z0) for a in np.linspace(0, 2 * math.pi, 28, endpoint=False)]
                ring_hi = [(xh + rx * r0 * math.cos(a), s * HULL_Y + ry * r0 * math.sin(a), z1) for a in np.linspace(0, 2 * math.pi, 28, endpoint=False)]
                parts.append(loft([ring_lo, ring_hi], cap_start=False, cap_end=True))
    v, f, uv = merge(parts)
    return new_obj("Cockpit_Hardware", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- wing and jib
def wing_chord(t):
    c = WING_ROOT_CHORD * (1 - 0.10 * t)
    if t > 0.55:
        q = (t - 0.55) / 0.45
        c *= math.sqrt(max(0.0, 1 - 0.80 * q * q))
    return c


def wing_section(chord, thick, n=40):
    return foil_section(chord, thick, n)


MAIN_FRAC, FLAP_FRAC, FLAP_LAP = 0.44, 0.60, 0.06
FLAP_SPLITS = (0.0, 0.34, 0.68, 1.0)
WING_Z0 = 0.06                                         # wing foot above the step (pivot-local)


def build_wing(mats, piv):
    """Two-element rigid wing: front element on the rotation axis, three flap segments hinged behind it."""
    rings, n_st = [], 48
    for k in range(n_st):
        t = k / (n_st - 1)
        c = wing_chord(t)
        cm = MAIN_FRAC * c
        z = WING_Z0 + WING_H * t
        rings.append([(0.12 - cm + a, b, z) for a, b in wing_section(cm, 0.22)])
    v, f, uv, _ = loft(rings)
    new_obj("Wingsail_Main", v, f, uv, [mats["wing"]], parent=piv)
    for i in range(3):
        t0, t1 = FLAP_SPLITS[i] + (0.004 if i else 0.0), FLAP_SPLITS[i + 1] - (0.004 if i < 2 else 0.0)
        c0 = wing_chord(t0)
        hx = 0.12 - MAIN_FRAC * c0 + FLAP_LAP * MAIN_FRAC * c0      # hinge = flap LE at the segment foot
        hz = WING_Z0 + WING_H * t0
        rings = []
        for k in range(18):
            t = t0 + (t1 - t0) * k / 17
            c = wing_chord(t)
            cf = FLAP_FRAC * c
            le = 0.12 - MAIN_FRAC * c + FLAP_LAP * MAIN_FRAC * c
            z = WING_Z0 + WING_H * t
            rings.append([(le - cf + a - hx, b, z - hz) for a, b in wing_section(cf, 0.12)])
        v, f, uv, _ = loft(rings)
        ob = new_obj(f"Wingsail_Flap_{i + 1}", v, f, uv, [mats["film"]], parent=piv)
        ob.location = (hx, 0, hz)


def hound_world():
    z = WING_Z0 + 0.80 * WING_H
    return np.array([WING_X - z * math.sin(WING_RAKE), 0.0, POD_TOP + z * math.cos(WING_RAKE)])


def build_jib(mats, parent):
    tack = np.array([TACK_X, 0.0, sprit_z(TACK_X) + 0.16])
    hound = hound_world()
    head = tack + 0.56 * (hound - tack)
    clew = np.array([JIB_CLEW_X, 0.0, POD_TOP + 0.40])
    nu, nv = 24, 10
    verts, faces, uvs = [], [], []
    for i in range(nu + 1):
        s = i / nu                                       # tack/clew (0) -> head (1)
        lu = tack + (head - tack) * s
        le = clew + (head - clew) * s
        for j in range(nv + 1):
            t = j / nv
            p = lu + (le - lu) * t
            depth = 0.07 * np.linalg.norm(le - lu) * math.sin(math.pi * t) * (1 - 0.35 * s)
            verts.append((p[0], p[1] + depth, p[2])); uvs.append((t, s))
    for i in range(nu):
        for j in range(nv):
            a = i * (nv + 1) + j
            faces.append((a, a + 1, a + nv + 2, a + nv + 1))
    ob = new_obj("Jib", verts, faces, uvs, [mats["sail"]], parent=parent)
    return ob, tack, head, clew


def build_rig_wires(mats, parent, tack, clew):
    hound = hound_world()
    wire = rounded_rect(0.014, 0.014, e=1.0)
    parts = [beam_along(tuple(hound), tuple(tack), wire, 2)]                   # forestay to the tack post
    for s in (1, -1):                                                          # shrouds to the chainplates
        cx = WING_X - 0.35
        parts.append(beam_along(tuple(hound), (cx, s * HULL_Y, deck_z(cx) + 0.05), wire, 2))
    parts.append(beam_along(tuple(clew), (JIB_CLEW_X, 0.0, POD_TOP - 0.01), wire, 2))  # jib sheet to the pod track
    v, f, uv = merge(parts)
    return new_obj("Rig_Wires", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- appendages
def strut(chord_fn, z0, z1, n, thick, x_qc=0.0):
    """Vertical NACA strut from z0 (top) to z1, quarter chord on x = x_qc."""
    rings = []
    for k in range(n):
        t = k / (n - 1)
        z = z0 + (z1 - z0) * t
        c = chord_fn(t)
        rings.append([(x_qc + 0.25 * c - c + a, b, z) for a, b in foil_section(c, thick)])
    return loft(rings)


def t_wing(z, span, c_root, c_tip, thick, anhedral, x_qc=0.0, n=41):
    """Horizontal T wing centred on y = 0, elliptic tips, slight anhedral."""
    rings = []
    for k in range(n):
        s = -1 + 2 * k / (n - 1)
        c = (c_root + (c_tip - c_root) * abs(s)) * math.sqrt(max(1 - abs(s) ** 6, 0.04))
        y = 0.5 * span * s
        zz = z - abs(y) * math.tan(anhedral)
        rings.append([(x_qc + 0.25 * c - c + a, y, zz + b) for a, b in foil_section(c, thick)])
    return loft(rings)


def nacelle(z, length, rad, x_mid=0.0, n=20):
    rings = []
    for k in range(n):
        t = k / (n - 1)
        x = x_mid + length * (0.5 - t)
        r = rad * (math.sin(math.pi * min(1, t / 0.35) * 0.5) if t < 0.35 else (1 - ((t - 0.35) / 0.65) ** 2) ** 0.6)
        r = max(r, 0.003)
        rings.append([(x, r * math.cos(a), z + r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 18, endpoint=False)])
    return loft(rings)


def build_board(name, side, mats, parent):
    """T-foil daggerboard: NACA 0015 shaft on the hull centreline, filleted into a NACA 0013 wing with a small
    nacelle at the junction. Origin on the deck case head (board lift / cant about the pivot)."""
    z_deck = deck_z(BOARD_X)
    piv = new_empty(f"Pivot_Foil_{'Port' if side > 0 else 'Stbd'}", (BOARD_X, HULL_Y * side, z_deck), parent)
    zt = -BOARD_DRAFT - z_deck
    L = 0.06 - zt

    zz_h = 0.06 + z_deck - hull_lines(BOARD_X)[0]        # where the shaft leaves the hull bottom

    def chord(t):                                      # 0.46 chord, root fillet at the hull, flaring into the wing
        zz = t * L
        f = smoothstep((zz - (L - 0.40)) / 0.40)
        g = math.exp(-max(0.0, zz - zz_h) / 0.10) if zz > zz_h - 0.15 else 1.0
        return 0.46 + 0.16 * f ** 2 + 0.14 * g

    sv, sf, suv, _ = strut(chord, 0.06, zt, 40, 0.15)
    wv, wf, wuv, _ = t_wing(zt, 2.30, 0.46, 0.20, 0.13, math.radians(4.0), x_qc=0.0)
    nv, nf, nuv, _ = nacelle(zt, 0.95, 0.075, x_mid=-0.02)
    hv, hf, huv, _ = beam_along((0, 0, 0.0), (0, 0, 0.07), rounded_rect(0.52, 0.16), 2)
    v, f, uv = merge([(sv, sf, suv), (wv, wf, wuv), (nv, nf, nuv), (hv, hf, huv)])
    mi = [0] * (len(sf) + len(wf) + len(nf)) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=piv)
    ob["appendage"] = True
    return piv, ob


def build_rudder(name, side, mats, parent):
    """T-foil rudder under the hull just forward of the transom. Origin on the stock axis at the hull bottom."""
    zk = hull_lines(RUDDER_X)[0]
    piv = new_empty(f"Pivot_Rudder_{'Port' if side > 0 else 'Stbd'}", (RUDDER_X, HULL_Y * side, zk), parent)
    zt = -RUDDER_DRAFT - zk
    L = 0.20 - zt

    def chord(t):
        zz = t * L
        f = smoothstep((zz - (L - 0.30)) / 0.30)
        g = math.exp(-max(0.0, zz - 0.20) / 0.08)
        return 0.36 - 0.06 * t + 0.10 * f ** 2 + 0.10 * g

    sv, sf, suv, _ = strut(chord, 0.20, zt, 32, 0.15)
    wv, wf, wuv, _ = t_wing(zt, 1.40, 0.32, 0.15, 0.12, math.radians(2.0))
    nv, nf, nuv, _ = nacelle(zt, 0.62, 0.055, x_mid=-0.03)
    v, f, uv = merge([(sv, sf, suv), (wv, wf, wuv), (nv, nf, nuv)])
    ob = new_obj(name, v, f, uv, [mats["foil"]], parent=piv)
    ob["appendage"] = True
    return piv, ob


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Hull_Livery", (0.90, 0.90, 0.89), 0.3),
        "deck": material("Deck_NonSkid", (0.46, 0.47, 0.50), 0.8),
        "cockpit": material("Cockpit_Carbon", (0.10, 0.10, 0.11), 0.6, 0.2),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "tramp": material("Trampoline_Mesh", (0.08, 0.08, 0.09), 0.9),
        "foil": material("Foil_Carbon", (0.07, 0.07, 0.08), 0.3, 0.3),
        "wing": material("Wing_Skin", (0.86, 0.87, 0.88), 0.45),
        "film": material("Wing_Flap_Film", (0.72, 0.74, 0.77), 0.35),
        "sail": material("Jib_Sail", (0.80, 0.81, 0.83), 0.7),
    }
    root = bpy.data.objects.new("F50", None)
    scn.collection.objects.link(root)
    hull = build_hull(mats, root)
    hull["boatSpec"] = '{"name": "F50", "slug": "f50", "type": "foiling_catamaran", "loa": 15.0, "beam": 8.8}'
    build_frame(mats, root)
    build_trampoline(mats, root)
    build_cockpit_hardware(mats, root)
    piv = new_empty("Pivot_Mast", (WING_X, 0, POD_TOP), root, rot=(0, -WING_RAKE, 0))
    build_wing(mats, piv)
    _, tack, head, clew = build_jib(mats, root)
    build_rig_wires(mats, root, tack, clew)
    for s, n in ((1, "Port"), (-1, "Stbd")):
        build_board(f"Daggerboard_{n}", s, mats, root)
        build_rudder(f"Rudder_{n}", s, mats, root)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    bpy.context.view_layer.update()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True, export_extras=True)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    from mathutils import Vector
    rig = ("Wingsail", "Jib", "Rig_")
    co = [o.matrix_world @ Vector(b) for o in scn.objects if o.type == 'MESH' and not o.name.startswith(rig)
          for b in o.bound_box]
    lo = [min(c[i] for c in co) for i in range(3)]; hi = [max(c[i] for c in co) for i in range(3)]
    print("bbox (no rig) min", [round(a, 3) for a in lo], "max", [round(a, 3) for a in hi])
    co = [o.matrix_world @ Vector(b) for o in scn.objects if o.type == 'MESH' for b in o.bound_box]
    print("top of rig z", round(max(c[2] for c in co), 3))
    for o in scn.objects:
        if o.name.startswith("Pivot_"):
            print("pivot", o.name, [round(a, 4) for a in o.matrix_world.translation])
    print("tris", sum(len(p.vertices) - 2 for o in scn.objects if o.type == 'MESH' for p in o.data.polygons))
    print("built", SLUG)


main()
