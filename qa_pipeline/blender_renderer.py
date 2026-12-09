"""blender_renderer.py — the Blender half of boat_qa.py. Runs inside Blender (or bpy as a module):

    blender --background --factory-startup --python blender_renderer.py -- \
        --glb assets/models/boats/ac40/model.glb --out qa_pipeline/output/share/ac40/_raw --res 1280

For one .glb: imports it (glTF's Y-up becomes Blender's Z-up), checks the orientation (+X bow, +Z up, starboard -Y,
waterline at Z 0: the frame scripts/boat-pipeline writes), measures it, builds a neutral studio (three soft sun lights,
ambient from a grey world, transparent film so boat_qa.py lays the exact #B8BCC0 backdrop under every pixel), frames a
camera per angle from the model's own bounding boxes and renders RGBA PNGs plus metrics.json:

  Full BBox          every vertex (hull, foils, rig).
  Hull & Foils BBox  vertices at or below deck_z + hull_margin (2.5 m), so a 40 m wing does not shrink the hull.
                     deck_z: --deck-z if given, else the highest 5 cm slice whose fore-aft extent still spans 60 % of
                     the model's length (the deck line), from the geometry.

Angles (azimuth from the bow, positive toward starboard; elevation above the horizon):
  01_side_hull      ortho, starboard profile (bow right)     Hull & Foils
  02_bow_ortho      ortho, dead ahead                        Hull & Foils
  03_stern_ortho    ortho, dead astern                       Hull & Foils
  04_hero_bow_34    perspective, az 35, el 15                Hull & Foils
  05_hero_stern_34  perspective, az 145, el 28               Hull & Foils
  06_top_planform   ortho, top down (bow right)              Hull & Foils
  07_full_rig_iso   perspective, az 40, el 20                Full
Each image's aspect follows its framed extent (clamped), width = --res.

Measurements (metres, Z-up frame, waterline = --waterline-z, 0 by default):
  loa          fore-aft (X) extent of the Hull & Foils set
  beam         athwartships (Y) extent of the vertices within deck_z - 1.0 .. deck_z + 0.3 (hulls, amas, wings,
               trampolines; falls back to the Hull & Foils set)
  draft        waterline - lowest vertex (foils and keels included)
  mast_height  highest vertex - waterline
  triangles    triangles of every evaluated mesh
Standard library + numpy (shipped with Blender) only.
"""
import argparse
import json
import math
import os
import sys
import time

import bpy
import numpy as np
from mathutils import Matrix, Vector

ANGLES = [
    # file stem, label, projection, azimuth, elevation, framing
    ("01_side_hull", "Side profile (starboard)", "ORTHO", 90, 0, "hull"),
    ("02_bow_ortho", "Bow (dead ahead)", "ORTHO", 0, 0, "hull"),
    ("03_stern_ortho", "Stern (dead astern)", "ORTHO", 180, 0, "hull"),
    ("04_hero_bow_34", "3/4 bow quarter", "PERSP", 35, 15, "hull"),
    ("05_hero_stern_34", "3/4 stern / deck quarter", "PERSP", 145, 28, "hull"),
    ("06_top_planform", "Top planform", "ORTHO", 0, 90, "hull"),
    ("07_full_rig_iso", "Full rig 3/4", "PERSP", 40, 20, "full"),
]
BACKDROP = (0xB8, 0xBC, 0xC0)
MARGIN = 0.06            # frame margin each side, fraction of the frame
LENS_MM, SENSOR_MM = 50.0, 36.0


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(prog="blender_renderer.py")
    ap.add_argument("--glb", required=True)
    ap.add_argument("--out", required=True, help="folder for the RGBA PNGs and metrics.json")
    ap.add_argument("--res", type=int, default=1280, help="image width in pixels")
    ap.add_argument("--engine", default="auto", help="auto | BLENDER_EEVEE_NEXT | BLENDER_EEVEE | CYCLES")
    ap.add_argument("--samples", type=int, default=32)
    ap.add_argument("--deck-z", type=float, default=None)
    ap.add_argument("--deck-hint", type=float, default=None, help="manifest hullDepth - waterlineOffsetY (logged only)")
    ap.add_argument("--hull-margin", type=float, default=2.5)
    ap.add_argument("--waterline-z", type=float, default=0.0)
    ap.add_argument("--bow", default="auto", help="auto | +x | -x | +y | -y: where the bow points after import")
    ap.add_argument("--angles", default="all", help="comma list of file stems, or all")
    return ap.parse_args(argv)


