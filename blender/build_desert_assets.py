# -*- coding: utf-8 -*-
"""ARK-9 沙漠关卡「赤漠棱镜」Blender 素材生成脚本
生成并导出到 web/public/levels/desert/：
  prism_shards.glb  : PrismShard_A / PrismShard_B / PrismShard_C（黑曜晶柱外壳 + 琥珀发光核心）
  cargo_wreck.glb   : CargoWreck_A / CargoWreck_B（锈蚀科幻货运舱残骸）
  desert_rocks.glb  : Rock_A / Rock_B / Rock_C / Mesa_A / Mesa_B / Mesa_C
  desert_bushes.glb : Bush_A / Bush_B / Bush_C（干枯灌木）
  prism_ring.glb    : RiftRing（断裂环轨残骸，半径 150 m 圆弧）
运行：
  & 'D:\blender\blender.exe' -b --factory-startup --python blender\build_desert_assets.py
"""
import bpy
import bmesh
import math
import os
import random
from mathutils import Matrix, Vector, Euler

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(BASE, "web", "public", "levels", "desert")
os.makedirs(OUT, exist_ok=True)


def clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.images):
        for d in list(coll):
            if d.users == 0:
                coll.remove(d)


def mat(name, color, metallic=0.0, rough=0.8, emission=None, emission_strength=0.0):
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes.get("Principled BSDF")
        b.inputs["Base Color"].default_value = (*color, 1.0)
        b.inputs["Metallic"].default_value = metallic
        b.inputs["Roughness"].default_value = rough
        if emission is not None:
            b.inputs["Emission Color"].default_value = (*emission, 1.0)
            b.inputs["Emission Strength"].default_value = emission_strength
    return m


def mats_init():
    return {
        "obsidian": mat("PrismObsidian", (0.012, 0.016, 0.024), metallic=0.55, rough=0.14),
        "ember": mat("PrismEmber", (1.0, 0.42, 0.08), metallic=0.0, rough=0.4, emission=(1.0, 0.36, 0.05), emission_strength=5.5),
        "wreck_paint": mat("WreckPaint", (0.72, 0.70, 0.64), metallic=0.25, rough=0.72),
        "wreck_metal": mat("WreckMetal", (0.24, 0.16, 0.11), metallic=0.65, rough=0.62),
        "wreck_stripe": mat("WreckStripe", (0.85, 0.34, 0.06), metallic=0.1, rough=0.62),
        "wreck_dark": mat("WreckDark", (0.035, 0.032, 0.03), metallic=0.3, rough=0.85),
        "rock": mat("RockSandstone", (0.56, 0.38, 0.24), metallic=0.0, rough=0.92),
        "mesa_light": mat("MesaSandstone_Light", (0.72, 0.52, 0.33), metallic=0.0, rough=0.95),
        "mesa_mid": mat("MesaSandstone_Mid", (0.58, 0.36, 0.21), metallic=0.0, rough=0.95),
        "mesa_rust": mat("MesaSandstone_Rust", (0.42, 0.23, 0.13), metallic=0.0, rough=0.95),
        "bush": mat("DeadBushWood", (0.16, 0.11, 0.075), metallic=0.0, rough=0.95),
        "ring_metal": mat("RiftRingMetal", (0.16, 0.15, 0.15), metallic=0.75, rough=0.55),
        "ring_accent": mat("RiftRingAccent", (0.62, 0.34, 0.16), metallic=0.35, rough=0.7),
        "ring_ember": mat("RiftRingEmber", (1.0, 0.45, 0.1), metallic=0.0, rough=0.4, emission=(1.0, 0.42, 0.08), emission_strength=4.0),
    }


def new_obj(name, bm, materials):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for m in materials:
        me.materials.append(m)
    return ob


def _new_geom(bm, before_faces, mat_idx, smooth=False):
    for f in bm.faces:
        if f not in before_faces:
            f.material_index = mat_idx
            f.smooth = smooth


