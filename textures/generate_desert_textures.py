# -*- coding: utf-8 -*-
"""ARK-9 沙漠关卡 PBR 贴图生成器（numpy 纯程序化，无外部素材）
运行：
  $env:PYTHONPATH='D:\blender\5.2\python\lib\site-packages'; python textures\generate_desert_textures.py
输出 web/public/levels/desert/tex_{sand,gravel,sandstone,rust}_{basecolor,normal,orm}.png
ORM 通道约定：R=AO, G=Roughness, B=Metalness
"""
import os
import struct
import zlib
import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(BASE, "web", "public", "levels", "desert")
os.makedirs(OUT, exist_ok=True)
N = 1024
SS = 2  # 超采样倍数（仅在生成时降采样，提升细节）

# ---------------------------------------------------------------- PNG 编码
def write_png(path, arr):
    """arr: HxWx3 uint8"""
    h, w, c = arr.shape
    assert c == 3
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def save_map(name, arr):
    arr = np.clip(arr, 0.0, 255.0)
    out = arr.astype(np.uint8)
    write_png(os.path.join(OUT, name), out)


def down2(a):
    """2x2 盒式降采样"""
    return a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2, *a.shape[2:]).mean(axis=(1, 3))


# ---------------------------------------------------------------- 可平铺 FFT 噪声
def fft_noise(n, beta, seed, kmin=0.0, kmax=0.5):
    rng = np.random.default_rng(seed)
    f = np.fft.fftfreq(n)
    fx, fy = np.meshgrid(f, f, indexing="xy")
    k = np.sqrt(fx * fx + fy * fy)
    k[0, 0] = 1.0
    amp = k ** (-beta)
    if kmin > 0 or kmax < 0.5:
        amp *= ((k >= kmin) & (k <= kmax)).astype(np.float32)
    amp[0, 0] = 0.0
    spec = amp * np.exp(1j * rng.uniform(0, 2 * np.pi, (n, n)))
    img = np.fft.ifft2(spec).real.astype(np.float32)
    img -= img.min()
    img /= max(1e-8, img.max())
    return img


def ridged(n, beta, seed, kmin=0.0, kmax=0.5):
    a = fft_noise(n, beta, seed, kmin, kmax)
    return 1.0 - np.abs(a * 2.0 - 1.0)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def mixc(c0, c1, t):
    return c0 * (1 - t[..., None]) + c1 * t[..., None]


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5
    nx = -dx * strength * h.shape[1]
    ny = dy * strength * h.shape[0]
    nz = np.ones_like(h)
    L = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / L, ny / L, nz / L], axis=-1) * 0.5 + 0.5


def randn_field(n, seed, sigma=1.0):
    rng = np.random.default_rng(seed)
    return rng.normal(0.0, sigma, (n, n)).astype(np.float32)


