import * as THREE from 'three';
import type { TankRig } from './tank';
import type { Effects } from './effects';
import { groundAt } from './terrain';
import { sound } from './audio';

/**
 * ARK-9「蜂群」折叠翼侦察/巡飞无人机（v11）
 * ---------------------------------------------------------------------------
 * 放飞流程（状态机）：
 *   cap        舱盖开启：炮塔尾舱弹射管顶部的装甲翻盖（RIG_DroneCap_0x）绕后缘铰链上翻 105°（0.16 s，带 6% 过冲回弹）。
 *   eject      物理弹射：
 *                ① 活塞行程段（0–0.095 s）：气动活塞以恒定推力把折叠无人机沿弹射管轴线推出 0.36 m，
 *                   加速度 a = v0²/(2s) = 7.6²/(2×0.36) = 80.2 m/s²（≈8.2 g），出管速度 v0 = 7.6 m/s（叠加弹射瞬间车体速度）；
 *                ② 自由减速段：重力 + 二次气动阻力  a = −g ŷ − k|v|v（k = ½ρCdA/m ≈ 0.019 1/m），
 *                   同时旋翼加速（0→255 rad/s，0.42 s），推力 T = (ω/ωmax)²·1.5mg 逐渐接管；
 *                ③ 当竖直速度衰减到 ≤0.15 m/s（接近弹道顶点，约 0.6–0.8 s）转入 unfold。
 *   unfold     旋翼悬停控制（推力在 0…1.5mg 间连续调节保持高度）+ 机翼 0.5 s 展开。
 *   transition 0.72 s 短舱倾转 −90°→−5.7°，推力转向水平分量加速至 15 m/s，爬升至车体上方 10.5 m。
 *   cruise     以坦克为中心、半径 17 m 常驻绕飞（无续航时限，除被击落外一直在场），转弯自动压坡度；
 *              每 7.5 s 执行一次 Echo 声呐脉冲扫描（地形起伏/障碍物/敌步兵/敌坦克）。
 *   down       被击落/坠毁：失去升力自由下坠（重力 + 翻滚 + 黑烟），触地爆炸扬尘后消失；弹射管不可复用。
 * ---------------------------------------------------------------------------
 */

// ---- 状态机时间常量 ----
const CAP_T = 0.16;
const CAP_CLOSE_T = 0.24;
const EJECT_STROKE = 0.36; // 活塞行程 m
const EJECT_V0 = 7.6; // 出管速度 m/s
const EJECT_A = (EJECT_V0 * EJECT_V0) / (2 * EJECT_STROKE); // 80.2 m/s²
const EJECT_STROKE_T = EJECT_V0 / EJECT_A; // 0.0947 s
const ROTOR_SPOOL = 0.42; // 旋翼加速到满转耗时 s
const TWR_MAX = 1.5; // 最大推重比（垂直模式）
const DRAG_K = 0.019; // 折叠态竖直方向 k = ½ρCdA/m
const UNFOLD_T = 0.5;
const TRANS_T = 0.72;
const V_CRUISE = 15.0;
const ORBIT_R = 17.0;
const CRUISE_ALT = 10.5;
const FOLD_ANGLE = 1.22;
const DIHEDRAL = 0.06;
const TILT_HOVER = -Math.PI / 2;
const TILT_CRUISE = -0.1;
const ROTOR_MAX = 255;
const ECHO_PERIOD = 7.5;
const ECHO_RADIUS = 110; // v11 平衡：覆盖半径与 RCWS 交战距离（120 m）大致相同，使 Echo 能实际点亮进入交战距离的步兵/敌坦
const DRONE_HP = 100;

export type DroneState = 'cap' | 'eject' | 'unfold' | 'transition' | 'cruise' | 'down';

interface DroneMats {
  white: THREE.Material;
  grey: THREE.Material;
  gun: THREE.Material;
  struct: THREE.Material;
  orange: THREE.Material;
  cyan: THREE.Material;
  glow: THREE.Material;
  glass: THREE.Material;
}

function stdFallback(color: number, metalness: number, roughness: number, name: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ name, color, metalness, roughness });
}

/** 从 GLB 无人机吊舱（折叠态）子树中提取 PBR 材质表；缺失时回退到同色标准材质 */
function collectDroneMats(pod: THREE.Object3D | null): DroneMats {
  const map = new Map<string, THREE.Material>();
  pod?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material | undefined;
      if (mat && mat.name) map.set(mat.name, mat);
    }
  });
  const pick = (name: string, fb: () => THREE.Material): THREE.Material => map.get(name) ?? fb();
  return {
    white: pick('M_ARK9_Armor_CeramicWhite', () => stdFallback(0xd8d6cc, 0.15, 0.45, 'Drone_White')),
    grey: pick('M_ARK9_Armor_TitaniumGrey', () => stdFallback(0x6d7278, 0.55, 0.42, 'Drone_Grey')),
    gun: pick('M_ARK9_Metal_Gunmetal', () => stdFallback(0x2f3338, 0.9, 0.35, 'Drone_Gun')),
    struct: pick('M_ARK9_Metal_Structure', () => stdFallback(0x4a4f55, 0.85, 0.48, 'Drone_Struct')),
    orange: pick('M_ARK9_Accent_Orange', () => stdFallback(0xe0661a, 0.35, 0.45, 'Drone_Orange')),
    cyan: pick('M_ARK9_Emission_Cyan', () => stdFallback(0x39d8ff, 0.2, 0.3, 'Drone_Cyan')),
    glow: pick('M_ARK9_Emission_Orange', () => stdFallback(0xff7a22, 0.2, 0.3, 'Drone_Glow')),
    glass: pick('M_ARK9_Glass_Optics', () => stdFallback(0x0c1418, 0.1, 0.08, 'Drone_Glass')),
  };
}

function shadowAll(o: THREE.Object3D, cast = true): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = cast;
      m.receiveShadow = false;
    }
  });
}

/** 机翼平面形状（x=展向 0→0.47，y=弦向，+y 为前缘），经 rotateX(π/2) 后 y→+Z（机头方向） */
function makeWingShape(pts: Array<[number, number]>): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