def add_box(bm, mat_idx, center, size, rot=(0, 0, 0), bevel=0.0, smooth=False):
    """向 bmesh 追加一个可倒角盒体（size = 全尺寸）"""
    before_faces = set(bm.faces)
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    M = Matrix.Translation(Vector(center)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((*size, 1.0))
    bmesh.ops.transform(bm, matrix=M, verts=verts)
    if bevel > 0:
        edges = list({e for v in verts for e in v.link_edges})
        res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
        # 新生成的 verts 也纳入后续分配
    _new_geom(bm, before_faces, mat_idx, smooth)


def add_cyl(bm, mat_idx, p0, p1, r0, r1=None, segments=10, smooth=True, caps=True):
    """在 p0→p1 之间追加一个截锥/圆柱"""
    if r1 is None:
        r1 = r0
    p0 = Vector(p0)
    p1 = Vector(p1)
    d = p1 - p0
    L = d.length
    if L < 1e-5:
        return
    before_faces = set(bm.faces)
    res = bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=segments, radius1=r0, radius2=r1, depth=L)
    verts = res["verts"]
    zaxis = d.normalized()
    quat = Vector((0, 0, 1)).rotation_difference(zaxis)
    M = Matrix.Translation((p0 + p1) * 0.5) @ quat.to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=M, verts=verts)
    _new_geom(bm, before_faces, mat_idx, smooth)


