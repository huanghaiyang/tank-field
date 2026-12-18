import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sound } from './audio';
import type { Effects } from './effects';
import type { TankRig } from './tank';
import { groundAt } from './terrain';

/** 敌军步兵：Mixamo 写实高模（Beta）+ 6 段动作剪辑，随机三三制编组（3 组 × 3 人）。 */

export type SoldierState = 'advance' | 'engage' | 'dead';

export interface Soldier {
  id: number;
  squad: number;
  slot: number;
  root: THREE.Group;
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  current: string;
  pos: THREE.Vector3;
  yaw: number;
  hp: number;
  alive: boolean;
  state: SoldierState;
  engageDist: number;
  approachDir: THREE.Vector3;
  flankOffset: THREE.Vector3;
  fireCooldown: number;
  fireAnimTimer: number;
  burstLeft: number;
  burstTimer: number;
  deadTimer: number;
  speed: number;
  hips: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  rifle: THREE.Group;
  hipsRest: { x: number; z: number };
  aimTime: number;
  /** v13 LOD：LOD0 高模网格（68k 三角形）与 LOD1 低模网格（8.5k 三角形，共享同一 Skeleton） */
  lodHigh: THREE.Mesh[];
  lodLow: THREE.SkinnedMesh[];
  lodLevel: 0 | 1;
}

export interface SoldiersDebug {
  wave: number;
  alive: number;
  total: number;
  kills: number;
  targetId: number | null;
  respawnIn: number;
  /** v13：当前处于 LOD1 低模（较远）的存活步兵数 / 处于 LOD0 的存活步兵数 */
  lodLow: number;
  lodHigh: number;
  list: Array<{ id: number; squad: number; state: string; pos: number[]; dist: number; hp: number; anim: string; lod: number }>;
}

export interface SoldierCallbacks {
  onPlayerDamage: (dmg: number, from: THREE.Vector3) => void;
}

const WAVE_COUNT = 9;
const RCWS_RANGE = 520;
/** v13：步兵 LOD 切换距离（m）—— 比该距离远用 8.5k 三角形 LOD1，近处用 68k 三角形 LOD0（12% 迟滞防抖）
 *  280 m 处 1.8 m 步兵屏占高约 12 px，8,500 三角形低模剪影/姿态仍可分辨，阈值由 150 m 拉远到 280 m。 */
export const SOLDIER_LOD1_DIST = 280;
const SOLDIER_LOD_HYST = 0.12;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** 合并步枪 7 个 primitive → 1 个带顶点色的网格（每名步兵 7 draw call → 1） */
let rifleGeoCache: THREE.BufferGeometry | null = null;
let rifleMatCache: THREE.MeshStandardMaterial | null = null;
function makeRifle(): THREE.Group {
  const g = new THREE.Group();
  if (!rifleGeoCache) {
    const parts: THREE.BufferGeometry[] = [];
    const add = (geo: THREE.BufferGeometry, color: number, px: number, py: number, pz: number, rx = 0): void => {
      const m = new THREE.Matrix4().makeRotationX(rx);
      m.setPosition(px, py, pz);
      geo.applyMatrix4(m);
      const n = geo.attributes.position.count;
      const col = new Float32Array(n * 3);
      const c = new THREE.Color(color);
      for (let i = 0; i < n; i++) {
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      parts.push(geo);
    };
    const METAL = 0x16191c, POLY = 0x22261f;
    add(new THREE.BoxGeometry(5.5, 7.5, 44), METAL, 0, 0, 0);
    add(new THREE.CylinderGeometry(1.25, 1.25, 52, 8), METAL, 0, 1.6, 44, Math.PI / 2);
    add(new THREE.BoxGeometry(6, 6.5, 30), POLY, 0, 0.8, 30);
    add(new THREE.BoxGeometry(5, 10, 18), POLY, 0, -1.5, -30);
    add(new THREE.BoxGeometry(4.5, 15, 9), METAL, 0, -10, 3, 0.22);
    add(new THREE.BoxGeometry(4.5, 11, 7), POLY, 0, -8, -12, -0.28);
    add(new THREE.BoxGeometry(3, 4.5, 12), METAL, 0, 6.4, 4);
    const norm = parts.map((p) => (p.index ? p.toNonIndexed() : p));
    rifleGeoCache = mergeGeometries(norm, false) ?? parts[0];
    rifleMatCache = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.5 });
  }
  const mesh = new THREE.Mesh(rifleGeoCache, rifleMatCache!);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  g.add(mesh);
  return g;
}

