"""Stage 3: headless Blender clean-up, scale, orient, pivot rig and Draco .glb export.

blender --background --factory-startup --python scripts/boat-pipeline/3_blender_prep.py -- \
    --input <raw mesh> --spec <boat-spec.json> --output <final.glb> [--bow auto|+x|-x|+y|-y] [--up auto|z|y] [--blend <file>]

Output frame (three.js, after the exporter's Z-up -> Y-up): +X bow, +Y up, +Z starboard, waterline at Y 0,
midships at X 0, centreline at Z 0 -- the boat.js frame shifted down by waterlineOffsetY.
In Blender that is: bow +X, up +Z, starboard -Y.
"""
import argparse
import json
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

TRI_LIMIT, TRI_TARGET = 25000, 20000


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--spec", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--bow", default="auto", choices=["auto", "+x", "-x", "+y", "-y"])
    p.add_argument("--up", default="auto", choices=["auto", "z", "y"])
    p.add_argument("--blend", default=None)
    p.add_argument("--frame", default="auto", choices=["auto", "final"], help="final: already placed (parametric hulls); skip orient/scale/place")
    return p.parse_args(argv)


def op_props(op):
    try:
        return set(op.get_rna_type().properties.keys())
    except Exception:
        return None


def call(op, **kw):
    """Call an operator with only the keyword arguments this Blender version knows."""
    keys = op_props(op)
    return op(**({k: v for k, v in kw.items() if k in keys} if keys else kw))


def import_mesh(path):
    ext = path.lower().rsplit(".", 1)[-1]
    if ext in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == "stl":
        (bpy.ops.wm.stl_import if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl)(filepath=path)
    elif ext == "obj":
        (bpy.ops.wm.obj_import if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj)(filepath=path)
    elif ext == "fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    else:
        raise SystemExit(f"3_blender_prep: unsupported mesh type .{ext}")


def join_meshes():
    scene = bpy.context.scene
    meshes = [o for o in scene.objects if o.type == "MESH" and not o.get("appendage")]   # appendages stay separate
    if not meshes:
        raise SystemExit("3_blender_prep: the input has no mesh objects")
    for o in meshes:   # bake parents and object transforms into the mesh data
        mw = o.matrix_world.copy()
        if o.data.users > 1:
            o.data = o.data.copy()
        o.parent = None
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
    for o in [o for o in scene.objects if o.type != "MESH" and not o.get("appendage")]:
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    hull = bpy.context.view_layer.objects.active
    hull.name = hull.data.name = "Hull"
    for o in [o for o in scene.objects if o.get("appendage") and o.parent is None]:   # foils / rudders: children of Hull,
        mw = o.matrix_world.copy()                                                       # origins on their pivot axes
        o.parent = hull
        o.matrix_world = mw
    return hull


def verts_np(ob):
    return [v.co.copy() for v in ob.data.vertices]


def bbox(vs):
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    return lo, hi


def drop_debris(me, keep=0.03):
    """Delete loose parts with < keep x the vertex count of the largest (image-to-3D background scraps, floaters)."""
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    seen, islands = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        isl, stack = [], [v]
        seen.add(v.index)
        while stack:
            u = stack.pop()
            isl.append(u)
            for e in u.link_edges:
                w = e.other_vert(u)
                if w.index not in seen:
                    seen.add(w.index)
                    stack.append(w)
        islands.append(isl)
    big = max((len(i) for i in islands), default=0)
    junk = [v for i in islands if len(i) < keep * big for v in i]
    if junk and len(islands) > 1:
        bmesh.ops.delete(bm, geom=junk, context="VERTS")
        bm.to_mesh(me)
        print(f"3_blender_prep: removed {sum(len(i) < keep * big for i in islands)} loose parts ({len(junk)} verts)")
    bm.free()


def trim_to_rig(me, spec, loa):
    """Image-to-3D safety net: a rigged boat whose mesh is far longer than its mast is tall has background (shore,
    water) fused to the hull along the length axis. Use the rig height for scale and cut the length to ~LOA around
    the sail. Hull-only meshes (no tall rig) are left alone."""
    vs = verts_np_me(me)
    lo, hi = bbox(vs)
    ax = 0 if (hi.x - lo.x) >= (hi.y - lo.y) else 1
    length, lateral, height = hi[ax] - lo[ax], hi[1 - ax] - lo[1 - ax], hi.z - lo.z
    want = (float(spec.get("mastHeight") or 0) + float(spec.get("waterlineOffsetY") or 0)) / loa
    if want < 0.8 or height < 1.2 * lateral or height / length > 0.5 * want:
        return
    s = (want * loa) / height                         # metres per mesh unit, from the rig
    zmid = lo.z + 0.5 * height
    top = [v[ax] for v in vs if v.z > zmid]
    cx = sum(top) / len(top)                          # sail centroid along the length axis
    cy = sum(v[1 - ax] for v in vs if v.z > zmid) / len(top)
    half, half_lat = 0.6 * loa / s, 0.6 * float(spec.get("beam") or loa * 0.35) / s
    bm = bmesh.new()
    bm.from_mesh(me)
    cut = [v for v in bm.verts if abs(v.co[ax] - cx) > half or abs(v.co[1 - ax] - cy) > half_lat]
    if cut:
        bmesh.ops.delete(bm, geom=cut, context="VERTS")
        bm.to_mesh(me)
        print(f"3_blender_prep: rig trim removed {len(cut)} verts beyond +-{half:.3f} of the sail (mesh length {length:.3f} -> ~{2 * half:.3f})")
    bm.free()
    return bool(cut)


def verts_np_me(me):
    return [v.co.copy() for v in me.vertices]


