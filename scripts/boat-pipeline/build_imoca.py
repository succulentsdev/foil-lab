"""Procedural foiling IMOCA 60 (bpy), upgraded for FoilLabUnity BoatPipeline.

Supports CLI: blender --background --python build_imoca.py -- <out_blend>

Fixes vs baseline foil-lab builder:
- Blender 4.0+ compatibility via boat_cad.set_auto_smooth fallback (replaces removed set_sharp_from_angle).
- Watertight closed meshes with 0 non-manifold edges & outward per-island normals:
  * Hull: symmetric bow cap + tessellated concave transom (no open fan/ngon splits), crisp chine/sheer sharp edges.
  * Coachroof: two closed watertight manifold solid islands (forward enclosed cabin + aft C-section shelter overhang).
  * FoilSlots: closed 12mm-thick extruded curved prisms (no open single-sided surfaces).
  * finalize_mesh() welding close duplicate vertices & validating outward volume per island.
- Zero detached parts (0 detached_warning <= 0.08m):
  * Pivot_Keel: trunk mounting collar + station directly on hull bottom zk.
  * Pivot_Rudder_Port / Pivot_Rudder_Stbd: transom pintle gudgeon lugs reaching X_STERN.
- appendage=True custom property on Pivot_Keel, Pivot_Foil_Port/Stbd, and Pivot_Rudder_Port/Stbd for GLTF extras.

1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.
"""
from __future__ import annotations

import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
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

SLUG = "imoca"

# ---------------------------------------------------------------- principal dimensions
LOA = 18.28
X_STERN, X_BOW = -LOA / 2, LOA / 2
N_STATIONS = 120
BOW_ROUND = 0.55
BOW_SQ = 2.6
CROWN = 0.28

KEEL = [(-9.14, -0.12), (-6.0, -0.30), (-2.5, -0.40), (0.5, -0.38), (3.0, -0.26), (5.0, -0.05),
        (6.5, 0.12), (7.7, 0.36), (8.5, 0.60), (8.8, 0.78), (9.0, 1.00), (9.14, 1.32)]
SHEER = [(-9.14, 1.43), (-6.0, 1.55), (-2.0, 1.68), (2.0, 1.78), (5.0, 1.87), (7.5, 1.97), (9.14, 2.05)]
HB = [(-9.14, 2.45), (-6.5, 2.78), (-3.0, 2.85), (0.0, 2.80), (2.5, 2.58), (4.5, 2.20), (6.5, 1.72),
      (7.8, 1.30), (8.6, 0.98), (9.14, 0.80)]
TUMBLE = [(-9.14, 0.18), (-3.0, 0.30), (4.0, 0.30), (9.14, 0.15)]
Z_CHINE = [(-9.14, 0.20), (-5.0, 0.24), (0.0, 0.32), (4.0, 0.48), (6.5, 0.70), (8.0, 0.98), (8.8, 1.24), (9.14, 1.52)]
P_BOTTOM = [(-9.14, 3.2), (-3.0, 3.0), (2.0, 2.5), (5.5, 1.8), (8.0, 1.4), (9.14, 1.3)]

X_ROOF_AFT = -6.9
X_COCKPIT = -5.1
Z_BOOT = 0.08
COCKPIT_DEPTH = 0.45
COCKPIT_HALF = 1.58
X_ROOF_TOE = -1.25

X_FOIL = -0.10
X_MAST = -0.75
X_KEEL = -1.60
X_PINTLE = -9.30
Y_RUDDER = 1.55
Z_PINTLE = 0.55
RUDDER_SPLAY = math.radians(12)
MAST_LEN = 27.3
MAST_RAKE = math.radians(4.0)
DRAFT = 4.50
BOWSPRIT = 2.00
GOOSENECK = 0.80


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
    """Weld close seam duplicates, remove degenerate faces, orient outward per island, and smooth."""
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


def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, parent=None, sharp_deg=38, weld_dist=2e-5, finalize=True):
    me = bpy.data.meshes.new(name + "_Mesh")
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    me.validate()
    if uvs is not None:
        uvl = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    for m in (mats or []):
        me.materials.append(m)
    if mat_idx is not None:
        for p, mi in zip(me.polygons, mat_idx):
            p.material_index = mi
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
    if finalize:
        finalize_mesh(ob, sharp_deg=sharp_deg, weld_dist=weld_dist, smooth=True)
    else:
        _set_auto_smooth(me, sharp_deg)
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
        elif cap == "ngon":
            ring = [i * n + j for j in range(n)]
            faces.append(tuple(ring[::-1]) if flip else tuple(ring))
            fv.append(-1)
        else:
            c = len(verts)
            verts.append(tuple(np.array(rings[i]).mean(axis=0)))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b))
                fv.append(-1)
    return verts, faces, uvs, fv


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    if rough < 0.15 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.6
    return m


def naca(n=14, t=0.12):
    xs = [(1 - math.cos(math.pi * k / n)) / 2 for k in range(n + 1)]
    yt = [5 * t * (0.2969 * math.sqrt(x) - 0.1260 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4) for x in xs]
    upper = [(x, y) for x, y in zip(xs, yt)][::-1]
    lower = [(x, -y) for x, y in zip(xs, yt)][1:-1]
    return upper + lower


def smooth_path(ctrl, per_seg=8):
    P = [np.array(p, float) for p in ctrl]
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per_seg):
            t = k / per_seg
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t ** 2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(P[-2])
    return out