# ---------------------------------------------------------------------------
# 1) 棱镜晶柱（外壳扇形壳片 + 内部发光核心，裂缝透光）
# ---------------------------------------------------------------------------
def build_prism_shard(name, mats, height=16.0, radius=2.2, seed=1, sectors=3, gap_deg=20.0, kink=0.0, tip_missing=0.72, n_rings=7):
    rnd = random.Random(seed)
    bm = bmesh.new()
    M_OBS, M_EMB = 0, 1
    # —— 发光核心：细一些的多面棱柱，顶端为破碎晶尖 ——
    core_r = radius * 0.46
    core_top = height * tip_missing
    sides_core = 5
    ring_pts = []
    for i in range(n_rings + 1):
        t = i / n_rings
        z = core_top * t
        rr = core_r * (1.0 - 0.30 * t) * (1.0 + 0.06 * math.sin(i * 2.3 + seed))
        ox = kink * height * (t ** 2) * math.sin(seed * 1.3)
        oy = kink * height * (t ** 2) * math.cos(seed * 0.7)
        ring_pts.append([Vector((ox + math.cos(2 * math.pi * k / sides_core) * rr, oy + math.sin(2 * math.pi * k / sides_core) * rr, z)) for k in range(sides_core)])
    # 核心尖顶
    tip = Vector((kink * height * math.sin(seed * 1.3), kink * height * math.cos(seed * 0.7), height * min(1.0, tip_missing + 0.16)))
    before = set(bm.faces)
    for i in range(n_rings):
        a, b = ring_pts[i], ring_pts[i + 1]
        for k in range(sides_core):
            k2 = (k + 1) % sides_core
            bm.faces.new((bm.verts.new(a[k]), bm.verts.new(a[k2]), bm.verts.new(b[k2]), bm.verts.new(b[k])))
    last = ring_pts[-1]
    for k in range(sides_core):
        k2 = (k + 1) % sides_core
        f = bm.faces.new((bm.verts.new(last[k]), bm.verts.new(last[k2]), bm.verts.new(tip)))
    _new_geom(bm, before, M_EMB, smooth=False)
    bm.verts.ensure_lookup_table()

    # —— 外壳：3 个带厚度的弧形壳片，不同高度断口，裂缝间露出核心 ——
    sect = 360.0 / sectors
    for s in range(sectors):
        a0 = math.radians(s * sect + gap_deg * 0.5 + rnd.uniform(-2, 2))
        a1 = math.radians((s + 1) * sect - gap_deg * 0.5 + rnd.uniform(-2, 2))
        shell_top = height * (0.80 + rnd.uniform(0.0, 0.22) - (0.12 if s == (seed % sectors) else 0.0))
        if s == (seed % sectors):
            shell_top *= tip_missing
        rings = 6
        # 壳片截面环：外弧 3 点 + 内弧 3 点（4 点厚壳）
        na = 3
        outer_rings, inner_rings = [], []
        for i in range(rings + 1):
            t = i / rings
            z = shell_top * t
            profile = radius * (1.0 - 0.52 * (t ** 1.6))
            ox = kink * height * (t ** 2.3) * math.sin(seed * 1.3) + rnd.uniform(-0.05, 0.05) * (1 if 0 < i < rings else 0)
            oy = kink * height * (t ** 2.3) * math.cos(seed * 0.7) + rnd.uniform(-0.05, 0.05) * (1 if 0 < i < rings else 0)
            ro, ri = [], []
            for k in range(na + 1):
                ang = a0 + (a1 - a0) * (k / na)
                jit = 1.0 + rnd.uniform(-0.06, 0.06)
                ro.append(Vector((ox + math.cos(ang) * profile * jit, oy + math.sin(ang) * profile * jit, z)))
                ri.append(Vector((ox + math.cos(ang) * profile * 0.70 * jit, oy + math.sin(ang) * profile * 0.70 * jit, z)))
            outer_rings.append(ro)
            inner_rings.append(ri)
        before = set(bm.faces)
        # 壳体外表面
        for i in range(rings):
            for k in range(na):
                v = [bm.verts.new(outer_rings[i][k]), bm.verts.new(outer_rings[i][k + 1]), bm.verts.new(outer_rings[i + 1][k + 1]), bm.verts.new(outer_rings[i + 1][k])]
                bm.faces.new(v)
        # 壳体内表面（反向）
        for i in range(rings):
            for k in range(na):
                v = [bm.verts.new(inner_rings[i][k + 1]), bm.verts.new(inner_rings[i][k]), bm.verts.new(inner_rings[i + 1][k]), bm.verts.new(inner_rings[i + 1][k + 1])]
                bm.faces.new(v)
        # 两侧裂缝断面（径向竖面）
        for i in range(rings):
            for side in (0, na):
                ro0, ri0 = outer_rings[i][side], inner_rings[i][side]
                ro1, ri1 = outer_rings[i + 1][side], inner_rings[i + 1][side]
                if side == 0:
                    bm.faces.new((bm.verts.new(ro0), bm.verts.new(ro1), bm.verts.new(ri1), bm.verts.new(ri0)))
                else:
                    bm.faces.new((bm.verts.new(ri0), bm.verts.new(ri1), bm.verts.new(ro1), bm.verts.new(ro0)))
        # 底盖 / 顶断面
        for k in range(na):
            bm.faces.new((bm.verts.new(outer_rings[0][k]), bm.verts.new(inner_rings[0][k]), bm.verts.new(inner_rings[0][k + 1]), bm.verts.new(outer_rings[0][k + 1])))
            bm.faces.new((bm.verts.new(outer_rings[-1][k + 1]), bm.verts.new(inner_rings[-1][k + 1]), bm.verts.new(inner_rings[-1][k]), bm.verts.new(outer_rings[-1][k])))
        _new_geom(bm, before, M_OBS, smooth=False)
        # 破顶碎晶：顶部附近再加一块小的倾斜碎片
        if s == 1 and rnd.random() < 0.9:
            add_box(bm, M_OBS, (math.cos((a0 + a1) * 0.5) * radius * 0.38, math.sin((a0 + a1) * 0.5) * radius * 0.38, shell_top + 0.35),
                    (0.5, 0.35, 1.6), rot=(rnd.uniform(-0.5, 0.5), rnd.uniform(-0.5, 0.5), rnd.uniform(0, 3)), bevel=0.06)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.002)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return new_obj(name, bm, [mats["obsidian"], mats["ember"]])


