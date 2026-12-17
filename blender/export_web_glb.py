# -*- coding: utf-8 -*-
"""导出 Web 预览用 GLB：仅模型层级（ARK9_ROOT 子树 + 履带链节），不含舞台/相机/灯光/贴图。"""
import bpy, os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLEND = os.path.join(BASE, "blender", "ARK9_MASTER.blend")
OUT = os.path.join(BASE, "web", "public", "models", "ark9.glb")
os.makedirs(os.path.dirname(OUT), exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=BLEND)
root = bpy.data.objects.get("ARK9_ROOT")
assert root is not None, "ARK9_ROOT missing"

def descendants(o):
    out = [o]
    for c in o.children:
        out.extend(descendants(c))
    return out

sel = set(descendants(root))
for o in bpy.data.objects:
    if o.name.startswith("ARK9_TRACK_"):
        sel.add(o)
# 过滤：只保留网格与空物体，排除任何相机/灯光
sel = [o for o in sel if o.type in ('MESH', 'EMPTY')]
print("EXPORT_SEL", len(sel), "meshes", sum(1 for o in sel if o.type == 'MESH'),
      "tracks", sum(1 for o in sel if o.name.startswith("ARK9_TRACK_")))

for o in bpy.context.view_layer.objects:
    o.select_set(False)
for o in sel:
    o.select_set(True)
bpy.context.view_layer.objects.active = root

# 清除动画/驱动，防止导出器附带动画
for o in sel:
    if o.animation_data:
        o.animation_data_clear()

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_apply=False,
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
    export_materials='EXPORT',
    export_image_format='NONE',
    export_animations=False,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
    export_draco_mesh_compression_enable=False,
)
print("GLB_WRITTEN", OUT, os.path.getsize(OUT))