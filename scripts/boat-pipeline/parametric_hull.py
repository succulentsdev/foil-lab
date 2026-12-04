"""Blender (bpy) fallback: a parametric hull from boat-spec.json, exported as an uncompressed raw .glb.

blender --background --factory-startup --python parametric_hull.py -- --spec boat-spec.json --output raw.glb

With spec.lines (a lines table, like a designer's offsets) each station u (-1 transom .. 1 stem) gives:
  halfBreadth  deck-edge half-breadth (m)          keel      keel height above the lowest point (m, rocker)
  sheer        deck-edge height above the keel datum deadrise  bottom angle at the keel (deg)
  flare        topside angle out from vertical (deg) fullness  0 slack V/round .. 1 hard, boxy bilge
  crown        deck camber at the centreline (m)   shoulder  rounded gunwale: deck rise just inboard of the edge (m)
Values between stations are monotone-cubic interpolated. Each section is a cubic from the keel (leaving at the
deadrise angle) to the deck edge (arriving at the flare angle), then a cambered deck back to the centreline.
Extras: deckRecess (cockpits / crew trenches, floor height), bustle (AC75 centreline fairing), crossbeams (cats).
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
    KEYS = ("halfBreadth", "keel", "sheer", "deadrise", "flare", "fullness", "crown", "shoulder")

    def __init__(self, L, table):
        self.half = L / 2
        self.f = {k: monotone(table["u"], table.get(k, [0.0] * len(table["u"]))) for k in self.KEYS}

    def at(self, u):
        return {k: f(u) for k, f in self.f.items()}


def recess_depth(x, z, deck_y, recesses):
    """How far the deck at (x, z) drops into cockpits / trenches (smooth walls)."""
    drop = 0.0
    for r in recesses:
        zs = [(r["z0"], r["z1"])] + ([(-r["z1"], -r["z0"])] if r.get("mirror") else [])
        e = r.get("edge", 0.05)
        for z0, z1 in zs:
            w = smoothstep(r["x0"], r["x0"] + e, x) * (1 - smoothstep(r["x1"] - e, r["x1"], x)) \
                * smoothstep(z0, z0 + e, z) * (1 - smoothstep(z1 - e, z1, z))
            if w > 0:
                drop = max(drop, w * max(0.0, deck_y - r["floor"]))
    return drop


def lines_hull(L, table, recesses=(), NS=96, NB=20, ND=24, zc=0.0):
    ln = Lines(L, table)
    verts, faces = [], []
    stations = [-math.cos(math.pi * i / NS) for i in range(NS + 1)]   # clustered at transom and stem
    ring = None
    for u in stations:
        p = ln.at(u)
        x, hb, k, s = u * ln.half, max(p["halfBreadth"], 0.004), p["keel"], p["sheer"]
        d, fl, full, crown, sh = math.radians(p["deadrise"]), math.radians(p["flare"]), p["fullness"], p["crown"], p["shoulder"]
        H = max(s - k, 0.01)
        P0, P3 = (0.0, k), (hb, s)
        P1 = (min(full * hb * 1.1 * math.cos(d), 0.95 * hb), k + full * hb * 1.1 * math.sin(d))
        P2 = (max(hb - full * H * math.sin(fl), 0.25 * hb), s - full * H * math.cos(fl))
        side = [bezier(P0, P1, P2, P3, (i / NB) ** 1.15) for i in range(NB + 1)]   # keel -> deck edge
        pts = [(x, y, -z) for z, y in reversed(side)] + [(x, y, z) for z, y in side[1:]]   # port edge -> keel -> stbd edge
        for j in range(1, ND):                                            # deck: stbd edge -> port edge (dense at the edges)
            z = hb * math.cos(math.pi * j / ND)
            y = s + sh * math.sqrt(max(0.0, 1 - (z / hb) ** 6)) + crown * (1 - (z / hb) ** 2)
            pts.append((x, y - recess_depth(x, z, y, recesses), z))
        base = len(verts)
        verts += [(a, b, c + zc) for a, b, c in pts]
        if ring is None:
            ring = len(pts)
        else:
            prev = base - ring
            faces += [(prev + j, prev + (j + 1) % ring, base + (j + 1) % ring, base + j) for j in range(ring)]
    for first in (True, False):                                           # transom and stem caps
        start = 0 if first else len(verts) - ring
        c = [sum(v[i] for v in verts[start:start + ring]) / ring for i in range(3)]
        verts.append(tuple(c))
        faces += [(len(verts) - 1, start + j, start + (j + 1) % ring) for j in range(ring)]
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


def beam_mesh(x, y, half_span, chord, thick, N=20):
    """Faired crossbeam: elliptic section in x-y, spanning z -half_span..half_span."""
    verts, faces = [], []
    for z in (-half_span, half_span):
        for j in range(N):
            a = 2 * math.pi * j / N
            verts.append((x + chord / 2 * math.cos(a), y + thick / 2 * math.sin(a), z))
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
def material(name, rgb, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*rgb, 1)
        bsdf.inputs["Roughness"].default_value = rough
    return m


def add_mesh(name, verts, faces, mat, wl):
    me = bpy.data.meshes.new(name)
    me.from_pydata([(x, -z, y - wl) for x, y, z in verts], [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(mat)
    for poly in me.polygons:
        poly.use_smooth = True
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
    ln = None
    for s, nm in (((1, "Hull_Stbd"), (-1, "Hull_Port")) if cat else ((0, "Hull"),)):
        if spec.get("lines"):
            v, f, ln = lines_hull(L, spec["lines"], rec, NS=100 if cat else 130, NB=18 if cat else 20, ND=22 if cat else 44, zc=s * zc)
        else:
            v, f = formula_hull(L, spec.get("hullBeam", spec["beam"] * 0.12) if cat else spec["beam"], D, spec.get("hull", {}), zc=s * zc)
        add_mesh(nm, v, f, gel, wl)
    if spec.get("bustle") and ln:
        v, f = bustle_mesh(ln, spec["bustle"])
        add_mesh("Bustle", v, f, carbon, wl)
    for i, cb in enumerate(spec.get("crossbeams", [])):
        v, f = beam_mesh(cb["x"], cb["y"], zc, cb["chord"], cb["thick"])
        add_mesh(f"Crossbeam_{i}", v, f, carbon, wl)
    bpy.ops.export_scene.gltf(filepath=a.output, export_format="GLB", export_yup=True)
    print(f"parametric_hull: wrote {a.output}")


main()
