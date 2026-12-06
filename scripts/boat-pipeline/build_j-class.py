"""Procedural J-class yacht (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  blender -b --python scripts/boat-pipeline/build_j-class.py
  or  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_j-class.py
Writes build/j-class.blend, build/j-class_hull.blend (rig hidden, for hull render sheets)
and assets/j-class.glb (+Y up), copied to assets/models/boats/j-class/ for the sim.

Sources: Wikipedia J Class table (Ranger 1937: LOA 41.2, LWL 26.5, beam 6.35, draft 4.6; Endeavour II LWL 26.5),
Dykstra J5 Ranger (LOA 41.65, beam 6.41, draft 4.9), Wikipedia "165 ft masts". Profile, overhangs, keel, rudder and
rig proportions measured off Wikipedia's J_Class_sail_plan.svg (refs/j-class/). Deck layout from Endeavour and
Velsheda photos (flush teak deck, low varnished deckhouses, dark topsides, narrow raked transom).
Styled as Rainbow (JH2): gloss black topsides with a gold cove stripe, white boot top, dark red bottom, laid teak
deck, sunken helm and working cockpits, varnished mahogany deckhouses, satin black carbon rig and Park Avenue boom.
"""
import math, os
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "j-class"

# ---------------------------------------------------------------- principal dimensions
LOA = 41.2
X_STERN, X_BOW = -LOA / 2, LOA / 2
N_STATIONS = 96
TRANSOM_RAKE = 0.9                       # transom face: top sits aft of its lower edge (dx per dz)

# Sheer (deck edge) z(x): concave sheer, lowest just aft of midships, sweeping up to the spoon bow and the counter
SHEER = [(-20.6, 2.02), (-17.0, 1.84), (-13.0, 1.67), (-8.0, 1.55), (-3.0, 1.50), (2.0, 1.53), (7.0, 1.65),
         (12.0, 1.88), (16.5, 2.18), (20.6, 2.58)]
# Canoe body (hull bottom on the centreline, keel excluded): long counter aft, spoon bow forward
CANOE = [(-20.6, 1.10), (-17.0, 0.60), (-13.5, 0.00), (-11.0, -0.42), (-8.0, -0.85), (-4.0, -1.20), (0.0, -1.30),
         (4.0, -1.20), (8.0, -0.85), (11.0, -0.45), (13.9, 0.00), (16.0, 0.55), (18.0, 1.15), (19.6, 1.80),
         (20.6, 2.30)]
# Half-breadth at the sheer
HALF_B = [(-20.6, 0.55), (-19.0, 1.10), (-17.0, 1.65), (-14.0, 2.35), (-10.0, 2.90), (-5.0, 3.15), (-1.0, 3.20),
          (3.0, 3.17), (7.0, 3.00), (11.0, 2.60), (14.0, 2.10), (17.0, 1.35), (19.0, 0.75), (20.6, 0.18)]
# Section fullness exponent along the hull (fraction stern->bow): broad flat counter, round midships, fine V bow
# a: how long the topsides stay near full beam before the bilge turns; c: bottom shape (0.5 flat, 1 straight V)
SEC_A = [(0.0, 2.5), (0.25, 2.2), (0.5, 1.95), (0.75, 1.75), (1.0, 1.5)]
SEC_C = [(0.0, 0.55), (0.2, 0.65), (0.35, 0.82), (0.6, 0.86), (0.85, 0.95), (1.0, 1.0)]
CROWN = 0.10                            # deck crown at full beam

# Keel: rudder hinge line (keel trailing edge) and the long sloping keel bottom / forefoot line
HINGE_TOP = (-9.8, -0.55)
HINGE_BOT = (-6.6, -4.62)               # aft lower corner of the keel = max draft
# long, nearly straight ballast keel bottom running into a raked forefoot
KEEL_LINE = [(-6.6, -4.62), (-4.0, -4.57), (-1.5, -4.50), (0.8, -4.36), (2.8, -4.02), (4.8, -3.32),
             (6.8, -2.32), (8.5, -1.42), (9.8, -0.70)]
KEEL_T = 0.45                           # max keel half-thickness (lead ballast keel)
KEEL_TC = 0.20                          # cap: half-thickness / chord
KEEL_TE_T = 0.09                        # half-thickness at the hinge (rudder stock fairing)
KF = 1.8                                # garboard fillet size (x keel half-thickness)

MAST_X = 2.4
MASTHEAD_Z = 49.5
BOOM_LEN = 20.5
BOOM_Z = 2.95                            # gooseneck, low over the saloon house
FORESTAY_X = 18.3

# ring layout (per half section): deck, gunwale fillet, topside, boot top, bottom+keel
N_DECK, N_FIL, N_TOP, N_BOOT, N_BOT = 10, 5, 16, 3, 34
BOOT_H = 0.18                           # boot-top stripe height above the waterline