# ================================================================ 1) 细沙（2048²，世界 6 m 平铺 → 2.9 mm/纹素）
def gen_sand():
    """柔顺细沙：主波痕 λ≈0.43 m（域扭曲、不对称缓坡）+ 局部次级波痕 λ≈0.21 m（斑块）+ 极细风纹 λ≈0.10 m（很弱）。
    法线刻意保持柔和（主波痕最大坡 ~17°），颗粒法线极轻微，主打“细腻、绸缎感”，近景靠石英细闪（颜色/粗糙度）
    而非强法线噪点来体现沙粒；粗糙度 ≥ 0.84，避免低粗糙度产生塑料高光斑。"""
    n = 2048
    y, x = np.meshgrid(np.arange(n, dtype=np.float32) / n, np.arange(n, dtype=np.float32) / n, indexing="ij")
    # ---- 一级波痕：λ = 6/14 ≈ 0.43 m，域扭曲 + 不对称缓坡（迎风缓、背风稍陡）
    warp = fft_noise(n, 2.2, 11, 0.0, 0.012) * 0.55 + fft_noise(n, 2.0, 12, 0.0, 0.03) * 0.10
    phase = 2 * np.pi * (14.0 * x + warp)
    ripple = (np.sin(phase) * 0.5 + 0.5) ** 1.22
    # ---- 二级波痕：λ ≈ 0.21 m，仅局部发育（风纹断续斑块）
    warp2 = fft_noise(n, 2.2, 13, 0.0, 0.02) * 0.35
    phase2 = 2 * np.pi * (29.0 * x + warp2)
    ripple2 = (np.sin(phase2 + 0.6) * 0.5 + 0.5) ** 1.5
    patch = smoothstep(0.40, 0.72, fft_noise(n, 2.0, 14, 0.0, 0.02))
    # ---- 三级细风纹：λ ≈ 0.10 m（61 道 / 6 m），很弱，仅在斑块内隐约可见 → 细沙的“细”
    warp3 = fft_noise(n, 2.2, 17, 0.0, 0.03) * 0.45
    phase3 = 2 * np.pi * (61.0 * x + warp3 + 0.32 * y)
    ripple3 = np.sin(phase3) * 0.5 + 0.5
    patch3 = smoothstep(0.38, 0.75, fft_noise(n, 1.9, 18, 0.0, 0.035))
    # ---- 高度场（相对单位：一级波痕峰谷 = 1）
    height = (ripple * 0.72 + ripple2 * 0.16 * patch) * (0.60 + 0.40 * patch)
    height += (ripple3 - 0.5) * 0.075 * patch3
    height += fft_noise(n, 1.9, 15, 0.004, 0.03) * 0.05            # 大尺度沙面缓起伏（几乎不可见，避免噪点）
    # ---- 沙粒：颗粒法线极轻微（细沙靠颜色/粗糙度细闪表现颗粒，而不是法线噪点）
    grain = randn_field(n, 16, 1.0)
    grain_c = down2(randn_field(n, 19, 1.0))
    grain_c = np.repeat(np.repeat(grain_c, 2, axis=0), 2, axis=1)
    height += grain * 0.0016 + grain_c * 0.0012

    # 基础色：暖赭金 + 大尺度色斑 + 细腻颗粒
    c_base = np.array([214, 166, 108], dtype=np.float32)
    c_light = np.array([236, 196, 140], dtype=np.float32)
    c_rust = np.array([190, 130, 84], dtype=np.float32)
    c_dark = np.array([156, 114, 76], dtype=np.float32)
    big = fft_noise(n, 2.0, 21, 0.0, 0.008)
    mid = fft_noise(n, 1.9, 22, 0.002, 0.03)
    col = np.broadcast_to(c_base, (n, n, 3)).copy()
    col = mixc(col, c_light, smoothstep(0.45, 0.85, big) * 0.50)
    col = mixc(col, c_rust, smoothstep(0.50, 0.88, mid) * 0.42)
    col = mixc(col, c_dark, smoothstep(0.72, 0.96, fft_noise(n, 1.7, 23, 0.004, 0.04)) * 0.16)
    # 波痕明暗：脊线微亮（风选细石英砂），谷底微暗；过渡柔和
    shade = (ripple - 0.5) * 0.13 + (ripple2 - 0.5) * 0.035 * patch
    shade += smoothstep(0.78, 1.0, ripple) * 0.045
    col *= (1.0 + shade[..., None])
    # 逐粒色差（柔和：±3 级）
    col += (grain * 3.2 + grain_c * 1.8)[..., None]
    # 石英亮粒（约 0.7% 纹素，细闪）与暗色重矿物颗粒（约 0.6%）
    quartz = randn_field(n, 27, 1.0)
    heavy = randn_field(n, 28, 1.0)
    qm = quartz > 2.46
    hm = heavy > 2.52
    col[qm] += np.array([26.0, 24.0, 20.0], dtype=np.float32)
    col[hm] -= np.array([34.0, 28.0, 22.0], dtype=np.float32)
    # 稀疏粗砂 / 小砾石（2–5 px 柔边暗斑）
    rng = np.random.default_rng(24)
    for _ in range(300):
        px, py = int(rng.integers(0, n)), int(rng.integers(0, n))
        r = int(rng.integers(1, 3))
        ys = np.arange(py - r, py + r + 1) % n
        xs = np.arange(px - r, px + r + 1) % n
        col[np.ix_(ys, xs)] *= 0.90
    save_map("tex_sand_basecolor.png", np.clip(col, 0, 255))

    # 法线（柔和坡度：主波痕最大坡约 17°）
    save_map("tex_sand_normal.png", normal_from_height(height, 0.0088) * 255.0)

    # ORM：AO / 粗糙度 / 金属度（细石英粒略光滑 → 微风下细微闪光；整体粗糙度 ≥ 0.84 保持哑光沙面）
    ao = 0.92 + 0.08 * np.clip(ripple * 0.6 + fft_noise(n, 1.7, 25, 0.004, 0.05) * 0.4, 0, 1)
    rough = 0.935 + 0.045 * fft_noise(n, 1.6, 26, 0.006, 0.06) - 0.045 * ripple - 0.02 * ripple3 * patch3
    rough = rough.copy()
    rough[qm] -= 0.06
    rough = np.clip(rough, 0.84, 1.0)
    metal = np.zeros_like(ao)
    orm = np.stack([np.clip(ao, 0, 1), rough, metal], axis=-1)
    save_map("tex_sand_orm.png", orm * 255.0)
    print("sand done (2048, fine-smooth)")


