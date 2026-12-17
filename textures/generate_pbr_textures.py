# -*- coding: utf-8 -*-
"""
ARK-9「棱镜」PBR 贴图生成器 v2（写实强化版：金属质感 / 刮擦掉漆 / 泥土尘垢）
输出到本脚本所在目录 textures/：
  T_<Set>_BaseColor.png / _Normal.png (OpenGL +Y) / _Roughness.png / _Metallic.png / _AO.png / _ORM.png
  PBR_TextureSheet.jpg（贴图总览）
运行：
  $env:PYTHONPATH='D:\blender\5.2\python\lib\site-packages'; python textures\generate_pbr_textures.py
依赖：Pillow + numpy（借用 Blender 自带 numpy）
所有纹理均为 2 m × 2 m 无缝平铺，UV 为每 2 m 重复一次（1 UV unit = 2 m）。
v2 升级要点：
  1) 密集成簇划痕（亮金属裸色 + 暗沟槽双线），掉漆/崩瓷露底材 + 漆边亮环；
  2) 金属拉丝/氧化/油膜/烟熏分带，粗糙度与金属度大范围起伏；
  3) 成片干湿泥土 + 飞溅泥点 + 尘膜 + 垂直雨痕/污流，泥土处粗糙度 0.9+、金属度归零、法线隆起；
  4) 法线高度场叠加泥层与凹槽后整体增强。
"""
import os, sys, math
try:
    import numpy as np
except Exception:
    sys.path.append(r"D:\blender\5.2\python\lib\site-packages")
    import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
TILE_M = 2.0

# ----------------------------------------------------------------------------
# 基础工具
# ----------------------------------------------------------------------------
def band_noise(n, seed, k0=1.0, k1=None, beta=1.6, ax=1.0, ay=1.0):
    """无缝带通噪声：FFT 频域滤波，天然周期平铺。k 为每张贴图的循环数。"""
    rng = np.random.default_rng(seed)
    wn = rng.standard_normal((n, n)).astype(np.float32)
    F = np.fft.rfft2(wn)
    fy = (np.fft.fftfreq(n) * n)[:, None].astype(np.float32)
    fx = (np.fft.rfftfreq(n) * n)[None, :].astype(np.float32)
    k = np.sqrt((fx * ax) ** 2 + (fy * ay) ** 2)
    k[0, 0] = 1.0
    filt = k ** (-beta / 2.0)
    if k0 and k0 > 0:
        filt *= (k >= k0).astype(np.float32)
    if k1 is not None:
        filt *= np.exp(-(k / k1) ** 2).astype(np.float32)
    filt[0, 0] = 0.0
    out = np.fft.irfft2(F * filt, s=(n, n)).astype(np.float32)
    out -= out.mean()
    out /= (out.std() + 1e-9)
    return out


def gauss_lowpass(a, sigma):
    n = a.shape[0]
    F = np.fft.rfft2(a)
    fy = (np.fft.fftfreq(n))[:, None].astype(np.float32)
    fx = (np.fft.rfftfreq(n))[None, :].astype(np.float32)
    F *= np.exp(-2.0 * (np.pi * sigma) ** 2 * (fx ** 2 + fy ** 2)).astype(np.float32)
    return np.fft.irfft2(F, s=a.shape).astype(np.float32)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-9), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def norm01(x, lo_pct=1.0, hi_pct=99.0):
    lo, hi = np.percentile(x, [lo_pct, hi_pct])
    return np.clip((x - lo) / (hi - lo + 1e-9), 0.0, 1.0).astype(np.float32)


def to_mask(n, seed, coverage, score_fn):
    """按百分位阈值把连续噪声转成给定覆盖率（0..1）的掩膜，并返回分数。"""
    score = score_fn()
    thr = np.percentile(score, 100.0 * (1.0 - coverage))
    return score, thr


def wrap_lines(n, seed, count, len_px=(40, 220), width=(1, 2), value=(80, 200),
               angle_deg=None, segs=4, clusters=0, spread=0.07):
    """在 n×n 灰度图上绘制无缝折线划痕（9 宫格平移保证边缘相接）。
    clusters>0 时按簇生成：每簇同向平行/微散开，模拟刮擦成组的真实磨损。"""
    rng = np.random.default_rng(seed)
    im = Image.new("L", (n, n), 0)
    dr = ImageDraw.Draw(im)
    cl = []
    if clusters > 0:
        for _ in range(clusters):
            cx, cy = rng.uniform(0, n), rng.uniform(0, n)
            base_ang = rng.uniform(0, math.pi * 2) if angle_deg is None else math.radians(
                rng.uniform(-angle_deg, angle_deg) + rng.choice([0, 180]))
            cl.append((cx, cy, base_ang))
    for i in range(count):
        if clusters > 0:
            cx, cy, base_ang = cl[i % clusters]
            x = cx + rng.normal(0, n * spread * 0.6); y = cy + rng.normal(0, n * spread * 0.6)
            ang = base_ang + rng.normal(0, 0.16)
            L = rng.uniform(len_px[0], len_px[1]) * rng.uniform(0.35, 0.9)
        else:
            x = rng.uniform(0, n); y = rng.uniform(0, n)
            ang = rng.uniform(0, math.pi * 2) if angle_deg is None else math.radians(
                rng.uniform(-angle_deg, angle_deg) + rng.choice([0, 180]))
            L = rng.uniform(*len_px)
        pts = [(x, y)]
        for _s in range(segs):
            ang += rng.uniform(-0.13, 0.13)
            x += math.cos(ang) * L / segs
            y += math.sin(ang) * L / segs
            pts.append((x, y))
        w = int(np.clip(round(rng.uniform(width[0], width[1])), width[0], width[1]))
        val = int(rng.uniform(*value))
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                dr.line([(px + ox, py + oy) for px, py in pts], fill=val, width=w)
    return np.asarray(im, dtype=np.float32) / 255.0


def sharp_specks(n, seed, count, r_px=(1, 4), value=(60, 230)):
    rng = np.random.default_rng(seed)
    im = Image.new("L", (n, n), 0)
    dr = ImageDraw.Draw(im)
    for _ in range(count):
        x = rng.uniform(0, n); y = rng.uniform(0, n)
        r = rng.uniform(*r_px)
        val = int(rng.uniform(*value))
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                dr.ellipse([x + ox - r, y + oy - r, x + ox + r, y + oy + r], fill=val)
    return np.asarray(im, dtype=np.float32) / 255.0


