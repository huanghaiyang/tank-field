import * as THREE from 'three';
import { sound } from './audio';
import type { Effects } from './effects';
import type { EnemyTanks, IncomingThreat } from './enemy_tanks';
import { groundAt } from './terrain';
import type { TankRig } from './tank';

/**
 * 主动防御系统 APS（v15：功能移植到模型自带的近防弹舱）
 *  - 不再程序化新建发射器模型：直接绑定 GLB 上已有的 ARK9_APS_L / ARK9_APS_R（aps_housing 网格）作为回转发射器，
 *    ARK9_SMOKE_L / ARK9_SMOKE_R（smoke_mount）作为烟雾弹舱 —— 与美术模型完全一致，不额外挂「可选装弹舱」。
 *  - 每侧 2 管（由弹舱原有双管位置给出管口偏移），管内无新增弹体模型（原模型自身管口即为空管）。
 *  - 真实弹道：来袭弹（IncomingThreat 带速度）按  p(τ)=p0+v·τ−½gτ²  外推，
 *    拦截解算迭代求 T = flightTime(|target(T) + ½gT²ŷ − p0|)，其中 flightTime 用二次阻力解析式 T = (e^{kD}−1)/(k·v0)；
 *  - 拦截弹按 240 Hz 子步积分（重力 + 二次阻力 + 侧向过载受限的指令制导：每子步重解交汇点，速度矢量以 ≤ a_max 的角速率转向），
 *    近炸引信 KILL_RADIUS 内起爆（effects.apsDonut 空心环状爆轰 + cancelShot + notifyIntercepted + 破片）；
 *  - 烟雾弹：装甲受损后自动从 ARK9_SMOKE_L/R 投放烟幕（无需手动按键）。
 */

const G = 9.81;
/** 拦截弹出管速度（电磁弹射，m/s） */
const APS_V0 = 185;
/** 二次阻力系数 k = ½ρCdA/m（1/m）：m = 1.7 kg, A = π·0.035² = 0.00385 m², Cd = 0.32, ρ = 1.18 */
const APS_DRAG_K = 4.3e-4;
/** 侧向过载限制（m/s²，约 26 g） */
const APS_MAX_ACCEL = 260;
/** 近炸引信半径（m） */
const KILL_RADIUS = 2.6;
const MAX_FLIGHT = 4.2;
const RELOAD_TIME = 3.0;
const TUBES_PER_SIDE = 2;
/** 拦截点允许的最远距车距离（m） */
const MAX_INTERCEPT_RANGE = 62;
/** 雷达预警 / 威胁统计距离（m） */
const ENGAGE_RANGE = 110;
const GIMBAL_MIN_EL = -0.22;
const GIMBAL_MAX_EL = 1.45;
const SUBSTEP = 1 / 240;

const _q1 = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _mBasis = new THREE.Matrix4();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _qTarget = new THREE.Quaternion();
const _qRecoil = new THREE.Quaternion();
const _mInv = new THREE.Matrix4();

interface Tube {
  side: 'L' | 'R';
  idx: number;
  xOff: number;
  loaded: boolean;
  reload: number;
  /** v15：不再为弹舱新建弹体模型（原模型管口本身就是空的） */
  round: THREE.Object3D | null;
}

interface Gimbal {
  side: 'L' | 'R';
  /** 发射器在炮塔局部坐标系中的挂点（= 原模型 ARK9_APS_L/R 的位置） */
  pivot: THREE.Vector3;
  /** v15：直接复用模型节点本身作为回转体 */
  node: THREE.Object3D;
  restQuat: THREE.Quaternion;
  /** 模型节点静止时在炮塔空间的朝向（+Z 视为管口轴向） */
  baseDir: THREE.Vector3;
  aimDir: THREE.Vector3;
  recoil: number;
  tubes: Tube[];
}

interface Interceptor {
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  targetShellId: number;
  targetShotId: number;
  targetOwnerId: number;
  /** 发射时解算的预计飞行时间 */
  plannedT: number;
  trail: THREE.Line;
  trailPos: Float32Array;
  trailCount: number;
  trailTimer: number;
  trailMat: THREE.LineBasicMaterial;
  alive: boolean;
  closest: number;
}

export interface InterceptSolution {
  ok: boolean;
  dir: THREE.Vector3;
  /** 预计飞行时间（s） */
  t: number;
  /** 预测交汇点（世界坐标） */
  point: THREE.Vector3;
  /** 交汇点距玩家车体水平距离（m） */
  fromTank: number;
  reason?: string;
}

/** 二次阻力下的飞行距离：dv/dt = −k v² → x(t) = ln(1 + k v0 t) / k（拦截弹自身动力学，与 update() 的解析衰减一致） */
function interceptReach(t: number, v0: number): number {
  return Math.log(1 + APS_DRAG_K * v0 * t) / APS_DRAG_K;
}

