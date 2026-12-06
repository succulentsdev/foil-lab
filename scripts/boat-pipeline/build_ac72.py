"""Procedural AC72 (2013 America's Cup foiling wing-sail catamaran), bpy. 1 unit = 1 m, +X bow, -X stern,
+Y port, Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_ac72.py
Writes build/ac72.blend (livery), build/ac72_hull.blend (wing and wires removed, clay colours, for hull sheets)
and assets/ac72.glb (+Y up), copied to assets/models/boats/ac72/ for the sim.

Sources (refs/ac72/SOURCES.md): AC72 Class Rule v1.1 (hulls 22.000 m, sprit/cross structure to 26.200 m from the
stern plane, beam 14.000 m, inboard waterline beam >= 11.500 m, draft 4.400 m, wing rotation point 1.9-2.4 m above
water, wing 255-260 m2, rudders 1-3 m forward of the stern plane, shrouds > 5.5 m off the centreplane), Wikipedia
AC72 (40 m rig, 5.9 t). Wing station, chords and taper scaled from Commons photos of New Zealand Aotearoa (2013).
"""
import math, os, shutil
import bpy, bmesh
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "ac72"

# ---------------------------------------------------------------- principal dimensions
LOA = 22.0
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 14.0
HALF_W = 0.70                           # hull half-width at the deck
HULL_Y = BEAM_OA / 2 - HALF_W           # 6.30
X_STEM_TOP = 10.80                      # plumb stem below, knuckle rolling back ~0.2 m to the deck
N_RING = 64

# Keel z(x): long flat run, rockered aft to a slightly immersed transom, forefoot carried almost to the plumb stem.
KEEL = [(-11.0, -0.06), (-10.4, -0.16), (-9.0, -0.27), (-6.5, -0.36), (-3.0, -0.41), (0.5, -0.42), (4.0, -0.40),
        (6.5, -0.36), (8.5, -0.30), (9.8, -0.22), (10.5, -0.14), (10.85, -0.08), (11.0, -0.03)]
# Gunwale z(x): high freeboard, sheer peaking ahead of the beam, foredeck falling to the wave-piercing stem head.
SHEER = [(-11.0, 1.08), (-9.0, 1.15), (-6.0, 1.27), (-2.0, 1.41), (1.5, 1.53), (5.0, 1.64), (7.5, 1.70),
         (9.4, 1.69), (10.4, 1.64), (X_STEM_TOP, 1.58), (10.90, 1.44), (10.96, 1.22), (11.0, 0.92)]
CROWN = [(-11.0, 0.08), (-6.0, 0.12), (2.0, 0.14), (8.0, 0.12), (10.5, 0.06), (11.0, 0.01)]
W = [(-11.0, 0.50), (-9.5, 0.60), (-7.0, 0.67), (-3.5, 0.70), (0.5, 0.70), (3.5, 0.66), (6.0, 0.56),
     (8.0, 0.43), (9.5, 0.27), (10.4, 0.14), (X_STEM_TOP, 0.065), (10.92, 0.035), (11.0, 0.01)]

PIVOT_X, PIVOT_Z = 0.70, 2.20            # wing rotation point (rule 10.4: 1.9-2.4 m above the waterline)
FRONT_BEAM_X = PIVOT_X
REAR_BEAM_X = -8.80
BOARD_X = -0.75                          # daggerboard case just aft of the front beam
BOARD_DY = 0.28                          # case inboard of the hull centreline
RUDDER_X = -9.40                         # 1.6 m forward of the stern plane
SPRIT_TIP_X = 12.60
COCKPIT = (-9.75, -1.45, 0.32, 0.55)     # trench x_aft, x_fwd, half-width, depth below the deck
WING_RAKE = math.radians(2.0)
WING_SPAN = 37.6                         # local height of the wing elements above their foot
WING_FOOT = 0.30
C_ROOT, C_TIP = 9.4, 3.6                 # total chord (main + flap)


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


# ---------------------------------------------------------------- mesh helpers (as build_nacra-17.py)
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
        off = len(v); v += list(pv); uv += list(puv); f += [tuple(i + off for i in face) for face in pf]
    return v, f, uv


