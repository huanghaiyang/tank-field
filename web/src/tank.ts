import * as THREE from 'three';
import { collectMeshesExcluding, mergeMeshesByMaterial } from './tank_opt';
import { groundAt } from './terrain';

/** ARK-9 车辆运动学 + 可动部件绑定：车体行进/转向、轮系/履带、炮塔/火炮、后坐、姿态展开。 */

interface TrackSlot {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
}

interface TrackInstEntry {
  link: number;
  child: THREE.Matrix4;
}

interface TrackInstGroup {
  inst: THREE.InstancedMesh;
  entries: TrackInstEntry[];
}

interface TrackData {
  objs: THREE.Object3D[];
  slots: TrackSlot[];
  pitch: number;
  insts?: TrackInstGroup[];
}

interface CarrierEntry {
  obj: THREE.Object3D;
  base: THREE.Vector3;
  side: 'L' | 'R';
  idx: number;
}

interface SkirtEntry {
  obj: THREE.Object3D;
  baseQuat: THREE.Quaternion;
  side: 'L' | 'R';
  idx: number;
}

export interface DriveInput {
  /** -1 后退 … +1 前进 */
  throttle: number;
  /** -1 左转 … +1 右转 */
  steer: number;
  /** -1 炮塔左旋 … +1 右旋（手动微调） */
  manualTurret: number;
  /** -1 压低 … +1 抬高 */
  manualElev: number;
}

export interface MuzzleState {
  origin: THREE.Vector3;
  dir: THREE.Vector3;
}

export interface TankRigOptions {
  /** 敌方 LOD 模式：合并全部静态/履带/轮系为少量大网格，仅保留炮塔/火炮/后坐可动 */
  simple?: boolean;
  /** 是否启用软体天线（默认 simple=false 时启用） */
  softAntenna?: boolean;
}

const MAX_FWD = 6.2;
const MAX_REV = 3.4;
const TRACK_HALF = 0.9;
const RECOIL_STROKE = 0.32;
const ELEV_MIN = -8 * Math.PI / 180;
const ELEV_MAX = 22 * Math.PI / 180;

const _aimLocal = new THREE.Vector3();
const _rcwsLocal = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _instMat = new THREE.Matrix4();