# ================================================================ 2) 砾石干河谷（U 向横跨宽度，V 向沿河床平铺；含两道车辙）
def gen_gravel():
    n = N * SS
    rng = np.random.default_rng(31)
    uv_y, uv_x = np.meshgrid(np.arange(n, dtype=np.float32) / n, np.arange(n, dtype=np.float32) / n, indexing="ij")
    # 底色：压实的暗褐灰色砂砾
    col = np.zeros((n, n, 3), dtype=np.float32) + np.array([122, 101, 80], dtype=np.float32)
    dust = fft_noise(n, 1.9, 32, 0.0, 0.02)
    col = mixc(col, np.array([158, 132, 99], dtype=np.float32), smoothstep(0.42, 0.8, dust) * 0.55)
    col = mixc(col, np.array([92, 76, 62], dtype=np.float32), smoothstep(0.5, 0.85, fft_noise(n, 1.6, 33, 0.004, 0.04)) * 0.4)
    height = np.zeros((n, n), dtype=np.float32) + dust * 0.06
    ao = np.ones((n, n), dtype=np.float32)
    rough = np.zeros((n, n), dtype=np.float32) + 0.9

    # 车辙：两条沿 V 方向的暗色压痕（位置 u≈0.30 / 0.70，带轻微蜿蜒）
    for center in (0.30, 0.70):
        cx = center + 0.018 * np.sin(2 * np.pi * uv_y * 2.0 + center * 9.0) + 0.006 * np.sin(2 * np.pi * uv_y * 7.0 + center * 3.0)
        d = np.abs(uv_x - cx)
        rut = np.exp(-(d / 0.050) ** 2)
        # 履带齿印：沿 V 的周期性横纹
        teeth = (np.sin(2 * np.pi * uv_y * 26.0 + np.sign(uv_x - cx) * 0.4) * 0.5 + 0.5) ** 1.5
        col *= (1.0 - rut[..., None] * 0.34)
        col = mixc(col, np.array([66, 52, 40], dtype=np.float32), rut * 0.42)
        height -= rut * (0.055 + 0.025 * teeth)
        ao -= rut * 0.22
        rough += rut * 0.04

    # 砾石 / 碎石（绘制在高度与颜色上）
    pebble_tones = [
        (188, 166, 138), (154, 132, 108), (118, 102, 88), (98, 84, 72),
        (206, 190, 166), (146, 112, 82), (86, 74, 64), (170, 140, 104),
    ]
    for _ in range(3400):
        cx = rng.uniform(0, n)
        cy = rng.uniform(0, n)
        # 车辙内砾石更少、更小
        u = cx / n
        in_rut = min(abs(u - 0.30), abs(u - 0.70)) < 0.05
        rr = rng.uniform(2.0, 7.5) * (0.55 if in_rut else 1.0)
        ry = rr * rng.uniform(0.6, 1.2)
        rot = rng.uniform(0, np.pi)
        rad = int(max(rr, ry) + 3)
        ys = np.arange(int(cy) - rad, int(cy) + rad + 1)
        xs = np.arange(int(cx) - rad, int(cx) + rad + 1)
        X, Y = np.meshgrid(xs - cx, ys - cy)
        ca, sa = np.cos(rot), np.sin(rot)
        Xr = X * ca + Y * sa
        Yr = -X * sa + Y * ca
        rr_mask = np.sqrt((Xr / rr) ** 2 + (Yr / ry) ** 2)
        m = rr_mask < 1.0
        if not m.any():
            continue
        dome = np.sqrt(np.clip(1.0 - rr_mask ** 2, 0.0, 1.0))
        ys_m = ys % n
        xs_m = xs % n
        iy, ix = np.meshgrid(ys_m, xs_m, indexing="ij")
        tone = np.array(pebble_tones[int(rng.integers(0, len(pebble_tones)))], dtype=np.float32) * rng.uniform(0.82, 1.08)
        shade = 0.72 + 0.38 * dome[..., None]
        layer = np.broadcast_to(tone, (*m.shape, 3)) * shade
        col[iy[m], ix[m]] = col[iy[m], ix[m]] * 0.18 + layer[m] * 0.82
        height[iy[m], ix[m]] += dome[m] * (rr / n) * 1.6
        rough[iy[m], ix[m]] = 0.78 + 0.2 * (1 - dome[m] * 0.6)
        ao[iy[m], ix[m]] *= 1.0 - 0.18 * (1 - dome[m])

    # 细砂颗粒噪声
    grain = randn_field(n, 34, 1.0)
    col += grain[..., None] * 7.0
    height += grain * 0.006
    rough += fft_noise(n, 1.2, 35, 0.03, 0.3) * 0.08 - 0.04
    save_map("tex_gravel_basecolor.png", down2(np.clip(col, 0, 255)))
    save_map("tex_gravel_normal.png", down2(normal_from_height(height, 0.22)) * 255.0)
    orm = down2(np.stack([np.clip(ao, 0, 1), np.clip(rough, 0, 1), np.zeros_like(ao)], axis=-1))
    save_map("tex_gravel_orm.png", orm * 255.0)
    print("gravel done")