function extrudeFlat(shape: THREE.Shape, depth: number): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 2 });
  g.rotateX(Math.PI / 2);
  g.translate(0, depth / 2, 0);
  g.computeVertexNormals();
  return g;
}

interface DroneModel {
  root: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  nacelles: THREE.Group[];
  rotors: THREE.Group[];
  discMats: THREE.MeshBasicMaterial[];
}

/** 构建一架折叠翼无人机模型（机头 +Z，机腹 −Y，右翼 +X；总长 ~0.64 m，展开翼展 ~1.04 m） */
export function buildDroneModel(m: DroneMats): DroneModel {
  const root = new THREE.Group();
  root.name = 'DRONE_ROOT';
  root.rotation.order = 'YXZ';
  const body = new THREE.Group();
  body.name = 'DRONE_Body';
  root.add(body);

  const fuseGeo = new THREE.CylinderGeometry(0.058, 0.046, 0.46, 6, 1);
  fuseGeo.rotateX(Math.PI / 2);
  fuseGeo.scale(1, 0.72, 1);
  fuseGeo.rotateZ(Math.PI / 6);
  const fuse = new THREE.Mesh(fuseGeo, m.white);
  fuse.position.z = 0.0;
  body.add(fuse);

  const noseGeo = new THREE.ConeGeometry(0.058, 0.16, 6, 1);
  noseGeo.rotateX(Math.PI / 2);
  noseGeo.scale(1, 0.72, 1);
  noseGeo.rotateZ(Math.PI / 6);
  const nose = new THREE.Mesh(noseGeo, m.grey);
  nose.position.z = 0.23 + 0.08;
  body.add(nose);

  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), m.glass);
  ball.position.set(0, -0.038, 0.2);
  body.add(ball);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 8), m.cyan);
  eye.position.set(0, -0.042, 0.226);
  body.add(eye);

  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.022, 0.2), m.gun);
  spine.position.set(0, 0.05, 0.08);
  spine.rotation.x = 0.05;
  body.add(spine);
  for (const sx of [-1, 1]) {
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.03, 0.09), m.gun);
    intake.position.set(sx * 0.056, 0.004, 0.05);
    body.add(intake);
  }
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.02, 0.04), m.orange);
  stripe.position.set(0, 0.004, -0.13);
  body.add(stripe);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.006, 0.13, 6), m.struct);
  mast.position.set(0.022, 0.105, -0.15);
  mast.rotation.x = -0.32;
  body.add(mast);

  for (const sx of [-1, 1]) {
    const fin = new THREE.Group();
    fin.position.set(sx * 0.03, 0.026, -0.235);
    fin.rotation.z = -sx * 0.62;
    const finMesh = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.13, 0.13), m.grey);
    finMesh.position.y = 0.055;
    fin.add(finMesh);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.0105, 0.032, 0.134), m.orange);
    tip.position.y = 0.088;
    fin.add(tip);
    body.add(fin);
  }
  const nozzleGeo = new THREE.CylinderGeometry(0.034, 0.042, 0.055, 12, 1, true);
  nozzleGeo.rotateX(Math.PI / 2);
  const nozzle = new THREE.Mesh(nozzleGeo, m.gun);
  nozzle.position.z = -0.252;
  body.add(nozzle);
  const core = new THREE.Mesh(new THREE.CircleGeometry(0.031, 14), m.glow);
  core.position.z = -0.281;
  core.rotation.y = Math.PI;
  body.add(core);

  const wingShape = makeWingShape([
    [0, -0.085], [0.47, -0.035], [0.47, -0.008], [0.11, 0.09], [0, 0.1],
  ]);
  const wingGeo = extrudeFlat(wingShape, 0.016);
  const edgeShape = makeWingShape([
    [0, 0.1], [0.11, 0.09], [0.47, -0.008], [0.47, -0.024], [0.11, 0.072], [0, 0.082],
  ]);
  const edgeGeo = extrudeFlat(edgeShape, 0.019);
  const bladeGeo = new THREE.BoxGeometry(0.014, 0.19, 0.005);
  const blurGeo = new THREE.CircleGeometry(0.19, 24);
  const nBodyGeo = new THREE.CylinderGeometry(0.027, 0.033, 0.115, 10);
  nBodyGeo.rotateX(Math.PI / 2);
  const nRingGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.02, 10, 1, true);
  nRingGeo.rotateX(Math.PI / 2);

  const makeWing = (side: 'L' | 'R'): { wing: THREE.Group; nacelle: THREE.Group; rotor: THREE.Group; discMat: THREE.MeshBasicMaterial } => {
    const wing = new THREE.Group();
    wing.name = side === 'L' ? 'DRONE_WingL' : 'DRONE_WingR';
    wing.position.set(side === 'L' ? -0.06 : 0.06, 0.008, 0.0);
    if (side === 'L') wing.scale.x = -1;
    const w = new THREE.Mesh(wingGeo, m.grey);
    wing.add(w);
    const e = new THREE.Mesh(edgeGeo, m.gun);
    wing.add(e);
    const tipFin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.06, 0.072), m.grey);
    tipFin.position.set(0.462, 0.036, -0.022);
    wing.add(tipFin);
    const tipBand = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.0195, 0.078), m.orange);
    tipBand.position.set(0.418, 0, -0.02);
    wing.add(tipBand);
    const nav = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.03), m.cyan);
    nav.position.set(0.469, 0.02, 0.016);
    wing.add(nav);
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.014, 0.07), m.struct);
    pylon.position.set(0.235, -0.012, -0.005);
    wing.add(pylon);
    const nacelle = new THREE.Group();
    nacelle.name = 'DRONE_Nacelle';
    nacelle.position.set(0.235, -0.026, -0.005);
    const nb = new THREE.Mesh(nBodyGeo, m.grey);
    nacelle.add(nb);
    const nr = new THREE.Mesh(nRingGeo, m.gun);
    nr.position.z = -0.045;
    nacelle.add(nr);
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 6), m.gun);
    hub.position.z = 0.06;
    nacelle.add(hub);
    const rotor = new THREE.Group();
    rotor.name = 'DRONE_Rotor';
    rotor.position.z = 0.064;
    for (let i = 0; i < 3; i++) {
      const bl = new THREE.Mesh(bladeGeo, m.struct);
      bl.position.y = 0.095;
      const holder = new THREE.Group();
      holder.rotation.z = (i * Math.PI * 2) / 3;
      bl.rotation.z = 0.22;
      holder.add(bl);
      rotor.add(holder);
    }
    nacelle.add(rotor);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x86b8dd, transparent: true, opacity: 0, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const disc = new THREE.Mesh(blurGeo, discMat);
    disc.position.z = 0.066;
    disc.name = 'DRONE_RotorDisc';
    nacelle.add(disc);
    wing.add(nacelle);
    return { wing, nacelle, rotor, discMat };
  };

  const R = makeWing('R');
  const L = makeWing('L');
  root.add(R.wing, L.wing);
  shadowAll(body);
  shadowAll(R.wing);
  shadowAll(L.wing);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.material && (mesh.material as THREE.Material).transparent) mesh.castShadow = false;
  });
  return {
    root,
    wingL: L.wing,
    wingR: R.wing,
    nacelles: [L.nacelle, R.nacelle],
    rotors: [L.rotor, R.rotor],
    discMats: [L.discMat, R.discMat],
  };
}