/** 目标弹在 tau 秒后的弹道位置：p(τ) = p0 + v·τ − ½ g τ² ŷ（忽略其 0.00018 的弱阻力，0.3 s 内误差 < 0.3 m，由在线重解修正） */
function targetAt(tp: THREE.Vector3, tv: THREE.Vector3, tau: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(tp.x + tv.x * tau, tp.y + tv.y * tau - 0.5 * G * tau * tau, tp.z + tv.z * tau);
}

/** 拦截弹在 T 秒内能否（按二次阻力射程）够到目标 T 秒后的位置（含 ½gT² 重力下坠补偿） */
function interceptGap(p0: THREE.Vector3, v0: number, tp: THREE.Vector3, tv: THREE.Vector3, T: number): number {
  targetAt(tp, tv, T, _vA);
  _vA.y += 0.5 * G * T * T;
  return interceptReach(T, v0) - _vB.copy(_vA).sub(p0).length();
}

/** 拦截弹飞行净空：交汇点须高于当地地形 clearance 米，且发射管→交汇点视线全程不擦地（否则拦截弹会先钻进沙丘） */
function interceptClear(p0: THREE.Vector3, pt: THREE.Vector3, clearance: number): boolean {
  if (pt.y < groundAt(pt.x, pt.z) + clearance) return false;
  const steps = 14;
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const x = p0.x + (pt.x - p0.x) * f;
    const z = p0.z + (pt.z - p0.z) * f;
    const y = p0.y + (pt.y - p0.y) * f;
    if (y < groundAt(x, z) + 0.3) return false;
  }
  return true;
}

/**
 * 拦截解算：从 p0 以初速 v0 发射（二次阻力 k = APS_DRAG_K），求交汇时间 T 与发射方向 dir。
 * 方程 f(T) = ln(1 + k·v0·T)/k − | p_target(T) + ½gT²ŷ − p0 | = 0，限定 T ∈ (0, min(MAX_FLIGHT, remaining − 8 ms)]。
 * 初版用定点迭代 T ← ballisticTime(|目标(T) − p0|) 求解——当来袭弹速度大于拦截弹（260 > 185 m/s）时该映射的
 * 压缩因子 vs/vm > 1，迭代发散到 T≈0.01 s 的伪解（表现为拦截弹朝「当前弹位」发射、飞 0.1 s 后脱靶）。
 * 现改为对 f(T) 二分：f(0) = −D < 0，若 f(Tmax) ≥ 0 则区间内必有根（来弹逼近时 f 单调递增，30 次二分到 1e-9 s）。
 */
export function solveIntercept(
  p0: THREE.Vector3,
  v0: number,
  tp: THREE.Vector3,
  tv: THREE.Vector3,
  remaining: number,
  out?: InterceptSolution
): InterceptSolution {
  const res: InterceptSolution = out ?? { ok: false, dir: new THREE.Vector3(), t: 0, point: new THREE.Vector3(), fromTank: 0, reason: undefined };
  res.ok = false;
  res.reason = undefined;
  const tMax = Math.min(MAX_FLIGHT, remaining - 0.008);
  if (!(tMax > 0.012) || !(v0 > 1)) {
    res.t = 0;
    res.point.copy(tp);
    res.dir.set(0, 0, 1);
    res.reason = 'too-late';
    return res;
  }
  // 取「最早的正根」：f(0) = −D < 0；沿 [0, tMax] 均匀扫描找到第一次 f ≥ 0 的区间再二分。
  // （不能只看 f(tMax) 的符号：弹丸从拦截弹旁掠过、飞远之后 f 会二次变号，f(tMax) < 0 也可能在区间内早已有根。）
  const SCAN = 48;
  let lo = 0;
  let hi = -1;
  for (let i = 1; i <= SCAN; i++) {
    const T = (tMax * i) / SCAN;
    if (interceptGap(p0, v0, tp, tv, T) >= 0) {
      lo = (tMax * (i - 1)) / SCAN;
      hi = T;
      break;
    }
  }
  if (hi < 0) {
    targetAt(tp, tv, tMax, res.point);
    res.t = tMax;
    res.dir.copy(res.point).sub(p0);
    res.dir.y += 0.5 * G * tMax * tMax;
    if (res.dir.lengthSq() < 1e-9) res.dir.set(0, 0, 1);
    res.dir.normalize();
    res.reason = 'too-late';
    return res;
  }
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    if (interceptGap(p0, v0, tp, tv, mid) >= 0) hi = mid;
    else lo = mid;
  }
  const T = hi;
  targetAt(tp, tv, T, _vA);
  res.t = T;
  res.point.copy(_vA);
  _vA.y += 0.5 * G * T * T;
  res.dir.copy(_vA).sub(p0);
  if (res.dir.lengthSq() < 1e-9) res.dir.set(0, 0, 1);
  res.dir.normalize();
  res.ok = T >= 0.01;
  if (!res.ok) res.reason = 'bad-time';
  return res;
}

