import * as THREE from 'three';
import type { FireSolution } from './api';
import { groundAt } from './terrain';

type V3 = THREE.Vector3;
const V3 = THREE.Vector3;

function makeRadialTexture(stops: Array<[number, string]>, size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRingTexture(size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.22, size / 2, size / 2, size * 0.48);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.72, 'rgba(190,240,255,0.15)');
  g.addColorStop(0.86, 'rgba(230,250,255,0.95)');
  g.addColorStop(1, 'rgba(140,220,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePuffTexture(base: [number, number, number], size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 26; i++) {
    const r = size * (0.10 + 0.16 * rnd());
    const x = size * (0.25 + 0.5 * rnd());
    const y = size * (0.25 + 0.5 * rnd());
    const a = 0.05 + 0.10 * rnd();
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const k = 0.75 + 0.5 * rnd();
    g.addColorStop(0, `rgba(${Math.round(base[0] * k)},${Math.round(base[1] * k)},${Math.round(base[2] * k)},${a})`);
    g.addColorStop(1, `rgba(${base[0]},${base[1]},${base[2]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeScorchTexture(size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  // 不规则炭烟斑（确定性伪随机，避免运行时分配）
  let seed = 777;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 18; i++) {
    const r = size * (0.10 + 0.16 * rnd());
    const x = size * (0.28 + 0.44 * rnd());
    const y = size * (0.28 + 0.44 * rnd());
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(28,24,20,${0.30 + 0.28 * rnd()})`);
    g.addColorStop(1, 'rgba(28,24,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 炭黑核心 → 焦褐晕边 → 透明
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(18,15,12,0.85)');
  g.addColorStop(0.42, 'rgba(40,30,22,0.55)');
  g.addColorStop(0.72, 'rgba(86,58,34,0.22)');
  g.addColorStop(1, 'rgba(86,58,34,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface FxParticle {
  sprite: THREE.Sprite;
  vel: V3;
  age: number;
  life: number;
  size0: number;
  size1: number;
  op0: number;
  op1: number;
  grav: number;
  drag: number;
  spin: number;
}

interface FxRing {
  obj: THREE.Object3D;
  isSprite: boolean;
  age: number;
  life: number;
  from: number;
  to: number;
  mat: THREE.MeshBasicMaterial | THREE.SpriteMaterial | THREE.PointsMaterial;
}

interface FxCone {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  mat: THREE.MeshBasicMaterial;
  sx: number;
  sy: number;
  op: number;
  grow: number;
}

/** 炮口制退器信息（由 TankRig.getBrakeInfo() 提供，世界坐标） */
export interface BrakeInfo {
  /** 制退器中心 */
  center: V3;
  /** 左右侧向喷口方向（世界坐标单位向量） */
  left: V3;
  right: V3;
  /** 后向泄流方向（指向炮塔/车体） */
  back: V3;
  /** 炮口前向 */
  forward: V3;
  /** 口径（m） */
  caliber: number;
  /** 枪口位置（主炮炮口） */
  muzzle: V3;
}

interface LightSlot {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

// ============================================================================
// v11 炮口激波：空气动力学（Sedov–Taylor 强爆炸波 → 弱激波/声学衰减）
// ============================================================================
// 物理模型：
//  1) 炮口高压燃气（数十 MPa）瞬间释放，把膛内势能 E 注入半径 R 的激波球；
//     强激波阶段（M ≫ 1）自相似解： R(t) = β·(E·t²/ρ0)^(1/5)   (β = 1.033, γ = 1.4)
//       · 前缘速度 U = dR/dt = 0.4·R/t，马赫数 M = U/c0
//       · 峰值超压（Sedov 压力解系数 0.156）：Δp = 0.156·E / R³
//    2) 当 U 衰减到声速（U = c0）时强激波解失效，转入弱激波/声学阶段：
//       · 过渡时刻 t_t = (0.4β/c0)^(5/3)·(E/ρ0)^(1/3)，R_t = 2.5·c0·t_t
//       · 过渡超压 Δp_t = 0.156·E/R_t³
//       · 弱激波以声速传播 R(t) = R_t + c0·(t − t_t)，超压按球面几何衰减 Δp = Δp_t·(R_t/R)^1.15
//  3) 视觉前缘半径 = R(t)，不透明度 ∝ (Δp/Δp_t)^0.55（超压太弱即不可见，自然截断）。
//  4) 主炮能量分配（制退器分流）：炮口前向 48%，左右侧喷各 21.5%，后向泄流 9%。
// 说明：c0 取 343 m/s（15 ℃ 标准声速，未计沙漠高温 +30 m/s 的小幅修正）。
export interface BlastSample {
  /** 激波年龄（s） */
  t: number;
  /** 激波前缘半径（m） */
  R: number;
  /** 前缘速度（m/s） */
  speed: number;
  /** 马赫数 */
  mach: number;
  /** 前缘峰值超压（Pa） */
  dP: number;
  /** 是否处于强激波（Sedov）阶段 */
  strong: boolean;
}
const BLAST_C = 343;
const BLAST_RHO = 1.18;
const BLAST_BETA = 1.033;
const BLAST_TWO5C5 = Math.pow(2.5 * BLAST_C, 5);
const _blastOut: BlastSample = { t: 0, R: 0, speed: 0, mach: 0, dP: 0, strong: true };

/** 激波状态解算（纯函数，供特效/探针共用）：给定爆炸能量 E(J) 与时间 t(s) */
export function blastSample(E: number, t: number, out: BlastSample = _blastOut): BlastSample {
  const tt = Math.cbrt((Math.pow(BLAST_BETA, 5) * E) / (BLAST_RHO * BLAST_TWO5C5));
  const Rt = 2.5 * BLAST_C * tt;
  const dPt = (0.156 * E) / (Rt * Rt * Rt);
  out.t = t;
  if (t < tt) {
    const R = BLAST_BETA * Math.pow((E * t * t) / BLAST_RHO, 0.2);
    out.R = R;
    out.speed = R > 1e-9 ? (0.4 * R) / Math.max(t, 1e-9) : 0;
    out.mach = out.speed / BLAST_C;
    out.dP = R > 1e-9 ? (0.156 * E) / (R * R * R) : dPt * 1e3;
    out.strong = true;
  } else {
    const R = Rt + BLAST_C * (t - tt);
    out.R = R;
    out.speed = BLAST_C;
    out.mach = 1;
    out.dP = dPt * Math.pow(Rt / R, 1.15);
    out.strong = false;
  }
  return out;
}

/** 批量采样激波状态（纯函数；供验收探针 / 文档表格使用） */
export function blastSeries(E: number, times: number[]): BlastSample[] {
  return times.map((t) => ({ ...blastSample(E, t) }));
}

/** 各爆源的参考能量（J） */
export const BLAST_ENERGY = {
  /** 主炮炮口前向激波 */
  muzzle: 1.35e6,
  /** 制退器单侧喷口 */
  brakeSide: 2.9e5,
  /** 制退器后向泄流口 */
  brakeBack: 1.1e5,
  /** APS 拦截弹（70 mm 电磁弹射，燃气少、以动能为主） */
  aps: 1.6e5,
};

interface BlastFront {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  E: number;
  t: number;
  /** 强激波→弱激波过渡之后的超压衰减比阈值（低于它即不可见并回收） */
  cut: number;
  peak: number;
  /** 超压参考值 Δp_t（Pa），用于换算可见度 */
  dPt: number;
  /** 是否“涡环残影”（烟/热气团环）：不走激波解，按 R_v(t) = R0 + k·√t 缓慢膨胀 */
  vortex: boolean;
  r0: number;
  k: number;
  life: number;
}

interface DebrisPiece {
  mesh: THREE.Mesh;
  vel: V3;
  spin: V3;
  age: number;
  life: number;
}

/** 池化地面焦痕贴花（爆炸烧蚀印记：hold 后线性淡出，超出上限回收最旧的一枚） */
interface ScorchDecal {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  hold: number;
  life: number;
  a0: number;
}

export interface ShotOptions {
  /** player = 橙金弹道；enemy = 赤红弹道 */
  kind?: 'player' | 'enemy';
  /** 到达落点时是否自动触发爆炸特效（敌方炮弹由 AI 模块自行处理） */
  autoExplode?: boolean;
  /** 玩家/敌方炮弹落地回调（命中判定） */
  onImpact?: (impact: V3) => void;
  /** v12：友军炮弹不触发相机震动（spawnShot 内默认会叠加 shake） */
  noShake?: boolean;
}

interface ActiveShot {
  id: number;
  kind: 'player' | 'enemy';
  samples: V3[];
  tof: number;
  elapsed: number;
  progress: number;
  impact: V3;
  head: THREE.Sprite;
  /** 炮弹弹体 3D 模型（曳光弹丸 + 尾翼 + 发光示踪环） */
  shell: THREE.Group | null;
  light: LightSlot;
  trail: THREE.Line;
  trailMat: THREE.LineBasicMaterial;
  trailGeom: THREE.BufferGeometry;
  total: number;
  exploded: boolean;
  finished: boolean;
  fadeAfter: number;
  autoExplode: boolean;
  onImpact?: (impact: V3) => void;
  /** 曳光余烬发射间隔累积器（固定节拍，避免每帧分配） */
  emberAcc: number;
}

interface MgTracer {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  /** 30mm 子弹 3D 模型（弹头 + 弹壳 + 曳光底焰） */
  mesh: THREE.Group;
  vel: V3;
  age: number;
  life: number;
}

interface ShellSets {
  player: THREE.Group[];
  enemy: THREE.Group[];
  bullets: THREE.Group[];
}

// 固定 3 盏点光源（原 10 盏会让所有 PBR 材质片元多跑 10 次点光源循环；3 盏足够覆盖炮口/爆炸/APS 重叠）
const LIGHT_POOL_SIZE = 3;
/** 同时驻留的地面焦痕贴花上限（池化；超出回收最旧） */
const MAX_DECAL_ACTIVE = 24;
const UP_Y = new V3(0, 1, 0);
const Z_AXIS = new V3(0, 0, 1);
const _dirTmp = new V3();
const _dirTmp2 = new V3();

/**
 * 主炮炮弹 3D 模型（+Z 为飞行方向，总长 1.08 m / 口径半径 0.078 m）：
 * 风帽 + 弹体（LatheGeometry 旋转体） + 4 片尾翼 + 曳光示踪环 + 尾部发光示踪剂。
 */
function makeShellGroup(
  bodyMat: THREE.Material,
  finMat: THREE.Material,
  glowMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'FX_Shell';
  // 弹体母线（x=半径, y=轴向）：船尾 → 弹带 → 圆柱弹体 → 尖拱风帽
  const prof: Array<[number, number]> = [
    [-0.54, 0.048], [-0.51, 0.060], [-0.47, 0.071], [-0.43, 0.077], [-0.40, 0.078],
    [-0.30, 0.078], [-0.12, 0.078], [0.08, 0.078], [0.15, 0.077], [0.21, 0.073],
    [0.27, 0.066], [0.33, 0.057], [0.39, 0.046], [0.45, 0.032], [0.50, 0.017], [0.54, 0.0],
  ];
  const pts = prof.map(([y, r]) => new THREE.Vector2(r, y));
  const bodyGeo = new THREE.LatheGeometry(pts, 22);
  bodyGeo.rotateX(Math.PI / 2);
  bodyGeo.computeVertexNormals();
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  g.add(body);
  // 弹带（紫铜驱动环）
  const bandGeo = new THREE.CylinderGeometry(0.0805, 0.0805, 0.035, 22, 1, true);
  bandGeo.rotateX(Math.PI / 2);
  const band = new THREE.Mesh(bandGeo, finMat);
  band.position.z = -0.335;
  g.add(band);
  // 4 片尾翼
  const finGeo = new THREE.BoxGeometry(0.008, 0.078, 0.17);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const fin = new THREE.Mesh(finGeo, finMat);
    fin.position.set(Math.cos(a) * 0.110, Math.sin(a) * 0.110, -0.445);
    fin.rotation.z = a - Math.PI / 2;
    g.add(fin);
  }
  // 曳光示踪环（加法混合发光）
  const ringGeo = new THREE.TorusGeometry(0.081, 0.0085, 8, 22);
  const ring = new THREE.Mesh(ringGeo, glowMat);
  ring.position.z = -0.30;
  g.add(ring);
  // 尾部示踪剂发光球
  const coreGeo = new THREE.SphereGeometry(0.052, 12, 8);
  const core = new THREE.Mesh(coreGeo, glowMat);
  core.position.z = -0.535;
  core.scale.z = 0.6;
  g.add(core);
  g.traverse((o) => { o.frustumCulled = false; });
  return g;
}

/** 30mm 遥控武器站子弹模型（+Z 为飞行方向，总长 0.17 m） */
function makeBulletGroup(bodyMat: THREE.Material, glowMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.name = 'FX_Bullet';
  const caseGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.10, 10);
  caseGeo.rotateX(Math.PI / 2);
  const body = new THREE.Mesh(caseGeo, bodyMat);
  body.position.z = -0.02;
  g.add(body);
  const noseGeo = new THREE.ConeGeometry(0.017, 0.065, 10);
  noseGeo.rotateX(Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, bodyMat);
  nose.position.z = 0.062;
  g.add(nose);
  const tailGeo = new THREE.SphereGeometry(0.015, 8, 6);
  const tail = new THREE.Mesh(tailGeo, glowMat);
  tail.position.z = -0.072;
  tail.scale.z = 1.6;
  g.add(tail);
  g.userData.tail = tail;
  g.userData.glowMat = glowMat;
  g.traverse((o) => { o.frustumCulled = false; });
  return g;
}

export class Effects {
  /** v15：验收/截图用暂停位（true 时不推进特效时间） */
  paused = false;
  private scene: THREE.Scene;
  private glowTex: THREE.CanvasTexture;
  private flashTex: THREE.CanvasTexture;
  private smokeTex: THREE.CanvasTexture;
  private dustTex: THREE.CanvasTexture;
  private fireTex: THREE.CanvasTexture;
  private ringTex: THREE.CanvasTexture;
  private particles: FxParticle[] = [];
  private rings: FxRing[] = [];
  private cones: FxCone[] = [];
  // 对象池：避免每次开火/爆炸/机枪射击时反复 new SpriteMaterial / Mesh / Geometry 造成 GC 卡顿
  private spritePool: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; key: string }> = [];
  private ringMeshPool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  /** v15：粒子环池（环带贴图改为真实粒子构成，见 acquireRingMesh） */
  private ringPointsPool: THREE.Points[] = [];
  private particleRingsSpawned = 0;
  private conePool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  /** 激波环网格池（v11：供空气动力学激波前缘与热气涡环复用） */
  private shockPool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  /** v11 空气动力学激波前缘（Sedov–Taylor）+ 热气涡环残影 */
  private blasts: BlastFront[] = [];
  /** v11 炮口/拦截弹口 3D 碎屑（金属屑、弹托碎片、燃气残渣） */
  private debris: DebrisPiece[] = [];
  private debrisPool: THREE.Mesh[] = [];
  private debrisGeo = new THREE.BoxGeometry(0.028, 0.014, 0.036);
  private debrisMat = new THREE.MeshStandardMaterial({ name: 'FX_DebrisMetal', color: 0x8a7f70, metalness: 0.85, roughness: 0.42, envMapIntensity: 1.1 });
  /** 焦痕贴花纹理（炭黑芯 + 焦褐晕边 + 不规则烟斑） */
  private scorchTex!: THREE.CanvasTexture;
  private decalGeo = new THREE.PlaneGeometry(1, 1);
  /** 焦痕贴花对象池：场景中同时存在的贴花上限，超出后回收最旧一枚 */
  private decalPool: THREE.Mesh[] = [];
  private decals: ScorchDecal[] = [];
  private lastBlast: { E: number; t: number; R: number; mach: number; dP: number; strong: boolean; kind: string } | null = null;
  private shockRingsLegacy: FxRing[] = [];
  /** 炮弹 / 子弹 3D 模型池 */
  private shellPool: ShellSets = { player: [], enemy: [], bullets: [] };
  private shellBodyMat!: THREE.MeshStandardMaterial;
  private shellFinMat!: THREE.MeshStandardMaterial;
  private shellGlowPlayer!: THREE.MeshBasicMaterial;
  private shellGlowEnemy!: THREE.MeshBasicMaterial;
  private bulletBodyMat!: THREE.MeshStandardMaterial;
  private unitRingGeo = new THREE.RingGeometry(0.78, 1.0, 56);
  private unitConeGeo: THREE.ConeGeometry;
  private shotPos = new V3();
  /** 固定点光源池：场景中常驻，仅调强度/位置/颜色，开火不再增删灯光（避免着色器重编译卡顿） */
  private lightPool: LightSlot[] = [];
  private shots: ActiveShot[] = [];
  private mgTracers: MgTracer[] = [];
  private nextShotId = 1;
  shake = 0;
  /** 粒子密度倍率（画质菜单手动设定，0.25–1.5；仅缩放粒子数量，不改变单粒子质量/时长） */
  density = 1;
  /** 外部只读计数（调试/验收） */
  stats = { lightsCreated: 0, shotsSpawned: 0, bursts: 0, shocksSpawned: 0, brakeJets: 0, shellsSpawned: 0, bulletsSpawned: 0, debrisSpawned: 0, apsLaunches: 0, blastFrontsSpawned: 0 };
  /** 按密度缩放粒子数量（至少 1 个） */
  private dn(n: number): number {
    return Math.max(1, Math.round(n * Math.max(0.25, Math.min(1.5, this.density))));
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.glowTex = makeRadialTexture([
      [0.0, 'rgba(255,250,235,1)'],
      [0.22, 'rgba(255,196,110,0.95)'],
      [0.55, 'rgba(255,110,30,0.45)'],
      [1.0, 'rgba(255,70,10,0)'],
    ]);
    this.flashTex = makeRadialTexture([
      [0.0, 'rgba(255,255,250,1)'],
      [0.3, 'rgba(255,230,170,0.9)'],
      [0.7, 'rgba(255,150,60,0.35)'],
      [1.0, 'rgba(255,120,40,0)'],
    ]);
    this.fireTex = makeRadialTexture([
      [0.0, 'rgba(255,236,170,0.95)'],
      [0.35, 'rgba(255,140,40,0.8)'],
      [0.75, 'rgba(190,50,10,0.35)'],
      [1.0, 'rgba(60,20,5,0)'],
    ]);
    this.smokeTex = makePuffTexture([176, 176, 176]);
    this.dustTex = makePuffTexture([150, 126, 96]);
    this.scorchTex = makeScorchTexture();
    this.ringTex = makeRingTexture();
    this.unitConeGeo = new THREE.ConeGeometry(0.55, 3.2, 18, 1, true);
    this.unitConeGeo.translate(0, 1.6, 0);

    // —— 炮弹 / 子弹 共用材质 ——
    this.shellBodyMat = new THREE.MeshStandardMaterial({
      name: 'FX_ShellBody', color: 0x7b8591, metalness: 0.94, roughness: 0.32, envMapIntensity: 1.35,
    });
    this.shellFinMat = new THREE.MeshStandardMaterial({
      name: 'FX_ShellFin', color: 0x3f4650, metalness: 0.85, roughness: 0.45, envMapIntensity: 1.1,
    });
    this.shellGlowPlayer = new THREE.MeshBasicMaterial({
      name: 'FX_ShellGlowP', color: 0xffb45c, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.shellGlowEnemy = new THREE.MeshBasicMaterial({
      name: 'FX_ShellGlowE', color: 0xff5a2c, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.bulletBodyMat = new THREE.MeshStandardMaterial({
      name: 'FX_BulletBody', color: 0xc79c54, metalness: 0.95, roughness: 0.28, envMapIntensity: 1.4,
    });

    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      const light = new THREE.PointLight(0xffa54a, 0, 40, 1.6);
      light.position.set(0, -50, 0);
      this.scene.add(light);
      this.lightPool.push({ light, age: 1, life: 0, peak: 0 });
      this.stats.lightsCreated++;
    }
  }

  /** 从精灵池取一个 Sprite/SpriteMaterial（同纹理+混合模式复用，只重置颜色/透明度/旋转） */
  private acquireSprite(
    tex: THREE.Texture,
    opt?: { color?: number; blending?: THREE.Blending; opacity?: number; rot?: number; depthTest?: boolean }
  ): { sprite: THREE.Sprite; mat: THREE.SpriteMaterial } {
    const blending = opt?.blending ?? THREE.NormalBlending;
    const depthTest = opt?.depthTest !== false;
    const key = `${tex.uuid}|${blending}|${depthTest ? 1 : 0}`;
    let entry: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; key: string } | undefined;
    for (let i = this.spritePool.length - 1; i >= 0; i--) {
      if (this.spritePool[i].key === key) {
        entry = this.spritePool.splice(i, 1)[0];
        break;
      }
    }
    if (!entry) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        blending,
        depthTest,
        fog: blending === THREE.AdditiveBlending ? false : true,
      });
      mat.userData.poolKey = key;
      entry = { sprite: new THREE.Sprite(mat), mat, key };
    }
    const { sprite, mat } = entry;
    mat.color.setHex(opt?.color ?? 0xffffff);
    mat.opacity = opt?.opacity ?? 1;
    mat.rotation = opt?.rot ?? 0;
    sprite.visible = true;
    return { sprite, mat };
  }

  private releaseSprite(sprite: THREE.Sprite): void {
    const mat = sprite.material as THREE.SpriteMaterial;
    this.scene.remove(sprite);
    if (this.spritePool.length < 700 && mat.userData.poolKey) {
      this.spritePool.push({ sprite, mat, key: mat.userData.poolKey as string });
    } else {
      mat.dispose();
    }
  }

  private acquireCone(
    pos: V3,
    dir: V3,
    opt?: { life?: number; sx?: number; sy?: number; color?: number; opacity?: number; grow?: number }
  ): FxCone {
    let entry = this.conePool.pop();
    if (!entry) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd28a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      entry = { mesh: new THREE.Mesh(this.unitConeGeo, mat), mat };
    }
    const op = opt?.opacity ?? 0.9;
    const sx = opt?.sx ?? 1;
    const sy = opt?.sy ?? 1;
    entry.mat.color.setHex(opt?.color ?? 0xffd28a);
    entry.mat.opacity = op;
    entry.mesh.position.copy(pos);
    entry.mesh.quaternion.setFromUnitVectors(UP_Y, _dirTmp.copy(dir).normalize());
    entry.mesh.scale.set(sx, sy, sx);
    this.scene.add(entry.mesh);
    const c: FxCone = {
      mesh: entry.mesh, age: 0, life: opt?.life ?? 0.11, mat: entry.mat, sx, sy, op, grow: opt?.grow ?? 0.9,
    };
    this.cones.push(c);
    return c;
  }

  private releaseCone(c: FxCone): void {
    this.scene.remove(c.mesh);
    if (this.conePool.length < 32) this.conePool.push({ mesh: c.mesh, mat: c.mat });
    else c.mat.dispose();
  }

  /**
   * v15：环带贴图 → 真实粒子环。
   * 旧版是一张带环状 alpha 的贴片（Mesh/Sprite），放大后能明显看出贴图纹理；现改为 96 个粒子沿圆周分布：
   *  - 粒子位置烘焙在单位圆上（带角度/半径抖动、轻微厚度），整环靠 object.scale 从 from 扩到 to；
   *  - 粒子用径向辉光贴图 + additive，但每个粒子是独立点精灵（Points），放大时不会暴露环带纹理；
   *  - axis 指定环所在平面的法线（水平爆炸为 +Y，APS 定向爆轰为来袭弹轴向）。
   */
  private acquireRingMesh(pos: V3, life: number, from: number, to: number, axis: V3 = UP_Y, color = 0xffcf9a): FxRing {
    let pts = this.ringPointsPool.pop();
    if (!pts) {
      const N = 96;
      const geo = new THREE.BufferGeometry();
      const arr = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 + (Math.random() - 0.5) * 0.1;
        const r = 1 + (Math.random() - 0.5) * 0.16;
        arr[i * 3] = Math.cos(a) * r;
        arr[i * 3 + 1] = (Math.random() - 0.5) * 0.22;
        arr[i * 3 + 2] = Math.sin(a) * r;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const mat = new THREE.PointsMaterial({
        size: 0.5,
        map: this.glowTex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
        fog: false,
        toneMapped: false,
      });
      pts = new THREE.Points(geo, mat);
      pts.name = 'FX_ParticleRing';
      pts.frustumCulled = false;
    }
    const mat = pts.material as THREE.PointsMaterial;
    mat.color.setHex(color);
    mat.opacity = 0.92;
    pts.position.set(pos.x, pos.y + 0.12, pos.z);
    pts.quaternion.setFromUnitVectors(UP_Y, _dirTmp.copy(axis).normalize());
    pts.scale.setScalar(Math.max(0.05, from));
    this.scene.add(pts);
    const r: FxRing = { obj: pts, isSprite: false, age: 0, life, from, to, mat };
    this.rings.push(r);
    this.particleRingsSpawned++;
    return r;
  }

  private releaseRing(r: FxRing): void {
    this.scene.remove(r.obj);
    if (r.isSprite) {
      this.releaseSprite(r.obj as THREE.Sprite);
    } else if ((r.obj as THREE.Points).isPoints) {
      if (this.ringPointsPool.length < 16) this.ringPointsPool.push(r.obj as THREE.Points);
      else {
        (r.obj as THREE.Points).geometry.dispose();
        (r.mat as THREE.PointsMaterial).dispose();
      }
    } else {
      if (this.ringMeshPool.length < 32) this.ringMeshPool.push({ mesh: r.obj as THREE.Mesh, mat: r.mat as THREE.MeshBasicMaterial });
      else (r.mat as THREE.MeshBasicMaterial).dispose();
    }
  }

  /**
   * 生成一道空气动力学激波前缘（v11，替代旧版 ease-out 贴片环）
   * 前缘半径、马赫数、超压逐帧按 blastSample() 的 Sedov–Taylor → 声学衰减解析式推进。
   */
  private spawnBlastFront(origin: V3, axis: V3, E: number, color: number, peak: number, kind: string, extra?: { cut?: number; vortex?: boolean; life?: number }): void {
    let entry = this.shockPool.pop();
    if (!entry) {
      const mat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: peak, side: THREE.DoubleSide, depthWrite: false,
        blending: THREE.AdditiveBlending, fog: false,
      });
      entry = { mesh: new THREE.Mesh(this.unitRingGeo, mat), mat };
      entry.mesh.frustumCulled = false;
    }
    entry.mat.color.setHex(color);
    entry.mat.opacity = peak;
    entry.mesh.position.copy(origin);
    _dirTmp.copy(axis).normalize();
    entry.mesh.quaternion.setFromUnitVectors(Z_AXIS, _dirTmp);
    entry.mesh.visible = true;
    this.scene.add(entry.mesh);
    const tt = Math.cbrt((Math.pow(BLAST_BETA, 5) * E) / (BLAST_RHO * BLAST_TWO5C5));
    const Rt = 2.5 * BLAST_C * tt;
    const dPt = (0.156 * E) / (Rt * Rt * Rt);
    const vortex = extra?.vortex ?? false;
    this.blasts.push({
      mesh: entry.mesh,
      mat: entry.mat,
      E,
      t: 0,
      cut: extra?.cut ?? 0.045,
      peak,
      dPt,
      vortex,
      r0: vortex ? Rt * 0.92 : 0,
      k: vortex ? 2.1 : 0,
      life: extra?.life ?? (vortex ? 0.42 : 0.12),
    });
    this.stats.shocksSpawned++;
    if (!vortex) this.stats.blastFrontsSpawned++;
    void kind;
  }

  private releaseBlast(b: BlastFront): void {
    this.scene.remove(b.mesh);
    if (this.shockPool.length < 28) this.shockPool.push({ mesh: b.mesh, mat: b.mat });
    else b.mat.dispose();
  }

  /** 生成一枚池化地面焦痕贴花（贴地形高度、随机朝向；超出 MAX_DECAL_ACTIVE 回收最旧） */
  private acquireScorch(pos: V3, scale: number): void {
    let entry = this.decalPool.pop();
    if (!entry) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.scorchTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        fog: true,
      });
      entry = new THREE.Mesh(this.decalGeo, mat);
      entry.frustumCulled = false;
    }
    const mat = entry.material as THREE.MeshBasicMaterial;
    const a0 = Math.min(0.9, 0.5 + 0.25 * scale);
    mat.opacity = a0;
    entry.position.set(pos.x, groundAt(pos.x, pos.z) + 0.03, pos.z);
    entry.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    entry.scale.setScalar((1.6 + Math.random() * 0.8) * scale);
    entry.visible = true;
    this.scene.add(entry);
    this.decals.push({ mesh: entry, mat, age: 0, hold: 5 + Math.random() * 3, life: 9 + Math.random() * 4, a0 });
    // 上限控制：超出同时驻留数量时回收最旧一枚（不向场景无限增删网格）
    while (this.decals.length > MAX_DECAL_ACTIVE) {
      const old = this.decals.shift()!;
      this.scene.remove(old.mesh);
      if (this.decalPool.length < MAX_DECAL_ACTIVE) this.decalPool.push(old.mesh);
      else old.mat.dispose();
    }
  }

  private releaseScorch(d: ScorchDecal): void {
    this.scene.remove(d.mesh);
    if (this.decalPool.length < MAX_DECAL_ACTIVE) this.decalPool.push(d.mesh);
    else d.mat.dispose();
  }

  /** 3D 碎屑爆发（炮口碎屑 / 拦截弹发射管口金属屑与燃气残渣）：真实重力抛物线 + 自旋 */
  debrisBurst(pos: V3, dir: V3, count = 10, speed = 16, spread = 0.55, colors?: [number, number][]): void {
    const d = dir.clone().normalize();
    const n = this.dn(count);
    for (let i = 0; i < n; i++) {
      let m = this.debrisPool.pop();
      if (!m) {
        m = new THREE.Mesh(this.debrisGeo, this.debrisMat);
        m.frustumCulled = false;
      }
      m.visible = true;
      m.scale.set(0.6 + Math.random() * 0.9, 0.6 + Math.random() * 0.7, 0.6 + Math.random() * 0.9);
      m.position.copy(pos).addScaledVector(d, 0.05 + Math.random() * 0.25);
      m.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      this.scene.add(m);
      const rad = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      rad.addScaledVector(d, -rad.dot(d)).normalize().multiplyScalar(spread * speed * (0.25 + Math.random() * 0.75));
      const vel = d.clone().multiplyScalar(speed * (0.35 + Math.random() * 1.15)).add(rad);
      vel.y += (Math.random() - 0.25) * 1.6;
      const sp = 6 + Math.random() * 22;
      this.debris.push({
        mesh: m,
        vel,
        spin: new V3((Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp),
        age: 0,
        life: 0.8 + Math.random() * 0.9,
      });
    }
    this.stats.debrisSpawned += n;
    void colors;
  }

  /** APS 拦截弹发射：管口闪光 + 燃气 + 3D 金属碎屑（弹托碎片）+ 小型激波前缘 + 点光 */
  apsLaunchFx(pos: V3, dir: V3): void {
    const d = dir.clone().normalize();
    this.stats.apsLaunches++;
    const p = pos.clone();
    this.addSprite(this.flashTex, p.clone().addScaledVector(d, 0.18), 0.55, 1.5, 0.95, 0.0, 0.07, d.clone().multiplyScalar(16), {
      color: 0xdff2ff, blending: THREE.AdditiveBlending, rot: 0,
    });
    this.addSprite(this.glowTex, p.clone().addScaledVector(d, 0.35), 0.4, 1.1, 0.8, 0.0, 0.1, d.clone().multiplyScalar(22), {
      color: 0x8fd0ff, blending: THREE.AdditiveBlending,
    });
    // 管口碎屑：铜/钢弹托碎片 + 白色燃气残渣
    this.debrisBurst(p, d, 12, 17, 0.62);
    // 燃气烟
    const smokeN = this.dn(4);
    for (let i = 0; i < smokeN; i++) {
      const spread = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      spread.addScaledVector(d, -spread.dot(d));
      const vel = d.clone().multiplyScalar(6 + Math.random() * 7).add(spread.multiplyScalar(3.5));
      this.addSprite(this.smokeTex, p.clone().addScaledVector(d, 0.2 + Math.random() * 0.3), 0.4, 2.0 + Math.random() * 1.0, 0.5, 0.0, 0.45 + Math.random() * 0.4, vel, {
        color: 0xaebbc4, grav: -0.4, drag: 2.6, spin: 0.6,
      });
    }
    // 燃气激波前缘（小能量）+ 热气涡环
    this.spawnBlastFront(p.clone().addScaledVector(d, 0.15), d, BLAST_ENERGY.aps, 0xd8eeff, 0.7, 'aps', { cut: 0.06 });
    this.spawnBlastFront(p.clone().addScaledVector(d, 0.1), d, BLAST_ENERGY.aps, 0xa8d8ff, 0.2, 'aps-vortex', { vortex: true, life: 0.3 });
    this.acquireLight(p.clone().addScaledVector(d, 0.4), 0x9fd6ff, 260, 18, 0.07);
  }

  private acquireShell(kind: 'player' | 'enemy'): THREE.Group {
    const pool = this.shellPool[kind];
    let g = pool.pop();
    if (!g) {
      g = makeShellGroup(this.shellBodyMat, this.shellFinMat, kind === 'enemy' ? this.shellGlowEnemy : this.shellGlowPlayer);
    }
    g.visible = true;
    g.scale.setScalar(kind === 'enemy' ? 0.92 : 1.0);
    this.scene.add(g);
    this.stats.shellsSpawned++;
    return g;
  }

  private releaseShell(g: THREE.Group | null, kind: 'player' | 'enemy'): void {
    if (!g) return;
    this.scene.remove(g);
    const pool = this.shellPool[kind];
    if (pool.length < 8) pool.push(g);
  }

  private acquireBullet(color: number): THREE.Group {
    let g = this.shellPool.bullets.pop();
    if (!g) {
      const mat = new THREE.MeshBasicMaterial({
        color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      });
      g = makeBulletGroup(this.bulletBodyMat, mat);
    }
    (g.userData.glowMat as THREE.MeshBasicMaterial).color.setHex(color);
    g.visible = true;
    g.scale.setScalar(1);
    g.rotation.set(0, 0, 0);
    this.scene.add(g);
    this.stats.bulletsSpawned++;
    return g;
  }

  private releaseBullet(g: THREE.Group): void {
    this.scene.remove(g);
    if (this.shellPool.bullets.length < 72) this.shellPool.bullets.push(g);
  }

  private addSprite(
    tex: THREE.Texture,
    pos: V3,
    size0: number,
    size1: number,
    op0: number,
    op1: number,
    life: number,
    vel: V3,
    opt?: { color?: number; blending?: THREE.Blending; grav?: number; drag?: number; spin?: number; rot?: number }
  ): FxParticle {
    const { sprite } = this.acquireSprite(tex, {
      color: opt?.color,
      blending: opt?.blending,
      opacity: op0,
      rot: opt?.rot ?? Math.random() * Math.PI * 2,
    });
    sprite.position.copy(pos);
    sprite.scale.setScalar(size0);
    this.scene.add(sprite);
    const p: FxParticle = {
      sprite,
      vel: vel.clone(),
      age: 0,
      life,
      size0,
      size1,
      op0,
      op1,
      grav: opt?.grav ?? 0,
      drag: opt?.drag ?? 0,
      spin: opt?.spin ?? 0,
    };
    this.particles.push(p);
    return p;
  }

  /** 从常驻光池取一个槽位（不会向场景增删灯光） */
  private acquireLight(pos: V3, color: number, intensity: number, distance: number, life: number): LightSlot {
    let best: LightSlot | null = null;
    let bestRemain = Infinity;
    let free: LightSlot | null = null;
    for (const slot of this.lightPool) {
      const remain = slot.life - slot.age;
      if (slot.life <= 0 || remain <= 0) {
        if (!free) free = slot;
      } else if (remain < bestRemain) {
        bestRemain = remain;
        best = slot;
      }
    }
    const slot = free ?? best ?? this.lightPool[0];
    slot.light.position.copy(pos);
    slot.light.color.setHex(color);
    slot.light.distance = distance;
    slot.light.intensity = intensity;
    slot.age = 0;
    slot.life = life;
    slot.peak = intensity;
    return slot;
  }

  private releaseLight(slot: LightSlot): void {
    slot.life = 0;
    slot.age = 0;
    slot.peak = 0;
    slot.light.intensity = 0;
  }

  /** 炮口焰 + 激波（马赫盘/激波锥） + 硝烟 + 制退器侧向/后向喷流 */
  muzzleFlash(pos: V3, dir: V3, brake?: BrakeInfo): void {
    const d = dir.clone().normalize();
    // —— 1) 炮口焰 ——
    const p1 = this.addSprite(this.flashTex, pos.clone().addScaledVector(d, 0.5), 2.2, 4.6, 1.0, 0.0, 0.10, d.clone().multiplyScalar(6), {
      color: 0xfff0c8,
      blending: THREE.AdditiveBlending,
      rot: 0,
    });
    p1.sprite.material.rotation = 0;
    this.addSprite(this.glowTex, pos.clone().addScaledVector(d, 1.1), 1.4, 3.4, 0.95, 0.0, 0.14, d.clone().multiplyScalar(12), {
      color: 0xffb060,
      blending: THREE.AdditiveBlending,
    });
    const shockP = pos.clone().addScaledVector(d, 0.28);
    // 火焰舌：内层高温射流核心（细、亮、短寿）+ 外层浓稠焰羽（宽、半透明、略膨胀）
    this.acquireCone(shockP, d, { life: 0.10, sx: 0.42, sy: 0.22, color: 0xfff0d0, opacity: 0.85, grow: 1.6 });
    this.acquireCone(pos, d, { life: 0.14, sx: 0.8, sy: 0.45, color: 0xffc888, opacity: 0.45, grow: 1.3 });

    // —— 2) 空气动力学激波（v11）：Sedov–Taylor 强激波 → 弱激波/声学衰减，逐帧由 blastSample() 解算前缘半径与超压 ——
    //    主爆源 E = 1.35 MJ（140 mm 主炮 48% 燃气势能）：强激波相仅 1.4 ms（R_t ≈ 1.22 m, Δp_t ≈ 110 kPa），
    //    随后以声速外扩、超压按 (R_t/R)^1.15 衰减；视觉不透明度 ∝ 超压比，弱到不可见时自动回收。
    this.spawnBlastFront(shockP, d, BLAST_ENERGY.muzzle, 0xfff4dc, 0.96, 'muzzle');
    // 热气涡环残影（炮口烟/热燃气形成的涡环惯性外扩：R_v(t) = R0 + k·√t，半透明暖白）
    this.spawnBlastFront(shockP.clone().addScaledVector(d, 0.25), d, BLAST_ENERGY.muzzle, 0xffd9a8, 0.24, 'muzzle-vortex', { vortex: true, life: 0.46 });

    // —— 3) 炮口硝烟：瞬态高速烟团（近口浓、向外径向扩散） + 慢速滞留烟幕 ——
    const smokeN = this.dn(12);
    for (let i = 0; i < smokeN; i++) {
      const fwd = 0.4 + Math.random() * 2.2;
      const radial = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      radial.addScaledVector(d, -radial.dot(d)).normalize().multiplyScalar(1.2 + Math.random() * 3.6);
      const vel = d.clone().multiplyScalar(7 + Math.random() * 14).add(radial);
      this.addSprite(this.smokeTex, pos.clone().addScaledVector(d, fwd), 1.0, 4.4 + Math.random() * 3.2,
        0.6, 0.0, 0.85 + Math.random() * 0.95, vel, {
          color: i % 3 === 0 ? 0xbcb6ab : 0x8c8a85, grav: -0.6, drag: 2.1, spin: 0.6,
        });
    }
    const lingerN = this.dn(5);
    for (let i = 0; i < lingerN; i++) {
      const off = d.clone().multiplyScalar(1.0 + Math.random() * 2.6);
      const vel = d.clone().multiplyScalar(1.2 + Math.random() * 2.0).add(new V3((Math.random() - 0.5) * 1.2, 0.22 + Math.random() * 0.5, (Math.random() - 0.5) * 1.2));
      this.addSprite(this.smokeTex, pos.clone().add(off), 1.7, 7.4 + Math.random() * 3.4, 0.44, 0.0, 2.8 + Math.random() * 1.8, vel, {
        color: i % 2 === 0 ? 0x9d9b96 : 0x8a8883, grav: -0.3, drag: 1.15, spin: 0.35,
      });
    }

    // —— 4) 炮口制退器：左右侧向喷口各有高速燃气射流 + 激波环 + 闪光；制退器后方有泄流烟 ——
    if (brake) {
      for (const side of [brake.left, brake.right]) {
        const sd = side.clone().normalize();
        this.addSprite(this.flashTex, brake.center.clone().addScaledVector(sd, 0.25), 0.65, 1.7, 0.95, 0.0, 0.09, sd.clone().multiplyScalar(9), {
          color: 0xffd9a0, blending: THREE.AdditiveBlending,
        });
        this.addSprite(this.glowTex, brake.center.clone().addScaledVector(sd, 0.55), 0.5, 1.25, 0.85, 0.0, 0.12, sd.clone().multiplyScalar(14), {
          color: 0xffa858, blending: THREE.AdditiveBlending,
        });
        // 侧向喷流激波前缘（能量 = 主爆源 21.5%：E = 290 kJ；Sedov 解 Δp_t ≈ 107 kPa, R_t ≈ 0.74 m）
        this.spawnBlastFront(brake.center.clone().addScaledVector(sd, 0.20), sd, BLAST_ENERGY.brakeSide, 0xfff0d0, 0.9, 'brake-side');
        this.spawnBlastFront(brake.center.clone().addScaledVector(sd, 0.16), sd, BLAST_ENERGY.brakeSide, 0xffe2b8, 0.22, 'brake-vortex', { vortex: true, life: 0.34 });
        this.acquireCone(brake.center.clone().addScaledVector(sd, 0.10), sd, {
          life: 0.12, sx: 0.36, sy: 0.34, color: 0xffe0b0, opacity: 0.7, grow: 1.2,
        });
        const n = this.dn(6);
        for (let i = 0; i < n; i++) {
          const spread = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
          spread.addScaledVector(sd, -spread.dot(sd));
          const vel = sd.clone().multiplyScalar(12 + Math.random() * 13).add(spread).addScaledVector(d, 1.2 + Math.random() * 2.4);
          this.addSprite(this.smokeTex, brake.center.clone().addScaledVector(sd, 0.2 + Math.random() * 0.5), 0.55, 2.9 + Math.random() * 1.7,
            0.55, 0.0, 0.5 + Math.random() * 0.55, vel, { color: 0xbab4a9, grav: -0.4, drag: 2.8, spin: 0.5 });
        }
        this.stats.brakeJets++;
      }
      // 后向泄流（制退器后喷口朝炮塔方向喷出气流与烟）
      const bd = brake.back.clone().normalize();
      this.addSprite(this.flashTex, brake.center.clone().addScaledVector(bd, 0.3), 0.5, 1.3, 0.8, 0.0, 0.1, bd.clone().multiplyScalar(7), {
        color: 0xffcf90, blending: THREE.AdditiveBlending,
      });
      // 后向泄流激波前缘（E = 110 kJ，相当于主爆源 8%）
      this.spawnBlastFront(brake.center.clone().addScaledVector(bd, 0.26), bd, BLAST_ENERGY.brakeBack, 0xffdcb0, 0.7, 'brake-back');
      const bn = this.dn(5);
      for (let i = 0; i < bn; i++) {
        const spread = new V3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.0, (Math.random() - 0.5) * 1.6);
        const vel = bd.clone().multiplyScalar(6 + Math.random() * 8).add(spread);
        this.addSprite(this.smokeTex, brake.center.clone().addScaledVector(bd, 0.3 + Math.random() * 0.6), 0.7, 3.0 + Math.random() * 1.4,
          0.42, 0.0, 0.7 + Math.random() * 0.6, vel, { color: 0xa6a29a, grav: -0.3, drag: 2.4, spin: 0.5 });
      }
    }
    this.acquireLight(pos.clone().addScaledVector(d, 0.8), 0xffa54a, 900, 38, 0.10);
    this.shake = Math.max(this.shake, 0.42);
  }

  /** 按本地火控求解器返回的弹道采样点生成曳光弹 + 弹道轨迹（固定点光源池，不再动态增删灯） */
  spawnShot(sol: FireSolution, opts: ShotOptions = {}): number {
    const kind = opts.kind ?? 'player';
    const samples = sol.samples.map((s) => new THREE.Vector3(s[0], s[1], s[2]));
    if (samples.length < 2) return 0;
    const positions = new Float32Array(samples.length * 3);
    samples.forEach((p, i) => {
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
    });
    const trailGeom = new THREE.BufferGeometry();
    trailGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    trailGeom.setDrawRange(0, 0);
    const trailColor = kind === 'enemy' ? 0xff4b2e : 0xffa24a;
    const trailMat = new THREE.LineBasicMaterial({
      color: trailColor,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const trail = new THREE.Line(trailGeom, trailMat);
    trail.frustumCulled = false;
    this.scene.add(trail);

    const { sprite: head } = this.acquireSprite(this.glowTex, {
      color: kind === 'enemy' ? 0xffb0a0 : 0xffd9a0,
      blending: THREE.AdditiveBlending,
      opacity: 1,
      rot: 0,
    });
    // v10：有了弹体 3D 模型后，光晕头只保留贴身的示踪辉光（0.62 m，不再遮住/冲淡弹体轮廓与金属质感）
    head.scale.setScalar(kind === 'enemy' ? 0.52 : 0.62);
    head.position.copy(samples[0]);
    this.scene.add(head);

    // 炮弹 3D 模型：初始位置 = 炮口，初始朝向 = 出膛切线
    const shell = this.acquireShell(kind);
    shell.position.copy(samples[0]);
    _dirTmp.copy(samples[1]).sub(samples[0]);
    if (_dirTmp.lengthSq() > 1e-8) shell.quaternion.setFromUnitVectors(Z_AXIS, _dirTmp.normalize());

    const tof = Math.max(0.05, sol.time_of_flight);
    const light = this.acquireLight(samples[0], kind === 'enemy' ? 0xff7040 : 0xffb366, kind === 'enemy' ? 26 : 35, 30, tof + 6);

    const impact = samples[samples.length - 1].clone();
    const id = this.nextShotId++;
    this.stats.shotsSpawned++;
    this.shots.push({
      id,
      kind,
      samples,
      tof,
      elapsed: 0,
      progress: 0,
      impact,
      head,
      shell,
      light,
      trail,
      trailMat,
      trailGeom,
      total: samples.length,
      exploded: false,
      finished: false,
      fadeAfter: 0,
      autoExplode: opts.autoExplode ?? kind === 'player',
      onImpact: opts.onImpact,
      emberAcc: 0,
    });
    if (!opts.noShake) this.shake = Math.max(this.shake, kind === 'enemy' ? 0.12 : 0.28);
    return id;
  }

  /** 取消一枚在飞炮弹（APS 拦截：移除弹体与轨迹，不触发落点爆炸） */
  cancelShot(id: number): boolean {
    const idx = this.shots.findIndex((s) => s.id === id && !s.finished);
    if (idx < 0) return false;
    const s = this.shots[idx];
    this.releaseSprite(s.head);
    this.releaseShell(s.shell, s.kind);
    s.shell = null;
    this.releaseLight(s.light);
    this.scene.remove(s.trail);
    s.trailGeom.dispose();
    s.trailMat.dispose();
    this.shots.splice(idx, 1);
    return true;
  }

  /** 30mm 遥控武器站 / 步枪曳光（可选颜色/速度/尺寸） */
  spawnMgTracer(origin: V3, dir: V3, opts?: { color?: number; speed?: number; life?: number; scale?: number; flash?: boolean }): void {
    const d = dir.clone().normalize();
    const { sprite: sp, mat } = this.acquireSprite(this.glowTex, {
      color: opts?.color ?? 0xffcf80,
      blending: THREE.AdditiveBlending,
      opacity: 1,
      rot: 0,
    });
    sp.scale.setScalar(opts?.scale ?? 0.85);
    sp.position.copy(origin).addScaledVector(d, 1.2);
    this.scene.add(sp);
    const jitter = new V3((Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 2.2);
    const vel = d.clone().multiplyScalar(opts?.speed ?? 210).add(jitter);
    // 30mm 子弹 3D 模型：从枪口起点沿速度方向飞行（与曳光光斑同速）
    const bullet = this.acquireBullet(opts?.color ?? 0xffcf80);
    bullet.position.copy(origin);
    bullet.quaternion.setFromUnitVectors(Z_AXIS, _dirTmp.copy(vel).normalize());
    this.mgTracers.push({
      sprite: sp,
      mat,
      mesh: bullet,
      vel,
      age: 0,
      life: opts?.life ?? 0.75 + Math.random() * 0.35,
    });
    if (opts?.flash !== false) {
      this.addSprite(this.flashTex, origin, 0.5, 1.2, 0.9, 0.0, 0.06, new V3(0, 0, 0), {
        color: 0xffe0a8,
        blending: THREE.AdditiveBlending,
      });
      this.shake = Math.max(this.shake, 0.05);
    }
  }

  /** 主动防御拦截：冷白电磁脉冲闪光 + 冲击环 + 破片火花 + 硝烟 */
  airBurst(pos: V3): void {
    const base = pos.clone();
    this.stats.bursts++;
    this.addSprite(this.flashTex, base, 2.2, 10.5, 1.0, 0.0, 0.16, new V3(0, 0.4, 0), {
      color: 0xcfefff,
      blending: THREE.AdditiveBlending,
      rot: 0,
    });
    this.addSprite(this.glowTex, base, 1.6, 6.5, 0.9, 0.0, 0.24, new V3(0, 0, 0), {
      color: 0x7fd8ff,
      blending: THREE.AdditiveBlending,
    });
    // 冲击环：改为粒子环（v15 去环带贴图）
    this.acquireRingMesh(base, 0.42, 1.2, 13.5, UP_Y, 0xbfeaff);
    // 破片火花
    const sparkN = this.dn(20);
    for (let i = 0; i < sparkN; i++) {
      const dir = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      const sp = 14 + Math.random() * 26;
      this.addSprite(this.glowTex, base, 0.55, 0.12, 1.0, 0.0, 0.28 + Math.random() * 0.32, dir.multiplyScalar(sp), {
        color: i % 3 === 0 ? 0x9fe4ff : 0xffd08a,
        blending: THREE.AdditiveBlending,
        drag: 2.4,
        grav: 3.5,
      });
    }
    // 硝烟
    const smokeN = this.dn(4);
    for (let i = 0; i < smokeN; i++) {
      const off = new V3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6);
      this.addSprite(this.smokeTex, base.clone().add(off), 1.1, 4.8, 0.42, 0.0, 0.7 + Math.random() * 0.5, off.clone().multiplyScalar(0.9), {
        color: 0x8e9aa4,
        drag: 1.4,
        spin: 0.4,
      });
    }
    this.acquireLight(base, 0x8fe0ff, 700, 52, 0.24);
    this.shake = Math.max(this.shake, 0.16);
  }

  /** v15：APS 定向近炸 —— 空心环状（甜甜圈）爆轰：环面垂直于来袭弹轴向，中心完全为空 */
  apsDonut(pos: V3, axis: V3): void {
    const base = pos.clone();
    const n = _dirTmp.copy(axis).normalize().clone();
    // 外层爆轰环（青白）+ 内层冲击环（橙）——两层粒子环叠加，中心留空
    this.acquireRingMesh(base, 0.46, 0.5, 9.2, n, 0xd8f4ff);
    this.acquireRingMesh(base, 0.3, 0.35, 5.2, n, 0xffb066);
    // 环缘等离子碎点：沿环切线方向抛出（保证中心空腔）
    const tang = new V3(0, 1, 0).cross(n);
    if (tang.lengthSq() < 1e-4) tang.set(1, 0, 0);
    tang.normalize();
    const bitang = new V3().crossVectors(n, tang).normalize();
    for (let i = 0; i < 34; i++) {
      const a = (i / 34) * Math.PI * 2 + Math.random() * 0.12;
      const r = 1.4 + Math.random() * 1.2;
      const p = base.clone().addScaledVector(tang, Math.cos(a) * r).addScaledVector(bitang, Math.sin(a) * r).addScaledVector(n, (Math.random() - 0.5) * 0.4);
      const out = new V3().addScaledVector(tang, Math.cos(a) * (10 + Math.random() * 16)).addScaledVector(bitang, Math.sin(a) * (10 + Math.random() * 16)).addScaledVector(n, (Math.random() - 0.5) * 5);
      this.addSprite(this.glowTex, p, 0.6, 0.12, 1.0, 0.0, 0.3 + Math.random() * 0.25, out, {
        color: i % 4 === 0 ? 0xffc27a : 0xbfeeff,
        blending: THREE.AdditiveBlending,
        drag: 1.9,
        grav: 1.2,
      });
    }
    // 中心不要亮核：只留极短的环状冷光（hollow cone 视觉）
    this.acquireLight(base, 0x9fe6ff, 620, 46, 0.2);
    this.shake = Math.max(this.shake, 0.18);
  }

  /** v15：烟雾弹舱烟幕（模型自带 ARK9_SMOKE_L/R 投放，沿 dir 铺开成幕） */
  smokeScreen(pos: V3, dir: V3): void {
    const d = _dirTmp.copy(dir).normalize();
    for (let i = 0; i < 26; i++) {
      const t = i / 26;
      const along = 0.6 + t * 7.5;
      const lat = (Math.random() - 0.5) * 2.4 * (0.4 + t);
      const p = pos.clone().addScaledVector(d, along).add(new V3(lat, Math.random() * 0.8, (Math.random() - 0.5) * 2.2 * (0.4 + t)));
      this.addSprite(this.smokeTex, p, 1.4 + Math.random() * 1.2, 7.5 + Math.random() * 3.5, 0.5, 0.0, 4.2 + Math.random() * 2.4,
        new V3((Math.random() - 0.5) * 0.7, 0.5 + Math.random() * 0.8, (Math.random() - 0.5) * 0.7), {
          color: i % 3 === 0 ? 0xb9b3a6 : 0x9e9a8e,
          drag: 0.35,
          grav: -0.12,
          spin: (Math.random() - 0.5) * 0.35,
        });
    }
  }

  /** 金属/命中火花：跳弹曳光 streak + 装甲碎屑（池化 3D）+ 落点小尘烟柱 */
  sparkBurst(pos: V3, color = 0xffc070, count = 10): void {
    const n = this.dn(count);
    for (let i = 0; i < n; i++) {
      const dir = new V3(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize();
      this.addSprite(this.glowTex, pos, 0.45, 0.1, 1.0, 0.0, 0.2 + Math.random() * 0.25, dir.multiplyScalar(5 + Math.random() * 12), {
        color,
        blending: THREE.AdditiveBlending,
        drag: 2.0,
        grav: 6,
      });
    }
    // 装甲碎屑：池化 3D 碎块（重力 + 自旋），数量随密度缩放
    this.debrisBurst(pos, UP_Y, Math.max(1, Math.round(n / 3)), 7, 0.6);
    // 落点尘烟小柱（ buoyant 缓升，快速摊薄）
    const dustN = this.dn(4);
    for (let i = 0; i < dustN; i++) {
      this.addSprite(this.dustTex, pos.clone().add(new V3((Math.random() - 0.5) * 0.5, 0.2, (Math.random() - 0.5) * 0.5)), 1.1, 3.6, 0.35, 0.0, 0.7 + Math.random() * 0.5,
        new V3((Math.random() - 0.5) * 1.2, 1.4 + Math.random() * 1.6, (Math.random() - 0.5) * 1.2), {
          color: 0xb59a78, drag: 1.4, spin: 0.3,
        });
    }
  }

  /**
   * 炮弹落点爆炸（多阶段写实火球）：
   * 白热核心闪光 → 亮芯橙焰 → 外焰橙红 → 滞留黑烟 → 近地沙尘柱 → 飞溅土块/金属碎屑 → 跳弹火花 →
   * 冲击波环 + 地面焦痕贴花 + 热脉冲点光。尺寸/时长随爆炸半径 scale 缩放，全部接入池化与 fxDensity。
   */
  explosion(pos: V3, scale = 1.0): void {
    const base = new V3(pos.x, Math.max(pos.y, 0.05), pos.z);
    const r = Math.min(1.6, Math.max(0.6, scale)); // 半径系数：同时控制尺寸与各阶段时长
    // 1) 白热核心闪光（瞬间高温，短寿命加法辉光）
    this.addSprite(this.flashTex, base.clone().add(new V3(0, 1.1 * r, 0)), 3.6 * r, 7.0 * r, 1.0, 0.0, 0.16 * Math.min(1.4, r), new V3(0, 1.6, 0), {
      color: 0xfff6e2,
      blending: THREE.AdditiveBlending,
      rot: 0,
    });
    // 2a) 火球亮芯（橙金，较快燃尽）
    const coreN = this.dn(2);
    for (let i = 0; i < coreN; i++) {
      const off = new V3((Math.random() - 0.5) * 1.6, 0.7 + Math.random() * 1.4, (Math.random() - 0.5) * 1.6).multiplyScalar(r);
      const vel = new V3((Math.random() - 0.5) * 2.4, 2.6 + Math.random() * 2.6, (Math.random() - 0.5) * 2.4);
      this.addSprite(this.fireTex, base.clone().add(off), 2.4 * r, 6.0 * r, 0.95, 0.0, 0.28 + Math.random() * 0.12, vel, {
        color: 0xffb264,
        blending: THREE.AdditiveBlending,
        drag: 1.5,
      });
    }
    // 2b) 火球外焰（橙红，膨胀 slower、持续更久）
    const outerN = this.dn(4);
    for (let i = 0; i < outerN; i++) {
      const off = new V3((Math.random() - 0.5) * 3.2, 0.8 + Math.random() * 2.4, (Math.random() - 0.5) * 3.2).multiplyScalar(r);
      const vel = new V3((Math.random() - 0.5) * 3.0, 2.2 + Math.random() * 2.8, (Math.random() - 0.5) * 3.0);
      this.addSprite(this.fireTex, base.clone().add(off), 3.2 * r, 10.5 * r, 0.9, 0.0, 0.42 + Math.random() * 0.22, vel, {
        color: 0xff7a2e,
        blending: THREE.AdditiveBlending,
        drag: 1.6,
      });
    }
    // 3) 滞留黑烟（缓升、扩散、长寿命；受光边缘偏暖）
    const smokeN = this.dn(9);
    for (let i = 0; i < smokeN; i++) {
      const off = new V3((Math.random() - 0.5) * 5.0, 0.8 + Math.random() * 2.2, (Math.random() - 0.5) * 5.0).multiplyScalar(r);
      const vel = new V3((Math.random() - 0.5) * 2.4, 2.0 + Math.random() * 2.6, (Math.random() - 0.5) * 2.4);
      this.addSprite(this.smokeTex, base.clone().add(off), 3.6 * r, 13 * r, 0.62, 0.0, 2.4 + Math.random() * 1.8, vel, {
        color: i % 3 === 0 ? 0x56534e : 0x3f3d3a,
        grav: -0.32,
        drag: 1.05,
        spin: 0.35,
      });
    }
    // 4) 近地沙尘柱（贴地扬起、向外铺散）
    const dustN = this.dn(7);
    for (let i = 0; i < dustN; i++) {
      const a = Math.random() * Math.PI * 2;
      const r0 = 1.2 + Math.random() * 1.8;
      const off = new V3(Math.cos(a) * r0, 0.3, Math.sin(a) * r0).multiplyScalar(r);
      const vel = new V3(Math.cos(a) * (2.4 + Math.random() * 2.6), 0.8 + Math.random() * 1.4, Math.sin(a) * (2.4 + Math.random() * 2.6));
      this.addSprite(this.dustTex, base.clone().add(off), 2.6 * r, 10 * r, 0.55, 0.0, 1.8 + Math.random() * 1.0, vel, {
        color: 0xb59a78,
        drag: 1.5,
        spin: 0.3,
      });
    }
    // 5) 地面泥土颗粒（重力抛物线精灵，避免运行时首次编译 PointsMaterial 卡顿）
    const clods = this.dn(26);
    for (let i = 0; i < clods; i++) {
      const p0 = new V3(
        base.x + (Math.random() - 0.5) * 1.4 * r,
        base.y + 0.25,
        base.z + (Math.random() - 0.5) * 1.4 * r
      );
      const a = Math.random() * Math.PI * 2;
      const sp = (2.5 + Math.random() * 8.5) * r;
      const vel = new V3(Math.cos(a) * sp, (3.5 + Math.random() * 9.5) * r, Math.sin(a) * sp);
      this.addSprite(this.dustTex, p0, 0.42 * r, 0.12 * r, 0.95, 0.0, 0.75 + Math.random() * 0.55, vel, {
        color: 0x6b5a45,
        grav: 14,
        drag: 0.35,
        spin: 1.8,
      });
    }
    // 6) 3D 金属/泥土碎屑（池化碎屑，重力 + 自旋）
    this.debrisBurst(base.clone().add(new V3(0, 0.4, 0)), UP_Y, this.dn(6), 9, 0.7);
    // 7) 跳弹火花（高速曳光 streak，受重力回落、阻尼减速）
    const sparkN = this.dn(10);
    for (let i = 0; i < sparkN; i++) {
      const dir = new V3(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize();
      this.addSprite(this.glowTex, base, 0.45, 0.1, 1.0, 0.0, 0.22 + Math.random() * 0.22, dir.multiplyScalar(10 + Math.random() * 14), {
        color: i % 3 === 0 ? 0xffd08a : 0xffa050,
        blending: THREE.AdditiveBlending,
        drag: 2.2,
        grav: 5,
      });
    }
    // 8) 冲击波环（共享单位环几何 + 池化 Mesh）
    this.acquireRingMesh(base, 0.65, 2.0 * r, 24 * r);
    // 9) 地面焦痕贴花（池化，上限 MAX_DECAL_ACTIVE）
    this.acquireScorch(base, r);
    // 10) 热脉冲照明（常驻光池，强度随半径缩放）
    this.acquireLight(base.clone().add(new V3(0, 3, 0)), 0xff8a3c, 1400 * r, 80 * r, 0.45);
    this.shake = Math.max(this.shake, 0.55 * scale);
  }

  /** 履带扬尘 */
  dust(pos: V3, vel: V3, scale = 1.0): void {
    this.addSprite(this.dustTex, pos, 0.9 * scale, 3.4 * scale, 0.28, 0.0, 1.3 + Math.random() * 0.8, vel, {
      color: 0xb39a7a,
      drag: 1.2,
      spin: 0.25,
    });
  }

  /** 尾部散热气流：从发动机甲板升起的热空气羽流粒子 */
  heatPuff(pos: V3, vel: V3, scale = 1.0): void {
    this.addSprite(this.dustTex, pos, 0.75 * scale, 2.9 * scale, 0.16, 0.0, 0.85 + Math.random() * 0.5, vel, {
      color: 0xe6c3a8,
      drag: 0.7,
      spin: 0.6 + Math.random() * 0.5,
    });
  }

  /** 预热：在远处生成每种特效对象，让 renderer.compileAsync 预先编译全部着色器 */
  warmup(): void {
    const p = new V3(0, 500, 0);
    const d = new V3(0, 0, 1);
    this.muzzleFlash(p, d);
    const sol: FireSolution = {
      ok: true, shot_id: 0, solver: 'warmup', muzzle_velocity: 260, power: 1, gravity: 9.81, drag: 0.00018,
      dir: [0, 0, 1], time_of_flight: 1, range: 100, apex: 1, steps: 1, impact: [0, 0, 100],
      samples: [[0, 500, 0], [0, 500, 50], [0, 500, 100]],
    };
    this.spawnShot(sol, { kind: 'player', autoExplode: false });
    this.spawnShot(sol, { kind: 'enemy', autoExplode: false });
    this.spawnMgTracer(p, d);
    this.spawnMgTracer(p, d, { color: 0xff7a4a, speed: 320, scale: 0.55, flash: false });
    this.explosion(new V3(0, 0.5, 300), 1.0);
    this.airBurst(new V3(0, 8, 0));
    this.sparkBurst(new V3(0, 8, 0));
    this.dust(new V3(0, 0.2, 0), new V3(0, 1, 0), 1);
    this.heatPuff(new V3(0, 2, 0), new V3(0, 1, 0), 1);
    this.apsLaunchFx(new V3(0, 505, 0), d);
  }

  /** 清空所有在途特效（对象回收到池中，保留常驻点光源池与已编译材质） */
  clearAll(): void {
    for (const p of this.particles) this.releaseSprite(p.sprite);
    this.particles.length = 0;
    for (const r of this.rings) {
      if (r.isSprite) this.releaseSprite(r.obj as THREE.Sprite);
      else if ((r.obj as THREE.Points).isPoints) {
        this.scene.remove(r.obj);
        if (this.ringPointsPool.length < 16) this.ringPointsPool.push(r.obj as THREE.Points);
      } else {
        this.scene.remove(r.obj);
        if (this.ringMeshPool.length < 32) this.ringMeshPool.push({ mesh: r.obj as THREE.Mesh, mat: r.mat as THREE.MeshBasicMaterial });
        else (r.mat as THREE.MeshBasicMaterial).dispose();
      }
    }
    this.rings.length = 0;
    for (const b of this.blasts) this.releaseBlast(b);
    this.blasts.length = 0;
    for (const d of this.debris) {
      this.scene.remove(d.mesh);
      if (this.debrisPool.length < 64) this.debrisPool.push(d.mesh);
    }
    this.debris.length = 0;
    this.lastBlast = null;
    for (const c of this.cones) this.releaseCone(c);
    this.cones.length = 0;
    for (const d of this.decals) this.releaseScorch(d);
    this.decals.length = 0;
    for (const s of this.shots) {
      this.releaseSprite(s.head);
      this.releaseShell(s.shell, s.kind);
      s.shell = null;
      this.scene.remove(s.trail);
      s.trailGeom.dispose();
      s.trailMat.dispose();
      this.releaseLight(s.light);
    }
    this.shots.length = 0;
    for (const m of this.mgTracers) {
      this.releaseSprite(m.sprite);
      this.releaseBullet(m.mesh);
    }
    this.mgTracers.length = 0;
    for (const slot of this.lightPool) this.releaseLight(slot);
    this.shake = 0;
  }

  /** 调试/验收：当前活跃特效计数与最近一发炮弹模型信息 */
  debugState(): {
    shots: number; shells: number; shockRings: number; blasts: number; debris: number; cones: number; particles: number; mgTracers: number; bullets: number; decals: number; particleRings: number;
    lastShell: { kind: 'player' | 'enemy'; pos: [number, number, number]; dir: [number, number, number]; childCount: number } | null;
    lastBlast: { E: number; t: number; R: number; mach: number; dP: number; strong: boolean; kind: string } | null;
    stats: { lightsCreated: number; shotsSpawned: number; bursts: number; shocksSpawned: number; brakeJets: number; shellsSpawned: number; bulletsSpawned: number; debrisSpawned: number; apsLaunches: number; blastFrontsSpawned: number };
  } {
    let shells = 0;
    type ShellInfo = { kind: 'player' | 'enemy'; pos: [number, number, number]; dir: [number, number, number]; childCount: number };
    let lastShell: ShellInfo | null = null;
    // 优先取最新一枚玩家炮弹，其次取最新在飞炮弹
    let lastPlayerShell: ShellInfo | null = null;
    for (const s of this.shots) {
      if (s.shell) {
        shells++;
        _dirTmp2.set(0, 0, 1).applyQuaternion(s.shell.quaternion);
        const info = {
          kind: s.kind,
          pos: [s.shell.position.x, s.shell.position.y, s.shell.position.z] as [number, number, number],
          dir: [_dirTmp2.x, _dirTmp2.y, _dirTmp2.z] as [number, number, number],
          childCount: s.shell.children.length,
        };
        lastShell = info;
        if (s.kind === 'player') lastPlayerShell = info;
      }
    }
    if (lastPlayerShell) lastShell = lastPlayerShell;
    return {
      shots: this.shots.length,
      shells,
      shockRings: this.blasts.length,
      blasts: this.blasts.length,
      debris: this.debris.length,
      cones: this.cones.length,
      particles: this.particles.length,
      mgTracers: this.mgTracers.length,
      bullets: this.mgTracers.length,
      decals: this.decals.length,
      particleRings: this.rings.filter((r) => !r.isSprite && (r.obj as THREE.Points).isPoints).length,
      lastShell,
      lastBlast: this.lastBlast ? { ...this.lastBlast } : null,
      stats: this.stats,
    };
  }

  /** v11 空气动力学解算自查：对给定能量按时刻采样激波状态（供探针验证 R(t)/M/Δp 单调性） */
  blastSeries(E: number, times: number[]): BlastSample[] {
    const out: BlastSample[] = [];
    for (const t of times) {
      const s = blastSample(E, t);
      out.push({ ...s });
    }
    return out;
  }

  /** 主循环更新；返回当前相机震动强度（随后由主程序衰减） */
  update(dt: number): number {
    // v15 验收用：暂停后特效时间冻住（截图/观测用，不影响实战路径）
    if (this.paused) return 0;
    // 粒子
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      const t = Math.min(1, p.age / p.life);
      if (p.age >= p.life) {
        this.releaseSprite(p.sprite);
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.grav * dt;
      if (p.drag > 0) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.sprite.position.addScaledVector(p.vel, dt);
      const e = 1 - Math.pow(1 - t, 2);
      const s = p.size0 + (p.size1 - p.size0) * e;
      p.sprite.scale.setScalar(s);
      p.sprite.material.opacity = p.op0 + (p.op1 - p.op0) * t;
      p.sprite.material.rotation += p.spin * dt;
    }
    // 冲击波环（地面 Mesh / 空中 Sprite 共用）
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      const t = Math.min(1, r.age / r.life);
      if (r.age >= r.life) {
        this.releaseRing(r);
        this.rings.splice(i, 1);
        continue;
      }
      const s = r.from + (r.to - r.from) * (1 - Math.pow(1 - t, 2.2));
      r.obj.scale.setScalar(s);
      r.mat.opacity = 0.85 * (1 - t) * (1 - t);
    }
    // v11 空气动力学激波前缘（Sedov–Taylor 强激波 → 弱激波/声学衰减）+ 热气涡环残影
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      b.t += dt;
      if (b.vortex) {
        // 热气涡环：R_v(t) = r0 + k·√t（涡环惯性膨胀，速度随时间递减），不透明度随时间指数衰减
        const u = Math.min(1, b.t / b.life);
        if (u >= 1) {
          this.releaseBlast(b);
          this.blasts.splice(i, 1);
          continue;
        }
        const R = b.r0 + b.k * Math.sqrt(b.t);
        b.mesh.scale.setScalar(R);
        b.mat.opacity = b.peak * Math.pow(1 - u, 1.4);
        continue;
      }
      const s = blastSample(b.E, b.t);
      // 可见度 ∝ 超压比（弱于 cut 即不可见）；强激波相峰值 1，转入声学相后按 (Δp/Δp_t)^0.55 衰减
      const q = s.dP / b.dPt;
      if (q < b.cut || b.t > 0.16) {
        this.releaseBlast(b);
        this.blasts.splice(i, 1);
        continue;
      }
      b.mesh.scale.setScalar(s.R * 1.04);
      b.mat.opacity = b.peak * Math.pow(Math.min(1, q), 0.55);
      // 记录最近一次（非涡环）激波状态供探针读取
      this.lastBlast = { E: b.E, t: b.t, R: s.R, mach: s.mach, dP: s.dP, strong: s.strong, kind: 'front' };
    }
    // v11 3D 碎屑（重力 + 自旋）
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      if (d.age >= d.life) {
        this.scene.remove(d.mesh);
        if (this.debrisPool.length < 64) this.debrisPool.push(d.mesh);
        this.debris.splice(i, 1);
        continue;
      }
      d.vel.y -= 9.81 * dt;
      d.vel.multiplyScalar(Math.max(0, 1 - 0.35 * dt));
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      const k = 1 - d.age / d.life;
      d.mesh.scale.setScalar(Math.max(0.05, k * k));
    }
    // 焰锥 / 激波锥
    for (let i = this.cones.length - 1; i >= 0; i--) {
      const c = this.cones[i];
      c.age += dt;
      const t = Math.min(1, c.age / c.life);
      if (c.age >= c.life) {
        this.releaseCone(c);
        this.cones.splice(i, 1);
        continue;
      }
      c.mat.opacity = c.op * (1 - t);
      const s = 0.7 + c.grow * (1 - Math.pow(1 - t, 2));
      c.mesh.scale.set(c.sx * s, c.sy * s * 1.4, c.sx * s);
    }
    // 焦痕贴花：hold 保持后线性淡出，到期回池
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.age += dt;
      const span = Math.max(0.1, d.life - d.hold);
      const ft = (d.age - d.hold) / span;
      if (ft >= 1) {
        this.releaseScorch(d);
        this.decals.splice(i, 1);
        continue;
      }
      d.mat.opacity = d.a0 * (1 - Math.max(0, ft));
    }
    // 常驻点光源池
    for (const slot of this.lightPool) {
      if (slot.life <= 0) {
        slot.light.intensity = 0;
        continue;
      }
      slot.age += dt;
      const t = Math.min(1, slot.age / slot.life);
      if (slot.age >= slot.life) {
        slot.life = 0;
        slot.light.intensity = 0;
        continue;
      }
      slot.light.intensity = slot.peak * (1 - t) * (1 - t);
    }
    // 炮弹
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.elapsed += dt;
      if (!s.finished) {
        const prog = Math.min(1, s.elapsed / s.tof);
        s.progress = prog;
        const fi = prog * (s.total - 1);
        const i0 = Math.floor(fi);
        const i1 = Math.min(s.total - 1, i0 + 1);
        const f = fi - i0;
        const pos = this.shotPos.copy(s.samples[i0]).lerp(s.samples[i1], f);
        s.head.position.copy(pos);
        s.light.light.position.copy(pos);
        // 弹体模型：位置插值 + 朝向跟随弹道切线
        if (s.shell) {
          s.shell.position.copy(pos);
          _dirTmp.copy(s.samples[i1]).sub(s.samples[i0]);
          if (_dirTmp.lengthSq() > 1e-10) s.shell.quaternion.setFromUnitVectors(Z_AXIS, _dirTmp.normalize());
        }
        // 曳光余烬：固定节拍在弹尾拖出衰减的高温辉光尾迹（命中/未命中都保留体积感）
        s.emberAcc += dt;
        if (s.emberAcc >= 0.05) {
          s.emberAcc = 0;
          this.addSprite(this.glowTex, pos.clone(), 0.5, 0.12, 0.55, 0.0, 0.32, _dirTmp2.copy(_dirTmp).multiplyScalar(-2), {
            color: s.kind === 'enemy' ? 0xff8a50 : 0xffc07a,
            blending: THREE.AdditiveBlending,
            drag: 1.6,
            grav: 0,
          });
        }
        // 飞行过程中维持弹体灯光强度（life 留有余量，避免被池衰减系统熄灭）
        s.light.age = Math.min(s.light.age, s.light.life * 0.25);
        s.light.light.intensity = s.kind === 'enemy' ? 26 : 35;
        const cnt = Math.min(s.total, i0 + 2);
        s.trailGeom.setDrawRange(0, cnt);
        // 距离越远曳光略放大保证可见
        const dist = pos.distanceTo(s.samples[0]);
        s.head.scale.setScalar(Math.min(5.5, (s.kind === 'enemy' ? 0.52 : 0.62) + dist * 0.0024));
        if (prog >= 1) {
          s.finished = true;
          s.fadeAfter = 1.8;
          if (!s.exploded) {
            s.exploded = true;
            if (s.autoExplode) this.explosion(s.impact, 1.0);
            s.onImpact?.(s.impact.clone());
          }
          this.releaseSprite(s.head);
          this.releaseShell(s.shell, s.kind);
          s.shell = null;
          this.releaseLight(s.light);
        }
      } else {
        s.fadeAfter -= dt;
        s.trailMat.opacity = Math.max(0, 0.85 * Math.min(1, s.fadeAfter / 0.9));
        if (s.fadeAfter <= 0) {
          this.scene.remove(s.trail);
          s.trailGeom.dispose();
          s.trailMat.dispose();
          this.shots.splice(i, 1);
        }
      }
    }
    // 机枪/步枪曳光
    for (let i = this.mgTracers.length - 1; i >= 0; i--) {
      const m = this.mgTracers[i];
      m.age += dt;
      if (m.age >= m.life) {
        this.releaseSprite(m.sprite);
        this.releaseBullet(m.mesh);
        this.mgTracers.splice(i, 1);
        continue;
      }
      m.sprite.position.addScaledVector(m.vel, dt);
      m.mesh.position.addScaledVector(m.vel, dt);
      const t = m.age / m.life;
      m.mat.opacity = 1 - t * t;
    }
    return this.shake;
  }
}