def wrap_splatter(n, seed, count, r_px=(1.5, 6.0), value=(150, 255), splash=True):
    """飞溅斑点（泥点/锈点/弹着麻点）：主斑 + 放射小卫星点，9 宫格平移无缝。"""
    rng = np.random.default_rng(seed)
    im = Image.new("L", (n, n), 0)
    dr = ImageDraw.Draw(im)
    for _ in range(count):
        x = rng.uniform(0, n); y = rng.uniform(0, n)
        r = rng.uniform(*r_px)
        val = int(rng.uniform(*value))
        dots = [(0.0, 0.0, r, val)]
        if splash and r > 1.8:
            k = int(rng.integers(3, 7))
            for _k in range(k):
                a = rng.uniform(0, math.pi * 2)
                d = r * rng.uniform(1.25, 2.6)
                rr = r * rng.uniform(0.18, 0.45)
                dots.append((math.cos(a) * d, math.sin(a) * d, rr, int(val * rng.uniform(0.55, 0.95))))
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                for dx, dy, rr, vv in dots:
                    if -rr <= x + ox + dx <= n + rr and -rr <= y + oy + dy <= n + rr:
                        dr.ellipse([x + ox + dx - rr, y + oy + dy - rr, x + ox + dx + rr, y + oy + dy + rr], fill=vv)
    return np.asarray(im, dtype=np.float32) / 255.0


def make_chips(n, seed, coverage, k0=10, k1=70, fine_amt=0.28, edge=0.055):
    """不规则崩瓷/掉漆块掩膜：低频团簇 + 高频锯齿边；返回 (mask, rim)。"""
    pn = band_noise(n, seed, k0, k1, 1.05)
    fine = band_noise(n, seed + 1, 40, 150, 0.45)
    score = pn + fine_amt * fine
    thr = np.percentile(score, 100.0 * (1.0 - coverage))
    mask = smoothstep(thr - edge * 0.5, thr + edge, score)
    # 漆边亮环/暗环：掩膜外扩一圈减自身
    dil = np.clip(gauss_lowpass(mask, 1.6) * 1.9, 0.0, 1.0)
    rim = np.clip(dil - mask, 0.0, 1.0)
    return mask.astype(np.float32), rim.astype(np.float32)


