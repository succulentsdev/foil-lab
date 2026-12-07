"""Procedural Nacra 17 MkII (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_nacra-17.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_nacra-17.py
Writes build/nacra-17.blend, build/nacra-17_hull.blend (rig removed, for hull render sheets)
and assets/nacra-17.glb (+Y up), copied to assets/models/boats/nacra-17/ for the sim.

Sources (refs/nacra-17/SOURCES.md): LOH 5.25, beam 2.59, lower board bearings 2.264 apart, bridle 1.475,
T-foil rudders (nacra17.org, World Sailing). Beams, sprit and board station from the Commons "Nacra 17.svg"
line drawing (Barbetorte). MkII geometry per Grant (Dec 6): Z-boards ~1.71 m long x 0.20 chord, slim
wave-piercing hulls with reverse-raked bows and crowned decks, beams flush in molded landings, sprit ~2.5 deg up,
~9.1 m mast at 4 deg rake, near-level boom to the rear beam.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "nacra-17"

# ---------------------------------------------------------------- principal dimensions
LOA = 5.25                              # keel tip (bow) to transom
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 2.59
HALF_W_OUT = 0.180                      # slim racing hull, 0.36 m wide at the gunwale
HULL_Y = BEAM_OA / 2 - HALF_W_OUT       # 1.115
X_STEM_TOP = 2.45                       # reverse-raked stem: keel tip at X_BOW, stem head 0.175 m aft of it
N_RING = 52

# Keel z(x): shallow rocker, forefoot running out to the keel tip (furthest forward point) just above the water.
KEEL = [(-2.625, 0.030), (-2.45, 0.002), (-2.2, -0.034), (-1.8, -0.067), (-1.0, -0.103), (-0.2, -0.118),
        (0.4, -0.116), (1.1, -0.100), (1.8, -0.070), (2.2, -0.045), (2.45, -0.012), (2.56, 0.020), (2.625, 0.045)]
# Gunwale z(x): foredeck slopes gently down to the stem head, then the stem rakes aft-up from the keel tip.
SHEER = [(-2.625, 0.300), (-2.2, 0.325), (-1.6, 0.343), (-0.5, 0.358), (0.5, 0.366), (1.5, 0.366),
         (2.1, 0.358), (X_STEM_TOP, 0.345), (2.50, 0.262), (2.56, 0.160), (2.60, 0.095), (2.625, 0.055)]
CROWN = [(-2.625, 0.030), (-1.5, 0.040), (0.5, 0.045), (2.0, 0.038), (2.625, 0.020)]   # rounded deck crown
# Half-breadths at the gunwale (outboard, inboard): fine entry, knife stem.
W_OUT = [(-2.625, 0.150), (-2.2, 0.170), (-1.4, 0.180), (-0.6, 0.180), (0.2, 0.170), (1.0, 0.142),
         (1.7, 0.102), (2.2, 0.062), (X_STEM_TOP, 0.030), (2.56, 0.015), (2.625, 0.006)]
W_IN = [(-2.625, 0.138), (-2.2, 0.162), (-1.4, 0.174), (-0.6, 0.174), (0.2, 0.164), (1.0, 0.136),
        (1.7, 0.098), (2.2, 0.060), (X_STEM_TOP, 0.030), (2.56, 0.015), (2.625, 0.006)]

FRONT_BEAM_X = 0.03                     # 2.6 m aft of the bow tip (line drawing)
REAR_BEAM_X = -2.00
BOARD_X = -0.62                         # daggerboard case, between the beams (line drawing side view)
BOARD_Y = 2.264 / 2                     # lower bearings 2.264 apart
SPRIT_PITCH = math.radians(2.5)
MAST_LEN = 9.1
MAST_RAKE = math.radians(4.0)
FRAME_Z = REAR_Z = STEP_Z = SPRIT_TIP = None   # set from the deck in main()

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
    """NACA 00tt, rounded leading edge at x = 0, sharp trailing edge at x = chord. Callers negate x (and y) so the nose faces +X."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1036 * xc**4)
        pts.append((xc * chord, math.copysign(yt * chord, math.sin(a))))
    return pts