function makeInterceptorModel(mats: {
  body: THREE.Material;
  fin: THREE.Material;
  glow: THREE.Material;
}): THREE.Group {
  const g = new THREE.Group();
  g.name = 'FX_APS_Missile';
  const bodyGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.24, 12);
  bodyGeo.rotateX(Math.PI / 2);
  const body = new THREE.Mesh(bodyGeo, mats.body);
  body.position.z = -0.04;
  g.add(body);
  const noseGeo = new THREE.ConeGeometry(0.034, 0.14, 12);
  noseGeo.rotateX(Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, mats.body);
  nose.position.z = 0.15;
  g.add(nose);
  const finGeo = new THREE.BoxGeometry(0.006, 0.06, 0.085);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const fin = new THREE.Mesh(finGeo, mats.fin);
    fin.position.set(Math.cos(a) * 0.042, Math.sin(a) * 0.042, -0.135);
    fin.rotation.z = a - Math.PI / 2;
    g.add(fin);
  }
  // 制导舱光学窗（青色自发光环）
  const bandGeo = new THREE.TorusGeometry(0.0355, 0.006, 6, 14);
  const band = new THREE.Mesh(bandGeo, mats.glow);
  band.position.z = 0.085;
  g.add(band);
  // 尾部电磁弹射电枢辉光
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), mats.glow);
  tail.position.z = -0.175;
  tail.scale.z = 1.5;
  g.add(tail);
  g.traverse((o) => {
    o.frustumCulled = false;
  });
  return g;
}

export class ApsSystem {
  enabled = true;
  ready = true;
  cooldown = 0;
  cooldownTime = 0.9;
  charge = 1;
  intercepted = 0;
  launched = 0;
  misses = 0;
  /** 拦截点距车最大距离（m） */
  interceptRange = MAX_INTERCEPT_RANGE;
  /** 雷达预警距离（m） */
  engageRange = ENGAGE_RANGE;
  lastIntercept: { pos: number[]; at: number; shellId: number; flight: number; dist: number } | null = null;
  /** 最近一次未命中的拦截弹（遥测：原因 / 距目标最近距离 / 目标是否仍存在） */
  lastMiss: { reason: string; age: number; pos: number[]; closest: number; target: number; targetAlive: boolean } | null = null;
  lastInterceptPos: THREE.Vector3 | null = null;
  lastSolve: { t: number; dist: number; point: number[]; ok: boolean } | null = null;
  /** 雷达威胁增益（0..1）：由最近来袭弹距离写入 tank.setRadarThreat */
  threatLevel = 0;
  private effects: Effects;
  private enemyTanks: EnemyTanks;
  private getPlayerPos: () => THREE.Vector3;
  private tank: TankRig | null;
  private scene: THREE.Scene | null;
  private gimbals: Gimbal[] = [];
  private tubes: Tube[] = [];
  private interceptors: Interceptor[] = [];
  private pool: THREE.Group[] = [];
  private matBody: THREE.MeshStandardMaterial;
  private matFin: THREE.MeshStandardMaterial;
  private matGlow: THREE.MeshBasicMaterial;
  private matTube: THREE.MeshStandardMaterial;
  private matLiner: THREE.MeshStandardMaterial;
  private matBlock: THREE.MeshStandardMaterial;
  private matAccent: THREE.MeshStandardMaterial;
  private nextTube = 0;

  constructor(effects: Effects, enemyTanks: EnemyTanks, getPlayerPos: () => THREE.Vector3, tank?: TankRig | null, scene?: THREE.Scene | null) {
    this.effects = effects;
    this.enemyTanks = enemyTanks;
    this.getPlayerPos = getPlayerPos;
    this.tank = tank ?? null;
    this.scene = scene ?? null;
    this.matBody = new THREE.MeshStandardMaterial({ name: 'APS_Missile_Body', color: 0x9aa6b2, metalness: 0.92, roughness: 0.26, envMapIntensity: 1.4 });
    this.matFin = new THREE.MeshStandardMaterial({ name: 'APS_Missile_Fin', color: 0x2b3037, metalness: 0.8, roughness: 0.42, envMapIntensity: 1.1 });
    this.matGlow = new THREE.MeshBasicMaterial({ name: 'APS_Missile_Glow', color: 0x7fd8ff, toneMapped: false, fog: false });
    this.matTube = new THREE.MeshStandardMaterial({ name: 'APS_Tube_Compose', color: 0x454c54, metalness: 0.7, roughness: 0.44, envMapIntensity: 1.1, side: THREE.DoubleSide });
    this.matLiner = new THREE.MeshStandardMaterial({ name: 'APS_Tube_Bore', color: 0x0d1014, metalness: 0.4, roughness: 0.85, side: THREE.DoubleSide });
    this.matBlock = new THREE.MeshStandardMaterial({ name: 'APS_Launcher_Mount', color: 0x2a2f36, metalness: 0.82, roughness: 0.38, envMapIntensity: 1.2 });
    this.matAccent = new THREE.MeshStandardMaterial({ name: 'APS_Launcher_Accent', color: 0xe0661a, metalness: 0.4, roughness: 0.42 });
    if (tank) this.bindLaunchers(tank);
  }

