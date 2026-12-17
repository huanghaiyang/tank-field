# -*- coding: utf-8 -*-
"""生成 B 站 Toy 上架用封面（4:3 1200×900）与图标（1:1 512×512）。
封面：立绘 desert_01_key_visual.png 裁 4:3 → 1200×900，底部压暗渐变 + 左下品牌字标。
图标：ARK9_RENDER_HERO_3Q_4K.png 裁方形 → 512×512。
"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "toy")
os.makedirs(OUT, exist_ok=True)
FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_REG = r"C:\Windows\Fonts\msyh.ttc"
FONT_MONO = r"C:\Windows\Fonts\consolab.ttf"

# ---------------- 封面 ----------------
kv = Image.open(os.path.join(ROOT, "renders", "desert_concept", "desert_01_key_visual.png")).convert("RGB")
W, H = kv.size
cw = round(H * 4 / 3)  # 1536
x0 = 205
cover = kv.crop((x0, 0, x0 + cw, H)).resize((1200, 900), Image.LANCZOS).convert("RGBA")

# 底部渐变压暗（让字标可读，同时保留画面）
grad = Image.new("L", (1, 900), 0)
for y in range(900):
    t = max(0.0, (y - 560) / (900 - 560))
    grad.putpixel((0, y), int(200 * (t ** 1.6)))
grad = grad.resize((1200, 900))
dark = Image.new("RGBA", (1200, 900), (8, 6, 4, 255))
dark.putalpha(grad)
cover = Image.alpha_composite(cover, dark)

# 顶部轻压暗（压住立绘高光，便于缩略图辨识）
top = Image.new("L", (1, 900), 0)
for y in range(900):
    t = max(0.0, 1.0 - y / 150.0)
    top.putpixel((0, y), int(70 * t))
top = top.resize((1200, 900))
d2 = Image.new("RGBA", (1200, 900), (0, 0, 0, 255)); d2.putalpha(top)
cover = Image.alpha_composite(cover, d2)

draw = ImageDraw.Draw(cover)
# 字标：左侧橙色竖条 + ARK-9「棱镜」
bar_x, bar_y0, bar_y1 = 56, 748, 864
draw.rectangle((bar_x, bar_y0, bar_x + 8, bar_y1), fill=(255, 128, 44, 255))
f_title = ImageFont.truetype(FONT_BOLD, 72)
f_sub = ImageFont.truetype(FONT_REG, 27)
draw.text((bar_x + 26, 734), "ARK-9「棱镜」", font=f_title, fill=(255, 244, 230, 255), stroke_width=2, stroke_fill=(20, 12, 6, 220))
draw.text((bar_x + 30, 834), "科幻主战坦克 · 赤漠棱镜战场", font=f_sub, fill=(255, 196, 140, 255))

poster_path = os.path.join(OUT, "poster_1200x900.jpg")
cover.convert("RGB").save(poster_path, "JPEG", quality=92, subsampling=0, optimize=True)
print("POSTER", poster_path, cover.size, os.path.getsize(poster_path))

# ---------------- 图标 ----------------
hero = Image.open(os.path.join(ROOT, "renders", "ARK9_RENDER_HERO_3Q_4K.png")).convert("RGB")
HW, HH = hero.size
# 取车体+炮塔核心区域：在 1000 宽缩略图中车体约 x85..620, y140..470（缩放 3.84）
side = 1960
sx, sy = 200, 180
sq = hero.crop((sx, sy, sx + side, sy + side)).resize((512, 512), Image.LANCZOS)
icon_png = os.path.join(OUT, "icon_512.png")
sq.save(icon_png, "PNG", optimize=True)
print("ICON_PNG", icon_png, os.path.getsize(icon_png))
if os.path.getsize(icon_png) > 512 * 1024:
    icon_jpg = os.path.join(OUT, "icon_512.jpg")
    sq.save(icon_jpg, "JPEG", quality=92, subsampling=0)
    os.remove(icon_png)
    print("ICON_JPG", icon_jpg, os.path.getsize(icon_jpg))
# 预览用小图
cover.convert("RGB").resize((600, 450), Image.LANCZOS).save(os.path.join(ROOT, "tools", "_tmp", "poster_preview.jpg"), "JPEG", quality=80)
sq.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, "tools", "_tmp", "icon_preview.jpg"), "JPEG", quality=85)