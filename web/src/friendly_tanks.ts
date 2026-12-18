// ---------------------------------------------------------------------------
// v12：友军装甲群（10 辆 ARK-9）—— 楔形队形「集团冲锋」
//   · 虚拟锚点（anchor）以 8.2 m/s 朝敌坦群质心推进；每辆车按楔形槽位相对锚点机动（转向 + 油门 + 到达减速）
//   · 每辆车独立索敌（最近存活敌坦）：用敌坦跟踪速度做提前量 → 炮塔/火炮自动指向 → 炮口对齐后按实际炮口位姿
//     调用本地火控 solveFire（240 Hz 欧拉 + 二次阻力弹道）发射 → 弹着点调用 enemyTanks.damageAt 结算
//   · 青白识别涂装（克隆材质替换 Emission_Cyan 为高亮青色），血条不显示；不投射阴影（10 辆 × 合批网格的阴影通道开销过高）
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { TankRig, type DriveInput } from './tank';
import { sound } from './audio';
import type { Effects } from './effects';
import { solveFire } from './api';
import { groundAt } from './terrain';
import type { EnemyTanks } from './enemy_tanks';
import type { TankLodTemplate } from './tank_lod';

export const FRIENDLY_COUNT = 10;
/** 冲锋速度（m/s）：22 m/s 过高，取 8.2 m/s ≈ 29.5 km/h（比敌坦 advance 0.72×6.2=4.46 m/s 更快，能形成追击态势） */
const CHARGE_SPEED = 8.2;
/** 锚点距最近敌坦 ≤ 该距离则停止推进（保持在敌坦 hold 圈 345 m 之外 ⇒ 170 m 时已与敌交火） */
const STOP_DIST = 165;
const ENEMY_LEAD = 0.8;