function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export class TankRig {
  readonly root = new THREE.Group();
  readonly simple: boolean;

  private trackL!: TrackData;
  private trackR!: TrackData;
  private trackPhaseL = 0;
  private trackPhaseR = 0;

  private turretYaw!: THREE.Object3D;
  private gunPitch!: THREE.Object3D;
  private gunRecoil!: THREE.Object3D;
  private rcwsYaw: THREE.Object3D | null = null;
  private rcwsPitch: THREE.Object3D | null = null;
  private rcwsGun: THREE.Object3D | null = null;
  private mastLift: THREE.Object3D | null = null;
  private mastSpin: THREE.Object3D | null = null;
  private bustleHatch: THREE.Object3D | null = null;
  private mastBaseY = 0;
  private bustleBaseQuat = new THREE.Quaternion();

  private wheels: Array<{ obj: THREE.Object3D; side: 'L' | 'R'; radius: number }> = [];
  private sprockets: Array<{ obj: THREE.Object3D; side: 'L' | 'R' }> = [];
  private idlers: Array<{ obj: THREE.Object3D; side: 'L' | 'R' }> = [];
  private rollers: Array<{ obj: THREE.Object3D; side: 'L' | 'R' }> = [];
  private carriers: CarrierEntry[] = [];
  private skirts: SkirtEntry[] = [];

  private recoilBase = new THREE.Vector3();
  private muzzleMarker = new THREE.Object3D();
  private rcwsMarker = new THREE.Object3D();

  // 软体天线（顶点弹簧-阻尼弯曲）
  private antennas: Array<{
    mesh: THREE.Mesh;
    orig: Float32Array;
    yMin: number;
    yMax: number;
    side: 'L' | 'R';
  }> = [];
  private antennaTips: Array<{ obj: THREE.Object3D; base: THREE.Vector3; side: 'L' | 'R' }> = [];
  private antBend = { x: 0, z: 0, vx: 0, vz: 0 };
  private prevSpeed = 0;
  private prevYawRate = 0;
  private antTime = 0;
  private antNormalTick = 0;

  /** RCWS 自动索敌目标（世界坐标）。由主程序/战术系统设置 */
  rcwsTarget: THREE.Vector3 | null = null;
  rcwsHasTarget = false;
  readonly rcwsAngles = { yaw: 0, pitch: 0 };

  // 运动状态
  pos = new THREE.Vector3(0, 0, 0);
  yaw = 0;
  speed = 0;
  yawRate = 0;
  odometer = 0;
  time = 0;
  /** 关卡边界（沙漠关卡把车体限制在平坦战斗走廊内，避免驶出地形平整区）；null 表示默认 ±950 */
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number } | null = null;

  // 炮塔/火炮
  turretYawAngle = 0;
  turretYawTarget = 0;
  elev = 0;
  elevTarget = 0;
  manualTimer = 0;
  aimPoint = new THREE.Vector3(0, 0, 80);
  /** 鼠标直接操炮：true 时忽略 aimPoint，直接使用 mouseAimYaw / mouseAimElev */
  mouseAimEnabled = false;
  /** 炮塔相对车体方位角（rad，Three Y 轴旋转方向：+ 为车体左侧，− 为车体右侧/驾驶员顺时针） */
  mouseAimYaw = 0;
  /** 火炮仰角（rad，范围 ELEV_MIN…ELEV_MAX） */
  mouseAimElev = 0;

  // ---- 地形跟随状态（沙漠关卡）：车体高度 + 俯仰/侧倾平滑 ----
  /** 车体俯仰角（rotation.x，车头抬起为负） */
  tiltPitch = 0;
  /** 车体侧倾角（rotation.z，左侧抬高为正） */
  tiltRoll = 0;
  /** 贴地高度采样基线：纵向半轴距 / 横向半轮距 */
  private static readonly TERRAIN_HALF_LEN = 3.4;
  private static readonly TERRAIN_HALF_WID = 1.9;

  // 后坐
  private recoilT = -1;
  recoilK = 0;

  // 战斗姿态展开
  deployTarget = 0;
  deploy = 0;

  constructor(nodes: Map<string, THREE.Object3D>, opts: TankRigOptions = {}) {
    this.root.rotation.order = 'YXZ';
    this.simple = !!opts.simple;
    const softAntenna = opts.softAntenna ?? !this.simple;
    const get = (name: string): THREE.Object3D | undefined => nodes.get(name);
    const hull = get('ARK9_ROOT');
    if (!hull) throw new Error('GLB 中缺少 ARK9_ROOT 节点');
    this.root.add(hull);

    // 履带链节为 GLB 根级节点：重挂到车辆根组下（保持局部变换，与 ARK9_ROOT 同一坐标系）
    for (const side of ['L', 'R'] as const) {
      const objs: THREE.Object3D[] = [];
      const slots: TrackSlot[] = [];
      for (let i = 1; i <= 74; i++) {
        const nm = `ARK9_TRACK_${side}_${String(i).padStart(2, '0')}`;
        const o = get(nm);
        if (!o) continue;
        this.root.add(o);
        if (!this.simple) {
          objs.push(o);
          slots.push({ pos: o.position.clone(), quat: o.quaternion.clone() });
        }
      }
      let pitch = 0.1888;
      if (slots.length > 1) {
        let sum = 0;
        for (let i = 0; i < slots.length; i++) {
          const a = slots[i].pos;
          const b = slots[(i + 1) % slots.length].pos;
          sum += a.distanceTo(b);
        }
        pitch = sum / slots.length;
      }
      const data: TrackData = { objs, slots, pitch };
      if (side === 'L') this.trackL = data;
      else this.trackR = data;
    }

    const ty = get('RIG_Turret_Yaw');
    const gp = get('RIG_Gun_Pitch');
    const gr = get('RIG_Gun_Recoil');
    if (!ty || !gp || !gr) throw new Error('GLB 中缺少炮塔/火炮控制节点');
    this.turretYaw = ty;
    this.gunPitch = gp;
    this.gunRecoil = gr;
    this.recoilBase.copy(gr.position);
    this.muzzleMarker.position.set(0, 0, 6.95);
    gr.add(this.muzzleMarker);

    if (!this.simple) {
      this.rcwsYaw = get('RIG_RCWS_Yaw') ?? null;
      this.rcwsPitch = get('RIG_RCWS_Pitch') ?? null;
      this.rcwsGun = get('ARK9_RCWS_Gun') ?? null;
      if (this.rcwsPitch) {
        // 机枪口近似位于 RCWS 俯仰轴前上方 1.55 m
        this.rcwsMarker.position.set(0, 0.12, 1.55);
        this.rcwsPitch.add(this.rcwsMarker);
      }

      this.mastLift = get('RIG_Mast_Lift') ?? null;
      this.mastSpin = get('RIG_Mast_Spin') ?? null;
      if (this.mastLift) this.mastBaseY = this.mastLift.position.y;
      this.bustleHatch = get('RIG_Bustle_Hatch') ?? null;
      if (this.bustleHatch) this.bustleBaseQuat.copy(this.bustleHatch.quaternion);

      // 软体天线：克隆几何，记录顶点基准与高度范围（几何局部 +Y 向上）
      if (softAntenna) {
        for (const side of ['L', 'R'] as const) {
          const mesh = get(`ARK9_ANTENNA_${side}`) as THREE.Mesh | undefined;
          if (mesh && (mesh as THREE.Mesh).isMesh) {
            mesh.geometry = mesh.geometry.clone();
            const attr = mesh.geometry.attributes.position as THREE.BufferAttribute;
            const orig = new Float32Array(attr.array as ArrayLike<number>);
            let yMin = Infinity;
            let yMax = -Infinity;
            for (let i = 0; i < attr.count; i++) {
              const y = orig[i * 3 + 1];
              if (y < yMin) yMin = y;
              if (y > yMax) yMax = y;
            }
            this.antennas.push({ mesh, orig, yMin, yMax: Math.max(yMax, yMin + 1e-4), side });
          }
        }
      }
      for (const side of ['L', 'R'] as const) {
        const tip = get(`ARK9_ANTENNA_TIP_${side}`);
        if (tip) this.antennaTips.push({ obj: tip, base: tip.position.clone(), side });
      }

      for (const side of ['L', 'R'] as const) {
        for (let i = 1; i <= 7; i++) {
          const w = get(`ARK9_WHEEL_${side}_${String(i).padStart(2, '0')}`);
          if (w) this.wheels.push({ obj: w, side, radius: 0.31 });
          const c = get(`RIG_Susp_Carrier_${side}_${String(i).padStart(2, '0')}`);
          if (c) this.carriers.push({ obj: c, base: c.position.clone(), side, idx: i });
        }
        const sp = get(`RIG_Sprocket_${side}`);
        if (sp) this.sprockets.push({ obj: sp, side });
        const id = get(`RIG_Idler_${side}`);
        if (id) this.idlers.push({ obj: id, side });
        for (let i = 1; i <= 4; i++) {
          const r = get(`RIG_Roller_${side}_${String(i).padStart(2, '0')}`);
          if (r) this.rollers.push({ obj: r, side });
        }
        for (let i = 1; i <= 6; i++) {
          const s = get(`RIG_Skirt_${side}_${String(i).padStart(2, '0')}`);
          if (s) this.skirts.push({ obj: s, baseQuat: s.quaternion.clone(), side, idx: i });
        }
      }
    }

    if (this.simple) {
      this.optimizeSimple();
    } else {
      // 履带链节实例化：592 个链节 primitive → 8 个 InstancedMesh
      for (const data of [this.trackL, this.trackR]) {
        this.buildTrackInstances(data);
      }
      this.optimizePlayer(softAntenna);
    }
  }

  /** 玩家坦克静态合并：只合并永不运动的分总成（车体/炮塔壳体/炮座/炮管），保留全部可动部件 */
  private optimizePlayer(softAntenna: boolean): void {
    this.root.updateMatrixWorld(true);
    const hull = this.turretYaw.parent;
    if (hull) {
      const dynHull = new Set<THREE.Object3D>([this.turretYaw]);
      for (const w of this.wheels) dynHull.add(w.obj);
      for (const c of this.carriers) dynHull.add(c.obj);
      for (const s of this.sprockets) dynHull.add(s.obj);
      for (const s of this.idlers) dynHull.add(s.obj);
      for (const r of this.rollers) dynHull.add(r.obj);
      for (const s of this.skirts) dynHull.add(s.obj);
      const hullMeshes = collectMeshesExcluding(hull, dynHull);
      mergeMeshesByMaterial(hullMeshes, hull, { castShadow: true, receiveShadow: true });
    }
    const dynTurret = new Set<THREE.Object3D>([this.gunPitch]);
    if (this.rcwsYaw) dynTurret.add(this.rcwsYaw);
    if (this.mastLift) dynTurret.add(this.mastLift);
    if (this.bustleHatch) dynTurret.add(this.bustleHatch);
    for (const a of this.antennas) dynTurret.add(a.mesh);
    for (const t of this.antennaTips) dynTurret.add(t.obj);
    const turretMeshes = collectMeshesExcluding(this.turretYaw, dynTurret);
    mergeMeshesByMaterial(turretMeshes, this.turretYaw, { castShadow: true, receiveShadow: true });

    const pitchMeshes = collectMeshesExcluding(this.gunPitch, new Set([this.gunRecoil]));
    mergeMeshesByMaterial(pitchMeshes, this.gunPitch, { castShadow: true, receiveShadow: true });
    const recoilMeshes = collectMeshesExcluding(this.gunRecoil, new Set());
    mergeMeshesByMaterial(recoilMeshes, this.gunRecoil, { castShadow: true, receiveShadow: true });
    void softAntenna;
  }

  /** 敌方 LOD 合并：车体+轮系+履带 → 每材质 1 网格；炮塔 / 炮座 / 炮管 各自按材质合并 */
  private optimizeSimple(): void {
    this.root.updateMatrixWorld(true);
    const hullMeshes = collectMeshesExcluding(this.root, new Set([this.turretYaw]));
    mergeMeshesByMaterial(hullMeshes, this.root, { castShadow: false, receiveShadow: false });
    const turretMeshes = collectMeshesExcluding(this.turretYaw, new Set([this.gunPitch]));
    mergeMeshesByMaterial(turretMeshes, this.turretYaw, { castShadow: false, receiveShadow: false });
    const pitchMeshes = collectMeshesExcluding(this.gunPitch, new Set([this.gunRecoil]));
    mergeMeshesByMaterial(pitchMeshes, this.gunPitch, { castShadow: false, receiveShadow: false });
    const recoilMeshes = collectMeshesExcluding(this.gunRecoil, new Set());
    mergeMeshesByMaterial(recoilMeshes, this.gunRecoil, { castShadow: false, receiveShadow: false });
  }

  /** 把履带链节的子网格按 geometry+material 分组成 InstancedMesh；链节节点仍保留作运动学载体 */
  private buildTrackInstances(data: TrackData): void {
    const groups = new Map<
      string,
      { geo: THREE.BufferGeometry; mat: THREE.Material; entries: TrackInstEntry[] }
    >();
    for (let idx = 0; idx < data.objs.length; idx++) {
      const o = data.objs[idx];
      const walk = (node: THREE.Object3D, local: THREE.Matrix4): void => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh) {
          const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          if (mesh.geometry && mat) {
            const key = `${mesh.geometry.uuid}|${mat.uuid}`;
            let g = groups.get(key);
            if (!g) {
              g = { geo: mesh.geometry, mat, entries: [] };
              groups.set(key, g);
            }
            g.entries.push({ link: idx, child: local.clone() });
          }
          return;
        }
        for (const c of node.children) {
          c.updateMatrix();
          walk(c, local.clone().multiply(c.matrix));
        }
      };
      for (const c of o.children) {
        c.updateMatrix();
        walk(c, c.matrix.clone());
      }
    }
    if (groups.size === 0 || groups.size > 24) return;
    const insts: TrackInstGroup[] = [];
    for (const g of groups.values()) {
      const inst = new THREE.InstancedMesh(g.geo, g.mat, g.entries.length);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.castShadow = false; // 履带自阴影贡献极小，避免 592 个阴影 draw call
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      inst.name = 'TRACK_LINKS';
      this.root.add(inst);
      insts.push({ inst, entries: g.entries });
    }
    data.insts = insts;
    // 移除链节节点下原始子网格（保留节点空壳用于位置/姿态更新）
    for (const o of data.objs) {
      const meshes: THREE.Mesh[] = [];
      o.traverse((c) => {
        if (c !== o && (c as THREE.Mesh).isMesh) meshes.push(c as THREE.Mesh);
      });
      for (const m of meshes) m.removeFromParent();
    }
    this.updateTrackInstances(data);
  }

  private updateTrackInstances(data: TrackData): void {
    const insts = data.insts;
    if (!insts) return;
    for (const g of insts) {
      const { entries, inst } = g;
      for (let j = 0; j < entries.length; j++) {
        const e = entries[j];
        const o = data.objs[e.link];
        _instMat.compose(o.position, o.quaternion, o.scale).multiply(e.child);
        inst.setMatrixAt(j, _instMat);
      }
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  get turretWorldYaw(): number {
    return this.yaw + this.turretYawAngle;
  }

  triggerRecoil(): void {
    this.recoilT = 0;
    // 后坐冲量激起天线软体摆动（车体后坐 → 天线前甩 + 随机侧摆）
    if (this.antennas.length > 0) {
      this.antBend.vz += 1.25;
      this.antBend.vx += (Math.random() - 0.5) * 0.55;
    }
  }

  toggleDeploy(): void {
    this.deployTarget = this.deployTarget > 0.5 ? 0 : 1;
  }

  /** 同步世界矩阵（每帧主循环在 update 之后调用一次，getMuzzle 等只读缓存矩阵） */
  syncWorld(): void {
    this.root.updateMatrixWorld(true);
  }

  /** 立即贴地并清除俯仰/侧倾（关卡切换 / 战斗重置时调用） */
  snapToTerrain(): void {
    const gy = groundAt(this.pos.x, this.pos.z);
    this.pos.y = gy;
    this.tiltPitch = 0;
    this.tiltRoll = 0;
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    this.root.updateMatrixWorld(true);
  }

  /** 主循环：dt 秒，input 为驾驶/手动微调输入 */
  update(dt: number, input: DriveInput): void {
    this.time += dt;

    // ---- 车体纵向速度 ----
    const targetSpeed = input.throttle >= 0 ? input.throttle * MAX_FWD : input.throttle * MAX_REV;
    if (Math.abs(input.throttle) < 0.01) {
      const dec = 2.4 * dt;
      this.speed = Math.sign(this.speed) * Math.max(0, Math.abs(this.speed) - dec);
    } else {
      const diff = targetSpeed - this.speed;
      const reversing = Math.sign(diff) !== Math.sign(this.speed) && Math.abs(this.speed) > 0.05;
      const rate = (reversing ? 8.0 : 4.8) * dt;
      this.speed += Math.sign(diff) * Math.min(Math.abs(diff), rate);
    }

    // ---- 转向（履带差速 / 原地转向）----
    // Three.js 中 +Y 旋转会把车头 +Z 转向 +X（即驾驶员左侧），因此右转 (steer>0) 取负号
    const steerMax = 0.68 + 0.10 * Math.min(1, Math.abs(this.speed) / MAX_FWD);
    const targetYawRate = -clamp(input.steer, -1, 1) * steerMax;
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * 5.0);
    if (Math.abs(input.steer) < 0.01 && Math.abs(this.yawRate) < 0.01) this.yawRate = 0;
    this.yaw += this.yawRate * dt;

    // ---- 位置积分 ----
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const ds = this.speed * dt;
    this.pos.x = clamp(this.pos.x + fx * ds, -950, 950);
    this.pos.z = clamp(this.pos.z + fz * ds, -950, 950);
    if (this.bounds) {
      this.pos.x = clamp(this.pos.x, this.bounds.xMin, this.bounds.xMax);
      this.pos.z = clamp(this.pos.z, this.bounds.zMin, this.bounds.zMax);
    }
    this.odometer += Math.abs(ds);

    // ---- 地形跟随：车体高度 + 俯仰/侧倾（前后左右四点采样地面高度，平滑逼近；试炼场恒 0 无变化） ----
    {
      const hl = TankRig.TERRAIN_HALF_LEN;
      const hw = TankRig.TERRAIN_HALF_WID;
      const gy = groundAt(this.pos.x, this.pos.z);
      const hF = groundAt(this.pos.x + fx * hl, this.pos.z + fz * hl);
      const hB = groundAt(this.pos.x - fx * hl, this.pos.z - fz * hl);
      // 左向量（俯视 +X 为驾驶员左侧） = (cos yaw, −sin yaw) = (fz, −fx)
      const hL = groundAt(this.pos.x + fz * hw, this.pos.z - fx * hw);
      const hR = groundAt(this.pos.x - fz * hw, this.pos.z + fx * hw);
      const pitchT = -Math.atan2(hF - hB, 2 * hl);
      const rollT = Math.atan2(hL - hR, 2 * hw);
      const k = Math.min(1, dt * 6.0);
      this.tiltPitch += (pitchT - this.tiltPitch) * k;
      this.tiltRoll += (rollT - this.tiltRoll) * k;
      const ky = Math.min(1, dt * 14.0);
      this.pos.y = this.root.position.y + (gy - this.root.position.y) * ky;
    }
    this.root.position.copy(this.pos);
    this.root.rotation.set(this.tiltPitch, this.yaw, this.tiltRoll);

    // ---- 左右履带线速度 / 相位 ----
    const vL = this.speed + this.yawRate * TRACK_HALF;
    const vR = this.speed - this.yawRate * TRACK_HALF;
    const trackMoving = Math.abs(vL) > 1e-4 || Math.abs(vR) > 1e-4;
    if (this.trackL.slots.length > 0 && trackMoving) {
      this.trackPhaseL += (vL * dt) / this.trackL.pitch;
      this.trackPhaseR += (vR * dt) / this.trackR.pitch;
      this.updateTrackSide(this.trackL, this.trackPhaseL);
      this.updateTrackSide(this.trackR, this.trackPhaseR);
      this.updateTrackInstances(this.trackL);
      this.updateTrackInstances(this.trackR);
    }

    // ---- 轮系滚转 ----
    if (this.wheels.length > 0 && trackMoving) {
      for (const w of this.wheels) w.obj.rotateX(((w.side === 'L' ? vL : vR) / w.radius) * dt);
      for (const s of this.sprockets) s.obj.rotateX(((s.side === 'L' ? vL : vR) / 0.30) * dt);
      for (const s of this.idlers) s.obj.rotateX(((s.side === 'L' ? vL : vR) / 0.34) * dt);
      for (const r of this.rollers) r.obj.rotateX(((r.side === 'L' ? vL : vR) / 0.115) * dt);
    }

    // ---- 悬挂托架小幅度起伏（行驶/转向时轻微颠簸）----
    if (this.carriers.length > 0) {
      const moving = Math.min(1, Math.abs(this.speed) / 3.2 + Math.abs(this.yawRate) / 0.8);
      for (const c of this.carriers) {
        const ph = c.idx * 1.15 + (c.side === 'L' ? 0.0 : 1.7);
        const bob = (Math.sin(this.time * 9.5 + ph) * 0.011 + Math.sin(this.time * 17.3 + ph * 1.7) * 0.005) * moving;
        c.obj.position.y = c.base.y + bob;
      }
    }

    // ---- 后坐动画 ----
    if (this.recoilT >= 0) {
      this.recoilT += dt;
      const t = this.recoilT;
      if (t < 0.05) this.recoilK = t / 0.05;
      else if (t < 0.11) this.recoilK = 1;
      else if (t < 0.80) {
        const u = (t - 0.11) / 0.69;
        this.recoilK = 1 - u * u * (3 - 2 * u);
      } else {
        this.recoilK = 0;
        this.recoilT = -1;
      }
    } else {
      this.recoilK = 0;
    }
    this.gunRecoil.position.copy(this.recoilBase);
    this.gunRecoil.position.z = this.recoilBase.z - this.recoilK * RECOIL_STROKE;

    // ---- 炮塔/火炮瞄准 ----
    if (Math.abs(input.manualTurret) > 0.01 || Math.abs(input.manualElev) > 0.01) {
      this.manualTimer = 0.9;
    } else if (this.manualTimer > 0) {
      this.manualTimer -= dt;
    }

    if (this.manualTimer > 0) {
      // manualTurret：+1 = 右旋 → 车体右侧 = rotation.y 负方向
      this.turretYawTarget -= input.manualTurret * 1.15 * dt;
      this.elevTarget = clamp(this.elevTarget + input.manualElev * 0.65 * dt, ELEV_MIN, ELEV_MAX);
    } else if (this.mouseAimEnabled) {
      // 鼠标解算给出世界空间期望射向（世界方位 = yaw + mouseAimYaw，仰角 = mouseAimElev）。
      // 车体在沙丘上有俯仰/侧倾，这里把世界射向换算到车体局部系再求炮塔方位与火炮仰角，
      // 使炮管最终世界指向与解算射向完全一致（指哪打哪）。
      if (Math.abs(this.tiltPitch) + Math.abs(this.tiltRoll) > 1e-4) {
        const wYaw = this.yaw + this.mouseAimYaw;
        const ce = Math.cos(this.mouseAimElev);
        _aimLocal.set(Math.sin(wYaw) * ce, Math.sin(this.mouseAimElev), Math.cos(wYaw) * ce);
        _q1.copy(this.root.quaternion).invert();
        _aimLocal.applyQuaternion(_q1);
        this.turretYawTarget = Math.atan2(_aimLocal.x, _aimLocal.z);
        this.elevTarget = clamp(Math.asin(clamp(_aimLocal.y, -1, 1)), ELEV_MIN, ELEV_MAX);
      } else {
        this.turretYawTarget = this.mouseAimYaw;
        this.elevTarget = clamp(this.mouseAimElev, ELEV_MIN, ELEV_MAX);
      }
    } else {
      // 瞄准点（世界坐标）→ 车体局部坐标 → 炮塔相对偏航 + 火炮仰角（含抛物线落点补偿）
      _aimLocal.copy(this.aimPoint);
      this.root.worldToLocal(_aimLocal);
      const dx = _aimLocal.x - this.turretYaw.position.x;
      const dz = _aimLocal.z - this.turretYaw.position.z;
      const gunPivotY = this.pos.y + this.turretYaw.position.y + 0.43;
      const dy = _aimLocal.y - gunPivotY;
      const desiredYaw = Math.atan2(dx, dz);
      this.turretYawTarget = this.turretYawAngle + shortestAngle(desiredYaw - this.turretYawAngle);
      const groundDist = Math.max(0.5, Math.hypot(dx, dz));
      // 预览弹道初速 260 m/s：按抛物线落点补偿抬高炮口，使弹着点逼近瞄准点
      const tFlight = groundDist / 260;
      const dropComp = 0.5 * 9.81 * tFlight * tFlight;
      this.elevTarget = clamp(Math.atan2(dy + dropComp, groundDist), ELEV_MIN, ELEV_MAX);
    }

    const dyaw = shortestAngle(this.turretYawTarget - this.turretYawAngle);
    this.turretYawAngle += dyaw * Math.min(1, dt * 4.2);
    this.turretYaw.rotation.y = this.turretYawAngle;

    this.elev += (this.elevTarget - this.elev) * Math.min(1, dt * 4.5);
    this.gunPitch.rotation.x = -this.elev;

    // RCWS：自动索敌时独立指向目标；否则随炮塔被动随动
    if (this.rcwsYaw && this.rcwsPitch) {
      if (this.rcwsHasTarget && this.rcwsTarget) {
        _rcwsLocal.copy(this.rcwsTarget);
        this.turretYaw.worldToLocal(_rcwsLocal).sub(this.rcwsYaw.position);
        const yawDesired = clamp(Math.atan2(_rcwsLocal.x, _rcwsLocal.z), -1.5, 1.5);
        const horiz = Math.max(0.3, Math.hypot(_rcwsLocal.x, _rcwsLocal.z));
        const pitchDesired = clamp(-Math.atan2(_rcwsLocal.y, horiz), -0.6, 0.45);
        this.rcwsYaw.rotation.y += shortestAngle(yawDesired - this.rcwsYaw.rotation.y) * Math.min(1, dt * 7.5);
        this.rcwsPitch.rotation.x += (pitchDesired - this.rcwsPitch.rotation.x) * Math.min(1, dt * 7.5);
        this.rcwsAngles.yaw = this.rcwsYaw.rotation.y;
        this.rcwsAngles.pitch = this.rcwsPitch.rotation.x;
      } else {
        this.rcwsYaw.rotation.y += (shortestAngle(this.turretYawAngle * 0.25 - this.rcwsYaw.rotation.y)) * Math.min(1, dt * 2.2);
        this.rcwsPitch.rotation.x += (-this.elev * 0.85 - this.rcwsPitch.rotation.x) * Math.min(1, dt * 2.2);
        this.rcwsAngles.yaw = this.rcwsYaw.rotation.y;
        this.rcwsAngles.pitch = this.rcwsPitch.rotation.x;
      }
    }

    // ---- 软体天线：顶点弹簧-阻尼弯曲（惯性 / 转向 / 后坐 / 风扰 / 行驶抖动） ----
    if (this.antennas.length > 0) {
      this.antTime += dt;
      const invDt = 1 / Math.max(dt, 1e-4);
      const accF = clamp((this.speed - this.prevSpeed) * invDt, -14, 14); // 纵向加速度（+前）
      const latAcc = clamp(this.yawRate * this.speed, -12, 12); // 向心加速度（+左）
      const yawAcc = clamp((this.yawRate - this.prevYawRate) * invDt, -6, 6);
      this.prevSpeed = this.speed;
      this.prevYawRate = this.yawRate;
      // 车体局部系惯性力（+X 左 / +Z 前）
      let fx = -latAcc * 3.0 - yawAcc * 0.9;
      let fz = -accF * 3.0 - this.speed * Math.abs(this.speed) * 0.16;
      const sn = Math.min(1, Math.abs(this.speed) / 6.2 + Math.abs(this.yawRate) * 0.3);
      const turb = 1.0 + sn * 2.2;
      fx += (Math.sin(this.antTime * 3.3) * 0.55 + Math.sin(this.antTime * 7.1 + 1.3) * 0.3) * turb;
      fz += (Math.sin(this.antTime * 2.1 + 0.7) * 0.35 + Math.sin(this.antTime * 9.7) * 0.22) * turb;
      // 旋转到炮塔局部系
      const th = this.turretYawAngle;
      const cs = Math.cos(th);
      const snT = Math.sin(th);
      const lx = fx * cs - fz * snT;
      const lz = fx * snT + fz * cs;
      const K = 105;
      const C = 7.2;
      const sub = Math.max(1, Math.min(8, Math.ceil(dt / 0.008)));
      const h = dt / sub;
      for (let s = 0; s < sub; s++) {
        const ax = lx - K * this.antBend.x - C * this.antBend.vx;
        const az = lz - K * this.antBend.z - C * this.antBend.vz;
        this.antBend.vx += ax * h;
        this.antBend.vz += az * h;
        this.antBend.x += this.antBend.vx * h;
        this.antBend.z += this.antBend.vz * h;
      }
      const bl = Math.hypot(this.antBend.x, this.antBend.z);
      const maxBend = 0.36;
      if (bl > maxBend) {
        const k = maxBend / bl;
        this.antBend.x *= k;
        this.antBend.z *= k;
        this.antBend.vx *= 0.4;
        this.antBend.vz *= 0.4;
      }
      const bx = this.antBend.x;
      const bz = this.antBend.z;
      const doNormals = (this.antNormalTick++ % 3) === 0;
      for (const a of this.antennas) {
        const attr = a.mesh.geometry.attributes.position as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        const span = a.yMax - a.yMin;
        for (let i = 0; i < attr.count; i++) {
          const t = (a.orig[i * 3 + 1] - a.yMin) / span;
          const w = t * t;
          arr[i * 3] = a.orig[i * 3] + bx * w;
          arr[i * 3 + 1] = a.orig[i * 3 + 1];
          arr[i * 3 + 2] = a.orig[i * 3 + 2] + bz * w;
        }
        attr.needsUpdate = true;
        // 法线每 3 帧重算一次（远小于像素可辨差异，省去大量 CPU）
        if (doNormals) a.mesh.geometry.computeVertexNormals();
      }
      for (const t of this.antennaTips) {
        t.obj.position.set(t.base.x + bx * 1.02, t.base.y, t.base.z + bz * 1.02);
      }
    }

    // ---- 战斗姿态展开（桅杆 / 尾舱盖 / 侧裙外展）----
    const dd = clamp(this.deployTarget - this.deploy, -dt * 1.35, dt * 1.35);
    this.deploy += dd;
    const e = this.deploy * this.deploy * (3 - 2 * this.deploy);
    if (this.mastLift) this.mastLift.position.y = this.mastBaseY + e * 0.75;
    if (this.mastSpin && e > 0.05) this.mastSpin.rotateY(dt * 0.9 * e);
    if (this.bustleHatch) {
      _q1.setFromAxisAngle(_axisX, -1.15 * e);
      this.bustleHatch.quaternion.copy(this.bustleBaseQuat).multiply(_q1);
    }
    if (this.skirts.length > 0) {
      for (const s of this.skirts) {
        // 铰链轴 = 局部 Z（Blender Y）；左裙 -70°、右裙 +70°，向外上方外展
        const ang = (s.side === 'L' ? -1.22 : 1.22) * e;
        _q1.setFromAxisAngle(_axisZ, ang);
        s.obj.quaternion.copy(s.baseQuat).multiply(_q1);
      }
    }
  }

  private updateTrackSide(data: TrackData, phase: number): void {
    const n = data.slots.length;
    if (n === 0) return;
    const base = ((phase % n) + n) % n;
    for (let i = 0; i < n; i++) {
      const f = base + i;
      const k0 = Math.floor(f) % n;
      const k1 = (k0 + 1) % n;
      const t = f - Math.floor(f);
      const s0 = data.slots[k0];
      const s1 = data.slots[k1];
      const o = data.objs[i];
      o.position.lerpVectors(s0.pos, s1.pos, t);
      o.quaternion.slerpQuaternions(s0.quat, s1.quat, t);
    }
  }

  /** 炮塔回转中心世界坐标（“鼠标指哪打哪”的方位基准）；读取缓存的矩阵，调用前确保 syncWorld() */
  getTurretWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return this.turretYaw.getWorldPosition(out);
  }

  /** 主炮炮口世界坐标与炮管指向（读取缓存矩阵；每帧 syncWorld() 后/更新后调用） */
  getMuzzle(): MuzzleState {
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    this.muzzleMarker.getWorldPosition(origin);
    this.gunRecoil.getWorldDirection(dir);
    return { origin, dir };
  }

  /** 遥控武器站枪口（用于 30mm 点射特效） */
  getRcwsMuzzle(): MuzzleState {
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    if (this.rcwsPitch) {
      this.rcwsMarker.getWorldPosition(origin);
      this.rcwsPitch.getWorldDirection(dir);
    } else {
      origin.copy(this.pos).add(new THREE.Vector3(0.62, 2.5, 0));
      dir.copy(this.getMuzzle().dir);
    }
    return { origin, dir };
  }

  getMaxFwd(): number {
    return MAX_FWD;
  }

  /** 是否处于键盘手动炮塔/俯仰微调状态（此时暂停鼠标跟随瞄准） */
  isManualMode(): boolean {
    return this.manualTimer > 0.01;
  }

  releaseManualMode(): void {
    this.manualTimer = 0;
  }

  /** 天线软体调试状态（验收用） */
  getAntennaDebug(): {
    count: number;
    bendX: number;
    bendZ: number;
    velX: number;
    velZ: number;
    tipL: number[];
    tipR: number[];
    baseTipL: number[];
  } {
    this.syncWorld();
    const tipL = this.antennaTips.find((t) => t.side === 'L');
    const tipR = this.antennaTips.find((t) => t.side === 'R');
    const wl = tipL ? tipL.obj.getWorldPosition(new THREE.Vector3()).toArray() : [0, 0, 0];
    const wr = tipR ? tipR.obj.getWorldPosition(new THREE.Vector3()).toArray() : [0, 0, 0];
    const bl = tipL ? tipL.base.clone().applyMatrix4(tipL.obj.parent!.matrixWorld).toArray() : [0, 0, 0];
    return {
      count: this.antennas.length,
      bendX: Number(this.antBend.x.toFixed(4)),
      bendZ: Number(this.antBend.z.toFixed(4)),
      velX: Number(this.antBend.vx.toFixed(4)),
      velZ: Number(this.antBend.vz.toFixed(4)),
      tipL: wl.map((v) => Number(v.toFixed(4))),
      tipR: wr.map((v) => Number(v.toFixed(4))),
      baseTipL: bl.map((v) => Number(v.toFixed(4))),
    };
  }
}