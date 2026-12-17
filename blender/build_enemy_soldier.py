"""Build enemy infantry GLB: Grab3D CC0 realistic high-poly soldier (279k tris, 2K PBR,
24-bone humanoid rig) + Mixamo rifle animations retargeted onto it.

Source character: blender/assets/soldier-rigged.glb (CC0 1.0, grab3d.com)
Animation source: D:\\sgames\\animation-ai\\mixamo\\*.fbx (Mixamo 65-bone rig, rifle clips)

Retarget method: world-space rotation delta per mapped humanoid bone:
  D(t) = R_src_pose_world(t) * R_src_rest_world^-1
  R_dst_desired_world(t) = D(t) * R_dst_rest_world
then converted to target local pose quaternion via rest hierarchy. Hips keep only vertical
root displacement (horizontal root motion stripped so game code drives world position).

Output: web/public/models/enemy_soldier.glb
  clips: Idle(6s) / Walk(2.87s) / Run(1.57s) / Aim(4s) / Fire(2.07s) / Death(2.4s), 30 fps

Run: D:\\blender\\blender.exe -b --factory-startup --python blender\\build_enemy_soldier.py
"""
import bpy
import math
import os
from mathutils import Matrix, Quaternion, Vector

MIXAMO = r"D:\sgames\animation-ai\mixamo"
GLB_SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "soldier-rigged.glb")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "public", "models", "enemy_soldier.glb")
GLB_SRC = os.path.normpath(GLB_SRC)
OUT = os.path.normpath(OUT)

# 减面目标（三角面）：源模型 27.9 万面 / 171k 顶点（未压缩顶点属性 ≈12.3MB）。
# Toy 整包上限 50MB，且 B 站 App 移动端 WebView 要同时渲染 9 名步兵；
# 68k 面 ≈ 0.25 比例，保留写实轮廓/UV/骨骼权重（顶点组插值），导出体积降到 ~4MB。
DECIMATE_TO_TRIS = 68000

CLIPS = [
    # (track / clip name, Mixamo FBX, seconds to keep, loop)
    ("Idle", "Rifle Idle.fbx", 6.0, True),
    ("Walk", "Walk With Rifle.fbx", 2.87, True),
    ("Run", "Rifle Run.fbx", 1.57, True),
    ("Aim", "Rifle Aiming Idle.fbx", 4.0, True),
    ("Fire", "Firing Rifle.fbx", 2.07, False),
    ("Death", "Rifle Death.fbx", 2.4, False),
]

# Mixamo source bone -> target humanoid bone
BONE_MAP = [
    ("mixamorig:Hips", "Hips"),
    ("mixamorig:Spine", "Spine02"),
    ("mixamorig:Spine1", "Spine01"),
    ("mixamorig:Spine2", "Spine"),
    ("mixamorig:Neck", "neck"),
    ("mixamorig:Head", "Head"),
    ("mixamorig:LeftShoulder", "LeftShoulder"),
    ("mixamorig:LeftArm", "LeftArm"),
    ("mixamorig:LeftForeArm", "LeftForeArm"),
    ("mixamorig:LeftHand", "LeftHand"),
    ("mixamorig:RightShoulder", "RightShoulder"),
    ("mixamorig:RightArm", "RightArm"),
    ("mixamorig:RightForeArm", "RightForeArm"),
    ("mixamorig:RightHand", "RightHand"),
    ("mixamorig:LeftUpLeg", "LeftUpLeg"),
    ("mixamorig:LeftLeg", "LeftLeg"),
    ("mixamorig:LeftFoot", "LeftFoot"),
    ("mixamorig:LeftToeBase", "LeftToeBase"),
    ("mixamorig:RightUpLeg", "RightUpLeg"),
    ("mixamorig:RightLeg", "RightLeg"),
    ("mixamorig:RightFoot", "RightFoot"),
    ("mixamorig:RightToeBase", "RightToeBase"),
]
SRC_HIPS = "mixamorig:Hips"
DST_HIPS = "Hips"