def make_scratches(n, seed, clusters=20, per_cluster=6, len_px=(90, 420), width=(1.5, 3.2),
                   hair_count=520, hair_len=(12, 70), angle_deg=None, bright=(70, 170),
                   deep_count=0):
    """三合一划痕组：成簇主划痕（粗）、发丝细划痕（多）、暗沟槽。"""
    main = wrap_lines(n, seed, clusters * per_cluster, len_px, width, bright,
                      angle_deg=angle_deg, segs=5, clusters=clusters, spread=0.065)
    hair = wrap_lines(n, seed + 1, hair_count, hair_len, (1, 1), (40, 130),
                      angle_deg=angle_deg, segs=3, clusters=max(1, clusters * 2), spread=0.11)
    deep = wrap_lines(n, seed + 2, deep_count, (120, 520), (2, 4), (110, 200),
                      angle_deg=angle_deg, segs=6, clusters=max(1, deep_count // 2 + 1), spread=0.05) if deep_count > 0 else np.zeros((n, n), np.float32)
    return main.astype(np.float32), hair.astype(np.float32), deep.astype(np.float32)


def height_to_normal(h, strength=1.0):
    """OpenGL 法线（+Y 向上）：u 向右，v 向上（图像行号减小方向）。"""
    du = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dv = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * 0.5
    nx = -du * strength
    ny = -dv * strength
    nz = np.ones_like(h, dtype=np.float32)
    l = np.sqrt(nx * nx + ny * ny + 1.0)
    nx /= l; ny /= l; nz /= l
    rgb = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], axis=-1)
    return (np.clip(rgb, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)


def micro_ao(h, sigma_px=4.0, gain=1.0):
    """由高度场微腔体生成 AO（非几何光照烘焙）。"""
    cav = h - gauss_lowpass(h, sigma_px)
    occ = np.clip(-cav, 0.0, None)
    occ = occ / (np.percentile(occ, 99.5) + 1e-6)
    ao = 1.0 - gain * 0.50 * np.clip(occ, 0.0, 1.0)
    return np.clip(ao, 0.38, 1.0).astype(np.float32)


def weathering(n, seed, base, rough, metal, height, coverage=0.13, dust=0.16, splatters=260,
               mud_light=(116, 99, 76), mud_dark=(56, 46, 34), wet=0.0, streak=0.0,
               mud_splat_r=(1.4, 6.5), mud_bump=1.0):
    """统一的风化叠加层：成片泥土 + 飞溅泥点 + 尘膜 + 垂直雨痕污流。
    返回 (base, rough, metal, height, mud_mask, dust_mask, streak_mask)，直接原地修改数组。"""
    # --- 成片泥土：低频团簇定位置，中频定边缘，高频碎粒 ---
    clump = band_noise(n, seed, 3, 26, 1.85)
    mid = band_noise(n, seed + 1, 18, 85, 1.05)
    fine = band_noise(n, seed + 2, 70, 260, 0.55)
    score = 0.85 * clump + 0.30 * mid + 0.10 * fine
    thr = np.percentile(score, 100.0 * (1.0 - coverage))
    mud = smoothstep(thr - 0.05, thr + 0.50, score)
    # 飞溅泥点（含放射卫星点）：只在泥土团簇附近聚集，避免全图均匀“麻点”感
    spl = wrap_splatter(n, seed + 3, splatters, mud_splat_r, (150, 255), splash=True)
    spl_soft = np.clip(gauss_lowpass(spl, 0.55) * 1.35, 0.0, 1.0)
    spl_gate = 0.10 + 0.90 * smoothstep(-0.35, 0.75, clump)
    spl_soft = np.clip(spl_soft * spl_gate, 0.0, 1.0)
    mud = np.clip(np.maximum(mud, spl_soft * 0.92), 0.0, 1.0)

    tone = norm01(band_noise(n, seed + 11, 7, 70, 1.2))
    gran = band_noise(n, seed + 12, 120, 440, 0.45)
    light = np.array(mud_light, dtype=np.float32)
    dark = np.array(mud_dark, dtype=np.float32)
    mud_col = dark[None, None, :] * (1.0 - tone[..., None]) + light[None, None, :] * tone[..., None]
    mud_col = mud_col * (1.0 + 0.09 * gran[..., None])
    # 湿泥更暗
    if wet > 0:
        mud_col *= (1.0 - wet * tone[..., None] * 0.45)
    blend = (mud * 0.96)[..., None]
    base[:] = base * (1.0 - blend) + mud_col * blend
    mud_rough = 0.90 + 0.05 * tone - 0.14 * wet * tone + 0.02 * gran
    rough[:] = rough * (1.0 - mud) + np.clip(mud_rough, 0.62, 0.97) * mud
    metal[:] = metal * (1.0 - np.clip(mud * 1.10, 0.0, 1.0))
    # 泥土有厚度：抬升高度场并让边缘柔化
    height += mud * (0.62 * mud_bump + 0.34 * tone * mud_bump + 0.12 * gran) + gauss_lowpass(mud, 1.1) * 0.30 * mud_bump

    # --- 尘膜（浅色干尘，半透明覆盖）---
    dscore = band_noise(n, seed + 15, 2, 22, 1.9) + 0.25 * band_noise(n, seed + 16, 30, 120, 0.8)
    dthr = np.percentile(dscore, 100.0 * (1.0 - max(dust, 1e-4) * 0.85))
    dmask = smoothstep(dthr - 0.2, dthr + 1.5, dscore) * (1.0 - 0.6 * mud)
    dmask = np.clip(dmask * min(1.0, dust * 3.2), 0.0, 0.55)
    dust_col = np.array([152.0, 140.0, 116.0], dtype=np.float32)
    base[:] = base * (1.0 - dmask[..., None] * 0.62) + dust_col[None, None, :] * (dmask[..., None] * 0.62)
    rough[:] = rough * (1.0 - dmask * 0.7) + 0.86 * dmask * 0.7
    metal[:] = metal * (1.0 - dmask * 0.85)

    # --- 垂直雨痕/污流（沿 V 方向拉伸）---
    st = np.zeros((n, n), np.float32)
    if streak > 0:
        s1 = band_noise(n, seed + 20, 2, 42, 1.7, ax=1.0, ay=11.0)
        s2 = band_noise(n, seed + 21, 2, 14, 1.8)
        st = smoothstep(0.35, 1.7, s1) * smoothstep(-0.2, 1.0, s2)
        st = np.clip(st * streak, 0.0, 0.8)
        base[:] = base * (1.0 - 0.34 * st[..., None])
        rough[:] = rough * (1.0 - 0.45 * st) + 0.74 * 0.45 * st
        metal[:] = metal * (1.0 - 0.35 * st)

    occ = 1.0 - 0.34 * mud - 0.12 * dmask
    return base, rough, metal, height, mud, dmask, st, np.clip(occ, 0.5, 1.0)


def save_rgb(arr, path, quality=None):
    a = np.clip(arr, 0.0, 1.0)
    im = Image.fromarray((a * 255.0 + 0.5).astype(np.uint8), "RGB")
    if path.lower().endswith((".jpg", ".jpeg")):
        im.save(path, quality=quality or 92, subsampling=1)
    else:
        im.save(path, optimize=True)


def save_gray(arr, path):
    a = np.clip(arr, 0.0, 1.0)
    im = Image.fromarray((a * 255.0 + 0.5).astype(np.uint8), "L")
    im.save(path, optimize=True)


def write_set(name, n, base_srgb, rough, metal, height, ao, normal_strength=1.0):
    """base_srgb: float (n,n,3) in sRGB 0..255; rough/metal/height/ao: float (n,n) 0..1"""
    base = np.clip(base_srgb / 255.0, 0.0, 1.0)
    orm = np.stack([ao, rough, metal], axis=-1)
    nrm = height_to_normal(height, normal_strength)
    save_rgb(base, os.path.join(OUT_DIR, f"T_{name}_BaseColor.png"))
    save_rgb(nrm / 255.0, os.path.join(OUT_DIR, f"T_{name}_Normal.png"))
    save_gray(rough, os.path.join(OUT_DIR, f"T_{name}_Roughness.png"))
    save_gray(metal, os.path.join(OUT_DIR, f"T_{name}_Metallic.png"))
    save_gray(ao, os.path.join(OUT_DIR, f"T_{name}_AO.png"))
    save_rgb(orm, os.path.join(OUT_DIR, f"T_{name}_ORM.png"))
    print(f"SET {name:14s} {n}x{n}  base={tuple(int(v) for v in base_srgb.reshape(-1, 3).mean(0))}  "
          f"rough={rough.mean():.2f}[{rough.min():.2f},{rough.max():.2f}]  metal={metal.mean():.2f}  ao={ao.mean():.2f}")
    return {"name": name, "n": n, "base": base, "normal": nrm,
            "rough": rough, "metal": metal, "ao": ao, "orm": orm}


# ----------------------------------------------------------------------------
# 各材质 PBR 贴图配方（v2 写实强化）
# ----------------------------------------------------------------------------
def tex_armor_ceramic(n=2048):
    """陶瓷复合装甲：暖白哑光漆 + 崩瓷露钢 + 密集刮擦 + 雨痕污流 + 成片泥土/泥点"""
    s = 1001
    cloud = band_noise(n, s, 2, 14, 2.2)
    cloud2 = band_noise(n, s + 1, 3, 22, 2.0)
    fine = band_noise(n, s + 2, 70, 360, 0.7)
    mid = band_noise(n, s + 3, 24, 90, 1.0)
    peel = band_noise(n, s + 8, 140, 520, 0.4)
    # 成簇主划痕 + 发丝 + 深沟
    scr, hair, deep = make_scratches(n, s + 4, clusters=26, per_cluster=7, len_px=(90, 460),
                                     width=(1.5, 3.6), hair_count=620, hair_len=(14, 90),
                                     deep_count=10, bright=(90, 210))
    scr_soft = np.clip(gauss_lowpass(scr, 0.5) * 1.25, 0, 1)
    hair_soft = np.clip(gauss_lowpass(hair, 0.4) * 1.3, 0, 1)
    # 崩瓷块：大片漆片剥落露深色底钢 + 少量小崩点
    chip, rim = make_chips(n, s + 5, 0.028, k0=5, k1=28, fine_amt=0.24)
    chip2, rim2 = make_chips(n, s + 9, 0.009, k0=15, k1=62, fine_amt=0.26)
    chips = np.clip(chip + chip2 * 0.8, 0, 1)
    rim = np.clip(rim + rim2, 0, 1) * (1.0 - chips)
    pit_n = band_noise(n, s + 6, 45, 110, 0.4)
    pits = smoothstep(1.60, 2.10, pit_n)
    specks = sharp_specks(n, s + 7, 700, (0.8, 2.4), (80, 210))
    # 油渍/烟熏斑块
    soot = smoothstep(1.25, 2.1, cloud2) * 0.6

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.042 * cloud + 0.026 * mid + 0.016 * fine + 0.012 * peel
    base[..., 0] = 205.0 * L + 2.0 * cloud2
    base[..., 1] = 202.0 * L + 1.0 * cloud2
    base[..., 2] = 188.0 * L - 2.4 * cloud2
    # 主划痕：露较暗的陶瓷/漆底，发丝划痕略亮
    base += scr_soft[..., None] * np.array([-58.0, -56.0, -50.0], dtype=np.float32)
    base += hair_soft[..., None] * np.array([26.0, 24.0, 20.0], dtype=np.float32)
    # 崩瓷块：深色底钢 + 漆边亮环 + 新鲜金属刮亮
    steel = np.stack([66.0 + 16.0 * cloud, 65.0 + 15.0 * cloud, 64.0 + 14.0 * cloud], axis=-1)
    base = base * (1.0 - chips[..., None]) + steel * chips[..., None]
    base += rim[..., None] * np.array([34.0, 33.0, 30.0], dtype=np.float32)
    base -= deep[..., None] * np.array([70.0, 68.0, 62.0], dtype=np.float32)
    base -= pits[..., None] * np.array([62.0, 60.0, 55.0], dtype=np.float32)
    base -= specks[..., None] * np.array([40.0, 39.0, 35.0], dtype=np.float32)
    base -= soot[..., None] * np.array([36.0, 35.0, 30.0], dtype=np.float32)

    rough = (0.44 + 0.07 * cloud + 0.05 * mid + 0.035 * fine + 0.03 * peel
             + 0.14 * scr_soft + 0.10 * hair_soft + 0.22 * pits + 0.16 * chips - 0.10 * rim
             + 0.18 * soot)
    # 崩瓷底钢略带金属光泽的粗糙度
    rough = rough * (1.0 - chips) + (0.34 + 0.08 * cloud) * chips
    rough = np.clip(rough, 0.26, 0.86).astype(np.float32)
    metal = np.clip(chips * 0.82 + rim * 0.35 + scr_soft * 0.10, 0.0, 0.92).astype(np.float32)

    height = (0.55 * fine + 0.26 * mid + 0.16 * peel - 0.95 * pits - 0.80 * scr_soft - 0.40 * hair_soft
              - 1.05 * deep - 0.35 * specks - 1.15 * chips + 0.45 * rim)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.135, dust=0.17, splatters=300,
        mud_light=(122, 104, 79), mud_dark=(58, 47, 34), streak=0.85)
    height = norm01(gauss_lowpass(height, 0.38))
    ao = micro_ao(height, sigma_px=5.0, gain=0.85) * occ
    return write_set("ArmorCeramic", n, base, rough, metal, height, ao, normal_strength=1.55)