# ---------------------------------------------------------------- hull
def crown_at(x):
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    return interp(CROWN, x) * min(1.0, (wo + wi) / 0.34)


def hull_section(x, side):
    """Ring from the deck centre over the outboard gunwale, down the topside, round the bottom, up the inboard
    side and back over the crowned deck."""
    zk, zs = interp(KEEL, x), interp(SHEER, x)
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    depth = max(zs - zk, 0.004)
    crown = crown_at(x) * min(1.0, depth / 0.25)
    yc = HULL_Y * side
    pts, deck = [], []
    n_side, n_fil = 15, 4
    r = min(0.030, depth * 0.2, min(wo, wi) * 0.4)       # rounded gunwale
    tf = (x - X_STERN) / LOA
    # slim, slightly tucked topsides into a rounded U aft, sharp V entry forward
    a_out = 4.2 + (1.5 - 4.2) * tf ** 1.4
    a_in = 3.8 + (1.4 - 3.8) * tf ** 1.4
    zt = zs - r
    hd = max(zt - zk, 0.002)

    def half(u, w, a):
        return w * (1.0 - u ** a) ** 0.6 * (1.0 - 0.07 * u)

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
        tt = 2 * t - 1
        pts.append((x, yc + side * y, zs + crown * (1 - tt * tt) ** 0.8)); deck.append(True)
    for k in range(n_fil, 0, -1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc + side * (wo - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    assert len(pts) == N_RING
    if side < 0:
        pts = pts[::-1]; deck = deck[::-1]
    return pts, deck


def station_xs():
    t = np.linspace(0, 1, 50)
    s = 0.55 * (0.5 - 0.5 * np.cos(np.pi * t)) + 0.45 * t
    main = X_STERN + (2.40 - X_STERN) * s
    stem = np.linspace(2.40, X_BOW, 14)[1:]              # dense through the raked stem
    return np.concatenate([main, stem])


def deck_z(x, y_off=0.0):
    """Deck height at station x, y_off from the hull centreline."""
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    w = wo if y_off >= 0 else wi
    tt = max(-1.0, min(1.0, y_off / max(w, 1e-3)))
    return interp(SHEER, x) + crown_at(x) * (1 - tt * tt) ** 0.8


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
        # molded beam landings (a low lip round each beam) and the daggerboard case heads
        extra = []
        for bx, bz in ((FRONT_BEAM_X, FRAME_Z), (REAR_BEAM_X, REAR_Z)):
            extra.append(mound(bx, HULL_Y * side, deck_z(bx) - 0.02, bz - 0.015, 0.075, 0.12))
        extra.append(mound(BOARD_X, BOARD_Y * side, deck_z(BOARD_X, BOARD_Y - HULL_Y) - 0.02,
                           deck_z(BOARD_X) + 0.012, 0.15, 0.045))
        for pv, pf, puv in extra:
            off = len(all_v)
            all_v += pv; all_uv += puv
            all_f += [tuple(i + off for i in face) for face in pf]; all_mi += [1] * len(pf)
    return new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["deck"]], all_mi, parent=parent)


# ---------------------------------------------------------------- platform
def oval(w, h, n=28):
    return [(w / 2 * math.cos(2 * math.pi * k / n), h / 2 * math.sin(2 * math.pi * k / n)) for k in range(n)]


def end_round(t, e=0.03):
    """Taper for rounded tube ends: 1 in the middle, closing to ~0.35 over the last e of the length."""
    d = min(t, 1 - t) / e
    return 1.0 if d >= 1 else 0.35 + 0.65 * math.sqrt(max(0.0, 1 - (1 - d) ** 2))


