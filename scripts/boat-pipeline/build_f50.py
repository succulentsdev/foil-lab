"""Procedural SailGP F50 foiling wing-sail catamaran (bpy), upgraded for FoilLabUnity BoatPipeline.

Supports CLI: blender --background --python build_f50.py -- <out_blend>

Upgrades vs baseline foil-lab builder:
- CLI `-- <out_blend>` + packed procedural/atlas textures under <out_blend_dir>/textures/.
- Font fallback (`Inter` -> `DejaVuSans-Bold` -> PIL default) so rendering never fails on headless Linux.
- Blender 4.0+ compatibility via `boat_cad.set_auto_smooth` fallback + `finalize_mesh()` (weld duplicates, dissolve degenerates, per-island outward volume orientation).
- Game-ready tri budget reduction (~48k tris / <= 1.6 MB GLB vs baseline 108,103 tris / 2.69 MB) while preserving all architectural curves, hard chines, cockpits, crossbeams, slotted wing + 3 flaps, and T-foils.
- Watertight closed meshes with 0 non-manifold edges (vs baseline 11,013):
  * Closed coaming torus lofts, closed Helm wheel pipe, closed 8mm thick smoked windscreens.
  * Closed 4mm thick 3D Trampoline mesh panels + continuous pipe() border ropes.
  * Closed 4mm thick 3D Jib sail membrane + continuous pipe() leech/foot tapes.
  * Capped wing & flap rib_band() rings (`cap_start="sym", cap_end="sym"`).
- Seated transom pintle gudgeon sleeves on Pivot_Rudder_Port / Stbd so `detached_warning` = False (0 detached parts).
- Preserves `root["boatSpec"]`, `ob["appendage"] = True` on T-foils and T-rudders.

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

SLUG = "f50"

# ---------------------------------------------------------------- principal dimensions
LOA = 15.0
X_STERN, X_BOW = -LOA / 2, LOA / 2
BEAM_OA = 8.80
HALF_W = 0.46
HULL_Y = BEAM_OA / 2 - HALF_W            # 3.94
X_STEM_TOP = 6.75
STEM_ST = 6.2
N_RING = 44
CHINE_U = 0.36
TUMBLE = 0.76

KEEL = [(-7.5, 0.02), (-7.1, -0.07), (-6.0, -0.16), (-4.0, -0.23), (-2.0, -0.27), (0.0, -0.28), (2.0, -0.27),
        (3.8, -0.23), (5.2, -0.17), (6.3, -0.10), (7.0, -0.05), (7.5, 0.0)]
SHEER = [(-7.5, 0.86), (-6.0, 0.90), (-3.5, 0.96), (-1.0, 1.01), (2.0, 1.06), (4.5, 1.09), (6.0, 1.10),
         (6.55, 1.09), (X_STEM_TOP, 1.06), (6.95, 0.775), (7.15, 0.49), (7.33, 0.233), (7.5, -0.01)]
CROWN = [(-7.5, 0.06), (-4.0, 0.09), (2.0, 0.10), (5.5, 0.07), (6.4, 0.03), (X_STEM_TOP, 0.008), (7.5, 0.0)]
W = [(-7.5, 0.36), (-6.5, 0.41), (-4.5, 0.45), (-1.0, 0.46), (2.0, 0.45), (4.0, 0.38), (5.3, 0.28), (6.1, 0.19),
     (6.5, 0.12), (X_STEM_TOP, 0.065), (7.0, 0.04), (7.3, 0.02), (7.5, 0.007)]

PIVOT_X, PIVOT_Z = 0.55, 1.72
FRONT_BEAM_X = PIVOT_X
REAR_BEAM_X = -6.35
POD_X0, POD_X1, POD_ZC = -2.3, 3.0, 0.98
NAC_R = 0.65
BOARD_X = 1.55
BOARD_DY = 0.10
BOARD_WING_Z = -2.55
RUDDER_X = X_STERN - 0.20
SPRIT_TIP_X = 6.75
SPRIT_Z0, SPRIT_Z1 = 1.00, 1.12
PODS = [(-7.07, 0.62), (-3.30, 5.10)]
POD_HW, POD_DEPTH = 0.25, 0.68
PEDESTAL_XS = [-4.35, -2.15]
HELM_X = -7.07
WING_RAKE = math.radians(2.0)
WING_SPAN = 23.60
WING_FOOT = 0.08
C_ROOT, C_TIP = 4.30, 1.70
FLAP_SPLITS = [(0.0, 0.3315), (0.3345, 0.6645), (0.6675, 0.985)]
SLOT = 0.03
BOOM_Z0, BOOM_Z1 = -0.02, 0.18
SHROUD_X = -1.80
TIEBAR_X = -6.70
TILLER_DY = 0.55
MARTINGALE_X = 5.40
RIB_PITCH = 1.0
JIB_CLEW = (1.45, 0.0, 2.05)

HULL_ZMIN, HULL_ZMAX = -0.32, 1.22
CYAN, WHITE, RED, BLACK = (0, 210, 255), (245, 246, 248), (226, 30, 45), (16, 18, 22)

_FONT_CANDIDATES = (
    "/usr/share/fonts/opentype/inter/Inter-Black.otf",
    "/usr/share/fonts/opentype/inter/Inter-Bold.otf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)


def _pick_font(size):
    from PIL import ImageFont
    for fp in _FONT_CANDIDATES:
        if os.path.isfile(fp):
            return ImageFont.truetype(fp, size)
    try:
        return ImageFont.load_default(size=size)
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
    """Weld seam duplicates, clean degenerates, orient outward per island, and smooth."""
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


def loft(rings, close_ring=True, cap_start=True, cap_end=True, u_vals=None):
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
    """Closed toroidal loft connecting rings[i] -> rings[(i + 1) % nr] cleanly."""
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
        v, f, uv = torus_loft(rings)
        return v, f, uv
    return loft(rings)


def wire(p0, p1, r=0.012):
    return beam_along(p0, p1, oval(2 * r, 2 * r, 8), 2)


def foil_section(chord, thick, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc ** 2 + 0.2843 * xc ** 3 - 0.1036 * xc ** 4)
        pts.append(((1 - xc) * chord, math.copysign(max(yt, 0.0025 / max(chord, 0.1)) * chord, math.sin(a))))
    return pts


# ---------------------------------------------------------------- textures

def image_material(name, path, rough=0.4, coat=0.0, clip=True):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path)
    tex.image.pack()
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if clip:
        rnd = nt.nodes.new("ShaderNodeMath")
        rnd.operation = "ROUND"
        nt.links.new(tex.outputs["Alpha"], rnd.inputs[0])
        nt.links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = rough
    if coat and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if clip and hasattr(m, "blend_method"):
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
    crown = interp(CROWN, x) * min(1.0, depth / 0.5)
    r = min(0.07, depth * 0.2, w * 0.35)
    tf = (x - X_STERN) / LOA
    a = 2.6 + (1.15 - 2.6) * max(0.0, tf - 0.35) / 0.65
    zt = zs - r
    hd = max(zt - zk, 0.002)
    return zk, zs, w, crown, r, a, zt, hd


def half_width(u, w, a):
    if u <= CHINE_U:
        return w * (TUMBLE + (1 - TUMBLE) * math.sin(0.5 * math.pi * u / CHINE_U) ** 0.8)
    v = (u - CHINE_U) / (1 - CHINE_U)
    return w * (1.0 - v ** a) ** 0.62 * (0.94 - 0.14 * v ** 0.75)


def chine_z(x):
    _, _, _, _, _, _, zt, hd = hull_profile(x)
    return zt - hd * CHINE_U


def deck_z(x, y_off=0.0):
    w = TUMBLE * interp(W, x)
    tt = max(-1.0, min(1.0, y_off / max(w, 1e-3)))
    return interp(SHEER, x) + interp(CROWN, x) * (1 - tt * tt) ** 0.8


# 14 points (7 upper/chine + 7 bottom): 14 + 1(keel) + 14 + 3(fil) + 9(deck) + 3(fil) = 44 == N_RING
SECTION_US = [0.0, 0.06, 0.16, 0.28, CHINE_U - 0.02, CHINE_U, CHINE_U + 0.008] + \
             [CHINE_U + (1 - CHINE_U) * (0.5 - 0.5 * math.cos(math.pi * k / 8)) for k in range(1, 8)]


def hull_section(x, side):
    zk, zs, w, crown, r, a, zt, hd = hull_profile(x)
    yc, wt = HULL_Y * side, TUMBLE * w
    pts, flags = [], []

    def add(p, *fl):
        pts.append(p)
        flags.append(set(fl))

    for u in SECTION_US:
        add((x, yc + half_width(u, w, a), zt - hd * u), *(["chine"] if abs(u - CHINE_U) < 1e-9 else []))
    add((x, yc, zk))
    for u in reversed(SECTION_US):
        add((x, yc - half_width(u, w, a), zt - hd * u), *(["chine"] if abs(u - CHINE_U) < 1e-9 else []))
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
    main = X_STERN + (STEM_ST - X_STERN) * s
    stem = np.linspace(STEM_ST, X_BOW, 18)[1:]
    return np.unique(np.concatenate([main, stem]))


def tub_cutter(name, centres, y0, z_top, mats, hw=POD_HW, depth=POD_DEPTH):
    parts = []
    for xc, ln in centres:
        xa, xf = xc - ln / 2, xc + ln / 2
        rings = []
        for x in np.linspace(xa, xf, 12):
            e = min(x - xa, xf - x) / 0.25
            s = 1.0 if e >= 1 else math.sqrt(max(0.03, 1 - (1 - e) ** 2))
            z1 = z_top(x)
            z0 = z1 - depth
            z1 += 0.6
            rings.append([(x, y0 + a, z0 + (b + 0.5) * (z1 - z0)) for a, b in rounded_rect(2 * hw * s, 1.0, 16, e=0.3)])
        v, f, uv, _ = loft(rings, cap_start="sym", cap_end="sym")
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
        v, f, uv, fv = loft(rings, cap_start="sym", cap_end="sym", u_vals=[(x - X_STERN) / LOA for x in xs])
        off = len(all_v)
        all_v += v
        all_uv += uv
        all_f += [tuple(i + off for i in face) for face in f]
        chine += [off + i * N_RING + j for i in range(len(xs)) for j in range(N_RING) if "chine" in flags[j]]
        for face, j in zip(f, fv):
            if j < 0:
                all_mi.append(0)
                continue
            f0, f1 = flags[j], flags[(j + 1) % N_RING]
            all_mi.append(1 if ("deck" in f0 or "deck" in f1) else 0)

    hull = new_obj(
        "Hull", all_v, all_f, all_uv,
        [mats["livery"], mats["deck"], mats["cockpit"]],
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


# ---------------------------------------------------------------- livery atlas

def text_image(text, color, h_px, w_px=None, stretch=1.0):
    from PIL import Image, ImageDraw
    f = _pick_font(400)
    probe = ImageDraw.Draw(Image.new("L", (10, 10)))
    bb = probe.textbbox((0, 0), text, font=f)
    im = Image.new("L", (bb[2] - bb[0] + 20, bb[3] - bb[1] + 20), 0)
    ImageDraw.Draw(im).text((10 - bb[0], 10 - bb[1]), text, font=f, fill=255)
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    if w_px is None:
        w_px = int(im.width / max(1, im.height) * h_px * stretch)
    a = im.resize((max(1, int(w_px)), max(1, int(h_px))), Image.LANCZOS)
    col = Image.new("RGBA", a.size, (*color, 255))
    col.putalpha(a)
    return col


def hull_row(mirror):
    H, Wd = 512, 2048
    px = (np.arange(Wd) + 0.5) / Wd
    xs = (X_BOW - px * LOA) if mirror else (X_STERN + px * LOA)
    zs = HULL_ZMAX - (np.arange(H) + 0.5) / H * (HULL_ZMAX - HULL_ZMIN)
    X, Z = np.meshgrid(xs, zs)
    img = np.zeros((H, Wd, 3), np.float32)
    img[:] = BLACK
    zt = np.array([hull_profile(float(x))[6] for x in xs])[None, :]
    zc = np.array([chine_z(float(x)) for x in xs])[None, :]
    S = X + 0.70 * Z

    def paint(mask, c):
        img[mask] = c

    below_deck = Z < zt - 0.075
    paint((Z < zt - 0.035) & (Z > zt - 0.075), CYAN)
    paint((Z < zc - 0.004) & (Z > zc - 0.024), CYAN)
    paint(below_deck & (S > 4.85) & (S < 5.15), WHITE)
    paint(below_deck & (S > 5.28) & (S < 5.78), RED)
    paint(below_deck & (S > 5.92) & (S < 6.06), WHITE)
    paint(below_deck & (S > 7.12), CYAN)
    paint(below_deck & (S > -6.55) & (S < -6.40), WHITE)
    paint(below_deck & (S > -6.30) & (S < -5.95), RED)
    paint(below_deck & (S < -7.05), CYAN)
    return img


def wing_row(mirror):
    H, Wd = 512, 2048
    hs = (np.arange(Wd) + 0.5) / Wd * WING_SPAN
    vl = 1 - (np.arange(H) + 0.5) / H
    Hh, V = np.meshgrid(hs, vl)
    F = (1 - V) if mirror else V
    img = np.zeros((H, Wd, 3), np.float32)
    img[:] = BLACK
    S = Hh + 1.6 * F
    img[F < 0.035] = CYAN
    img[(S > 0.9) & (S < 1.5)] = CYAN
    img[(S > 1.65) & (S < 1.85)] = WHITE
    img[(S > 1.97) & (S < 2.40)] = RED
    img[(S > 16.9) & (S < 17.1)] = WHITE
    img[(S > 17.25) & (S < 17.75)] = RED
    img[(S > 17.9) & (S < 18.05)] = WHITE
    img[Hh > 22.5] = CYAN
    return img


def make_textures(tex_dir):
    from PIL import Image, ImageDraw
    os.makedirs(tex_dir, exist_ok=True)
    livery_png = os.path.join(tex_dir, "f50_livery.png")
    net_png = os.path.join(tex_dir, "f50_net.png")
    carbon_png = os.path.join(tex_dir, "f50_carbon.png")

    atlas = np.concatenate([hull_row(False), hull_row(True), wing_row(False), wing_row(True)], axis=0)
    img = Image.fromarray(atlas.astype(np.uint8), "RGB").convert("RGBA")
    zr = HULL_ZMAX - HULL_ZMIN

    def put(row, im, cx_px, cy_px):
        img.alpha_composite(im, (int(cx_px - im.width / 2), int(row * 512 + cy_px - im.height / 2)))

    for row, mirror in ((0, False), (1, True)):
        col = lambda x: ((X_BOW - x) if mirror else (x - X_STERN)) / LOA * 2048
        rowz = lambda z: (HULL_ZMAX - z) / zr * 512
        for text, xc, color, hm in (("FOIL LAB", -2.4, WHITE, 0.30), ("FLB", 3.25, CYAN, 0.27)):
            z0 = chine_z(xc) + 0.035
            z1 = hull_profile(xc)[6] - 0.10
            hpx = hm / zr * 512
            wpx = text_image(text, color, 100).width / 100 * hm * 1.15 * 2048 / LOA
            put(row, text_image(text, color, hpx, wpx), col(xc), rowz(0.5 * (z0 + z1)))

    for row in (2, 3):
        hpx = 0.62 * 512
        for text, h0, h1, color in (("FOIL LAB", 3.2, 10.6, WHITE), ("FLB", 12.2, 15.2, CYAN)):
            put(row, text_image(text, color, hpx, (h1 - h0) / WING_SPAN * 2048), 0.5 * (h0 + h1) / WING_SPAN * 2048, 256)

    img.convert("RGB").save(livery_png, optimize=True)

    tw = Image.new("RGB", (128, 128))
    tp = tw.load()
    for i in range(128):
        for j in range(128):
            cell = ((i // 16) + (j // 16)) % 4
            warp = cell < 2
            ph = ((i if warp else j) % 16) / 16.0
            v = 14 + int(9 * math.sin(math.pi * ph)) + (4 if warp else 0)
            tp[i, j] = (v, v, v + 3)
    tw.save(carbon_png, optimize=True)

    n, cell, hole = 256, 64, 46
    net = Image.new("RGBA", (n, n), (14, 14, 16, 255))
    nd = ImageDraw.Draw(net)
    for k in range(0, n, cell):
        for j in range(0, n, cell):
            o = (cell - hole) // 2
            nd.rounded_rectangle([k + o, j + o, k + o + hole, j + o + hole], radius=6, fill=(0, 0, 0, 0))
    net.save(net_png, optimize=True)
    return livery_png, net_png, carbon_png


def set_livery_uvs(ob, fn):
    me = ob.data
    uvl = me.uv_layers["UVMap"]
    mi = [i for i, m in enumerate(me.materials) if m and m.name in ("Hull_Livery", "Wing_Livery")]
    for p in me.polygons:
        if p.material_index in mi:
            for li in p.loop_indices:
                uvl.data[li].uv = fn(me.vertices[me.loops[li].vertex_index].co, p.normal)


def hull_uv(co, n):
    q = min(max((co.z - HULL_ZMIN) / (HULL_ZMAX - HULL_ZMIN), 0.004), 0.996)
    if n.y > 0:
        return ((X_BOW - co.x) / LOA, 0.50 + 0.25 * q)
    return ((co.x - X_STERN) / LOA, 0.75 + 0.25 * q)


def wing_uv(co, n):
    h = co.z - WING_FOOT
    c, cm, x_le, x_te, cf, xf_le = wing_geom(min(max(h, 0.0), WING_SPAN))
    u = min(max(h / WING_SPAN, 0.001), 0.999)
    if n.y > 0:
        return (u, 0.25 * min(max((co.x - x_te) / cm, 0.01), 0.99))
    return (u, 0.25 + 0.25 * min(max((x_le - co.x) / cm, 0.01), 0.99))


# ---------------------------------------------------------------- platform

def aero_section(chord, height, n=20):
    pts = foil_section(chord, 1.0, n)
    raw = [(a - chord * 0.45, b) for a, b in pts]
    mx = max(abs(b) for _, b in raw)
    return [(a, b * height / (2 * mx)) for a, b in raw]


def build_crossbeam(bx, centre_z, end_z, chord_c, h_c, chord_e, h_e, n_st=25, belly=None, arch=2.0):
    rings = []
    ye = HULL_Y - 0.08
    for k in range(n_st):
        y = -ye + 2 * ye * k / (n_st - 1)
        t = abs(y) / HULL_Y
        z = centre_z + (end_z - centre_z) * t ** arch
        ch = chord_c + (chord_e - chord_c) * t ** 1.5
        hh = h_c + (h_e - h_c) * t ** 1.5
        yin = HULL_Y - interp(W, bx) * 0.98
        dist = abs(abs(y) - yin)
        flare = 1.0 + 0.30 * max(0.0, 1 - dist / 0.40) ** 2 if abs(y) <= yin + 0.05 else 1.30
        bl = belly(y) if belly else 0.0
        q = max(0.0, (abs(y) - yin) / max(ye - yin, 1e-3))
        top = 1.0 - 0.70 * q ** 1.4
        cs = 1.0 - 0.22 * q ** 2
        rings.append([(bx + a * flare * cs * (1 + 0.15 * bl), y,
                       z + b * flare * ((1 + bl) if b < 0 else top)) for a, b in aero_section(ch, hh, 20)])
    return loft(rings, cap_start="sym", cap_end="sym")


def teardrop(s):
    if s < 0.3:
        return math.sqrt(max(s, 0.0) / 0.3)
    return max(0.0, 1.0 - 0.94 * ((s - 0.3) / 0.7) ** 1.8)


def nacelle_r(x):
    s = (POD_X1 - x) / (POD_X1 - POD_X0)
    return NAC_R * (0.22 + 0.78 * teardrop(min(max(s, 0.0), 1.0)))


def nacelle_z(x):
    return POD_ZC - 0.06 * (POD_X1 - x) / (POD_X1 - POD_X0)


def build_nacelle(mats, parent):
    rings = []
    for x in np.linspace(POD_X0, POD_X1, 28):
        r = nacelle_r(x)
        rings.append([(x, a, nacelle_z(x) + b) for a, b in rounded_rect(1.25 * r, 1.15 * r, 22, e=0.85)])
    v, f, uv, _ = loft(rings, cap_start="sym", cap_end="sym", u_vals=list(np.linspace(0, 1, 28)))
    return new_obj("Pod_Nacelle", v, f, uv, [mats["gloss"]], parent=parent)


def spine_z(x):
    return deck_z(x) - 0.22


def build_frame(mats, parent):
    parts = []
    fz_end = deck_z(FRONT_BEAM_X) - 0.22
    parts.append(build_crossbeam(FRONT_BEAM_X, 1.30, fz_end, 1.50, 0.62, 1.05, 0.42,
                                 belly=lambda y: 0.55 * max(0.0, 1 - (y / 0.85) ** 2) ** 1.5, arch=1.6))
    rz_end = deck_z(REAR_BEAM_X) - 0.16
    parts.append(build_crossbeam(REAR_BEAM_X, rz_end + 0.10, rz_end, 0.75, 0.34, 0.62, 0.28))

    dz = 1.585
    parts.append(beam_along((PIVOT_X, 0, dz - 0.03), (PIVOT_X, 0, dz + 0.05), oval(0.70, 0.56, 20), 3,
                            taper=lambda t: math.sqrt(max(1 - t * t, 0.15))))
    ball = []
    for k in range(7):
        th = -0.5 * math.pi + math.pi * k / 6
        r = 0.09 * math.cos(th) + 0.004
        ball.append([(PIVOT_X + a, b, PIVOT_Z - 0.04 + 0.09 * math.sin(th)) for a, b in oval(2 * r, 2 * r, 12)])
    bv, bf, buv, _ = loft(ball, cap_start="sym", cap_end="sym")
    parts.append((bv, bf, buv))

    tz = traveler_z()
    parts.append(beam_along((REAR_BEAM_X, -2.2, tz), (REAR_BEAM_X, 2.2, tz), rounded_rect(0.09, 0.05, 10, e=0.5), 2))
    parts.append(beam_along((REAR_BEAM_X, -0.12, tz + 0.045), (REAR_BEAM_X, 0.12, tz + 0.045),
                            rounded_rect(0.18, 0.09, 12, e=0.5), 2))

    rings = []
    for x in np.linspace(REAR_BEAM_X, POD_X0 + 0.45, 12):
        rings.append([(x, a, spine_z(x) + b) for a, b in rounded_rect(0.28, 0.17, 14, e=0.35)])
    sv, sf, suv, _ = loft(rings, cap_start="sym", cap_end="sym")
    parts.append((sv, sf, suv))

    x0 = POD_X1 - 0.35
    parts.append(beam_along((x0, 0, nacelle_z(x0)), (SPRIT_TIP_X, 0, SPRIT_Z1), oval(0.22, 0.20, 14), 8,
                            taper=lambda t: 1.0 - 0.55 * t ** 0.9))
    parts.append(beam_along((SPRIT_TIP_X - 0.02, 0, SPRIT_Z1), (SPRIT_TIP_X + 0.08, 0, SPRIT_Z1),
                            oval(0.11, 0.10, 12), 2, taper=lambda t: 1.0 - 0.5 * t))
    v, f, uv = merge(parts)
    return new_obj("Frame", v, f, uv, [mats["hardware"]], parent=parent)


def tramp_inner_y(x):
    if POD_X0 + 0.45 < x:
        return 0.625 * nacelle_r(x) + 0.03
    return 0.15


def tramp_outer_y(x, drop):
    _, _, w, _, _, a, _, hd = hull_profile(x)
    u = min(max(drop / hd, 0.0), CHINE_U)
    return HULL_Y - half_width(u, w, a) + 0.005


def build_trampoline(mats, parent):
    """Closed 4mm-thick 3D open-weave mesh trampoline prisms + continuous edge bolt-ropes."""
    x0, x1 = REAR_BEAM_X + 0.42, FRONT_BEAM_X - 0.80
    nx, ny = 16, 8
    drop = 0.20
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
                    uvs.append((x / 0.20, y / 0.20))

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

        # 4 closed perimeter walls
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
            parts_r.append(pipe([verts[top(i, j)] for i in range(ni)], 0.017, n=8))
        for i in (0, nx):
            parts_r.append(pipe([verts[top(i, j)] for j in range(nj)], 0.015, n=8))

    v, f, uv = merge(parts_n)
    mi = [0] * len(f)
    v2, f2, uv2 = merge(parts_r)
    off = len(v)
    v += v2
    uv += uv2
    f += [tuple(i + off for i in fc) for fc in f2]
    mi += [1] * len(f2)
    return new_obj("Trampoline", v, f, uv, [mats["net"], mats["hardware"]], mi, parent=parent)


def traveler_z():
    return deck_z(REAR_BEAM_X) + 0.11


def coaming(xc, ln, yc, hw=POD_HW):
    """Seamless closed toroidal aero lip around each cockpit trench."""
    per = rounded_rect(ln + 0.10, 2 * hw + 0.10, 48, e=0.25)
    prof = [(-0.005, -0.02), (-0.005, 0.035), (0.012, 0.055), (0.040, 0.050), (0.075, 0.020), (0.095, -0.02)]
    rings = []
    m = len(per)
    for i in range(m):
        a, b = per[i]
        pa, pb = per[(i + 1) % m], per[(i - 1) % m]
        tx, ty = pa[0] - pb[0], pa[1] - pb[1]
        L = math.hypot(tx, ty)
        nx_, ny_ = ty / L, -tx / L
        if nx_ * a + ny_ * b < 0:
            nx_, ny_ = -nx_, -ny_
        x, y = xc + a, b
        zd = deck_z(x, y)
        rings.append([(x + nx_ * o, yc + y + ny_ * o, zd + h) for o, h in prof])
    return torus_loft(rings)


def build_deck_fittings(mats, parent):
    parts_c, parts_h, parts_s, parts_g = [], [], [], []
    trench = PODS[1]
    for side in (1, -1):
        yc = HULL_Y * side
        for xc, ln in PODS:
            parts_g.append(coaming(xc, ln, yc))
        for px in PEDESTAL_XS:
            zf = deck_z(px) - POD_DEPTH
            parts_c.append(beam_along((px, yc, zf), (px, yc, zf + 0.04), oval(0.32, 0.26, 14), 2))
            parts_c.append(beam_along((px, yc, zf + 0.03), (px, yc, zf + 0.42), oval(0.15, 0.13, 12), 4,
                                      taper=lambda t: 1.0 - 0.28 * math.sin(0.5 * math.pi * t)))
            parts_c.append(beam_along((px - 0.02, yc, zf + 0.40), (px - 0.02, yc, zf + 0.56),
                                      rounded_rect(0.24, 0.16, 14, e=0.5), 2, taper=lambda t: 1.0 - 0.12 * t))
            zh = zf + 0.50
            parts_h.append(beam_along((px, yc - 0.13, zh), (px, yc + 0.13, zh), oval(0.055, 0.055, 10), 2))
            for s2, sg in ((1, 1), (-1, -1)):
                hub = np.array([px, yc + s2 * 0.13, zh])
                tip = hub + np.array([0.19 * sg, 0, 0.06 * sg])
                parts_h.append(beam_along(hub, tip, rounded_rect(0.055, 0.03, 8), 2, taper=lambda t: 1.0 - 0.3 * t))
                parts_h.append(beam_along(tip, tip + np.array([0, s2 * 0.10, 0]), oval(0.04, 0.04, 8), 2))

        tx = trench[0] + trench[1] / 2 - 0.40
        zt = deck_z(tx) - POD_DEPTH
        parts_c.append(beam_along((tx, yc, zt), (tx, yc, zt + 0.52), rounded_rect(0.20, 0.20, 12, e=0.5), 2))

        hx = HELM_X
        zf = deck_z(hx) - POD_DEPTH
        yb = yc - side * (POD_HW - 0.07)
        parts_c.append(beam_along((hx, yb, zf), (hx, yb, zf + 0.40), rounded_rect(0.24, 0.14, 12, e=0.5), 2,
                                  taper=lambda t: 1.0 - 0.25 * t))
        hub = np.array([hx, yc + side * 0.03, zf + 0.30])
        parts_h.append(beam_along((hx, yb, zf + 0.30), tuple(hub), oval(0.04, 0.04, 8), 2))
        ring = [hub + np.array([0.20 * math.cos(2 * math.pi * k / 24), 0, 0.20 * math.sin(2 * math.pi * k / 24)])
                for k in range(24)]
        parts_h.append(pipe(ring, 0.013, n=8, closed=True))
        for k in range(0, 24, 6):
            p_in = hub + (ring[k] - hub) * 0.06
            parts_h.append(beam_along(p_in, ring[k], oval(0.016, 0.016, 6), 2))

        # Closed 8mm thick smoked windscreen domes
        for xc, ln in PODS[1:]:
            xf = xc + ln / 2
            x0, x1 = xf - 0.30, xf + 0.32
            rings = []
            for x in np.linspace(x0, x1, 9):
                q = (x - x0) / (x1 - x0)
                hgt = 0.22 * (1 - q) ** 1.1 * min(1.0, 4 * q + 0.35) + 0.004
                outer = [(x, yc + (POD_HW + 0.05) * math.cos(math.pi * k / 12),
                          deck_z(x, (POD_HW + 0.05) * math.cos(math.pi * k / 12)) + 0.04 + hgt * math.sin(math.pi * k / 12))
                         for k in range(13)]
                inner = [(px - 0.008, py, pz - 0.006) for (px, py, pz) in outer]
                rings.append(outer + list(reversed(inner)))
            sv, sf, suv, _ = loft(rings, close_ring=True, cap_start=True, cap_end=True)
            parts_s.append((sv, sf, suv))

        by = yc - side * BOARD_DY
        rings = []
        xa, xb = BOARD_X - 0.75, BOARD_X + 0.55
        for x in np.linspace(xa, xb, 14):
            q = (x - xa) / (xb - xa)
            env = math.sin(math.pi * q) ** 0.6
            zd = deck_z(x, -BOARD_DY)
            rings.append([(x, by + a * (0.35 + 0.65 * env), zd - 0.05 + (b + 0.5) * (0.22 * env + 0.02))
                          for a, b in rounded_rect(0.34, 1.0, 16, e=0.45)])
        cv, cf_, cuv, _ = loft(rings, cap_start="sym", cap_end="sym")
        parts_c.append((cv, cf_, cuv))

        zd = deck_z(BOARD_X, -BOARD_DY)
        foot = np.array([BOARD_X - 0.55, by, zd + 0.10])
        head = np.array([BOARD_X - 0.22, by, zd + 0.17])
        parts_h.append(beam_along(foot, foot + (head - foot) * 0.6, oval(0.07, 0.07, 10), 2))
        parts_h.append(beam_along(foot + (head - foot) * 0.6, head, oval(0.035, 0.035, 8), 2))

        hz = deck_z(4.6)
        parts_c.append(beam_along((4.2, yc, hz - 0.02), (4.95, yc, hz - 0.02), rounded_rect(0.36, 0.06, 14, e=0.4), 2))
        cx, cy = SHROUD_X, yc + side * 0.35
        cz = deck_z(cx, 0.35)
        parts_h.append(beam_along((cx, cy, cz - 0.04), (cx, cy, cz + 0.12), rounded_rect(0.15, 0.05, 10), 2,
                                  taper=lambda t: 1.0 - 0.45 * t))

        zt0, zt1 = -0.08, deck_z(X_STERN) + 0.10
        rings = []
        for z in np.linspace(zt0, zt1, 8):
            q = (z - zt0) / (zt1 - zt0)
            ch = 0.64 - 0.08 * q
            rings.append([(X_STERN + 0.12 - ch + a, yc + b, z) for a, b in foil_section(ch, 0.34, 18)])
        rv, rf, ruv, _ = loft(rings, cap_start="sym", cap_end="sym")
        parts_c.append((rv, rf, ruv))

    tz = deck_z(TIEBAR_X) + 0.30
    parts_h.append(beam_along((TIEBAR_X, -(HULL_Y - TILLER_DY), tz), (TIEBAR_X, HULL_Y - TILLER_DY, tz),
                              aero_section(0.11, 0.05, 12), 8))
    for s in (1, -1):
        for y in (1.4, 2.8):
            parts_h.append(beam_along((TIEBAR_X, s * y, deck_z(REAR_BEAM_X) + 0.05), (TIEBAR_X, s * y, tz),
                                      rounded_rect(0.06, 0.03, 8), 2))

    v, f, uv = merge(parts_c)
    mi = [0] * len(f)
    for grp, idx in ((parts_h, 1), (parts_s, 2), (parts_g, 3)):
        v2, f2, uv2 = merge(grp)
        off = len(v)
        v += v2
        uv += uv2
        f += [tuple(i + off for i in fc) for fc in f2]
        mi += [idx] * len(f2)
    return new_obj("Deck_Fittings", v, f, uv, [mats["cockpit"], mats["hardware"], mats["screen"], mats["gloss"]], mi,
                   parent=parent)


# ---------------------------------------------------------------- wing

MAIN_T, FLAP_T = 0.24, 0.13
D_CUT = 0.86


def wing_geom(h):
    t = h / WING_SPAN
    c = C_ROOT + (C_TIP - C_ROOT) * t ** 1.15
    cm = 0.54 * c
    x_le = 0.20 * cm
    x_te = x_le - cm
    cf = 0.43 * c
    xf_le = x_te - SLOT * c
    return c, cm, x_le, x_te, cf, xf_le


def naca_y(xc, thick):
    return 5 * thick * (0.2969 * math.sqrt(max(xc, 0)) - 0.126 * xc - 0.3516 * xc ** 2 + 0.2843 * xc ** 3 - 0.1015 * xc ** 4)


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


def rib_band(x0, chord, thick, z, n=28, section=None):
    base = section(chord, thick, n) if section else foil_section(chord, thick, n)
    xm = chord * 0.5
    raised = [((a - xm) * (1 + 0.016 / chord) + xm, b + math.copysign(0.006, b)) for a, b in base]
    rings = []
    for dz, sec in ((-0.025, base), (-0.02, raised), (0.02, raised), (0.025, base)):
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
    v, f, uv, _ = loft(rings, cap_start="sym", cap_end="sym")
    add_part(acc, (v, f, uv), 0)
    for h in np.arange(RIB_PITCH, WING_SPAN - 0.3, RIB_PITCH):
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        add_part(acc, rib_band(x_te, cm, MAIN_T, WING_FOOT + h, 28, d_section), 2)
    seam_ts = [0.004] + [0.5 * (a[1] + b[0]) for a, b in zip(FLAP_SPLITS[:-1], FLAP_SPLITS[1:])] + [0.98]
    for t in seam_ts:
        h = t * WING_SPAN
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        hx = flap_hinge_x(h)
        add_part(acc, beam_along((x_te + 0.22, 0, WING_FOOT + h), (hx - 0.04, 0, WING_FOOT + h),
                                 rounded_rect(0.07, 0.05, 10, e=0.6), 2), 1)
    for t0, t1 in FLAP_SPLITS:
        h = 0.5 * (t0 + t1) * WING_SPAN
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        hx = flap_hinge_x(h)
        yt = d_half(1.0) * cm * 0.85
        apex = (hx + 0.015, 0, WING_FOOT + h)
        for s in (1, -1):
            add_part(acc, beam_along((x_te + 0.18, s * yt, WING_FOOT + h), (hx + 0.025, s * 0.008, WING_FOOT + h), oval(0.045, 0.04, 8), 2), 1)
        add_part(acc, beam_along((x_te + 0.05, yt, WING_FOOT + h), (x_te + 0.05, -yt, WING_FOOT + h),
                                 oval(0.04, 0.04, 8), 2), 1)
        add_part(acc, beam_along(apex, (hx - 0.04, 0, WING_FOOT + h), oval(0.07, 0.07, 10), 2), 1)

    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    xa, xb = x_le + 0.08, xf_le - cf + 0.20
    brings = []
    for x in np.linspace(xb, xa, 18):
        q = (x - xb) / (xa - xb)
        wdt = max(2 * wing_root_envelope(min(x, x_le)) * 1.15 + 0.05, 0.12)
        e = min(q, 1 - q) / 0.06
        k = 1.0 if e >= 1 else math.sqrt(max(0.05, 1 - (1 - e) ** 2))
        brings.append([(x, a * k, BOOM_Z0 + (b + 0.5) * (BOOM_Z1 - BOOM_Z0) * (0.6 + 0.4 * k))
                       for a, b in rounded_rect(wdt, 1.0, 16, e=0.5)])
    bv, bf, buv, _ = loft(brings, cap_start="sym", cap_end="sym")
    add_part(acc, (bv, bf, buv), 1)
    mx = boom_block_x()
    add_part(acc, beam_along((mx, 0, BOOM_Z0 + 0.02), (mx, 0, BOOM_Z0 - 0.13), oval(0.09, 0.06, 10), 2), 1)
    wmats = [mats["wing"], mats["hardware"], mats["wing_rib"]]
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
        for h in np.linspace(h0, h1, 16):
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            rings.append([loc((xf_le - cf + a, b, WING_FOOT + h)) for a, b in foil_section(cf, FLAP_T, 20)])
        fv_, ff_, fuv_, _ = loft(rings, cap_start="sym", cap_end="sym")
        add_part(acc, (fv_, ff_, fuv_), 0)
        for h in np.arange(math.ceil(h0 / RIB_PITCH) * RIB_PITCH, h1 - 0.12, RIB_PITCH):
            if h - h0 < 0.12:
                continue
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            rv, rf, ruv = rib_band(xf_le - cf, cf, FLAP_T, WING_FOOT + h, 20)
            add_part(acc, ([loc(p) for p in rv], rf, ruv), 2)
        hm = 0.5 * (h0 + h1) + 0.3
        c, cm, x_le, x_te, cf, xf_le = wing_geom(hm)
        xh = xf_le - 0.22 * cf
        yh = naca_y(0.22, FLAP_T) * cf
        add_part(acc, beam_along(loc((xh, yh - 0.015, WING_FOOT + hm)), loc((xh + 0.09, yh + 0.16, WING_FOOT + hm)),
                                 rounded_rect(0.10, 0.04, 10), 2, taper=lambda t: 1.0 - 0.5 * t), 1)
        add_part(acc, beam_along(loc((xh + 0.09, yh + 0.15, WING_FOOT + hm)),
                                 loc((x_te + 0.22, d_half(1.0) * cm + 0.04, WING_FOOT + hm)), oval(0.03, 0.03, 8), 2), 1)
        flap = new_obj(f"Mast_Flap_{n}", acc[0], acc[1], acc[2], [mats["flap"], mats["hardware"], mats["wing_rib"]],
                       acc[3], parent=me_obj)
        flap.matrix_parent_inverse = Matrix.Identity(4)
        flap.location = o
        flap.rotation_mode = "QUATERNION"
        flap.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d)
    return me_obj


def boom_block_x():
    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    return xf_le - cf + 0.20 + 0.40


def wing_point(h_local):
    return np.array([PIVOT_X - h_local * math.sin(WING_RAKE), 0.0, PIVOT_Z + h_local * math.cos(WING_RAKE)])


def sprit_z(x):
    x0 = POD_X1 - 0.35
    return nacelle_z(x0) + (SPRIT_Z1 - nacelle_z(x0)) * (x - x0) / (SPRIT_TIP_X - x0)


def build_rig_wires(mats, parent):
    parts = []
    hound = wing_point(17.0)
    for s in (1, -1):
        parts.append(wire(hound, (SHROUD_X, s * (HULL_Y + 0.35), deck_z(SHROUD_X, 0.35) + 0.12), 0.016))
    tip = np.array([SPRIT_TIP_X, 0, SPRIT_Z1])
    parts.append(wire(wing_point(18.6), tip + np.array([0, 0, 0.05]), 0.014))
    for s in (1, -1):
        parts.append(wire(tip, (X_STEM_TOP - 0.10, s * HULL_Y, interp(SHEER, X_STEM_TOP - 0.10) + 0.02), 0.011))
    mx = MARTINGALE_X
    mtop = np.array([mx, 0, sprit_z(mx) - 0.07])
    mbot = np.array([mx, 0, sprit_z(mx) - 0.78])
    parts.append(beam_along(mtop, mbot, [(b, a) for a, b in aero_section(0.12, 0.04, 12)], 2))
    parts.append(pipe([tip, mbot, (POD_X1 - 0.7, 0, nacelle_z(POD_X1 - 0.7) - 0.18)], 0.012, n=8))
    for s in (1, -1):
        parts.append(wire(mbot, (X_STEM_TOP - 1.4, s * (HULL_Y - interp(W, X_STEM_TOP - 1.4) * 0.8), 0.55), 0.009))
    bx = PIVOT_X + boom_block_x()
    car = np.array([REAR_BEAM_X, 0, traveler_z() + 0.09])
    for dy in (-0.036, -0.012, 0.012, 0.036):
        parts.append(wire((bx, dy, PIVOT_Z + BOOM_Z0 - 0.13), car + np.array([0, dy, 0]), 0.006))
    rz = deck_z(REAR_BEAM_X) - 0.28
    fz = deck_z(FRONT_BEAM_X) - 0.42
    for s in (1, -1):
        parts.append(wire((FRONT_BEAM_X - 0.45, s * (HULL_Y - 0.48), fz), (REAR_BEAM_X + 0.30, -s * (HULL_Y - 0.42), rz),
                          0.011))
    v, f, uv = merge(parts)
    return new_obj("Rig_Wires", v, f, uv, [mats["rigging"]], parent=parent)


def build_jib(mats, parent):
    """Closed 3mm-thick 3D curved self-tacking jib sail prism + continuous leech and foot bolt ropes."""
    tack = np.array([SPRIT_TIP_X - 0.05, 0, SPRIT_Z1 + 0.10])
    stay_top = wing_point(18.6)
    head = tack + (stay_top - tack) * 0.93
    clew = np.array(JIB_CLEW)
    ns, nt = 18, 8
    ni, nj = ns + 1, nt + 1
    stride = ni * nj

    center_pts = []
    center_uvs = []
    for i in range(ni):
        s = i / ns
        L = tack + (head - tack) * s
        R = clew + (head - clew) * s
        depth = 0.075 * np.linalg.norm(R - L)
        for j in range(nj):
            t = j / nt
            p = L + (R - L) * t
            p[1] += depth * math.sin(math.pi * t ** 0.85) * (1 - 0.5 * s)
            center_pts.append(p)
            center_uvs.append((t, s))

    v = [tuple(p + np.array([0.0, 0.0015, 0.0])) for p in center_pts] + [tuple(p - np.array([0.0, 0.0015, 0.0])) for p in center_pts]
    uv = center_uvs + center_uvs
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

    parts = [(v, f, uv)]
    leech = [center_pts[i * nj + nt] for i in range(ni)]
    foot = [center_pts[j] for j in range(nj)]
    parts.append(pipe(leech, 0.012, n=6))
    parts.append(pipe(foot, 0.012, n=6))
    vv, ff, uu = merge(parts)
    mi = [0] * len(f) + [1] * (len(ff) - len(f))
    return new_obj("Jib", vv, ff, uu, [mats["jib"], mats["rigging"]], mi, parent=parent)


# ---------------------------------------------------------------- appendages

def streamlined_body(x_nose, length, radius, y, z, n=14, ring=12):
    rings = []
    for k in range(n):
        s = k / (n - 1)
        r = radius * (teardrop(s) * 0.98 + 0.02)
        rings.append([(x_nose - length * s, y + a, z + b) for a, b in oval(2 * r, 2 * r, ring)])
    v, f, uv, _ = loft(rings, cap_start="sym", cap_end="sym")
    return v, f, uv


def t_wing(span, c_root, c_tip, thick, z, x_off, sweep, dihedral, n=25):
    rings = []
    for k in range(n):
        t = -1 + 2 * k / (n - 1)
        q = abs(t)
        c = (c_root + (c_tip - c_root) * q ** 1.2) * math.sqrt(max(1 - q ** 10, 0.05))
        xs = x_off - sweep * q ** 1.5
        rings.append([(xs + a - 0.40 * c, 0.5 * span * t, z + dihedral * q + b) for a, b in foil_section(c, thick, 20)])
    v, f, uv, _ = loft(rings, cap_start="sym", cap_end="sym")
    return v, f, uv


def build_tfoil(name, side, mats, parent):
    z_deck = deck_z(BOARD_X, -BOARD_DY)
    y_case = side * (HULL_Y - BOARD_DY)
    zw = BOARD_WING_Z - z_deck
    rings = []
    for z in np.linspace(0.30, zw, 20):
        q = (0.30 - z) / (0.30 - zw)
        c = 0.58 - 0.06 * q
        rings.append([(a - 0.45 * c, b, z) for a, b in foil_section(c, 0.13, 22)])
    sv, sf, suv, _ = loft(rings, cap_start="sym", cap_end="sym")
    pv, pf, puv = streamlined_body(0.72, 1.24, 0.085, 0.0, zw, n=14, ring=12)
    wv, wf, wuv = t_wing(2.36, 0.64, 0.30, 0.12, zw - 0.01, 0.06, 0.16, 0.05, n=25)
    fv, ff, fuv, _ = beam_along((-0.02, 0, zw + 0.26), (-0.02, 0, zw + 0.02), oval(0.46, 0.09, 14), 3,
                                taper=lambda t: 0.55 + 0.45 * t)
    hv, hf, huv, _ = beam_along((0, 0, 0.12), (0, 0, 0.21), rounded_rect(0.56, 0.09, 14), 2)
    v, f, uv = merge([(sv, sf, suv), (pv, pf, puv), (wv, wf, wuv), (fv, ff, fuv), (hv, hf, huv)])
    mi = [0] * (len(sf) + len(pf) + len(wf) + len(ff)) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (BOARD_X, y_case, z_deck)
    ob["appendage"] = True
    return ob


def build_rudder(name, side, mats, parent):
    span = 2.05
    rings = []
    zc_top = deck_z(X_STERN) + 0.10
    for k in range(18):
        t = k / 17
        c = 0.42 - 0.10 * t ** 1.2
        z = 0.25 - (span + 0.25) * t
        rings.append([(0.25 * c - c + a, b, z) for a, b in foil_section(c, 0.12, 20)])
    bv, bf, buv, _ = loft(rings, cap_start="sym", cap_end="sym")
    ez = -span + 0.02
    ev, ef, euv = t_wing(1.50, 0.34, 0.20, 0.12, ez, 0.02, 0.06, 0.0, n=21)
    pv, pf, puv = streamlined_body(0.24, 0.72, 0.055, 0.0, ez, n=12, ring=12)
    zh = zc_top + 0.02
    sv, sf, suv, _ = beam_along((0, 0, 0.20), (0, 0, zh + 0.08), oval(0.08, 0.08, 12), 2)
    cv, cf_, cuv, _ = beam_along((0, 0, zh), (0, 0, zh + 0.10), oval(0.20, 0.17, 14), 2)
    tend = (TIEBAR_X - RUDDER_X, -side * TILLER_DY, deck_z(TIEBAR_X) + 0.30)
    tv_, tf_, tuv, _ = beam_along((0.04, 0, zh + 0.06), tend, rounded_rect(0.07, 0.05, 10), 2,
                                  taper=lambda t: 1.0 - 0.25 * t)
    # Transom pintle gudgeon sleeves seating directly into stern transom cassette
    g1v, g1f, g1uv, _ = beam_along((0.0, 0, 0.08), (0.22, 0, 0.08), oval(0.06, 0.05, 10), 2)
    g2v, g2f, g2uv, _ = beam_along((0.0, 0, zc_top - 0.06), (0.22, 0, zc_top - 0.06), oval(0.06, 0.05, 10), 2)
    v, f, uv = merge([(bv, bf, buv), (ev, ef, euv), (pv, pf, puv), (sv, sf, suv), (cv, cf_, cuv), (tv_, tf_, tuv),
                      (g1v, g1f, g1uv), (g2v, g2f, g2uv)])
    mi = [0] * (len(bf) + len(ef) + len(pf)) + [1] * (len(sf) + len(cf_) + len(tf_) + len(g1f) + len(g2f))
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (RUDDER_X, side * HULL_Y, 0.0)
    ob["appendage"] = True
    return ob


def translucent(name, rgb, alpha, rough):
    m = material(name, rgb, rough, 0.0, alpha=alpha)
    bsdf = m.node_tree.nodes["Principled BSDF"]
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.2
    if hasattr(m, "use_backface_culling"):
        m.use_backface_culling = False
    return m


# ---------------------------------------------------------------- build & CLI

def build_f50(out_blend):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    tex_dir = os.path.join(os.path.dirname(os.path.abspath(out_blend)), "textures")
    livery_png, net_png, carbon_png = make_textures(tex_dir)

    mats = {
        "livery": image_material("Hull_Livery", livery_png, 0.12, coat=0.9, clip=False),
        "deck": material("Deck_NonSkid", (0.045, 0.047, 0.052), 0.85),
        "cockpit": material("Cockpit_Carbon", (0.035, 0.035, 0.04), 0.45, 0.3),
        "gloss": material("Gloss_Black", (0.008, 0.009, 0.011), 0.12, coat=0.9),
        "hardware": carbon_material("Satin_Carbon", (0.02, 0.02, 0.024), (40.0, 8.0), carbon_png, rough=0.42, coat=0.15),
        "foil": carbon_material("Foil_Carbon", (0.02, 0.02, 0.024), (30.0, 6.0), carbon_png, rough=0.38, coat=0.25),
        "net": image_material("Trampoline_Net", net_png, 0.9),
        "wing": image_material("Wing_Livery", livery_png, 0.30, coat=0.5, clip=False),
        "flap": translucent("Flap_Panel", (0.022, 0.024, 0.03), 0.86, 0.35),
        "jib": translucent("Jib_Panel", (0.020, 0.022, 0.027), 0.90, 0.45),
        "wing_rib": material("Wing_Rib", (0.06, 0.062, 0.07), 0.30, 0.4),
        "rigging": material("Rigging_PBO", (0.10, 0.10, 0.11), 0.5),
        "screen": translucent("Screen_Smoked", (0.05, 0.075, 0.09), 0.55, 0.04),
    }

    root = bpy.data.objects.new("F50", None)
    scn.collection.objects.link(root)
    root["boatSpec"] = ('{"name": "F50", "slug": "f50", "type": "foiling_catamaran", "loa": 15.0, '
                        '"beam": 8.8, "waterlineOffsetY": 0.0}')

    hull = build_hull(mats, root)
    build_nacelle(mats, root)
    build_frame(mats, root)
    build_trampoline(mats, root)
    build_deck_fittings(mats, root)
    mast = build_wing(mats, root)
    build_jib(mats, root)
    build_rig_wires(mats, root)
    build_tfoil("Pivot_Foil_Port", 1, mats, root)
    build_tfoil("Pivot_Foil_Stbd", -1, mats, root)
    build_rudder("Pivot_Rudder_Port", 1, mats, root)
    build_rudder("Pivot_Rudder_Stbd", -1, mats, root)

    set_livery_uvs(hull, hull_uv)
    set_livery_uvs(mast, wing_uv)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(os.path.abspath(out_blend)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend, compress=True)
    print(f"@@BUILT {SLUG} -> {out_blend}", flush=True)


def main():
    argv = sys.argv
    if "--" in argv:
        rest = argv[argv.index("--") + 1:]
        if rest:
            build_f50(os.path.abspath(rest[0]))
            return
    root = os.path.abspath(os.path.join(_HERE, "..", "workspace", SLUG))
    build_f50(os.path.join(root, "master.blend"))


if __name__ == "__main__":
    main()
