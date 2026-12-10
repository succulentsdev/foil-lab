"""Procedural AC72 (2013 America's Cup foiling wing-sail catamaran), bpy — upgraded for FoilLabUnity BoatPipeline.

Supports CLI: blender --background --python build_ac72.py -- <out_blend>

Upgrades vs baseline builder:
- Removes Blender-3 shim and uses boat_cad.set_auto_smooth() fallback + finalize_mesh() (weld seam duplicates,
  remove degenerate faces, orient per-island outward normals).
- Packs generated decal, trampoline net, and carbon weave PNG textures under <out_blend_dir>/textures/.
- Game-ready tri budget (~46k-52k tris / <= 1.7 MB GLB vs baseline 123,850 tris / 3.01 MB) preserving exact
  AC72 Class Rule v1.1 dimensions (LOA 22.0m, beam 14.0m, 40m slotted wing + 4 flaps, J-boards, T-rudders).
- Watertight closed meshes with 0 non-manifold edges (vs baseline 6,620):
  * Closed 5mm thick Hull_Decals and wing decals (no open single-sided cards).
  * Closed 4mm thick 3D Trampoline mesh prisms + continuous pipe() border bolt-ropes.
  * Closed 8mm thick smoked windscreen prisms, closed helm pipe wheel + offset spokes.
  * Capped wing & flap rib_band() rings, offset wishbone apex arms, continuous martingale pipe().
- Seated transom pintle gudgeon sleeves on Pivot_Rudder_Port/Stbd -> 0 detached parts.
- Preserves root["boatSpec"], Mast_Flap_1..4, and appendage=True on foils and rudders.

1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.
"""
from __future__ import annotations

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
import numpy as np

_HERE = os.path.dirname(os.path.abspath(__file__))
_PIPE_BLENDER = os.path.abspath(os.path.join(_HERE, "..", "blender"))
for _d in (_PIPE_BLENDER, _HERE):
    if _d not in sys.path:
        sys.path.insert(0, _d)

try:
    import boat_cad as cad  # noqa: E402
except ImportError:
    cad = None

SLUG = "ac72"

# ---------------------------------------------------------------- principal dimensions
LOA = 22.0
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 14.0
HALF_W = 0.70
HULL_Y = BEAM_OA / 2 - HALF_W           # 6.30
X_STEM_TOP = 10.00
N_RING = 44
CHINE_U = 0.34
TUMBLE = 0.74

KEEL = [(-11.0, -0.04), (-10.4, -0.14), (-9.0, -0.25), (-6.5, -0.34), (-3.0, -0.40), (0.0, -0.42), (3.0, -0.40),
        (5.5, -0.35), (7.5, -0.27), (9.0, -0.17), (10.0, -0.09), (10.6, -0.03), (11.0, 0.02)]
SHEER = [(-11.0, 0.98), (-9.0, 1.03), (-6.0, 1.12), (-2.0, 1.22), (1.5, 1.30), (5.0, 1.36), (7.5, 1.38),
         (9.2, 1.37), (X_STEM_TOP, 1.33), (10.25, 1.00), (10.5, 0.67), (10.75, 0.33), (11.0, -0.01)]
CROWN = [(-11.0, 0.10), (-6.0, 0.16), (2.0, 0.17), (8.0, 0.12), (9.6, 0.05), (X_STEM_TOP, 0.01), (11.0, 0.0)]
W = [(-11.0, 0.50), (-9.5, 0.60), (-7.0, 0.67), (-3.5, 0.70), (0.5, 0.70), (3.5, 0.66), (6.0, 0.56),
     (8.0, 0.43), (9.0, 0.30), (9.6, 0.18), (X_STEM_TOP, 0.09), (10.4, 0.05), (10.8, 0.025), (11.0, 0.01)]
RED_BOW_X = 8.2

PIVOT_X, PIVOT_Z = 0.70, 2.16
FRONT_BEAM_X = PIVOT_X
REAR_BEAM_X = -8.80
POD_X0, POD_X1, POD_ZC = -3.2, 4.4, 1.15
BOARD_X = -0.75
BOARD_DY = 0.28
RUDDER_X = X_STERN - 0.30
SPRIT_TIP_X = X_STERN + 26.20
SPRIT_Z0, SPRIT_Z1 = 1.15, 1.95
PODS = [(-9.95, 1.10), (-5.10, 6.40)]
POD_HW, POD_DEPTH = 0.29, 0.58
PEDESTAL_XS = [-7.35, -5.95, -4.55, -3.15]
HELM_X = -9.80
NACELLE_PIT = (2.95, 1.0)
WING_RAKE = math.radians(2.0)
WING_SPAN = 37.75
WING_FOOT = 0.10
C_ROOT, C_TIP = 9.4, 3.6
FLAP_SPLITS = [(0.0, 0.2490), (0.2510, 0.4990), (0.5010, 0.7490), (0.7510, 0.985)]
SLOT = 0.035
BOOM_Z0, BOOM_Z1 = -0.02, 0.22
SHROUD_X = -2.6
TIEBAR_X = -9.05
TILLER_DY = 0.9
MARTINGALE_X = 9.0
BOARD_CORNER_Z = -4.50
RIB_PITCH = 1.15

ATLAS_W, ATLAS_H = 2048, 1024
R_HULL_TEXT = (0, 0, 2048, 130)
R_WING_TEXT = (0, 150, 1700, 490)
R_NUMBER = (0, 512, 512, 1024)
R_WING17 = (512, 512, 1024, 1024)
R_FLAG = (1100, 520, 2048, 1020)

_FONT_CANDIDATES = (
    "/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf",
    "/usr/share/fonts/opentype/inter/Inter-Bold.otf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)


def _pick_font(sz):
    from PIL import ImageFont
    for fp in _FONT_CANDIDATES:
        if os.path.isfile(fp):
            return ImageFont.truetype(fp, sz)
    try:
        return ImageFont.load_default(size=sz)
    except TypeError:
        return ImageFont.load_default()


def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs, float), np.array(ys, float)
    x = float(np.clip(x, xs[0], xs[-1]))
    h = np.diff(xs)
    d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]
    k = int(np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2))
    t = (x - xs[k]) / h[k]
    h00 = 2 * t ** 3 - 3 * t ** 2 + 1
    h10 = t ** 3 - 2 * t ** 2 + t
    h01 = -2 * t ** 3 + 3 * t ** 2
    h11 = t ** 3 - t ** 2
    return float(h00 * ys[k] + h10 * h[k] * m[k] + h01 * ys[k + 1] + h11 * h[k] * m[k + 1])


# ---------------------------------------------------------------- mesh helpers

def _set_auto_smooth(mesh, angle_deg=38.0):
    if cad is not None:
        cad.set_auto_smooth(mesh, angle_deg)
        return
    if hasattr(mesh, "shade_smooth"):
        mesh.shade_smooth()
    else:
        for p in mesh.polygons:
            p.use_smooth = True
    rad = math.radians(angle_deg)
    if hasattr(mesh, "set_sharp_from_angle"):
        mesh.set_sharp_from_angle(angle=rad)
    elif hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = rad


def finalize_mesh(ob, sharp_deg=38, weld_dist=2e-5, smooth=True):
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    if weld_dist > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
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
            vs = [v.co for v in f.verts]
            for i in range(1, len(vs) - 1):
                vol6 += vs[0].dot(vs[i].cross(vs[i + 1]))
        if vol6 < -1e-7:
            bmesh.ops.reverse_faces(bm, faces=comp)

    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    me.update()
    if smooth:
        _set_auto_smooth(me, sharp_deg)
    else:
        for p in me.polygons:
            p.use_smooth = False
    return ob


def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, smooth=True, parent=None, sharp_deg=38, weld_dist=2e-5, finalize=True):
    me = bpy.data.meshes.new(name + "_Mesh")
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
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    if finalize:
        finalize_mesh(ob, sharp_deg=sharp_deg, weld_dist=weld_dist, smooth=smooth)
    elif smooth:
        _set_auto_smooth(me, sharp_deg)
    else:
        for p in me.polygons:
            p.use_smooth = False
    return ob