def pchip(table):
    xs, ys = (np.array(v, dtype=float) for v in zip(*table))
    h = np.diff(xs); d = np.diff(ys) / h
    m = np.zeros_like(ys)
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0], m[-1] = d[0], d[-1]

    def f(x):
        k = int(np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2))
        t = (x - xs[k]) / h[k]
        h00, h10, h01, h11 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t, -2*t**3 + 3*t**2, t**3 - t**2
        return float(h00*ys[k] + h10*h[k]*m[k] + h01*ys[k+1] + h11*h[k]*m[k+1])
    return f


sheer, canoe, half_b, keel_line = pchip(SHEER), pchip(CANOE), pchip(HALF_B), pchip(KEEL_LINE)
sec_a, sec_c = pchip(SEC_A), pchip(SEC_C)
_kl_x = np.linspace(KEEL_LINE[0][0], KEEL_LINE[-1][0], 400)
_kl_z = np.array([keel_line(x) for x in _kl_x])


def hinge_x(z):
    return HINGE_BOT[0] + (HINGE_TOP[0] - HINGE_BOT[0]) * (z - HINGE_BOT[1]) / (HINGE_TOP[1] - HINGE_BOT[1])


def keel_le_x(z):
    return float(np.interp(z, _kl_z, _kl_x))


def keel_depth(x):
    """Bottom of the profile at x: keel bottom / hinge line where the keel is, else the canoe body."""
    zc = canoe(x)
    if HINGE_TOP[0] <= x <= HINGE_BOT[0]:
        return min(zc, HINGE_BOT[1] + (x - HINGE_BOT[0]) * (HINGE_TOP[1] - HINGE_BOT[1]) / (HINGE_TOP[0] - HINGE_BOT[0]))
    if HINGE_BOT[0] < x <= KEEL_LINE[-1][0]:
        return min(zc, keel_line(x))
    return zc


def naca_norm(xi):
    xi = min(max(xi, 0.0), 1.0)
    y = 0.2969 * math.sqrt(xi) - 0.1260 * xi - 0.3516 * xi**2 + 0.2843 * xi**3 - 0.1036 * xi**4
    return y / 0.1002


def keel_t(x, z):
    """Keel half-thickness at (x, z): horizontal NACA-like waterlines between the forefoot line and the hinge."""
    le, te = keel_le_x(z), hinge_x(z)
    chord = le - te
    if chord <= 1e-3 or x > le:
        return 0.0
    xi = (le - x) / chord
    tmax = KEEL_T - 0.035 * max(0.0, -1.3 - z)      # wineglass: keel thins with depth
    t = min(tmax, KEEL_TC * chord) * naca_norm(xi)
    if xi > 0.5:
        t = max(t, KEEL_TE_T * min(1.0, chord / 0.6))
    return t


def smax(a, b, k):
    """Smooth max with compact support (no bulge where a and b are far apart, e.g. up the topsides)."""
    k *= 2.4
    if k <= 0:
        return max(a, b)
    h = max(k - abs(a - b), 0.0) / k
    return max(a, b) + h * h * h * k / 6.0


def resample(poly, n, cluster=0.0):
    """n points along polyline poly (list of (y,z)) by arc length; cluster>0 packs points at both ends."""
    p = np.array(poly)
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, 1, n)
    if cluster:
        t = (1 - cluster) * t + cluster * (0.5 - 0.5 * np.cos(np.pi * t))
    tgt = t * s[-1]
    return list(zip(np.interp(tgt, s, p[:, 0]), np.interp(tgt, s, p[:, 1])))


