import bpy, math, os, re, sys
from mathutils import Vector

# Usage: blender -b model.blend -P tools/render_sheet.py -- out_dir/
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out_dir = argv[0] if argv else "./renders"
os.makedirs(out_dir, exist_ok=True)

scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 16
scene.cycles.use_denoising = True
scene.render.resolution_x = 640
scene.render.resolution_y = 480
scene.render.image_settings.file_format = 'PNG'

# Neutral light background + soft ambient lighting so curvature is obvious
world = scene.world or bpy.data.worlds.new("World")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.85, 0.92, 0.96, 1.0)
    bg.inputs[1].default_value = 0.8

# Bounding boxes: the diagnostic views are framed on the hull, frame and
# appendages only. Tall masts and sails are excluded from the framing math
# (they still render) so the hull always fills the frame. The full rig gets
# its own dedicated view. 'rig' is matched as a whole token only, so an
# outrigger/ama is not mistaken for rigging.
RIG_SUBSTRINGS = ('mast', 'sail', 'boom', 'spreader', 'shroud', 'stay',
                  'jib', 'genoa', 'spinnaker', 'halyard')

def is_rig(name):
    tokens = [t for t in re.split(r'[^a-z0-9]+', name.lower()) if t]
    for t in tokens:
        if t in ('rig', 'rigging'):
            return True
        if any(p in t for p in RIG_SUBSTRINGS):
            return True
    return False

def bbox_of(objects):
    coords = [o.matrix_world @ Vector(b) for o in objects for b in o.bound_box]
    min_v = Vector((min(c.x for c in coords), min(c.y for c in coords), min(c.z for c in coords)))
    max_v = Vector((max(c.x for c in coords), max(c.y for c in coords), max(c.z for c in coords)))
    return (min_v + max_v) * 0.5, max_v - min_v

def frame_dist(size):
    return max(size.x, size.y, size.z, 1.0) * 2.0

meshes = [o for o in scene.objects if o.type == 'MESH']
hull_meshes = [o for o in meshes if not is_rig(o.name)]
if not hull_meshes:  # everything is rig, or no meshes — fall back to all
    hull_meshes = meshes
hull_center, hull_size = bbox_of(hull_meshes)
hull_dist = frame_dist(hull_size)
full_center, full_size = bbox_of(meshes)
full_dist = frame_dist(full_size)

# Add sun light for clear form shading
light_data = bpy.data.lights.new("Sun", type='SUN')
light_data.energy = 2.5
light_obj = bpy.data.objects.new("Sun", light_data)
scene.collection.objects.link(light_obj)
light_obj.rotation_euler = (math.radians(45), math.radians(15), math.radians(35))

# Add camera
cam_data = bpy.data.cameras.new("Cam")
cam_obj = bpy.data.objects.new("Cam", cam_data)
scene.collection.objects.link(cam_obj)
scene.camera = cam_obj

def aim_at(obj, target):
    direction = target - obj.location
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()

def render_view(name, center, dist, cam_type, scale_or_lens, offset):
    cam_data.type = cam_type
    if cam_type == 'ORTHO':
        cam_data.ortho_scale = scale_or_lens
    else:
        cam_data.lens = scale_or_lens
    cam_obj.location = center + offset * dist
    aim_at(cam_obj, center)
    scene.render.filepath = os.path.join(out_dir, f"{name}.png")
    bpy.ops.render.render(write_still=True)

# Hull-only diagnostic views (+X = Bow, -X = Stern, +Z = Up)
render_view("side",   hull_center, hull_dist, 'ORTHO', max(hull_size.x, hull_size.z) * 1.15, Vector((0, -1, 0)))
render_view("bow",    hull_center, hull_dist, 'ORTHO', max(hull_size.y, hull_size.z) * 1.35, Vector((1, 0, 0)))
render_view("stern",  hull_center, hull_dist, 'ORTHO', max(hull_size.y, hull_size.z) * 1.35, Vector((-1, 0, 0)))
render_view("top",    hull_center, hull_dist, 'ORTHO', max(hull_size.x, hull_size.y) * 1.15, Vector((0, 0, 1)))
render_view("bottom", hull_center, hull_dist, 'ORTHO', max(hull_size.x, hull_size.y) * 1.15, Vector((0, 0, -1)))
render_view("iso",    hull_center, hull_dist, 'PERSP', 35.0, Vector((0.7, -0.7, 0.45)))

# Full rig: the whole boat including the mast, for scale and rig proportion
render_view("full_rig_iso", full_center, full_dist, 'PERSP', 35.0, Vector((0.7, -0.7, 0.45)))
