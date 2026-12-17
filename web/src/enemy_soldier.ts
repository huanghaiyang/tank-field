import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { sound } from './audio';
import type { Effects } from './effects';
import type { TankRig } from './tank';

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
}

export interface SoldiersDebug {
  wave: number;
  alive: number;
  total: number;
  kills: number;
  targetId: number | null;
  respawnIn: number;
  list: Array<{ id: number; squad: number; state: string; pos: number[]; dist: number; hp: number; anim: string }>;
}

export interface SoldierCallbacks {
  onPlayerDamage: (dmg: number, from: THREE.Vector3) => void;
}

const WAVE_COUNT = 9;
const RCWS_RANGE = 520;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** 手持步枪道具（单位：cm，挂到手部骨骼会随根缩放 0.01 → 米） */
function makeRifle(): THREE.Group {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x16191c, roughness: 0.5, metalness: 0.65 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x22261f, roughness: 0.85, metalness: 0.05 });
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(5.5, 7.5, 44), metal);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 52, 8), metal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 1.6, 44);
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(6, 6.5, 30), polymer);
  handguard.position.set(0, 0.8, 30);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(5, 10, 18), polymer);
  stock.position.set(0, -1.5, -30);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(4.5, 15, 9), metal);
  mag.position.set(0, -10, 3);
  mag.rotation.x = 0.22;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(4.5, 11, 7), polymer);
  grip.position.set(0, -8, -12);
  grip.rotation.x = -0.28;
  const sight = new THREE.Mesh(new THREE.BoxGeometry(3, 4.5, 12), metal);
  sight.position.set(0, 6.4, 4);
  for (const m of [receiver, barrel, handguard, stock, mag, grip, sight]) {
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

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
        const soldier = this.createSoldier(sq, sl, new THREE.Vector3(px, 0, pz), engageDist, dx, dz);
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
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      // 保留 GLB 自带的 2K PBR 材质（基色/金属粗糙度/法线贴图），仅开启阴影
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
    });
    root.add(model);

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
    return out.set(s.pos.x, 1.25, s.pos.z);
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

  /** 每帧更新 */
  update(dt: number, tank: TankRig, cameraPos: THREE.Vector3): void {
    const tankPos = tank.root.position;
    // 波次清空后随机重生
    if (this.aliveCount === 0) {
      if (this.respawnTimer <= 0) this.respawnTimer = 7.0;
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.spawnWave(tankPos, tank.yaw);
      }
    }
    const tmpChest = new THREE.Vector3();
    const tmpMuzzle = new THREE.Vector3();
    const tmpTarget = new THREE.Vector3();
    const tmpDir = new THREE.Vector3();

    for (const s of this.soldiers) {
      // 死亡：播放倒地动作，计时后隐藏，等待波次重生时清理
      if (!s.alive) {
        s.mixer.update(dt);
        if (s.hips) {
          s.hips.position.x = s.hipsRest.x;
          s.hips.position.z = s.hipsRest.z;
        }
        s.deadTimer -= dt;
        if (s.deadTimer <= 0) s.root.visible = false;
        continue;
      }

      const dx = tankPos.x - s.pos.x;
      const dz = tankPos.z - s.pos.z;
      const dist = Math.hypot(dx, dz);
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
            tmpMuzzle.set(s.pos.x + Math.sin(s.yaw) * 0.55, 1.48, s.pos.z + Math.cos(s.yaw) * 0.55);
            tmpTarget.set(tankPos.x, 1.55, tankPos.z);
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
              distance: tmpMuzzle.distanceTo(cameraPos),
            });
            // 命中率：距离越近命中越高，对玩家造成少量装甲损伤
            const p = clamp(0.22 - dist / 1400, 0.04, 0.2);
            if (this.rnd() < p) {
              this.callbacks.onPlayerDamage(0.7, tmpMuzzle.clone());
            }
          }
        }
      }

      s.root.position.set(s.pos.x, 0, s.pos.z);
      s.root.rotation.y = s.yaw;
      s.mixer.update(dt);
      // 去除 Mixamo 根运动水平位移（原地动画 + 代码位移）
      if (s.hips) {
        s.hips.position.x = s.hipsRest.x;
        s.hips.position.z = s.hipsRest.z;
      }
      this.poseRifle(s, tankPos);
    }
  }

  /**
   * 让步枪始终“握在右手、枪口指向角色前方/瞄准目标”（不受手部骨骼局部轴向影响）。
   * 步枪自身以 cm 建模，挂在 scale 0.01 的骨架下自动换算为米。
   */
  private poseRifle(s: Soldier, tankPos: THREE.Vector3): void {
    if (!s.rightHand) return;
    s.root.updateMatrixWorld(true);
    const hp = s.rightHand.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw));
    const up = new THREE.Vector3(0, 1, 0);
    let aimDir: THREE.Vector3;
    if (s.state === 'engage') {
      aimDir = new THREE.Vector3(tankPos.x - hp.x, 1.5 - hp.y, tankPos.z - hp.z).normalize();
    } else {
      // 行进间持枪：枪口指向斜前下方约 8°
      aimDir = fwd.clone();
      aimDir.y = -0.09;
      aimDir.normalize();
    }
    const zAxis = aimDir.clone().normalize();
    let xAxis = new THREE.Vector3().crossVectors(up, zAxis);
    if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0);
    xAxis.normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
    const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    const qWorld = new THREE.Quaternion().setFromRotationMatrix(m);
    // 右手握住握把：枪身原点（机匣中心）相对手部 = 枪管方向前 12cm + 上方 7cm
    const originWorld = hp.clone().addScaledVector(zAxis, 0.12).addScaledVector(yAxis, 0.07).addScaledVector(xAxis, -0.02);
    const hq = s.rightHand.getWorldQuaternion(new THREE.Quaternion()).invert();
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

  debug(tankPos: THREE.Vector3): SoldiersDebug {
    const list = this.soldiers.map((s) => ({
      id: s.id,
      squad: s.squad,
      state: s.state,
      pos: [Number(s.pos.x.toFixed(1)), 0, Number(s.pos.z.toFixed(1))],
      dist: Number(Math.hypot(s.pos.x - tankPos.x, s.pos.z - tankPos.z).toFixed(1)),
      hp: s.hp,
      anim: s.current,
    }));
    return {
      wave: this.wave,
      alive: this.aliveCount,
      total: this.soldiers.length,
      kills: this.kills,
      targetId: this.targetId,
      respawnIn: this.aliveCount === 0 ? Number(Math.max(0, this.respawnTimer).toFixed(1)) : 0,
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