const _prHp = new THREE.Vector3();
const _prFwd = new THREE.Vector3();
const _prUp = new THREE.Vector3(0, 1, 0);
const _prAim = new THREE.Vector3();
const _prZ = new THREE.Vector3();
const _prX = new THREE.Vector3();
const _prY = new THREE.Vector3();
const _prOrigin = new THREE.Vector3();
const _prQ = new THREE.Quaternion();
const _prHq = new THREE.Quaternion();
const _prM = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _sphere = new THREE.Sphere();

export class EnemySoldiers {
  private scene: THREE.Scene;
  private effects: Effects;
  private callbacks: SoldierCallbacks;
  private gltf: GLTF;
  private clipMap = new Map<string, THREE.AnimationClip>();
  private rifle: THREE.Group;
  private soldiers: Soldier[] = [];
  private nextId = 1;
  private wave = 0;
  private kills = 0;
  private respawnTimer = 0;
  private targetId: number | null = null;
  private lastKillKind = '';
  private waveRngSeed = 7741;
  private waveStartPos = new THREE.Vector3();
  private waveStartYaw = 0;
  private frameIdx = 0;
  private tmpChest = new THREE.Vector3();
  private tmpMuzzle = new THREE.Vector3();
  private tmpTarget = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  /** v13 LOD1 低模几何（已变换到 LOD0 网格局部绑定空间，所有步兵共享） */
  private lowGeo: THREE.BufferGeometry | null = null;
  private lowTris = 0;
  /** v13 LOD 开关（画质菜单手动控制；false 时全部步兵强制 LOD0） */
  lodEnabled = true;

  constructor(scene: THREE.Scene, gltf: GLTF, effects: Effects, callbacks: SoldierCallbacks) {
    this.scene = scene;
    this.effects = effects;
    this.callbacks = callbacks;
    this.gltf = gltf;
    for (const clip of gltf.animations) {
      this.clipMap.set(clip.name, clip);
    }
    this.rifle = makeRifle();
  }