def detect_bow(vs):
    """Length axis = longer horizontal extent; bow = the end whose lower-hull slice is narrower."""
    lo, hi = bbox(vs)
    ax = 0 if (hi.x - lo.x) >= (hi.y - lo.y) else 1
    lat = 1 - ax
    zcut = lo.z + 0.6 * (hi.z - lo.z)   # ignore masts, sails and rigging above the hull
    span = hi[ax] - lo[ax]

    def width(end):
        sel = [v[lat] for v in vs if v.z <= zcut and ((v[ax] >= hi[ax] - 0.12 * span) if end > 0 else (v[ax] <= lo[ax] + 0.12 * span))]
        return (max(sel) - min(sel)) if sel else 0.0
    sign = "+" if width(1) <= width(-1) else "-"
    return sign + "xy"[ax]


def main():
    a = args()
    spec = json.load(open(a.spec, encoding="utf-8"))
    loa, beam, wl = float(spec["loa"]), float(spec["beam"]), float(spec["waterlineOffsetY"])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_mesh(a.input)
    hull = join_meshes()
    me = hull.data

    bow, s = "+x", 1.0
    if a.frame != "final":
        drop_debris(me)
        # ---- orient: up +Z, bow +X --------------------------------------------------------------------------
        if a.up == "y":   # source modelled Y-up and imported without conversion
            me.transform(Matrix.Rotation(math.radians(90), 4, "X"))
        if trim_to_rig(me, spec, loa):
            drop_debris(me)   # scraps left by the cut
        bow = a.bow if a.bow != "auto" else detect_bow(verts_np(hull))
        rot = {"+x": 0, "-x": 180, "+y": -90, "-y": 90}[bow]
        if rot:
            me.transform(Matrix.Rotation(math.radians(rot), 4, "Z"))
        # ---- scale: longest horizontal axis (now X) = LOA --------------------------------------------------
        lo, hi = bbox(verts_np(hull))
        s = loa / max(hi.x - lo.x, 1e-6)
        me.transform(Matrix.Scale(s, 4))
        # ---- place: midships X 0, centreline Y 0, waterline Z 0 (hull bottom at -waterlineOffsetY) ---------
        lo, hi = bbox(verts_np(hull))
        me.transform(Matrix.Translation(Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z - wl))))
    hull.matrix_world = Matrix.Identity(4)   # transforms are applied: object at the origin, unit scale, no rotation

    # ---- clean: weld, normals outside ----------------------------------------------------------------------
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4 * loa)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()

    # ---- optimise: decimate above TRI_LIMIT ----------------------------------------------------------------
    tris = sum(len(p.vertices) - 2 for p in me.polygons)
    bpy.context.view_layer.objects.active = hull
    hull.select_set(True)
    if tris > TRI_LIMIT:
        mod = hull.modifiers.new("Decimate", "DECIMATE")
        mod.decimate_type, mod.ratio = "COLLAPSE", TRI_TARGET / tris
        bpy.ops.object.modifier_apply(modifier=mod.name)
    tris_out = sum(len(p.vertices) - 2 for p in me.polygons)

    # ---- shading: smooth + sharp-by-angle + weighted normals -----------------------------------------------
    if hasattr(me, "shade_smooth"):
        me.shade_smooth()
    else:
        for p in me.polygons:
            p.use_smooth = True
    if hasattr(me, "set_sharp_from_angle"):
        me.set_sharp_from_angle(angle=math.radians(40))
    elif hasattr(me, "use_auto_smooth"):
        me.use_auto_smooth, me.auto_smooth_angle = True, math.radians(40)
    try:
        wn = hull.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        bpy.ops.object.modifier_apply(modifier=wn.name)
    except Exception as e:
        print(f"3_blender_prep: weighted normals skipped ({e})")
    if not me.materials:
        mat = bpy.data.materials.new("Gelcoat")
        mat.use_nodes = True
        me.materials.append(mat)

    # ---- pivots: empties parented to Hull (spec x * LOA, z * beam -> Blender -Y, y m above the waterline) ----
    pivots = {}
    for name, p in (spec.get("pivots") or {}).items():
        if name.startswith("Pivot_Foil") and not spec.get("hasFoils"):
            continue
        e = bpy.data.objects.new(name, None)
        e.empty_display_type, e.empty_display_size = "ARROWS", 0.05 * loa
        bpy.context.scene.collection.objects.link(e)
        e.parent = hull
        e.location = (p["x"] * loa, -p["z"] * beam, p["y"])
        pivots[name] = [round(p["x"] * loa, 4), round(p["y"], 4), round(p["z"] * beam, 4)]   # three.js frame
    hull["boatSpec"] = json.dumps({k: spec[k] for k in ("name", "slug", "type", "loa", "beam", "waterlineOffsetY") if k in spec})

    # ---- export ----------------------------------------------------------------------------------------------
    if a.blend:
        try:
            bpy.ops.file.pack_all()   # textures inside the .blend so master.blend is self-contained (Unity / re-export)
        except Exception as e:
            print(f"3_blender_prep: pack_all skipped ({e})")
        bpy.ops.wm.save_as_mainfile(filepath=a.blend, compress=True)
    call(bpy.ops.export_scene.gltf, filepath=a.output, export_format="GLB", export_yup=True, export_apply=True,
         use_selection=False, export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
         export_normals=True, export_texcoords=True, export_materials="EXPORT", export_extras=True,
         export_cameras=False, export_lights=False, export_animations=False)
    lo, hi = bbox(verts_np(hull))
    print("PREP_RESULT " + json.dumps({"bow": bow, "scale": round(s, 5), "trisIn": tris, "tris": tris_out, "pivots": pivots,
                                       "size": [round(hi.x - lo.x, 3), round(hi.z - lo.z, 3), round(hi.y - lo.y, 3)]}))


main()