interface ActiveDrone {
  model: DroneModel;
  pod: number;
  state: DroneState;
  t: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  prevPos: THREE.Vector3;
  start: THREE.Vector3;
  axis: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  rotorSpeed: number;
  rotorAngle: number;
  wingOpen: number;
  tilt: number;
  orbitDir: number;
  orbitR: number;
  orbitAng: number;
  vy: number;
  /** 弹射记录（物理验收）：出管速度、最高点相对弹射起点高度、到顶点用时 */
  vExit: number;
  apexH: number;
  apexT: number;
  capOpen: number;
  /** 舱盖开始关闭后的计时（-1 表示尚未开始关闭） */
  capCloseAge: number;
  echoTimer: number;
  hp: number;
  downT: number;
  /** 悬停展开阶段的高度保持目标 */
  hoverAlt: number;
  /** 当前推力加速度（m/s²，调试：换算为推重比 T/W） */
  thrustAccel: number;
}

interface EchoPulse {
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  cx: number;
  cz: number;
  cy: number;
  radius: number;
  /** v15：贴地扫描带 —— 128 段的环形条带，逐帧按地形高度重建，遇坦克/岩石抬升绕过表面 */
  geom: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  contacts: Array<{ x: number; z: number; r: number; h: number }>;
}

export interface EchoInfo {
  dronePod: number;
  center: [number, number];
  radius: number;
  terrain: { min: number; max: number; mean: number; samples: number };
  objects: { total: number; byKind: Record<string, number> };
  units: Array<{ kind: 'soldier' | 'tank'; id: number; x: number; y: number; z: number }>;
  at: number;
}

