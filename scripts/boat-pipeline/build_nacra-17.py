"""Procedural Nacra 17 (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_nacra-17.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_nacra-17.py
Writes build/nacra-17.blend, build/nacra-17_hull.blend (rig removed, for hull render sheets)
and assets/nacra-17.glb (+Y up), copied to assets/models/boats/nacra-17/ for the sim.

Sources (refs/nacra-17/SOURCES.md): LOH 5.25, beam 2.59, hull centres 2.18-2.19, lower board bearings 2.264 apart,
board tips 0.86 apart (curved inboard), draft boards down 1.05, bridle 1.475, T-foil rudders (nacra17.org, World
Sailing, boat-specs.com). Profile, plan and sections from the Commons "Nacra 17.svg" line drawing (Barbetorte).
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "nacra-17"

# ---------------------------------------------------------------- principal dimensions
LOA = 5.25
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 2.59
HALF_W_OUT = 0.205
HULL_Y = BEAM_OA / 2 - HALF_W_OUT       # 1.09: hull centres 2.18 apart (class bow-to-bow 2.178)
N_STATIONS = 56
N_RING = 56

# Keel z(x): shallow rocker, max draft ~0.12 just forward of midships, transom just clear of the water,
# forefoot rounding up into a plumb stem.
KEEL = [(-2.625, 0.030), (-2.45, 0.002), (-2.2, -0.034), (-1.8, -0.067), (-1.0, -0.103), (-0.2, -0.118),
        (0.4, -0.116), (1.1, -0.100), (1.8, -0.068), (2.25, -0.036), (2.45, -0.008), (2.56, 0.024), (2.625, 0.075)]
# Deck-edge knuckle z(x) and the gable ridge rise above it at the hull centreline.
SHEER = [(-2.625, 0.300), (-2.2, 0.325), (-1.6, 0.343), (-0.5, 0.356), (0.5, 0.362), (1.5, 0.362),
         (2.2, 0.362), (2.56, 0.360), (2.625, 0.345)]   # stem head rounds over
RIDGE = [(-2.625, 0.024), (-1.8, 0.034), (0.0, 0.040), (1.5, 0.036), (2.625, 0.026)]   # shallow gable (bow view)
# Half-breadths at the knuckle (outboard, inboard): sharp plumb bow in plan, near-straight inboard side.
W_OUT = [(-2.625, 0.168), (-2.2, 0.190), (-1.4, 0.205), (-0.6, 0.205), (0.2, 0.193), (1.0, 0.160),
         (1.7, 0.116), (2.2, 0.073), (2.5, 0.036), (2.625, 0.009)]
W_IN = [(-2.625, 0.150), (-2.2, 0.180), (-1.4, 0.195), (-0.6, 0.195), (0.2, 0.184), (1.0, 0.152),
        (1.7, 0.110), (2.2, 0.069), (2.5, 0.035), (2.625, 0.009)]

FRONT_BEAM_X = 0.03                     # 2.6 m aft of the bow tip (line drawing)
REAR_BEAM_X = -2.00                     # 4.63 m aft of the bow tip
BOARD_X = -0.62                         # daggerboard trunk, between the beams (line drawing side view)
BOARD_Y = 2.264 / 2                     # lower bearings 2.264 apart
BOARD_SHAFT_Z = -0.22                   # straight shaft to here, then the inboard curve
BOARD_R, BOARD_SWEEP = 0.85, math.radians(80)   # tips 0.43 off the centreline, ~1.05 below the waterline
SPRIT_TIP = (X_BOW + 0.76, 0.0, 0.88)
MAST_LEN = 9.0
MAST_RAKE = math.radians(7.0)
FRAME_Z = STEP_Z = None                 # set from the deck in main()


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


# ---------------------------------------------------------------- mesh helpers (as build_hobie-16.py)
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


def rounded_rect(w, h, r=None, n=24, e=2 / 6.0):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def beam_along(p0, p1, section, stations=4, taper=None):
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
        s = taper(t) if taper else 1.0
        rings.append([tuple(c + side * a * s + up * b * s) for a, b in section])
    return loft(rings)


def foil_section(chord, thick, n=28):
    """NACA 00tt, leading edge at x = chord (+X), trailing edge at 0."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1036 * xc**4)
        pts.append((xc * chord, math.copysign(yt * chord, math.sin(a))))
    return pts


# ---------------------------------------------------------------- hull
def ridge_shape(tt, e=0.18):
    """Gable deck: 1 at the centreline, 0 at the knuckles, apex softened by e."""
    return (math.sqrt(1 + e * e) - math.sqrt(tt * tt + e * e)) / (math.sqrt(1 + e * e) - e)


