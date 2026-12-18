import * as THREE from 'three';
import { collectMeshesExcluding, mergeMeshesByMaterial } from './tank_opt';
import { groundAt } from './terrain';
import { climbableTopAt, obstacleTopAt } from './obstacles';
import type { BrakeInfo } from './effects';
import type { TankLodLevel, TankLodPart, TankLodTemplate } from './tank_lod';

/** v13 LOD 距离阈值（m）：< T1·0.87 → L0；T1–T2 → LOD1；> T2·1.15 → LOD2（15% 迟滞防抖）
 *  T1=110 m：车长 7 m 的 ARK-9 在 110 m 处屏占高约 25 px（1440×810 / FOV 42°），LOD1（保留主装甲 + 炮塔 + 火炮 + 简化轮系/履带带面 +
 *    侧裙，剔除 148 节履带链节与小型附件）剪影/材质与 L0 无感差异；中距车辆在 LOD1 保留完整负重轮/主动轮/诱导轮轮廓。
 *  T2=500 m：500 m 处屏占高约 5.5 px，LOD2（2,000–5,000 三角形可辨识坦克：首上/首下车体、双履带、轮圆柱、楔形炮塔、RCWS、12 边炮管 +
 *    炮口制退器，复用原 PBR 材质与米制 UV）足够。
 *  开镜（炮长镜）时由调用方传入 zoomBoost（最多 4×），把远处目标的有效距离拉近以提升档位，保证镜内精度。 */
/**
 * v15：不再使用 LOD 低模。所有距离都渲染原始高精度车体（L0），距离只用于「实时解算」轻量项：
 *  - LOD_TIER1_DIST 以内：完整细节 + 投射/接收阴影 + 每帧履带/软体天线解算；
 *  - 超过 TIER1：仍用同一套高模几何（无任何替换），但关闭阴影投射与天线软体等逐帧开销；
 *  - 超过 TIER2：保留高模可见性，仅跳过履带链节逐帧运动学（远到看不出链节位移）。
 */
export const LOD_TIER1_DIST = 68;
export const LOD_TIER2_DIST = 460;

/** ARK-9 车辆运动学 + 可动部件绑定：车体行进/转向、悬挂/轮系/自适应履带、炮塔/火炮、后坐、姿态展开。 */

interface TrackInstEntry {
  link: number;
  child: THREE.Matrix4;
}

interface TrackInstGroup {
  inst: THREE.InstancedMesh;
  entries: TrackInstEntry[];
}

/**
 * 履带（每侧）数据：
 *  - objs：74 个链节节点（InstancedMesh 的运动学载体，亦保留作旧版回退）
 *  - loop*：车体局部 yz 平面内的动态闭合环折线（逐帧按轮系位置 + 地形/障碍重算）+ 累积弧长
 *  - trackDist：履带环上的行走弧长（米），链节按 (trackDist + i·pitch) mod L 等弧长重采样
 */
interface TrackData {
  side: 'L' | 'R';
  sideIdx: 0 | 1;
  x: number;
  objs: THREE.Object3D[];
  insts?: TrackInstGroup[];
  loopY: Float64Array;
  loopZ: Float64Array;
  loopS: Float64Array;
  loopN: number;
  loopLen: number;
  /** 调试：各阶段（诱导轮弧 / 下支 / 主动轮弧 / 上支）末点对应的累计弧长 */
  partLen?: number[];
  /** 诱导轮张紧器纵向位移（+ 前移；维持履带环长 ≈ 名义环长 74×0.1888 m） */
  idlerDz: number;
  /** 履带行走弧长（米，带符号） */
  dist: number;
}

/** 单轮独立悬挂（摆臂式）：压缩量 → 枢轴摆角 → 轮心圆弧位置 */
interface SusWheel {
  side: 'L' | 'R';
  sideIdx: 0 | 1;
  idx: number;
  lx: number;
  lz: number;
  wheel: THREE.Object3D;
  pivot: THREE.Group;
  /** 当前压缩量（m，+ 上跳 / − 下垂） */
  comp: number;
  lastComp: number;
  contact: boolean;
  /** 轮下支撑面世界 y（地形或可翻越矮岩顶面） */
  support: number;
  /** 履带环用：轮心局部 y / z（摆臂圆弧） */
  cy: number;
  cz: number;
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
  /** v12：引擎加力（Shift，最高 50 km/h） */
  boost?: boolean;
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
  /**
   * 仅 simple 模式：传入的 ARK9_ROOT 子树已经过 optimizeSimple 合并（来自另一辆 simple 模板的克隆），
   * 跳过再次合并 —— 多辆友军共享同一批 BufferGeometry / 材质，避免重复合并与几何内存翻倍
   */
  preMerged?: boolean;
  /** v13：LOD 模板（仅 simple 模式生效：友军/敌军坦克；玩家车始终 L0） */
  lod?: TankLodTemplate | null;
  /** v13：把 LOD 模板里的基础 PBR 材质映射为友军/敌军涂装材质（不传则直接使用基础材质） */
  mapLodMaterial?: (base: THREE.Material) => THREE.Material;
}

interface TankLodBinding {
  l1: THREE.Object3D[];
  l2: THREE.Object3D[];
}

const MAX_FWD = 6.2;
const MAX_REV = 3.4;
/** v12：引擎加力（Shift）最高速度 50 km/h = 13.889 m/s */
export const BOOST_SPEED = 50 / 3.6;
const TRACK_HALF = 0.9;
const RECOIL_STROKE = 0.32;
const ELEV_MIN = -8 * Math.PI / 180;
const ELEV_MAX = 22 * Math.PI / 180;

// ---------------------------------------------------------------------------
// 履带 / 悬挂几何常量（全部取自 ark9.glb 实测；单位 m；车体局部系 +X 左 / +Y 上 / +Z 车头）
// ---------------------------------------------------------------------------
const TRACK_X = 0.9;                    // 履带与轮系横向中心（L 节点组在 x = −0.9，R 在 +0.9）
const R_WHEEL = 0.31;                   // 负重轮半径（bbox ±0.310）
const TRACK_OUTER = 0.042;              // 链节外表面相对履带环中心线（= 轮底）的外伸量（链节局部 y∈[−0.042, 0.090]）
const WHEEL_H = R_WHEEL + TRACK_OUTER;  // 轮心到支撑面的高度 = 0.352
const WHEEL_Y0 = 0.36;                  // 负重轮静平衡时的轮心高度（车体局部 y）
const ARM_LEN = 0.33;                   // 摆臂枢轴（轮后 0.33 m）→ 轮心 的水平距离
const SUSP_BUMP = 0.16;                 // 压缩行程（轮相对车体上跳，越障用）
const SUSP_DROOP = 0.16;                // 伸张行程（轮相对车体下垂，过坑/翻脊用）
const WHEEL_Z = [2.16, 1.44, 0.72, 0.0, -0.72, -1.44, -2.16]; // 负重轮 z（第 1 轮在最前）
const IDLER_Y = 0.56, IDLER_Z = 2.95, R_IDLER = 0.345;        // 诱导轮（前；中心线包角半径 = 轮半径 0.292 + 0.053）
const SPROCKET_Y = 0.56, SPROCKET_Z = -2.95, R_SPROCKET = 0.385; // 主动轮（后；0.332 + 0.053）
const ROLLER_Y = 0.70, R_ROLLER = 0.108;                      // 托带轮（4 个，上支履带从其上通过）
const ROCK_CLIMB_MAX = 0.8;             // 可翻越矮岩：顶面高出地面 ≤ 0.8 m（高于车体离地间隙的巨石会刮碰车体前悬，视为墙体）
const TRACK_LINKS = 74;
const TRACK_NOMINAL_LEN = 74 * 0.1888;  // 链节节距 0.1888 m → 名义环长 13.9712 m（诱导轮张紧器维持）
const IDLER_DZ_MIN = -0.16, IDLER_DZ_MAX = 0.22;
/**
 * 下支履带"贴地垂坠"上限：切线链（轮底）之外的沙地/矮岩把履带顶起的最大量（m）。
 * 张紧器行程仅 0.38 m，不能让孤立岩肩把环长顶出 1 m+；超过该值的凸起由负重轮抬升车体吸收。
 */
const DRAPE_MAX = 0.14;

// 车身悬挂（三点弹簧-阻尼：垂向 / 俯仰 / 侧倾）
const HEAVE_W = 11.0, HEAVE_ZETA = 0.52;
const ROT_W = 10.0, ROT_ZETA = 0.58;

// 车体轮廓碰撞探针（车体局部 x,z）：前/中/后三排 + 两侧 —— 用于阻挡残骸/晶柱/台地/高岩
const COLLISION_PROBES: readonly number[] = [
  -0.95, 3.5, 0, 3.58, 0.95, 3.5,
  -1.2, 1.85, 1.2, 1.85,
  -1.24, 0, 1.24, 0,
  -1.2, -1.85, 1.2, -1.85,
  -0.95, -3.5, 0, -3.58, 0.95, -3.5,
];

