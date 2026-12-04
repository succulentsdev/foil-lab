"""Blender (bpy) fallback: a parametric hull from boat-spec.json, exported as an uncompressed raw .glb.

blender --background --factory-startup --python parametric_hull.py -- --spec boat-spec.json --output raw.glb

With spec.lines (a lines table, like a designer's offsets) each station u (-1 transom .. 1 stem) gives:
  halfBreadth  deck-edge half-breadth (m)          keel      keel height above the lowest point (m, rocker)
  sheer        deck-edge height above the keel datum deadrise  bottom angle at the keel (deg)
  flare        topside angle out from vertical (deg) fullness  0 slack V/round .. 1 hard, boxy bilge
  crown        deck camber at the centreline (m)   shoulder  rounded gunwale: deck rise just inboard of the edge (m)
  spine / spineWidth  raised centre spine on the deck: height (m) and half width (m)
  chine / chineFlare  blend (0..1) toward a crisp hard-chine section, and how far (m) the chine is pushed out (foil-arm flare)
  edge / edgeRound / bustleWidth  aero-fuselage sections (AC75) instead: thin outer edge depth (m), its rounding (m), and
                      the half width (m) where the underside turns from convex round the bustle to concave out to the edge;
                      keel is then the bustle bottom
Values between stations are monotone-cubic interpolated. Each section is a cubic from the keel (leaving at the
deadrise angle) to the deck edge (arriving at the flare angle), then a cambered deck back to the centreline.
Extras: deckRecess (cockpits / crew trenches, floor height), bustle (AC75 centreline fairing), crossbeams (cats; shape "foil"
for a wing-section fairing, overhang past the hull centres, arch, root fillets into the hulls), pod (centre spine built from its own lines), prod (bowsprit), nets, slabs (thin boxes), blisters (ellipsoid fairings).
Without spec.lines the older single-formula hull (spec.hull) is used.

Built in the sim frame (+X bow, +Y up, +Z stbd, keel datum y 0) and written to Blender as (x, -z, y - waterline):
bow +X, up +Z, waterline at Z 0. Stage 3 keeps that placement (--frame final).
"""
import argparse
import json
import math
import sys

import bpy


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--spec", required=True)
    p.add_argument("--output", required=True)
    return p.parse_args(argv)