# ================================================================ 3) 砂岩（12 m 平铺，水平层理 + 裂隙）
def gen_sandstone():
    n = N * SS
    uv_y, uv_x = np.meshgrid(np.arange(n, dtype=np.float32) / n, np.arange(n, dtype=np.float32) / n, indexing="ij")
    # 层理扰曲：轻微波状即可，避免"玛瑙纹"，保持沉积岩的平缓层带
    warp = fft_noise(n, 2.5, 41, 0.0, 0.006) * 0.055 + fft_noise(n, 2.0, 42, 0.0, 0.02) * 0.012
    layer_v = uv_y + warp
    strata = np.sin(2 * np.pi * layer_v * 7.0) * 0.5 + 0.5
    strata2 = np.sin(2 * np.pi * layer_v * 15.0 + 1.2) * 0.5 + 0.5
    lamina = np.sin(2 * np.pi * layer_v * 41.0) * 0.5 + 0.5
    bands = fft_noise(n, 2.4, 43, 0.0, 0.006)
    # 颜色分层：同色系暖砂岩，低对比
    c1 = np.array([210, 168, 120], dtype=np.float32)
    c2 = np.array([184, 132, 92], dtype=np.float32)
    c3 = np.array([150, 104, 72], dtype=np.float32)
    c4 = np.array([224, 192, 146], dtype=np.float32)
    t = smoothstep(0.32, 0.72, strata * 0.42 + bands * 0.58)
    col = mixc(np.broadcast_to(c2, (n, n, 3)).copy(), c1, t)
    col = mixc(col, c3, smoothstep(0.58, 0.9, strata2 * 0.35 + bands * 0.65) * 0.34)
    col = mixc(col, c4, smoothstep(0.72, 0.94, fft_noise(n, 1.9, 44, 0.002, 0.03)) * 0.24)
    # 细纹层：轻微色差
    col *= (0.94 + 0.08 * lamina)[..., None]
    # 水平层理细沟（弱）
    ledge = np.abs(np.sin(2 * np.pi * layer_v * 19.0)) ** 0.45
    height = strata * 0.34 + strata2 * 0.1 + ledge * 0.07
    # 垂直风蚀细纹（极弱的短裂隙，色差很小，避免轮廓线感）
    crack_field = ridged(n, 1.65, 45, 0.01, 0.07)
    crack = smoothstep(0.965, 0.998, crack_field) * smoothstep(0.45, 0.75, fft_noise(n, 2.2, 63, 0.0, 0.01))
    col *= (1.0 - crack[..., None] * 0.14)
    height -= crack * 0.07
    # 风蚀竖向色晕（浅色尘积与深色蚀痕）
    erosion = fft_noise(n, 1.9, 64, 0.004, 0.035)
    col = mixc(col, c4, smoothstep(0.55, 0.9, erosion) * 0.22)
    col = mixc(col, c3, smoothstep(0.6, 0.92, 1.0 - erosion) * 0.14)
    # 坑蚀与风蚀砂粒噪声
    pit = fft_noise(n, 1.5, 46, 0.015, 0.12)
    height += pit * 0.10 + randn_field(n, 47, 1.0) * 0.008
    col += randn_field(n, 48, 1.0)[..., None] * 4.5

    save_map("tex_sandstone_basecolor.png", down2(np.clip(col, 0, 255)))
    save_map("tex_sandstone_normal.png", down2(normal_from_height(height, 0.065)) * 255.0)
    ao = np.clip(0.94 + 0.06 * (1 - crack) - 0.06 * (1 - ledge), 0.6, 1.0)
    rough = np.clip(0.93 + fft_noise(n, 1.3, 49, 0.02, 0.2) * 0.06 - 0.03 * strata, 0, 1)
    orm = down2(np.stack([ao, rough, np.zeros_like(ao)], axis=-1))
    save_map("tex_sandstone_orm.png", orm * 255.0)
    print("sandstone done")


