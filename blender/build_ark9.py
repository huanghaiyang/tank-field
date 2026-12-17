# -*- coding: utf-8 -*-
"""
ARK-9「棱镜」多域主战坦克 — Blender 5.2 程序化建模与可动绑定脚本
运行： & 'D:\blender\blender.exe' -b --factory-startup --python build_ark9.py
坐标系：Metric, 1 BU = 1 m; -Y 向前, +X 车体右侧, +Z 向上.
"""
import bpy, bmesh, math, os, sys, random
from mathutils import Vector, Matrix, Euler

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(BASE_DIR)
BLEND_PATH = os.path.join(BASE_DIR, "ARK9_MASTER.blend")
PREVIEW_DIR = os.path.join(BASE_DIR, "_preview")
TEX_DIR = os.path.join(PROJECT_DIR, "textures")   # PBR 贴图目录（2 m × 2 m 无缝平铺）
UV_TILE_M = 2.0                                   # 每 2 m 重复一次贴图（1 UV unit = 2 m）
os.makedirs(PREVIEW_DIR, exist_ok=True)

# ----------------------------------------------------------------------------
# 基础工具
# ----------------------------------------------------------------------------
def srgb_to_linear(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def hex_rgb(h):
    h = h.lstrip('#')
    return tuple(srgb_to_linear(int(h[i:i + 2], 16)) for i in (0, 2, 4))

def smooth_mesh(mesh, angle=35.0):
    for p in mesh.polygons:
        p.use_smooth = True
    if hasattr(mesh, 'set_sharp_from_angle'):
        mesh.set_sharp_from_angle(angle=math.radians(angle))

def link_obj(obj, coll):
    coll.objects.link(obj)
    return obj

def make_material(name, hexcol, metallic=0.0, roughness=0.5, emission=None,
                  emission_strength=0.0, bump_scale=22.0, bump_strength=0.10,
                  rough_var=0.06, coat=0.0, noise_detail=4.0, specular=0.5):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes, links = nt.nodes, nt.links
    bsdf = nodes.get("Principled BSDF")
    col = hex_rgb(hexcol)
    bsdf.inputs["Base Color"].default_value = (*col, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if emission is not None:
        ec = hex_rgb(emission)
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*ec, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    # 程序化粗糙度变化 + 微凹凸（不依赖外部贴图）
    if bump_strength > 0 or rough_var > 0:
        tex = nodes.new("ShaderNodeTexNoise")
        tex.inputs["Scale"].default_value = bump_scale
        tex.inputs["Detail"].default_value = noise_detail
        tex.inputs["Roughness"].default_value = 0.62
        if bump_strength > 0:
            bump = nodes.new("ShaderNodeBump")
            bump.inputs["Strength"].default_value = bump_strength
            bump.inputs["Distance"].default_value = 0.025
            links.new(tex.outputs["Fac"], bump.inputs["Height"])
            links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
        if rough_var > 0:
            ramp = nodes.new("ShaderNodeValToRGB")
            ramp.color_ramp.elements[0].position = 0.32
            ramp.color_ramp.elements[1].position = 0.72
            r0 = max(0.02, roughness - rough_var)
            r1 = min(1.0, roughness + rough_var)
            ramp.color_ramp.elements[0].color = (r0, r0, r0, 1)
            ramp.color_ramp.elements[1].color = (r1, r1, r1, 1)
            links.new(tex.outputs["Fac"], ramp.inputs["Fac"])
            links.new(ramp.outputs["Color"], bsdf.inputs["Roughness"])
    mat.diffuse_color = (*col, 1.0)
    return mat

# ----------------------------------------------------------------------------
# PBR 贴图材质（BaseColor / Normal / Roughness / Metallic / AO，经 UV 采样）
# ----------------------------------------------------------------------------
_PBR_IMG_CACHE = {}

def _pbr_image(set_name, suffix, colorspace):
    fname = f"T_{set_name}_{suffix}.png"
    path = os.path.join(TEX_DIR, fname)
    if not os.path.exists(path):
        raise FileNotFoundError("PBR texture missing: " + path)
    key = (set_name, suffix)
    if key in _PBR_IMG_CACHE:
        return _PBR_IMG_CACHE[key]
    img = bpy.data.images.load(path, check_existing=True)
    img.name = f"T_ARK9_{set_name}_{suffix}"
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    img.pack()   # 打包进 .blend，脱离 textures/ 目录也可直接打开渲染
    _PBR_IMG_CACHE[key] = img
    return img

def make_pbr_material(name, set_name, viewport_hex, metallic=0.0, roughness=0.5,
                      coat=0.0, normal_strength=1.0, ao_strength=0.30,
                      specular=0.5, normal_uv="UVMap"):
    """PBR 图像贴图材质：8 个通道贴图经 UVMap 采样；BaseColor×AO → Principled BSDF。"""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat["pbr_set"] = set_name
    mat["pbr_tile_m"] = UV_TILE_M
    nt = mat.node_tree
    nodes, links = nt.nodes, nt.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.location = (80, 80)
    out = nodes.get("Material Output")
    if out is not None:
        out.location = (460, 80)

    texcoord = nodes.new("ShaderNodeTexCoord")
    texcoord.location = (-1220, -180)
    texcoord.label = "UV (1 unit = 2 m)"

    def add_img(suffix, colorspace, loc, label):
        n = nodes.new("ShaderNodeTexImage")
        n.image = _pbr_image(set_name, suffix, colorspace)
        n.interpolation = 'Linear'
        n.extension = 'REPEAT'
        n.location = loc
        n.label = label
        links.new(texcoord.outputs["UV"], n.inputs["Vector"])
        return n

    n_base = add_img("BaseColor", 'sRGB', (-900, 420), "Base Color (sRGB)")
    n_ao = add_img("AO", 'Non-Color', (-900, 140), "AO (micro cavity)")
    n_rough = add_img("Roughness", 'Non-Color', (-900, -160), "Roughness")
    n_metal = add_img("Metallic", 'Non-Color', (-900, -440), "Metallic")
    n_nrm = add_img("Normal", 'Non-Color', (-900, -760), "Normal (OpenGL +Y)")

    # BaseColor × AO（Factor = ao_strength），轻微加深微腔体
    if ao_strength > 0.0:
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.location = (-520, 300)
        mix.label = "BaseColor × AO"
        mix.inputs[0].default_value = ao_strength
        links.new(n_base.outputs["Color"], mix.inputs[6])   # A (RGBA)
        links.new(n_ao.outputs["Color"], mix.inputs[7])     # B (RGBA)
        links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    else:
        links.new(n_base.outputs["Color"], bsdf.inputs["Base Color"])

    links.new(n_rough.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(n_metal.outputs["Color"], bsdf.inputs["Metallic"])

    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.space = 'TANGENT'
    nmap.uv_map = normal_uv
    nmap.inputs["Strength"].default_value = normal_strength
    nmap.location = (-520, -700)
    nmap.label = "Tangent Normal Map"
    links.new(n_nrm.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    col = hex_rgb(viewport_hex)
    mat.diffuse_color = (*col, 1.0)
    mat.metallic = metallic
    mat.roughness = roughness
    return mat

# ----------------------------------------------------------------------------
# 几何构建工具
# ----------------------------------------------------------------------------
def _finish_bm(bm, name, mat, coll, loc=(0, 0, 0), rot=(0, 0, 0), smooth_angle=35.0):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    smooth_mesh(mesh, smooth_angle)
    if mat is not None:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    link_obj(obj, coll)
    return obj

def add_box(name, size, loc, mat, coll, rot=(0, 0, 0), bevel=0.012, seg=2, smooth_angle=32.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts[:])
    if bevel and bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, min(size) * 0.42),
                        offset_type='OFFSET', segments=seg, profile=0.5,
                        affect='EDGES', clamp_overlap=True)
    return _finish_bm(bm, name, mat, coll, loc=loc, rot=rot, smooth_angle=smooth_angle)

def add_cyl(name, radius, depth, loc, mat, coll, axis='Z', verts=32, bevel=0.0,
            radius2=None, rot=(0, 0, 0), smooth_angle=40.0, seg=2):
    bm = bmesh.new()
    r1 = radius
    r2 = radius if radius2 is None else radius2
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=verts,
                          radius1=r1, radius2=r2, depth=depth)
    if bevel and bevel > 0:
        zmax = depth / 2.0
        edges = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-5
                 and abs(abs(e.verts[0].co.z) - zmax) < 1e-4]
        if edges:
            bmesh.ops.bevel(bm, geom=edges, offset=bevel, offset_type='OFFSET',
                            segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    if axis == 'X':
        bmesh.ops.rotate(bm, matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=bm.verts[:])
    elif axis == 'Y':
        bmesh.ops.rotate(bm, matrix=Matrix.Rotation(math.radians(-90), 3, 'X'), verts=bm.verts[:])
    return _finish_bm(bm, name, mat, coll, loc=loc, rot=rot, smooth_angle=smooth_angle)

def add_loft(name, loops, mat, coll, bevel=0.0, seg=2, loc=(0, 0, 0), rot=(0, 0, 0),
             smooth_angle=35.0):
    """loops: list of vertex loops [(x,y,z), ...] along an axis."""
    bm = bmesh.new()
    n = len(loops[0])
    grid = []
    for loop in loops:
        grid.append([bm.verts.new(p) for p in loop])
    bm.verts.ensure_lookup_table()
    for i in range(len(loops) - 1):
        for j in range(n):
            v0, v1 = grid[i][j], grid[i][(j + 1) % n]
            v2, v3 = grid[i + 1][(j + 1) % n], grid[i + 1][j]
            bm.faces.new((v0, v1, v2, v3))
    bm.faces.new(tuple(reversed(grid[0])))
    bm.faces.new(tuple(grid[-1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if bevel and bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, offset_type='OFFSET',
                        segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    return _finish_bm(bm, name, mat, coll, loc=loc, rot=rot, smooth_angle=smooth_angle)

def _basis_euler(u, v, n):
    """u/v/n 为右手正交基，返回对应欧拉角（本地 X→u, Y→v, Z→n）。"""
    return Matrix((u, v, n)).transposed().to_euler()

def add_polygon_plate(name, pts, thickness, origin, u, v, mat, coll, bevel=0.02, seg=2,
                      smooth_angle=32.0):
    """按 2D 多边形（u,v 平面坐标）挤出厚板；用于斜切甲片、异形护板、V 形首下等。"""
    u = Vector(u).normalized()
    v = Vector(v)
    v = (v - u * v.dot(u)).normalized()
    n = u.cross(v).normalized()
    o = Vector(origin)
    bm = bmesh.new()
    top = [bm.verts.new(o + u * a + v * b + n * (thickness * 0.5)) for (a, b) in pts]
    bot = [bm.verts.new(o + u * a + v * b - n * (thickness * 0.5)) for (a, b) in pts]
    m = len(pts)
    bm.faces.new(top)
    bm.faces.new(tuple(reversed(bot)))
    for i in range(m):
        bm.faces.new((bot[i], bot[(i + 1) % m], top[(i + 1) % m], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if bevel and bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, offset_type='OFFSET',
                        segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    return _finish_bm(bm, name, mat, coll, smooth_angle=smooth_angle)

def quad_basis(q0, q1, q2, q3, outward_hint):
    """q0,q1 为下边两点，q3,q2 为上边两点；返回 (center, u, v, n, len_u, len_v)，n 朝 outward_hint。"""
    P = [Vector(q) for q in (q0, q1, q2, q3)]
    c = (P[0] + P[1] + P[2] + P[3]) * 0.25
    u = ((P[1] - P[0]) + (P[2] - P[3])) * 0.5
    lu = u.length
    u.normalize()
    v = ((P[3] - P[0]) + (P[2] - P[1])) * 0.5
    lv = v.length
    v = (v - u * v.dot(u)).normalized()
    n = u.cross(v).normalized()
    if n.dot(Vector(outward_hint)) < 0:
        u = -u
        n = -n
    return c, u, v, n, lu, lv

def add_quad_tile(name, q0, q1, q2, q3, outward_hint, thickness, mat, coll,
                  inset=0.92, v_inset=None, offset=0.0, bevel=0.024, seg=2):
    """在四个空间点确定的斜面上贴一块有厚度的甲片（内表面距斜面 offset）。"""
    c, u, v, n, lu, lv = quad_basis(q0, q1, q2, q3, outward_hint)
    vi = inset if v_inset is None else v_inset
    return add_box(name, (lu * inset, lv * vi, thickness), c + n * (offset + thickness * 0.5),
                   mat, coll, rot=_basis_euler(u, v, n), bevel=bevel, seg=seg)

def loft_y_section(name, profile_xz, sgn, y0, y1, xc, zc, mat, coll,
                   front_scale=0.86, rear_scale=0.86, chamfer=0.09, bevel=0.022, seg=2,
                   smooth_angle=32.0):
    """把 XZ 截面（右侧坐标，绕 (xc,zc) 缩放）沿 Y 放样，前后端带斜切削角。"""
    y0, y1 = float(y0), float(y1)
    ys = [y0, y0 + chamfer, y1 - chamfer, y1]
    scs = [front_scale, 1.0, 1.0, rear_scale]
    loops = []
    for y, sc in zip(ys, scs):
        loop = [(sgn * (xc + (px - xc) * sc), y, zc + (pz - zc) * sc) for (px, pz) in profile_xz]
        if sgn < 0:
            loop = loop[::-1]
        loops.append(loop)
    return add_loft(name, loops, mat, coll, bevel=bevel, seg=seg, smooth_angle=smooth_angle)

def loft_x_section(name, profile_yz, x0, x1, yc, zc, mat, coll,
                   end_scale=0.88, chamfer=0.08, bevel=0.022, seg=2, smooth_angle=32.0):
    """把 YZ 截面（绕 (yc,zc) 缩放）沿 X 放样，两端带斜切削角。"""
    xs = [x0, x0 + chamfer, x1 - chamfer, x1] if x1 > x0 else [x0, x0 - chamfer, x1 + chamfer, x1]
    scs = [end_scale, 1.0, 1.0, end_scale]
    loops = []
    for x, sc in zip(xs, scs):
        loops.append([(x, yc + (py - yc) * sc, zc + (pz - zc) * sc) for (py, pz) in profile_yz])
    return add_loft(name, loops, mat, coll, bevel=bevel, seg=seg, smooth_angle=smooth_angle)

def add_ring_tube(name, r_outer, r_inner, depth, loc, mat, coll, axis='Z', verts=40):
    """Annular pipe/ring (真实通孔)."""
    bm = bmesh.new()
    h = depth / 2.0
    rings = []
    for z, r in ((-h, r_outer), (h, r_outer), (h, r_inner), (-h, r_inner)):
        rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / verts),
                                    r * math.sin(2 * math.pi * i / verts), z)) for i in range(verts)])
    for k in range(4):
        a, b = rings[k], rings[(k + 1) % 4]
        for i in range(verts):
            bm.faces.new((a[i], a[(i + 1) % verts], b[(i + 1) % verts], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if axis == 'X':
        bmesh.ops.rotate(bm, matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=bm.verts[:])
    elif axis == 'Y':
        bmesh.ops.rotate(bm, matrix=Matrix.Rotation(math.radians(-90), 3, 'X'), verts=bm.verts[:])
    return _finish_bm(bm, name, mat, coll, loc=loc, smooth_angle=38.0)

def add_hollow_pipe_y(name, y_front, y_rear, r_out_front, r_out_rear, r_in_front, r_in_rear,
                      xc, zc, mat, coll, verts=48, smooth_angle=40.0):
    """沿 Y 轴的真实中空管（外壁可锥度/内壁独立半径，两端开口），用于炮管、抽烟装置与炮口制退器。"""
    bm = bmesh.new()
    specs = [(y_front, r_out_front), (y_rear, r_out_rear), (y_rear, r_in_rear), (y_front, r_in_front)]
    rings = []
    for yy, rr in specs:
        rings.append([bm.verts.new((xc + rr * math.cos(2 * math.pi * i / verts), yy,
                                    zc + rr * math.sin(2 * math.pi * i / verts))) for i in range(verts)])
    for k in range(4):
        a, b = rings[k], rings[(k + 1) % 4]
        for i in range(verts):
            bm.faces.new((a[i], a[(i + 1) % verts], b[(i + 1) % verts], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return _finish_bm(bm, name, mat, coll, smooth_angle=smooth_angle)

def add_crypt_liner_y(name, y_front, y_rear, r_outer, r_inner, xc, zc, mat, coll, verts=48):
    """炮膛内衬深色管（内径略小于炮管通孔，形成真实深色膛壁与膛线槽）。"""
    return add_hollow_pipe_y(name, y_front, y_rear, r_outer, r_outer, r_inner, r_inner,
                             xc, zc, mat, coll, verts=verts, smooth_angle=38.0)

def cut_bore_hole_y(obj, xc, zc, radius, y0, y1, coll, verts=40):
    """用布尔差集沿 Y 轴在实心装甲件（炮盾/炮塔前壳）上切出真实炮膛通孔。"""
    cutter = add_cyl("__bore_cutter", radius, abs(y1 - y0), (xc, 0.5 * (y0 + y1), zc), None, coll,
                     axis='Y', verts=verts)
    mod = obj.modifiers.new("BoreHole", 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = cutter
    bpy.context.view_layer.objects.active = obj
    for o in list(bpy.context.selected_objects):
        o.select_set(False)
    obj.select_set(True)
    ok = False
    try:
        bpy.ops.object.modifier_apply(modifier=mod.name)
        ok = True
    except Exception as ex:
        print("BORE_BOOL_FAIL", obj.name, ex)
        try:
            obj.modifiers.remove(mod)
        except Exception:
            pass
    bpy.data.objects.remove(cutter, do_unlink=True)
    print(f"BORE_HOLE {obj.name} ok={ok} r={radius} y=[{y0},{y1}]")
    return ok

def add_curve_pipe(name, points, radius, mat, coll, cyclic=False, resolution=3):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = resolution
    cu.resolution_u = 2
    sp = cu.splines.new('POLY')
    sp.points.add(len(points) - 1)
    for i, p in enumerate(points):
        sp.points[i].co = (*p, 1.0)
    sp.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, cu)
    obj.data.materials.append(mat)
    link_obj(obj, coll)
    return obj

def join_objects(objs, name=None, coll=None):
    """把一批对象合并到第一个对象，保留材质槽。"""
    objs = [o for o in objs if o is not None]
    if len(objs) == 1:
        if name:
            objs[0].name = name
        return objs[0]
    active = objs[0]
    with bpy.context.temp_override(active_object=active, selected_editable_objects=objs,
                                   selected_objects=objs, object=active):
        bpy.ops.object.join()
    if name:
        active.name = name
    if coll is not None:
        for c in list(active.users_collection):
            c.objects.unlink(active)
        coll.objects.link(active)
    return active

def empty(name, loc, coll, parent=None, size=0.25, kind='PLAIN_AXES'):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = kind
    e.empty_display_size = size
    e.location = loc
    link_obj(e, coll)
    if parent is not None:
        set_parent(e, parent)
    return e

def set_parent(obj, parent):
    bpy.context.view_layer.update()
    mw = parent.matrix_world.copy()
    obj.parent = parent
    obj.matrix_parent_inverse = mw.inverted()

def rotate_object_about(obj, pivot, axis, angle):
    """把对象整体绕世界空间 pivot/axis 旋转（用于把侧挂设备贴合炮塔/尾舱斜面）。"""
    p = Vector(pivot)
    M = Matrix.Translation(p) @ Matrix.Rotation(angle, 4, axis) @ Matrix.Translation(-p)
    bpy.context.view_layer.update()
    obj.matrix_world = M @ obj.matrix_world
    bpy.context.view_layer.update()

def move_to_coll(obj, coll):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    coll.objects.link(obj)

# ----------------------------------------------------------------------------
# PBR 配套：曲线转网格 + 米制盒式投影 UV（每 2 m 平铺一次）
# ----------------------------------------------------------------------------
def convert_model_curves_to_mesh():
    """把天线、栏杆、线缆等 CURVE 对象转为 MESH，使其拥有可分材质的 UV 层。"""
    curve_objs = [o for o in bpy.data.objects if o.type == 'CURVE' and not o.name.startswith('ENV_')]
    converted = []
    for o in curve_objs:
        mats_before = [s.material for s in o.material_slots]
        try:
            with bpy.context.temp_override(active_object=o, object=o,
                                           selected_objects=[o], selected_editable_objects=[o]):
                bpy.ops.object.convert(target='MESH')
        except Exception as e:
            print("CURVE_CONVERT_WARN", o.name, e)
        if o.type == 'MESH':
            if len(o.data.materials) == 0 and mats_before:
                for m in mats_before:
                    if m is not None:
                        o.data.materials.append(m)
            converted.append(o.name)
    print("CURVE_TO_MESH", len(converted), converted)
    return converted

def add_metric_box_uvs(tile_m=UV_TILE_M):
    """为所有模型网格生成米制盒式投影 UV（UVMap）：1 UV unit = tile_m 米。
    每个面按局部法线主轴选择投影平面，按真实尺寸平铺，使全部子总成共享同一贴图密度。"""
    import zlib
    done = set()
    mesh_count = 0
    loop_count = 0
    empty_uv = []
    for o in bpy.data.objects:
        if o.type != 'MESH' or o.name.startswith('ENV_'):
            continue
        me = o.data
        if me.name in done:
            continue
        done.add(me.name)
        if len(me.polygons) == 0:
            continue
        uv_layer = me.uv_layers.get("UVMap")
        if uv_layer is None:
            uv_layer = me.uv_layers.new(name="UVMap")
        try:
            me.uv_layers.active = uv_layer
            uv_layer.active_render = True
        except Exception:
            pass
        crc = zlib.crc32(me.name.encode("utf-8")) & 0xFFFFFFFF
        ou = (crc % 997) / 997.0
        ov = ((crc // 997) % 991) / 991.0
        inv = 1.0 / tile_m
        verts = me.vertices
        loops = me.loops
        uvd = uv_layer.data
        for poly in me.polygons:
            n = poly.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            if ax >= ay and ax >= az:      # ±X 面：投影到 (Y,Z)
                ia, ib = 1, 2
            elif ay >= az:                 # ±Y 面：投影到 (X,Z)
                ia, ib = 0, 2
            else:                          # ±Z 面：投影到 (X,Y)
                ia, ib = 0, 1
            for li in poly.loop_indices:
                co = verts[loops[li].vertex_index].co
                uvd[li].uv = (co[ia] * inv + ou, co[ib] * inv + ov)
        mesh_count += 1
        loop_count += len(me.loops)
    # 自检：所有模型网格都有 UVMap 且无 NaN
    import math as _m
    for o in bpy.data.objects:
        if o.type != 'MESH' or o.name.startswith('ENV_'):
            continue
        me = o.data
        if "UVMap" not in me.uv_layers:
            empty_uv.append(o.name)
    print("UV_DONE meshes", mesh_count, "loops", loop_count, "missing", len(empty_uv))
    return mesh_count, loop_count

# ----------------------------------------------------------------------------
# 全局场景、集合、材质
# ----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = "ARK9_MASTER"
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0
scene.unit_settings.length_unit = 'METERS'
scene.render.engine = 'CYCLES'
scene.cycles.device = 'GPU'
scene.cycles.samples = 64
scene.cycles.use_denoising = True
try:
    # 本机实测 CUDA 稳定；OptiX 在部分会话/驱动状态下会报 OPTIX_ERROR_LIBRARY_NOT_FOUND
    _cprefs = bpy.context.preferences.addons['cycles'].preferences
    _cprefs.compute_device_type = 'CUDA'
    _cprefs.refresh_devices()
    _gpu_ok = False
    for _d in _cprefs.devices:
        _d.use = (_d.type == 'CUDA')
        if _d.use:
            _gpu_ok = True
    if not _gpu_ok:
        scene.cycles.device = 'CPU'
        print("GPU setup: no CUDA device, fallback CPU")
except Exception as _e:
    scene.cycles.device = 'CPU'
    print("GPU setup warn:", _e)
scene.render.resolution_percentage = 100
scene.render.resolution_x = 3840
scene.render.resolution_y = 2160
scene.cycles.samples = 128
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.film_transparent = False
scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception:
    pass
scene.frame_start = 1
scene.frame_end = 120
scene.render.fps = 24

master_coll = bpy.data.collections.new("ARK9_MASTER")
scene.collection.children.link(master_coll)

def subcoll(name):
    c = bpy.data.collections.new(name)
    master_coll.children.link(c)
    return c

C_CTRL = subcoll("00_CTRL")
C_HULL = subcoll("10_Hull")
C_RG_L = subcoll("20_RunningGear_L")
C_RG_R = subcoll("21_RunningGear_R")
C_TUR = subcoll("30_Turret")
C_GUN = subcoll("31_MainGun")
C_RCWS = subcoll("32_RCWS")
C_MAST = subcoll("33_SensorMast")
C_APS = subcoll("34_APS_Smoke")
C_DRONE = subcoll("35_DroneBay")
C_INT = subcoll("40_Interior")
C_DRONE_ACT = subcoll("50_Drones_Action")
C_REF = subcoll("80_Reference")
C_CAM = subcoll("90_Cameras_Lights")
C_STAGE = subcoll("95_Stage")
C_EXPORT = subcoll("99_Export_Temp")

MAT = {}
# 8 个主材质改用 PBR 贴图（BaseColor / Normal / Roughness / Metallic / AO，经 UV 平铺）
MAT['ceramic'] = make_pbr_material("M_ARK9_Armor_CeramicWhite", "ArmorCeramic", "#C9C6B9", metallic=0.0, roughness=0.50, coat=0.06, normal_strength=1.45, ao_strength=0.55)
MAT['titan'] = make_pbr_material("M_ARK9_Armor_TitaniumGrey", "ArmorTitanium", "#5E6770", metallic=0.78, roughness=0.40, normal_strength=1.40, ao_strength=0.55)
MAT['gunmetal'] = make_pbr_material("M_ARK9_Metal_Gunmetal", "MetalGunmetal", "#2B3037", metallic=0.92, roughness=0.34, normal_strength=1.35, ao_strength=0.55)
MAT['structure'] = make_pbr_material("M_ARK9_Metal_Structure", "MetalStructure", "#1E2329", metallic=0.68, roughness=0.58, normal_strength=1.45, ao_strength=0.60)
MAT['orange'] = make_pbr_material("M_ARK9_Accent_Orange", "AccentOrange", "#D65A1E", metallic=0.05, roughness=0.44, coat=0.18, normal_strength=1.25, ao_strength=0.45)
MAT['rubber'] = make_pbr_material("M_ARK9_Rubber_Track", "RubberTrack", "#15181C", metallic=0.0, roughness=0.86, normal_strength=1.55, ao_strength=0.55)
MAT['polymer'] = make_pbr_material("M_ARK9_Polymer_Cable", "PolymerCable", "#0F1216", metallic=0.0, roughness=0.64, normal_strength=1.15, ao_strength=0.45)
MAT['radome'] = make_pbr_material("M_ARK9_Radar_Radome", "RadarRadome", "#3A444D", metallic=0.0, roughness=0.64, normal_strength=1.15, ao_strength=0.40)
# 光学玻璃与发光件保持程序化着色（不使用 PBR 贴图）
MAT['glass'] = make_material("M_ARK9_Glass_Optics", "#06141C", 0.35, 0.06, bump_scale=10, bump_strength=0.0, rough_var=0.0, coat=1.0)
MAT['cyan'] = make_material("M_ARK9_Emission_Cyan", "#58E7FF", 0.0, 0.25, emission="#58E7FF", emission_strength=9.0, bump_strength=0.0, rough_var=0.0)
MAT['white'] = make_material("M_ARK9_Markings_White", "#E6E2D7", 0.0, 0.55, bump_strength=0.02, rough_var=0.03)
MAT['cutaway'] = make_material("M_ARK9_Cutaway_Orange", "#F07A2A", 0.0, 0.45, emission="#F07A2A", emission_strength=2.0, bump_strength=0.0, rough_var=0.0)
MAT['orange_emit'] = make_material("M_ARK9_Emission_Orange", "#FF6A1A", 0.0, 0.3, emission="#FF6A1A", emission_strength=7.0, bump_strength=0.0, rough_var=0.0)

# 控制器根
ARK9_ROOT = empty("ARK9_ROOT", (0, 0, 0), C_CTRL, size=0.6, kind='ARROWS')
ARK9_ROOT["ark_version"] = "ARK-9 REV 1.0 Blender Build"
ARK9_ROOT["units"] = "1 BU = 1 m; -Y forward, +X right, +Z up"

# ----------------------------------------------------------------------------
# 车体 10_Hull
# ----------------------------------------------------------------------------
def build_hull():
    # 中央下车体（八边形截面沿 Y 放样）
    def loop(y, bw, sw, zb, zt, tw):
        return [(-bw, y, zb), (bw, y, zb), (sw, y, zb + 0.15), (sw, y, zt - 0.12),
                (tw, y, zt), (-tw, y, zt), (-sw, y, zt - 0.12), (-sw, y, zb + 0.15)]
    hull_loops = [
        loop(-3.45, 0.42, 0.60, 0.72, 1.04, 0.50),
        loop(-3.05, 0.60, 0.80, 0.48, 1.30, 0.70),
        loop(-2.40, 0.64, 0.83, 0.45, 1.44, 0.78),
        loop(2.60, 0.64, 0.83, 0.45, 1.44, 0.78),
        loop(3.28, 0.60, 0.80, 0.50, 1.34, 0.70),
        loop(3.50, 0.48, 0.62, 0.62, 1.16, 0.52),
    ]
    tub = add_loft("ARK9_HULL_Tub", hull_loops, MAT['titan'], C_HULL, bevel=0.025, seg=2)
    set_parent(tub, ARK9_ROOT)

    # 左右翼子板/侧车体（挤出 YZ 侧面轮廓）
    fender_profile = [(-3.36, 1.055), (-3.06, 1.22), (-2.68, 1.455), (2.95, 1.455),
                      (3.38, 1.325), (3.38, 1.085), (2.95, 1.045), (-2.95, 1.045)]
    for side, x0, x1 in (("L", -1.30, -0.72), ("R", 0.72, 1.30)):
        loops = [[(x0, y, z) for (y, z) in fender_profile],
                 [(x1, y, z) for (y, z) in fender_profile]]
        f = add_loft(f"ARK9_HULL_Fender_{side}", loops, MAT['titan'], C_HULL, bevel=0.022, seg=2)
        set_parent(f, ARK9_ROOT)
        # 翼子板外侧斜肩眉板（打破垂直侧壁，形成贯通车长的折面棱线）
        brow_prof = [(1.262, 1.170), (1.330, 1.232), (1.368, 1.335), (1.306, 1.452), (1.256, 1.452)]
        br = loft_y_section(f"ARK9_HULL_FenderBrow_{side}", brow_prof, -1.0 if side == 'L' else 1.0,
                            -3.16, 3.20, 1.315, 1.31, MAT['titan'], C_HULL,
                            front_scale=0.82, rear_scale=0.86, chamfer=0.14, bevel=0.022, seg=2)
        set_parent(br, ARK9_ROOT)
        # 斜肩眉板上的楔形陶瓷护片（前、后各两段）
        sg = -1.0 if side == 'L' else 1.0
        for (ya, yb) in ((-2.98, -2.08), (-1.86, -0.96), (0.98, 1.88), (2.06, 2.94)):
            qb0 = Vector((sg * 1.352, ya, 1.300)); qb1 = Vector((sg * 1.352, yb, 1.300))
            qt1 = Vector((sg * 1.303, yb, 1.448)); qt0 = Vector((sg * 1.303, ya, 1.448))
            out = Vector((sg * 0.75, 0.0, 0.66))
            brp = add_quad_tile("brow_frame", qb0, qb1, qt1, qt0, out, 0.026, MAT['gunmetal'], C_HULL,
                                inset=0.97, v_inset=0.95, offset=0.002, bevel=0.015)
            set_parent(brp, ARK9_ROOT)
            brt = add_quad_tile("brow_tile", qb0, qb1, qt1, qt0, out, 0.030, MAT['ceramic'], C_HULL,
                                inset=0.86, v_inset=0.76, offset=0.028, bevel=0.018)
            set_parent(brt, ARK9_ROOT)

    # 前上装甲（大倾角基板 + 六边形/斜切多边形陶瓷附加甲 + 中央脊板）
    slope = math.atan2(0.44, 1.12)
    n = Vector((0, -math.sin(slope), math.cos(slope)))
    u_g = Vector((1, 0, 0))
    v_g = Vector((0, math.cos(slope), math.sin(slope)))
    base_c = Vector((0, -2.94, 1.255))
    parts = []
    parts.append(add_box("glacis_base", (2.56, 1.23, 0.11), base_c, MAT['titan'], C_HULL, rot=(slope, 0, 0), bevel=0.028))
    face0 = base_c + n * 0.055
    # 三块异形陶瓷面板：中央为前尖六边形，左右为斜切五边形，彼此留出 V 形暗缝
    center_pts = [(0.0, -0.585), (0.30, -0.36), (0.35, 0.10), (0.27, 0.55), (-0.27, 0.55), (-0.35, 0.10), (-0.30, -0.36)]
    right_pts = [(0.44, -0.34), (0.86, -0.56), (1.17, -0.33), (1.18, 0.49), (0.58, 0.55), (0.45, 0.26)]
    for nm, pts, sx in (("glacis_tile_c", center_pts, 1.0), ("glacis_tile_rt", right_pts, 1.0),
                        ("glacis_tile_lt", [(-a, b) for (a, b) in right_pts][::-1], 1.0)):
        parts.append(add_polygon_plate(nm, pts, 0.085, face0 + n * 0.048, u_g, v_g,
                                       MAT['ceramic'], C_HULL, bevel=0.032, seg=2))
    # 中央脊板（叠层箭头形）+ 两侧 V 形暗槽条
    spine_pts = [(0.0, -0.50), (0.17, -0.30), (0.19, 0.42), (0.0, 0.50), (-0.19, 0.42), (-0.17, -0.30)]
    parts.append(add_polygon_plate("glacis_spine", spine_pts, 0.030, face0 + n * 0.104, u_g, v_g,
                                   MAT['titan'], C_HULL, bevel=0.014, seg=2))
    for sx, pts in ((1.0, right_pts), (-1.0, [(-a, b) for (a, b) in right_pts][::-1])):
        # 侧甲内侧斜向暗槽（与外缘平行）
        parts.append(add_box("glacis_groove", (0.035, 0.62, 0.016), face0 + n * 0.098 + Vector((sx * 0.72, 0.0, 0.0)) - v_g * 0.01,
                             MAT['structure'], C_HULL, rot=(slope, 0, sx * math.radians(-36)), bevel=0.005))
        # 前部橙色识别短条
        parts.append(add_box("glacis_orange", (0.20, 0.045, 0.020), face0 + n * 0.100 + Vector((sx * 0.66, 0.0, 0.0)) - v_g * 0.43,
                             MAT['orange'], C_HULL, rot=(slope, 0, sx * math.radians(-24)), bevel=0.006))
        # 甲片螺栓
        for (bx, by) in ((0.64, -0.30), (1.08, -0.22), (1.08, 0.40), (0.68, 0.44)):
            parts.append(add_cyl("glacis_bolt", 0.024, 0.026, face0 + n * 0.098 + u_g * (sx * bx) + v_g * by,
                                 MAT['gunmetal'], C_HULL, axis='Z', rot=(slope, 0, 0), verts=10, bevel=0.005))
    glacis = join_objects(parts, "ARK9_HULL_Glacis", C_HULL)
    set_parent(glacis, ARK9_ROOT)

    # 首下 V 形楔形防雷/破障首：窄尖→宽尾的多截面折面首下（取代平板推土模块）
    def nose_loop(y, wb, w_big, w_mid, wt, zb, zt):
        zl = zb + 0.10
        ztp = zt - 0.20
        return [(-wb, y, zb), (wb, y, zb), (w_big, y, zl), (w_mid, y, ztp),
                (wt, y, zt), (-wt, y, zt), (-w_mid, y, ztp), (-w_big, y, zl)]
    nose_st = [
        (-3.710, 0.100, 0.190, 0.155, 0.095, 0.690, 0.960),
        (-3.580, 0.250, 0.420, 0.345, 0.215, 0.590, 1.020),
        (-3.400, 0.500, 0.720, 0.625, 0.430, 0.520, 1.055),
        (-3.140, 0.600, 0.800, 0.700, 0.540, 0.500, 1.060),
    ]
    nose = add_loft("ARK9_HULL_NoseWedge", [nose_loop(*st) for st in nose_st], MAT['titan'], C_HULL, bevel=0.028, seg=2)
    set_parent(nose, ARK9_ROOT)

    def nose_station(y):
        for a, b in zip(nose_st[:-1], nose_st[1:]):
            if a[0] <= y <= b[0]:
                t = (y - a[0]) / (b[0] - a[0])
                return [a[k] + (b[k] - a[k]) * t for k in range(1, 7)]
        return list(nose_st[-1][1:])

    plow_parts = []
    # 左右 V 形前肩折面上的斜切陶瓷护板（深色底框 + 白甲 + 橙色短条 + 螺栓）
    for sx in (-1.0, 1.0):
        ya, yb = -3.640, -3.190
        sa, sb = nose_station(ya), nose_station(yb)
        wb_a, wbig_a, wmid_a, wt_a, zb_a, zt_a = sa
        wb_b, wbig_b, wmid_b, wt_b, zb_b, zt_b = sb
        q0 = Vector((sx * wmid_a, ya, zt_a - 0.20))
        q1 = Vector((sx * wmid_b, yb, zt_b - 0.20))
        q2 = Vector((sx * wt_b, yb, zt_b))
        q3 = Vector((sx * wt_a, ya, zt_a))
        out = Vector((sx * 0.45, -0.25, 0.86))
        plow_parts.append(add_quad_tile("prow_frame", q0, q1, q2, q3, out, 0.036, MAT['gunmetal'], C_HULL,
                                        inset=0.97, v_inset=1.00, offset=0.004, bevel=0.020))
        plow_parts.append(add_quad_tile("prow_tile", q0, q1, q2, q3, out, 0.038, MAT['ceramic'], C_HULL,
                                        inset=0.89, v_inset=0.80, offset=0.036, bevel=0.022))
        c, u, v, n, lu, lv = quad_basis(q0, q1, q2, q3, out)
        rot = _basis_euler(u, v, n)
        face = c + n * 0.074
        hu, hv = lu * 0.89 * 0.5, lv * 0.80 * 0.5
        plow_parts.append(add_box("prow_orange", (hu * 0.46, 0.036, 0.014), face + n * 0.001 - v * (hv * 0.52) + u * (hu * 0.30),
                                  MAT['orange'], C_HULL, rot=rot, bevel=0.005))
        for ba in (-1, 1):
            p = face + u * (ba * hu * 0.60) + v * (hv * 0.22) - n * 0.002
            plow_parts.append(add_cyl("prow_bolt", 0.022, 0.020, p, MAT['gunmetal'], C_HULL, axis='Z', rot=rot, verts=10, bevel=0.004))
    # 前尖中脊橙块 + 两侧斜置牵引钩
    plow_parts.append(add_box("prow_orange_tip", (0.10, 0.030, 0.17), (0.0, -3.722, 0.845), MAT['orange'], C_HULL,
                              rot=(math.radians(-12), 0, 0), bevel=0.014))
    for sx in (-0.72, 0.72):
        plow_parts.append(add_box("tow_lug", (0.12, 0.17, 0.15), (sx, -3.40, 0.64), MAT['structure'], C_HULL,
                                  rot=(0, 0, sx * math.radians(-10)), bevel=0.020))
        plow_parts.append(add_ring_tube("tow_ring", 0.082, 0.046, 0.058, (sx * 0.80, -3.48, 0.62), MAT['gunmetal'], C_HULL, axis='X', verts=24))
    plow = join_objects(plow_parts, "ARK9_HULL_FrontPlow", C_HULL)
    set_parent(plow, ARK9_ROOT)

    # 首上/翼子板陶瓷顶板：斜切六边形甲片（深色底框 + 白色斜切面甲）
    top_parts = []
    for side, sx in (("L", -1.0), ("R", 1.0)):
        for i, (yc, ly) in enumerate(((-2.25, 0.75), (-1.42, 0.78), (-0.55, 0.82), (0.34, 0.82), (1.23, 0.82), (2.10, 0.78))):
            hw = 0.245
            hl = ly * 0.5
            cx, cf = min(0.085, hl * 0.28), min(0.070, hw * 0.55)
            pts = [(-hw, -hl + cx), (-hw + cf, -hl), (hw - cf, -hl), (hw, -hl + cx),
                   (hw, hl - cx), (hw - cf, hl), (-hw + cf, hl), (-hw, hl - cx)]
            # 深色底框（略大）
            frame_pts = [(a * 1.075, b * 1.035) for (a, b) in pts]
            top_parts.append(add_polygon_plate(f"fender_frame_{side}_{i}", frame_pts, 0.026,
                                               (sx, yc, 1.455), (1, 0, 0), (0, 1, 0),
                                               MAT['gunmetal'], C_HULL, bevel=0.014, seg=2))
            top_parts.append(add_polygon_plate(f"fender_tile_{side}_{i}", pts, 0.036,
                                               (sx, yc, 1.478), (1, 0, 0), (0, 1, 0),
                                               MAT['ceramic'], C_HULL, bevel=0.024, seg=2))
            # 甲片上的细暗缝 / 小橙标（前两块）
            if i in (0, 1):
                top_parts.append(add_box("fender_mark", (0.11, 0.035, 0.010), (sx + 0.10, yc - hl * 0.45, 1.500),
                                         MAT['orange'], C_HULL, bevel=0.003))
            else:
                top_parts.append(add_box("fender_slot", (0.18, 0.030, 0.009), (sx - 0.05, yc + hl * 0.52, 1.499),
                                         MAT['structure'], C_HULL, bevel=0.003))
    top_tiles = join_objects(top_parts, "ARK9_HULL_FenderTiles", C_HULL)
    set_parent(top_tiles, ARK9_ROOT)

    # 前部大灯 / 识别灯
    light_parts = []
    for sx in (-0.93, 0.93):
        light_parts.append(add_box("hl_housing", (0.34, 0.24, 0.13), (sx, -3.03, 1.30), MAT['structure'], C_HULL, rot=(math.radians(14), 0, 0), bevel=0.025))
        light_parts.append(add_box("hl_lens", (0.25, 0.03, 0.065), (sx, -3.145, 1.325), MAT['cyan'], C_HULL, rot=(math.radians(14), 0, 0), bevel=0.012))
        light_parts.append(add_box("hl_brow", (0.32, 0.10, 0.035), (sx, -3.07, 1.375), MAT['gunmetal'], C_HULL, rot=(math.radians(14), 0, 0), bevel=0.01))
    # 首上两条水平灯带（左右）
    for sx in (-0.74, 0.74):
        light_parts.append(add_box("slit_housing", (0.62, 0.10, 0.055), (sx, -3.16, 1.17), MAT['structure'], C_HULL, rot=(slope, 0, 0), bevel=0.015))
        light_parts.append(add_box("slit_lens", (0.55, 0.035, 0.028), (sx, -3.19, 1.185), MAT['cyan'], C_HULL, rot=(slope, 0, 0), bevel=0.008))
    lights = join_objects(light_parts, "ARK9_HULL_Lights", C_HULL)
    set_parent(lights, ARK9_ROOT)

    # 车体顶部甲板铺板与防滑条（前部 + 侧边）
    deck_parts = []
    for i, (yc, ly) in enumerate(((-2.02, 0.66), (-1.30, 0.66))):
        deck_parts.append(add_box(f"deck_plate_{i}", (0.56, ly, 0.04), (0.0, yc, 1.46), MAT['ceramic'], C_HULL, bevel=0.02))
    # 炮塔两侧露出的甲板条
    for sx in (-0.94, 0.94):
        for yc, ly in ((0.0, 1.25), (1.30, 0.92)):
            deck_parts.append(add_box("deck_side", (0.16, ly, 0.032), (sx, yc, 1.468), MAT['titan'], C_HULL, bevel=0.012))
    # 防滑条 / 检修口
    for sx in (-0.90, 0.90):
        for k in range(5):
            deck_parts.append(add_box("grip", (0.14, 0.04, 0.012), (sx, 1.55 + k * 0.09, 1.49), MAT['structure'], C_HULL, bevel=0.004))
    deck = join_objects(deck_parts, "ARK9_HULL_DeckDetails", C_HULL)
    set_parent(deck, ARK9_ROOT)

    # 发动机甲板：边框、百叶格栅、侧排气格栅、尾部箱子与尾灯
    eng_parts = []
    eng_parts.append(add_box("eng_frame", (1.66, 1.16, 0.055), (0, 2.72, 1.475), MAT['titan'], C_HULL, bevel=0.03))
    eng_parts.append(add_box("eng_recess", (1.44, 0.94, 0.03), (0, 2.72, 1.505), MAT['structure'], C_HULL, bevel=0.015))
    for k in range(9):
        yy = 2.30 + k * 0.105
        eng_parts.append(add_box(f"louver_{k}", (1.38, 0.06, 0.06), (0, yy, 1.535), MAT['gunmetal'], C_HULL, rot=(math.radians(32), 0, 0), bevel=0.012))
    eng_parts.append(add_box("louver_spine", (0.045, 0.94, 0.075), (0, 2.72, 1.55), MAT['titan'], C_HULL, bevel=0.012))
    # 侧排气格栅（左右后侧，后倾楔形罩）
    for sx in (-1.16, 1.16):
        sgx = -1.0 if sx < 0 else 1.0
        eng_parts.append(add_box("exh_box", (0.13, 0.42, 0.44), (sx, 3.08, 1.235), MAT['structure'], C_HULL,
                                 rot=(math.radians(-9), 0, 0), bevel=0.026))
        eng_parts.append(add_box("exh_lip", (0.145, 0.10, 0.055), (sx, 3.245, 1.425), MAT['titan'], C_HULL,
                                 rot=(math.radians(-24), 0, 0), bevel=0.016))
        for k in range(5):
            eng_parts.append(add_box("exh_slat", (0.036, 0.33, 0.032), (sx + (0.062 if sx > 0 else -0.062), 3.065 - k * 0.014, 1.07 + k * 0.075),
                                     MAT['titan'], C_HULL, rot=(math.radians(-9), 0, 0), bevel=0.008))
    # 尾部装甲板（后倾 10°）+ 尾灯 + 拖钩
    eng_parts.append(add_box("rear_plate", (2.42, 0.13, 0.46), (0, 3.375, 1.02), MAT['titan'], C_HULL,
                             rot=(math.radians(-10), 0, 0), bevel=0.03))
    eng_parts.append(add_box("rear_plate_brow", (2.30, 0.16, 0.075), (0, 3.305, 1.255), MAT['gunmetal'], C_HULL,
                             rot=(math.radians(-24), 0, 0), bevel=0.02))
    for sx in (-1.02, 1.02):
        eng_parts.append(add_box("tail_light_h", (0.26, 0.06, 0.09), (sx, 3.415, 1.14), MAT['structure'], C_HULL,
                                 rot=(math.radians(-10), 0, 0), bevel=0.015))
        eng_parts.append(add_box("tail_light", (0.22, 0.022, 0.045), (sx, 3.452, 1.14), MAT['orange_emit'], C_HULL,
                                 rot=(math.radians(-10), 0, 0), bevel=0.008))
        eng_parts.append(add_ring_tube("rear_tow", 0.072, 0.042, 0.06, (sx * 0.80, 3.405, 0.78), MAT['gunmetal'], C_HULL, axis='X', verts=24))
    # 尾部楔形储物箱（斜切顶盖 + 橙色带；最外缘收在 Y=3.500 包络内）
    for sx in (-0.98, 0.98):
        prof_r = [(3.225, 1.145), (3.465, 1.145), (3.478, 1.275), (3.425, 1.430), (3.225, 1.430)]
        bxr = loft_x_section("rear_box", prof_r, sx - 0.21, sx + 0.21, 3.36, 1.30, MAT['titan'], C_HULL,
                             end_scale=0.88, chamfer=0.055, bevel=0.022, seg=2)
        eng_parts.append(bxr)
        eng_parts.append(add_box("rear_box_band", (0.432, 0.034, 0.048), (sx, 3.472, 1.318), MAT['orange'], C_HULL,
                                 rot=(math.radians(-22), 0, 0), bevel=0.012))
    # 后部电缆
    eng_parts.append(add_curve_pipe("rear_cable", [(-0.60, 3.44, 1.26), (-0.20, 3.475, 1.22), (0.20, 3.475, 1.22), (0.60, 3.44, 1.26)], 0.018, MAT['polymer'], C_HULL))
    eng = join_objects(eng_parts, "ARK9_HULL_EngineDeck", C_HULL)
    set_parent(eng, ARK9_ROOT)

    # 翼子板储物箱（斜切楔形低矮储物舱）、把手、管线、侧裙铰链轴
    acc = []
    for side, sx in (("L", -1.0), ("R", 1.0)):
        sg = 1.0 if sx > 0 else -1.0
        pf = [(0.78, 1.496), (1.225, 1.496), (1.225, 1.548), (1.065, 1.612), (0.80, 1.612)]
        acc.append(loft_y_section("fender_box_f", pf, sg, -2.46, -1.84, 1.0, 1.555, MAT['titan'], C_HULL,
                                  front_scale=0.84, rear_scale=0.84, chamfer=0.10, bevel=0.022))
        acc.append(add_box("fender_box_f_band", (0.22, 0.050, 0.030), (sx - 0.03, -2.15, 1.625), MAT['orange'], C_HULL, bevel=0.008))
        pr = [(0.79, 1.496), (1.215, 1.496), (1.215, 1.565), (1.095, 1.650), (0.82, 1.642), (0.79, 1.560)]
        acc.append(loft_y_section("fender_box_r", pr, sg, 1.98, 2.74, 1.0, 1.575, MAT['titan'], C_HULL,
                                  front_scale=0.82, rear_scale=0.88, chamfer=0.11, bevel=0.022))
        acc.append(add_box("fender_box_r_band", (0.22, 0.050, 0.028), (sx - 0.02, 2.31, 1.662), MAT['orange'], C_HULL, bevel=0.008))
        # 侧裙铰链轴
        acc.append(add_cyl("skirt_hinge_rod", 0.027, 6.55, (sx * 1.30, -0.05, 1.152), MAT['gunmetal'], C_HULL, axis='Y', verts=14))
        for k in range(8):
            acc.append(add_box("hinge_bracket", (0.075, 0.09, 0.09), (sx * 1.30, -2.75 + k * 0.82, 1.155), MAT['structure'], C_HULL, bevel=0.014))
    # 车侧扶手 / 线缆
    for sx in (-1.0, 1.0):
        pts = [(sx * 1.315, 1.98, 1.30), (sx * 1.375, 1.98, 1.30), (sx * 1.375, 2.38, 1.30), (sx * 1.315, 2.38, 1.30)]
        acc.append(add_curve_pipe("side_rail", pts, 0.018, MAT['gunmetal'], C_HULL))
    acc_obj = join_objects(acc, "ARK9_HULL_SideDetails", C_HULL)
    set_parent(acc_obj, ARK9_ROOT)

    # 驾驶员舱盖（可动）：铰链在 (-0.45, -2.30, 1.475)
    RIG_Hatch_Driver = empty("RIG_Hatch_Driver", (-0.45, -2.28, 1.49), C_CTRL, parent=ARK9_ROOT, size=0.14, kind='ARROWS')
    RIG_Hatch_Driver["prop_hatch_open"] = 0.0
    hd_parts = []
    hd_parts.append(add_cyl("drv_hatch_lid", 0.27, 0.045, (-0.45, -2.55, 1.495), MAT['ceramic'], C_HULL, axis='Z', verts=36, bevel=0.016))
    hd_parts.append(add_ring_tube("drv_hatch_ring", 0.285, 0.245, 0.028, (-0.45, -2.55, 1.482), MAT['gunmetal'], C_HULL, axis='Z', verts=36))
    hd_parts.append(add_box("drv_hatch_hinge", (0.14, 0.045, 0.06), (-0.45, -2.285, 1.50), MAT['structure'], C_HULL, bevel=0.014))
    hd_parts.append(add_cyl("drv_hatch_pump", 0.09, 0.016, (-0.45, -2.55, 1.523), MAT['titan'], C_HULL, axis='Z', verts=24, bevel=0.004))
    hd_parts.append(add_box("drv_hatch_handle", (0.16, 0.035, 0.03), (-0.45, -2.59, 1.54), MAT['gunmetal'], C_HULL, bevel=0.01))
    # 潜望镜
    for ang in (-35, 0, 35):
        a = math.radians(ang)
        hd_parts.append(add_box("driver_periscope", (0.11, 0.05, 0.055), (-0.45 + 0.30 * math.sin(a), -2.80 - 0.02 * math.cos(a), 1.49), MAT['glass'], C_HULL, rot=(math.radians(-12), 0, -a * 0.6), bevel=0.01))
    hd = join_objects(hd_parts, "ARK9_HATCH_Driver", C_HULL)
    set_parent(hd, RIG_Hatch_Driver)

    # 炮塔座圈（固定在车体）
    ring_parts = []
    ring_parts.append(add_cyl("turret_ring_base", 0.975, 0.055, (0, -0.10, 1.45), MAT['gunmetal'], C_HULL, axis='Z', verts=64, bevel=0.01))
    ring_parts.append(add_ring_tube("turret_ring_rim", 0.995, 0.86, 0.035, (0, -0.10, 1.49), MAT['structure'], C_HULL, axis='Z', verts=64))
    for k in range(24):
        a = 2 * math.pi * k / 24
        ring_parts.append(add_cyl("ring_bolt", 0.022, 0.026, (0.925 * math.cos(a), -0.10 + 0.925 * math.sin(a), 1.505), MAT['titan'], C_HULL, axis='Z', verts=8, bevel=0.004))
    ring = join_objects(ring_parts, "ARK9_HULL_TurretRing", C_HULL)
    set_parent(ring, ARK9_ROOT)

    return RIG_Hatch_Driver

# ----------------------------------------------------------------------------
# 行走机构 20/21_RunningGear
# ----------------------------------------------------------------------------
WHEEL_YS = [-2.160, -1.440, -0.720, 0.0, 0.720, 1.440, 2.160]
WHEEL_Z = 0.360
WHEEL_R = 0.310
SPROCKET_Y = 2.950
IDLER_Y = -2.950
SPROCKET_Z = 0.560
ROLLER_YS = [-1.800, -0.600, 0.600, 1.800]
ROLLER_Z = 0.700

def build_wheel(name, side, y, coll, carrier):
    x = -0.900 if side == 'L' else 0.900
    c = Vector((x, y, WHEEL_Z))
    parts = []
    # 橡胶轮胎
    parts.append(add_cyl("tire", 0.310, 0.500, c, MAT['rubber'], coll, axis='X', verts=44, bevel=0.035, seg=2, smooth_angle=45))
    # 轮辋
    parts.append(add_cyl("rim", 0.242, 0.525, c, MAT['titan'], coll, axis='X', verts=40, bevel=0.018, seg=2))
    # 内凹盘（两侧）
    for dx in (-0.266, 0.266):
        parts.append(add_cyl("rim_recess", 0.198, 0.018, c + Vector((dx, 0, 0)), MAT['gunmetal'], coll, axis='X', verts=36))
    # 轮毂
    parts.append(add_cyl("hub", 0.105, 0.575, c, MAT['gunmetal'], coll, axis='X', verts=28, bevel=0.014))
    parts.append(add_cyl("hub_cap", 0.060, 0.595, c, MAT['ceramic'], coll, axis='X', verts=24, bevel=0.010))
    # 8 颗轮毂螺栓
    for k in range(8):
        a = 2 * math.pi * k / 8
        parts.append(add_cyl("bolt", 0.014, 0.594, c + Vector((0, 0.152 * math.cos(a), 0.152 * math.sin(a))), MAT['structure'], coll, axis='X', verts=8))
    # 减重孔（外侧可见）
    for k in range(6):
        a = 2 * math.pi * k / 6 + 0.25
        parts.append(add_cyl("hole", 0.040, 0.036, c + Vector((0.272, 0.170 * math.cos(a), 0.170 * math.sin(a))), MAT['structure'], coll, axis='X', verts=18))
    w = join_objects(parts, name, coll)
    w["prop_roll_deg"] = 0.0
    set_parent(w, carrier)
    return w

def build_running_gear():
    controllers = {}
    for side in ('L', 'R'):
        sgn = -1.0 if side == 'L' else 1.0
        coll = C_RG_L if side == 'L' else C_RG_R
        x = sgn * 0.900
        # 悬挂托架 + 负重轮
        for i, y in enumerate(WHEEL_YS, start=1):
            code = f"{side}_{i:02d}"
            car = empty(f"RIG_Susp_Carrier_{code}", (x, y, WHEEL_Z), C_CTRL, parent=ARK9_ROOT, size=0.16, kind='CUBE')
            car["prop_susp"] = 0.0
            controllers[f"susp_{code}"] = car
            # 轮轴与摆臂（随托架上下）
            stub = add_cyl(f"ARK9_AXLE_{code}", 0.062, 0.24, (x - sgn * 0.24, y, WHEEL_Z), MAT['structure'], coll, axis='X', verts=20, bevel=0.01)
            set_parent(stub, car)
            arm = add_box(f"ARK9_SUSP_ARM_{code}", (0.075, 0.40, 0.115), (x - sgn * 0.12, y + 0.16, WHEEL_Z + 0.055), MAT['structure'], coll,
                          rot=(math.radians(-18), 0, 0), bevel=0.02)
            set_parent(arm, car)
            build_wheel(f"ARK9_WHEEL_{code}", side, y, coll, car)
        # 主动轮
        sp = empty(f"RIG_Sprocket_{side}", (x, SPROCKET_Y, SPROCKET_Z), C_CTRL, parent=ARK9_ROOT, size=0.16, kind='CIRCLE')
        sp["prop_roll_deg"] = 0.0
        controllers[f"sprocket_{side}"] = sp
        build_sprocket(side, coll, sp)
        # 诱导轮
        idl = empty(f"RIG_Idler_{side}", (x, IDLER_Y, SPROCKET_Z), C_CTRL, parent=ARK9_ROOT, size=0.16, kind='CIRCLE')
        idl["prop_roll_deg"] = 0.0
        controllers[f"idler_{side}"] = idl
        build_idler(side, coll, idl)
        # 托带轮
        for j, y in enumerate(ROLLER_YS, start=1):
            code = f"{side}_{j:02d}"
            re = empty(f"RIG_Roller_{code}", (x, y, ROLLER_Z), C_CTRL, parent=ARK9_ROOT, size=0.10, kind='CIRCLE')
            re["prop_roll_deg"] = 0.0
            controllers[f"roller_{code}"] = re
            parts = []
            parts.append(add_cyl("roller_tire", 0.108, 0.455, (x, y, ROLLER_Z), MAT['rubber'], coll, axis='X', verts=32, bevel=0.02))
            parts.append(add_cyl("roller_hub", 0.060, 0.485, (x, y, ROLLER_Z), MAT['gunmetal'], coll, axis='X', verts=24, bevel=0.012))
            parts.append(add_cyl("roller_cap", 0.034, 0.505, (x, y, ROLLER_Z), MAT['titan'], coll, axis='X', verts=18, bevel=0.008))
            ro = join_objects(parts, f"ARK9_ROLLER_{code}", coll)
            set_parent(ro, re)
        # 履带
        build_track(side, coll)
    return controllers

def build_sprocket(side, coll, controller):
    sgn = -1.0 if side == 'L' else 1.0
    x = sgn * 0.900
    c = Vector((x, SPROCKET_Y, SPROCKET_Z))
    parts = []
    parts.append(add_cyl("spr_ring", 0.292, 0.105, c, MAT['gunmetal'], coll, axis='X', verts=44, bevel=0.016))
    parts.append(add_cyl("spr_recess", 0.226, 0.115, c, MAT['structure'], coll, axis='X', verts=40))
    parts.append(add_cyl("spr_hub", 0.102, 0.165, c, MAT['titan'], coll, axis='X', verts=28, bevel=0.015))
    parts.append(add_cyl("spr_cap", 0.058, 0.185, c, MAT['ceramic'], coll, axis='X', verts=24, bevel=0.012))
    # 12 个主动齿
    for k in range(12):
        a = 2 * math.pi * k / 12
        yy = SPROCKET_Y + 0.292 * math.sin(a)
        zz = SPROCKET_Z + 0.292 * math.cos(a)
        parts.append(add_box("spr_tooth", (0.13, 0.072, 0.080), (x, yy, zz), MAT['gunmetal'], coll, rot=(a, 0, 0), bevel=0.014))
        # 轻量化孔
    for k in range(6):
        a = 2 * math.pi * k / 6 + 0.3
        parts.append(add_cyl("spr_hole", 0.050, 0.128, c + Vector((0, 0.165 * math.sin(a), 0.165 * math.cos(a))), MAT['titan'], coll, axis='X', verts=18))
    obj = join_objects(parts, f"ARK9_SPROCKET_{side}", coll)
    set_parent(obj, controller)

def build_idler(side, coll, controller):
    sgn = -1.0 if side == 'L' else 1.0
    x = sgn * 0.900
    c = Vector((x, IDLER_Y, SPROCKET_Z))
    parts = []
    parts.append(add_cyl("idl_ring", 0.292, 0.105, c, MAT['gunmetal'], coll, axis='X', verts=44, bevel=0.016))
    parts.append(add_cyl("idl_inner", 0.238, 0.115, c, MAT['titan'], coll, axis='X', verts=40))
    parts.append(add_cyl("idl_dish", 0.190, 0.122, c, MAT['gunmetal'], coll, axis='X', verts=36))
    parts.append(add_cyl("idl_hub", 0.100, 0.160, c, MAT['titan'], coll, axis='X', verts=28, bevel=0.014))
    parts.append(add_cyl("idl_cap", 0.058, 0.18, c, MAT['ceramic'], coll, axis='X', verts=24, bevel=0.012))
    for k in range(8):
        a = 2 * math.pi * k / 8
        parts.append(add_cyl("idl_bolt", 0.018, 0.172, c + Vector((0, 0.195 * math.sin(a), 0.195 * math.cos(a))), MAT['structure'], coll, axis='X', verts=8))
    obj = join_objects(parts, f"ARK9_IDLER_{side}", coll)
    set_parent(obj, controller)

def track_path():
    """履带中心线闭环：由诱导轮/负重轮/主动轮凸包生成。返回分段列表。"""
    r_id = 0.343
    r_sp = 0.343
    r_rd = 0.333
    ci = Vector((IDLER_Y, SPROCKET_Z))
    cs = Vector((SPROCKET_Y, SPROCKET_Z))
    c0 = Vector((WHEEL_YS[0], WHEEL_Z))
    c6 = Vector((WHEEL_YS[-1], WHEEL_Z))

    def lower_tangent(c1, r1, c2, r2):
        d = c2 - c1
        L = d.length
        u = d / L
        a = (r1 - r2) / L
        perp = Vector((-u.y, u.x))
        cands = [a * u + math.sqrt(max(0.0, 1 - a * a)) * perp,
                 a * u - math.sqrt(max(0.0, 1 - a * a)) * perp]
        n = max(cands, key=lambda v: v.y)
        return c1 - r1 * n, c2 - r2 * n

    p_id_low, p_w0_low = lower_tangent(ci, r_id, c0, r_rd)
    p_w6_low, p_sp_low = lower_tangent(c6, r_rd, cs, r_sp)
    p_id_top = ci + Vector((0, r_id))
    p_sp_top = cs + Vector((0, r_sp))

    def ang(c, p):
        return math.atan2(p.y - c.y, p.x - c.x)

    a_id_top = math.pi / 2
    a_id_low = ang(ci, p_id_low)
    d_id = (a_id_low - a_id_top) % (2 * math.pi)
    a_sp_low = ang(cs, p_sp_low)
    d_sp = (math.pi / 2 - a_sp_low) % (2 * math.pi)

    pieces = [
        ('arc', ci, r_id, a_id_top, d_id),
        ('line', p_id_low, p_w0_low),
        ('line', p_w0_low, p_w6_low),
        ('line', p_w6_low, p_sp_low),
        ('arc', cs, r_sp, a_sp_low, d_sp),
        ('line', p_sp_top, p_id_top),
    ]
    out = []
    for p in pieces:
        if p[0] == 'line':
            L = (p[2] - p[1]).length
            out.append((L, lambda t, p=p: (p[1] + (p[2] - p[1]) * t, (p[2] - p[1]).normalized())))
        else:
            _, c, r, a0, da = p
            L = r * da
            def f(t, c=c, r=r, a0=a0, da=da):
                a = a0 + da * t
                pt = c + Vector((math.cos(a), math.sin(a))) * r
                tang = Vector((-math.sin(a), math.cos(a)))
                return pt, tang
            out.append((L, f))
    return out

def build_track(side, coll):
    sgn = -1.0 if side == 'L' else 1.0
    x = sgn * 0.900
    pieces = track_path()
    total = sum(p[0] for p in pieces)
    count = 74
    pitch = total / count
    # 构建统一履带板网格（局部坐标：X 宽, Y 长, Z 厚；+Z 指向内侧）
    tparts = []
    tparts.append(add_box("lk_body", (0.635, pitch * 0.86, 0.046), (0, 0, 0), MAT['structure'], coll, bevel=0.010))
    # 外侧橡胶垫块（-Z）
    for dx in (-0.215, 0.0, 0.215):
        tparts.append(add_box("lk_pad", (0.185, pitch * 0.60, 0.020), (dx, 0, -0.032), MAT['rubber'], coll, bevel=0.006))
    # 内侧双诱导齿（+Z）
    for dx in (-0.230, 0.230):
        tparts.append(add_box("lk_horn", (0.050, pitch * 0.44, 0.070), (dx, 0, 0.055), MAT['gunmetal'], coll, rot=(0, 0, 0), bevel=0.012))
    # 连接销
    tparts.append(add_cyl("lk_pin", 0.024, 0.672, (0, 0, 0), MAT['gunmetal'], coll, axis='X', verts=14, bevel=0.005))
    # 端部连接耳
    for dx in (-0.275, 0.275):
        tparts.append(add_box("lk_ear", (0.070, pitch * 0.30, 0.036), (dx, pitch * 0.52, 0), MAT['titan'], coll, bevel=0.006))
    template = join_objects(tparts, "_TEMPLATE_LINK", coll)
    link_mesh = template.data
    link_mesh.name = f"ARK9_TrackLink_{side}_Mesh"
    bpy.data.objects.remove(template, do_unlink=True)
    # 沿闭环等距布置 74 节
    for i in range(count):
        s = (i + 0.5) / count * total
        acc = 0.0
        for L, fn in pieces:
            if s <= acc + L or (L, fn) == pieces[-1]:
                t = max(0.0, min(1.0, (s - acc) / L))
                pt, tang = fn(t)
                break
            acc += L
        obj = bpy.data.objects.new(f"ARK9_TRACK_{side}_{i+1:02d}", link_mesh)
        # +0.013 m 抬升，使履带外侧橡胶垫最低点正好落在 Z=0 地面
        obj.location = (x, pt.x, pt.y + 0.013)
        obj.rotation_euler = (math.atan2(tang.y, tang.x), 0, 0)
        coll.objects.link(obj)
    return total, pitch

# ----------------------------------------------------------------------------
# 侧裙与外挂重型侧甲（每段独立铰接）
# ----------------------------------------------------------------------------
SKIRT_YS = [-2.90, -1.75, -0.60, 0.55, 1.70, 2.85]

def build_skirts():
    ctrls = {}
    POD_SIL = [(-0.470, -0.278), (0.385, -0.278), (0.520, -0.185), (0.520, 0.165),
               (0.385, 0.278), (-0.345, 0.278), (-0.520, 0.115), (-0.520, -0.155)]
    for side, sgn in (('L', -1.0), ('R', 1.0)):
        for i, yc in enumerate(SKIRT_YS):
            idx = i + 1
            code = f"{side}_{idx:02d}"
            hinge = empty(f"RIG_Skirt_{code}", (sgn * 1.300, yc, 1.150), C_CTRL, parent=ARK9_ROOT, size=0.14, kind='ARROWS')
            hinge["prop_skirt_open"] = 0.0
            ctrls[f"skirt_{code}"] = hinge
            L = 1.085
            # 基础侧裙：下缘外张的斜切楔形截面，Y 两端带斜切角（不再是垂直方板）
            prof = [(1.288, 0.552), (1.392, 0.580), (1.365, 0.790), (1.318, 1.128), (1.282, 1.128), (1.282, 0.600)]
            parts = []
            parts.append(loft_y_section("sk_body", prof, sgn, yc - L / 2, yc + L / 2, 1.335, 0.840,
                                        MAT['titan'], C_HULL, front_scale=0.84, rear_scale=0.84,
                                        chamfer=0.075, bevel=0.020, seg=2))
            phi = sgn * math.radians(7.7)
            def x_face(z):
                return 1.392 - 0.135 * (z - 0.580)

            # 外斜面深色底框 + 陶瓷护板（露出的 01/06 段尤其明显，02–05 段作为重型侧甲内衬）
            parts.append(add_box("sk_frame", (0.024, 0.95, 0.43), (sgn * (x_face(0.84) + 0.006), yc, 0.845),
                                 MAT['gunmetal'], C_HULL, rot=(0, phi, 0), bevel=0.016))
            parts.append(add_box("sk_shield", (0.030, 0.86, 0.34), (sgn * (x_face(0.84) + 0.030), yc, 0.850),
                                 MAT['ceramic'], C_HULL, rot=(0, phi, 0), bevel=0.028))
            # 外斜面斜向暗槽与螺栓
            for k in (-1, 1):
                parts.append(add_box("sk_rib", (0.014, 0.036, 0.30), (sgn * (x_face(0.85) + 0.047), yc + k * 0.30, 0.850),
                                     MAT['structure'], C_HULL, rot=(0, phi, 0), bevel=0.006))
            for dy in (-0.35, 0.35):
                for dz in (-0.12, 0.12):
                    parts.append(add_cyl("sk_bolt", 0.020, 0.020, (sgn * (x_face(0.85 + dz) + 0.048), yc + dy, 0.85 + dz),
                                         MAT['gunmetal'], C_HULL, axis='X', verts=10, bevel=0.004))
            # 上部安装压条
            parts.append(add_box("sk_clamp", (0.070, 1.00, 0.060), (sgn * 1.304, yc, 1.116), MAT['gunmetal'], C_HULL, bevel=0.014))
            # 下缘外倾橡胶挡泥软帘
            parts.append(add_box("sk_flap", (0.030, 1.03, 0.105), (sgn * 1.406, yc, 0.492), MAT['rubber'], C_HULL,
                                 rot=(0, sgn * math.radians(-13), 0), bevel=0.012))
            # 前两块厚裙板带橙色识别条
            if i in (0, 1):
                parts.append(add_box("sk_orange", (0.014, 0.20, 0.052), (sgn * (x_face(0.985) + 0.050), yc - 0.15, 0.985),
                                     MAT['orange'], C_HULL, rot=(0, phi, 0), bevel=0.006))
            sk = join_objects(parts, f"ARK9_SKIRT_{code}", C_HULL)
            set_parent(sk, hinge)

        # 4 块外挂重型侧甲：斜切八边形轮廓 + 多截面楔形放样 + 斜切陶瓷面甲，最外缘 X=±1.800
        for j, si in enumerate((1, 2, 3, 4)):
            yc = SKIRT_YS[si]
            code = f"{side}_{si + 1:02d}"
            hinge = ctrls[f"skirt_{code}"]
            zc = 0.855
            xs = [1.398, 1.560, 1.712, 1.764]
            scs = [0.93, 1.0, 1.0, 0.875]
            loops = []
            for x, sc in zip(xs, scs):
                loop = [(sgn * x, yc + dy * sc, zc + dz * sc) for (dy, dz) in POD_SIL]
                if sgn < 0:
                    loop = loop[::-1]
                loops.append(loop)
            parts = []
            parts.append(add_loft("arm_body", loops, MAT['ceramic'], C_HULL, bevel=0.030, seg=2))
            # 深色外框（略大于面甲）+ 斜切陶瓷面甲
            frame_pts = [(dy * 0.90, dz * 0.90) for (dy, dz) in POD_SIL]
            tile_pts = [(dy * 0.80, dz * 0.80) for (dy, dz) in POD_SIL]
            parts.append(add_polygon_plate("arm_frame", frame_pts, 0.022, (sgn * 1.776, yc, zc),
                                           (0, 1, 0), (0, 0, 1), MAT['gunmetal'], C_HULL, bevel=0.020, seg=2))
            parts.append(add_polygon_plate("arm_tile", tile_pts, 0.024, (sgn * 1.786, yc, zc),
                                           (0, 1, 0), (0, 0, 1), MAT['ceramic'], C_HULL, bevel=0.026, seg=2))
            # 外层装甲面细节（都在 X≤1.800 内）
            x_bolt = sgn * 1.791
            for (dy, dz) in ((-0.285, -0.13), (-0.285, 0.13), (0.285, -0.13), (0.285, 0.13), (0.0, -0.155), (0.0, 0.155)):
                parts.append(add_cyl("arm_bolt", 0.026, 0.014, (x_bolt, yc + dy, zc + dz), MAT['gunmetal'], C_HULL,
                                     axis='X', verts=10, bevel=0.004))
            if j in (0, 2):
                # 交叉斜向加强肋
                for ang in (-math.radians(30), math.radians(30)):
                    parts.append(add_box("arm_rib", (0.012, 0.36, 0.026), (sgn * 1.789, yc, zc),
                                         MAT['titan'], C_HULL, rot=(ang, 0, 0), bevel=0.006))
                parts.append(add_box("arm_orange", (0.010, 0.19, 0.040), (sgn * 1.795, yc + 0.25, zc + 0.125),
                                     MAT['orange'], C_HULL, bevel=0.006))
                parts.append(add_box("arm_slot", (0.010, 0.16, 0.032), (sgn * 1.794, yc - 0.28, zc - 0.125),
                                     MAT['structure'], C_HULL, bevel=0.005))
            else:
                # 横向暗槽 + 橙色识别条
                parts.append(add_box("arm_slot", (0.010, 0.24, 0.030), (sgn * 1.793, yc + 0.02, zc - 0.155),
                                     MAT['structure'], C_HULL, bevel=0.005))
                parts.append(add_box("arm_orange", (0.010, 0.16, 0.038), (sgn * 1.795, yc + 0.27, zc + 0.125),
                                     MAT['orange'], C_HULL, bevel=0.006))
            # 顶部安装耳与束带
            parts.append(add_box("arm_ear", (0.11, 0.17, 0.052), (sgn * 1.52, yc + 0.02, 1.152), MAT['titan'], C_HULL, bevel=0.014))
            for dy in (-0.32, 0.32):
                parts.append(add_box("arm_strap", (0.25, 0.050, 0.028), (sgn * 1.55, yc + dy, 1.140),
                                     MAT['gunmetal'], C_HULL, rot=(0, sgn * math.radians(-8), 0), bevel=0.008))
            arm = join_objects(parts, f"ARK9_ARMOR_{side}_{j + 1:02d}", C_HULL)
            set_parent(arm, hinge)
            # 第 2 块重型侧甲上的 ARK-9 识别字样
            if j == 1:
                cu = bpy.data.curves.new(f"ARK9_DECAL_{side}", 'FONT')
                cu.body = "ARK-9"
                cu.size = 0.155
                cu.extrude = 0.0022
                cu.align_x = 'CENTER'
                cu.align_y = 'CENTER'
                cu.space_character = 1.08
                tob = bpy.data.objects.new(f"ARK9_DECAL_{side}", cu)
                tob.location = (sgn * 1.7975, yc - 0.03, zc + 0.01)
                tob.rotation_euler = (math.pi / 2, 0, math.pi / 2 if sgn > 0 else -math.pi / 2)
                cu.materials.append(MAT['structure'])
                link_obj(tob, C_HULL)
                set_parent(tob, hinge)
    return ctrls

# ----------------------------------------------------------------------------
# 占位（后续追加炮塔/主炮/RCWS/桅杆/尾舱/内构/灯光）
# ----------------------------------------------------------------------------
# ----------------------------------------------------------------------------
# 炮塔 30_Turret
# ----------------------------------------------------------------------------
TURRET_CENTER = Vector((0.0, -0.100, 1.450))
TURRET_PLAN = [(-0.30, -1.64), (0.30, -1.64),
               (0.72, -1.36), (1.02, -0.88), (1.12, -0.30), (1.12, 0.42), (0.92, 0.82),
               (-0.92, 0.82), (-1.12, 0.42), (-1.12, -0.30), (-1.02, -0.88), (-0.72, -1.36)]
# 各高度截面的前/后缩放分开控制：前部大幅内收形成箭簇形斜额，后部保留足够顶面与尾舱对接
TURRET_STATIONS = [
    (1.505, 0.930, 0.920, 0.920),
    (1.600, 1.000, 1.000, 1.000),
    (1.720, 1.025, 1.020, 1.000),
    (1.820, 1.000, 0.950, 0.990),
    (1.920, 0.925, 0.820, 0.970),
    (2.000, 0.875, 0.700, 0.940),
    (2.045, 0.850, 0.650, 0.920),
]
TURRET_DEVICE_ANCHORS = {}

def turret_loop(z, sx, syf=None, syr=None):
    cx, cy = 0.0, -0.38
    syf = sx if syf is None else syf
    syr = sx if syr is None else syr
    pts = []
    for (x, y) in TURRET_PLAN:
        sy = syf if y < cy else syr
        pts.append((cx + (x - cx) * sx, cy + (y - cy) * sy, z))
    return pts

def turret_loop_at(z):
    st = TURRET_STATIONS
    if z <= st[0][0]:
        return turret_loop(z, st[0][1], st[0][2], st[0][3])
    for a, b in zip(st[:-1], st[1:]):
        if z <= b[0]:
            t = (z - a[0]) / (b[0] - a[0])
            return turret_loop(z, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
                               a[3] + (b[3] - a[3]) * t)
    return turret_loop(z, st[-1][1], st[-1][2], st[-1][3])

def turret_wall_pt(edge, t, z):
    lp = turret_loop_at(z)
    n = len(lp)
    p0, p1 = Vector(lp[edge % n]), Vector(lp[(edge + 1) % n])
    return p0.lerp(p1, t)

def build_turret_shell(turret):
    TURRET_DEVICE_ANCHORS.clear()
    # 主装甲壳体：7 层截面，前额 55° 后掠、侧壁 31° 内倾，整体呈多面体箭簇
    loops = [turret_loop(z, sx, syf, syr) for (z, sx, syf, syr) in TURRET_STATIONS]
    core = add_loft("ARK9_TURRET_Core", loops, MAT['ceramic'], C_TUR, bevel=0.028, seg=2)
    set_parent(core, turret)

    # 下部深色密封带（外扩折线）
    belt_loops = [turret_loop(1.500, 0.935, 0.925, 0.925), turret_loop(1.532, 1.010, 1.010, 1.008),
                  turret_loop(1.588, 1.020, 1.016, 1.012), turret_loop(1.615, 1.000, 1.000, 1.000)]
    belt = add_loft("ARK9_TURRET_Belt", belt_loops, MAT['gunmetal'], C_TUR, bevel=0.012, seg=2)
    set_parent(belt, turret)

    # 顶部主装甲板（边缘斜切的低矮顶盖）
    roof_parts = []
    roof_parts.append(add_loft("roof_plate", [turret_loop(2.034, 0.845, 0.625, 0.900),
                                              turret_loop(2.068, 0.795, 0.555, 0.875)],
                               MAT['ceramic'], C_TUR, bevel=0.022, seg=2))
    # 后顶甲板六边形检修/通风盖板 + 散热槽
    vent_pts = [(-0.165, -0.165), (0.095, -0.165), (0.180, -0.075), (0.160, 0.090),
                (0.025, 0.150), (-0.165, 0.130), (-0.200, -0.045)]
    roof_parts.append(add_polygon_plate("roof_vent_frame", [(a * 1.10, b * 1.10) for (a, b) in vent_pts],
                                        0.026, (-0.035, 0.235, 2.078), (1, 0, 0), (0, 1, 0),
                                        MAT['gunmetal'], C_TUR, bevel=0.014, seg=2))
    roof_parts.append(add_polygon_plate("roof_vent_plate", vent_pts, 0.030, (-0.035, 0.235, 2.092),
                                        (1, 0, 0), (0, 1, 0), MAT['ceramic'], C_TUR, bevel=0.018, seg=2))
    for k in range(4):
        roof_parts.append(add_box("roof_vent_slat", (0.220, 0.026, 0.012), (-0.050, 0.140 + k * 0.052, 2.110),
                                  MAT['structure'], C_TUR, bevel=0.004))
    # 顶盖两侧折线分缝
    for sx in (-0.36, 0.36):
        roof_parts.append(add_box("roof_gap", (0.022, 0.26, 0.012), (sx, 0.52, 2.068), MAT['structure'], C_TUR, bevel=0.004))
    roof = join_objects(roof_parts, "ARK9_TURRET_RoofArmor", C_TUR)
    set_parent(roof, turret)

    # 左右多层斜面附加装甲：前肩/前颊/侧前三个斜面（后侧中段留给 APS 与烟幕发射器）
    for side, sgn in (('L', -1.0), ('R', 1.0)):
        parts = []
        specs = [(1, 1.665, 1.955, 0.10, 0.92, 'nose'),
                 (2, 1.640, 1.970, 0.07, 0.93, 'cheek'),
                 (3, 1.650, 1.965, 0.06, 0.94, 'side')]
        for (re_, z0, z1, t0, t1, style) in specs:
            e = re_ if sgn > 0 else (12 - re_)
            q0 = turret_wall_pt(e, t0, z0); q1 = turret_wall_pt(e, t1, z0)
            q2 = turret_wall_pt(e, t1, z1); q3 = turret_wall_pt(e, t0, z1)
            mid = (q0 + q1 + q2 + q3) * 0.25
            hint = Vector((mid.x, mid.y + 0.38, 0.30))
            parts.append(add_quad_tile("tile_frame", q0, q1, q2, q3, hint, 0.050, MAT['titan'], C_TUR,
                                       inset=0.995, v_inset=0.975, offset=0.014, bevel=0.032))
            parts.append(add_quad_tile("tile_face", q0, q1, q2, q3, hint, 0.055, MAT['ceramic'], C_TUR,
                                       inset=0.94, v_inset=0.90, offset=0.060, bevel=0.034))
            c, u, v, n, lu, lv = quad_basis(q0, q1, q2, q3, hint)
            rot = _basis_euler(u, v, n)
            m_base = Matrix((u, v, n)).transposed()
            face = c + n * 0.115
            hu, hv = lu * 0.94 * 0.5, lv * 0.90 * 0.5
            # 四角重型螺栓
            for (ba, bb) in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
                p = face + u * (ba * (hu - 0.055)) + v * (bb * (hv - 0.050)) - n * 0.002
                parts.append(add_cyl("tile_bolt", 0.021, 0.022, p, MAT['gunmetal'], C_TUR, axis='Z', rot=rot, verts=10, bevel=0.004))
            if style == 'nose':
                # 前肩斜面：AESA 安装点 + 下缘橙条
                TURRET_DEVICE_ANCHORS['aesa_f' + ('r' if sgn > 0 else 'l')] = (face.copy(), n.copy(), rot, hu, hv)
                parts.append(add_box("tile_orange", (hu * 0.62, 0.040, 0.014),
                                     face + n * 0.001 - v * (hv - 0.070) + u * (-hu * 0.12), MAT['orange'], C_TUR,
                                     rot=rot, bevel=0.005))
            elif style == 'cheek':
                # 前颊斜面：三条暗槽 + 斜向加强肋 + 橙色识别条
                for k in (-1, 0, 1):
                    parts.append(add_box("tile_slot", (hu * 0.20, 0.044, 0.016),
                                         face + n * 0.002 + u * (k * hu * 0.47) + v * (hv * 0.42), MAT['structure'], C_TUR,
                                         rot=rot, bevel=0.006))
                rot_d = (m_base @ Matrix.Rotation(math.radians(34), 3, 'Z')).to_euler()
                parts.append(add_box("tile_rib_diag", (hu * 1.05, 0.028, 0.014),
                                     face - n * 0.001 - v * (hv * 0.05), MAT['titan'], C_TUR, rot=rot_d, bevel=0.005))
                parts.append(add_box("tile_orange", (hu * 0.56, 0.044, 0.015),
                                     face + n * 0.001 - v * (hv - 0.075) + u * (hu * 0.28), MAT['orange'], C_TUR,
                                     rot=rot, bevel=0.005))
            else:
                # 侧前斜面：双暗槽 + 斜向肋 + 橙条
                for k in (-1, 1):
                    parts.append(add_box("tile_slot", (hu * 0.72, 0.030, 0.014),
                                         face + n * 0.002 + v * (hv * 0.36) + u * (k * hu * 0.0) + u * (k * hu * 0.0) + v * (k * hv * 0.22),
                                         MAT['structure'], C_TUR, rot=rot, bevel=0.005))
                rot_d = (m_base @ Matrix.Rotation(math.radians(-30), 3, 'Z')).to_euler()
                parts.append(add_box("tile_rib_diag", (hu * 1.0, 0.026, 0.013),
                                     face - n * 0.001 - v * (hv * 0.05), MAT['titan'], C_TUR, rot=rot_d, bevel=0.005))
                parts.append(add_box("tile_orange", (hu * 0.50, 0.040, 0.014),
                                     face + n * 0.001 - v * (hv - 0.070) + u * (-hu * 0.24), MAT['orange'], C_TUR,
                                     rot=rot, bevel=0.005))
        side_armor = join_objects(parts, f"ARK9_TURRET_SideArmor_{side}", C_TUR)
        set_parent(side_armor, turret)

    # 炮盾：多截面楔形防盾（取代原圆柱插座 + 方块），前脸收尖、向后加宽
    def mantlet_loop(y, wb, w, wt, zb, zt):
        zm0 = zb + (zt - zb) * 0.26
        zm1 = zt - (zt - zb) * 0.26
        return [(-wb, y, zb), (wb, y, zb), (w, y, zm0), (w, y, zm1), (wt, y, zt), (-wt, y, zt),
                (-w, y, zm1), (-w, y, zm0)]
    mant_loops = [
        mantlet_loop(-1.700, 0.135, 0.205, 0.165, 1.745, 2.005),
        mantlet_loop(-1.590, 0.250, 0.395, 0.295, 1.655, 2.075),
        mantlet_loop(-1.420, 0.345, 0.535, 0.395, 1.600, 2.055),
        mantlet_loop(-1.280, 0.300, 0.455, 0.335, 1.615, 2.020),
    ]
    sock_parts = []
    mantlet = add_loft("mantlet_body", mant_loops, MAT['titan'], C_TUR, bevel=0.026, seg=2)
    # 炮盾沿炮膛轴线切出真实通孔（Ø0.152 > 口径 140 mm），让炮口内膛贯通至炮塔内部
    cut_bore_hole_y(mantlet, 0.0, 1.880, 0.076, -1.760, -1.240, C_TUR, verts=40)
    sock_parts.append(mantlet)
    # 八角形炮座法兰 + 前伸炮座环（均改为真实通孔环，不再封堵内膛）
    sock_parts.append(add_hollow_pipe_y("socket_hex", -1.7275, -1.6525, 0.238, 0.238, 0.076, 0.076,
                                        0, 1.880, MAT['gunmetal'], C_TUR, verts=8, smooth_angle=30.0))
    sock_parts.append(add_hollow_pipe_y("socket_ring", -1.7875, -1.6625, 0.238, 0.238, 0.076, 0.076,
                                        0, 1.880, MAT['gunmetal'], C_TUR, verts=40))
    sock_parts.append(add_ring_tube("socket_collar", 0.214, 0.076, 0.090, (0, -1.770, 1.880), MAT['titan'], C_TUR, axis='Y', verts=40))
    for k in range(8):
        a = 2 * math.pi * k / 8 + math.pi / 8
        sock_parts.append(add_cyl("socket_bolt", 0.019, 0.034, (0.182 * math.cos(a), -1.800, 1.88 + 0.182 * math.sin(a)),
                                  MAT['structure'], C_TUR, axis='Y', verts=10, bevel=0.005))
    # 炮盾上方楔形光电罩 + 青色识别条
    sock_parts.append(loft_x_section("mantlet_sensor", [(-1.665, 2.030), (-1.495, 2.090), (-1.405, 2.112),
                                                        (-1.445, 2.072), (-1.615, 2.005)],
                                     -0.270, 0.270, -1.540, 2.065, MAT['gunmetal'], C_TUR,
                                     end_scale=0.85, chamfer=0.050, bevel=0.016))
    sock_parts.append(add_box("nose_sensor_l", (0.25, 0.050, 0.020), (0, -1.574, 2.082), MAT['cyan'], C_TUR,
                              rot=(math.radians(18.4), 0, 0), bevel=0.006))
    socket = join_objects(sock_parts, "ARK9_TURRET_GunSocket", C_TUR)
    set_parent(socket, turret)
    return turret

def add_panel_device(name, loc, normal, size, coll, parent, mat_panel=None):
    n = Vector(normal).normalized()
    q = n.to_track_quat('Z', 'Y')
    eul = q.to_euler()
    parts = []
    parts.append(add_box(name + "_frame", (size[0] + 0.055, size[1] + 0.055, size[2] * 0.75), loc, MAT['structure'], coll, rot=eul, bevel=0.018))
    p = Vector(loc) + n * (size[2] * 0.42)
    parts.append(add_box(name + "_radome", (size[0], size[1], size[2] * 0.55), p, mat_panel or MAT['radome'], coll, rot=eul, bevel=0.016))
    # 状态小灯
    side = Vector((0, 0, 1))
    # 局部 X 方向（用于放置指示灯）
    qm = q.to_matrix()
    lx = qm @ Vector((1, 0, 0)); ly = qm @ Vector((0, 1, 0))
    p2 = p + n * (size[2] * 0.30) + lx * (size[0] * 0.30) + ly * (size[1] * 0.28)
    parts.append(add_box(name + "_led", (0.055, 0.012, 0.010), p2, MAT['cyan'], coll, rot=eul, bevel=0.003))
    obj = join_objects(parts, name, coll)
    set_parent(obj, parent)
    return obj

def build_turret_devices(turret):
    # AESA 前面板：直接贴合前肩斜面陶瓷甲（锚点由炮塔壳体计算，法线随折面倾斜）
    for key, nm in (('aesa_fr', 'ARK9_TURRET_AESA_FR'), ('aesa_fl', 'ARK9_TURRET_AESA_FL')):
        face, n, rot, hu, hv = TURRET_DEVICE_ANCHORS[key]
        add_panel_device(nm, face + n * 0.014, n, (0.255, 0.158, 0.036), C_TUR, turret)

    # AESA 后面板：贴合尾舱后上斜切肩面（外法线朝后上外）
    add_panel_device("ARK9_TURRET_AESA_RR", (0.538, 2.200, 1.972), (0.56, 0.38, 0.72), (0.215, 0.145, 0.036), C_TUR, turret)
    add_panel_device("ARK9_TURRET_AESA_RL", (-0.538, 2.200, 1.972), (-0.56, 0.38, 0.72), (0.215, 0.145, 0.036), C_TUR, turret)

    # 激光告警 6 个小镜头（顶盖前角/侧角与尾舱后肩）
    lw_parts = []
    lw_pos = [(-0.50, -0.92, 2.074, (0, -0.5, 0.86)), (0.50, -0.92, 2.074, (0, -0.5, 0.86)),
              (-0.78, -0.36, 2.072, (-0.55, -0.1, 0.82)), (0.78, -0.36, 2.072, (0.55, -0.1, 0.82)),
              (-0.50, 1.98, 2.074, (-0.15, 0.55, 0.82)), (0.50, 1.98, 2.074, (0.15, 0.55, 0.82))]
    for i, (x, y, z, nv) in enumerate(lw_pos):
        n = Vector(nv).normalized(); q = n.to_track_quat('Z', 'Y'); eul = q.to_euler()
        lw_parts.append(add_cyl(f"lw_base_{i}", 0.050, 0.045, (x, y, z), MAT['gunmetal'], C_TUR, axis='Z', rot=eul, verts=16, bevel=0.008))
        p_l = Vector((x, y, z)) + n * 0.028
        lw_parts.append(add_cyl(f"lw_lens_{i}", 0.032, 0.014, p_l, MAT['glass'], C_TUR, axis='Z', rot=eul, verts=16))
    lw = join_objects(lw_parts, "ARK9_TURRET_LaserWarning", C_TUR)
    set_parent(lw, turret)

    # 前部一体化楔形潜望镜罩（斜面前倾，三组潜望镜玻璃 + 青色状态条）
    per = []
    p_main = [(-0.882, 2.058), (-0.606, 2.058), (-0.606, 2.088), (-0.768, 2.110)]
    per.append(loft_x_section("peri_bar", p_main, -0.740, 0.740, -0.730, 2.080, MAT['titan'], C_TUR,
                              end_scale=0.82, chamfer=0.070, bevel=0.020, seg=2))
    n_p = Vector((0, -0.048, 0.105)).normalized()
    t_p = Vector((0, 0.105, 0.048)).normalized()
    p_mid = Vector((0, -0.824, 2.083))
    rot_p = (math.atan2(-n_p.y, n_p.z), 0, 0)  # 使局部 Z 对准斜面法线
    for sx in (-0.46, 0.0, 0.46):
        c_glass = p_mid + n_p * 0.010 + Vector((sx, 0, 0))
        per.append(add_box("peri_glass", (0.165, 0.058, 0.022), c_glass, MAT['glass'], C_TUR, rot=rot_p, bevel=0.008))
        c_led = p_mid + n_p * 0.012 + t_p * (-0.052) + Vector((sx, 0, 0))
        per.append(add_box("peri_led", (0.110, 0.016, 0.010), c_led, MAT['cyan'], C_TUR, rot=rot_p, bevel=0.003))
    pers = join_objects(per, "ARK9_TURRET_Periscopes", C_TUR)
    set_parent(pers, turret)

    # 顶部扶手/拉环（避开 RCWS 基座）
    for sx, ya, yb in ((-0.80, -0.52, 0.02), (0.80, -0.52, -0.20)):
        pts = [(sx, ya, 2.062), (sx, ya, 2.104), (sx, yb, 2.104), (sx, yb, 2.062)]
        r = add_curve_pipe("roof_rail", pts, 0.016, MAT['gunmetal'], C_TUR)
        set_parent(r, turret)

def build_turret_hatches(turret, ctrls):
    # 车长舱盖（左）
    specs = [("Cmd", -0.46, -0.34, 0.25, 0.0), ("Gunner", 0.28, -0.34, 0.22, 0.0)]
    for name, cx, cy, rad, _ in specs:
        hinge_y = cy + rad - 0.015
        hinge = empty(f"RIG_Hatch_{name}", (cx, hinge_y, 2.085), C_CTRL, parent=turret, size=0.12, kind='ARROWS')
        hinge["prop_hatch_open"] = 0.0
        ctrls[f"hatch_{name}"] = hinge
        parts = []
        parts.append(add_cyl("h_lid", rad, 0.022, (cx, cy, 2.090), MAT['ceramic'], C_TUR, axis='Z', verts=32, bevel=0.010))
        parts.append(add_ring_tube("h_ring", rad + 0.022, rad - 0.010, 0.020, (cx, cy, 2.080), MAT['gunmetal'], C_TUR, axis='Z', verts=32))
        parts.append(add_cyl("h_cap", rad * 0.34, 0.012, (cx, cy, 2.100), MAT['titan'], C_TUR, axis='Z', verts=20, bevel=0.005))
        parts.append(add_box("h_hinge", (0.16, 0.045, 0.042), (cx, hinge_y, 2.096), MAT['structure'], C_TUR, bevel=0.010))
        parts.append(add_box("h_handle", (0.15, 0.028, 0.022), (cx, cy - rad * 0.42, 2.108), MAT['gunmetal'], C_TUR, bevel=0.008))
        lid = join_objects(parts, f"ARK9_HATCH_Turret_{name}", C_TUR)
        set_parent(lid, hinge)

def build_bustle_and_drones(turret, ctrls):
    # 尾舱外壳：多截面楔形侧舱 + 前整流块 + 船尾式斜切后舱，中间保留无人机巢开口
    parts = []
    side_prof = [(0.400, 1.535), (0.860, 1.505), (1.008, 1.720), (0.988, 1.920),
                 (0.835, 2.062), (0.400, 2.058)]
    side_defs = {}
    for side, sgn in (('R', 1.0), ('L', -1.0)):
        parts.append(loft_y_section("bustle_side", side_prof, sgn, 0.790, 2.258, 0.700, 1.800,
                                    MAT['titan'], C_TUR, front_scale=0.80, rear_scale=0.84,
                                    chamfer=0.14, bevel=0.026, seg=2))
    # 前整流块（与炮塔顶盖/尾部对接的斜切楔形）
    front_prof = [(-0.400, 1.535), (0.400, 1.535), (0.640, 1.610), (0.590, 1.930), (0.430, 2.070),
                  (-0.430, 2.070), (-0.590, 1.930), (-0.640, 1.610)]
    fl = []
    for y, sc in ((0.690, 0.86), (0.840, 1.0), (1.165, 1.0)):
        fl.append([(x * sc, y, 1.80 + (z - 1.80) * sc) for (x, z) in front_prof])
    parts.append(add_loft("bustle_front", fl, MAT['titan'], C_TUR, bevel=0.028, seg=2))
    # 后舱：多截面斜切船尾式尾块（最后平面 Y≈2.258，保留宽幅百叶格栅）
    rear_prof = [(-0.440, 1.535), (0.440, 1.535), (0.700, 1.690), (0.735, 1.940), (0.570, 2.068),
                 (-0.570, 2.068), (-0.735, 1.940), (-0.700, 1.690)]
    rl = []
    for y, sc in ((1.735, 1.0), (2.000, 1.0), (2.150, 0.865), (2.258, 0.785)):
        rl.append([(x * sc, y, 1.80 + (z - 1.80) * sc) for (x, z) in rear_prof])
    parts.append(add_loft("bustle_rear", rl, MAT['titan'], C_TUR, bevel=0.028, seg=2))

    # 无人机巢底板、内衬与舱口深色加强框
    parts.append(add_box("bustle_floor", (0.800, 0.620, 0.050), (0, 1.450, 1.520), MAT['structure'], C_TUR, bevel=0.01))
    for sx in (-0.398, 0.398):
        parts.append(add_box("bay_liner_side", (0.016, 0.610, 0.480), (sx, 1.450, 1.790), MAT['structure'], C_TUR, bevel=0.004))
    for yy in (1.155, 1.745):
        parts.append(add_box("bay_liner_end", (0.790, 0.020, 0.480), (0, yy, 1.790), MAT['structure'], C_TUR, bevel=0.004))
    for sx in (-0.414, 0.414):
        parts.append(add_box("bay_rail_y", (0.034, 0.70, 0.034), (sx, 1.44, 2.060), MAT['gunmetal'], C_TUR, bevel=0.010))
    for yy in (1.125, 1.760):
        parts.append(add_box("bay_rail_x", (0.86, 0.034, 0.034), (0, yy, 2.060), MAT['gunmetal'], C_TUR, bevel=0.008))

    # 侧舱斜肩护板：中折面（近垂直）+ 上折面（大倾角内收）各一块深框白甲
    for side, sgn in (('R', 1.0), ('L', -1.0)):
        # 中折面 B→C: (1.008,1.72)->(0.988,1.92)，取 z 1.735..1.905
        z0, z1 = 1.735, 1.905
        x0, x1 = 1.008 - 0.020 * (z0 - 1.72) / 0.20, 1.008 - 0.020 * (z1 - 1.72) / 0.20
        q0 = Vector((sgn * x0, 1.020, z0)); q1 = Vector((sgn * x0, 1.980, z0))
        q2 = Vector((sgn * x1, 1.980, z1)); q3 = Vector((sgn * x1, 1.020, z1))
        hint = Vector((sgn * 1.0, 0.0, 0.15))
        parts.append(add_quad_tile("bustle_frame_mid", q0, q1, q2, q3, hint, 0.040, MAT['gunmetal'], C_TUR,
                                   inset=0.98, v_inset=0.96, offset=0.006, bevel=0.024))
        parts.append(add_quad_tile("bustle_tile_mid", q0, q1, q2, q3, hint, 0.045, MAT['ceramic'], C_TUR,
                                   inset=0.88, v_inset=0.80, offset=0.042, bevel=0.028))
        c, u, v, n, lu, lv = quad_basis(q0, q1, q2, q3, hint)
        rot = _basis_euler(u, v, n)
        face = c + n * 0.087
        hu, hv = lu * 0.88 * 0.5, lv * 0.80 * 0.5
        for (ba, bb) in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
            p = face + u * (ba * (hu - 0.075)) + v * (bb * (hv - 0.050)) - n * 0.002
            parts.append(add_cyl("bustle_bolt", 0.023, 0.020, p, MAT['gunmetal'], C_TUR, axis='Z', rot=rot, verts=10, bevel=0.004))
        parts.append(add_box("bustle_orange", (0.20, 0.045, 0.014), face + n * 0.001 + u * (-hu * 0.42),
                             MAT['orange'], C_TUR, rot=rot, bevel=0.005))
        parts.append(add_box("bustle_slot", (0.20, 0.030, 0.014), face + n * 0.001 + u * (hu * 0.42) + v * (hv * 0.20),
                             MAT['structure'], C_TUR, rot=rot, bevel=0.005))
        # 上折面 C→D: (0.988,1.92)->(0.835,2.062)，取 z 1.935..2.045
        z0u, z1u = 1.935, 2.045
        x0u = 0.988 - 0.153 * (z0u - 1.920) / 0.142
        x1u = 0.988 - 0.153 * (z1u - 1.920) / 0.142
        q0 = Vector((sgn * x0u, 1.010, z0u)); q1 = Vector((sgn * x0u, 1.990, z0u))
        q2 = Vector((sgn * x1u, 1.990, z1u)); q3 = Vector((sgn * x1u, 1.010, z1u))
        hint = Vector((sgn * 0.75, 0.0, 0.72))
        parts.append(add_quad_tile("bustle_frame_top", q0, q1, q2, q3, hint, 0.036, MAT['gunmetal'], C_TUR,
                                   inset=0.98, v_inset=0.94, offset=0.004, bevel=0.020))
        parts.append(add_quad_tile("bustle_tile_top", q0, q1, q2, q3, hint, 0.042, MAT['ceramic'], C_TUR,
                                   inset=0.88, v_inset=0.74, offset=0.036, bevel=0.024))
        c, u, v, n, lu, lv = quad_basis(q0, q1, q2, q3, hint)
        rot = _basis_euler(u, v, n)
        face = c + n * 0.078
        hu, hv = lu * 0.88 * 0.5, lv * 0.74 * 0.5
        parts.append(add_box("bustle_orange_top", (0.26, 0.036, 0.014), face + n * 0.001 + u * (hu * 0.10) - v * (hv * 0.22),
                             MAT['orange'], C_TUR, rot=rot, bevel=0.005))
        for ba in (-1, 1):
            parts.append(add_box("bustle_slot_top", (0.16, 0.028, 0.012), face + n * 0.001 + u * (ba * hu * 0.58) + v * (hv * 0.25),
                                 MAT['structure'], C_TUR, rot=rot, bevel=0.004))

    # 后部百叶格栅 1.04 × 0.30（装在船尾平台平面上）
    parts.append(add_box("grille_frame", (1.04, 0.045, 0.30), (0, 2.262, 1.82), MAT['titan'], C_TUR, bevel=0.02))
    parts.append(add_box("grille_recess", (0.96, 0.020, 0.225), (0, 2.286, 1.82), MAT['structure'], C_TUR, bevel=0.01))
    for k in range(8):
        zz = 1.708 + k * 0.032
        parts.append(add_box(f"grille_slat_{k}", (0.91, 0.030, 0.019), (0, 2.296, zz), MAT['gunmetal'], C_TUR, rot=(math.radians(28), 0, 0), bevel=0.005))
    parts.append(add_box("grille_divider", (0.028, 0.040, 0.225), (0, 2.301, 1.82), MAT['titan'], C_TUR, bevel=0.008))
    # 尾部两侧橙色尾灯（平尾面下缘）/ 顶部吊耳与天线座
    for sx in (-0.40, 0.40):
        parts.append(add_box("bustle_tail_light", (0.12, 0.020, 0.036), (sx, 2.266, 1.635), MAT['orange_emit'], C_TUR, bevel=0.006))
    for sx in (-0.74, 0.74):
        parts.append(add_box("bustle_hatch_rail", (0.085, 0.24, 0.032), (sx, 1.92, 2.076), MAT['gunmetal'], C_TUR, rot=(math.radians(-6), 0, 0), bevel=0.010))
        parts.append(add_cyl("antenna_mount", 0.034, 0.065, (sx, 2.05, 2.082), MAT['structure'], C_TUR, axis='Z', verts=18, bevel=0.008))
    # 尾部拖缆/下护杠（缩短并前移贴合新船尾）
    parts.append(add_cyl("rear_guard", 0.032, 1.15, (0, 2.185, 1.565), MAT['gunmetal'], C_TUR, axis='X', verts=16))
    bustle = join_objects(parts, "ARK9_TURRET_Bustle", C_TUR)
    set_parent(bustle, turret)

    # 鞭状天线（独立 Curve 对象，随炮塔运动）
    for side, sx in (('L', -0.74), ('R', 0.74)):
        a1 = add_curve_pipe(f"ARK9_ANTENNA_{side}", [(sx, 2.05, 2.115), (sx, 2.065, 2.36), (sx + 0.012, 2.08, 2.575)], 0.010, MAT['polymer'], C_TUR)
        set_parent(a1, turret)
        a2 = add_cyl(f"ARK9_ANTENNA_TIP_{side}", 0.018, 0.045, (sx + 0.012, 2.08, 2.610), MAT['orange'], C_TUR, axis='Z', verts=10)
        set_parent(a2, turret)

    # 无人机发射筒（静态）6 个：Ø0.220 深 0.520，2×3
    tube_parts = []
    xs = [-0.28, 0.0, 0.28]
    for row, yy in enumerate((1.32, 1.58)):
        for col, xx in enumerate(xs):
            tube_parts.append(add_cyl("drone_tube", 0.108, 0.520, (xx, yy, 1.80), MAT['gunmetal'], C_DRONE, axis='Z', verts=28, bevel=0.012))
            tube_parts.append(add_ring_tube("drone_tube_rim", 0.118, 0.094, 0.035, (xx, yy, 2.062), MAT['titan'], C_DRONE, axis='Z', verts=28))
            tube_parts.append(add_cyl("drone_tube_floor", 0.095, 0.012, (xx, yy, 1.555), MAT['structure'], C_DRONE, axis='Z', verts=24))
    tubes = join_objects(tube_parts, "ARK9_DRONE_Tubes", C_DRONE)
    set_parent(tubes, turret)

    # 6 个可升降无人机发射筒帽 D01–D06
    for row, yy in enumerate((1.32, 1.58)):
        for col, xx in enumerate(xs):
            idx = row * 3 + col + 1
            code = f"D{idx:02d}"
            de = empty(f"RIG_Drone_{code}", (xx, yy, 1.985), C_CTRL, parent=turret, size=0.10, kind='CIRCLE')
            de["prop_drone_ext"] = 0.0
            ctrls[f"drone_{code}"] = de
            dp = []
            dp.append(add_cyl("d_body", 0.090, 0.130, (xx, yy, 1.985), MAT['ceramic'], C_DRONE_ACT, axis='Z', verts=28, bevel=0.018))
            dp.append(add_cyl("d_band", 0.092, 0.024, (xx, yy, 1.965), MAT['orange'], C_DRONE_ACT, axis='Z', verts=28, bevel=0.004))
            dp.append(add_cyl("d_top", 0.062, 0.014, (xx, yy, 2.056), MAT['gunmetal'], C_DRONE_ACT, axis='Z', verts=24, bevel=0.004))
            dp.append(add_cyl("d_led", 0.028, 0.010, (xx, yy, 2.066), MAT['cyan'], C_DRONE_ACT, axis='Z', verts=16))
            dobj = join_objects(dp, f"ARK9_DRONE_{code}", C_DRONE_ACT)
            set_parent(dobj, de)

    # 尾舱盖（铰链在 (0,1.75,2.06)，开启 0–95°）
    hg = empty("RIG_Bustle_Hatch", (0.0, 1.75, 2.06), C_CTRL, parent=turret, size=0.18, kind='ARROWS')
    hg["prop_hatch_open"] = 0.0
    ctrls["bustle_hatch"] = hg
    hp = []
    hp.append(add_box("bh_lid", (0.88, 0.63, 0.034), (0.0, 1.44, 2.076), MAT['ceramic'], C_DRONE, bevel=0.022))
    hp.append(add_box("bh_under", (0.80, 0.54, 0.018), (0.0, 1.44, 2.052), MAT['structure'], C_DRONE, bevel=0.012))
    hp.append(add_box("bh_hinge_bar", (0.72, 0.045, 0.045), (0.0, 1.748, 2.086), MAT['gunmetal'], C_DRONE, bevel=0.012))
    hp.append(add_box("bh_stripe", (0.34, 0.05, 0.012), (0.0, 1.66, 2.096), MAT['orange'], C_DRONE, bevel=0.004))
    hp.append(add_box("bh_handle", (0.16, 0.04, 0.026), (0.0, 1.18, 2.096), MAT['gunmetal'], C_DRONE, bevel=0.010))
    # 盖下加强筋
    for xx in (-0.30, 0.30):
        hp.append(add_box("bh_rib", (0.045, 0.5, 0.030), (xx, 1.44, 2.04), MAT['gunmetal'], C_DRONE, bevel=0.008))
    # 盖内灯条（打开时可见）
    hp.append(add_box("bh_inner_light", (0.55, 0.028, 0.012), (0.0, 1.44, 2.038), MAT['cyan'], C_DRONE, bevel=0.004))
    lid = join_objects(hp, "ARK9_BUSTLE_HatchLid", C_DRONE)
    set_parent(lid, hg)

# ----------------------------------------------------------------------------
# 主炮 31_MainGun
# ----------------------------------------------------------------------------
def build_main_gun(turret, ctrls):
    G = (0.0, -0.850, 1.880)
    gp = empty("RIG_Gun_Pitch", G, C_CTRL, parent=turret, size=0.26, kind='ARROWS')
    gp["prop_gun_pitch"] = 0.0
    ctrls['gun_pitch'] = gp
    rec = empty("RIG_Gun_Recoil", G, C_CTRL, parent=gp, size=0.18, kind='ARROWS')
    rec["prop_recoil"] = 0.0
    ctrls['gun_recoil'] = rec

    # 统一口径：140 mm 内膛（半径 0.070 m），真实空心身管 + 深色膛壁内衬
    BORE_R = 0.070
    LIN_IN = 0.0672
    def r_barrel_at(yy):
        return 0.0825 + ((yy + 7.380) / 5.88) * 0.0125

    # G1 炮尾 / 炮闩（随俯仰，不随后坐）
    g1 = []
    g1.append(add_cyl("g1_body", 0.148, 0.45, (0, -0.325, 1.88), MAT['gunmetal'], C_GUN, axis='Y', verts=28, bevel=0.025))
    g1.append(add_box("g1_block", (0.30, 0.28, 0.32), (0, -0.24, 1.88), MAT['gunmetal'], C_GUN, bevel=0.03))
    g1.append(add_box("g1_cap", (0.24, 0.10, 0.24), (0, -0.07, 1.88), MAT['structure'], C_GUN, bevel=0.025))
    g1.append(add_box("g1_top", (0.20, 0.20, 0.05), (0, -0.30, 2.065), MAT['titan'], C_GUN, bevel=0.018))
    # 炮膛底部药室深色底窝（位于炮闩前端面之后，形成有深度的膛底）
    g1.append(add_cyl("g1_bore_plug", 0.078, 0.018, (0, -0.554, 1.88), MAT['structure'], C_GUN, axis='Y', verts=40))
    obj1 = join_objects(g1, "ARK9_GUN_Breech_G1", C_GUN)
    set_parent(obj1, gp)

    # G2 炮盾/后坐护套 Y=-2.350…-1.500, Ø0.300（随俯仰，中空套在身管外）
    g2 = []
    g2.append(add_hollow_pipe_y("g2_sleeve", -2.35, -1.50, 0.150, 0.150, 0.086, 0.086, 0, 1.88, MAT['gunmetal'], C_GUN, verts=44))
    g2.append(add_hollow_pipe_y("g2_front_collar", -2.36, -2.26, 0.180, 0.180, 0.086, 0.086, 0, 1.88, MAT['titan'], C_GUN, verts=44))
    g2.append(add_hollow_pipe_y("g2_rear_collar", -1.62, -1.50, 0.198, 0.198, 0.086, 0.086, 0, 1.88, MAT['titan'], C_GUN, verts=44))
    # 纵向加强筋 4 条
    for k in range(4):
        a = math.radians(45 + 90 * k)
        g2.append(add_box("g2_rib", (0.045, 0.68, 0.045), (0.165 * math.cos(a), -1.93, 1.88 + 0.165 * math.sin(a)), MAT['gunmetal'], C_GUN, rot=(0, -a + math.pi / 2, 0), bevel=0.012))
    for k in range(8):
        a = 2 * math.pi * k / 8
        g2.append(add_cyl("g2_bolt", 0.018, 0.05, (0.178 * math.cos(a), -2.335, 1.88 + 0.178 * math.sin(a)), MAT['structure'], C_GUN, axis='Y', verts=10, bevel=0.004))
    obj2 = join_objects(g2, "ARK9_GUN_Mantlet_G2", C_GUN)
    set_parent(obj2, gp)

    # G3 身管 + 热护套 Y=-7.380…-1.500, Ø0.165→0.190（真实空心身管 + 深色膛壁内衬）
    g3 = []
    g3.append(add_hollow_pipe_y("g3_barrel", -7.380, -1.500, 0.0825, 0.095, BORE_R, BORE_R, 0, 1.88,
                                MAT['gunmetal'], C_GUN, verts=44))
    g3.append(add_crypt_liner_y("g3_liner", -7.380, -1.500, BORE_R + 0.0004, LIN_IN, 0, 1.88,
                                MAT['structure'], C_GUN, verts=40))
    # 热护套分段环 9 道（真实环管，不封堵内膛）
    for yy in (-1.86, -2.38, -2.92, -3.48, -4.82, -5.24, -5.82, -6.42, -6.92):
        rr = 0.096 + (abs(yy) - 1.5) * 0.0012
        ri = max(BORE_R + 0.008, r_barrel_at(yy) - 0.004)
        g3.append(add_hollow_pipe_y("g3_ring", yy - 0.019, yy + 0.019, rr, rr, ri, ri, 0, 1.88,
                                    MAT['titan'], C_GUN, verts=44))
    # 纵向护套板条（上下左右）
    for k in range(4):
        a = math.radians(45 + 90 * k)
        g3.append(add_box("g3_strip", (0.028, 4.9, 0.020), (0.094 * math.cos(a), -4.45, 1.88 + 0.094 * math.sin(a)), MAT['gunmetal'], C_GUN, rot=(0, 0, 0), bevel=0.008))
    # 两段八角形折面热护套（中空八角管，箍在身管外，不封堵内膛）
    g3.append(add_hollow_pipe_y("g3_shroud_hex_a", -2.910, -2.370, 0.112, 0.112, 0.086, 0.086, 0, 1.88,
                                MAT['titan'], C_GUN, verts=8, smooth_angle=30.0))
    g3.append(add_hollow_pipe_y("g3_shroud_hex_b", -3.870, -3.250, 0.110, 0.110, 0.086, 0.086, 0, 1.88,
                                MAT['gunmetal'], C_GUN, verts=8, smooth_angle=30.0))
    g3.append(add_ring_tube("g3_shroud_collar_a", 0.122, 0.090, 0.040, (0, -2.365, 1.88), MAT['gunmetal'], C_GUN, axis='Y', verts=8))
    g3.append(add_ring_tube("g3_shroud_collar_b", 0.120, 0.088, 0.040, (0, -3.875, 1.88), MAT['gunmetal'], C_GUN, axis='Y', verts=8))
    obj3 = join_objects(g3, "ARK9_GUN_Barrel_G3", C_GUN)
    set_parent(obj3, rec)

    # G4 抽烟装置 中心 Y=-4.150, 长 0.480, Ø0.260（中空环套，内膛由身管 G3 贯通）
    g4 = []
    g4.append(add_hollow_pipe_y("g4_body", -4.300, -4.000, 0.130, 0.130, 0.086, 0.086, 0, 1.88, MAT['gunmetal'], C_GUN, verts=44))
    g4.append(add_hollow_pipe_y("g4_front_cone", -4.390, -4.300, 0.104, 0.130, 0.086, 0.086, 0, 1.88, MAT['gunmetal'], C_GUN, verts=44))
    g4.append(add_hollow_pipe_y("g4_rear_cone", -4.000, -3.910, 0.130, 0.104, 0.086, 0.086, 0, 1.88, MAT['gunmetal'], C_GUN, verts=44))
    g4.append(add_hollow_pipe_y("g4_band_f", -4.2575, -4.2225, 0.136, 0.136, 0.086, 0.086, 0, 1.88, MAT['titan'], C_GUN, verts=44))
    g4.append(add_hollow_pipe_y("g4_band_r", -4.0775, -4.0425, 0.136, 0.136, 0.086, 0.086, 0, 1.88, MAT['titan'], C_GUN, verts=44))
    obj4 = join_objects(g4, "ARK9_GUN_Evacuator_G4", C_GUN)
    set_parent(obj4, rec)

    # G5 加强箍 Y=-3.050 与 -5.450, 宽 0.070, Ø0.215（中空环套）
    g5 = []
    for yy in (-3.050, -5.450):
        g5.append(add_hollow_pipe_y("g5_band", yy - 0.035, yy + 0.035, 0.1075, 0.1075, 0.083, 0.083, 0, 1.88,
                                    MAT['titan'], C_GUN, verts=44))
        for k in range(6):
            a = 2 * math.pi * k / 6 + 0.3
            g5.append(add_box("g5_bolt", (0.028, 0.036, 0.030), (0.108 * math.cos(a), yy, 1.88 + 0.108 * math.sin(a)), MAT['structure'], C_GUN, rot=(0, -a + math.pi / 2, 0), bevel=0.006))
    obj5 = join_objects(g5, "ARK9_GUN_Bands_G5", C_GUN)
    set_parent(obj5, rec)

    # G6 炮口制退器 Y=-7.800…-7.380, 长 0.420, Ø0.340（真实通孔：膛口内径 0.0695 ≈ 140 mm，内衬深色膛壁）
    MZ_IN = 0.074
    MZ_BORE = 0.0695
    g6 = []
    g6.append(add_hollow_pipe_y("g6_tube", -7.800, -7.380, 0.128, 0.128, MZ_IN, MZ_IN, 0, 1.88, MAT['gunmetal'], C_GUN, verts=44))
    for yy in (-7.415, -7.59, -7.765):
        g6.append(add_hollow_pipe_y("g6_baffle", yy - 0.026, yy + 0.026, 0.170, 0.170, MZ_IN, MZ_IN, 0, 1.88,
                                    MAT['gunmetal'], C_GUN, verts=44))
    # 两侧卸压窗（真实贯通侧窗：深色开口 + 边框）与侧护板
    for sx in (-1, 1):
        for yyw in (-7.50, -7.68):
            g6.append(add_box("g6_port_frame", (0.028, 0.135, 0.100), (sx * 0.152, yyw, 1.88), MAT['titan'], C_GUN, bevel=0.012))
            g6.append(add_box("g6_port", (0.030, 0.105, 0.070), (sx * 0.158, yyw, 1.88), MAT['structure'], C_GUN, bevel=0.008))
        g6.append(add_box("g6_side_plate", (0.036, 0.23, 0.14), (sx * 0.185, -7.59, 1.88), MAT['titan'], C_GUN, bevel=0.018))
    # 炮口端面：环形收口（中心通孔，不再是实心圆盘）
    g6.append(add_hollow_pipe_y("g6_face", -7.800, -7.780, 0.145, 0.145, MZ_IN, MZ_IN, 0, 1.88, MAT['titan'], C_GUN, verts=44))
    # 深色膛壁内衬（贯通整段制退器，口径 139 mm）
    g6.append(add_crypt_liner_y("g6_liner", -7.800, -7.380, MZ_IN, MZ_BORE, 0, 1.88, MAT['structure'], C_GUN, verts=44))
    obj6 = join_objects(g6, "ARK9_GUN_MuzzleBrake_G6", C_GUN)
    set_parent(obj6, rec)

    # 炮耳轴盖（随俯仰，不随炮塔）
    tr = []
    for sx in (-1, 1):
        tr.append(add_cyl("trunnion_cap", 0.075, 0.07, (sx * 0.285, -0.85, 1.88), MAT['titan'], C_GUN, axis='X', verts=24, bevel=0.012))
    tro = join_objects(tr, "ARK9_GUN_Trunnion", C_GUN)
    set_parent(tro, gp)

# ----------------------------------------------------------------------------
# RCWS 32_RCWS
# ----------------------------------------------------------------------------
def build_rcws(turret, ctrls):
    tx, ty = 0.620, 0.150
    # 固定基座 Ø0.560 × 0.180，顶面 Z=2.28
    bp = []
    bp.append(add_cyl("rcws_plinth", 0.275, 0.052, (tx, ty, 2.078), MAT['gunmetal'], C_RCWS, axis='Z', verts=8, bevel=0.014))
    bp.append(add_cyl("rcws_base", 0.280, 0.180, (tx, ty, 2.190), MAT['titan'], C_RCWS, axis='Z', verts=40, bevel=0.024))
    bp.append(add_cyl("rcws_base_ring", 0.300, 0.036, (tx, ty, 2.115), MAT['gunmetal'], C_RCWS, axis='Z', verts=40, bevel=0.012))
    for k in range(8):
        a = 2 * math.pi * k / 8
        bp.append(add_cyl("rcws_base_bolt", 0.020, 0.028, (tx + 0.255 * math.cos(a), ty + 0.255 * math.sin(a), 2.118), MAT['structure'], C_RCWS, axis='Z', verts=10, bevel=0.004))
    base = join_objects(bp, "ARK9_RCWS_Pedestal", C_RCWS)
    set_parent(base, turret)

    yaw = empty("RIG_RCWS_Yaw", (tx, ty, 2.280), C_CTRL, parent=turret, size=0.24, kind='CIRCLE')
    yaw["prop_rcws_yaw"] = 0.0
    ctrls['rcws_yaw'] = yaw
    yp = []
    yp.append(add_cyl("rcws_turntable", 0.248, 0.085, (tx, ty, 2.322), MAT['gunmetal'], C_RCWS, axis='Z', verts=36, bevel=0.018))
    # 多面体斜切摇架（前后端带削角），不再是方盒
    cradle_prof = [(tx - 0.210, 2.340), (tx + 0.210, 2.340), (tx + 0.235, 2.385), (tx + 0.205, 2.445),
                   (tx + 0.150, 2.465), (tx - 0.150, 2.465), (tx - 0.205, 2.445), (tx - 0.235, 2.385)]
    yp.append(loft_y_section("rcws_cradle", cradle_prof, 1.0, ty - 0.235, ty + 0.235, tx, 2.400,
                             MAT['titan'], C_RCWS, front_scale=0.82, rear_scale=0.86, chamfer=0.060, bevel=0.022))
    cowl_prof = [(tx - 0.165, 2.458), (tx + 0.165, 2.458), (tx + 0.130, 2.500), (tx + 0.090, 2.518),
                 (tx - 0.090, 2.518), (tx - 0.130, 2.500)]
    yp.append(loft_y_section("rcws_cradle_top", cowl_prof, 1.0, ty - 0.185, ty + 0.185, tx, 2.490,
                             MAT['ceramic'], C_RCWS, front_scale=0.78, rear_scale=0.84, chamfer=0.050, bevel=0.018))
    cheek_rel = [(0.185, 2.302), (0.250, 2.340), (0.262, 2.395), (0.240, 2.455),
                 (0.195, 2.492), (0.170, 2.492), (0.170, 2.325)]
    for sx in (-1.0, 1.0):
        cheek_prof = [(tx + sx * ax, az) for (ax, az) in cheek_rel]
        yp.append(loft_y_section("rcws_cheek", cheek_prof, 1.0, ty - 0.205, ty + 0.205, tx + sx * 0.212, 2.400,
                                 MAT['ceramic'], C_RCWS, front_scale=0.82, rear_scale=0.86, chamfer=0.055, bevel=0.020))
        yp.append(add_cyl("rcws_trunnion_cover", 0.068, 0.070, (tx + sx * 0.250, ty, 2.395), MAT['gunmetal'], C_RCWS, axis='X', verts=24, bevel=0.014))
    # 光电球与短天线
    yp.append(add_cyl("rcws_optic_sphere", 0.075, 0.12, (tx - 0.155, ty - 0.165, 2.485), MAT['structure'], C_RCWS, axis='Z', verts=24, bevel=0.03))
    yp.append(add_cyl("rcws_optic_glass", 0.050, 0.015, (tx - 0.155, ty - 0.232, 2.485), MAT['glass'], C_RCWS, axis='Y', verts=24, bevel=0.004))
    yp.append(add_cyl("rcws_optic_led", 0.018, 0.018, (tx - 0.108, ty - 0.232, 2.50), MAT['cyan'], C_RCWS, axis='Y', verts=14))
    yp.append(add_cyl("rcws_antenna", 0.012, 0.120, (tx + 0.17, ty + 0.15, 2.580), MAT['polymer'], C_RCWS, axis='Z', verts=10))
    yaw_body = join_objects(yp, "ARK9_RCWS_YawBody", C_RCWS)
    set_parent(yaw_body, yaw)

    pitch = empty("RIG_RCWS_Pitch", (tx, ty, 2.280), C_CTRL, parent=yaw, size=0.18, kind='ARROWS')
    pitch["prop_rcws_pitch"] = 0.0
    ctrls['rcws_pitch'] = pitch
    gp = []
    # 多面体机匣 / 顶盖
    gb_prof = [(tx - 0.095, 2.322), (tx + 0.095, 2.322), (tx + 0.120, 2.355), (tx + 0.112, 2.430),
               (tx + 0.080, 2.460), (tx - 0.080, 2.460), (tx - 0.112, 2.430), (tx - 0.120, 2.355)]
    gp.append(loft_y_section("rcws_gun_body", gb_prof, 1.0, ty - 0.360, ty + 0.085, tx, 2.385,
                             MAT['gunmetal'], C_RCWS, front_scale=0.80, rear_scale=0.86, chamfer=0.050, bevel=0.018))
    gt_prof = [(tx - 0.090, 2.452), (tx + 0.090, 2.452), (tx + 0.062, 2.498), (tx - 0.062, 2.498)]
    gp.append(loft_y_section("rcws_gun_top", gt_prof, 1.0, ty - 0.265, ty + 0.030, tx, 2.475,
                             MAT['titan'], C_RCWS, front_scale=0.80, rear_scale=0.85, chamfer=0.050, bevel=0.016))
    # 30 mm 炮管 长 1.200，八角折面热护套 + 八角箍环
    gp.append(add_cyl("rcws_barrel", 0.026, 1.200, (tx, ty - 0.78, 2.385), MAT['gunmetal'], C_RCWS, axis='Y', verts=24, bevel=0.006, radius2=0.032))
    gp.append(add_cyl("rcws_shroud", 0.060, 0.460, (tx, ty - 0.35, 2.385), MAT['titan'], C_RCWS, axis='Y', verts=8, bevel=0.010))
    for yy in (-0.23, -0.35, -0.47):
        gp.append(add_cyl("rcws_shroud_collar", 0.070, 0.028, (tx, ty + yy, 2.385), MAT['gunmetal'], C_RCWS, axis='Y', verts=8, bevel=0.006))
    gp.append(add_cyl("rcws_muzzle", 0.050, 0.130, (tx, ty - 1.345, 2.385), MAT['gunmetal'], C_RCWS, axis='Y', verts=24, bevel=0.014))
    gp.append(add_cyl("rcws_muzzle_bore", 0.026, 0.014, (tx, ty - 1.415, 2.385), MAT['structure'], C_RCWS, axis='Y', verts=18))
    # 楔形弹药箱（外侧）
    am_prof = [(tx + 0.105, 2.300), (tx + 0.265, 2.300), (tx + 0.288, 2.345), (tx + 0.272, 2.440),
               (tx + 0.205, 2.478), (tx + 0.105, 2.470)]
    gp.append(loft_y_section("rcws_ammo", am_prof, 1.0, ty - 0.195, ty + 0.135, tx + 0.195, 2.385,
                             MAT['titan'], C_RCWS, front_scale=0.82, rear_scale=0.86, chamfer=0.050, bevel=0.018))
    gp.append(add_box("rcws_ammo_band", (0.155, 0.060, 0.016), (tx + 0.158, ty - 0.030, 2.480), MAT['orange'], C_RCWS, bevel=0.005))
    # 前部光电瞄准具（楔形多面罩）
    op_prof = [(tx - 0.230, 2.398), (tx - 0.108, 2.398), (tx - 0.094, 2.435), (tx - 0.112, 2.502),
               (tx - 0.165, 2.522), (tx - 0.212, 2.502), (tx - 0.238, 2.438)]
    gp.append(loft_y_section("rcws_optic", op_prof, 1.0, ty - 0.288, ty - 0.060, tx - 0.165, 2.458,
                             MAT['structure'], C_RCWS, front_scale=0.78, rear_scale=0.86, chamfer=0.045, bevel=0.016))
    gp.append(add_box("rcws_optic_lens", (0.066, 0.016, 0.052), (tx - 0.165, ty - 0.290, 2.462), MAT['glass'], C_RCWS, bevel=0.010))
    gp.append(add_box("rcws_optic_led", (0.038, 0.010, 0.012), (tx - 0.165, ty - 0.300, 2.488), MAT['cyan'], C_RCWS, bevel=0.003))
    gun = join_objects(gp, "ARK9_RCWS_Gun", C_RCWS)
    set_parent(gun, pitch)

# ----------------------------------------------------------------------------
# 综合桅杆 33_SensorMast
# ----------------------------------------------------------------------------
def build_mast(turret, ctrls):
    mx, my = -0.550, 0.550
    # 固定基座 Ø0.280 × 0.200
    bp = []
    bp.append(add_cyl("mast_plinth", 0.158, 0.052, (mx, my, 2.078), MAT['gunmetal'], C_MAST, axis='Z', verts=8, bevel=0.012))
    bp.append(add_cyl("mast_base", 0.140, 0.200, (mx, my, 2.200), MAT['titan'], C_MAST, axis='Z', verts=36, bevel=0.022))
    bp.append(add_cyl("mast_base_ring", 0.158, 0.036, (mx, my, 2.115), MAT['gunmetal'], C_MAST, axis='Z', verts=36, bevel=0.012))
    # 固定外筒（升降内筒从中滑出）
    bp.append(add_cyl("mast_sleeve", 0.106, 0.340, (mx, my, 2.270), MAT['titan'], C_MAST, axis='Z', verts=32, bevel=0.018))
    bp.append(add_cyl("mast_sleeve_top", 0.118, 0.040, (mx, my, 2.428), MAT['gunmetal'], C_MAST, axis='Z', verts=32, bevel=0.010))
    bp.append(add_cyl("mast_led_ring", 0.109, 0.026, (mx, my, 2.300), MAT['cyan'], C_MAST, axis='Z', verts=32, bevel=0.006))
    for k in range(6):
        a = 2 * math.pi * k / 6
        bp.append(add_cyl("mast_bolt", 0.018, 0.028, (mx + 0.122 * math.cos(a), my + 0.122 * math.sin(a), 2.118), MAT['structure'], C_MAST, axis='Z', verts=10, bevel=0.004))
    base = join_objects(bp, "ARK9_MAST_Base", C_MAST)
    set_parent(base, turret)

    lift = empty("RIG_Mast_Lift", (mx, my, 2.100), C_CTRL, parent=turret, size=0.20, kind='SINGLE_ARROW')
    lift["prop_mast_ext"] = 0.0
    ctrls['mast_lift'] = lift
    tp = []
    # 两级伸缩内筒：缩回时隐藏于固定外筒/炮塔内；举升 0.75 m 后仍与外筒、头部保持搭接
    tp.append(add_cyl("mast_seg1", 0.082, 0.860, (mx, my, 2.030), MAT['titan'], C_MAST, axis='Z', verts=28, bevel=0.016))
    tp.append(add_cyl("mast_seg2", 0.062, 0.720, (mx, my, 2.250), MAT['gunmetal'], C_MAST, axis='Z', verts=28, bevel=0.014))
    tp.append(add_cyl("mast_seg1_band", 0.086, 0.035, (mx, my, 2.405), MAT['gunmetal'], C_MAST, axis='Z', verts=28, bevel=0.008))
    # 护线槽
    tp.append(add_box("mast_cable_cover", (0.026, 0.020, 0.62), (mx + 0.082, my, 2.10), MAT['polymer'], C_MAST, bevel=0.007))
    tele = join_objects(tp, "ARK9_MAST_Telescope", C_MAST)
    set_parent(tele, lift)

    spin = empty("RIG_Mast_Spin", (mx, my, 2.510), C_CTRL, parent=lift, size=0.18, kind='CIRCLE')
    spin["prop_mast_spin"] = 0.0
    ctrls['mast_spin'] = spin
    hp = []
    # 多面体棱镜传感头：前额与顶部均带斜切削角，不再是方盒
    mh_prof = [(mx - 0.155, 2.392), (mx + 0.155, 2.392), (mx + 0.195, 2.450), (mx + 0.185, 2.560),
               (mx + 0.125, 2.630), (mx - 0.125, 2.630), (mx - 0.185, 2.560), (mx - 0.195, 2.450)]
    hp.append(loft_y_section("mast_head", mh_prof, 1.0, my - 0.152, my + 0.152, mx, 2.511,
                             MAT['titan'], C_MAST, front_scale=0.80, rear_scale=0.86,
                             chamfer=0.060, bevel=0.016, seg=1))
    hp.append(add_box("mast_head_base", (0.280, 0.230, 0.052), (mx, my, 2.372), MAT['gunmetal'], C_MAST, bevel=0.02))
    hp.append(add_polygon_plate("mast_head_face", [(-0.124, -0.095), (0.124, -0.095), (0.156, -0.049), (0.148, 0.039),
                                                   (0.100, 0.095), (-0.100, 0.095), (-0.148, 0.039), (-0.156, -0.049)],
                                0.024, (mx, my - 0.152, 2.511), (1, 0, 0), (0, 0, 1), MAT['structure'], C_MAST, bevel=0.010, seg=1))
    hp.append(add_box("mast_glass_bar", (0.215, 0.014, 0.052), (mx, my - 0.171, 2.538), MAT['glass'], C_MAST, bevel=0.008))
    hp.append(add_box("mast_front_led", (0.120, 0.012, 0.015), (mx, my - 0.173, 2.446), MAT['cyan'], C_MAST, bevel=0.004))
    # 主光电镜头
    hp.append(add_cyl("mast_lens_rim", 0.048, 0.032, (mx - 0.070, my - 0.170, 2.530), MAT['gunmetal'], C_MAST, axis='Y', verts=24, bevel=0.01))
    hp.append(add_cyl("mast_lens", 0.035, 0.014, (mx - 0.070, my - 0.190, 2.530), MAT['glass'], C_MAST, axis='Y', verts=24, bevel=0.004))
    hp.append(add_cyl("mast_lens_led", 0.015, 0.020, (mx + 0.048, my - 0.176, 2.542), MAT['cyan'], C_MAST, axis='Y', verts=16))
    # 两侧传感器舱（多面棱镜鼓，贴合侧壁不突兀）
    for sx in (-1, 1):
        hp.append(add_cyl("mast_side_pod", 0.050, 0.052, (mx + sx * 0.196, my + 0.025, 2.505), MAT['titan'], C_MAST, axis='X', verts=8, bevel=0.010))
        hp.append(add_cyl("mast_side_lens", 0.031, 0.014, (mx + sx * 0.225, my + 0.025, 2.505), MAT['glass'], C_MAST, axis='X', verts=20, bevel=0.004))
    # 顶部内嵌平板雷达（顶部削角，顶面不超过 2.650）
    hp.append(add_box("mast_top_plate", (0.230, 0.210, 0.026), (mx, my + 0.004, 2.637), MAT['radome'], C_MAST, bevel=0.010))
    hp.append(add_box("mast_top_strip", (0.165, 0.026, 0.010), (mx, my - 0.052, 2.645), MAT['cyan'], C_MAST, bevel=0.004))
    # 后部散热格栅
    hp.append(add_box("mast_rear_grille", (0.215, 0.038, 0.130), (mx, my + 0.156, 2.512), MAT['gunmetal'], C_MAST, bevel=0.014))
    for k in range(4):
        hp.append(add_box("mast_rear_slat", (0.185, 0.018, 0.016), (mx, my + 0.178, 2.470 + k * 0.028), MAT['structure'], C_MAST, bevel=0.004))
    head = join_objects(hp, "ARK9_MAST_Head", C_MAST)
    set_parent(head, spin)

# ----------------------------------------------------------------------------
# APS 与烟幕发射器 34_APS_Smoke
# ----------------------------------------------------------------------------
def build_aps_smoke(turret):
    for side, sgn in (('L', -1.0), ('R', 1.0)):
        # APS 2×2，中心 (±1.060, +0.100, 1.700)，筒口 Ø0.110
        ap = []
        ap.append(add_box("aps_housing", (0.150, 0.500, 0.460), (sgn * 1.115, 0.100, 1.700), MAT['titan'], C_APS, bevel=0.03))
        ap.append(add_box("aps_cover", (0.030, 0.420, 0.390), (sgn * 1.195, 0.100, 1.700), MAT['structure'], C_APS, bevel=0.018))
        d = Vector((sgn * 0.975, 0.0, 0.222)).normalized()
        q = d.to_track_quat('Z', 'Y'); eul = q.to_euler()
        for dy in (-0.105, 0.105):
            for dz in (-0.105, 0.105):
                yy, zz = 0.100 + dy, 1.700 + dz
                c0 = Vector((sgn * 1.135, yy, zz))
                ap.append(add_cyl("aps_tube", 0.055, 0.240, c0 + d * 0.085, MAT['gunmetal'], C_APS, axis='Z', rot=eul, verts=24, bevel=0.012))
                ap.append(add_cyl("aps_ring", 0.060, 0.030, c0 + d * 0.190, MAT['orange'], C_APS, axis='Z', rot=eul, verts=24, bevel=0.006))
                ap.append(add_cyl("aps_bore", 0.041, 0.014, c0 + d * 0.208, MAT['structure'], C_APS, axis='Z', rot=eul, verts=22))
        aps = join_objects(ap, f"ARK9_APS_{side}", C_APS)
        rotate_object_about(aps, (sgn * 1.085, 0.100, 1.690), 'Y', -sgn * math.radians(11))
        set_parent(aps, turret)

        # 烟幕发射器 6 管/侧（2×3），中心 (±0.930, +0.660, 1.820)
        sm = []
        sm.append(add_box("smoke_mount", (0.115, 0.480, 0.450), (sgn * 1.045, 0.660, 1.820), MAT['structure'], C_APS, bevel=0.026))
        sm.append(add_box("smoke_mount_plate", (0.030, 0.410, 0.380), (sgn * 1.105, 0.660, 1.820), MAT['titan'], C_APS, bevel=0.018))
        d = Vector((sgn * 0.805, -0.180, 0.565)).normalized()
        q = d.to_track_quat('Z', 'Y'); eul = q.to_euler()
        for col, yy in enumerate((0.510, 0.660, 0.810)):
            for row, zz in enumerate((1.740, 1.900)):
                base = Vector((sgn * 1.060, yy, zz))
                cen = base + d * 0.125
                sm.append(add_cyl("smoke_tube", 0.047, 0.300, cen, MAT['gunmetal'], C_APS, axis='Z', rot=eul, verts=22, bevel=0.010))
                sm.append(add_cyl("smoke_band", 0.050, 0.032, cen + d * 0.085, MAT['orange'], C_APS, axis='Z', rot=eul, verts=22, bevel=0.004))
                sm.append(add_cyl("smoke_bore", 0.034, 0.012, cen + d * 0.155, MAT['structure'], C_APS, axis='Z', rot=eul, verts=18))
        smoke = join_objects(sm, f"ARK9_SMOKE_{side}", C_APS)
        rotate_object_about(smoke, (sgn * 1.065, 0.660, 1.720), 'Y', -sgn * math.radians(15))
        set_parent(smoke, turret)

# ----------------------------------------------------------------------------
# 内构 40_Interior（隐藏于装甲内，可切换显示做剖视/检查）
# ----------------------------------------------------------------------------
def build_interior():
    # 自动装弹机
    parts = []
    parts.append(add_ring_tube("auto_ring", 0.850, 0.610, 0.120, (0, -0.100, 1.080), MAT['gunmetal'], C_INT, axis='Z', verts=48))
    parts.append(add_cyl("auto_hub", 0.230, 0.170, (0, -0.100, 1.080), MAT['structure'], C_INT, axis='Z', verts=32, bevel=0.02))
    for k in range(12):
        a = 2 * math.pi * k / 12
        xx = 0.730 * math.cos(a); yy = -0.100 + 0.730 * math.sin(a)
        parts.append(add_cyl("auto_round", 0.056, 0.520, (xx, yy, 1.150), MAT['titan'], C_INT, axis='Z', verts=18, bevel=0.012))
        parts.append(add_cyl("auto_round_band", 0.059, 0.036, (xx, yy, 1.390), MAT['orange'], C_INT, axis='Z', verts=18, bevel=0.004))
    auto = join_objects(parts, "ARK9_INT_Autoloader", C_INT)
    set_parent(auto, ARK9_ROOT)

    # 乘员舱 3 座椅：驾驶员 (-0.45,-2.45)、炮手 (+0.45,-2.45)、车长 (0,-1.85)
    seats = []
    for idx, (sx, sy) in enumerate(((-0.45, -2.45), (0.45, -2.45), (0.0, -1.85))):
        seats.append(add_box(f"seat_base_{idx}", (0.42, 0.44, 0.12), (sx, sy, 0.94), MAT['polymer'], C_INT, bevel=0.035))
        seats.append(add_box(f"seat_back_{idx}", (0.42, 0.10, 0.52), (sx, sy + 0.20, 1.20), MAT['polymer'], C_INT, rot=(math.radians(-8), 0, 0), bevel=0.035))
        seats.append(add_box(f"seat_head_{idx}", (0.24, 0.09, 0.15), (sx, sy + 0.24, 1.52), MAT['titan'], C_INT, bevel=0.025))
        seats.append(add_box(f"seat_frame_{idx}", (0.08, 0.30, 0.34), (sx, sy + 0.02, 0.68), MAT['structure'], C_INT, bevel=0.02))
    st = join_objects(seats, "ARK9_INT_CrewSeats", C_INT)
    set_parent(st, ARK9_ROOT)

    # 动力舱：电堆 + 电池包 + 双电机
    pp = []
    pp.append(add_box("int_reactor", (0.650, 0.950, 0.420), (-0.400, 1.750, 1.100), MAT['structure'], C_INT, bevel=0.04))
    pp.append(add_box("int_reactor_glow", (0.500, 0.040, 0.040), (-0.400, 1.265, 1.160), MAT['cyan'], C_INT, bevel=0.012))
    pp.append(add_box("int_battery", (0.640, 0.780, 0.300), (0.450, 1.650, 0.950), MAT['titan'], C_INT, bevel=0.035))
    pp.append(add_box("int_battery_top", (0.540, 0.640, 0.040), (0.450, 1.650, 1.120), MAT['gunmetal'], C_INT, bevel=0.018))
    for sx in (-0.520, 0.520):
        pp.append(add_cyl("int_motor", 0.160, 0.520, (sx, 2.560, 0.780), MAT['gunmetal'], C_INT, axis='Y', verts=32, bevel=0.025))
        pp.append(add_cyl("int_motor_cap", 0.105, 0.550, (sx, 2.560, 0.780), MAT['titan'], C_INT, axis='Y', verts=24, bevel=0.018))
    pw = join_objects(pp, "ARK9_INT_Powerpack", C_INT)
    set_parent(pw, ARK9_ROOT)

def build_turret_and_upper():
    ctrls = {}
    turret = empty("RIG_Turret_Yaw", TURRET_CENTER, C_CTRL, parent=ARK9_ROOT, size=0.5, kind='CIRCLE')
    turret["prop_turret_yaw"] = 0.0
    ctrls['turret'] = turret
    build_turret_shell(turret)
    build_turret_devices(turret)
    build_turret_hatches(turret, ctrls)
    build_bustle_and_drones(turret, ctrls)
    build_main_gun(turret, ctrls)
    build_rcws(turret, ctrls)
    build_mast(turret, ctrls)
    build_aps_smoke(turret)
    build_interior()
    return ctrls

def look_at(obj, target):
    d = Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()

def add_area_light(name, loc, target, energy, color, size, size_y=None):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.energy = energy
    ld.color = color
    ld.shape = 'RECTANGLE' if size_y else 'DISK'
    ld.size = size
    if size_y:
        ld.size_y = size_y
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    link_obj(ob, C_CAM)
    look_at(ob, target)
    return ob

def add_camera(name, loc, target, lens=50.0, ortho=None):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.sensor_width = 36.0
    if ortho:
        cd.type = 'ORTHO'
        cd.ortho_scale = ortho
    ob = bpy.data.objects.new(name, cd)
    ob.location = loc
    link_obj(ob, C_CAM)
    look_at(ob, target)
    return ob

def build_stage_and_lights():
    # 地面
    gm = make_material("ENV_Ground_DarkSlate", "#20262E", 0.0, 0.58, bump_scale=1.8,
                       bump_strength=0.22, rough_var=0.10, noise_detail=6.0)
    mesh = bpy.data.meshes.new("ENV_Ground")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=160.0)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(gm)
    ground = bpy.data.objects.new("ENV_Ground", mesh)
    ground.location = (0, 0, 0.0)
    link_obj(ground, C_STAGE)
    # 地面刻线：两条深色/橙色导向条，增强尺度感
    line_mat = make_material("ENV_Marking_Orange", "#B64A18", 0.0, 0.55, bump_strength=0.02, rough_var=0.05)
    line_mat2 = make_material("ENV_Marking_Light", "#6F7880", 0.0, 0.62, bump_strength=0.02, rough_var=0.05)
    for x in (-4.5, -4.2, 4.2, 4.5):
        m = add_box("ENV_Line", (0.035, 38.0, 0.012), (x, 0, 0.006), line_mat2 if abs(x) > 4.3 else line_mat, C_STAGE, bevel=0.002)
    # 世界环境
    world = bpy.data.worlds.new("ARK9_World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.028, 0.040, 0.062, 1.0)
    bg.inputs["Strength"].default_value = 0.45
    scene.world = world
    # 灯光
    add_area_light("LGT_Key_Cool", (-8.5, -10.0, 9.5), (0, -1.8, 1.2), 3600.0, (0.80, 0.90, 1.0), 8.0, 5.0)
    add_area_light("LGT_Fill_Warm", (9.0, -7.5, 5.0), (0, -2.0, 1.2), 1250.0, (1.0, 0.80, 0.62), 8.0)
    add_area_light("LGT_Rim_Blue", (3.5, 9.5, 7.5), (0, 0.5, 1.6), 3200.0, (0.55, 0.72, 1.0), 6.0, 4.0)
    add_area_light("LGT_Top_Soft", (0.0, -0.5, 11.0), (0, -1.0, 1.0), 1100.0, (0.9, 0.94, 1.0), 9.0)
    # 低角度暖色太阳轮廓光
    sd = bpy.data.lights.new("LGT_Sun_Warm", 'SUN')
    sd.energy = 1.6
    sd.color = (1.0, 0.72, 0.48)
    sd.angle = math.radians(8.0)
    so = bpy.data.objects.new("LGT_Sun_Warm", sd)
    so.location = (-10, -14, 8)
    link_obj(so, C_CAM)
    look_at(so, (0, -1.5, 1.2))
    # 相机
    cam_hero = add_camera("CAM_ARK9_Hero", (-9.2, -13.8, 5.2), (0.42, -2.35, 1.38), lens=55.0)
    cam_action = add_camera("CAM_ARK9_Action", (11.2, -12.8, 4.8), (-1.55, -2.25, 1.62), lens=46.0)
    cam_check = add_camera("CAM_ARK9_SideCheck", (0, 0, 40), (0, 0, 0), ortho=13.5)
    cam_check.rotation_euler = (0, 0, math.radians(90))
    cam_check.location = (0, -2.0, 20)
    cam_rear = add_camera("CAM_ARK9_RearCheck", (-7.0, 9.0, 4.2), (0, 0.8, 1.5), lens=48.0)
    scene.camera = cam_hero

def setup_drivers_and_animation(ctrls):
    def set_ui(obj, prop, val, mn, mx, desc, default=None):
        obj[prop] = val
        try:
            obj.id_properties_ui(prop).update(min=mn, max=mx, soft_min=mn, soft_max=mx,
                                              description=desc, default=val if default is None else default)
        except Exception as e:
            print("UI prop warn", obj.name, prop, e)

    def drive(obj, path, index, prop, expr):
        fc = obj.driver_add(path, index) if index is not None else obj.driver_add(path)
        drv = fc.driver
        drv.type = 'SCRIPTED'
        var = drv.variables.new()
        var.name = 'v'
        var.type = 'SINGLE_PROP'
        tgt = var.targets[0]
        tgt.id = obj
        tgt.data_path = f'["{prop}"]'
        drv.expression = expr

    def key(obj, prop, frame, val):
        obj[prop] = val
        obj.keyframe_insert(data_path=f'["{prop}"]', frame=frame)

    # ---- 炮塔 / 主炮 ----
    tur = ctrls['turret']
    set_ui(tur, "prop_turret_yaw", 0.0, -180.0, 180.0, "炮塔偏航角（度），绕 +Z；正值炮口转向 +X 车体右侧")
    drive(tur, 'rotation_euler', 2, "prop_turret_yaw", "radians(v)")

    gp = ctrls['gun_pitch']
    set_ui(gp, "prop_gun_pitch", 0.0, -10.0, 20.0, "主炮俯仰角（度）；负值压低，正值抬高")
    drive(gp, 'rotation_euler', 0, "prop_gun_pitch", "-radians(v)")

    rec = ctrls['gun_recoil']
    set_ui(rec, "prop_recoil", 0.0, 0.0, 1.0, "主炮后坐行程 0–1（1.0 = +Y 平移 0.320 m）")
    drive(rec, 'location', 1, "prop_recoil", "-0.850 + 0.320 * v")

    # ---- RCWS ----
    ry = ctrls['rcws_yaw']
    set_ui(ry, "prop_rcws_yaw", 0.0, -170.0, 170.0, "遥控武器站偏航角（度）")
    drive(ry, 'rotation_euler', 2, "prop_rcws_yaw", "radians(v)")
    rp = ctrls['rcws_pitch']
    set_ui(rp, "prop_rcws_pitch", 0.0, -15.0, 70.0, "遥控武器站俯仰角（度）；正值抬高")
    drive(rp, 'rotation_euler', 0, "prop_rcws_pitch", "-radians(v)")

    # ---- 综合桅杆 ----
    ml = ctrls['mast_lift']
    set_ui(ml, "prop_mast_ext", 0.0, 0.0, 1.0, "桅杆举升 0–1（1.0 = +Z 举升 0.750 m，头高 3.40 m）")
    drive(ml, 'location', 2, "prop_mast_ext", "2.100 + 0.750 * v")
    ms = ctrls['mast_spin']
    set_ui(ms, "prop_mast_spin", 0.0, -180.0, 180.0, "桅杆传感器头旋转角（度），绕竖轴")
    drive(ms, 'rotation_euler', 2, "prop_mast_spin", "radians(v)")

    # ---- 尾舱盖与无人机筒 ----
    bh = ctrls['bustle_hatch']
    set_ui(bh, "prop_hatch_open", 0.0, 0.0, 1.0, "尾舱盖开启 0–1（1.0 = 绕 X 轴向上升起 95°）")
    drive(bh, 'rotation_euler', 0, "prop_hatch_open", "-radians(95) * v")
    for i in range(1, 7):
        code = f"D{i:02d}"
        d = ctrls[f"drone_{code}"]
        set_ui(d, "prop_drone_ext", 0.0, 0.0, 1.0, f"无人机发射筒 {code} 弹出 0–1（1.0 = +Z 0.180 m）")
        drive(d, 'location', 2, "prop_drone_ext", "1.985 + 0.180 * v")

    # ---- 舱盖 ----
    for key_name, obj, deg in (("hatch_driver", ctrls.get("hatch_driver"), 75.0),
                               ("hatch_Cmd", ctrls.get("hatch_Cmd"), 75.0),
                               ("hatch_Gunner", ctrls.get("hatch_Gunner"), 75.0)):
        if obj is None:
            continue
        set_ui(obj, "prop_hatch_open", 0.0, 0.0, 1.0, f"舱盖开启 0–1（1.0 = 开启 {deg:.0f}°）")
        drive(obj, 'rotation_euler', 0, "prop_hatch_open", f"-radians({deg:.0f}) * v")

    # ---- 侧裙（每段独立铰接） ----
    for side in ('L', 'R'):
        sign = "+" if side == 'L' else "-"
        for i in range(1, 7):
            code = f"{side}_{i:02d}"
            sk = ctrls[f"skirt_{code}"]
            set_ui(sk, "prop_skirt_open", 0.0, 0.0, 1.0, f"侧裙 {code} 开启 0–1（1.0 = 外翻 70°）")
            drive(sk, 'rotation_euler', 1, "prop_skirt_open", f"{sign}radians(70) * v")

    # ---- 悬挂托架 ----
    for side in ('L', 'R'):
        for i in range(1, 8):
            code = f"{side}_{i:02d}"
            car = ctrls[f"susp_{code}"]
            set_ui(car, "prop_susp", 0.0, -1.0, 1.0, f"悬挂托架 {code} 行程 -1…+1（沿局部 Z 平移 ±0.150 m）")
            drive(car, 'location', 2, "prop_susp", "0.360 + 0.150 * v")

    # ---- 车轮 / 主动轮 / 诱导轮 / 托带轮 滚转 ----
    def wheel_driver(obj):
        set_ui(obj, "prop_roll_deg", 0.0, -720.0, 720.0, "车轮滚转角（度），绕局部 X 正向为向前滚动")
        drive(obj, 'rotation_euler', 0, "prop_roll_deg", "radians(v)")

    for side in ('L', 'R'):
        for i in range(1, 8):
            obj = bpy.data.objects.get(f"ARK9_WHEEL_{side}_{i:02d}")
            if obj:
                wheel_driver(obj)
        for nm in (f"sprocket_{side}", f"idler_{side}"):
            wheel_driver(ctrls[nm])
        for j in range(1, 5):
            wheel_driver(ctrls[f"roller_{side}_{j:02d}"])

    # ---- 时间轴演示：帧 1 = POSE_A 基准；帧 84 = 全系统展开姿态；帧 90 = 后坐峰值 ----
    # 姿态键：先为所有属性打帧 1 = 0
    prop_objs = []
    for obj in ctrls.values():
        if obj is None:
            continue
        for k in obj.keys():
            if k.startswith("prop_"):
                prop_objs.append((obj, k))
    for obj in bpy.data.objects:
        if obj.name.startswith("ARK9_WHEEL_"):
            prop_objs.append((obj, "prop_roll_deg"))
    for obj, prop in prop_objs:
        key(obj, prop, 1, 0.0)

    # 帧 84 动作姿态
    act = {
        ("turret", "prop_turret_yaw"): -30.0,
        ("gun_pitch", "prop_gun_pitch"): 14.0,
        ("rcws_yaw", "prop_rcws_yaw"): 58.0,
        ("rcws_pitch", "prop_rcws_pitch"): 26.0,
        ("mast_lift", "prop_mast_ext"): 1.0,
        ("mast_spin", "prop_mast_spin"): 32.0,
        ("bustle_hatch", "prop_hatch_open"): 1.0,
        ("hatch_driver", "prop_hatch_open"): 0.45,
        ("skirt_L_01", "prop_skirt_open"): 0.62,
        ("skirt_R_01", "prop_skirt_open"): 0.62,
        ("skirt_L_06", "prop_skirt_open"): 0.62,
        ("skirt_R_06", "prop_skirt_open"): 0.62,
        ("susp_R_02", "prop_susp"): 0.34,
        ("susp_R_03", "prop_susp"): -0.30,
        ("susp_R_05", "prop_susp"): 0.38,
        ("susp_R_06", "prop_susp"): -0.24,
        ("susp_L_02", "prop_susp"): -0.26,
        ("susp_L_04", "prop_susp"): 0.30,
        ("susp_L_06", "prop_susp"): 0.22,
    }
    for i in range(1, 7):
        act[("drone_D%02d" % i, "prop_drone_ext")] = 0.95
    for (kname, prop), val in act.items():
        obj = ctrls.get(kname)
        if obj is not None:
            key(obj, prop, 84, val)
            key(obj, prop, 120, val)
    # 后坐：84 为 0，90 达峰值 1.0，98 回位 0.25，106 归零，120 保持
    key(rec, "prop_recoil", 84, 0.0)
    key(rec, "prop_recoil", 90, 1.0)
    key(rec, "prop_recoil", 98, 0.25)
    key(rec, "prop_recoil", 106, 0.0)
    key(rec, "prop_recoil", 120, 0.0)
    # 车轮滚转：整段 360° 缓慢滚转演示
    roll_objs = [o for o, p in prop_objs if p == "prop_roll_deg"]
    for obj in roll_objs:
        key(obj, "prop_roll_deg", 120, 360.0)

    # 时间轴标记
    scene.timeline_markers.new("POSE_A_NEUTRAL", frame=1)
    scene.timeline_markers.new("POSE_C_ALL_SYSTEMS", frame=84)
    scene.timeline_markers.new("RECOIL_PEAK", frame=90)
    scene.frame_set(1)
    bpy.context.view_layer.update()

    # ---- 写入说明文本块 ----
    txt = bpy.data.texts.new("README_ARK9_RIG")
    txt.write("""ARK-9「棱镜」Blender 可动绑定说明
=====================================
坐标系：1 BU = 1 m；-Y 向前，+X 车体右侧，+Z 向上。

【时间轴演示】
  帧 1   : POSE_A 基准姿态（全部控制器为 0）
  帧 84  : 全系统展开姿态（炮塔 -30°、主炮 +14°、RCWS 转动/抬起、
           桅杆举升 0.75 m、尾舱盖 95°、6 枚无人机筒升起 0.171 m、
           前后侧裙外翻 43.4°、悬挂交错伸缩）
  帧 90  : 主炮后坐峰值（+Y 0.32 m）
  帧 120 : 保持姿态，车轮完成 360° 滚转演示

【手动控制】
  在 00_CTRL 集合中选择对应空物体，在 3D 视图 N 面板 > Item >
  Properties 中调整 prop_* 自定义属性；所有动作由驱动器实时更新。
  也可直接编辑 prop_* 后按 I 插入关键帧。

  RIG_Turret_Yaw.prop_turret_yaw      -180…+180°（绕 Z，正值向 +X）
  RIG_Gun_Pitch.prop_gun_pitch        -10…+20°（+ 抬高）
  RIG_Gun_Recoil.prop_recoil          0…1（1 = +Y 0.320 m）
  RIG_RCWS_Yaw.prop_rcws_yaw          -170…+170°
  RIG_RCWS_Pitch.prop_rcws_pitch      -15…+70°
  RIG_Mast_Lift.prop_mast_ext         0…1（1 = +Z 0.750 m）
  RIG_Mast_Spin.prop_mast_spin        -180…+180°
  RIG_Bustle_Hatch.prop_hatch_open    0…1（1 = 95° 上掀）
  RIG_Hatch_Driver / Cmd / Gunner     0…1（1 = 75° 上掀）
  RIG_Drone_D01…D06.prop_drone_ext    0…1（1 = +Z 0.180 m）
  RIG_Skirt_L/R_01…06.prop_skirt_open 0…1（1 = 70° 外翻）
  RIG_Susp_Carrier_L/R_01…07.prop_susp -1…+1（±0.150 m）
  RIG_Sprocket / Idler / Roller / ARK9_WHEEL_*.prop_roll_deg  滚转角（°）

【PBR 贴图】
  8 个主材质（陶瓷甲/钛灰甲/枪钢/结构钢/橙漆/履带橡胶/线缆聚合物/雷达罩）
  使用 2 m × 2 m 无缝平铺 PBR 贴图：BaseColor、Normal(OpenGL +Y)、Roughness、
  Metallic、AO（BaseColor×AO 相乘）；全部经 UVMap 采样并已打包进本 .blend。
  贴图源文件与生成脚本在 ../textures/；1 UV unit = 2 m，米制盒式投影。
  光学玻璃与发光件保持程序化着色，不使用 PBR 贴图。

【履带闭合说明】
  说明书的 74 节 × 0.152 m 与 7.0 m 车体节圆周长存在几何冲突；
  本模型保留 74 节/侧，按实际闭环长度自动计算节距（约 0.19 m），
  保证履带连续闭合；轮系、悬挂、诱导齿与履带板仍按说明书拓扑。

【集合结构】
  00_CTRL 10_Hull 20_RunningGear_L 21_RunningGear_R 30_Turret 31_MainGun
  32_RCWS 33_SensorMast 34_APS_Smoke 35_DroneBay 40_Interior
  50_Drones_Action 90_Cameras_Lights 95_Stage 99_Export_Temp
""")

def main():
    rig_driver = build_hull()
    skirt_ctrls = build_skirts()
    rg_ctrls = build_running_gear()
    upper_ctrls = build_turret_and_upper()
    build_stage_and_lights()
    # PBR 贴图配套：曲线附件转网格 + 全模型米制盒式投影 UV（2 m/周期）
    convert_model_curves_to_mesh()
    add_metric_box_uvs(UV_TILE_M)
    all_ctrls = {**rg_ctrls, **skirt_ctrls, **(upper_ctrls or {})}
    all_ctrls['hatch_driver'] = rig_driver
    setup_drivers_and_animation(all_ctrls)
    # 保存主工程
    scene.camera = bpy.data.objects.get("CAM_ARK9_Hero") or scene.camera
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH, compress=True)
    print("BUILD_OK objects:", len(bpy.data.objects), "saved:", BLEND_PATH)
    if os.environ.get("ARK9_PREVIEW") == "1":
        scene.render.resolution_x = 1100
        scene.render.resolution_y = 619
        scene.cycles.samples = 24
        scene.frame_set(1)
        scene.camera = bpy.data.objects.get("CAM_ARK9_Hero") or scene.camera
        scene.render.filepath = os.path.join(PREVIEW_DIR, "preview_hero.png")
        bpy.ops.render.render(write_still=True)
        print("PREVIEW_DONE", scene.render.filepath)
        scene.frame_set(90)
        scene.camera = bpy.data.objects.get("CAM_ARK9_Action") or scene.camera
        scene.render.filepath = os.path.join(PREVIEW_DIR, "preview_action.png")
        bpy.ops.render.render(write_still=True)
        print("PREVIEW_DONE", scene.render.filepath)
        scene.frame_set(1)
        scene.camera = bpy.data.objects.get("CAM_ARK9_Hero") or scene.camera

if __name__ == "__main__":
    main()