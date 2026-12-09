"""Procedural AC40 (bpy). 1 unit = 1 m, +X bow, -X stern, +Y port, Z = 0 static waterline.

Run:  bash scripts/boat-pipeline/bpy_blender.sh --python scripts/boat-pipeline/build_ac40.py
  or  python3 scripts/boat-pipeline/build_ac40.py   (pip bpy)
Writes build/ac40.blend, build/ac40_sheet.blend (clay colours for render sheets) and
assets/ac40.glb (+Y up), copied to assets/models/boats/ac40/ for the sim.

Sources: AC40 class figures (Wikipedia, McConaghy Boats): hull 11.80 m, beam 3.38 m, draft 3.50 m
foil down, mast 18 m, ~2000 kg, crew of four. Lines follow Grant's notes against the launch-livery
AC40: tall, sharp, nearly plumb V-bow, sheer curving down to a low aft deck, high hard chine with
undercut flanks sweeping into a centreline bustle that runs from the knife forefoot aft, hull tapering
in beam and depth into a thin overhanging ducktail shelf. Curved canting arms (gloss white, carbon
lower leg) with slender bulbs and thin swept high-aspect T-wings; slim raked T rudder through the
shelf with a deck fairing; twin rounded crew pods either side of a smooth spine; 18 m D-section wing
mast, slim bowsprit, flush fittings, low traveller arch. Livery: white hull and bustle, triangle
halftone fade into gloss black aft topsides, outlined AC40 graphic with cyan slashes.
"""
import math, os
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SLUG = "ac40"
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


# ---------------------------------------------------------------- mesh helpers
def new_obj(name, verts, faces, uvs=None, mats=None, mat_idx=None, parent=None, sharp_deg=38):
    me = bpy.data.meshes.new(name)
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
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(sharp_deg))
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
        if cap == "ngon":
            ring = [i * n + j for j in range(n)]
            faces.append(tuple(ring[::-1]) if flip else tuple(ring)); fv.append(-1)
        elif cap:
            c = len(verts)
            verts.append(tuple(np.array(rings[i]).mean(axis=0)))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a, b = i * n + j, i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b)); fv.append(-1)
    return verts, faces, uvs, fv


def material(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*rgb, 1.0)
    return m


def naca(n=14, t=0.12):
    """Closed symmetric section, unit chord, x 0 (LE) .. 1 (TE): list of (x, y)."""
    xs = [(1 - math.cos(math.pi * k / n)) / 2 for k in range(n + 1)]
    yt = [5 * t * (0.2969 * math.sqrt(x) - 0.1260 * x - 0.3516 * x**2 + 0.2843 * x**3 - 0.1036 * x**4) for x in xs]
    upper = [(x, y) for x, y in zip(xs, yt)][::-1]            # TE -> LE
    lower = [(x, -y) for x, y in zip(xs, yt)][1:-1]           # LE -> TE (no duplicates)
    return upper + lower


def smooth_path(ctrl, per_seg=8):
    """Catmull-Rom through control points."""
    P = [np.array(p, float) for p in ctrl]
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per_seg):
            t = k / per_seg
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2*p0 - 5*p1 + 4*p2 - p3) * t**2 + (-p0 + 3*p1 - 3*p2 + p3) * t**3))
    out.append(P[-2])
    return out


def dsec(n=20, t=0.30, te=0.16, nose=0.30):
    """Wing-mast section, unit chord: elliptical rounded leading edge, straight taper to a narrow
    squared trailing edge (TE upper -> LE -> TE lower)."""
    xs = [(1 - math.cos(math.pi * k / n)) / 2 for k in range(n + 1)]
    hh = lambda x: 0.5 * t * (math.sqrt(max(1 - (1 - x / nose) ** 2, 0.0)) if x < nose
                              else 1 - (1 - te) * ((x - nose) / (1 - nose)) ** 1.15)
    upper = [(x, hh(x)) for x in xs][::-1]
    lower = [(x, -hh(x)) for x in xs][1:]
    return upper + lower


def sweep(path, chords, thick, chord_dir=(1, 0, 0), le_frac=0.3, n=14, cap=True, sec=None):
    """Sweep a section (NACA unless sec is given) along path; chord stays as close to chord_dir as
    the path allows."""
    sec = sec or naca(n, thick)
    D = np.array(chord_dir, float)
    rings = []
    for i, p in enumerate(path):
        a = path[max(i - 1, 0)]; b = path[min(i + 1, len(path) - 1)]
        T = np.array(b) - np.array(a); T /= np.linalg.norm(T)
        Dp = D - D.dot(T) * T; Dp /= np.linalg.norm(Dp)
        N = np.cross(T, Dp)
        c = chords[i]
        rings.append([np.array(p) + Dp * (le_frac - x) * c + N * y * c for x, y in sec])
    return loft(rings, cap_start=cap, cap_end=cap)


def tube(p0, p1, r0, r1=None, n=12):
    r1 = r0 if r1 is None else r1
    p0, p1 = np.array(p0, float), np.array(p1, float)
    T = p1 - p0; T /= np.linalg.norm(T)
    U = np.cross(T, [0, 0, 1]) if abs(T[2]) < 0.9 else np.cross(T, [1, 0, 0])
    U /= np.linalg.norm(U); V = np.cross(T, U)
    rings = []
    for p, r in ((p0, r0), (p1, r1)):
        rings.append([p + r * (math.cos(2 * math.pi * k / n) * U + math.sin(2 * math.pi * k / n) * V) for k in range(n)])
    return loft(rings)


def merge(parts):
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv
        f += [tuple(i + off for i in face) for face in pf]; mi += [m] * len(pf)
    return v, f, uv, mi




# ---------------------------------------------------------------- principal dimensions
LOA = 11.80                      # hull length (Grant, Dec 7: keep 11.8 m)
SX = LOA / 11.80                 # lines below are drawn on an 11.80 m grid
X_STERN, X_BOW = -LOA / 2, LOA / 2
# Forward hull: "reference" (Dec 8 audit, default) matches the ETNZ and American Magic side photos and the McConaghy
# hero in refs/ac40/: a deep, blunt, rounded nose whose keel stays nearly level to the stem (forefoot ~0.1 m above the
# deepest keel, bow depth ~0.83 of midships) with a full round bow in plan. "lean" is Grant's Dec 8 knife bow (forward
# 35 % about 20-25 % shallower, keel sweeping up into a tight forefoot, fine V planform).
FORWARD_HULL = "reference"
BOW_REV = 0.05                   # stem nearly plumb, top a touch aft of the forefoot
R_FORE = 0.30 if FORWARD_HULL == "reference" else 0.10   # profile radius where the stem turns into the forefoot
R_TOP = 0.14 if FORWARD_HULL == "reference" else 0.0     # profile radius where the foredeck rolls down into the stem
RF = 0.10                        # fillet round the thin ducktail transom edge


def _sx(tbl):
    return [(x * SX, v) for x, v in tbl]


# ---- Longitudinal profile: explicit 11-station control points (QA stations) -------------------------------------------
# Index i sits at x/LOA = i/10 (0 = transom, 10 = stem tip). interp() is a monotone cubic Hermite spline, so moving ONE
# value reshapes only the two spans beside that station and never overshoots. qa_pipeline/boat_qa.py --mode compare
# prints err_top / err_bot at these same 11 stations (e.g. "x=0.50: deck +19% too high" -> lower Z_SHEER_ST[5]/Z_DECK_ST[5]).
ST = tuple(i / 10 for i in range(11))


def _st(vals):
    return [(X_STERN + t * LOA, v) for t, v in zip(ST, vals)]


