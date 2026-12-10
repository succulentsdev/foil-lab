"""
Procedural CAD builder for an America's Cup AC50 (Oracle Team USA 17 style)
foiling catamaran aligned to FoilLabUnity conventions (+X bow, +Y port, +Z up,
Z=0 static waterline).

Principal Dimensions (from specs/ac50.json):
    LOA:          15.00 m  (X = -7.50 .. +7.50 m, reverse-raked wave-piercing bows)
    Beam:          8.47 m  (HULL_Y = +-3.803 m, hull half-width = 0.432 m -> 8.470 m exact)
    Hull depth:    1.38 m  (keel min -0.35 .. deck crown +1.03 m)
    Waterline:     0.35 m  (keel min at Z = -0.35 m)
    Draft:         2.75 m  (J/L daggerboard foils down to Z = -2.75 m)
    Mast height:  23.60 m  (rigid 3-flap wingsail up to Z = 24.28 m; length Z ~ 23.48 m)

CLI usage:
    blender --background --python build_ac50.py -- <out_blend>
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
# Principal Constants & Exact Pivots (from specs/ac50.json)
# ---------------------------------------------------------------------------

X_STERN = -7.50
X_BOW = 7.50            # LOA = 15.00 m exact
HULL_Y = 3.803          # Matches Pivot_Rudder_Port/Stbd Y = +-3.803 m
MAX_HW = 0.432          # 2 * (3.803 + 0.432) = 8.470 m exact beam
Z_KEEL_MIN = -0.35      # waterlineOffsetY = 0.35
Z_DECK_MAX = 1.03       # hullDepth = 1.03 - (-0.35) = 1.38 m exact
DRAFT_Z = -2.75         # draft = 2.75 m exact

WING_FOOT = 1.38
WING_TOP = 24.28        # mastHeight = 24.28 m (+2.9%), mast_length_z = 23.48 m (-0.5%)
WING_SPAN = WING_TOP - WING_FOOT

FRONT_BEAM_X = 1.005    # Matches Pivot_Mast X = 1.005 m
REAR_BEAM_X = -5.25
SPRIT_TIP_X = 6.72
BOARD_X = 0.795         # Matches Pivot_Foil_Port/Stbd X = 0.795 m
BOARD_Y = 3.5489        # Matches Pivot_Foil_Port/Stbd Y = +-3.5489 m

SPEC_PIVOTS_GLTF = {
    "Pivot_Mast": [1.005, 1.25, 0.0],
    "Pivot_Rudder_Port": [-7.605, -0.05, -3.803],
    "Pivot_Rudder_Stbd": [-7.605, -0.05, 3.803],
    "Pivot_Foil_Port": [0.795, 0.25, -3.5489],
    "Pivot_Foil_Stbd": [0.795, 0.25, 3.5489],
}

# Hull stations: (x, half_width, sheer_z, crown_z, keel_z, chine_z, trench_depth)
# Crown peak +1.03, keel min -0.35 -> hullDepth = 1.38 m; half_width peak 0.432 -> beam = 8.47 m.
_HULL_STATIONS = [
    # x,     hw,    sheer, crown,  keel,  chine,  trench
    (-7.50, 0.285, 0.74,  0.84,  -0.14,  0.14,   0.00),
    (-6.60, 0.335, 0.76,  0.87,  -0.21,  0.11,   0.04),
    (-5.50, 0.382, 0.79,  0.90,  -0.27,  0.08,   0.38),
    (-4.00, 0.415, 0.82,  0.94,  -0.31,  0.06,   0.46),
    (-2.20, 0.430, 0.86,  0.98,  -0.34,  0.04,   0.48),
    (-0.50, 0.432, 0.89,  1.01,  -0.35,  0.03,   0.46),
    ( 1.00, 0.425, 0.91,  1.03,  -0.35,  0.03,   0.18),
    ( 2.40, 0.398, 0.89,  1.00,  -0.33,  0.04,   0.00),
    ( 3.90, 0.345, 0.81,  0.92,  -0.30,  0.05,   0.00),
    ( 5.30, 0.268, 0.67,  0.77,  -0.26,  0.04,   0.00),
    ( 6.45, 0.165, 0.48,  0.55,  -0.21,  0.02,   0.00),
    ( 7.15, 0.082, 0.28,  0.33,  -0.16, -0.02,   0.00),
    ( 7.50, 0.012, 0.05,  0.07,  -0.12, -0.06,   0.00),
]

_HX = [s[0] for s in _HULL_STATIONS]
_HW = [s[1] for s in _HULL_STATIONS]
_HS = [s[2] for s in _HULL_STATIONS]
_HC = [s[3] for s in _HULL_STATIONS]
_HK = [s[4] for s in _HULL_STATIONS]
_HZ = [s[5] for s in _HULL_STATIONS]
_HT = [s[6] for s in _HULL_STATIONS]


def _interp(arr, x):
    return cad.pchip_interp(list(zip(_HX, arr)), x)


def _clamp01(v):
    return max(0.0, min(1.0, float(v)))


# ---------------------------------------------------------------------------
# Self-Contained Mesh, Topology & Pivot Helpers
# ---------------------------------------------------------------------------

def _clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _smooth(ob, angle_deg=35.0):
    cad.set_auto_smooth(ob.data, angle_deg)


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


def _cap_ring_strips(bm, ring, flip=False, mat_idx=0):
    n = len(ring)
    if n < 3:
        return
    if n == 3:
        verts = list(reversed(ring)) if flip else ring
        try:
            f = bm.faces.new(verts)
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
            pt = p + b * (rx * math.cos(th)) + n * (ry * math.sin(th))
            ring.append(pt)
        rings.append(ring)
    return _append_loft(bm, rings, mat_idx=mat_idx, cap_start=cap_start, cap_end=cap_end)


def _naca_section(chord=1.0, t_ratio=0.12, n_pts=32, close_te=True):
    n_half = max(6, int(n_pts) // 2)
    upper, lower = [], []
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


def _d_section(chord=1.0, t_ratio=0.24, n_pts=36):
    """AC50 rigid wingsail forward D-element cross-section (round LE at cx=0, blunt slot back at cx=chord)."""
    n_half = max(8, int(n_pts) // 2)
    d_cut = 0.86
    upper, lower = [], []
    for i in range(n_half + 1):
        beta = math.pi * i / n_half
        u = 0.5 * (1.0 - math.cos(beta))
        xc = d_cut * u
        yt = (5.0 * t_ratio * chord / d_cut) * (
            0.2969 * math.sqrt(max(0.0, xc))
            - 0.1260 * xc
            - 0.3516 * xc * xc
            + 0.2843 * xc * xc * xc
            - 0.1015 * xc * xc * xc * xc
        )
        cx = u * chord
        if i == 0:
            upper.append((0.0, 0.0))
        else:
            upper.append((cx, max(0.004 * chord, yt)))
            lower.append((cx, -max(0.004 * chord, yt)))
    return upper + list(reversed(lower))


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


# ---------------------------------------------------------------------------
# Textures & Materials (Oracle Team USA 17 AC50 Livery + Carbon + Net)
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


def _draw_us_flag(dr, x0, y0, w, h):
    dr.rectangle([x0, y0, x0 + w, y0 + h], fill=(242, 244, 248))
    sh = max(2, h // 13)
    for k in range(0, 13, 2):
        yy = y0 + k * sh
        dr.rectangle([x0, yy, x0 + w, min(y0 + h, yy + sh)], fill=(208, 30, 36))
    cw, ch = int(w * 0.42), int(h * 7 / 13)
    dr.rectangle([x0, y0, x0 + cw, y0 + ch], fill=(18, 42, 92))
    for rr in range(4):
        for cc in range(6):
            sx = x0 + int((cc + 0.6) * cw / 6.2)
            sy = y0 + int((rr + 0.6) * ch / 4.2)
            dr.ellipse([sx - 2, sy - 2, sx + 2, sy + 2], fill=(245, 246, 250))


def _stamp_text(base_rgba, text, color, cx, cy, target_w, target_h, rotate_deg=0):
    from PIL import Image, ImageDraw
    f = _pick_font(560)
    probe = ImageDraw.Draw(Image.new("L", (16, 16)))
    bb = probe.textbbox((0, 0), text, font=f)
    tw, th = max(1, bb[2] - bb[0] + 24), max(1, bb[3] - bb[1] + 24)
    mask = Image.new("L", (tw, th), 0)
    ImageDraw.Draw(mask).text((12 - bb[0], 12 - bb[1]), text, font=f, fill=255)
    cropped = mask.crop(mask.getbbox()) if mask.getbbox() else mask
    col = Image.new("RGBA", cropped.size, (*color, 255))
    col.putalpha(cropped)
    if rotate_deg:
        col = col.rotate(rotate_deg, expand=True)
    col = col.resize((max(1, int(target_w)), max(1, int(target_h))), Image.LANCZOS)
    base_rgba.alpha_composite(col, (int(cx - col.width // 2), int(cy - col.height // 2)))


def make_ac50_textures(tex_dir):
    from PIL import Image, ImageDraw
    os.makedirs(tex_dir, exist_ok=True)

    # 1) Dual-Row Hull Livery (2048 x 1024):
    #    Row 0 (PIL y=[0..512), UV v=[0.5..1.0])   = Starboard (n.y < 0): u=0 stern .. u=1 bow
    #    Row 1 (PIL y=[512..1024), UV v=[0.0..0.5]) = Port      (n.y >= 0): u=0 bow   .. u=1 stern
    w, h = 2048, 512
    img = Image.new("RGBA", (w, h * 2), (16, 18, 22, 255))
    dr = ImageDraw.Draw(img)

    for row_idx, is_port in ((0, False), (1, True)):
        y0 = row_idx * h
        y1 = y0 + h
        if not is_port:
            # Bow on right (u > 0.63)
            sx_top, sx_bot = int(w * 0.67), int(w * 0.58)
            dr.polygon([(sx_top, y0), (w, y0), (w, y1), (sx_bot, y1)], fill=(224, 38, 26, 255))
            dr.line([(sx_top, y0), (sx_bot, y1)], fill=(235, 238, 242, 255), width=12)
            dr.rectangle([0, y0 + int(h * 0.16), w, y0 + int(h * 0.19)], fill=(215, 222, 232, 255))
            _draw_us_flag(dr, int(w * 0.54), y0 + int(h * 0.30), 108, 66)
            _stamp_text(img, "ORACLE", (246, 248, 252), int(w * 0.80), y0 + int(h * 0.38), 260, 56)
            _stamp_text(img, "ORACLE TEAM USA", (225, 230, 238), int(w * 0.39), y0 + int(h * 0.38), 270, 32)
            cx17, cy17 = int(w * 0.22), y0 + int(h * 0.38)
            dr.ellipse([cx17 - 44, cy17 - 44, cx17 + 44, cy17 + 44], outline=(190, 198, 210, 255), width=5)
            _stamp_text(img, "17", (224, 38, 26), cx17, cy17, 46, 40)
        else:
            # Port view looking from +Y: bow on LEFT (u < 0.37)
            sx_top, sx_bot = int(w * 0.33), int(w * 0.42)
            dr.polygon([(0, y0), (sx_top, y0), (sx_bot, y1), (0, y1)], fill=(224, 38, 26, 255))
            dr.line([(sx_top, y0), (sx_bot, y1)], fill=(235, 238, 242, 255), width=12)
            dr.rectangle([0, y0 + int(h * 0.16), w, y0 + int(h * 0.19)], fill=(215, 222, 232, 255))
            _draw_us_flag(dr, int(w * 0.40), y0 + int(h * 0.30), 108, 66)
            _stamp_text(img, "ORACLE", (246, 248, 252), int(w * 0.20), y0 + int(h * 0.38), 260, 56)
            _stamp_text(img, "ORACLE TEAM USA", (225, 230, 238), int(w * 0.61), y0 + int(h * 0.38), 270, 32)
            cx17, cy17 = int(w * 0.78), y0 + int(h * 0.38)
            dr.ellipse([cx17 - 44, cy17 - 44, cx17 + 44, cy17 + 44], outline=(190, 198, 210, 255), width=5)
            _stamp_text(img, "17", (224, 38, 26), cx17, cy17, 46, 40)

    hull_png = os.path.join(tex_dir, "ac50_hull_livery.png")
    img.convert("RGB").save(hull_png)

    # 2) Dual-Column Wingsail Livery (2048 x 4096: ~5 mm/px up the 23 m span, was 2048 x 2048):
    #    Col 0 (PIL x=[0..1024),   UV u=[0.0..0.5]) = Starboard (n.y < 0): u_col=0 TE(left) -> 1 LE(right)
    #    Col 1 (PIL x=[1024..2048), UV u=[0.5..1.0]) = Port      (n.y >= 0): u_col=0 LE(left) -> 1 TE(right)
    pw, wh = 1024, 4096
    K = wh / 2048.0                 # vertical scale against the original 2048-px layout
    wimg = Image.new("RGBA", (pw * 2, wh), (18, 20, 25, 255))
    wdr = ImageDraw.Draw(wimg)
    # unidirectional carbon: fine spanwise tows under the paint, so the skin reads as carbon up close
    for xx in range(0, pw * 2, 6):
        wdr.line([(xx, 0), (xx, wh)], fill=(22, 24, 30, 255) if (xx // 6) % 2 else (15, 17, 21, 255), width=3)

    for col_idx, is_port in ((0, False), (1, True)):
        x0 = col_idx * pw
        le_x0 = x0 if is_port else (x0 + pw - int(pw * 0.08))
        wdr.rectangle([le_x0, 0, le_x0 + int(pw * 0.08), wh], fill=(34, 38, 46, 255))
        for k in range(1, 14):          # rib stations
            yy = int(wh * k / 14)
            wdr.line([(x0, yy), (x0 + pw, yy)], fill=(46, 52, 62, 255), width=6)
        te_x0 = (x0 + pw - int(pw * 0.05)) if is_port else x0   # trailing-edge tape
        wdr.rectangle([te_x0, 0, te_x0 + int(pw * 0.05), wh], fill=(28, 31, 37, 255))

        cx = x0 + pw // 2
        # Metric-proportioned US flag band (1.3m wide x 1.0m tall -> 820 x 96 px)
        _draw_us_flag(wdr, x0 + 100, int(wh * 0.21), 820, int(96 * K))
        # Vertical unmirrored "ORACLE" rotated +90 deg CCW (O at bottom, E at top, 9.2m tall -> 820px, 0.72m wide -> 380px)
        _stamp_text(wimg, "ORACLE", (244, 247, 252), cx, int(wh * 0.51), 390, int(820 * K), rotate_deg=90)
        # Square-top "17" badge (1.2m tall -> 115 px, crisp chordwise)
        _stamp_text(wimg, "17", (242, 245, 250), cx, int(wh * 0.11), 540, int(120 * K))
        # Foot chevrons
        for ky in (int(wh * 0.83), int(wh * 0.865)):
            wdr.polygon(
                [(x0 + 140, ky), (cx, ky - int(34 * K)), (x0 + pw - 140, ky),
                 (x0 + pw - 140, ky + int(22 * K)), (cx, ky - int(12 * K)), (x0 + 140, ky + int(22 * K))],
                fill=(224, 42, 28, 255),
            )

    wing_png = os.path.join(tex_dir, "ac50_wing_livery.png")
    wimg.convert("RGB").save(wing_png)

    # 3) Dual-Column Isotropic Jib Texture (2048 x 1024):
    #    1.0 isotropic metric unit = 17.0 m in both height and chord -> pixel circle == 3D circle
    jw, jh = 1024, 1024
    jimg = Image.new("RGBA", (jw * 2, jh), (20, 22, 27, 255))
    jdr = ImageDraw.Draw(jimg)
    for col_idx in (0, 1):
        x0 = col_idx * jw
        for k in range(1, 10):
            yy = int(jh * k / 10)
            jdr.line([(x0, yy), (x0 + jw, yy)], fill=(38, 42, 48, 255), width=4)
        cxj, cyj = x0 + jw // 2, int(jh * (1.0 - 0.25))  # centered at x=3.22m, z=5.32m
        rad = 86
        jdr.ellipse([cxj - rad, cyj - rad, cxj + rad, cyj + rad], outline=(172, 178, 190, 255), width=10)
        _stamp_text(jimg, "17", (224, 38, 28), cxj, cyj, 110, 95)

    jib_png = os.path.join(tex_dir, "ac50_jib_livery.png")
    jimg.convert("RGB").save(jib_png)

    # 4) Carbon Weave & Trampoline Open-Weave Charcoal Mesh Texture
    cw = Image.new("RGB", (256, 256), (22, 25, 30))
    cdr = ImageDraw.Draw(cw)
    for yy in range(0, 256, 8):
        for xx in range(0, 256, 8):
            c = (32, 36, 42) if ((xx + yy) // 8) % 2 == 0 else (16, 18, 22)
            cdr.rectangle([xx, yy, xx + 6, yy + 3], fill=c)
    carbon_png = os.path.join(tex_dir, "ac50_carbon.png")
    cw.save(carbon_png)

    net = Image.new("RGB", (256, 256), (12, 13, 15))
    ndr = ImageDraw.Draw(net)
    for yy in range(0, 256, 32):
        for xx in range(0, 256, 32):
            ndr.rectangle([xx + 4, yy + 4, xx + 28, yy + 28], fill=(24, 26, 30))
    net_png = os.path.join(tex_dir, "ac50_net.png")
    net.save(net_png)

    return hull_png, wing_png, jib_png, carbon_png, net_png


def _mat_pbr(name, rgba, metallic=0.0, roughness=0.35, alpha=1.0):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    return m


def _img_mat(name, img_path, metallic=0.10, roughness=0.26, uv_scale=None):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    tex = nt.nodes.new("ShaderNodeTexImage")
    im = bpy.data.images.load(img_path, check_existing=True)
    im.pack()
    tex.image = im

    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    if uv_scale:
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        nt.links.new(uv.outputs["UV"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    else:
        nt.links.new(uv.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def make_materials(tex_dir):
    hull_png, wing_png, jib_png, carbon_png, net_png = make_ac50_textures(tex_dir)
    return {
        "hull_livery": _img_mat("Hull_Oracle_Livery", hull_png, metallic=0.12, roughness=0.18),
        "wing_livery": _img_mat("Wing_Oracle_Livery", wing_png, metallic=0.06, roughness=0.22),
        "jib_livery": _img_mat("Jib_Oracle_17", jib_png, metallic=0.0, roughness=0.40),
        "carbon": _img_mat("Satin_Carbon_UD", carbon_png, metallic=0.12, roughness=0.28, uv_scale=(14.0, 4.0)),
        "net": _img_mat("Trampoline_Mesh", net_png, metallic=0.0, roughness=0.82, uv_scale=(24.0, 24.0)),
        "eva_deck": _mat_pbr("Cockpit_EVA_Nonskid", (0.06, 0.065, 0.075, 1.0), metallic=0.0, roughness=0.82),
        "flap_carbon": _mat_pbr("Wing_Flap_Carbon", (0.04, 0.042, 0.048, 1.0), metallic=0.04, roughness=0.34, alpha=0.90),
        "glass": _mat_pbr("Smoked_Screen", (0.05, 0.08, 0.11, 1.0), metallic=0.22, roughness=0.08),
        "foil_carbon": _mat_pbr("Foil_HiMod_Carbon", (0.07, 0.075, 0.09, 1.0), metallic=0.16, roughness=0.18),
        "hardware": _mat_pbr("Titanium_Hardware", (0.58, 0.62, 0.68, 1.0), metallic=0.88, roughness=0.24),
        "red_accent": _mat_pbr("Oracle_Red_Accent", (0.88, 0.14, 0.10, 1.0), metallic=0.05, roughness=0.25),
        "rig_wire": _mat_pbr("PBO_Rig_Wire", (0.12, 0.13, 0.15, 1.0), metallic=0.35, roughness=0.42),
    }


# ---------------------------------------------------------------------------
# 1. Twin Wave-Piercing Catamaran Hulls (Watertight Closed-Ring Loft + Trench)
# ---------------------------------------------------------------------------

def _single_hull_ring(x, side_sign):
    """Build closed hull cross-section ring around y_c = side_sign * HULL_Y.
    Reverse-raked wave-piercing bow shifts upper crown aft relative to knife keel near X_BOW.
    Returns list of (px, py, pz, mat_tag).
    """
    yc = side_sign * HULL_Y
    hw = max(0.010, _interp(_HW, x))
    sheer = _interp(_HS, x)
    crown = _interp(_HC, x)
    keel = _interp(_HK, x)
    chine = _interp(_HZ, x)
    trench = max(0.0, _interp(_HT, x))

    # Reverse-raked knife bow sweep over final 1.2 m (keeps keel at X_BOW, rakes upper crown aft)
    bow_t = max(0.0, (x - 6.30) / (X_BOW - 6.30))
    rake_dx = 0.28 * (bow_t ** 1.35)

    # Molded internal divider bridge inside cockpit trench (helm aft / pedestals forward)
    bridge = 0.0
    if -4.10 < x < -3.55:
        d = abs(x - (-3.82)) / 0.27
        bridge = 0.24 * (1.0 - d * d)

    # Local Y offset points outward (+right -> -right relative to hull centerline yc)
    # Build ordered half points (dy >= 0) from bottom keel CL up side -> deck -> top deck CL:
    half = [
        (0.0, keel, "hull_livery", 0.0),
        (hw * 0.42, keel + 0.30 * (chine - keel), "hull_livery", 0.18),
        (hw * 0.80, keel + 0.78 * (chine - keel), "hull_livery", 0.36),
        (hw, chine, "hull_livery", 0.55),                          # crisp hard chine
        (hw * 0.99, chine + 0.55 * (sheer - chine), "hull_livery", 0.72),
        (hw * 0.94, sheer, "hull_livery", 0.90),                   # slight tumblehome sheer
        (hw * 0.86, sheer + 0.025, "carbon", 0.96),                # rolled gunwale lip
    ]
    if trench > 0.03 and hw > 0.28:
        in_w = hw * 0.62
        floor_z = crown - trench + bridge
        half.append((in_w * 0.94, crown - 0.02, "eva_deck", 0.99))
        half.append((in_w * 0.84, floor_z + 0.03, "eva_deck", 0.99))
        half.append((in_w * 0.40, floor_z, "eva_deck", 0.99))
        half.append((0.0, floor_z - 0.01, "eva_deck", 1.00))
    else:
        half.append((hw * 0.62, sheer + 0.52 * (crown - sheer), "carbon", 0.96))
        half.append((hw * 0.36, sheer + 0.84 * (crown - sheer), "carbon", 0.98))
        half.append((hw * 0.16, sheer + 0.96 * (crown - sheer), "carbon", 0.99))
        half.append((0.0, crown, "carbon", 1.00))

    # Build full closed symmetric loop around hull centerline yc
    # Half order guarantees counter-clockwise in YZ plane when mirrored cleanly
    full = []
    for dy, zz, tg, zfrac in half:
        full.append((x - rake_dx * zfrac, yc + dy, zz, tg))
    for dy, zz, tg, zfrac in reversed(half[1:-1]):
        full.append((x - rake_dx * zfrac, yc - dy, zz, tg))
    return full


def build_hull(mats):
    bm = bmesh.new()
    base_xs = [X_STERN + (X_BOW - X_STERN) * i / 68.0 for i in range(69)]
    key_xs = [-7.50, -5.50, -3.82, -0.50, 0.795, 1.005, 6.45, 7.15, 7.50]
    xs = []
    for x in sorted(base_xs + key_xs):
        if not xs or abs(x - xs[-1]) > 0.035:
            xs.append(x)
    if abs(xs[-1] - X_BOW) > 1e-4:
        xs[-1] = X_BOW

    mat_map = {"hull_livery": 0, "carbon": 1, "eva_deck": 2}
    uv_layer = bm.loops.layers.uv.new("UVMap")

    for side_sign in (+1.0, -1.0):
        bm_rings, ring_tags = [], []
        for x in xs:
            ring = _single_hull_ring(x, side_sign)
            bm_r = [bm.verts.new(Vector((px, py, pz))) for (px, py, pz, _) in ring]
            bm_rings.append(bm_r)
            ring_tags.append([tg for (_, _, _, tg) in ring])

        nv = len(bm_rings[0])
        for i in range(len(bm_rings) - 1):
            r0, r1 = bm_rings[i], bm_rings[i + 1]
            tags = ring_tags[i]
            for j in range(nv):
                jn = (j + 1) % nv
                f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
                pair = (tags[j], tags[jn])
                if "eva_deck" in pair:
                    t_mid = "eva_deck"
                elif "carbon" in pair:
                    t_mid = "carbon"
                else:
                    t_mid = "hull_livery"
                f.material_index = mat_map[t_mid]

        _cap_ring_strips(bm, bm_rings[0], flip=True, mat_idx=1)
        _cap_ring_strips(bm, bm_rings[-1], flip=False, mat_idx=0)

    # Dual-row UV mapping (n.y < 0 = top row stern->bow; n.y >= 0 = bottom row bow->stern)
    loa = X_BOW - X_STERN
    bm.normal_update()
    for f in bm.faces:
        is_port = f.normal.y >= 0.0
        for lp in f.loops:
            co = lp.vert.co
            u = _clamp01(((X_BOW - co.x) if is_port else (co.x - X_STERN)) / loa)
            v_loc = _clamp01((co.z - Z_KEEL_MIN) / (Z_DECK_MAX - Z_KEEL_MIN))
            v = (0.01 + 0.48 * v_loc) if is_port else (0.51 + 0.48 * v_loc)
            lp[uv_layer].uv = (u, v)

    me = bpy.data.meshes.new("Hull_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Hull", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["hull_livery"])
    ob.data.materials.append(mats["carbon"])
    ob.data.materials.append(mats["eva_deck"])
    _ensure_outward_normals(ob)
    _smooth(ob, 36.0)
    return ob


# ---------------------------------------------------------------------------
# 2. Structural Crossbeams (`Frame`), Central Nacelle Pod, Trampoline & Deck
# ---------------------------------------------------------------------------

def _nacelle_r(x):
    # Central pod runs X = [-2.20 .. +3.60], peaking at crossbeam X = 1.005
    u = _clamp01((3.60 - x) / 5.80)
    if u < 0.30:
        t = math.sqrt(max(0.0, u) / 0.30)
    else:
        t = max(0.0, 1.0 - 0.92 * ((u - 0.30) / 0.70) ** 1.7)
    return 0.42 * (0.18 + 0.82 * t)


def build_frame_and_nacelle(mats):
    # 1) Pod_Nacelle under front crossbeam (gloss/satin carbon with UVMap)
    bm_p = bmesh.new()
    uv_p = bm_p.loops.layers.uv.new("UVMap")
    pod_rings = []
    for i in range(36):
        t = i / 35.0
        xx = -2.20 + 5.80 * t
        r = _nacelle_r(xx)
        zc = 0.82 + 0.08 * t
        ring = []
        for k in range(28):
            th = 2.0 * math.pi * k / 28.0
            c, s = math.cos(th), math.sin(th)
            py = 1.18 * r * math.copysign(abs(c) ** 0.85, c)
            pz = zc + 0.95 * r * math.copysign(abs(s) ** 0.85, s)
            ring.append(Vector((xx, py, pz)))
        pod_rings.append(ring)
    _append_loft(bm_p, pod_rings, mat_idx=0, cap_start=True, cap_end=True)

    for f in bm_p.faces:
        for lp in f.loops:
            lp[uv_p].uv = (_clamp01((lp.vert.co.x + 2.20) / 5.80), _clamp01((lp.vert.co.y + 0.55) / 1.10))

    me_p = bpy.data.meshes.new("Pod_Nacelle_Mesh")
    bm_p.to_mesh(me_p)
    bm_p.free()
    ob_p = bpy.data.objects.new("Pod_Nacelle", me_p)
    bpy.context.collection.objects.link(ob_p)
    ob_p.data.materials.append(mats["carbon"])
    _ensure_outward_normals(ob_p)
    _smooth(ob_p, 35.0)

    # 2) Frame (Arched Front Crossbeam + Rear Crossbeam + Traveler + Spine + Bowsprit + Martingale)
    bm = bmesh.new()

    def _add_crossbeam(bx, z_center, z_end, chord_c, h_c, chord_e, h_e, n_st=41, belly_fn=None):
        rings = []
        ye = HULL_Y - 0.06
        for k in range(n_st):
            y = -ye + 2.0 * ye * k / (n_st - 1)
            q = abs(y) / ye
            zz = z_center + (z_end - z_center) * (q ** 1.75)
            ch = chord_c + (chord_e - chord_c) * (q ** 1.4)
            hh = h_c + (h_e - h_c) * (q ** 1.4)
            flare = 1.0 + 0.25 * (max(0.0, q - 0.72) / 0.28) ** 2
            bl = belly_fn(y) if belly_fn else 0.0
            prof = _naca_section(chord=ch * flare, t_ratio=hh / max(ch, 0.1), n_pts=28, close_te=True)
            rings.append([Vector((bx + 0.45 * ch * flare - a, y, zz + b * (1.0 + bl if b < 0 else 1.0))) for (a, b) in prof])
        _append_loft(bm, rings, mat_idx=0, cap_start=True, cap_end=True)

    # Forward arched beam reaching z=1.22m under Pivot_Mast dome, flaring cleanly into hull inner decks
    _add_crossbeam(
        FRONT_BEAM_X, 1.18, _interp(_HC, FRONT_BEAM_X) - 0.16,
        1.10, 0.42, 0.85, 0.34,
        belly_fn=lambda y: 0.38 * max(0.0, 1.0 - (y / 0.85) ** 2),
    )
    # Rear crossbeam
    _add_crossbeam(
        REAR_BEAM_X, _interp(_HC, REAR_BEAM_X) - 0.10, _interp(_HC, REAR_BEAM_X) - 0.16,
        0.65, 0.26, 0.54, 0.22,
    )

    # Wing step dome & titanium mast ball right under Pivot_Mast (1.005, 0, 1.25)
    _new_tube(bm, [(FRONT_BEAM_X, 0.0, 1.10), (FRONT_BEAM_X, 0.0, 1.24)], lambda k, n: (0.28, 0.36), n_circ=20, mat_idx=0)
    _new_tube(bm, [(FRONT_BEAM_X, 0.0, 1.21), (FRONT_BEAM_X, 0.0, 1.32)], lambda k, n: (0.09, 0.09), n_circ=14, mat_idx=1)

    # Central aero spine from Rear Beam into Nacelle tail
    _new_tube(
        bm,
        [(REAR_BEAM_X - 0.15, 0.0, 0.72), (-3.50, 0.0, 0.76), (-1.90, 0.0, 0.80)],
        lambda k, n: (0.14, 0.10),
        n_circ=14,
        mat_idx=0,
    )

    # Aft mainsheet traveler bar across rear beam + central car
    tz = _interp(_HC, REAR_BEAM_X) + 0.02
    _new_tube(bm, [(REAR_BEAM_X, -2.6, tz), (REAR_BEAM_X, 2.6, tz)], lambda k, n: (0.038, 0.032), n_circ=12, mat_idx=1)

    # Tapered carbon bowsprit out of nacelle nose (3.20 -> 6.75) + vertical martingale strut under sprit
    _new_tube(
        bm,
        [(3.20, 0.0, 0.90), (4.80, 0.0, 0.98), (SPRIT_TIP_X, 0.0, 1.06)],
        lambda k, n: (0.105 * (1.0 - 0.42 * (k / (n - 1))), 0.095 * (1.0 - 0.42 * (k / (n - 1)))),
        n_circ=16,
        mat_idx=0,
    )
    # Martingale strut kept cleanly >= 0.45 inside Frame ("deck") so it doesn't distort rig_min_z
    mx = 5.10
    _new_tube(bm, [(mx, 0.0, 0.99), (mx, 0.0, 0.42)], lambda k, n: (0.045, 0.024), n_circ=12, mat_idx=0)
    _new_tube(bm, [(SPRIT_TIP_X - 0.04, 0.0, 1.04), (mx, 0.0, 0.44), (3.10, 0.0, 0.76)], lambda k, n: (0.012, 0.012), n_circ=8, mat_idx=1)

    # Generate UV projection for carbon weave mapping
    uvl = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uvl].uv = (_clamp01((lp.vert.co.x - X_STERN) / 15.0), _clamp01((lp.vert.co.y + HULL_Y) / (2.0 * HULL_Y)))

    me = bpy.data.meshes.new("Frame_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Frame", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["carbon"])
    ob.data.materials.append(mats["hardware"])
    _ensure_outward_normals(ob)
    _smooth(ob, 35.0)
    return ob_p, ob


def build_trampoline(mats):
    """Build thin closed solid trampoline slabs (6mm thick) port & starboard -> 0 non-manifold."""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    x0, x1 = REAR_BEAM_X + 0.25, FRONT_BEAM_X - 0.45
    nx, ny = 24, 10
    thick = 0.008

    for side_sign in (+1.0, -1.0):
        top_grid, bot_grid = [], []
        for i in range(nx + 1):
            t = i / nx
            xx = x0 + (x1 - x0) * t
            yi = 0.14 if xx < -2.10 else max(0.14, 1.15 * _nacelle_r(xx) - 0.02)
            yo = HULL_Y - _interp(_HW, xx) * 0.85
            zt = _interp(_HC, xx) - 0.18
            rt, rb = [], []
            for j in range(ny + 1):
                s = j / ny
                yy = side_sign * (yi + (yo - yi) * s)
                sag = 0.014 * math.sin(math.pi * t) * math.sin(math.pi * s)
                rt.append(bm.verts.new(Vector((xx, yy, zt - sag))))
                rb.append(bm.verts.new(Vector((xx, yy, zt - sag - thick))))
            top_grid.append(rt)
            bot_grid.append(rb)

        for i in range(nx):
            for j in range(ny):
                bm.faces.new([top_grid[i][j], top_grid[i + 1][j], top_grid[i + 1][j + 1], top_grid[i][j + 1]])
                bm.faces.new([bot_grid[i][j], bot_grid[i][j + 1], bot_grid[i + 1][j + 1], bot_grid[i + 1][j]])

        # Stitch closed perimeter walls around all 4 edges
        for i in range(nx):
            bm.faces.new([top_grid[i][0], bot_grid[i][0], bot_grid[i + 1][0], top_grid[i + 1][0]])
            bm.faces.new([top_grid[i][ny], top_grid[i + 1][ny], bot_grid[i + 1][ny], bot_grid[i][ny]])
        for j in range(ny):
            bm.faces.new([top_grid[0][j], top_grid[0][j + 1], bot_grid[0][j + 1], bot_grid[0][j]])
            bm.faces.new([top_grid[nx][j], bot_grid[nx][j], bot_grid[nx][j + 1], top_grid[nx][j + 1]])  # fix below

    bm.free()
    # Rebuild Trampoline using explicit closed cross-section strips so perimeter stitching is guaranteed error-free
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    for side_sign in (+1.0, -1.0):
        slab_rings = []
        for i in range(nx + 1):
            t = i / nx
            xx = x0 + (x1 - x0) * t
            yi = 0.14 if xx < -2.10 else max(0.14, 1.15 * _nacelle_r(xx) - 0.02)
            yo = HULL_Y - _interp(_HW, xx) * 0.85
            zt = _interp(_HC, xx) - 0.18
            # Closed thin slab section: top edge yi->yo, bottom edge yo->yi
            ring = []
            for j in range(ny + 1):
                s = j / ny
                yy = side_sign * (yi + (yo - yi) * s)
                sag = 0.014 * math.sin(math.pi * t) * math.sin(math.pi * s)
                ring.append(Vector((xx, yy, zt - sag)))
            for j in range(ny, -1, -1):
                s = j / ny
                yy = side_sign * (yi + (yo - yi) * s)
                sag = 0.014 * math.sin(math.pi * t) * math.sin(math.pi * s)
                ring.append(Vector((xx, yy, zt - sag - thick)))
            slab_rings.append(ring)
        _append_loft(bm, slab_rings, mat_idx=0, cap_start=True, cap_end=True)

        # Perimeter bolt-rope frame along inner & outer edges
        for edge_y_fn in (
            lambda xx: side_sign * (0.14 if xx < -2.10 else max(0.14, 1.15 * _nacelle_r(xx) - 0.02)),
            lambda xx: side_sign * (HULL_Y - _interp(_HW, xx) * 0.85),
        ):
            r_pts = [(x0 + (x1 - x0) * k / 16, edge_y_fn(x0 + (x1 - x0) * k / 16), _interp(_HC, x0 + (x1 - x0) * k / 16) - 0.18) for k in range(17)]
            _new_tube(bm, r_pts, lambda k, n: (0.024, 0.024), n_circ=10, mat_idx=1)

    for f in bm.faces:
        for lp in f.loops:
            lp[uvl].uv = (_clamp01((lp.vert.co.x - x0) / (x1 - x0)), _clamp01(abs(lp.vert.co.y) / HULL_Y))

    me = bpy.data.meshes.new("Trampoline_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Trampoline", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["net"])
    ob.data.materials.append(mats["carbon"])
    _ensure_outward_normals(ob)
    _smooth(ob, 35.0)
    return ob


def build_deck_fittings(mats):
    """Pedestals, helm stations, smoked windscreens, foil case collars, rudder transom boxes, tie-bar."""
    bm = bmesh.new()
    for side in (+1.0, -1.0):
        yc = side * HULL_Y
        # Grinder pedestals & helm wheel recessed inside hull cockpit trenches
        for px in (-1.30, -2.75):
            zf = _interp(_HC, px) - _interp(_HT, px)
            _new_tube(bm, [(px, yc, zf - 0.02), (px, yc, zf + 0.46)], lambda k, n: (0.11 * (1.0 - 0.25 * k), 0.09 * (1.0 - 0.25 * k)), n_circ=12, mat_idx=0)
            _new_tube(bm, [(px, yc - 0.14, zf + 0.42), (px, yc + 0.14, zf + 0.42)], lambda k, n: (0.024, 0.024), n_circ=10, mat_idx=1)
        # Helm binnacle & steering pod aft (-4.60)
        zf_h = _interp(_HC, -4.60) - _interp(_HT, -4.60)
        _new_tube(bm, [(-4.60, yc, zf_h - 0.02), (-4.60, yc, zf_h + 0.36)], lambda k, n: (0.09, 0.08), n_circ=12, mat_idx=0)

        # Low smoked aero windscreens seated into forward end of trench coamings
        for wx in (-0.30, -3.70):
            sc_z = _interp(_HC, wx)
            hw = _interp(_HW, wx)
            pts = [
                (wx - 0.28, yc - side * hw * 0.56, sc_z - 0.03),
                (wx + 0.08, yc - side * hw * 0.25, sc_z + 0.08),
                (wx + 0.14, yc, sc_z + 0.09),
                (wx + 0.08, yc + side * hw * 0.25, sc_z + 0.08),
                (wx - 0.28, yc + side * hw * 0.56, sc_z - 0.03),
            ]
            _new_tube(bm, pts, lambda k, n: (0.03 * math.sin(math.pi * (k + 0.3) / (n - 0.4)) + 0.01, 0.055), n_circ=12, mat_idx=2)

        # Foil cassette collar housing around daggerboard entry at (0.795, ±3.5489)
        zc_f = _interp(_HC, BOARD_X)
        _new_tube(bm, [(BOARD_X - 0.36, side * BOARD_Y, zc_f - 0.02), (BOARD_X + 0.36, side * BOARD_Y, zc_f + 0.08)], lambda k, n: (0.11, 0.10), n_circ=14, mat_idx=0)

        # Transom rudder cassette housing (-7.46 .. -7.64)
        zc_r = _interp(_HC, X_STERN)
        _new_tube(bm, [(-7.44, yc, zc_r * 0.45), (-7.64, yc, zc_r * 0.45)], lambda k, n: (0.08, 0.42), n_circ=12, mat_idx=0)

        # Shroud chainplate fairing on outboard sheer at (-0.35, ±4.22, 0.85)
        _new_tube(bm, [(-0.42, side * (HULL_Y + 0.38), 0.78), (-0.28, side * (HULL_Y + 0.42), 0.90)], lambda k, n: (0.04, 0.06), n_circ=10, mat_idx=1)

    # Steering tie-bar linking both hull tillers across aft deck (-6.50)
    z_tb = _interp(_HC, -6.50) + 0.14
    _new_tube(bm, [(-6.50, -(HULL_Y - 0.04), z_tb), (-6.50, (HULL_Y - 0.04), z_tb)], lambda k, n: (0.035, 0.022), n_circ=12, mat_idx=1)

    uvl = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uvl].uv = (_clamp01((lp.vert.co.x - X_STERN) / 15.0), _clamp01((lp.vert.co.y + HULL_Y) / (2.0 * HULL_Y)))

    me = bpy.data.meshes.new("Deck_Fittings_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Deck_Fittings", me)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["carbon"])
    ob.data.materials.append(mats["hardware"])
    ob.data.materials.append(mats["glass"])
    _ensure_outward_normals(ob)
    _smooth(ob, 35.0)
    return ob


# ---------------------------------------------------------------------------
# 3. AC50 J/L Daggerboard Hydrofoils & Twin T-Rudders
# ---------------------------------------------------------------------------

def build_j_foil(side_name, side_sign, pivot_ob, mats):
    """Build port (side_sign=+1) or starboard (side_sign=-1) AC50 J/L-shaped hydrofoil.
    Passes through deck slot at (0.795, ±3.5489), curves inboard to lower tip Z = -2.75 m exact.
    """
    bm = bmesh.new()
    y_slot = side_sign * BOARD_Y

    # Continuous J/L spine points in YZ plane from head (+1.32) down, curving cleanly inboard to wingtip
    # 0..10 vertical trunk -> 11..18 knee bend -> 19..34 inboard lifting horizontal foil reaching exact Z = -2.75
    spine = []
    # Vertical shaft through deck slot (+1.32 down to -1.78)
    for k in range(11):
        t = k / 10.0
        zz = 1.32 + t * (-1.78 - 1.32)
        spine.append((BOARD_X, y_slot, zz, 0.56 - 0.04 * t, Vector((0.0, -side_sign, 0.0))))

    # Smooth 90-deg knee bend curving inboard toward centerline (r=0.97m -> knee center at y = side_sign*(3.5489-0.97), z=-1.78)
    # Wait: bottom of radius r=0.97 reaches exact z = -1.78 - 0.97 = -2.750 m!
    r_bend = 0.97
    cy_bend = side_sign * (BOARD_Y - r_bend)
    cz_bend = -1.78
    for k in range(1, 11):
        ang = (math.pi * 0.5) * (k / 10.0)
        yy = cy_bend + side_sign * r_bend * math.cos(ang)
        zz = cz_bend - r_bend * math.sin(ang)
        n_dir = Vector((0.0, -side_sign * math.cos(ang), math.sin(ang))).normalized()
        spine.append((BOARD_X - 0.04 * math.sin(ang), yy, zz, 0.52 - 0.06 * (k / 10.0), n_dir))

    # Inboard lifting wing tapering gracefully inward from knee (-2.75) toward y = ±1.42 (slightly anhedral/flat then upturned tip)
    for k in range(1, 13):
        t = k / 12.0
        yy = cy_bend - side_sign * (1.16 * t)
        zz = DRAFT_Z + 0.04 * (t ** 1.4) + 0.12 * (max(0.0, t - 0.72) / 0.28) ** 2
        ch = 0.46 * (1.0 - 0.45 * (t ** 1.3))
        x_sh = BOARD_X - 0.04 - 0.14 * (t ** 1.4)
        n_dir = Vector((0.0, -0.04 * t, 1.0)).normalized()
        spine.append((x_sh, yy, zz, ch, n_dir))

    rings = []
    for (sx, sy, sz, ch, n_dir) in spine:
        prof = _naca_section(chord=ch, t_ratio=0.115, n_pts=32, close_te=True)
        rings.append([Vector((sx + 0.28 * ch - cx, sy, sz)) + n_dir * cz for (cx, cz) in prof])
    _append_loft(bm, rings, mat_idx=0, cap_start=True, cap_end=True)

    # Cap top collar hardware block
    _new_tube(bm, [(BOARD_X, y_slot, 1.24), (BOARD_X, y_slot, 1.34)], lambda k, n: (0.28, 0.08), n_circ=14, mat_idx=1)

    me = bpy.data.meshes.new(f"Daggerboard_{side_name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(f"Daggerboard_{side_name}", me)
    ob["appendage"] = True
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["foil_carbon"])
    ob.data.materials.append(mats["hardware"])
    _ensure_outward_normals(ob)
    _smooth(ob, 30.0)
    _parent_to_pivot(ob, pivot_ob)
    return ob


def build_t_rudder(side_name, side_sign, pivot_ob, mats):
    """Build port/stbd transom T-rudder parented to Pivot_Rudder_Port/Stbd (-7.605, ±3.803, -0.05)."""
    rx = -7.605
    ry = side_sign * HULL_Y
    ez = -2.08
    bm = bmesh.new()

    # Vertical NACA 0011 rudder strut (+0.92 down to -2.08)
    n_s = 14
    s_rings = []
    for k in range(n_s):
        t = k / (n_s - 1)
        zz = 0.92 + t * (ez - 0.92)
        ch = 0.42 - 0.12 * t
        prof = _naca_section(chord=ch, t_ratio=0.11, n_pts=28, close_te=True)
        s_rings.append([Vector((rx + 0.25 * ch - cx, ry + cz, zz)) for (cx, cz) in prof])
    _append_loft(bm, s_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Streamlined torpedo junction pod at bottom of rudder blade
    _new_tube(
        bm,
        [(rx + 0.24, ry, ez), (rx + 0.02, ry, ez), (rx - 0.36, ry, ez)],
        lambda k, n: [0.02, 0.06, 0.015][k] * Vector((1.0, 1.0)).to_tuple() if False else (
            [0.018, 0.058, 0.015][k], [0.018, 0.058, 0.015][k]
        ),
        n_circ=14,
        mat_idx=0,
    )

    # Horizontal T-elevator wing (span 1.48 m)
    n_e = 21
    e_rings = []
    for k in range(n_e):
        u = k / (n_e - 1)
        s = 2.0 * u - 1.0
        yy = ry + 0.74 * s
        ch = 0.32 * (1.0 - 0.45 * (abs(s) ** 1.5))
        x_le = rx + 0.15 * ch - 0.08 * (abs(s) ** 1.5)
        prof = _naca_section(chord=ch, t_ratio=0.10, n_pts=28, close_te=True)
        e_rings.append([Vector((x_le - cx, yy, ez + cz)) for (cx, cz) in prof])
    _append_loft(bm, e_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Sleek carbon tiller arm forward from rudder head (+0.92) to steering tie-bar (-6.50)
    z_tb = _interp(_HC, -6.50) + 0.14
    _new_tube(bm, [(rx, ry, 0.90), (-6.46, ry - side_sign * 0.04, z_tb)], lambda k, n: (0.042, 0.032), n_circ=10, mat_idx=1)
    _new_tube(bm, [(rx, ry, 0.25), (-7.48, ry, 0.25)], lambda k, n: (0.045, 0.045), n_circ=10, mat_idx=1)
    _new_tube(bm, [(rx, ry, 0.835), (-7.48, ry, 0.835)], lambda k, n: (0.045, 0.045), n_circ=10, mat_idx=1)

    me = bpy.data.meshes.new(f"Rudder_{side_name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(f"Rudder_{side_name}", me)
    ob["appendage"] = True
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mats["foil_carbon"])
    ob.data.materials.append(mats["hardware"])
    _ensure_outward_normals(ob)
    _smooth(ob, 30.0)
    _parent_to_pivot(ob, pivot_ob)
    return ob


# ---------------------------------------------------------------------------
# 4. Rigid Slotted 3-Flap Wingsail, Jib & Standing Rigging
# ---------------------------------------------------------------------------

def _wing_geom(h):
    """AC50 square-top wingsail geometry at local span height h (0..WING_SPAN).
    Root chord ~4.35 m tapering cleanly to 1.85 m square-top head, centered along Pivot_Mast X=1.005.
    """
    t = _clamp01(h / WING_SPAN)
    c = 4.35 + (1.85 - 4.35) * (t ** 1.18)
    cm = 0.54 * c
    rake_x = -0.35 * t
    x_le = FRONT_BEAM_X + 0.25 * cm + rake_x
    x_te = x_le - cm
    cf = 0.42 * c
    xf_le = x_te - 0.04 * c
    return c, cm, x_le, x_te, cf, xf_le


def build_wingsail_jib_and_rigging(pivots, mats):
    piv_mast = pivots["Pivot_Mast"]
    uv_map = None

    # 1) Main D-Section Wingsail Element + Ribs + Base Boom (parented to Pivot_Mast)
    bm_w = bmesh.new()
    uvl = bm_w.loops.layers.uv.new("UVMap")
    n_h = 46
    rings = []
    for i in range(n_h):
        h = WING_SPAN * i / (n_h - 1)
        c, cm, x_le, x_te, cf, xf_le = _wing_geom(h)
        prof = _d_section(chord=cm, t_ratio=0.23, n_pts=36)
        rings.append([Vector((x_le - cx, cz, WING_FOOT + h)) for (cx, cz) in prof])
    _append_loft(bm_w, rings, mat_idx=0, cap_start=True, cap_end=True)

    # Raised rib bands + hinge arms across slot
    for k in range(1, 14):
        h = WING_SPAN * k / 14.0
        c, cm, x_le, x_te, cf, xf_le = _wing_geom(h)
        hx = xf_le - 0.10 * cf
        _new_tube(bm_w, [(x_te + 0.14, 0.0, WING_FOOT + h), (hx - 0.03, 0.0, WING_FOOT + h)], lambda kk, nn: (0.025, 0.035), n_circ=10, mat_idx=1)

    # Carbon base control boom sitting over mast ball (z = 1.28 .. 1.44)
    c0, cm0, xl0, xt0, cf0, xfl0 = _wing_geom(0.0)
    _new_tube(
        bm_w,
        [(xl0 + 0.08, 0.0, 1.35), (xt0, 0.0, 1.34), (xfl0 - cf0 + 0.15, 0.0, 1.32)],
        lambda k, n: (0.11 - 0.02 * (k / (n - 1)), 0.095),
        n_circ=16,
        mat_idx=1,
    )

    # Project dual-column UVs so graphics read unmirrored on both starboard (n.y<0) and port (n.y>=0)
    bm_w.normal_update()
    for f in bm_w.faces:
        if f.material_index == 0:
            is_port = f.normal.y >= 0.0
            for lp in f.loops:
                co = lp.vert.co
                h = _clamp01((co.z - WING_FOOT) / WING_SPAN) * WING_SPAN
                _, cm, x_le, x_te, _, _ = _wing_geom(h)
                u_col = _clamp01(((x_le - co.x) if is_port else (co.x - x_te)) / max(cm, 0.1))
                u = (0.51 + 0.48 * u_col) if is_port else (0.01 + 0.48 * u_col)
                v = _clamp01((co.z - WING_FOOT) / WING_SPAN)
                lp[uvl].uv = (u, v)

    me_w = bpy.data.meshes.new("Wingsail_Main_Mesh")
    bm_w.to_mesh(me_w)
    bm_w.free()
    ob_w = bpy.data.objects.new("Wingsail_Main", me_w)
    bpy.context.collection.objects.link(ob_w)
    ob_w.data.materials.append(mats["wing_livery"])
    ob_w.data.materials.append(mats["carbon"])
    _ensure_outward_normals(ob_w)
    _smooth(ob_w, 32.0)
    _parent_to_pivot(ob_w, piv_mast)

    # 2) Three Articulated Slotted Wing Flaps (Mast_Flap_1..3, parented to Pivot_Mast)
    flap_splits = [(0.005, 0.325), (0.335, 0.655), (0.665, 0.995)]
    flaps = []
    for idx, (t0, t1) in enumerate(flap_splits, 1):
        bm_f = bmesh.new()
        f_rings = []
        n_fh = 18
        for k in range(n_fh):
            t = t0 + (t1 - t0) * k / (n_fh - 1)
            h = t * WING_SPAN
            c, cm, x_le, x_te, cf, xf_le = _wing_geom(h)
            prof = _naca_section(chord=cf, t_ratio=0.13, n_pts=28, close_te=True)
            f_rings.append([Vector((xf_le - cx, cz, WING_FOOT + h)) for (cx, cz) in prof])
        _append_loft(bm_f, f_rings, mat_idx=0, cap_start=True, cap_end=True)

        me_f = bpy.data.meshes.new(f"Mast_Flap_{idx}_Mesh")
        bm_f.to_mesh(me_f)
        bm_f.free()
        ob_f = bpy.data.objects.new(f"Mast_Flap_{idx}", me_f)
        bpy.context.collection.objects.link(ob_f)
        ob_f.data.materials.append(mats["flap_carbon"])
        _ensure_outward_normals(ob_f)
        _smooth(ob_f, 32.0)
        _parent_to_pivot(ob_f, piv_mast)
        flaps.append(ob_f)

    # 3) High-Aspect Self-Tacking Jib (closed symmetric thin 8mm manifold slab -> 0 non-manifold)
    bm_j = bmesh.new()
    uv_j = bm_j.loops.layers.uv.new("UVMap")
    tack = Vector((SPRIT_TIP_X - 0.04, 0.0, 1.07))
    hound_h = 16.5
    _, _, hx_le, _, _, _ = _wing_geom(hound_h)
    head = Vector((hx_le - 0.15, 0.0, WING_FOOT + hound_h))
    clew = Vector((FRONT_BEAM_X + 0.55, 0.0, 1.48))

    ns, nt = 26, 12
    j_rings = []
    half_th = 0.005
    for i in range(ns + 1):
        s = i / ns
        L = tack.lerp(head, s)
        R = clew.lerp(head - Vector((0.48, 0.0, 0.0)) * (s ** 1.4), s)
        ring = []
        for j in range(nt + 1):
            t = j / nt
            pt = L.lerp(R, t)
            ring.append(Vector((pt.x, half_th * math.sin(math.pi * (0.08 + 0.84 * t)), pt.z)))
        for j in range(nt, -1, -1):
            t = j / nt
            pt = L.lerp(R, t)
            ring.append(Vector((pt.x, -half_th * math.sin(math.pi * (0.08 + 0.84 * t)), pt.z)))
        j_rings.append(ring)
    _append_loft(bm_j, j_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Dual-column isotropic metric UVs (17.0 m scale in both u and v) for circular "17" ring
    bm_j.normal_update()
    j_scale = 17.0
    x_ref = 3.22
    for f in bm_j.faces:
        is_port = f.normal.y >= 0.0
        for lp in f.loops:
            co = lp.vert.co
            u_iso = _clamp01(0.5 + (((x_ref - co.x) if is_port else (co.x - x_ref)) / j_scale))
            v_iso = _clamp01((co.z - 1.07) / j_scale)
            u = (0.5 + 0.5 * u_iso) if is_port else (0.5 * u_iso)
            lp[uv_j].uv = (u, v_iso)

    me_j = bpy.data.meshes.new("Jib_Mesh")
    bm_j.to_mesh(me_j)
    bm_j.free()
    ob_j = bpy.data.objects.new("Jib", me_j)
    bpy.context.collection.objects.link(ob_j)
    ob_j.data.materials.append(mats["jib_livery"])
    _ensure_outward_normals(ob_j)
    _smooth(ob_j, 35.0)

    # 4) Standing Rigging Wires (Shrouds, Forestay, Whiskers, Mainsheet)
    bm_r = bmesh.new()
    _, _, hx_sh, _, _, _ = _wing_geom(16.8)
    hound_pt = (hx_sh - 0.18, 0.0, WING_FOOT + 16.8)
    for side in (+1.0, -1.0):
        # Shrouds to hull chainplates (-0.35, ±4.22, 0.84) -> mast_length_z = 23.44 m
        _new_tube(bm_r, [hound_pt, (-0.35, side * (HULL_Y + 0.40), 0.84)], lambda k, n: (0.015, 0.015), n_circ=8, mat_idx=0)
        # Bowsprit whisker stays to both reverse-raked hull tips
        _new_tube(bm_r, [(SPRIT_TIP_X, 0.0, 1.06), (7.10, side * HULL_Y, 0.30)], lambda k, n: (0.012, 0.012), n_circ=8, mat_idx=0)
        # Under-trampoline X-bracing cables
        _new_tube(
            bm_r,
            [(FRONT_BEAM_X - 0.35, side * (HULL_Y - 0.45), 0.82), (REAR_BEAM_X + 0.25, -side * (HULL_Y - 0.42), 0.78)],
            lambda k, n: (0.011, 0.011),
            n_circ=8,
            mat_idx=0,
        )
    # Forestay along jib luff
    _new_tube(bm_r, [(SPRIT_TIP_X - 0.02, 0.0, 1.07), (head.x, 0.0, head.z + 0.65)], lambda k, n: (0.015, 0.015), n_circ=8, mat_idx=0)
    # Center mainsheet tackle down to rear crossbeam traveler
    tz = _interp(_HC, REAR_BEAM_X) + 0.02
    _new_tube(bm_r, [(REAR_BEAM_X, 0.0, tz), (FRONT_BEAM_X - 2.60, 0.0, 1.28)], lambda k, n: (0.014, 0.014), n_circ=8, mat_idx=0)

    me_r = bpy.data.meshes.new("Rig_Wires_Mesh")
    bm_r.to_mesh(me_r)
    bm_r.free()
    ob_r = bpy.data.objects.new("Rig_Wires", me_r)
    bpy.context.collection.objects.link(ob_r)
    ob_r.data.materials.append(mats["rig_wire"])
    _ensure_outward_normals(ob_r)
    _smooth(ob_r, 35.0)
    return ob_w, flaps, ob_j, ob_r


# ---------------------------------------------------------------------------
# Assembly
# ---------------------------------------------------------------------------

def build_ac50(out_blend):
    _clear_scene()
    tex_dir = os.path.join(os.path.dirname(out_blend), "textures")
    mats = make_materials(tex_dir)

    build_hull(mats)
    build_frame_and_nacelle(mats)
    build_trampoline(mats)
    build_deck_fittings(mats)

    piv_list = cad.place_pivots(SPEC_PIVOTS_GLTF)
    bpy.context.view_layer.update()
    pivots = {o.name: o for o in piv_list}

    build_j_foil("Port", +1.0, pivots["Pivot_Foil_Port"], mats)
    build_j_foil("Stbd", -1.0, pivots["Pivot_Foil_Stbd"], mats)
    build_t_rudder("Port", +1.0, pivots["Pivot_Rudder_Port"], mats)
    build_t_rudder("Stbd", -1.0, pivots["Pivot_Rudder_Stbd"], mats)
    build_wingsail_jib_and_rigging(pivots, mats)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(out_blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    print(f"Built AC50 model saved to: {out_blend}")


def main():
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1:]
    else:
        args = []
    if not args:
        raise SystemExit("Usage: blender --background --python build_ac50.py -- <out_blend>")
    build_ac50(os.path.abspath(args[0]))


if __name__ == "__main__":
    main()