def tex_armor_titanium(n=2048):
    """钛合金灰装甲：拉丝金属 + 氧化/烧蓝斑 + 划痕擦亮露新鲜金属 + 油渍 + 泥土"""
    s = 2001
    cloud = band_noise(n, s, 2, 16, 2.1)
    cloud2 = band_noise(n, s + 1, 4, 30, 1.8)
    grain = band_noise(n, s + 2, 80, 420, 0.45)
    mid = band_noise(n, s + 3, 18, 80, 1.0)
    # 横向拉丝（高频沿 U，低频沿 V）
    brush = band_noise(n, s + 4, 10, 180, 1.15, ax=1.0, ay=9.0)
    brush_f = band_noise(n, s + 14, 60, 420, 0.5, ax=1.0, ay=12.0)
    scr, hair, deep = make_scratches(n, s + 5, clusters=28, per_cluster=8, len_px=(100, 520),
                                     width=(1.6, 4.0), hair_count=950, hair_len=(14, 100),
                                     angle_deg=20, deep_count=12, bright=(95, 225))
    scr_soft = np.clip(gauss_lowpass(scr, 0.5) * 1.3, 0, 1)
    hair_soft = np.clip(gauss_lowpass(hair, 0.4) * 1.3, 0, 1)
    # 氧化斑（棕褐/蓝紫烧蓝）与油膜
    oxide = smoothstep(0.85, 1.95, cloud2 + 0.25 * mid)
    oxide2 = smoothstep(1.15, 2.1, band_noise(n, s + 15, 5, 34, 1.7))
    oil = smoothstep(1.05, 2.0, band_noise(n, s + 16, 3, 22, 1.9) + 0.2 * mid)
    # 擦亮磨耗片（大块露亮钛）
    scuff_n = band_noise(n, s + 17, 4, 40, 1.5) + 0.35 * cloud
    scuff = smoothstep(np.percentile(scuff_n, 86.0), np.percentile(scuff_n, 95.0), scuff_n)
    pits = smoothstep(1.75, 2.25, band_noise(n, s + 6, 60, 160, 0.4))
    specks = sharp_specks(n, s + 7, 1100, (0.8, 2.4), (90, 220))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.070 * cloud + 0.052 * mid + 0.040 * grain + 0.065 * brush + 0.035 * brush_f
    base[..., 0] = 94.0 * L
    base[..., 1] = 103.0 * L + 1.0 * cloud
    base[..., 2] = 112.0 * L + 2.4 * cloud
    base += brush[..., None] * np.array([4.0, 4.6, 5.4], dtype=np.float32)
    # 擦亮片：更亮更冷的新鲜钛
    base += scuff[..., None] * np.array([38.0, 42.0, 46.0], dtype=np.float32)
    # 烧蓝/氧化：暖棕→暗紫
    ox_col = np.stack([112.0 + 16.0 * mid, 78.0 + 12.0 * mid, 62.0 + 10.0 * mid], axis=-1)
    base = base * (1.0 - 0.55 * oxide[..., None]) + ox_col * (0.55 * oxide[..., None])
    base += oxide2[..., None] * np.array([10.0, -2.0, 18.0], dtype=np.float32)
    # 油膜：压暗偏冷
    base -= oil[..., None] * np.array([30.0, 28.0, 22.0], dtype=np.float32)
    # 划痕露亮钢
    base = base * (1.0 - 0.72 * scr_soft[..., None]) + np.array([196.0, 206.0, 218.0], dtype=np.float32) * (0.72 * scr_soft[..., None])
    base += hair_soft[..., None] * np.array([42.0, 46.0, 52.0], dtype=np.float32)
    base -= deep[..., None] * np.array([62.0, 60.0, 58.0], dtype=np.float32)
    base -= pits[..., None] * np.array([34.0, 34.0, 34.0], dtype=np.float32)
    base -= specks[..., None] * np.array([26.0, 26.0, 26.0], dtype=np.float32)

    rough = (0.36 + 0.065 * cloud + 0.045 * mid + 0.035 * grain - 0.085 * brush - 0.05 * brush_f
             + 0.24 * oxide + 0.06 * oxide2 - 0.15 * oil - 0.14 * scuff + 0.18 * scr_soft
             + 0.10 * hair_soft + 0.12 * pits + 0.12 * deep)
    rough = np.clip(rough, 0.14, 0.80).astype(np.float32)
    metal = (0.80 + 0.06 * cloud + 0.05 * brush + 0.08 * scuff + 0.15 * scr_soft + 0.10 * hair_soft
             - 0.36 * oxide - 0.12 * oil - 0.14 * pits - 0.20 * specks)
    metal = np.clip(metal, 0.30, 0.99).astype(np.float32)

    height = (0.44 * grain + 0.26 * brush + 0.16 * brush_f + 0.22 * mid - 0.85 * scr_soft - 0.45 * hair_soft
              - 1.00 * deep - 0.50 * pits + 0.12 * cloud + 0.25 * scuff - 0.28 * specks)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.115, dust=0.14, splatters=230,
        mud_light=(112, 96, 74), mud_dark=(54, 44, 33), wet=0.25, streak=0.9)
    height = norm01(gauss_lowpass(height, 0.34))
    ao = micro_ao(height, sigma_px=4.5, gain=0.90) * occ
    return write_set("ArmorTitanium", n, base, rough, metal, height, ao, normal_strength=1.50)