# ---------------------------------------------------------------------------
# 2) 货运舱残骸
# ---------------------------------------------------------------------------
def build_cargo_wreck(name, mats, length=11.0, width=4.2, height=3.4, seed=3, open_side=1, variant='A'):
    rnd = random.Random(seed)
    bm = bmesh.new()
    P, M, S, D = 0, 1, 2, 3  # 材质槽：漆面 / 锈钢 / 警示橙 / 内部深色
    hx, hy, hz = length * 0.5, width * 0.5, height
    # 8 条主框架梁（锈钢）
    fr = 0.18
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_box(bm, M, (sx * (hx - fr * 0.5), sy * (hy - fr * 0.5), hz * 0.5), (fr, fr, hz), bevel=0.03)
    for sz in (0.10, hz - 0.10):
        for sy in (-1, 1):
            add_box(bm, M, (0, sy * (hy - 0.09), sz), (length, 0.16, 0.18), bevel=0.03)
        for sx in (-1, 1):
            add_box(bm, M, (sx * (hx - 0.09), 0, sz), (0.18, width, 0.18), bevel=0.03)
    # 中部加强环肋
    for x in (-hx * 0.45, 0.0, hx * 0.45):
        add_box(bm, M, (x, 0, hz + 0.02), (0.16, width + 0.12, 0.14), bevel=0.025)
    # 底板 + 滑橇
    add_box(bm, M, (0, 0, 0.16), (length + 0.25, width + 0.2, 0.22), bevel=0.04)
    for sy in (-hy * 0.65, hy * 0.65):
        add_box(bm, D, (0, sy, 0.02), (length * 0.95, 0.26, 0.16), bevel=0.03)
    # 侧壁板（漆面）：分 3 块，按 open_side 撕掉一块并倾斜挂落
    for sy in (-1, 1):
        for i in range(3):
            cx = -hx + (i + 0.5) * (length / 3.0)
            panel = (length / 3.0 - 0.16, 0.10, hz - 0.36)
            torn = (sy == open_side and i == (1 if variant == 'A' else 2))
            if torn:
                # 下方半截保留，上方挂落
                add_box(bm, P, (cx, sy * (hy - 0.06), 0.55), (panel[0], 0.10, 0.85), bevel=0.02)
                add_box(bm, P, (cx - 0.15, sy * (hy + 0.38), hz * 0.62), (panel[0] * 0.96, 0.09, hz * 0.55),
                        rot=(sy * 0.62, 0.08, -0.08), bevel=0.02)
                # 撕裂口裸露肋条
                for k in range(3):
                    add_box(bm, M, (cx - 0.8 + k * 0.8, sy * (hy - 0.1), 1.35 + k * 0.12), (0.07, 0.12, hz * 0.55), rot=(0.1 * (k - 1), 0.12 * (k - 1), 0), bevel=0.015)
            else:
                add_box(bm, P, (cx, sy * (hy - 0.07), hz * 0.5), panel, bevel=0.035)
                # 加强压筋（每块板上 3 条竖筋）
                for k in (-0.30, 0.0, 0.30):
                    add_box(bm, M, (cx + k * (length / 3.2), sy * (hy + 0.012), hz * 0.5), (0.10, 0.06, hz - 0.5), bevel=0.018)
        # 橙色警示条
        add_box(bm, S, (0, sy * (hy + 0.055), hz * 0.20), (length * 0.92, 0.04, 0.26), bevel=0.015)
    # 顶板：A 型在靠前撕开破洞，露出内部
    roof_hole_x = hx * 0.25 if variant == 'A' else -hx * 0.35
    for i, cx in enumerate((-hx * 0.66, 0.0, hx * 0.66)):
        if abs(cx - roof_hole_x) < length * 0.2:
            # 半块屋顶 + 掀起板
            add_box(bm, P, (cx - 0.6, 0, hz - 0.04), (length / 3.0 * 0.45, width - 0.24, 0.12), bevel=0.03)
            add_box(bm, P, (cx + 0.75, 0.25, hz + 0.42), (length / 3.0 * 0.75, width - 0.3, 0.11), rot=(0.25, -0.52, 0.12), bevel=0.03)
        else:
            add_box(bm, P, (cx, 0, hz - 0.04), (length / 3.0 - 0.14, width - 0.2, 0.12), bevel=0.035)
            # 顶部工艺凸台
            add_box(bm, M, (cx, 0, hz + 0.06), (length / 3.0 * 0.35, width * 0.42, 0.14), bevel=0.03)
    # 端门（漆面）与门框
    for sx in (-1, 1):
        add_box(bm, P, (sx * (hx - 0.08), 0, hz * 0.5), (0.13, width - 0.34, hz - 0.3), bevel=0.03)
        add_box(bm, S, (sx * (hx - 0.01), 0, hz * 0.72), (0.04, width - 0.7, 0.22), bevel=0.01)
    # 掀开的侧门
    add_box(bm, P, (hx * 0.62, -hy - 0.75, 0.9), (1.9, 0.10, 2.3), rot=(0.85, 0.0, 0.35), bevel=0.03)
    # 内部货箱 / 机柜剪影（深色）
    for i in range(4):
        cx = -hx * 0.55 + i * (length * 0.3)
        if abs(cx - roof_hole_x) < length * 0.12:
            continue
        add_box(bm, D, (cx, rnd.uniform(-0.7, 0.7), 0.85), (1.35, rnd.uniform(1.2, 1.8), 1.25), rot=(0, 0, rnd.uniform(-0.15, 0.15)), bevel=0.04)
        add_box(bm, M, (cx, 0, 1.5), (1.42, 1.5, 0.1), bevel=0.02)
    # 外挂管线（断口朝外）
    for k in range(3):
        z = 1.25 + k * 0.38
        x0 = -hx + 0.6
        x1 = hx * (0.2 + k * 0.22)
        add_cyl(bm, M, (x0, -hy - 0.22, z), (x1, -hy - 0.22, z), 0.09, 0.09, segments=8)
        if k == 2:
            add_cyl(bm, M, (x1, -hy - 0.22, z), (x1 + 0.7, -hy - 0.65, z + 0.35), 0.09, 0.075, segments=8)
    # 顶部破口伸出的弯曲钢筋 / 线缆
    for k in range(5):
        a = rnd.uniform(-0.8, 0.8)
        add_cyl(bm, M, (roof_hole_x + a, rnd.uniform(-1.1, 1.1), hz - 0.2),
                (roof_hole_x + a + rnd.uniform(-0.5, 0.5), rnd.uniform(-1.5, 1.5), hz + rnd.uniform(0.6, 1.4)), 0.035, 0.022, segments=5)
    # 角落警示灯残留（橙色）
    add_box(bm, S, (hx - 0.3, hy * 0.65, hz + 0.25), (0.22, 0.22, 0.28), bevel=0.04)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return new_obj(name, bm, [mats["wreck_paint"], mats["wreck_metal"], mats["wreck_stripe"], mats["wreck_dark"]])


