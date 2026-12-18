import * as THREE from 'three';
import type { TankRig } from './tank';
import type { Effects } from './effects';
import { sound } from './audio';

/**
 * ARK-9「蜂群」折叠翼侦察/巡飞无人机（v10）
 * ---------------------------------------------------------------------------
 * 放飞流程（状态机）：
 *   eject     垂直弹出：气压弹射把折叠态无人机从炮塔尾舱的 6 个弹射管之一垂直顶上 ~1.85 m，
 *             转子从 0 加速到 250 rad/s，机翼保持后掠折叠（翼尖贴近机身，可容纳于 Ø0.19 m 弹射管）。
 *   unfold    展开机翼：0.5 s 内左右主翼从后掠 70° 展开到平直（带 3.4° 上反角），机体再补升 0.42 m。
 *   transition 倾转过渡：0.72 s 内翼中两台倾转涵道短舱从「垂直推力(−90°)」倾转到「前飞推力(−5.7°)」，
 *             前飞速度 0 → 15 m/s 加速，同时爬升到车体上方 10.5 m 的巡航高度。
 *   cruise    盘旋巡航：以坦克为中心、半径 17 m 绕飞（左右交替方向），按转弯角速度自动压坡度（bank），
 *             爬升/下降时带俯仰；单架续航 34 s。
 *   retire    返航脱出：向斜上方加速爬升 3.2 s 后离场，对应弹射管内的折叠无人机重新出现在管口（可再次放飞）。
 *
 * 模型全部为程序化几何（Lathe/Extrude/Box/Cylinder），材质复用 GLB 内无人机吊舱的 PBR 材质
 * （陶瓷白装甲 / 钛灰 / 枪灰金属 / 橙色识别条 / 青色自发光 / 光学玻璃），保持与整机涂装一致。
 */

// ---- 状态机时间常量 ----
const EJECT_T = 0.62;
const UNFOLD_T = 0.5;
const TRANS_T = 0.72;
const RETIRE_T = 3.2;
const EJECT_H = 1.85;
const RISE_UNFOLD = 0.42;
// ---- 飞行参数 ----
const V_CRUISE = 15.0;
const ORBIT_R = 17.0;
const CRUISE_ALT = 10.5;
const CRUISE_T = 34.0;
const FOLD_ANGLE = 1.22; // 折叠后掠角（rad，≈70°）
const DIHEDRAL = 0.06; // 展开后的上反角
const TILT_HOVER = -Math.PI / 2;
const TILT_CRUISE = -0.1;
const ROTOR_MAX = 255;