/** 楔形槽位：[横向偏移（+左, m）, 纵深偏移（+后, m）] —— 领队居中靠前，两翼展开，后续梯队跟进 */
const SLOTS: Array<[number, number]> = [
  [0, 0], [-8, 5], [8, 5], [-16, 10], [16, 10], [-24, 15], [24, 15], [-8, 22], [8, 22], [0, 28],
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

interface FriendlyUnit {
  id: number;
  name: string;
  rig: TankRig;
  slotX: number;
  slotBack: number;
  cooldown: number;
  shots: number;
  hits: number;
  targetId: number;
  dist: number;
}

interface EnemyTrack {
  x: number;
  z: number;
  vx: number;
  vz: number;
  seen: number;
}

export interface FriendlyCallbacks {
  onHit?: (hit: { killed: boolean; dmg: number }, impact: THREE.Vector3) => void;
}

export class FriendlyTanks {
  private scene: THREE.Scene;
  private source: THREE.Object3D;
  private effects: Effects;
  private enemyTanks: EnemyTanks | null;
  private callbacks: FriendlyCallbacks;
  private materialMap = new Map<string, THREE.Material>();
  /** v13：LOD 模板（LOD1 中模 / LOD2 远模几何与基础材质），随 TankRig 一起构建 */
  private lodTemplate: TankLodTemplate | null;
  /** 首次部署时由玩家车体克隆并合并出的 simple 模板；后续车辆/重部署都克隆它（共享合并后的 BufferGeometry，不再重复合并） */
  private template: THREE.Object3D | null = null;
  private units: FriendlyUnit[] = [];
  private anchor = new THREE.Vector3();
  private dirX = 0;
  private dirZ = 1;
  private advance = 0;
  private charging = false;
  private tracks = new Map<number, EnemyTrack>();
  private lastDt = 0.016;
  private tmp = new THREE.Vector3();

  constructor(scene: THREE.Scene, sourceTank: THREE.Object3D, effects: Effects, enemyTanks: EnemyTanks | null, callbacks: FriendlyCallbacks = {}, lodTemplate: TankLodTemplate | null = null) {
    this.scene = scene;
    this.source = sourceTank;
    this.effects = effects;
    this.enemyTanks = enemyTanks;
    this.callbacks = callbacks;
    this.lodTemplate = lodTemplate;
  }

  private allyMaterial(old: THREE.Material): THREE.Material {
    const key = old.uuid;
    const hit = this.materialMap.get(key);
    if (hit) return hit;
    const m = old.clone() as THREE.MeshStandardMaterial;
    const nm = old.name || '';
    if (nm.includes('Emission_Cyan')) {
      m.color = new THREE.Color(0x0a2230);
      m.emissive = new THREE.Color(0x35dcff);
      m.emissiveIntensity = 3.0;
    } else if (nm.includes('Emission_Orange')) {
      m.emissive = new THREE.Color(0x35dcff);
      m.emissiveIntensity = 2.6;
    } else if (nm.includes('Glass')) {
      m.color = new THREE.Color(0x0d1c22);
    } else {
      // 青白冷调：在保留 PBR 贴图（法线 / 粗糙度 / 划痕 / 泥土）的前提下整体偏冷
      m.color = new THREE.Color(0.74, 0.86, 0.95);
    }
    m.name = `${nm}_Ally`;
    this.materialMap.set(key, m);
    return m;
  }

  /** 初始部署：玩家出生点前方 40 m 处为锚点，10 辆车按楔形槽位展开 */
  deploy(playerPos: THREE.Vector3, playerYaw: number): void {
    for (const u of this.units) this.scene.remove(u.rig.root);
    this.units.length = 0;
    this.tracks.clear();
    this.dirX = Math.sin(playerYaw);
    this.dirZ = Math.cos(playerYaw);
    this.anchor.set(playerPos.x + this.dirX * 40, 0, playerPos.z + this.dirZ * 40);
    this.advance = 0;
    this.charging = false;

    for (let i = 0; i < FRIENDLY_COUNT; i++) {
      const [slotX, slotBack] = SLOTS[i % SLOTS.length];
      const nodes = new Map<string, THREE.Object3D>();
      let rig: TankRig;
      if (!this.template) {
        // 第 0 辆：克隆玩家车体 → 换友军涂装 → 合并成 simple 模板（此辆车同时就是模板本体）
        const clone = this.source.clone(true);
        clone.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const old = mesh.material as THREE.Material;
          mesh.material = this.allyMaterial(old);
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        });
        clone.traverse((o) => {
          if (o.name) nodes.set(o.name, o);
        });
        rig = new TankRig(nodes, { simple: true, lod: this.lodTemplate, mapLodMaterial: (m) => this.allyMaterial(m) });
        this.template = rig.root;
      } else {
        // 其余 9 辆（及之后每次重部署）：克隆已合并的模板子树 → preMerged（不再重复合并，几何/材质共享；LOD 组随子树一起克隆）
        const clone = this.template.clone(true);
        clone.traverse((o) => {
          if (o.name) nodes.set(o.name, o);
        });
        rig = new TankRig(nodes, { simple: true, preMerged: true, lod: this.lodTemplate });
      }
      const px = this.anchor.x + this.dirZ * slotX - this.dirX * slotBack;
      const pz = this.anchor.z - this.dirX * slotX - this.dirZ * slotBack;
      rig.pos.set(px, groundAt(px, pz), pz);
      rig.yaw = playerYaw;
      rig.root.position.copy(rig.pos);
      rig.root.rotation.y = rig.yaw;
      rig.mouseAimEnabled = false;
      rig.aimPoint.set(px + this.dirX * 300, groundAt(px + this.dirX * 300, pz + this.dirZ * 300) + 1.2, pz + this.dirZ * 300);
      rig.syncWorld();
      this.scene.add(rig.root);
      this.units.push({
        id: i,
        name: `友军 ${String(i + 1).padStart(2, '0')}`,
        rig,
        slotX,
        slotBack,
        cooldown: 2.4 + i * 0.65 + Math.random() * 1.6,
        shots: 0,
        hits: 0,
        targetId: -1,
        dist: 0,
      });
    }
  }

  get count(): number {
    return this.units.length;
  }

  update(dt: number, playerTank: TankRig, cameraPos?: THREE.Vector3, lodEnabled = true, lodZoom = 1): void {
    if (this.units.length === 0 || !this.enemyTanks) return;
    this.lastDt = dt;
    const lodCam = cameraPos ?? playerTank.root.position;
    const dbg = this.enemyTanks.debug();
    const enemies = dbg.list.filter((e) => e.state !== 'dead');

    // ---- 敌坦速度跟踪（用于提前量）：逐帧差分 + 指数平滑 ----
    const seenIds = new Set<number>();
    for (const e of enemies) {
      seenIds.add(e.id);
      const tr = this.tracks.get(e.id);
      if (tr) {
        const vx = (e.pos[0] - tr.x) / dt;
        const vz = (e.pos[2] - tr.z) / dt;
        const k = Math.min(1, dt * 6);
        tr.vx += (vx - tr.vx) * k;
        tr.vz += (vz - tr.vz) * k;
        tr.x = e.pos[0];
        tr.z = e.pos[2];
        tr.seen += dt;
      } else {
        this.tracks.set(e.id, { x: e.pos[0], z: e.pos[2], vx: 0, vz: 0, seen: 0 });
      }
    }
    for (const id of Array.from(this.tracks.keys())) if (!seenIds.has(id)) this.tracks.delete(id);

    // ---- 冲锋方向：朝敌坦群质心（转向平滑），无敌坦时沿玩家车头 ----
    let near = Infinity;
    if (enemies.length > 0) {
      let cx = 0, cz = 0;
      for (const e of enemies) {
        cx += e.pos[0];
        cz += e.pos[2];
        const d = Math.hypot(e.pos[0] - this.anchor.x, e.pos[2] - this.anchor.z);
        if (d < near) near = d;
      }
      cx /= enemies.length;
      cz /= enemies.length;
      const dx = cx - this.anchor.x;
      const dz = cz - this.anchor.z;
      const l = Math.hypot(dx, dz);
      if (l > 1) {
        const k = Math.min(1, dt * 0.5);
        this.dirX += (dx / l - this.dirX) * k;
        this.dirZ += (dz / l - this.dirZ) * k;
        const nl = Math.hypot(this.dirX, this.dirZ) || 1;
        this.dirX /= nl;
        this.dirZ /= nl;
      }
    } else {
      this.dirX = Math.sin(playerTank.yaw);
      this.dirZ = Math.cos(playerTank.yaw);
    }

    // ---- 锚点推进：距最近敌坦 > STOP_DIST 时以 CHARGE_SPEED 前进 ----
    this.charging = enemies.length > 0 && near > STOP_DIST;
    if (this.charging) {
      this.anchor.x += this.dirX * CHARGE_SPEED * dt;
      this.anchor.z += this.dirZ * CHARGE_SPEED * dt;
      this.advance += CHARGE_SPEED * dt;
    }

    const fx = this.dirX, fz = this.dirZ; // forward
    for (const u of this.units) {
      const rig = u.rig;
      rig.bounds = playerTank.bounds;
      const tx = this.anchor.x + fz * u.slotX - fx * u.slotBack;
      const tz = this.anchor.z - fx * u.slotX - fz * u.slotBack;
      const dx = tx - rig.pos.x;
      const dz = tz - rig.pos.z;
      const distSlot = Math.hypot(dx, dz);
      const wantYaw = Math.atan2(dx, dz);
      const err = shortestAngle(wantYaw - rig.yaw);
      const steer = clamp(-err * 2.0, -1, 1);
      let throttle = distSlot < 6 ? 0 : Math.abs(err) > 0.9 ? 0.24 : 0.94;
      if (this.charging && distSlot < 26) throttle = Math.max(throttle, 0.86);
      const input: DriveInput = { throttle, steer, manualTurret: 0, manualElev: 0 };

      // ---- 索敌：最近存活敌坦（≤ 820 m） ----
      let best: (typeof enemies)[number] | null = null;
      let bd = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(e.pos[0] - rig.pos.x, e.pos[2] - rig.pos.z);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      let lx = 0, lz = 0, ly = 0, hasTarget = false;
      if (best && bd < 820) {
        hasTarget = true;
        const tr = this.tracks.get(best.id);
        const tof = bd / 260;
        lx = best.pos[0] + (tr ? tr.vx * tof * ENEMY_LEAD : 0);
        lz = best.pos[2] + (tr ? tr.vz * tof * ENEMY_LEAD : 0);
        ly = groundAt(lx, lz) + 1.15;
        rig.mouseAimEnabled = false;
        rig.aimPoint.set(lx, ly, lz);
        u.targetId = best.id;
        u.dist = bd;
      } else {
        // 无目标：炮塔回到车头前方
        rig.mouseAimEnabled = false;
        const ax = rig.pos.x + Math.sin(rig.yaw) * 300;
        const az = rig.pos.z + Math.cos(rig.yaw) * 300;
        rig.aimPoint.set(ax, groundAt(ax, az) + 1.2, az);
        u.targetId = -1;
        u.dist = 0;
      }

      rig.update(dt, input);
      rig.syncWorld();
      // v13 LOD：按相机距离切换 L0 / LOD1 / LOD2（模拟冻结时也会执行，便于探针验证）
      rig.updateLod(lodCam, lodEnabled, lodZoom);
      u.cooldown -= dt;

      // ---- 开火：炮口对齐 + 装填完毕 + 射程内 ----
      if (best && hasTarget && u.cooldown <= 0 && bd > 40 && bd < 800) {
        const m = rig.getMuzzle();
        const want = this.tmp.set(lx - m.origin.x, ly - m.origin.y, lz - m.origin.z).normalize();
        const ang = Math.acos(clamp(m.dir.dot(want), -1, 1));
        if (ang < 0.032) {
          this.fire(u, m, bd, cameraPos);
          u.cooldown = 5.6 + Math.random() * 2.8;
        }
      }
    }
  }

  private fire(u: FriendlyUnit, m: { origin: THREE.Vector3; dir: THREE.Vector3 }, dist: number, cameraPos?: THREE.Vector3): void {
    const origin: [number, number, number] = [m.origin.x, m.origin.y, m.origin.z];
    const dir: [number, number, number] = [m.dir.x, m.dir.y, m.dir.z];
    const sol = solveFire({ origin, dir, muzzle_velocity: 260 });
    if (!sol.ok) return;
    u.rig.triggerRecoil();
    u.shots++;
    this.effects.spawnMgTracer(m.origin.clone().addScaledVector(m.dir, 0.35), m.dir, {
      color: 0xffc27a,
      speed: 60,
      life: 0.2,
      scale: 2.4,
      flash: true,
    });
    sound.play('enemyCannon', { gain: 0.5, rate: 1.04 + Math.random() * 0.08, distance: cameraPos ? m.origin.distanceTo(cameraPos) : dist });
    this.effects.spawnShot(sol, {
      kind: 'player',
      autoExplode: true,
      noShake: true,
      onImpact: (impact) => {
        const r = this.enemyTanks?.damageAt(impact, 11, 44);
        if (r && r.hit) {
          u.hits++;
          this.callbacks.onHit?.({ killed: r.killed, dmg: r.dmg }, impact);
        }
      },
    });
  }

  /** v13：友军集群 LOD 状态统计 */
  lodDebug(): { levels: number[]; tris: number } {
    const levels: number[] = [];
    let tris = 0;
    for (const u of this.units) {
      const d = u.rig.lodDebug();
      levels.push(d.level);
      tris += d.tris[d.level];
    }
    return { levels, tris: Math.round(tris) };
  }

  debug(): {
    count: number;
    alive: number;
    charging: boolean;
    advance: number;
    anchor: [number, number];
    dir: [number, number];
    shots: number;
    hits: number;
    list: Array<{ id: number; name: string; x: number; z: number; yaw: number; speed: number; targetId: number; dist: number; cooldown: number; shots: number; hits: number }>;
  } {
    let shots = 0, hits = 0;
    const list = this.units.map((u) => {
      shots += u.shots;
      hits += u.hits;
      return {
        id: u.id,
        name: u.name,
        x: Number(u.rig.pos.x.toFixed(1)),
        z: Number(u.rig.pos.z.toFixed(1)),
        yaw: Number(u.rig.yaw.toFixed(3)),
        speed: Number(u.rig.speed.toFixed(2)),
        targetId: u.targetId,
        dist: Number(u.dist.toFixed(0)),
        cooldown: Number(u.cooldown.toFixed(1)),
        shots: u.shots,
        hits: u.hits,
      };
    });
    return {
      count: this.units.length,
      alive: this.units.length,
      charging: this.charging,
      advance: Number(this.advance.toFixed(1)),
      anchor: [Number(this.anchor.x.toFixed(1)), Number(this.anchor.z.toFixed(1))],
      dir: [Number(this.dirX.toFixed(3)), Number(this.dirZ.toFixed(3))],
      shots,
      hits,
      list,
    };
  }
}