# ---------------------------------------------------------------------------
# 3) 岩石与平顶台地
# ---------------------------------------------------------------------------
def build_rock(name, mats, seed=1, scale=(1.4, 1.0, 1.0)):
    rnd = random.Random(seed)
    bm = bmesh.new()
    before = set(bm.faces)
    res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    verts = res["verts"]
    for v in verts:
        p = v.co.copy()
        n = 1.0 + 0.28 * math.sin(p.x * 3.1 + seed) * math.cos(p.y * 2.7 + seed * 0.3) + 0.17 * math.sin(p.z * 4.3 + p.x * 2.2)
        v.co.x = p.x * scale[0] * n
        v.co.y = p.y * scale[1] * n
        v.co.z = max(0.0, (p.z + 0.55) * scale[2] * n * 0.85)
    _new_geom(bm, before, 0, smooth=False)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    # 随机削平形成层理切面
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=1, use_grid_fill=False)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return new_obj(name, bm, [mats["rock"]])


def build_mesa(name, mats, radius=110.0, height=65.0, seed=1, sides=15, tiers=9, overhang=0.10):
    rnd = random.Random(seed)
    bm = bmesh.new()
    # 轮廓半径曲线：底部裙积 -> 陡壁 -> 顶部平顶
    prof = []
    for i in range(tiers + 1):
        t = i / tiers
        if t < 0.22:
            rr = 1.55 - 0.75 * (t / 0.22)
        elif t < 0.82:
            rr = 0.80 + overhang * math.sin((t - 0.22) * 5.0 + seed) - 0.12 * (t - 0.22)
        elif t < 0.94:
            rr = 0.68 - 0.10 * ((t - 0.82) / 0.12)
        else:
            rr = 0.58
        prof.append(max(0.35, rr))
    zs = [height * (t ** 1.08) for t in [i / tiers for i in range(tiers + 1)]]
    ang_jit = [rnd.uniform(0.78, 1.16) for _ in range(sides)]
    rings = []
    for i in range(tiers + 1):
        t = i / tiers
        ring = []
        for k in range(sides):
            ang = 2 * math.pi * k / sides + (0.10 * math.sin(i * 1.3 + k)) * (0.4 + t)
            rr = radius * prof[i] * ang_jit[k] * (1.0 + 0.06 * math.sin(k * 2.1 + i * 1.7 + seed))
            ring.append(Vector((math.cos(ang) * rr, math.sin(ang) * rr, zs[i])))
        rings.append(ring)
    # 材质分层：底裙锈红 / 中段浅色 / 顶部中色
    def tier_mat(i):
        if i <= 1:
            return 2
        if i >= tiers - 1:
            return 1
        return 1 if (i + seed) % 3 != 0 else 0
    for i in range(tiers):
        mi = tier_mat(i)
        for k in range(sides):
            k2 = (k + 1) % sides
            a0, a1, b0, b1 = rings[i][k], rings[i][k2], rings[i + 1][k], rings[i + 1][k2]
            before = set(bm.faces)
            bm.faces.new((bm.verts.new(a0), bm.verts.new(a1), bm.verts.new(b1), bm.verts.new(b0)))
            _new_geom(bm, before, mi, smooth=False)
    # 顶面
    before = set(bm.faces)
    top_center = bm.verts.new((0, 0, zs[-1] + height * 0.02))
    top_ring = rings[-1]
    for k in range(sides):
        k2 = (k + 1) % sides
        bm.faces.new((bm.verts.new(top_ring[k]), bm.verts.new(top_ring[k2]), top_center))
    _new_geom(bm, before, 1)
    # 底部封口
    before = set(bm.faces)
    bot_ring = rings[0]
    for k in range(sides):
        k2 = (k + 1) % sides
        bm.faces.new((bm.verts.new(bot_ring[k2]), bm.verts.new(bot_ring[k]), bm.verts.new((0, 0, -2.0))))
    _new_geom(bm, before, 2)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.01)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return new_obj(name, bm, [mats["mesa_mid"], mats["mesa_light"], mats["mesa_rust"]])


