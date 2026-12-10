"""Procedural Corsair F-27 folding trimaran (Ian Farrier design), bpy. 1 unit = 1 m, +X bow, -X stern,
+Y port, Z = 0 waterline.

Run:  blender -b --python scripts/boat-pipeline/build_corsair-f27.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_corsair-f27.py
Writes build/corsair-f27.blend (full boat), build/corsair-f27_hull.blend (rig removed, clay colours, for the
diagnostic render sheet) and assets/corsair-f27.glb (+Y up), copied to assets/models/boats/corsair-f27/.

Sources: LOA 8.25 m, LWL 8.0 m, beam 5.82 m open / ~2.5 m folded, draft 0.36 / 1.50 m, ~1,180 kg
(boats.com Perry design review, multihulls-world.com, goodoldboat.com saildata, Wikipedia "F-27 Sport Cruiser").
Rig I 10.03, J 3.10, P 10.03, E 3.79 m (goodoldboat). Folding: amas swing in and roll onto their sides in the
water beside the main hull, the akas standing up (smalltridesign.com folding-systems article). Shape from
Commons photos in refs/corsair-f27/ (Ahunt, CC0).

Folding: each ama, its two akas, its trampoline and its folding struts hang under Pivot_Fold_Port / _Stbd, an
empty whose local X runs fore-aft. The real fold is a 4-bar linkage (aka + folding strut); as one rigid motion
it equals a rotation about a line just inboard of each ama deck, which is where the pivot sits. Rotating it about
local X by -90 deg (port) / +90 deg (stbd) brings the ama in alongside the hull on its side, bottom inboard, with
the akas standing up as in the folded stern photo.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "corsair-f27"
N_HALF = 56
N_STATIONS = 72

# ---------------------------------------------------------------- principal dimensions
BEAM_OA = 5.82
AMA_Y = 2.655                     # ama centreline (port +, stbd -); AMA_Y + ama half-beam = 5.82 / 2
X_TRANSOM, X_STEM = -4.05, 4.12

# main hull: narrow V-bottom with a hard flare knuckle and wide flared topsides (folded amas tuck under them)
MAIN = dict(
    x0=X_TRANSOM, x1=X_STEM,
    keel=[(-4.05, -0.03), (-3.2, -0.17), (-2.0, -0.29), (-0.6, -0.355), (0.6, -0.36), (1.8, -0.31),
          (2.8, -0.20), (3.5, -0.07), (3.85, 0.06), (4.0, 0.25), (4.08, 0.60), (4.12, 1.02)],
    sheer=[(-4.05, 0.88), (-3.0, 0.88), (-2.45, 0.87), (-1.0, 0.90), (0.5, 0.95), (2.0, 1.00), (3.3, 1.05), (4.12, 1.10)],
    wd=[(-4.05, 0.92), (-3.0, 1.03), (-1.6, 1.09), (-0.2, 1.11), (1.0, 1.08), (2.2, 0.92), (3.1, 0.64),
        (3.7, 0.36), (4.0, 0.16), (4.12, 0.025)],
    wk=[(-4.05, 0.56), (-3.0, 0.60), (-1.5, 0.62), (0.0, 0.62), (1.2, 0.58), (2.3, 0.45), (3.1, 0.28),
        (3.7, 0.14), (4.0, 0.06), (4.12, 0.02)],
    zkn=[(-4.05, 0.26), (-1.0, 0.30), (1.5, 0.32), (3.0, 0.40), (3.8, 0.55), (4.12, 0.75)],
    wb=[(-4.05, 0.42), (-2.5, 0.47), (-0.5, 0.50), (1.0, 0.47), (2.2, 0.35), (3.0, 0.20), (3.6, 0.09),
        (4.0, 0.03), (4.12, 0.012)],
    dead=[(-4.05, 10.0), (-1.0, 16.0), (1.5, 22.0), (3.0, 32.0), (4.12, 45.0)],
    crown=0.035)

AMA = dict(                        # slim low-freeboard needles: fine raked bow, tapered tail aft of the aft aka
    x0=-3.55, x1=4.05,
    keel=[(-3.55, 0.34), (-3.0, 0.16), (-2.2, 0.04), (-1.0, -0.02), (0.4, -0.03), (1.6, -0.02), (2.4, 0.01),
          (3.0, 0.08), (3.5, 0.28), (3.8, 0.43), (4.05, 0.57)],
    sheer=[(-3.55, 0.50), (-2.0, 0.54), (0.0, 0.57), (2.0, 0.60), (4.05, 0.63)],
    wd=[(-3.55, 0.05), (-3.0, 0.13), (-2.2, 0.21), (-1.0, 0.25), (0.6, 0.255), (1.8, 0.235), (2.8, 0.17),
        (3.5, 0.09), (3.85, 0.04), (4.05, 0.012)],
    wb=[(-3.55, 0.03), (-3.0, 0.08), (-2.0, 0.14), (-0.5, 0.16), (1.2, 0.15), (2.4, 0.10), (3.2, 0.05),
        (3.7, 0.02), (4.05, 0.006)],
    dead=[(-3.55, 20.0), (-1.0, 24.0), (1.5, 30.0), (3.0, 40.0), (4.05, 50.0)],
    rb=0.11, crown=0.02)

# akas: x where they leave the main hull and where they land on the ama; chord at hull and ama ends
FWD_AKA = dict(x_hull=2.00, x_ama=2.05, chord=(0.28, 0.30))
AFT_AKA = dict(x_hull=-1.35, x_ama=-1.95, chord=(0.28, 0.30))
AKA_T = 0.12                      # aka thickness (oval section)
TROUGH_D = AKA_T + 0.01           # depth of the deck troughs the aka inner ends sit in
AKA_Y_IN = 0.74                   # inner end of the akas (in the trough)
AMA_TROUGH = 0.07                 # socket depth in the ama deck for the aka outer ends

COCKPIT = dict(xa=-2.45, xf=-0.72, wc=0.60, depth=0.42)   # aft cabin / raised stern deck behind it
CABIN = dict(xa=-0.72, xf=2.95)
TRAV_X = -2.62                    # flush mainsheet traveller across the aft deck
MAST_X = 1.62
MAST_LEN = 11.0
MAST_RAKE = math.radians(1.5)
HOUNDS = 10.06                    # forestay / shroud height up the mast
BOOM_GZ = 0.46                    # gooseneck height above the step
BOOM_LEN = 3.95
BOARD_X = 1.12
NET_TILE = 0.16                   # trampoline mesh texture repeat (m): 4 x 4 holes, ~4 cm pitch


def interp(table, x):
    xs, ys = zip(*table)
    xs, ys = np.array(xs, float), np.array(ys, float)
    x = float(np.clip(x, xs[0], xs[-1]))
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


def smooth01(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- mesh helpers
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


def empty(name, parent, loc, rot=(0, 0, 0)):
    ob = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = parent; ob.location = loc; ob.rotation_euler = rot
    ob.empty_display_size = 0.25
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


class Parts:
    """Accumulates lofted pieces into one mesh with per-face material indices."""
    def __init__(self):
        self.v, self.f, self.uv, self.mi = [], [], [], []

    def add(self, piece, mat=0, face_mat=None):
        v, f, uv, fv = piece
        off = len(self.v)
        self.v += list(v); self.uv += list(uv)
        self.f += [tuple(i + off for i in face) for face in f]
        self.mi += [face_mat(j) for j in fv] if face_mat else [mat] * len(f)

    def obj(self, name, mats, parent, smooth=True):
        return new_obj(name, self.v, self.f, self.uv, mats, self.mi, smooth=smooth, parent=parent)


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def net_material(name):
    """Charcoal-grey open-weave trampoline mesh: tiled RGBA texture, strands opaque, holes 30 % (alpha wired straight to
    the BSDF, so it exports as BLEND): up close the weave reads, far off the net mips to a visible grey sheet instead of
    vanishing the way the old 64 px black alpha-cut mesh did."""
    import tempfile
    N, P, Wd = 128, 32, 11                                       # 4 x 4 holes per tile, strands ~1/3 of the pitch
    img = bpy.data.images.new("net_weave", N, N, alpha=True)
    px = []
    for j in range(N):
        for i in range(N):
            di, dj = min(i % P, P - i % P), min(j % P, P - j % P)        # distance to the nearest strand centre
            si = min(1.0, max(0.0, (Wd / 2 + 0.5 - di)))
            sj = min(1.0, max(0.0, (Wd / 2 + 0.5 - dj)))
            on = max(si, sj)
            knot = si * sj                                               # strand crossings a touch lighter
            c = 0.075 + 0.05 * knot + 0.02 * on
            px += [c, c, c * 1.06, 0.30 + 0.70 * on]
    img.pixels = px
    path = os.path.join(tempfile.gettempdir(), "net_weave.png")
    img.filepath_raw = path; img.file_format = 'PNG'; img.save()
    img.pack()
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.85
    tex = nt.nodes.new("ShaderNodeTexImage"); tex.image = img; tex.interpolation = 'Linear'
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    m.diffuse_color = (0.09, 0.09, 0.1, 1.0)
    m.use_backface_culling = False
    try:
        m.surface_render_method = 'BLENDED'
    except Exception:
        pass
    return m


def net_edge(name, pts, mats, piv):
    """Bolt rope round a net's edge (light-grey webbing), so the net's outline reads against the water."""
    v, f, uv, mi = polytube(pts, r=0.016, n=8)
    new_obj(name, v, f, uv, [mats["webbing"]], [0] * len(f), parent=piv)


def foil_section(chord, thick, n=28):
    """NACA 00xx, leading edge at +0.4 chord, trailing edge at -0.6 chord (a = chordwise, b = thickness)."""
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        xc = 0.5 * (1 + math.cos(a))
        yt = 5 * thick * (0.2969 * math.sqrt(xc) - 0.126 * xc - 0.3516 * xc**2 + 0.2843 * xc**3 - 0.1036 * xc**4)
        pts.append((xc * chord - 0.6 * chord, math.copysign(yt * chord, math.sin(a))))
    return pts


def superellipse(w, h, e=2 / 5.0, n=24):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        pts.append((w / 2 * math.copysign(abs(c) ** e, c), h / 2 * math.copysign(abs(s) ** e, s)))
    return pts


def circle(r, n=10):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def sweep_section(path, sections, chord_axis=(1, 0, 0), cap_start=True, cap_end=True):
    """Arbitrary 2D sections (a along chord_axis, b along the normal) swept along a polyline."""
    X = np.array(chord_axis, float)
    path = [np.array(p, float) for p in path]
    rings = []
    for i, p in enumerate(path):
        t = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
        t /= np.linalg.norm(t)
        x = X - np.dot(X, t) * t; x /= np.linalg.norm(x)
        nrm = np.cross(x, t); nrm /= np.linalg.norm(nrm)
        rings.append([tuple(p + x * a + nrm * b) for a, b in sections[i]])
    return loft(rings, cap_start=cap_start, cap_end=cap_end)


def sweep(path, chords, thick, chord_axis=(1, 0, 0), cap_start=True, cap_end=True, n=28):
    return sweep_section(path, [foil_section(c, thick, n) for c in chords], chord_axis, cap_start, cap_end)


def tube(p0, p1, r=0.006, n=8):
    """Round rod between two points (wire, tube)."""
    p0, p1 = np.array(p0, float), np.array(p1, float)
    d = p1 - p0; d /= np.linalg.norm(d)
    up = np.array([0, 0, 1.0]) if abs(d[2]) < 0.9 else np.array([1.0, 0, 0])
    s = np.cross(up, d); s /= np.linalg.norm(s); u = np.cross(d, s)
    rings = [[tuple(p + s * a + u * b) for a, b in circle(r, n)] for p in (p0, p1)]
    return loft(rings)


def polytube(pts, r=0.012, n=10):
    out = Parts()
    for a, b in zip(pts[:-1], pts[1:]):
        out.add(tube(a, b, r, n))
    for p in pts:                                     # small joint balls hide the mitre gaps
        out.add(box(p, (2.2 * r, 2.2 * r, 2.2 * r)))
    return out.v, out.f, out.uv, [0] * len(out.f)


def box(c, size, e=2 / 6.0):
    """Rounded box (superellipse prism) centred on c, size (sx, sy, sz)."""
    sx, sy, sz = size
    sec = superellipse(sx, sy, e, 16)
    rings = [[(c[0] + a, c[1] + b, c[2] + z) for a, b in sec] for z in (-sz / 2, sz / 2)]
    return loft(rings)


def winch(c, r=0.075, h=0.13):
    """Self-tailing winch: flared base, drum, tailer crown (vertical axis at c)."""
    prof = [(r * 1.25, 0.0), (r * 1.15, 0.02), (r * 0.92, 0.03), (r * 0.88, h * 0.70),
            (r * 1.05, h * 0.78), (r * 1.02, h * 0.92), (r * 0.55, h)]
    rings = [[(c[0] + a, c[1] + b, c[2] + z) for a, b in circle(rr, 20)] for rr, z in prof]
    return loft(rings)


def bezier(p0, p1, p2, p3, t):
    p0, p1, p2, p3 = (np.array(p, float) for p in (p0, p1, p2, p3))
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3


# ---------------------------------------------------------------- hull sections
def fillet_polyline(pts, radii, seg=6):
    """Round interior corners of a 2D polyline. radii[i] applies to pts[i] (ends ignored)."""
    out = [np.array(pts[0], float)]
    for i in range(1, len(pts) - 1):
        a, b, c = (np.array(p, float) for p in (pts[i - 1], pts[i], pts[i + 1]))
        r = radii[i]
        u1, u2 = (a - b), (c - b)
        l1, l2 = np.linalg.norm(u1), np.linalg.norm(u2)
        if r <= 0 or l1 < 1e-6 or l2 < 1e-6:
            out.append(b); continue
        u1, u2 = u1 / l1, u2 / l2
        ang = math.acos(float(np.clip(np.dot(u1, u2), -1, 1)))
        if ang > math.pi - 1e-3:
            out.append(b); continue
        d = min(r / math.tan(ang / 2), 0.45 * l1, 0.45 * l2)
        p1, p2 = b + u1 * d, b + u2 * d
        for k in range(seg + 1):
            t = k / seg
            out.append((1 - t) ** 2 * p1 + 2 * (1 - t) * t * b + t ** 2 * p2)
    out.append(np.array(pts[-1], float))
    return out


def resample(poly, n, force=(), k_fixed=0):
    """Arc-length resample; each arc length in force replaces the nearest target (keeps a waterline row)."""
    poly = np.array(poly)
    seg = np.linalg.norm(np.diff(poly, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    targets = s[-1] * np.linspace(0, 1, n)
    if force and k_fixed and 0 < force[0] < s[-1]:
        # fixed row index for the waterline so the boot line runs along one mesh row
        targets[:k_fixed + 1] = np.linspace(0, force[0], k_fixed + 1)
        targets[k_fixed:] = np.linspace(force[0], s[-1], n - k_fixed)
    out = np.empty((n, 2))
    for k, st in enumerate(targets):
        i = int(np.clip(np.searchsorted(s, st) - 1, 0, len(seg) - 1))
        f = 0 if seg[i] == 0 else (st - s[i]) / seg[i]
        out[k] = poly[i] + (poly[i + 1] - poly[i]) * f
    return out, targets / s[-1]


def index_frac(tf, frac):
    """Map an arc fraction to the index-fraction used by the deck flags (k/(N-1) > result + 0.01)."""
    kd = int(np.argmax(tf > frac + 0.004)) if np.any(tf > frac + 0.004) else len(tf)
    return (kd - 0.5) / (len(tf) - 1) - 0.01


WL_BOOT = 0.045                   # antifouling / boot line height


def waterline_arc(poly, zw=WL_BOOT):
    arr = np.array(poly)
    seglen = np.linalg.norm(np.diff(arr, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seglen)])
    for i in range(len(arr) - 1):
        z0, z1 = arr[i][1], arr[i + 1][1]
        if (z0 - zw) * (z1 - zw) <= 0 and z1 != z0:
            return [s[i] + (zw - z0) / (z1 - z0) * seglen[i]]
    return []


def arc_frac(poly, idx_point):
    arr = np.array(poly)
    seglen = np.linalg.norm(np.diff(arr, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seglen)])
    return s[idx_point] / s[-1]


def trough_depth(x):
    """Deck troughs where the aka inner ends sit (main hull). Returns depth (0 outside)."""
    d = 0.0
    for A in (FWD_AKA, AFT_AKA):
        hc = A["chord"][0] / 2 + 0.03
        e = abs(x - A["x_hull"]) - hc
        d = max(d, TROUGH_D * (1.0 - smooth01(e / 0.012)) if e > 0 else TROUGH_D)
    return d


def cockpit_depth(x):
    C = COCKPIT
    if x < C["xa"] - 0.01 or x > C["xf"] + 0.01:
        return None
    ramp = 0.06
    t = min((x - C["xa"]) / ramp, (C["xf"] - x) / ramp)
    return C["depth"] * smooth01(t)


def main_half(x):
    """Main hull half-section (y, z) keel -> bilge -> knuckle -> flared topside -> deck (trough / cockpit) ->
    centreline, and the arc fraction where the deck begins."""
    H = MAIN
    zk, zs = interp(H["keel"], x), interp(H["sheer"], x)
    wd = max(interp(H["wd"], x), 0.012)
    wk = min(max(interp(H["wk"], x), 0.010), wd * 0.95)
    wb = min(max(interp(H["wb"], x), 0.008), wk * 0.92)
    zkn = interp(H["zkn"], x)
    depth = max(zs - zk, 0.02)
    zkn = min(max(zkn, zk + depth * 0.25), zk + depth * 0.75)
    dead = math.radians(interp(H["dead"], x))
    zb = min(zk + wb * math.tan(dead), zk + (zkn - zk) * 0.55)
    edge = min(0.035, wd * 0.2, depth * 0.05)
    d = trough_depth(x) if wd > AKA_Y_IN + 0.15 else 0.0
    cd = cockpit_depth(x)
    pts = [(0.0, zk), (wb, zb), (wk, zkn), (wd, zs - d - edge), (wd - edge, zs - d)]
    rad = [0, min(0.10, wb * 0.8), 0.05, edge * 0.8, edge * 0.8]
    i_deck = 4
    wc = COCKPIT["wc"]
    if cd is not None:
        pts += [(wc, zs - d), (wc, zs - cd), (0.0, zs - cd)]
        rad += [0.012, 0.03, 0]
    else:
        if d > 0.001:
            pts += [(AKA_Y_IN, zs - d), (AKA_Y_IN - 0.012, zs)]
            rad += [0.01, 0.01]
        pts += [(0.0, zs + H["crown"] * min(1.0, wd))]
        rad += [0]
    poly = fillet_polyline(pts, rad, seg=6)
    # index of the deck-start corner in the filleted polyline
    k = 0; idx = 0
    for i in range(len(pts)):
        if i == i_deck:
            idx = k; break
        k += 1 if (rad[i] <= 0 or i == 0) else 7
    frac = arc_frac(poly, min(idx, len(poly) - 1))
    out, tf = resample(poly, N_HALF, waterline_arc(poly), k_fixed=14)
    return out, index_frac(tf, frac)


def ama_trough_depth(x):
    """Sockets in the ama deck where the aka outer ends land."""
    d = 0.0
    for A in (FWD_AKA, AFT_AKA):
        hc = A["chord"][1] / 2 + 0.03
        e = abs(x - A["x_ama"]) - hc
        d = max(d, AMA_TROUGH * (1.0 - smooth01(e / 0.012)) if e > 0 else AMA_TROUGH)
    return d


def ama_half(x, inboard):
    H = AMA
    zk, zs = interp(H["keel"], x), interp(H["sheer"], x)
    wd, wb = max(interp(H["wd"], x), 0.010), max(interp(H["wb"], x), 0.006)
    wb = min(wb, wd * 0.85)
    dead = math.radians(interp(H["dead"], x))
    depth = max(zs - zk, 0.02)
    zb = min(zk + wb * math.tan(dead), zk + depth * 0.45)
    edge = min(0.03, wd * 0.2, depth * 0.06)
    crown = H["crown"] * min(1.0, wd / 0.35)
    d = ama_trough_depth(x) if wd > 0.14 else 0.0
    rb = min(H["rb"], depth * 0.35, wb * 0.9)
    if inboard:
        pts = [(0.0, zk), (wb, zb), (wd, zs - d - edge), (wd - edge * 0.8, zs - d), (0.0, zs - d + crown * (d < 1e-3))]
        rad = [0, rb, edge * 0.8, edge * 0.8, 0]
    else:
        pts = [(0.0, zk), (wb, zb), (wd, zs - edge), (wd - edge * 0.8, zs)]
        rad = [0, rb, edge * 0.8, edge * 0.8]
        if d > 1e-3:
            pts += [(0.09, zs), (0.075, zs - d), (0.0, zs - d)]
            rad += [0.01, 0.01, 0]
        else:
            pts += [(0.0, zs + crown)]
            rad += [0]
    poly = fillet_polyline(pts, rad, seg=6)
    arr = np.array(poly)
    i_deck = int(np.argmax(arr[:, 1] >= zs - d - 1e-6))
    frac = arc_frac(poly, i_deck)
    out, tf = resample(poly, N_HALF, waterline_arc(poly), k_fixed=11)
    return out, index_frac(tf, frac)


def ama_ring(x, side):
    yc = side * AMA_Y
    hi, fi = ama_half(x, True)
    ho, fo = ama_half(x, False)
    ring = [(x, yc - side * y, z) for y, z in hi]            # keel -> inboard topside -> deck centre
    ring += [(x, yc + side * y, z) for y, z in ho[-2:0:-1]]   # deck centre -> outboard topside -> keel
    ws = 0.62 * max(interp(AMA["wd"], x), 0.01)               # tan non-skid strip, white deck edges
    fl_i = [k / (N_HALF - 1) > fi + 0.01 and hi[k][0] < ws for k in range(N_HALF)]
    fl_o = [k / (N_HALF - 1) > fo + 0.01 and ho[k][0] < ws for k in range(N_HALF)]
    return ring, fl_i + fl_o[-2:0:-1]


def ama_extra_stations():
    ex = []
    for A in (FWD_AKA, AFT_AKA):
        hc = A["chord"][1] / 2 + 0.03
        for e in (A["x_ama"] - hc, A["x_ama"] + hc):
            ex += [e - 0.03, e - 0.012, e - 0.004, e, e + 0.004, e + 0.012, e + 0.03]
    return ex


def ring_from_half(x, half, frac, yc):
    ring = [(x, yc + y, z) for y, z in half]
    ring += [(x, yc - y, z) for y, z in half[-2:0:-1]]
    flags = [k / (N_HALF - 1) > frac + 0.01 for k in range(N_HALF)]
    flags += flags[-2:0:-1]
    return ring, flags


def stations(x0, x1, extra=()):
    t = np.linspace(0, 1, N_STATIONS)
    s = t - 0.10 * np.sin(2 * math.pi * t) / (2 * math.pi) * 2.2   # denser at both ends
    s = (s - s.min()) / (s.max() - s.min())
    xs = list(x0 + (x1 - x0) * s)
    xs += [e for e in extra if x0 < e < x1]
    xs = sorted(xs)
    out = [xs[0]]
    for x in xs[1:]:
        if x - out[-1] > 0.003:
            out.append(x)
    return out


def hull_mesh(ring_fn, x0, x1, extra=()):
    """Loft a hull; material 0 topsides, 1 deck, 2 antifouling below the boot line."""
    xs = stations(x0, x1, extra)
    rings, flag_rows = [], []
    for x in xs:
        r, flags = ring_fn(float(x))
        rings.append(r); flag_rows.append(flags)
    v, f, uv, fv = loft(rings, u_vals=[(x - x0) / (x1 - x0) for x in xs])
    n = len(rings[0])
    mi = []
    for face, j in zip(f, fv):
        if j < 0:
            mi.append(0); continue
        i = face[0] // n
        fl = flag_rows[i]
        if fl[j] and fl[(j + 1) % n]:
            mi.append(1)
        elif max(v[k][2] for k in face) < WL_BOOT + 0.002:
            mi.append(2)
        else:
            mi.append(0)
    return v, f, uv, mi


def main_extra_stations():
    ex = []
    for A in (FWD_AKA, AFT_AKA):
        hc = A["chord"][0] / 2 + 0.03
        for e in (A["x_hull"] - hc, A["x_hull"] + hc):
            ex += [e - 0.03, e - 0.012, e - 0.004, e, e + 0.004, e + 0.012, e + 0.03]
    for e in (COCKPIT["xa"], COCKPIT["xf"]):
        ex += [e - 0.02, e, e + 0.02, e + 0.04, e + 0.06, e + 0.09]
    ex += [COCKPIT["xf"] - 0.02, COCKPIT["xf"] - 0.04, COCKPIT["xf"] - 0.06, COCKPIT["xf"] - 0.09]
    return ex


def main_deck_z(x, y=0.0):
    zs = interp(MAIN["sheer"], x)
    cd = cockpit_depth(x)
    if cd is not None and abs(y) < COCKPIT["wc"]:
        return zs - cd
    return zs + MAIN["crown"] * min(1.0, interp(MAIN["wd"], x)) * (1 - min(1.0, abs(y) / max(interp(MAIN["wd"], x), 0.05)))


def ama_deck_z(x):
    return interp(AMA["sheer"], x) + AMA["crown"] * min(1.0, interp(AMA["wd"], x) / 0.35)


def cabin_profile(x):
    """Coachroof half-width and centreline roof height (absolute z) at x, or None outside the cabin.
    Low and crowned: about 0.46 m above the deck aft, easing down into the foredeck at CABIN xf."""
    C = CABIN
    if x < C["xa"] or x > C["xf"]:
        return None
    t = (x - C["xa"]) / (C["xf"] - C["xa"])              # 0 aft, 1 fwd
    hw = 0.68 - 0.10 * t - 0.30 * smooth01((t - 0.45) / 0.55)
    h = 0.40 - 0.05 * t - 0.35 * smooth01((t - 0.30) / 0.70) ** 1.3
    zb = main_deck_z(x) - 0.06
    return max(hw, 0.12), zb + 0.06 + max(h, 0.0) + CABIN_CROWN


CABIN_CROWN = 0.06


def cabin_roof_z(x, y):
    """Roof surface height at (x, y): centreline height less the crown towards the roof edges."""
    hw, zr = cabin_profile(x)
    a = min(abs(y) / (hw * 0.9), 1.0)
    return zr - CABIN_CROWN * a * a


# ---------------------------------------------------------------- platform
def build_main_hull(mats, parent):
    p = Parts()
    v, f, uv, mi = hull_mesh(lambda x: ring_from_half(x, *main_half(x), 0.0), MAIN["x0"], MAIN["x1"],
                             main_extra_stations())
    p.v, p.f, p.uv, p.mi = list(v), list(f), list(uv), list(mi)
    # coachroof: soft-cornered trapezoid sections, window band on the sides, roof deck colour
    C = CABIN
    xs = np.linspace(C["xa"], C["xf"], 34)
    rings = []
    for x in xs:
        hw, zr = cabin_profile(float(x))
        zb = main_deck_z(float(x)) - 0.06
        h = max(zr - CABIN_CROWN - zb, 0.03)
        sec = []
        for a, b in superellipse(2.0, 2.0, 2 / 6.0, 40):   # unit square-ish, then shape
            yy = a * hw * (1.0 - 0.10 * max(b, 0))           # sides lean in (tumblehome)
            zz = zb + (b + 1) / 2 * h
            if b > 0:
                zz += CABIN_CROWN * (1 - a * a) * b ** 4     # crowned roof
            else:
                zz = zb + (b + 1) / 2 * 0.02
            sec.append((float(x), yy, zz))
        rings.append(sec)
    cv, cf, cuv, cfv = loft(rings)
    base = len(p.v)
    p.v += cv; p.uv += cuv
    p.f += [tuple(i + base for i in face) for face in cf]
    for face in cf:
        zs = [cv[i][2] for i in face]; xs_ = [cv[i][0] for i in face]
        zc, xc = sum(zs) / len(zs), sum(xs_) / len(xs_)
        pr = cabin_profile(min(max(xc, C["xa"]), C["xf"]))
        zb = main_deck_z(xc) - 0.06
        hside = max(pr[1] - CABIN_CROWN - zb, 0.03)
        rel = (zc - zb) / hside
        yy = max(abs(cv[i][1]) for i in face)
        if rel > 0.93 or (yy < pr[0] * 0.55):
            p.mi.append(1)                                   # roof (non-skid)
        elif 0.36 < rel < 0.80 and -0.42 < xc < 2.15 and hside > 0.20:
            p.mi.append(3)                                   # swept window band (tapers with the roof)
        else:
            p.mi.append(0)
    # companionway: sliding hatch on the roof and a dark washboard on the aft face
    xa = C["xa"]
    zr = cabin_profile(xa + 0.01)[1]
    p.add(box((xa + 0.42, 0.0, zr + 0.025), (0.80, 0.62, 0.05)), mat=0)
    p.add(box((xa - 0.005, 0.0, (zr + main_deck_z(xa + 0.1)) / 2 - 0.05), (0.03, 0.46, zr - main_deck_z(xa + 0.1) - 0.12)), mat=3)
    # forward hatch, low on the front of the coachroof (tinted)
    xh = 2.30
    p.add(box((xh, 0.0, cabin_roof_z(xh, 0.0) + 0.005), (0.44, 0.44, 0.03), 2 / 8.0), mat=3)
    # daggerboard slot cap on the roof
    p.add(box((BOARD_X, 0.0, cabin_profile(BOARD_X)[1] + 0.012), (0.48, 0.10, 0.03)), mat=4)
    # flush mainsheet traveller track across the raised aft deck, end stops, and the aft cabin hatch
    zt = interp(MAIN["sheer"], TRAV_X)
    wt = interp(MAIN["wd"], TRAV_X) - 0.22
    p.add(box((TRAV_X, 0.0, zt + 0.010), (0.045, 2 * wt, 0.02)), mat=4)
    for s_ in (1, -1):
        p.add(box((TRAV_X, s_ * wt, zt + 0.02), (0.06, 0.03, 0.04)), mat=4)
    wc = COCKPIT["wc"]
    xab = COCKPIT["xa"]
    zsole = interp(MAIN["sheer"], xab + 0.2) - COCKPIT["depth"]
    p.add(box((xab + 0.012, 0.0, zsole + 0.24), (0.02, 0.50, 0.30), 2 / 8.0), mat=3)
    # cockpit coaming lips along the side decks and a cockpit sole grating line
    for s in (1, -1):
        for x0, x1 in ((COCKPIT["xa"] + 0.05, COCKPIT["xf"] - 0.05),):
            p.add(box(((x0 + x1) / 2, s * (wc + 0.03), interp(MAIN["sheer"], (x0 + x1) / 2) + 0.03),
                      (x1 - x0, 0.04, 0.06), 2 / 4.0), mat=0)
    # winches: primaries on the coamings beside the cabin, halyard winches on the roof aft
    for sgn in (1, -1):
        xw = COCKPIT["xf"] - 0.38
        p.add(winch((xw, sgn * (wc + 0.14), interp(MAIN["sheer"], xw) + 0.005)), mat=4)
        xr = C["xa"] + 0.22
        p.add(winch((xr, sgn * 0.46, cabin_roof_z(xr, 0.46) - 0.005), r=0.055, h=0.10), mat=4)
        # jib sheet tracks along the side decks with a car each
        x0, x1 = -0.25, 0.85
        yt = 0.86
        zt0, zt1 = main_deck_z(x0, yt), main_deck_z(x1, yt)
        p.add(box(((x0 + x1) / 2, sgn * yt, (zt0 + zt1) / 2 + 0.012), (x1 - x0, 0.035, 0.024)), mat=4)
        p.add(box((0.30, sgn * yt, main_deck_z(0.30, yt) + 0.035), (0.10, 0.05, 0.03)), mat=4)
        # mainsheet/halyard clutches on the roof ahead of the halyard winches
        p.add(box((xr + 0.20, sgn * 0.30, cabin_roof_z(xr + 0.20, 0.30) + 0.015), (0.12, 0.16, 0.04)), mat=4)
    # stemhead fitting and transom gudgeons
    p.add(box((X_STEM - 0.06, 0.0, interp(MAIN["sheer"], X_STEM) + 0.03), (0.16, 0.05, 0.06)), mat=4)
    return p.obj("Hull", [mats["livery"], mats["deck"], mats["antifoul"], mats["glass"], mats["metal"]], parent)


def build_pulpits(mats, parent):
    p = Parts()
    r = 0.014
    # bow pulpit: legs from the foredeck, rail ~0.55 m above deck, open at the front for the forestay
    xb = 3.42
    zr = main_deck_z(3.6) + 0.55
    legs = []
    for s in (1, -1):
        w = interp(MAIN["wd"], xb) - 0.07
        foot = (xb, s * w, main_deck_z(xb, w))
        top = (xb + 0.02, s * (w - 0.04), zr)
        fwd = (3.92, s * 0.10, zr + 0.02)
        ffoot = (3.98, s * 0.07, main_deck_z(3.98, 0.07))
        p.add(polytube([foot, top, fwd, ffoot], r))
        legs.append(top)
    # pushpit: one rail across the stern on two legs each side
    za = interp(MAIN["sheer"], -3.9) + 0.60
    rail = []
    for s in (1, -1):
        wq = interp(MAIN["wd"], -3.30) - 0.08
        wt = interp(MAIN["wd"], -3.95) - 0.10
        p.add(polytube([(-3.30, s * wq, interp(MAIN["sheer"], -3.30)), (-3.40, s * wq, za)], r))
        p.add(polytube([(-3.97, s * wt, interp(MAIN["sheer"], -3.97)), (-3.92, s * wt, za)], r))
        rail.append([(-3.40, s * wq, za), (-3.92, s * wt, za)])
    p.add(polytube([rail[0][0], rail[0][1], (-3.92, 0.32, za), ], r))
    p.add(polytube([rail[1][0], rail[1][1], (-3.92, -0.32, za)], r))
    for s in (1, -1):                                         # solar panel brackets on the aft rail
        p.add(tube((-3.92, s * 0.30, za), (-3.74, s * 0.30, za + 0.03), 0.010, 8))
    p.add(box((-3.80, 0.0, za + 0.045), (0.30, 0.66, 0.022), 2 / 10.0), mat=1)
    return p.obj("Pulpits", [mats["metal"], mats["glass"]], parent)


def fold_axis(side):
    """Fold pivot: the Farrier linkage (aka + folding strut, a 4-bar) moves each ama in and turns it about
    90 deg, bottom towards the main hull, akas standing up. As one rigid motion that equals a rotation about
    a line just inboard of the ama deck; Pivot_Fold sits on that line (local X fore-aft).
    Fold = rotate local X by -90 deg (port) / +90 deg (starboard)."""
    d = np.array([1.0, 0.0, 0.0])
    return np.array([FWD_AKA["x_hull"], side * (AMA_Y - 0.57), 0.97]), d


def aka_path(A, side, n=26):
    """Aka centreline: from its inner end in the deck trough, over the hinge, arching up and down onto the ama."""
    xh, xa = A["x_hull"], A["x_ama"]
    zs = interp(MAIN["sheer"], xh)
    zt = zs - TROUGH_D + AKA_T / 2 + 0.005
    wd = interp(MAIN["wd"], xh)
    za = ama_deck_z(xa) - AMA_TROUGH + AKA_T / 2 + 0.004    # seated in the ama deck socket
    y1 = AMA_Y + 0.03
    P0 = (AKA_Y_IN + 0.02, zt); P1 = (wd + 0.55, zt + 0.10); P2 = (y1 - 0.65, za + 0.16); P3 = (y1, za)
    path, chords = [], []
    for k in range(n):
        t = k / (n - 1)
        y, z = bezier(P0, P1, P2, P3, t)
        if y < wd:                                          # stay flat in the trough
            z = zt
        u = max(0.0, (y - wd) / (y1 - wd))
        path.append((xh + (xa - xh) * u, side * y, z))
        chords.append(A["chord"][0] + (A["chord"][1] - A["chord"][0]) * smooth01(u * 1.6 - 0.6))
    return path, chords


def aka_section(chord, thick):
    """Oval aero aka section (chord along X, thickness vertical)."""
    return [(a, b) for a, b in superellipse(chord, thick, 2 / 2.3, 28)]


def build_ama_side(side, mats, root):
    name = "Port" if side > 0 else "Stbd"
    org, d = fold_axis(side)
    # pivot frame: local X along the hinge, Z up-ish
    xax = d
    zax = np.array([0, 0, 1.0]) - np.dot([0, 0, 1.0], xax) * xax; zax /= np.linalg.norm(zax)
    yax = np.cross(zax, xax)
    from mathutils import Matrix
    M = Matrix(((xax[0], yax[0], zax[0], org[0]), (xax[1], yax[1], zax[1], org[1]),
                (xax[2], yax[2], zax[2], org[2]), (0, 0, 0, 1)))
    piv = bpy.data.objects.new(f"Pivot_Fold_{name}", None)
    bpy.context.scene.collection.objects.link(piv)
    piv.parent = root
    piv.matrix_world = M
    piv.empty_display_size = 0.3
    Minv = np.array(M.inverted())

    def to_local(v):
        return tuple((Minv @ np.array([v[0], v[1], v[2], 1.0]))[:3])

    def localize(piece):
        v, f, uv, fv = piece
        return [to_local(p) for p in v], f, uv, fv

    # ama hull
    v, f, uv, mi = hull_mesh(lambda x: ama_ring(x, side), AMA["x0"], AMA["x1"], ama_extra_stations())
    ama = Parts(); ama.v, ama.f, ama.uv, ama.mi = [to_local(p) for p in v], list(f), list(uv), list(mi)
    # shroud chainplate on the ama deck, inboard edge
    xc = MAST_X - 0.30
    cp = (xc, side * (AMA_Y - 0.12), ama_deck_z(xc) + 0.03)
    ama.add(localize(box(cp, (0.10, 0.04, 0.07))), mat=3)
    xe = AMA["x1"] - 0.14                                     # whisker stay eye on the ama bow
    ama.add(localize(box((xe, side * AMA_Y, ama_deck_z(xe) + 0.015), (0.06, 0.03, 0.04))), mat=3)
    ama.obj(f"Ama_{name}", [mats["livery"], mats["deck"], mats["antifoul"], mats["metal"]], piv)
    # akas
    ak = Parts()
    for A in (FWD_AKA, AFT_AKA):
        path, chords = aka_path(A, side)
        ak.add(localize(sweep_section(path, [aka_section(c, AKA_T) for c in chords])))
    ak.obj(f"Aka_{name}", [mats["beams"]], piv)
    # folding struts under each aka: hull pin low on the topside (under the flare), ama pin on the aka underside
    for A, tag in ((FWD_AKA, "Fwd"), (AFT_AKA, "Aft")):
        xh = A["x_hull"]
        y_pin = interp(MAIN["wk"], xh) + 0.14
        z_pin = interp(MAIN["zkn"], xh) + 0.17
        hull_pin = np.array([xh, side * y_pin, z_pin])
        path, _ = aka_path(A, side)
        tgt = min(path, key=lambda q: abs(abs(q[1]) - (AMA_Y - 0.55)))
        ama_pin = np.array([tgt[0], tgt[1], tgt[2] - AKA_T / 2 - 0.01])
        sp = empty(f"FoldStrut_{name}_{tag}", piv, (0, 0, 0))
        sp.matrix_world = Matrix.Translation(tuple(hull_pin)) @ Matrix(M.to_3x3()).to_4x4()
        Sinv = np.array(sp.matrix_world.inverted())
        sl = lambda q: tuple((Sinv @ np.array([q[0], q[1], q[2], 1.0]))[:3])
        st = Parts()
        for dx in (-0.06, 0.06):                              # twin flat bars
            a = hull_pin + np.array([dx, 0, 0]); b = ama_pin + np.array([dx, 0, 0])
            v2, f2, uv2, fv2 = loft([[tuple(p + np.array([0, 0, 0]) + np.array([0, 0, 0]) + q) for q in
                                      [np.array([sx * 0.012, 0, sz * 0.025]) for sx, sz in superellipse(2, 2, 2 / 6.0, 12)]]
                                     for p in (a, b)])
            st.add(([sl(q) for q in v2], f2, uv2, fv2), mat=0)
        st.add(([sl(q) for q in box(hull_pin, (0.18, 0.05, 0.07))[0]],) + box(hull_pin, (0.18, 0.05, 0.07))[1:], mat=0)
        new_obj(f"Strut_{name}_{tag}", st.v, st.f, st.uv, [mats["metal"]], st.mi, parent=sp)
    # trampoline between the akas, laced to the hull sheer and the ama deck edge
    nx, ny = 12, 14
    verts, uvs, faces = [], [], []
    for i in range(nx + 1):
        for j in range(ny + 1):
            u, vv = i / nx, j / ny
            pa, _ = aka_path(AFT_AKA, side, 60)
            pf, _ = aka_path(FWD_AKA, side, 60)
            y_in = interp(MAIN["wd"], -0.2) - 0.02
            y_out = AMA_Y - interp(AMA["wd"], 0.0) + 0.04
            y = y_in + (y_out - y_in) * vv
            qa = min(pa, key=lambda q: abs(abs(q[1]) - y)); qf = min(pf, key=lambda q: abs(abs(q[1]) - y))
            x0 = qa[0] + AFT_AKA["chord"][0] * 0.5 + 0.04
            x1 = qf[0] - FWD_AKA["chord"][0] * 0.5 - 0.04
            x = x0 + (x1 - x0) * u
            z_in = interp(MAIN["sheer"], x) - 0.03
            z_out = ama_deck_z(x) - 0.01
            z = z_in + (z_out - z_in) * vv - 0.06 * math.sin(math.pi * u) * math.sin(math.pi * vv)
            verts.append(to_local((x, side * y, z))); uvs.append((x / NET_TILE, y / NET_TILE))
    for i in range(nx):
        for j in range(ny):
            a = i * (ny + 1) + j
            fq = (a, a + ny + 1, a + ny + 2, a + 1)
            faces.append(fq if side > 0 else fq[::-1])
    new_obj(f"Trampoline_{name}", verts, faces, uvs, [mats["tramp"]], [0] * len(faces), parent=piv)
    K = lambda i, j: verts[i * (ny + 1) + j]
    ring = [K(0, j) for j in range(ny + 1)] + [K(i, ny) for i in range(1, nx + 1)] + \
           [K(nx, j) for j in range(ny - 1, -1, -1)] + [K(i, 0) for i in range(nx - 1, -1, -1)]
    net_edge(f"TrampEdge_{name}", ring, mats, piv)
    # triangular bow net forward of the front aka: hull, ama, and an apex on the main hull towards the bow
    pf, _ = aka_path(FWD_AKA, side, 60)
    yh = interp(MAIN["wd"], FWD_AKA["x_hull"] + 0.25) - 0.03
    ya = AMA_Y - interp(AMA["wd"], FWD_AKA["x_ama"] + 0.25) + 0.03
    def fwd_edge(y):
        q = min(pf, key=lambda q: abs(abs(q[1]) - y))
        return q[0] + FWD_AKA["chord"][0] * 0.5 + 0.04
    xh0, xa0 = fwd_edge(yh), fwd_edge(ya)
    A = np.array([xh0, yh, interp(MAIN["sheer"], xh0) - 0.03])
    B = np.array([xa0, ya, ama_deck_z(xa0) - 0.01])
    xap = 3.45
    C = np.array([xap, interp(MAIN["wd"], xap) - 0.03, interp(MAIN["sheer"], xap) - 0.03])
    n = 10
    verts, uvs, faces, idx = [], [], [], {}
    for i in range(n + 1):
        for j in range(n + 1 - i):
            a_, b_ = i / n, j / n
            q = A + (B - A) * a_ + (C - A) * b_
            q[2] -= 0.04 * a_ * b_ * (1 - a_ - b_) * 27 / 4         # slight sag
            idx[(i, j)] = len(verts)
            verts.append(to_local((q[0], side * q[1], q[2]))); uvs.append((q[0] / NET_TILE, q[1] / NET_TILE))
    for i in range(n):
        for j in range(n - i):
            tri = [(idx[(i, j)], idx[(i + 1, j)], idx[(i, j + 1)])]
            if (i + 1, j + 1) in idx and i + j + 2 <= n:
                tri.append((idx[(i + 1, j)], idx[(i + 1, j + 1)], idx[(i, j + 1)]))
            for t in tri:
                faces.append(t if side < 0 else t[::-1])
    new_obj(f"BowNet_{name}", verts, faces, uvs, [mats["tramp"]], [0] * len(faces), parent=piv)
    ring = [verts[idx[(i, 0)]] for i in range(n + 1)] + [verts[idx[(n - k, k)]] for k in range(1, n + 1)] + \
           [verts[idx[(0, j)]] for j in range(n - 1, -1, -1)]
    net_edge(f"BowNetEdge_{name}", ring, mats, piv)
    return piv


# ---------------------------------------------------------------- appendages (animated)
def build_daggerboard(mats, parent):
    zt = cabin_profile(BOARD_X)[1] + 0.02
    piv = empty("Pivot_Centerboard", parent, (BOARD_X, 0.0, zt))
    p = Parts()
    tip = -1.50 - zt
    path = [(0, 0, z) for z in np.linspace(0.06, tip, 16)]
    chords = [0.36 - 0.06 * smooth01((k / 15 - 0.75) / 0.25) for k in range(16)]
    p.add(sweep(path, chords, 0.11))
    p.add(box((0.0, 0.0, 0.09), (0.30, 0.06, 0.06)), mat=0)             # handle cap
    p.obj("Daggerboard", [mats["foil"]], piv)
    return piv


def build_rudder(mats, parent):
    """Transom-hung kick-up rudder: cassette on gudgeons (steers about Pivot_Rudder), blade tilts up about
    Pivot_Rudder_Kickup (local Y), tiller forward over the aft deck."""
    zt = interp(MAIN["sheer"], X_TRANSOM)
    xr = X_TRANSOM - 0.10
    piv = empty("Pivot_Rudder", parent, (xr, 0.0, zt - 0.05))
    p = Parts()
    # compact rudder head (cheeks) hung on two gudgeons
    rings = []
    for z in np.linspace(-0.34, 0.10, 6):
        rings.append([(a - 0.02, b, z) for a, b in superellipse(0.17, 0.075, 2 / 4.0, 20)])
    p.add(loft(rings), mat=1)
    for z in (-0.28, -0.02):
        p.add(box((0.07, 0.0, z), (0.12, 0.10, 0.03)), mat=2)
    # long, nearly level tiller forward over the raised aft deck into the cockpit
    tz = 0.13
    zdeck = interp(MAIN["sheer"], -3.2) - (zt - 0.05)
    path = [(0.0, 0.0, tz), (0.40, 0.0, max(tz + 0.03, zdeck + 0.14)), (1.10, 0.0, zdeck + 0.17), (1.80, 0.0, zdeck + 0.16)]
    for a, b in zip(path[:-1], path[1:]):
        p.add(tube(a, b, 0.021, 10), mat=1)
    p.add(box(path[-1], (0.06, 0.05, 0.05)), mat=2)                         # extension joint
    p.add(tube(path[-1], (2.35, 0.08, path[-1][2] + 0.10), 0.011, 8), mat=2)  # tiller extension
    p.obj("Rudder_Head", [mats["foil"], mats["foil"], mats["metal"]], piv)
    kick = empty("Pivot_Rudder_Kickup", piv, (-0.02, 0.0, -0.30))
    b = Parts()
    span = 1.35
    path = [(0.0, 0.0, z) for z in np.linspace(0.05, -span, 16)]
    chords = [0.30 - 0.06 * smooth01((k / 15 - 0.6) / 0.4) for k in range(16)]
    b.add(sweep(path, chords, 0.10))
    b.obj("Rudder_Blade", [mats["foil"]], kick)
    return piv


# ---------------------------------------------------------------- rig
def wing_mast_section(chord, width, n=28):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        if c >= 0:
            x = 0.35 * chord * c; y = width / 2 * s
        else:
            x = 0.65 * chord * c; y = width / 2 * s * (1 + c * 0.55)
        pts.append((x, y))
    return pts


def build_mast(mats, parent):
    zs = cabin_profile(MAST_X)[1] + 0.06
    step = (MAST_X, 0.0, zs)
    # mast step: ball on a small deck plate (static, on the cabin roof)
    sp = Parts()
    sp.add(box((MAST_X, 0, zs - 0.05), (0.20, 0.16, 0.06)), mat=0)
    sp.obj("Mast_Step", [mats["metal"]], parent)
    piv = empty("Pivot_Mast", parent, step, (0, -MAST_RAKE, 0))
    rings = []
    for k in range(44):
        t = k / 43
        taper = 1.0 if t < 0.80 else 1.0 - 0.45 * ((t - 0.80) / 0.20) ** 1.3
        rings.append([(a, b, MAST_LEN * t) for a, b in wing_mast_section(0.20 * taper, 0.105 * (1.0 if t < 0.8 else 1 - 0.3 * (t - 0.8) / 0.2))])
    new_obj("Mast", *loft(rings)[:3], mats=[mats["mast"]], parent=piv)
    # diamond spreaders and wires (rotate with the mast)
    rg = Parts()
    zsp, span = 0.45 * MAST_LEN, 0.58
    for s in (1, -1):
        path = [(-0.01, s * (0.04 + span * t), zsp) for t in np.linspace(0, 1, 5)]
        rg.add(sweep(path, [0.07 - 0.025 * k / 4 for k in range(5)], 0.25))
        tip = (-0.01, s * (span + 0.04), zsp)
        rg.add(tube((0.02, 0.0, HOUNDS - 0.35), tip, 0.0035, 6))
        rg.add(tube(tip, (0.02, 0.0, 0.75), 0.0035, 6))
    # mast rotation arm at the base
    rg.add(tube((0.0, 0.0, 0.25), (0.42, 0.0, 0.25), 0.012, 8))
    # hounds tang
    rg.add(box((0.0, 0.0, HOUNDS), (0.10, 0.12, 0.10)))
    rg.obj("Mast_Diamonds", [mats["metal"]], piv)
    # boom on a gooseneck at BOOM_GZ, swinging about the (raked) mast axis; vang and mainsheet ride with it
    boom = empty("Pivot_Boom", piv, (-0.10, 0, BOOM_GZ), (0, MAST_RAKE, 0))
    rings = []
    for k in range(20):
        t = k / 19
        sc = 1.0 - 0.20 * t ** 2
        rings.append([(-0.04 - BOOM_LEN * t, a * sc, b * sc) for a, b in superellipse(0.085, 0.15, 2 / 4.0, 18)])
    bm = Parts()
    bm.add(loft(rings), mat=0)
    bm.add(box((0.0, 0.0, 0.0), (0.09, 0.07, 0.07)), mat=1)                    # gooseneck
    # vang: strut from the mast base (on the axis, so it stays attached when the boom swings) to the boom
    mast_base_local = (0.10 + math.sin(MAST_RAKE) * (BOOM_GZ - 0.18) * 0, 0.0, -(BOOM_GZ - 0.18))
    vb = (-0.95, 0.0, -0.085)
    bm.add(tube(mast_base_local, vb, 0.018, 10), mat=1)
    bm.add(box(vb, (0.08, 0.05, 0.04)), mat=1)
    bm.add(box(mast_base_local, (0.07, 0.07, 0.06)), mat=1)
    new_obj("Boom", bm.v, bm.f, bm.uv, [mats["mast"], mats["metal"]], bm.mi, parent=boom)
    return piv, boom


def world_of(ob, local):
    from mathutils import Vector
    bpy.context.view_layer.update()
    return np.array(ob.matrix_world @ Vector(local))


def build_rigging(mats, root, mast_piv, boom):
    """Standing rigging in world space (forestay to the stemhead, shrouds to the ama chainplates) and the
    mainsheet from the boom end down to the traveller car."""
    hounds = world_of(mast_piv, (0.0, 0.0, HOUNDS))
    rg = Parts()
    stem = (X_STEM - 0.04, 0.0, interp(MAIN["sheer"], X_STEM) + 0.06)
    rg.add(tube(hounds + np.array([0.05, 0, 0]), stem, 0.0045, 6))
    for s in (1, -1):
        xc = MAST_X - 0.30
        cp = (xc, s * (AMA_Y - 0.12), ama_deck_z(xc) + 0.065)
        rg.add(tube(hounds + np.array([0, s * 0.05, 0]), cp, 0.004, 6))
    new_obj("Rigging_Standing", rg.v, rg.f, rg.uv, [mats["rope_wire"]], [0] * len(rg.f), parent=root)
    # mainsheet: 4-part purchase between a block under the boom end and the traveller car
    ms = Parts()
    end_local = (-0.04 - BOOM_LEN * 0.97, 0.0, -0.10)
    bm_w = world_of(boom, end_local)
    car = np.array([TRAV_X, 0.22, interp(MAIN["sheer"], TRAV_X) - 0.02])
    Binv = np.array(boom.matrix_world.inverted())
    loc = lambda q: tuple((Binv @ np.array([q[0], q[1], q[2], 1.0]))[:3])
    for dy in (-0.025, -0.008, 0.008, 0.025):
        ms.add(([loc(q) for q in tube(bm_w + np.array([0, dy, -0.05]), car + np.array([0, dy, 0.08]), 0.004, 6)[0]],)
               + tube(bm_w, car, 0.004, 6)[1:])
    ms.add(([loc(q) for q in box(tuple(bm_w + np.array([0, 0, -0.03])), (0.08, 0.07, 0.10))[0]],) + box((0, 0, 0), (0.08, 0.07, 0.10))[1:])
    ms.add(([loc(q) for q in box(tuple(car + np.array([0, 0, 0.05])), (0.10, 0.09, 0.09))[0]],) + box((0, 0, 0), (0.10, 0.09, 0.09))[1:])
    new_obj("Boom_Mainsheet", ms.v, ms.f, ms.uv, [mats["rope"]], [0] * len(ms.f), parent=boom)


# ---------------------------------------------------------------- Mahana details (Grant's photo, Dec 7)
def build_bowsprit(mats, root):
    """Carbon sprit out of the stem, nearly level at deck height, with a bobstay down to the forefoot."""
    p = Parts()
    zs = interp(MAIN["sheer"], X_STEM)
    tail = (X_STEM - 0.70, 0.0, zs - 0.08)
    tip = (X_STEM + 0.90, 0.0, zs - 0.02)
    p.add(tube(tail, tip, r=0.032, n=12), mat=0)
    p.add(box(tip, (0.09, 0.07, 0.07)), mat=1)                       # end fitting / tack ring
    lo, hi = X_STEM - 1.5, X_STEM                                     # forefoot point at z 0.30 on the stem
    for _ in range(40):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if interp(MAIN["keel"], mid) < 0.30 else (lo, mid)
    fore = (hi + 0.01, 0.0, interp(MAIN["keel"], hi) + 0.01)
    p.add(tube(tip, fore, r=0.005, n=6), mat=1)                       # bobstay
    p.add(box(fore, (0.05, 0.03, 0.04)), mat=1)
    xe = AMA["x1"] - 0.14
    for s in (1, -1):                                         # whisker stays to the ama bow eyes
        p.add(tube(tip, (xe, s * AMA_Y, ama_deck_z(xe) + 0.02), r=0.004, n=6), mat=1)
    return p.obj("Bowsprit", [mats["carbon"], mats["metal"]], root)


def _text_mesh(body, size, bold=0.0):
    cu = bpy.data.curves.new("txt", type='FONT')
    cu.body = body; cu.size = size; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'
    cu.space_character = 1.10
    cu.offset = bold                                                  # heavier glyphs, like the photo lettering
    ob = bpy.data.objects.new("txt", cu)
    bpy.context.scene.collection.objects.link(ob)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)
    return [tuple(v.co[:2]) for v in me.vertices], [tuple(pl.vertices) for pl in me.polygons]


def build_decals(side, mats):
    """MAHANA on the ama outboard topsides and the yellow sail number 28 near the ama bow, projected onto the hull."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    name = "Port" if side > 0 else "Stbd"
    ama = bpy.data.objects[f"Ama_{name}"]
    M = ama.matrix_world
    bvh = BVHTree.FromPolygons([tuple(M @ v.co) for v in ama.data.vertices], [tuple(pl.vertices) for pl in ama.data.polygons])
    dirx = -side                                                      # reads left to right seen from outboard

    def project(x, z, off):
        hit = bvh.ray_cast(Vector((x, side * (AMA_Y + 1.5), z)), Vector((0, -side, 0)))
        if hit[0] is None:
            return None
        n = hit[1] if hit[1].y * side > 0 else -hit[1]
        return tuple(hit[0] + n * off)

    p = Parts()
    def add_flat(verts2d, faces, xc, zc, mat, off):
        vs = []
        for a, b in verts2d:
            q = project(xc + dirx * a, zc + b, off)
            vs.append(q if q is not None else (xc + dirx * a, side * AMA_Y, zc + b))
        p.add((vs, faces, [(0.0, 0.0)] * len(vs), [0] * len(faces)), mat=mat)

    zt = ama_deck_z(2.0)
    tv, tf = _text_mesh("MAHANA", 0.27, bold=0.009)
    add_flat(tv, tf, 2.10, zt - 0.21, 0, 0.004)
    # sail number: yellow square (subdivided so it hugs the curve) with a black 28
    n = 6; w, h = 0.24, 0.20
    gv = [(-w / 2 + w * i / n, -h / 2 + h * j / n) for j in range(n + 1) for i in range(n + 1)]
    gf = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i)
          for j in range(n) for i in range(n)]
    xs = 3.20; zn = ama_deck_z(xs) - 0.20
    add_flat(gv, gf, xs, zn, 1, 0.003)
    nv, nf = _text_mesh("28", 0.15, bold=0.006)
    add_flat(nv, nf, xs, zn, 0, 0.005)
    ob = p.obj(f"Decal_{name}", [mats["decal_black"], mats["decal_yellow"]], None, smooth=False)
    piv = bpy.data.objects[f"Pivot_Fold_{name}"]
    ob.parent = piv
    ob.matrix_parent_inverse = piv.matrix_world.inverted()
    return ob

# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    mats = {
        "livery": material("Livery_Hull", (0.90, 0.91, 0.91), 0.30),
        "deck": material("Deck_NonSkid", (0.58, 0.46, 0.32), 0.75),        # Mahana: tan non-skid
        "antifoul": material("Antifoul", (0.07, 0.09, 0.14), 0.80),
        "beams": material("Livery_Beams", (0.55, 0.42, 0.26), 0.55),        # Mahana: tan akas
        "glass": material("Cabin_Glass", (0.03, 0.04, 0.06), 0.08, 0.2),
        "metal": material("Hardware_Metal", (0.70, 0.72, 0.74), 0.30, 0.9),
        "mast": material("Mast_Alloy", (0.78, 0.79, 0.80), 0.35, 0.8),
        "tramp": net_material("Trampoline_Mesh"),
        "foil": material("Foil_White", (0.88, 0.89, 0.90), 0.35),
        "rope": material("Rope", (0.12, 0.12, 0.14), 0.9),
        "webbing": material("Net_Webbing", (0.42, 0.43, 0.45), 0.8),
        "rope_wire": material("Rigging_Wire", (0.55, 0.56, 0.58), 0.35, 0.9),
        "carbon": material("Carbon", (0.02, 0.02, 0.025), 0.35),
        "decal_black": material("Decal_Black", (0.01, 0.01, 0.012), 0.5),
        "decal_yellow": material("Decal_Yellow", (0.85, 0.65, 0.02), 0.5),
    }
    root = bpy.data.objects.new("CorsairF27", None)
    scn.collection.objects.link(root)
    build_main_hull(mats, root)
    build_pulpits(mats, root)
    build_ama_side(1, mats, root)
    build_ama_side(-1, mats, root)
    build_daggerboard(mats, root)
    build_rudder(mats, root)
    mast, boom = build_mast(mats, root)
    build_rigging(mats, root, mast, boom)
    build_bowsprit(mats, root)
    for side in (1, -1):
        build_decals(side, mats)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            if not ob.name.startswith("Decal_"):                    # flat decals already face outboard
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    # optional folded variant for checking the fold geometry
    if os.environ.get("F27_FOLDED"):
        a = math.radians(float(os.environ["F27_FOLDED"]))
        bpy.data.objects["Pivot_Fold_Port"].rotation_euler.rotate_axis("X", -a)
        bpy.data.objects["Pivot_Fold_Stbd"].rotation_euler.rotate_axis("X", a)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_folded.blend"))
        bpy.data.objects["Pivot_Fold_Port"].rotation_euler.rotate_axis("X", a)
        bpy.data.objects["Pivot_Fold_Stbd"].rotation_euler.rotate_axis("X", -a)
    # hull-only sheet: drop the rig so the diagnostic cameras frame the platform (livery colours kept)
    for n in ("Boom", "Mast", "Mast_Diamonds", "Rigging_Standing", "Boom_Mainsheet"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