const _aimLocal = new THREE.Vector3();
const _rcwsLocal = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v2 = new THREE.Vector3();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _instMat = new THREE.Matrix4();
const _pa = { y: 0, z: 0 };
const _pb = { y: 0, z: 0 };
const _pc = { y: 0, z: 0 };

function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 两圆（车体局部 yz 平面）的公切线切点：返回 [TAz, TAy, TBz, TBy]，lower=true 取下切线，false 取上切线 */
function circleTangent(
  zA: number, yA: number, rA: number,
  zB: number, yB: number, rB: number,
  lower: boolean
): [number, number, number, number] {
  const dy = yA - yB;
  const dz = zA - zB;
  const d = Math.hypot(dy, dz) || 1e-6;
  const uy = dy / d;
  const uz = dz / d;
  const cosPhi = (rB - rA) / d; // 公切线条件：n·(A−B) = rB − rA
  const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
  // 两个单位法线候选：n = cosPhi·u ± sinPhi·u⊥，u⊥ = (−uz, uy)
  const ny1 = cosPhi * uy - sinPhi * uz;
  const nz1 = cosPhi * uz + sinPhi * uy;
  const ny2 = cosPhi * uy + sinPhi * uz;
  const nz2 = cosPhi * uz - sinPhi * uy;
  let ny: number, nz: number;
  if (lower) {
    if (ny1 <= ny2) { ny = ny1; nz = nz1; } else { ny = ny2; nz = nz2; }
  } else if (ny1 >= ny2) { ny = ny1; nz = nz1; } else { ny = ny2; nz = nz2; }
  const nl = Math.hypot(ny, nz) || 1;
  ny /= nl;
  nz /= nl;
  return [zA + rA * nz, yA + rA * ny, zB + rB * nz, yB + rB * ny];
}

export class TankRig {
  readonly root = new THREE.Group();
  readonly simple: boolean;

  private trackL!: TrackData;
  private trackR!: TrackData;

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
  /** 雷达阵列旋转角（rad，常转：待机 1.15 rad/s、战斗姿态 2.1 rad/s、来袭威胁越近越快 +最多 8.2 rad/s） */
  radarAngle = 0;
  radarSpinRate = 0;
  /** 雷达威胁增益 0..1（v11：APS 按最近来袭弹距离写入，转速 = 1.15 + 0.95·deploy + 8.2·threat²） */
  radarThreat = 0;
  /** 主动防御发射器挂点（v11 炮塔侧颊 ARK9_APS_L / ARK9_APS_R） */
  private apsPods: { L: THREE.Object3D | null; R: THREE.Object3D | null } = { L: null, R: null };
  /** 无人机弹射管舱盖（v11 程序化铰链翻盖，随发射开合） */
  private droneCaps: Array<{ pivot: THREE.Group; open: number; mirror: boolean }> = [];
  /** 转向灯：off / left（驾驶员左侧 = +X）/ right */
  signalMode: 'off' | 'left' | 'right' = 'off';
  private signalLamps: Array<{ mat: THREE.MeshBasicMaterial; glow: THREE.Sprite; side: 'left' | 'right' }> = [];
  private signalLit = false;
  private signalBlinkCount = 0;
  /** v15：转向灯自动模式（打方向即亮，回正后 0.9 s 自动熄灭；不再需要手动按键） */
  private signalAuto = true;
  private signalHoldT = 0;
  /** 炮口制退器中心（gunRecoil 局部坐标 z：制退器 bbox 整机 z 7.38–7.80，gunRecoil 原点 z 0.85） */
  private static readonly BRAKE_LOCAL_Z = 6.74;
  /** 无人机弹射管内的折叠无人机节点（RIG_Drone_D01..D06，放出时隐藏对应节点） */
  private dronePods: THREE.Object3D[] = [];

  // ---- v13/v15 距离解算（仅 simple 模式：友军 / 敌军坦克；几何始终为 L0 原模）----
  private lod: TankLodBinding | null = null;
  private lodLevel: TankLodLevel = 0;
  /** 远距（≥LOD_TIER1_DIST）：关闭阴影投射 / 天线软体逐帧解算 */
  lodFar = false;
  /** 超远（≥LOD_TIER2_DIST）：跳过履带链节逐帧运动学 */
  lodVeryFar = false;
  /** L0 原始网格（切到 LOD1/2 时整组隐藏）；首次切档时惰性收集 */
  private lodL0: THREE.Mesh[] | null = null;
  /** 三档三角形数 [L0, LOD1, LOD2]（用于调试钩子统计） */
  private lodTris: [number, number, number] = [0, 0, 0];

  private wheels: Array<{ obj: THREE.Object3D; side: 'L' | 'R'; radius: number }> = [];
  private sprockets: Array<{ obj: THREE.Object3D; side: 'L' | 'R' }> = [];
  private idlers: Array<{ obj: THREE.Object3D; side: 'L' | 'R'; baseZ: number }> = [];
  private rollers: Array<{ obj: THREE.Object3D; side: 'L' | 'R' }> = [];
  private skirts: SkirtEntry[] = [];

  // ---- 独立悬挂（玩家坦）：14 个负重轮摆臂 + 车身弹簧状态 ----
  private susWheels: SusWheel[] = [];
  private susBySide: SusWheel[][] = [[], []];
  private heaveVel = 0;
  private pitchVel = 0;
  private rollVel = 0;
  private _fit = { y: 0, p: 0, r: 0 };
  // 履带环构建中间量（固定容量，避免逐帧分配）
  private _cz = new Float64Array(9);
  private _cyy = new Float64Array(9);
  private _cr = new Float64Array(9);
  private _taz = new Float64Array(8);
  private _tay = new Float64Array(8);
  private _tbz = new Float64Array(8);
  private _tby = new Float64Array(8);
  private _taAng = new Float64Array(8);
  private _tbAng = new Float64Array(8);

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
  /** v12：引擎加力（Shift）。boost=本帧是否请求加力；boostK=涡轮加力压力 0…1（平滑，用于音效/UI） */
  boost = false;
  boostK = 0;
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

  // ---- 地形跟随状态：车体俯仰/侧倾（玩家坦由悬挂弹簧求解，敌方 LOD 坦由四点采样） ----
  /** 车体俯仰角（rotation.x，车头抬起为负） */
  tiltPitch = 0;
  /** 车体侧倾角（rotation.z，左侧抬高为正） */
  tiltRoll = 0;
  /** 车体高度平滑速度（垂向弹簧） */
  heaveRate = 0;
  /** 贴地高度采样基线：纵向半轴距 / 横向半轮距（敌方 LOD 坦用） */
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
      for (let i = 1; i <= TRACK_LINKS; i++) {
        const nm = `ARK9_TRACK_${side}_${String(i).padStart(2, '0')}`;
        const o = get(nm);
        if (!o) continue;
        this.root.add(o);
        if (!this.simple) objs.push(o);
      }
      const data: TrackData = {
        side,
        sideIdx: side === 'L' ? 0 : 1,
        x: side === 'L' ? -TRACK_X : TRACK_X,
        objs,
        loopY: new Float64Array(512),
        loopZ: new Float64Array(512),
        loopS: new Float64Array(512),
        loopN: 0,
        loopLen: TRACK_NOMINAL_LEN,
        idlerDz: 0,
        dist: 0,
      };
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
      for (let i = 1; i <= 6; i++) {
        const pod = get(`RIG_Drone_D${String(i).padStart(2, '0')}`) ?? get(`ARK9_DRONE_D${String(i).padStart(2, '0')}`);
        if (pod) this.dronePods.push(pod);
      }
      this.bustleHatch = get('RIG_Bustle_Hatch') ?? null;
      if (this.bustleHatch) this.bustleBaseQuat.copy(this.bustleHatch.quaternion);
      this.apsPods.L = get('ARK9_APS_L') ?? null;
      this.apsPods.R = get('ARK9_APS_R') ?? null;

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