# ---------------------------------------------------------------------------
# 4) 枯灌木
# ---------------------------------------------------------------------------
def build_bush(name, mats, seed=1, height=1.15):
    rnd = random.Random(seed)
    bm = bmesh.new()

    def branch(p0, direction, length, r0, depth):
        p1 = p0 + direction.normalized() * length
        add_cyl(bm, 0, p0, p1, r0, r0 * 0.62, segments=5, caps=True)
        if depth <= 0:
            return
        n = 2 + (1 if rnd.random() < 0.45 else 0)
        for _ in range(n):
            az = rnd.uniform(-1.2, 1.2)
            el = rnd.uniform(0.25, 0.85)
            dir2 = Vector((direction.x + math.sin(az) * 0.85, direction.y + math.cos(az) * 0.85, direction.z * 0.55 + el)).normalized()
            branch(p1, dir2, length * rnd.uniform(0.55, 0.78), r0 * 0.58, depth - 1)

    stems = 5
    for i in range(stems):
        ang = 2 * math.pi * i / stems + rnd.uniform(-0.3, 0.3)
        tilt = rnd.uniform(0.25, 0.75)
        d = Vector((math.cos(ang) * tilt, math.sin(ang) * tilt, 1.0)).normalized()
        branch(Vector((rnd.uniform(-0.06, 0.06), rnd.uniform(-0.06, 0.06), 0.0)), d, height * rnd.uniform(0.42, 0.62), 0.032, 3)
    return new_obj(name, bm, [mats["bush"]])