def build_frame(mats, parent):
    parts = []
    # oval crossbeams sitting low in the landings, ending at the outer hull edges
    for bx, bz, w, h in ((FRONT_BEAM_X, FRAME_Z, 0.12, 0.075), (REAR_BEAM_X, REAR_Z, 0.085, 0.060)):
        ye = HULL_Y + interp(W_OUT, bx) - 0.015
        parts.append(beam_along((bx, -ye, bz), (bx, ye, bz), oval(w, h), 60, taper=end_round))
    # mast step shoe
    parts.append(beam_along((FRONT_BEAM_X, 0, FRAME_Z + 0.02), (FRONT_BEAM_X, 0, STEP_Z), rounded_rect(0.08, 0.08), 2))
    # dolphin striker: post under the front beam and rods to the beam ends
    post_bot = (FRONT_BEAM_X, 0, FRAME_Z - 0.26)
    parts.append(beam_along((FRONT_BEAM_X, 0, FRAME_Z - 0.03), post_bot, rounded_rect(0.03, 0.03)))
    for s in (1, -1):
        parts.append(beam_along(post_bot, (FRONT_BEAM_X, s * (HULL_Y - 0.15), FRAME_Z - 0.02), rounded_rect(0.009, 0.009)))
    # bowsprit: nearly level from the front beam centre to the tack ~0.76 m past the keel tips
    parts.append(beam_along((FRONT_BEAM_X + 0.05, 0, FRAME_Z), SPRIT_TIP, oval(0.07, 0.07), 6,
                            taper=lambda t: 1.0 - 0.35 * t))
    # bridles from the sprit tip to the stem heads
    for s in (1, -1):
        parts.append(beam_along(SPRIT_TIP, (X_STEM_TOP - 0.02, s * HULL_Y, deck_z(X_STEM_TOP - 0.02) + 0.01),
                                oval(0.008, 0.008), 2))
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
    rings, L = [], 2.0                                   # aft end over the rear beam
    for k in range(20):
        t = k / 19
        sc = 1.0 - 0.3 * t ** 2
        rings.append([(-0.07 - L * t, a * sc, b * sc) for a, b in sec])
    v, f, uv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["hardware"]], parent=piv)
    boom.location = (0, 0, 0.22)                           # low gooseneck
    boom.rotation_euler = (0, MAST_RAKE + math.radians(1.0), 0)   # near level, low over the trampoline
    return piv


def build_rig_wires(mats, parent):
    """Static shrouds to the outboard chainplates and the forestay to the sprit (named for the rig exclusion)."""
    hound = np.array([FRONT_BEAM_X, 0, STEP_Z]) + 7.5 * np.array([-math.sin(MAST_RAKE), 0, math.cos(MAST_RAKE)])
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
def fillet_path(pts, radii, step=0.03):
    """2D polyline with rounded corners (quadratic blends of radius ~r). Returns dense points and unit tangents."""
    P = [np.array(p, float) for p in pts]
    out = [P[0]]
    for i in range(1, len(P) - 1):
        a, b, c = P[i - 1], P[i], P[i + 1]
        u1 = (b - a) / np.linalg.norm(b - a); u2 = (c - b) / np.linalg.norm(c - b)
        th = math.acos(max(-1.0, min(1.0, float(np.dot(u1, u2)))))
        d = min(radii[i - 1] * math.tan(th / 2), 0.45 * np.linalg.norm(b - a), 0.45 * np.linalg.norm(c - b))
        s, e = b - u1 * d, b + u2 * d
        n = max(2, int(np.linalg.norm(s - out[-1]) / step))
        out += [out[-1] + (s - out[-1]) * k / n for k in range(1, n + 1)]
        for k in range(1, 9):
            t = k / 8
            out.append((1 - t) ** 2 * s + 2 * (1 - t) * t * b + t * t * e)
    n = max(2, int(np.linalg.norm(P[-1] - out[-1]) / step))
    out += [out[-1] + (P[-1] - out[-1]) * k / n for k in range(1, n + 1)]
    tang = []
    for i in range(len(out)):
        d = out[min(i + 1, len(out) - 1)] - out[max(i - 1, 0)]
        tang.append(d / np.linalg.norm(d))
    return out, tang