def tex_metal_gunmetal(n=2048):
    """深色枪钢：拉丝 + 烧蓝热变色 + 油膜 + 高光钢划痕 + 烟熏 + 泥土尘膜"""
    s = 3001
    cloud = band_noise(n, s, 2, 12, 2.2)
    cloud2 = band_noise(n, s + 1, 3, 24, 1.9)
    grain = band_noise(n, s + 2, 90, 460, 0.45)
    brush = band_noise(n, s + 3, 12, 200, 1.15, ax=1.0, ay=9.0)
    brush_f = band_noise(n, s + 13, 70, 440, 0.5, ax=1.0, ay=13.0)
    # 油膜（光滑）、烧蓝（蓝紫/棕铜色）、烟熏（哑光黑）
    oil = smoothstep(0.75, 1.85, band_noise(n, s + 1, 4, 26, 1.8) + 0.3 * cloud)
    heat = smoothstep(0.80, 1.9, cloud2 + 0.3 * band_noise(n, s + 9, 8, 46, 1.3))
    soot = smoothstep(1.20, 2.1, band_noise(n, s + 10, 3, 30, 1.8) * 0.7 + 0.5 * cloud)
    scr, hair, deep = make_scratches(n, s + 4, clusters=24, per_cluster=8, len_px=(90, 500),
                                     width=(1.5, 4.0), hair_count=1000, hair_len=(14, 100),
                                     angle_deg=10, deep_count=12, bright=(95, 230))
    scr_soft = np.clip(gauss_lowpass(scr, 0.5) * 1.3, 0, 1)
    hair_soft = np.clip(gauss_lowpass(hair, 0.4) * 1.3, 0, 1)
    pits = smoothstep(1.70, 2.20, band_noise(n, s + 5, 60, 170, 0.4))
    specks = sharp_specks(n, s + 7, 1200, (0.8, 2.4), (90, 225))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.070 * cloud + 0.042 * cloud2 + 0.030 * grain + 0.045 * brush + 0.03 * brush_f
    base[..., 0] = 42.0 * L
    base[..., 1] = 47.0 * L
    base[..., 2] = 55.0 * L
    base += brush[..., None] * np.array([3.5, 4.0, 4.8], dtype=np.float32)
    # 烧蓝/回火色：蓝紫 + 棕铜
    base += heat[..., None] * np.array([-4.0, 4.0, 26.0], dtype=np.float32)
    base -= soot[..., None] * np.array([22.0, 21.0, 19.0], dtype=np.float32)
    base -= oil[..., None] * np.array([14.0, 13.0, 10.0], dtype=np.float32)
    # 划痕：亮钢裸色
    base = base * (1.0 - 0.78 * scr_soft[..., None]) + np.array([182.0, 192.0, 206.0], dtype=np.float32) * (0.78 * scr_soft[..., None])
    base += hair_soft[..., None] * np.array([52.0, 56.0, 62.0], dtype=np.float32)
    base -= deep[..., None] * np.array([34.0, 34.0, 34.0], dtype=np.float32)
    base -= pits[..., None] * np.array([24.0, 24.0, 24.0], dtype=np.float32)
    base -= specks[..., None] * np.array([18.0, 18.0, 18.0], dtype=np.float32)

    rough = (0.33 + 0.06 * cloud + 0.045 * cloud2 + 0.035 * grain - 0.075 * brush - 0.05 * brush_f
             - 0.16 * oil - 0.05 * heat + 0.10 * scr_soft + 0.07 * hair_soft + 0.42 * soot
             + 0.14 * pits + 0.12 * deep)
    rough = rough * (1.0 - 0.70 * scr_soft) + 0.16 * 0.70 * scr_soft
    rough = np.clip(rough, 0.12, 0.86).astype(np.float32)
    metal = (0.88 + 0.045 * cloud + 0.04 * brush + 0.11 * scr_soft + 0.08 * hair_soft - 0.10 * oil
             - 0.10 * heat - 0.35 * soot - 0.22 * pits - 0.25 * specks)
    metal = np.clip(metal, 0.30, 0.99).astype(np.float32)

    height = (0.40 * grain + 0.24 * brush + 0.16 * brush_f + 0.20 * cloud - 0.95 * scr_soft - 0.50 * hair_soft
              - 1.05 * deep - 0.55 * pits - 0.25 * specks + 0.18 * oil)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.075, dust=0.10, splatters=170,
        mud_light=(104, 90, 70), mud_dark=(50, 42, 32), wet=0.35, streak=0.7)
    height = norm01(gauss_lowpass(height, 0.34))
    ao = micro_ao(height, sigma_px=4.0, gain=0.95) * occ
    return write_set("MetalGunmetal", n, base, rough, metal, height, ao, normal_strength=1.45)