#              x/LOA: 0.0    0.1    0.2    0.3    0.4    0.5    0.6    0.7    0.8    0.9    1.0
Z_SHEER_ST = [0.470, 0.588, 0.840, 0.974, 1.028, 1.054, 1.087, 1.047, 1.027, 1.028, 1.100]   # sheerline (m above WL)
Z_KEEL_ST = [0.270, 0.136, -0.092, -0.213, -0.267, -0.280, -0.267, -0.240, -0.200, -0.106, -0.020]  # keel line
Z_DECK_ST = [0.010, 0.025, 0.055, 0.075, 0.060, 0.060, 0.060, 0.100, 0.120, 0.100, 0.000]   # centreline deck rise over sheer (foredeck camber)
# Chine as a FRACTION of the local hull depth: z_chine = Z_keel + f * (Z_sheer - Z_keel), so 0 = keel line, 1 = sheerline.
# Sampled from a natural cubic spline through the QA anchors f(0)=.55 f(.25)=.52 f(.5)=.48 f(.7)=.30 f(.85)=.12 f(1)=.05:
# a broad topside (about half the depth) from the transom to the foil arm, one continuous sweep down to a tall wall at the bow.
#             x/LOA: 0.0    0.1    0.2    0.3    0.4    0.5    0.6    0.7    0.8    0.9    1.0
F_CHINE_ST = [0.62, 0.62, 0.62, 0.62, 0.62, 0.62, 0.60, 0.55, 0.48, 0.42, 0.38]
# Bow tuck ("chord cuts"): forward of the foil arm the chine is pulled inboard of the deck edge by this many metres, so the
# topside becomes a concave cove sweeping in from the wide shoulder (tulip section, as in the head-on GB1 photo) and the
# diagonal chine crease reads as the shadow line in the side photos. 0 = chine under the deck edge (aft, midships).
#              x/LOA: 0.0  0.1  0.2  0.3  0.4  0.5   0.6   0.7   0.8   0.9   1.0
Z_SCOOP_ST = [0.0] * 11            # bow tuck disabled: tumblehome comes from radii()[2] instead
SCOOP = _st(Z_SCOOP_ST)
DECK_CROWN_SHARE = 0.6           # part of that rise that is a cross-deck crown; the rest is the raised centre spine


# Half-breadth at the high hard chine (the widest point): fine ogive entry over the forward 35 %
# closing to a sharp pointed bow, widest just aft of midships, tapering hard aft into the ducktail
F_CHINE = _st(F_CHINE_ST)
HB = _sx([(-5.90, 0.22), (-5.75, 0.42), (-5.50, 0.62), (-5.00, 0.92), (-4.50, 1.16), (-3.50, 1.46), (-2.50, 1.62), (-0.50, 1.69),
          (0.10, 1.68), (0.70, 1.62), (1.70, 1.51), (2.90, 1.32), (4.43, 1.04), (5.04, 0.77), (5.65, 0.38),
          (5.82, 0.17), (5.90, 0.004)])  # fore half-breadths digitised from the Dec 8 blueprint plan (finer entry)
# tall forward freeboard curving smoothly down to the low aft deck
SHEER = _st(Z_SHEER_ST)
# centreline keel line (bottom of the bustle): deepest under the cockpits, curving smoothly up through
# a long forefoot into the tall stem, and rising aft to a transom with real structural depth
KEEL = _st(Z_KEEL_ST)
# height of the rounded central bustle (skeg) above the keel line, and its half-width
BUSTLE = _sx([(-5.90, 0.08), (-4.80, 0.20), (-3.50, 0.36), (-1.50, 0.45), (1.00, 0.45), (2.80, 0.40),
              (3.80, 0.32), (4.60, 0.22), (5.20, 0.10), (5.90, 0.0)])   # broad blunt integrated keel (annotated head-on target)
BUSTLE_W = _sx([(-5.90, 0.20), (-4.50, 0.26), (-2.00, 0.34), (0.00, 0.40), (2.50, 0.40), (3.80, 0.36),
                (4.60, 0.30), (5.20, 0.20), (5.90, 0.08)])
# flank exponent below the chine: < 1 tucks the side deeply inward (concave undercut) into the bustle,
# easing to a plain V at the bow
FLANK_P = _sx([(-5.90, 0.60), (-1.00, 0.65), (2.00, 0.65), (4.60, 0.60), (5.90, 0.50)])   # cheek hollow (Bezier handle share)
SPINE_W = 0.48                   # half-width of the raised centre spine (aft of the foredeck)
DECK = _st(Z_DECK_ST)
# Lean forward hull (Grant, Dec 8): forward 35 % about 20-25 % shallower, a finer knife V-entry and a
# lower foredeck crown. Each table takes over from the one above only forward of the foil pockets and
# mast, so everything aft of x = 0.9 is unchanged.
KEEL_F = _sx([(0.90, -0.269), (1.60, -0.235), (2.40, -0.150), (3.20, -0.040), (4.00, 0.070), (4.70, 0.175),
              (5.20, 0.255), (5.55, 0.315), (5.78, 0.380), (5.90, 0.450)])
HB_F = _sx([(1.00, 1.67), (1.80, 1.585), (2.60, 1.43), (3.40, 1.21), (4.10, 0.95), (4.70, 0.70), (5.20, 0.48),
            (5.50, 0.29), (5.70, 0.155), (5.85, 0.04), (5.90, 0.004)])
FLANK_P_F = _sx([(1.60, 0.55), (2.40, 0.55), (3.40, 0.56), (4.40, 0.58), (5.20, 0.62), (5.90, 0.70)])
BUSTLE_F = _sx([(1.60, 0.31), (2.80, 0.18), (3.80, 0.07), (4.60, 0.02), (5.20, 0.0), (5.90, 0.0)])
BUSTLE_W_F = _sx([(1.60, 0.31), (2.50, 0.24), (3.80, 0.12), (4.60, 0.05), (5.20, 0.02), (5.90, 0.01)])
# Reference forward hull (photos): keel nearly level to the stem, full round nose in plan; the flank and bustle keep the
# base tables (strong concave undercut carried well forward, as in the American Magic photo).
HB_R = _sx([(1.00, 1.67), (2.00, 1.60), (3.00, 1.46), (3.80, 1.27), (4.50, 1.03), (5.10, 0.76), (5.40, 0.58),
            (5.60, 0.44), (5.70, 0.396), (5.78, 0.336), (5.84, 0.252), (5.87, 0.183), (5.89, 0.108), (5.897, 0.059),
            (5.90, 0.004)])          # nose: an ellipse 0.30 m long x 0.42 m half-width, round in plan
if FORWARD_HULL == "reference":
    HB_FW, FLANK_P_FW, BUSTLE_FW, BUSTLE_W_FW = HB_R, FLANK_P, BUSTLE, BUSTLE_W
else:
    HB_FW, FLANK_P_FW, BUSTLE_FW, BUSTLE_W_FW = HB_F, FLANK_P_F, BUSTLE_F, BUSTLE_W_F


def _fwd(old, new, x, a, b):
    w = min(max((x - a * SX) / ((b - a) * SX), 0.0), 1.0)
    w = w * w * (3 - 2 * w)
    return interp(old, x) if w == 0 else (1 - w) * interp(old, x) + w * interp(new, x)


def keel_z(x):
    return interp(KEEL, x) if FORWARD_HULL == "reference" else _fwd(KEEL, KEEL_F, x, 0.9, 1.6)


LIV_BELOW = 0.08                 # side band UVs run this far onto the flank below the chine