# ---------------------------------------------------------------------------
# 5) 断裂环轨（大圆弧）
# ---------------------------------------------------------------------------
def build_ring(name, mats, R=150.0, tube=6.5, arc_deg=118.0, segments=26, seed=9):
    rnd = random.Random(seed)
    bm = bmesh.new()
    sides = 10
    a0 = math.radians(78.0)   # 弧段从地平线附近向上
    a1 = a0 + math.radians(arc_deg)
    # 主弧：在 XZ 平面，绕 Y 轴展开（竖直巨环）
    def ring_pts(rad_scale, tube_scale, jag=0.0):
        rings = []
        for i in range(segments + 1):
            t = i / segments
            ang = a0 + (a1 - a0) * t
            cx = math.cos(ang) * R * rad_scale
            cz = math.sin(ang) * R
            # 径向方向（环中心向外）
            rad_dir = Vector((math.cos(ang), 0, math.sin(ang)))
            y_dir = Vector((0, 1, 0))
            tr = tube * tube_scale * (1.0 + rnd.uniform(-0.10, 0.10))
            ring = []
            for k in range(sides):
                phi = 2 * math.pi * k / sides
                # 截面：径向 × 管径，Y 向管径
                p = Vector((cx, 0, cz)) + rad_dir * math.cos(phi) * tr + y_dir * math.sin(phi) * tr * 1.35
                if i == 0 or i == segments:
                    p += rad_dir * rnd.uniform(-2.0, 2.0) * jag + Vector((rnd.uniform(-1, 1) * 2.2 * jag, 0, rnd.uniform(-1, 1) * 2.2 * jag))
                ring.append(p)
            rings.append(ring)
        return rings

    rings = ring_pts(1.0, 1.0, jag=1.0)
    for i in range(segments):
        for k in range(sides):
            k2 = (k + 1) % sides
            before = set(bm.faces)
            bm.faces.new((bm.verts.new(rings[i][k]), bm.verts.new(rings[i][k2]), bm.verts.new(rings[i + 1][k2]), bm.verts.new(rings[i + 1][k])))
            _new_geom(bm, before, 0, smooth=False)
    # 两端封口
    for idx in (0, segments):
        before = set(bm.faces)
        c = bm.verts.new(sum(rings[idx], Vector()) / sides)
        for k in range(sides):
            k2 = (k + 1) % sides
            bm.faces.new((bm.verts.new(rings[idx][k]), bm.verts.new(rings[idx][k2]), c))
        _new_geom(bm, before, 0)
    # 环上的分段桁架肋（深色金属 + 橙漆条 + 自发光灯点）
    for i in range(0, segments + 1, 3):
        ang = a0 + (a1 - a0) * (i / segments)
        rad_dir = Vector((math.cos(ang), 0, math.sin(ang)))
        pos = rad_dir * R
        # 径向肋箱
        M = Matrix.Translation(pos) @ Matrix.Rotation(-ang, 4, 'Y')
        before = set(bm.faces)
        res = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.transform(bm, matrix=M @ Matrix.Diagonal((tube * 2.6, tube * 3.2, tube * 0.55, 1.0)), verts=res["verts"])
        _new_geom(bm, before, 0)
        # 橙漆条
        before = set(bm.faces)
        res = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.transform(bm, matrix=M @ Matrix.Translation((0, tube * 1.62, 0)) @ Matrix.Diagonal((tube * 2.2, 0.4, tube * 0.4, 1.0)), verts=res["verts"])
        _new_geom(bm, before, 1)
        # 灯点
        if i % 6 == 0:
            before = set(bm.faces)
            res = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=tube * 0.24)
            bmesh.ops.transform(bm, matrix=Matrix.Translation(pos + Vector((0, -tube * 1.7, 0))), verts=res["verts"])
            _new_geom(bm, before, 2, smooth=True)
    # 内侧悬臂桁架（断裂残余）
    for i in range(4, segments - 2, 6):
        ang = a0 + (a1 - a0) * (i / segments)
        rad_dir = Vector((math.cos(ang), 0, math.sin(ang)))
        p0 = rad_dir * (R - tube * 0.8)
        p1 = rad_dir * (R - tube * 5.5) + Vector((0, 0, -tube * 2.2))
        add_cyl(bm, 0, p0, p1, tube * 0.22, tube * 0.12, segments=6)
    # 第二段小断裂弧（悬在高处的碎段）
    a2 = math.radians(-12.0)
    a3 = a2 + math.radians(34.0)
    seg2 = 8
    rings2 = []
    for i in range(seg2 + 1):
        t = i / seg2
        ang = a2 + (a3 - a2) * t
        cx, cz = math.cos(ang) * (R * 0.86), math.sin(ang) * (R * 0.86) + 28.0
        rad_dir = Vector((math.cos(ang), 0, math.sin(ang)))
        ring = []
        for k in range(sides):
            phi = 2 * math.pi * k / sides
            p = Vector((cx, 0, cz)) + rad_dir * math.cos(phi) * tube * 0.8 + Vector((0, math.sin(phi) * tube, 0))
            if i in (0, seg2):
                p += Vector((rnd.uniform(-1.5, 1.5), rnd.uniform(-1.5, 1.5), rnd.uniform(-1.5, 1.5)))
            ring.append(p)
        rings2.append(ring)
    for i in range(seg2):
        for k in range(sides):
            k2 = (k + 1) % sides
            before = set(bm.faces)
            bm.faces.new((bm.verts.new(rings2[i][k]), bm.verts.new(rings2[i][k2]), bm.verts.new(rings2[i + 1][k2]), bm.verts.new(rings2[i + 1][k])))
            _new_geom(bm, before, 0, smooth=False)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.01)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return new_obj(name, bm, [mats["ring_metal"], mats["ring_accent"], mats["ring_ember"]])