def import_fbx(path):
    before_obj = set(bpy.data.objects)
    before_act = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path)
    new_objs = [o for o in bpy.data.objects if o not in before_obj]
    new_acts = [a for a in bpy.data.actions if a not in before_act]
    return new_objs, new_acts


def set_action(arm, act):
    ad = arm.animation_data
    if ad is None:
        ad = arm.animation_data_create()
    ad.action = act
    if act is not None and hasattr(act, "slots") and len(act.slots) > 0:
        try:
            ad.action_slot = act.slots[0]
        except Exception as exc:  # noqa: BLE001
            print("slot warn", exc)


def bone_depth(b):
    d = 0
    p = b.parent
    while p is not None:
        d += 1
        p = p.parent
    return d


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1.0

    # ---- 1. Target realistic high-poly soldier ----
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=GLB_SRC)
    tgt_objs = [o for o in bpy.data.objects if o not in before]
    tarm = next(o for o in tgt_objs if o.type == "ARMATURE")
    tarm.name = "SoldierRig"
    tarm.data.name = "SoldierRigData"
    for o in tgt_objs:
        if o.type == "MESH":
            if o.name.startswith("Icosphere") or len(o.data.materials) == 0:
                print("DROP helper mesh", o.name)
                bpy.data.objects.remove(o, do_unlink=True)
            else:
                o.name = "SoldierBody"
                o.data.name = "SoldierBodyMesh"
    # Remove GLB's native actions (walk/run) — we bake unified clip set ourselves
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    print("TARGET", tarm.name, "bones", len(tarm.data.bones), "scale", tuple(round(v, 4) for v in tarm.scale))

    # ---- 1b. 减面：Decimate(COLLAPSE) 放在 Armature 之前应用，保留 UV 与骨骼权重 ----
    body = bpy.data.objects.get("SoldierBody")
    if body is not None and DECIMATE_TO_TRIS > 0:
        before_tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
        before_verts = len(body.data.vertices)
        if before_tris > DECIMATE_TO_TRIS:
            ratio = DECIMATE_TO_TRIS / float(before_tris)
            bpy.ops.object.select_all(action="DESELECT")
            bpy.context.view_layer.objects.active = body
            body.select_set(True)
            mod = body.modifiers.new(name="ToyDecimate", type="DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            # 新修改器默认追加在 Armature 之后，先移到索引 0 再应用
            while body.modifiers[0] != mod:
                bpy.ops.object.modifier_move_up(modifier=mod.name)
            bpy.ops.object.modifier_apply(modifier=mod.name)
            # 限制每顶点 ≤4 骨骼权重并归一化（匹配 JOINTS_0/WEIGHTS_0 单组）
            bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
            bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
            after_tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
            print("DECIMATE_DONE tris %d -> %d (ratio %.3f) verts %d -> %d vgroups %d" % (
                before_tris, after_tris, ratio, before_verts, len(body.data.vertices), len(body.vertex_groups)))

    tgt_bone = {b.name: b for b in tarm.data.bones}
    mapped = [(s, d) for s, d in BONE_MAP if tgt_bone.get(d) is not None]
    mapped.sort(key=lambda sd: bone_depth(tgt_bone[sd[1]]))
    mapped_dst = {d for _, d in mapped}
    for d in mapped_dst:
        p = tgt_bone[d].parent
        if p is not None and p.name not in mapped_dst:
            print("WARN parent not mapped", d, "->", p.name)

    # Target rest data (armature-space rotations & world rotations)
    t_world = tarm.matrix_world.copy()
    t_world_rot = t_world.to_quaternion()
    t_world_rot_inv = t_world_rot.inverted()
    t_rest_arm_rot = {d: tgt_bone[d].matrix_local.to_quaternion() for _, d in mapped}
    t_rest_world_rot = {d: t_world_rot @ t_rest_arm_rot[d] for _, d in mapped}
    hips_rest_arm = tgt_bone[DST_HIPS].matrix_local.translation.copy()
    hips_rest_world = t_world @ hips_rest_arm
    print("TARGET hips rest world", tuple(round(v, 3) for v in hips_rest_world))

    # Reset target pose
    for pb in tarm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
        pb.location = Vector((0, 0, 0))

    # ---- 2. Import Mixamo base FBX (gives 65-bone source armature) ----
    src_objs, base_acts = import_fbx(os.path.join(MIXAMO, CLIPS[0][1]))
    scene.render.fps = 30
    scene.render.fps_base = 1.0
    sarm = next(o for o in src_objs if o.type == "ARMATURE")
    sarm.name = "MixamoSrc"
    s_world = sarm.matrix_world.copy()
    src_bones = {b.name: b for b in sarm.data.bones}
    mapped_src = [(s, d) for s, d in mapped if src_bones.get(s) is not None]
    for s, d in mapped:
        if src_bones.get(s) is None:
            print("WARN missing src bone", s)
    s_rest_world_rot = {s: (s_world @ src_bones[s].matrix_local).to_quaternion() for s, _ in mapped_src}
    src_hips_rest_world = s_world @ src_bones[SRC_HIPS].matrix_local.translation
    print("SRC hips rest world", tuple(round(v, 3) for v in src_hips_rest_world))
    z_ratio = (hips_rest_world.z / src_hips_rest_world.z) if abs(src_hips_rest_world.z) > 1e-4 else 0.93

    # Base action (Idle) and extra clips
    src_actions = {}
    src_actions["Idle"] = base_acts[0]
    for clip_name, fn, _max_s, _loop in CLIPS[1:]:
        path = os.path.join(MIXAMO, fn)
        objs, acts = import_fbx(path)
        scene.render.fps = 30
        scene.render.fps_base = 1.0
        if not acts:
            print("NO ACTION", fn)
            continue
        src_actions[clip_name] = acts[0]
        for o in objs:
            # keep armature referenced only implicitly; remove extra objects
            if o is not sarm:
                bpy.data.objects.remove(o, do_unlink=True)
    for name, a in src_actions.items():
        f0, f1 = a.frame_range
        print("SRC ACT", name, a.name, "frames", round(f0, 1), round(f1, 1), "slots", len(a.slots) if hasattr(a, "slots") else "?")

    # ---- 3. Bake retargeted actions onto target ----
    tad = tarm.animation_data_create()
    for tr in list(tad.nla_tracks):
        tad.nla_tracks.remove(tr)
    baked = []
    eps = 1e-6

    for clip_name, fn, max_s, loop in CLIPS:
        act_src = src_actions.get(clip_name)
        if act_src is None:
            continue
        tad.action = None
        # reset pose
        for pb in tarm.pose.bones:
            pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
            pb.location = Vector((0, 0, 0))

        act = bpy.data.actions.new(clip_name)
        tad.action = act
        if hasattr(act, "slots"):
            try:
                slot = act.slots.new(id_type="OBJECT", name=tarm.name)
                tad.action_slot = slot
            except Exception as exc:  # noqa: BLE001
                print("new slot warn", exc)

        set_action(sarm, act_src)
        f0, f1 = act_src.frame_range
        total_dur = min(max_s, (f1 - f0) / 30.0)
        n_frames = int(round(total_dur * 30.0))  # number of intervals
        prev_q = {}
        last_apply = {}
        for i in range(n_frames + 1):
            sf = f0 + (f1 - f0) * (i / float(n_frames)) if n_frames > 0 else f0
            sf_int = int(math.floor(sf))
            scene.frame_set(sf_int)
            bpy.context.view_layer.update()
            # source world rot per mapped bone
            D = {}
            src_pose_world = {}
            for s, d in mapped_src:
                pb = sarm.pose.bones[s]
                qpose = (s_world @ pb.matrix).to_quaternion()
                src_pose_world[s] = qpose
                D[d] = qpose @ s_rest_world_rot[s].inverted()
                D[d].normalize()
            # hips vertical displacement (strip horizontal root motion)
            pb_s_h = sarm.pose.bones[SRC_HIPS]
            hips_w = s_world @ pb_s_h.matrix.translation
            dz = (hips_w.z - src_hips_rest_world.z) * z_ratio
            desired_arm_head = hips_rest_arm + Vector((0.0, 0.0, dz * 100.0))  # armature units are cm
            loc_local = t_rest_arm_rot[DST_HIPS].inverted() @ (desired_arm_head - hips_rest_arm)

            # apply mapped bones in hierarchy order
            pose_arm_des = {}
            for s, d in mapped:
                pb = tarm.pose.bones[d]
                q_des_world = D[d] @ t_rest_world_rot[d]
                q_des_arm = t_world_rot_inv @ q_des_world
                q_des_arm.normalize()
                pose_arm_des[d] = q_des_arm
                parent = tgt_bone[d].parent
                if parent is not None and parent.name in pose_arm_des:
                    q_par_arm = pose_arm_des[parent.name]
                    q_rest_local = t_rest_arm_rot[parent.name].inverted() @ t_rest_arm_rot[d]
                elif parent is not None:
                    q_par_arm = t_rest_arm_rot[parent.name] if parent.name in t_rest_arm_rot else (t_world_rot_inv @ (t_world_rot @ parent.matrix_local.to_quaternion()))
                    q_rest_local = parent.matrix_local.to_quaternion().inverted() @ tgt_bone[d].matrix_local.to_quaternion()
                else:
                    q_par_arm = Quaternion((1, 0, 0, 0))
                    q_rest_local = t_rest_arm_rot[d]
                q_pose_without_basis = q_par_arm @ q_rest_local
                q_basis = q_pose_without_basis.inverted() @ q_des_arm
                q_basis.normalize()
                old = prev_q.get(d)
                if old is not None and old.dot(q_basis) < 0:
                    q_basis.negate()
                prev_q[d] = q_basis.copy()
                pb.rotation_quaternion = q_basis
                if d == DST_HIPS:
                    pb.location = loc_local
            fr = 1 + i
            for d in mapped_dst:
                pb = tarm.pose.bones[d]
                pb.keyframe_insert(data_path="rotation_quaternion", frame=fr)
                if d == DST_HIPS:
                    pb.keyframe_insert(data_path="location", frame=fr)
            last_apply[clip_name] = fr
        print("BAKED", clip_name, "frames", 1, "->", 1 + n_frames, "dur", round(n_frames / 30.0, 2))
        baked.append((clip_name, act, n_frames))

    # ---- 4. Build NLA tracks (one per clip) for export ----
    tad.action = None
    for clip_name, act, n_frames in baked:
        tr = tad.nla_tracks.new()
        tr.name = clip_name
        strip = tr.strips.new(clip_name, 1, act)
        strip.name = clip_name
        strip.action_frame_start = 1
        strip.action_frame_end = 1 + n_frames
        strip.frame_start = 1
        strip.frame_end = 1 + n_frames
        strip.scale = 1.0
        if hasattr(strip, "action_slot") and hasattr(act, "slots") and len(act.slots) > 0:
            try:
                strip.action_slot = act.slots[0]
            except Exception as exc:  # noqa: BLE001
                print("strip slot warn", exc)
        tr.mute = True

    # Clean leftover actions (source Mixamo / unused)
    keep = {act for _, act, _ in baked}
    for a in list(bpy.data.actions):
        if a not in keep:
            bpy.data.actions.remove(a)
    # Remove source armature + any helper objects so only target remains
    for o in list(bpy.data.objects):
        if o is not tarm and o.name != "SoldierBody":
            bpy.data.objects.remove(o, do_unlink=True)

    # Reset pose for export
    for pb in tarm.pose.bones:
        pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
        pb.location = Vector((0, 0, 0))
    scene.render.fps = 30
    scene.render.fps_base = 1.0
    scene.frame_start = 1
    scene.frame_set(1)
    bpy.context.view_layer.update()

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_frame_step=1,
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