# Twin crew pods either side of the spine, each split by a low seat back into trimmer (fwd) and helm
X_T0, X_T1 = -4.35 * SX, -0.40 * SX
X_DIV = -2.30 * SX
TRENCH_D = 0.36
DIV_D = 0.22                     # pod depth over the seat back between the two seats
POD_WALL = 0.55                  # length of the eased end walls
POD_CORNER = 0.45                # plan radius of the pod ends
COAM = 0.035                     # low rolled aero coaming along the pod's outer edge
# Deck columns at a nominal 1.55 m half-deck: spine (0-5), dished pod floor (6-11), coaming (12-13),
# side deck (14-17)
DECK_N = [0.0, 0.10, 0.18, 0.25, 0.31, 0.37, 0.50, 0.62, 0.74, 0.86, 0.96, 1.04,
          1.13, 1.20, 1.28, 1.37, 1.46, 1.55]
POD_DISH = [0.22, 0.62, 0.92, 1.0, 0.70, 0.22]   # floor depth factor per pod column: rounded pod
ND = len(DECK_N)
POD_COLS = range(6, 12)
NU = 36

# Appendage / rig stations
X_FOIL = -0.05 * SX              # cant axis just aft of the mast
FOIL_TIP_Z = -2.98               # blueprint draft 2.98 m (foils down)
X_MAST = 0.40 * SX
MAST_LEN = 18.00
MAST_RAKE = math.radians(3.0)
SPREADER_H = 9.30
SPREADER_L = 1.00
SPREADER_SWEEP = math.radians(25)
X_RUD = X_STERN - 0.12           # rudder stock axis, hung on the transom
# recessed pocket round each foil arm's exit just under the chine (ellipse half-axes, depth)
PK_X, PK_Z, PK_D = 0.80, 0.22, 0.05
RUD_TIP_Z = -2.40


# ---------------------------------------------------------------- hull
def edge_hb(x):
    return max(_fwd(HB, HB_FW, x, 1.0, 1.6), 0.004)


def radii(x):
    s = min(1.0, edge_hb(x) / 0.6)
    dr = min(1.0, (interp(SHEER, x) - chine_z(x)) / 0.22)          # the shoulder closes up into the ducktail
    return 0.12 * s * max(dr, 0.35), 0.22 * s * max(dr, 0.4), 0.12 * s * dr   # deck-edge r, chine r, tumblehome


def chine_hb(x):
    """Half-breadth at the chine: the deck-edge breadth less the bow tuck."""
    return edge_hb(x) - min(max(interp(SCOOP, x), 0.0), 0.55 * edge_hb(x))


def deck_hb(x):
    return edge_hb(x) - radii(x)[2]


def chine_z(x):
    return keel_z(x) + interp(F_CHINE, x) * (interp(SHEER, x) - keel_z(x))


def spine_w(x):
    return SPINE_W + 0.45 * ramp(x, 1.5, 3.5)


def deck_z(x, y=0.0):
    yd = deck_hb(x)
    rise = interp(DECK, x)
    c = DECK_CROWN_SHARE * min(1.0, yd / 0.8) * (1 - min(abs(y) / max(yd, 1e-6), 1.0) ** 2)
    q = abs(y) / spine_w(x)
    sp = (1 - DECK_CROWN_SHARE) * math.cos(0.5 * math.pi * q) ** 2 if q < 1 else 0.0
    return interp(SHEER, x) + rise * (c + sp)


def ramp(v, a, b):
    return min(max((v - a) / (b - a), 0.0), 1.0)


def pod_depth(x):
    if not X_T0 <= x <= X_T1:
        return 0.0
    e = min((x - X_T0) / POD_WALL, (X_T1 - x) / POD_WALL, 1.0)
    d = TRENCH_D * e * e * (3 - 2 * e)                   # eased, sloping end walls
    g = 1 - ramp(abs(x - X_DIV), 0.08, 0.30)             # low rounded seat back between the seats
    g = g * g * (3 - 2 * g)
    return d * (1 - (1 - DIV_D / TRENCH_D) * g)


def coaming(x):
    """Raised rim along the trench's outer edge; it fades out round the rounded trench corners."""
    return COAM * ramp(x, X_T0, X_T0 + POD_CORNER) * (1 - ramp(x, X_T1 - POD_CORNER, X_T1))


def pod_inset(x):
    if X_T0 <= x <= X_T1:
        e = min(x - X_T0, X_T1 - x)
        if e < POD_CORNER:
            return POD_CORNER * (1 - math.sqrt(max(1 - (1 - e / POD_CORNER) ** 2, 0.0)))
    return 0.0


def deck_cols(x, k):
    ys = [yn * k for yn in DECK_N]
    a = pod_inset(x)
    if a > 0:
        ys[6] += a; ys[11] -= a; ys[12] -= a; ys[13] -= a
        for c in (7, 8, 9, 10):
            ys[c] = ys[6] + (ys[11] - ys[6]) * (c - 6) / 5
    return ys


_FP = {}


def _fp(x):
    k = round(float(x), 6)
    if k not in _FP:
        _FP[k] = (chine_z(x), _fwd(BUSTLE, BUSTLE_FW, x, 1.6, 2.4), keel_z(x), chine_hb(x),
                  _fwd(BUSTLE_W, BUSTLE_W_FW, x, 1.6, 2.4),
                  _fwd(FLANK_P, FLANK_P_FW, x, 1.6, 2.4))
    return _FP[k]


