"""v13：由 enemy_soldier.glb（68k 三角形、24 骨骼、6 段 Mixamo 动作）派生 LOD1 步兵低模。

做法：导入 → Decimate(COLLAPSE) 应用到 Armature 之前（保留 UV / 法线 / 骨骼权重）→
限制每顶点 ≤4 骨骼权重并归一化 → 删除全部动作 / NLA → 只导出静态蒙皮网格（同骨架、同绑定姿态）。

输出：web/public/models/enemy_soldier_lod1.glb（无动画；运行时绑定到 LOD0 的 Skeleton 上共用骨骼动画）

运行：D:\\blender\\blender.exe -b --factory-startup --python blender\\build_soldier_lod.py
"""
import os
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(HERE, "..", "web", "public", "models", "enemy_soldier.glb"))
OUT = os.path.normpath(os.path.join(HERE, "..", "web", "public", "models", "enemy_soldier_lod1.glb"))
# LOD1 目标三角形数：约 L0（68k）的 12.5%；180 m+ 距离下屏占高 < 26 px，轮廓/姿态完全可辨
TARGET_TRIS = 8500


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=SRC)
    new_objs = [o for o in bpy.data.objects if o not in before]
    arms = [o for o in new_objs if o.type == "ARMATURE"]
    meshes = [o for o in new_objs if o.type == "MESH"]
    print("IMPORTED objects", len(new_objs), "armatures", len(arms), "meshes", len(meshes))
    for o in new_objs:
        print("  ", o.name, o.type, "parent", o.parent.name if o.parent else None, "scale", tuple(round(v, 4) for v in o.scale))

    # 去掉辅助网格（Icosphere 等无权重物体）与材质：LOD1 运行时直接复用 LOD0 的 2K PBR 材质（贴图不重复占显存）
    for o in list(meshes):
        if o.name.startswith("Icosphere"):
            bpy.data.objects.remove(o, do_unlink=True)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for body in meshes:
        body.data.materials.clear()

    for body in meshes:
        before_tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
        if before_tris <= TARGET_TRIS:
            print("SKIP decimate", body.name, before_tris)
            continue
        ratio = TARGET_TRIS / float(before_tris)
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = body
        body.select_set(True)
        mod = body.modifiers.new(name="LodDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        while body.modifiers[0] != mod:
            bpy.ops.object.modifier_move_up(modifier=mod.name)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
        after_tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
        print("DECIMATE", body.name, before_tris, "->", after_tris, "verts ->", len(body.data.vertices), "vgroups", len(body.vertex_groups))

    # 删除全部动作与 NLA（LOD1 不带动画；运行时由 LOD0 AnimationMixer 驱动同一套骨骼）
    for arm in arms:
        ad = arm.animation_data
        if ad is not None:
            for tr in list(ad.nla_tracks):
                ad.nla_tracks.remove(tr)
            ad.action = None
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)

    # 复位姿态后导出
    for arm in arms:
        for pb in arm.pose.bones:
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = (1, 0, 0, 0)
            pb.location = (0, 0, 0)
    bpy.context.view_layer.update()

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_skins=True,
        export_def_bones=False,
        export_morph=False,
        export_cameras=False,
        export_lights=False,
        export_image_format="AUTO",
    )
    print("EXPORTED", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()