  // -------------------------------------------------------------------------
  // v15：绑定模型自带的近防弹舱（ARK9_APS_L / ARK9_APS_R）
  //   —— 不新建任何发射器 / 弹舱几何，只把原有节点当作回转体与管口基准
  // -------------------------------------------------------------------------
  private bindLaunchers(tank: TankRig): void {
    const turret = tank.getTurretObject();
    turret.updateWorldMatrix(true, true);
    const invTurret = new THREE.Matrix4().copy(turret.matrixWorld).invert();
    for (const side of ['L', 'R'] as const) {
      const node = tank.getApsPod(side);
      if (!node) continue;
      node.updateWorldMatrix(true, false);
      const pivot = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld).applyMatrix4(invTurret);
      const restQuat = node.quaternion.clone();
      // 模型弹舱的管口轴向：以节点局部 +Z 为基准（aps_housing 沿车体前向布置）
      const baseDir = new THREE.Vector3(0, 0, 1).applyQuaternion(restQuat).normalize();
      const tubes: Tube[] = [];
      for (let i = 0; i < TUBES_PER_SIDE; i++) {
        const xOff = (i === 0 ? -1 : 1) * 0.09;
        const t: Tube = { side, idx: i, xOff, loaded: true, reload: 0, round: null };
        tubes.push(t);
        this.tubes.push(t);
      }
      this.gimbals.push({
        side,
        pivot,
        node,
        restQuat,
        baseDir,
        aimDir: new THREE.Vector3(0, 0.16, 1).normalize(),
        recoil: 0,
        tubes,
      });
    }
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  /** v15：模型自带烟雾弹舱（ARK9_SMOKE_L / ARK9_SMOKE_R）自动投放烟幕；返回是否有弹舱动作 */
  smokeCooldown = 0;
  smokeSalvos = 0;
  deploySmoke(): boolean {
    if (!this.tank || this.smokeCooldown > 0) return false;
    let fired = 0;
    for (const side of ['L', 'R'] as const) {
      const pod = this.tank.getSmokePod(side);
      if (!pod) continue;
      pod.updateWorldMatrix(true, false);
      const p = new THREE.Vector3(0, 0.08, 0.3);
      pod.localToWorld(p);
      const q = pod.getWorldQuaternion(new THREE.Quaternion());
      const dir = new THREE.Vector3(0, 0.55, 1).applyQuaternion(q).normalize();
      this.effects.smokeScreen(p, dir);
      sound.play('deploy', { gain: 0.72, rate: 0.9, position: p });
      fired++;
    }
    if (fired > 0) {
      this.smokeCooldown = 24;
      this.smokeSalvos++;
      this.effects.shake = Math.max(this.effects.shake, 0.05);
    }
    return fired > 0;
  }

  reset(): void {
    for (const it of this.interceptors) this.retireInterceptor(it, false);
    this.interceptors.length = 0;
    for (const t of this.tubes) {
      t.loaded = true;
      t.reload = 0;
      if (t.round) t.round.visible = true;
    }
    for (const g of this.gimbals) {
      g.recoil = 0;
      g.node.quaternion.copy(g.restQuat);
      g.aimDir.set(0, 0.16, 1).normalize();
    }
    this.intercepted = 0;
    this.launched = 0;
    this.misses = 0;
    this.cooldown = 0;
    this.charge = 1;
    this.threatLevel = 0;
    this.tank?.setRadarThreat(0);
    this.lastSolve = null;
  }

  /** 某管发射后剩余装填状态（探针用） */
  private tubesDebug(): Array<{ side: string; idx: number; loaded: boolean; roundVisible: boolean; reload: number }> {
    return this.tubes.map((t) => ({ side: t.side, idx: t.idx, loaded: t.loaded, roundVisible: t.round ? t.round.visible : false, reload: Number(t.reload.toFixed(2)) }));
  }

  /** 把发射器指向世界方向 dirWorld（平滑或立即）—— v15 直接旋转模型自带的弹舱节点 */
  private aimGimbal(g: Gimbal, dirWorld: THREE.Vector3, dt: number, snap: boolean): void {
    const turret = this.tank!.getTurretObject();
    turret.updateWorldMatrix(true, false);
    _mInv.copy(turret.matrixWorld).invert();
    // 世界方向 → 炮塔局部方向
    _vA.copy(dirWorld).transformDirection(_mInv);
    if (_vA.lengthSq() < 1e-8) return;
    _vA.normalize();
    // 俯仰限位（炮塔局部 y 分量）
    let el = Math.asin(Math.max(-1, Math.min(1, _vA.y)));
    el = Math.max(GIMBAL_MIN_EL, Math.min(GIMBAL_MAX_EL, el));
    const hl = Math.hypot(_vA.x, _vA.z) || 1e-6;
    _zAxis.set((_vA.x / hl) * Math.cos(el), Math.sin(el), (_vA.z / hl) * Math.cos(el)).normalize();
    // 从模型弹舱的静止朝向转到期望朝向（局部旋转），再叠回静止姿态
    _qTarget.setFromUnitVectors(g.baseDir, _zAxis).multiply(g.restQuat);
    // 后坐：绕局部 X 轴回摆一个小角度（模型节点不位移，避免脱离挂点）
    if (g.recoil > 0.001) _qTarget.multiply(_qRecoil.setFromAxisAngle(_xAxis.set(1, 0, 0), -0.12 * g.recoil));
    if (snap) g.node.quaternion.copy(_qTarget);
    else g.node.quaternion.slerp(_qTarget, 1 - Math.exp(-20 * dt));
    g.aimDir.copy(dirWorld).normalize();
  }