def tex_metal_structure(n=1024):
    """结构钢/铸件：麻点 + 锈蚀氧化斑 + 裸露刮痕 + 泥尘"""
    s = 4001
    cloud = band_noise(n, s, 2, 16, 2.0)
    coarse = band_noise(n, s + 1, 14, 60, 1.2)
    grain = band_noise(n, s + 2, 50, 260, 0.6)
    pit_n = band_noise(n, s + 3, 30, 90, 0.5)
    pits = smoothstep(1.15, 1.95, pit_n)
    pits_fine = smoothstep(1.60, 2.25, band_noise(n, s + 4, 70, 220, 0.4))
    # 锈斑（成片）+ 锈点（飞溅状）
    rust_n = band_noise(n, s + 6, 5, 34, 1.55) + 0.3 * band_noise(n, s + 7, 26, 90, 0.9)
    rthr = np.percentile(rust_n, 80.0)
    rust = smoothstep(rthr - 0.08, rthr + 0.45, rust_n)
    rust_sp = wrap_splatter(n, s + 8, 90, (2.0, 8.0), (140, 240), splash=True)
    rust = np.clip(np.maximum(rust, gauss_lowpass(rust_sp, 0.6) * 0.9), 0, 1)
    scr, hair, deep = make_scratches(n, s + 5, clusters=14, per_cluster=7, len_px=(60, 300),
                                     width=(1.5, 3.5), hair_count=380, hair_len=(12, 70),
                                     deep_count=6, bright=(90, 210))
    scr_soft = np.clip(gauss_lowpass(scr, 0.5) * 1.25, 0, 1)
    hair_soft = np.clip(gauss_lowpass(hair, 0.45) * 1.25, 0, 1)
    rust_tone = norm01(band_noise(n, s + 9, 20, 120, 0.9))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.10 * cloud + 0.06 * coarse + 0.045 * grain
    base[..., 0] = 30.0 * L + 2.0 * pits
    base[..., 1] = 35.0 * L + 0.8 * pits
    base[..., 2] = 41.0 * L - 1.0 * pits
    # 锈蚀：橙褐→深棕
    rust_col = np.stack([92.0 + 48.0 * rust_tone, 48.0 + 26.0 * rust_tone, 26.0 + 14.0 * rust_tone], axis=-1)
    base = base * (1.0 - 0.88 * rust[..., None]) + rust_col * (0.88 * rust[..., None])
    # 裸露刮痕亮钢
    base = base * (1.0 - 0.55 * scr_soft[..., None]) + np.array([166.0, 176.0, 190.0], dtype=np.float32) * (0.55 * scr_soft[..., None])
    base += hair_soft[..., None] * np.array([36.0, 40.0, 46.0], dtype=np.float32)
    base -= pits[..., None] * np.array([16.0, 16.0, 15.0], dtype=np.float32)
    base -= pits_fine[..., None] * np.array([11.0, 11.0, 11.0], dtype=np.float32)
    base -= deep[..., None] * np.array([26.0, 24.0, 22.0], dtype=np.float32)

    rough = (0.54 + 0.07 * cloud + 0.05 * coarse + 0.05 * pits + 0.045 * pits_fine - 0.10 * scr_soft
             - 0.07 * hair_soft + 0.30 * rust + 0.10 * rust_tone * rust + 0.055 * grain)
    rough = np.clip(rough, 0.25, 0.94).astype(np.float32)
    metal = (0.66 + 0.06 * cloud - 0.14 * pits - 0.08 * pits_fine + 0.22 * scr_soft + 0.14 * hair_soft
             - 0.52 * rust)
    metal = np.clip(metal, 0.06, 0.96).astype(np.float32)

    height = (0.52 * grain + 0.34 * coarse - 0.85 * pits - 0.55 * pits_fine - 0.65 * scr_soft - 0.45 * deep
              - 0.35 * hair_soft + 0.12 * cloud + 0.42 * rust + 0.30 * rust_tone * rust)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.17, dust=0.18, splatters=180,
        mud_light=(114, 98, 75), mud_dark=(55, 45, 34), wet=0.2, streak=0.6)
    height = norm01(gauss_lowpass(height, 0.48))
    ao = micro_ao(height, sigma_px=4.0, gain=1.05) * occ
    return write_set("MetalStructure", n, base, rough, metal, height, ao, normal_strength=1.60)


def tex_accent_orange(n=1024):
    """橙色识别漆：工业漆面 + 大面积掉漆露钢 + 漆边亮环 + 划痕 + 污流泥土"""
    s = 5001
    cloud = band_noise(n, s, 2, 14, 2.0)
    peel = band_noise(n, s + 1, 70, 260, 0.6)
    grain = band_noise(n, s + 2, 30, 100, 0.9)
    # 大片掉漆（漆片状）+ 少量小崩点
    chips, rim = make_chips(n, s + 3, 0.055, k0=5, k1=26, fine_amt=0.22)
    chips2, rim2 = make_chips(n, s + 13, 0.014, k0=16, k1=58, fine_amt=0.26)
    chips = np.clip(chips + chips2 * 0.85, 0, 1)
    rim = np.clip(rim + rim2, 0, 1) * (1.0 - chips)
    scr, hair, deep = make_scratches(n, s + 4, clusters=16, per_cluster=7, len_px=(60, 300),
                                     width=(1.5, 3.5), hair_count=340, hair_len=(12, 70),
                                     angle_deg=15, deep_count=6, bright=(90, 220))
    scr_soft = np.clip(gauss_lowpass(scr, 0.5) * 1.25, 0, 1)
    hair_soft = np.clip(gauss_lowpass(hair, 0.45) * 1.25, 0, 1)
    dirt = smoothstep(1.15, 2.1, band_noise(n, s + 14, 3, 26, 1.8))
    dirt_tone = norm01(band_noise(n, s + 15, 24, 120, 0.9))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.060 * cloud + 0.028 * grain + 0.020 * peel
    paint = np.stack([214.0 * L + 2.0 * cloud, 90.0 * L + 1.0 * cloud, 30.0 * L + 0.6 * cloud], axis=-1)
    # 日晒褪色/污渍：偏暗偏褐
    dirt_col = np.stack([118.0 + 36.0 * dirt_tone, 68.0 + 22.0 * dirt_tone, 38.0 + 14.0 * dirt_tone], axis=-1)
    paint = paint * (1.0 - 0.34 * dirt[..., None]) + dirt_col * (0.34 * dirt[..., None])
    # 漆下底材：深灰褐底漆/底钢（略带暖色，避免亮蓝点）
    steel = np.stack([62.0 + 14.0 * cloud, 59.0 + 13.0 * cloud, 56.0 + 12.0 * cloud], axis=-1)
    base = paint * (1.0 - chips[..., None]) + steel * chips[..., None]
    base += rim[..., None] * np.array([40.0, 32.0, 24.0], dtype=np.float32) * (1.0 - chips[..., None])
    # 划痕：漆面刮穿处显亮钢，其余为暗色擦痕
    scratch_on_paint = scr_soft * (1.0 - chips)
    base += scratch_on_paint[..., None] * np.array([-42.0, -30.0, -18.0], dtype=np.float32)
    base += hair_soft[..., None] * np.array([20.0, 16.0, 10.0], dtype=np.float32)
    base += deep[..., None] * np.array([50.0, 54.0, 60.0], dtype=np.float32) * (1.0 - chips[..., None])

    rough = (0.42 + 0.04 * cloud + 0.03 * peel - 0.02 * grain + 0.10 * dirt
             + 0.06 * scr_soft + 0.05 * hair_soft)
    rough = rough * (1.0 - chips) + (0.32 + 0.10 * cloud) * chips
    rough = np.clip(rough, 0.22, 0.86).astype(np.float32)
    metal = np.clip(chips * 0.86 + 0.12 * scr_soft + 0.04 * hair_soft, 0.0, 0.94).astype(np.float32)

    height = (0.45 * peel + 0.22 * grain - 1.05 * chips + 0.55 * rim - 0.55 * scr_soft - 0.30 * hair_soft
              + 0.18 * deep + 0.06 * cloud)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.13, dust=0.17, splatters=170,
        mud_light=(116, 99, 76), mud_dark=(54, 44, 33), streak=0.8)
    height = norm01(gauss_lowpass(height, 0.4))
    ao = micro_ao(height, sigma_px=4.0, gain=0.85) * occ
    return write_set("AccentOrange", n, base, rough, metal, height, ao, normal_strength=1.35)


