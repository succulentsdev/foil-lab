"""Procedural Hobie 16 (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_hobie-16.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_hobie-16.py
Writes build/hobie-16.blend, build/hobie-16_hull.blend (rig hidden, for hull render sheets)
and assets/hobie-16.glb (+Y up), copied to assets/models/boats/hobie-16/ for the sim.

Sources: LOA 5.04, beam 2.41, mast 8.08, LWL 4.64, draft 0.25 rudders up, floor-to-bow 0.597,
floor-to-stern 0.610 (hobie.com, Wikipedia, boat-specs.com). Profile from the hobie.com line drawing.
"""
import math, os, sys
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "hobie-16"

# ---------------------------------------------------------------- principal dimensions
LOA = 5.04
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 2.41
HALF_W_OUT = 0.200                      # outboard half-breadth at the sheer, max
HULL_Y = BEAM_OA / 2 - HALF_W_OUT       # hull reference line (port +, stbd -)
N_STATIONS = 48
N_RING = 48                             # points round each hull section

# Keel (rocker) line z(x): banana hull, LWL 4.64 -> keel crosses z=0 at x = 2.12, transom just immersed.
KEEL = [(-2.52, -0.060), (-2.15, -0.115), (-1.60, -0.180), (-0.90, -0.228), (-0.25, -0.245),
        (0.40, -0.235), (1.00, -0.215), (1.40, -0.190),
        # spoon bow: z = -0.19 + 0.568 s^2 over the last 1.12 m, keel meets the sheer at the tip
        (1.60, -0.172), (1.80, -0.118), (2.00, -0.027), (2.20, 0.105), (2.30, 0.185),
        (2.40, 0.280), (2.46, 0.345), (2.52, 0.410)]
# Sheer (deck edge) z(x): Hobie banana rocker, bow deck ~0.20 above midships, slight rise aft.
SHEER = [(-2.52, 0.410), (-2.0, 0.372), (-1.0, 0.338), (0.0, 0.325), (0.8, 0.334),
         (1.4, 0.362), (1.9, 0.410), (2.2, 0.460), (2.4, 0.505), (2.52, 0.535)]
# Half-breadth at sheer (outboard, inboard) and section centre shift (planform asymmetry:
# straight inboard side, curved outboard side).
W_OUT = [(-2.52, 0.153), (-2.1, 0.172), (-1.3, 0.191), (-0.4, 0.200), (0.4, 0.197),
         (1.1, 0.183), (1.6, 0.160), (2.0, 0.123), (2.3, 0.084), (2.46, 0.058)]
W_IN = [(-2.52, 0.144), (-2.1, 0.160), (-1.3, 0.177), (-0.4, 0.184), (0.4, 0.182),
        (1.1, 0.175), (1.6, 0.160), (2.0, 0.135), (2.3, 0.103), (2.46, 0.075)]
NOSE_R = 0.06                           # blunt rounded bow nose, lofted past the last station
CROWN = 0.035                           # deck crown at the centreline

FRONT_BEAM_X = 0.49                     # mast step / front crossbeam (2.03 m aft of the bow tip)
REAR_BEAM_X = -1.52                     # rear crossbeam (1.0 m forward of the transom)
FRAME_CLEAR = 0.16                      # exposed pylon: deck to underside of the corner castings
FRAME_Z = None                          # crossbeam centre height, set from the deck in main()
MAST_LEN = 8.08
MAST_RAKE = math.radians(4.0)


def interp(table, x):
    xs, ys = zip(*table)
    # monotone cubic (PCHIP) so the lines stay fair without overshoot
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
    """rings: list of lists of (x,y,z), same count each. Returns verts, faces, uvs, face_ring_index."""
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


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