def flank_arr(x, s):
    """Points (y, z) on the underbody at parameters s (1 at the chine .. 0 on the keel line). A tall, narrow elliptical
    keel blade runs straight into a hollow 'gull-wing' cheek: a cubic Bezier that leaves the blade with the blade's own
    vertical tangent (no crease), sweeps outward in a deep concave scoop and meets the chine nearly flat (cobra-hood
    underside). FLANK_P is the hollow: the share of the cheek rise the vertical handle carries."""
    zc, D, kl, yu, bw, P = _fp(x)
    D = min(D, 0.85 * (zc - kl))
    wb = min(bw, 0.5 * yu)
    s = np.asarray(s, float)
    y = yu * s
    q = np.clip(y / max(wb, 1e-6), 0, 1)
    zb_ = kl + D * (1 - np.sqrt(np.maximum(1 - q * q, 0)))          # elliptical blade, vertical tangent at y = wb
    R = max(zc - kl - D, 0.04)
    u = np.linspace(0, 1, 400)
    p0, p1, p2, p3 = (wb, kl + D), (wb, kl + D + P * R), (wb + 0.55 * (yu - wb), zc - 0.02 * R), (yu, zc)
    by = sum(c * v[0] for c, v in zip(((1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u ** 2 * (1 - u), u ** 3), (p0, p1, p2, p3)))
    bz = sum(c * v[1] for c, v in zip(((1 - u) ** 3, 3 * u * (1 - u) ** 2, 3 * u ** 2 * (1 - u), u ** 3), (p0, p1, p2, p3)))
    zf = np.interp(y, by, bz)
    return y, np.where(y < wb, zb_, zf)


def flank(x, s):
    y, z = flank_arr(x, s)
    return float(y), float(z)


def under_z(x, y):
    """Hull underside height at half-breadth y."""
    return flank(x, min(max(y / chine_hb(x), 0.0), 1.0))[1]


def flank_s_at(x, z):
    lo, hi = 0.0, 1.0
    for _ in range(40):
        m = 0.5 * (lo + hi)
        if flank(x, m)[1] > z:
            hi = m
        else:
            lo = m
    return 0.5 * (lo + hi)


def foil_z():
    return chine_z(X_FOIL) - 0.10


def pocket_w(x, z):
    """Weight (0..1) of the recessed foil-arm pocket at a side point."""
    e = math.hypot((x - X_FOIL) / PK_X, (z - foil_z()) / PK_Z)
    if e >= 1.0:
        return 0.0
    return 1.0 if e <= 0.6 else 0.5 * (1 + math.cos(math.pi * (e - 0.6) / 0.4))


def side_y(x, z):
    """Half-breadth of the (un-pocketed) hull side at height z, from the deck edge to the keel."""
    pts = raw_half(x, pocket=False)[I_LIP:]
    zz = [p[2] for p in pts][::-1]
    yy = [p[1] for p in pts][::-1]
    return float(np.interp(z, zz, yy))


# indices into the half-section polyline: deck 0..ND-1, lip ..I_LIP, shoulder ..I_TOP,
# chine ..I_CHN, upper flank (livery side band) ..I_BAND, then flank and bustle to the keel
I_LIP = ND + 3
I_TOP = I_LIP + 8
I_CHN = I_TOP + 3
I_BAND = I_CHN + 6


def raw_half(x, pocket=True):
    """Port half polyline from the deck centre to the bottom centreline (before the bow shaping)."""
    zs = interp(SHEER, x)
    ysE = edge_hb(x)
    ysC = chine_hb(x)
    rt, rc, fl = radii(x)
    yd = ysE - fl
    k = (yd - rt) / DECK_N[-1]
    dep, cm = pod_depth(x), coaming(x)
    pts = []
    for c, y in enumerate(deck_cols(x, k)):              # spine, trench floor, coaming, side deck
        z = deck_z(x, y)
        if c in POD_COLS:
            z = max(z - dep * POD_DISH[c - 6], under_z(x, y) + 0.12) if dep > 0 else z
        elif c in (12, 13):
            z += cm
        pts.append((x, y, z))
    zt = zs - rt
    for a in np.linspace(90, 0, 5)[1:]:                  # rounded deck-edge lip
        r = math.radians(a)
        pts.append((x, yd - rt + rt * math.cos(r), zt + rt * math.sin(r)))
    zc = chine_z(x)
    K = np.array([ysC, zc])                              # the hard chine corner
    sh = lambda t: np.array([yd + (ysC - yd) * math.sin(0.5 * math.pi * t), zt + (zc - zt) * t])
    dsh = sh(1.0) - sh(0.97); dsh /= np.linalg.norm(dsh)
    fpt = lambda s: np.array(flank(x, s))
    dfl = fpt(0.97) - fpt(1.0); dfl /= np.linalg.norm(dfl)
    a0 = min(rc, 0.45 * (zt - zc))
    for t in np.linspace(0, 1, 9)[1:]:                   # shoulder, flaring out to the chine (concave bow scoop)
        p = sh(t)
        if t == 1.0:
            p = K - dsh * a0
        pts.append((x, p[0], p[1]))
    P0, P2 = K - dsh * a0, K + dfl * a0
    for t in (0.25, 0.5, 0.75):                          # crisp rolled chine
        p = (1 - t) ** 2 * P0 + 2 * (1 - t) * t * K + t * t * P2
        pts.append((x, p[0], p[1]))
    s0 = flank_s_at(x, P2[1])
    zb = max(zc - LIV_BELOW, keel_z(x) + 0.35 * (zc - keel_z(x)))
    sb = flank_s_at(x, zb)
    for s in np.linspace(s0, sb, 6):                     # upper flank (side band)
        p = fpt(s)
        pts.append((x, p[0], p[1]))
    fy, fz = flank_arr(x, np.linspace(sb, 0, 1500))      # undercut flank sweeping into the bustle,
    arc = np.concatenate([[0], np.cumsum(np.hypot(np.diff(fy), np.diff(fz)))])   # even by arc length
    for u in np.linspace(0, arc[-1], NU + 1)[1:]:
        pts.append((x, float(np.interp(u, arc, fy)), float(np.interp(u, arc, fz))))
    if pocket and abs(x - X_FOIL) < PK_X:                # recessed pocket round the foil-arm exit
        for i in range(I_LIP + 1, len(pts) - 1):
            px, py, pz = pts[i]
            pts[i] = (px, py - PK_D * pocket_w(px, pz), pz)
    return pts


def half_section(x):
    pts = raw_half(x)
    x0 = X_BOW - 1.2
    if x > x0 and BOW_REV:                               # stem nearly plumb, top a touch aft
        w = ((x - x0) / 1.2) ** 2
        zb, zt = pts[-1][2], pts[0][2]
        pts = [(px - BOW_REV * w * min(max((pz - zb) / (zt - zb), 0.0), 1.0), py, pz) for px, py, pz in pts]
    if FORWARD_HULL == "reference":
        # round nose in profile: over the last R_FORE / R_TOP m the keel rises and the foredeck rolls down along
        # quarter circles, and every point of the section is remapped linearly between them (no clamped flats)
        q = lambda r: r * (1 - math.sqrt(max(1 - ((x - (X_BOW - r)) / r) ** 2, 0.0))) if x > X_BOW - r else 0.0
        dB, dT = q(R_FORE), q(R_TOP)
        if dB or dT:
            zb, zt = pts[-1][2], max(p[2] for p in pts)
            span = max(zt - zb, 1e-6)
            sc = max(span - dB - dT, 0.02 * span) / span
            pts = [(px, py, zb + dB + (pz - zb) * sc) for px, py, pz in pts]
        return pts
    xf = X_BOW - R_FORE
    if x > xf:                                           # stem turns crisply into the knife forefoot
        tt = (x - xf) / R_FORE
        floor = pts[-1][2] + R_FORE * (1 - math.sqrt(max(1 - tt * tt, 0.0)))
        pts = [(px, py, max(pz, floor)) for px, py, pz in pts]
    return pts


def full_section(x):
    half = half_section(x)
    return half + [(px, -py, pz) for px, py, pz in half[1:-1]][::-1]


def stations():
    xs = list(np.linspace(X_STERN + RF, X_BOW - 1.0, 160))
    xs += [X_BOW - 1.0 + 1.0 * math.sin(0.5 * math.pi * t) for t in np.linspace(0, 1, 31)[1:]]
    xs += list(np.linspace(X_FOIL - PK_X, X_FOIL + PK_X, 33))
    xs += list(np.linspace(X_T0, X_T1, 90))              # eased pod walls and seat back
    xs += list(np.linspace(X_STERN + RF, X_STERN + 1.6, 30))  # ducktail sweep-up
    walls = [X_T0, X_T1]
    xs = sorted(set(round(x, 5) for x in xs))
    xs = [x for x in xs if min(abs(x - w) for w in walls) > 0.025] + walls
    xs = sorted(xs)
    out = [xs[0]]
    for x in xs[1:]:
        gap = 0.003 if FORWARD_HULL == "reference" and x > X_BOW - 0.3 else 0.012   # finer round nose
        if x - out[-1] > gap:
            out.append(x)
    if FORWARD_HULL == "reference" and out[-1] < X_BOW:  # the loft must close at the stem itself, not ~6 mm short
        out[-1] = X_BOW
    return out


def offset_ring(ring, d):
    """Move a closed (y, z) section polyline inward by d (x unchanged)."""
    P = np.array([[p[1], p[2]] for p in ring])
    area = 0.5 * np.sum(P[:, 0] * np.roll(P[:, 1], -1) - np.roll(P[:, 0], -1) * P[:, 1])
    out = []
    for i in range(len(P)):
        a, b = P[i - 1], P[(i + 1) % len(P)]
        t = b - a; nt = np.linalg.norm(t)
        t = t / nt if nt > 1e-9 else np.array([1.0, 0.0])
        nrm = np.array([-t[1], t[0]]) if area > 0 else np.array([t[1], -t[0]])   # inward
        q = P[i] + d * nrm
        out.append((ring[i][0], q[0], q[1]))
    return out


def band_s(half):
    """Livery coordinate S (0 deck centre .. 1 keel) along a half section: deck 0-0.30 by arc length,
    side band 0.30-0.55 by height (deck edge .. LIV_BELOW under the chine, so side-on graphics keep
    their proportions across the chine), underside 0.55-1 by arc length."""
    P = np.array(half)[:, 1:]
    a = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    z0, z1 = half[I_LIP][2], half[I_BAND][2]
    out = []
    for k in range(len(half)):
        if k <= I_LIP:
            out.append(0.30 * a[k] / max(a[I_LIP], 1e-6))
        elif k <= I_BAND:
            out.append(0.30 + 0.25 * min(max((z0 - half[k][2]) / max(z0 - z1, 1e-6), 0.0), 1.0))
        else:
            out.append(0.55 + 0.45 * (a[k] - a[I_BAND]) / max(a[-1] - a[I_BAND], 1e-6))
    return out


def band_heights(x):
    """(side band height, chine depth) below the deck edge, as band_s maps them."""
    h = raw_half(x, pocket=False)
    return h[I_LIP][2] - h[I_BAND][2], h[I_LIP][2] - chine_z(x)


def build_hull(mats, parent):
    xs = stations()
    base = full_section(xs[0])
    rings, xr = [], []
    for th in np.radians([90.0, 67.5, 45.0, 22.5]):      # rounded transom edge, sternmost first
        r = [[X_STERN + RF - RF * math.sin(th), py, pz] for _, py, pz in offset_ring(base, RF * (1 - math.cos(th)))]
        hn = len(r) // 2 + 1
        for k in range(1, hn):                           # no fold where the offset pinches the chine
            r[k][2] = min(r[k][2], r[k - 1][2])
            if k < hn - 1:
                r[len(r) - k][2] = r[k][2]
        rings.append([tuple(p) for p in r])
        xr.append(X_STERN + RF - RF * math.sin(th))
    rings += [full_section(x) for x in xs]
    xr += xs
    v, f, _, fv = loft(rings, cap_start=False, cap_end="ngon")
    n = len(rings[0]); nh = n // 2 + 1
    kh = lambda j: j if j < nh else n - j
    pod = [pod_depth(x) > 0 or coaming(x) > 0 for x in xr]
    n_loft = len(f)
    mi = []
    for fi, j in enumerate(fv):
        if j < 0:
            mi.append(0); continue
        i = fi // n
        lo, hi = sorted((kh(j), kh((j + 1) % n)))
        inpod = pod[i] or pod[i + 1]
        if hi <= ND - 1:
            if inpod and lo >= 5 and hi <= 12:
                mi.append(3)                             # trench interior: matte carbon
            elif inpod and lo >= 12 and hi <= 14:
                mi.append(2)                             # coaming
            else:
                mi.append(1)
        elif lo >= ND - 1 and hi <= ND + 3:
            mi.append(2)                                 # deck-edge lip
        else:
            mi.append(0)
    # flat vertical transom inside the edge fillet: horizontal strips port-to-starboard
    m = lambda k: k if k in (0, nh - 1) else n - k
    for k in range(nh - 1):
        a, b = k, k + 1
        quad = (a, m(a), m(b), b) if m(a) != a else (a, m(b), b)
        if m(b) == b and m(a) != a:
            quad = (a, m(a), b)
        f.append(quad); mi.append(0)
    ob = new_obj("Hull", v, f, None, [mats["livery"], mats["deck"], mats["trim"], mats["cockpit"]], mi,
                 parent=parent, sharp_deg=48)
    # livery UVs: U stern->bow, V port half 0-0.5 / starboard half 0.5-1 (deck centre -> keel)
    S = [band_s(r[:nh]) for r in rings]
    me = ob.data
    uvl = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        if poly.index >= n_loft or fv[poly.index] < 0:   # transom and stem cap: one solid texel
            uv = (0.0015, 0.40) if poly.index >= n_loft else (0.9985, 0.25)   # white underside texel
            for li in poly.loop_indices:
                uvl.data[li].uv = uv
            continue
        port = sum(me.vertices[vi].co.y for vi in poly.vertices) >= 0
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            i, j = divmod(vi, n)
            uu = min(max((xr[i] - X_STERN) / LOA, 0.0015), 0.9985)
            sv = S[i][kh(j)]
            uvl.data[li].uv = (uu, 0.5 * sv if port else 0.5 + 0.5 * sv)
    wn = ob.modifiers.new("WeightedNormals", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    return ob


def surface_z(x, y):
    """Height of the actual lofted deck surface at (x, |y|)."""
    pts = raw_half(x)[:ND]
    return float(np.interp(abs(y), [p[1] for p in pts], [p[2] for p in pts]))


def build_windscreens(mats, parent):
    """Low tinted aero windscreens molded onto the deck at the front of each trench: the base follows
    the deck surface and the screen's height runs out to nothing at both ends, so it sits flush."""
    k = (deck_hb(X_T1) - radii(X_T1)[0]) / DECK_N[-1]
    yi, yo = 0.56 * k, 1.10 * k
    yc, hw = (yi + yo) / 2, (yo - yi) / 2
    H, R, C = 0.11, 10, 25
    verts, faces = [], []
    for side in (1, -1):
        base = len(verts)
        for r in range(R):
            t = r / (R - 1)
            for c in range(C):
                uu = 2 * c / (C - 1) - 1
                h = H * max(1 - uu ** 4, 0.0) ** 0.6
                y = yc + hw * uu * (1 - 0.12 * t)
                xb = X_T1 + 0.05 + 0.05 * (1 - uu * uu)
                x = xb - 0.36 * (h / H) * t ** 1.5
                z = surface_z(xb, y) - 0.004 + max(h, 0.004) * t
                verts.append((x, side * y, z))
        for r in range(R - 1):
            for c in range(C - 1):
                a = base + r * C + c
                faces.append((a, a + 1, a + C + 1, a + C) if side > 0 else (a, a + C, a + C + 1, a + 1))
    ob = new_obj("Windscreens", verts, faces, None, [mats["window"]], parent=parent, sharp_deg=80)
    sol = ob.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.010
    sol.offset = 1.0
    return ob


def build_foil_pockets(mats, parent):
    """Dark slot at the bottom of each recessed pocket where the foil arm passes into the hull."""
    verts, faces = [], []
    N = 13
    for side in (1, -1):
        base = len(verts)
        for r in range(N):
            for c in range(N):
                s_, t_ = 2 * c / (N - 1) - 1, 2 * r / (N - 1) - 1
                m = max(abs(s_), abs(t_))
                sc = m / max((abs(s_) ** 4 + abs(t_) ** 4) ** 0.25, 1e-9) if m > 0 else 0.0
                x = X_FOIL + 0.44 * s_ * sc
                z = foil_z() - 0.03 + 0.10 * t_ * sc
                y = side_y(x, z) - PK_D * pocket_w(x, z) + 0.006
                verts.append((x, side * y, z))
        for r in range(N - 1):
            for c in range(N - 1):
                a = base + r * N + c
                faces.append((a, a + 1, a + N + 1, a + N) if side < 0 else (a, a + N, a + N + 1, a + 1))
    return new_obj("FoilPockets", verts, faces, None, [mats["cockpit"]], parent=parent, sharp_deg=80)


# ---------------------------------------------------------------- appendages
def foil_pivot(side):
    z = foil_z()
    return (X_FOIL, side * (side_y(X_FOIL, z) - 0.10), z)


def pivot_empty(name, loc, parent, rot=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.parent = parent; e.location = loc; e.rotation_euler = rot
    e.empty_display_size = 0.3
    return e


def bulb(x_nose, y, z, L, R, nr=40, nc=20):
    """Slender torpedo bulb along x: short round nose, long fine taper aft."""
    rings = []
    for kk in range(1, nr):
        s_ = kk / nr
        r = R * math.sqrt(1 - (1 - s_ / 0.25) ** 2) if s_ < 0.25 else R * (1 - ((s_ - 0.25) / 0.75) ** 2) ** 1.4
        r = max(r, 0.003)
        rings.append([(x_nose - L * s_, y + r * math.cos(2 * math.pi * j / nc), z + r * math.sin(2 * math.pi * j / nc))
                      for j in range(nc)])
    return loft(rings)


def merge_mi(parts):
    """merge() with a material index per face: each part is (geometry, int or callable(face_no))."""
    v, f, uv, mi = [], [], [], []
    for (pv, pf, puv, _), m in parts:
        off = len(v); v += pv; uv += puv
        f += [tuple(i + off for i in face) for face in pf]
        mi += [m(k) if callable(m) else m for k in range(len(pf))]
    return v, f, uv, mi


def t_wing(x, y, z, span, c_root, c_tip, thick, droop_deg, W=40):
    """Straight tapered NACA T wing along y, chord parallel to +X, elliptically rounded tips and a
    gentle anhedral droop toward the tips."""
    td = math.tan(math.radians(droop_deg))
    wp, wc = [], []
    for i in range(W + 1):
        q = 2 * i / W - 1; a = abs(q)
        wp.append((x, y + q * span / 2, z - td * (a * span / 2) * (0.6 + 0.4 * a)))
        c = c_root - (c_root - c_tip) * a
        if a > 0.90:
            c *= math.sqrt(max(1 - ((a - 0.90) / 0.10) ** 2, 0.06))
        wc.append(c)
    return sweep(wp, wc, thick, le_frac=0.30, n=18)


def build_foil(side, mats, parent):
    """AC40 canting arm: one clean circular knee sweeps it out of the hull pocket (68 deg off vertical
    turning to 15 deg), then a straight stiff leg runs down to the wing, about 19 deg outboard overall.
    Structural 15 % NACA strut (about 90 mm thick at the knee, 75 mm at the wing), uniform satin carbon.
    Compact torpedo bulb along the hull axis and a 2.5 m tapered 12 % T wing with gentle anhedral.
    Pivot_Foil_* sits on the longitudinal cant axis; FoilArm_* is its mesh."""
    name = "Port" if side > 0 else "Stbd"
    piv = pivot_empty(f"Pivot_Foil_{name}", foil_pivot(side), parent)
    pz = foil_pivot(side)[2]
    rad = math.radians
    dvec = lambda ang: np.array([0.0, side * math.sin(rad(ang)), -math.cos(rad(ang))])
    tz = FOIL_TIP_Z - pz
    ty = abs(tz) * math.tan(rad(19))
    a0, a1 = 68.0, 15.0                                  # knee: start and end angle off vertical
    ay, az = math.cos(rad(a1)) - math.cos(rad(a0)), math.sin(rad(a0)) - math.sin(rad(a1))
    # arc radius R and straight leg L so the arm ends at the wing root: R*ay + L*sin(a1) = ty,
    # R*az + L*cos(a1) = |tz|
    A = np.array([[ay, math.sin(rad(a1))], [az, math.cos(rad(a1))]])
    R, L = np.linalg.solve(A, [ty, abs(tz)])
    arc = lambda a: np.array([0.0, side * R * (math.cos(rad(a)) - math.cos(rad(a0))),
                              R * (math.sin(rad(a)) - math.sin(rad(a0)))])
    path = [dvec(a0) * t for t in (-0.36, -0.24, -0.12)]  # lead-in inside the pocket
    path += [arc(a) for a in np.linspace(a0, a1, 26)]
    k_end = arc(a1)
    path += [k_end + dvec(a1) * L * t for t in np.linspace(0, 1, 16)[1:]]
    tip = path[-1]
    frac = np.linspace(0, 1, len(path))
    arm = sweep(path, list(0.60 - 0.10 * frac), 0.15, le_frac=0.40, n=20)
    wing = t_wing(tip[0] + 0.02, tip[1], tip[2], 2.50, 0.46, 0.14, 0.12, 6.5)
    v, f, uv, mi = merge_mi([(arm, 0), (wing, 0), (bulb(tip[0] + 0.40, tip[1], tip[2], 0.88, 0.075), 0)])
    new_obj(f"FoilArm_{name}", v, f, uv, [mats["foil"]], mi, parent=piv, sharp_deg=60)
    return piv


def build_rudder(mats, parent):
    """Compact transom-hung T rudder. Pivot_Rudder sits on the vertical stock axis just aft of the
    transom (left unrotated: the sim turns its children about it); Rudder_Pivot holds the slightly
    raked 12 % NACA carbon blade, a small stock cap and the T elevator with a slim bulb."""
    zd = deck_z(X_STERN + RF)
    piv = pivot_empty("Pivot_Rudder", (X_RUD, 0, zd), parent)
    zt = RUD_TIP_Z - zd
    rk = math.tan(math.radians(3.0))                     # tip raked slightly aft
    path = [(-rk * (0.06 - z), 0, z) for z in np.linspace(0.06, zt, 28)]
    t = np.linspace(0, 1, len(path))
    blade = sweep(path, list(0.26 - 0.06 * t), 0.12, le_frac=0.30, n=16)
    xt = path[-1][0]
    cap = tube((0, 0, 0.04), (0, 0, 0.11), 0.035, 0.028, 16)
    elev = t_wing(xt + 0.02, 0.0, zt, 1.30, 0.22, 0.08, 0.12, 3.0, W=32)
    v, f, uv, mi = merge([(blade, 0), (cap, 1), (elev, 0), (bulb(xt + 0.24, 0.0, zt, 0.58, 0.034, 30, 16), 0)])
    new_obj("Rudder_Pivot", v, f, uv, [mats["foil"], mats["hardware"]], mi, parent=piv, sharp_deg=60)
    return piv


# ---------------------------------------------------------------- rig and deck gear
def stem_head():
    # forestay tack and bowsprit pinned where they were before the Dec 8 bow rework (rig locked)
    return (5.802469 * SX, 0.0, 1.082882)


def build_mast(mats, parent):
    """Boomless rig: D-section wing mast (Mast_Pivot) on Pivot_Mast, one set of swept spreaders,
    cap and lower shrouds to deck-edge chainplates, headstay to the stem head."""
    from mathutils import Vector
    piv = pivot_empty("Pivot_Mast", (X_MAST, 0, deck_z(X_MAST)), parent, (0, -MAST_RAKE, 0))
    path = [(0, 0, z) for z in np.linspace(-0.25, MAST_LEN, 48)]
    t = np.linspace(0, 1, len(path))
    ch = [0.60 if tt < 0.55 else 0.60 - 0.30 * ((tt - 0.55) / 0.45) ** 1.4 for tt in t]
    v, f, uv, _ = sweep(path, ch, 0.0, le_frac=0.18, sec=dsec(22, 0.30))   # 18 m D-section wing mast
    new_obj("Mast_Pivot", v, f, uv, [mats["hardware"]], parent=piv)
    bpy.context.view_layer.update()
    inv = piv.matrix_world.inverted()
    loc = lambda p: tuple(inv @ Vector(p))
    parts = []
    xc = X_MAST - 0.75
    for side in (1, -1):
        yc = side * (deck_hb(xc) - 0.12)
        chain = loc((xc, yc, deck_z(xc, abs(yc)) - 0.01))
        root = (-0.08, 0.0, SPREADER_H)
        tipp = (-0.08 - SPREADER_L * math.sin(SPREADER_SWEEP), side * SPREADER_L * math.cos(SPREADER_SWEEP), SPREADER_H)
        sp = smooth_path([root, tuple(0.5 * (np.array(root) + np.array(tipp))), tipp], 4)
        parts.append((sweep(sp, list(np.linspace(0.13, 0.08, len(sp))), 0.24, le_frac=0.35, n=12), 0))
        cap = (-0.05, 0.0, MAST_LEN * 0.86)
        parts.append((tube(cap, tipp, 0.011), 0))
        parts.append((tube(tipp, chain, 0.011), 0))
        parts.append((tube((-0.05, 0.0, SPREADER_H - 0.25), chain, 0.010), 0))
    parts.append((tube((0.05, 0.0, MAST_LEN * 0.84), loc(stem_head()), 0.013), 0))
    v, f, uv, mi = merge(parts)
    new_obj("Rigging", v, f, uv, [mats["hardware"]], mi, parent=piv)
    return piv


def deck_pad(xc, yc, r, h):
    """Low flush round fitting moulded to the deck surface."""
    rings = []
    for rr, hh in ((r, -0.004), (r, 0.0), (0.8 * r, 0.8 * h), (0.4 * r, h), (0.02 * r, h)):
        rings.append([(xc + rr * math.cos(a), yc + rr * math.sin(a),
                       surface_z(xc + rr * math.cos(a), yc + rr * math.sin(a)) + hh)
                      for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)])
    return loft(rings)


def deck_track(xc, bow, half, w=0.07, h=0.007, arch=0.0):
    """Low curved track moulded to the deck: every point sits on the lofted deck surface, so it
    runs flush over the spine (arch lifts its middle a little, for the traveller)."""
    rings = []
    for y in np.linspace(-half, half, 49):
        x = xc - bow * (1 - (y / half) ** 2)
        T = np.array([2 * bow * y / half ** 2, 1.0]); T /= np.linalg.norm(T)
        N = np.array([T[1], -T[0]])
        prof = []
        for o, hh in ((-0.5, -0.004), (-0.5, 0.0), (-0.3, 0.8), (0.0, 1.0), (0.3, 0.8), (0.5, 0.0), (0.5, -0.004)):
            px, py = x + N[0] * o * w, y + N[1] * o * w
            lift = arch * (1 - (y / half) ** 2) ** 2 if hh > 0 else 0.0
            prof.append((px, py, surface_z(px, py) + (hh * h + lift if hh > 0 else hh)))
        rings.append(prof)
    return loft(rings)


def build_deck_gear(mats, parent):
    parts = []
    parts.append((deck_track(1.40 * SX, -0.22, 0.85), 0))   # self-tacking jib track, curved aft
    xt = X_STERN + 0.75                                  # low mainsheet traveller arch, fwd of the transom
    half = deck_hb(xt) - 0.22
    parts.append((deck_track(xt, 0.10, half, w=0.09, h=0.020, arch=0.030), 0))
    for side in (1, -1):                                 # flush end fittings
        parts.append((deck_pad(xt - 0.10, side * (half + 0.06), 0.06, 0.008), 0))
    sx, sy, sz = stem_head()
    parts.append((deck_pad(sx - 0.10, 0.0, 0.05, 0.010), 0))   # flush forestay tack at the stem
    # helm wheels at the front of each helm seat, shaft into the seat back
    k = (deck_hb(X_DIV) - radii(X_DIV)[0]) / DECK_N[-1]
    x0 = X_DIV - 0.30
    for side in (1, -1):
        yc = side * 0.79 * k
        zc_ = deck_z(x0, abs(yc)) - 0.16
        R, rr = 0.22, 0.02
        rings = []
        for kk in range(25):
            a = 2 * math.pi * kk / 24
            c = np.array([x0, yc + R * math.cos(a), zc_ + R * math.sin(a)])
            rad = np.array([0, math.cos(a), math.sin(a)])
            rings.append([c + rr * (math.cos(b) * np.array([1.0, 0, 0]) + math.sin(b) * rad)
                          for b in np.linspace(0, 2 * math.pi, 10, endpoint=False)])
        parts.append((loft(rings, cap_start=False, cap_end=False), 0))
        for a in (0.0, 2.094, 4.189):
            parts.append((tube((x0, yc, zc_), (x0, yc + R * math.cos(a), zc_ + R * math.sin(a)), 0.011), 0))
        parts.append((tube((x0, yc, zc_), (X_DIV - 0.05, yc, zc_ + 0.03), 0.032), 0))
    v, f, uv, mi = merge(parts)
    return new_obj("DeckGear", v, f, uv, [mats["hardware"]], mi, parent=parent)



def build_bowsprit(mats, parent):
    """Slim straight carbon bowsprit running out level from the stem head."""
    sx, sy, sz = stem_head()
    v, f, uv, _ = tube((sx - 0.45, 0, sz - 0.035), (sx + 0.80, 0, sz - 0.02), 0.030, 0.018, n=14)
    return new_obj("Bowsprit", v, f, uv, [mats["hardware"]], parent=parent)


# ---------------------------------------------------------------- launch livery
CYAN = (0, 210, 211)          # #00D2D3


def make_livery(path, W=4096, H=2048):
    """Bake the AC40 launch livery onto the hull's UV layout (see build_hull): gloss white hull and
    bustle bow to stern, a geometric triangle halftone fade (black, cyan, white) round the foil-arm
    pockets into deep gloss black aft topsides and deck, and the big outlined AC40 graphic with cyan
    slashes and accent line on the black aft topsides. V: port 0-0.5, starboard 0.5-1, each deck
    centre -> keel. The underside (below the chine) stays white everywhere."""
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
    u = (np.arange(W) + 0.5) / W
    v = 1.0 - (np.arange(H) + 0.5) / H
    U, V = np.meshgrid(u, v)
    port = V < 0.5
    S = np.where(port, 2 * V, 2 * V - 1)
    X = X_STERN + U * LOA
    T = np.clip((S - 0.30) / 0.25, 0, 1)
    deck = S <= 0.30
    side = (S > 0.30) & (S <= 0.55)
    xs_ = np.linspace(X_STERN, X_BOW, 256)
    bh = [band_heights(q) for q in xs_]
    ht = np.interp(X, xs_, [h[0] for h in bh])           # side band height
    hc = np.interp(X, xs_, [h[1] for h in bh])           # chine depth below the deck edge
    zt = T * ht                                          # metres down from the deck edge
    Ym = np.where(deck, (0.30 - S) / 0.30 * 1.45, -zt)   # ~metres: inboard on deck, down the side
    paint = np.where(deck, 1.0, np.where(side, np.clip((hc - zt) / 0.004 + 0.5, 0, 1), 0.0))
    xb = X_FOIL - 0.30 + 0.45 * (Ym + 0.15)              # diagonal fade line through the pockets
    d = np.clip(0.5 + (xb - X) / 2.6, 0, 1)              # 0 white .. 1 black
    cell = 0.085                                         # triangle lattice
    hgt = cell * math.sqrt(3) / 2
    bb = Ym / hgt; aa = X / cell - 0.5 * bb
    i0, j0 = np.floor(aa), np.floor(bb)
    fa, fb = aa - i0, bb - j0
    up = fa + fb >= 1
    l1 = np.where(up, fa + fb - 1, 1 - fa - fb)
    l2 = np.where(up, 1 - fa, fa)
    l3 = np.where(up, 1 - fb, fb)
    mb = np.minimum(np.minimum(l1, l2), l3)              # 0 on the edges .. 1/3 at the centroid
    sc = np.sqrt(d)                                      # triangle scale for the coverage d
    tri = np.clip((mb - (1 - sc) / 3) / (0.006 / hgt) + 0.5, 0, 1) * (d > 0.02)
    hsh = np.modf(np.abs(np.sin(i0 * 12.9898 + j0 * 78.233 + up * 37.719) * 43758.5453))[0]
    cyan_tri = (hsh < 0.24) & (d > 0.10) & (d < 0.76)
    solid = np.clip((d - 0.84) / 0.08, 0, 1)            # triangles close up into solid black
    WHITE, BLACK = np.array([246, 247, 245], float), np.array([6, 6, 8], float)
    col = np.where((cyan_tri & (solid < 0.5))[..., None], np.array(CYAN, float), BLACK)
    alpha = (np.maximum(tri, solid) * paint)[..., None]
    img = WHITE * (1 - alpha) + col * alpha
    # ---- big AC40 graphic on the black aft topsides: stretched italic letters with concentric
    # white outline stripes, cyan calligraphic slashes and a horizontal cyan accent line
    font = ImageFont.truetype("/usr/share/fonts/opentype/inter/Inter-Black.otf", 400)
    tm = Image.new("L", (2600, 700), 0)
    ImageDraw.Draw(tm).text((50, 50), "AC40", font=font, fill=255)
    tm = tm.crop(tm.getbbox())
    th, stretch, shear, mg = 0.165, 1.9, 0.30, 0.04      # letter height m, width stretch, italic, margin
    tw = th * tm.width / tm.height * stretch
    PX = 1000                                            # canvas px per metre
    tm = tm.resize((int(tw * PX), int(th * PX)), Image.LANCZOS)
    cw, chh = int((tw + th * shear + 2 * mg) * PX), int((th + 2 * mg) * PX)
    cv = Image.new("L", (cw, chh), 0)
    cv.paste(tm, (int(mg * PX), int(mg * PX)))
    cv = cv.transform(cv.size, Image.AFFINE, (1, shear, -shear * (th + mg) * PX, 0, 1, 0), Image.BICUBIC)
    rings = [np.asarray(cv.filter(ImageFilter.MaxFilter(k))) > 127 if k > 1 else np.asarray(cv) > 127
             for k in (41, 33, 21, 11, 1)]               # outer white, black, white, black, letter
    gl = np.zeros(rings[0].shape, np.uint8)              # 0 none, 1 white, 2 black
    for r_, c_ in zip(rings, (1, 2, 1, 2, 1)):
        gl[r_] = c_
    Wc, Hc = cw / PX, chh / PX
    x0, ztop = -3.95 * SX, 0.035 - mg                    # canvas left edge (reading stern->bow), top
    lx = np.where(port, (x0 + Wc) - X, X - x0)           # reads bow-first on both sides
    ly = zt - ztop
    inside = side & (lx >= 0) & (lx < Wc) & (ly >= 0) & (ly < Hc) & (paint > 0.5)
    ci = np.clip((lx * PX).astype(int), 0, cw - 1)
    ri = np.clip((ly * PX).astype(int), 0, chh - 1)
    g = np.where(inside, gl[ri, ci], 0)
    img[g == 1] = WHITE
    img[g == 2] = BLACK
    cy = np.zeros(X.shape, bool)
    ylet = ly - mg                                       # 0 at the letter tops
    for k, fx in enumerate((0.10, 0.36, 0.60, 0.86)):    # calligraphic slashes, thick at the foot
        cx = mg + fx * (tw + th * shear)
        q = (lx - cx) + (ylet - th / 2) * 0.62
        w = 0.005 + 0.016 * np.clip(ylet / th, 0, 1) * (1.0 if k % 2 == 0 else 0.6)
        cy |= side & (np.abs(q) < w / 2) & (ylet > -0.025 - 0.01 * k) & (ylet < th + 0.02) & (paint > 0.5)
    za = ztop + mg + 0.58 * th                           # horizontal accent line through the word
    cy |= side & (np.abs(zt - za) < 0.0045) & (X > -4.95 * SX) & (X < -1.55 * SX) & (paint > 0.5)
    img[cy] = CYAN
    Image.fromarray(img.astype(np.uint8)).save(path)
    return path


def tex_material(name, img, rough, coat=0.0):
    m = material(name, (1.0, 1.0, 1.0), rough)
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tn = nt.nodes.new("ShaderNodeTexImage")
    tn.image = img
    nt.links.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    return m


def coat_material(name, rgb, rough, coat):
    m = material(name, rgb, rough)
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    return m


# ---------------------------------------------------------------- main
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = 'METRIC'
    sim_dir = os.path.join(ROOT, "assets", "models", "boats", SLUG)
    os.makedirs(sim_dir, exist_ok=True)
    img = bpy.data.images.load(make_livery(os.path.join(sim_dir, "livery_launch.png")))
    mats = {
        "livery": tex_material("Livery_Hull", img, 0.10, coat=1.0),      # gloss marine paint + clearcoat
        "deck": tex_material("Deck_Livery", img, 0.45),
        "trim": material("Trim_DeckEdge", (0.02, 0.02, 0.022), 0.32),
        "cockpit": material("Cockpit_Carbon", (0.022, 0.022, 0.025), 0.75),   # matte dark carbon
        "hardware": material("Satin_Carbon", (0.03, 0.03, 0.033), 0.40),       # satin carbon
        "foil": material("Foil_Carbon", (0.028, 0.028, 0.031), 0.38),        # satin carbon
        "window": material("Window_Tint", (0.02, 0.025, 0.03), 0.06, 0.3),
    }
    root = bpy.data.objects.new("AC40", None)
    scn.collection.objects.link(root)
    build_hull(mats, root)
    build_windscreens(mats, root)
    build_foil_pockets(mats, root)
    build_deck_gear(mats, root)
    build_rudder(mats, root)
    build_foil(1, mats, root)
    build_foil(-1, mats, root)
    build_mast(mats, root)
    build_bowsprit(mats, root)

    import bmesh, shutil
    for ob in scn.objects:
        if ob.type == 'MESH':
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            vol = sum(f.verts[0].co.dot(f.verts[i].co.cross(f.verts[i + 1].co))
                      for f in bm.faces for i in range(1, len(f.verts) - 1))
            if vol < 0:                                  # recalc can pick inward on the closed hull
                bmesh.ops.reverse_faces(bm, faces=bm.faces)
            bm.to_mesh(ob.data); bm.free()
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "assets", f"{SLUG}.glb"), export_format='GLB',
                              export_apply=True, export_yup=True)
    shutil.copyfile(os.path.join(ROOT, "assets", f"{SLUG}.glb"), os.path.join(sim_dir, "model.glb"))
    shutil.copyfile(os.path.join(ROOT, "build", f"{SLUG}.blend"), os.path.join(sim_dir, "master.blend"))
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "build", f"{SLUG}_sheet.blend"))
    from mathutils import Vector
    dg = bpy.context.evaluated_depsgraph_get()
    pts = [ob.matrix_world @ Vector(c) for ob in scn.objects if ob.type == 'MESH' for c in ob.bound_box]
    hull = bpy.data.objects["Hull"]
    hp = [hull.matrix_world @ v.co for v in hull.data.vertices]
    print("hull x %.2f..%.2f  y +-%.2f  z %.2f..%.2f" % (min(p.x for p in hp), max(p.x for p in hp),
          max(p.y for p in hp), min(p.z for p in hp), max(p.z for p in hp)))
    print("all  x %.2f..%.2f  y +-%.2f  z %.2f..%.2f" % (min(p.x for p in pts), max(p.x for p in pts),
          max(p.y for p in pts), min(p.z for p in pts), max(p.z for p in pts)))
    for ob in scn.objects:
        if ob.name.startswith("Pivot_"):
            print("pivot", ob.name, tuple(round(c, 3) for c in ob.matrix_world.translation))
    print("tris", sum(len(p.vertices) - 2 for ob in scn.objects if ob.type == 'MESH'
                      for p in ob.evaluated_get(dg).data.polygons))
    print("built", SLUG)


main()