# ---- monotone cubic (Fritsch-Carlson): no overshoot between stations ------------------------------------------------
def monotone(xs, ys):
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
    for i in range(n - 1):
        if d[i] == 0:
            m[i] = m[i + 1] = 0.0
            continue
        a, b = m[i] / d[i], m[i + 1] / d[i]
        s = a * a + b * b
        if s > 9:
            t = 3 / math.sqrt(s)
            m[i], m[i + 1] = t * a * d[i], t * b * d[i]

    def f(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = max(j for j in range(n - 1) if xs[j] <= x)
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f


def smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def bezier(p0, p1, p2, p3, t):
    u = 1 - t
    return tuple(u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d for a, b, c, d in zip(p0, p1, p2, p3))


# ---- lines-table hull ------------------------------------------------------------------------------------------------
class Lines:
    KEYS = ("halfBreadth", "keel", "sheer", "deadrise", "flare", "fullness", "crown", "shoulder", "spine", "spineWidth",
            "chine", "chineFlare", "edge", "edgeRound", "bustleWidth")

    def __init__(self, L, table):
        self.half = L / 2
        self.f = {k: monotone(table["u"], table.get(k, [0.0] * len(table["u"]))) for k in self.KEYS}

    def at(self, u):
        return {k: f(u) for k, f in self.f.items()}


def recess_depth(x, z, deck_y, recesses):
    """How far the deck at (x, z) drops into cockpits / trenches (smooth walls); a recess with "lip" (m) also gets a
    raised coaming that wide ("lipWidth", m) round its rim, returned as a negative drop. "dark": true gives the
    recess interior a dark material (colors.cockpit, roughness "darkRough")."""
    drop = rise = 0.0
    for r in recesses:
        zs = [(r["z0"], r["z1"])] + ([(-r["z1"], -r["z0"])] if r.get("mirror") else [])
        e = r.get("edge", 0.05)
        for z0, z1 in zs:
            w = smoothstep(r["x0"], r["x0"] + e, x) * (1 - smoothstep(r["x1"] - e, r["x1"], x)) \
                * smoothstep(z0, z0 + e, z) * (1 - smoothstep(z1 - e, z1, z))
            if w > 0:
                drop = max(drop, w * max(0.0, deck_y - r["floor"]))
            if r.get("lip", 0) > 0:
                lw = r.get("lipWidth", 0.06)
                w2 = smoothstep(r["x0"] - lw, r["x0"], x) * (1 - smoothstep(r["x1"], r["x1"] + lw, x)) \
                    * smoothstep(z0 - lw, z0, z) * (1 - smoothstep(z1, z1 + lw, z))
                rise = max(rise, r["lip"] * w2 * (1 - w))
    return drop - rise


def chine_section(hb, k, s, d, fl, out, NB, r=0.05):
    """Hard-chine section, keel -> deck edge: straight bottom at the deadrise, a tight fillet at the chine (pushed out by
    `out` m), straight topside at the flare. Same point count as the Bezier section so the two can be blended."""
    td, tf = math.tan(d), math.tan(fl)
    zc = min(max((hb - (s - k) * tf) / (1 - td * tf), 0.3 * hb), 0.98 * hb)
    P0, C, P3 = (0.0, k), (zc + out, k + zc * td), (hb, s)
    lb, ls = math.dist(P0, C), math.dist(C, P3)
    r = min(r, 0.3 * lb, 0.3 * ls)
    A = (C[0] - (C[0] - P0[0]) / lb * r, C[1] - (C[1] - P0[1]) / lb * r)
    B = (C[0] + (P3[0] - C[0]) / ls * r, C[1] + (P3[1] - C[1]) / ls * r)
    lerp = lambda a, b, t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    nb, nc = round(NB * 0.45), round(NB * 0.2)
    ns = NB - nb - nc
    pts = [lerp(P0, A, i / nb) for i in range(nb)]
    pts += [lerp(lerp(A, C, i / nc), lerp(C, B, i / nc), i / nc) for i in range(nc)]
    return pts + [lerp(B, P3, i / ns) for i in range(ns + 1)]


def fuselage_section(hb, k, s, t, a, bw, NB):
    """Aero-fuselage section (AC75), keel -> deck edge, one seamless surface: the underside leaves the bustle bottom
    (keel, y = k) flat on the centreline, curves convex round the bustle to an inflection at |z| = bw, then concave out to
    a thin outer edge t m deep, which is rounded (horizontal radius a) up into the deck. Returns (points, deck half width)."""
    t = max(0.02, min(t, s - k - 0.01))
    a = max(0.004, min(a, 0.4 * hb, t))
    he, e = hb - a, s - t
    bw = min(max(bw, 0.02 * he), 0.98 * he)
    yi = k + (e - k) * bw / he                                            # matched slopes at the inflection
    nu = round(NB * 0.72)
    pts = []
    for i in range(nu):
        z = he * (1 - math.cos(math.pi * i / nu)) / 2
        y = k + (yi - k) * (z / bw) ** 2 if z <= bw else e - (e - yi) * (1 - (z - bw) / (he - bw)) ** 2
        pts.append((z, y))
    ne = NB - nu
    for i in range(ne + 1):                                               # rounded outer edge, underside -> deck
        th = -math.pi / 2 + math.pi * i / ne
        pts.append((he + a * math.cos(th), (e + s) / 2 + t / 2 * math.sin(th)))
    return pts, he


def deck_z(hd, ND, recesses, hd_nom):
    """ND - 1 deck z values from +hd to -hd. With recesses, their wall and lip lines are fixed z values on every station,
    so trench walls (and their dark liners) run straight fore and aft; the rest are spread evenly between them, with the
    same count in each gap on every station (set from hd_nom), so no row jumps across a wall."""
    base = [hd * math.cos(math.pi * j / ND) for j in range(1, ND)]
    anchors = set()
    for r in recesses:
        e, lw = r.get("edge", 0.05), r.get("lipWidth", 0.06) if r.get("lip", 0) > 0 else 0.0
        for z0, z1 in [(r["z0"], r["z1"])] + ([(-r["z1"], -r["z0"])] if r.get("mirror") else []):
            anchors.update((z0 - lw, z0, z0 + e, z1 - e, z1, z1 + lw))
    a = sorted(anchors, reverse=True)
    n = ND - 1 - len(a)
    if not a or n < len(a) + 1:
        return base
    nl = [b - c for b, c in zip([hd_nom] + a, a + [-hd_nom])]             # nominal gaps fix the counts
    k = [int(n * l / sum(nl)) for l in nl]
    for i in sorted(range(len(k)), key=lambda i: -nl[i] / (k[i] + 1))[:n - sum(k)]:
        k[i] += 1
    sc = min(1.0, 0.95 * hd / max(abs(z) for z in a))                     # stations narrower than the walls: squeeze
    a = [z * sc for z in a]
    bounds = [hd] + a + [-hd]
    lens = [bounds[i] - bounds[i + 1] for i in range(len(bounds) - 1)]
    out = []
    for i, ki in enumerate(k):
        out += [bounds[i] - lens[i] * (q + 1) / (ki + 1) for q in range(ki)]
        if i < len(a):
            out.append(a[i])
    return out


def lines_hull(L, table, recesses=(), NS=96, NB=20, ND=24, zc=0.0, xc=0.0, dark=None):
    ln = Lines(L, table)
    verts, faces = [], []
    stations = [-math.cos(math.pi * i / NS) for i in range(NS + 1)]   # clustered at transom and stem
    ring = None
    hd_nom = max(table["halfBreadth"])
    for u in stations:
        p = ln.at(u)
        x, hb, k, s = u * ln.half + xc, max(p["halfBreadth"], 0.004), p["keel"], p["sheer"]
        d, fl, full, crown, sh = math.radians(p["deadrise"]), math.radians(p["flare"]), p["fullness"], p["crown"], p["shoulder"]
        H = max(s - k, 0.01)
        P0, P3 = (0.0, k), (hb, s)
        P1 = (min(full * hb * 1.1 * math.cos(d), 0.95 * hb), k + full * hb * 1.1 * math.sin(d))
        P2 = (max(hb - full * H * math.sin(fl), 0.25 * hb), s - full * H * math.cos(fl))
        side = [bezier(P0, P1, P2, P3, (i / NB) ** 1.15) for i in range(NB + 1)]   # keel -> deck edge
        if "edge" in table:                                               # aero fuselage: deck runs to the rounded edge
            side, hb = fuselage_section(hb, k, s, p["edge"], p["edgeRound"], p["bustleWidth"], NB)
        elif p["chine"] > 0:                                                 # blend toward a crisp hard chine
            c = min(p["chine"], 1.0)
            side = [(a[0] + (b[0] - a[0]) * c, a[1] + (b[1] - a[1]) * c)
                    for a, b in zip(side, chine_section(hb, k, s, d, fl, p["chineFlare"], NB))]
        pts = [(x, y, -z) for z, y in reversed(side)] + [(x, y, z) for z, y in side[1:]]   # port edge -> keel -> stbd edge
        for z in deck_z(hb, ND, recesses, hd_nom):                                # deck: stbd edge -> port edge
            y = s + sh * math.sqrt(max(0.0, 1 - (z / hb) ** 6)) + crown * (1 - (z / hb) ** 2)
            if p["spine"] > 0 and p["spineWidth"] > 0:                    # raised centre spine with rounded sides
                y += p["spine"] * (1 - smoothstep(0.55 * p["spineWidth"], p["spineWidth"], abs(z)))
            drop = recess_depth(x, z, y, recesses)
            if dark is not None and drop > 0.03:                          # recess interior: dark material
                dark.add(len(verts) + len(pts))
            pts.append((x, y - drop, z))
        base = len(verts)
        verts += [(a, b, c + zc) for a, b, c in pts]
        if ring is None:
            ring = len(pts)
        else:
            prev = base - ring
            faces += [(prev + j, prev + (j + 1) % ring, base + (j + 1) % ring, base + j) for j in range(ring)]
    for start in (0, len(verts) - ring):                                  # transom and stem caps: one flat n-gon each
        faces.append(tuple(start + j for j in range(ring)))               # (a centroid fan overhangs concave sections)
    return verts, faces, ln


def bustle_mesh(ln, b, N=72, M=18):
    """Centreline fairing hanging under the keel (AC75): elliptic sections, deepest at t = peak, faired out forward."""
    verts, faces = [], []
    for i in range(N + 1):
        t = i / N                                                         # 0 aft end .. 1 forward end
        x = b["x0"] + (b["x1"] - b["x0"]) * t
        k = ln.at(x / ln.half)["keel"]
        taper = min(1.0, (1 - t) / b.get("fadeFwd", 0.3)) ** 0.7
        dep = b["depth"] * (b.get("aftRatio", 0.7) + (1 - b.get("aftRatio", 0.7)) * math.sin(math.pi * min(1.0, t / b.get("peak", 0.75)) / 2)) * taper
        w = b["halfWidth"] * max(taper, 0.02) ** 0.5
        for j in range(M + 1):
            ph = -math.pi / 2 + math.pi * j / M
            verts.append((x, k + 0.2 - (dep + 0.2) * math.cos(ph), w * math.sin(ph)))
    R = M + 1
    for i in range(N):
        for j in range(M):
            a = i * R + j
            faces.append((a, a + 1, a + R + 1, a + R))
    for start in (0, N * R):
        c = [sum(v[q] for v in verts[start:start + R]) / R for q in range(3)]
        verts.append(tuple(c))
        faces += [(len(verts) - 1, start + j, start + j + 1) for j in range(M)]
    return verts, faces


def beam_mesh(x, y, half_span, chord, thick, N=20, foil=False, arch=0.0, root=None, M=1):
    """Faired crossbeam spanning z -half_span..half_span: elliptic section, or (foil) a NACA 00xx wing section, nose forward.
    arch lifts the middle (m, parabolic to 0 at |z| = root.z); root {z, width, grow, drop} flares the beam into a hull:
    over the last `width` m before |z| = z the section grows by `grow` (chord and thickness) and drops by `drop` (m)."""
    verts, faces = [], []
    zs = [-half_span + 2 * half_span * i / M for i in range(M + 1)]
    for z in zs:
        az, k, dy = abs(z), 1.0, 0.0
        if root:
            w = smoothstep(root["z"] - root["width"], root["z"], az)
            k, dy = 1 + root.get("grow", 0.0) * w, -root.get("drop", 0.0) * w
            dy += arch * max(0.0, 1 - (az / root["z"]) ** 2)
        c, th = chord * k, thick * k
        for j in range(N):
            a = 2 * math.pi * j / N
            if foil:                                                      # t: 0 nose .. 1 tail, cosine spaced
                t = (1 - math.cos(a)) / 2
                yt = 5 * (0.2969 * math.sqrt(t) - 0.126 * t - 0.3516 * t ** 2 + 0.2843 * t ** 3 - 0.1036 * t ** 4)
                verts.append((x + c * (0.5 - t), y + dy + th * yt * math.copysign(1, math.sin(a) or 1), z))
            else:
                verts.append((x + c / 2 * math.cos(a), y + dy + th / 2 * math.sin(a), z))
    for i in range(M):
        o = i * N
        faces += [(o + j, o + (j + 1) % N, o + N + (j + 1) % N, o + N + j) for j in range(N)]
    faces += [tuple(range(N))[::-1], tuple(range(M * N, (M + 1) * N))]
    return verts, faces


def tube_mesh(t, N=16):
    """Tapered round tube from (x0, y0, r0) to (x1, y1, r1) on the centreline (bowsprit), capped."""
    verts, faces = [], []
    for x, y, r in ((t["x0"], t["y0"], t["r0"]), (t["x1"], t["y1"], t["r1"])):
        verts += [(x, y + r * math.cos(2 * math.pi * j / N), r * math.sin(2 * math.pi * j / N)) for j in range(N)]
    faces += [(j, (j + 1) % N, N + (j + 1) % N, N + j) for j in range(N)]
    faces += [tuple(range(N))[::-1], tuple(range(N, 2 * N))]
    return verts, faces


# ---- older single-formula hull (specs without lines) -----------------------------------------------------------------
def formula_hull(L, B, D, h, NS=64, NR=32, zc=0.0):
    half, flat = L / 2, h.get("flat", 0.5)
    tr, bowP = h.get("transom", 0.7), h.get("bowP", 2.0)
    width = lambda u: (B / 2) * max(0.0, 1 - u ** bowP) ** 0.7 + 0.004 if u >= 0 else (B / 2) * (1 - (1 - tr) * u * u)
    keel = lambda u: (h.get("rockerBow", 0) if u >= 0 else h.get("rockerStern", 0)) * u * u
    sheer = lambda u: D + (h.get("sheerBow", 0) if u >= 0 else h.get("sheerStern", 0)) * u * u
    verts, faces = [], []
    for i in range(NS + 1):
        u = -1 + 2 * i / NS
        x, w, k, s = u * half, width(u), keel(u), sheer(u)
        for j in range(NR):
            t = j / NR
            if t <= 0.5:
                th = -math.pi / 2 + t * 2 * math.pi
                c, sn = math.cos(th), math.sin(th)
                verts.append((x, k + (s - k) * (1 - max(c, 0.0) ** (1 - 0.7 * flat)), zc + w * math.copysign(abs(sn) ** (1 - 0.6 * flat), sn)))
            else:
                z = w * (1 - 4 * (t - 0.5))
                verts.append((x, s + 0.04 * w * (1 - (z / max(w, 1e-3)) ** 2), zc + z))
    for i in range(NS):
        for j in range(NR):
            a, b = i * NR + j, i * NR + (j + 1) % NR
            faces.append((a, b, b + NR, a + NR))
    for start, u in ((0, -1), (NS * NR, 1)):
        verts.append((u * half, (keel(u) + sheer(u)) / 2, zc))
        faces += [(len(verts) - 1, start + j, start + (j + 1) % NR) for j in range(NR)]
    return verts, faces


# ---- scene -----------------------------------------------------------------------------------------------------------
def material(name, rgb, rough, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*rgb, 1)
        bsdf.inputs["Roughness"].default_value = rough
        if alpha < 1:                                                     # see-through trampoline net, both faces drawn
            bsdf.inputs["Alpha"].default_value = alpha
            m.use_backface_culling = False
            for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
                try:
                    setattr(m, attr, val)
                except (AttributeError, TypeError):
                    pass
    return m


def add_mesh(name, verts, faces, mat, wl, dark=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([(x, -z, y - wl) for x, y, z in verts], [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(mat)
    if dark:                                                              # (material, vertex ids): faces touching them
        me.materials.append(dark[0])
    for poly in me.polygons:
        poly.use_smooth = True
        if dark and any(v in dark[1] for v in poly.vertices):
            poly.material_index = 1
    return ob


def main():
    a = args()
    spec = json.load(open(a.spec, encoding="utf-8"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    col = spec.get("colors", {})
    gel = material("Gelcoat", col.get("hull", (0.92, 0.92, 0.9)), 0.35)
    carbon = material("Carbon", col.get("carbon", (0.04, 0.04, 0.045)), 0.4)
    L, D, wl = spec["loa"], spec["hullDepth"], spec["waterlineOffsetY"]
    cat = "catamaran" in spec["type"]
    zc = spec.get("hullCenterOffset", 0.45) * spec["beam"] if cat else 0.0
    rec = spec.get("deckRecess", [])
    drk = [r for r in rec if r.get("dark")]                               # dark recess interiors (cockpit liners)
    dm = material("Cockpit", col.get("cockpit", col.get("carbon", (0.04, 0.04, 0.045))), drk[0].get("darkRough", 0.4)) if drk else None
    ln = None
    for s, nm in (((1, "Hull_Stbd"), (-1, "Hull_Port")) if cat else ((0, "Hull"),)):
        if spec.get("lines"):
            dk = set()
            v, f, ln = lines_hull(L, spec["lines"], rec, NS=90 if cat else 120 if "edge" in spec["lines"] else 130, NB=16 if cat else 26 if "edge" in spec["lines"] else 20, ND=32 if cat else 44, zc=s * zc, dark=dk)
        else:
            v, f = formula_hull(L, spec.get("hullBeam", spec["beam"] * 0.12) if cat else spec["beam"], D, spec.get("hull", {}), zc=s * zc)
        add_mesh(nm, v, f, gel, wl, dark=(dm, dk) if spec.get("lines") and drk else None)
    if spec.get("bustle") and ln:
        v, f = bustle_mesh(ln, spec["bustle"])
        add_mesh("Bustle", v, f, carbon, wl)
    for i, cb in enumerate(spec.get("crossbeams", [])):
        rt = dict(cb["root"], z=zc - cb["root"].get("inset", 0.0)) if cb.get("root") else None
        v, f = beam_mesh(cb["x"], cb["y"], zc + cb.get("overhang", 0.0), cb["chord"], cb["thick"], N=48 if cb.get("shape") == "foil" else 20,
                         foil=cb.get("shape") == "foil", arch=cb.get("arch", 0.0), root=rt, M=40 if rt else 1)
        add_mesh(f"Crossbeam_{i}", v, f, carbon, wl)
    if spec.get("pod"):                                                   # centre spine / pod between the beams (AC50)
        pd = spec["pod"]
        v, f, _ = lines_hull(pd["length"], pd["lines"], NS=56, NB=10, ND=12, xc=pd["x"])
        add_mesh("Pod", v, f, carbon, wl)
    if spec.get("prod"):                                                  # bowsprit carrying the jib tack
        v, f = tube_mesh(spec["prod"])
        add_mesh("Bowsprit", v, f, carbon, wl)
    for i, sb in enumerate(spec.get("slabs", [])):                        # thin flat parts: deck lips over the transom
        for sz in ((1, -1) if sb.get("mirror") else (1,)):
            z0, z1 = sorted((sz * sb["z0"], sz * sb["z1"]))
            v = [(x, y, z) for x in (sb["x0"], sb["x1"]) for y in (sb["y0"], sb["y1"]) for z in (z0, z1)]
            f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
            add_mesh(f"Lip_{i}_{'s' if sz > 0 else 'p'}", v, f, gel, wl)
    for i, e in enumerate(spec.get("blisters", [])):                     # half-buried ellipsoid fairings (foil-arm mounts)
        for sz in ((1, -1) if e.get("mirror") else (1,)):
            NU, NV = 24, 12
            v = [(e["x"] + e["rx"] * math.cos(math.pi * (j / NV - 0.5)) * math.cos(2 * math.pi * i2 / NU),
                  e["y"] + e["ry"] * math.sin(math.pi * (j / NV - 0.5)),
                  sz * e["z"] + e["rz"] * math.cos(math.pi * (j / NV - 0.5)) * math.sin(2 * math.pi * i2 / NU))
                 for j in range(1, NV) for i2 in range(NU)]
            f = [(j * NU + i2, j * NU + (i2 + 1) % NU, (j + 1) * NU + (i2 + 1) % NU, (j + 1) * NU + i2) for j in range(NV - 2) for i2 in range(NU)]
            v += [(e["x"], e["y"] - e["ry"], sz * e["z"]), (e["x"], e["y"] + e["ry"], sz * e["z"])]
            f += [(len(v) - 2, (i2 + 1) % NU, i2) for i2 in range(NU)] + [(len(v) - 1, (NV - 2) * NU + i2, (NV - 2) * NU + (i2 + 1) % NU) for i2 in range(NU)]
            add_mesh(f"Fairing_{i}_{'s' if sz > 0 else 'p'}", v, f, gel, wl)
    if spec.get("nets"):                                                  # trampolines: flat see-through panels
        netm = material("Net", col.get("net", (0.08, 0.085, 0.09)), 0.9, alpha=0.55)
        for i, n in enumerate(spec["nets"]):
            for sz in ((1, -1) if n.get("mirror") else (1,)):
                z0, z1 = sz * n["z0"], sz * n["z1"]
                v = [(n["x0"], n["y"], z0), (n["x1"], n["y"], z0), (n["x1"], n["y"], z1), (n["x0"], n["y"], z1)]
                add_mesh(f"Net_{i}_{'s' if sz > 0 else 'p'}", v, [(0, 1, 2, 3) if sz > 0 else (3, 2, 1, 0)], netm, wl)
    bpy.ops.export_scene.gltf(filepath=a.output, export_format="GLB", export_yup=True)
    print(f"parametric_hull: wrote {a.output}")


main()
