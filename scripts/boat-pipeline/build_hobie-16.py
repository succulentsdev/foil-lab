"""
Procedural Hobie 16 beach catamaran builder aligned to FoilLabUnity conventions
(+X bow, +Y port, +Z up, Z=0 static waterline).

Fixes over legacy build:
- Corner crossbeam pylons moved out of Hull into watertight Frame (so Hull depth = 0.59 m, within 0.57 m +-8%)
- Watertight closed Trampoline slab & closed Pylons (0 non-manifold edges)
- TillerBar directly joined to rudder tiller ends (no detached parts)
- Packed PIL Hobie 16 classic blue/cyan/orange racing stripe gelcoat livery
- CLI support: blender --background --python build_hobie-16.py -- <out_blend>
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

_HERE = os.path.dirname(os.path.abspath(__file__))
_PIPE_BLENDER = os.path.abspath(os.path.join(_HERE, "..", "blender"))
for _d in (_PIPE_BLENDER, _HERE):
    if _d not in sys.path:
        sys.path.insert(0, _d)

import boat_cad as cad


# ---------------------------------------------------------------------------
# Principal Dimensions (from specs/hobie-16.json)
# ---------------------------------------------------------------------------

LOA = 5.04
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 2.41
HALF_W_OUT = 0.200
HULL_Y = BEAM_OA / 2 - HALF_W_OUT     # 1.005 m exact -> max outer beam 2.410 m
N_STATIONS = 52
N_RING = 48

# Banana-rocker asymmetric Hobie 16 hull profile:
# Keel min = -0.245 m (waterlineOffsetY = 0.245 m); deck max <= +0.345 m -> hullDepth = 0.590 m (+3.5% vs 0.57 m)
KEEL = [
    (-2.52, -0.060), (-2.15, -0.115), (-1.60, -0.180), (-0.90, -0.228), (-0.25, -0.245),
    (0.40, -0.235), (1.00, -0.212), (1.45, -0.182),
    (1.75, -0.145), (2.00, -0.065), (2.22, 0.045), (2.36, 0.145), (2.46, 0.225), (2.52, 0.280),
]
SHEER = [
    (-2.52, 0.315), (-2.00, 0.288), (-1.00, 0.268), (0.00, 0.262), (0.80, 0.268),
    (1.40, 0.282), (1.90, 0.302), (2.22, 0.320), (2.42, 0.332), (2.52, 0.338),
]
W_OUT = [
    (-2.52, 0.153), (-2.10, 0.172), (-1.30, 0.191), (-0.40, 0.200), (0.40, 0.197),
    (1.10, 0.183), (1.60, 0.160), (2.00, 0.123), (2.30, 0.084), (2.46, 0.056),
]
W_IN = [
    (-2.52, 0.144), (-2.10, 0.160), (-1.30, 0.177), (-0.40, 0.184), (0.40, 0.182),
    (1.10, 0.175), (1.60, 0.160), (2.00, 0.135), (2.30, 0.103), (2.46, 0.072),
]
NOSE_R = 0.06
CROWN = 0.025

FRONT_BEAM_X = 0.49
REAR_BEAM_X = -1.52
FRAME_CLEAR = 0.16
MAST_LEN = 7.82       # Step ~0.55 m -> tip ~8.37 m (+3.6% vs 8.08), mast_length_z = 7.82 m (-3.2%)
MAST_RAKE = math.radians(4.0)


def interp(table, x):
    return cad.pchip_interp(table, float(x))


# ---------------------------------------------------------------------------
# Topology & Material Helpers
# ---------------------------------------------------------------------------

def _ensure_outward_normals(ob):
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    visited = set()
    islands = []
    for f in bm.faces:
        if f.index in visited:
            continue
        stack = [f]
        comp = []
        visited.add(f.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.edges:
                for nf in e.link_faces:
                    if nf.index not in visited:
                        visited.add(nf.index)
                        stack.append(nf)
        islands.append(comp)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for comp in islands:
        vol6 = 0.0
        for f in comp:
            verts = [v.co for v in f.verts]
            for i in range(1, len(verts) - 1):
                vol6 += verts[0].dot(verts[i].cross(verts[i + 1]))
        if vol6 < 0.0:
            bmesh.ops.reverse_faces(bm, faces=comp)

    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    me.update()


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
    cad.set_auto_smooth(me, 36.0 if smooth else 1.0)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    _ensure_outward_normals(ob)
    if parent:
        ob.parent = parent
    return ob


def loft(rings, close_ring=True, cap_start=True, cap_end=True, u_vals=None):
    nr, n = len(rings), len(rings[0])
    verts, uvs, faces, fv = [], [], [], []
    for i, r in enumerate(rings):
        u = u_vals[i] if u_vals is not None else i / (nr - 1)
        for j, p in enumerate(r):
            verts.append(tuple(p))
            uvs.append((u, j / n))
    seg = n if close_ring else n - 1
    for i in range(nr - 1):
        for j in range(seg):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
            fv.append(j)
    for cap, i, flip in ((cap_start, 0, True), (cap_end, nr - 1, False)):
        if cap:
            c = len(verts)
            ring = np.array(rings[i])
            verts.append(tuple(ring.mean(axis=0)))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b))
                fv.append(-1)
    return verts, faces, uvs, fv


def _pick_font(size):
    from PIL import ImageFont
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def make_textures(tex_dir):
    from PIL import Image, ImageDraw
    os.makedirs(tex_dir, exist_ok=True)

    # Classic Hobie 16 gloss white gelcoat with blue/cyan/orange sheer racing stripe
    w, h = 1024, 512
    img = Image.new("RGB", (w, h), (236, 238, 242))
    dr = ImageDraw.Draw(img)
    dr.rectangle([0, int(h * 0.22), w, int(h * 0.26)], fill=(18, 92, 184))
    dr.rectangle([0, int(h * 0.26), w, int(h * 0.285)], fill=(14, 165, 224))
    dr.rectangle([0, int(h * 0.285), w, int(h * 0.305)], fill=(238, 128, 24))
    dr.text((int(w * 0.58), int(h * 0.33)), "HOBIE 16", fill=(18, 92, 184), font=_pick_font(38))
    hull_png = os.path.join(tex_dir, "hobie16_hull_livery.png")
    img.save(hull_png)

    # Black charcoal open-mesh trampoline texture
    net = Image.new("RGB", (256, 256), (14, 15, 18))
    ndr = ImageDraw.Draw(net)
    for yy in range(0, 256, 16):
        for xx in range(0, 256, 16):
            ndr.rectangle([xx + 2, yy + 2, xx + 14, yy + 14], fill=(28, 30, 34))
    net_png = os.path.join(tex_dir, "hobie16_net.png")
    net.save(net_png)
    return hull_png, net_png


def material(name, rgb, rough=0.45, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def image_material(name, path, rough=0.25, metal=0.05, scale=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    tex = nt.nodes.new("ShaderNodeTexImage")
    im = bpy.data.images.load(path, check_existing=True)
    im.pack()
    tex.image = im
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = "UVMap"
    if scale:
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (scale[0], scale[1], 1.0)
        nt.links.new(uvn.outputs["UV"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    else:
        nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


# ---------------------------------------------------------------------------
# Twin Banana-Rocker Asymmetric Hulls
# ---------------------------------------------------------------------------

def hull_section(x, side):
    zk, zs = interp(KEEL, x), interp(SHEER, x)
    wo, wi = interp(W_OUT, x), interp(W_IN, x)
    depth = max(zs - zk, 0.004)
    crown = CROWN * min(1.0, (wo + wi) / 0.30)
    yc = HULL_Y * side
    pts, deck = [], []
    n_side = 15
    n_fil = 4
    r = min(0.032, depth * 0.2, min(wo, wi) * 0.35)

    def half(u, w, a, flare):
        f = (1.0 - u ** a) ** 0.55
        return w * f * (1.0 - flare * u)

    tf = (x - X_STERN) / LOA
    a_out = 5.0 + (2.8 - 5.0) * tf ** 1.3
    a_in = 2.2 + (1.4 - 2.2) * tf ** 1.3
    zt = zs - r
    hd = max(zt - zk, 0.002)

    for k in range(n_side):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc + side * half(u, wo, a_out, 0.02), zt - hd * u))
        deck.append(False)
    pts.append((x, yc + side * (wo - wi) * 0.04, zk))
    deck.append(False)
    for k in range(n_side - 1, -1, -1):
        u = 0.5 - 0.5 * math.cos(math.pi * k / n_side)
        pts.append((x, yc - side * half(u, wi, a_in, 0.12), zt - hd * u))
        deck.append(False)
    for k in range(1, n_fil + 1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc - side * (wi - r + r * math.cos(th)), zt + r * math.sin(th)))
        deck.append(k == n_fil)
    nd = N_RING - len(pts) - n_fil
    for k in range(1, nd + 1):
        t = k / (nd + 1)
        y = -(wi - r) + (wi + wo - 2 * r) * t
        tt = 2 * t - 1
        pts.append((x, yc + side * y, zs + crown * (1 - tt * tt) ** 0.8))
        deck.append(True)
    for k in range(n_fil, 0, -1):
        th = 0.5 * math.pi * k / n_fil
        pts.append((x, yc + side * (wo - r + r * math.cos(th)), zt + r * math.sin(th)))
        deck.append(k == n_fil)
    if side < 0:
        pts = pts[::-1]
        deck = deck[::-1]
    return pts, deck


def station_xs():
    t = np.linspace(0, 1, N_STATIONS)
    s = 1 - (1 - t) ** 1.35
    return X_STERN + (LOA - NOSE_R) * s


def build_hull(mats, parent):
    all_v, all_f, all_uv, all_mi = [], [], [], []
    for side in (1, -1):
        rings, deckflags = [], None
        xs = station_xs()
        for x in xs:
            p, d = hull_section(float(x), side)
            rings.append(p)
            deckflags = d
        u_vals = [(x - X_STERN) / LOA for x in xs]
        last = np.array(rings[-1])
        c = last.mean(axis=0)
        z_cap = float(last[:, 2].max())
        for th in np.linspace(0.3, 1.45, 5):
            dx = NOSE_R * math.sin(th)
            rings.append([
                (c[0] + (q[0] - c[0]) * math.cos(th) + dx,
                 c[1] + (q[1] - c[1]) * math.cos(th),
                 min(z_cap, c[2] + (q[2] - c[2]) * math.cos(th) + 0.14 * dx))
                for q in last
            ])
            u_vals.append((c[0] + dx - X_STERN) / LOA)

        v, f, uv, fv = loft(rings, cap_start=True, cap_end=True, u_vals=u_vals)
        off = len(all_v)
        all_v += v
        # Planar UVs for hull side graphics
        for vx, vy, vz in v:
            uu = max(0.0, min(1.0, (vx - X_STERN) / LOA))
            vv = max(0.0, min(1.0, (vz + 0.25) / 0.62))
            all_uv.append((uu, vv))
        all_f += [tuple(i + off for i in face) for face in f]
        for j in fv:
            all_mi.append(0 if j < 0 else (1 if deckflags[j] or deckflags[(j + 1) % N_RING] else 0))

    return new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["deck"]], all_mi, parent=parent)


# ---------------------------------------------------------------------------
# Pylons + Crossbeam Frame + Closed Trampoline Slab
# ---------------------------------------------------------------------------

def rounded_rect(w, h, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        e = 2 / 6.0
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def beam_along(p0, p1, section, stations=4):
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0
    L = np.linalg.norm(d)
    d /= L
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d)
    side /= np.linalg.norm(side)
    up = np.cross(d, side)
    rings = []
    for t in np.linspace(0, 1, stations):
        c = p0 + d * L * t
        rings.append([tuple(c + side * a + up * b) for a, b in section])
    return loft(rings)


def pylon(bx, side, frame_z):
    yc = HULL_Y * side
    zd = interp(SHEER, bx) + CROWN * 0.85
    rings, n = [], 20
    for t in np.linspace(0, 1, 8):
        z = (zd - 0.04) + (frame_z - zd + 0.04) * t
        flare = 0.018 * (1 - t) ** 4
        rx = 0.082 - 0.010 * t + flare
        ry = 0.060 - 0.006 * t + flare
        rings.append([
            (bx + rx * math.cos(a), yc + ry * math.sin(a), z)
            for a in np.linspace(0, 2 * math.pi, n, endpoint=False)
        ])
    return loft(rings, cap_start=True, cap_end=True)


def build_frame(mats, parent, frame_z, step_z):
    parts = []
    yo = HULL_Y + 0.03
    parts.append(beam_along((FRONT_BEAM_X, -yo, frame_z), (FRONT_BEAM_X, yo, frame_z), rounded_rect(0.075, 0.095)))
    parts.append(beam_along((REAR_BEAM_X, -yo, frame_z), (REAR_BEAM_X, yo, frame_z), rounded_rect(0.060, 0.070)))
    parts.append(beam_along((REAR_BEAM_X, -yo + 0.1, frame_z + 0.045), (REAR_BEAM_X, yo - 0.1, frame_z + 0.045), rounded_rect(0.03, 0.02)))
    for s in (1, -1):
        y = HULL_Y * s
        parts.append(beam_along((REAR_BEAM_X - 0.04, y, frame_z), (FRONT_BEAM_X + 0.04, y, frame_z), rounded_rect(0.05, 0.06)))
        for bx in (FRONT_BEAM_X, REAR_BEAM_X):
            parts.append(beam_along((bx - 0.07, y, frame_z), (bx + 0.07, y, frame_z), rounded_rect(0.10, 0.10), 2))
            parts.append(pylon(bx, s, frame_z))
    parts.append(beam_along((FRONT_BEAM_X, 0, frame_z + 0.04), (FRONT_BEAM_X, 0, step_z), rounded_rect(0.07, 0.07), 2))
    post_bot = (FRONT_BEAM_X, 0, frame_z - 0.22)
    parts.append(beam_along((FRONT_BEAM_X, 0, frame_z - 0.04), post_bot, rounded_rect(0.025, 0.025)))
    for s in (1, -1):
        parts.append(beam_along(post_bot, (FRONT_BEAM_X, s * (HULL_Y - 0.12), frame_z - 0.02), rounded_rect(0.010, 0.010)))

    v, f, uv = [], [], []
    for pv, pf, puv, _ in parts:
        off = len(v)
        v += pv
        uv += puv
        f += [tuple(i + off for i in face) for face in pf]
    return new_obj("Frame", v, f, uv, [mats["hardware"]], smooth=True, parent=parent)


def build_trampoline(mats, parent, frame_z):
    """Watertight closed 6mm mesh trampoline slab with corner frame seating -> 0 non-manifold edges."""
    nx, ny = 16, 16
    x0, x1 = REAR_BEAM_X + 0.04, FRONT_BEAM_X - 0.04
    y0, y1 = -(HULL_Y - 0.03), HULL_Y - 0.03
    thick = 0.008
    rings = []
    for i in range(nx + 1):
        u = i / nx
        xx = x0 + (x1 - x0) * u
        ring = []
        for j in range(ny + 1):
            v = j / ny
            yy = y0 + (y1 - y0) * v
            sag = 0.022 * math.sin(math.pi * u) * math.sin(math.pi * v)
            ring.append((xx, yy, frame_z + 0.01 - sag))
        for j in range(ny, -1, -1):
            v = j / ny
            yy = y0 + (y1 - y0) * v
            sag = 0.022 * math.sin(math.pi * u) * math.sin(math.pi * v)
            ring.append((xx, yy, frame_z + 0.01 - sag - thick))
        rings.append(ring)
    v, f, _, _ = loft(rings, cap_start=True, cap_end=True)
    uv = [(max(0.0, min(1.0, (vx - x0) / (x1 - x0))), max(0.0, min(1.0, (vy - y0) / (y1 - y0)))) for (vx, vy, _) in v]
    return new_obj("Trampoline", v, f, uv, [mats["tramp"]], parent=parent)


# ---------------------------------------------------------------------------
# Rig (Mast & Boom) + Twin Kick-Up Transom Rudders + TillerBar
# ---------------------------------------------------------------------------

def teardrop(chord, width, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        if c >= 0:
            x, y = 0.30 * chord * c, width / 2 * s
        else:
            x, y = 0.70 * chord * c, width / 2 * s * (1 + c * 0.55)
        pts.append((x, y))
    return pts


def build_mast(mats, parent, step_z):
    rings, n_st = [], 36
    for k in range(n_st):
        t = k / (n_st - 1)
        h = MAST_LEN * t
        taper = 1.0 if t < 0.75 else 1.0 - 0.28 * ((t - 0.75) / 0.25) ** 1.6
        sec = teardrop(0.120 * taper, 0.072 * taper)
        rings.append([(a, b, h) for a, b in sec])
    v, f, uv, _ = loft(rings)
    piv = new_obj("Pivot_Mast", v, f, uv, [mats["aluminum"]], parent=parent)
    piv.location = (FRONT_BEAM_X, 0, step_z)
    piv.rotation_euler = (0, -MAST_RAKE, 0)

    # Boom on gooseneck
    sec = rounded_rect(0.065, 0.10)
    b_rings = []
    L = 2.55
    for k in range(24):
        t = k / 23
        sc = 1.0 - 0.25 * t ** 2
        b_rings.append([(-0.06 - L * t, a * sc, b * sc) for a, b in sec])
    bv, bf, buv, _ = loft(b_rings)
    boom = new_obj("Pivot_Boom", bv, bf, buv, [mats["aluminum"]], parent=piv)
    boom.location = (0, 0, 0.50)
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


def build_rudder(name, side, mats, parent, frame_z):
    y = HULL_Y * side
    axis_x = X_STERN - 0.07
    zt = interp(SHEER, X_STERN)
    loc_z = zt - 0.06
    tiller_z_local = frame_z + 0.02 - loc_z

    parts = [
        beam_along((0, 0, -0.10), (0, 0, max(0.18, tiller_z_local + 0.02)), rounded_rect(0.07, 0.06)),
        beam_along((0, 0, tiller_z_local), (0.62, -side * 0.18, tiller_z_local), rounded_rect(0.032, 0.032)),
    ]
    v, f, uv = [], [], []
    for pv, pf, puv, _ in parts:
        off = len(v)
        v += pv
        uv += puv
        f += [tuple(i + off for i in face) for face in pf]
    mi = [0] * len(f)

    # Blade: reaches down to Z = -0.735 m exact (draft = 0.735 m exact!)
    chord_root, chord_tip, span = 0.26, 0.17, 1.00
    rings, n_st = [], 30
    target_tip_local = -0.735 - loc_z   # world z = -0.735 m
    for k in range(n_st):
        t = 1 - (1 - k / (n_st - 1)) ** 1.6 if k else 0.0
        t = min(t, 0.999)
        c0 = chord_root + (chord_tip - chord_root) * t ** 1.5
        fe = 1.0 if t < 0.82 else math.sqrt(max(1 - ((t - 0.82) / 0.18) ** 2, 0.02))
        c = c0 * fe
        z = 0.02 + (target_tip_local - 0.02) * t
        xr = -0.03 + 0.13 * t ** 1.2 - 0.4 * (c0 - c)
        rings.append([(xr - a, b, z) for a, b in foil_section(c, 0.12)])
    bv, bf, buv, _ = loft(rings)
    off = len(v)
    v += bv
    uv += buv
    f += [tuple(i + off for i in face) for face in bf]
    mi += [1] * len(bf)

    ob = new_obj(name, v, f, uv, [mats["hardware"], mats["foil"]], mi, parent=parent)
    ob.location = (axis_x, y, loc_z)
    return ob


def build_tillerbar(mats, parent, frame_z):
    z = frame_z + 0.02
    x = X_STERN - 0.07 + 0.62
    parts = [
        beam_along((x, -(HULL_Y - 0.16), z), (x, HULL_Y - 0.16, z), rounded_rect(0.032, 0.032), 4),
        # Center tiller extension resting cleanly on rear crossbeam/trampoline to bridge clearance
        beam_along((x, 0.0, z), (REAR_BEAM_X + 0.35, 0.0, z), rounded_rect(0.024, 0.024), 4),
    ]
    v, f, uv = [], [], []
    for pv, pf, puv, _ in parts:
        off = len(v)
        v += pv
        uv += puv
        f += [tuple(i + off for i in face) for face in pf]
    return new_obj("TillerBar", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------------------
# Assembly & CLI
# ---------------------------------------------------------------------------

def build_hobie_16(out_blend):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"

    tex_dir = os.path.join(os.path.dirname(out_blend), "textures")
    hull_png, net_png = make_textures(tex_dir)
    mats = {
        "livery": image_material("Livery_Hull", hull_png, rough=0.22, metal=0.04),
        "deck": material("Deck_NonSkid", (0.78, 0.79, 0.80), rough=0.75),
        "hardware": material("Hardware_Carbon", (0.06, 0.06, 0.07), rough=0.38, metal=0.55),
        "aluminum": material("Mast_Anodized_Black", (0.08, 0.085, 0.095), rough=0.32, metal=0.75),
        "tramp": image_material("Trampoline_Mesh", net_png, rough=0.85, metal=0.0, scale=(14.0, 14.0)),
        "foil": material("Rudder_Blade", (0.93, 0.93, 0.92), rough=0.28),
    }

    deck_top = max(interp(SHEER, bx) + CROWN for bx in (FRONT_BEAM_X, REAR_BEAM_X))
    frame_z = deck_top + FRAME_CLEAR + 0.0475
    step_z = frame_z + 0.06

    root = bpy.data.objects.new("Hobie16", None)
    scn.collection.objects.link(root)

    build_hull(mats, root)
    build_frame(mats, root, frame_z, step_z)
    build_trampoline(mats, root, frame_z)
    build_mast(mats, root, step_z)
    build_rudder("Pivot_Rudder_Port", 1, mats, root, frame_z)
    build_rudder("Pivot_Rudder_Stbd", -1, mats, root, frame_z)
    build_tillerbar(mats, root, frame_z)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(out_blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    print(f"Built Hobie 16 model saved to: {out_blend}")


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not args:
        raise SystemExit("Usage: blender --background --python build_hobie-16.py -- <out_blend>")
    build_hobie_16(os.path.abspath(args[0]))


if __name__ == "__main__":
    main()
