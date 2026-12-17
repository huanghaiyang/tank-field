# -*- coding: utf-8 -*-
"""把 2K/1K PBR 源贴图缩放为 Web 预览用贴图，输出到 web/public/pbr/。

自 Toy 上架起（整包 ≤50MB 限额），三张图全部输出 JPEG：
  BaseColor —— JPEG(q=90, 4:4:4, sRGB)
  Normal    —— JPEG(q=92, 4:4:4，不抽样色度，切线空间法线不混叠)
  ORM       —— JPEG(q=92, 4:4:4，R=AO / G=Roughness / B=Metallic 三通道互相独立)
（此前 Normal/ORM 为无损 PNG，占 ~27MB；改 JPEG 后 ~9MB，分辨率不变。）
ORM 通道约定与 Blender 材质节点/glTF 一致。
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


def save_jpeg(im, dst, q):
    """高熵贴图在部分 Pillow 构建下 optimize/progressive 可能失败，逐级回退。"""
    for kw in ({"optimize": True, "progressive": True}, {"optimize": True}, {}):
        try:
            im.save(dst, "JPEG", quality=q, subsampling=0, **kw)
            return
        except OSError:
            if os.path.exists(dst):
                os.remove(dst)
    raise RuntimeError("JPEG encode failed: " + dst)


total = 0
for name, size in SETS:
    for suffix, q in (("BaseColor", 90), ("Normal", 92), ("ORM", 92)):
        src = os.path.join(SRC, f"T_{name}_{suffix}.png")
        im = Image.open(src).convert("RGB")
        if im.size[0] != size:
            im = im.resize((size, size), Image.LANCZOS)
        dst = os.path.join(OUT, f"{name}_{suffix}.jpg")
        save_jpeg(im, dst, q)
        # 清掉旧的 PNG（若能找到同名旧文件）
        old_png = os.path.join(OUT, f"{name}_{suffix}.png")
        if os.path.exists(old_png):
            os.remove(old_png)
        total += os.path.getsize(dst)
        print("WEBTEX", os.path.basename(dst), im.size, os.path.getsize(dst))
print("WEBTEX_DONE files", len(SETS) * 3, "bytes", total, "->", OUT)