def half_section(x):
    """Port half of a station from the deck centre to the bottom centre: list of (y, z) and a segment id per point
    (0 deck, 1 fillet, 2 topside, 3 boot top, 4 bottom). The counts per segment are fixed so material borders run
    clean along the hull."""
    zs, zc, B = sheer(x), canoe(x), max(half_b(x), 0.02)
    zk = keel_depth(x)
    D0 = max(zs - zc, 0.02)
    r = min(0.07, 0.25 * B, 0.3 * D0)
    zt = zs - r
    D = max(zt - zc, 0.01)
    fr = (x - X_STERN) / LOA
    a_e, c_e = sec_a(fr), sec_c(fr)
    crown = CROWN * (B / 3.2)
    pts = []
    # deck
    for k in range(N_DECK):
        y = (B - r) * k / N_DECK
        pts.append(((y, zs + crown * (1 - (y / B) ** 2)), 0))
    # gunwale fillet
    for k in range(N_FIL):
        a = 0.5 * math.pi * (1 - k / (N_FIL - 1))
        pts.append(((B - r + r * math.cos(a), zt + r * math.sin(a) + crown * (1 - ((B - r) / B) ** 2) * math.sin(a)), 1))
    # canoe body (dense), blended into the keel with a fillet (hollow garboards, wineglass section)
    keel = zk < zc - 0.02
    t_root = keel_t(x, zc) if keel else 0.0
    curve = []
    for tt in np.linspace(0, 1, 260)[1:]:
        u = 1 - (1 - tt) ** 2                            # depth fraction, packed toward the bottom
        y = B * max(1 - u ** a_e, 0.0) ** c_e
        z = zt - D * u
        if keel:
            y = smax(y, t_root, KF * t_root)
        curve.append((y, z))
    if keel:
        HF = 1.1
        for z in np.linspace(zc, zk, 160)[1:]:
            t = keel_t(x, z)
            kf = KF * t * max(0.0, 1 - (zc - z) / HF)
            curve.append((smax(0.0, t, kf), z))
        tb = curve[-1][0]
        if tb > 1e-3:                                    # rounded keel bottom
            z0 = curve[-1][1]
            for a in np.linspace(0, 0.5 * math.pi, 8)[1:]:
                curve.append((tb * math.cos(a), z0 - tb * 0.3 * math.sin(a)))
    if curve[-1][0] > 1e-4:
        curve.append((0.0, curve[-1][1]))
    curve = [(B, zt)] + curve
    # split the side curve at the boot top and the waterline (z falls monotonically along it)
    arr = np.array(curve)
    seg = np.linalg.norm(np.diff(arr, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    L = s[-1]

    def s_at(zc_):
        zz = arr[:, 1]
        if zz[-1] >= zc_:
            return None
        i = int(np.argmax(zz < zc_))
        f = (zz[i - 1] - zc_) / (zz[i - 1] - zz[i])
        return s[i - 1] + f * (s[i] - s[i - 1])
    eps = max(L * 1e-3, 1e-4)
    sa, sb = s_at(BOOT_H), s_at(0.0)
    if sb is None:
        sb = L - eps
    if sa is None:
        sa = sb - eps
    sa = min(max(sa, eps), L - 2 * eps)
    sb = min(max(sb, sa + eps * 0.5), L - eps)

    def sub(s0, s1, n, cluster=0.0, include_end=False):
        tt = np.linspace(0, 1, n + (1 if include_end else 0))
        if not include_end:
            tt = tt[:n]
        if cluster:
            tt = (1 - cluster) * tt + cluster * (0.5 - 0.5 * np.cos(np.pi * tt))
        tg = s0 + (s1 - s0) * tt
        return list(zip(np.interp(tg, s, arr[:, 0]), np.interp(tg, s, arr[:, 1])))
    for q in sub(0, sa, N_TOP, 0.3):
        pts.append((q, 2))
    for q in sub(sa, sb, N_BOOT):
        pts.append((q, 3))
    for q in sub(sb, L, N_BOT, 0.5, include_end=True):
        pts.append((q, 4))
    return pts


HALF_N = N_DECK + N_FIL + N_TOP + N_BOOT + N_BOT + 1
RING_N = 2 * HALF_N - 2


def station(x):
    half = half_section(x)
    port = [((x, y, z), sid) for (y, z), sid in half]
    stbd = [((x, -y, z), sid) for (y, z), sid in reversed(half[1:-1])]
    ring = port + stbd                                   # deck centre -> port -> keel -> stbd -> back to deck
    assert len(ring) == RING_N
    return ring


# ---------------------------------------------------------------- blender helpers
def material(name, rgb, rough=0.5, metal=0.0, coat=0.0, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if coat:                                       # exported as KHR_materials_clearcoat
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    if image is not None:
        tex = m.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        m.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    m.diffuse_color = (*rgb, 1.0)
    return m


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
            for poly, mi in zip(me.polygons, mat_idx):
                poly.material_index = mi
    for poly in me.polygons:
        poly.use_smooth = smooth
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
            verts.append(tuple(np.array(rings[i]).mean(axis=0))); uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b)); fv.append(-1)
    return verts, faces, uvs, fv


def superellipse(a, b, n_pts=32, e=4.0):
    out = []
    for k in range(n_pts):
        t = 2 * math.pi * k / n_pts
        c, s = math.cos(t), math.sin(t)
        out.append((a * math.copysign(abs(c) ** (2 / e), c), b * math.copysign(abs(s) ** (2 / e), s)))
    return out


def tube(p0, p1, r0, r1=None, n=10):
    """Round tube between two points (rigging, posts)."""
    r1 = r0 if r1 is None else r1
    p0, p1 = Vector(p0), Vector(p1)
    d = (p1 - p0).normalized()
    a = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(a).normalized(); v = d.cross(u)
    rings = []
    for p, r in ((p0, r0), (p1, r1)):
        rings.append([tuple(p + r * (math.cos(2 * math.pi * k / n) * u + math.sin(2 * math.pi * k / n) * v)) for k in range(n)])
    return loft(rings)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv; f += [tuple(i + off for i in face) for face in pf]; mi += list(m) if isinstance(m, list) else [m] * len(pf)
    return v, f, uv, mi


# ---------------------------------------------------------------- hull
def station_xs():
    t = np.linspace(0, 1, N_STATIONS)
    s = 0.55 * t + 0.45 * (0.5 - 0.5 * np.cos(np.pi * t))   # denser at both ends
    x0 = X_STERN + 0.5                                    # the raked transom adds ~0.5 m aft
    xs = x0 + (X_BOW - x0) * s
    hb = HINGE_BOT[0]                                     # crisp keel heel: stations right at the corner
    xs = np.concatenate([xs[np.abs(xs - hb) > 0.12], [hb - 0.1, hb - 0.03, hb, hb + 0.05]])
    return np.sort(xs)


SEG_MAT = {0: 3, 1: 0, 2: 0, 3: 1, 4: 2}           # deck teak, topsides livery, boot top, antifouling


def build_hull(mats, parent):
    xs = station_xs()
    rings, segs = [], None
    for x in xs:
        st = station(float(x))
        pts = [list(p) for p, _ in st]
        segs = [sid for _, sid in st]
        # raked transom: shear the last stations so the top of the transom sits aft of its lower edge
        w = max(0.0, 1.0 - (x - X_STERN) / 1.2)
        if w > 0:
            zmin = min(p[2] for p in pts)
            for p in pts:
                p[0] -= TRANSOM_RAKE * w * (p[2] - zmin)
        rings.append(pts)
    u_vals = [(x - X_STERN) / LOA for x in xs]
    v, f, uv, fv = loft(rings, u_vals=u_vals)
    mi = []
    for j in fv:
        if j < 0:
            mi.append(0)                                  # transom and stem caps take the livery
        else:
            a, b = segs[j], segs[(j + 1) % RING_N]
            mi.append(SEG_MAT[max(a, b)] if a != 0 or b != 0 else 3)
    return new_obj("Hull", v, f, uv, [mats["livery"], mats["boot"], mats["bottom"], mats["deck"]], mi, parent=parent)


def deck_z(x, y):
    B = max(half_b(x), 0.02)
    return sheer(x) + CROWN * (B / 3.2) * (1 - (y / B) ** 2)


# sunken cockpits: (x0, x1, half width, floor depth below the sheer)
COCKPITS = {"helm": (-16.4, -13.3, 1.05, 0.80), "work": (-12.7, -9.7, 1.25, 0.72)}
COCKPIT_E = 8.0                                 # planform squareness


def cockpit_floor(key):
    x0, x1, hw, d = COCKPITS[key]
    return sheer(0.5 * (x0 + x1)) - d


def build_cockpit_cutters(mats):
    """Solid cutters subtracted from the hull: the bottom cap becomes the teak sole, the sides the varnished walls."""
    obs = []
    for key, (x0, x1, hw, d) in COCKPITS.items():
        cx, a = 0.5 * (x0 + x1), 0.5 * (x1 - x0)
        plan = superellipse(a, hw, 64, COCKPIT_E)
        zf, zt = cockpit_floor(key), max(deck_z(cx + px, py) for px, py in plan) + 1.0
        v, f, uv, fv = loft([[(cx + px, py, zf) for px, py in plan], [(cx + px, py, zt) for px, py in plan]])
        mi = [0 if j < 0 else 1 for j in fv]
        obs.append(new_obj(f"Cut_{key}", v, f, uv, [mats["deck"], mats["varnish"]], mi, smooth=False))
    return obs


def carve_cockpits(hull, cutters):
    for c in cutters:
        mod = hull.modifiers.new("cockpit", 'BOOLEAN')
        mod.operation, mod.object, mod.solver = 'DIFFERENCE', c, 'EXACT'
        mod.material_mode = 'TRANSFER'
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(hull.evaluated_get(dg))
        hull.modifiers.remove(mod)
        me.name = "Hull"
        old, hull.data = hull.data, me
        bpy.data.meshes.remove(old)
        bpy.data.objects.remove(c, do_unlink=True)


def deck_planar_uv(ob, mat_name, plank_l=6.0, plank_w=2.2):
    """Straight laid planking: project the teak faces from above so seams run fore and aft."""
    me = ob.data
    idx = [i for i, m in enumerate(me.materials) if m and m.name == mat_name]
    uvl = me.uv_layers.active
    mw = ob.matrix_world
    for poly in me.polygons:
        if poly.material_index in idx:
            for li in poly.loop_indices:
                co = mw @ me.vertices[me.loops[li].vertex_index].co
                uvl.data[li].uv = (co.x / plank_l, co.y / plank_w)


def teak_image(path, n=512, planks=20):
    """Laid teak: 20 planks across 2.2 m with black caulking, staggered butts, light grain."""
    rng = np.random.default_rng(7)
    r = np.arange(n)[:, None].astype(float)
    c = np.arange(n)[None, :].astype(float)
    pw = n / planks
    p = np.floor(r / pw)
    tone = 0.9 + 0.18 * rng.random(planks)[p.astype(int)]
    grain = 0.06 * np.sin(c * 0.11 + p * 2.3 + 1.5 * np.sin(r * 0.21)) + 0.03 * np.sin(c * 0.53 + r * 0.9)
    base = np.array([0.60, 0.42, 0.26])
    img = base[None, None, :] * (tone + grain)[..., None]
    seam = (r % pw) < 1.8
    butt_u = ((p * 0.37) % 1.0) * n
    butt = (np.abs(c - butt_u) < 1.2) & ~seam
    caulk = np.array([0.05, 0.045, 0.04])
    img[np.broadcast_to(seam, (n, n))] = caulk
    img[butt] = caulk
    rgba = np.concatenate([np.clip(img, 0, 1), np.ones((n, n, 1))], axis=2)
    im = bpy.data.images.new("Teak_Deck", n, n)
    im.pixels.foreach_set(rgba.astype(np.float32).ravel())
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.filepath_raw, im.file_format = path, 'PNG'
    im.save()
    return im


def deckhouse(x0, x1, hw, h, camber=0.05, tumble=0.975, lip=0.03, glass_roof=False):
    """Low varnished deckhouse: crisp superellipse plan, slight tumblehome, cambered roof with a trim lip.
    Returns the loft and a per-face material list (0 varnish, 3 glass)."""
    cx, a = 0.5 * (x0 + x1), 0.5 * (x1 - x0)
    plan = superellipse(a, hw, 64, 10.0)
    base = min(deck_z(cx + px, py) for px, py in plan) - 0.1
    edge = max(deck_z(cx + px, py) for px, py in plan) + h

    def ring(sx, sy, z0, s=1.0):
        return [(cx + px * sx * s, py * sy * s, z0 + camber * (1 - (py * sy * s / hw) ** 2)) for px, py in plan]
    rings = [[(cx + px, py, base) for px, py in plan]]
    rings.append(ring(tumble, tumble, edge))
    lx, ly = tumble + lip / a, tumble + lip / hw
    rings += [ring(lx, ly, edge), ring(lx, ly, edge + 0.035), ring(tumble, tumble, edge + 0.045)]
    roof0 = len(rings) - 1
    for sc in (0.8, 0.55, 0.3, 0.08):
        rings.append(ring(tumble, tumble, edge + 0.045, sc))
    v, f, uv, fv = loft(rings, cap_start=False)
    seg = len(plan)
    mi = [(3 if glass_roof and (k // seg >= roof0 or j < 0) else 0) for k, j in enumerate(fv)]
    return (v, f, uv, fv), mi, (cx, a, hw * (1 + tumble) / 2, base + 0.1, edge)


def window_box(cx, cz, y, w, hgt, depth=0.03, along='x', e=6.0, n=20):
    """Dark tinted window or porthole set flush into a wall facing +/-y (along='x') or +/-x (along='y')."""
    prof = superellipse(w / 2, hgt / 2, n, e)
    rings = []
    for off in (-depth, 0.007):
        if along == 'x':
            rings.append([(cx + pu, y + math.copysign(off, y), cz + pv) for pu, pv in prof])
        else:
            rings.append([(y + math.copysign(off, y), cx + pu, cz + pv) for pu, pv in prof])
    return loft(rings)


def build_deck_gear(mats, parent):
    parts = []
    houses = [  # (x0, x1, half width, side height, camber, windows per side, glass roof)
        (-9.0, -6.6, 1.05, 0.46, 0.07, 3, False),       # doghouse / companionway
        (-4.8, -1.4, 0.90, 0.30, 0.06, 4, False),       # saloon house
        (4.4, 5.8, 0.50, 0.17, 0.04, 0, True),          # skylights forward of the mast
        (8.6, 9.5, 0.40, 0.15, 0.03, 0, True),
        (13.0, 13.8, 0.40, 0.05, 0.0, 0, True),         # flush fore hatch
        (-18.1, -17.4, 0.36, 0.04, 0.0, 0, True),       # flush lazarette hatch
    ]
    for x0, x1, hw, h, cam, nw, glass in houses:
        geo, mi, (cx, a, wy, zdeck, edge) = deckhouse(x0, x1, hw, h, cam, glass_roof=glass)
        parts.append((geo, mi))
        if nw:
            wz = zdeck + 0.1 + 0.55 * (edge - zdeck - 0.1)
            span = 1.4 * a
            for k in range(nw):
                wx = cx - 0.5 * span + span * (k + 0.5) / nw
                for s in (1, -1):
                    parts.append((window_box(wx, wz, s * wy, 0.34 * min(1, span / nw / 0.5), 0.13), 3))
    # round portholes in the doghouse's aft face
    cx = -7.8
    for s in (1, -1):
        parts.append((window_box(s * 0.45, deck_z(-9.0, 0.45) + 0.28, -9.0 + 0.002, 0.18, 0.18, along='y', e=2.0,
                                 n=24), 3))
    # varnished coamings around the cockpits
    for key, (x0, x1, hw, d) in COCKPITS.items():
        ccx, a = 0.5 * (x0 + x1), 0.5 * (x1 - x0)
        inner = superellipse(a, hw, 64, COCKPIT_E)
        outer = superellipse(a + 0.06, hw + 0.06, 64, COCKPIT_E)
        rr = []
        for pl, dz in ((outer, -0.04), (outer, 0.07), (inner, 0.07), (inner, -0.04), (outer, -0.04)):
            rr.append([(ccx + px, py, deck_z(ccx + px, py) + dz) for px, py in pl])
        parts.append((loft(rr, cap_start=False, cap_end=False), 0))
    # sheet winches: primaries beside the working cockpit, then along the side decks
    for wx, wy in ((-12.2, 1.95), (-10.4, 2.15), (-5.8, 2.55), (0.2, 2.6), (3.6, 2.5)):
        for s in (1, -1):
            zb = deck_z(wx, wy)
            parts.append((tube((wx, s * wy, zb - 0.05), (wx, s * wy, zb + 0.42), 0.21, 0.17, 14), 1))
    # steering pedestal and binnacle on the helm cockpit sole, wheel just aft of it
    wx, zf = -14.6, cockpit_floor("helm")
    parts.append((tube((wx, 0, zf - 0.02), (wx, 0, zf + 0.9), 0.13, 0.10, 14), 0))
    parts.append((tube((wx, 0, zf + 0.9), (wx, 0, zf + 1.02), 0.17, 0.17, 18), 1))
    parts.append((tube((wx, 0, zf + 1.02), (wx, 0, zf + 1.12), 0.15, 0.04, 18), 1))
    hub = Vector((wx - 0.28, 0, zf + 0.95))
    parts.append((tube((wx, 0, hub.z), tuple(hub), 0.04, n=10), 1))
    R, n = 0.85, 40
    for k in range(n):
        a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        p0 = hub + Vector((0, R * math.cos(a0), R * math.sin(a0)))
        p1 = hub + Vector((0, R * math.cos(a1), R * math.sin(a1)))
        parts.append((tube(p0, p1, 0.035, n=8), 0))
    for k in range(10):
        a = 2 * math.pi * k / 10
        parts.append((tube(hub, hub + Vector((0, R * math.cos(a), R * math.sin(a))), 0.022, n=6), 1))
    # varnished capping rail along the sheer
    rings = []
    for x in np.linspace(X_STERN + 0.75, X_BOW - 0.35, 140):
        rings.append((x, half_b(x)))
    for s in (1, -1):
        rr = []
        for x, B in rings:
            yc, zb = s * (B - 0.07), deck_z(x, B - 0.07)
            rr.append([(x, yc + s * py, zb - 0.03 + pz) for py, pz in superellipse(0.065, 0.085, 12, 3.0)])
        parts.append((loft(rr), 0))
    # gold cove stripe just under the gunwale, following the hull (and the transom rake) aft
    for s in (1, -1):
        rr = []
        for x in np.linspace(X_STERN + 0.52, X_BOW - 0.45, 240):
            zs, zc, B = sheer(x), canoe(x), max(half_b(x), 0.02)
            r = min(0.07, 0.25 * B, 0.3 * max(zs - zc, 0.02))
            zt = zs - r
            D = max(zt - zc, 0.01)
            fr = (x - X_STERN) / LOA
            z = zs - 0.15
            u = min(max((zt - z) / D, 0.0), 1.0)
            y = B * max(1 - u ** sec_a(fr), 0.0) ** sec_c(fr) + 0.009
            w = max(0.0, 1.0 - (x - X_STERN) / 1.2)
            xx = x - TRANSOM_RAKE * w * (z - zc)
            rr.append([(xx, s * (y + py), z + pz) for py, pz in superellipse(0.005, 0.017, 10, 4.0)])
        parts.append((loft(rr), 2))
    v, f, uv, mi = merge(parts)
    return new_obj("Deck_Fittings", v, f, uv, [mats["varnish"], mats["hardware"], mats["gold"], mats["glass"]], mi,
                   parent=parent)


# ---------------------------------------------------------------- rig
def ell_bar(p0, p1, a0, b0, a1, b1, cdir=(1, 0, 0), n=14):
    """Elliptical bar (spreader): chord a along cdir, thickness b across it."""
    p0, p1 = Vector(p0), Vector(p1)
    d = (p1 - p0).normalized()
    c = Vector(cdir)
    c = (c - d * c.dot(d)).normalized()
    w = d.cross(c)
    rings = []
    for p, a, b in ((p0, a0, b0), (p1, a1, b1)):
        rings.append([tuple(p + a * math.cos(2 * math.pi * k / n) * c + b * math.sin(2 * math.pi * k / n) * w)
                      for k in range(n)])
    return loft(rings)


# Park Avenue boom half-section (y, z) from the bottom centre round to the floor of the flared trough
PA_HALF = [(0.0, -0.27), (0.15, -0.26), (0.22, -0.21), (0.25, -0.10), (0.28, 0.06), (0.34, 0.22), (0.37, 0.28),
           (0.33, 0.30), (0.27, 0.22), (0.14, 0.19), (0.0, 0.18)]
BOOM_RISE = 0.9                                 # boom cocked up aft (baked into the mesh)


def build_mast(mats, parent):
    """Pivot_Mast: carbon mast with four swept spreader sets and discontinuous standing rigging, origin at the mast
    step on deck. Pivot_Boom is a child with its origin on the gooseneck."""
    step_z = deck_z(MAST_X, 0)
    H = MASTHEAD_Z - step_z
    rings = []
    n_st = 28
    for k in range(n_st):
        t = k / (n_st - 1)
        taper = 1.0 if t < 0.72 else 1.0 - 0.55 * ((t - 0.72) / 0.28) ** 1.4
        chord, width = 0.78 * taper, 0.48 * taper
        z = -0.4 + (H + 0.4) * t
        sec = []
        for j in range(24):                               # pear-shaped mast section, round leading edge
            a = 2 * math.pi * j / 24
            c, s = math.cos(a), math.sin(a)
            xx = 0.5 * chord * c + (0.12 * chord if c < 0 else 0) * c
            yy = 0.5 * width * s * (1.0 - 0.25 * max(0.0, -c))
            sec.append((xx, yy, z))
        rings.append(sec)
    parts = [(loft(rings), 0)]
    chain_x = -0.6
    yb = half_b(MAST_X + chain_x) - 0.15
    zc = deck_z(MAST_X + chain_x, yb) - step_z
    spr = [(0.22, 2.9), (0.42, 2.55), (0.61, 2.1), (0.79, 1.55)]
    for s in (1, -1):
        prev = (chain_x, s * yb, zc)
        roots, tips = [], []
        for frac, L in spr:
            z = H * frac
            root, tip = (-0.05, s * 0.2, z), (-0.06 * L, s * L, z + 0.22)
            parts.append((ell_bar(root, tip, 0.11, 0.035, 0.065, 0.022), 0))
            parts.append((tube(prev, tip, 0.022, n=6), 1))  # verticals over each spreader tip
            roots.append(root); tips.append(tip)
            prev = tip
        parts.append((tube(prev, (0.0, s * 0.18, H * 0.93), 0.02, n=6), 1))
        # diagonals: chainplate to the first spreader root, then each tip to the next root
        parts.append((tube((chain_x + 0.4, s * yb, zc), (0, s * 0.22, H * spr[0][0]), 0.022, n=6), 1))
        for k in range(len(spr) - 1):
            parts.append((tube(tips[k], (0, s * 0.2, H * spr[k + 1][0]), 0.018, n=6), 1))
    fz = deck_z(FORESTAY_X, 0) - step_z
    parts.append((tube((0.35, 0, H * 0.9), (FORESTAY_X - MAST_X, 0, fz + 0.1), 0.03, n=8), 1))
    sz = deck_z(X_STERN + 0.4, 0) - step_z
    parts.append((tube((-0.3, 0, H - 0.2), (X_STERN + 0.4 - MAST_X, 0, sz + 0.1), 0.025, n=8), 1))
    v, f, uv, mi = merge(parts)
    mast = new_obj("Pivot_Mast", v, f, uv, [mats["spar"], mats["rigging"]], mi, parent=parent)
    mast.location = (MAST_X, 0, step_z)
    # Park Avenue boom: wide flat-topped section with a flared trough, tapered at both ends, cocked up aft
    prof = PA_HALF + [(-y, z) for y, z in reversed(PA_HALF[1:-1])]
    rings = []
    n_b = 28
    for k in range(n_b):
        t = k / (n_b - 1)
        sc = min(1.0, 0.72 + 0.28 * t / 0.08) * (1.0 if t < 0.82 else 1.0 - 0.3 * (t - 0.82) / 0.18)
        x = -0.35 - BOOM_LEN * t
        rings.append([(x, y * sc, z * sc + BOOM_RISE * t) for y, z in prof])
    v, f, uv, _ = loft(rings)
    boom = new_obj("Pivot_Boom", v, f, uv, [mats["spar"]], parent=mast)
    boom.location = (0, 0, BOOM_Z - step_z)
    return mast


def build_rudder(mats, parent):
    """Rudder hung on the keel trailing edge. Rudder_Axis (empty) carries the raked hinge; its child Pivot_Rudder
    turns about its own local up axis (glTF +Y) with the helm."""
    top, bot = Vector((HINGE_TOP[0], 0, HINGE_TOP[1])), Vector((HINGE_BOT[0], 0, HINGE_BOT[1]))
    up = (top - bot).normalized()
    fwd = Vector((0, 1, 0)).cross(up).normalized()        # perpendicular to the hinge, pointing forward
    if fwd.x < 0:
        fwd = -fwd
    frame = Matrix((fwd, Vector((0, 1, 0)), up)).transposed().to_4x4()   # local X fwd-ish, Y port, Z along hinge
    frame.translation = top
    inv = frame.inverted()
    # horizontal foil waterlines from the keel bottom up into the counter
    z_top = canoe(HINGE_TOP[0] - 1.8) + 0.06
    rings = []
    n_st = 26
    for k in range(n_st):
        t = k / (n_st - 1)
        z = HINGE_BOT[1] + (z_top - HINGE_BOT[1]) * t      # flat bottom flush with the keel bottom
        le = hinge_x(z) + 0.03                           # tucked into the keel's trailing edge
        c = 1.65 + 0.6 * ((z - HINGE_BOT[1]) / (HINGE_TOP[1] - HINGE_BOT[1])) ** 0.7
        tip = 1.0
        sec = []
        n = 28
        for j in range(n):
            a = 2 * math.pi * j / n
            xi = 0.5 - 0.5 * math.cos(a)
            yy = 0.5 * 0.13 * c * naca_norm(xi) * (1 if j <= n // 2 else -1) * max(tip, 0.7)
            yy = max(min(yy, KEEL_TE_T + 0.01), -KEEL_TE_T - 0.01) if xi < 0.15 else yy
            sec.append(inv @ Vector((le - xi * c, yy, z)))
        rings.append([tuple(p) for p in sec])
    v, f, uv, _ = loft(rings)
    axis = bpy.data.objects.new("Rudder_Axis", None)
    bpy.context.scene.collection.objects.link(axis)
    axis.parent = parent
    axis.matrix_world = frame
    rud = new_obj("Pivot_Rudder", v, f, uv, [mats["bottom"]], parent=axis)
    return rud


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    teak = teak_image(os.path.join(ROOT, "build", "textures", "j-class_teak_deck.png"))
    mats = {                                                             # Rainbow (JH2) black and gold scheme
        "livery": material("Hull_Livery", (0.006, 0.006, 0.007), 0.10, coat=1.0),   # gloss jet black topsides
        "boot": material("Boot_Top", (0.92, 0.91, 0.86), 0.3),
        "bottom": material("Antifouling", (0.16, 0.022, 0.018), 0.8),             # deep dark red, matte
        "deck": material("Deck_Teak", (0.55, 0.38, 0.22), 0.75, image=teak),       # matte laid teak
        "varnish": material("Varnish_Mahogany", (0.26, 0.085, 0.03), 0.12, coat=1.0),
        "hardware": material("Hardware_Chrome", (0.75, 0.75, 0.76), 0.2, 1.0),
        "gold": material("Gold_Cove", (1.0, 0.71, 0.29), 0.22, 1.0),
        "glass": material("Glass_Tinted", (0.012, 0.016, 0.02), 0.04, coat=0.5),
        "spar": material("Spar_Carbon", (0.022, 0.022, 0.025), 0.38, 0.0, coat=0.25),  # satin black carbon
        "rigging": material("Rigging_Rod", (0.03, 0.03, 0.035), 0.45, 0.3),
    }
    root = bpy.data.objects.new("JClass", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_deck_gear(mats, root)
    build_mast(mats, root)
    build_rudder(mats, root)

    import bmesh
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    bpy.context.view_layer.update()
    hull = bpy.data.objects["Hull"]
    carve_cockpits(hull, build_cockpit_cutters(mats))
    deck_planar_uv(hull, "Deck_Teak")
    bpy.context.view_layer.update()
    # report principal dimensions
    hull = bpy.data.objects["Hull"]
    co = np.array([hull.matrix_world @ v.co for v in hull.data.vertices])
    rud = bpy.data.objects["Pivot_Rudder"]
    rco = np.array([rud.matrix_world @ v.co for v in rud.data.vertices])
    mast = bpy.data.objects["Pivot_Mast"]
    mco = np.array([mast.matrix_world @ v.co for v in mast.data.vertices])
    wl = co[np.abs(co[:, 2]) < 0.04]
    print(f"DIMS LOA {np.ptp(co[:,0]):.2f}  beam {np.ptp(co[:,1]):.2f}  draft {-min(co[:,2].min(), rco[:,2].min()):.2f}  "
          f"LWL~{np.ptp(wl[:,0]):.2f}  masthead {mco[:,2].max():.2f}  tris~{sum(len(p.vertices)-2 for o in scn.objects if o.type=='MESH' for p in o.data.polygons)}")
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "assets"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    import shutil
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    # hull-only sheet: drop the rig so the diagnostic cameras frame the hull
    for n in ("Pivot_Boom", "Pivot_Mast"):
        bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
    for name, rgb in (("Hull_Livery", (0.30, 0.36, 0.45)), ("Deck_Teak", (0.62, 0.50, 0.36)),
                      ("Antifouling", (0.55, 0.32, 0.30))):
        bpy.data.materials[name].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_hull.blend"))
    print("built", SLUG)


main()