def _strip_cap_faces(base, n, flip):
    tris = []
    if n < 3:
        return tris
    tris.append((base, base + n - 1, base + 1) if flip else (base, base + 1, base + n - 1))
    a, b = 1, n - 1
    while b - a > 1:
        if b - a == 2:
            c = a + 1
            tris.append((base + a, base + b, base + c) if flip else (base + a, base + c, base + b))
            break
        tris.append((base + a, base + b, base + a + 1) if flip else (base + a, base + a + 1, base + b))
        tris.append((base + a + 1, base + b, base + b - 1) if flip else (base + a + 1, base + b - 1, base + b))
        a += 1
        b -= 1
    return tris


def loft(rings, close_ring=True, cap_start="sym", cap_end="sym", u_vals=None):
    nr, n = len(rings), len(rings[0])
    verts, uvs, faces, fv = [], [], [], []
    for i, r in enumerate(rings):
        u = u_vals[i] if u_vals is not None else i / max(1, nr - 1)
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
        if not cap:
            continue
        if cap == "sym":
            for tri in _strip_cap_faces(i * n, n, flip):
                faces.append(tri)
                fv.append(-1)
        else:
            c = len(verts)
            ring = np.array(rings[i])
            verts.append(tuple(ring.mean(axis=0)))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b))
                fv.append(-1)
    return verts, faces, uvs, fv


def torus_loft(rings):
    nr, n = len(rings), len(rings[0])
    verts, uvs, faces = [], [], []
    for i, r in enumerate(rings):
        for j, p in enumerate(r):
            verts.append(tuple(p))
            uvs.append((i / nr, j / n))
    for i in range(nr):
        inext = (i + 1) % nr
        for j in range(n):
            jn = (j + 1) % n
            faces.append((i * n + j, i * n + jn, inext * n + jn, inext * n + j))
    return verts, faces, uvs


def merge(parts):
    v, f, uv = [], [], []
    for pv, pf, puv, *_ in parts:
        off = len(v)
        v += list(pv)
        uv += list(puv)
        f += [tuple(i + off for i in face) for face in pf]
    return v, f, uv


def material(name, rgb, rough=0.5, metal=0.0, alpha=1.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if coat and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    m.diffuse_color = (*rgb, 1.0)
    return m


def rounded_rect(w, h, n=18, e=2 / 6.0):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def oval(w, h, n=18):
    return [(w / 2 * math.cos(2 * math.pi * k / n), h / 2 * math.sin(2 * math.pi * k / n)) for k in range(n)]


def frame_at(d):
    d = np.array(d, float)
    d /= np.linalg.norm(d)
    up = np.array([0, 0, 1.0])
    if abs(np.dot(up, d)) > 0.9:
        up = np.array([1.0, 0, 0])
    side = np.cross(up, d)
    side /= np.linalg.norm(side)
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


def pipe(pts, r, n=8, closed=False):
    P = [np.array(p, float) for p in pts]
    if closed and len(P) > 2 and np.linalg.norm(P[0] - P[-1]) < 1e-6:
        P = P[:-1]
    nr = len(P)
    sec = oval(2 * r, 2 * r, n)
    rings = []
    for i, p in enumerate(P):
        d = P[(i + 1) % nr] - P[(i - 1) % nr] if closed else P[min(i + 1, nr - 1)] - P[max(i - 1, 0)]
        L = np.linalg.norm(d)
        d = d / max(L, 1e-9)
        _, side, up = frame_at(d)
        rings.append([tuple(p + side * a + up * b) for a, b in sec])
    if closed:
        return torus_loft(rings)
    return loft(rings)


def wire(p0, p1, r=0.012):
    return beam_along(p0, p1, oval(2 * r, 2 * r, 8), 2)


def foil_section(chord, thick, n=20):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc ** 2 + 0.2843 * xc ** 3 - 0.1015 * xc ** 4)
        pts.append(((1 - xc) * chord, math.copysign(max(yt, 0.0025 / max(chord, 0.1)) * chord, math.sin(a))))
    return pts


def fillet_path(pts, radii, step=0.14):
    P = [np.array(p, float) for p in pts]
    out = [P[0]]
    for i in range(1, len(P) - 1):
        a, b, c = P[i - 1], P[i], P[i + 1]
        u1 = (b - a) / np.linalg.norm(b - a)
        u2 = (c - b) / np.linalg.norm(c - b)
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


# ---------------------------------------------------------------- textures

def region_uv(r):
    x0, y0, x1, y1 = r
    return x0 / ATLAS_W, 1 - y1 / ATLAS_H, x1 / ATLAS_W, 1 - y0 / ATLAS_H