def srgb_to_linear(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


# ---------------------------------------------------------------------------------------------------------------
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def world_vertices(objs):
    """World-space vertices (N x 3) and triangle count of the evaluated meshes."""
    dg = bpy.context.evaluated_depsgraph_get()
    parts, tris = [], 0
    for o in objs:
        if o.type != "MESH":
            continue
        oe = o.evaluated_get(dg)
        me = oe.to_mesh()
        try:
            n = len(me.vertices)
            if n:
                co = np.empty(n * 3, dtype=np.float64)
                me.vertices.foreach_get("co", co)
                co = co.reshape(-1, 3)
                M = np.array(o.matrix_world, dtype=np.float64)
                parts.append(co @ M[:3, :3].T + M[:3, 3])
            me.calc_loop_triangles()
            tris += len(me.loop_triangles)
        finally:
            oe.to_mesh_clear()
    return (np.concatenate(parts) if parts else np.zeros((0, 3))), tris


def narrow_end_sign(v, axis):
    """+1 when the + end of `axis` is the narrower (bow-like) end, -1 when the - end is."""
    a = v[:, axis]
    lo, hi = a.min(), a.max()
    span = hi - lo
    if span <= 0:
        return 1, 0.0
    other = 1 - axis
    def width(sel):
        w = v[sel][:, other]
        return float(w.max() - w.min()) if len(w) else 0.0
    wp, wn = width(a > hi - 0.12 * span), width(a < lo + 0.12 * span)
    return (1 if wp <= wn else -1), (wn - wp)


def orient(new_objs, verts, bow):
    """Rotate the import about Z so the bow points +X. Returns (rotation degrees, note, warnings)."""
    warnings = []
    ext = verts.max(axis=0) - verts.min(axis=0)
    long_axis = 0 if ext[0] >= ext[1] else 1
    if bow == "auto":
        if long_axis == 0:
            deg, note = 0.0, "as imported (+X bow, the boat-pipeline frame)"
            s, _ = narrow_end_sign(verts, 0)
            if s < 0:
                warnings.append("orientation: the -X end looks narrower than the +X end; if the bow is aft in the "
                                "renders, set \"bow\": \"-x\" for this boat in boat_specs.json")
        else:
            s, _ = narrow_end_sign(verts, 1)
            deg = -90.0 if s > 0 else 90.0      # +Y bow -> rotate -90 about Z; -Y bow -> +90
            note = f"auto: longest horizontal axis was Y, rotated {deg:+.0f} deg (narrow end taken as the bow)"
            warnings.append("orientation: the model was not in the +X-bow frame; " + note)
    else:
        deg = {"+x": 0.0, "-x": 180.0, "+y": -90.0, "-y": 90.0}[bow.lower()]
        note = f"forced by bow={bow}"
    if deg:
        root = bpy.data.objects.new("QA_Root", None)
        bpy.context.scene.collection.objects.link(root)
        for o in new_objs:
            if o.parent is None and o is not root:
                o.parent = root
        root.rotation_euler = (0.0, 0.0, math.radians(deg))
        bpy.context.view_layer.update()
    return deg, note, warnings


def estimate_deck(verts):
    z, x = verts[:, 2], verts[:, 0]
    xext = x.max() - x.min()
    step = 0.05
    z0 = z.min()
    nb = max(1, int(math.ceil((z.max() - z0) / step)) + 1)
    idx = np.clip(((z - z0) / step).astype(int), 0, nb - 1)
    xmin = np.full(nb, np.inf); xmax = np.full(nb, -np.inf)
    np.minimum.at(xmin, idx, x); np.maximum.at(xmax, idx, x)
    ok = np.nonzero((xmax - xmin) >= 0.6 * xext)[0]
    if len(ok) == 0:
        return float(np.percentile(z, 50))
    return float(z0 + (ok.max() + 1) * step)


def bbox(v):
    lo, hi = v.min(axis=0), v.max(axis=0)
    return lo, hi


def corners(lo, hi):
    return [Vector((x, y, z)) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]


# ---------------------------------------------------------------------------------------------------------------
def pick_engine(scene, want):
    items = [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    order = [want] if want and want != "auto" else []
    order += ["BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"]
    for e in order:
        if e in items:
            scene.render.engine = e
            return e
    return scene.render.engine


def setup_studio(scene, engine, samples, radius):
    r = scene.render
    r.film_transparent = True
    r.resolution_percentage = 100
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGBA"
    r.image_settings.color_depth = "8"
    try:
        scene.view_settings.view_transform = "Standard"   # crisp, predictable colours
        scene.view_settings.look = "None"
    except Exception:
        pass
    if engine.startswith("BLENDER_EEVEE"):
        ee = scene.eevee
        for k, v in (("taa_render_samples", samples), ("use_gtao", True), ("use_soft_shadows", True), ("use_shadows", True)):
            if hasattr(ee, k):
                try:
                    setattr(ee, k, v)
                except Exception:
                    pass
    elif engine == "CYCLES":
        scene.cycles.samples = max(16, samples)
        try:
            scene.cycles.use_denoising = True
        except Exception:
            pass
    # ambient: a grey world (the backdrop colour), soft enough that undercuts still read dark
    w = bpy.data.worlds.new("QA_World")
    scene.world = w
    try:
        w.use_nodes = True
    except Exception:
        pass
    bg = w.node_tree.nodes.get("Background") if w.node_tree else None
    if bg is not None:
        bg.inputs["Color"].default_value = (*[srgb_to_linear(c) for c in BACKDROP], 1.0)
        bg.inputs["Strength"].default_value = 0.55
    else:
        w.color = tuple(srgb_to_linear(c) for c in BACKDROP)
    # soft 3-point lighting with suns (scale-free: same look on an 18 ft skiff and a 72 ft wing boat)
    def sun(name, az, el, energy, angle_deg, shadow=True):
        d = direction(az, el)
        L = bpy.data.lights.new(name, "SUN")
        L.energy = energy
        L.angle = math.radians(angle_deg)
        if hasattr(L, "use_shadow"):
            L.use_shadow = shadow
        o = bpy.data.objects.new(name, L)
        o.rotation_euler = d.to_track_quat("Z", "Y").to_euler()   # light travels along -Z, i.e. from d
        scene.collection.objects.link(o)
    sun("QA_Key", 40, 50, 3.2, 8)
    sun("QA_Fill", -110, 18, 1.0, 25, shadow=False)
    sun("QA_Rim", 185, 32, 2.2, 6)


def direction(az_deg, el_deg):
    """Unit vector from the target toward the camera: azimuth 0 = bow (+X), 90 = starboard (-Y)."""
    az, el = math.radians(az_deg), math.radians(el_deg)
    return Vector((math.cos(el) * math.cos(az), -math.cos(el) * math.sin(az), math.sin(el)))


def camera_basis(d, top):
    f = -d.normalized()                                  # camera forward
    up = Vector((0, 1, 0)) if top else Vector((0, 0, 1))  # top view: bow to the right of the frame
    right = f.cross(up).normalized()
    up2 = right.cross(f).normalized()
    return right, up2, f


def frame_camera(scene, cam_obj, cam, proj, az, el, lo, hi, res):
    cs = corners(lo, hi)
    centre = (Vector(lo) + Vector(hi)) / 2
    radius = (Vector(hi) - Vector(lo)).length / 2 + 0.01
    top = el >= 89.9
    d = direction(az, 89.999 if top else el)
    right, up, f = camera_basis(d, top)
    rot = Matrix((right, up, -f)).transposed().to_4x4()
    # extents in the view plane
    xs = [(c - centre).dot(right) for c in cs]
    ys = [(c - centre).dot(up) for c in cs]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    cx, cy = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    target = centre + right * cx + up * cy
    lim = (1.25, 1.85) if proj == "PERSP" else (0.8, 2.6)
    aspect = min(max(w / max(h, 1e-6), lim[0]), lim[1])
    rx, ry = res, max(64, int(round(res / aspect)))
    scene.render.resolution_x, scene.render.resolution_y = rx, ry
    aspect = rx / ry
    cam.sensor_fit = "HORIZONTAL"
    cam.sensor_width = SENSOR_MM
    cam.shift_x = cam.shift_y = 0.0
    fill = 1.0 - 2 * MARGIN
    if proj == "ORTHO":
        cam.type = "ORTHO"
        cam.ortho_scale = max(w, h * aspect) / fill
        dist = radius * 2 + 5.0
        cam.clip_start, cam.clip_end = 0.05, dist + radius * 2 + 10.0
        cam_obj.matrix_world = Matrix.Translation(target - f * dist) @ rot
        return rx, ry
    cam.type = "PERSP"
    cam.lens = LENS_MM
    tx = (SENSOR_MM / 2) / LENS_MM                       # tan(hfov / 2)
    ty = tx / aspect
    # distance so every corner fits, then centre the projected box with lens shift and refine the distance
    rel = [(c - target) for c in cs]
    pts = [(p.dot(right), p.dot(up), p.dot(f)) for p in rel]
    D = max(max(abs(x) / (tx * fill) - z, abs(y) / (ty * fill) - z) for x, y, z in pts)
    D = max(D, radius * 0.5)
    sx = sy = 0.0
    for _ in range(4):
        nx = [x / ((D + z) * tx) for x, y, z in pts]      # NDC -1..1 across width / height
        ny = [y / ((D + z) * ty) for x, y, z in pts]
        mx, my = (max(nx) + min(nx)) / 2, (max(ny) + min(ny)) / 2
        span = max((max(nx) - min(nx)) / 2, (max(ny) - min(ny)) / 2)
        sx, sy = mx, my
        if span <= 0:
            break
        D = max(radius * 0.3, D * (span / fill) ** 0.85)  # ease toward the fill target
    cam.shift_x = sx / 2                                  # shift is in units of the frame width (HORIZONTAL fit)
    cam.shift_y = sy / 2 / aspect
    cam.clip_start = max(0.02, (D - radius) * 0.25)
    cam.clip_end = D + radius * 3 + 10.0
    cam_obj.matrix_world = Matrix.Translation(target - f * D) @ rot
    return rx, ry


# ---------------------------------------------------------------------------------------------------------------
def main():
    a = parse_args()
    t0 = time.time()
    os.makedirs(a.out, exist_ok=True)
    scene = reset_scene()
    new_objs = import_glb(os.path.abspath(a.glb))
    meshes = [o for o in new_objs if o.type == "MESH"]
    if not meshes:
        raise SystemExit(f"blender_renderer: no meshes in {a.glb}")
    verts, _ = world_vertices(meshes)
    deg, note, warnings = orient(new_objs, verts, a.bow)
    verts, tris = world_vertices(meshes)

    deck_src = "geometry (highest slice spanning 60 % of the length)"
    deck = estimate_deck(verts)
    if a.deck_z is not None:
        deck, deck_src = a.deck_z, "override (boat_specs.json deck_z)"
    hull = verts[verts[:, 2] <= deck + a.hull_margin]
    if len(hull) < 8:
        hull = verts
        warnings.append("hull set empty below deck_z + margin: framing on the full model")
    flo, fhi = bbox(verts)
    hlo, hhi = bbox(hull)
    band = verts[(verts[:, 2] >= deck - 1.0) & (verts[:, 2] <= deck + 0.3)]
    beam_src = band if len(band) >= 8 else hull
    wl = a.waterline_z
    dims = {
        "loa": float(hhi[0] - hlo[0]),
        "beam": float(beam_src[:, 1].max() - beam_src[:, 1].min()),
        "draft": float(max(0.0, wl - flo[2])),
        "mast_height": float(fhi[2] - wl),
        "triangles": int(tris),
    }
    if a.deck_hint is not None and abs(a.deck_hint - deck) > 1.5:
        warnings.append(f"deck_z {deck:.2f} m (geometry) differs from the manifest's hullDepth - waterlineOffsetY "
                        f"{a.deck_hint:.2f} m; set deck_z in boat_specs.json if the hull renders are cropped wrong")

    engine = pick_engine(scene, a.engine)
    setup_studio(scene, engine, a.samples, float(np.linalg.norm(fhi - flo)) / 2)
    cam = bpy.data.cameras.new("QA_Cam")
    cam_obj = bpy.data.objects.new("QA_Cam", cam)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    want = None if a.angles == "all" else set(s.strip() for s in a.angles.split(","))
    shots = []
    for stem, label, proj, az, el, framing in ANGLES:
        if want and stem not in want:
            continue
        lo, hi = (flo, fhi) if framing == "full" else (hlo, hhi)
        try:
            rx, ry = frame_camera(scene, cam_obj, cam, proj, az, el, lo, hi, a.res)
            path = os.path.join(os.path.abspath(a.out), stem + ".png")
            scene.render.filepath = path
            bpy.ops.render.render(write_still=True)
            shots.append({"file": stem + ".png", "label": label, "projection": proj, "azimuth": az, "elevation": el,
                          "framing": "Full BBox" if framing == "full" else "Hull & Foils BBox", "width": rx, "height": ry})
        except Exception as e:  # keep going: one bad angle should not lose the rest
            warnings.append(f"{stem}: render failed: {e}")

    out = {
        "glb": os.path.abspath(a.glb),
        "blender": bpy.app.version_string,
        "engine": engine,
        "orientation": {"rotated_deg": deg, "note": note},
        "waterline_z": wl,
        "deck_z": deck, "deck_source": deck_src, "deck_hint": a.deck_hint, "hull_margin": a.hull_margin,
        "dims": dims,
        "bbox_full": {"min": flo.tolist(), "max": fhi.tolist()},
        "bbox_hull": {"min": hlo.tolist(), "max": hhi.tolist()},
        "definitions": {
            "loa": "X extent of the Hull & Foils set", "beam": "Y extent within deck_z - 1.0 .. deck_z + 0.3",
            "draft": "waterline - lowest vertex", "mast_height": "highest vertex - waterline",
        },
        "angles": shots,
        "warnings": warnings,
        "seconds": round(time.time() - t0, 1),
    }
    with open(os.path.join(a.out, "metrics.json"), "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2)
    print(f"blender_renderer: {len(shots)} angles, {engine}, {out['seconds']} s")


if __name__ == "__main__":
    main()
