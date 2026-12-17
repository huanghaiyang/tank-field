# -*- coding: utf-8 -*-
"""渲染 ARK-9 最终 4K 交付图（从 ARK9_MASTER.blend 读取，不修改主工程）。
本机 CUDA 后端稳定（OptiX 在当前驱动会话下会报 OPTIX_ERROR_LIBRARY_NOT_FOUND，故使用 CUDA）。
PBR 贴图已打包进 ARK9_MASTER.blend，渲染不依赖外部路径。"""
import bpy, os, time

BASE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(BASE)
BLEND = os.path.join(BASE, "ARK9_MASTER.blend")
OUT = os.path.join(PROJECT, "renders")
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=BLEND)
sc = bpy.context.scene

# GPU (CUDA)
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'CUDA'
prefs.refresh_devices()
gpu_ok = False
for d in prefs.devices:
    d.use = (d.type == 'CUDA')
    gpu_ok = gpu_ok or d.use
sc.render.engine = 'CYCLES'
sc.cycles.device = 'GPU' if gpu_ok else 'CPU'
sc.cycles.samples = 96
sc.cycles.use_adaptive_sampling = True
sc.cycles.adaptive_threshold = 0.015
sc.cycles.use_denoising = True
sc.cycles.denoiser = 'OPENIMAGEDENOISE'
sc.cycles.max_bounces = 6
sc.cycles.diffuse_bounces = 3
sc.cycles.glossy_bounces = 3
sc.cycles.transmission_bounces = 2
sc.render.use_persistent_data = True
sc.render.resolution_x = 3840
sc.render.resolution_y = 2160
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGB'
sc.render.image_settings.color_depth = '8'
sc.render.image_settings.compression = 30

jobs = [
    ("ARK9_RENDER_HERO_3Q_4K.png", "CAM_ARK9_Hero", 1),
    ("ARK9_ACTION_ALL_SYSTEMS_4K.png", "CAM_ARK9_Action", 90),
    ("ARK9_REAR_3Q_4K.png", "CAM_ARK9_RearCheck", 1),
]

print("RENDER_BACKEND", sc.cycles.device, "SAMPLES", sc.cycles.samples, "GPU_OK", gpu_ok, flush=True)
for fname, cam, frame in jobs:
    t0 = time.time()
    sc.frame_set(frame)
    sc.camera = bpy.data.objects[cam]
    sc.render.filepath = os.path.join(OUT, fname)
    bpy.ops.render.render(write_still=True)
    print("RENDER_DONE", fname, "frame", frame, "camera", cam, "sec", round(time.time() - t0, 1), flush=True)
print("ALL_RENDERS_DONE", flush=True)