def material(name, rgb, rough=0.5, metal=0.0, alpha=1.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        m.blend_method = 'BLEND' if hasattr(m, "blend_method") else None
    m.diffuse_color = (*rgb, 1.0)
    return m


def rounded_rect(w, h, n=24, e=2 / 6.0):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def oval(w, h, n=24):
    return [(w / 2 * math.cos(2 * math.pi * k / n), h / 2 * math.sin(2 * math.pi * k / n)) for k in range(n)]


def frame_at(d):
    d = np.array(d, float); d /= np.linalg.norm(d)
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d); side /= np.linalg.norm(side)
    return d, side, np.cross(d, side)


def beam_along(p0, p1, section, stations=4, taper=None):
    p0, p1 = np.array(p0, float), np.array(p1, float)
    L = np.linalg.norm(p1 - p0)
    d, side, up = frame_at(p1 - p0)
    rings = []
    for t in np.linspace(0, 1, stations):
        c = p0 + d * L * t
        s = taper(t) if taper else 1.0
        rings.append([tuple(c + side * a * s + up * b * s) for a, b in section])
    return loft(rings)


def wire(p0, p1, r=0.012):
    return beam_along(p0, p1, oval(2 * r, 2 * r, 8), 2)


def foil_section(chord, thick, n=32):
    """NACA 00tt, leading edge at x = chord (+X), trailing edge at 0 (closed, slightly blunt TE)."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1015 * xc**4)
        pts.append((xc * chord, math.copysign(max(yt, 0.0025 / max(chord, 0.1)) * chord, math.sin(a))))
    return pts


def fillet_path(pts, radii, step=0.05):
    """2D polyline with rounded corners. Returns dense points and unit tangents."""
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
        for k in range(1, 13):
            t = k / 12
            out.append((1 - t) ** 2 * s + 2 * (1 - t) * t * b + t * t * e)
    n = max(2, int(np.linalg.norm(P[-1] - out[-1]) / step))
    out += [out[-1] + (P[-1] - out[-1]) * k / n for k in range(1, n + 1)]
    tang = []
    for i in range(len(out)):
        d = out[min(i + 1, len(out) - 1)] - out[max(i - 1, 0)]
        tang.append(d / np.linalg.norm(d))
    return out, tang


# ---------------------------------------------------------------- hull
def deck_z(x, y_off=0.0):
    w = interp(W, x)
    tt = max(-1.0, min(1.0, y_off / max(w, 1e-3)))
    return interp(SHEER, x) + interp(CROWN, x) * (1 - tt * tt) ** 0.8


def hull_section(x, side):
    """Ring from the deck centre outboard over the gunwale, down the near-vertical topside, round the U/V bottom,
    up the inboard topside and back over the crowned deck. Symmetric hull."""
    zk, zs, w = interp(KEEL, x), interp(SHEER, x), interp(W, x)
    depth = max(zs - zk, 0.004)
    crown = interp(CROWN, x) * min(1.0, depth / 0.6)
    yc = HULL_Y * side
    r = min(0.12, depth * 0.2, w * 0.4)                     # rounded deck edge
    tf = (x - X_STERN) / LOA
    a = 3.4 + (1.25 - 3.4) * max(0.0, tf - 0.35) / 0.65     # boxy U section aft, deep V entry forward
    zt = zs - r
    hd = max(zt - zk, 0.002)

    def half(u):
        return w * (1.0 - u ** a) ** 0.62 * (1.0 - 0.05 * u)

    pts, deck = [], []
    n_side, n_fil = 18, 4
    for k in range(n_side):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc + half(u), zt - hd * u)); deck.append(False)
    pts.append((x, yc, zk)); deck.append(False)
    for k in range(n_side - 1, -1, -1):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc - half(u), zt - hd * u)); deck.append(False)
    for k in range(1, n_fil + 1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc - (w - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    nd = N_RING - len(pts) - n_fil
    for k in range(1, nd + 1):
        t = k / (nd + 1)
        y = -(w - r) + 2 * (w - r) * t
        tt = 2 * t - 1
        pts.append((x, yc + y, zs + crown * (1 - tt * tt) ** 0.8)); deck.append(True)
    for k in range(n_fil, 0, -1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc + (w - r + r * math.cos(th)), zt + r * math.sin(th))); deck.append(k == n_fil)
    assert len(pts) == N_RING, len(pts)
    if side < 0:
        pts = pts[::-1]; deck = deck[::-1]
    return pts, deck


def station_xs():
    t = np.linspace(0, 1, 70)
    s = 0.5 * (0.5 - 0.5 * np.cos(np.pi * t)) + 0.5 * t
    main = X_STERN + (10.5 - X_STERN) * s
    stem = np.linspace(10.5, X_BOW, 18)[1:]
    return np.concatenate([main, stem])


def cockpit_cutter(side, mats):
    """Solid that is subtracted from the hull: the continuous crew trench (sole follows the sheer)."""
    xa, xf, hw, dep = COCKPIT
    rings, xs = [], np.linspace(xa, xf, 40)
    for x in xs:
        e = min(x - xa, xf - x) / 0.35                        # rounded trench ends in plan
        s = 1.0 if e >= 1 else math.sqrt(max(0.02, 1 - (1 - e) ** 2))
        z0, z1 = deck_z(x) - dep, deck_z(x) + 0.6
        ring = []
        for a, b in rounded_rect(2 * hw * s, 1.0, 24, e=0.25):
            ring.append((x, HULL_Y * side + a, z0 + (b + 0.5) * (z1 - z0)))
        rings.append(ring)
    v, f, uv, _ = loft(rings)
    return new_obj("cutter", v, f, uv, [mats["cockpit"]], smooth=False)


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
        for face, j in zip(f, fv):
            if j >= 0 and (deckflags[j] or deckflags[(j + 1) % N_RING]):
                all_mi.append(2)
            else:
                c = np.mean([v[i] for i in face], axis=0)
                all_mi.append(1 if c[0] > 8.0 else 0)   # red bow panel, cut on a station line
    hull = new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["bow"], mats["deck"], mats["cockpit"]],
                   all_mi, parent=parent)
    for side in (1, -1):
        cut = cockpit_cutter(side, mats)
        mod = hull.modifiers.new("trench", 'BOOLEAN')
        mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cut
        if hasattr(mod, "material_mode"):
            mod.material_mode = 'TRANSFER'
        with bpy.context.temp_override(object=hull, active_object=hull, selected_objects=[hull]):
            bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.data.objects.remove(cut, do_unlink=True)
    for p in hull.data.polygons:                              # crisp trench walls, smooth hull
        if hull.data.materials[p.material_index].name == "Cockpit_Carbon":
            p.use_smooth = False
    return hull


# ---------------------------------------------------------------- platform
def beam_z(x, y, centre_z, end_drop):
    """Arched beam centreline height."""
    t = abs(y) / HULL_Y
    return centre_z - end_drop * t ** 2


def aero_section(chord, height, n=28):
    """Faired beam section: rounded nose forward (+X), tapering tail aft. Returns (x, z) pairs."""
    pts = foil_section(chord, 1.0, n)            # thickness scaled below
    raw = [(a - chord * 0.45, b) for a, b in pts]
    mx = max(abs(b) for _, b in raw)
    return [(a, b * height / (2 * mx)) for a, b in raw]


def build_crossbeam(bx, centre_z, end_z, chord_c, h_c, chord_e, h_e, n_st=41):
    rings = []
    ye = HULL_Y - 0.10                                        # ends sunk into the hull, past the inboard topside
    for k in range(n_st):
        y = -ye + 2 * ye * k / (n_st - 1)
        t = abs(y) / HULL_Y
        z = centre_z + (end_z - centre_z) * t ** 2
        ch = chord_c + (chord_e - chord_c) * t ** 1.5
        hh = h_c + (h_e - h_c) * t ** 1.5
        # flared landing collar where the beam meets the inboard topside
        yin = HULL_Y - interp(W, bx) * 0.98
        dist = abs(abs(y) - yin)
        flare = 1.0 + 0.32 * max(0.0, 1 - dist / 0.55) ** 2 if abs(y) <= yin + 0.05 else 1.32
        rings.append([(bx + a * flare, y, z + b * flare) for a, b in aero_section(ch, hh)])
    return loft(rings)


def build_frame(mats, parent):
    parts = []
    fz_end = deck_z(FRONT_BEAM_X) - 0.32
    parts.append(build_crossbeam(FRONT_BEAM_X, 1.70, fz_end, 1.85, 0.86, 1.35, 0.60))
    rz_end = deck_z(REAR_BEAM_X) - 0.22
    parts.append(build_crossbeam(REAR_BEAM_X, rz_end + 0.18, rz_end, 0.95, 0.46, 0.85, 0.42))
    # wing pod: streamlined nacelle around the front beam centre carrying the wing step
    rings = []
    xs = np.linspace(-2.1, 3.1, 30)
    for x in xs:
        t = (x + 2.1) / 5.2
        r = math.sin(math.pi * t ** 0.85) ** 0.75
        w, h = 0.95 * r + 0.02, 0.92 * r + 0.02
        zc = 1.74 + 0.10 * (t - 0.5)
        rings.append([(x, a, zc + b) for a, b in rounded_rect(w, h, 28, e=0.75)])
    parts.append(loft(rings))
    # dolphin striker: deep faired post under the pod, rods (Y-span) to the beam landings
    post_top, post_bot = (FRONT_BEAM_X - 0.1, 0, 1.40), (FRONT_BEAM_X - 0.1, 0, 0.35)
    parts.append(beam_along(post_top, post_bot, [(a, b) for a, b in aero_section(0.55, 0.12)], 3))
    for s in (1, -1):
        land = (FRONT_BEAM_X - 0.1, s * (HULL_Y - interp(W, FRONT_BEAM_X) - 0.30), fz_end - 0.22)
        parts.append(beam_along(post_bot, land, oval(0.07, 0.07, 10), 2))
    # bowsprit: from the pod nose to the gennaker tack ~1.6 m past the bows (rule: cross structure <= 26.2 m)
    parts.append(beam_along((3.0, 0, 1.80), (SPRIT_TIP_X, 0, 2.05), oval(0.22, 0.22, 16), 8,
                            taper=lambda t: 1.0 - 0.45 * t))
    v, f, uv = merge(parts)
    return new_obj("Frame", v, f, uv, [mats["hardware"]], parent=parent)


def build_trampoline(mats, parent):
    nx, ny = 24, 40
    x0, x1 = REAR_BEAM_X + 0.40, FRONT_BEAM_X - 0.85
    verts, uvs, faces = [], [], []
    for i in range(nx + 1):
        u = i / nx
        x = x0 + (x1 - x0) * u
        yi = HULL_Y - interp(W, x) * 0.97
        ze = deck_z(x) - 0.22
        for j in range(ny + 1):
            v = j / ny
            y = -yi + 2 * yi * v
            sag = 0.10 * math.sin(math.pi * u) * math.sin(math.pi * v)
            verts.append((x, y, ze - sag)); uvs.append((u * 8, v * 30))
    for i in range(nx):
        for j in range(ny):
            a = i * (ny + 1) + j
            faces.append((a, a + ny + 1, a + ny + 2, a + 1))
    return new_obj("Trampoline", verts, faces, uvs, [mats["net"]], parent=parent)


def build_deck_fittings(mats, parent):
    xa, xf, hw, dep = COCKPIT
    parts_c, parts_h = [], []
    for side in (1, -1):
        yc = HULL_Y * side
        # grinding pedestals on the trench sole, two handles each
        for px in (-2.4, -3.7, -5.0, -6.3):
            zs = deck_z(px) - dep
            parts_c.append(beam_along((px, yc, zs), (px, yc, zs + 0.80), oval(0.20, 0.20, 16), 3,
                                      taper=lambda t: 1.0 - 0.35 * t))
            parts_c.append(beam_along((px, yc - 0.13, zs + 0.86), (px, yc + 0.13, zs + 0.86), oval(0.14, 0.14, 14), 2))
            for s2 in (1, -1):
                hub = (px, yc + s2 * 0.15, zs + 0.86)
                tip = (px + 0.22, yc + s2 * 0.15, zs + 1.02)
                parts_h.append(beam_along(hub, tip, oval(0.035, 0.035, 8), 2))
                parts_h.append(beam_along(tip, (tip[0], tip[1] + s2 * 0.12, tip[2]), oval(0.04, 0.04, 8), 2))
        # helm wheel on the inboard trench wall, axle athwartships
        hx = -8.7
        zs = deck_z(hx) - dep
        hub = np.array([hx, yc - side * (hw - 0.02), zs + 0.80])
        ring = []
        for k in range(33):
            a = 2 * math.pi * k / 32
            ring.append(hub + np.array([0.36 * math.cos(a), side * 0.18, 0.36 * math.sin(a)]))
        for k in range(32):
            parts_c.append(beam_along(ring[k], ring[k + 1], oval(0.04, 0.04, 8), 2))
        for k in range(0, 32, 8):
            parts_c.append(beam_along(hub + np.array([0, side * 0.18, 0]), ring[k], oval(0.03, 0.03, 8), 2))
        parts_c.append(beam_along(hub, hub + np.array([0, side * 0.18, 0]), oval(0.08, 0.08, 10), 2))
        # daggerboard trunk fairing on deck and the foredeck hatch
        bz = deck_z(BOARD_X, -side * BOARD_DY * side)
        by = yc - side * BOARD_DY
        parts_c.append(beam_along((BOARD_X - 0.55, by, bz - 0.05), (BOARD_X + 0.55, by, bz - 0.05),
                                  rounded_rect(0.40, 0.30, 24, e=0.5), 12, taper=lambda t: 0.55 + 0.45 * math.sin(math.pi * t)))
        hz = deck_z(6.4)
        parts_c.append(beam_along((6.0, yc, hz - 0.03), (6.8, yc, hz - 0.03), rounded_rect(0.62, 0.08, 20, e=0.4), 2))
        # mainsheet/wing-control winch drum and jib car track on the inboard deck edge
        for wx in (-1.9, -7.4):
            wz = deck_z(wx, -0.5)
            parts_h.append(beam_along((wx, yc - side * 0.50, wz - 0.05), (wx, yc - side * 0.50, wz + 0.22),
                                      oval(0.22, 0.22, 16), 2, taper=lambda t: 1.0 - 0.15 * t))
        tz0, tz1 = deck_z(2.4, -0.55), deck_z(4.6, -0.55)
        parts_h.append(beam_along((2.4, yc - side * 0.55, tz0 + 0.01), (4.6, yc - side * 0.55, tz1 + 0.01),
                                  rounded_rect(0.07, 0.04, 12), 2))
        # chainplate tang for the shroud
        cx, cy = -2.6, yc + side * 0.42
        cz = deck_z(cx, side * 0.42 * side)
        parts_h.append(beam_along((cx, cy, cz - 0.04), (cx, cy, cz + 0.14), rounded_rect(0.16, 0.05, 12), 2,
                                  taper=lambda t: 1.0 - 0.5 * t))
    v, f, uv = merge(parts_c)
    mi = [0] * len(f)
    v2, f2, uv2 = merge(parts_h)
    off = len(v); v += v2; uv += uv2; f += [tuple(i + off for i in fc) for fc in f2]; mi += [1] * len(f2)
    return new_obj("Deck_Fittings", v, f, uv, [mats["cockpit"], mats["hardware"]], mi, parent=parent)


# ---------------------------------------------------------------- wing
def wing_geom(h):
    """Chord layout at local height h (0..WING_SPAN) above the wing foot. Local frame: +X forward, axis at x 0."""
    t = h / WING_SPAN
    c = C_ROOT + (C_TIP - C_ROOT) * t
    cm = 0.57 * c
    x_le = 0.20 * cm
    x_te = x_le - cm
    cf = 0.41 * c
    xf_le = x_te + 0.012 * c
    return c, cm, x_le, x_te, cf, xf_le


def build_wing(mats, parent):
    parts, mi = [], []
    rings, hs = [], np.linspace(0, WING_SPAN, 48)
    for h in hs:
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        top = h > WING_SPAN - 0.01
        rings.append([(x_te + a, b, WING_FOOT + h) for a, b in foil_section(cm, 0.19, 40)])
    v, f, uv, fv = loft(rings)
    zc = [np.mean([v[i][2] for i in face]) for face in f]
    mi = [1 if z > WING_FOOT + 0.85 * WING_SPAN else 0 for z in zc]
    # base: control quadrant drum under the main element, on the rotation axis
    dv, df, duv, _ = beam_along((0, 0, -0.02), (0, 0, WING_FOOT + 0.05), oval(1.1, 0.70, 24), 3,
                                taper=lambda t: 1.0 - 0.15 * t)
    v2, f2, uv2 = merge([(v, f, uv), (dv, df, duv)])
    mi += [2] * len(df)
    me_obj = new_obj("Pivot_Mast", v2, f2, uv2, [mats["wing"], mats["wing_tip"], mats["hardware"]], mi, parent=parent)
    me_obj.location = (PIVOT_X, 0, PIVOT_Z)
    me_obj.rotation_euler = (0, -WING_RAKE, 0)
    # flaps: three segments that twist about their hinge line (straight, since the taper is linear)
    hinge = lambda h: Vector((wing_geom(h)[5] - 0.10 * wing_geom(h)[4], 0, WING_FOOT + h))
    splits = [(0.0, 0.355), (0.365, 0.695), (0.705, 0.985)]
    for name, (t0, t1) in zip(("Mast_Flap_Lower", "Mast_Flap_Mid", "Mast_Flap_Upper"), splits):
        h0, h1 = t0 * WING_SPAN, t1 * WING_SPAN
        o, e = hinge(h0), hinge(h1)
        d = (e - o).normalized()
        rot = Vector((0, 0, 1)).rotation_difference(d).to_matrix().to_4x4()
        inv = (Matrix.Translation(o) @ rot).inverted()
        rings = []
        for h in np.linspace(h0, h1, 16):
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            ring = []
            for a, b in foil_section(cf, 0.13, 32):
                ring.append(tuple(inv @ Vector((xf_le - cf + a, b, WING_FOOT + h))))
            rings.append(ring)
        fv_, ff_, fuv_, _ = loft(rings)
        zc = [np.mean([(Matrix.Translation(o) @ rot @ Vector(fv_[i]))[2] for i in face]) for face in ff_]
        fmi = [1 if z > WING_FOOT + 0.85 * WING_SPAN else 0 for z in zc]
        flap = new_obj(name, fv_, ff_, fuv_, [mats["wing"], mats["wing_tip"]], fmi, parent=me_obj)
        flap.matrix_parent_inverse = Matrix.Identity(4)
        flap.location = o
        flap.rotation_mode = 'QUATERNION'
        flap.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d)
    return me_obj


def wing_point(h_local):
    """World position of a point on the wing rotation axis at local height h_local above the pivot."""
    return np.array([PIVOT_X - h_local * math.sin(WING_RAKE), 0.0, PIVOT_Z + h_local * math.cos(WING_RAKE)])


def build_rig_wires(mats, parent):
    parts = []
    hound = wing_point(28.0)
    for s in (1, -1):
        cx, cy = -2.6, s * (HULL_Y + 0.42)
        parts.append(wire(hound, (cx, cy, deck_z(cx, 0.42) + 0.12), 0.016))
    fs = wing_point(34.2)
    tx = 10.9
    tz = 1.80 + (2.05 - 1.80) * (tx - 3.0) / (SPRIT_TIP_X - 3.0)
    parts.append(wire(fs, (tx, 0, tz + 0.06), 0.018))
    # sprit bridles to the stem heads and a bobstay to the dolphin striker foot
    tip = (SPRIT_TIP_X - 0.05, 0, 2.05)
    for s in (1, -1):
        parts.append(wire(tip, (X_STEM_TOP - 0.15, s * HULL_Y, deck_z(X_STEM_TOP - 0.15) + 0.02), 0.012))
    parts.append(wire(tip, (FRONT_BEAM_X - 0.1, 0, 0.36), 0.012))
    v, f, uv = merge(parts)
    return new_obj("Rig_Wires", v, f, uv, [mats["rigging"]], parent=parent)


# ---------------------------------------------------------------- appendages
def build_daggerboard(name, side, mats, parent):
    """L board: near-vertical shaft through the case, a generous elbow below the hull and a lifting winglet that
    points inboard and angles up like a check mark. Origin on the case top at deck, local Z = case axis."""
    z_deck = deck_z(BOARD_X, -BOARD_DY)
    y_case = side * (HULL_Y - BOARD_DY)
    tip_dz = -4.36 - z_deck                                  # elbow bottom -> 4.36 m draft (rule 4.4)
    elbow = (side * 0.10, tip_dz)                             # shaft leans 1.3 deg outboard at the bottom
    a = math.radians(11)                                     # winglet dihedral (tip up, inboard)
    arm = 2.15
    tip = (elbow[0] - side * arm * math.cos(a), elbow[1] + arm * math.sin(a))
    path, tang = fillet_path([(0.0, 0.62), elbow, tip], [0.75])
    seg = [0.0]
    for p0, p1 in zip(path[:-1], path[1:]):
        seg.append(seg[-1] + float(np.linalg.norm(p1 - p0)))
    Ltot = seg[-1]
    s_elb = 0.62 - tip_dz - 0.6
    rings, n_tip = [], 6
    for k, (p, tv, s) in enumerate(zip(path, tang, seg)):
        if s < s_elb:
            chord, th = 0.66 - 0.06 * s / s_elb, 0.17
        else:
            q = (s - s_elb) / (Ltot - s_elb)
            chord, th = 0.60 - 0.18 * q ** 1.1, 0.17 - 0.03 * q
        if k >= len(path) - n_tip:
            qq = (k - (len(path) - n_tip) + 1) / n_tip
            chord *= math.sqrt(max(1 - qq ** 2, 0.05))
        ny, nz = tv[1], -tv[0]
        rings.append([(a_ - chord * 0.45, p[0] + b * ny, p[1] + b * nz) for a_, b in foil_section(chord, th, 32)])
    bv, bf, buv, _ = loft(rings)
    hv, hf, huv, _ = beam_along((0, 0, 0.60), (0, 0, 0.72), rounded_rect(0.74, 0.16, 20), 2)   # head cap
    v, f, uv = merge([(bv, bf, buv), (hv, hf, huv)])
    mi = [0] * len(bf) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (BOARD_X, y_case, z_deck)
    ob["appendage"] = True
    print(name, "board along the foil %.2f m" % Ltot)
    return ob


def build_rudder(name, side, mats, parent):
    """T-foil rudder on a vertical stock through the hull 1.6 m forward of the transom. Origin on the stock axis at
    the waterline, steering about local Z."""
    zk = interp(KEEL, RUDDER_X)
    span = 3.25
    rings = []
    for k in range(30):
        t = k / 29
        c = 0.52 - 0.14 * t ** 1.2
        z = (zk + 0.45) - (span + 0.45 + zk) * t                 # stock runs up inside the hull
        rings.append([(0.28 * c - c + a, b, z) for a, b in foil_section(c, 0.15, 32)])
    bv, bf, buv, _ = loft(rings)
    # T elevator with fixed winglets: NACA 0013, 1.55 m span, elliptical tips, a torpedo fairing at the junction
    ez = -span + 0.04
    erings = []
    for k in range(37):
        t = -1 + 2 * k / 36
        c = 0.34 * math.sqrt(max(1 - t ** 6, 0.04))
        erings.append([(0.10 - c * 0.75 + a, 0.775 * t, ez + b) for a, b in foil_section(c, 0.13, 28)])
    ev, ef, euv, _ = loft(erings)
    prings = []
    for k in range(17):
        t = k / 16
        r = 0.075 * math.sin(math.pi * t) ** 0.6 + 0.004
        prings.append([(0.32 - 0.80 * t, a, ez + b) for a, b in oval(2 * r, 2 * r, 14)])
    pv, pf, puv, _ = loft(prings)
    v, f, uv = merge([(bv, bf, buv), (ev, ef, euv), (pv, pf, puv)])
    ob = new_obj(name, v, f, uv, [mats["foil"]], parent=parent)
    ob.location = (RUDDER_X, side * HULL_Y, 0.0)
    ob["appendage"] = True
    return ob


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Hull_Livery", (0.025, 0.025, 0.03), 0.22, coat=0.6),
        "bow": material("Bow_Red", (0.62, 0.035, 0.04), 0.3, coat=0.6),
        "deck": material("Deck_NonSkid", (0.13, 0.13, 0.14), 0.85),
        "cockpit": material("Cockpit_Carbon", (0.06, 0.06, 0.065), 0.45, 0.3),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.5),
        "net": material("Trampoline_Net", (0.05, 0.05, 0.055), 0.9),
        "foil": material("Foil_Carbon", (0.06, 0.06, 0.07), 0.3, 0.3),
        "wing": material("Wing_Livery", (0.60, 0.04, 0.05), 0.45),
        "wing_tip": material("Wing_Tip", (0.03, 0.03, 0.035), 0.4),
        "rigging": material("Rigging_PBO", (0.12, 0.12, 0.13), 0.5),
    }
    root = bpy.data.objects.new("AC72", None)
    scn.collection.objects.link(root)
    root["boatSpec"] = ('{"name": "AC72", "slug": "ac72", "type": "foiling_catamaran", "loa": 22.0, '
                        '"beam": 14.0, "waterlineOffsetY": 0.0}')
    build_hull(mats, root)
    build_frame(mats, root)
    build_trampoline(mats, root)
    build_deck_fittings(mats, root)
    build_wing(mats, root)
    build_rig_wires(mats, root)
    build_daggerboard("Pivot_Foil_Port", 1, mats, root)
    build_daggerboard("Pivot_Foil_Stbd", -1, mats, root)
    build_rudder("Pivot_Rudder_Port", 1, mats, root)
    build_rudder("Pivot_Rudder_Stbd", -1, mats, root)

    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True, export_extras=True)
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))

    dg = bpy.context.evaluated_depsgraph_get()
    def bbox(objs):
        co = [o.matrix_world @ Vector(b) for o in objs for b in o.bound_box]
        return [min(c[i] for c in co) for i in range(3)], [max(c[i] for c in co) for i in range(3)]
    meshes = [o for o in scn.objects if o.type == 'MESH']
    lo, hi = bbox([o for o in meshes if not o.name.startswith(("Pivot_Mast", "Mast_", "Rig_"))])
    print("bbox (no rig) min", [round(a, 3) for a in lo], "max", [round(a, 3) for a in hi])
    lo, hi = bbox(meshes)
    print("bbox (all) min", [round(a, 3) for a in lo], "max", [round(a, 3) for a in hi])
    for o in scn.objects:
        if o.name.startswith(("Pivot_", "Mast_Flap")):
            print("pivot", o.name, [round(a, 4) for a in o.matrix_world.translation])
    print("tris", sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons))
    # hull-only sheet: drop the wing and wires, clay colours
    for o in list(scn.objects):
        if o.name.startswith(("Mast_Flap", "Pivot_Mast", "Rig_Wires")):
            bpy.data.objects.remove(o, do_unlink=True)
    for name, rgb in (("Hull_Livery", (0.42, 0.47, 0.52)), ("Bow_Red", (0.55, 0.40, 0.40)),
                      ("Deck_NonSkid", (0.62, 0.55, 0.45)), ("Cockpit_Carbon", (0.35, 0.35, 0.38)),
                      ("Foil_Carbon", (0.55, 0.42, 0.40)), ("Hardware_Carbon", (0.30, 0.32, 0.36)),
                      ("Trampoline_Net", (0.25, 0.25, 0.27))):
        m = bpy.data.materials[name]
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
        m.node_tree.nodes["Principled BSDF"].inputs["Coat Weight"].default_value = 0.0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