def uv_unwrap(ob, scale=1.0):
    """智能 UV 展开并缩放重复次数（为 Three 侧 PBR 贴图提供 UV）"""
    for o in bpy.data.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.02, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    uvl = ob.data.uv_layers.active
    if uvl is not None:
        for l in uvl.data:
            l.uv.x *= scale
            l.uv.y *= scale


def export_glb(objs, filename):
    bpy.context.view_layer.update()
    for o in bpy.data.objects:
        if o is not None:
            o.select_set(False)
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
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
    tris = 0
    for o in objs:
        tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
    print(f"GLB_WRITTEN {filename} objects={len(objs)} tris={tris} bytes={os.path.getsize(path)}")


def main():
    clear_scene()
    mats = mats_init()

    # 1) 棱镜晶柱组
    clear_scene(); mats = mats_init()
    shards = [
        build_prism_shard("PrismShard_A", mats, height=18.0, radius=2.35, seed=2, sectors=3, gap_deg=13.0, kink=0.030, tip_missing=0.80, n_rings=8),
        build_prism_shard("PrismShard_B", mats, height=11.5, radius=2.9, seed=5, sectors=3, gap_deg=16.0, kink=0.045, tip_missing=0.68, n_rings=7),
        build_prism_shard("PrismShard_C", mats, height=6.2, radius=1.7, seed=8, sectors=3, gap_deg=14.0, kink=0.055, tip_missing=0.62, n_rings=6),
    ]
    export_glb(shards, "prism_shards.glb")

    # 2) 货运残骸组
    clear_scene(); mats = mats_init()
    wrecks = [
        build_cargo_wreck("CargoWreck_A", mats, length=11.5, width=4.2, height=3.4, seed=3, open_side=-1, variant='A'),
        build_cargo_wreck("CargoWreck_B", mats, length=7.6, width=3.5, height=2.9, seed=7, open_side=1, variant='B'),
    ]
    for o in wrecks:
        uv_unwrap(o, 1.35)
    export_glb(wrecks, "cargo_wreck.glb")

    # 3) 岩石 + 台地
    clear_scene(); mats = mats_init()
    rocks = [
        build_rock("Rock_A", mats, seed=1, scale=(1.55, 1.0, 1.0)),
        build_rock("Rock_B", mats, seed=4, scale=(1.0, 1.35, 0.8)),
        build_rock("Rock_C", mats, seed=9, scale=(2.2, 1.6, 1.5)),
        build_mesa("Mesa_A", mats, radius=120.0, height=66.0, seed=3, sides=15, tiers=9),
        build_mesa("Mesa_B", mats, radius=88.0, height=44.0, seed=7, sides=14, tiers=8, overhang=0.06),
        build_mesa("Mesa_C", mats, radius=58.0, height=88.0, seed=11, sides=13, tiers=9, overhang=0.14),
    ]
    for o in rocks[:3]:
        uv_unwrap(o, 1.5)
    for o in rocks[3:]:
        uv_unwrap(o, 1.15)
    export_glb(rocks, "desert_rocks.glb")

    # 4) 枯灌木
    clear_scene(); mats = mats_init()
    bushes = [
        build_bush("Bush_A", mats, seed=2, height=1.15),
        build_bush("Bush_B", mats, seed=6, height=0.95),
        build_bush("Bush_C", mats, seed=12, height=1.45),
    ]
    export_glb(bushes, "desert_bushes.glb")

    # 5) 断裂环轨
    clear_scene(); mats = mats_init()
    ring = build_ring("RiftRing", mats, R=150.0, tube=6.5, arc_deg=118.0, segments=26)
    export_glb([ring], "prism_ring.glb")
    print("ALL_DONE")


if __name__ == "__main__":
    main()