def make_textures(tex_dir):
    from PIL import Image, ImageDraw
    os.makedirs(tex_dir, exist_ok=True)
    decal_png = os.path.join(tex_dir, "ac72_decals.png")
    net_png = os.path.join(tex_dir, "ac72_net.png")
    carbon_png = os.path.join(tex_dir, "ac72_carbon.png")

    img = Image.new("RGBA", (ATLAS_W, ATLAS_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    white, red = (245, 245, 245, 255), (210, 20, 30, 255)

    def fit(text_runs, r, fill_h=0.78, spacing=0.10):
        x0, y0, x1, y1 = r
        size = int((y1 - y0) * fill_h * 1.3)
        while size > 8:
            f = _pick_font(size)
            widths = [d.textlength(t, font=f) for t, _ in text_runs]
            gap = size * spacing
            tw = sum(widths) + gap * (len(text_runs) - 1)
            bb = d.textbbox((0, 0), "".join(t for t, _ in text_runs), font=f)
            if tw <= (x1 - x0) * 0.96 and bb[3] - bb[1] <= (y1 - y0) * fill_h:
                break
            size -= 2
        f = _pick_font(max(size, 8))
        widths = [d.textlength(t, font=f) for t, _ in text_runs]
        gap = size * spacing
        tw = sum(widths) + gap * (len(text_runs) - 1)
        bb = d.textbbox((0, 0), "ORACLE17", font=f)
        x = x0 + ((x1 - x0) - tw) / 2
        y = y0 + ((y1 - y0) - (bb[3] - bb[1])) / 2 - bb[1]
        for (t, col), w in zip(text_runs, widths):
            d.text((x, y), t, font=f, fill=col)
            x += w + gap

    fit([("ORACLE", white), ("TEAM USA", red)], R_HULL_TEXT)
    fit([("ORACLE", white)], R_WING_TEXT, fill_h=0.86, spacing=0.0)
    fit([("17", white)], R_NUMBER, fill_h=0.86)
    fit([("17", white)], R_WING17, fill_h=0.80)

    fx0, fy0, fx1, fy1 = R_FLAG
    fw, fh = fx1 - fx0, fy1 - fy0
    for k in range(13):
        d.rectangle([fx0, fy0 + k * fh / 13, fx1, fy0 + (k + 1) * fh / 13],
                    fill=(190, 20, 40, 255) if k % 2 == 0 else (245, 245, 245, 255))
    cw, ch = 0.40 * fw, 7 * fh / 13
    d.rectangle([fx0, fy0, fx0 + cw, fy0 + ch], fill=(20, 40, 100, 255))
    for r in range(9):
        for c in range(6 if r % 2 == 0 else 5):
            cx = fx0 + cw * ((c + (0.5 if r % 2 else 0.0)) * 2 + 1) / 12
            cy = fy0 + ch * (r + 1) / 10
            d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=(245, 245, 245, 255))
    img.save(decal_png, optimize=True)

    tw = Image.new("RGB", (128, 128))
    tp = tw.load()
    for i in range(128):
        for j in range(128):
            cell = ((i // 16) + (j // 16)) % 4
            warp = cell < 2
            ph = ((i if warp else j) % 16) / 16.0
            v = 10 + int(7 * math.sin(math.pi * ph)) + (3 if warp else 0)
            tp[i, j] = (v, v, v + 2)
    tw.save(carbon_png, optimize=True)

    n, cell, hole = 256, 32, 22
    net = Image.new("RGBA", (n, n), (16, 16, 18, 255))
    nd = ImageDraw.Draw(net)
    for k in range(0, n, cell):
        for j in range(0, n, cell):
            o = (cell - hole) // 2
            nd.rounded_rectangle([k + o, j + o, k + o + hole, j + o + hole], radius=5, fill=(0, 0, 0, 0))
    net.save(net_png, optimize=True)
    return decal_png, net_png, carbon_png


def image_material(name, path, rough=0.4, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path)
    tex.image.pack()
    rnd = nt.nodes.new("ShaderNodeMath")
    rnd.operation = "ROUND"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], rnd.inputs[0])
    nt.links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = rough
    if coat and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if hasattr(m, "blend_method"):
        m.blend_method = "CLIP"
    return m


def carbon_material(name, tint, scale, carbon_png, rough=0.32, coat=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    uvn = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale[0], scale[1], 1.0)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(carbon_png)
    tex.image.pack()
    nt.links.new(uvn.outputs["UV"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = rough
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    m.diffuse_color = (*tint, 1.0)
    return m


# ---------------------------------------------------------------- hull

def hull_profile(x):
    zk, zs, w = interp(KEEL, x), interp(SHEER, x), interp(W, x)
    depth = max(zs - zk, 0.004)
    crown = interp(CROWN, x) * min(1.0, depth / 0.6)
    r = min(0.10, depth * 0.2, w * 0.35)
    tf = (x - X_STERN) / LOA
    a = 2.8 + (1.25 - 2.8) * max(0.0, tf - 0.35) / 0.65
    zt = zs - r
    hd = max(zt - zk, 0.002)
    return zk, zs, w, crown, r, a, zt, hd


def half_width(u, w, a):
    if u <= CHINE_U:
        return w * (TUMBLE + (1 - TUMBLE) * math.sin(0.5 * math.pi * u / CHINE_U))
    v = (u - CHINE_U) / (1 - CHINE_U)
    return w * (1.0 - v ** a) ** 0.62 * (1.0 - 0.16 * v ** 0.75)


def hull_point(x, u, side, out, lift=0.0):
    _, _, w, _, _, a, zt, hd = hull_profile(x)
    return (x, HULL_Y * side + out * (half_width(u, w, a) + lift), zt - hd * u)


def deck_z(x, y_off=0.0):
    w = TUMBLE * interp(W, x)
    tt = max(-1.0, min(1.0, y_off / max(w, 1e-3)))
    return interp(SHEER, x) + interp(CROWN, x) * (1 - tt * tt) ** 0.8


SHEER_STRIPE = (0.055, 0.085)
# 14 points -> 14 + 1(keel) + 14 + 3(fil) + 9(deck) + 3(fil) = 44 == N_RING
SECTION_US = [0.0, SHEER_STRIPE[0], SHEER_STRIPE[1], 0.20, CHINE_U - 0.02, CHINE_U, CHINE_U + 0.012] + \
             [CHINE_U + (1 - CHINE_U) * (0.5 - 0.5 * math.cos(math.pi * k / 8)) for k in range(1, 8)]


def hull_section(x, side):
    zk, zs, w, crown, r, a, zt, hd = hull_profile(x)
    yc, wt = HULL_Y * side, TUMBLE * w
    pts, flags = [], []

    def add(p, *fl):
        pts.append(p)
        flags.append(set(fl))

    def tag(u):
        t = []
        if abs(u - CHINE_U) < 1e-9:
            t.append("chine")
        if any(abs(u - b) < 1e-9 for b in SHEER_STRIPE):
            t.append("stripe")
        return t

    for u in SECTION_US:
        add((x, yc + half_width(u, w, a), zt - hd * u), *tag(u))
    add((x, yc, zk))
    for u in reversed(SECTION_US):
        add((x, yc - half_width(u, w, a), zt - hd * u), *tag(u))
    n_fil = 3
    for k in range(1, n_fil + 1):
        th = 0.5 * math.pi * k / n_fil
        add((x, yc - (wt - r + r * math.cos(th)), zt + r * math.sin(th)), *(["deck"] if k == n_fil else []))
    nd = N_RING - len(pts) - n_fil
    for k in range(1, nd + 1):
        t = k / (nd + 1)
        y = -(wt - r) + 2 * (wt - r) * t
        tt = 2 * t - 1
        add((x, yc + y, zs + crown * (1 - tt * tt) ** 0.8), "deck")
    for k in range(n_fil, 0, -1):
        th = 0.5 * math.pi * k / n_fil
        add((x, yc + (wt - r + r * math.cos(th)), zt + r * math.sin(th)), *(["deck"] if k == n_fil else []))
    assert len(pts) == N_RING, (len(pts), N_RING)
    if side < 0:
        pts = pts[::-1]
        flags = flags[::-1]
    return pts, flags


def station_xs():
    t = np.linspace(0, 1, 48)
    s = 0.5 * (0.5 - 0.5 * np.cos(np.pi * t)) + 0.5 * t
    main = X_STERN + (9.6 - X_STERN) * s
    stem = np.linspace(9.6, X_BOW, 18)[1:]
    xs = np.concatenate([main, stem])
    return np.unique(np.concatenate([xs, [RED_BOW_X]]))


def tub_cutter(name, centres, y0, z_top, mats, hw=POD_HW, depth=POD_DEPTH):
    parts = []
    for xc, ln in centres:
        xa, xf = xc - ln / 2, xc + ln / 2
        rings = []
        for x in np.linspace(xa, xf, 12):
            e = min(x - xa, xf - x) / 0.30
            s = 1.0 if e >= 1 else math.sqrt(max(0.03, 1 - (1 - e) ** 2))
            z1 = z_top(x)
            z0 = z1 - depth
            z1 += 0.6
            rings.append([(x, y0 + a, z0 + (b + 0.5) * (z1 - z0)) for a, b in rounded_rect(2 * hw * s, 1.0, 16, e=0.3)])
        v, f, uv, _ = loft(rings)
        parts.append((v, f, uv))
    v, f, uv = merge(parts)
    return new_obj(name, v, f, uv, [mats["cockpit"]], smooth=False, weld_dist=2e-5)


def apply_boolean(ob, cutter):
    mod = ob.modifiers.new("cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.object = cutter
    if hasattr(mod, "material_mode"):
        mod.material_mode = "TRANSFER"
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def build_hull(mats, parent):
    all_v, all_f, all_uv, all_mi, chine = [], [], [], [], []
    xs = station_xs()
    for side in (1, -1):
        rings, flags = [], None
        for x in xs:
            p, fl = hull_section(float(x), side)
            rings.append(p)
            flags = fl
        v, f, uv, fv = loft(rings, u_vals=[(x - X_STERN) / LOA for x in xs])
        off = len(all_v)
        all_v += v
        all_uv += uv
        all_f += [tuple(i + off for i in face) for face in f]
        chine += [off + i * N_RING + j for i in range(len(xs)) for j in range(N_RING) if "chine" in flags[j]]
        for face, j in zip(f, fv):
            c = np.mean([v[i] for i in face], axis=0)
            if j < 0:
                all_mi.append(1 if c[0] > RED_BOW_X else 0)
                continue
            f0, f1 = flags[j], flags[(j + 1) % N_RING]
            if "deck" in f0 or "deck" in f1:
                all_mi.append(2)
            elif "stripe" in f0 and "stripe" in f1:
                all_mi.append(1)
            else:
                all_mi.append(1 if c[0] > RED_BOW_X else 0)

    hull = new_obj(
        "Hull", all_v, all_f, all_uv,
        [mats["livery"], mats["bow"], mats["deck"], mats["cockpit"]],
        all_mi, parent=parent, sharp_deg=42, finalize=False,
    )
    vg = hull.vertex_groups.new(name="chine")
    vg.add(chine, 1.0, "REPLACE")
    for side in (1, -1):
        apply_boolean(hull, tub_cutter("cutter", PODS, HULL_Y * side, deck_z, mats))
    finalize_mesh(hull, sharp_deg=42, weld_dist=2e-5, smooth=True)

    me = hull.data
    gi = hull.vertex_groups["chine"].index
    inch = [any(g.group == gi for g in vx.groups) for vx in me.vertices]
    for e in me.edges:
        if inch[e.vertices[0]] and inch[e.vertices[1]]:
            e.use_edge_sharp = True
    hull.vertex_groups.remove(hull.vertex_groups["chine"])
    for p in me.polygons:
        if me.materials[p.material_index].name == "Cockpit_Carbon":
            p.use_smooth = False
    return hull


def decal_grid(fn_front, fn_back, uvr, ns=24, nt=4):
    """Closed 3D manifold plaque prism extruded between fn_front(s,t) and fn_back(s,t)."""
    u0, v0, u1, v1 = uvr
    ni, nj = ns + 1, nt + 1
    stride = ni * nj
    v, uv = [], []
    for fn in (fn_front, fn_back):
        for i in range(ni):
            for j in range(nj):
                s, t = i / ns, j / nt
                v.append(tuple(fn(s, t)))
                uv.append((u0 + s * (u1 - u0), v0 + t * (v1 - v0)))
    f = []
    top = lambda i, j: i * nj + j
    bot = lambda i, j: stride + i * nj + j
    for i in range(ns):
        for j in range(nt):
            f.append((top(i, j), top(i + 1, j), top(i + 1, j + 1), top(i, j + 1)))
            f.append((bot(i, j), bot(i, j + 1), bot(i + 1, j + 1), bot(i + 1, j)))
    for i in range(ns):
        f.append((top(i, 0), bot(i, 0), bot(i + 1, 0), top(i + 1, 0)))
        f.append((top(i, nt), top(i + 1, nt), bot(i + 1, nt), bot(i, nt)))
    for j in range(nt):
        f.append((top(0, j), top(0, j + 1), bot(0, j + 1), bot(0, j)))
        f.append((top(ns, j), bot(ns, j), bot(ns, j + 1), top(ns, j + 1)))
    return v, f, uv


def build_hull_decals(mats, parent):
    parts = []
    for side in (1, -1):
        for out in (1, -1):
            outboard = (out == side)
            rd = -out
            if outboard:
                xm, L, ua, ub = -0.9, 6.0, 0.30, 0.11
            else:
                xm, L, ua, ub = 4.6, 4.2, 0.28, 0.11
            fn_f = (lambda s, t, xm=xm, L=L, ua=ua, ub=ub, rd=rd, out=out, side=side:
                    hull_point(xm + rd * L * (s - 0.5), ua + (ub - ua) * t, side, out, 0.007))
            fn_b = (lambda s, t, xm=xm, L=L, ua=ua, ub=ub, rd=rd, out=out, side=side:
                    hull_point(xm + rd * L * (s - 0.5), ua + (ub - ua) * t, side, out, 0.001))
            parts.append(decal_grid(fn_f, fn_b, region_uv(R_HULL_TEXT), 24, 4))

            fn_nf = (lambda s, t, rd=rd, out=out, side=side:
                     hull_point(8.95 + rd * 0.95 * (s - 0.5), 0.62 + (0.06 - 0.62) * t, side, out, 0.007))
            fn_nb = (lambda s, t, rd=rd, out=out, side=side:
                     hull_point(8.95 + rd * 0.95 * (s - 0.5), 0.62 + (0.06 - 0.62) * t, side, out, 0.001))
            parts.append(decal_grid(fn_nf, fn_nb, region_uv(R_NUMBER), 8, 6))
    v, f, uv = merge(parts)
    return new_obj("Hull_Decals", v, f, uv, [mats["decal"]], parent=parent)


# ---------------------------------------------------------------- platform

def aero_section(chord, height, n=20):
    pts = foil_section(chord, 1.0, n)
    raw = [(a - chord * 0.45, b) for a, b in pts]
    mx = max(abs(b) for _, b in raw)
    return [(a, b * height / (2 * mx)) for a, b in raw]


def build_crossbeam(bx, centre_z, end_z, chord_c, h_c, chord_e, h_e, n_st=25, belly=None):
    rings = []
    ye = HULL_Y - 0.10
    for k in range(n_st):
        y = -ye + 2 * ye * k / (n_st - 1)
        t = abs(y) / HULL_Y
        z = centre_z + (end_z - centre_z) * t ** 2
        ch = chord_c + (chord_e - chord_c) * t ** 1.5
        hh = h_c + (h_e - h_c) * t ** 1.5
        yin = HULL_Y - interp(W, bx) * 0.98
        dist = abs(abs(y) - yin)
        flare = 1.0 + 0.32 * max(0.0, 1 - dist / 0.55) ** 2 if abs(y) <= yin + 0.05 else 1.32
        bl = belly(y) if belly else 0.0
        q = max(0.0, (abs(y) - yin) / max(ye - yin, 1e-3))
        top = 1.0 - 0.70 * q ** 1.4
        cs = 1.0 - 0.22 * q ** 2
        rings.append([(bx + a * flare * cs * (1 + 0.15 * bl), y,
                       z + b * flare * ((1 + bl) if b < 0 else top)) for a, b in aero_section(ch, hh, 20)])
    return loft(rings)


def teardrop(s):
    if s < 0.3:
        return math.sqrt(max(s, 0.0) / 0.3)
    return max(0.0, 1.0 - 0.94 * ((s - 0.3) / 0.7) ** 1.8)


def nacelle_r(x):
    s = (POD_X1 - x) / (POD_X1 - POD_X0)
    return 0.20 + 0.80 * teardrop(min(max(s, 0.0), 1.0))


def nacelle_z(x):
    return POD_ZC - 0.10 * (POD_X1 - x) / (POD_X1 - POD_X0)


def build_nacelle(mats, parent):
    rings = []
    for x in np.linspace(POD_X0, POD_X1, 28):
        r = nacelle_r(x)
        rings.append([(x, a, nacelle_z(x) + b) for a, b in rounded_rect(1.25 * r, 1.15 * r, 22, e=0.85)])
    v, f, uv, _ = loft(rings, u_vals=list(np.linspace(0, 1, 28)))
    pod = new_obj("Pod_Nacelle", v, f, uv, [mats["livery"], mats["cockpit"]], [0] * len(f), parent=parent, finalize=False)
    top = lambda x: nacelle_z(x) + 0.575 * nacelle_r(x)
    apply_boolean(pod, tub_cutter("cutter", [NACELLE_PIT], 0.0, top, mats, hw=0.30, depth=0.55))
    finalize_mesh(pod, sharp_deg=38, weld_dist=2e-5, smooth=True)
    for p in pod.data.polygons:
        if pod.data.materials[p.material_index].name == "Cockpit_Carbon":
            p.use_smooth = False
    return pod


def spine_z(x):
    return deck_z(x) - 0.27


def build_frame(mats, parent):
    parts = []
    fz_end = deck_z(FRONT_BEAM_X) - 0.30
    parts.append(build_crossbeam(FRONT_BEAM_X, 1.62, fz_end, 2.05, 0.95, 1.45, 0.66,
                                 belly=lambda y: 0.60 * max(0.0, 1 - (y / 1.15) ** 2) ** 1.5))
    rz_end = deck_z(REAR_BEAM_X) - 0.20
    parts.append(build_crossbeam(REAR_BEAM_X, rz_end + 0.16, rz_end, 1.05, 0.50, 0.90, 0.44))

    dz = 2.05
    parts.append(beam_along((PIVOT_X, 0, dz - 0.04), (PIVOT_X, 0, dz + 0.06), oval(1.0, 0.80, 20), 3,
                            taper=lambda t: math.sqrt(max(1 - t * t, 0.15))))
    ball = []
    for k in range(7):
        th = -0.5 * math.pi + math.pi * k / 6
        r = 0.13 * math.cos(th) + 0.004
        ball.append([(PIVOT_X + a, b, PIVOT_Z - 0.06 + 0.13 * math.sin(th)) for a, b in oval(2 * r, 2 * r, 12)])
    bv, bf, buv, _ = loft(ball)
    parts.append((bv, bf, buv))

    tz = traveler_z()
    parts.append(beam_along((REAR_BEAM_X, -2.8, tz), (REAR_BEAM_X, 2.8, tz), rounded_rect(0.12, 0.06, 10, e=0.5), 2))
    parts.append(beam_along((REAR_BEAM_X, -0.17, tz + 0.06), (REAR_BEAM_X, 0.17, tz + 0.06),
                            rounded_rect(0.26, 0.12, 12, e=0.5), 2))

    rings = []
    for x in np.linspace(REAR_BEAM_X, POD_X0 + 0.55, 12):
        rings.append([(x, a, spine_z(x) + b) for a, b in rounded_rect(0.46, 0.26, 14, e=0.35)])
    sv, sf, suv, _ = loft(rings)
    parts.append((sv, sf, suv))

    px = FRONT_BEAM_X - 0.1
    post_top, post_bot = (px, 0, nacelle_z(px) - 0.40), (px, 0, 0.22)
    parts.append(beam_along(post_top, post_bot, [(b, a) for a, b in aero_section(0.60, 0.13, 14)], 2))
    parts.append(beam_along((px, 0, 0.26), (px, 0, 0.16), oval(0.20, 0.14, 12), 2))
    for s in (1, -1):
        land = np.array(hull_point(px, 0.46, s, -s, 0.0))
        parts.append(beam_along(post_bot, land, oval(0.065, 0.065, 8), 2))
        parts.append(beam_along(land + np.array([0, -s * 0.03, -0.12]), land + np.array([0, -s * 0.03, 0.12]),
                                rounded_rect(0.20, 0.06, 10), 2))

    parts.append(beam_along((POD_X1 - 0.3, 0, SPRIT_Z0), (SPRIT_TIP_X, 0, SPRIT_Z1), oval(0.24, 0.24, 14), 6,
                            taper=lambda t: 1.0 - 0.50 * t))
    v, f, uv = merge(parts)
    return new_obj("Frame", v, f, uv, [mats["hardware"]], parent=parent)


def tramp_inner_y(x):
    if POD_X0 + 0.5 < x:
        return 0.625 * nacelle_r(x) + 0.04
    return 0.24


def build_trampoline(mats, parent):
    """Closed 4mm-thick 3D open-weave mesh trampoline prisms + continuous edge bolt-ropes."""
    x0, x1 = REAR_BEAM_X + 0.55, FRONT_BEAM_X - 1.0
    nx, ny = 16, 8
    drop = 0.24
    th = 0.004
    parts_n, parts_r = [], []
    ni, nj = nx + 1, ny + 1
    stride = ni * nj

    for s in (1, -1):
        verts, uvs, faces = [], [], []
        for z_off in (0.0, -th):
            for i in range(ni):
                x = x0 + (x1 - x0) * i / nx
                yi = tramp_inner_y(x)
                yo = tramp_outer_y(x, drop)
                ze = deck_z(x) - drop
                for j in range(nj):
                    y = yi + (yo - yi) * j / ny
                    sag = 0.012 * math.sin(math.pi * i / nx) * math.sin(math.pi * j / ny)
                    verts.append((x, s * y, ze - sag + z_off))
                    uvs.append((x / 0.12, y / 0.12))

        top = lambda i, j: i * nj + j
        bot = lambda i, j: stride + i * nj + j
        for i in range(nx):
            for j in range(ny):
                t00, t10, t11, t01 = top(i, j), top(i + 1, j), top(i + 1, j + 1), top(i, j + 1)
                b00, b10, b11, b01 = bot(i, j), bot(i + 1, j), bot(i + 1, j + 1), bot(i, j + 1)
                if s > 0:
                    faces.append((t00, t10, t11, t01))
                    faces.append((b00, b01, b11, b10))
                else:
                    faces.append((t00, t01, t11, t10))
                    faces.append((b00, b10, b11, b01))

        for i in range(nx):
            for j, rev in ((0, s < 0), (ny, s > 0)):
                q = (top(i, j), bot(i, j), bot(i + 1, j), top(i + 1, j))
                faces.append(q[::-1] if rev else q)
        for j in range(ny):
            for i, rev in ((0, s > 0), (nx, s < 0)):
                q = (top(i, j), top(i, j + 1), bot(i, j + 1), bot(i, j))
                faces.append(q[::-1] if rev else q)

        parts_n.append((verts, faces, uvs))
        for j in (0, ny):
            parts_r.append(pipe([verts[top(i, j)] for i in range(ni)], 0.022, n=8))
        for i in (0, nx):
            parts_r.append(pipe([verts[top(i, j)] for j in range(nj)], 0.018, n=8))

    v, f, uv = merge(parts_n)
    mi = [0] * len(f)
    v2, f2, uv2 = merge(parts_r)
    off = len(v)
    v += v2
    uv += uv2
    f += [tuple(i + off for i in fc) for fc in f2]
    mi += [1] * len(f2)
    return new_obj("Trampoline", v, f, uv, [mats["net"], mats["hardware"]], mi, parent=parent)


def build_deck_fittings(mats, parent):
    parts_c, parts_h, parts_s = [], [], []
    trench = PODS[1]
    for side in (1, -1):
        yc = HULL_Y * side
        for px in PEDESTAL_XS:
            zf = deck_z(px) - POD_DEPTH
            parts_c.append(beam_along((px, yc, zf), (px, yc, zf + 0.05), oval(0.40, 0.32, 12), 2))
            parts_c.append(beam_along((px, yc, zf + 0.04), (px, yc, zf + 0.74), oval(0.19, 0.17, 12), 4,
                                      taper=lambda t: 1.0 - 0.30 * math.sin(0.5 * math.pi * t)))
            parts_c.append(beam_along((px - 0.03, yc, zf + 0.70), (px - 0.03, yc, zf + 0.92),
                                      rounded_rect(0.30, 0.20, 12, e=0.5), 2, taper=lambda t: 1.0 - 0.12 * t))
            zh = zf + 0.84
            parts_h.append(beam_along((px, yc - 0.17, zh), (px, yc + 0.17, zh), oval(0.07, 0.07, 10), 2))
            for s2, sg in ((1, 1), (-1, -1)):
                hub = np.array([px, yc + s2 * 0.17, zh])
                tip = hub + np.array([0.26 * sg, 0, 0.10 * sg])
                parts_h.append(beam_along(hub, tip, rounded_rect(0.07, 0.035, 8), 2, taper=lambda t: 1.0 - 0.3 * t))
                parts_h.append(beam_along(tip, tip + np.array([0, s2 * 0.13, 0]), oval(0.045, 0.045, 8), 2))

        for wx in (-6.65, -3.85):
            wz = deck_z(wx, -0.41)
            wy = yc - side * 0.41
            parts_h.append(beam_along((wx, wy, wz - 0.04), (wx, wy, wz + 0.20), oval(0.20, 0.20, 12), 3,
                                      taper=lambda t: 1.0 - 0.18 * t))
            parts_h.append(beam_along((wx, wy, wz + 0.20), (wx, wy, wz + 0.25), oval(0.12, 0.12, 10), 2))

        tx = trench[0] + trench[1] / 2 - 0.45
        zt = deck_z(tx) - POD_DEPTH
        parts_c.append(beam_along((tx, yc, zt), (tx, yc, zt + 0.50), rounded_rect(0.26, 0.24, 12, e=0.5), 2))

        hx = HELM_X
        zf = deck_z(hx) - POD_DEPTH
        yb = yc - side * (POD_HW - 0.09)
        parts_c.append(beam_along((hx, yb, zf), (hx, yb, zf + 0.52), rounded_rect(0.30, 0.18, 12, e=0.5), 2,
                                  taper=lambda t: 1.0 - 0.25 * t))
        hub = np.array([hx, yc + side * 0.04, zf + 0.33])
        parts_h.append(beam_along((hx, yb, zf + 0.33), tuple(hub), oval(0.05, 0.05, 8), 2))
        ring = [hub + np.array([0.28 * math.cos(2 * math.pi * k / 24), 0, 0.28 * math.sin(2 * math.pi * k / 24)])
                for k in range(24)]
        parts_h.append(pipe(ring, 0.014, n=8, closed=True))
        for k in range(0, 24, 6):
            p_in = hub + (ring[k] - hub) * 0.06
            parts_h.append(beam_along(p_in, ring[k], oval(0.018, 0.018, 6), 2))

        x0, x1 = PODS[0][0] + PODS[0][1] / 2 - 0.10, PODS[0][0] + PODS[0][1] / 2 + 0.45
        rings = []
        for x in np.linspace(x0, x1, 8):
            q = (x - x0) / (x1 - x0)
            zd = deck_z(x)
            hgt = 0.17 * (1 - q) ** 1.3 + 0.005
            outer = [(x, yc + 0.36 * math.cos(math.pi * k / 12), zd + hgt * math.sin(math.pi * k / 12))
                     for k in range(13)]
            inner = [(px - 0.008, py, pz - 0.006) for (px, py, pz) in outer]
            rings.append(outer + list(reversed(inner)))
        sv, sf, suv, _ = loft(rings, close_ring=True, cap_start=True, cap_end=True)
        parts_s.append((sv, sf, suv))

        by = yc - side * BOARD_DY
        rings = []
        for x in np.linspace(BOARD_X - 1.0, BOARD_X + 0.9, 14):
            q = (x - (BOARD_X - 1.0)) / 1.9
            env = max(0.08, math.sin(math.pi * q) ** 0.55)
            zd = deck_z(x, -BOARD_DY)
            rings.append([(x, by + a * env, zd - 0.06 + (b + 0.5) * (0.30 * env + 0.02))
                          for a, b in rounded_rect(0.46, 1.0, 16, e=0.45)])
        cv, cf_, cuv, _ = loft(rings)
        parts_c.append((cv, cf_, cuv))
        zd = deck_z(BOARD_X, -BOARD_DY)
        for dx in (-0.62, 0.62):
            foot = np.array([BOARD_X + dx, by, zd + 0.18])
            head = np.array([BOARD_X + 0.42 * math.copysign(1, dx), by, zd + 0.66])
            mid = foot + (head - foot) * 0.6
            parts_h.append(beam_along(foot, mid, oval(0.10, 0.10, 10), 2))
            parts_h.append(beam_along(mid, head, oval(0.05, 0.05, 8), 2))

        hz = deck_z(6.4)
        parts_c.append(beam_along((6.0, yc, hz - 0.03), (6.8, yc, hz - 0.03), rounded_rect(0.46, 0.08, 12, e=0.4), 2))
        cx, cy = SHROUD_X, yc + side * 0.44
        cz = deck_z(cx, 0.44)
        parts_h.append(beam_along((cx, cy, cz - 0.05), (cx, cy, cz + 0.16), rounded_rect(0.20, 0.06, 10), 2,
                                  taper=lambda t: 1.0 - 0.45 * t))

        zt0, zt1 = -0.10, deck_z(X_STERN) + 0.12
        rings = []
        for z in np.linspace(zt0, zt1, 8):
            q = (z - zt0) / (zt1 - zt0)
            ch = 0.86 - 0.10 * q
            rings.append([(X_STERN + 0.12 - ch + a, yc + b, z) for a, b in foil_section(ch, 0.36, 18)])
        rv, rf, ruv, _ = loft(rings)
        parts_c.append((rv, rf, ruv))

    tz = deck_z(TIEBAR_X) + 0.30
    parts_h.append(beam_along((TIEBAR_X, -(HULL_Y - TILLER_DY), tz), (TIEBAR_X, HULL_Y - TILLER_DY, tz),
                              aero_section(0.14, 0.06, 12), 8))
    for s in (1, -1):
        for y in (2.2, 4.4):
            parts_h.append(beam_along((TIEBAR_X, s * y, deck_z(REAR_BEAM_X) + 0.15), (TIEBAR_X, s * y, tz),
                                      rounded_rect(0.08, 0.04, 8), 2))

    v, f, uv = merge(parts_c)
    mi = [0] * len(f)
    for grp, idx in ((parts_h, 1), (parts_s, 2)):
        v2, f2, uv2 = merge(grp)
        off = len(v)
        v += v2
        uv += uv2
        f += [tuple(i + off for i in fc) for fc in f2]
        mi += [idx] * len(f2)
    return new_obj("Deck_Fittings", v, f, uv, [mats["cockpit"], mats["hardware"], mats["screen"]], mi, parent=parent)


# ---------------------------------------------------------------- wing & rig

def wing_geom(h):
    t = h / WING_SPAN
    c = C_ROOT + (C_TIP - C_ROOT) * t
    cm = 0.53 * c
    x_le = 0.20 * cm
    x_te = x_le - cm
    cf = 0.42 * c
    xf_le = x_te - SLOT * c
    return c, cm, x_le, x_te, cf, xf_le


MAIN_T, FLAP_T = 0.22, 0.13
D_CUT = 0.86


def naca_y(xc, thick):
    return 5 * thick * (0.2969 * math.sqrt(max(xc, 0)) - 0.126 * xc - 0.3516 * xc ** 2 + 0.2843 * xc ** 3 - 0.1015 * xc ** 4)


def rib_band(x0, chord, thick, z, n=28, section=None):
    base = section(chord, thick, n) if section else foil_section(chord, thick, n)
    xm = chord * 0.5
    raised = [((a - xm) * (1 + 0.024 / chord) + xm, b + math.copysign(0.008, b)) for a, b in base]
    rings = []
    for dz, sec in ((-0.03, base), (-0.024, raised), (0.024, raised), (0.03, base)):
        rings.append([(x0 + a, b, z + dz) for a, b in sec])
    v, f, uv, _ = loft(rings, cap_start="sym", cap_end="sym")
    return v, f, uv


def add_part(acc, part, mi):
    v, f, uv = part[:3]
    off = len(acc[0])
    acc[0].extend(v)
    acc[2].extend(uv)
    acc[1].extend(tuple(i + off for i in face) for face in f)
    acc[3].extend([mi] * len(f))


def build_wing(mats, parent):
    acc = ([], [], [], [])
    rings, hs = [], np.linspace(0, WING_SPAN, 40)
    for h in hs:
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        rings.append([(x_te + a, b, WING_FOOT + h) for a, b in d_section(cm, MAIN_T, 28)])
    v, f, uv, _ = loft(rings)
    off = len(acc[0])
    acc[0].extend(v)
    acc[2].extend(uv)
    acc[1].extend(tuple(i + off for i in fc) for fc in f)
    acc[3].extend(1 if np.mean([v[i][2] for i in fc]) > WING_FOOT + 0.93 * WING_SPAN else 0 for fc in f)

    for h in np.arange(RIB_PITCH, WING_SPAN - 0.4, RIB_PITCH):
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        add_part(acc, rib_band(x_te, cm, MAIN_T, WING_FOOT + h, 28, d_section), 3)

    seam_ts = [0.004] + [0.5 * (a[1] + b[0]) for a, b in zip(FLAP_SPLITS[:-1], FLAP_SPLITS[1:])] + [0.98]
    for t in seam_ts:
        h = t * WING_SPAN
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        hx = flap_hinge_x(h)
        add_part(acc, beam_along((x_te + 0.30, 0, WING_FOOT + h), (hx - 0.06, 0, WING_FOOT + h),
                                 rounded_rect(0.10, 0.07, 10, e=0.6), 2), 2)

    for t0, t1 in FLAP_SPLITS:
        h = 0.5 * (t0 + t1) * WING_SPAN
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        hx = flap_hinge_x(h)
        yt = d_half(1.0) * cm * 0.85
        apex = (hx + 0.02, 0, WING_FOOT + h)
        for s in (1, -1):
            add_part(acc, beam_along((x_te + 0.25, s * yt, WING_FOOT + h), (hx + 0.032, s * 0.008, WING_FOOT + h),
                                     oval(0.06, 0.05, 8), 2), 2)
        add_part(acc, beam_along((x_te + 0.06, yt, WING_FOOT + h), (x_te + 0.06, -yt, WING_FOOT + h),
                                 oval(0.05, 0.05, 8), 2), 2)
        add_part(acc, beam_along(apex, (hx - 0.05, 0, WING_FOOT + h), oval(0.10, 0.10, 10), 2), 2)

    # Closed manifold decal plaques on the main element
    def on_main(h, xr, side, lift=0.012):
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        return (x_te + xr * cm, side * (d_half(1 - xr) * cm + lift), WING_FOOT + h)

    for side in (1, -1):
        h0, h1 = 3.4, 23.0
        add_part(acc, decal_grid(
            lambda s, t, side=side, h0=h0, h1=h1: on_main(h0 + (h1 - h0) * s, 0.10 + 0.80 * (t if side > 0 else 1 - t), side, 0.012),
            lambda s, t, side=side, h0=h0, h1=h1: on_main(h0 + (h1 - h0) * s, 0.10 + 0.80 * (t if side > 0 else 1 - t), side, 0.004),
            region_uv(R_WING_TEXT), 32, 4,
        ), 4)
        h0, h1 = 26.6, 28.6
        add_part(acc, decal_grid(
            lambda s, t, side=side, h0=h0, h1=h1: on_main(h0 + (h1 - h0) * t, (0.86 - 0.72 * s) if side > 0 else (0.14 + 0.72 * s), side, 0.012),
            lambda s, t, side=side, h0=h0, h1=h1: on_main(h0 + (h1 - h0) * t, (0.86 - 0.72 * s) if side > 0 else (0.14 + 0.72 * s), side, 0.004),
            region_uv(R_WING17), 8, 6,
        ), 4)
        h0, h1 = 32.9, 33.95
        add_part(acc, decal_grid(
            lambda s, t, side=side, h0=h0, h1=h1: on_main(h0 + (h1 - h0) * t, 0.90 - 0.80 * s, side, 0.012),
            lambda s, t, side=side, h0=h0, h1=h1: on_main(h0 + (h1 - h0) * t, 0.90 - 0.80 * s, side, 0.004),
            region_uv(R_FLAG), 10, 4,
        ), 4)

    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    xa, xb = x_le + 0.10, xf_le - cf + 0.25
    brings = []
    for x in np.linspace(xb, xa, 18):
        q = (x - xb) / (xa - xb)
        wdt = max(2 * wing_root_envelope(min(x, x_le)) * 1.15 + 0.06, 0.16)
        e = min(q, 1 - q) / 0.06
        k = 1.0 if e >= 1 else math.sqrt(max(0.05, 1 - (1 - e) ** 2))
        brings.append([(x, a * k, BOOM_Z0 + (b + 0.5) * (BOOM_Z1 - BOOM_Z0) * (0.6 + 0.4 * k))
                       for a, b in rounded_rect(wdt, 1.0, 16, e=0.5)])
    bv, bf, buv, _ = loft(brings)
    add_part(acc, (bv, bf, buv), 2)
    mx = xb + 0.45
    add_part(acc, beam_along((mx, 0, BOOM_Z0 + 0.02), (mx, 0, BOOM_Z0 - 0.16), oval(0.12, 0.08, 10), 2), 2)
    wmats = [mats["wing"], mats["wing_tip"], mats["hardware"], mats["wing_rib"], mats["decal"]]
    me_obj = new_obj("Pivot_Mast", acc[0], acc[1], acc[2], wmats, acc[3], parent=parent)
    me_obj.location = (PIVOT_X, 0, PIVOT_Z)
    me_obj.rotation_euler = (0, -WING_RAKE, 0)

    hinge = lambda h: Vector((flap_hinge_x(h), 0, WING_FOOT + h))
    for n, (t0, t1) in enumerate(FLAP_SPLITS, 1):
        h0, h1 = t0 * WING_SPAN, t1 * WING_SPAN
        o, e = hinge(h0), hinge(h1)
        d = (e - o).normalized()
        rot = Vector((0, 0, 1)).rotation_difference(d).to_matrix().to_4x4()
        inv = (Matrix.Translation(o) @ rot).inverted()
        loc = lambda p: tuple(inv @ Vector(p))
        acc = ([], [], [], [])
        rings = []
        for h in np.linspace(h0, h1, 14):
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            rings.append([loc((xf_le - cf + a, b, WING_FOOT + h)) for a, b in foil_section(cf, FLAP_T, 20)])
        fv_, ff_, fuv_, _ = loft(rings)
        acc[0].extend(fv_)
        acc[2].extend(fuv_)
        acc[1].extend(ff_)
        acc[3].extend(1 if (Matrix.Translation(o) @ rot @ Vector(np.mean([fv_[i] for i in fc], axis=0)))[2]
                      > WING_FOOT + 0.93 * WING_SPAN else 0 for fc in ff_)
        for h in np.arange(math.ceil(h0 / RIB_PITCH) * RIB_PITCH, h1 - 0.15, RIB_PITCH):
            if h - h0 < 0.15:
                continue
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            rv, rf, ruv = rib_band(xf_le - cf, cf, FLAP_T, WING_FOOT + h, 20)
            add_part(acc, ([loc(p) for p in rv], rf, ruv), 3)
        hm = 0.5 * (h0 + h1) + 0.4
        c, cm, x_le, x_te, cf, xf_le = wing_geom(hm)
        xh = xf_le - 0.22 * cf
        yh = naca_y(0.22, FLAP_T) * cf
        horn = beam_along(loc((xh, yh - 0.02, WING_FOOT + hm)), loc((xh + 0.12, yh + 0.22, WING_FOOT + hm)),
                          rounded_rect(0.14, 0.05, 10), 2, taper=lambda t: 1.0 - 0.5 * t)
        add_part(acc, horn, 2)
        rod = beam_along(loc((xh + 0.12, yh + 0.20, WING_FOOT + hm)),
                         loc((x_te + 0.30, d_half(1.0) * cm + 0.05, WING_FOOT + hm)), oval(0.04, 0.04, 8), 2)
        add_part(acc, rod, 2)
        flap = new_obj(f"Mast_Flap_{n}", acc[0], acc[1], acc[2],
                       [mats["flap"], mats["wing_tip"], mats["hardware"], mats["wing_rib"]], acc[3], parent=me_obj)
        flap.matrix_parent_inverse = Matrix.Identity(4)
        flap.location = o
        flap.rotation_mode = "QUATERNION"
        flap.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d)
    return me_obj


def wing_point(h_local):
    return np.array([PIVOT_X - h_local * math.sin(WING_RAKE), 0.0, PIVOT_Z + h_local * math.cos(WING_RAKE)])


def sprit_z(x):
    return SPRIT_Z0 + (SPRIT_Z1 - SPRIT_Z0) * (x - (POD_X1 - 0.3)) / (SPRIT_TIP_X - (POD_X1 - 0.3))


def build_rig_wires(mats, parent):
    parts = []
    hound = wing_point(28.0)
    for s in (1, -1):
        parts.append(wire(hound, (SHROUD_X, s * (HULL_Y + 0.44), deck_z(SHROUD_X, 0.44) + 0.15), 0.024))
    parts.append(wire(wing_point(30.5), (SPRIT_TIP_X - 0.10, 0, SPRIT_Z1 + 0.06), 0.020))
    tip = np.array([SPRIT_TIP_X - 0.10, 0, SPRIT_Z1])
    for s in (1, -1):
        parts.append(wire(tip, (X_BOW - 0.45, s * HULL_Y, interp(SHEER, X_BOW - 0.45) - 0.02), 0.014))
    mx = MARTINGALE_X
    mtop = np.array([mx, 0, sprit_z(mx) - 0.10])
    mbot = np.array([mx, 0, sprit_z(mx) - 1.05])
    parts.append(beam_along(mtop, mbot, oval(0.12, 0.06, 10), 2))
    parts.append(pipe([tip, mbot, (POD_X1 - 0.6, 0, nacelle_z(POD_X1 - 0.6) - 0.20)], 0.016, n=8))

    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    bx = PIVOT_X + (xf_le - cf + 0.25 + 0.45)
    car = np.array([REAR_BEAM_X, 0, traveler_z() + 0.12])
    for dy in (-0.05, -0.017, 0.017, 0.05):
        parts.append(wire((bx, dy, PIVOT_Z + BOOM_Z0 - 0.16), car + np.array([0, dy, 0]), 0.008))

    rz = deck_z(REAR_BEAM_X) - 0.32
    fz = deck_z(FRONT_BEAM_X) - 0.58
    for s in (1, -1):
        parts.append(wire((FRONT_BEAM_X - 0.6, s * (HULL_Y - 0.66), fz), (REAR_BEAM_X + 0.35, -s * (HULL_Y - 0.58), rz),
                          0.016))
    v, f, uv = merge(parts)
    return new_obj("Rig_Wires", v, f, uv, [mats["rigging"]], parent=parent)


def build_daggerboard(name, side, mats, parent):
    z_deck = deck_z(BOARD_X, -BOARD_DY)
    y_case = side * (HULL_Y - BOARD_DY)
    tip_dz = BOARD_CORNER_Z - z_deck
    elbow = (side * 0.10, tip_dz)
    a = math.radians(8)
    arm = 2.9
    tip = (elbow[0] - side * arm * math.cos(a), elbow[1] + arm * math.sin(a))
    path, tang = fillet_path([(0.0, 0.62), elbow, tip], [0.95], step=0.14)
    seg = [0.0]
    for p0, p1 in zip(path[:-1], path[1:]):
        seg.append(seg[-1] + float(np.linalg.norm(p1 - p0)))
    Ltot = seg[-1]
    s_elb = 0.62 - tip_dz - 1.0
    rings, n_tip = [], 4
    for k, (p, tv, s) in enumerate(zip(path, tang, seg)):
        if s < s_elb:
            q = 0.0
            chord, th = 1.02 - 0.06 * s / s_elb, 0.17
        else:
            q = (s - s_elb) / (Ltot - s_elb)
            chord, th = 0.96 - 0.52 * q ** 1.1, 0.17 - 0.05 * q
        if k >= len(path) - n_tip:
            qq = (k - (len(path) - n_tip) + 1) / n_tip
            chord *= math.sqrt(max(1 - qq ** 2, 0.06))
        sweep = -0.55 * q ** 1.3
        ny, nz = tv[1], -tv[0]
        rings.append([(a_ - chord * 0.45 + sweep, p[0] + b * ny, p[1] + b * nz)
                      for a_, b in cambered_section(chord, th, 0.025 * side, 20)])
    bv, bf, buv, _ = loft(rings)
    hv, hf, huv, _ = beam_along((0, 0, 0.60), (0, 0, 0.74), rounded_rect(1.06, 0.19, 14), 2)
    v, f, uv = merge([(bv, bf, buv), (hv, hf, huv)])
    mi = [0] * len(bf) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (BOARD_X, y_case, z_deck)
    ob["appendage"] = True
    return ob


def build_rudder(name, side, mats, parent):
    span = 3.05
    rings = []
    zc_top = deck_z(X_STERN) + 0.12
    for k in range(18):
        t = k / 17
        c = 0.44 - 0.14 * t ** 1.2
        z = 0.30 - (span + 0.30) * t
        rings.append([(0.25 * c - c + a, b, z) for a, b in foil_section(c, 0.12, 20)])
    bv, bf, buv, _ = loft(rings)
    ez = -span + 0.03
    erings = []
    for k in range(21):
        t = -1 + 2 * k / 20
        c = 0.36 * math.sqrt(max(1 - t ** 8, 0.04))
        erings.append([(0.06 - c * 0.70 - 0.08 * abs(t) ** 1.5 + a, 0.95 * t, ez + b)
                       for a, b in foil_section(c, 0.12, 18)])
    ev, ef, euv, _ = loft(erings)
    jv, jf, juv, _ = beam_along((-0.05, 0, ez + 0.22), (-0.05, 0, ez - 0.02), oval(0.30, 0.07, 12), 3,
                                taper=lambda t: 0.6 + 0.4 * t)
    zh = zc_top + 0.02
    sv, sf, suv, _ = beam_along((0, 0, 0.25), (0, 0, zh + 0.10), oval(0.10, 0.10, 10), 2)
    cv, cf_, cuv, _ = beam_along((0, 0, zh), (0, 0, zh + 0.12), oval(0.26, 0.22, 12), 2)
    tend = (TIEBAR_X - RUDDER_X, -side * TILLER_DY, deck_z(TIEBAR_X) + 0.30)
    tv_, tf_, tuv, _ = beam_along((0.05, 0, zh + 0.08), tend, rounded_rect(0.09, 0.06, 10), 2,
                                  taper=lambda t: 1.0 - 0.25 * t)
    # Transom pintle gudgeon sleeves seating cleanly into stern transom (X_STERN + 0.04)
    g1v, g1f, g1uv, _ = beam_along((0.0, 0, 0.12), (0.34, 0, 0.12), oval(0.08, 0.07, 10), 2)
    g2v, g2f, g2uv, _ = beam_along((0.0, 0, zc_top - 0.08), (0.34, 0, zc_top - 0.08), oval(0.08, 0.07, 10), 2)
    v, f, uv = merge([(bv, bf, buv), (ev, ef, euv), (jv, jf, juv), (sv, sf, suv), (cv, cf_, cuv), (tv_, tf_, tuv),
                      (g1v, g1f, g1uv), (g2v, g2f, g2uv)])
    mi = [0] * (len(bf) + len(ef) + len(jf)) + [1] * (len(sf) + len(cf_) + len(tf_) + len(g1f) + len(g2f))
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (RUDDER_X, side * HULL_Y, 0.0)
    ob["appendage"] = True
    return ob


def traveler_z():
    return deck_z(REAR_BEAM_X) + 0.19


def tramp_outer_y(x, drop):
    _, _, w, _, _, a, _, hd = hull_profile(x)
    u = min(max(drop / hd, 0.0), CHINE_U)
    return HULL_Y - half_width(u, w, a) + 0.005


def d_half(xl, thick=MAIN_T):
    return naca_y(D_CUT * xl, thick) / D_CUT


def d_section(chord, thick=MAIN_T, n=28):
    pts = []
    half = n // 2
    for k in range(half + 1):
        xl = 1 - (0.5 - 0.5 * math.cos(math.pi * k / half))
        pts.append(((1 - xl) * chord, d_half(xl, thick) * chord))
    for k in range(half - 1, 0, -1):
        xl = 1 - (0.5 - 0.5 * math.cos(math.pi * k / half))
        pts.append(((1 - xl) * chord, -d_half(xl, thick) * chord))
    pts.append((0.0, -d_half(1.0, thick) * chord))
    return pts


def flap_hinge_x(h):
    c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
    return xf_le - 0.10 * cf


def wing_root_envelope(x):
    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    if x >= x_te:
        return d_half((x_le - x) / cm) * cm
    if x <= xf_le:
        return naca_y((xf_le - x) / cf, FLAP_T) * cf
    return 0.5 * (d_half(1.0) * cm + naca_y(0.0, FLAP_T))


def cambered_section(chord, thick, camber, n=20, p=0.40):
    pts = []
    m = abs(camber)
    sg = math.copysign(1.0, camber) if camber else 1.0
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = max(naca_y(xc, thick), 0.0025 / max(chord, 0.1))
        if xc < p:
            yc = m / p ** 2 * (2 * p * xc - xc * xc)
        else:
            yc = m / (1 - p) ** 2 * ((1 - 2 * p) + 2 * p * xc - xc * xc)
        pts.append(((1 - xc) * chord, (sg * yc + math.copysign(yt, math.sin(a))) * chord))
    return pts


# ---------------------------------------------------------------- build & CLI

def build_ac72(out_blend):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    tex_dir = os.path.join(os.path.dirname(os.path.abspath(out_blend)), "textures")
    decal_png, net_png, carbon_png = make_textures(tex_dir)

    mats = {
        "livery": carbon_material("Hull_Livery", (0.01, 0.01, 0.012), (275.0, 55.0), carbon_png),
        "bow": material("Bow_Red", (0.70, 0.02, 0.03), 0.2, coat=1.0),
        "deck": material("Deck_NonSkid", (0.07, 0.07, 0.075), 0.85),
        "cockpit": material("Cockpit_Carbon", (0.04, 0.04, 0.045), 0.45, 0.3),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.35, 0.5),
        "net": image_material("Trampoline_Net", net_png, 0.9),
        "foil": material("Foil_Carbon", (0.03, 0.03, 0.035), 0.25, 0.3, coat=0.5),
        "wing": material("Wing_Film", (0.018, 0.018, 0.022), 0.70),
        "flap": material("Flap_Film", (0.03, 0.03, 0.036), 0.55, alpha=0.88),
        "wing_rib": material("Wing_Rib", (0.075, 0.075, 0.08), 0.30, 0.4),
        "wing_tip": material("Wing_Tip", (0.70, 0.02, 0.03), 0.3),
        "decal": image_material("Livery_Decals", decal_png, 0.25, coat=1.0),
        "rigging": material("Rigging_PBO", (0.12, 0.12, 0.13), 0.5),
        "screen": material("Screen_Smoked", (0.05, 0.06, 0.07), 0.05, alpha=0.5),
    }

    root = bpy.data.objects.new("AC72", None)
    scn.collection.objects.link(root)
    root["boatSpec"] = ('{"name": "AC72", "slug": "ac72", "type": "foiling_catamaran", "loa": 22.0, '
                        '"beam": 14.0, "waterlineOffsetY": 0.0}')

    build_hull(mats, root)
    build_hull_decals(mats, root)
    build_nacelle(mats, root)
    build_frame(mats, root)
    build_trampoline(mats, root)
    build_deck_fittings(mats, root)
    build_wing(mats, root)
    build_rig_wires(mats, root)
    build_daggerboard("Pivot_Foil_Port", 1, mats, root)
    build_daggerboard("Pivot_Foil_Stbd", -1, mats, root)
    build_rudder("Pivot_Rudder_Port", 1, mats, root)
    build_rudder("Pivot_Rudder_Stbd", -1, mats, root)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(os.path.abspath(out_blend)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend, compress=True)
    print(f"@@BUILT {SLUG} -> {out_blend}", flush=True)


def main():
    argv = sys.argv
    if "--" in argv:
        rest = argv[argv.index("--") + 1:]
        if rest:
            build_ac72(os.path.abspath(rest[0]))
            return
    root = os.path.abspath(os.path.join(_HERE, "..", "workspace", SLUG))
    build_ac72(os.path.join(root, "master.blend"))


if __name__ == "__main__":
    main()