  /** v13 LOD：载入 Blender 减面生成的 LOD1 低模（8,500 三角形、无动画），把顶点变换到 LOD0 网格的局部绑定空间后缓存几何
   *  面数核查：实测 lod1 GLB = 8,500 三角形（L0 = 68k），280 m 距离下足够，无需再提高阈值。 */
  setLodModel(gltfLow: GLTF): void {
    let lowMesh: THREE.SkinnedMesh | null = null;
    gltfLow.scene.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (!lowMesh && sm.isSkinnedMesh) lowMesh = sm;
    });
    if (!lowMesh) return;
    let baseMesh: THREE.SkinnedMesh | null = null;
    this.gltf.scene.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (!baseMesh && sm.isSkinnedMesh) baseMesh = sm;
    });
    if (!baseMesh) return;
    gltfLow.scene.updateMatrixWorld(true);
    this.gltf.scene.updateMatrixWorld(true);
    const rel = new THREE.Matrix4().copy((baseMesh as THREE.SkinnedMesh).matrixWorld).invert().multiply((lowMesh as THREE.SkinnedMesh).matrixWorld);
    const geo = (lowMesh as THREE.SkinnedMesh).geometry.clone();
    geo.applyMatrix4(rel);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    this.lowGeo = geo;
    const tris = geo.index ? geo.index.count / 3 : geo.getAttribute('position').count / 3;
    this.lowTris = Math.round(tris);
  }

  /** v13 LOD：已载入的 LOD1 几何三角形数（0 表示未启用低模） */
  get lod1Tris(): number {
    return this.lowTris;
  }

  get aliveCount(): number {
    let n = 0;
    for (const s of this.soldiers) if (s.alive) n++;
    return n;
  }

  get currentTargetId(): number | null {
    return this.targetId;
  }

  private rnd(): number {
    this.waveRngSeed = (this.waveRngSeed * 1664525 + 1013904223) % 4294967296;
    return this.waveRngSeed / 4294967296;
  }

  /** 单位是否投射 / 接收阴影（由画质「光照」档控制；新生成波次沿用该设定） */
  unitShadows = false;
  /** 在坦克前方随机方位/距离生成 3 组 × 3 人（每组三角楔形散开） */
  spawnWave(playerPos: THREE.Vector3, playerYaw: number): void {
    this.clearAll();
    this.wave += 1;
    this.waveStartPos.copy(playerPos);
    this.waveStartYaw = playerYaw;
    this.respawnTimer = 0;
    this.nextId = 1;
    const fx = Math.sin(playerYaw);
    const fz = Math.cos(playerYaw);
    const rx = Math.cos(playerYaw);
    const rz = -Math.sin(playerYaw);
    const squadBearings = [-0.58 + (this.rnd() - 0.5) * 0.2, (this.rnd() - 0.5) * 0.16, 0.58 + (this.rnd() - 0.5) * 0.2];
    for (let sq = 0; sq < 3; sq++) {
      const bearing = squadBearings[sq];
      const dist = 210 + this.rnd() * 150; // 210–360 m
      const dx = fx * Math.cos(bearing) + rx * Math.sin(bearing);
      const dz = fz * Math.cos(bearing) + rz * Math.sin(bearing);
      const cx = playerPos.x + dx * dist;
      const cz = playerPos.z + dz * dist;
      const engageDist = 72 + this.rnd() * 42; // 72–114 m 展开交火距离
      // 组内楔形：组长居中靠后，两翼前出
      const offsets: Array<[number, number]> = [
        [0, 9],
        [-8, -2],
        [8, -2],
      ];
      // 每波随机旋转整个楔形朝向
      const formRot = (this.rnd() - 0.5) * 1.2;
      const cf = Math.cos(formRot);
      const sf = Math.sin(formRot);
      for (let sl = 0; sl < 3; sl++) {
        const [ox0, oz0] = offsets[sl];
        const ox = ox0 * cf - oz0 * sf;
        const oz = ox0 * sf + oz0 * cf;
        const px = cx + dx * oz + rx * ox;
        const pz = cz + dz * oz + rz * ox;
        const soldier = this.createSoldier(sq, sl, new THREE.Vector3(px, groundAt(px, pz), pz), engageDist, dx, dz);
        this.soldiers.push(soldier);
      }
    }
  }

  private createSoldier(
    squad: number,
    slot: number,
    pos: THREE.Vector3,
    engageDist: number,
    approachX: number,
    approachZ: number
  ): Soldier {
    const root = new THREE.Group();
    root.position.copy(pos);
    const model = cloneSkeleton(this.gltf.scene) as THREE.Object3D;
    const lodHigh: THREE.Mesh[] = [];
    let primary: THREE.SkinnedMesh | null = null;
    let primaryMat: THREE.Material | THREE.Material[] | null = null;
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      // 保留 GLB 自带的 2K PBR 材质（基色/金属粗糙度/法线贴图）；阴影投射由画质「光照」档（setUnitShadows）统一开关
      mesh.castShadow = this.unitShadows;
      mesh.receiveShadow = this.unitShadows;
      // 关闭逐网格视锥剔除（骨骼包围盒不准），改为整根节点按包围球显隐（见 update）
      mesh.frustumCulled = false;
      lodHigh.push(mesh);
      if (!primary && (mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        primary = mesh as THREE.SkinnedMesh;
        primaryMat = mesh.material;
      }
    });
    root.add(model);

    // v13 LOD：LOD1 低模网格（8.5k 三角形）挂在 LOD0 网格下，绑定同一个 Skeleton；远距离（>280 m）时只显示低模
    const lodLow: THREE.SkinnedMesh[] = [];
    if (this.lowGeo && primary && primaryMat) {
      const p = primary as THREE.SkinnedMesh;
      const low = new THREE.SkinnedMesh(this.lowGeo, primaryMat as THREE.Material);
      low.name = 'SoldierLod1';
      low.frustumCulled = false;
      low.castShadow = this.unitShadows;
      low.receiveShadow = this.unitShadows;
      low.visible = false;
      p.add(low);
      low.bind(p.skeleton, p.bindMatrix);
      lodLow.push(low);
    }

    const hips =
      model.getObjectByName('mixamorig:Hips') ??
      model.getObjectByName('mixamorigHips') ??
      model.getObjectByName('Hips') ??
      null;
    const rightHand =
      model.getObjectByName('mixamorig:RightHand') ??
      model.getObjectByName('mixamorigRightHand') ??
      model.getObjectByName('RightHand') ??
      null;
    const rifle = this.rifle.clone(true);
    if (rightHand) rightHand.add(rifle);
    const hipsRest = { x: hips ? hips.position.x : 0, z: hips ? hips.position.z : 0 };
    const mixer = new THREE.AnimationMixer(model);
    const actions: Record<string, THREE.AnimationAction> = {};
    for (const [name, clip] of this.clipMap) {
      const act = mixer.clipAction(clip);
      act.enabled = true;
      if (name === 'Death' || name === 'Fire') {
        act.setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = name === 'Death';
      } else {
        act.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[name] = act;
    }
    const yaw = Math.atan2(this.waveStartPos.x - pos.x, this.waveStartPos.z - pos.z);
    this.scene.add(root);
    const s: Soldier = {
      id: this.nextId++,
      squad,
      slot,
      root,
      model,
      mixer,
      actions,
      current: '',
      pos: pos.clone(),
      yaw,
      hp: 2,
      alive: true,
      state: 'advance',
      engageDist,
      approachDir: new THREE.Vector3(approachX, 0, approachZ).normalize(),
      flankOffset: new THREE.Vector3((slot - 1) * 7 + (this.rnd() - 0.5) * 3, 0, (this.rnd() - 0.5) * 6),
      fireCooldown: 1.2 + this.rnd() * 2.2,
      fireAnimTimer: 0,
      burstLeft: 0,
      burstTimer: 0,
      deadTimer: 0,
      speed: 3.9 + this.rnd() * 1.1,
      hips,
      rightHand,
      rifle,
      hipsRest,
      aimTime: 0,
      lodHigh,
      lodLow,
      lodLevel: 0,
    };
    root.rotation.y = yaw;
    this.play(s, 'Run', 0, 1.08);
    return s;
  }

  private play(s: Soldier, name: string, fade = 0.22, timeScale = 1): void {
    if (s.current === name) {
      const a = s.actions[name];
      if (a) a.timeScale = timeScale;
      return;
    }
    const next = s.actions[name];
    if (!next) return;
    const prev = s.current ? s.actions[s.current] : null;
    next.reset();
    next.timeScale = timeScale;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) {
      prev.fadeOut(fade);
      next.fadeIn(fade);
    }
    s.current = name;
  }

  private chestWorld(s: Soldier, out: THREE.Vector3): THREE.Vector3 {
    return out.set(s.pos.x, s.pos.y + 1.25, s.pos.z);
  }

  /** RCWS 自动索敌：射程内最近的存活步兵 */
  pickRcwsTarget(tankPos: THREE.Vector3, range = RCWS_RANGE): Soldier | null {
    let best: Soldier | null = null;
    let bestD = range;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const d = Math.hypot(s.pos.x - tankPos.x, s.pos.z - tankPos.z);
      if (d <= bestD) {
        bestD = d;
        best = s;
      }
    }
    this.targetId = best ? best.id : null;
    return best;
  }

  getById(id: number): Soldier | null {
    return this.soldiers.find((s) => s.id === id) ?? null;
  }

  getChestWorld(s: Soldier): THREE.Vector3 {
    return this.chestWorld(s, new THREE.Vector3());
  }

  /** 对步兵造成伤害；返回是否击杀 */
  damage(s: Soldier, dmg: number, kind: 'rcws' | 'mg' | 'main' | 'blast'): boolean {
    if (!s.alive) return false;
    s.hp -= dmg;
    const chest = this.chestWorld(s, new THREE.Vector3());
    if (s.hp > 0) {
      this.effects.sparkBurst(chest, 0xff8a5a, 3);
      return false;
    }
    this.kill(s, kind, chest);
    return true;
  }

  private kill(s: Soldier, kind: string, hitPos: THREE.Vector3): void {
    if (!s.alive) return;
    s.alive = false;
    s.state = 'dead';
    s.hp = 0;
    s.deadTimer = 16;
    s.burstLeft = 0;
    this.kills++;
    this.lastKillKind = kind;
    this.play(s, 'Death', 0.06, 1.0);
    const a = s.actions['Death'];
    if (a) a.timeScale = kind === 'main' || kind === 'blast' ? 1.35 : 1.0;
    this.effects.sparkBurst(hitPos, 0xff9a5a, kind === 'rcws' || kind === 'mg' ? 5 : 8);
    const dust = this.chestWorld(s, new THREE.Vector3());
    this.effects.dust(dust, new THREE.Vector3((Math.random() - 0.5) * 1.5, 1.2, (Math.random() - 0.5) * 1.5), 0.55);
    if (this.targetId === s.id) this.targetId = null;
  }

  /** 主炮爆炸范围杀伤 */
  damageAt(pos: THREE.Vector3, radius: number): number {
    let killed = 0;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const d = Math.hypot(s.pos.x - pos.x, s.pos.z - pos.z);
      if (d <= radius) {
        const dmg = d < radius * 0.45 ? 10 : d < radius * 0.75 ? 4 : 2;
        if (this.damage(s, dmg, 'blast')) killed++;
      }
    }
    return killed;
  }

  /** 手动机枪（V）：沿炮口指向的锥形范围命中最近步兵 */
  mgConeHit(origin: THREE.Vector3, dir: THREE.Vector3, range = RCWS_RANGE): Soldier | null {
    const d = dir.clone().normalize();
    let best: Soldier | null = null;
    let bestDot = Math.cos((3.2 * Math.PI) / 180);
    const tmp = new THREE.Vector3();
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      tmp.set(s.pos.x - origin.x, 1.25 - origin.y, s.pos.z - origin.z);
      const dist = tmp.length();
      if (dist > range || dist < 2) continue;
      const dot = tmp.normalize().dot(d);
      if (dot > bestDot) {
        bestDot = dot;
        best = s;
      }
    }
    return best;
  }

  /** 每帧更新；camera 可为相机（启用视锥显隐）或旧接口相机位置 Vector3 */
  update(dt: number, tank: TankRig, camera: THREE.Camera | THREE.Vector3): void {
    this.frameIdx++;
    const tankPos = tank.root.position;
    // 波次清空后随机重生
    if (this.aliveCount === 0) {
      if (this.respawnTimer <= 0) this.respawnTimer = 7.0;
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.spawnWave(tankPos, tank.yaw);
      }
    }
    const tmpChest = this.tmpChest;
    const tmpMuzzle = this.tmpMuzzle;
    const tmpTarget = this.tmpTarget;
    const tmpDir = this.tmpDir;
    const cam = (camera as THREE.Camera).isCamera
      ? (camera as THREE.Camera)
      : (camera as THREE.Camera | null);
    let haveFrustum = false;
    if (cam && cam.projectionMatrix) {
      cam.updateMatrixWorld();
      _projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      haveFrustum = true;
    }

    for (const s of this.soldiers) {
      // 死亡：播放倒地动作，计时后隐藏（隐藏后彻底停止骨骼/动画更新），等待波次重生时清理
      if (!s.alive) {
        if (!s.root.visible) continue;
        s.mixer.update(dt);
        if (s.hips) {
          s.hips.position.x = s.hipsRest.x;
          s.hips.position.z = s.hipsRest.z;
        }
        s.deadTimer -= dt;
        if (s.deadTimer <= 0) s.root.visible = false;
        continue;
      }

      // 整组视锥剔除：屏幕外士兵不渲染、不更新骨骼动画/步枪姿态（AI 逻辑仍照常推进）
      let visible = true;
      if (haveFrustum) {
        _sphere.center.set(s.pos.x, s.pos.y + 1.1, s.pos.z);
        _sphere.radius = 3.4;
        visible = _frustum.intersectsSphere(_sphere);
      }
      s.root.visible = visible;

      const dx = tankPos.x - s.pos.x;
      const dz = tankPos.z - s.pos.z;
      const dist = Math.hypot(dx, dz);
      // v13 LOD：远距离切换 LOD1 低模（8.5k 三角形，阈值 280 m ±12% 迟滞）；低模绑定同一 Skeleton，骨骼动画照常驱动
      if (s.lodLow.length > 0) {
        const cur = s.lodLevel;
        const beyond = cur === 0 ? dist > SOLDIER_LOD1_DIST * (1 + SOLDIER_LOD_HYST) : dist > SOLDIER_LOD1_DIST * (1 - SOLDIER_LOD_HYST);
        const want: 0 | 1 = this.lodEnabled && beyond ? 1 : 0;
        if (want !== cur) {
          s.lodLevel = want;
          for (const m of s.lodHigh) m.visible = want === 0;
          for (const m of s.lodLow) m.visible = want === 1;
        }
      }
      const dirToTankX = dx / Math.max(dist, 1e-4);
      const dirToTankZ = dz / Math.max(dist, 1e-4);

      if (s.state === 'advance') {
        // 目标：围绕坦克、沿各自接近方向在 engageDist 处展开
        const gx = tankPos.x - s.approachDir.x * s.engageDist + s.flankOffset.x;
        const gz = tankPos.z - s.approachDir.z * s.engageDist + s.flankOffset.z;
        const tx = gx - s.pos.x;
        const tz = gz - s.pos.z;
        const td = Math.hypot(tx, tz);
        if (dist <= s.engageDist + 12 || td < 6) {
          s.state = 'engage';
          s.aimTime = 0.35 + this.rnd() * 0.5;
          this.play(s, 'Aim', 0.28, 1.0);
        } else {
          const sp = dist > s.engageDist + 60 ? s.speed : s.speed * 0.45;
          const ux = tx / Math.max(td, 1e-4);
          const uz = tz / Math.max(td, 1e-4);
          s.pos.x += ux * sp * dt;
          s.pos.z += uz * sp * dt;
          const wantYaw = Math.atan2(ux, uz);
          s.yaw += shortestAngle(wantYaw - s.yaw) * Math.min(1, dt * 5.0);
          const anim = sp > 2.6 ? 'Run' : 'Walk';
          this.play(s, anim, 0.25, anim === 'Run' ? clamp(sp / 4.4, 0.85, 1.25) : 1.0);
        }
      } else if (s.state === 'engage') {
        // 面向坦克，瞄准 + 点射
        const wantYaw = Math.atan2(dx, dz);
        s.yaw += shortestAngle(wantYaw - s.yaw) * Math.min(1, dt * 5.5);
        if (s.aimTime > 0) {
          s.aimTime -= dt;
        } else if (s.fireAnimTimer > 0) {
          s.fireAnimTimer -= dt;
          if (s.fireAnimTimer <= 0) this.play(s, 'Aim', 0.3, 1.0);
        } else {
          s.fireCooldown -= dt;
          if (s.fireCooldown <= 0) {
            s.fireCooldown = 2.4 + this.rnd() * 2.2;
            s.burstLeft = 3;
            s.burstTimer = 0;
            s.fireAnimTimer = 1.02;
            this.play(s, 'Fire', 0.08, 1.0);
          }
        }
        if (s.burstLeft > 0) {
          s.burstTimer -= dt;
          if (s.burstTimer <= 0) {
            s.burstTimer = 0.115;
            s.burstLeft--;
            this.chestWorld(s, tmpChest);
            tmpMuzzle.set(s.pos.x + Math.sin(s.yaw) * 0.55, s.pos.y + 1.48, s.pos.z + Math.cos(s.yaw) * 0.55);
            tmpTarget.set(tankPos.x, tankPos.y + 1.55, tankPos.z);
            tmpDir.copy(tmpTarget).sub(tmpMuzzle).normalize();
            const spread = 0.012 + (dist > 100 ? (dist - 100) * 0.0006 : 0);
            tmpDir.x += (this.rnd() - 0.5) * spread * 2;
            tmpDir.y += (this.rnd() - 0.5) * spread * 1.4 + 0.004;
            tmpDir.z += (this.rnd() - 0.5) * spread * 2;
            tmpDir.normalize();
            this.effects.spawnMgTracer(tmpMuzzle, tmpDir, {
              color: 0xff6a3a,
              speed: 330,
              life: Math.min(1.1, dist / 330 + 0.12),
              scale: 0.55,
              flash: s.burstLeft % 2 === 0,
            });
            sound.play('rifle', {
              gain: 0.55,
              rate: 0.94 + this.rnd() * 0.12,
              distance: tmpMuzzle.distanceTo(
                (camera as THREE.Vector3).isVector3 ? (camera as THREE.Vector3) : (camera as THREE.Camera).position
              ),
            });
            // 命中率：距离越近命中越高，对玩家造成少量装甲损伤
            const p = clamp(0.22 - dist / 1400, 0.04, 0.2);
            if (this.rnd() < p) {
              this.callbacks.onPlayerDamage(0.7, tmpMuzzle.clone());
            }
          }
        }
      }

      const gy = groundAt(s.pos.x, s.pos.z);
      s.pos.y = gy;
      s.root.position.set(s.pos.x, gy, s.pos.z);
      s.root.rotation.y = s.yaw;
      if (visible) {
        // 远距离（>170m）动画/持枪姿态每 2 帧更新一次（屏幕占高 <25px，肉眼无差异）
        const far = dist > 170;
        if (!(far && (this.frameIdx & 1) === 1)) {
          s.mixer.update(dt);
          // 去除 Mixamo 根运动水平位移（原地动画 + 代码位移）
          if (s.hips) {
            s.hips.position.x = s.hipsRest.x;
            s.hips.position.z = s.hipsRest.z;
          }
          this.poseRifle(s, tankPos);
        }
      }
    }
  }

  /**
   * 让步枪始终“握在右手、枪口指向角色前方/瞄准目标”（不受手部骨骼局部轴向影响）。
   * 步枪自身以 cm 建模，挂在 scale 0.01 的骨架下自动换算为米。
   */
  private poseRifle(s: Soldier, tankPos: THREE.Vector3): void {
    if (!s.rightHand) return;
    s.root.updateMatrixWorld(true);
    const hp = s.rightHand.getWorldPosition(_prHp);
    if (s.state === 'engage') {
      _prAim.set(tankPos.x - hp.x, tankPos.y + 1.5 - hp.y, tankPos.z - hp.z).normalize();
    } else {
      // 行进间持枪：枪口指向斜前下方约 8°
      _prAim.set(Math.sin(s.yaw), -0.09, Math.cos(s.yaw)).normalize();
    }
    const zAxis = _prZ.copy(_prAim).normalize();
    const xAxis = _prX.crossVectors(_prUp, zAxis);
    if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0);
    xAxis.normalize();
    const yAxis = _prY.crossVectors(zAxis, xAxis).normalize();
    _prM.makeBasis(xAxis, yAxis, zAxis);
    const qWorld = _prQ.setFromRotationMatrix(_prM);
    // 右手握住握把：枪身原点（机匣中心）相对手部 = 枪管方向前 12cm + 上方 7cm
    const originWorld = _prOrigin.copy(hp).addScaledVector(zAxis, 0.12).addScaledVector(yAxis, 0.07).addScaledVector(xAxis, -0.02);
    const hq = s.rightHand.getWorldQuaternion(_prHq).invert();
    s.rifle.quaternion.copy(hq.multiply(qWorld));
    const localPos = s.rightHand.worldToLocal(originWorld);
    s.rifle.position.copy(localPos);
  }

  private clearAll(): void {
    for (const s of this.soldiers) {
      this.scene.remove(s.root);
      s.mixer.stopAllAction();
      s.mixer.uncacheRoot(s.model);
    }
    this.soldiers.length = 0;
    this.targetId = null;
  }

  /** v11 光影：统一开关全部步兵（含已阵亡待淡出者）网格的阴影投射 / 接收 */
  setUnitShadows(on: boolean): void {
    this.unitShadows = on;
    for (const s of this.soldiers) {
      s.model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        // v13 LOD：LOD1 低模永不进阴影通道
        if (mesh.name === 'SoldierLod1') return;
        const mat = mesh.material as THREE.Material | THREE.Material[] | null;
        if (Array.isArray(mat) ? mat.some((m) => m && m.transparent) : !!mat && mat.transparent) return;
        mesh.castShadow = on;
        mesh.receiveShadow = on;
      });
    }
  }

  /** 鼠标指向拾取：存活步兵的瞄准包围球（地面中心 x,z、球心高度 y、半径 r） */
  getAimTargets(): Array<{ x: number; z: number; y: number; r: number }> {
    const out: Array<{ x: number; z: number; y: number; r: number }> = [];
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      out.push({ x: s.pos.x, z: s.pos.z, y: s.pos.y + 0.95, r: 1.05 });
    }
    return out;
  }

  debug(tankPos: THREE.Vector3): SoldiersDebug {
    let lodLow = 0;
    let lodHigh = 0;
    const list = this.soldiers.map((s) => {
      if (s.alive) {
        if (s.lodLevel === 1) lodLow++;
        else lodHigh++;
      }
      return {
        id: s.id,
        squad: s.squad,
        state: s.state,
        pos: [Number(s.pos.x.toFixed(1)), Number(s.pos.y.toFixed(2)), Number(s.pos.z.toFixed(1))],
        dist: Number(Math.hypot(s.pos.x - tankPos.x, s.pos.z - tankPos.z).toFixed(1)),
        hp: s.hp,
        anim: s.current,
        lod: s.lodLevel,
      };
    });
    return {
      wave: this.wave,
      alive: this.aliveCount,
      total: this.soldiers.length,
      kills: this.kills,
      targetId: this.targetId,
      respawnIn: this.aliveCount === 0 ? Number(Math.max(0, this.respawnTimer).toFixed(1)) : 0,
      lodLow,
      lodHigh,
      list,
    };
  }

  /** 强制清除当前波次（测试/重置用） */
  forceKillAll(kind = 'test'): void {
    for (const s of this.soldiers) {
      if (s.alive) this.kill(s, kind, this.chestWorld(s, new THREE.Vector3()));
    }
  }

  get lastKill(): string {
    return this.lastKillKind;
  }
}