function angDiff(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function sstep(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
}

export interface DroneDebug {
  active: number;
  podsFree: number;
  launched: number;
  cruising: number;
  echoes: number;
  downed: number;
  aaShots: number;
  aaHits: number;
  lastEcho: EchoInfo | null;
  drones: Array<{
    pod: number;
    state: DroneState;
    t: number;
    pos: [number, number, number];
    vel: [number, number, number];
    vy: number;
    wingOpen: number;
    tilt: number;
    rotorSpeed: number;
    bank: number;
    orbitR: number;
    height: number;
    capOpen: number;
    hp: number;
    vExit: number;
    apexH: number;
    apexT: number;
    thrust: number;
  }>;
}

export class DroneSquad {
  private tank: TankRig;
  private effects: Effects;
  private scene: THREE.Scene;
  private mats: DroneMats;
  private active: ActiveDrone[] = [];
  private freeModels: DroneModel[] = [];
  private podUsed: boolean[];
  private podDown: boolean[];
  private launched = 0;
  private flySoundTimer = 0;
  private echoes = 0;
  private lastEcho: EchoInfo | null = null;
  private pulses: EchoPulse[] = [];
  private aaShots = 0;
  private aaHits = 0;
  private aaCooldown = new Map<number, number>();
  private ringGeo: THREE.RingGeometry;
  private beamGeo: THREE.CylinderGeometry;
  /** 敌我接触提供者（由主程序注入：步兵/敌坦/静态障碍物位置） */
  contactProvider: (() => {
    soldiers: Array<{ id: number; x: number; y: number; z: number }>;
    tanks: Array<{ id: number; x: number; y: number; z: number }>;
    colliders: Array<{ kind: string; x: number; z: number; r: number }>;
  }) | null = null;
  /** Echo 扫描完成回调（主程序用于刷新小地图/提示） */
  onEcho: ((info: EchoInfo) => void) | null = null;

  constructor(scene: THREE.Scene, tank: TankRig, effects: Effects) {
    this.scene = scene;
    this.tank = tank;
    this.effects = effects;
    const n = Math.max(1, Math.min(tank.dronePodCount(), Math.max(1, tank.droneCapCount())));
    this.podUsed = new Array<boolean>(n).fill(false);
    this.podDown = new Array<boolean>(n).fill(false);
    this.mats = collectDroneMats(tank.getDronePodObject(0));
    this.ringGeo = new THREE.RingGeometry(0.9, 1.0, 72);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.beamGeo = new THREE.CylinderGeometry(0.06, 0.42, 1, 14, 1, true);
    this.beamGeo.translate(0, -0.5, 0);
  }

  podCount(): number {
    return this.podUsed.length;
  }

  podsFree(): number {
    let c = 0;
    for (const u of this.podUsed) if (!u) c++;
    return c;
  }

  /** 放飞一架：占用一个空闲弹射管 → 舱盖开启（0.16 s）→ 活塞弹射；没有空闲管时返回 −1 */
  launch(podIndex?: number): number {
    if (!this.tank) return -1;
    let pod = -1;
    if (podIndex !== undefined && podIndex >= 0 && podIndex < this.podUsed.length && !this.podUsed[podIndex]) {
      pod = podIndex;
    } else {
      for (let i = 0; i < this.podUsed.length; i++) {
        if (!this.podUsed[i]) { pod = i; break; }
      }
    }
    if (pod < 0) return -1;
    this.podUsed[pod] = true;
    this.podDown[pod] = false;
    let model = this.freeModels.pop();
    if (!model) {
      model = buildDroneModel(this.mats);
      this.scene.add(model.root);
    }
    model.root.visible = false; // 舱盖开启阶段仍折叠在弹射管内
    const start = this.tank.getDronePodWorld(pod, new THREE.Vector3());
    const axis = this.tank.getDroneTubeAxis(new THREE.Vector3());
    const d: ActiveDrone = {
      model,
      pod,
      state: 'cap',
      t: 0,
      pos: start.clone(),
      vel: new THREE.Vector3(),
      prevPos: start.clone(),
      start,
      axis,
      yaw: this.tank.yaw,
      pitch: 0,
      roll: 0,
      speed: 0,
      rotorSpeed: 0,
      rotorAngle: 0,
      wingOpen: 0,
      tilt: TILT_HOVER,
      orbitDir: pod % 2 === 0 ? 1 : -1,
      orbitR: 0,
      orbitAng: 0,
      vy: 0,
      vExit: 0,
      apexH: 0,
      apexT: 0,
      capOpen: 0,
      capCloseAge: -1,
      echoTimer: 1.0 + (pod % 3) * 1.15,
      hp: DRONE_HP,
      downT: 0,
      hoverAlt: start.y,
      thrustAccel: 0,
    };
    this.applyVisual(d, 0);
    this.active.push(d);
    this.launched++;
    return pod;
  }

  /** 清空全部在飞无人机并复位弹射管与舱盖（切换关卡 / 重开战斗时调用） */
  reset(): void {
    for (const d of this.active) {
      d.model.root.visible = false;
      if (!this.podDown[d.pod]) this.tank.setDronePodVisible(d.pod, true);
      this.podUsed[d.pod] = false;
      this.podDown[d.pod] = false;
      if (this.freeModels.length < 8) this.freeModels.push(d.model);
    }
    this.active.length = 0;
    for (let i = 0; i < this.podUsed.length; i++) {
      this.tank.setDronePodVisible(i, true);
      this.tank.setDroneCapOpen(i, 0);
    }
    for (const p of this.pulses) {
      this.scene.remove(p.ring);
      this.scene.remove(p.beam);
      p.geom.dispose();
      p.ringMat.dispose();
      p.beamMat.dispose();
    }
    this.pulses.length = 0;
    this.aaCooldown.clear();
    this.lastEcho = null;
  }

  // -------------------------------------------------------------------------
  // Echo 声呐扫描：以巡航无人机地面投影为中心，半径 ECHO_RADIUS 内采样地形高程、
  // 统计障碍物与敌我单位（由 contactProvider 提供），并生成向外扩散的地面扫描环 + 向下扫描波束
  // -------------------------------------------------------------------------
  private emitEcho(d: ActiveDrone): void {
    const cx = d.pos.x;
    const cz = d.pos.z;
    const cy = groundAt(cx, cz) + 0.28;
    // 地形采样（9×9 网格）
    let min = Infinity, max = -Infinity, sum = 0, n = 0;
    for (let iz = -4; iz <= 4; iz++) {
      for (let ix = -4; ix <= 4; ix++) {
        const sx = cx + (ix / 4) * ECHO_RADIUS;
        const sz = cz + (iz / 4) * ECHO_RADIUS;
        if (Math.hypot(sx - cx, sz - cz) > ECHO_RADIUS) continue;
        const h = groundAt(sx, sz);
        if (h < min) min = h;
        if (h > max) max = h;
        sum += h;
        n++;
      }
    }
    const info: EchoInfo = {
      dronePod: d.pod,
      center: [Number(cx.toFixed(2)), Number(cz.toFixed(2))],
      radius: ECHO_RADIUS,
      terrain: { min: Number(min.toFixed(2)), max: Number(max.toFixed(2)), mean: Number((sum / Math.max(1, n)).toFixed(2)), samples: n },
      objects: { total: 0, byKind: {} },
      units: [],
      at: Date.now(),
    };
    const cp = this.contactProvider?.();
    if (cp) {
      for (const c of cp.colliders) {
        const dd = Math.hypot(c.x - cx, c.z - cz);
        if (dd <= ECHO_RADIUS + c.r) {
          info.objects.total++;
          info.objects.byKind[c.kind] = (info.objects.byKind[c.kind] ?? 0) + 1;
        }
      }
      for (const s of cp.soldiers) {
        if (Math.hypot(s.x - cx, s.z - cz) <= ECHO_RADIUS) info.units.push({ kind: 'soldier', id: s.id, x: s.x, y: s.y, z: s.z });
      }
      for (const t of cp.tanks) {
        if (Math.hypot(t.x - cx, t.z - cz) <= ECHO_RADIUS) info.units.push({ kind: 'tank', id: t.id, x: t.x, y: t.y, z: t.z });
      }
    }
    this.echoes++;
    this.lastEcho = info;
    this.onEcho?.(info);
    sound.play('echo', { gain: 0.55, rate: 0.98 + Math.random() * 0.05 });
    // 视觉：贴地扫描带（沿地形起伏 / 绕过物体表面）+ 向下波束
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x6fe0ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    const SEG = 128;
    const geom = new THREE.BufferGeometry();
    const posArr = new Float32Array((SEG + 1) * 2 * 3);
    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('position', posAttr);
    const idx: number[] = [];
    for (let i = 0; i < SEG; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    geom.setIndex(idx);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), ECHO_RADIUS * 2);
    const ring = new THREE.Mesh(geom, ringMat);
    ring.position.set(0, 0, 0);
    ring.frustumCulled = false;
    this.scene.add(ring);
    // 扫描带经过的立体目标（坦克/步兵/岩体）：环线在该方位抬升，绕到目标表面而不是穿过去
    const contacts: EchoPulse['contacts'] = [];
    if (cp) {
      for (const t of cp.tanks) contacts.push({ x: t.x, z: t.z, r: 3.0, h: 2.6 });
      for (const s of cp.soldiers) contacts.push({ x: s.x, z: s.z, r: 0.7, h: 1.85 });
      for (const c of cp.colliders) {
        if (c.kind === 'rock' || c.kind === 'mesa' || c.kind === 'wreck') contacts.push({ x: c.x, z: c.z, r: Math.min(6, c.r), h: Math.min(5, c.r * 0.8) });
      }
    }
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x8fe8ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    const beamH = Math.max(1, d.pos.y - cy);
    const beam = new THREE.Mesh(this.beamGeo, beamMat);
    beam.position.set(d.pos.x, d.pos.y - 0.15, d.pos.z);
    beam.scale.set(1, beamH, 1);
    beam.frustumCulled = false;
    this.scene.add(beam);
    this.pulses.push({ ring, ringMat, beam, beamMat, age: 0, life: 1.9, cx, cz, cy, radius: ECHO_RADIUS, geom, posAttr, contacts });
  }

  private updatePulses(dt: number): void {
    const SEG = 128;
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.age += dt;
      const u = Math.min(1, p.age / p.life);
      if (u >= 1) {
        this.scene.remove(p.ring);
        this.scene.remove(p.beam);
        p.geom.dispose();
        p.ringMat.dispose();
        p.beamMat.dispose();
        this.pulses.splice(i, 1);
        continue;
      }
      // v15：环带逐帧按地形高度重建（起伏沙丘上贴着地表走），经过坦克/步兵/岩体时抬升绕到其表面
      const r = 2 + p.radius * (1 - Math.pow(1 - u, 2.0));
      const w = 0.6 + r * 0.028;
      const arr = p.posAttr.array as Float32Array;
      for (let k = 0; k <= SEG; k++) {
        const a = (k / SEG) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        for (let row = 0; row < 2; row++) {
          const rr = r + (row === 0 ? -w : w);
          const x = p.cx + ca * rr;
          const z = p.cz + sa * rr;
          let y = groundAt(x, z) + 0.09;
          for (const c of p.contacts) {
            const d = Math.hypot(x - c.x, z - c.z);
            if (d < c.r + 0.9) {
              const top = groundAt(c.x, c.z) + c.h;
              if (top > y) y = top;
            }
          }
          const o = (k * 2 + row) * 3;
          arr[o] = x;
          arr[o + 1] = y;
          arr[o + 2] = z;
        }
      }
      p.posAttr.needsUpdate = true;
      p.ringMat.opacity = 0.9 * Math.pow(1 - u, 1.15);
      // 波束仅在脉冲前 35% 时间内可见
      p.beamMat.opacity = u < 0.35 ? 0.3 * (1 - u / 0.35) : 0;
    }
  }

  /** 手动触发一次 Echo 扫描（优先指定弹射管，否则任意巡航中的无人机）；返回触发的无人机编号，无巡航无人机返回 −1 */
  requestEcho(podIndex?: number): number {
    for (const d of this.active) {
      if (d.state !== 'cruise') continue;
      if (podIndex !== undefined && d.pod !== podIndex) continue;
      d.echoTimer = ECHO_PERIOD;
      this.emitEcho(d);
      return d.pod;
    }
    return -1;
  }

  /** 敌坦对空射击：每辆存活敌坦冷却 2.4 s 向最近的巡航无人机打一个 5 发点射，按距离概率命中 */
  enemyAA(dt: number, shooters: Array<{ id: number; x: number; y: number; z: number }>): void {
    for (const [id, cd] of this.aaCooldown) this.aaCooldown.set(id, cd - dt);
    if (this.active.length === 0) return;
    for (const sh of shooters) {
      const cd = this.aaCooldown.get(sh.id) ?? 0;
      if (cd > 0) continue;
      // 找最近的“可攻击”无人机（已出管且未坠毁）
      let best: ActiveDrone | null = null;
      let bestD = 165;
      for (const d of this.active) {
        if (d.state === 'cap' || d.state === 'eject' || d.state === 'down') continue;
        const dist = Math.hypot(d.pos.x - sh.x, d.pos.z - sh.z);
        if (dist < bestD) {
          bestD = dist;
          best = d;
        }
      }
      if (!best) continue;
      this.aaCooldown.set(sh.id, 2.4 + Math.random() * 0.6);
      this.aaShots++;
      // 提前量 + 散布
      const speed = 260;
      const lead = bestD / speed;
      const ox = sh.x, oy = sh.y + 2.7, oz = sh.z;
      const tx = best.pos.x + best.vel.x * lead + (Math.random() - 0.5) * 3.2;
      const ty = best.pos.y + best.vel.y * lead + (Math.random() - 0.5) * 1.6;
      const tz = best.pos.z + best.vel.z * lead + (Math.random() - 0.5) * 3.2;
      for (let b = 0; b < 5; b++) {
        const dir = new THREE.Vector3(
          tx - ox + (Math.random() - 0.5) * 4.5 * (1 + b * 0.2),
          ty - oy + (Math.random() - 0.5) * 2.4,
          tz - oz + (Math.random() - 0.5) * 4.5 * (1 + b * 0.2)
        ).normalize();
        this.effects.spawnMgTracer(new THREE.Vector3(ox, oy, oz), dir, {
          color: 0xff7a48, speed, life: Math.min(1.1, (bestD / speed) * 1.15), scale: 0.62, flash: b === 0,
        });
      }
      sound.play('mg', { gain: 0.32, rate: 0.82 + Math.random() * 0.1, distance: bestD });
      // 命中判定：距离越远命中率越低
      const pHit = Math.max(0.08, 0.36 * (1 - bestD / 175));
      if (Math.random() < pHit) {
        this.aaHits++;
        const dmg = 34 + Math.random() * 22;
        best.hp -= dmg;
        this.effects.sparkBurst(best.pos, 0xffc070, 8);
        if (best.hp <= 0) this.killDrone(best);
      }
    }
  }

  /** 立即击落（外部直接伤害调用 / 调试） */
  damageDrone(podIndex: number, dmg: number): boolean {
    for (const d of this.active) {
      if (d.pod !== podIndex || d.state === 'down') continue;
      d.hp -= dmg;
      if (d.hp <= 0) {
        this.killDrone(d);
        return true;
      }
    }
    return false;
  }

  private killDrone(d: ActiveDrone): void {
    d.hp = 0;
    d.state = 'down';
    d.t = 0;
    d.capCloseAge = -1;
    // 坠落初速：保留当前速度并给一点横滚角速度
    d.roll += (Math.random() - 0.5) * 0.8;
    this.effects.airBurst(d.pos);
    this.effects.sparkBurst(d.pos, 0xffb060, 14);
    sound.play('droneDown', { gain: 0.6, rate: 0.95 + Math.random() * 0.1 });
    this.podDown[d.pod] = true;
  }

  update(dt: number): void {
    this.updatePulses(dt);
    if (this.active.length === 0) return;
    if (dt <= 0) return;
    const tankPos = this.tank.root.position;
    const alt = tankPos.y + CRUISE_ALT;
    let cruising = 0;
    // 坦克当前速度（弹射时继承，保证无人机随车运动）
    const tankVx = Math.sin(this.tank.yaw) * this.tank.speed;
    const tankVz = Math.cos(this.tank.yaw) * this.tank.speed;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const d = this.active[i];
      d.t += dt;
      d.prevPos.copy(d.pos);
      switch (d.state) {
        case 'cap': {
          // ① 舱盖开启：0.16 s 上翻 105°，带 6% 过冲回弹
          const u = Math.min(1, d.t / CAP_T);
          const e = 1 - Math.pow(1 - u, 3);
          const overshoot = 1 + 0.06 * Math.sin(Math.PI * u) * (1 - u);
          d.capOpen = Math.min(1.07, e * overshoot);
          this.tank.setDroneCapOpen(d.pod, d.capOpen);
          if (d.capOpen > 0.55) this.tank.setDronePodVisible(d.pod, false); // 管口折叠机已让出通道
          if (u >= 1) {
            // ② 进入活塞弹射：模型出现在管内，开始物理积分
            this.tank.setDronePodVisible(d.pod, false);
            const exit = this.tank.getDronePodExitWorld(d.pod, new THREE.Vector3());
            d.start.copy(exit).addScaledVector(d.axis, -0.14);
            d.pos.copy(d.start);
            d.vel.set(0, 0, 0);
            d.axis.copy(this.tank.getDroneTubeAxis(new THREE.Vector3()));
            d.yaw = this.tank.yaw;
            d.state = 'eject';
            d.t = 0;
            d.capCloseAge = -1;
            d.hoverAlt = d.pos.y;
            d.model.root.visible = true;
            d.model.root.position.copy(d.pos);
            d.model.root.rotation.set(0, d.yaw, 0);
            d.model.wingR.rotation.y = FOLD_ANGLE;
            d.model.wingL.rotation.y = -FOLD_ANGLE;
            for (const n of d.model.nacelles) n.rotation.x = TILT_HOVER;
            // 气动弹射：高压气排烟 + 音效
            const puff = d.pos.clone().addScaledVector(d.axis, 0.26);
            this.effects.dust(puff, d.axis.clone().multiplyScalar(2.6), 0.85);
            this.effects.dust(puff.clone().add(new THREE.Vector3(0.09, 0, 0.07)), new THREE.Vector3(0.5, 1.2, 0.3), 0.6);
            this.effects.dust(puff.clone().add(new THREE.Vector3(-0.09, 0, -0.07)), new THREE.Vector3(-0.5, 1.2, -0.3), 0.6);
            sound.play('droneLaunch', { gain: 0.75, rate: 0.96 + Math.random() * 0.08 });
          }
          break;
        }
        case 'eject': {
          // ② 物理弹射：活塞段（恒加速度）→ 自由段（重力 + 二次阻力 + 旋翼推力逐渐接管），240 Hz 子步积分
          const nSub = Math.max(1, Math.ceil(dt * 240));
          const h = dt / nSub;
          let thrustAccel = 0;
          for (let s = 0; s < nSub; s++) {
            const t = d.t + s * h;
            if (t < EJECT_STROKE_T) {
              // 活塞行程：s = ½at²，v = at（沿弹射管轴线）
              const st = 0.5 * EJECT_A * t * t;
              d.pos.copy(d.start).addScaledVector(d.axis, st);
              d.vel.copy(d.axis).multiplyScalar(EJECT_A * t);
              d.vy = EJECT_A * t * d.axis.y;
              thrustAccel = 0;
            } else {
              if (d.vExit === 0) {
                // 出管瞬间：继承车体速度 + 管内初速
                const vOut = EJECT_A * EJECT_STROKE_T;
                // 活塞行程中 t 已过 EJECT_STROKE_T 的第一子步：直接用解析出管状态
                const st = EJECT_STROKE;
                d.pos.copy(d.start).addScaledVector(d.axis, st);
                d.vel.copy(d.axis).multiplyScalar(vOut);
                d.vel.x += tankVx;
                d.vel.z += tankVz;
                d.vExit = vOut;
                d.apexH = st;
                d.apexT = t;
              }
              const sp = d.vel.length();
              // 自由段飞控：旋翼 0 → 满转（ROTOR_SPOOL 线性加载），可用推力上限 aMax = TWR·g·spool²（推力 ∝ 转速²）；
              // 出管初期 spool 小 → 推力不足 → 只能惯性上升（只受重力 + 二次阻力减速）；旋翼转速上来后飞控按
              // 速度误差 decel = g + K·(vyCmd − vy) 接管，把竖直速度平滑收到 ≈ −0.12 m/s 的悬停捕获状态 → 自然到达弹道顶点
              const spool = Math.min(1, Math.max(0, (t - EJECT_STROKE_T) / ROTOR_SPOOL));
              const aMax = TWR_MAX * 9.81 * spool * spool;
              const aCmd = Math.max(0, Math.min(aMax, 9.81 + 3.2 * (-0.12 - d.vel.y)));
              thrustAccel = aCmd;
              // 阻力加速度（二次）：−k·|v|·v
              const drag = DRAG_K * sp;
              // a = 推力(仅竖直向上，受旋翼转速限制) − g ŷ − k|v|v
              const ax = -drag * d.vel.x;
              const ay = aCmd - 9.81 - drag * d.vel.y;
              const az = -drag * d.vel.z;
              d.vel.x += ax * h;
              d.vel.y += ay * h;
              d.vel.z += az * h;
              d.pos.addScaledVector(d.vel, h);
            }
          }
          d.rotorSpeed = ROTOR_MAX * Math.min(1, d.t / ROTOR_SPOOL);
          d.tilt = TILT_HOVER;
          d.wingOpen = 0;
          d.vy = d.vel.y;
          d.pitch = 0;
          d.roll = 0;
          if (d.t > EJECT_STROKE_T) {
            const rel = d.pos.y - d.start.y;
            if (rel > d.apexH) {
              d.apexH = rel;
              d.apexT = d.t;
            }
          }
          // 顶点判定：出管后竖直速度衰减到 ≤ 0.15 m/s（旋翼推力尚未完全接管时自然到达）
          if (d.t > EJECT_STROKE_T + 0.05 && d.vel.y <= 0.15) {
            d.state = 'unfold';
            d.t = 0;
            d.hoverAlt = d.pos.y;
          }
          if (d.t > 2.2) {
            d.state = 'unfold';
            d.t = 0;
            d.hoverAlt = d.pos.y;
          }
          d.thrustAccel = thrustAccel;
          break;
        }
        case 'unfold': {
          // ③ 悬停保持（推力控制器）+ 机翼展开 0.5 s
          const u = Math.min(1, d.t / UNFOLD_T);
          const s = sstep(u);
          d.wingOpen = s;
          d.rotorSpeed = ROTOR_MAX;
          d.tilt = TILT_HOVER;
          // 竖直推力控制：PD 跟踪 vy=0（保持在顶点高度），水平方向仅有阻力（旋翼垂直时无水平推力）
          const vyCmd = Math.max(-0.8, Math.min(0.8, (d.hoverAlt - d.pos.y) * 1.6));
          const thrustAcc = Math.max(0, Math.min(TWR_MAX * 9.81 * 1.05, 9.81 + 3.2 * (vyCmd - d.vel.y)));
          const drag = DRAG_K * d.vel.length();
          d.vel.x += -drag * d.vel.x * dt;
          d.vel.z += -drag * d.vel.z * dt;
          d.vel.y += (thrustAcc - 9.81 - drag * d.vel.y) * dt;
          d.pos.addScaledVector(d.vel, dt);
          d.vy = d.vel.y;
          d.thrustAccel = thrustAcc;
          d.pitch += (0 - d.pitch) * Math.min(1, dt * 4);
          d.roll += (0 - d.roll) * Math.min(1, dt * 4);
          if (u >= 1) {
            d.state = 'transition';
            d.t = 0;
            d.speed = Math.hypot(d.vel.x, d.vel.z);
          }
          break;
        }
        case 'transition': {
          // ④ 倾转过渡：短舱 −90° → −5.7°，水平加速至巡航速度，爬升到巡航高度
          const u = Math.min(1, d.t / TRANS_T);
          const s = sstep(u);
          d.wingOpen = 1;
          d.tilt = TILT_HOVER + (TILT_CRUISE - TILT_HOVER) * s;
          d.rotorSpeed = ROTOR_MAX;
          // 期望水平速度：绕坦克的切向（按 orbitDir），大小 V_CRUISE·s^1.5（推力倾斜产生的加速度积分）
          const dx = d.pos.x - tankPos.x;
          const dz = d.pos.z - tankPos.z;
          const hd = Math.hypot(dx, dz) || 1;
          const tx = (dz / hd) * d.orbitDir;
          const tz = (-dx / hd) * d.orbitDir;
          const vDes = V_CRUISE * Math.pow(u, 1.35);
          const kAcc = Math.min(1, dt * 2.4);
          d.vel.x += (tx * vDes - d.vel.x) * kAcc;
          d.vel.z += (tz * vDes - d.vel.z) * kAcc;
          // 竖直：推力向量倾转后剩余竖直分量做高度控制（不超过 1.35g）
          const vyCmd = Math.max(-1.5, Math.min(4.2, (alt - d.pos.y) * 0.6));
          d.vel.y += (vyCmd - d.vel.y) * Math.min(1, dt * 2.2);
          d.pos.addScaledVector(d.vel, dt);
          d.vy = d.vel.y;
          d.speed = Math.hypot(d.vel.x, d.vel.z);
          d.thrustAccel = TWR_MAX * 9.81 * 0.92;
          const yawT = Math.atan2(tx, tz);
          d.yaw += angDiff(yawT - d.yaw) * Math.min(1, dt * 5);
          d.roll += (0 - d.roll) * Math.min(1, dt * 3.5);
          d.pitch += (-0.06 - d.pitch) * Math.min(1, dt * 3.5);
          if (u >= 1) {
            d.state = 'cruise';
            d.t = 0;
            d.orbitR = Math.hypot(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
            d.orbitAng = Math.atan2(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
            d.echoTimer = 0.8 + (d.pod % 3) * 0.9;
          }
          break;
        }
        case 'cruise': {
          // ⑤ 常驻绕飞（无时限）
          cruising++;
          const ang = Math.atan2(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
          const rNow = Math.hypot(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
          const angC = d.orbitAng + angDiff(ang - d.orbitAng);
          d.orbitAng = angC + d.orbitDir * (V_CRUISE / Math.max(7, rNow)) * dt;
          d.orbitR = rNow + (ORBIT_R - rNow) * Math.min(1, dt * 0.9);
          d.pos.x = tankPos.x + Math.sin(d.orbitAng) * d.orbitR;
          d.pos.z = tankPos.z + Math.cos(d.orbitAng) * d.orbitR;
          d.pos.y += (alt - d.pos.y) * Math.min(1, dt * 1.2);
          d.speed = V_CRUISE;
          d.rotorSpeed = ROTOR_MAX;
          d.tilt = TILT_CRUISE;
          d.wingOpen = 1;
          d.thrustAccel = 9.81 * 1.08;
          const vx = (d.pos.x - d.prevPos.x) / dt;
          const vz = (d.pos.z - d.prevPos.z) / dt;
          const vy = (d.pos.y - d.prevPos.y) / dt;
          d.vy = vy;
          d.vel.set(vx, vy, vz);
          const sp = Math.hypot(vx, vz);
          if (sp > 0.5) {
            const hd2 = Math.atan2(vx, vz);
            const yawRate = angDiff(hd2 - d.yaw) / dt;
            d.yaw = hd2;
            const rollT = Math.max(-0.6, Math.min(0.6, -yawRate * 0.5));
            d.roll += (rollT - d.roll) * Math.min(1, dt * 3.2);
          }
          const pitchT = Math.max(-0.3, Math.min(0.3, -vy * 0.07 - 0.02));
          d.pitch += (pitchT - d.pitch) * Math.min(1, dt * 3.0);
          // Echo 扫描定时
          d.echoTimer -= dt;
          if (d.echoTimer <= 0) {
            d.echoTimer = ECHO_PERIOD;
            this.emitEcho(d);
          }
          break;
        }
        case 'down': {
          // ⑥ 被击落：自由下坠 + 翻滚 + 浓烟，触地爆炸
          d.downT += dt;
          d.vel.y -= 9.81 * dt;
          d.vel.multiplyScalar(Math.max(0, 1 - 0.25 * dt));
          d.pos.addScaledVector(d.vel, dt);
          d.roll += dt * 2.6;
          d.pitch += dt * 1.4;
          d.rotorSpeed *= Math.max(0, 1 - dt * 2.2);
          d.thrustAccel = 0;
          // 黑烟 + 火花
          if (Math.random() < dt * 22) {
            this.effects.sparkBurst(d.pos, 0xff9a4a, 3);
          }
          const gY = groundAt(d.pos.x, d.pos.z);
          if (d.pos.y <= gY + 0.35 || d.downT > 6) {
            d.pos.y = Math.max(d.pos.y, gY + 0.35);
            this.effects.explosion(d.pos.clone(), 0.5);
            this.effects.dust(d.pos.clone(), new THREE.Vector3(0, 1.5, 0), 1);
            sound.play('explosion', { gain: 0.45, rate: 1.25, distance: d.pos.distanceTo(tankPos) });
            d.model.root.visible = false;
            d.state = 'down';
            this.podUsed[d.pod] = true;
            this.podDown[d.pod] = true;
            d.capOpen = 0;
            this.tank.setDroneCapOpen(d.pod, 0);
            if (this.freeModels.length < 8) this.freeModels.push(d.model);
            this.active.splice(i, 1);
            continue;
          }
          break;
        }
      }
      // 舱盖关闭时序：弹射开始 0.18 s 后关闭（0.24 s），被击落则保持关闭
      if (d.state === 'eject' || d.state === 'unfold' || d.state === 'transition' || d.state === 'cruise') {
        if (d.capCloseAge < 0) {
          if (d.state !== 'eject' || d.t > 0.18) d.capCloseAge = 0;
        }
        if (d.capCloseAge >= 0) {
          d.capCloseAge += dt;
          const cu = Math.min(1, d.capCloseAge / CAP_CLOSE_T);
          d.capOpen = 1 - sstep(cu);
          this.tank.setDroneCapOpen(d.pod, d.capOpen);
        }
      }
      this.applyVisual(d, dt);
    }
    // 巡航电机啸叫
    if (cruising > 0) {
      this.flySoundTimer -= dt;
      if (this.flySoundTimer <= 0) {
        this.flySoundTimer = 1.9;
        const d0 = this.active.find((x) => x.state === 'cruise');
        if (d0) {
          sound.play('droneFly', { gain: 0.42, distance: d0.pos.distanceTo(tankPos), rate: 0.94 + 0.1 * Math.random() });
        }
      }
    } else {
      this.flySoundTimer = 0;
    }
  }

  private applyVisual(d: ActiveDrone, dt: number): void {
    const m = d.model;
    if (!m.root.visible) return;
    const open = d.wingOpen;
    const dih = DIHEDRAL;
    m.wingR.rotation.y = (FOLD_ANGLE + dih) * (1 - open);
    m.wingL.rotation.y = -(FOLD_ANGLE + dih) * (1 - open);
    m.wingR.rotation.z = dih * open;
    m.wingL.rotation.z = -dih * open;
    for (const n of m.nacelles) n.rotation.x = d.tilt;
    d.rotorAngle = (d.rotorAngle + d.rotorSpeed * dt) % (Math.PI * 2);
    for (const r of m.rotors) r.rotation.z = d.rotorAngle;
    const blurT = d.rotorSpeed > 60 ? Math.min(0.085, (d.rotorSpeed - 60) / 2400) : 0;
    for (const mat of m.discMats) {
      mat.opacity += (blurT - mat.opacity) * (dt > 0 ? Math.min(1, dt * 10) : 1);
    }
    m.root.position.copy(d.pos);
    m.root.rotation.set(d.pitch, d.yaw, d.roll);
  }

  /** 验收/调试状态 */
  debugState(): DroneDebug {
    const tankPos = this.tank.root.position;
    let cruising = 0;
    let downed = 0;
    for (const u of this.podDown) if (u) downed++;
    const drones = this.active.map((d) => {
      if (d.state === 'cruise') cruising++;
      return {
        pod: d.pod,
        state: d.state,
        t: Number(d.t.toFixed(3)),
        pos: [Number(d.pos.x.toFixed(3)), Number(d.pos.y.toFixed(3)), Number(d.pos.z.toFixed(3))] as [number, number, number],
        vel: [Number(d.vel.x.toFixed(2)), Number(d.vel.y.toFixed(2)), Number(d.vel.z.toFixed(2))] as [number, number, number],
        vy: Number(d.vy.toFixed(3)),
        wingOpen: Number(d.wingOpen.toFixed(3)),
        tilt: Number(d.tilt.toFixed(3)),
        rotorSpeed: Number(d.rotorSpeed.toFixed(1)),
        bank: Number(d.roll.toFixed(3)),
        orbitR: Number(Math.hypot(d.pos.x - tankPos.x, d.pos.z - tankPos.z).toFixed(3)),
        height: Number((d.pos.y - tankPos.y).toFixed(3)),
        capOpen: Number(d.capOpen.toFixed(3)),
        hp: Number(d.hp.toFixed(0)),
        vExit: Number(d.vExit.toFixed(2)),
        apexH: Number(d.apexH.toFixed(3)),
        apexT: Number(d.apexT.toFixed(3)),
        thrust: Number((d.thrustAccel / 9.81).toFixed(2)),
      };
    });
    return {
      active: this.active.length,
      podsFree: this.podsFree(),
      launched: this.launched,
      cruising,
      echoes: this.echoes,
      downed,
      aaShots: this.aaShots,
      aaHits: this.aaHits,
      lastEcho: this.lastEcho,
      drones,
    };
  }
}