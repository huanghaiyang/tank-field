# -*- coding: utf-8 -*-
"""把 2K/1K PBR 源贴图缩放为 Web 预览用贴图，输出到 web/public/pbr/。
BaseColor 用 JPEG(q=90, sRGB)；Normal / ORM 用 PNG(无损)。
ORM 通道：R=AO, G=Roughness, B=Metallic（与 Blender 材质节点/glTF 约定一致）。
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "textures")
OUT = os.path.join(ROOT, "web", "public", "pbr")
os.makedirs(OUT, exist_ok=True)

SETS = [("ArmorCeramic", 1024), ("ArmorTitanium", 1024), ("MetalGunmetal", 1024),
        ("MetalStructure", 1024), ("AccentOrange", 1024), ("RubberTrack", 1024),
        ("PolymerCable", 512), ("RadarRadome", 512)]

total = 0
for name, size in SETS:
    for suffix, ext, q in (("BaseColor", "jpg", 90), ("Normal", "png", None), ("ORM", "png", None)):
        src = os.path.join(SRC, f"T_{name}_{suffix}.png")
        im = Image.open(src).convert("RGB")
        if im.size[0] != size:
            im = im.resize((size, size), Image.LANCZOS)
        dst = os.path.join(OUT, f"{name}_{suffix}.{ext}")
        if ext == "jpg":
            im.save(dst, quality=q, subsampling=1, optimize=True)
        else:
            im.save(dst, optimize=True)
        total += os.path.getsize(dst)
        print("WEBTEX", os.path.basename(dst), im.size, os.path.getsize(dst))
print("WEBTEX_DONE files", len(SETS) * 3, "bytes", total, "->", OUT)