def sweep(path, chords, thick, chord_dir=(1, 0, 0), le_frac=0.3, n=14, cap=True):
    secs = [naca(n, t) for t in thick] if hasattr(thick, "__len__") else [naca(n, thick)] * len(path)
    D = np.array(chord_dir, float)
    rings = []
    for i, p in enumerate(path):
        sec = secs[i]
        a = path[max(i - 1, 0)]
        b = path[min(i + 1, len(path) - 1)]
        T = np.array(b) - np.array(a)
        T /= np.linalg.norm(T)
        Dp = D - D.dot(T) * T
        Dp /= np.linalg.norm(Dp)
        N = np.cross(T, Dp)
        c = chords[i]
        rings.append([np.array(p) + Dp * (le_frac - x) * c + N * y * c for x, y in sec])
    return loft(rings, cap_start=cap, cap_end=cap)


def tube(p0, p1, r0, r1=None, n=12):
    r1 = r0 if r1 is None else r1
    p0, p1 = np.array(p0, float), np.array(p1, float)
    T = p1 - p0
    T /= np.linalg.norm(T)
    U = np.cross(T, [0, 0, 1]) if abs(T[2]) < 0.9 else np.cross(T, [1, 0, 0])
    U /= np.linalg.norm(U)
    V = np.cross(T, U)
    rings = []
    for p, r in ((p0, r0), (p1, r1)):
        rings.append([p + r * (math.cos(2 * math.pi * k / n) * U + math.sin(2 * math.pi * k / n) * V) for k in range(n)])
    return loft(rings)


def pipe(pts, r, n=12):
    """Continuous swept circular tube along polyline pts (avoids overlapping internal endcaps)."""
    P = [np.array(p, float) for p in pts]
    rings = []
    for i, p in enumerate(P):
        T = P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]
        L = np.linalg.norm(T)
        T = T / max(L, 1e-9)
        U = np.cross(T, [0, 0, 1]) if abs(T[2]) < 0.9 else np.cross(T, [1, 0, 0])
        U /= max(np.linalg.norm(U), 1e-9)
        V = np.cross(T, U)
        rings.append([p + r * (math.cos(2 * math.pi * k / n) * U + math.sin(2 * math.pi * k / n) * V) for k in range(n)])
    return loft(rings)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v)
        v += pv
        uv += puv
        f += [tuple(i + off for i in face) for face in pf]
        mi += [m] * len(pf)
    return v, f, uv, mi


# ---------------------------------------------------------------- livery

NAVY, CYAN, YELLOW, WHITE, ORANGE = (17, 28, 45), (0, 180, 229), (245, 183, 0), (246, 247, 248), (255, 69, 0)
NT, NB, K1 = 7, 18, 8


def livery_v(n):
    w = []
    for j in range(n - 1):
        if 9 <= j < 9 + NT or n - 9 - NT <= j < n - 9:
            w.append(1.0)
        elif 9 + NT <= j < 9 + NT + K1 or n - 9 - NT - K1 <= j < n - 9 - NT:
            w.append(0.12)
        else:
            w.append(0.008)
    V = np.concatenate([[0.0], np.cumsum(w)])
    V /= V[-1]
    return V


def livery_rgb(X, Z, H):
    d = X + 1.3 * Z
    img = np.empty(X.shape + (3,), np.uint8)
    img[:] = WHITE

    def paint(mask, c):
        img[mask] = c

    paint(d < 4.2, NAVY)
    paint((d >= 4.2) & (d < 6.45), CYAN)
    paint((d >= 6.70) & (d < 7.60), YELLOW)
    e = X - 2.2 * Z
    paint((d < 4.2) & (e > -3.6) & (H > 0.55) & (d > 1.4), WHITE)
    paint((d < 1.4) & (d >= 0.95) & (H > 0.30), CYAN)
    paint((d < 0.75) & (d >= 0.55) & (H > 0.30), YELLOW)
    paint((d < -4.6) & (d >= -5.3) & (H > 0.20), CYAN)
    paint((H < 0.13) & (d < 9.6), NAVY)
    paint(d > 10.25, ORANGE)
    return img


def _hull_text(text, h_m, px_per_m=220):
    """White sponsor lettering as a coverage mask in metres: (mask, width_m, height_m)."""
    from PIL import Image, ImageDraw, ImageFont
    f = None
    for fp in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
        if os.path.exists(fp):
            f = ImageFont.truetype(fp, 400)
            break
    f = f or ImageFont.load_default()
    im = Image.new("L", (400 * (len(text) + 1), 560), 0)
    ImageDraw.Draw(im).text((20, 20), text, font=f, fill=255)
    im = im.crop(im.getbbox())
    hp = int(h_m * px_per_m)
    im = im.resize((max(1, int(im.width * hp / im.height)), hp), Image.LANCZOS)
    return np.asarray(im, np.float32) / 255.0, im.width / px_per_m, h_m