export type DroneState = 'eject' | 'unfold' | 'transition' | 'cruise' | 'retire';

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
  g.rotateX(Math.PI / 2); // (x, y, z) → (x, −z, y)：弦向 → Z，厚度 → −Y
  g.translate(0, depth / 2, 0); // 厚度居中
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
function buildDroneModel(m: DroneMats): DroneModel {
  const root = new THREE.Group();
  root.name = 'DRONE_ROOT';
  root.rotation.order = 'YXZ';
  const body = new THREE.Group();
  body.name = 'DRONE_Body';
  root.add(body);

  // —— 机身：六棱柱削面隐身截面（宽 0.116 m × 高 0.084 m）——
  const fuseGeo = new THREE.CylinderGeometry(0.058, 0.046, 0.46, 6, 1);
  fuseGeo.rotateX(Math.PI / 2);
  fuseGeo.scale(1, 0.72, 1);
  fuseGeo.rotateZ(Math.PI / 6);
  const fuse = new THREE.Mesh(fuseGeo, m.white);
  fuse.position.z = 0.0;
  body.add(fuse);

  // 机头锥（钛灰）
  const noseGeo = new THREE.ConeGeometry(0.058, 0.16, 6, 1);
  noseGeo.rotateX(Math.PI / 2);
  noseGeo.scale(1, 0.72, 1);
  noseGeo.rotateZ(Math.PI / 6);
  const nose = new THREE.Mesh(noseGeo, m.grey);
  nose.position.z = 0.23 + 0.08;
  body.add(nose);

  // 机头下光电球（玻璃 + 青色镜头）
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), m.glass);
  ball.position.set(0, -0.038, 0.2);
  body.add(ball);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 8), m.cyan);
  eye.position.set(0, -0.042, 0.226);
  body.add(eye);

  // 顶部脊线 / 进气道 / 识别条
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

  // 背部通信天线
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.006, 0.13, 6), m.struct);
  mast.position.set(0.022, 0.105, -0.15);
  mast.rotation.x = -0.32;
  body.add(mast);

  // 尾部：V 型双垂尾（钛灰 + 橙色翼尖条）+ 尾喷口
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

  // —— 可动主翼 + 翼中倾转短舱 ——
  const wingShape = makeWingShape([
    [0, -0.085], [0.47, -0.035], [0.47, -0.008], [0.11, 0.09], [0, 0.1],
  ]);
  const wingGeo = extrudeFlat(wingShape, 0.016);
  const edgeShape = makeWingShape([
    [0, 0.1], [0.11, 0.09], [0.47, -0.008], [0.47, -0.024], [0.11, 0.072], [0, 0.082],
  ]);
  const edgeGeo = extrudeFlat(edgeShape, 0.019);
  // 共享几何：右翼直接用，左翼通过 group.scale.x = −1 镜像（three 渲染器自动翻转绕序与法线矩阵）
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
    // 翼尖小翼 + 橙色识别带 + 航行灯
    const tipFin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.06, 0.072), m.grey);
    tipFin.position.set(0.462, 0.036, -0.022);
    wing.add(tipFin);
    const tipBand = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.0195, 0.078), m.orange);
    tipBand.position.set(0.418, 0, -0.02);
    wing.add(tipBand);
    const nav = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.03), m.cyan);
    nav.position.set(0.469, 0.02, 0.016);
    wing.add(nav);
    // 挂架（固定）+ 倾转短舱（可绕 X 轴俯仰）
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
      bl.rotation.z = 0.22;
      const holder = new THREE.Group();
      holder.rotation.z = (i * Math.PI * 2) / 3;
      bl.rotation.z = 0.22;
      holder.add(bl);
      rotor.add(holder);
    }
    nacelle.add(rotor);
    // 桨盘模糊（高速旋转时显示）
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
  prevPos: THREE.Vector3;
  start: THREE.Vector3;
  baseY: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  rotorSpeed: number;
  rotorAngle: number;
  wingOpen: number;
  tilt: number;
  orbitDir: number;
  life: number;
  orbitR: number;
  orbitAng: number;
  vy: number;
}

function sstep(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
}