def build_daggerboard(name, side, mats, parent):
    """Nacra 17 MkII board (~1.7 m along the foil, 0.20 chord; per Grant's race photo, Dec 6): a near-vertical shaft
    leaning slightly outboard below the hull, a smooth bend inboard into a long straight lower arm angled ~50 deg
    in from vertical, curling a little further inboard toward the tip.
    Origin on the deck case head, local Z = the case axis (board lift)."""
    z_deck = deck_z(BOARD_X) + 0.012
    z_bend = -0.45 - z_deck                                 # bend starts ~0.35 m below the hull bottom
    bend = (side * 0.03, z_bend)
    a1, a2 = math.radians(50), math.radians(64)
    arm_end = (bend[0] - side * 0.55 * math.sin(a1), z_bend - 0.55 * math.cos(a1))
    tip = (arm_end[0] - side * 0.25 * math.sin(a2), arm_end[1] - 0.25 * math.cos(a2))
    path, tang = fillet_path([(0.0, 0.05), bend, arm_end, tip], [0.38, 0.30])
    seg = [0.0]
    for a, b in zip(path[:-1], path[1:]):
        seg.append(seg[-1] + float(np.linalg.norm(b - a)))
    Ltot, s_bend = seg[-1], 0.05 - z_bend
    rings, n_tip = [], 5
    for k, (p, tv, s) in enumerate(zip(path, tang, seg)):
        chord = 0.20 if s < s_bend else 0.20 - 0.07 * ((s - s_bend) / (Ltot - s_bend)) ** 1.2
        if k >= len(path) - n_tip:
            q = (k - (len(path) - n_tip) + 1) / n_tip
            chord *= math.sqrt(max(1 - q ** 2, 0.04))
        ny, nz = tv[1], -tv[0]
        rings.append([(chord * 0.5 - a, p[0] - b * ny, p[1] - b * nz) for a, b in foil_section(chord, 0.12)])   # nose +X
    bv, bf, buv, _ = loft(rings)
    hv, hf, huv, _ = beam_along((0, 0, 0.04), (0, 0, 0.08), rounded_rect(0.17, 0.035), 2)
    v, f, uv = merge([(bv, bf, buv), (hv, hf, huv)])
    mi = [0] * len(bf) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (BOARD_X, BOARD_Y * side, z_deck)
    ob["appendage"] = True
    print(name, "board length along the foil %.2f m" % (Ltot + 0.03))
    return ob


def build_rudder(name, side, mats, parent):
    """Transom-hung T-foil rudder. Origin on the vertical stock axis at the gudgeons, steering about local Z."""
    y = HULL_Y * side
    axis_x = X_STERN - 0.06
    z0 = interp(SHEER, X_STERN) - 0.10
    parts = [beam_along((0, 0, -0.14), (0, 0, 0.17), rounded_rect(0.08, 0.06)),
             beam_along((0.03, 0, 0.15), (0.50, -side * 0.10, 0.16), rounded_rect(0.032, 0.03))]
    v, f, uv = merge(parts)
    mi = [0] * len(f)
    # vertical blade: NACA 0012, 0.25 root to 0.19 tip, to ~0.85 below the waterline
    span = z0 + 0.85
    rings = []
    for k in range(26):
        t = k / 25
        c = 0.25 - 0.06 * t ** 1.3
        xr = -0.04 + 0.02 * t
        rings.append([(xr - a, -b, -span * t) for a, b in foil_section(c, 0.12)])   # nose +X
    bv, bf, buv, _ = loft(rings)
    # T elevator: level, NACA 0010, 0.62 span, elliptical tips, centred under the blade
    ez = -span + 0.015
    erings = []
    for k in range(31):
        t = -1 + 2 * k / 30
        c = 0.13 * math.sqrt(max(1 - t ** 4, 0.05))
        erings.append([(-0.03 + c * 0.15 - a, 0.31 * t, ez - b) for a, b in foil_section(c, 0.10)])   # nose +X
    ev, ef, euv, _ = loft(erings)
    v2, f2, uv2 = merge([(bv, bf, buv), (ev, ef, euv)])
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
    global FRAME_Z, REAR_Z, STEP_Z, SPRIT_TIP
    FRAME_Z = deck_z(FRONT_BEAM_X) + 0.010               # beams sit low, their undersides sunk into the landings
    REAR_Z = deck_z(REAR_BEAM_X) + 0.006
    STEP_Z = FRAME_Z + 0.065
    sx = X_BOW + 0.76
    SPRIT_TIP = (sx, 0.0, FRAME_Z + (sx - FRONT_BEAM_X) * math.tan(SPRIT_PITCH))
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
