# -*- coding: utf-8 -*-
"""Toy 发布包体积优化：把 web/public 下的 PNG 贴图（Normal / ORM / BaseColor）转为 JPEG。

背景：B 站 Toy 默认整包上限 50MB，而 PNG 无损的 1024~2048 贴图占了 ~60MB。
画质策略（不降分辨率）：
  Normal  —— JPEG q=92, 4:4:4（不做色度抽样，法线切线空间 XYZ 不受色度混叠影响）
  ORM     —— JPEG q=92, 4:4:4（R=AO / G=Roughness / B=Metallic 三通道相互独立，不能抽样）
  BaseColor —— JPEG q=90, 4:4:4
源 PNG（textures/ 目录）保持不动，本脚本只改 web/public/ 中实际进包的文件。
"""
import os
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PUB = os.path.join(ROOT, "web", "public")
DIRS = [os.path.join(PUB, "pbr"), os.path.join(PUB, "levels", "desert")]


def quality_for(fn: str):
    low = fn.lower()
    if low.endswith("_normal.png"):
        return 92
    if low.endswith("_orm.png"):
        return 92
    if low.endswith("_basecolor.png"):
        return 90
    return None


def main():
    total_old = total_new = 0
    converted = 0
    for d in DIRS:
        for fn in sorted(os.listdir(d)):
            if not fn.lower().endswith(".png"):
                continue
            q = quality_for(fn)
            if q is None:
                continue
            src = os.path.join(d, fn)
            dst = os.path.join(d, fn[:-4] + ".jpg")
            im = Image.open(src).convert("RGB")
            # 高熵噪点法线图在某些 Pillow 构建下 optimize/progressive 会写流失败，逐级回退
            saved = False
            for kw in ({"optimize": True, "progressive": True},
                       {"optimize": True},
                       {"progressive": True},
                       {}):
                try:
                    im.save(dst, "JPEG", quality=q, subsampling=0, **kw)
                    saved = True
                    break
                except OSError:
                    if os.path.exists(dst):
                        os.remove(dst)
            if not saved:
                raise RuntimeError("JPEG encode failed: " + fn)
            old = os.path.getsize(src)
            new = os.path.getsize(dst)
            total_old += old
            total_new += new
            converted += 1
            print("JPG %-34s q=%d %8d -> %8d bytes (%4.1f%%)" % (fn, q, old, new, 100.0 * new / old))
            os.remove(src)
    print("JPG_DONE converted=%d  %.2f MB -> %.2f MB (saved %.2f MB)" % (
        converted, total_old / 1e6, total_new / 1e6, (total_old - total_new) / 1e6))


if __name__ == "__main__":
    sys.exit(main())