def make_livery(path, n, W=4096, H=2048, ss=2):
    """Hull livery, W along the hull x H round the sections (v), supersampled ss x and LANCZOS-reduced. 4096 x 2048
    (was 2048 square): ~4.5 mm per pixel along the 18.3 m hull. Built in row blocks to keep memory down."""
    from PIL import Image
    V = livery_v(n)
    NC, NR = W * ss, H * ss
    xs = X_STERN + (np.arange(NC) + 0.5) / NC * LOA
    zs = np.array([interp(SHEER, x) for x in xs])
    zc = np.array([interp(Z_CHINE, x) for x in xs])
    name, nw, nh = _hull_text("FOIL LAB", 0.62)        # sponsor name on the navy topsides, aft of the cockpit
    num, uw, uh = _hull_text("FRA 60", 0.42)            # sail number forward, on the white
    out = np.empty((NR, NC, 3), np.uint8)
    for r0 in range(0, NR, 1024):
        rr = np.arange(r0, min(NR, r0 + 1024))
        v = 1 - (rr + 0.5) / NR
        j = np.clip(np.searchsorted(V, v, side="right") - 1, 0, n - 2)
        jf = j + (v - V[j]) / np.maximum(V[j + 1] - V[j], 1e-9)
        t = np.full(len(rr), -1.0)
        port = (jf >= 9) & (jf <= 9 + NT)
        stbd = (jf >= n - 9 - NT) & (jf <= n - 9)
        t[port] = (jf[port] - 9) / NT
        t[stbd] = (n - 9 - jf[stbd]) / NT
        T = np.clip(t, 0, 1)[:, None]
        Z = zs[None, :] + (zc - zs)[None, :] * T
        X = np.broadcast_to(xs[None, :], Z.shape)
        img = livery_rgb(X, Z, 1 - T)
        # lettering: reads bow-right on starboard, bow-left on port; tops 0.25 m / 0.3 m under the sheer
        side = (t >= 0)[:, None]
        pt = port[:, None]
        for mask, mw, mh, x0, drop, col in ((name, nw, nh, -7.6, 0.25, WHITE), (num, uw, uh, 4.6, 0.30, NAVY)):
            lx = np.where(pt, (x0 + mw) - X, X - x0)
            ly = (zs[None, :] - drop) - Z
            inside = side & (lx >= 0) & (lx < mw) & (ly >= 0) & (ly < mh)
            ci = np.clip((lx / mw * mask.shape[1]).astype(int), 0, mask.shape[1] - 1)
            ri = np.clip((ly / mh * mask.shape[0]).astype(int), 0, mask.shape[0] - 1)
            a = np.where(inside, mask[ri, ci], 0.0)[..., None]
            img = (img * (1 - a) + np.array(col, np.float32) * a).astype(np.uint8)
        boot = (jf > 9 + NT) & (jf < n - 9 - NT)
        img[boot] = NAVY
        other = (t < 0) & ~boot
        img[other] = WHITE
        out[r0:r0 + len(rr)] = img
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    Image.fromarray(out, "RGB").resize((W, H), Image.LANCZOS).save(path, optimize=True)
    return path


def livery_material(m, png):
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    img = bpy.data.images.load(png)
    img.pack()
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.15
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.8
        bsdf.inputs["Coat Roughness"].default_value = 0.05


# ---------------------------------------------------------------- hull

def bow_factor(x):
    x0 = X_BOW - BOW_ROUND
    if x <= x0:
        return 1.0
    return max(max(1 - ((x - x0) / BOW_ROUND) ** BOW_SQ, 0.0) ** (1 / BOW_SQ), 0.025)


def chine_hb(x):
    return interp(HB, x) * bow_factor(x)


def sheer_hb(x):
    return chine_hb(x) - interp(TUMBLE, x) * min(1.0, chine_hb(x) / 1.2)


def cockpit_depth(x):
    t = (x - (X_COCKPIT - 0.05)) / 0.10
    return COCKPIT_DEPTH * (1 - min(max(t, 0.0), 1.0))


def crown(x, y):
    ys = sheer_hb(x)
    return CROWN * min(1.0, ys / 1.4) * (1 - min(abs(y) / ys, 1.0) ** 2)


def deck_z(x, y=0.0):
    return interp(SHEER, x) + crown(x, y)


def half_section(x):
    zk, zs, zc = interp(KEEL, x), interp(SHEER, x), interp(Z_CHINE, x)
    yc, ys = chine_hb(x), sheer_hb(x)
    tumble = yc - ys
    p = interp(P_BOTTOM, x)
    dep = cockpit_depth(x)
    sc = min(1.0, ys / 2.55)
    y_in, y_out = (COCKPIT_HALF - 0.14) * sc, COCKPIT_HALF * sc
    pts, deck = [], []
    k = dep / COCKPIT_DEPTH
    z_floor = deck_z(x, y_out) - COCKPIT_DEPTH + 0.05
    for y in np.linspace(0, y_in, 5):
        pts.append((x, y, (1 - k) * deck_z(x, y) + k * z_floor))
        deck.append(True)
    co = 0.14 * min(max((X_ROOF_TOE - 0.4 - x) / 1.0, 0.0), 1.0)
    q = min(max((x - X_STERN) / 1.6, 0.0), 1.0)
    co *= q * q * (3 - 2 * q)
    pts.append((x, y_out, deck_z(x, y_out) + co))
    deck.append(True)
    for y in np.linspace(y_out, ys, 5)[1:-1]:
        pts.append((x, y, deck_z(x, y)))
        deck.append(True)
    for i in range(NT):
        t = i / NT
        pts.append((x, yc - tumble * (1 - t) ** 1.6, zs + (zc - zs) * t))
        deck.append(False)
    s_wl = ((Z_BOOT - zk) / (zc - zk)) ** (1 / p) if zk < Z_BOOT < zc else 0.55
    for i in range(K1):
        u = (1 - math.cos(math.pi * i / K1)) / 2
        s_ = 1 - (1 - s_wl) * u
        pts.append((x, yc * s_, zk + (zc - zk) * s_ ** p))
        deck.append(False)
    for i in range(NB + 1 - K1):
        u = (1 - math.cos(math.pi * i / (NB - K1))) / 2
        s_ = s_wl * (1 - u)
        pts.append((x, yc * s_, zk + (zc - zk) * s_ ** p))
        deck.append(False)
    return pts, deck