# ---------------------------------------------------------------- hull
def hull_section(x, side):
    """Closed ring for one station. side=+1 port hull, -1 stbd hull. Ring runs from deck centre,
    over the outboard gunwale, down the outboard topside, round the keel, up the inboard side
    and back over the deck. Returns (points, is_deck flags)."""
    zk, zs = interp(KEEL, x), interp(SHEER, x)
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    depth = max(zs - zk, 0.004)
    crown = CROWN * min(1.0, (wo + wi) / 0.30)
    yc = HULL_Y * side
    pts, deck = [], []
    n_side = 15                         # points down each side
    n_fil = 4                           # points round each gunwale fillet
    r = min(0.035, depth * 0.2, min(wo, wi) * 0.35)   # rounded gunwale radius
    # topside shape: u = 0 at the fillet, 1 at the keel. Flared topside into a U (aft) / V (fwd) bottom
    def half(u, w, a, flare):
        f = (1.0 - u ** a) ** 0.55
        return w * f * (1.0 - flare * u)
    # fullness exponents: U-shaped sections aft, finer V entry forward
    tf = (x - X_STERN) / LOA
    a_out = 5.0 + (2.8 - 5.0) * tf ** 1.3
    a_in = 2.2 + (1.4 - 2.2) * tf ** 1.3
    zt = zs - r
    hd = max(zt - zk, 0.002)
    # outboard side, fillet -> keel
    for k in range(n_side):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)      # cluster at gunwale and keel
        pts.append((x, yc + side * half(u, wo, a_out, 0.02), zt - hd * u)); deck.append(False)
    pts.append((x, yc + side * (wo - wi) * 0.04, zk)); deck.append(False)   # keel
    # inboard side, keel -> fillet
    for k in range(n_side - 1, -1, -1):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc - side * half(u, wi, a_in, 0.12), zt - hd * u)); deck.append(False)
    # inboard gunwale fillet (topside -> deck)
    for k in range(1, n_fil + 1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc - side * (wi - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    # crowned deck, inboard -> outboard
    nd = N_RING - len(pts) - n_fil
    for k in range(1, nd + 1):
        t = k / (nd + 1)
        y = -(wi - r) + (wi + wo - 2 * r) * t
        tt = 2 * t - 1
        pts.append((x, yc + side * y, zs + crown * (1 - tt * tt) ** 0.8)); deck.append(True)
    # outboard gunwale fillet (deck -> topside)
    for k in range(n_fil, 0, -1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc + side * (wo - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    assert len(pts) == N_RING
    if side < 0:                                         # keep winding outward on both hulls
        pts = pts[::-1]; deck = deck[::-1]
    return pts, deck


def station_xs():
    # cluster stations toward the spoon bow and the transom
    t = np.linspace(0, 1, N_STATIONS)
    s = 1 - (1 - t) ** 1.35                              # extra density at the bow
    return X_STERN + (LOA - NOSE_R) * s


def build_hull(mats, parent):
    all_v, all_f, all_uv, all_mi = [], [], [], []
    for side in (1, -1):
        rings, deckflags = [], None
        xs = station_xs()
        for x in xs:
            p, d = hull_section(float(x), side)
            rings.append(p); deckflags = d
        u_vals = [(x - X_STERN) / LOA for x in xs]
        # blunt, slightly upturned nose: shrink the last section about its centre
        last = np.array(rings[-1]); c = last.mean(axis=0)
        for th in np.linspace(0.3, 1.45, 5):
            dx = NOSE_R * math.sin(th)
            rings.append([tuple(c + (q - c) * math.cos(th) + np.array([dx, 0, 0.35 * dx])) for q in last])
            u_vals.append((c[0] + dx - X_STERN) / LOA)
        v, f, uv, fv = loft(rings, cap_start=True, cap_end=True, u_vals=u_vals)
        off = len(all_v)
        all_v += v; all_uv += uv
        all_f += [tuple(i + off for i in face) for face in f]
        for j in fv:
            all_mi.append(0 if j < 0 else (1 if deckflags[j] or deckflags[(j + 1) % N_RING] else 0))
        # pylons: molded mounds under the frame corners (lofted, tapered, rounded top)
        for bx in (FRONT_BEAM_X, REAR_BEAM_X):
            pv, pf, puv = pylon(bx, side)
            off = len(all_v)
            all_v += pv; all_uv += puv
            all_f += [tuple(i + off for i in face) for face in pf]; all_mi += [0] * len(pf)
    ob = new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["deck"]], all_mi, parent=parent)
    return ob


def pylon(bx, side):
    yc = HULL_Y * side
    zd = interp(SHEER, bx) + CROWN * 0.9
    rings, n = [], 20
    levels = np.linspace(0, 1, 8)
    for t in levels:
        z = zd - 0.03 + (FRAME_Z - 0.045 - zd + 0.03) * t
        flare = 0.018 * (1 - t) ** 4                     # small fillet into the deck
        rx = 0.080 - 0.010 * t + flare                   # short, stocky oval pylon
        ry = 0.058 - 0.006 * t + flare
        rings.append([(bx + rx * math.cos(a), yc + ry * math.sin(a), z)
                      for a in np.linspace(0, 2 * math.pi, n, endpoint=False)])
    v, f, uv, _ = loft(rings, cap_start=False, cap_end=True)
    return v, f, uv


# ---------------------------------------------------------------- frame and trampoline
def rounded_rect(w, h, r, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        e = 2 / 6.0                                       # superellipse
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def beam_along(p0, p1, section, stations=4):
    """Straight extrusion of a 2D section (a, b) from p0 to p1; a horizontal-perp, b up."""
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0; L = np.linalg.norm(d); d /= L
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d); side /= np.linalg.norm(side)
    up = np.cross(d, side)
    rings = []
    for t in np.linspace(0, 1, stations):
        c = p0 + d * L * t
        rings.append([tuple(c + side * a + up * b) for a, b in section])
    return loft(rings)


def build_frame(mats, parent):
    parts = []
    yo = HULL_Y + 0.03
    # front crossbeam: big rounded extrusion, mast step at centre
    parts.append(beam_along((FRONT_BEAM_X, -yo, FRAME_Z), (FRONT_BEAM_X, yo, FRAME_Z), rounded_rect(0.075, 0.095, 0.02)))
    # rear crossbeam (mainsheet traveller track on top)
    parts.append(beam_along((REAR_BEAM_X, -yo, FRAME_Z), (REAR_BEAM_X, yo, FRAME_Z), rounded_rect(0.060, 0.070, 0.02)))
    parts.append(beam_along((REAR_BEAM_X, -yo + 0.1, FRAME_Z + 0.045), (REAR_BEAM_X, yo - 0.1, FRAME_Z + 0.045), rounded_rect(0.03, 0.02, 0.005)))
    # side rails on top of the hulls
    for s in (1, -1):
        y = HULL_Y * s
        parts.append(beam_along((REAR_BEAM_X - 0.04, y, FRAME_Z), (FRONT_BEAM_X + 0.04, y, FRAME_Z), rounded_rect(0.05, 0.06, 0.015)))
        # corner castings
        for bx in (FRONT_BEAM_X, REAR_BEAM_X):
            parts.append(beam_along((bx - 0.07, y, FRAME_Z), (bx + 0.07, y, FRAME_Z), rounded_rect(0.10, 0.10, 0.03), 2))
    # mast step shoe and dolphin striker (compression post + tie rods to the beam ends)
    parts.append(beam_along((FRONT_BEAM_X, 0, FRAME_Z + 0.04), (FRONT_BEAM_X, 0, STEP_Z), rounded_rect(0.07, 0.07, 0.03), 2))
    post_bot = (FRONT_BEAM_X, 0, FRAME_Z - 0.22)
    parts.append(beam_along((FRONT_BEAM_X, 0, FRAME_Z - 0.04), post_bot, rounded_rect(0.025, 0.025, 0.01)))
    for s in (1, -1):
        parts.append(beam_along(post_bot, (FRONT_BEAM_X, s * (HULL_Y - 0.12), FRAME_Z - 0.02), rounded_rect(0.008, 0.008, 0.003)))
    v, f, uv = [], [], []
    for pv, pf, puv, _ in parts:
        off = len(v); v += pv; uv += puv; f += [tuple(i + off for i in face) for face in pf]
    return new_obj("Frame", v, f, uv, [mats["hardware"]], smooth=True, parent=parent)


def build_trampoline(mats, parent):
    nx, ny = 16, 16
    x0, x1 = REAR_BEAM_X + 0.04, FRONT_BEAM_X - 0.04
    y0, y1 = -(HULL_Y - 0.03), HULL_Y - 0.03
    verts, uvs, faces = [], [], []
    for i in range(nx + 1):
        for j in range(ny + 1):
            u, v = i / nx, j / ny
            sag = 0.025 * math.sin(math.pi * u) * math.sin(math.pi * v)
            verts.append((x0 + (x1 - x0) * u, y0 + (y1 - y0) * v, FRAME_Z + 0.01 - sag)); uvs.append((u, v))
    for i in range(nx):
        for j in range(ny):
            a = i * (ny + 1) + j
            faces.append((a, a + ny + 1, a + ny + 2, a + 1))
    return new_obj("Trampoline", verts, faces, uvs, [mats["tramp"]], parent=parent)


# ---------------------------------------------------------------- rig
def teardrop(chord, width, n=24):
    """Mast section: rounded leading edge (+X), tapering to a blunt trailing edge (-X), centred on the luff track."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        if c >= 0:
            x = 0.30 * chord * c; y = width / 2 * s
        else:
            x = 0.70 * chord * c; y = width / 2 * s * (1 + c * 0.55)
        pts.append((x, y))
    return pts


def build_mast(mats, parent):
    piv = bpy.data.objects.new("Pivot_Mast", bpy.data.meshes.new("Pivot_Mast"))
    rings, n_st = [], 32
    for k in range(n_st):
        t = k / (n_st - 1)
        h = MAST_LEN * t
        taper = 1.0 if t < 0.75 else 1.0 - 0.28 * ((t - 0.75) / 0.25) ** 1.6
        sec = teardrop(0.120 * taper, 0.072 * taper)
        rings.append([(a, b, h) for a, b in sec])
    v, f, uv, _ = loft(rings)
    piv.data.from_pydata(v, [], f)
    uvl = piv.data.uv_layers.new(name="UVMap")
    for p in piv.data.polygons:
        p.use_smooth = True
        for li in p.loop_indices:
            uvl.data[li].uv = uv[piv.data.loops[li].vertex_index]
    piv.data.materials.append(mats["hardware"])
    bpy.context.scene.collection.objects.link(piv)
    piv.parent = parent
    piv.location = (FRONT_BEAM_X, 0, STEP_Z)          # origin on the mast-step ball
    piv.rotation_euler = (0, -MAST_RAKE, 0)           # raked aft
    # boom on the gooseneck, swinging about the mast axis
    gz = 0.50
    sec = rounded_rect(0.065, 0.10, 0.02)
    rings = []
    L = 2.55
    for k in range(24):
        t = k / 23
        sc = 1.0 - 0.25 * t ** 2
        rings.append([(-0.06 - L * t, a * sc, b * sc) for a, b in sec])
    v, f, uv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["hardware"]], parent=piv)
    boom.location = (0, 0, gz)
    boom.rotation_euler = (0, MAST_RAKE, 0)            # boom level with the waterline
    return piv


def foil_section(chord, thick, n=28):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))                      # 1 LE .. 0 TE .. 1
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1036 * xc**4)
        pts.append((xc * chord, math.copysign(yt * chord, math.sin(a))))
    return pts


def build_rudder(name, side, mats, parent):
    y = HULL_Y * side + side * 0.0
    axis_x = X_STERN - 0.07
    zt = interp(SHEER, X_STERN)
    # casting (stock) on the transom gudgeons, axis vertical, origin on the axis
    parts = []
    parts.append(beam_along((0, 0, -0.10), (0, 0, 0.18), rounded_rect(0.07, 0.06, 0.02)))
    # tiller arm: forward and inboard to the tiller crossbar
    parts.append(beam_along((0, 0, 0.16), (0.62, -side * 0.18, 0.18), rounded_rect(0.03, 0.03, 0.01)))
    v, f, uv = [], [], []
    for pv, pf, puv, _ in parts:
        off = len(v); v += pv; uv += puv; f += [tuple(i + off for i in face) for face in pf]
    mi = [0] * len(f)
    # blade: NACA 0012, slight forward sweep under the transom, elliptical rounded tip
    chord_root, chord_tip, span = 0.26, 0.17, 1.00
    rings = []
    n_st = 30
    for k in range(n_st):
        t = 1 - (1 - k / (n_st - 1)) ** 1.6 if k else 0.0  # stations packed toward the tip
        t = min(t, 0.999)
        c0 = chord_root + (chord_tip - chord_root) * t ** 1.5
        fe = 1.0 if t < 0.82 else math.sqrt(max(1 - ((t - 0.82) / 0.18) ** 2, 0.02))
        c = c0 * fe
        z = 0.02 - span * t
        xr = -0.03 + 0.13 * t ** 1.2 - 0.4 * (c0 - c)       # forward sweep; tip rounds from both edges
        rings.append([(xr - a, b, z) for a, b in foil_section(c, 0.12)])
    bv, bf, buv, _ = loft(rings)
    off = len(v); v += bv; uv += buv; f += [tuple(i + off for i in face) for face in bf]; mi += [1] * len(bf)
    ob = new_obj(name, v, f, uv, [mats["hardware"], mats["foil"]], mi, parent=parent)
    ob.location = (axis_x, y, zt - 0.12)                 # tiller arm sits ~0.04 above the stern deck
    return ob


def build_tillerbar(mats, parent):
    zt = interp(SHEER, X_STERN)
    z = zt - 0.12 + 0.18
    x = X_STERN - 0.07 + 0.62
    v, f, uv, _ = beam_along((x, -(HULL_Y - 0.18), z), (x, HULL_Y - 0.18, z), rounded_rect(0.032, 0.032, 0.01), 4)
    return new_obj("TillerBar", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.92, 0.92, 0.90), 0.35),
        "deck": material("Deck_NonSkid", (0.78, 0.79, 0.80), 0.75),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "tramp": material("Trampoline_Mesh", (0.08, 0.08, 0.09), 0.9),
        "foil": material("Rudder_Blade", (0.93, 0.93, 0.92), 0.3),
    }
    global FRAME_Z, STEP_Z
    deck_top = max(interp(SHEER, bx) + CROWN for bx in (FRONT_BEAM_X, REAR_BEAM_X))
    FRAME_Z = deck_top + FRAME_CLEAR + 0.0475         # underside of the 0.095 m front beam clears the deck
    STEP_Z = FRAME_Z + 0.06
    root = bpy.data.objects.new("Hobie16", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_frame(mats, root)
    build_trampoline(mats, root)
    build_mast(mats, root)
    build_rudder("Pivot_Rudder_Port", 1, mats, root)
    build_rudder("Pivot_Rudder_Stbd", -1, mats, root)
    build_tillerbar(mats, root)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "assets"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    # the sim loads boats from assets/models/boats/<slug>/ (boatAssetLoader.js, Pivot_* names)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    # hull-only sheet: drop the rig so the diagnostic cameras frame the hulls
    for n in ("Pivot_Boom", "Pivot_Mast"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    # mid-tone clay so curvature reads against the light render-sheet background
    for name, rgb in (("Livery_Hull", (0.42, 0.47, 0.52)), ("Deck_NonSkid", (0.62, 0.55, 0.45)), ("Rudder_Blade", (0.55, 0.42, 0.40))):
        m = bpy.data.materials[name]
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
