"""Procedural AC72 (2013 America's Cup foiling wing-sail catamaran), bpy. 1 unit = 1 m, +X bow, -X stern,
+Y port, Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_ac72.py
Writes build/ac72.blend (livery), build/ac72_hull.blend (wing and wires removed, clay colours, for hull sheets)
and assets/ac72.glb (+Y up), copied to assets/models/boats/ac72/ for the sim. Decal atlas and trampoline net
textures are drawn into build/textures/ and packed into the blend and glb. The bowsprit runs to the 26.2 m
rule limit; foils are bulb-free J-boards with a radiused elbow.

Sources (refs/ac72/SOURCES.md): AC72 Class Rule v1.1 (hulls 22.000 m, sprit/cross structure to 26.200 m from the
stern plane, beam 14.000 m, inboard waterline beam >= 11.500 m, draft 4.400 m, wing rotation point 1.9-2.4 m above
water, wing 255-260 m2, rudders (rule: 1-3 m forward of the stern plane; carried in transom cassettes here at Grant's request), shrouds > 5.5 m off the centreplane), Wikipedia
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
HALF_W = 0.70                           # hull half-width at the chine
HULL_Y = BEAM_OA / 2 - HALF_W           # 6.30
X_STEM_TOP = 10.00                      # reverse-raked wave-piercing stem: keel tip at X_BOW, deck ends 1.0 m aft
N_RING = 64
CHINE_U = 0.34                          # chine at 34% of the way from the deck edge down to the keel
TUMBLE = 0.74                           # deck-edge half-width as a fraction of the chine half-width (rounded shoulder)

# Keel z(x): long flat run, rockered aft to a slightly immersed transom, forefoot carried right out to the keel tip,
# which is the farthest-forward point of the hull.
KEEL = [(-11.0, -0.04), (-10.4, -0.14), (-9.0, -0.25), (-6.5, -0.34), (-3.0, -0.40), (0.0, -0.42), (3.0, -0.40),
        (5.5, -0.35), (7.5, -0.27), (9.0, -0.17), (10.0, -0.09), (10.6, -0.03), (11.0, 0.02)]
# Gunwale z(x): low, athletic sheer; from the stem head the raked stem falls ~37 deg off vertical to the keel tip.
SHEER = [(-11.0, 0.98), (-9.0, 1.03), (-6.0, 1.12), (-2.0, 1.22), (1.5, 1.30), (5.0, 1.36), (7.5, 1.38),
         (9.2, 1.37), (X_STEM_TOP, 1.33), (10.25, 1.00), (10.5, 0.67), (10.75, 0.33), (11.0, -0.01)]
CROWN = [(-11.0, 0.10), (-6.0, 0.16), (2.0, 0.17), (8.0, 0.12), (9.6, 0.05), (X_STEM_TOP, 0.01), (11.0, 0.0)]
W = [(-11.0, 0.50), (-9.5, 0.60), (-7.0, 0.67), (-3.5, 0.70), (0.5, 0.70), (3.5, 0.66), (6.0, 0.56),
     (8.0, 0.43), (9.0, 0.30), (9.6, 0.18), (X_STEM_TOP, 0.09), (10.4, 0.05), (10.8, 0.025), (11.0, 0.01)]
RED_BOW_X = 8.2

PIVOT_X, PIVOT_Z = 0.70, 2.16            # wing rotation point (rule 10.4: 1.9-2.4 m above the waterline), on the wing step
FRONT_BEAM_X = PIVOT_X
REAR_BEAM_X = -8.80
POD_X0, POD_X1, POD_ZC = -3.2, 4.4, 1.15  # central nacelle under the front beam
BOARD_X = -0.75                          # daggerboard case just aft of the front beam
BOARD_DY = 0.28                          # case inboard of the hull centreline
RUDDER_X = X_STERN - 0.30                # transom-hung: stock 0.30 m aft of the transom
SPRIT_TIP_X = X_STERN + 26.20            # rule: cross structure and sprit to 26.2 m from the stern plane
SPRIT_Z0, SPRIT_Z1 = 1.15, 1.95
# recessed crew trenches (centre x, length) per hull: helm pit aft of the rear beam, long grinder/trim trench forward
PODS = [(-9.95, 1.10), (-5.10, 6.40)]
POD_HW, POD_DEPTH = 0.29, 0.58
PEDESTAL_XS = [-7.35, -5.95, -4.55, -3.15]   # four grinding pedestals per hull
HELM_X = -9.80
NACELLE_PIT = (2.95, 1.0)
WING_RAKE = math.radians(2.0)
WING_SPAN = 37.75                        # local height of the wing elements above their foot
WING_FOOT = 0.10                         # foot just clear of the wing-step bearing on the front beam
C_ROOT, C_TIP = 9.4, 3.6                 # total chord (main + flap)
FLAP_SPLITS = [(0.0, 0.2490), (0.2510, 0.4990), (0.5010, 0.7490), (0.7510, 0.985)]   # razor-thin seams
SLOT = 0.035                              # gap between main element and flaps, fraction of chord
BOOM_Z0, BOOM_Z1 = -0.02, 0.22            # base boom / control fairing under the wing foot (local)
SHROUD_X = -2.6                           # shroud chainplates on the outer hull walls
TIEBAR_X = -9.05                          # steering tie-bar just aft of the rear beam
TILLER_DY = 0.9
MARTINGALE_X = 9.0
BOARD_CORNER_Z = -4.50
RIB_PITCH = 1.15
DECAL_PNG = os.path.join(ROOT, "build", "textures", "ac72_decals.png")
NET_PNG = os.path.join(ROOT, "build", "textures", "ac72_net.png")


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
        pts.append(((1 - xc) * chord, math.copysign(max(yt, 0.0025 / max(chord, 0.1)) * chord, math.sin(a))))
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


# ---------------------------------------------------------------- textures (decal atlas and trampoline net)
ATLAS_W, ATLAS_H = 2048, 1024
# regions in pixels (x0, y0, x1, y1), image rows from the top
R_HULL_TEXT = (0, 0, 2048, 130)
R_WING_TEXT = (0, 150, 1700, 490)
R_NUMBER = (0, 512, 512, 1024)
R_WING17 = (512, 512, 1024, 1024)
R_FLAG = (1100, 520, 2048, 1020)
CARBON_PNG = os.path.join(ROOT, "build", "textures", "ac72_carbon.png")


def region_uv(r):
    x0, y0, x1, y1 = r
    return x0 / ATLAS_W, 1 - y1 / ATLAS_H, x1 / ATLAS_W, 1 - y0 / ATLAS_H


def make_textures():
    from PIL import Image, ImageDraw, ImageFont
    os.makedirs(os.path.dirname(DECAL_PNG), exist_ok=True)
    font_path = "/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf"
    img = Image.new("RGBA", (ATLAS_W, ATLAS_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    white, red = (245, 245, 245, 255), (210, 20, 30, 255)

    def fit(text_runs, r, fill_h=0.78, spacing=0.10):
        x0, y0, x1, y1 = r
        size = int((y1 - y0) * fill_h * 1.3)
        while True:
            f = ImageFont.truetype(font_path, size)
            widths = [d.textlength(t, font=f) for t, _ in text_runs]
            gap = size * spacing
            tw = sum(widths) + gap * (len(text_runs) - 1)
            bb = d.textbbox((0, 0), "".join(t for t, _ in text_runs), font=f)
            if tw <= (x1 - x0) * 0.96 and bb[3] - bb[1] <= (y1 - y0) * fill_h:
                break
            size -= 2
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
    # US flag: 13 stripes, canton with 50 stars (canton at the image's left, the wing's leading edge)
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
    img.save(DECAL_PNG)
    # satin 2x2 twill carbon weave for the hull base, low contrast
    tw = Image.new("RGB", (128, 128))
    tp = tw.load()
    for i in range(128):
        for j in range(128):
            cell = ((i // 16) + (j // 16)) % 4
            warp = cell < 2
            ph = ((i if warp else j) % 16) / 16.0
            v = 10 + int(7 * math.sin(math.pi * ph)) + (3 if warp else 0)
            tp[i, j] = (v, v, v + 2)
    tw.save(CARBON_PNG)
    # dark perforated trampoline mesh: square holes in a woven grid, tiles every 0.12 m
    n, cell, hole = 256, 32, 22
    net = Image.new("RGBA", (n, n), (16, 16, 18, 255))
    nd = ImageDraw.Draw(net)
    for k in range(0, n, cell):
        for j in range(0, n, cell):
            o = (cell - hole) // 2
            nd.rounded_rectangle([k + o, j + o, k + o + hole, j + o + hole], radius=5, fill=(0, 0, 0, 0))
    net.save(NET_PNG)


def image_material(name, path, rough=0.4, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path)
    tex.image.pack()
    rnd = nt.nodes.new("ShaderNodeMath"); rnd.operation = 'ROUND'
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], rnd.inputs[0])
    nt.links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = rough
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
    if hasattr(m, "blend_method"):
        m.blend_method = 'CLIP'
    return m


def carbon_material(name, tint, scale, rough=0.32, coat=1.0):
    """Satin twill carbon: tiled weave image (UV scaled via a Mapping node, exported as KHR_texture_transform)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    uvn = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale[0], scale[1], 1.0)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(CARBON_PNG)
    tex.image.pack()
    nt.links.new(uvn.outputs["UV"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Coat Weight"].default_value = coat
    m.diffuse_color = (*tint, 1.0)
    return m


# ---------------------------------------------------------------- hull
def hull_profile(x):
    zk, zs, w = interp(KEEL, x), interp(SHEER, x), interp(W, x)
    depth = max(zs - zk, 0.004)
    crown = interp(CROWN, x) * min(1.0, depth / 0.6)
    r = min(0.10, depth * 0.2, w * 0.35)                     # rounded deck edge
    tf = (x - X_STERN) / LOA
    a = 2.8 + (1.25 - 2.8) * max(0.0, tf - 0.35) / 0.65      # firm U bottom aft, knife V entry forward
    zt = zs - r
    hd = max(zt - zk, 0.002)
    return zk, zs, w, crown, r, a, zt, hd


def half_width(u, w, a):
    """Half-width at u (0 deck edge .. 1 keel): tumblehome topside out to a hard chine, then a bottom that tucks in
    sharply under the chine and closes to a U/V keel."""
    if u <= CHINE_U:
        return w * (TUMBLE + (1 - TUMBLE) * math.sin(0.5 * math.pi * u / CHINE_U))
    v = (u - CHINE_U) / (1 - CHINE_U)
    return w * (1.0 - v ** a) ** 0.62 * (1.0 - 0.16 * v ** 0.75)


def hull_point(x, u, side, out, lift=0.0):
    """Surface point of hull `side` at station x, depth fraction u, on its +Y (out=1) or -Y (out=-1) topside."""
    zk, zs, w, crown, r, a, zt, hd = hull_profile(x)
    return (x, HULL_Y * side + out * (half_width(u, w, a) + lift), zt - hd * u)


def deck_z(x, y_off=0.0):
    w = TUMBLE * interp(W, x)
    tt = max(-1.0, min(1.0, y_off / max(w, 1e-3)))
    return interp(SHEER, x) + interp(CROWN, x) * (1 - tt * tt) ** 0.8


SHEER_STRIPE = (0.055, 0.085)            # red accent stripe band just below the deck edge
SECTION_US = [0.0, 0.023, SHEER_STRIPE[0], SHEER_STRIPE[1], 0.17, 0.255, CHINE_U - 0.02, CHINE_U, CHINE_U + 0.012] + \
             [CHINE_U + (1 - CHINE_U) * (0.5 - 0.5 * math.cos(math.pi * k / 12)) for k in range(1, 12)]


def hull_section(x, side):
    """Ring: +Y topside from the deck edge down to the keel, back up the -Y topside, over the deck-edge fillet, across
    the crowned deck and over the far fillet. Returns points and per-point flags (deck / stripe band / chine)."""
    zk, zs, w, crown, r, a, zt, hd = hull_profile(x)
    yc, wt = HULL_Y * side, TUMBLE * w
    pts, flags = [], []

    def add(p, *fl):
        pts.append(p); flags.append(set(fl))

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
    n_fil = 4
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
    assert len(pts) == N_RING, len(pts)
    if side < 0:
        pts = pts[::-1]; flags = flags[::-1]
    return pts, flags


def station_xs():
    t = np.linspace(0, 1, 70)
    s = 0.5 * (0.5 - 0.5 * np.cos(np.pi * t)) + 0.5 * t
    main = X_STERN + (9.6 - X_STERN) * s
    stem = np.linspace(9.6, X_BOW, 24)[1:]
    xs = np.concatenate([main, stem])
    return np.unique(np.concatenate([xs, [RED_BOW_X]]))


def tub_cutter(name, centres, y0, z_top, mats, hw=POD_HW, depth=POD_DEPTH):
    parts = []
    for xc, ln in centres:
        xa, xf = xc - ln / 2, xc + ln / 2
        rings = []
        for x in np.linspace(xa, xf, 18):
            e = min(x - xa, xf - x) / 0.30                   # rounded tub ends in plan
            s = 1.0 if e >= 1 else math.sqrt(max(0.03, 1 - (1 - e) ** 2))
            z1 = z_top(x)
            z0 = z1 - depth
            z1 += 0.6
            rings.append([(x, y0 + a, z0 + (b + 0.5) * (z1 - z0)) for a, b in rounded_rect(2 * hw * s, 1.0, 24, e=0.3)])
        v, f, uv, _ = loft(rings)
        parts.append((v, f, uv))
    v, f, uv = merge(parts)
    return new_obj(name, v, f, uv, [mats["cockpit"]], smooth=False)


def apply_boolean(ob, cutter):
    mod = ob.modifiers.new("cut", 'BOOLEAN')
    mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cutter
    if hasattr(mod, "material_mode"):
        mod.material_mode = 'TRANSFER'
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
            rings.append(p); flags = fl
        v, f, uv, fv = loft(rings, u_vals=[(x - X_STERN) / LOA for x in xs])
        off = len(all_v)
        all_v += v; all_uv += uv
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
                all_mi.append(1)                              # continuous red sheer stripe
            else:
                all_mi.append(1 if c[0] > RED_BOW_X else 0)   # red bow flash, cut on a station
    hull = new_obj("Hull", all_v, all_f, all_uv, [mats["livery"], mats["bow"], mats["deck"], mats["cockpit"]],
                   all_mi, parent=parent)
    vg = hull.vertex_groups.new(name="chine")
    vg.add(chine, 1.0, 'REPLACE')
    for side in (1, -1):
        apply_boolean(hull, tub_cutter("cutter", PODS, HULL_Y * side, deck_z, mats))
    me = hull.data
    gi = hull.vertex_groups["chine"].index
    inch = [any(g.group == gi for g in vx.groups) for vx in me.vertices]
    attr = me.attributes.get("sharp_edge") or me.attributes.new("sharp_edge", 'BOOLEAN', 'EDGE')
    for e in me.edges:
        attr.data[e.index].value = inch[e.vertices[0]] and inch[e.vertices[1]]
    hull.vertex_groups.remove(hull.vertex_groups["chine"])
    for p in me.polygons:                                     # crisp cockpit walls, smooth hull
        if hull.data.materials[p.material_index].name == "Cockpit_Carbon":
            p.use_smooth = False
    return hull


def decal_grid(fn, uvr, ns=40, nt=6):
    """Quad grid over (s, t) in [0, 1]^2; fn(s, t) -> 3D point; uv region (u0, v0, u1, v1), s along u, t along v."""
    u0, v0, u1, v1 = uvr
    v, uv, f = [], [], []
    for i in range(ns + 1):
        for j in range(nt + 1):
            s, t = i / ns, j / nt
            v.append(tuple(fn(s, t))); uv.append((u0 + s * (u1 - u0), v0 + t * (v1 - v0)))
    for i in range(ns):
        for j in range(nt):
            a = i * (nt + 1) + j
            f.append((a, a + nt + 1, a + nt + 2, a + 1))
    return v, f, uv


def build_hull_decals(mats, parent):
    """White/red lettering and sail numbers as thin conforming decals 6 mm off the topsides. Reading direction is set
    per face so text is never mirrored: seen from +Y the viewer's right is -X."""
    parts = []
    for side in (1, -1):
        for out in (1, -1):
            outboard = (out == side)
            rd = -out                                         # reading direction along x
            if outboard:
                xm, L, ua, ub = -0.9, 6.0, 0.30, 0.11
            else:
                xm, L, ua, ub = 4.6, 4.2, 0.28, 0.11
            fn = (lambda s, t, xm=xm, L=L, ua=ua, ub=ub, rd=rd, out=out, side=side:
                  hull_point(xm + rd * L * (s - 0.5), ua + (ub - ua) * t, side, out, 0.006))
            parts.append(decal_grid(fn, region_uv(R_HULL_TEXT), 60, 6))
            fn = (lambda s, t, rd=rd, out=out, side=side:
                  hull_point(8.95 + rd * 0.95 * (s - 0.5), 0.62 + (0.06 - 0.62) * t, side, out, 0.006))
            parts.append(decal_grid(fn, region_uv(R_NUMBER), 12, 12))
    v, f, uv = merge(parts)
    return new_obj("Hull_Decals", v, f, uv, [mats["decal"]], parent=parent)


# ---------------------------------------------------------------- platform
def aero_section(chord, height, n=28):
    """Faired beam section: rounded nose forward (+X), tapering tail aft. Returns (x, z) pairs."""
    pts = foil_section(chord, 1.0, n)            # thickness scaled below
    raw = [(a - chord * 0.45, b) for a, b in pts]
    mx = max(abs(b) for _, b in raw)
    return [(a, b * height / (2 * mx)) for a, b in raw]


def build_crossbeam(bx, centre_z, end_z, chord_c, h_c, chord_e, h_e, n_st=41, belly=None):
    rings = []
    ye = HULL_Y - 0.10                                        # ends sunk into the hull, past the inboard topside
    for k in range(n_st):
        y = -ye + 2 * ye * k / (n_st - 1)
        t = abs(y) / HULL_Y
        z = centre_z + (end_z - centre_z) * t ** 2
        ch = chord_c + (chord_e - chord_c) * t ** 1.5
        hh = h_c + (h_e - h_c) * t ** 1.5
        yin = HULL_Y - interp(W, bx) * 0.98                   # flared landing collar on the inboard topside
        dist = abs(abs(y) - yin)
        flare = 1.0 + 0.32 * max(0.0, 1 - dist / 0.55) ** 2 if abs(y) <= yin + 0.05 else 1.32
        bl = belly(y) if belly else 0.0                       # deepened belly fairing down over the nacelle
        q = max(0.0, (abs(y) - yin) / max(ye - yin, 1e-3))     # outboard of the landing: fair down into the deck
        top = 1.0 - 0.70 * q ** 1.4
        cs = 1.0 - 0.22 * q ** 2
        rings.append([(bx + a * flare * cs * (1 + 0.15 * bl), y,
                       z + b * flare * ((1 + bl) if b < 0 else top)) for a, b in aero_section(ch, hh)])
    return loft(rings)


def teardrop(s):
    """Radius fraction along a streamlined body, s = 0 at the nose .. 1 at the tail."""
    if s < 0.3:
        return math.sqrt(max(s, 0.0) / 0.3)
    return max(0.0, 1.0 - 0.94 * ((s - 0.3) / 0.7) ** 1.8)


def nacelle_r(x):
    s = (POD_X1 - x) / (POD_X1 - POD_X0)
    return 0.20 + 0.80 * teardrop(min(max(s, 0.0), 1.0))     # nose runs into the bowsprit, tail into the spine


def nacelle_z(x):
    return POD_ZC - 0.10 * (POD_X1 - x) / (POD_X1 - POD_X0)


def build_nacelle(mats, parent):
    """Central aerodynamic pod under the front beam: belly fairing of the beam wraps its top, the bowsprit leaves its
    nose, the walkway spine runs from its tail; one crew pit."""
    rings = []
    for x in np.linspace(POD_X0, POD_X1, 48):
        r = nacelle_r(x)
        rings.append([(x, a, nacelle_z(x) + b) for a, b in rounded_rect(1.25 * r, 1.15 * r, 32, e=0.85)])
    v, f, uv, _ = loft(rings, u_vals=list(np.linspace(0, 1, 48)))
    pod = new_obj("Pod_Nacelle", v, f, uv, [mats["livery"], mats["cockpit"]], [0] * len(f), parent=parent)
    top = lambda x: nacelle_z(x) + 0.575 * nacelle_r(x)
    apply_boolean(pod, tub_cutter("cutter", [NACELLE_PIT], 0.0, top, mats, hw=0.30, depth=0.55))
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
    # wing step: faired dome on the front beam with the mast ball the wing base boom sits on
    dz = 2.05
    parts.append(beam_along((PIVOT_X, 0, dz - 0.04), (PIVOT_X, 0, dz + 0.06), oval(1.0, 0.80, 28), 4,
                            taper=lambda t: math.sqrt(max(1 - t * t, 0.15))))
    ball = []
    for k in range(9):
        th = -0.5 * math.pi + math.pi * k / 8
        r = 0.13 * math.cos(th) + 0.004
        ball.append([(PIVOT_X + a, b, PIVOT_Z - 0.06 + 0.13 * math.sin(th)) for a, b in oval(2 * r, 2 * r, 16)])
    bv, bf, buv, _ = loft(ball)
    parts.append((bv, bf, buv))
    # traveler track along the rear beam top, car at the centre
    tz = traveler_z()
    parts.append(beam_along((REAR_BEAM_X, -2.8, tz), (REAR_BEAM_X, 2.8, tz), rounded_rect(0.12, 0.06, 12, e=0.5), 2))
    parts.append(beam_along((REAR_BEAM_X, -0.17, tz + 0.06), (REAR_BEAM_X, 0.17, tz + 0.06),
                            rounded_rect(0.26, 0.12, 14, e=0.5), 2))
    # central walkway spine: flat-topped carbon box from the rear beam into the nacelle tail
    rings = []
    xs = np.linspace(REAR_BEAM_X, POD_X0 + 0.55, 18)
    for x in xs:
        rings.append([(x, a, spine_z(x) + b) for a, b in rounded_rect(0.46, 0.26, 20, e=0.35)])
    sv, sf, suv, _ = loft(rings)
    parts.append((sv, sf, suv))
    # dolphin striker: faired fore-aft post under the nacelle, solid rods to tangs on the inboard hull walls
    px = FRONT_BEAM_X - 0.1
    post_top, post_bot = (px, 0, nacelle_z(px) - 0.40), (px, 0, 0.22)
    parts.append(beam_along(post_top, post_bot, [(b, a) for a, b in aero_section(0.60, 0.13)], 3))
    parts.append(beam_along((px, 0, 0.26), (px, 0, 0.16), oval(0.20, 0.14, 14), 2))
    for s in (1, -1):
        land = np.array(hull_point(px, 0.46, s, -s, 0.0))
        parts.append(beam_along(post_bot, land, oval(0.065, 0.065, 10), 2))
        parts.append(beam_along(land + np.array([0, -s * 0.03, -0.12]), land + np.array([0, -s * 0.03, 0.12]),
                                rounded_rect(0.20, 0.06, 12), 2))
    # bowsprit: from the nacelle nose out to the 26.2 m measurement point
    parts.append(beam_along((POD_X1 - 0.3, 0, SPRIT_Z0), (SPRIT_TIP_X, 0, SPRIT_Z1), oval(0.24, 0.24, 16), 8,
                            taper=lambda t: 1.0 - 0.50 * t))
    v, f, uv = merge(parts)
    return new_obj("Frame", v, f, uv, [mats["hardware"]], parent=parent)


def tramp_inner_y(x):
    if POD_X0 + 0.5 < x:
        return 0.625 * nacelle_r(x) + 0.04
    return 0.24


def build_trampoline(mats, parent):
    """Two taut dark mesh panels laced between the spine/nacelle and the inboard hull walls, front to rear beam."""
    x0, x1 = REAR_BEAM_X + 0.55, FRONT_BEAM_X - 1.0
    nx, ny = 40, 16
    drop = 0.24
    parts_n, parts_r = [], []
    for s in (1, -1):
        verts, uvs, faces = [], [], []
        for i in range(nx + 1):
            x = x0 + (x1 - x0) * i / nx
            yi = tramp_inner_y(x)
            yo = tramp_outer_y(x, drop)
            ze = deck_z(x) - drop
            for j in range(ny + 1):
                y = yi + (yo - yi) * j / ny
                sag = 0.012 * math.sin(math.pi * i / nx) * math.sin(math.pi * j / ny)
                verts.append((x, s * y, ze - sag)); uvs.append((x / 0.12, y / 0.12))
        for i in range(nx):
            for j in range(ny):
                a = i * (ny + 1) + j
                faces.append((a, a + ny + 1, a + ny + 2, a + 1))
        parts_n.append((verts, faces, uvs))
        for j in (0, ny):                                     # bolt ropes along the inner and outer edges
            pts = [verts[i * (ny + 1) + j] for i in range(nx + 1)]
            for p0, p1 in zip(pts[:-1], pts[1:]):
                parts_r.append(beam_along(p0, p1, oval(0.045, 0.045, 8), 2))
    v, f, uv = merge(parts_n)
    mi = [0] * len(f)
    v2, f2, uv2 = merge(parts_r)
    off = len(v); v += v2; uv += uv2; f += [tuple(i + off for i in fc) for fc in f2]; mi += [1] * len(f2)
    return new_obj("Trampoline", v, f, uv, [mats["net"], mats["hardware"]], mi, parent=parent)


def build_deck_fittings(mats, parent):
    """Static deck hardware: grinding pedestals and winches in the crew trench, recessed helm stations with binnacle,
    wheel and aero windscreen, trim console, sculpted daggerboard case fairings with hydraulic rake rams, chainplates,
    foredeck hatch, transom rudder cassettes and the steering tie-bar."""
    parts_c, parts_h, parts_s = [], [], []
    trench = PODS[1]
    for side in (1, -1):
        yc = HULL_Y * side
        # grinding pedestals: flanged foot, tapered column, gearbox head, twin opposed crank arms with grips
        for px in PEDESTAL_XS:
            zf = deck_z(px) - POD_DEPTH
            parts_c.append(beam_along((px, yc, zf), (px, yc, zf + 0.05), oval(0.40, 0.32, 20), 2))
            parts_c.append(beam_along((px, yc, zf + 0.04), (px, yc, zf + 0.74), oval(0.19, 0.17, 18), 6,
                                      taper=lambda t: 1.0 - 0.30 * math.sin(0.5 * math.pi * t)))
            parts_c.append(beam_along((px - 0.03, yc, zf + 0.70), (px - 0.03, yc, zf + 0.92),
                                      rounded_rect(0.30, 0.20, 20, e=0.5), 3, taper=lambda t: 1.0 - 0.12 * t))
            zh = zf + 0.84
            parts_h.append(beam_along((px, yc - 0.17, zh), (px, yc + 0.17, zh), oval(0.07, 0.07, 12), 2))
            for s2, sg in ((1, 1), (-1, -1)):
                hub = np.array([px, yc + s2 * 0.17, zh])
                tip = hub + np.array([0.26 * sg, 0, 0.10 * sg])
                parts_h.append(beam_along(hub, tip, rounded_rect(0.07, 0.035, 10), 2, taper=lambda t: 1.0 - 0.3 * t))
                parts_h.append(beam_along(tip, tip + np.array([0, s2 * 0.13, 0]), oval(0.045, 0.045, 10), 2))
        # winch drums on the deck strip inboard of the trench, one abeam each pedestal pair
        for wx in (-6.65, -3.85):
            wz = deck_z(wx, -0.41)
            wy = yc - side * 0.41
            parts_h.append(beam_along((wx, wy, wz - 0.04), (wx, wy, wz + 0.20), oval(0.20, 0.20, 18), 3,
                                      taper=lambda t: 1.0 - 0.18 * t))
            parts_h.append(beam_along((wx, wy, wz + 0.20), (wx, wy, wz + 0.25), oval(0.12, 0.12, 14), 2))
        # wing-trim console at the forward end of the trench
        tx = trench[0] + trench[1] / 2 - 0.45
        zt = deck_z(tx) - POD_DEPTH
        parts_c.append(beam_along((tx, yc, zt), (tx, yc, zt + 0.50), rounded_rect(0.26, 0.24, 16, e=0.5), 2))
        # recessed helm station: binnacle on the inboard pit wall, slim wheel, low aero windscreen ahead of the pit
        hx = HELM_X
        zf = deck_z(hx) - POD_DEPTH
        yb = yc - side * (POD_HW - 0.09)
        parts_c.append(beam_along((hx, yb, zf), (hx, yb, zf + 0.52), rounded_rect(0.30, 0.18, 16, e=0.5), 3,
                                  taper=lambda t: 1.0 - 0.25 * t))
        hub = np.array([hx, yc + side * 0.04, zf + 0.33])
        parts_h.append(beam_along((hx, yb, zf + 0.33), tuple(hub), oval(0.05, 0.05, 10), 2))
        ring = [hub + np.array([0.28 * math.cos(2 * math.pi * k / 40), 0, 0.28 * math.sin(2 * math.pi * k / 40)])
                for k in range(41)]
        for k in range(40):
            parts_h.append(beam_along(ring[k], ring[k + 1], oval(0.028, 0.028, 8), 2))
        for k in range(0, 40, 10):
            parts_h.append(beam_along(hub, ring[k], oval(0.018, 0.018, 6), 2))
        x0, x1 = PODS[0][0] + PODS[0][1] / 2 - 0.10, PODS[0][0] + PODS[0][1] / 2 + 0.45
        rings = []
        for x in np.linspace(x0, x1, 8):
            q = (x - x0) / (x1 - x0)
            zd = deck_z(x)
            hgt = 0.17 * (1 - q) ** 1.3 + 0.005
            rings.append([(x, yc + 0.36 * math.cos(math.pi * k / 16), zd + hgt * math.sin(math.pi * k / 16))
                          for k in range(17)])
        sv, sf, suv, _ = loft(rings, close_ring=False, cap_start=False, cap_end=False)
        parts_s.append((sv, sf, suv))
        # sculpted daggerboard case fairing with a fore and an aft hydraulic rake ram up to the board head
        by = yc - side * BOARD_DY
        rings = []
        for x in np.linspace(BOARD_X - 1.0, BOARD_X + 0.9, 18):
            q = (x - (BOARD_X - 1.0)) / 1.9
            env = math.sin(math.pi * q) ** 0.55
            zd = deck_z(x, -BOARD_DY)
            rings.append([(x, by + a * env, zd - 0.06 + (b + 0.5) * (0.30 * env + 0.02))
                          for a, b in rounded_rect(0.46, 1.0, 24, e=0.45)])
        cv, cf_, cuv, _ = loft(rings)
        parts_c.append((cv, cf_, cuv))
        zd = deck_z(BOARD_X, -BOARD_DY)
        for dx in (-0.62, 0.62):
            foot = np.array([BOARD_X + dx, by, zd + 0.18])
            head = np.array([BOARD_X + 0.42 * math.copysign(1, dx), by, zd + 0.66])
            mid = foot + (head - foot) * 0.6
            parts_h.append(beam_along(foot, mid, oval(0.10, 0.10, 12), 2))
            parts_h.append(beam_along(mid, head, oval(0.05, 0.05, 10), 2))
        # foredeck hatch
        hz = deck_z(6.4)
        parts_c.append(beam_along((6.0, yc, hz - 0.03), (6.8, yc, hz - 0.03), rounded_rect(0.46, 0.08, 20, e=0.4), 2))
        # outboard chainplate on the deck edge for the shroud
        cx, cy = SHROUD_X, yc + side * 0.44
        cz = deck_z(cx, 0.44)
        parts_h.append(beam_along((cx, cy, cz - 0.05), (cx, cy, cz + 0.16), rounded_rect(0.20, 0.06, 12), 2,
                                  taper=lambda t: 1.0 - 0.45 * t))
        # transom rudder cassette: solid streamlined carbon box bolted flush to the stern, blade runs through it
        zt0, zt1 = -0.10, deck_z(X_STERN) + 0.12
        rings = []
        for z in np.linspace(zt0, zt1, 10):
            q = (z - zt0) / (zt1 - zt0)
            ch = 0.86 - 0.10 * q
            rings.append([(X_STERN + 0.12 - ch + a, yc + b, z) for a, b in foil_section(ch, 0.36, 28)])
        rv, rf, ruv, _ = loft(rings)
        parts_c.append((rv, rf, ruv))
    # steering tie-bar across the boat just aft of the rear beam, joining both tiller arms
    tz = deck_z(TIEBAR_X) + 0.30
    parts_h.append(beam_along((TIEBAR_X, -(HULL_Y - TILLER_DY), tz), (TIEBAR_X, HULL_Y - TILLER_DY, tz),
                              aero_section(0.14, 0.06, 14), 12))
    for s in (1, -1):                                         # guide brackets on the rear beam
        for y in (2.2, 4.4):
            parts_h.append(beam_along((TIEBAR_X, s * y, deck_z(REAR_BEAM_X) + 0.15), (TIEBAR_X, s * y, tz),
                                      rounded_rect(0.08, 0.04, 10), 2))
    v, f, uv = merge(parts_c)
    mi = [0] * len(f)
    for grp, idx in ((parts_h, 1), (parts_s, 2)):
        v2, f2, uv2 = merge(grp)
        off = len(v); v += v2; uv += uv2; f += [tuple(i + off for i in fc) for fc in f2]; mi += [idx] * len(f2)
    return new_obj("Deck_Fittings", v, f, uv, [mats["cockpit"], mats["hardware"], mats["screen"]], mi, parent=parent)


def wing_geom(h):
    """Chord layout at local height h (0..WING_SPAN) above the wing foot. Local frame: +X forward, axis at x 0.
    Thick D-section main element, an open slot, then the flap elements."""
    t = h / WING_SPAN
    c = C_ROOT + (C_TIP - C_ROOT) * t
    cm = 0.53 * c
    x_le = 0.20 * cm
    x_te = x_le - cm
    cf = 0.42 * c
    xf_le = x_te - SLOT * c
    return c, cm, x_le, x_te, cf, xf_le


MAIN_T, FLAP_T = 0.22, 0.13
D_CUT = 0.86          # D-section: NACA thickness run out to 86% chord, then a flat trailing face


def naca_y(xc, thick):
    return 5 * thick * (0.2969 * math.sqrt(max(xc, 0)) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1015 * xc**4)


def rib_band(x0, chord, thick, z, n=40, section=None):
    """Raised carbon rib cap round a wing section (local x0 = trailing edge, LE at x0 + chord)."""
    base = section(chord, thick, n) if section else foil_section(chord, thick, n)
    xm = chord * 0.5
    raised = [((a - xm) * (1 + 0.024 / chord) + xm, b + math.copysign(0.008, b)) for a, b in base]
    rings = []
    for dz, sec in ((-0.03, base), (-0.024, raised), (0.024, raised), (0.03, base)):
        rings.append([(x0 + a, b, z + dz) for a, b in sec])
    v, f, uv, _ = loft(rings, cap_start=False, cap_end=False)
    return v, f, uv


def add_part(acc, part, mi):
    v, f, uv = part[:3]
    off = len(acc[0])
    acc[0].extend(v); acc[2].extend(uv)
    acc[1].extend(tuple(i + off for i in face) for face in f)
    acc[3].extend([mi] * len(f))


def build_wing(mats, parent):
    """Main element (rotates on Pivot_Mast): D-section with rib caps, carbon base boom over the mast ball, hinge arms and
    wishbone linkages across the slot, ORACLE / 17 / flag decals; four flap segments (Mast_Flap_1..4) on their own
    hinge lines, separated by thin seams, each with a crank horn and push rod."""
    acc = ([], [], [], [])                                   # verts, faces, uvs, material index
    rings, hs = [], np.linspace(0, WING_SPAN, 64)
    for h in hs:
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        rings.append([(x_te + a, b, WING_FOOT + h) for a, b in d_section(cm, MAIN_T, 44)])
    v, f, uv, _ = loft(rings)
    off = len(acc[0])
    acc[0].extend(v); acc[2].extend(uv); acc[1].extend(tuple(i + off for i in fc) for fc in f)
    acc[3].extend(1 if np.mean([v[i][2] for i in fc]) > WING_FOOT + 0.93 * WING_SPAN else 0 for fc in f)
    for h in np.arange(RIB_PITCH, WING_SPAN - 0.4, RIB_PITCH):
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        add_part(acc, rib_band(x_te, cm, MAIN_T, WING_FOOT + h, 44, d_section), 3)
    # slim hinge arms across the slot at every seam, wishbone linkages mid-segment
    seam_ts = [0.004] + [0.5 * (a[1] + b[0]) for a, b in zip(FLAP_SPLITS[:-1], FLAP_SPLITS[1:])] + [0.98]
    for t in seam_ts:
        h = t * WING_SPAN
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        hx = flap_hinge_x(h)
        add_part(acc, beam_along((x_te + 0.30, 0, WING_FOOT + h), (hx - 0.06, 0, WING_FOOT + h),
                                 rounded_rect(0.10, 0.07, 12, e=0.6), 2), 2)
    for t0, t1 in FLAP_SPLITS:
        h = 0.5 * (t0 + t1) * WING_SPAN
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        hx = flap_hinge_x(h)
        yt = d_half(1.0) * cm * 0.85
        apex = (hx + 0.02, 0, WING_FOOT + h)
        for s in (1, -1):
            add_part(acc, beam_along((x_te + 0.25, s * yt, WING_FOOT + h), apex, oval(0.06, 0.05, 10), 2), 2)
        add_part(acc, beam_along((x_te + 0.06, yt, WING_FOOT + h), (x_te + 0.06, -yt, WING_FOOT + h),
                                 oval(0.05, 0.05, 10), 2), 2)
        add_part(acc, beam_along(apex, (hx - 0.05, 0, WING_FOOT + h), oval(0.10, 0.10, 12), 2), 2)

    # decals on the main element: ORACLE reading up, upright 17 high up, US flag near the head (canton forward)
    def on_main(h, xr, side):
        c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
        return (x_te + xr * cm, side * (d_half(1 - xr) * cm + 0.012), WING_FOOT + h)
    for side in (1, -1):
        h0, h1 = 3.4, 23.0
        add_part(acc, decal_grid(lambda s, t, side=side, h0=h0, h1=h1: on_main(
            h0 + (h1 - h0) * s, 0.10 + 0.80 * (t if side > 0 else 1 - t), side), region_uv(R_WING_TEXT), 90, 10), 4)
        h0, h1 = 26.6, 28.6
        add_part(acc, decal_grid(lambda s, t, side=side, h0=h0, h1=h1: on_main(
            h0 + (h1 - h0) * t, (0.86 - 0.72 * s) if side > 0 else (0.14 + 0.72 * s), side),
            region_uv(R_WING17), 16, 16), 4)
        h0, h1 = 32.9, 33.95
        add_part(acc, decal_grid(lambda s, t, side=side, h0=h0, h1=h1: on_main(
            h0 + (h1 - h0) * t, 0.90 - 0.80 * s, side), region_uv(R_FLAG), 24, 8), 4)
    # carbon base boom / control fairing along the whole root chord, seated on the mast ball
    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    xa, xb = x_le + 0.10, xf_le - cf + 0.25
    brings = []
    for x in np.linspace(xb, xa, 30):
        q = (x - xb) / (xa - xb)
        wdt = max(2 * wing_root_envelope(min(x, x_le)) * 1.15 + 0.06, 0.16)
        e = min(q, 1 - q) / 0.06
        k = 1.0 if e >= 1 else math.sqrt(max(0.05, 1 - (1 - e) ** 2))
        brings.append([(x, a * k, BOOM_Z0 + (b + 0.5) * (BOOM_Z1 - BOOM_Z0) * (0.6 + 0.4 * k))
                       for a, b in rounded_rect(wdt, 1.0, 24, e=0.5)])
    bv, bf, buv, _ = loft(brings)
    add_part(acc, (bv, bf, buv), 2)
    mx = xb + 0.45                                            # mainsheet block under the aft end of the boom
    add_part(acc, beam_along((mx, 0, BOOM_Z0 + 0.02), (mx, 0, BOOM_Z0 - 0.16), oval(0.12, 0.08, 12), 2), 2)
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
        for h in np.linspace(h0, h1, 20):
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            rings.append([loc((xf_le - cf + a, b, WING_FOOT + h)) for a, b in foil_section(cf, FLAP_T, 32)])
        fv_, ff_, fuv_, _ = loft(rings)
        acc[0].extend(fv_); acc[2].extend(fuv_); acc[1].extend(ff_)
        acc[3].extend(1 if (Matrix.Translation(o) @ rot @ Vector(np.mean([fv_[i] for i in fc], axis=0)))[2]
                      > WING_FOOT + 0.93 * WING_SPAN else 0 for fc in ff_)
        for h in np.arange(math.ceil(h0 / RIB_PITCH) * RIB_PITCH, h1 - 0.15, RIB_PITCH):
            if h - h0 < 0.15:
                continue
            c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
            rv, rf, ruv = rib_band(xf_le - cf, cf, FLAP_T, WING_FOOT + h, 32)
            add_part(acc, ([loc(p) for p in rv], rf, ruv), 3)
        hm = 0.5 * (h0 + h1) + 0.4
        c, cm, x_le, x_te, cf, xf_le = wing_geom(hm)
        xh = xf_le - 0.22 * cf
        yh = naca_y(0.22, FLAP_T) * cf
        horn = beam_along(loc((xh, yh - 0.02, WING_FOOT + hm)), loc((xh + 0.12, yh + 0.22, WING_FOOT + hm)),
                          rounded_rect(0.14, 0.05, 12), 2, taper=lambda t: 1.0 - 0.5 * t)
        add_part(acc, horn, 2)
        rod = beam_along(loc((xh + 0.12, yh + 0.20, WING_FOOT + hm)),
                         loc((x_te + 0.30, d_half(1.0) * cm + 0.05, WING_FOOT + hm)), oval(0.04, 0.04, 10), 2)
        add_part(acc, rod, 2)
        flap = new_obj(f"Mast_Flap_{n}", acc[0], acc[1], acc[2],
                       [mats["flap"], mats["wing_tip"], mats["hardware"], mats["wing_rib"]], acc[3], parent=me_obj)
        flap.matrix_parent_inverse = Matrix.Identity(4)
        flap.location = o
        flap.rotation_mode = 'QUATERNION'
        flap.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d)
    return me_obj


def wing_point(h_local):
    """World position of a point on the wing rotation axis at local height h_local above the pivot."""
    return np.array([PIVOT_X - h_local * math.sin(WING_RAKE), 0.0, PIVOT_Z + h_local * math.cos(WING_RAKE)])


def sprit_z(x):
    return SPRIT_Z0 + (SPRIT_Z1 - SPRIT_Z0) * (x - (POD_X1 - 0.3)) / (SPRIT_TIP_X - (POD_X1 - 0.3))


def build_rig_wires(mats, parent):
    """Heavy PBO standing rigging, forestay to the sprit tip, whisker stays to both bows, martingale, mainsheet tackle,
    under-tramp X-bracing."""
    parts = []
    hound = wing_point(28.0)
    for s in (1, -1):
        parts.append(wire(hound, (SHROUD_X, s * (HULL_Y + 0.44), deck_z(SHROUD_X, 0.44) + 0.15), 0.024))
    parts.append(wire(wing_point(30.5), (SPRIT_TIP_X - 0.10, 0, SPRIT_Z1 + 0.06), 0.020))
    tip = np.array([SPRIT_TIP_X - 0.10, 0, SPRIT_Z1])
    for s in (1, -1):                                         # whisker stays to the bow tips
        parts.append(wire(tip, (X_BOW - 0.45, s * HULL_Y, interp(SHEER, X_BOW - 0.45) - 0.02), 0.014))
    mx = MARTINGALE_X                                         # martingale strut under the sprit and its stays
    mtop = np.array([mx, 0, sprit_z(mx) - 0.10]); mbot = np.array([mx, 0, sprit_z(mx) - 1.05])
    parts.append(beam_along(mtop, mbot, oval(0.12, 0.06, 12), 2))
    parts.append(wire(tip, mbot, 0.016))
    parts.append(wire(mbot, (POD_X1 - 0.6, 0, nacelle_z(POD_X1 - 0.6) - 0.20), 0.016))
    # mainsheet tackle: four parts from the boom block down to the traveler car
    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    bx = PIVOT_X + (xf_le - cf + 0.25 + 0.45)
    car = np.array([REAR_BEAM_X, 0, traveler_z() + 0.12])
    for dy in (-0.05, -0.017, 0.017, 0.05):
        parts.append(wire((bx, dy, PIVOT_Z + BOOM_Z0 - 0.16), car + np.array([0, dy, 0]), 0.008))
    # X-bracing under the trampoline, front beam landings to the opposite rear beam landings
    rz = deck_z(REAR_BEAM_X) - 0.32
    fz = deck_z(FRONT_BEAM_X) - 0.58
    for s in (1, -1):
        parts.append(wire((FRONT_BEAM_X - 0.6, s * (HULL_Y - 0.66), fz), (REAR_BEAM_X + 0.35, -s * (HULL_Y - 0.58), rz),
                          0.016))
    v, f, uv = merge(parts)
    return new_obj("Rig_Wires", v, f, uv, [mats["rigging"]], parent=parent)


def streamlined_body(x_nose, length, radius, y, z, n=18, ring=16):
    rings = []
    for k in range(n):
        s = k / (n - 1)
        r = radius * (teardrop(s) * 0.98 + 0.02)
        rings.append([(x_nose - length * s, y + a, z + b) for a, b in oval(2 * r, 2 * r, ring)])
    v, f, uv, _ = loft(rings)
    return v, f, uv


def build_daggerboard(name, side, mats, parent):
    """Asymmetric L/J board: wide-chord carbon shaft through the case, a continuous radiused elbow (no bulb) and a
    tapered, slightly swept lifting wing pointing inboard with a little dihedral; cambered sections throughout.
    Origin on the case top at deck, local Z = case axis."""
    z_deck = deck_z(BOARD_X, -BOARD_DY)
    y_case = side * (HULL_Y - BOARD_DY)
    tip_dz = BOARD_CORNER_Z - z_deck
    elbow = (side * 0.10, tip_dz)                             # shaft leans slightly outboard at the bottom
    a = math.radians(8)
    arm = 2.9
    tip = (elbow[0] - side * arm * math.cos(a), elbow[1] + arm * math.sin(a))
    path, tang = fillet_path([(0.0, 0.62), elbow, tip], [0.95])
    seg = [0.0]
    for p0, p1 in zip(path[:-1], path[1:]):
        seg.append(seg[-1] + float(np.linalg.norm(p1 - p0)))
    Ltot = seg[-1]
    s_elb = 0.62 - tip_dz - 1.0
    rings, n_tip = [], 7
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
        sweep = -0.55 * q ** 1.3                              # lifting wing sweeps aft toward the tip
        ny, nz = tv[1], -tv[0]
        rings.append([(a_ - chord * 0.45 + sweep, p[0] + b * ny, p[1] + b * nz)
                      for a_, b in cambered_section(chord, th, 0.025 * side, 32)])
    bv, bf, buv, _ = loft(rings)
    hv, hf, huv, _ = beam_along((0, 0, 0.60), (0, 0, 0.74), rounded_rect(1.06, 0.19, 20), 2)   # head cap
    v, f, uv = merge([(bv, bf, buv), (hv, hf, huv)])
    mi = [0] * len(bf) + [1] * len(hf)
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (BOARD_X, y_case, z_deck)
    ob["appendage"] = True
    print(name, "board along the foil %.2f m" % Ltot)
    return ob


def build_rudder(name, side, mats, parent):
    """Slim high-aspect T-foil rudder running through the transom cassette: blade, clean elevator at the tip, a head
    stock in the cassette and a tiller arm forward to the steering tie-bar. Origin on the stock axis at the waterline,
    steering about local Z."""
    span = 3.05
    rings = []
    zc_top = deck_z(X_STERN) + 0.12
    for k in range(30):
        t = k / 29
        c = 0.44 - 0.14 * t ** 1.2
        z = 0.30 - (span + 0.30) * t
        rings.append([(0.25 * c - c + a, b, z) for a, b in foil_section(c, 0.12, 32)])
    bv, bf, buv, _ = loft(rings)
    ez = -span + 0.03
    erings = []
    for k in range(41):
        t = -1 + 2 * k / 40
        c = 0.36 * math.sqrt(max(1 - t ** 8, 0.04))
        erings.append([(0.06 - c * 0.70 - 0.08 * abs(t) ** 1.5 + a, 0.95 * t, ez + b)
                       for a, b in foil_section(c, 0.12, 28)])
    ev, ef, euv, _ = loft(erings)
    jv, jf, juv, _ = beam_along((-0.05, 0, ez + 0.22), (-0.05, 0, ez - 0.02), oval(0.30, 0.07, 16), 4,
                                taper=lambda t: 0.6 + 0.4 * t)                                # blade/elevator fillet
    zh = zc_top + 0.02
    sv, sf, suv, _ = beam_along((0, 0, 0.25), (0, 0, zh + 0.10), oval(0.10, 0.10, 14), 2)        # stock
    cv, cf_, cuv, _ = beam_along((0, 0, zh), (0, 0, zh + 0.12), oval(0.26, 0.22, 18), 2)          # head
    tend = (TIEBAR_X - RUDDER_X, -side * TILLER_DY, deck_z(TIEBAR_X) + 0.30)
    tv_, tf_, tuv, _ = beam_along((0.05, 0, zh + 0.08), tend, rounded_rect(0.09, 0.06, 12), 2,
                                  taper=lambda t: 1.0 - 0.25 * t)                              # tiller arm
    v, f, uv = merge([(bv, bf, buv), (ev, ef, euv), (jv, jf, juv), (sv, sf, suv), (cv, cf_, cuv), (tv_, tf_, tuv)])
    mi = [0] * (len(bf) + len(ef) + len(jf)) + [1] * (len(sf) + len(cf_) + len(tf_))
    ob = new_obj(name, v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=parent)
    ob.location = (RUDDER_X, side * HULL_Y, 0.0)
    ob["appendage"] = True
    return ob


def traveler_z():
    return deck_z(REAR_BEAM_X) + 0.19


def tramp_outer_y(x, drop):
    zk, zs, w, crown, r, a, zt, hd = hull_profile(x)
    u = min(max(drop / hd, 0.0), CHINE_U)
    return HULL_Y - half_width(u, w, a) + 0.005


def d_half(xl, thick=MAIN_T):
    """Half-thickness / chord of the D-section main element at fraction xl from its leading edge."""
    return naca_y(D_CUT * xl, thick) / D_CUT


def d_section(chord, thick=MAIN_T, n=40):
    """Closed D-section ring, leading edge at x = chord, flat trailing face at x = 0 (same convention as foil_section)."""
    pts = []
    half = n // 2
    for k in range(half + 1):                                 # upper surface TE -> LE
        xl = 1 - (0.5 - 0.5 * math.cos(math.pi * k / half))
        pts.append(((1 - xl) * chord, d_half(xl, thick) * chord))
    for k in range(half - 1, 0, -1):                          # lower surface LE -> TE
        xl = 1 - (0.5 - 0.5 * math.cos(math.pi * k / half))
        pts.append(((1 - xl) * chord, -d_half(xl, thick) * chord))
    pts.append((0.0, -d_half(1.0, thick) * chord))
    return pts


def flap_hinge_x(h):
    c, cm, x_le, x_te, cf, xf_le = wing_geom(h)
    return xf_le - 0.10 * cf


def wing_root_envelope(x):
    """Half-thickness of the wing root (main element, slot or flap) at local x, for the base boom fairing."""
    c, cm, x_le, x_te, cf, xf_le = wing_geom(0.0)
    if x >= x_te:
        return d_half((x_le - x) / cm) * cm
    if x <= xf_le:
        return naca_y((xf_le - x) / cf, FLAP_T) * cf
    return 0.5 * (d_half(1.0) * cm + naca_y(0.0, FLAP_T))


def cambered_section(chord, thick, camber, n=32, p=0.40):
    """NACA 4-digit style cambered section, leading edge at x = chord, trailing edge at 0. camber is signed (b side)."""
    pts = []
    m = abs(camber); sg = math.copysign(1.0, camber) if camber else 1.0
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


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    make_textures()
    mats = {
        "livery": carbon_material("Hull_Livery", (0.01, 0.01, 0.012), (275.0, 55.0)),
        "bow": material("Bow_Red", (0.70, 0.02, 0.03), 0.2, coat=1.0),
        "deck": material("Deck_NonSkid", (0.07, 0.07, 0.075), 0.85),
        "cockpit": material("Cockpit_Carbon", (0.04, 0.04, 0.045), 0.45, 0.3),
        "hardware": material("Hardware_Carbon", (0.05, 0.05, 0.06), 0.35, 0.5),
        "net": image_material("Trampoline_Net", NET_PNG, 0.9),
        "foil": material("Foil_Carbon", (0.03, 0.03, 0.035), 0.25, 0.3, coat=0.5),
        "wing": material("Wing_Film", (0.018, 0.018, 0.022), 0.70),
        "flap": material("Flap_Film", (0.03, 0.03, 0.036), 0.55, alpha=0.88),
        "wing_rib": material("Wing_Rib", (0.075, 0.075, 0.08), 0.30, 0.4),
        "wing_tip": material("Wing_Tip", (0.70, 0.02, 0.03), 0.3),
        "decal": image_material("Livery_Decals", DECAL_PNG, 0.25, coat=1.0),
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
                      ("Foil_Carbon", (0.55, 0.42, 0.40)), ("Hardware_Carbon", (0.30, 0.32, 0.36))):
        m = bpy.data.materials[name]
        bc = m.node_tree.nodes["Principled BSDF"].inputs["Base Color"]
        for ln in list(bc.links):
            m.node_tree.links.remove(ln)
        bc.default_value = (*rgb, 1.0)
        m.node_tree.nodes["Principled BSDF"].inputs["Coat Weight"].default_value = 0.0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