def full_section(x):
    half, deck = half_section(x)
    mirror = [(px, -py, pz) for px, py, pz in half[1:-1]][::-1]
    return half + mirror, deck + deck[1:-1][::-1]


def build_hull(mats, parent):
    xb = X_BOW - 1.6
    xs = [X_STERN + (xb - X_STERN) * (0.6 * t + 0.4 * (1 - (1 - t) ** 1.8)) for t in np.linspace(0, 1, N_STATIONS)]
    xs += [xb + 1.6 * math.sin(0.5 * math.pi * t) ** 0.7 for t in np.linspace(0, 1, 34)[1:]]
    rings, flags = [], None
    for x in xs:
        r, flags = full_section(x)
        rings.append(r)
    u = [(xx - X_STERN) / LOA for xx in xs]
    v, f, uv, fv = loft(rings, cap_start=False, cap_end="sym", u_vals=u)
    n = len(rings[0])
    j_boot = 9 + NT + K1
    V = livery_v(n)
    uv = [(uu, V[k % n]) for k, (uu, _) in enumerate(uv)]
    mi = []
    for face, j in zip(f, fv):
        if j < 0:
            mi.append(5 if sum(v[k][0] for k in face) / len(face) > 0 else 4)
            continue
        jj = min(j, n - 1 - j)
        cx = sum(v[k][0] for k in face) / len(face)
        cz = sum(v[k][2] for k in face) / len(face)
        if flags[j] or flags[(j + 1) % n]:
            grip = (jj <= 3 and cx < X_COCKPIT - 0.1) \
                or (jj in (6, 7) and -8.7 < cx < X_BOW - 2.0) \
                or (jj <= 7 and X_MAST + 0.9 < cx < X_BOW - 1.6)
            mi.append(2 if grip else 1)
        else:
            mi.append(3 if (jj >= j_boot and cz < Z_BOOT + 0.02) else 0)
    # Close concave transom with tessellate_polygon -> 0 boundary edges
    for tri in tessellate_polygon([[Vector(p) for p in rings[0]]]):
        f.append(tuple(tri))
        mi.append(4)

    ob = new_obj(
        "Hull", v, f, uv,
        [mats["livery"], mats["deck"], mats["grip"], mats["antifoul"], mats["navy"], mats["hivis"]],
        mi, parent=parent, sharp_deg=62, finalize=False,
    )
    me = ob.data
    crisp = {9, 16, n - 9, n - 16, 5, n - 5}
    for e in me.edges:
        a, b = e.vertices
        if a // n != b // n and a % n == b % n and a % n in crisp:
            e.use_edge_sharp = True
    finalize_mesh(ob, sharp_deg=62, weld_dist=1e-5, smooth=True)
    wn = ob.modifiers.new("WeightedNormals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    return ob


def build_coachroof(mats, parent):
    """Coachroof built as two closed watertight manifold solid islands (forward cabin + aft shelter)."""
    x0, x1 = X_ROOF_AFT, X_ROOF_TOE
    n_up, e_side, e_top = 25, 0.30, 0.22
    xs_all = np.linspace(x0, x1, 48)
    angs = np.linspace(0, math.pi, n_up)

    def prof(x):
        s_ = (x - x0) / (x1 - x0)
        if s_ < 0.50:
            q = min(s_ / 0.38, 1.0)
            h = 0.65 + 0.12 * q * q * (3 - 2 * q)
            wb = 1.88 - 0.22 * (s_ / 0.50)
        else:
            k = (s_ - 0.50) / 0.50
            h = 0.77 * 0.5 * (1 + math.cos(math.pi * k))
            wb = 0.60 + 1.06 * 0.5 * (1 + math.cos(math.pi * k))
        return s_, h, min(wb, sheer_hb(x) - 0.45)

    def pt(x, a, h, wb, inner):
        ca, sa = math.cos(a), max(math.sin(a), 0.0)
        frac = sa ** e_top
        w = wb - 0.40 * h * frac - (0.12 if inner else 0.0)
        hh = max(h - 0.10, 0.0) if inner else h
        y = w * math.copysign(abs(ca) ** e_side, ca)
        return (x, y, deck_z(x, y) + hh * frac)

    def outer_mat(s_, h, j, n_arch):
        if j <= 0 or j >= n_arch - 2:
            return 0
        a = math.pi * (j - 0.5) / (n_up - 1)
        frac = math.sin(a) ** e_top
        win = False
        if 0.42 < frac < 0.88 and 0.10 < s_ < 0.84 and h > 0.18:
            win = abs(math.cos(a)) > 0.45 or s_ > 0.60
        if win and (abs(s_ - 0.35) < 0.025 or abs(s_ - 0.52) < 0.025 or abs(s_ - 0.69) < 0.025 or 0.40 < abs(math.cos(a)) < 0.50):
            return 2
        return 1 if win else 0

    M = n_up + 2

    # Island A: enclosed forward coachroof (X_COCKPIT + 0.01 .. X_ROOF_TOE)
    xs_a = [X_COCKPIT + 0.01] + [float(x) for x in xs_all if x > X_COCKPIT + 0.01]
    rings_a, meta_a = [], []
    for x in xs_a:
        s_, h, wb = prof(x)
        ring = [(x, wb, deck_z(x, wb) - 0.09)] + [pt(x, a, h, wb, False) for a in angs] + [(x, -wb, deck_z(x, -wb) - 0.09)]
        rings_a.append(ring)
        meta_a.append((s_, h))
    va, fa, uva, fva = loft(rings_a, close_ring=True, cap_start="sym", cap_end="sym")
    mia = []
    for fi, j in enumerate(fva):
        if j < 0:
            mia.append(0)
            continue
        i = fi // M
        s_, h = meta_a[i]
        mia.append(outer_mat(s_, h, j, M) if j < M - 1 else 0)

    # Island B: open aft cockpit shelter arch (X_ROOF_AFT .. X_COCKPIT + 0.05)
    xs_b = [float(x) for x in xs_all if x < X_COCKPIT] + [X_COCKPIT, X_COCKPIT + 0.05]
    rings_b, meta_b = [], []
    for x in xs_b:
        s_, h, wb = prof(x)
        wb_in = wb - 0.12
        outer_arch = [(x, wb, deck_z(x, wb) - 0.09)] + [pt(x, a, h, wb, False) for a in angs] + [(x, -wb, deck_z(x, -wb) - 0.09)]
        inner_arch = [(x, wb_in, deck_z(x, wb_in) - 0.09)] + [pt(x, a, h, wb, True) for a in angs] + [(x, -wb_in, deck_z(x, -wb_in) - 0.09)]
        rings_b.append(outer_arch + list(reversed(inner_arch)))
        meta_b.append((s_, h))
    N_B = 2 * M
    vb, fb, uvb, fvb = loft(rings_b, close_ring=True, cap_start=False, cap_end=False)
    mib = []
    for fi, j in enumerate(fvb):
        i = fi // N_B
        s_, h = meta_b[i]
        if j < M - 1:
            mib.append(outer_mat(s_, h, j, M))
        else:
            mib.append(3)

    # Watertight C-arch end caps on Island B (aft opening lip = mat 0, forward cabin bulkhead = mat 3)
    for idx_s, flip, mat_c in ((0, True, 0), (len(xs_b) - 1, False, 3)):
        base = idx_s * N_B
        for j in range(M - 1):
            o0, o1 = base + j, base + j + 1
            in0, in1 = base + (N_B - 1 - j), base + (N_B - 1 - (j + 1))
            fb.append((o1, o0, in0, in1) if flip else (o0, o1, in1, in0))
            mib.append(mat_c)

    off = len(va)
    v = va + vb
    uv = uva + uvb
    f = fa + [tuple(idx + off for idx in fc) for fc in fb]
    mi = mia + mib
    return new_obj("Coachroof", v, f, uv, [mats["deck"], mats["window"], mats["hardware"], mats["shelter"]], mi, parent=parent)


def cockpit_floor_z(x):
    y_out = COCKPIT_HALF * min(1.0, sheer_hb(x) / 2.55)
    return deck_z(x, y_out) - COCKPIT_DEPTH + 0.05


def build_cockpit_gear(mats, parent):
    parts = []
    xp = X_ROOF_AFT - 0.55
    zf = cockpit_floor_z(xp)
    parts.append((tube((xp, 0, zf), (xp, 0, zf + 0.78), 0.10, 0.08), 0))
    parts.append((tube((xp, -0.16, zf + 0.84), (xp, 0.16, zf + 0.84), 0.07), 0))
    for sd in (1, -1):
        parts.append((tube((xp, sd * 0.16, zf + 0.84), (xp, sd * 0.30, zf + 0.84), 0.02), 0))
        parts.append((tube((xp, sd * 0.30, zf + 0.84), (xp - 0.18, sd * 0.30, zf + 0.98), 0.018), 0))
        parts.append((tube((xp - 0.18, sd * 0.30, zf + 0.98), (xp - 0.18, sd * 0.42, zf + 0.98), 0.02), 0))
    for xw in (X_ROOF_AFT - 0.20, X_ROOF_AFT - 1.45):
        y_in = (COCKPIT_HALF - 0.14) * min(1.0, sheer_hb(xw) / 2.55)
        zf = cockpit_floor_z(xw)
        for sd in (1, -1):
            c = (xw, sd * (y_in - 0.22), zf)
            parts.append((tube(c, (c[0], c[1], zf + 0.20), 0.15, 0.12, n=18), 1))
            parts.append((tube((c[0], c[1], zf + 0.20), (c[0], c[1], zf + 0.27), 0.09, 0.08, n=14), 1))
    v, f, uv, mi = merge(parts)
    return new_obj("CockpitGear", v, f, uv, [mats["hardware"], mats["winch"]], mi, parent=parent, sharp_deg=50)


# ---------------------------------------------------------------- appendages

def build_keel(mats, parent):
    zk = interp(KEEL, X_KEEL)
    pivot_z = zk + 0.35
    R = 0.25
    fin_len = DRAFT + pivot_z - R
    path = smooth_path([
        (0.0, 0, 0.30),
        (0.0, 0, -0.35),
        (-0.01, 0, -0.42),
        (-0.03, 0, -1.2),
        (-0.09, 0, -fin_len * 0.65),
        (-0.14, 0, -fin_len),
    ], 6)
    t = np.linspace(0, 1, len(path))
    fin = sweep(path, list(0.82 - 0.20 * t), 0.12, le_frac=0.38, n=18)
    collar = sweep([(0.0, 0, -0.38), (0.0, 0, -0.35), (0.0, 0, -0.30)], [0.86, 0.86, 0.86], 0.14, le_frac=0.38, n=20)
    L = 3.4
    nose_x = -0.14 + 0.35 * 0.65 + 1.05
    rings = []
    for k in range(1, 48):
        s_ = k / 48
        if s_ < 0.28:
            r = R * math.sqrt(1 - (1 - s_ / 0.28) ** 2)
        else:
            q = (s_ - 0.28) / 0.72
            r = R * (1 - q ** 2.2) ** 0.85
        r = max(r, 0.012)
        rings.append([(nose_x - L * s_, r * math.cos(2 * math.pi * j / 24), -fin_len + r * math.sin(2 * math.pi * j / 24))
                      for j in range(24)])
    bulb = loft(rings)
    v, f, uv, mi = merge([(fin, 0), (collar, 1), (bulb, 0)])
    ob = new_obj("Pivot_Keel", v, f, uv, [mats["hivis"], mats["hardware"]], mi, parent=parent, sharp_deg=60)
    ob.location = (X_KEEL, 0, pivot_z)
    ob["appendage"] = True
    return ob


def build_rudder(name, side, mats, parent):
    path = smooth_path([(0, 0, 0.42), (0, 0, -0.6), (0.02, 0, -1.8), (0.05, 0, -2.75)], 6)
    t = np.linspace(0, 1, len(path))
    ch = []
    for tt in t:
        c = 0.42 - 0.06 * tt
        if tt > 0.88:
            c *= math.sqrt(max(1 - ((tt - 0.88) / 0.12) ** 2, 0.08))
        ch.append(c)
    blade = sweep(path, ch, 0.18, le_frac=0.15, n=16)
    cpath = [(0, 0, z) for z in np.linspace(-0.56, 0.56, 8)]
    cas = sweep(cpath, [0.56] * 8, 0.22, le_frac=0.21, n=16)
    head = tube((0.03, 0, 0.56), (0.03, 0, 0.66), 0.07)
    lug_lo = tube((0.08, 0, -0.53), (0.16, 0, -0.56), 0.028)
    lug_hi = tube((0.08, 0, 0.40), (0.17, 0, 0.40), 0.028)
    v, f, uv, mi = merge([(blade, 0), (cas, 1), (head, 1), (lug_lo, 1), (lug_hi, 1)])
    ob = new_obj(name, v, f, uv, [mats["hivis"], mats["hardware"]], mi, parent=parent, sharp_deg=60)
    ob.location = (X_PINTLE, side * Y_RUDDER, Z_PINTLE)
    ob.rotation_euler = (side * RUDDER_SPLAY, 0, 0)
    ob["appendage"] = True
    return ob


def foil_exit(side):
    zs, zc = interp(SHEER, X_FOIL), interp(Z_CHINE, X_FOIL)
    yc, ys = chine_hb(X_FOIL), sheer_hb(X_FOIL)
    t = 0.72
    y = yc - (yc - ys) * (1 - t) ** 1.6
    return (X_FOIL, side * (y + 0.01), zs + (zc - zs) * t)


FOIL_A0 = math.radians(-68)
FOIL_A1 = math.radians(84)
FOIL_LEN = 6.20
FOIL_TC = 0.90
FOIL_SWEEP = 0.55


def foil_path(side):
    N = 64
    s_ = np.linspace(0, FOIL_LEN, N)
    t = s_ / FOIL_LEN
    w = np.where(t < FOIL_TC, np.sin(np.pi * np.clip(t / FOIL_TC, 0, 1)), 0.0)
    cw = np.concatenate([[0], np.cumsum((w[1:] + w[:-1]) / 2 * np.diff(s_))])
    cw /= cw[-1]
    th = FOIL_A0 + (FOIL_A1 - FOIL_A0) * cw
    mid = (th[1:] + th[:-1]) / 2
    oy = np.concatenate([[0], np.cumsum(np.cos(mid) * np.diff(s_))])
    oz = np.concatenate([[0], np.cumsum(np.sin(mid) * np.diff(s_))])
    c0, s0 = math.cos(FOIL_A0), math.sin(FOIL_A0)
    pts = [(o * c0, o * s0, 0.0) for o in np.linspace(-0.55, 0, 4)[:-1]]
    pts += [(y, z, tt) for y, z, tt in zip(oy, oz, t)]
    return [(-FOIL_SWEEP * tt ** 1.5, side * y, z) for y, z, tt in pts], [tt for _, _, tt in pts]


def build_foil(name, side, mats, parent):
    path, t = foil_path(side)
    ch, th = [], []
    for tt in t:
        if tt < 0.35:
            c = 0.62
        elif tt < 0.75:
            c = 0.62 - 0.14 * (tt - 0.35) / 0.40
        else:
            c = 0.48 - 0.20 * (tt - 0.75) / 0.25
        if tt > 0.96:
            c *= math.sqrt(max(1 - ((tt - 0.96) / 0.04) ** 2, 0.08))
        ch.append(c)
        th.append(0.24 - 0.08 * tt)
    v, f, uv, _ = sweep(path, ch, th, le_frac=0.35, n=18)
    ob = new_obj(name, v, f, uv, [mats["foil"]], parent=parent, sharp_deg=60)
    ob.location = foil_exit(side)
    ob["appendage"] = True
    return ob


def topside_pt(x, t, side, out=0.0):
    zs, zc = interp(SHEER, x), interp(Z_CHINE, x)
    yc, ys = chine_hb(x), sheer_hb(x)
    return (x, side * (yc - (yc - ys) * (1 - t) ** 1.6 + out), zs + (zc - zs) * t)


def build_foil_slots(mats, parent):
    """Closed 12mm thick trim bezels around the topside foil exit slots."""
    parts = []
    L, H, t0 = 0.46, 0.15, 0.72
    for side in (1, -1):
        rings = []
        for u in np.linspace(-L, L, 15):
            hv = H * max(1 - (u / L) ** 4, 0.0) ** 0.5 + 0.004
            x = X_FOIL + u
            ht = interp(SHEER, x) - interp(Z_CHINE, x)
            front_row = [topside_pt(x, min(t0 + vv / ht, 0.99), side, 0.008) for vv in np.linspace(-hv, hv, 5)]
            back_row = [topside_pt(x, min(t0 + vv / ht, 0.99), side, -0.004) for vv in np.linspace(-hv, hv, 5)]
            ring = front_row + list(reversed(back_row))
            if side < 0:
                ring = list(reversed(ring))
            rings.append(ring)
        parts.append((loft(rings, close_ring=True, cap_start=True, cap_end=True), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("FoilSlots", v, f, uv, [mats["hardware"]], mi, parent=parent, sharp_deg=60)


# ---------------------------------------------------------------- rig and deck gear

def build_mast(mats, parent):
    path = [(0, 0, z) for z in np.linspace(-0.3, MAST_LEN, 30)]
    t = np.linspace(0, 1, len(path))
    ch = [0.62 if tt < 0.65 else 0.62 - 0.27 * ((tt - 0.65) / 0.35) ** 1.3 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.34, le_frac=0.25)
    step_z = deck_z(X_MAST)
    ob = new_obj("Pivot_Mast", v, f, uv, [mats["hardware"]], parent=parent)
    ob.location = (X_MAST, 0, step_z)
    ob.rotation_euler = (0, -MAST_RAKE, 0)

    gz = GOOSENECK
    L = 7.6
    rings = []
    for k in range(16):
        s = k / 15
        hgt = 0.34 - 0.16 * s
        wid = 0.12 - 0.03 * s
        ring = []
        for a in np.linspace(0, 2 * math.pi, 20, endpoint=False):
            ca, sa = math.cos(a), math.sin(a)
            ring.append((-0.42 - L * s, wid * math.copysign(abs(ca) ** 0.35, ca), 0.5 * hgt * math.copysign(abs(sa) ** 0.35, sa)))
        rings.append(ring)
    parts = [(loft(rings), 0)]
    box = [(x, y, z) for z in (-0.10, 0.10) for (x, y) in ((-0.20, -0.07), (-0.44, -0.07), (-0.44, 0.07), (-0.20, 0.07))]
    parts.append((loft([box[:4], box[4:]]), 0))
    ang = MAST_RAKE + math.radians(2.0)

    def mast_to_boom(px, pz):
        dx, dz = px, pz - gz
        return (dx * math.cos(ang) + dz * math.sin(ang), 0.0, -dx * math.sin(ang) + dz * math.cos(ang))

    parts.append((tube((-2.10, 0, -0.10), mast_to_boom(-0.30, 0.22), 0.035, 0.03), 0))
    bv, bf, buv, _ = merge(parts)
    boom = new_obj("Pivot_Boom", bv, bf, buv, [mats["hardware"]], parent=ob, sharp_deg=50)
    boom.location = (0, 0, gz)
    boom.rotation_euler = (0, MAST_RAKE + math.radians(2.0), 0)
    return ob


def outrigger_points(side):
    xr = X_MAST - 0.35
    root = (xr, side * (sheer_hb(xr) - 0.02), interp(SHEER, xr) + 0.06)
    tip = (xr - 0.55, side * (sheer_hb(xr) + 1.05), interp(SHEER, xr) + 0.32)
    return root, tip


def sprit_points():
    z_exit = interp(SHEER, X_BOW) - 0.07
    return (X_BOW - 1.0, 0, z_exit - 0.02), (X_BOW + BOWSPRIT, 0, z_exit + 0.06)


def build_rigging(mats, mast):
    mw = mast.matrix_world.copy()
    inv = mw.inverted()

    def on_mast(h):
        return mw @ Vector((0, 0, h))

    sprit = Vector(sprit_points()[1]) + Vector((-0.05, 0, 0.0))
    stem = Vector((X_BOW - 0.35, 0, deck_z(X_BOW - 0.35) + 0.05))
    stays = [(on_mast(MAST_LEN - 0.4), sprit), (on_mast(MAST_LEN * 0.80), stem)]
    for side in (1, -1):
        stays.append((on_mast(MAST_LEN * 0.86), Vector(outrigger_points(side)[1])))
    parts = [(tube(inv @ a, inv @ b, 0.018), 0) for a, b in stays]
    v, f, uv, mi = merge(parts)
    return new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=mast)


def build_deck_gear(mats, parent):
    parts = []
    steel = []
    for side in (1, -1):
        root, tip = outrigger_points(side)
        parts.append((tube(root, tip, 0.075, 0.045), 0))
        bx, by, bz = root
        brk = [(bx + dx, by + side * dy, bz + dz) for dz in (-0.08, 0.05)
               for (dx, dy) in ((-0.12, -0.10), (0.12, -0.10), (0.12, 0.06), (-0.12, 0.06))]
        parts.append((loft([brk[:4], brk[4:]]), 0))
        for xg in (root[0] + 2.0, root[0] - 2.3):
            steel.append((tube(tip, (xg, side * (sheer_hb(xg) - 0.03), interp(SHEER, xg) + 0.03), 0.008), 1))

    root, tip = sprit_points()
    parts.append((tube(root, tip, 0.075, 0.05), 2))
    parts.append((tube(tip, (X_BOW - 0.02, 0, interp(KEEL, X_BOW) + 0.06), 0.016), 0))

    heads = []
    for side in (1, -1):
        sn, c = math.sin(side * RUDDER_SPLAY), math.cos(side * RUDDER_SPLAY)

        def w(px, pz):
            return (X_PINTLE + px, side * Y_RUDDER - pz * sn, Z_PINTLE + pz * c)

        for pz in (-0.53, 0.40):
            parts.append((tube((X_STERN + 0.02, side * Y_RUDDER - pz * sn, Z_PINTLE + pz * c), w(0.12, pz), 0.035), 0))
        heads.append(w(0.03, 0.62))
    parts.append((tube(heads[0], heads[1], 0.022), 0))

    hx, hy, hw, hl = 1.30, 0.0, 0.275, 0.30

    def hatch_ring(dz, inset):
        return [(hx + sx * (hl - inset), hy + sy * (hw - inset), deck_z(hx + sx * (hl - inset), sy * (hw - inset)) + dz)
                for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]

    parts.append((loft([hatch_ring(-0.02, 0.0), hatch_ring(0.012, 0.0), hatch_ring(0.016, 0.03)]), 0))

    H = 0.55

    def edge(x, inset=0.07):
        y = sheer_hb(x) - inset
        return y, deck_z(x, y)

    pul = []
    for a in np.linspace(-math.pi / 2, math.pi / 2, 13):
        x = X_BOW - 0.75 + 0.60 * math.cos(a)
        y, z = edge(x, 0.10)
        pul.append((x, math.sin(a) * min(y, 1.6) / max(abs(math.sin(a)), 1e-6) * abs(math.sin(a)), z + H))
    steel.append((pipe(pul, 0.016, n=10), 1))
    for k in (0, 3, 6, 9, 12):
        x, y, z = pul[k]
        steel.append((tube((x, y, deck_z(x, y)), (x, y, z), 0.016), 1))
    st_x = [X_BOW - 2.6, 5.0, 3.0, 1.0, -2.6, -4.6, -6.6, -8.7]
    for side in (1, -1):
        tops_hi, tops_lo = [pul[0 if side < 0 else -1]], []
        for x in st_x:
            y, z = edge(x)
            steel.append((tube((x, side * y, z), (x, side * y, z + H), 0.014), 1))
            tops_hi.append((x, side * y, z + H))
            tops_lo.append((x, side * y, z + H * 0.5))
        for line in (tops_hi, tops_lo):
            steel.append((pipe(line, 0.007, n=6), 1))
    v, f, uv, mi = merge(parts + steel)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"], mats["steel"], mats["hivis"]], mi, parent=parent)


# ---------------------------------------------------------------- main

def build_imoca(out_blend):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    mats = {
        "livery": material("Livery_Hull", (0.92, 0.93, 0.93), 0.12),
        "deck": material("Deck_Gloss", (0.86, 0.87, 0.88), 0.22),
        "grip": material("Deck_NonSkid", (0.16, 0.17, 0.18), 0.95),
        "antifoul": material("Hull_Antifouling", (0.05, 0.055, 0.07), 0.65),
        "shelter": material("Shelter_Interior", (0.10, 0.10, 0.11), 0.8),
        "winch": material("Winch_Matte", (0.03, 0.03, 0.03), 0.75),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.4, 0.6),
        "hivis": material("Appendage_HiVis", (1.0, 0.0595, 0.0), 0.3),
        "foil": material("Foil_HiVis", (1.0, 0.0595, 0.0), 0.25),
        "navy": material("Livery_Navy", (0.0056, 0.0116, 0.0262), 0.15),
        "window": material("Window_Tint", (0.015, 0.02, 0.028), 0.04, 0.0),
        "steel": material("Hardware_Steel", (0.78, 0.79, 0.80), 0.25, 1.0),
    }
    tex_dir = os.path.join(os.path.dirname(os.path.abspath(out_blend)), "textures")
    png = make_livery(os.path.join(tex_dir, "imoca_livery.png"), 2 * (5 + 1 + 3 + NT + NB + 1) - 2)
    livery_material(mats["livery"], png)

    root = bpy.data.objects.new("IMOCA60", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_coachroof(mats, root)
    build_deck_gear(mats, root)
    build_keel(mats, root)
    build_rudder("Pivot_Rudder_Port", 1, mats, root)
    build_rudder("Pivot_Rudder_Stbd", -1, mats, root)
    build_foil("Pivot_Foil_Port", 1, mats, root)
    build_foil("Pivot_Foil_Stbd", -1, mats, root)
    build_foil_slots(mats, root)
    build_cockpit_gear(mats, root)
    mast = build_mast(mats, root)
    bpy.context.view_layer.update()
    build_rigging(mats, mast)

    bpy.context.view_layer.update()
    os.makedirs(os.path.dirname(os.path.abspath(out_blend)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend, compress=True)
    print(f"@@BUILT {SLUG} -> {out_blend}", flush=True)


def main():
    argv = sys.argv
    if "--" in argv:
        rest = argv[argv.index("--") + 1:]
        if rest:
            build_imoca(os.path.abspath(rest[0]))
            return
    root = os.path.abspath(os.path.join(_HERE, "..", "workspace", SLUG))
    build_imoca(os.path.join(root, "master.blend"))


if __name__ == "__main__":
    main()