function angDiff(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

export interface DroneDebug {
  active: number;
  podsFree: number;
  launched: number;
  cruising: number;
  drones: Array<{
    pod: number;
    state: DroneState;
    t: number;
    pos: [number, number, number];
    wingOpen: number;
    tilt: number;
    rotorSpeed: number;
    bank: number;
    orbitR: number;
    height: number;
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
  private launched = 0;
  private flySoundTimer = 0;

  constructor(scene: THREE.Scene, tank: TankRig, effects: Effects) {
    this.scene = scene;
    this.tank = tank;
    this.effects = effects;
    const n = Math.max(1, tank.dronePodCount());
    this.podUsed = new Array<boolean>(n).fill(false);
    this.mats = collectDroneMats(tank.getDronePodObject(0));
  }

  podCount(): number {
    return this.podUsed.length;
  }

  podsFree(): number {
    let c = 0;
    for (const u of this.podUsed) if (!u) c++;
    return c;
  }

  /** 放飞一架：占用一个空闲弹射管；没有空闲管时返回 −1 */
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
    this.tank.setDronePodVisible(pod, false);
    let model = this.freeModels.pop();
    if (!model) {
      model = buildDroneModel(this.mats);
      this.scene.add(model.root);
    }
    const start = this.tank.getDronePodWorld(pod, new THREE.Vector3());
    const yaw = this.tank.yaw;
    const d: ActiveDrone = {
      model,
      pod,
      state: 'eject',
      t: 0,
      pos: start.clone(),
      prevPos: start.clone(),
      start,
      baseY: start.y,
      yaw,
      pitch: 0,
      roll: 0,
      speed: 0,
      rotorSpeed: 0,
      rotorAngle: 0,
      wingOpen: 0,
      tilt: TILT_HOVER,
      // 按发射管奇偶交替绕飞方向：左列管顺时针、右列管逆时针
      orbitDir: pod % 2 === 0 ? 1 : -1,
      life: 0,
      orbitR: 0,
      orbitAng: 0,
      vy: 0,
    };
    model.root.visible = true;
    model.root.position.copy(start);
    model.root.rotation.set(0, yaw, 0);
    model.wingR.rotation.y = FOLD_ANGLE;
    model.wingL.rotation.y = -FOLD_ANGLE;
    for (const n of model.nacelles) n.rotation.x = TILT_HOVER;
    this.applyVisual(d, 0);
    this.active.push(d);
    this.launched++;
    // 气动弹射扬尘
    const puff = start.clone().add(new THREE.Vector3(0, 0.32, 0));
    this.effects.dust(puff, new THREE.Vector3(0, 2.4, 0), 0.8);
    this.effects.dust(puff.clone().add(new THREE.Vector3(0.08, 0, 0.06)), new THREE.Vector3(0.6, 1.4, 0.3), 0.6);
    return pod;
  }

  /** 清空全部在飞无人机并复位弹射管（切换关卡 / 重开战斗时调用） */
  reset(): void {
    for (const d of this.active) {
      d.model.root.visible = false;
      this.tank.setDronePodVisible(d.pod, true);
      this.podUsed[d.pod] = false;
      if (this.freeModels.length < 8) this.freeModels.push(d.model);
    }
    this.active.length = 0;
  }

  update(dt: number): void {
    if (this.active.length === 0) return;
    if (dt <= 0) return;
    const tankPos = this.tank.root.position;
    const alt = tankPos.y + CRUISE_ALT;
    let cruising = 0;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const d = this.active[i];
      d.t += dt;
      d.prevPos.copy(d.pos);
      switch (d.state) {
        case 'eject': {
          const u = Math.min(1, d.t / EJECT_T);
          const h = EJECT_H * (1 - Math.pow(1 - u, 2.4));
          d.pos.set(d.start.x, d.start.y + h, d.start.z);
          d.rotorSpeed = ROTOR_MAX * Math.pow(u, 1.6);
          d.tilt = TILT_HOVER;
          d.wingOpen = 0;
          if (u >= 1) {
            d.state = 'unfold';
            d.t = 0;
            d.baseY = d.pos.y;
          }
          break;
        }
        case 'unfold': {
          const u = Math.min(1, d.t / UNFOLD_T);
          const s = sstep(u);
          d.wingOpen = s;
          d.pos.y = d.baseY + RISE_UNFOLD * (1 - Math.pow(1 - u, 2));
          d.rotorSpeed = ROTOR_MAX * 0.92 + 18 * s;
          d.tilt = TILT_HOVER;
          if (u >= 1) {
            d.state = 'transition';
            d.t = 0;
          }
          break;
        }
        case 'transition': {
          const u = Math.min(1, d.t / TRANS_T);
          const s = sstep(u);
          d.wingOpen = 1;
          d.tilt = TILT_HOVER + (TILT_CRUISE - TILT_HOVER) * s;
          d.speed = V_CRUISE * Math.pow(u, 1.7);
          d.pos.x += Math.sin(d.yaw) * d.speed * dt;
          d.pos.z += Math.cos(d.yaw) * d.speed * dt;
          d.pos.y += (alt - d.pos.y) * Math.min(1, dt * (0.25 + 1.1 * s));
          d.rotorSpeed = ROTOR_MAX;
          d.roll += (0 - d.roll) * Math.min(1, dt * 4);
          if (u >= 1) {
            d.state = 'cruise';
            d.t = 0;
            d.life = 0;
            d.orbitR = Math.hypot(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
            d.orbitAng = Math.atan2(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
          }
          break;
        }
        case 'cruise': {
          cruising++;
          d.life += dt;
          // 环绕坦克的极坐标巡航：半径平滑收拢到 ORBIT_R，高度平滑收拢到 alt
          const ang = Math.atan2(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
          const rNow = Math.hypot(d.pos.x - tankPos.x, d.pos.z - tankPos.z);
          // 保持角度连续（与 transition 出口的 orbitAng 衔接）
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
          // 朝向 / 俯仰 / 压坡度由真实位移得到
          const vx = (d.pos.x - d.prevPos.x) / dt;
          const vz = (d.pos.z - d.prevPos.z) / dt;
          const vy = (d.pos.y - d.prevPos.y) / dt;
          d.vy = vy;
          const sp = Math.hypot(vx, vz);
          if (sp > 0.5) {
            const hd = Math.atan2(vx, vz);
            const yawRate = angDiff(hd - d.yaw) / dt;
            d.yaw = hd;
            const rollT = Math.max(-0.6, Math.min(0.6, -yawRate * 0.5));
            d.roll += (rollT - d.roll) * Math.min(1, dt * 3.2);
          }
          const pitchT = Math.max(-0.3, Math.min(0.3, -vy * 0.07 - 0.02));
          d.pitch += (pitchT - d.pitch) * Math.min(1, dt * 3.0);
          if (d.life >= CRUISE_T) {
            d.state = 'retire';
            d.t = 0;
            // 脱出速度：机头斜上 26°
            const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw);
            d.roll = 0;
            d.pitch = -0.42;
            d.tilt = TILT_CRUISE;
            d.pos.x += fx * 0.01;
            d.pos.z += fz * 0.01;
          }
          break;
        }
        case 'retire': {
          const u = Math.min(1, d.t / RETIRE_T);
          const sp = 18 + 26 * u;
          const climb = 7 + 16 * u;
          d.pos.x += Math.sin(d.yaw) * sp * dt;
          d.pos.z += Math.cos(d.yaw) * sp * dt;
          d.pos.y += climb * dt;
          d.rotorSpeed = 285;
          d.vy = climb;
          if (u >= 1) {
            d.model.root.visible = false;
            this.tank.setDronePodVisible(d.pod, true);
            this.podUsed[d.pod] = false;
            if (this.freeModels.length < 8) this.freeModels.push(d.model);
            this.active.splice(i, 1);
            continue;
          }
          break;
        }
      }
      this.applyVisual(d, dt);
    }
    // 巡航电机啸叫：有无人机在飞时每 1.9 s 续播一次（2.2 s 缓冲，首尾淡入淡出自然衔接）
    if (cruising > 0) {
      this.flySoundTimer -= dt;
      if (this.flySoundTimer <= 0) {
        this.flySoundTimer = 1.9;
        const d0 = this.active.find((x) => x.state === 'cruise');
        if (d0) {
          sound.play('droneFly', { gain: 0.42 * cruising, distance: d0.pos.distanceTo(tankPos), rate: 0.94 + 0.1 * Math.random() });
        }
      }
    } else {
      this.flySoundTimer = 0;
    }
  }

  private applyVisual(d: ActiveDrone, dt: number): void {
    const m = d.model;
    // 机翼折叠/展开（后掠角 ±FOLD → 平直 + 上反角）
    const open = d.wingOpen;
    const dih = DIHEDRAL;
    m.wingR.rotation.y = (FOLD_ANGLE + dih) * (1 - open);
    m.wingL.rotation.y = -(FOLD_ANGLE + dih) * (1 - open);
    m.wingR.rotation.z = dih * open;
    m.wingL.rotation.z = -dih * open;
    // 短舱倾转
    for (const n of m.nacelles) n.rotation.x = d.tilt;
    // 转子旋转 + 桨盘模糊
    d.rotorAngle = (d.rotorAngle + d.rotorSpeed * dt) % (Math.PI * 2);
    for (const r of m.rotors) r.rotation.z = d.rotorAngle;
    const blurT = d.rotorSpeed > 60 ? Math.min(0.085, (d.rotorSpeed - 60) / 2400) : 0;
    for (const mat of m.discMats) {
      mat.opacity += (blurT - mat.opacity) * (dt > 0 ? Math.min(1, dt * 10) : 1);
    }
    // 位姿
    m.root.position.copy(d.pos);
    m.root.rotation.set(d.pitch, d.yaw, d.roll);
  }

  /** 验收/调试状态 */
  debugState(): DroneDebug {
    const tankPos = this.tank.root.position;
    let cruising = 0;
    const drones = this.active.map((d) => {
      if (d.state === 'cruise') cruising++;
      return {
        pod: d.pod,
        state: d.state,
        t: Number(d.t.toFixed(3)),
        pos: [Number(d.pos.x.toFixed(3)), Number(d.pos.y.toFixed(3)), Number(d.pos.z.toFixed(3))] as [number, number, number],
        wingOpen: Number(d.wingOpen.toFixed(3)),
        tilt: Number(d.tilt.toFixed(3)),
        rotorSpeed: Number(d.rotorSpeed.toFixed(1)),
        bank: Number(d.roll.toFixed(3)),
        orbitR: Number(Math.hypot(d.pos.x - tankPos.x, d.pos.z - tankPos.z).toFixed(3)),
        height: Number((d.pos.y - tankPos.y).toFixed(3)),
      };
    });
    return { active: this.active.length, podsFree: this.podsFree(), launched: this.launched, cruising, drones };
  }
}