def tex_rubber_track(n=1024):
    """履带橡胶：颗粒 + 裂纹 + 重度干湿泥土/泥点 + 尘膜"""
    s = 6001
    cloud = band_noise(n, s, 2, 14, 2.0)
    pebble = band_noise(n, s + 1, 55, 240, 0.5)
    grain = band_noise(n, s + 2, 100, 340, 0.35)
    crack_n = band_noise(n, s + 3, 20, 75, 0.9)
    cracks = smoothstep(1.65, 2.05, crack_n)
    crack2 = smoothstep(1.75, 2.2, band_noise(n, s + 7, 50, 140, 0.6))
    scr, hair, deep = make_scratches(n, s + 5, clusters=12, per_cluster=6, len_px=(50, 220),
                                     width=(1.5, 3.5), hair_count=260, hair_len=(10, 50),
                                     deep_count=4, bright=(70, 170))
    scr_soft = np.clip(gauss_lowpass(scr, 0.5) * 1.2, 0, 1)
    wear = smoothstep(0.75, 1.9, band_noise(n, s + 8, 4, 30, 1.7))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.075 * pebble + 0.05 * grain + 0.06 * cloud
    base[..., 0] = 22.0 * L; base[..., 1] = 25.0 * L; base[..., 2] = 29.0 * L
    # 磨亮/泛灰的橡胶擦痕
    base += wear[..., None] * np.array([30.0, 28.0, 24.0], dtype=np.float32)
    base += scr_soft[..., None] * np.array([24.0, 23.0, 21.0], dtype=np.float32)
    base -= cracks[..., None] * np.array([12.0, 12.0, 12.0], dtype=np.float32)
    base -= crack2[..., None] * np.array([9.0, 9.0, 9.0], dtype=np.float32)

    rough = 0.84 + 0.04 * pebble - 0.10 * wear + 0.04 * scr_soft - 0.02 * grain
    rough = np.clip(rough, 0.64, 0.95).astype(np.float32)
    metal = np.zeros((n, n), dtype=np.float32)

    height = (0.60 * pebble + 0.30 * grain - 0.85 * cracks - 0.55 * crack2 - 0.45 * scr_soft + 0.10 * cloud
              + 0.22 * wear)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.33, dust=0.30, splatters=300,
        mud_light=(132, 114, 86), mud_dark=(62, 52, 38), wet=0.15, streak=0.0,
        mud_splat_r=(1.8, 8.0), mud_bump=1.15)
    height = norm01(gauss_lowpass(height, 0.35))
    ao = micro_ao(height, sigma_px=4.0, gain=1.0) * occ
    return write_set("RubberTrack", n, base, rough, metal, height, ao, normal_strength=1.65)


def tex_polymer_cable(n=1024):
    """聚合物线缆护套：编织斜纹 + 磨亮 + 尘垢泥土"""
    s = 7001
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    weave = 0.5 * (np.sin(2 * np.pi * (xx * 24 + yy * 24)) + np.sin(2 * np.pi * (xx * 24 - yy * 24)))
    ribs = np.sin(2 * np.pi * yy * 48)
    fine = band_noise(n, s, 70, 300, 0.5)
    cloud = band_noise(n, s + 1, 2, 16, 2.0)
    wear_n = band_noise(n, s + 2, 4, 30, 1.7)
    wear = smoothstep(0.5, 1.8, wear_n)
    scr_soft = gauss_lowpass(wrap_lines(n, s + 3, 60, (30, 160), (1, 2), (60, 160)), 0.5)
    cracks = smoothstep(1.8, 2.25, band_noise(n, s + 4, 30, 110, 0.6))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.085 * cloud + 0.050 * fine + 0.035 * weave + 0.025 * ribs
    base[..., 0] = 15.0 * L; base[..., 1] = 18.0 * L; base[..., 2] = 22.0 * L
    base += wear[..., None] * np.array([22.0, 21.0, 19.0], dtype=np.float32)
    base += scr_soft[..., None] * np.array([20.0, 20.0, 19.0], dtype=np.float32)
    base -= cracks[..., None] * np.array([10.0, 10.0, 10.0], dtype=np.float32)

    rough = 0.62 + 0.045 * cloud - 0.10 * wear + 0.03 * weave + 0.025 * fine + 0.05 * scr_soft
    rough = np.clip(rough, 0.40, 0.86).astype(np.float32)
    metal = np.zeros((n, n), dtype=np.float32)

    height = (0.42 * weave + 0.28 * ribs + 0.30 * fine + 0.10 * cloud - 0.35 * scr_soft - 0.55 * cracks)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.14, dust=0.20, splatters=150,
        mud_light=(120, 102, 78), mud_dark=(56, 46, 34), wet=0.1, streak=0.0, mud_bump=1.05)
    height = norm01(gauss_lowpass(height, 0.35))
    ao = micro_ao(height, sigma_px=3.5, gain=0.95) * occ
    return write_set("PolymerCable", n, base, rough, metal, height, ao, normal_strength=1.30)