# ================================================================ 4) 锈钢 / 脱漆白漆（3 m 平铺）
def gen_rust():
    n = N * SS
    uv_y, uv_x = np.meshgrid(np.arange(n, dtype=np.float32) / n, np.arange(n, dtype=np.float32) / n, indexing="ij")
    # 剥漆区域（多尺度斑块 + 垂直流锈）
    big = fft_noise(n, 2.0, 51, 0.0, 0.014)
    mid = fft_noise(n, 1.65, 52, 0.008, 0.06)
    fine = fft_noise(n, 1.35, 53, 0.02, 0.2)
    streak = fft_noise(n, 1.6, 54, 0.0, 0.12)
    # 将噪声沿 V 拉长做流锈：用多列权重的低频近似
    streak_img = np.zeros((n, n), dtype=np.float32)
    rng = np.random.default_rng(55)
    for _ in range(70):
        x0 = rng.uniform(0, n)
        w = rng.uniform(0.004, 0.022) * n
        y0 = rng.uniform(0, n)
        ln = rng.uniform(0.05, 0.4) * n
        xs = np.arange(n, dtype=np.float32)
        dx = np.minimum(np.abs(xs - x0), n - np.abs(xs - x0))
        colw = np.exp(-(dx / w) ** 2)
        ys = np.arange(n, dtype=np.float32)
        seg = ((ys - y0) % n)
        fade = np.clip(1.0 - seg / ln, 0, 1) * (seg < ln)
        streak_img += np.outer(fade, colw) * rng.uniform(0.2, 0.7)
    streak_img = np.clip(streak_img, 0, 1)

    # 剥漆斑块：以大片完整漆面为主（约 75%），剥落处露出灰蓝裸钢，边缘留一圈底漆与浮锈
    patch = big * 0.58 + mid * 0.42
    bare = smoothstep(0.615, 0.645, patch + (fine - 0.5) * 0.04)
    rim = np.clip(smoothstep(0.575, 0.625, patch) - bare, 0.0, 1.0)
    # 流锈只出现在剥落处下缘与少量竖向痕迹，不在漆面上大面积铺开
    drip = smoothstep(0.30, 0.72, streak_img)
    rust_in = smoothstep(0.36, 0.70, mid * 0.62 + streak_img * 0.42 + (fine - 0.5) * 0.12 + 0.06)
    # 干净漆面：偏暖灰白；锈蚀：橙褐/深棕；裸金属：灰蓝钢
    c_paint = np.array([200, 194, 182], dtype=np.float32)
    c_paint2 = np.array([182, 174, 156], dtype=np.float32)
    c_rust1 = np.array([134, 74, 38], dtype=np.float32)
    c_rust2 = np.array([174, 102, 52], dtype=np.float32)
    c_prim = np.array([118, 70, 44], dtype=np.float32)
    c_steel = np.array([104, 100, 94], dtype=np.float32)
    c_steel2 = np.array([74, 70, 66], dtype=np.float32)
    col = np.broadcast_to(c_paint, (n, n, 3)).copy()
    col = mixc(col, c_paint2, smoothstep(0.30, 0.80, fft_noise(n, 1.7, 56, 0.004, 0.05)) * 0.75)
    # 竖向雨痕污渍（漆面上很淡的水渍条纹）
    wash = smoothstep(0.2, 0.85, fft_noise(n, 1.3, 61, 0.0, 0.09))
    col *= (1.0 - 0.10 * wash)[..., None]
    # 剥落区：底漆边圈 → 裸钢 → 钢锈混合
    col = mixc(col, c_prim, rim * 0.8)
    steel = mixc(np.broadcast_to(c_steel, (n, n, 3)).copy(), c_steel2, smoothstep(0.35, 0.7, fine) * 0.7)
    rust_col = mixc(np.broadcast_to(c_rust1, (n, n, 3)).copy(), c_rust2, smoothstep(0.45, 0.8, fine)) 
    steel = mixc(steel, rust_col, np.clip(rust_in * 0.85 + rim * 0.35, 0, 1) * bare)
    col = mixc(col, steel, bare)
    # 漆面上的少量流锈滴痕
    drip_col = mixc(np.broadcast_to(c_rust1, (n, n, 3)).copy(), c_rust2, smoothstep(0.5, 0.85, fine))
    col = mixc(col, drip_col, drip * 0.38 * (1.0 - bare))
    # 深色污渍
    grime = smoothstep(0.66, 0.94, fft_noise(n, 1.6, 57, 0.01, 0.09)) * 0.28
    col *= (1.0 - grime[..., None])

    # 高度：漆面起皮台阶、锈坑、细微划痕
    peel_edge = np.clip(rim, 0, 1)
    height = (1.0 - bare) * 0.22 + peel_edge * 0.08 + bare * rust_in * 0.08 + (fine - 0.5) * 0.05
    scr = smoothstep(0.93, 0.995, np.sin(2 * np.pi * (uv_y * 1.0 + uv_x * 2.6 + fft_noise(n, 2.0, 59, 0.0, 0.02) * 2.0)) * 0.5 + 0.5)
    scr *= smoothstep(0.55, 0.85, fft_noise(n, 1.8, 62, 0.0, 0.04))  # 划痕稀疏分布
    height -= scr * 0.08

    save_map("tex_rust_basecolor.png", down2(np.clip(col, 0, 255)))
    save_map("tex_rust_normal.png", down2(normal_from_height(height, 0.12)) * 255.0)
    ao = np.clip(0.96 - 0.22 * rim - 0.12 * bare * rust_in - 0.06 * scr, 0.6, 1.0)
    rough = 0.52 + 0.10 * fine + 0.30 * bare * rust_in + 0.14 * bare * (1 - rust_in) + 0.06 * grime - 0.08 * scr + 0.08 * drip * (1 - bare)
    metal = (0.10 + 0.06 * fine) * (1 - bare) + bare * (0.78 - 0.62 * rust_in)
    orm = down2(np.stack([np.clip(ao, 0, 1), np.clip(rough, 0, 1), np.clip(metal, 0, 1)], axis=-1))
    save_map("tex_rust_orm.png", orm * 255.0)
    print("rust done")


if __name__ == "__main__":
    import sys
    gens = {"sand": gen_sand, "gravel": gen_gravel, "sandstone": gen_sandstone, "rust": gen_rust}
    names = sys.argv[1:] or list(gens.keys())
    for nm in names:
        gens[nm]()
    print("DESERT_TEXTURES_DONE")