  /** 管口世界位置和方向（由模型弹舱节点当前姿态求出） */
  private tubeMuzzle(g: Gimbal, tube: Tube, outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    g.node.updateWorldMatrix(true, false);
    outPos.set(tube.xOff, 0, 0.46);
    g.node.localToWorld(outPos);
    g.node.getWorldQuaternion(_q1);
    outDir.set(0, 0, 1).applyQuaternion(_q1).normalize();
  }

  /** 发射一发拦截弹 */
  private launch(tube: Tube, g: Gimbal, dirWorld: THREE.Vector3, sol: InterceptSolution, th: IncomingThreat): void {
    const p = new THREE.Vector3();
    const d = new THREE.Vector3();
    this.tubeMuzzle(g, tube, p, d);
    // 实际发射方向以炮口当前指向为准（若发射器尚未完全对准，则用解算方向；弹体出管后由制导修正）
    const launchDir = d.dot(dirWorld) > 0.92 ? d.clone() : dirWorld.clone().normalize();
    // 出管状态：装填弹体隐藏（管内变空）、开始再装填、发射器后坐
    tube.loaded = false;
    tube.reload = RELOAD_TIME;
    if (tube.round) tube.round.visible = false;
    g.recoil = 1;
    this.effects.apsLaunchFx(p, launchDir);
    sound.play('apsLaunch', { gain: 0.9, rate: 0.96 + Math.random() * 0.08, position: p });
    if (this.scene) {
      const grp = this.pool.pop() ?? makeInterceptorModel({ body: this.matBody, fin: this.matFin, glow: this.matGlow });
      grp.visible = true;
      grp.position.copy(p).addScaledVector(launchDir, 0.16);
      grp.quaternion.setFromUnitVectors(_zAxis.set(0, 0, 1), launchDir);
      this.scene.add(grp);
      const maxPts = 72;
      const trailPos = new Float32Array(maxPts * 3);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
      geom.setDrawRange(0, 0);
      const trailMat = new THREE.LineBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const trail = new THREE.Line(geom, trailMat);
      trail.frustumCulled = false;
      this.scene.add(trail);
      this.interceptors.push({
        group: grp,
        pos: grp.position.clone(),
        vel: launchDir.clone().multiplyScalar(APS_V0),
        age: 0,
        targetShellId: th.shellId,
        targetShotId: th.shotId,
        targetOwnerId: th.ownerId,
        plannedT: sol.t,
        trail,
        trailPos,
        trailCount: 0,
        trailTimer: 0,
        trailMat,
        alive: true,
        closest: 1e9,
      });
    }
    this.launched++;
    this.lastSolve = { t: Number(sol.t.toFixed(3)), dist: Number(p.distanceTo(sol.point).toFixed(1)), point: sol.point.toArray().map((v) => Number(v.toFixed(1))), ok: true };
    this.cooldown = this.cooldownTime;
    this.effects.shake = Math.max(this.effects.shake, 0.06);
  }

  /** 回收拦截弹（keepBurst=false 时不触发爆炸，仅移除模型与轨迹） */
  private retireInterceptor(it: Interceptor, keepBurst: boolean, reason = 'unknown', targetAlive = false): void {
    if (keepBurst) {
      this.effects.airBurst(it.pos);
      this.misses++;
      this.lastMiss = { reason, age: Number(it.age.toFixed(3)), pos: it.pos.toArray().map((v) => Number(v.toFixed(1))), closest: Number(it.closest.toFixed(2)), target: it.targetShellId, targetAlive };
    }
    if (this.scene) {
      this.scene.remove(it.group);
      this.scene.remove(it.trail);
    }
    it.trail.geometry.dispose();
    it.trailMat.dispose();
    it.group.visible = false;
    if (this.pool.length < 8) this.pool.push(it.group);
    it.alive = false;
  }