def tex_radar_radome(n=1024):
    """雷达罩/天线罩：细密织物 + 日晒褪色 + 雨痕 + 刮擦 + 泥尘"""
    s = 8001
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    weave = 0.5 * (np.sin(2 * np.pi * xx * 64) * np.sin(2 * np.pi * yy * 64) + 0.5 * np.sin(2 * np.pi * (xx * 64 + yy * 64)))
    cloud = band_noise(n, s, 2, 14, 2.0)
    grain = band_noise(n, s + 1, 60, 260, 0.5)
    scrub = smoothstep(0.6, 1.8, band_noise(n, s + 2, 3, 22, 1.8))
    scr_soft = gauss_lowpass(wrap_lines(n, s + 3, 70, (30, 180), (1, 2), (70, 180)), 0.5)
    grime = smoothstep(1.0, 1.9, band_noise(n, s + 4, 4, 28, 1.7))

    base = np.zeros((n, n, 3), dtype=np.float32)
    L = 1.0 + 0.060 * cloud + 0.025 * weave + 0.018 * grain + 0.045 * scrub
    base[..., 0] = 58.0 * L; base[..., 1] = 68.0 * L; base[..., 2] = 77.0 * L
    base -= grime[..., None] * np.array([18.0, 18.0, 16.0], dtype=np.float32)
    base += scr_soft[..., None] * np.array([26.0, 27.0, 28.0], dtype=np.float32)

    rough = 0.64 + 0.045 * cloud - 0.06 * scrub + 0.02 * weave + 0.02 * grain + 0.10 * grime + 0.06 * scr_soft
    rough = np.clip(rough, 0.46, 0.88).astype(np.float32)
    metal = np.zeros((n, n), dtype=np.float32)

    height = (0.50 * weave + 0.30 * grain + 0.10 * cloud - 0.30 * scr_soft)
    base, rough, metal, height, mud, dmsk, st, occ = weathering(
        n, s + 30, base, rough, metal, height, coverage=0.075, dust=0.16, splatters=110,
        mud_light=(118, 100, 76), mud_dark=(56, 46, 35), wet=0.1, streak=0.75)
    height = norm01(gauss_lowpass(height, 0.35))
    ao = micro_ao(height, sigma_px=3.0, gain=0.75) * occ
    return write_set("RadarRadome", n, base, rough, metal, height, ao, normal_strength=1.25)


# ----------------------------------------------------------------------------
# 总览图
# ----------------------------------------------------------------------------
SET_ORDER = ["ArmorCeramic", "ArmorTitanium", "MetalGunmetal", "MetalStructure",
             "AccentOrange", "RubberTrack", "PolymerCable", "RadarRadome"]


def build_sheet(sets=None, from_files=False):
    """sets 为生成器返回的字典列表；from_files=True 时直接从已保存的 PNG 重建总览图。"""
    cols = [("BaseColor", "Base Color (sRGB)"), ("normal", "Normal (OpenGL +Y)"), ("orm", "ORM  R=AO G=Rough B=Metal")]
    thumb = 230
    label_w = 250
    gap = 18
    head_h = 132
    row_h = thumb + 34
    W = label_w + len(cols) * (thumb + gap) + gap + 34
    names = SET_ORDER if from_files else [s["name"] for s in sets]
    H = head_h + len(names) * row_h + gap
    sheet = Image.new("RGB", (W, H), (18, 21, 26))
    dr = ImageDraw.Draw(sheet)
    try:
        ft = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 30)
        fs = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 18)
        fsm = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 15)
    except Exception:
        ft = ImageFont.truetype(r"C:\Windows\Fonts\segoeuib.ttf", 30)
        fs = ImageFont.truetype(r"C:\Windows\Fonts\segoeui.ttf", 18)
        fsm = ImageFont.truetype(r"C:\Windows\Fonts\segoeui.ttf", 15)
    dr.text((gap, 16), "ARK-9「棱镜」PBR 贴图集总览 v2（写实强化）", font=ft, fill=(236, 238, 242))
    dr.text((gap, 56), "2 m × 2 m 无缝平铺  ·  8 套材质 × 6 张贴图  ·  金属拉丝/崩瓷刮擦/泥土尘垢/雨痕  ·  非颜色通道为 Linear",
            font=fsm, fill=(150, 162, 178))
    for ci, (_, head) in enumerate(cols):
        x = label_w + ci * (thumb + gap)
        dr.text((x + 4, 98), head, font=(fs if ci < 2 else fsm), fill=(255, 150, 86))
    dr.line([(gap, head_h - 10), (W - gap, head_h - 10)], fill=(58, 66, 78), width=1)

    for ri, name in enumerate(names):
        y = head_h + ri * row_h + 4
        if from_files:
            n = Image.open(os.path.join(OUT_DIR, f"T_{name}_BaseColor.png")).size[0]
        else:
            n = sets[ri]["n"]
        meta = f"{n}×{n} px"
        dr.text((gap, y + thumb // 2 - 26), name, font=fs, fill=(240, 242, 245))
        dr.text((gap, y + thumb // 2 - 2), meta, font=fsm, fill=(146, 158, 174))
        for ci, (key, _) in enumerate(cols):
            x = label_w + ci * (thumb + gap)
            if from_files:
                suffix = {"BaseColor": "BaseColor", "normal": "Normal", "orm": "ORM"}[key]
                im = Image.open(os.path.join(OUT_DIR, f"T_{name}_{suffix}.png")).convert("RGB")
            else:
                st = sets[ri]
                if key == "BaseColor":
                    arr = st["base"]
                elif key == "normal":
                    arr = (st["normal"].astype(np.float32) / 255.0)
                elif key == "orm":
                    arr = st["orm"]
                else:
                    arr = st[key]
                im = Image.fromarray((np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")
            im = im.resize((thumb, thumb), Image.LANCZOS)
            sheet.paste(im, (x, y))
            dr.rectangle([x, y, x + thumb - 1, y + thumb - 1], outline=(62, 70, 82), width=1)
    out = os.path.join(OUT_DIR, "PBR_TextureSheet.jpg")
    sheet.save(out, quality=92, subsampling=1)
    print("SHEET", out, sheet.size)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    if "--sheet-only" in sys.argv:
        build_sheet(from_files=True)
        print("SHEET_REBUILT", os.path.join(OUT_DIR, "PBR_TextureSheet.jpg"))
        return
    only = None
    for a in sys.argv[1:]:
        if a.startswith("--only="):
            only = set(a.split("=", 1)[1].split(","))
    sets = []
    jobs = [("ArmorCeramic", tex_armor_ceramic, 2048), ("ArmorTitanium", tex_armor_titanium, 2048),
            ("MetalGunmetal", tex_metal_gunmetal, 2048), ("MetalStructure", tex_metal_structure, 1024),
            ("AccentOrange", tex_accent_orange, 1024), ("RubberTrack", tex_rubber_track, 1024),
            ("PolymerCable", tex_polymer_cable, 1024), ("RadarRadome", tex_radar_radome, 1024)]
    for nm, fn, res in jobs:
        if only is not None and nm not in only:
            continue
        sets.append(fn(res))
    if only is None:
        build_sheet(sets)
        for st in sets:
            b = st["base"].mean(axis=2)
            seam = np.mean(np.abs(b[:, 0] - b[:, -1])) + np.mean(np.abs(b[0, :] - b[-1, :]))
            inner = np.mean(np.abs(b[:, 1] - b[:, 0])) + np.mean(np.abs(b[1, :] - b[0, :]))
            print(f"SEAM {st['name']:14s} seam/inner={seam / (inner + 1e-9):.2f}")
    print("PBR_TEXTURES_DONE sets", len(sets), "dir", OUT_DIR)


if __name__ == "__main__":
    main()