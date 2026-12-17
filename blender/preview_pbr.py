# -*- coding: utf-8 -*-
"""快速 PBR 预览渲染（1280×720，32 samples，CUDA）：主视 + 全系统动作两视角。
输出到 blender/_preview/pbr_hero_1280.png 与 pbr_action_1280.png，不修改主工程。"""
import bpy, os, time

BASE = os.path.dirname(os.path.abspath(__file__))
BLEND = os.path.join(BASE, "ARK9_MASTER.blend")
OUT = os.path.join(BASE, "_preview")
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=BLEND)
sc = bpy.context.scene
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'CUDA'
prefs.refresh_devices()
for d in prefs.devices:
    d.use = (d.type == 'CUDA')
sc.cycles.device = 'GPU'
sc.cycles.samples = 32
sc.render.resolution_x = 1280
sc.render.resolution_y = 720
sc.render.resolution_percentage = 100

for fn, cam, fr in (("pbr_hero_1280.png", "CAM_ARK9_Hero", 1),
                    ("pbr_action_1280.png", "CAM_ARK9_Action", 90),
                    ("pbr_rear_1280.png", "CAM_ARK9_RearCheck", 1)):
    t = time.time()
    sc.frame_set(fr)
    sc.camera = bpy.data.objects[cam]
    sc.render.filepath = os.path.join(OUT, fn)
    bpy.ops.render.render(write_still=True)
    print("PREVIEW_DONE", fn, round(time.time() - t, 1), flush=True)
print("PREVIEW_ALL_DONE", flush=True)