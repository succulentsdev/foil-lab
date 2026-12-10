"""
Procedural CAD builder for an America's Cup AC75 (AC37 generation) foiling monohull
aligned to FoilLabUnity conventions (+X bow, +Y port, +Z up, Z=0 waterline).

Principal Dimensions (from specs/ac75.json):
    LOA:          20.70 m  (X = -10.50 .. +10.20 m, plus 2.25 m carbon bowsprit)
    Beam:          5.00 m  (Y = -2.50 .. +2.50 m)
    Hull depth:    1.80 m  (keel bustle -0.55 .. aero mast spine +1.25 m)
    Waterline:     0.55 m  (keel min at Z = -0.55 m)
    Draft:         4.05 m  (canted T-foil wings at Z = -4.05 m)
    Single foil:   4.00 m  (foil wing span = 4.00 m per side)
    Mast height:  27.80 m above Pivot_Mast (Z = 1.25 -> 29.05 m; mast_length_z = 27.80 m)

CLI usage:
    blender --background --python build_ac75.py -- <out_blend>
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

_HERE = os.path.dirname(os.path.abspath(__file__))
_PIPE_BLENDER = os.path.abspath(os.path.join(_HERE, "..", "blender"))
for _d in (_PIPE_BLENDER, _HERE):
    if _d not in sys.path:
        sys.path.insert(0, _d)

import boat_cad as cad


# ---------------------------------------------------------------------------
# Principal Parameters & Exact glTF Pivot Locations (from specs/ac75.json)
# ---------------------------------------------------------------------------

X_STERN = -10.50
X_BOW = 10.20          # LOA = 20.70 m exact
BEAM_MAX = 5.00        # half-beam = 2.50 m exact
Z_KEEL_MIN = -0.55     # waterlineOffsetY = 0.55
Z_SPINE_MAX = 1.25     # hullDepth = 1.25 - (-0.55) = 1.80 m exact

MAST_LEN_Z = 27.80     # Pivot_Mast z=1.25 -> Z_top = 29.05 m (both within 2.5% of 28.5)
FOIL_DRAFT_Z = -4.05   # draft = 4.05 m exact
SINGLE_FOIL_SPAN = 4.00
RUDDER_DRAFT_Z = -3.72

SPEC_PIVOTS_GLTF = {
    "Pivot_Mast": [1.8009, 1.25, 0.0],
    "Pivot_Rudder": [-10.5984, -0.15, 0.0],
    "Pivot_Foil_Port": [0.4968, 0.7, -2.2],
    "Pivot_Foil_Stbd": [0.4968, 0.7, 2.2],
}

# Hull station curves (x, half_beam, sheer_z, spine_z, keel_z, chine_z, trench_depth)
# Carefully tuned to AC37 AC75 silhouette:
# - Swept plumb-to-slightly-raked axe bow entry (+10.20)
# - Pronounced deep central V/U racing bustle (-0.55 max at mid-aft)
# - Hollow/undercut midship & aft topsides above static waterline
# - Twin deep recessed crew/cyclor cockpit trenches flanking central aero spine (-8.5 .. +0.4)
# - Narrow vertical/ducktail stern transom (-10.50) well clear of static waterline
_STATIONS = [
    # x,     hb,    sheer, spine,  keel,  chine,  trench
    (-10.50, 1.44,  0.66,  0.80,   0.18,  0.26,   0.00),
    (-9.60,  1.72,  0.68,  0.83,   0.00,  0.18,   0.04),
    (-8.40,  2.06,  0.71,  0.86,  -0.22,  0.08,   0.26),
    (-6.80,  2.36,  0.75,  0.90,  -0.38,  0.00,   0.42),
    (-5.00,  2.47,  0.79,  0.94,  -0.47, -0.05,   0.46),
    (-3.20,  2.50,  0.82,  1.00,  -0.52, -0.08,   0.48),
    (-1.40,  2.49,  0.85,  1.08,  -0.55, -0.10,   0.46),
    ( 0.50,  2.41,  0.88,  1.18,  -0.54, -0.10,   0.38),
    ( 1.80,  2.29,  0.90,  1.25,  -0.52, -0.08,   0.16),
    ( 3.20,  2.09,  0.93,  1.22,  -0.49, -0.05,   0.03),
    ( 4.80,  1.79,  0.96,  1.18,  -0.46, -0.02,   0.00),
    ( 6.40,  1.41,  1.00,  1.15,  -0.43,  0.00,   0.00),
    ( 7.90,  0.97,  1.04,  1.13,  -0.39,  0.02,   0.00),
    ( 9.20,  0.50,  1.07,  1.11,  -0.34,  0.05,   0.00),
    ( 9.95,  0.16,  1.08,  1.09,  -0.25,  0.09,   0.00),
    (10.20,  0.015, 1.07,  1.075, -0.17,  0.14,   0.00),
]

_SX = [s[0] for s in _STATIONS]
_HB = [s[1] for s in _STATIONS]
_SHEER = [s[2] for s in _STATIONS]
_SPINE = [s[3] for s in _STATIONS]
_KEEL = [s[4] for s in _STATIONS]
_CHINE = [s[5] for s in _STATIONS]
_TRENCH = [s[6] for s in _STATIONS]


def _interp(arr, x):
    return cad.pchip_interp(list(zip(_SX, arr)), x)


def _clamp01(v):
    return max(0.0, min(1.0, float(v)))


def _smoothstep(a, b, x):
    if abs(b - a) < 1e-9:
        return 0.0 if x < a else 1.0
    t = _clamp01((x - a) / (b - a))
    return t * t * (3.0 - 2.0 * t)


# ---------------------------------------------------------------------------
# Mesh / Topology Utilities
# ---------------------------------------------------------------------------

def _ensure_outward_normals(ob):
    """Ensure every connected component has positive signed volume and coherent outward normals."""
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


def _cap_ring_strips(bm, ring, flip=False):
    """Close a closed vertex loop [v0, v1, ...] using quad strips without T-junctions."""
    n = len(ring)
    if n < 3:
        return
    if n == 3:
        verts = list(reversed(ring)) if flip else ring
        try:
            bm.faces.new(verts)
        except ValueError:
            pass
        return
    i, j = 1, n - 1
    first = [ring[0], ring[1], ring[n - 1]]
    try:
        bm.faces.new(list(reversed(first)) if flip else first)
    except ValueError:
        pass
    while i + 1 < j:
        if i + 1 == j - 1:
            tri = [ring[i], ring[i + 1], ring[j]]
            try:
                bm.faces.new(list(reversed(tri)) if flip else tri)
            except ValueError:
                pass
            break
        quad = [ring[i], ring[i + 1], ring[j - 1], ring[j]]
        try:
            bm.faces.new(list(reversed(quad)) if flip else quad)
        except ValueError:
            pass
        i += 1
        j -= 1


def _append_loft_to_bm(bm, rings, mat_idx=0, cap_start=True, cap_end=True):
    """Append closed-section ring loft to bmesh cleanly."""
    bm_rings = []
    for r in rings:
        bm_rings.append([bm.verts.new(Vector(p)) for p in r])
    nr = len(bm_rings)
    nv = len(bm_rings[0])
    for i in range(nr - 1):
        r0 = bm_rings[i]
        r1 = bm_rings[i + 1]
        for j in range(nv):
            jn = (j + 1) % nv
            try:
                f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
                f.material_index = mat_idx
            except ValueError:
                pass
    if cap_start:
        _cap_ring_strips(bm, bm_rings[0], flip=True)
    if cap_end:
        _cap_ring_strips(bm, bm_rings[-1], flip=False)
    return bm_rings


def _new_tube_segment(bm, pts, r_fn, n_circ=16, mat_idx=0, cap_start=True, cap_end=True):
    """Build a closed circular/elliptical tube along a 3D polyline inside an existing bmesh."""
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
            pt = p + b * (rx * math.cos(th)) + n * (ry * math.sin(th))
            ring.append(bm.verts.new(pt))
        rings.append(ring)
    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(n_circ):
            jn = (j + 1) % n_circ
            try:
                f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
                f.material_index = mat_idx
            except ValueError:
                pass
    if cap_start:
        _cap_ring_strips(bm, rings[0], flip=True)
    if cap_end:
        _cap_ring_strips(bm, rings[-1], flip=False)


# ---------------------------------------------------------------------------
# Textures & Materials (AC37 Navy/Carbon/Silver/Cyan/Red Livery + Deck)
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


def make_ac75_textures(tex_dir):
    from PIL import Image, ImageDraw
    os.makedirs(tex_dir, exist_ok=True)

    # 1) Hull racing livery texture: u = (X - X_STERN) / LOA, v = normalized Z (v=0 bottom keel, v=1 top spine)
    w, h = 2048, 512
    img = Image.new("RGB", (w, h), (22, 30, 44))
    dr = ImageDraw.Draw(img)

    # Satin metallic navy-graphite gradient from dark keel bustle to crisp gunwale highlight
    for y in range(h):
        t = y / (h - 1)
        # PIL y=0 is UV v=1 (top deck/sheer), PIL y=h-1 is UV v=0 (keel)
        c = int(20 + 26 * (1.0 - t))
        dr.line([(0, y), (w, y)], fill=(c, c + 7, c + 19))

    # Crisp metallic silver-white upper sheer gunwale band + vivid sky-cyan & crimson stripes
    silver_pts, cyan_pts, red_pts = [], [], []
    for ix in range(0, w + 1, 16):
        u = ix / w
        yc = int(h * (0.24 + 0.06 * math.sin(u * math.pi * 1.1)))
        silver_pts.append((ix, yc - 14))
        cyan_pts.append((ix, yc + 2))
        red_pts.append((ix, yc + 18))
    for i in range(len(silver_pts) - 1):
        dr.line([silver_pts[i], silver_pts[i + 1]], fill=(224, 232, 242), width=10)
        dr.line([cyan_pts[i], cyan_pts[i + 1]], fill=(14, 185, 245), width=14)
        dr.line([red_pts[i], red_pts[i + 1]], fill=(230, 40, 44), width=8)

    # Bold white/silver bow water-entry slash + team graphics
    dr.polygon(
        [(int(w * 0.62), int(h * 0.34)), (int(w * 0.96), int(h * 0.22)),
         (int(w * 0.96), int(h * 0.29)), (int(w * 0.65), int(h * 0.40))],
        fill=(238, 244, 252),
    )
    font_big = _pick_font(78)
    font_sm = _pick_font(36)
    dr.text((int(w * 0.44), int(h * 0.37)), "AC75 // RACING", fill=(242, 247, 254), font=font_big)
    dr.text((int(w * 0.14), int(h * 0.41)), "FOIL LAB CHALLENGE", fill=(180, 210, 238), font=font_sm)

    livery_path = os.path.join(tex_dir, "ac75_hull_livery.png")
    img.save(livery_path)

    # 2) Subtle carbon-weave texture for exposed spar & deck spine
    cw = Image.new("RGB", (512, 512), (24, 27, 32))
    cdr = ImageDraw.Draw(cw)
    for yy in range(0, 512, 8):
        for xx in range(0, 512, 8):
            if ((xx + yy) // 8) % 2 == 0:
                cdr.rectangle([xx, yy, xx + 6, yy + 3], fill=(32, 36, 42))
            else:
                cdr.rectangle([xx, yy, xx + 3, yy + 6], fill=(18, 20, 24))
    carbon_path = os.path.join(tex_dir, "ac75_carbon_weave.png")
    cw.save(carbon_path)

    return livery_path, carbon_path


def _img_material(name, img_path, metallic=0.15, roughness=0.25, uv_name="UVMap"):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    tex_node = nt.nodes.new("ShaderNodeTexImage")
    im = bpy.data.images.load(img_path, check_existing=True)
    im.pack()
    tex_node.image = im

    uv_node = nt.nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = uv_name
    nt.links.new(uv_node.outputs["UV"], tex_node.inputs["Vector"])
    nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def _clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _mat_pbr(name, rgba, metallic=0.0, roughness=0.35):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def _smooth(ob, angle_deg=35.0):
    cad.set_auto_smooth(ob.data, angle_deg)


def _naca_section(chord=1.0, t_ratio=0.12, n_pts=28, close_te=True):
    n_half = max(6, int(n_pts) // 2)
    upper = []
    lower = []
    c4 = 0.1036 if close_te else 0.1015
    te_half = 0.0018 * chord
    for i in range(n_half + 1):
        beta = math.pi * i / n_half
        u = 0.5 * (1.0 - math.cos(beta))
        yt = 5.0 * t_ratio * chord * (
            0.2969 * math.sqrt(max(0.0, u))
            - 0.1260 * u
            - 0.3516 * u * u
            + 0.2843 * u * u * u
            - c4 * u * u * u * u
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


def make_materials(tex_dir):
    livery_path, carbon_path = make_ac75_textures(tex_dir)
    return {
        "hull": _img_material("Hull_Carbon_Livery", livery_path, metallic=0.22, roughness=0.20),
        "carbon": _img_material("Aero_Carbon_UD", carbon_path, metallic=0.10, roughness=0.28),
        "deck_eva": _mat_pbr("Cockpit_EVA_Nonskid", (0.07, 0.08, 0.10, 1.0), metallic=0.0, roughness=0.78),
        "glass": _mat_pbr("Smoked_Aero_Screen", (0.04, 0.06, 0.09, 1.0), metallic=0.25, roughness=0.08),
        "titanium": _mat_pbr("Titanium_Fittings", (0.62, 0.65, 0.70, 1.0), metallic=0.88, roughness=0.24),
        "foil_carbon": _mat_pbr("Foil_HiMod_Carbon", (0.08, 0.09, 0.11, 1.0), metallic=0.18, roughness=0.16),
        "foil_tip": _mat_pbr("Foil_Tip_Red", (0.82, 0.10, 0.10, 1.0), metallic=0.05, roughness=0.28),
        "rig_wire": _mat_pbr("PBO_Rig_Stays", (0.14, 0.15, 0.17, 1.0), metallic=0.35, roughness=0.40),
    }


# ---------------------------------------------------------------------------
# 1. AC75 Hull + Bustle + Undercut Chines + Twin 4-Pod Crew Trenches
# ---------------------------------------------------------------------------

def _cyclor_bridge_height(x):
    """Internal aero bulkhead bridges inside the cockpit trenches separating 4 pods per side."""
    # Pod partition centers along X in the trench (-8.2 .. +0.3)
    h = 0.0
    for bx in (-6.35, -4.35, -2.35):
        d = abs(x - bx)
        if d < 0.24:
            h = max(h, 0.28 * (1.0 - (d / 0.24) ** 2))
    return h


def _hull_half_ring(x):
    """Return ordered half-section points from bottom centerline (y=0) up starboard side
    (y >= 0? Wait: Blender +Y is PORT, so let's define starboard = -Y, or build PORT +Y half then mirror exact!)
    Returns half points (y >= 0 on PORT side, from keel CL -> sheer -> trench -> spine CL).
    """
    hb = max(0.012, _interp(_HB, x))
    sheer = _interp(_SHEER, x)
    spine = _interp(_SPINE, x)
    keel = _interp(_KEEL, x)
    chine = _interp(_CHINE, x)
    trench = max(0.0, _interp(_TRENCH, x))

    # Fore-aft bustle blend: crisp narrow racing bustle in mid-body, fairing cleanly to bow & stern
    u = (x - X_STERN) / (X_BOW - X_STERN)
    bustle_w = min(hb * 0.42, 0.42 * math.sin(max(0.0, min(1.0, (u - 0.02) / 0.90)) * math.pi) ** 0.55)
    bustle_drop = max(0.0, (chine - keel) * (0.75 if hb > 0.25 else 0.4))

    bridge = _cyclor_bridge_height(x) * _clamp01(trench / 0.18)

    pts = []
    # 0. Bottom Centerline (Keel / Bustle Bottom)
    pts.append((0.0, keel, "hull"))

    # 1-3. Central AC75 Bustle Belly -> Bustle shoulder / undercut hollow inflection
    pts.append((bustle_w * 0.48, keel + bustle_drop * 0.12, "hull"))
    pts.append((bustle_w * 0.88, keel + bustle_drop * 0.58, "hull"))
    undercut_y = max(bustle_w * 1.10, min(hb * 0.54, bustle_w + 0.30 * (hb - bustle_w)))
    undercut_z = chine - 0.04 * (hb / 2.50)
    pts.append((undercut_y, undercut_z, "hull"))

    # 4-6. Swept undercut wing underbody out to wide hard bilge chine & flared topside sheer
    chine_y = max(undercut_y + 0.005, hb * 0.86)
    pts.append((0.5 * (undercut_y + chine_y), 0.5 * (undercut_z + chine) + 0.03, "hull"))
    pts.append((chine_y, chine + 0.16 * (hb / 2.50), "hull"))
    pts.append((hb * 0.97, chine + (sheer - chine) * 0.62, "hull"))
    pts.append((hb, sheer, "hull"))

    # 7-8. Rolled outer gunwale deck lip / inward canted coaming
    pts.append((hb * 0.93, sheer + 0.02, "carbon"))
    if trench > 0.02 and hb > 0.85:
        out_wall_y = hb * 0.78
        in_wall_y = min(out_wall_y - 0.12, 0.54)
        floor_z = sheer - trench + bridge
        pts.append((out_wall_y, sheer - 0.18 * trench + 0.3 * bridge, "deck_eva"))
        pts.append((out_wall_y * 0.92 + in_wall_y * 0.08, floor_z, "deck_eva"))
        pts.append((0.5 * (out_wall_y + in_wall_y), floor_z - 0.015, "deck_eva"))
        pts.append((out_wall_y * 0.08 + in_wall_y * 0.92, floor_z, "deck_eva"))
        pts.append((in_wall_y * 0.72, max(floor_z + 0.10, spine - 0.10), "carbon"))
        pts.append((0.20, spine - 0.015, "carbon"))
    else:
        # Smooth crowned foredeck / aft aero deck
        pts.append((hb * 0.72, sheer + 0.38 * (spine - sheer), "carbon"))
        pts.append((hb * 0.50, sheer + 0.66 * (spine - sheer), "carbon"))
        pts.append((hb * 0.34, sheer + 0.83 * (spine - sheer), "carbon"))
        pts.append((hb * 0.20, sheer + 0.93 * (spine - sheer), "carbon"))
        pts.append((hb * 0.10, sheer + 0.98 * (spine - sheer), "carbon"))

    # Last: Centerline Deck Spine / Mast Saddle Crown
    pts.append((0.0, spine, "carbon"))
    return pts


def _parent_to_pivot(ob, pivot_ob):
    """Shift mesh vertices into pivot_ob-local space and attach with Identity parent_inverse."""
    piv = pivot_ob.location.copy()
    me = ob.data
    for v in me.vertices:
        v.co -= piv
    me.update()
    ob.parent = pivot_ob
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.location = (0.0, 0.0, 0.0)


def build_hull(mats):
    bm = bmesh.new()
    base_xs = [X_STERN + (X_BOW - X_STERN) * i / 70.0 for i in range(71)]
    key_xs = [-10.50, -8.40, -6.35, -4.35, -2.35, 1.80, 9.95, 10.12, 10.20]
    xs = []
    for x in sorted(base_xs + key_xs):
        if not xs or abs(x - xs[-1]) > 0.035:
            xs.append(x)
    if abs(xs[-1] - X_BOW) > 1e-4:
        xs[-1] = X_BOW
    mat_map = {"hull": 0, "carbon": 1, "deck_eva": 2}

    # Build full closed symmetric rings:
    # Port (+Y): idx 0 .. N-1 (keel -> deck spine)
    # Starboard (-Y): idx N-2 .. 1 (deck spine -> back to keel)
    bm_rings = []
    ring_tags = []
    for x in xs:
        half = _hull_half_ring(x)
        full_pts = [(x, p[0], p[1], p[2]) for p in half]
        for p in reversed(half[1:-1]):
            full_pts.append((x, -p[0], p[1], p[2]))
        bm_r = [bm.verts.new(Vector((px, py, pz))) for (px, py, pz, _) in full_pts]
        bm_rings.append(bm_r)
        ring_tags.append([tg for (_, _, _, tg) in full_pts])

    nv = len(bm_rings[0])
    for i in range(len(bm_rings) - 1):
        r0, r1 = bm_rings[i], bm_rings[i + 1]
        tags = ring_tags[i]
        for j in range(nv):
            jn = (j + 1) % nv
            f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
            pair = (tags[j], tags[jn])
            t_mid = "deck_eva" if "deck_eva" in pair else ("carbon" if "carbon" in pair else "hull")
            f.material_index = mat_map.get(t_mid, 0)

    # Close stern transom (-10.50) & bow stem (+10.20)
    _cap_ring_strips(bm, bm_rings[0], flip=True)
    for f in bm.faces:
        if all(abs(v.co.x - X_STERN) < 0.01 for v in f.verts):
            f.material_index = 1  # Expose carbon transom
    _cap_ring_strips(bm, bm_rings[-1], flip=False)

    # Planar UV projection for livery side graphics
    uv_layer = bm.loops.layers.uv.new("UVMap")
    loa = X_BOW - X_STERN
    for f in bm.faces:
        for lp in f.loops:
            co = lp.vert.co
            u = _clamp01((co.x - X_STERN) / loa)
            v = _clamp01((co.z - Z_KEEL_MIN) / (Z_SPINE_MAX - Z_KEEL_MIN))
            lp[uv_layer].uv = (u, v)

    me = bpy.data.meshes.new("Hull_Mesh")
    bm.to_mesh(me)
    bm.free()

    ob = bpy.data.objects.new("Hull", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["hull"])
    ob.data.materials.append(mats["carbon"])
    ob.data.materials.append(mats["deck_eva"])
    _ensure_outward_normals(ob)
    _smooth(ob, 36.0)
    return ob


# ---------------------------------------------------------------------------
# 2. Foil Pockets Fairings, Smoked Windscreens, Bowsprit & Deck Gear
# ---------------------------------------------------------------------------

def build_foil_pockets(mats):
    """Symmetric composite foil arm pivot blisters fairing the trunnion exits."""
    bm = bmesh.new()
    px, py_abs, pz = 0.4968, 2.20, 0.70
    for side in (1.0, -1.0):
        yc = side * py_abs
        pts = [
            (px - 0.85, yc - side * 0.16, pz - 0.05),
            (px - 0.35, yc + side * 0.06, pz + 0.01),
            (px + 0.05, yc + side * 0.11, pz + 0.02),
            (px + 0.45, yc + side * 0.06, pz + 0.01),
            (px + 0.90, yc - side * 0.16, pz - 0.03),
        ]
        def _rfn(k, n):
            s = math.sin(math.pi * (k + 0.35) / (n - 0.30))
            return (0.16 * s + 0.04, 0.13 * s + 0.03)
        _new_tube_segment(bm, pts, _rfn, n_circ=14, mat_idx=0)
    me = bpy.data.meshes.new("FoilPockets_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("FoilPockets", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["carbon"])
    _ensure_outward_normals(ob)
    _smooth(ob, 32.0)
    return ob


def build_windscreens(mats):
    """Sleek smoked polycarbonate wrap-around aero windscreens seated flush on port & stbd pod coamings."""
    bm = bmesh.new()
    for side in (1.0, -1.0):
        for wx_front, z_off in [(0.55, 0.05), (-3.85, 0.03)]:
            sheer_z = _interp(_SHEER, wx_front)
            spine_z = _interp(_SPINE, wx_front)
            hb = _interp(_HB, wx_front)
            y_in = 0.44
            y_out = min(hb * 0.76, 1.76)
            # Wrap-around visor arch from inner spine wall -> forward peak -> outer coaming shoulder
            pts = [
                (wx_front - 0.55, side * y_in, spine_z - 0.04),
                (wx_front - 0.05, side * (0.72 * y_in + 0.28 * y_out), sheer_z + z_off + 0.05),
                (wx_front + 0.14, side * (0.48 * y_in + 0.52 * y_out), sheer_z + z_off + 0.04),
                (wx_front - 0.08, side * (0.20 * y_in + 0.80 * y_out), sheer_z + z_off),
                (wx_front - 0.65, side * y_out, sheer_z - 0.04),
            ]
            def _rfn(k, n):
                s = math.sin(math.pi * (k + 0.3) / (n - 0.4))
                return (0.040 * s + 0.015, 0.075 * s + 0.025)
            _new_tube_segment(bm, pts, _rfn, n_circ=14, mat_idx=0)
    me = bpy.data.meshes.new("Deck_Windscreens_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Deck_Windscreens", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["glass"])
    _ensure_outward_normals(ob)
    _smooth(ob, 35.0)
    return ob


def build_bowsprit(mats):
    """Sleek tapered carbon bowsprit + bobstay fairing protruding 2.25m from bow stem."""
    bm = bmesh.new()
    # Main spar from bow socket (9.45 -> 12.45)
    pts = [
        (9.45, 0.0, 1.07),
        (10.20, 0.0, 1.08),
        (11.30, 0.0, 1.09),
        (12.45, 0.0, 1.10),
    ]
    def _sprit_r(k, n):
        t = k / (n - 1)
        return (0.075 * (1.0 - 0.45 * t), 0.055 * (1.0 - 0.45 * t))
    _new_tube_segment(bm, pts, _sprit_r, n_circ=14, mat_idx=0)

    # Diagonal structural bobstay / aero strut from sprit tip under-boss down to stem
    b_pts = [
        (12.20, 0.0, 1.05),
        (11.10, 0.0, 0.80),
        (10.12, 0.0, 0.56),
    ]
    def _bob_r(k, n):
        return (0.024, 0.036)
    _new_tube_segment(bm, b_pts, _bob_r, n_circ=10, mat_idx=1)

    me = bpy.data.meshes.new("Bowsprit_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Bowsprit", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["carbon"])
    ob.data.materials.append(mats["titanium"])
    _ensure_outward_normals(ob)
    _smooth(ob, 35.0)
    return ob


def build_deck_gear(mats):
    """Symmetrical AC75 deck fittings: helm pedestals, chainplates, shroud tangs, mast collar, boom."""
    bm = bmesh.new()

    # Mast aero deck collar cuff sitting cleanly on spine around (1.8009, 0, 1.25)
    _new_tube_segment(
        bm,
        [(1.8009, 0.0, 1.14), (1.8009, 0.0, 1.32)],
        lambda k, n: (0.28, 0.52),
        n_circ=18,
        mat_idx=0,
    )

    # Symmetric port/stbd helm wheels, cyclor aero cones & gunwale chainplates
    for side in (1.0, -1.0):
        # Outer shroud chainplate aero fins at x=-0.10, y=±2.34
        _new_tube_segment(
            bm,
            [(-0.22, side * 2.34, 0.82), (0.05, side * 2.34, 0.96)],
            lambda k, n: (0.045, 0.095),
            n_circ=10,
            mat_idx=1,
        )
        # Helm + cyclor grinder stations inside the 4 trench bays
        for cx, rx in [(-0.85, 0.22), (-3.15, 0.20), (-5.20, 0.20), (-7.20, 0.18)]:
            z_base = _interp(_SHEER, cx) - _interp(_TRENCH, cx)
            _new_tube_segment(
                bm,
                [(cx, side * 1.16, z_base - 0.02), (cx, side * 1.16, z_base + 0.34)],
                lambda k, n, rr=rx: (rr * (1.0 - 0.25 * k), rr * (1.0 - 0.25 * k)),
                n_circ=12,
                mat_idx=0,
            )

    # Flush foredeck jib tack track & aft mainsheet traveler bar (symmetric along Y)
    _new_tube_segment(
        bm,
        [(3.20, 0.0, 1.16), (6.50, 0.0, 1.11)],
        lambda k, n: (0.05, 0.025),
        n_circ=10,
        mat_idx=1,
    )
    _new_tube_segment(
        bm,
        [(-8.65, -0.75, 0.84), (-8.65, 0.0, 0.86), (-8.65, 0.75, 0.84)],
        lambda k, n: (0.032, 0.032),
        n_circ=10,
        mat_idx=1,
    )

    # Stern aero rudder actuator / antenna fairing horn
    _new_tube_segment(
        bm,
        [(-10.42, 0.0, 0.78), (-10.72, 0.0, 0.90)],
        lambda k, n: (0.035 * (1.0 - 0.4 * k), 0.045 * (1.0 - 0.4 * k)),
        n_circ=10,
        mat_idx=0,
    )

    me = bpy.data.meshes.new("DeckGear_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("DeckGear", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["carbon"])
    ob.data.materials.append(mats["titanium"])
    _ensure_outward_normals(ob)
    _smooth(ob, 35.0)
    return ob


# ---------------------------------------------------------------------------
# 3. Canting AC75 T-Foils (Arched Arm + Bulbs + 4.00m Anhedral Wing)
# ---------------------------------------------------------------------------

def build_foil_assembly(side_name, side_sign, pivot_ob, mats):
    """Build port (side_sign=+1) or starboard (side_sign=-1) canting AC75 foil arm + wing.
    Reaches Z = -4.05 m exact and single-side wing span = 4.00 m exact.
    """
    px, py_abs, pz = 0.4968, 2.20, 0.70
    yc_piv = side_sign * py_abs
    elbow_y = side_sign * 3.85
    elbow_z = -3.74
    elbow_x = 0.08

    # Main foil wing horizontal span in Y: exact 4.00 m around elbow_y -> [1.85, 5.85]
    y_in = side_sign * (abs(elbow_y) - 0.50 * SINGLE_FOIL_SPAN)
    y_out = side_sign * (abs(elbow_y) + 0.50 * SINGLE_FOIL_SPAN)

    bm = bmesh.new()

    # 1) Arched swept composite foil arm from pivot pin down to elbow bulb
    arm_pts = []
    n_arm = 28
    for i in range(n_arm):
        t = i / (n_arm - 1)
        ax = px + (elbow_x - px) * (t ** 1.15)
        ay = yc_piv + (elbow_y - yc_piv) * (t ** 0.85) + side_sign * 0.24 * math.sin(math.pi * t)
        az = pz + (elbow_z - pz) * (t ** 1.18)
        arm_pts.append((ax, ay, az))

    arm_rings = []
    for i, (ax, ay, az) in enumerate(arm_pts):
        t = i / (n_arm - 1)
        chord = 0.44 - 0.08 * t
        thick = 0.085 - 0.015 * t
        prof = _naca_section(chord=chord, t_ratio=thick / chord, n_pts=36, close_te=True)
        # Rotate profile around X-axis to track local arm angle + project cleanly along span
        if i < n_arm - 1:
            dp = Vector(arm_pts[i + 1]) - Vector((ax, ay, az))
        else:
            dp = Vector((ax, ay, az)) - Vector(arm_pts[i - 1])
        ring = []
        # Local normal perpendicular to arm in YZ plane
        n_yz = Vector((0.0, -dp.z, dp.y)).normalized()
        for cx, cz in prof:
            pt = Vector((ax + 0.25 * chord - cx, ay, az)) + n_yz * cz
            ring.append(pt)
        arm_rings.append(ring)
    _append_loft_to_bm(bm, arm_rings, mat_idx=0, cap_start=True, cap_end=True)

    # 2) Central streamline torpedo bulb at elbow (with slight negative overlap into wing)
    b_pts = [
        (elbow_x + 0.62, elbow_y, elbow_z),
        (elbow_x + 0.35, elbow_y, elbow_z),
        (elbow_x + 0.02, elbow_y, elbow_z),
        (elbow_x - 0.34, elbow_y, elbow_z),
        (elbow_x - 0.66, elbow_y, elbow_z),
    ]
    b_radii = [0.02, 0.115, 0.135, 0.095, 0.018]
    _new_tube_segment(bm, b_pts, lambda k, n: (b_radii[k], b_radii[k] * 0.85), n_circ=24, mat_idx=0)

    # 3) Horizontal gull-wing AC75 main hydrofoil spanning [y_in .. y_out] = 4.00 m exact
    # Outer panels & turned-down winglets touch Z = -4.05 m exact
    n_span = 49
    wing_rings = []
    for i in range(n_span):
        u = i / (n_span - 1)           # 0 (inboard tip) .. 1 (outboard tip)
        s = 2.0 * u - 1.0              # -1 .. +1 centered at elbow_y
        abs_s = abs(s)
        wy = y_in + u * (y_out - y_in)
        # Gentle anhedral droop plus sharp turned-down tips reaching exact Z = -4.05
        wz = elbow_z - 0.13 * (abs_s ** 1.35) - 0.18 * (max(0.0, abs_s - 0.72) / 0.28) ** 2
        if i in (0, n_span - 1):
            wz = FOIL_DRAFT_Z
        chord = 0.78 * (1.0 - 0.56 * (abs_s ** 1.65))
        thick_r = 0.11 - 0.02 * abs_s
        x_le = elbow_x + 0.30 * chord - 0.34 * (abs_s ** 1.55)
        prof = _naca_section(chord=chord, t_ratio=thick_r, n_pts=36, close_te=True)
        wing_rings.append([Vector((x_le - cx, wy, wz + cz)) for (cx, cz) in prof])
    _append_loft_to_bm(bm, wing_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Tag outer 18% wingtip triangles with red high-vis accent
    for f in bm.faces:
        if f.material_index == 0 and any(abs(v.co.y) > abs(elbow_y) + 1.55 or abs(v.co.y) < abs(y_in) + 0.35 for v in f.verts):
            f.material_index = 1

    me = bpy.data.meshes.new(f"FoilArm_{side_name}_Mesh")
    bm.to_mesh(me)
    bm.free()

    ob = bpy.data.objects.new(f"FoilArm_{side_name}", me)
    ob["appendage"] = True
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["foil_carbon"])
    ob.data.materials.append(mats["foil_tip"])
    _ensure_outward_normals(ob)
    _smooth(ob, 30.0)

    _parent_to_pivot(ob, pivot_ob)
    return ob


# ---------------------------------------------------------------------------
# 4. Stern Deep T-Rudder Assembly (Parented to Pivot_Rudder)
# ---------------------------------------------------------------------------

def build_rudder_assembly(pivot_ob, mats):
    rx = -10.5984
    bm = bmesh.new()

    # Strut from above stern transom mount (+0.78 m) down to T-elevator (-3.72 m)
    n_rud = 12
    strut_rings = []
    for k in range(n_rud):
        t = k / (n_rud - 1)
        zz = 0.78 + t * (RUDDER_DRAFT_Z - 0.78)
        chord = 0.44 - 0.14 * t
        prof = _naca_section(chord=chord, t_ratio=0.11, n_pts=36, close_te=True)
        strut_rings.append([Vector((rx + 0.28 * chord - cx, cz, zz)) for (cx, cz) in prof])
    _append_loft_to_bm(bm, strut_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Horizontal T-foil rudder elevator at z = -3.72 m, span = 1.90 m
    n_sp = 25
    elev_rings = []
    for i in range(n_sp):
        u = i / (n_sp - 1)
        s = 2.0 * u - 1.0
        yy = 0.95 * s
        chord = 0.32 * (1.0 - 0.48 * (abs(s) ** 1.6))
        x_le = rx + 0.18 * chord - 0.12 * (abs(s) ** 1.5)
        prof = _naca_section(chord=chord, t_ratio=0.10, n_pts=36, close_te=True)
        elev_rings.append([Vector((x_le - cx, yy, RUDDER_DRAFT_Z + cz)) for (cx, cz) in prof])
    _append_loft_to_bm(bm, elev_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Painted pintle housing connecting transom (-10.50) to upper shaft (-10.5984)
    _new_tube_segment(
        bm,
        [(-10.45, 0.0, 0.56), (-10.62, 0.0, 0.56)],
        lambda k, n: (0.075, 0.095),
        n_circ=14,
        mat_idx=1,
    )

    me = bpy.data.meshes.new("Rudder_Pivot_Mesh")
    bm.to_mesh(me)
    bm.free()

    ob = bpy.data.objects.new("Rudder_Pivot", me)
    ob["appendage"] = True
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["foil_carbon"])
    ob.data.materials.append(mats["titanium"])
    _ensure_outward_normals(ob)
    _smooth(ob, 30.0)

    _parent_to_pivot(ob, pivot_ob)
    return ob


# ---------------------------------------------------------------------------
# 5. Rotating D-Section AC75 Carbon Mast + Spreaders + Boom + Standing Rigging
# ---------------------------------------------------------------------------

def build_mast_and_rigging(pivot_ob, mats):
    mx = 1.8009
    mz0 = 1.25
    mz1 = mz0 + MAST_LEN_Z   # 29.05 m exact

    # 1) Rotating D-section wing mast (NACA-style aero section) parented to Pivot_Mast
    bm_m = bmesh.new()
    n_h = 44
    mast_rings = []
    for i in range(n_h):
        t = i / (n_h - 1)
        zz = mz0 + t * MAST_LEN_Z
        chord = 0.68 - 0.34 * (t ** 1.15)
        t_r = 0.36 if t < 0.75 else 0.32
        rake_aft = -0.52 * (t ** 1.15) - 0.14 * math.sin(math.pi * t)
        x_le = mx + 0.25 * chord + rake_aft
        prof = _naca_section(chord=chord, t_ratio=t_r, n_pts=36, close_te=True)
        mast_rings.append([Vector((x_le - cx, cz, zz)) for (cx, cz) in prof])
    _append_loft_to_bm(bm_m, mast_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Top masthead crane & anemometer wand
    head_x = mx - 0.52
    _new_tube_segment(
        bm_m,
        [(head_x + 0.15, 0.0, mz1 - 0.08), (head_x - 0.58, 0.0, mz1 - 0.02)],
        lambda k, n: (0.032, 0.025),
        n_circ=12,
        mat_idx=1,
    )
    # Single swept jumper/diamond spreader pair at mid-upper mast (z=16.5m)
    for side in (1.0, -1.0):
        _new_tube_segment(
            bm_m,
            [(mx - 0.24, 0.0, 16.2), (mx - 0.52, side * 1.45, 16.45)],
            lambda k, n: (0.028 * (1.0 - 0.4 * k), 0.048 * (1.0 - 0.4 * k)),
            n_circ=12,
            mat_idx=1,
        )

    me_m = bpy.data.meshes.new("Mast_Mesh")
    bm_m.to_mesh(me_m)
    bm_m.free()
    ob_m = bpy.data.objects.new("Mast", me_m)
    bpy.context.collection.objects.link(ob_m)
    ob_m.data.materials.append(mats["carbon"])
    ob_m.data.materials.append(mats["titanium"])
    _ensure_outward_normals(ob_m)
    _smooth(ob_m, 30.0)
    _parent_to_pivot(ob_m, pivot_ob)

    # 2) Sleek AC37 boomless aero mainsail-foot cowl/fairing hugging the deck spine
    bm_b = bmesh.new()
    boom_xs = [1.55, 0.40, -1.50, -3.60, -5.80, -7.50, -8.65]
    boom_pts = [(bx, 0.0, _interp(_SPINE, bx) + 0.055) for bx in boom_xs]
    _new_tube_segment(
        bm_b,
        boom_pts,
        lambda k, n: (0.11 - 0.035 * (k / (n - 1)), 0.12 - 0.03 * (k / (n - 1))),
        n_circ=16,
        mat_idx=0,
    )
    me_b = bpy.data.meshes.new("Boom_Mesh")
    bm_b.to_mesh(me_b)
    bm_b.free()
    ob_b = bpy.data.objects.new("Boom", me_b)
    bpy.context.collection.objects.link(ob_b)
    ob_b.data.materials.append(mats["carbon"])
    _ensure_outward_normals(ob_b)
    _smooth(ob_b, 30.0)

    # 3) Standing rigging (Shrouds, Diamond Stays, Forestay, Code-0 Sprit Stay)
    bm_r = bmesh.new()
    shroud_r = lambda k, n: (0.013, 0.013)
    # Main shrouds to outer deck chainplates (-0.08, ±2.34, 0.92) -> mast hounds (z=26.6)
    for side in (1.0, -1.0):
        _new_tube_segment(
            bm_r,
            [(-0.08, side * 2.34, 0.92), (mx - 0.36, side * 1.45, 16.45), (mx - 0.44, side * 0.10, 26.80)],
            shroud_r,
            n_circ=8,
            mat_idx=0,
        )
        # Inner D1 shroud leg
        _new_tube_segment(
            bm_r,
            [(-0.08, side * 2.34, 0.92), (mx - 0.25, side * 0.12, 16.25)],
            shroud_r,
            n_circ=8,
            mat_idx=0,
        )

    # Jib forestay: foredeck stem fitting -> upper hound (z=26.9)
    _new_tube_segment(
        bm_r,
        [(9.90, 0.0, 1.09), (mx - 0.20, 0.0, 26.90)],
        lambda k, n: (0.015, 0.015),
        n_circ=8,
        mat_idx=0,
    )
    # Outer Code-0 / masthead sprit stay -> bowsprit tip (12.40) -> masthead (28.90)
    _new_tube_segment(
        bm_r,
        [(12.38, 0.0, 1.11), (mx - 0.30, 0.0, 28.90)],
        lambda k, n: (0.014, 0.014),
        n_circ=8,
        mat_idx=0,
    )

    me_r = bpy.data.meshes.new("Rig_Wires_Mesh")
    bm_r.to_mesh(me_r)
    bm_r.free()
    ob_r = bpy.data.objects.new("Rig_Wires", me_r)
    bpy.context.collection.objects.link(ob_r)
    ob_r.data.materials.append(mats["rig_wire"])
    _ensure_outward_normals(ob_r)
    _smooth(ob_r, 35.0)
    return ob_m, ob_b, ob_r


# ---------------------------------------------------------------------------
# Assembly
# ---------------------------------------------------------------------------

def build_ac75(out_blend):
    _clear_scene()
    tex_dir = os.path.join(os.path.dirname(out_blend), "textures")
    mats = make_materials(tex_dir)

    build_hull(mats)
    build_foil_pockets(mats)
    build_windscreens(mats)
    build_bowsprit(mats)
    build_deck_gear(mats)

    piv_list = cad.place_pivots(SPEC_PIVOTS_GLTF)
    bpy.context.view_layer.update()
    pivots = {o.name: o for o in piv_list}
    build_foil_assembly("Port", +1.0, pivots["Pivot_Foil_Port"], mats)
    build_foil_assembly("Stbd", -1.0, pivots["Pivot_Foil_Stbd"], mats)
    build_rudder_assembly(pivots["Pivot_Rudder"], mats)
    build_mast_and_rigging(pivots["Pivot_Mast"], mats)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(out_blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    print(f"Built AC75 model saved to: {out_blend}")


def main():
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1:]
    else:
        args = []
    if not args:
        raise SystemExit("Usage: blender --background --python build_ac75.py -- <out_blend>")
    build_ac75(os.path.abspath(args[0]))


if __name__ == "__main__":
    main()
