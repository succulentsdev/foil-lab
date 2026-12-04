import bpy, math, os, sys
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

# Compute combined bounding box of all meshes
meshes = [o for o in scene.objects if o.type == 'MESH']
coords = [o.matrix_world @ Vector(b) for o in meshes for b in o.bound_box]
min_v = Vector((min(c.x for c in coords), min(c.y for c in coords), min(c.z for c in coords)))
max_v = Vector((max(c.x for c in coords), max(c.y for c in coords), max(c.z for c in coords)))
center = (min_v + max_v) * 0.5
size = max_v - min_v
max_dim = max(size.x, size.y, size.z, 1.0)
dist = max_dim * 2.0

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

# 6 diagnostic views (+X = Bow, -X = Stern, +Z = Up)
views = {
    "side":   (center + Vector((0, -dist, 0)),           'ORTHO', max(size.x, size.z) * 1.15),
    "bow":    (center + Vector((dist, 0, 0)),            'ORTHO', max(size.y, size.z) * 1.35),
    "stern":  (center + Vector((-dist, 0, 0)),           'ORTHO', max(size.y, size.z) * 1.35),
    "top":    (center + Vector((0, 0, dist)),            'ORTHO', max(size.x, size.y) * 1.15),
    "bottom": (center + Vector((0, 0, -dist)),           'ORTHO', max(size.x, size.y) * 1.15),
    "iso":    (center + Vector((dist*0.7, -dist*0.7, dist*0.45)), 'PERSP', 35.0),
}

for name, (loc, cam_type, scale_or_lens) in views.items():
    cam_data.type = cam_type
    if cam_type == 'ORTHO':
        cam_data.ortho_scale = scale_or_lens
    else:
        cam_data.lens = scale_or_lens
    cam_obj.location = loc
    aim_at(cam_obj, center)
    scene.render.filepath = os.path.join(out_dir, f"{name}.png")
    bpy.ops.render.render(write_still=True)