def hull_section(x, side):
    """Ring from the outboard knuckle down the near-vertical topside, round the U/V bottom, up the inboard
    side, over the inboard knuckle and the gable deck back to the start."""
    zk, zs = interp(KEEL, x), interp(SHEER, x)
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    rise = interp(RIDGE, x) * min(1.0, (wo + wi) / 0.38)   # flatter gable on the narrow bow sections
    yc = HULL_Y * side
    pts, deck = [], []
    n_side, n_fil = 16, 3
    r = min(0.014, min(wo, wi) * 0.4)                   # crisp knuckle radius
    tf = (x - X_STERN) / LOA
    # full U aft, fine V entry at the plumb bow
    a_out = 6.5 + (1.7 - 6.5) * tf ** 1.6
    a_in = 5.5 + (1.6 - 5.5) * tf ** 1.6
    zt = zs - r
    hd = max(zt - zk, 0.002)

    def half(u, w, a):
        return w * (1.0 - u ** a) ** 0.55 * (1.0 - 0.025 * u)

    for k in range(n_side):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc + side * half(u, wo, a_out), zt - hd * u)); deck.append(False)
    pts.append((x, yc + side * (wo - wi) * 0.25, zk)); deck.append(False)
    for k in range(n_side - 1, -1, -1):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc - side * half(u, wi, a_in), zt - hd * u)); deck.append(False)
    for k in range(1, n_fil + 1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc - side * (wi - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    nd = N_RING - len(pts) - n_fil
    for k in range(1, nd + 1):
        t = k / (nd + 1)
        y = -(wi - r) + (wi + wo - 2 * r) * t
        pts.append((x, yc + side * y, zs + rise * ridge_shape(2 * t - 1))); deck.append(True)
    for k in range(n_fil, 0, -1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc + side * (wo - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    assert len(pts) == N_RING
    if side < 0:
        pts = pts[::-1]; deck = deck[::-1]
    return pts, deck


def station_xs():
    t = np.linspace(0, 1, N_STATIONS)
    s = 0.5 - 0.5 * np.cos(np.pi * t)                    # dense at the stem and the transom
    s = 0.55 * s + 0.45 * t
    return X_STERN + LOA * s


def deck_z(x, y_off=0.0):
    """Deck height at station x, y_off from the hull centreline (0 = ridge)."""
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    w = wo if y_off >= 0 else wi
    tt = max(-1.0, min(1.0, y_off / max(w, 1e-3)))
    return interp(SHEER, x) + interp(RIDGE, x) * min(1.0, (wo + wi) / 0.38) * ridge_shape(tt)


def mound(cx, cy, z0, z1, rx, ry, n=20):
    rings = []
    for t in np.linspace(0, 1, 7):
        flare = 0.015 * (1 - t) ** 4
        rings.append([(cx + (rx + flare) * math.cos(a), cy + (ry + flare) * math.sin(a), z0 + (z1 - z0) * t)
                      for a in np.linspace(0, 2 * math.pi, n, endpoint=False)])
    v, f, uv, _ = loft(rings, cap_start=False, cap_end=True)
    return v, f, uv


def build_hull(mats, parent):
    all_v, all_f, all_uv, all_mi = [], [], [], []
    for side in (1, -1):
        xs = station_xs()
        rings, deckflags = [], None
        for x in xs:
            p, d = hull_section(float(x), side)
            rings.append(p); deckflags = d
        v, f, uv, fv = loft(rings, u_vals=[(x - X_STERN) / LOA for x in xs])
        off = len(all_v)
        all_v += v; all_uv += uv
        all_f += [tuple(i + off for i in face) for face in f]
        for j in fv:
            all_mi.append(0 if j < 0 else (1 if deckflags[j] or deckflags[(j + 1) % N_RING] else 0))
        # beam bearers under the crossbeams, and the daggerboard trunk heads
        extra = []
        for bx in (FRONT_BEAM_X, REAR_BEAM_X):
            extra.append(mound(bx, HULL_Y * side, deck_z(bx) - 0.03, FRAME_Z - 0.04, 0.085, 0.07))
        extra.append(mound(BOARD_X, BOARD_Y * side, deck_z(BOARD_X, BOARD_Y - HULL_Y) - 0.02,
                           deck_z(BOARD_X) + 0.012, 0.15, 0.045))
        for pv, pf, puv in extra:
            off = len(all_v)
            all_v += pv; all_uv += puv
            all_f += [tuple(i + off for i in face) for face in pf]; all_mi += [1] * len(pf)
    return new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["deck"]], all_mi, parent=parent)


# ---------------------------------------------------------------- platform
def build_frame(mats, parent):
    parts = []
    yo = HULL_Y + 0.165                                  # beam ends just inside the outer topsides
    # front beam: aero section on the bearers, mast ball at the centre
    parts.append(beam_along((FRONT_BEAM_X, -yo, FRAME_Z), (FRONT_BEAM_X, yo, FRAME_Z), rounded_rect(0.12, 0.08), 4))
    parts.append(beam_along((REAR_BEAM_X, -yo, FRAME_Z), (REAR_BEAM_X, yo, FRAME_Z), rounded_rect(0.075, 0.065), 4))
    # mast step shoe
    parts.append(beam_along((FRONT_BEAM_X, 0, FRAME_Z + 0.03), (FRONT_BEAM_X, 0, STEP_Z), rounded_rect(0.08, 0.08), 2))
    # dolphin striker: post under the front beam and rods to the beam ends
    post_bot = (FRONT_BEAM_X, 0, FRAME_Z - 0.26)
    parts.append(beam_along((FRONT_BEAM_X, 0, FRAME_Z - 0.03), post_bot, rounded_rect(0.03, 0.03)))
    for s in (1, -1):
        parts.append(beam_along(post_bot, (FRONT_BEAM_X, s * (HULL_Y - 0.15), FRAME_Z - 0.02), rounded_rect(0.009, 0.009)))
    # bowsprit: from the front beam centre, rising to the tack ~0.76 m past the bows
    parts.append(beam_along((FRONT_BEAM_X + 0.05, 0, FRAME_Z + 0.01), SPRIT_TIP, rounded_rect(0.07, 0.07, e=1.0), 6,
                            taper=lambda t: 1.0 - 0.35 * t))
    # sprit bridles to the stem heads
    for s in (1, -1):
        parts.append(beam_along(SPRIT_TIP, (X_BOW - 0.04, s * HULL_Y, deck_z(X_BOW - 0.04) + 0.01),
                                rounded_rect(0.008, 0.008, e=1.0), 2))
    v, f, uv = merge(parts)
    return new_obj("Frame", v, f, uv, [mats["hardware"]], parent=parent)


def build_trampoline(mats, parent):
    nx, ny = 18, 18
    x0, x1 = REAR_BEAM_X + 0.05, FRONT_BEAM_X - 0.06
    verts, uvs, faces = [], [], []
    for i in range(nx + 1):
        u = i / nx
        x = x0 + (x1 - x0) * u
        yi = HULL_Y - interp(W_IN, x) + 0.005               # laced to the inboard knuckle
        ze = interp(SHEER, x) + 0.005
        for j in range(ny + 1):
            v = j / ny
            y = -yi + 2 * yi * v
            sag = 0.03 * math.sin(math.pi * u) * math.sin(math.pi * v)
            verts.append((x, y, ze - sag)); uvs.append((u, v))
    for i in range(nx):
        for j in range(ny):
            a = i * (ny + 1) + j
            faces.append((a, a + ny + 1, a + ny + 2, a + 1))
    return new_obj("Trampoline", verts, faces, uvs, [mats["tramp"]], parent=parent)


# ---------------------------------------------------------------- rig
def wing_mast_section(chord, width, n=28):
    """Rotating wing mast: round nose (+X), long tapering tail aft."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        if c >= 0:
            x = 0.28 * chord * c; y = width / 2 * s
        else:
            x = 0.72 * chord * c; y = width / 2 * s * (1 + c * 0.75)
        pts.append((x, y))
    return pts


def build_mast(mats, parent):
    rings, n_st = [], 36
    for k in range(n_st):
        t = k / (n_st - 1)
        taper = 1.0 if t < 0.7 else 1.0 - 0.45 * ((t - 0.7) / 0.3) ** 1.5
        rings.append([(a, b, MAST_LEN * t) for a, b in wing_mast_section(0.14 * taper, 0.068 * taper)])
    parts = [loft(rings)]
    # diamond spreaders and wires (rotate with the mast)
    zs = 3.4
    for s in (1, -1):
        parts.append(beam_along((0, 0, zs), (-0.04, s * 0.42, zs + 0.03), rounded_rect(0.04, 0.012), 2,
                                taper=lambda t: 1.0 - 0.5 * t))
        tip = (-0.04, s * 0.42, zs + 0.03)
        parts.append(beam_along((0, 0, 0.9), tip, rounded_rect(0.005, 0.005, e=1.0), 2))
        parts.append(beam_along(tip, (0, 0, 7.3), rounded_rect(0.005, 0.005, e=1.0), 2))
    v, f, uv = merge(parts)
    piv = new_obj("Pivot_Mast", v, f, uv, [mats["hardware"]], parent=parent)
    piv.location = (FRONT_BEAM_X, 0, STEP_Z)              # origin on the mast-step ball
    piv.rotation_euler = (0, -MAST_RAKE, 0)
    sec = rounded_rect(0.06, 0.09)
    rings, L = [], 2.15
    for k in range(20):
        t = k / 19
        sc = 1.0 - 0.3 * t ** 2
        rings.append([(-0.07 - L * t, a * sc, b * sc) for a, b in sec])
    v, f, uv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["hardware"]], parent=piv)
    boom.location = (0, 0, 0.25)                           # gooseneck
    boom.rotation_euler = (0, MAST_RAKE + math.radians(9.0), 0)   # boom rises ~9 deg aft (line drawing)
    return piv


def build_rig_wires(mats, parent):
    """Static shrouds to the outboard chainplates and the forestay to the sprit (named for the rig exclusion)."""
    hound = np.array([FRONT_BEAM_X, 0, STEP_Z]) + 7.4 * np.array([-math.sin(MAST_RAKE), 0, math.cos(MAST_RAKE)])
    parts = []
    for s in (1, -1):
        cx = -0.86
        parts.append(beam_along(tuple(hound), (cx, s * (HULL_Y + interp(W_OUT, cx) - 0.03), deck_z(cx) + 0.02),
                                rounded_rect(0.006, 0.006, e=1.0), 2))
    fx = 1.55
    t = (fx - FRONT_BEAM_X) / (SPRIT_TIP[0] - FRONT_BEAM_X)
    parts.append(beam_along(tuple(hound), (fx, 0, FRAME_Z + (SPRIT_TIP[2] - FRAME_Z) * t + 0.03),
                            rounded_rect(0.006, 0.006, e=1.0), 2))
    v, f, uv = merge(parts)
    return new_obj("Rig_Wires", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- appendages
def build_daggerboard(name, side, mats, parent):
    """Curved C-board: vertical shaft through the trunk, then an arc curving inboard to a near-flat tip.
    Origin on the trunk head at the deck, local Z = the trunk axis (board lift)."""
    z_deck = deck_z(BOARD_X) + 0.012
    path, tang = [], []
    z_top, z_bend = 0.05, BOARD_SHAFT_Z - z_deck            # local z (origin at the trunk head)
    for z in np.linspace(z_top, z_bend, 12)[:-1]:
        path.append((0.0, z)); tang.append((0.0, -1.0))
    for th in np.linspace(0, BOARD_SWEEP, 26):
        path.append((-side * BOARD_R * (1 - math.cos(th)), z_bend - BOARD_R * math.sin(th)))
        tang.append((-side * math.sin(th), -math.cos(th)))
    # (y, z) path in the hull's transverse plane; total length for chord taper
    seg = [0.0]
    for a, b in zip(path[:-1], path[1:]):
        seg.append(seg[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    Ltot = seg[-1]
    rings = []
    n_tip = 5
    for k, ((py, pz), (ty, tz), s) in enumerate(zip(path, tang, seg)):
        t = s / Ltot
        chord = 0.21 - 0.08 * max(0.0, (t - 0.35) / 0.65) ** 1.2
        if k >= len(path) - n_tip:                            # rounded tip from both edges
            q = (k - (len(path) - n_tip) + 1) / n_tip
            chord *= math.sqrt(max(1 - q ** 2, 0.04))
        ny, nz = tz, -ty                                       # section thickness direction in the y-z plane
        rings.append([(a - chord * 0.5, py + b * ny, pz + b * nz) for a, b in foil_section(chord, 0.13)])
    bv, bf, buv, _ = loft(rings)
    # handle block on the board head
    hv, hf, huv, _ = beam_along((0, 0, z_top - 0.01), (0, 0, z_top + 0.05), rounded_rect(0.17, 0.035), 2)
    v, f, uv = merge([(bv, bf, buv), (hv, hf, huv)])
    mi = [0] * len(bf) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (BOARD_X, BOARD_Y * side, z_deck)
    ob["appendage"] = True
    return ob


def build_rudder(name, side, mats, parent):
    """Transom-hung T-foil rudder. Origin on the vertical stock axis at the gudgeons, steering about local Z."""
    y = HULL_Y * side
    axis_x = X_STERN - 0.06
    z0 = interp(SHEER, X_STERN) - 0.10
    parts = [beam_along((0, 0, -0.14), (0, 0, 0.17), rounded_rect(0.075, 0.06)),
             beam_along((0.03, 0, 0.15), (0.50, -side * 0.10, 0.16), rounded_rect(0.032, 0.03))]
    v, f, uv = merge(parts)
    mi = [0] * len(f)
    # vertical blade: NACA 0012, 0.22 root to 0.15 tip, to ~0.85 below the waterline
    span = z0 + 0.85
    rings = []
    for k in range(26):
        t = k / 25
        c = 0.22 - 0.07 * t ** 1.3
        z = 0.0 - span * t
        xr = -0.05 + 0.03 * t                               # leading edge just aft of the pintle axis
        rings.append([(xr - c + a, b, z) for a, b in foil_section(c, 0.12)])
    bv, bf, buv, _ = loft(rings)
    # elevator: T-foil at the tip, slightly forward of the blade, NACA 0010, elliptical tips
    ez = -span + 0.02
    erings = []
    for k in range(31):
        t = -1 + 2 * k / 30
        c = 0.12 * math.sqrt(max(1 - t ** 4, 0.05))
        erings.append([(-0.02 - c * 0.9 + a, 0.31 * t, ez + b) for a, b in foil_section(c, 0.10)])
    ev, ef, euv, _ = loft(erings)
    # junction fairing: short streamlined bulb where the elevator meets the blade
    pr = []
    for k in range(12):
        t = k / 11
        rr = 0.024 * math.sin(math.pi * min(max(t, 0.02), 0.98)) ** 0.6
        pr.append([(0.0 - 0.20 * t, rr * math.cos(a), ez + rr * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
    pv, pf, puv, _ = loft(pr)
    v2, f2, uv2 = merge([(bv, bf, buv), (ev, ef, euv), (pv, pf, puv)])
    off = len(v); v += v2; uv += uv2; f += [tuple(i + off for i in face) for face in f2]; mi += [1] * len(f2)
    ob = new_obj(name, v, f, uv, [mats["hardware"], mats["foil"]], mi, parent=parent)
    ob.location = (axis_x, y, z0)
    ob["appendage"] = True
    return ob


def build_tillerbar(mats, parent):
    z = interp(SHEER, X_STERN) - 0.10 + 0.16
    x = X_STERN - 0.06 + 0.50
    v, f, uv, _ = beam_along((x, -(HULL_Y - 0.10), z), (x, HULL_Y - 0.10, z), rounded_rect(0.032, 0.032), 4)
    return new_obj("TillerBar", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Hull_Livery", (0.93, 0.93, 0.92), 0.3),
        "deck": material("Deck_NonSkid", (0.80, 0.80, 0.81), 0.75),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "tramp": material("Trampoline_Mesh", (0.08, 0.08, 0.09), 0.9),
        "foil": material("Foil_Carbon", (0.07, 0.07, 0.08), 0.3, 0.3),
    }
    global FRAME_Z, STEP_Z
    deck_top = max(deck_z(bx) for bx in (FRONT_BEAM_X, REAR_BEAM_X))
    FRAME_Z = deck_top + 0.03 + 0.04                     # beams sit on short bearers above the ridge
    STEP_Z = FRAME_Z + 0.07
    root = bpy.data.objects.new("Nacra17", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_frame(mats, root)
    build_trampoline(mats, root)
    build_mast(mats, root)
    build_rig_wires(mats, root)
    build_daggerboard("Daggerboard_Port", 1, mats, root)
    build_daggerboard("Daggerboard_Stbd", -1, mats, root)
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
                              export_apply=True, export_yup=True, export_extras=True)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    # report dimensions and pivots
    from mathutils import Vector
    co = [o.matrix_world @ Vector(b) for o in scn.objects if o.type == 'MESH' and not o.name.startswith(("Pivot_Mast", "Pivot_Boom", "Rig_"))
          for b in o.bound_box]
    lo = [min(c[i] for c in co) for i in range(3)]; hi = [max(c[i] for c in co) for i in range(3)]
    print("bbox (no rig) min", [round(a, 3) for a in lo], "max", [round(a, 3) for a in hi])
    for o in scn.objects:
        if o.name.startswith(("Pivot_", "Daggerboard_")):
            print("pivot", o.name, [round(a, 4) for a in o.matrix_world.translation])
    print("tris", sum(len(p.vertices) - 2 for o in scn.objects if o.type == 'MESH' for p in o.data.polygons))
    # hull-only sheet: drop the rig, clay colours
    for n in ("Pivot_Boom", "Pivot_Mast", "Rig_Wires"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    for name, rgb in (("Hull_Livery", (0.42, 0.47, 0.52)), ("Deck_NonSkid", (0.62, 0.55, 0.45)), ("Foil_Carbon", (0.55, 0.42, 0.40))):
        m = bpy.data.materials[name]
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