  /** 拦截成功：空心环状（甜甜圈）定向爆轰 + 破片 + 取消敌弹 + 压制敌坦 */
  private onIntercept(it: Interceptor, th: IncomingThreat): void {
    const pos = it.pos.clone();
    const axis = _vC.copy(it.vel).normalize().negate().clone();
    this.effects.apsDonut(pos, axis);
    // 拦截弹破片（青白钢片沿环面外缘飞散）
    this.effects.debrisBurst(pos, axis, 18, 26, 0.95);
    this.effects.cancelShot(th.shotId);
    this.enemyTanks.notifyIntercepted(th.shellId);
    sound.play('aps', { gain: 1.15, rate: 1.0 + Math.random() * 0.06, position: pos });
    this.effects.shake = Math.max(this.effects.shake, 0.22);
    this.intercepted++;
    this.lastInterceptPos = pos;
    this.lastIntercept = { pos: pos.toArray(), at: performance.now(), shellId: th.shellId, flight: Number(it.age.toFixed(3)), dist: Number(pos.distanceTo(th.pos).toFixed(2)) };
  }

  /**
   * 主更新：每帧/每个战斗子步调用一次（dt ≤ 0.05 s）。
   * 返回 true 表示本步有拦截成功（主程序据此弹提示）。
   */
  update(dt: number, threats: IncomingThreat[]): boolean {
    let hitThisCall = false;
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    // 装填计时
    let loadedCount = 0;
    for (const t of this.tubes) {
      if (!t.loaded) {
        t.reload = Math.max(0, t.reload - dt);
        if (t.reload <= 0) {
          t.loaded = true;
          if (t.round) t.round.visible = true;
        }
      }
      if (t.loaded) loadedCount++;
    }
    this.charge = this.tubes.length > 0 ? loadedCount / this.tubes.length : 0;
    this.ready = this.enabled && this.cooldown <= 0 && loadedCount > 0;

    const player = this.getPlayerPos();
    // ---- 1) 威胁筛选 + 雷达联动 ----
    let nearestD = Infinity;
    let best: IncomingThreat | null = null;
    let bestRemain = Infinity;
    for (const th of threats) {
      if (th.remaining <= 0.012) continue;
      if (th.distToPlayer < nearestD) nearestD = th.distToPlayer;
      if (th.distToPlayer > ENGAGE_RANGE) continue;
      if (th.remaining < bestRemain) {
        bestRemain = th.remaining;
        best = th;
      }
    }
    const lvl = nearestD === Infinity ? 0 : Math.max(0, Math.min(1, 1 - nearestD / ENGAGE_RANGE));
    this.threatLevel = lvl;
    this.tank?.setRadarThreat(lvl);

    // ---- 2) 拦截弹积分（即使 APS 被关闭，已在飞的拦截弹仍继续飞行直至耗尽）----
    if (this.interceptors.length > 0) {
      const nSub = Math.max(1, Math.ceil(dt / SUBSTEP));
      const h = dt / nSub;
      for (let s = 0; s < nSub; s++) {
        const tau0 = s * h;
        for (let i = this.interceptors.length - 1; i >= 0; i--) {
          const it = this.interceptors[i];
          it.age += h;
          let th: IncomingThreat | null = null;
          for (const t of threats) {
            if (t.shellId === it.targetShellId) {
              th = t;
              break;
            }
          }
          // 目标在本次 update 内的实际位置（按 tau0 外推）
          const tp = _vC;
          const tv = _vD;
          if (th) {
            targetAt(th.pos, th.vel, tau0, tp);
            tv.copy(th.vel);
            tv.y -= G * tau0;
          }
          let speed = it.vel.length() || 1;
          let ux = it.vel.x / speed;
          let uy = it.vel.y / speed;
          let uz = it.vel.z / speed;
          // ---- 制导：重解交汇点 → 速度矢量以受限角速率转向（等效侧向过载 ≤ APS_MAX_ACCEL）----
          if (th) {
            const rem = th.remaining - tau0;
            const sol = solveIntercept(it.pos, speed, tp, tv, rem + 0.02);
            if (sol.ok && sol.point.y < groundAt(sol.point.x, sol.point.z) + 0.6) {
              // 预测交汇点已沉入地形（来袭弹即将钻地 / 落到沙丘背后）：停止俯冲追弹，保持当前航向
              _vA.set(ux, uy, uz);
            } else {
              _vA.copy(sol.dir);
            }
            // 近地拉起：沿当前航向 6 m 处若低于地形净空，则给期望方向叠加抬头分量，避免追弹时扎进沙丘
            if (_vA.y < 0.06 && it.pos.y + uy * 6 < groundAt(it.pos.x + ux * 6, it.pos.z + uz * 6) + 0.9) _vA.y = 0.1;
            _vA.normalize();
          } else {
            _vA.set(ux, uy, uz);
          }
          // 当前单位速度 u 与期望 _vA 的夹角
          const dot = Math.max(-1, Math.min(1, ux * _vA.x + uy * _vA.y + uz * _vA.z));
          const ang = Math.acos(dot);
          if (ang > 1e-5) {
            // 转轴 = u × desired
            const ax = uy * _vA.z - uz * _vA.y;
            const ay = uz * _vA.x - ux * _vA.z;
            const az = ux * _vA.y - uy * _vA.x;
            const al = Math.hypot(ax, ay, az);
            if (al > 1e-7) {
              const maxTurn = (APS_MAX_ACCEL / speed) * h;
              const turn = Math.min(ang, maxTurn);
              _q1.setFromAxisAngle(_vB.set(ax / al, ay / al, az / al), turn);
              _vB.set(ux, uy, uz).applyQuaternion(_q1).normalize();
              ux = _vB.x;
              uy = _vB.y;
              uz = _vB.z;
            }
          }
          // ---- 受力：重力 + 二次阻力（dv/dt = −k|v|v）----
          // x 方向：速度沿 u 衰减（解析：v' = v / (1 + k·v·h)），再加重力冲量
          const vAfterDrag = speed / (1 + APS_DRAG_K * speed * h);
          it.vel.set(ux * vAfterDrag, uy * vAfterDrag - G * h, uz * vAfterDrag);
          it.pos.addScaledVector(it.vel, h);
          // 姿态跟随速度
          speed = it.vel.length();
          if (speed > 1e-3) it.group.quaternion.setFromUnitVectors(_zAxis.set(0, 0, 1), _vB.copy(it.vel).divideScalar(speed));
          it.group.position.copy(it.pos);
          // ---- 近炸引信 ----
          let done = false;
          if (th) {
            const dd = it.pos.distanceTo(tp);
            if (dd < it.closest) it.closest = dd;
            if (dd < KILL_RADIUS && it.age > 0.02) {
              this.onIntercept(it, th);
              this.retireInterceptor(it, false);
              this.interceptors.splice(i, 1);
              hitThisCall = true;
              done = true;
            }
          }
          if (!done) {
            const gY = groundAt(it.pos.x, it.pos.z);
            if (it.age > MAX_FLIGHT || speed < 45 || it.pos.y < gY + 0.15) {
              const why = it.age > MAX_FLIGHT ? 'timeout' : speed < 45 ? 'slow' : 'ground';
              this.retireInterceptor(it, true, why, !!th);
              this.interceptors.splice(i, 1);
              done = true;
            }
          }
          if (done) continue;
          // ---- 轨迹采样（每 0.012 s 记一点，最多 72 点）----
          it.trailTimer -= h;
          if (it.trailTimer <= 0 && it.trailCount < 72) {
            it.trailTimer = 0.012;
            const k = it.trailCount * 3;
            it.trailPos[k] = it.pos.x;
            it.trailPos[k + 1] = it.pos.y;
            it.trailPos[k + 2] = it.pos.z;
            it.trailCount++;
            it.trail.geometry.setDrawRange(0, it.trailCount);
          }
          (it.trail.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        }
      }
      // 轨迹 0.6 s 后淡出
      for (const it of this.interceptors) it.trailMat.opacity = Math.max(0.15, 0.9 - it.age * 0.5);
    }

    // ---- 3) 发射器指向与开火决策 ----
    if (!this.tank) return hitThisCall;
    for (const g of this.gimbals) g.recoil = Math.max(0, g.recoil - dt * 5.5);

    if (this.enabled && best) {
      // 选第一个已装填且解算可行的发射管（轮流使用，均衡再装填）
      let tube: Tube | null = null;
      let gimbal: Gimbal | null = null;
      let sol: InterceptSolution | null = null;
      for (let k = 0; k < this.tubes.length; k++) {
        const idx = (this.nextTube + k) % this.tubes.length;
        const cand = this.tubes[idx];
        if (!cand.loaded) continue;
        const gg = this.gimbals.find((x) => x.side === cand.side);
        if (!gg) continue;
        const tubeP = new THREE.Vector3();
        const tubeD = new THREE.Vector3();
        this.tubeMuzzle(gg, cand, tubeP, tubeD);
        const s = this.solveFromTube(tubeP, best);
        if (s.ok) {
          tube = cand;
          gimbal = gg;
          sol = s;
          this.nextTube = idx + 1;
          break;
        }
        sol = s;
      }
      if (sol && sol.ok) {
        // 有可行拦截解：两座发射器同步指向提前量交汇方向
        const aimDir = sol.dir.clone();
        for (const g of this.gimbals) this.aimGimbal(g, aimDir, dt, false);
        if (tube && gimbal && this.cooldown <= 0) {
          const tubeP = new THREE.Vector3();
          const tubeD = new THREE.Vector3();
          this.tubeMuzzle(gimbal, tube, tubeP, tubeD);
          const err = Math.acos(Math.max(-1, Math.min(1, tubeD.dot(aimDir))));
          // 发射管已对准（< 3°）且来袭弹剩余飞行时间足够拦截弹飞到交汇点
          if (err < 0.07 && sol.t <= best.remaining - 0.015) {
            this.aimGimbal(gimbal, aimDir, 0, true); // 发射瞬间精确对准交汇提前方向
            this.launch(tube, gimbal, aimDir, sol, best);
          }
        }
      } else {
        // 暂无有效解（弹道过近/俯仰限位/超出拦截半径）：发射器指向威胁弹体 0.08 s 后的预测位置
        _vA.copy(best.pos).addScaledVector(best.vel, 0.08);
        _vA.y -= 0.5 * G * 0.08 * 0.08;
        const turret = this.tank.getTurretObject();
        for (const g of this.gimbals) {
          _vB.copy(_vA).sub(_vC.copy(g.pivot).applyMatrix4(turret.matrixWorld)).normalize();
          this.aimGimbal(g, _vB, dt, false);
        }
      }
    } else {
      // 无威胁 / 已关闭：两座发射器回到前向待机姿态（+Z，仰角 9°）
      const turret = this.tank.getTurretObject();
      turret.getWorldQuaternion(_q1);
      _vC.set(0, 0.16, 1).normalize().applyQuaternion(_q1);
      for (const g of this.gimbals) this.aimGimbal(g, _vC, dt, false);
    }
    // v15：后坐改由 aimGimbal 内的局部回摆表达（模型节点不能再位移，否则会脱离挂点）
    void _zAxis;
    return hitThisCall;
  }

  /** 用发射管当前位置解算拦截解算（附加约束：俯仰限位、最大拦截距离） */
  private solveFromTube(tubePos: THREE.Vector3, th: IncomingThreat): InterceptSolution {
    const sol = solveIntercept(tubePos, APS_V0, th.pos, th.vel, th.remaining);
    if (!sol.ok) {
      this.lastSolve = { t: Number(sol.t.toFixed(3)), dist: 0, point: sol.point.toArray().map((v) => Number(v.toFixed(1))), ok: false };
      return sol;
    }
    const player = this.getPlayerPos();
    sol.fromTank = Math.hypot(sol.point.x - player.x, sol.point.z - player.z);
    if (sol.fromTank > MAX_INTERCEPT_RANGE) {
      sol.ok = false;
      sol.reason = 'too-far';
    }
    const dist = tubePos.distanceTo(sol.point);
    if (dist > 92) {
      sol.ok = false;
      sol.reason = 'out-of-range';
    }
    // 不在车体 6 m 内 / 0.06 s 内做「贴脸」拦截：拦截弹刚出管就炸，破片与爆轰波会反噬本车，也来不及转向
    if (sol.ok && (sol.fromTank < 6 || sol.t < 0.06)) {
      sol.ok = false;
      sol.reason = 'too-close';
    }
    // 地形净空：交汇点须高于地形 0.8 m，且发射管→交汇点视线不被沙丘遮挡，否则拦截弹会先撞地
    if (sol.ok && !interceptClear(tubePos, sol.point, 0.8)) {
      sol.ok = false;
      sol.reason = 'terrain';
    }
    // 俯仰限位检查（在炮塔局部系里看解算方向）
    if (this.tank) {
      const turret = this.tank.getTurretObject();
      turret.getWorldQuaternion(_q1);
      _vA.copy(sol.dir).applyQuaternion(_q1.invert());
      const el = Math.asin(Math.max(-1, Math.min(1, _vA.y)));
      if (el < GIMBAL_MIN_EL - 0.05 || el > GIMBAL_MAX_EL + 0.05) {
        sol.ok = false;
        sol.reason = 'elevation-limit';
      }
    }
    this.lastSolve = { t: Number(sol.t.toFixed(3)), dist: Number(dist.toFixed(1)), point: sol.point.toArray().map((v) => Number(v.toFixed(1))), ok: sol.ok };
    return sol;
  }

  debugState(): {
    enabled: boolean;
    ready: boolean;
    cooldown: number;
    charge: number;
    intercepted: number;
    launched: number;
    misses: number;
    range: number;
    engageRange: number;
    threatLevel: number;
    tubes: Array<{ side: string; idx: number; loaded: boolean; roundVisible: boolean; reload: number }>;
    interceptors: Array<{ age: number; pos: number[]; speed: number; target: number; closest: number }>;
    last: { pos: number[]; at: number; shellId: number; flight: number; dist: number } | null;
    lastSolve: { t: number; dist: number; point: number[]; ok: boolean } | null;
    lastMiss: { reason: string; age: number; pos: number[]; closest: number; target: number; targetAlive: boolean } | null;
  } {
    return {
      enabled: this.enabled,
      ready: this.ready,
      cooldown: Number(this.cooldown.toFixed(2)),
      charge: Number(this.charge.toFixed(2)),
      intercepted: this.intercepted,
      launched: this.launched,
      misses: this.misses,
      range: MAX_INTERCEPT_RANGE,
      engageRange: ENGAGE_RANGE,
      threatLevel: Number(this.threatLevel.toFixed(3)),
      tubes: this.tubesDebug(),
      interceptors: this.interceptors.map((it) => ({
        age: Number(it.age.toFixed(3)),
        pos: it.pos.toArray().map((v) => Number(v.toFixed(2))),
        speed: Number(it.vel.length().toFixed(1)),
        target: it.targetShellId,
        closest: Number(it.closest.toFixed(2)),
      })),
      last: this.lastIntercept,
      lastSolve: this.lastSolve,
      lastMiss: this.lastMiss,
    };
  }
}