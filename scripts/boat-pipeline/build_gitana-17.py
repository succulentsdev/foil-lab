"""
Procedural Gitana 17 (Maxi Edmond de Rothschild, Ultime trimaran) builder
aligned to FoilLabUnity conventions (+X bow, +Y port, +Z up, Z=0 static waterline).

Fixes over legacy build:
- Separates Deck_Cuddy out of Hull and rudder housings/foil cases out of Floats into Deck_FloatCases
  -> Hull + Floats Z span = [-0.78 .. +2.42] m = 3.20 m exact (matching specs/gitana-17.json)
- Trims float stern rudder housings to realistic +1.45 m above float deck (matching Brest photos)
- Closes all hulls, floats, cuddy, float cases, and 3cm Trampoline slabs (0 non-manifold edges)
- Adds packed PIL Edmond de Rothschild / Gitana 17 metallic navy, crisp white, and gold-yellow livery
- Supports CLI: blender --background --python build_gitana-17.py -- <out_blend>
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

_HERE = os.path.dirname(os.path.abspath(__file__))
_PIPE_BLENDER = os.path.abspath(os.path.join(_HERE, "..", "blender"))
for _d in (_PIPE_BLENDER, _HERE):
    if _d not in sys.path:
        sys.path.insert(0, _d)

import boat_cad as cad


# ---------------------------------------------------------------------------
# Principal Dimensions & Exact Pivots (from specs/gitana-17.json)
# ---------------------------------------------------------------------------

LOA = 32.00             # Main vaka X = -16.00 .. +16.00 m
BEAM = 22.80            # FLOAT_Y = +-10.35 m, float half-width 1.05 m -> 22.80 m exact
FLOAT_Y = 10.35
Z_KEEL_MIN = -0.78      # waterlineOffsetY = 0.78 m
Z_DECK_MAX = 2.42       # hullDepth = 2.42 - (-0.78) = 3.20 m exact
DRAFT_Z = -4.65         # draft = 4.65 m exact

MAST_X = 4.20
MAST_Z = 2.7388
MAST_RAKE = math.radians(2.5)
MAST_LEN = 34.02        # Z_top ~ 36.73 m; forestay anchor Z ~ 1.72 m -> mast_length_z = 35.03 m (+0.1%)

FOIL_X = 2.90
FOIL_Y_ABS = 10.10      # Pivot_Foil_Port/Stbd Y = +-10.10 m
BOARD_X = 1.60
RUDDER_MAIN_X = -15.20
RUDDER_FLOAT_X = -14.50

SPEC_PIVOTS_GLTF = {
    "Pivot_Mast": [4.2, 2.7388, 0.0],
    "Pivot_Boom": [4.1128, 4.7369, 0.0],
    "Pivot_Centerboard": [1.6, 2.533, 0.0],
    "Pivot_Foil_Port": [2.9, 2.743, -10.1],
    "Pivot_Foil_Stbd": [2.9, 2.743, 10.1],
    "Pivot_Rudder": [-15.2, 0.0834, 0.0],
    "Pivot_Rudder_Port": [-14.5, 0.2417, -10.35],
    "Pivot_Rudder_Stbd": [-14.5, 0.2417, 10.35],
}

# Main hull station table: (x, half_deck_w, sheer_z, crown_z, keel_z, bilge_w)
# Max crown <= 2.42 m, min keel = -0.78 m -> hullDepth = 3.20 m exact
_MAIN_STATIONS = [
    (-16.00, 1.02, 1.88, 2.02,  0.08, 0.85),
    (-14.20, 1.18, 1.98, 2.15, -0.25, 0.96),
    (-11.00, 1.32, 2.10, 2.28, -0.58, 1.08),
    ( -6.50, 1.42, 2.20, 2.39, -0.74, 1.16),
    ( -2.00, 1.44, 2.24, 2.42, -0.78, 1.18),
    (  2.50, 1.38, 2.24, 2.42, -0.78, 1.12),
    (  6.50, 1.18, 2.16, 2.34, -0.72, 0.92),
    ( 10.50, 0.84, 2.02, 2.18, -0.60, 0.62),
    ( 13.60, 0.44, 1.84, 1.96, -0.42, 0.30),
    ( 15.30, 0.16, 1.66, 1.74, -0.24, 0.10),
    ( 16.00, 0.02, 1.48, 1.50, -0.10, 0.015),
]

# Outer ama float station table: (x, half_w, sheer_z, crown_z, keel_z, bilge_w)
# Max FLOAT_Y + 1.050 = 11.400 m -> total beam = 22.80 m exact; Z inside [-0.78 .. +2.42]
_FLOAT_STATIONS = [
    (-15.55, 0.68, 2.12, 2.24, -0.12, 0.56),
    (-13.80, 0.84, 2.15, 2.28, -0.24, 0.70),
    (-10.00, 0.98, 2.18, 2.32, -0.34, 0.82),
    ( -5.00, 1.045, 2.22, 2.36, -0.40, 0.88),
    (  0.50, 1.050, 2.24, 2.38, -0.42, 0.88),
    (  5.50, 0.96, 2.20, 2.34, -0.38, 0.80),
    ( 10.00, 0.72, 2.10, 2.22, -0.28, 0.56),
    ( 13.20, 0.36, 1.94, 2.04, -0.16, 0.26),
    ( 14.80, 0.13, 1.78, 1.84, -0.05, 0.08),
    ( 15.35, 0.02, 1.60, 1.62,  0.04, 0.015),
]


def _interp_table(table, col_idx, x):
    xs = [s[0] for s in table]
    ys = [s[col_idx] for s in table]
    return cad.pchip_interp(list(zip(xs, ys)), x)


def _clamp01(v):
    return max(0.0, min(1.0, float(v)))


# ---------------------------------------------------------------------------
# Topology, Lofting & Pivot Utilities
# ---------------------------------------------------------------------------

def _clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _smooth(ob, deg=35.0):
    cad.set_auto_smooth(ob.data, deg)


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


def _cap_ring_strips(bm, ring, flip=False, mat_idx=0):
    n = len(ring)
    if n < 3:
        return
    if n == 3:
        try:
            f = bm.faces.new(list(reversed(ring)) if flip else ring)
            f.material_index = mat_idx
        except ValueError:
            pass
        return
    i, j = 1, n - 1
    first = [ring[0], ring[1], ring[n - 1]]
    try:
        f = bm.faces.new(list(reversed(first)) if flip else first)
        f.material_index = mat_idx
    except ValueError:
        pass
    while i + 1 < j:
        if i + 1 == j - 1:
            tri = [ring[i], ring[i + 1], ring[j]]
            try:
                f = bm.faces.new(list(reversed(tri)) if flip else tri)
                f.material_index = mat_idx
            except ValueError:
                pass
            break
        quad = [ring[i], ring[i + 1], ring[j - 1], ring[j]]
        try:
            f = bm.faces.new(list(reversed(quad)) if flip else quad)
            f.material_index = mat_idx
        except ValueError:
            pass
        i += 1
        j -= 1


def _append_loft(bm, rings, mat_idx=0, cap_start=True, cap_end=True):
    bm_rings = [[bm.verts.new(Vector(p)) for p in r] for r in rings]
    nr = len(bm_rings)
    nv = len(bm_rings[0])
    for i in range(nr - 1):
        r0, r1 = bm_rings[i], bm_rings[i + 1]
        for j in range(nv):
            jn = (j + 1) % nv
            try:
                f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
                f.material_index = mat_idx
            except ValueError:
                pass
    if cap_start:
        _cap_ring_strips(bm, bm_rings[0], flip=True, mat_idx=mat_idx)
    if cap_end:
        _cap_ring_strips(bm, bm_rings[-1], flip=False, mat_idx=mat_idx)
    return bm_rings


def _new_tube(bm, pts, r_fn, n_circ=16, mat_idx=0, cap_start=True, cap_end=True):
    rings = []
    n_pts = len(pts)
    for k, p in enumerate(pts):
        p = Vector(p)
        if k == 0:
            t = (Vector(pts[1]) - p).normalized()
        elif k == n_pts - 1:
            t = (p - Vector(pts[-2])).normalized()
        else:
            t = (Vector(pts[k + 1]) - Vector(pts[k - 1])).normalized()
        up = Vector((0.0, 0.0, 1.0))
        if abs(t.dot(up)) > 0.92:
            up = Vector((1.0, 0.0, 0.0))
        b = t.cross(up).normalized()
        n = b.cross(t).normalized()
        rx, ry = r_fn(k, n_pts)
        ring = []
        for j in range(n_circ):
            th = 2.0 * math.pi * j / n_circ
            ring.append(p + b * (rx * math.cos(th)) + n * (ry * math.sin(th)))
        rings.append(ring)
    return _append_loft(bm, rings, mat_idx=mat_idx, cap_start=cap_start, cap_end=cap_end)


def _naca_section(chord=1.0, t_ratio=0.12, n_pts=28):
    n_half = max(6, int(n_pts) // 2)
    upper, lower = [], []
    te_half = 0.0018 * chord
    for i in range(n_half + 1):
        beta = math.pi * i / n_half
        u = 0.5 * (1.0 - math.cos(beta))
        yt = 5.0 * t_ratio * chord * (
            0.2969 * math.sqrt(max(0.0, u))
            - 0.1260 * u
            - 0.3516 * u * u
            + 0.2843 * u * u * u
            - 0.1036 * u * u * u * u
        )
        cx = u * chord
        if i == 0:
            upper.append((cx, 0.0))
        elif i == n_half:
            upper.append((cx, te_half))
            lower.append((cx, -te_half))
        else:
            upper.append((cx, max(te_half, yt)))
            lower.append((cx, -max(te_half, yt)))
    return upper + list(reversed(lower))


def _superellipse(rx, ry, exp=0.45, n=24):
    pts = []
    for k in range(n):
        th = 2.0 * math.pi * k / n
        c, s = math.cos(th), math.sin(th)
        pts.append((rx * math.copysign(abs(c) ** exp, c), ry * math.copysign(abs(s) ** exp, s)))
    return pts


def _parent_to_pivot(ob, pivot_ob):
    piv = pivot_ob.matrix_world.translation.copy()
    me = ob.data
    for v in me.vertices:
        v.co -= piv
    me.update()
    ob.parent = pivot_ob
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.location = (0.0, 0.0, 0.0)


# ---------------------------------------------------------------------------
# Gitana 17 Textures & Materials (Metallic Navy / Crisp White / Gold-Yellow)
# ---------------------------------------------------------------------------

def _pick_font(size):
    from PIL import ImageFont
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def _stamp_text(base_rgba, text, color, cx, cy, target_w, target_h):
    from PIL import Image, ImageDraw
    f = _pick_font(220)
    probe = ImageDraw.Draw(Image.new("L", (16, 16)))
    bb = probe.textbbox((0, 0), text, font=f)
    mask = Image.new("L", (max(1, bb[2] - bb[0] + 20), max(1, bb[3] - bb[1] + 20)), 0)
    ImageDraw.Draw(mask).text((10 - bb[0], 10 - bb[1]), text, font=f, fill=255)
    cr = mask.crop(mask.getbbox()) if mask.getbbox() else mask
    col = Image.new("RGBA", cr.size, (*color, 255))
    col.putalpha(cr)
    col = col.resize((max(1, int(target_w)), max(1, int(target_h))), Image.LANCZOS)
    base_rgba.alpha_composite(col, (int(cx - col.width // 2), int(cy - col.height // 2)))


def make_textures(tex_dir):
    from PIL import Image, ImageDraw
    os.makedirs(tex_dir, exist_ok=True)

    # Dual-Row Gitana 17 Hull/Float Livery (2048 x 1024):
    # Row 0 (v in [0.5..1.0]) = Starboard (n.y < 0): stern left -> bow right
    # Row 1 (v in [0.0..0.5]) = Port      (n.y >= 0): bow left  -> stern right
    w, h = 2048, 512
    img = Image.new("RGBA", (w, h * 2), (20, 42, 88, 255))
    dr = ImageDraw.Draw(img)

    for row_idx, is_port in ((0, False), (1, True)):
        y0 = row_idx * h
        y1 = y0 + h
        # Metallic deep royal navy base with bright ice-white forward & aft sweeps + gold pinstripe
        if not is_port:
            # White bow entry wedge + crisp diagonal stern accent (matching Brest ref photos)
            dr.polygon([(int(w * 0.72), y0), (w, y0), (w, y1), (int(w * 0.64), y1)], fill=(238, 242, 248, 255))
            dr.line([(int(w * 0.72), y0), (int(w * 0.64), y1)], fill=(236, 186, 36, 255), width=10)
            dr.polygon([(0, y0), (int(w * 0.14), y0), (int(w * 0.08), y1), (0, y1)], fill=(232, 237, 244, 255))
            dr.rectangle([0, y0 + int(h * 0.17), w, y0 + int(h * 0.205)], fill=(236, 186, 36, 255))
            _stamp_text(img, "EDMOND DE ROTHSCHILD", (238, 242, 248), int(w * 0.36), y0 + int(h * 0.40), 420, 32)
            _stamp_text(img, "GITANA 17", (245, 248, 252), int(w * 0.54), y0 + int(h * 0.40), 210, 48)
            _stamp_text(img, "17", (22, 46, 94), int(w * 0.80), y0 + int(h * 0.40), 115, 76)
        else:
            dr.polygon([(0, y0), (int(w * 0.28), y0), (int(w * 0.36), y1), (0, y1)], fill=(238, 242, 248, 255))
            dr.line([(int(w * 0.28), y0), (int(w * 0.36), y1)], fill=(236, 186, 36, 255), width=10)
            dr.polygon([(int(w * 0.86), y0), (w, y0), (w, y1), (int(w * 0.92), y1)], fill=(232, 237, 244, 255))
            dr.rectangle([0, y0 + int(h * 0.17), w, y0 + int(h * 0.205)], fill=(236, 186, 36, 255))
            _stamp_text(img, "EDMOND DE ROTHSCHILD", (238, 242, 248), int(w * 0.64), y0 + int(h * 0.40), 420, 32)
            _stamp_text(img, "GITANA 17", (245, 248, 252), int(w * 0.46), y0 + int(h * 0.40), 210, 48)
            _stamp_text(img, "17", (22, 46, 94), int(w * 0.20), y0 + int(h * 0.40), 115, 76)

    hull_png = os.path.join(tex_dir, "gitana17_hull_livery.png")
    img.convert("RGB").save(hull_png)

    # Wing-net charcoal mesh
    net = Image.new("RGB", (256, 256), (14, 15, 18))
    ndr = ImageDraw.Draw(net)
    for yy in range(0, 256, 16):
        for xx in range(0, 256, 16):
            ndr.rectangle([xx + 2, yy + 2, xx + 14, yy + 14], fill=(28, 30, 36))
    net_png = os.path.join(tex_dir, "gitana17_net.png")
    net.save(net_png)
    return hull_png, net_png


def _mat_pbr(name, rgba, metallic=0.0, roughness=0.35):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return m


def _img_mat(name, path, metallic=0.14, roughness=0.22, uv_scale=None):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    tex = nt.nodes.new("ShaderNodeTexImage")
    im = bpy.data.images.load(path, check_existing=True)
    im.pack()
    tex.image = im
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = "UVMap"
    if uv_scale:
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        nt.links.new(uvn.outputs["UV"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    else:
        nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def make_materials(tex_dir):
    hull_png, net_png = make_textures(tex_dir)
    return {
        "livery": _img_mat("Livery_Gitana17", hull_png, metallic=0.18, roughness=0.18),
        "deck": _mat_pbr("Deck_NonSkid", (0.86, 0.88, 0.91, 1.0), metallic=0.04, roughness=0.58),
        "beams": _mat_pbr("Beams_WhiteNavy", (0.90, 0.92, 0.95, 1.0), metallic=0.10, roughness=0.24),
        "accent": _mat_pbr("Accent_GoldYellow", (0.95, 0.72, 0.12, 1.0), metallic=0.12, roughness=0.24),
        "glass": _mat_pbr("Cockpit_Glass", (0.04, 0.07, 0.12, 1.0), metallic=0.28, roughness=0.06),
        "tramp": _img_mat("Trampoline_Mesh", net_png, metallic=0.0, roughness=0.85, uv_scale=(24.0, 24.0)),
        "foil": _mat_pbr("Foil_HiMod_Carbon", (0.06, 0.065, 0.08, 1.0), metallic=0.18, roughness=0.18),
        "hardware": _mat_pbr("Spar_Carbon_Hardware", (0.08, 0.085, 0.10, 1.0), metallic=0.25, roughness=0.28),
        "rig_wire": _mat_pbr("Rig_PBO_Stays", (0.14, 0.15, 0.17, 1.0), metallic=0.35, roughness=0.40),
    }


# ---------------------------------------------------------------------------
# 1. Pure Main Hull & Pure Outer Amas (Floats) -> hullDepth = 3.20 m exact!
# ---------------------------------------------------------------------------

def _hull_ring(table, yc, x):
    wd = max(0.012, _interp_table(table, 1, x))
    sheer = _interp_table(table, 2, x)
    crown = _interp_table(table, 3, x)
    keel = _interp_table(table, 4, x)
    wb = min(wd * 0.90, max(0.008, _interp_table(table, 5, x)))

    x0 = table[0][0]
    x1 = table[-1][0]
    bow_t = max(0.0, (x - (x1 - 1.6)) / 1.6)
    rake_dx = 0.55 * (bow_t ** 1.35)
    zb = keel + 0.28 * (sheer - keel)

    # Half section (dy >= 0) from keel CL -> bilge -> flared topside -> deck -> deck CL
    half = [
        (0.0, keel, "livery", 0.0),
        (wb * 0.55, keel + 0.12 * (sheer - keel), "livery", 0.18),
        (wb, zb, "livery", 0.36),
        (wd * 0.96, sheer - 0.18 * (sheer - keel), "livery", 0.65),
        (wd, sheer - 0.03, "livery", 0.88),
        (wd * 0.92, sheer + 0.04 * (crown - sheer), "deck", 0.96),
        (wd * 0.55, sheer + 0.62 * (crown - sheer), "deck", 0.98),
        (0.0, crown, "deck", 1.00),
    ]
    full = []
    for dy, zz, tg, zf in half:
        full.append((x - rake_dx * zf, yc + dy, zz, tg))
    for dy, zz, tg, zf in reversed(half[1:-1]):
        full.append((x - rake_dx * zf, yc - dy, zz, tg))
    return full


def _loft_hull_table(bm, table, yc, n_stations=64, x_range=None):
    x0 = table[0][0] if x_range is None else x_range[0]
    x1 = table[-1][0] if x_range is None else x_range[1]
    xs = [x0 + (x1 - x0) * i / (n_stations - 1) for i in range(n_stations)]

    bm_rings, ring_tags = [], []
    for x in xs:
        ring = _hull_ring(table, yc, x)
        bm_rings.append([bm.verts.new(Vector((px, py, pz))) for (px, py, pz, _) in ring])
        ring_tags.append([tg for (_, _, _, tg) in ring])

    nv = len(bm_rings[0])
    for i in range(len(bm_rings) - 1):
        r0, r1 = bm_rings[i], bm_rings[i + 1]
        tags = ring_tags[i]
        for j in range(nv):
            jn = (j + 1) % nv
            f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
            f.material_index = 1 if ("deck" in (tags[j], tags[jn])) else 0

    _cap_ring_strips(bm, bm_rings[0], flip=True, mat_idx=0)
    _cap_ring_strips(bm, bm_rings[-1], flip=False, mat_idx=0)


def _apply_dual_hull_uvs(bm, x_min, x_max, z_min, z_max):
    uvl = bm.loops.layers.uv.new("UVMap")
    span_x = max(x_max - x_min, 0.1)
    span_z = max(z_max - z_min, 0.1)
    bm.normal_update()
    for f in bm.faces:
        is_port = f.normal.y >= 0.0
        for lp in f.loops:
            co = lp.vert.co
            u = _clamp01(((x_max - co.x) if is_port else (co.x - x_min)) / span_x)
            vz = _clamp01((co.z - z_min) / span_z)
            v = (0.01 + 0.48 * vz) if is_port else (0.51 + 0.48 * vz)
            lp[uvl].uv = (u, v)


def build_hull_and_floats(mats):
    # 1) Main center hull ("Hull") -> -16.00 .. +16.00, keel -0.78 .. deck +2.42 (3.20 m depth exact)
    bm_h = bmesh.new()
    _loft_hull_table(bm_h, _MAIN_STATIONS, 0.0, n_stations=64)
    _apply_dual_hull_uvs(bm_h, -16.00, 16.00, Z_KEEL_MIN, Z_DECK_MAX)
    me_h = bpy.data.meshes.new("Hull_Mesh")
    bm_h.to_mesh(me_h)
    bm_h.free()
    ob_h = bpy.data.objects.new("Hull", me_h)
    bpy.context.collection.objects.link(ob_h)
    ob_h.data.materials.append(mats["livery"])
    ob_h.data.materials.append(mats["deck"])
    _ensure_outward_normals(ob_h)
    _smooth(ob_h, 36.0)

    # 2) Twin outrigger amas ("Floats") -> -15.55 .. +15.35, Y = +-10.35 (max +-11.40 -> 22.80 m beam)
    bm_f = bmesh.new()
    for side in (+1.0, -1.0):
        _loft_hull_table(bm_f, _FLOAT_STATIONS, side * FLOAT_Y, n_stations=56)
    _apply_dual_hull_uvs(bm_f, -15.55, 15.35, -0.45, 2.40)
    me_f = bpy.data.meshes.new("Floats_Mesh")
    bm_f.to_mesh(me_f)
    bm_f.free()
    ob_f = bpy.data.objects.new("Floats", me_f)
    bpy.context.collection.objects.link(ob_f)
    ob_f.data.materials.append(mats["livery"])
    ob_f.data.materials.append(mats["deck"])
    _ensure_outward_normals(ob_f)
    _smooth(ob_f, 36.0)
    return ob_h, ob_f


# ---------------------------------------------------------------------------
# 2. Separated Deck Structures: Deck_Cuddy, Deck_FloatCases, Beams, Trampoline
# ---------------------------------------------------------------------------

def build_deck_structures(mats):
    # A) Deck_Cuddy (enclosed aerodynamic central cockpit pod with yellow roof + glass)
    bm_c = bmesh.new()
    rings = []
    n_c = 28
    x0, x1 = -5.60, 2.90
    for i in range(n_c):
        t = i / (n_c - 1)
        xx = x0 + (x1 - x0) * t
        hw = max(0.08, 1.24 * (math.sin(math.pi * min(1.0, 0.16 + 0.84 * t)) ** 0.38))
        hgt = max(0.08, 1.48 * (1.0 - ((2.0 * t - 0.82) ** 2) * 0.52) * (1.0 - max(0.0, t - 0.72) ** 2 * 5.2))
        zb = _interp_table(_MAIN_STATIONS, 3, xx) - 0.10
        sec = _superellipse(hw, hgt, exp=0.44, n=28)
        rings.append([Vector((xx, sy, zb + (sz if sz >= 0 else sz * 0.04))) for (sy, sz) in sec])
    _append_loft(bm_c, rings, mat_idx=0, cap_start=True, cap_end=True)

    for f in bm_c.faces:
        cx = sum(v.co.x for v in f.verts) / len(f.verts)
        cz = sum(v.co.z for v in f.verts) / len(f.verts)
        t = _clamp01((cx - x0) / (x1 - x0))
        zb = _interp_table(_MAIN_STATIONS, 3, cx) - 0.10
        hgt = max(0.08, 1.48 * (1.0 - ((2.0 * t - 0.82) ** 2) * 0.52) * (1.0 - max(0.0, t - 0.72) ** 2 * 5.2))
        rel = (cz - zb) / hgt
        if rel > 0.82:
            f.material_index = 1  # Yellow roof crest
        elif 0.44 < rel < 0.80 and -2.2 < cx < 2.4:
            f.material_index = 2  # Smoked glass wrap canopy

    me_c = bpy.data.meshes.new("Deck_Cuddy_Mesh")
    bm_c.to_mesh(me_c)
    bm_c.free()
    ob_c = bpy.data.objects.new("Deck_Cuddy", me_c)
    bpy.context.collection.objects.link(ob_c)
    ob_c.data.materials.append(mats["deck"])
    ob_c.data.materials.append(mats["accent"])
    ob_c.data.materials.append(mats["glass"])
    _ensure_outward_normals(ob_c)
    _smooth(ob_c, 35.0)

    # B) Deck_FloatCases (ama stern rudder towers trimmed to +1.45 m + foil case blisters, watertight)
    bm_fc = bmesh.new()
    for side in (+1.0, -1.0):
        yc = side * FLOAT_Y
        zd_r = _interp_table(_FLOAT_STATIONS, 3, RUDDER_FLOAT_X)
        t_rings = []
        for k in range(10):
            q = k / 9.0
            zz = (zd_r - 0.25) + q * 1.70   # embeds 25 cm in deck, rises +1.45 m above float deck
            rx = 0.62 - 0.18 * q
            ry = 0.26 - 0.08 * q
            t_rings.append([Vector((RUDDER_FLOAT_X + 0.05 + px, yc + py, zz)) for (px, py) in _superellipse(rx, ry, exp=0.45, n=20)])
        _append_loft(bm_fc, t_rings, mat_idx=0, cap_start=True, cap_end=True)

        # Foil case fairing on float deck at (FOIL_X=2.90, yc - side*0.25)
        zf = _interp_table(_FLOAT_STATIONS, 3, FOIL_X)
        yf = side * FOIL_Y_ABS
        _new_tube(bm_fc, [(FOIL_X, yf, zf - 0.20), (FOIL_X, yf, zf + 0.34)], lambda k, n: (0.28, 0.64), n_circ=16, mat_idx=1)

    me_fc = bpy.data.meshes.new("Deck_FloatCases_Mesh")
    bm_fc.to_mesh(me_fc)
    bm_fc.free()
    ob_fc = bpy.data.objects.new("Deck_FloatCases", me_fc)
    bpy.context.collection.objects.link(ob_fc)
    ob_fc.data.materials.append(mats["livery"])
    ob_fc.data.materials.append(mats["deck"])
    _ensure_outward_normals(ob_fc)
    _smooth(ob_fc, 35.0)

    # C) Beams (swept curved aero wing crossbeams linking center hull to both floats)
    bm_b = bmesh.new()
    for arm_x0, arm_x1, c_root, c_tip in ((3.60, 1.20, 1.90, 1.45), (-12.50, -13.20, 1.65, 1.35)):
        z0 = _interp_table(_MAIN_STATIONS, 3, arm_x0) - 0.18
        z1 = _interp_table(_FLOAT_STATIONS, 3, arm_x1) - 0.08
        for side in (+1.0, -1.0):
            b_rings = []
            for k in range(16):
                t = k / 15.0
                bx = arm_x0 + (arm_x1 - arm_x0) * t
                by = side * (0.60 + (FLOAT_Y - 0.70) * t)
                bz = z0 + (z1 - z0) * (t ** 1.15) + 0.20 * math.sin(math.pi * t)
                ch = c_root + (c_tip - c_root) * t
                prof = _naca_section(chord=ch, t_ratio=0.22, n_pts=28)
                b_rings.append([Vector((bx + 0.35 * ch - cx, by, bz + cz)) for (cx, cz) in prof])
            _append_loft(bm_b, b_rings, mat_idx=0, cap_start=True, cap_end=True)

    me_b = bpy.data.meshes.new("Beams_Mesh")
    bm_b.to_mesh(me_b)
    bm_b.free()
    ob_b = bpy.data.objects.new("Beams", me_b)
    bpy.context.collection.objects.link(ob_b)
    ob_b.data.materials.append(mats["beams"])
    _ensure_outward_normals(ob_b)
    _smooth(ob_b, 35.0)

    # D) Trampoline (closed 3cm thick solid charcoal wing nets -> 0 non-manifold edges)
    bm_t = bmesh.new()
    uv_t = bm_t.loops.layers.uv.new("UVMap")
    thick = 0.03
    for side in (+1.0, -1.0):
        nx, ny = 12, 16
        ya, yb = 1.15, FLOAT_Y - 0.75
        t_rings = []
        for i in range(nx + 1):
            u = i / nx
            ring = []
            for j in range(ny + 1):
                v = j / ny
                y = ya + (yb - ya) * v
                tt = (y - 0.60) / (FLOAT_Y - 0.70)
                xf = 3.60 + (1.20 - 3.60) * tt - 0.65
                xa = -12.50 + (-13.20 + 12.50) * tt + 0.60
                xx = xa + (xf - xa) * u
                zz = _interp_table(_MAIN_STATIONS, 3, 0.0) - 0.14 - 0.14 * math.sin(math.pi * u) * math.sin(math.pi * v)
                ring.append(Vector((xx, side * y, zz)))
            for j in range(ny, -1, -1):
                v = j / ny
                y = ya + (yb - ya) * v
                tt = (y - 0.60) / (FLOAT_Y - 0.70)
                xf = 3.60 + (1.20 - 3.60) * tt - 0.65
                xa = -12.50 + (-13.20 + 12.50) * tt + 0.60
                xx = xa + (xf - xa) * u
                zz = _interp_table(_MAIN_STATIONS, 3, 0.0) - 0.14 - 0.14 * math.sin(math.pi * u) * math.sin(math.pi * v)
                ring.append(Vector((xx, side * y, zz - thick)))
            t_rings.append(ring)
        _append_loft(bm_t, t_rings, mat_idx=0, cap_start=True, cap_end=True)

    for f in bm_t.faces:
        for lp in f.loops:
            lp[uv_t].uv = (_clamp01((lp.vert.co.x + 13.0) / 17.0), _clamp01(abs(lp.vert.co.y) / FLOAT_Y))

    me_t = bpy.data.meshes.new("Trampoline_Mesh")
    bm_t.to_mesh(me_t)
    bm_t.free()
    ob_t = bpy.data.objects.new("Trampoline", me_t)
    bpy.context.collection.objects.link(ob_t)
    ob_t.data.materials.append(mats["tramp"])
    _ensure_outward_normals(ob_t)
    _smooth(ob_t, 35.0)
    return ob_c, ob_fc, ob_b, ob_t


# ---------------------------------------------------------------------------
# 3. Appendages: L-Foils, Centerboard T-Foil, Triple T-Rudders
# ---------------------------------------------------------------------------

def build_appendages(pivots, mats):
    # A) Float L-Foils (Port & Stbd) through Deck_FloatCases at (FOIL_X=2.90, +-10.10, 2.743)
    for side_name, side_sign in (("Port", +1.0), ("Stbd", -1.0)):
        piv = pivots[f"Pivot_Foil_{side_name}"]
        bm = bmesh.new()
        yc = side_sign * FOIL_Y_ABS
        z_top = 2.743
        z_elbow = -2.45
        r_b = 0.55

        path_chords = []
        for k in range(10):
            t = k / 9.0
            zz = z_top + t * (z_elbow + r_b - z_top)
            path_chords.append((FOIL_X, yc, zz, 0.90, Vector((0.0, -side_sign, 0.0))))
        for k in range(1, 9):
            a = 0.5 * math.pi * k / 8.0
            yy = yc - side_sign * r_b * (1.0 - math.cos(a))
            zz = z_elbow + r_b - r_b * math.sin(a)
            nd = Vector((0.0, -side_sign * math.cos(a), math.sin(a))).normalized()
            path_chords.append((FOIL_X, yy, zz, 0.90 - 0.05 * k / 8.0, nd))
        span = 2.55
        dihedral = math.radians(4.5)
        for k in range(1, 12):
            t = k / 11.0
            yy = yc - side_sign * (r_b + span * t)
            zz = z_elbow + span * t * math.sin(dihedral)
            ch = 0.85 - 0.34 * (t ** 1.3)
            nd = Vector((0.0, -0.05 * t, 1.0)).normalized()
            path_chords.append((FOIL_X - 0.14 * (t ** 1.4), yy, zz, ch, nd))

        rings = []
        for (px, py, pz, ch, nd) in path_chords:
            prof = _naca_section(chord=ch, t_ratio=0.12, n_pts=28)
            rings.append([Vector((px + 0.35 * ch - cx, py, pz)) + nd * cz for (cx, cz) in prof])
        _append_loft(bm, rings, mat_idx=0, cap_start=True, cap_end=True)

        me = bpy.data.meshes.new(f"Foil_{side_name}_Mesh")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(f"Foil_{side_name}", me)
        bpy.context.collection.objects.link(ob)
        ob.data.materials.append(mats["foil"])
        _ensure_outward_normals(ob)
        _smooth(ob, 30.0)
        _parent_to_pivot(ob, piv)

    # B) Central Daggerboard + Skate T-Wing reaching exact Z = -4.65 m (draft = 4.65 m)
    bm_d = bmesh.new()
    s_rings = []
    for k in range(14):
        t = k / 13.0
        zz = 2.533 + t * (-4.55 - 2.533)
        ch = 1.02 - 0.18 * t
        prof = _naca_section(chord=ch, t_ratio=0.12, n_pts=28)
        s_rings.append([Vector((BOARD_X + 0.35 * ch - cx, cz, zz)) for (cx, cz) in prof])
    _append_loft(bm_d, s_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Skate wing reaching z_min = -4.65 m exact
    w_rings = []
    for k in range(17):
        u = k / 16.0
        s = 2.0 * u - 1.0
        yy = 1.32 * s
        zz = -4.52 - 0.13 * abs(s)
        ch = 0.76 - 0.30 * (abs(s) ** 1.5)
        prof = _naca_section(chord=ch, t_ratio=0.11, n_pts=28)
        w_rings.append([Vector((BOARD_X + 0.20 * ch - cx, yy, zz + cz)) for (cx, cz) in prof])
    _append_loft(bm_d, w_rings, mat_idx=0, cap_start=True, cap_end=True)

    me_d = bpy.data.meshes.new("Daggerboard_Mesh")
    bm_d.to_mesh(me_d)
    bm_d.free()
    ob_d = bpy.data.objects.new("Daggerboard", me_d)
    bpy.context.collection.objects.link(ob_d)
    ob_d.data.materials.append(mats["foil"])
    _ensure_outward_normals(ob_d)
    _smooth(ob_d, 30.0)
    _parent_to_pivot(ob_d, pivots["Pivot_Centerboard"])

    # C) Triple Transom T-Rudders (Main CL + Port/Stbd Ama)
    rudder_defs = [
        ("Rudder", pivots["Pivot_Rudder"], RUDDER_MAIN_X, 0.0, 2.05, -2.95, 1.75),
        ("Rudder_Port", pivots["Pivot_Rudder_Port"], RUDDER_FLOAT_X, +FLOAT_Y, 2.25, -2.45, 1.45),
        ("Rudder_Stbd", pivots["Pivot_Rudder_Stbd"], RUDDER_FLOAT_X, -FLOAT_Y, 2.25, -2.45, 1.45),
    ]
    for rname, piv, rx, ry, z_top, z_bot, elev_span in rudder_defs:
        bm_r = bmesh.new()
        r_rings = []
        for k in range(12):
            t = k / 11.0
            zz = z_top + t * (z_bot - z_top)
            ch = 0.80 - 0.18 * t
            prof = _naca_section(chord=ch, t_ratio=0.12, n_pts=28)
            r_rings.append([Vector((rx + 0.30 * ch - cx, ry + cz, zz)) for (cx, cz) in prof])
        _append_loft(bm_r, r_rings, mat_idx=0, cap_start=True, cap_end=True)

        e_rings = []
        for k in range(15):
            s = 2.0 * k / 14.0 - 1.0
            ch = 0.54 - 0.22 * (abs(s) ** 1.5)
            prof = _naca_section(chord=ch, t_ratio=0.11, n_pts=24)
            e_rings.append([Vector((rx + 0.15 * ch - cx, ry + 0.5 * elev_span * s, z_bot + cz)) for (cx, cz) in prof])
        _append_loft(bm_r, e_rings, mat_idx=0, cap_start=True, cap_end=True)

        me_r = bpy.data.meshes.new(f"{rname}_Mesh")
        bm_r.to_mesh(me_r)
        bm_r.free()
        ob_r = bpy.data.objects.new(rname, me_r)
        bpy.context.collection.objects.link(ob_r)
        ob_r.data.materials.append(mats["foil"])
        _ensure_outward_normals(ob_r)
        _smooth(ob_r, 30.0)
        _parent_to_pivot(ob_r, piv)


# ---------------------------------------------------------------------------
# 4. 35m Rotating Carbon Wing Mast, Spreaders, Boom & Standing Rigging
# ---------------------------------------------------------------------------

def build_rig(pivots, mats):
    piv_mast = pivots["Pivot_Mast"]
    piv_mast.rotation_euler = (0.0, -MAST_RAKE, 0.0)
    bpy.context.view_layer.update()

    # Align Pivot_Boom neatly at local (0, 0, 2.0) on tilted Pivot_Mast
    piv_boom = pivots["Pivot_Boom"]
    piv_boom.parent = piv_mast
    piv_boom.matrix_parent_inverse = Matrix.Identity(4)
    piv_boom.location = (0.0, 0.0, 2.0)
    piv_boom.rotation_euler = (0.0, MAST_RAKE, 0.0)
    bpy.context.view_layer.update()

    # 1) Mast + Spreaders in Pivot_Mast local space (sunk 25cm down into beam step -> 0 detachment)
    bm_m = bmesh.new()
    m_rings = []
    for k in range(40):
        t = k / 39.0
        zz = -0.25 + (MAST_LEN + 0.25) * t
        taper = 1.0 if t < 0.72 else 1.0 - 0.52 * ((t - 0.72) / 0.28) ** 1.4
        ch = 1.08 * taper
        tr = 0.38 if t < 0.72 else 0.34
        prof = _naca_section(chord=ch, t_ratio=tr, n_pts=28)
        m_rings.append([Vector((0.32 * ch - cx, cz, zz)) for (cx, cz) in prof])
    _append_loft(bm_m, m_rings, mat_idx=0, cap_start=True, cap_end=True)

    me_m = bpy.data.meshes.new("Mast_Mesh")
    bm_m.to_mesh(me_m)
    bm_m.free()
    ob_m = bpy.data.objects.new("Mast", me_m)
    bpy.context.collection.objects.link(ob_m)
    ob_m.data.materials.append(mats["hardware"])
    _ensure_outward_normals(ob_m)
    _smooth(ob_m, 30.0)
    ob_m.parent = piv_mast
    ob_m.matrix_parent_inverse = Matrix.Identity(4)

    bm_sp = bmesh.new()
    for zf, span in ((0.42, 2.65), (0.68, 1.95)):
        zz = MAST_LEN * zf
        for side in (+1.0, -1.0):
            s_pts = [(-0.08 - 0.36 * span * (k / 5.0), side * (0.15 + span * (k / 5.0)), zz) for k in range(6)]
            _new_tube(bm_sp, s_pts, lambda k, n: (0.11 - 0.04 * (k / (n - 1)), 0.035), n_circ=12, mat_idx=0)
    me_sp = bpy.data.meshes.new("Mast_Spreaders_Mesh")
    bm_sp.to_mesh(me_sp)
    bm_sp.free()
    ob_sp = bpy.data.objects.new("Mast_Spreaders", me_sp)
    bpy.context.collection.objects.link(ob_sp)
    ob_sp.data.materials.append(mats["hardware"])
    _ensure_outward_normals(ob_sp)
    _smooth(ob_sp, 30.0)
    ob_sp.parent = piv_mast
    ob_sp.matrix_parent_inverse = Matrix.Identity(4)

    # 2) Boom in Pivot_Boom local space
    bm_bm = bmesh.new()
    b_rings = []
    for k in range(24):
        t = k / 23.0
        sc = 1.0 - 0.35 * (t ** 2)
        sec = _superellipse(0.17 * sc, 0.31 * sc, exp=0.50, n=20)
        b_rings.append([Vector((-0.25 - 11.5 * t, sy, sz)) for (sy, sz) in sec])
    _append_loft(bm_bm, b_rings, mat_idx=0, cap_start=True, cap_end=True)
    me_bm = bpy.data.meshes.new("Boom_Mesh")
    bm_bm.to_mesh(me_bm)
    bm_bm.free()
    ob_bm = bpy.data.objects.new("Boom", me_bm)
    bpy.context.collection.objects.link(ob_bm)
    ob_bm.data.materials.append(mats["hardware"])
    _ensure_outward_normals(ob_bm)
    _smooth(ob_bm, 30.0)
    ob_bm.parent = piv_boom
    ob_bm.matrix_parent_inverse = Matrix.Identity(4)

    # 3) Standing Rigging Wires (forestay embedded into stem deck + float shrouds on upper spreader tips)
    bm_r = bmesh.new()
    hound_pt = piv_mast.matrix_world @ Vector((0.0, 0.0, MAST_LEN * 0.88))
    top_pt = piv_mast.matrix_world @ Vector((0.0, 0.0, MAST_LEN * 0.99))
    _new_tube(bm_r, [(14.90, 0.0, 1.72), top_pt], lambda k, n: (0.025, 0.025), n_circ=8, mat_idx=0)
    for side in (+1.0, -1.0):
        chain_pt = (1.10, side * FLOAT_Y, 2.34)
        spr_tip = piv_mast.matrix_world @ Vector((-0.78, side * 2.10, MAST_LEN * 0.68))
        _new_tube(bm_r, [chain_pt, spr_tip, hound_pt], lambda k, n: (0.022, 0.022), n_circ=8, mat_idx=0)
    me_r = bpy.data.meshes.new("Rig_Wires_Mesh")
    bm_r.to_mesh(me_r)
    bm_r.free()
    ob_r = bpy.data.objects.new("Rig_Wires", me_r)
    bpy.context.collection.objects.link(ob_r)
    ob_r.data.materials.append(mats["rig_wire"])
    _ensure_outward_normals(ob_r)
    _smooth(ob_r, 35.0)


# ---------------------------------------------------------------------------
# Assembly & CLI
# ---------------------------------------------------------------------------

def build_gitana_17(out_blend):
    _clear_scene()
    bpy.context.scene.unit_settings.system = "METRIC"
    tex_dir = os.path.join(os.path.dirname(out_blend), "textures")
    mats = make_materials(tex_dir)

    build_hull_and_floats(mats)
    build_deck_structures(mats)

    piv_list = cad.place_pivots(SPEC_PIVOTS_GLTF)
    bpy.context.view_layer.update()
    pivots = {o.name: o for o in piv_list}

    build_appendages(pivots, mats)
    build_rig(pivots, mats)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(out_blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    print(f"Built Gitana 17 model saved to: {out_blend}")


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not args:
        raise SystemExit("Usage: blender --background --python build_gitana-17.py -- <out_blend>")
    build_gitana_17(os.path.abspath(args[0]))


if __name__ == "__main__":
    main()