      // ---- 轮系 / 独立悬挂：把 carrier（轮毂 + 摆臂 + 负重轮）改挂到摆臂枢轴组下 ----
      for (const side of ['L', 'R'] as const) {
        const sideIdx: 0 | 1 = side === 'L' ? 0 : 1;
        const lx = side === 'L' ? -TRACK_X : TRACK_X;
        for (let i = 1; i <= 7; i++) {
          const w = get(`ARK9_WHEEL_${side}_${String(i).padStart(2, '0')}`);
          const carrier = get(`RIG_Susp_Carrier_${side}_${String(i).padStart(2, '0')}`);
          if (!w || !carrier) continue;
          const lz = WHEEL_Z[i - 1];
          const pivot = new THREE.Group();
          pivot.position.set(lx, WHEEL_Y0, lz - ARM_LEN); // 枢轴：轮后 ARM_LEN 处
          const par = carrier.parent ?? hull;
          par.add(pivot);
          pivot.add(carrier);
          carrier.position.set(0, 0, ARM_LEN); // 静平衡时 carrier（= 轮心）位于枢轴正前方 ARM_LEN
          const sw: SusWheel = {
            side, sideIdx, idx: i, lx, lz, wheel: w, pivot,
            comp: 0, lastComp: 0, contact: true, support: 0, cy: WHEEL_Y0, cz: lz,
          };
          this.susWheels.push(sw);
          this.susBySide[sideIdx].push(sw);
          this.wheels.push({ obj: w, side, radius: R_WHEEL });
        }
        const sp = get(`RIG_Sprocket_${side}`);
        if (sp) this.sprockets.push({ obj: sp, side });
        const id = get(`RIG_Idler_${side}`);
        if (id) this.idlers.push({ obj: id, side, baseZ: id.position.z });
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
      if (!opts.preMerged) this.optimizeSimple();
      // v13 LOD：新建 LOD 组（第一次部署）或绑定克隆子树里已有的 LOD 组（后续友军/敌坦/重生）
      if (opts.lod) {
        if (!opts.preMerged) this.buildLod(opts.lod, opts.mapLodMaterial);
        else this.bindExistingLod(opts.lod);
      }
    } else {
      // 履带链节实例化：592 个链节 primitive → 8 个 InstancedMesh
      for (const data of [this.trackL, this.trackR]) {
        this.buildTrackInstances(data);
      }
      this.optimizePlayer(softAntenna);
      this.buildV11Hardware();
    }
  }

  // -------------------------------------------------------------------------
  // v11 硬件：无人机弹射管铰链舱盖（×6）+ 车体四角琥珀色转向灯
  // 必须晚于 optimizePlayer（静态合并）执行：这些节点需要独立运动，不能被并入静态网格
  // -------------------------------------------------------------------------
  private buildV11Hardware(): void {
    // ---- 1) 无人机弹射管舱盖 ----
    // 弹射管排布（炮塔局部）：3 列（x = −0.28 / 0 / +0.28）× 2 排（z = −1.42 / −1.68），管内径 ≈ Ø0.20，管口顶面 y ≈ 0.63
    // 每管一片装甲翻盖：铰链在管口罩壳后缘（z = zc − 0.112），绕局部 X 轴向上翻开 105°
    const lidMat = new THREE.MeshStandardMaterial({ name: 'Cap_Armor_TitaniumGrey', color: 0x5d646c, metalness: 0.62, roughness: 0.46 });
    const lidEdgeMat = new THREE.MeshStandardMaterial({ name: 'Cap_Metal_Gunmetal', color: 0x2b2f34, metalness: 0.88, roughness: 0.36 });
    const lidStripeMat = new THREE.MeshStandardMaterial({ name: 'Cap_Accent_Orange', color: 0xe0661a, metalness: 0.35, roughness: 0.45 });
    const lidGeo = new THREE.BoxGeometry(0.212, 0.02, 0.216);
    const lidInsetGeo = new THREE.BoxGeometry(0.168, 0.008, 0.172);
    const lidStripeGeo = new THREE.BoxGeometry(0.214, 0.022, 0.042);
    const hingeGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.22, 8);
    hingeGeo.rotateZ(Math.PI / 2);
    const CAP_Y = 0.648;
    for (let i = 0; i < this.dronePods.length; i++) {
      const lp = this.dronePods[i].position;
      const pivot = new THREE.Group();
      pivot.name = `RIG_DroneCap_${String(i + 1).padStart(2, '0')}`;
      pivot.position.set(lp.x, CAP_Y, lp.z - 0.11);
      const lid = new THREE.Mesh(lidGeo, lidMat);
      lid.position.set(0, 0.012, 0.11);
      lid.castShadow = true;
      lid.receiveShadow = true;
      pivot.add(lid);
      const inset = new THREE.Mesh(lidInsetGeo, lidEdgeMat);
      inset.position.set(0, 0.024, 0.11);
      pivot.add(inset);
      const stripe = new THREE.Mesh(lidStripeGeo, lidStripeMat);
      stripe.position.set(0, 0.013, 0.185);
      pivot.add(stripe);
      const hinge = new THREE.Mesh(hingeGeo, lidEdgeMat);
      hinge.position.set(0, 0.0, 0.0);
      pivot.add(hinge);
      // 弹射管口密封圈（固定件，衬托“舱盖打开后露出管口”）
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.092, 0.012, 6, 16), lidEdgeMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(lp.x, CAP_Y - 0.012, lp.z);
      this.turretYaw.add(ring);
      this.turretYaw.add(pivot);
      this.droneCaps.push({ pivot, open: 0, mirror: false });
    }

    // ---- 2) 转向灯：车体四角翼子板顶面（前 z=+3.22，后 z=−3.26；驾驶员左侧 = +X）----
    const lampGeo = new THREE.BoxGeometry(0.15, 0.055, 0.11);
    const lampHousingGeo = new THREE.BoxGeometry(0.19, 0.03, 0.15);
    const housingMat = new THREE.MeshStandardMaterial({ name: 'Signal_Housing', color: 0x1d2024, metalness: 0.8, roughness: 0.42 });
    // 径向辉光贴图（琥珀色）
    const gc = document.createElement('canvas');
    gc.width = gc.height = 64;
    const gctx = gc.getContext('2d')!;
    const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,214,140,1)');
    grad.addColorStop(0.28, 'rgba(255,158,48,0.78)');
    grad.addColorStop(0.62, 'rgba(255,120,20,0.22)');
    grad.addColorStop(1, 'rgba(255,100,10,0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(gc);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    const spots: Array<{ x: number; y: number; z: number; side: 'left' | 'right' }> = [
      { x: 1.03, y: 1.515, z: 3.2, side: 'left' },
      { x: -1.03, y: 1.515, z: 3.2, side: 'right' },
      { x: 1.03, y: 1.515, z: -3.26, side: 'left' },
      { x: -1.03, y: 1.515, z: -3.26, side: 'right' },
    ];
    for (const sp of spots) {
      const housing = new THREE.Mesh(lampHousingGeo, housingMat);
      housing.position.set(sp.x, sp.y - 0.035, sp.z);
      housing.castShadow = false;
      this.root.add(housing);
      const mat = new THREE.MeshBasicMaterial({ name: 'FX_SignalLamp', color: 0x3a2410, toneMapped: false, fog: false });
      const lamp = new THREE.Mesh(lampGeo, mat);
      lamp.position.set(sp.x, sp.y, sp.z);
      this.root.add(lamp);
      const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffb050, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const glow = new THREE.Sprite(glowMat);
      glow.position.set(sp.x, sp.y, sp.z);
      glow.scale.setScalar(0.82);
      this.root.add(glow);
      this.signalLamps.push({ mat, glow, side: sp.side });
    }
  }

  /** 雷达威胁联动（APS 写入）：threat = clamp(1 − 最近来袭弹距离 / 预警距离, 0, 1) */
  setRadarThreat(threat: number): void {
    this.radarThreat = Math.max(0, Math.min(1, threat));
  }

  /** 炮塔回转节点（APS 发射器挂点与瞄准基准） */
  getTurretObject(): THREE.Object3D {
    return this.turretYaw;
  }

  /** 主动防御发射器挂点节点（ARK9_APS_L / ARK9_APS_R，位于炮塔侧颊） */
  getApsPod(side: 'L' | 'R'): THREE.Object3D | null {
    return this.apsPods[side];
  }

  /** v15：模型自带的烟雾弹舱节点（ARK9_SMOKE_L / ARK9_SMOKE_R）——功能直接挂在这两个原有节点上 */
  getSmokePod(side: 'L' | 'R'): THREE.Object3D | null {
    return this.root.getObjectByName(side === 'L' ? 'ARK9_SMOKE_L' : 'ARK9_SMOKE_R') ?? null;
  }

  /** 弹射管数量（= 舱盖数量） */
  droneCapCount(): number {
    return this.droneCaps.length;
  }

  /** 设置第 i 个弹射管舱盖开度（0 = 关闭，1 = 全开 105°；允许 1.0–1.12 的过冲回弹值） */
  setDroneCapOpen(i: number, open: number): void {
    const c = this.droneCaps[i];
    if (!c) return;
    const o = Math.max(0, Math.min(1.12, open));
    c.open = o;
    c.pivot.rotation.x = -o * 1.833; // 105° 全开
  }

  getDroneCapOpen(i: number): number {
    return this.droneCaps[i]?.open ?? 0;
  }

  /** 弹射管轴线（炮塔局部 +Y 的世界方向；用于无人机活塞弹射与物理积分的初始方向） */
  getDroneTubeAxis(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, 1, 0).applyQuaternion(this.turretYaw.getWorldQuaternion(_q2));
  }

  /** 弹射管上端出口中心世界坐标（舱盖下方，管内折叠无人机的顶出起点） */
  getDronePodExitWorld(i: number, out: THREE.Vector3): THREE.Vector3 {
    const p = this.dronePods[i];
    if (!p) return out.copy(this.pos);
    p.getWorldPosition(out);
    return out.addScaledVector(this.getDroneTubeAxis(_v2), 0.14);
  }

  /** 转向灯开关（再次调用同一方向即关闭；关闭时立即熄灭灯罩与辉光） */
  /** v15：自动转向灯 —— steer>0 为右转、<0 为左转；回正 0.9 s 后自动熄灭 */
  private updateSignalAuto(steer: number, dt: number): void {
    if (!this.signalAuto) return;
    const want: 'left' | 'right' | null = steer > 0.28 ? 'right' : steer < -0.28 ? 'left' : null;
    if (want) {
      this.signalHoldT = 0.9;
      if (this.signalMode !== want) {
        this.signalMode = want;
        // 左右切换时立刻改写灯罩（旧实现只在关闭时刷新，导致换向不亮）
        this.applySignalLamps(true);
      }
    } else if (this.signalMode !== 'off') {
      this.signalHoldT -= dt;
      if (this.signalHoldT <= 0) {
        this.signalMode = 'off';
        this.applySignalLamps(false);
      }
    }
  }

  setSignal(mode: 'off' | 'left' | 'right'): 'off' | 'left' | 'right' {
    this.signalMode = mode === 'off' ? 'off' : this.signalMode === mode ? 'off' : mode;
    if (this.signalMode === 'off') this.applySignalLamps(false);
    return this.signalMode;
  }

  /** 点亮/熄灭全部转向灯罩（仅 signalMode 一侧点亮）与对应辉光精灵 */
  private applySignalLamps(on: boolean): void {
    this.signalLit = on;
    for (const l of this.signalLamps) {
      const active = on && l.side === this.signalMode;
      l.mat.color.setHex(active ? 0xffa428 : 0x3a2410);
      (l.glow.material as THREE.SpriteMaterial).opacity = active ? 0.95 : 0;
    }
  }

  getSignalDebug(): { mode: string; lit: boolean; blinks: number; lamps: number } {
    return { mode: this.signalMode, lit: this.signalLit, blinks: this.signalBlinkCount, lamps: this.signalLamps.length };
  }

  /** 玩家坦克静态合并：只合并永不运动的分总成（车体/炮塔壳体/炮座/炮管），保留全部可动部件 */
  private optimizePlayer(softAntenna: boolean): void {
    this.root.updateMatrixWorld(true);
    const hull = this.turretYaw.parent;
    if (hull) {
      const dynHull = new Set<THREE.Object3D>([this.turretYaw]);
      for (const w of this.susWheels) dynHull.add(w.pivot);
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
    // 无人机管内的 6 架折叠无人机保留为独立节点（可被无人机系统隐藏/复位），不并入炮塔静态合并
    for (const p of this.dronePods) dynTurret.add(p);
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
    // v12：合并后的车体网格挂到 ARK9_ROOT 节点下（而非本 rig 的 root）—— 这样整辆车是一个自包含子树，
    // 友军/敌军可以克隆 ARK9_ROOT 子树并以 preMerged 方式复用同一批几何（不再逐辆重新合并）
    const hullNode = this.root.getObjectByName('ARK9_ROOT') ?? this.root;
    const hullMeshes = collectMeshesExcluding(this.root, new Set([this.turretYaw])).filter((m) => {
      // 简洁模式（敌坦/友军）不渲染完全封闭在车体内的内部件：省三角形、无视觉差异
      let o: THREE.Object3D | null = m;
      while (o && o !== this.root) {
        if (o.name.startsWith('ARK9_INT_')) {
          m.removeFromParent();
          return false;
        }
        o = o.parent;
      }
      return true;
    });
    mergeMeshesByMaterial(hullMeshes, hullNode, { castShadow: false, receiveShadow: false });
    const turretMeshes = collectMeshesExcluding(this.turretYaw, new Set([this.gunPitch]));
    mergeMeshesByMaterial(turretMeshes, this.turretYaw, { castShadow: false, receiveShadow: false });
    const pitchMeshes = collectMeshesExcluding(this.gunPitch, new Set([this.gunRecoil]));
    mergeMeshesByMaterial(pitchMeshes, this.gunPitch, { castShadow: false, receiveShadow: false });
    const recoilMeshes = collectMeshesExcluding(this.gunRecoil, new Set());
    mergeMeshesByMaterial(recoilMeshes, this.gunRecoil, { castShadow: false, receiveShadow: false });
  }

  // -------------------------------------------------------------------------
  // v13 LOD：把模板里的 LOD1（中模）/ LOD2（远模）几何挂到车体 / 炮塔 / 火炮控制节点下
  //   —— 挂点跟随控制节点，因此远距离下炮塔旋转、火炮俯仰在 LOD1/2 上同样可见
  // -------------------------------------------------------------------------
  private buildLod(tpl: TankLodTemplate, mapMat?: (base: THREE.Material) => THREE.Material): void {
    const hullNode = this.root.getObjectByName('ARK9_ROOT') ?? this.root;
    const pick = (matName: string): THREE.Material | null => {
      const base = tpl.materials.get(matName);
      if (!base) return null;
      return mapMat ? mapMat(base) : base;
    };
    const mk = (level: 1 | 2, parts: TankLodPart[], parent: THREE.Object3D): THREE.Group => {
      const g = new THREE.Group();
      g.name = `LOD${level}_${parent.name}`;
      g.userData.lodLevel = level;
      for (const part of parts) {
        const mat = pick(part.matName);
        if (!mat) continue;
        const mesh = new THREE.Mesh(part.geometry, mat);
        mesh.name = `LOD${level}_${part.matName}`;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.userData.lodLevel = level;
        g.add(mesh);
      }
      g.visible = false;
      parent.add(g);
      return g;
    };
    this.lod = {
      l1: [mk(1, tpl.l1.hull, hullNode), mk(1, tpl.l1.turret, this.turretYaw), mk(1, tpl.l1.gun, this.gunPitch)],
      l2: [mk(2, tpl.l2.hull, hullNode), mk(2, tpl.l2.turret, this.turretYaw), mk(2, tpl.l2.gun, this.gunPitch)],
    };
    this.lodTris = [tpl.stats.l0Tris, tpl.stats.l1Tris, tpl.stats.l2Tris];
    this.lodL0 = null;
    this.lodLevel = 0;
  }

  /** preMerged 克隆体：LOD 组已经随模板子树一起克隆过来，按名字重新绑定 */
  private bindExistingLod(tpl: TankLodTemplate): void {
    const f = (n: string): THREE.Object3D | null => this.root.getObjectByName(n) ?? null;
    const l1 = [f('LOD1_ARK9_ROOT'), f('LOD1_RIG_Turret_Yaw'), f('LOD1_RIG_Gun_Pitch')];
    const l2 = [f('LOD2_ARK9_ROOT'), f('LOD2_RIG_Turret_Yaw'), f('LOD2_RIG_Gun_Pitch')];
    if (l1.some((o) => !o) || l2.some((o) => !o)) return;
    this.lod = { l1: l1 as THREE.Object3D[], l2: l2 as THREE.Object3D[] };
    this.lodTris = [tpl.stats.l0Tris, tpl.stats.l1Tris, tpl.stats.l2Tris];
    this.lodL0 = null;
    this.lodLevel = 0;
    // 克隆可能带回模板当时的可见性状态：统一复位为 L0 显示
    this.setLod(0, true);
  }

  private isLodSubtree(o: THREE.Object3D): boolean {
    let p: THREE.Object3D | null = o;
    while (p && p !== this.root) {
      if (p.userData && p.userData.lodLevel) return true;
      p = p.parent;
    }
    return false;
  }

  private collectLodL0(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (this.isLodSubtree(o)) return;
      out.push(mesh);
    });
    this.lodL0 = out;
    return out;
  }

  /** v15：低模已整体废弃 —— 任何 setLod 请求都强制显示 L0 原始高模（保留 API 供旧代码/探针调用） */
  setLod(level: TankLodLevel, force = false): void {
    void level;
    void force;
    if (this.lod) {
      const l0 = this.lodL0 ?? this.collectLodL0();
      for (const m of l0) if (!m.visible) m.visible = true;
      for (const g of this.lod.l1) if (g.visible) g.visible = false;
      for (const g of this.lod.l2) if (g.visible) g.visible = false;
    }
    this.lodLevel = 0;
  }

  /**
   * v15 实时距离解算：几何恒为 L0 原模（绝不切换低模），只切换「逐帧开销档」。
   * 返回 0 表示全细节；1 = 远距（关阴影 / 天线简化）；2 = 超远（再关履带链节逐帧运动学）。
   */
  updateLod(camPos: THREE.Vector3, enabled = true, zoomBoost = 1): TankLodLevel {
    const d = this.root.position.distanceTo(camPos) / (zoomBoost > 1 ? zoomBoost : 1);
    const want: TankLodLevel = !enabled ? 0 : d > LOD_TIER2_DIST * (this.lodLevel === 2 ? 0.9 : 1.1) ? 2 : d > LOD_TIER1_DIST * (this.lodLevel >= 1 ? 0.9 : 1.1) ? 1 : 0;
    if (want !== this.lodLevel) {
      const wasShadow = this.lodLevel === 0;
      const nowShadow = want === 0;
      this.lodLevel = want;
      this.lodFar = want >= 1;
      this.lodVeryFar = want >= 2;
      if (wasShadow !== nowShadow) this.setLodShadows(nowShadow);
    }
    return this.lodLevel;
  }

  /** 距离解算档位（0 全细节 / 1 远距 / 2 超远）——几何不变，仅逐帧开销不同 */
  getDetailTier(): number {
    return this.lodLevel;
  }

  getLodLevel(): TankLodLevel {
    return this.lodLevel;
  }

  hasLod(): boolean {
    return !!this.lod;
  }

  /** v13 阴影：仅 L0 网格投射/接收阴影（LOD1/2 永不进阴影通道），透明材质跳过 */
  setLodShadows(on: boolean): void {
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (this.isLodSubtree(o)) return;
      const mat = mesh.material as THREE.Material | THREE.Material[] | null;
      if (Array.isArray(mat) ? mat.some((m) => m && m.transparent) : !!mat && mat.transparent) return;
      mesh.castShadow = on;
      mesh.receiveShadow = on;
    });
  }

  lodDebug(): { level: TankLodLevel; hasLod: boolean; tris: [number, number, number]; meshes: number } {
    let meshes = 0;
    if (this.lod) {
      const groups = this.lodLevel === 0 ? null : this.lodLevel === 1 ? this.lod.l1 : this.lod.l2;
      const list = groups ?? (this.lodL0 ?? this.collectLodL0());
      for (const g of list) {
        g.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) meshes++;
        });
      }
    }
    return { level: this.lodLevel, hasLod: !!this.lod, tris: [this.lodTris[0], this.lodTris[1], this.lodTris[2]], meshes };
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

  // -------------------------------------------------------------------------
  // 支撑查询 / 障碍阻挡
  // -------------------------------------------------------------------------
  /** (wx,wz) 处支撑面世界 y：地形高度与可翻越矮岩顶面取高者 */
  private sampleSupport(wx: number, wz: number, baseY: number): number {
    const g = groundAt(wx, wz);
    const top = climbableTopAt(wx, wz, baseY + 3.0, g, ROCK_CLIMB_MAX);
    return top > g ? top : g;
  }

  /** 车体轮廓探针：是否顶到不可翻越的障碍（残骸 / 晶柱 / 台地 / 高岩） */
  private blockedAt(x: number, z: number): boolean {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    for (let i = 0; i < COLLISION_PROBES.length; i += 2) {
      const lx = COLLISION_PROBES[i];
      const lz = COLLISION_PROBES[i + 1];
      const wx = x + lx * cy + lz * sy;
      const wz = z - lx * sy + lz * cy;
      const g = groundAt(wx, wz);
      const hit = obstacleTopAt(wx, wz, g + 14, g);
      if (hit && hit.y - g > ROCK_CLIMB_MAX) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // 悬挂求解：14 轮最小二乘拟合（车体高度 / 俯仰 / 侧倾）+ 弹簧阻尼 + 逐轮摆臂
  // -------------------------------------------------------------------------
  private solveSuspensionTargets(out: { y: number; p: number; r: number }): void {
    const n = this.susWheels.length;
    if (n === 0) {
      out.y = this.pos.y;
      out.p = 0;
      out.r = 0;
      return;
    }
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const baseY = this.pos.y;
    let sumT = 0;
    let sumLT = 0;
    let sumLL = 0;
    let sumXT = 0;
    let sumXX = 0;
    for (let i = 0; i < n; i++) {
      const w = this.susWheels[i];
      const wx = this.pos.x + w.lx * cy + w.lz * sy;
      const wz = this.pos.z - w.lx * sy + w.lz * cy;
      const sup = this.sampleSupport(wx, wz, baseY);
      w.support = sup;
      const t = sup + WHEEL_H - WHEEL_Y0;
      sumT += t;
      sumLT += w.lz * t;
      sumLL += w.lz * w.lz;
      sumXT += w.lx * t;
      sumXX += w.lx * w.lx;
    }
    // 14 个轮位在 (lx, lz) 上对称分布 → 正规方程对角化，直接闭式解
    let yT = sumT / n;
    const pT = clamp(-sumLT / sumLL, -0.55, 0.55);
    const rT = clamp(sumXT / sumXX, -0.55, 0.55);
    // 硬限位：若某轮压缩量超过 SUSP_BUMP（地形/岩石顶到极限），车体被顶起
    const sp = Math.sin(pT), cp = Math.cos(pT), sr = Math.sin(rT), cr = Math.cos(rT);
    let emax = 0;
    for (let i = 0; i < n; i++) {
      const w = this.susWheels[i];
      const yW = yT + (w.lx * sr + WHEEL_Y0 * cr) * cp - w.lz * sp;
      const c = w.support + WHEEL_H - yW;
      if (c - SUSP_BUMP > emax) emax = c - SUSP_BUMP;
    }
    out.y = yT + emax;
    out.p = pT;
    out.r = rT;
  }

  /** 按当前车体姿态 (pos.y / tiltPitch / tiltRoll) 求逐轮压缩量 → 摆臂摆角 → 轮心圆弧位置 */
  private applySuspensionPose(): void {
    const p = this.tiltPitch;
    const r = this.tiltRoll;
    const sp = Math.sin(p), cp = Math.cos(p), sr = Math.sin(r), cr = Math.cos(r);
    const y = this.pos.y;
    for (let i = 0; i < this.susWheels.length; i++) {
      const w = this.susWheels[i];
      const yW = y + (w.lx * sr + WHEEL_Y0 * cr) * cp - w.lz * sp;
      const cRaw = w.support + WHEEL_H - yW;
      const c = clamp(cRaw, -SUSP_DROOP, SUSP_BUMP);
      w.comp = c;
      w.contact = cRaw <= SUSP_BUMP + 0.006;
      const a = -Math.asin(clamp(c / ARM_LEN, -0.985, 0.985)); // 摆臂绕枢轴（轮后）旋转：压缩 → 抬头
      w.pivot.rotation.x = a;
      w.cy = WHEEL_Y0 - ARM_LEN * Math.sin(a);               // = 0.36 + c
      w.cz = w.lz - ARM_LEN + ARM_LEN * Math.cos(a);         // 圆弧水平收缩量（cm 级）
    }
  }

  /** 悬挂动态：目标位姿由支撑面拟合得到，车体按弹簧-阻尼逼近 → 产生车身滞后 / 回弹 / 俯仰惯性 */
  private updateSuspension(dt: number): void {
    if (this.susWheels.length === 0) return;
    this.solveSuspensionTargets(this._fit);
    const h = Math.min(dt, 0.05);
    const ah = HEAVE_W * HEAVE_W * (this._fit.y - this.pos.y) - 2 * HEAVE_ZETA * HEAVE_W * this.heaveVel;
    this.heaveVel += ah * h;
    this.pos.y += this.heaveVel * h;
    const ap = ROT_W * ROT_W * (this._fit.p - this.tiltPitch) - 2 * ROT_ZETA * ROT_W * this.pitchVel;
    this.pitchVel += ap * h;
    this.tiltPitch += this.pitchVel * h;
    const ar = ROT_W * ROT_W * (this._fit.r - this.tiltRoll) - 2 * ROT_ZETA * ROT_W * this.rollVel;
    this.rollVel += ar * h;
    this.tiltRoll += this.rollVel * h;
    if (!Number.isFinite(this.pos.y)) { this.pos.y = this._fit.y; this.heaveVel = 0; }
    if (!Number.isFinite(this.tiltPitch)) { this.tiltPitch = this._fit.p; this.pitchVel = 0; }
    if (!Number.isFinite(this.tiltRoll)) { this.tiltRoll = this._fit.r; this.rollVel = 0; }
    this.applySuspensionPose();
  }

  /** 敌方 LOD 坦：原四点地形采样（无逐轮悬挂） */
  private updateSimplePose(dt: number): void {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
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

  // -------------------------------------------------------------------------
  // 自适应履带闭合环（车体局部 yz 平面）：诱导轮弧 → 下支（各轮下公切线 + 地形/障碍顶起）→ 主动轮弧 → 上支直线
  // -------------------------------------------------------------------------
  private pushLoop(d: TrackData, y: number, z: number): void {
    const n = d.loopN;
    if (n >= d.loopY.length) return;
    d.loopY[n] = y;
    d.loopZ[n] = z;
    d.loopN = n + 1;
  }

  /** 履带局部 z 处的地面/矮岩支撑高度（换算回车体局部 y，含链节外伸量 TRACK_OUTER） */
  private trackGroundLocalY(d: TrackData, zLocal: number): number {
    const cyw = Math.cos(this.yaw);
    const syw = Math.sin(this.yaw);
    const xc = d.x;
    let sup = -Infinity;
    // 履带板宽 ±0.336：内外两侧各取一点，取较高支撑（履带压在最高点上）
    for (let e = -1; e <= 1; e += 2) {
      const lx = xc + e * 0.24;
      const wx = this.pos.x + lx * cyw + zLocal * syw;
      const wz = this.pos.z - lx * syw + zLocal * cyw;
      const s = this.sampleSupport(wx, wz, this.pos.y);
      if (s > sup) sup = s;
    }
    const p = this.tiltPitch;
    const r = this.tiltRoll;
    const cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(r), sr = Math.sin(r);
    const ly = ((sup - this.pos.y + zLocal * sp) / cp - xc * sr) / cr; // 世界支撑面 → 车体局部 y
    return ly + TRACK_OUTER;
  }

  /** 下支一段：切点 A → 切点 B 的直线，叠加地形/矮岩顶起（max），按 ~0.085 m 采样（不含起点，含终点） */
  private pushBottomSegment(d: TrackData, az: number, ay: number, bz: number, by: number): void {
    const dz = bz - az;
    const dy = by - ay;
    const len = Math.hypot(dz, dy);
    const steps = Math.max(1, Math.ceil(len / 0.085));
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      const z = az + dz * f;
      let y = ay + dy * f;
      if (k < steps) {
        const gy = this.trackGroundLocalY(d, z);
        if (gy > y) y = Math.min(gy, y + DRAPE_MAX);
      }
      this.pushLoop(d, y, z);
    }
  }

  /** 构建一侧履带的闭合环（写入 d.loopY/loopZ/loopS/loopLen） */
  private buildLoop(d: TrackData): void {
    const wl = this.susBySide[d.sideIdx];
    const cz = this._cz, cyy = this._cyy, cr = this._cr;
    const idz = IDLER_Z + d.idlerDz;
    cz[0] = idz; cyy[0] = IDLER_Y; cr[0] = R_IDLER;
    for (let i = 0; i < 7; i++) {
      const w = wl[i];
      cz[i + 1] = w.cz; cyy[i + 1] = w.cy; cr[i + 1] = R_WHEEL;
    }
    cz[8] = SPROCKET_Z; cyy[8] = SPROCKET_Y; cr[8] = R_SPROCKET;
    // 下公切线（front → rear）：g = 0 诱导轮→轮1 … g = 7 轮7→主动轮
    for (let g = 0; g < 8; g++) {
      const t = circleTangent(cz[g], cyy[g], cr[g], cz[g + 1], cyy[g + 1], cr[g + 1], true);
      this._taz[g] = t[0]; this._tay[g] = t[1]; this._tbz[g] = t[2]; this._tby[g] = t[3];
      this._taAng[g] = Math.atan2(t[1] - cyy[g], t[0] - cz[g]);
      this._tbAng[g] = Math.atan2(t[3] - cyy[g + 1], t[2] - cz[g + 1]);
    }
    // 上公切线：主动轮 ↔ 诱导轮
    const up = circleTangent(SPROCKET_Z, SPROCKET_Y, R_SPROCKET, idz, IDLER_Y, R_IDLER, false);
    const tsZ = up[0], tsY = up[1], tiZ = up[2], tiY = up[3];
    const angTopS = Math.atan2(tsY - SPROCKET_Y, tsZ - SPROCKET_Z);
    const angTopI = Math.atan2(tiY - IDLER_Y, tiZ - idz);

    d.loopN = 0;
    // 1) 诱导轮包角：顶部切点 → 前缘 → 底部切点（角度递减，扫过约 π）
    {
      let sw = angTopI - this._taAng[0];
      while (sw < Math.PI * 0.5) sw += Math.PI * 2;
      while (sw > Math.PI * 1.5) sw -= Math.PI * 2;
      const steps = Math.max(2, Math.ceil((sw * R_IDLER) / 0.07));
      for (let k = 0; k <= steps; k++) {
        const ph = angTopI - (sw * k) / steps;
        this.pushLoop(d, IDLER_Y + R_IDLER * Math.sin(ph), idz + R_IDLER * Math.cos(ph));
      }
    }
    const i1 = d.loopN - 1;
    // 2) 下支 8 段切线 + 7 个负重轮底包角
    for (let g = 0; g < 8; g++) {
      this.pushBottomSegment(d, this._taz[g], this._tay[g], this._tbz[g], this._tby[g]);
      if (g < 7) {
        const c = g + 1;
        let sw = this._tbAng[g] - this._taAng[g + 1];
        while (sw > Math.PI) sw -= Math.PI * 2;
        while (sw < -Math.PI) sw += Math.PI * 2;
        const r = cr[c];
        const steps = Math.max(1, Math.ceil((Math.abs(sw) * r) / 0.07));
        const b0 = this._tbAng[g];
        for (let k = 1; k <= steps; k++) {
          const ph = b0 - (sw * k) / steps;
          this.pushLoop(d, cyy[c] + r * Math.sin(ph), cz[c] + r * Math.cos(ph));
        }
      }
    }
    const i2 = d.loopN - 1;
    // 3) 主动轮包角：底部切点 → 后缘 → 顶部切点（角度递减，扫过约 π）
    {
      const b0 = this._tbAng[7];
      let sw = b0 - angTopS;
      while (sw < Math.PI * 0.5) sw += Math.PI * 2;
      while (sw > Math.PI * 1.5) sw -= Math.PI * 2;
      const steps = Math.max(2, Math.ceil((sw * R_SPROCKET) / 0.07));
      for (let k = 1; k <= steps; k++) {
        const ph = b0 - (sw * k) / steps;
        this.pushLoop(d, SPROCKET_Y + R_SPROCKET * Math.sin(ph), SPROCKET_Z + R_SPROCKET * Math.cos(ph));
      }
    }
    const i3 = d.loopN - 1;
    // 4) 上支直线：主动轮上切点 → 诱导轮上切点（闭合边由末点回到点 0）
    {
      const len = Math.hypot(tiZ - tsZ, tiY - tsY);
      const steps = Math.max(1, Math.ceil(len / 0.25));
      for (let k = 1; k < steps; k++) {
        const f = k / steps;
        this.pushLoop(d, tsY + (tiY - tsY) * f, tsZ + (tiZ - tsZ) * f);
      }
    }
    // 累积弧长（闭合）
    const n = d.loopN;
    const LY = d.loopY, LZ = d.loopZ, LS = d.loopS;
    let s = 0;
    LS[0] = 0;
    for (let i = 1; i < n; i++) {
      s += Math.hypot(LY[i] - LY[i - 1], LZ[i] - LZ[i - 1]);
      LS[i] = s;
    }
    d.loopLen = s + Math.hypot(LY[0] - LY[n - 1], LZ[0] - LZ[n - 1]);
    d.partLen = [LS[i1], LS[i2], LS[i3], d.loopLen];
  }

  /** 环上弧长 s（自动取模，含末段闭合边）→ 局部 (y,z) */
  private pointAt(d: TrackData, s: number, out: { y: number; z: number }): void {
    const L = d.loopLen;
    const n = d.loopN;
    let ss = s % L;
    if (ss < 0) ss += L;
    const S = d.loopS;
    const last = n - 1;
    if (ss >= S[last]) {
      const f = (ss - S[last]) / Math.max(1e-9, L - S[last]);
      out.y = d.loopY[last] + (d.loopY[0] - d.loopY[last]) * f;
      out.z = d.loopZ[last] + (d.loopZ[0] - d.loopZ[last]) * f;
      return;
    }
    let lo = 0, hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (S[mid] <= ss) lo = mid; else hi = mid;
    }
    const f = (ss - S[lo]) / Math.max(1e-9, S[hi] - S[lo]);
    out.y = d.loopY[lo] + (d.loopY[hi] - d.loopY[lo]) * f;
    out.z = d.loopZ[lo] + (d.loopZ[hi] - d.loopZ[lo]) * f;
  }

  /**
   * 链节沿闭合环等弧长重采样并写入链节节点位姿：
   *  - 弧位 s_i = (dist + i·L/74) mod L，位置 = 环上对应点 (x_side, y, z)
   *  - 朝向：切线角 θ = atan2(Δy, Δz) → q = Rx(π − θ)（链节几何前向为局部 −Z，与 GLB 静置姿态一致）
   */
  private applyTrackLinks(d: TrackData): void {
    const n = d.objs.length;
    if (n === 0 || d.loopN < 3) return;
    const L = d.loopLen;
    const pitch = L / n;
    let s0 = d.dist % L;
    if (s0 < 0) s0 += L;
    const delta = 0.055;
    for (let i = 0; i < n; i++) {
      let s = s0 + i * pitch;
      if (s >= L) s -= L;
      this.pointAt(d, s, _pa);
      this.pointAt(d, s - delta, _pb);
      this.pointAt(d, s + delta, _pc);
      const theta = Math.atan2(_pc.y - _pb.y, _pc.z - _pb.z);
      const o = d.objs[i];
      o.position.set(d.x, _pa.y, _pa.z);
      o.quaternion.setFromAxisAngle(_axisX, Math.PI - theta);
    }
    this.updateTrackInstances(d);
  }

  /** 重建一侧履带：诱导轮张紧器维持环长 → 诱导轮滑移 → 链节重采样 */
  private refreshTrack(d: TrackData): void {
    if (this.susBySide[d.sideIdx].length === 0) return;
    this.buildLoop(d);
    let err = TRACK_NOMINAL_LEN - d.loopLen;
    if (Math.abs(err) > 0.0015) {
      d.idlerDz = clamp(d.idlerDz + err * 0.5, IDLER_DZ_MIN, IDLER_DZ_MAX);
      this.buildLoop(d);
      err = TRACK_NOMINAL_LEN - d.loopLen;
      if (Math.abs(err) > 0.004) {
        d.idlerDz = clamp(d.idlerDz + err * 0.5, IDLER_DZ_MIN, IDLER_DZ_MAX);
        this.buildLoop(d);
      }
    }
    for (const id of this.idlers) {
      if (id.side === d.side) id.obj.position.z = id.baseZ + d.idlerDz;
    }
    this.applyTrackLinks(d);
  }

  get turretWorldYaw(): number {
    return this.yaw + this.turretYawAngle;
  }

  triggerRecoil(): void {
    this.recoilT = 0;
    // 后坐冲量激起天线软体摆动（车体后坐 → 天线前甩 + 随机侧摆）；同时给车身一个俯仰/垂向冲击
    if (this.antennas.length > 0) {
      this.antBend.vz += 1.25;
      this.antBend.vx += (Math.random() - 0.5) * 0.55;
    }
    if (!this.simple) {
      this.pitchVel += 0.10;
      this.heaveVel += 0.12;
    }
  }

  toggleDeploy(): void {
    this.deployTarget = this.deployTarget > 0.5 ? 0 : 1;
  }

  /** 同步世界矩阵（每帧主循环在 update 之后调用一次，getMuzzle 等只读缓存矩阵） */
  syncWorld(): void {
    this.root.updateMatrixWorld(true);
  }

  /** 立即贴地并清除俯仰/侧倾（关卡切换 / 战斗重置时调用；玩家坦同时把悬挂解到静平衡） */
  snapToTerrain(): void {
    if (this.simple) {
      const gy = groundAt(this.pos.x, this.pos.z);
      this.pos.y = gy;
      this.tiltPitch = 0;
      this.tiltRoll = 0;
      this.root.position.copy(this.pos);
      this.root.rotation.set(0, this.yaw, 0);
      this.root.updateMatrixWorld(true);
      return;
    }
    this.heaveVel = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.solveSuspensionTargets(this._fit);
    this.pos.y = this._fit.y;
    this.tiltPitch = this._fit.p;
    this.tiltRoll = this._fit.r;
    this.applySuspensionPose();
    this.root.position.copy(this.pos);
    this.root.rotation.set(this.tiltPitch, this.yaw, this.tiltRoll);
    this.trackL.idlerDz = 0;
    this.trackR.idlerDz = 0;
    this.refreshTrack(this.trackL);
    this.refreshTrack(this.trackR);
    for (const w of this.susWheels) w.lastComp = w.comp;
    this.root.updateMatrixWorld(true);
  }

  /** 主循环：dt 秒，input 为驾驶/手动微调输入 */
  update(dt: number, input: DriveInput): void {
    this.time += dt;

    // ---- 车体纵向速度 ----
    // v12：按住 Shift 请求引擎加力 —— 巡航 22.3 km/h（MAX_FWD）之上由涡轮加力段把车速推到 50 km/h
    const wantBoost = input.boost === true && input.throttle > 0.05;
    this.boost = wantBoost;
    const cruise = input.throttle >= 0 ? input.throttle * MAX_FWD : input.throttle * MAX_REV;
    const targetSpeed = wantBoost ? Math.max(cruise, Math.min(1, input.throttle) * BOOST_SPEED) : cruise;
    if (Math.abs(input.throttle) < 0.01) {
      const dec = 2.4 * dt;
      this.speed = Math.sign(this.speed) * Math.max(0, Math.abs(this.speed) - dec);
    } else {
      const diff = targetSpeed - this.speed;
      const reversing = Math.sign(diff) !== Math.sign(this.speed) && Math.abs(this.speed) > 0.05;
      const spooling = wantBoost && this.speed > MAX_FWD * 0.5;   // 加力加速段：涡轮建压，推力增长较缓（3.6 m/s²）
      const bleeding = !wantBoost && this.speed > MAX_FWD + 0.01; // 松开加力：泄压回落至巡航
      const rate = (reversing ? 8.0 : spooling ? 3.6 : bleeding ? 3.2 : 4.8) * dt;
      this.speed += Math.sign(diff) * Math.min(Math.abs(diff), rate);
    }
    this.boostK += ((wantBoost ? 1 : 0) - this.boostK) * Math.min(1, dt * 3.2);

    // ---- 转向（履带差速 / 原地转向）----
    // Three.js 中 +Y 旋转会把车头 +Z 转向 +X（即驾驶员左侧），因此右转 (steer>0) 取负号
    const steerMax = 0.68 + 0.10 * Math.min(1, Math.abs(this.speed) / MAX_FWD);
    const targetYawRate = -clamp(input.steer, -1, 1) * steerMax;
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * 5.0);
    if (Math.abs(input.steer) < 0.01 && Math.abs(this.yawRate) < 0.01) this.yawRate = 0;
    this.yaw += this.yawRate * dt;
    // v15：转向灯自动联动（打方向即亮对应侧，回正后延时熄灭）
    this.updateSignalAuto(input.steer, dt);

    // ---- 位置积分（玩家坦：车体轮廓撞到残骸/晶柱/台地/高岩时阻挡并尝试单轴滑动）----
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const ds = this.speed * dt;
    // v12：沙漠地图面积 ×5 后旧 ±950 硬边界会卡住玩家 —— 只在无关卡边界时用默认 ±950，有 bounds 时由 bounds 约束
    const lim = this.bounds ? 6000 : 950;
    const nx = clamp(this.pos.x + fx * ds, -lim, lim);
    const nz = clamp(this.pos.z + fz * ds, -lim, lim);
    if (this.simple) {
      this.pos.x = nx;
      this.pos.z = nz;
    } else if (Math.abs(ds) > 1e-6) {
      if (!this.blockedAt(nx, nz)) {
        this.pos.x = nx;
        this.pos.z = nz;
      } else {
        // 被不可翻越障碍挡住：尝试沿单轴滑动（只接受真正产生位移的分量），都不行则停车
        let moved = false;
        if (Math.abs(nx - this.pos.x) > 1e-6) {
          if (!this.blockedAt(nx, this.pos.z)) {
            this.pos.x = nx;
            moved = true;
          }
        }
        if (!moved && Math.abs(nz - this.pos.z) > 1e-6) {
          if (!this.blockedAt(this.pos.x, nz)) {
            this.pos.z = nz;
            moved = true;
          }
        }
        if (moved) this.speed *= 0.86;
        else this.speed = 0;
      }
    }
    if (this.bounds) {
      this.pos.x = clamp(this.pos.x, this.bounds.xMin, this.bounds.xMax);
      this.pos.z = clamp(this.pos.z, this.bounds.zMin, this.bounds.zMax);
    }
    this.odometer += Math.abs(ds);

    // ---- 姿态：玩家坦 = 14 轮悬挂解算 + 弹簧阻尼；敌方 LOD 坦 = 原四点地形采样 ----
    if (this.simple) this.updateSimplePose(dt);
    else this.updateSuspension(dt);
    this.root.position.copy(this.pos);
    this.root.rotation.set(this.tiltPitch, this.yaw, this.tiltRoll);

    // ---- 左右履带线速度 / 行走弧长 / 轮系滚转 / 履带自适应闭合环 ----
    const vL = this.speed + this.yawRate * TRACK_HALF;
    const vR = this.speed - this.yawRate * TRACK_HALF;
    const trackMoving = Math.abs(vL) > 1e-4 || Math.abs(vR) > 1e-4;
    if (!this.simple) {
      if (trackMoving) {
        this.trackL.dist += vL * dt;
        this.trackR.dist += vR * dt;
        for (const w of this.wheels) w.obj.rotateX(((w.side === 'L' ? vL : vR) / w.radius) * dt);
        for (const s of this.sprockets) s.obj.rotateX(((s.side === 'L' ? vL : vR) / 0.332) * dt);
        for (const s of this.idlers) s.obj.rotateX(((s.side === 'L' ? vL : vR) / 0.292) * dt);
        for (const r of this.rollers) r.obj.rotateX(((r.side === 'L' ? vL : vR) / 0.108) * dt);
      }
      // 行驶 / 悬挂形变 / 弹簧未静止时重建闭合环并重采样链节；完全静止且稳定时跳过
      let need = trackMoving || this.trackL.loopN === 0;
      if (!need) {
        for (let i = 0; i < this.susWheels.length; i++) {
          if (Math.abs(this.susWheels[i].comp - this.susWheels[i].lastComp) > 4e-4) { need = true; break; }
        }
      }
      if (!need && Math.abs(this.heaveVel) + Math.abs(this.pitchVel) + Math.abs(this.rollVel) > 6e-4) need = true;
      if (need) {
        this.refreshTrack(this.trackL);
        this.refreshTrack(this.trackR);
        for (const w of this.susWheels) w.lastComp = w.comp;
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
      let fx2 = -latAcc * 3.0 - yawAcc * 0.9;
      let fz2 = -accF * 3.0 - this.speed * Math.abs(this.speed) * 0.16;
      const sn = Math.min(1, Math.abs(this.speed) / 6.2 + Math.abs(this.yawRate) * 0.3);
      const turb = 1.0 + sn * 2.2;
      fx2 += (Math.sin(this.antTime * 3.3) * 0.55 + Math.sin(this.antTime * 7.1 + 1.3) * 0.3) * turb;
      fz2 += (Math.sin(this.antTime * 2.1 + 0.7) * 0.35 + Math.sin(this.antTime * 9.7) * 0.22) * turb;
      // 旋转到炮塔局部系
      const th = this.turretYawAngle;
      const cs = Math.cos(th);
      const snT = Math.sin(th);
      const lx = fx2 * cs - fz2 * snT;
      const lz = fx2 * snT + fz2 * cs;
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
    // 雷达阵列常转：行军姿态慢速扫描（1.15 rad/s），战斗姿态桅杆升起后提速至 2.1 rad/s
    if (this.mastSpin) {
      // 待机 1.15 rad/s → 战斗姿态 +0.95 → v11 威胁联动：来袭弹越近越快（threat 0..1 → +8.2·threat² rad/s）
      const th = Math.max(0, Math.min(1, this.radarThreat));
      this.radarSpinRate = 1.15 + e * 0.95 + th * th * 8.2;
      this.radarAngle = (this.radarAngle + dt * this.radarSpinRate) % (Math.PI * 2);
      this.mastSpin.rotation.y = this.radarAngle;
    }

    // ---- v11 转向灯：1.6 Hz 闪烁（亮 52% / 灭 48%），亮时灯罩自发光色 + 辉光 ----
    if (this.signalLamps.length > 0) {
      const on = this.signalMode !== 'off' && this.time * 1.6 % 1 < 0.52;
      if (on !== this.signalLit) {
        if (on) this.signalBlinkCount++;
        this.applySignalLamps(on);
      }
    }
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

  /** 炮口制退器世界信息：中心点、左右侧喷口方向、后向泄流方向、前向与口径（用于 v10 制退烟流/激波特效） */
  getBrakeInfo(): BrakeInfo {
    const center = new THREE.Vector3(0, 0, TankRig.BRAKE_LOCAL_Z).applyMatrix4(this.gunRecoil.matrixWorld);
    const q = new THREE.Quaternion().setFromRotationMatrix(this.gunRecoil.matrixWorld);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q).normalize();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize();
    const left = right.clone().negate();
    const back = forward.clone().negate();
    const m = this.getMuzzle();
    return { center, left, right, back, forward, caliber: 0.13, muzzle: m.origin };
  }

  /** 无人机弹射管数量（6） */
  dronePodCount(): number {
    return this.dronePods.length;
  }

  /** 第 i 个无人机弹射管内无人机（折叠态）的世界坐标 */
  getDronePodWorld(i: number, out: THREE.Vector3): THREE.Vector3 {
    const p = this.dronePods[i];
    if (!p) return out.set(this.pos.x, this.pos.y + 2, this.pos.z);
    return p.getWorldPosition(out);
  }

  /** 发射后隐藏 / 复位弹射管内的折叠无人机模型 */
  setDronePodVisible(i: number, v: boolean): void {
    const p = this.dronePods[i];
    if (p) p.visible = v;
  }

  /** 第 i 个弹射管内折叠无人机节点（用于读取 PBR 材质表） */
  getDronePodObject(i: number): THREE.Object3D | null {
    return this.dronePods[i] ?? null;
  }

  /** 雷达调试状态（验收：旋转角是否随时间递增） */
  getRadarDebug(): { angle: number; rate: number; hasNode: boolean } {
    return { angle: this.radarAngle, rate: this.radarSpinRate, hasNode: !!this.mastSpin };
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

  /** 悬挂 / 履带调试状态（验收用） */
  getSuspensionDebug(): {
    simple: boolean;
    wheels: Array<{ side: string; idx: number; comp: number; contact: boolean; support: number; cy: number }>;
    contactCount: number;
    compMin: number;
    compMax: number;
    heaveY: number;
    heaveVel: number;
    pitchDeg: number;
    rollDeg: number;
    pitchVel: number;
    rollVel: number;
    idlerDz: [number, number];
    loopLen: [number, number];
    loopN: [number, number];
    links: [number, number];
    loopPartsL: number[];
    linkSampleL: Array<{ pos: number[]; fwd: number[] }>;
  } | null {
    if (this.simple) return null;
    let cMin = Infinity, cMax = -Infinity, contact = 0;
    const wheels = this.susWheels.map((w) => {
      if (w.comp < cMin) cMin = w.comp;
      if (w.comp > cMax) cMax = w.comp;
      if (w.contact) contact++;
      return {
        side: w.side,
        idx: w.idx,
        comp: Number(w.comp.toFixed(4)),
        contact: w.contact,
        support: Number(w.support.toFixed(3)),
        cy: Number(w.cy.toFixed(4)),
      };
    });
    const sample = (d: TrackData): Array<{ pos: number[]; fwd: number[] }> => {
      const out: Array<{ pos: number[]; fwd: number[] }> = [];
      const n = d.objs.length;
      for (let i = 0; i < n; i += 6) {
        const o = d.objs[i];
        const q = o.quaternion;
        // 局部 −Z（链节前向）经四元数旋转
        const v = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        out.push({
          pos: [Number(o.position.x.toFixed(3)), Number(o.position.y.toFixed(3)), Number(o.position.z.toFixed(3))],
          fwd: [Number(v.x.toFixed(3)), Number(v.y.toFixed(3)), Number(v.z.toFixed(3))],
        });
      }
      return out;
    };
    return {
      simple: false,
      wheels,
      contactCount: contact,
      compMin: Number(cMin.toFixed(4)),
      compMax: Number(cMax.toFixed(4)),
      heaveY: Number(this.pos.y.toFixed(4)),
      heaveVel: Number(this.heaveVel.toFixed(4)),
      pitchDeg: Number(((this.tiltPitch * 180) / Math.PI).toFixed(3)),
      rollDeg: Number(((this.tiltRoll * 180) / Math.PI).toFixed(3)),
      pitchVel: Number(this.pitchVel.toFixed(4)),
      rollVel: Number(this.rollVel.toFixed(4)),
      idlerDz: [Number(this.trackL.idlerDz.toFixed(4)), Number(this.trackR.idlerDz.toFixed(4))],
      loopLen: [Number(this.trackL.loopLen.toFixed(4)), Number(this.trackR.loopLen.toFixed(4))],
      loopN: [this.trackL.loopN, this.trackR.loopN],
      links: [this.trackL.objs.length, this.trackR.objs.length],
      loopPartsL: this.trackL.partLen ? this.trackL.partLen.map((v) => Number(v.toFixed(3))) : [],
      linkSampleL: sample(this.trackL),
    };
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