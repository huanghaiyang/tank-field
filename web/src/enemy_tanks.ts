import * as THREE from 'three';
import { TankRig, type DriveInput } from './tank';
import { sound } from './audio';
import type { Effects } from './effects';
import type { FireSolution, Vec3 } from './api';
import { groundAt } from './terrain';
import { analyzeHit, intersectTank, ZONE_TEST_LOCAL, ARMOR_ZONES, TANK_BOXES, type HitReport, type HitZoneId } from './armor';
import type { TankLodTemplate } from './tank_lod';
import { pointInAny } from './obstacles';
import {
  TacticalDirector,
  WaypointPlanner,
  reportContacts,
  opposingContacts,
  friendlyDamageTarget,
  type Contact,
  type RoleKind,
  type TacticKind,
  type UnitLike,
  type Vec2,
} from './tactical_ai';

/** 敌军坦克：克隆 ARK-9 车体 + 赤红暗色涂装 + 复杂 AI 状态机（advance / hold / flank / evade / suppressed / dead）。 */

export type EnemyTankState = 'advance' | 'hold' | 'flank' | 'evade' | 'suppressed' | 'dead';

/** v12：玩家主炮直接命中敌坦时，除落点外还传入「炮口起点 / 弹道末端方向 / 弹着速度」，用于三维剖面解算 */
export interface HitContext {
  origin: Vec;
  dir: Vec;
  speed: number;
}

const ENEMY_NAMES = ['敌坦 α', '敌坦 β', '敌坦 γ', '敌坦 δ', '敌坦 ε', '敌坦 ζ'];
/** v12：6 辆敌坦的初始部署（方位 bearing rad：+ 为玩家左侧；距离 m） */
const ENEMY_SPAWNS: Array<[number, number]> = [
  [0.42, 430], [-0.56, 470], [0.12, 540], [-0.24, 590], [0.72, 520], [-0.82, 560],
];

interface EnemyShell {
  shellId: number;
  shotId: number;
  ownerId: number;
  samples: Vec3[];
  tof: number;
  elapsed: number;
  progress: number;
  pos: THREE.Vector3;
  impact: Vec3;
  alive: boolean;
}

export interface IncomingThreat {
  shellId: number;
  shotId: number;
  ownerId: number;
  pos: THREE.Vector3;
  remaining: number;
  elapsed: number;
  tof: number;
  distToPlayer: number;
  /** v11：当前弹体速度矢量（m/s，由弹道采样点差分得到；供 APS 真实弹道交汇解算） */
  vel: THREE.Vector3;
}

export interface EnemyTanksCallbacks {
  onPlayerDamage: (dmg: number, from: THREE.Vector3, impact: Vec3, kind: 'shell') => void;
}

interface EnemyTank {
  id: number;
  name: string;
  rig: TankRig;
  state: EnemyTankState;
  hp: number;
  maxHp: number;
  cooldown: number;
  stateTimer: number;
  flankSign: 1 | -1;
  waypoint: THREE.Vector3;
  bar: THREE.Sprite;
  barCanvas: HTMLCanvasElement;
  barTex: THREE.CanvasTexture;
  shotsFired: number;
  intercepted: number;
  stateTime: number;
  deathTimer: number;
  smokeTimer: number;
  thinking: number;
  // ---- v12：部位破坏时序惩罚 ----
  /** 失去机动（动力包击毁 / 履带断裂）剩余秒数 */
  immoT: number;
  /** 驾驶舱受损：行进速度 ×0.6 剩余秒数 */
  slowT: number;
  /** 炮闩卡死：无法开火剩余秒数 */
  gunJamT: number;
  /** 装填惩罚剩余秒数（自动装弹机 2.2× / 乘员伤亡 1.6×） */
  reloadMulT: number;
  reloadMul: number;
  /** 油箱起火：持续损伤剩余秒数 */
  burnT: number;
  burnTick: number;
  // ---- 战术 AI 分层：编队 / 角色 / 高层战术 ----
  group: number;
  role: RoleKind;
  tactic: TacticKind;
  planned: Vec2;
}

type V3 = THREE.Vector3;
const V3 = THREE.Vector3;
type Vec = [number, number, number];
const G = 9.81;
const DRAG = 0.00018;
const SHELL_V = 260;
const ENEMY_HP = 100;
const RESPAWN_DELAY = 22;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** 与玩家主炮一致的弹道积分（240Hz 半隐式欧拉 + 二次阻力），返回采样点（末点即落点）；落点碰撞面 = 当前关卡地形 */
function integrateShell(origin: V3, dir: V3): { samples: Vec3[]; tof: number; impact: Vec3 } {
  const dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
  let px = origin.x, py = origin.y, pz = origin.z;
  let vx = (dir.x / dl) * SHELL_V, vy = (dir.y / dl) * SHELL_V, vz = (dir.z / dl) * SHELL_V;
  const h = 1 / 240;
  const samples: Vec3[] = [[px, py, pz]];
  let t = 0;
  let step = 0;
  let impact: Vec3 = [px, py, pz];
  let pg = groundAt(px, pz);
  while (t < 28) {
    const vm = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx -= DRAG * vm * vx * h;
    vy -= (G + DRAG * vm * vy) * h;
    vz -= DRAG * vm * vz * h;
    const nx = px + vx * h, ny = py + vy * h, nz = pz + vz * h;
    const ng = groundAt(nx, nz);
    if (ny <= ng && py >= pg) {
      const denom = py - pg - (ny - ng);
      const f = denom > 1e-9 ? clamp((py - pg) / denom, 0, 1) : 0;
      impact = [px + (nx - px) * f, pg + (ng - pg) * f, pz + (nz - pz) * f];
      samples.push(impact);
      return { samples, tof: t + h * f, impact };
    }
    px = nx; py = ny; pz = nz;
    pg = ng;
    t += h;
    step++;
    if (step % 6 === 0) samples.push([px, py, pz]);
    if (py < -40) break;
  }
  impact = [px, py, pz];
  samples.push(impact);
  return { samples, tof: t, impact };
}

/**
 * 求“低伸弹道”发射仰角：给定炮口与目标点，二分仰角使弹丸飞过目标水平距离时的高度 = 目标高度。
 * 与 integrateShell 完全相同的 240Hz 半隐式欧拉 + 二次阻力物理，保证解算与实际弹道一致（不会出现高抛失控）。
 */
function solveAimDir(origin: V3, target: V3): { dir: V3; elevation: number; tof: number } {
  const ox = origin.x, oy = origin.y, oz = origin.z;
  const dx = target.x - ox, dz = target.z - oz;
  const dh = Math.sqrt(dx * dx + dz * dz);
  const az = Math.atan2(dx, dz);
  const sa = Math.sin(az), ca = Math.cos(az);
  const h = 1 / 240;
  const heightAt = (theta: number): number => {
    // 纯弹道（不判地形碰撞）：二分解出“飞过目标水平距离时高度 = 目标高度”的仰角；
    // 若途中被沙丘挡住，integrateShell 会让炮弹真实命中沙丘（视觉与伤害结算一致）
    const cs = Math.cos(theta) * SHELL_V;
    let px = ox, py = oy, pz = oz;
    let vx = cs * sa, vy = Math.sin(theta) * SHELL_V, vz = cs * ca;
    let prevD = 0;
    let t = 0;
    while (t < 14) {
      const vm = Math.sqrt(vx * vx + vy * vy + vz * vz);
      vx -= DRAG * vm * vx * h;
      vy -= (G + DRAG * vm * vy) * h;
      vz -= DRAG * vm * vz * h;
      const nx = px + vx * h, ny = py + vy * h, nz = pz + vz * h;
      const ddx = nx - ox, ddz = nz - oz;
      const d = Math.sqrt(ddx * ddx + ddz * ddz);
      if (d >= dh) {
        const f = (dh - prevD) / Math.max(1e-6, d - prevD);
        return py + (ny - py) * f;
      }
      px = nx; py = ny; pz = nz;
      prevD = d;
      t += h;
    }
    return 999;
  };
  let lo = -0.12, hi = 0.42;
  // 敌坦炮弹自带 ±0.5° 散布，11 次二分（0.00026 rad ≈ 0.015°）已远超所需精度
  for (let i = 0; i < 11; i++) {
    const mid = (lo + hi) * 0.5;
    if (heightAt(mid) > target.y) hi = mid;
    else lo = mid;
  }
  const theta = (lo + hi) * 0.5;
  const cs = Math.cos(theta);
  const dir = new THREE.Vector3(cs * Math.sin(az), Math.sin(theta), cs * Math.cos(az));
  // 以实际积分得到的飞行时间作为提前量迭代基础
  const probe = integrateShell(origin, dir);
  return { dir, elevation: theta, tof: probe.tof };
}

function makeBarTexture(): { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex, ctx };
}

export class EnemyTanks {
  private scene: THREE.Scene;
  private effects: Effects;
  private callbacks: EnemyTanksCallbacks;
  private source: THREE.Object3D;
  private materialMap = new Map<string, THREE.Material>();
  private tanks: EnemyTank[] = [];
  private shells: EnemyShell[] = [];
  private nextShellId = 1;
  private rngSeed = 424242;
  private totalShots = 0;
  private totalKills = 0;
  private lastFireInfo: { ownerId: number; muzzle: number[]; muzzleDir: number[]; dir: number[]; elevationDeg?: number; tof: number; apex: number; impact: number[] } | null = null;
  private playerPos = new THREE.Vector3();
  private playerYaw = 0;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  /** 敌坦是否投射 / 接收阴影（画质「光照」档 ≥ 2 时开启；后生成的坦克沿用该设定） */
  unitShadows = false;
  /** v13：LOD 模板（LOD1 中模 / LOD2 远模）与 LOD 开关（画质菜单手动控制） */
  private lodTemplate: TankLodTemplate | null;
  private lodEnabled = true;
  /** v13：炮长镜放大中由主循环写入的 LOD 距离增益（1–4），把远处敌坦有效距离拉近以在镜内保持 LOD1/更高精度 */
  lodZoom = 1;
  /** 战术指挥（本侧高层战术 / 角色分配 / 威胁选目标 / 撤退重整） */
  private director: TacticalDirector;
  /** 路点规划（分离 / 侧向偏移 / 障碍绕行 / 卡死脱困） */
  private planner: WaypointPlanner;
  /** 己方集结点（撤退重整靠拢目标） */
  private rally: Vec2 = [0, 0];

  constructor(scene: THREE.Scene, sourceTank: THREE.Object3D, effects: Effects, callbacks: EnemyTanksCallbacks, lodTemplate: TankLodTemplate | null = null) {
    this.scene = scene;
    this.source = sourceTank;
    this.effects = effects;
    this.callbacks = callbacks;
    this.lodTemplate = lodTemplate;
    this.director = new TacticalDirector({ side: 'enemy', retreatHp: 0.3 });
    this.planner = new WaypointPlanner();
  }

  setLodEnabled(on: boolean): void {
    this.lodEnabled = on;
    if (!on) for (const t of this.tanks) t.rig.setLod(0);
  }

  private rnd(): number {
    this.rngSeed = (this.rngSeed * 1664525 + 1013904223) % 4294967296;
    return this.rngSeed / 4294967296;
  }

  private enemyMaterial(old: THREE.Material): THREE.Material {
    const key = old.uuid;
    const hit = this.materialMap.get(key);
    if (hit) return hit;
    const m = old.clone() as THREE.MeshStandardMaterial;
    const nm = old.name || '';
    if (nm.includes('Emission_Cyan')) {
      m.color = new THREE.Color(0x240808);
      (m as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xff2a1a);
      (m as THREE.MeshStandardMaterial).emissiveIntensity = 3.0;
    } else if (nm.includes('Emission_Orange')) {
      m.color = new THREE.Color(0x260a05);
      (m as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xff3a1a);
      (m as THREE.MeshStandardMaterial).emissiveIntensity = 3.2;
    } else if (nm.includes('Glass')) {
      (m as THREE.MeshPhysicalMaterial).color = new THREE.Color(0x1a0707);
      (m as THREE.MeshPhysicalMaterial).envMapIntensity = 1.4;
    } else if (nm.includes('Radar')) {
      m.color = new THREE.Color(0.42, 0.22, 0.2);
    } else {
      // 赤红色调：在保留 PBR 贴图细节的前提下整体压暗染红
      m.color = new THREE.Color(0.62, 0.34, 0.31);
    }
    m.name = `${nm}_Enemy`;
    this.materialMap.set(key, m);
    return m;
  }

  private spawnTankAt(index: number, bearing: number, dist: number, hp = ENEMY_HP): void {
    const yaw = this.playerYaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const dx = fx * Math.cos(bearing) + rx * Math.sin(bearing);
    const dz = fz * Math.cos(bearing) + rz * Math.sin(bearing);
    const pos = new THREE.Vector3(this.playerPos.x + dx * dist, 0, this.playerPos.z + dz * dist);
    pos.y = groundAt(pos.x, pos.z);

    const clone = this.source.clone(true);
    clone.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const old = mesh.material as THREE.Material;
        mesh.material = this.enemyMaterial(old);
        // 阴影投射 / 接收由画质「光照」档（setUnitShadows）统一控制；敌方 LOD 已按材质合并，开启后阴影通道仅增加约 20 draw call/辆
        const enemyMat = mesh.material as THREE.Material | THREE.Material[] | null;
        const enemyTrans = Array.isArray(enemyMat) ? enemyMat.some((m) => m && m.transparent) : !!enemyMat && enemyMat.transparent;
        mesh.castShadow = this.unitShadows && !enemyTrans;
        mesh.receiveShadow = this.unitShadows;
      }
    });
    const nodes = new Map<string, THREE.Object3D>();
    clone.traverse((o) => {
      if (o.name) nodes.set(o.name, o);
    });
    // 敌方 LOD：静态合并为每材质 1 网格（~1000+ draw call → ~20），仅炮塔/火炮/后坐保留运动
    // v13：同时挂载 LOD1 中模 / LOD2 远模（远距离自动切换），材质映射为敌方赤红涂装
    const rig = new TankRig(nodes, { simple: true, lod: this.lodTemplate, mapLodMaterial: (m) => this.enemyMaterial(m) });
    rig.pos.copy(pos);
    rig.yaw = Math.atan2(this.playerPos.x - pos.x, this.playerPos.z - pos.z) + (this.rnd() - 0.5) * 0.2;
    rig.root.position.copy(rig.pos);
    rig.root.rotation.y = rig.yaw;
    rig.mouseAimEnabled = false;
    rig.aimPoint.set(this.playerPos.x, this.playerPos.y + 1.15, this.playerPos.z);
    rig.turretYawTarget = 0;
    rig.turretYawAngle = 0;
    this.scene.add(rig.root);
    rig.syncWorld();

    const barData = makeBarTexture();
    const barMat = new THREE.SpriteMaterial({ map: barData.tex, transparent: true, depthWrite: false, depthTest: true });
    const bar = new THREE.Sprite(barMat);
    bar.scale.set(6.0, 1.44, 1);
    bar.renderOrder = 5;
    this.scene.add(bar);

    const existing = this.tanks.find((t) => t.id === index);
    const name = ENEMY_NAMES[index] ?? `敌坦 ${index + 1}`;
    const tank: EnemyTank = {
      id: index,
      name,
      rig,
      state: 'advance',
      hp,
      maxHp: ENEMY_HP,
      cooldown: 2.2 + this.rnd() * 2.4,
      stateTimer: 5 + this.rnd() * 3,
      flankSign: (index === 0 ? 1 : -1) as 1 | -1,
      waypoint: new THREE.Vector3(),
      bar,
      barCanvas: barData.canvas,
      barTex: barData.tex,
      shotsFired: 0,
      intercepted: 0,
      stateTime: 0,
      deathTimer: 0,
      smokeTimer: 0,
      thinking: 0,
      immoT: 0,
      slowT: 0,
      gunJamT: 0,
      reloadMulT: 0,
      reloadMul: 1,
      burnT: 0,
      burnTick: 0,
      group: 0,
      role: index === 0 ? 'leader' : 'wingR',
      tactic: 'advance',
      planned: [0, 0],
    };
    tank.rig.aimPoint.set(this.playerPos.x, this.playerPos.y + 1.15, this.playerPos.z);
    if (existing) {
      // 重生：移除旧残骸
      this.scene.remove(existing.rig.root);
      this.scene.remove(existing.bar);
      existing.barTex.dispose();
      const idx = this.tanks.indexOf(existing);
      this.tanks[idx] = tank;
    } else {
      this.tanks.push(tank);
    }
    this.drawBar(tank);
  }

  /** 初始部署（v12：6 辆敌坦，430–590 m 正面扇形展开，配合 10 辆友军集团冲锋） */
  deploy(playerPos: THREE.Vector3, playerYaw: number): void {
    this.playerPos.copy(playerPos);
    this.playerYaw = playerYaw;
    this.director.reset();
    for (const t of this.tanks) this.planner.reset(t.id);
    this.rally = [playerPos.x, playerPos.z];
    for (let i = 0; i < ENEMY_SPAWNS.length; i++) {
      this.spawnTankAt(i, ENEMY_SPAWNS[i][0], ENEMY_SPAWNS[i][1]);
    }
  }

  private drawBar(t: EnemyTank): void {
    const ctx = t.barCanvas.getContext('2d')!;
    const W = 200, H = 48;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(8,10,14,0.78)';
    ctx.fillRect(4, 4, W - 8, H - 8);
    ctx.strokeStyle = 'rgba(255,120,90,0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, W - 8, H - 8);
    const frac = clamp(t.hp / t.maxHp, 0, 1);
    const grad = ctx.createLinearGradient(12, 0, W - 12, 0);
    grad.addColorStop(0, '#ff5a2a');
    grad.addColorStop(1, '#ffb08a');
    ctx.fillStyle = '#1c1f26';
    ctx.fillRect(12, 11, W - 24, 13);
    ctx.fillStyle = grad;
    ctx.fillRect(12, 11, (W - 24) * frac, 13);
    ctx.fillStyle = '#ffe2d6';
    ctx.font = 'bold 15px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${t.name}  HP ${Math.round(t.hp)}`, W / 2, 41);
    t.barTex.needsUpdate = true;
  }

  private enterState(t: EnemyTank, state: EnemyTankState, timer: number): void {
    t.state = state;
    t.stateTimer = timer;
    t.stateTime = 0;
    if (state === 'flank') {
      const ang = Math.atan2(t.rig.pos.x - this.playerPos.x, t.rig.pos.z - this.playerPos.z);
      const side = ang + t.flankSign * (0.55 + this.rnd() * 0.25);
      const r = 250 + this.rnd() * 80;
      t.waypoint.set(this.playerPos.x + Math.sin(side) * r, 0, this.playerPos.z + Math.cos(side) * r);
    } else if (state === 'advance') {
      // 前进到距玩家 330 m 的扇形位置
      const ang = Math.atan2(t.rig.pos.x - this.playerPos.x, t.rig.pos.z - this.playerPos.z) + (this.rnd() - 0.5) * 0.3;
      const r = 300 + this.rnd() * 50;
      t.waypoint.set(this.playerPos.x + Math.sin(ang) * r, 0, this.playerPos.z + Math.cos(ang) * r);
    }
  }

  private driveTo(t: EnemyTank, target: THREE.Vector3, speedRatio: number, dt: number): void {
    // v12：部位破坏 —— 动力包 / 履带被打坏时无法行驶（炮塔仍可瞄准射击）
    if (t.immoT > 0) {
      t.rig.update(dt, { throttle: 0, steer: 0, manualTurret: 0, manualElev: 0 });
      return;
    }
    if (t.slowT > 0) speedRatio *= 0.6;
    const dx = target.x - t.rig.pos.x;
    const dz = target.z - t.rig.pos.z;
    const dist = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    const err = shortestAngle(want - t.rig.yaw);
    const steer = clamp(-err * 1.9, -1, 1);
    let throttle = speedRatio;
    if (Math.abs(err) > 1.1) throttle = 0.16 * Math.sign(speedRatio || 1);
    if (dist < 10) throttle = 0;
    const input: DriveInput = { throttle, steer, manualTurret: 0, manualElev: 0 };
    t.rig.update(dt, input);
  }

  /** 敌坦向指定目标开火（带提前量 + 抛物线补偿的 240Hz 弹道）；目标可为玩家或友军接触点 */
  private fireAtTarget(t: EnemyTank, tx: number, tz: number, tVel: THREE.Vector3): void {
    const rig = t.rig;
    const muzzle = rig.getMuzzle();
    const ox = muzzle.origin.x, oy = muzzle.origin.y, oz = muzzle.origin.z;
    const lead = this.rnd() * 0.3 + 0.7; // v15：提前量系数 0.7–1.0（AI 会正确预判，但仍有 30% 欠量给玩家机动空间）
    // 提前量迭代（3 次）：解算器直接瞄准目标脚下地面（弹着点，贴合地形高度），命中/溅射结算以弹着点水平距为准
    const targetPt = new THREE.Vector3(tx, groundAt(tx, tz) + 0.05, tz);
    let tt = Math.max(0.2, Math.hypot(targetPt.x - ox, targetPt.z - oz) / SHELL_V);
    let solved = solveAimDir(muzzle.origin, targetPt);
    // 目标静止时无需提前量迭代（直接省去 3 次弹道解算）
    if (tVel.x * tVel.x + tVel.z * tVel.z > 0.01) {
      for (let k = 0; k < 3; k++) {
        const lx = tx + tVel.x * tt * lead;
        const lz = tz + tVel.z * tt * lead;
        targetPt.set(lx, groundAt(lx, lz) + 0.05, lz);
        solved = solveAimDir(muzzle.origin, targetPt);
        tt = Math.min(6, Math.max(0.2, solved.tof));
      }
    }
    const dir = solved.dir.clone();
    // 随机散布：约 ±0.35°（v15 收窄，远距离不再固定打偏）
    dir.x += (this.rnd() - 0.5) * 0.010;
    dir.y += (this.rnd() - 0.5) * 0.006;
    dir.z += (this.rnd() - 0.5) * 0.010;
    dir.normalize();
    const sol = integrateShell(muzzle.origin, dir);
    const shotId = this.effects.spawnShot(
      {
        ok: true,
        shot_id: 0,
        solver: 'enemy-ai-euler-240Hz',
        muzzle_velocity: SHELL_V,
        power: 1,
        gravity: G,
        drag: DRAG,
        dir: [muzzle.dir.x, muzzle.dir.y, muzzle.dir.z],
        time_of_flight: sol.tof,
        range: Math.hypot(sol.impact[0] - ox, sol.impact[2] - oz),
        apex: Math.max(oy, ...sol.samples.map((p) => p[1])),
        steps: 0,
        impact: sol.impact,
        samples: sol.samples,
      },
      { kind: 'enemy', autoExplode: false }
    );
    // 敌坦炮口闪光（不触发玩家相机震动）
    this.effects.spawnMgTracer(muzzle.origin.clone().addScaledVector(muzzle.dir, 0.4), muzzle.dir, {
      color: 0xffb070,
      speed: 60,
      life: 0.22,
      scale: 3.0,
      flash: true,
    });
    sound.play('enemyCannon', {
      gain: 0.95,
      rate: 0.95 + this.rnd() * 0.08,
      distance: muzzle.origin.distanceTo(this.camApprox()),
    });
    this.lastFireInfo = {
      ownerId: t.id,
      muzzle: [ox, oy, oz].map((v) => Number(v.toFixed(2))),
      muzzleDir: [muzzle.dir.x, muzzle.dir.y, muzzle.dir.z].map((v) => Number(v.toFixed(4))),
      dir: [dir.x, dir.y, dir.z].map((v) => Number(v.toFixed(4))),
      elevationDeg: Number((THREE.MathUtils.radToDeg(solved.elevation)).toFixed(2)),
      tof: Number(sol.tof.toFixed(2)),
      apex: Number(Math.max(0, ...sol.samples.map((p) => p[1])).toFixed(1)),
      impact: sol.impact.map((v) => Number(v.toFixed(1))),
    };
    this.shells.push({
      shellId: this.nextShellId++,
      shotId,
      ownerId: t.id,
      samples: sol.samples,
      tof: Math.max(0.1, sol.tof),
      elapsed: 0,
      progress: 0,
      pos: new THREE.Vector3().fromArray(sol.samples[0]),
      impact: sol.impact,
      alive: true,
    });
    t.shotsFired++;
    this.totalShots++;
    // v12：自动装弹机 / 乘员舱受损 → 装填时间乘惩罚系数
    t.cooldown = (3.2 + this.rnd() * 1.8) * (t.reloadMulT > 0 ? t.reloadMul : 1);
  }

  private camApprox(): THREE.Vector3 {
    // 声音距离衰减的近似听者位置（玩家车体后方 10 m）；真实听者由音量距离决定，此处足够
    return this.tmpC.copy(this.playerPos).add(new V3(0, 3, -10));
  }

  /** 保留原接口：强制向玩家开火（调试探针） */
  private fireAtPlayer(t: EnemyTank, playerVel: THREE.Vector3): void {
    this.fireAtTarget(t, this.playerPos.x, this.playerPos.z, playerVel);
  }

  private fireWithCheck(t: EnemyTank, target: Contact | null, targetVel: THREE.Vector3): void {
    if (t.cooldown > 0 || t.state === 'dead' || t.state === 'suppressed' || t.gunJamT > 0) return;
    if (!target) return;
    const dx = target.x - t.rig.pos.x;
    const dz = target.z - t.rig.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 45 || dist > 780) return;
    // v15：开火门限改用「炮塔水平方位误差」。
    // 旧判定用炮口 3D 方向与目标直线的夹角 <3.15°，但炮口已经按弹道抬角抬起，300 m 外抬角就超过门限，
    // 导致敌坦永远卡在“瞄准但不开火”的弱智状态。方位对准 + 视线通畅才是正确的开火条件。
    const bearing = Math.atan2(dx, dz);
    const yawErr = Math.abs(shortestAngle(bearing - t.rig.turretWorldYaw));
    if (yawErr > 0.085) return;
    // 视线检查：炮口到目标之间若被岩石/残骸挡住，不开火而是换位（避免对着掩体打空炮）
    const m0 = t.rig.getMuzzle();
    const eyeY = groundAt(target.x, target.z) + 1.2;
    let blocked = false;
    for (let k = 1; k <= 5; k++) {
      const f = k / 6;
      const sx = m0.origin.x + (target.x - m0.origin.x) * f;
      const sz = m0.origin.z + (target.z - m0.origin.z) * f;
      const sy = m0.origin.y + (eyeY - m0.origin.y) * f;
      if (pointInAny(sx, sy, sz) !== null) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      t.waypoint.set(t.rig.pos.x + Math.cos(bearing) * 24 * t.flankSign, 0, t.rig.pos.z - Math.sin(bearing) * 24 * t.flankSign);
      return;
    }
    this.fireAtTarget(t, target.x, target.z, targetVel);
    // 打了就跑：中近距离打完立刻换位，不再原地站着等装填
    if (dist < 300 && t.state === 'hold' && this.rnd() < 0.5) this.enterState(t, 'flank', 3.0 + this.rnd() * 1.6);
  }

  /** 主炮落点范围伤害（玩家/友军开火 → 命中敌坦）。
   *  直击判定：水平距 < 5.2 m，或弹道线段（炮口 → 落点）穿过敌坦 6.5 m 包络；
   *  只要 result.hit 为 true（直击 / 擦边 / 溅射），result.report 必须始终存在：
   *  先走原 cfg 射线求交；射线未穿车体时，用落点到车体 AABB 最近表面合成入射点 / 外法线，
   *  再调 analyzeHit 生成完整穿深报告。 */
  damageAt(pos: V3, radius: number, maxDmg: number, ctx?: HitContext): { hit: boolean; killed: boolean; dmg: number; report?: HitReport } {
    const result: { hit: boolean; killed: boolean; dmg: number; report?: HitReport } = { hit: false, killed: false, dmg: 0 };
    for (const t of this.tanks) {
      if (t.state === 'dead') continue;
      const center = new V3(t.rig.pos.x, groundAt(t.rig.pos.x, t.rig.pos.z) + 1.5, t.rig.pos.z);
      const dH = Math.hypot(t.rig.pos.x - pos.x, t.rig.pos.z - pos.z);
      const envelope = ctx ? this.segmentEnvelope(ctx.origin, pos, center, 6.5) : false;
      const direct = dH < 5.2 || envelope;

      let rep: HitReport | null = null;
      if (direct && ctx) rep = this.resolveDirectHit(t, ctx, maxDmg, pos);

      if (rep) {
        result.hit = true;
        result.dmg = Math.max(result.dmg, rep.dmg);
        result.report = rep;
        this.applyHitReport(t, rep, new V3(pos.x, pos.y, pos.z));
        if ((t.state as EnemyTankState) === 'dead' || t.hp <= 0) result.killed = true;
        continue;
      }

      // 溅射 / 擦边 / 近失：按距离结算；造成伤害即合成穿深报告
      let dmg = 0;
      if (dH < 5.2) dmg = maxDmg;
      else if (dH < radius) dmg = maxDmg * 0.42 * (1 - dH / radius) + 12;
      if (dmg <= 0) continue;
      result.hit = true;
      result.dmg = Math.max(result.dmg, Math.round(dmg));
      const splashRep = this.synthesizeSurfaceReport(t, pos, ctx, maxDmg);
      if (splashRep) result.report = splashRep;
      this.applyDamage(t, dmg, new V3(t.rig.pos.x, 1.5, t.rig.pos.z));
      if (t.hp <= 0) result.killed = true;
    }
    return result;
  }

  /** 线段（o→p）到点 center 的 3D 距离是否 ≤ radius（包络直击判定） */
  private segmentEnvelope(o: Vec, p: V3, center: V3, radius: number): boolean {
    const dx = p.x - o[0], dy = p.y - o[1], dz = p.z - o[2];
    const len2 = dx * dx + dy * dy + dz * dz;
    let tt = len2 > 1e-9 ? ((center.x - o[0]) * dx + (center.y - o[1]) * dy + (center.z - o[2]) * dz) / len2 : 0;
    tt = clamp(tt, 0, 1);
    const qx = o[0] + dx * tt, qy = o[1] + dy * tt, qz = o[2] + dz * tt;
    return Math.hypot(center.x - qx, center.y - qy, center.z - qz) <= radius;
  }

  /** 落点 pL 到整车外形 AABB 的最近表面：入射点 / 外法线 / 分区 / 面轴 */
  private nearestSurface(pL: V3): { entry: V3; normal: Vec; zone: HitZoneId; axis: 0 | 1 | 2; sign: number } | null {
    let best: { entry: V3; normal: Vec; zone: HitZoneId; axis: 0 | 1 | 2; sign: number; dist: number } | null = null;
    for (const tb of TANK_BOXES) {
      const b = tb.box;
      const cx = clamp(pL.x, b.min[0], b.max[0]);
      const cy = clamp(pL.y, b.min[1], b.max[1]);
      const cz = clamp(pL.z, b.min[2], b.max[2]);
      const d = Math.hypot(pL.x - cx, pL.y - cy, pL.z - cz);
      if (best && best.dist <= d) continue;
      // 命中面轴：差值最大的约束轴
      const ex = Math.abs(pL.x - cx), ey = Math.abs(pL.y - cy), ez = Math.abs(pL.z - cz);
      let axis: 0 | 1 | 2 = 0;
      if (ey >= ex && ey >= ez) axis = 1;
      else if (ez >= ex) axis = 2;
      const pv = axis === 0 ? pL.x : axis === 1 ? pL.y : pL.z;
      const sign = pv > (b.min[axis] + b.max[axis]) * 0.5 ? 1 : -1;
      const normal: Vec = [0, 0, 0];
      normal[axis] = sign;
      let zone: HitZoneId;
      if (tb.id === 'track') zone = 'track';
      else if (axis === 1) zone = tb.id === 'turret' ? 'turret_top' : 'hull_top';
      else if (axis === 2) zone = tb.id === 'turret' ? (sign > 0 ? 'turret_front' : 'turret_rear') : (sign > 0 ? 'hull_front' : 'hull_rear');
      else zone = tb.id === 'turret' ? 'turret_side' : 'hull_side';
      best = { entry: new V3(cx, cy, cz), normal, zone, axis, sign, dist: d };
    }
    return best;
  }

  /** 由落点最近表面合成一份完整穿深报告（射线未穿车体 / 溅射擦边兜底） */
  private synthesizeSurfaceReport(t: EnemyTank, impact: V3, ctx: HitContext | undefined, maxDmg: number): HitReport | null {
    t.rig.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(t.rig.root.matrixWorld).invert();
    const pL = new V3(impact.x, impact.y, impact.z).applyMatrix4(inv);
    const surf = this.nearestSurface(pL);
    if (!surf) return null;
    let dL: V3;
    if (ctx) {
      dL = new V3().fromArray(ctx.dir).transformDirection(inv).normalize();
    } else {
      dL = new V3(-surf.normal[0], -surf.normal[1], -surf.normal[2]);
    }
    const rangeM = Math.hypot(pL.x - surf.entry.x, pL.z - surf.entry.z);
    return analyzeHit({
      tankId: t.id,
      tankName: t.name,
      zone: surf.zone,
      normal: surf.normal,
      entry: [surf.entry.x, surf.entry.y, surf.entry.z],
      dir: [dL.x, dL.y, dL.z],
      speed: ctx ? ctx.speed : 180,
      rangeM,
      hp: t.hp,
      maxDmg,
    });
  }

  /** 直接命中：世界系炮口/方向 → 敌坦局部系 → 与车体/炮塔/履带包围盒求最近入射面 → analyzeHit（纯几何 + 穿深模型）。
   *  射线未穿过车体时，退化为落点 AABB 最近表面合成入射。 */
  private resolveDirectHit(t: EnemyTank, ctx: HitContext, maxDmg: number, impact: V3): HitReport | null {
    t.rig.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(t.rig.root.matrixWorld).invert();
    const oL = new V3().fromArray(ctx.origin).applyMatrix4(inv);
    const dL = new V3().fromArray(ctx.dir).transformDirection(inv).normalize();
    const hit = intersectTank(oL, dL);
    if (hit) {
      const normal: Vec = [0, 0, 0];
      normal[hit.axis] = hit.sign;
      const rangeM = Math.hypot(hit.point.x - oL.x, hit.point.z - oL.z);
      return analyzeHit({
        tankId: t.id,
        tankName: t.name,
        zone: hit.zone,
        normal,
        entry: [hit.point.x, hit.point.y, hit.point.z],
        dir: [dL.x, dL.y, dL.z],
        speed: ctx.speed,
        rangeM,
        hp: t.hp,
        maxDmg,
      });
    }
    // 目标移动 / 落点偏移导致射线未穿车体：最近表面合成
    return this.synthesizeSurfaceReport(t, impact, ctx, maxDmg);
  }

  /** 把剖面报告的破坏效果落到敌坦状态上（时序惩罚 / 殉爆 / 常规伤害与规避逻辑复用 applyDamage） */
  private applyHitReport(t: EnemyTank, rep: HitReport, impactPos: V3): void {
    if (t.state === 'dead') return;
    switch (rep.moduleKind) {
      case 'ammo':
        t.hp = 0;
        break;
      case 'autoloader':
        t.reloadMul = 2.2;
        t.reloadMulT = Math.max(t.reloadMulT, 12);
        break;
      case 'breech':
        t.gunJamT = Math.max(t.gunJamT, 8);
        break;
      case 'engine':
        t.immoT = Math.max(t.immoT, 8);
        break;
      case 'fuel':
        t.burnT = Math.max(t.burnT, 6);
        t.burnTick = 0;
        break;
      case 'crew':
        t.reloadMul = 1.6;
        t.reloadMulT = Math.max(t.reloadMulT, 10);
        break;
      case 'driver':
        t.slowT = Math.max(t.slowT, 8);
        break;
      case 'track':
        t.immoT = Math.max(t.immoT, 6);
        break;
      default:
        break;
    }
    const hitPos = new V3(impactPos.x, Math.max(impactPos.y, 0.5), impactPos.z);
    const dmg = rep.kill ? t.hp + 1 : rep.dmg;
    this.applyDamage(t, dmg, hitPos);
  }

  /** 调试/探针：按给定部位合成一次命中（沿该部位外法线垂直入射，240 m/s），走完全相同的报告 + 破坏流程 */
  debugZoneHit(zone: HitZoneId, tankId?: number): HitReport | null {
    const t = this.tanks.find((x) => x.state !== 'dead' && (tankId === undefined || x.id === tankId));
    if (!t) return null;
    const def = ZONE_TEST_LOCAL[zone];
    if (!def || !ARMOR_ZONES[zone]) return null;
    const rep = analyzeHit({
      tankId: t.id,
      tankName: t.name,
      zone,
      normal: def.normal,
      entry: def.entry,
      dir: [-def.normal[0], -def.normal[1], -def.normal[2]],
      speed: 240,
      rangeM: 300,
      hp: t.hp,
      maxDmg: 72,
    });
    this.applyHitReport(t, rep, new V3(t.rig.pos.x, 1.6, t.rig.pos.z));
    return rep;
  }

  private applyDamage(t: EnemyTank, dmg: number, hitPos: V3): void {
    if (t.state === 'dead') return;
    t.hp -= dmg;
    this.effects.sparkBurst(hitPos, 0xffb060, 16);
    sound.play('metalHit', { gain: 0.9, distance: hitPos.distanceTo(this.camApprox()) });
    if (t.hp <= 0) {
      t.hp = 0;
      this.destroy(t);
      return;
    }
    this.drawBar(t);
    if (dmg >= 18) {
      // 被重创：释放烟幕并倒车规避，随后反向侧翼包抄
      t.flankSign = (t.flankSign === 1 ? -1 : 1) as 1 | -1;
      this.enterState(t, 'evade', 4.2);
      t.smokeTimer = 4.2;
      t.cooldown = Math.max(t.cooldown, 2.4);
      this.director.markRetreat(t.id);
    }
  }

  private destroy(t: EnemyTank): void {
    t.state = 'dead';
    t.deathTimer = 0;
    t.hp = 0;
    this.totalKills++;
    this.drawBar(t);
    const c = new V3(t.rig.pos.x, 1.6, t.rig.pos.z);
    this.effects.explosion(c, 2.4);
    this.effects.sparkBurst(c, 0xffc070, 26);
    sound.play('explosion', { gain: 1.3, rate: 0.85, distance: c.distanceTo(this.camApprox()) });
    t.rig.root.rotation.z = (this.rnd() - 0.5) * 0.14;
    t.rig.root.position.y = groundAt(t.rig.pos.x, t.rig.pos.z) - 0.16;
    t.smokeTimer = 9;
  }

  /** APS 通知：某枚敌方炮弹被拦截 */
  notifyIntercepted(shellId: number): void {
    const idx = this.shells.findIndex((s) => s.shellId === shellId && s.alive);
    if (idx < 0) return;
    const shell = this.shells[idx];
    shell.alive = false;
    this.shells.splice(idx, 1);
    const owner = this.tanks.find((t) => t.id === shell.ownerId);
    if (owner && owner.state !== 'dead') {
      owner.intercepted++;
      // 拦截后进入压制/规避：换向侧翼机动并延长装填
      owner.flankSign = (owner.flankSign === 1 ? -1 : 1) as 1 | -1;
      this.enterState(owner, 'suppressed', 3.6);
      owner.cooldown = Math.max(owner.cooldown, 3.0);
    }
  }

  /** 当前在飞且可能威胁玩家的炮弹（供 APS 每帧检测） */
  getThreats(): IncomingThreat[] {
    const out: IncomingThreat[] = [];
    for (const s of this.shells) {
      if (!s.alive) continue;
      const n = s.samples.length;
      const fi = Math.min(n - 1.0001, Math.max(0, s.progress * (n - 1)));
      const i0 = Math.floor(fi), i1 = Math.min(n - 1, i0 + 1);
      const segT = Math.max(1e-4, s.tof / Math.max(1, n - 1));
      const a = s.samples[i0], b = s.samples[i1];
      const vel = new THREE.Vector3((b[0] - a[0]) / segT, (b[1] - a[1]) / segT, (b[2] - a[2]) / segT);
      out.push({
        shellId: s.shellId,
        shotId: s.shotId,
        ownerId: s.ownerId,
        pos: s.pos,
        remaining: Math.max(0, s.tof - s.elapsed),
        elapsed: s.elapsed,
        tof: s.tof,
        distToPlayer: Math.hypot(s.pos.x - this.playerPos.x, s.pos.z - this.playerPos.z),
        vel,
      });
    }
    return out;
  }

  /** 测试/调试：强制所有存活敌坦立即装填完毕并朝玩家开火 */
  forceFire(): void {
    for (const t of this.tanks) {
      if (t.state === 'dead') continue;
      t.cooldown = 0;
      const vel = new THREE.Vector3(0, 0, 0);
      this.fireAtPlayer(t, vel);
    }
  }

  update(dt: number, playerTank: TankRig, cameraPos: THREE.Vector3): void {
    this.playerPos.copy(playerTank.root.position);
    this.playerYaw = playerTank.yaw;
    const playerVel = this.tmpA.set(Math.sin(playerTank.yaw), 0, Math.cos(playerTank.yaw)).multiplyScalar(playerTank.speed);

    // 1) 敌方炮弹推进 + 落点结算
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.elapsed += dt;
      const prog = clamp(s.elapsed / s.tof, 0, 1);
      s.progress = prog;
      const fi = prog * (s.samples.length - 1);
      const i0 = Math.floor(fi), i1 = Math.min(s.samples.length - 1, i0 + 1);
      const f = fi - i0;
      const a = s.samples[i0], b = s.samples[i1];
      s.pos.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
      if (prog >= 1) {
        s.alive = false;
        this.shells.splice(i, 1);
        this.resolveImpact(s, playerTank);
      }
    }

    // 2) 战术 AI：黑板上报 + 指挥部分配编队 / 角色 / 高层战术
    const playerContact: Contact = {
      id: -1,
      x: this.playerPos.x,
      z: this.playerPos.z,
      vx: playerVel.x,
      vz: playerVel.z,
      hpFrac: 1,
      alive: true,
    };
    const contacts: Contact[] = [playerContact, ...opposingContacts('enemy')];
    const aliveTanks = this.tanks.filter((t) => t.state !== 'dead');
    const unitsLike: UnitLike[] = aliveTanks.map((t) => ({
      id: t.id,
      x: t.rig.pos.x,
      z: t.rig.pos.z,
      yaw: t.rig.yaw,
      speed: t.rig.speed,
      hpFrac: Math.max(0, t.hp / t.maxHp),
      alive: true,
      group: t.group,
      role: t.role,
      tactic: t.tactic,
    }));
    let anchorX = this.playerPos.x, anchorZ = this.playerPos.z;
    if (aliveTanks.length > 0) {
      anchorX = 0; anchorZ = 0;
      for (const t of aliveTanks) { anchorX += t.rig.pos.x; anchorZ += t.rig.pos.z; }
      anchorX /= aliveTanks.length; anchorZ /= aliveTanks.length;
    }
    this.director.update(dt, unitsLike, contacts, [anchorX, anchorZ]);
    // 指挥结果回写到单车
    for (const u of unitsLike) {
      const t = this.tanks.find((x) => x.id === u.id);
      if (t) { t.group = u.group; t.role = u.role; t.tactic = u.tactic; }
    }
    reportContacts('enemy', unitsLike.map((u) => ({ id: u.id, x: u.x, z: u.z, vx: 0, vz: 0, hpFrac: u.hpFrac, alive: u.alive })));

    // 目标群质心（钳形 / 包围合围参考点）
    let centroidX = this.playerPos.x, centroidZ = this.playerPos.z;
    if (contacts.length > 0) {
      centroidX = 0; centroidZ = 0;
      for (const c of contacts) { centroidX += c.x; centroidZ += c.z; }
      centroidX /= contacts.length; centroidZ /= contacts.length;
    }

    // 3) 敌坦单车 AI
    for (const t of this.tanks) {
      // 血条 Sprite 始终悬于炮塔上方
      const barPos = this.tmpB.set(0, 4.5, 0);
      t.rig.root.localToWorld(barPos);
      t.bar.position.copy(barPos);
      t.bar.visible = t.state !== 'dead';

      if (t.state === 'dead') {
        t.deathTimer += dt;
        // 残骸浓烟
        if (t.smokeTimer > 0) {
          t.smokeTimer -= dt;
          t.thinking -= dt;
          if (t.thinking <= 0) {
            t.thinking = 0.22;
            const p = new V3(t.rig.pos.x + (this.rnd() - 0.5) * 1.6, 2.2 + this.rnd() * 0.6, t.rig.pos.z + (this.rnd() - 0.5) * 1.6);
            this.effects.dust(p, new V3((this.rnd() - 0.5) * 1.2 + 0.5, 3.0 + this.rnd() * 2.0, (this.rnd() - 0.5) * 1.2), 2.4);
          }
        }
        if (t.deathTimer >= RESPAWN_DELAY) {
          // v12：地图 ×5 后在更远的 430–620 m 重生，给友军集团冲锋留出接敌纵深
          const bearing = (this.rnd() * 2 - 1) * 0.95;
          const dist = 430 + this.rnd() * 190;
          this.spawnTankAt(t.id, bearing, dist);
        }
        continue;
      }

      t.stateTime += dt;
      t.stateTimer -= dt;
      t.cooldown -= dt;
      // v12：部位破坏时序惩罚倒计时
      if (t.immoT > 0) t.immoT = Math.max(0, t.immoT - dt);
      if (t.slowT > 0) t.slowT = Math.max(0, t.slowT - dt);
      if (t.gunJamT > 0) t.gunJamT = Math.max(0, t.gunJamT - dt);
      if (t.reloadMulT > 0) {
        t.reloadMulT = Math.max(0, t.reloadMulT - dt);
        if (t.reloadMulT <= 0) t.reloadMul = 1;
      }
      if (t.burnT > 0) {
        // 油箱起火：6 s 内 4 HP/s 持续损伤 + 火焰烟柱
        t.burnT = Math.max(0, t.burnT - dt);
        t.hp -= 4 * dt;
        t.burnTick -= dt;
        if (t.burnTick <= 0) {
          t.burnTick = 0.14;
          const fp = new V3(t.rig.pos.x + (this.rnd() - 0.5) * 1.6, 2.0 + this.rnd() * 0.5, t.rig.pos.z + (this.rnd() - 0.5) * 1.6);
          this.effects.dust(fp, new V3((this.rnd() - 0.5) * 0.8, 2.2 + this.rnd() * 1.2, (this.rnd() - 0.5) * 0.8), 1.6);
        }
        if (t.hp <= 0) {
          t.hp = 0;
          this.destroy(t);
          continue;
        }
      }
      const dx = this.playerPos.x - t.rig.pos.x;
      const dz = this.playerPos.z - t.rig.pos.z;
      const dist = Math.hypot(dx, dz);

      // 记录规避/压制烟幕
      if (t.smokeTimer > 0) {
        t.smokeTimer -= dt;
        t.thinking -= dt;
        if (t.thinking <= 0) {
          t.thinking = 0.16;
          const rear = new V3(-Math.sin(t.rig.yaw), 0, -Math.cos(t.rig.yaw)).multiplyScalar(2.8);
          const p = new V3(t.rig.pos.x + rear.x + (this.rnd() - 0.5) * 1.5, 1.6, t.rig.pos.z + rear.z + (this.rnd() - 0.5) * 1.5);
          this.effects.dust(p, new V3((this.rnd() - 0.5) * 2.4, 1.2 + this.rnd(), (this.rnd() - 0.5) * 2.4), 1.8);
        }
      }

      // ---- 战术 AI：威胁选目标 + 高层战术路点 + 避障 / 分离 / 脱困规划 ----
      const hpFrac = Math.max(0, t.hp / t.maxHp);
      const unitLike: UnitLike = {
        id: t.id, x: t.rig.pos.x, z: t.rig.pos.z, yaw: t.rig.yaw, speed: t.rig.speed,
        hpFrac, alive: true, group: t.group, role: t.role, tactic: t.tactic,
      };
      const target = this.director.pickTarget(unitLike, contacts, unitsLike);

      // 撤退重整：低血量 / 模块受损 / 被压制单位脱离接触
      if (t.tactic === 'retreat' && t.state !== 'evade' && t.state !== 'suppressed') {
        this.enterState(t, 'evade', 4.5);
        t.smokeTimer = Math.max(t.smokeTimer, 3.0);
      }

      let wp: Vec2;
      const toC = Math.atan2(centroidX - t.rig.pos.x, centroidZ - t.rig.pos.z);
      switch (t.tactic) {
        case 'pincer': {
          const wing = t.role === 'wingL' ? -1 : 1;
          const ang = toC + wing * 0.5;
          const r = 210 + this.rnd() * 50;
          wp = [centroidX + Math.sin(ang) * r, centroidZ + Math.cos(ang) * r];
          break;
        }
        case 'encircle': {
          const idx = unitsLike.findIndex((u) => u.id === t.id);
          wp = this.director.encircleWaypoint(Math.max(0, idx), unitsLike.length, [centroidX, centroidZ], 0.4);
          break;
        }
        case 'overwatch': {
          if (t.role === 'suppressor') {
            // 压制组原地停留射击
            wp = [t.rig.pos.x, t.rig.pos.z];
          } else {
            wp = [centroidX + Math.sin(toC) * 200, centroidZ + Math.cos(toC) * 200];
          }
          break;
        }
        case 'retreat': {
          wp = this.director.retreatWaypoint(unitLike, target, this.rally, groundAt);
          break;
        }
        case 'regroup': {
          wp = [anchorX + Math.sin(toC + Math.PI) * 30, anchorZ + Math.cos(toC + Math.PI) * 30];
          break;
        }
        default: {
          wp = [centroidX + Math.sin(toC) * 300, centroidZ + Math.cos(toC) * 300];
        }
      }

      const allies = aliveTanks.filter((o) => o.id !== t.id).map((o) => ({ x: o.rig.pos.x, z: o.rig.pos.z, speed: o.rig.speed }));
      const plan = this.planner.plan(dt, {
        id: t.id,
        x: t.rig.pos.x,
        z: t.rig.pos.z,
        yaw: t.rig.yaw,
        target: wp,
        allies,
        blocked: (ax, az, bx, bz) => pointInAny(bx, groundAt(bx, bz) + 1.2, bz) !== null,
        detourSide: t.flankSign,
      });
      t.waypoint.set(plan.waypoint[0], 0, plan.waypoint[1]);
      t.planned = plan.waypoint;

      // 炮塔瞄准：预判目标运动（按当前距离估算飞行时间）+ 车身稳定
      const tofEst = dist / SHELL_V;
      const aimX = target ? target.x + target.vx * tofEst * 0.75 : this.playerPos.x;
      const aimZ = target ? target.z + target.vz * tofEst * 0.75 : this.playerPos.z;
      t.rig.aimPoint.set(aimX, groundAt(aimX, aimZ) + 1.15, aimZ);
      t.rig.mouseAimEnabled = false;

      switch (t.state) {
        case 'advance': {
          this.driveTo(t, t.waypoint, 0.72, dt);
          // v15：推进到 300 m 内才停车射击（旧值 345 m 让敌坦停在火力边缘、命中率极低）
          if (dist <= 300 || t.stateTimer <= 0) this.enterState(t, 'hold', 2.8 + this.rnd() * 2.0);
          break;
        }
        case 'hold': {
          // 停车射击；若玩家拉远 > 360 m 则继续推进
          t.rig.update(dt, { throttle: 0, steer: 0, manualTurret: 0, manualElev: 0 });
          if (dist > 360) this.enterState(t, 'advance', 6);
          else if (t.stateTimer <= 0) {
            if (this.rnd() < 0.62) this.enterState(t, 'flank', 5.5 + this.rnd() * 2.5);
            else this.enterState(t, 'advance', 5 + this.rnd() * 2);
          }
          break;
        }
        case 'flank': {
          this.driveTo(t, t.waypoint, 0.78, dt);
          const wdx = t.waypoint.x - t.rig.pos.x, wdz = t.waypoint.z - t.rig.pos.z;
          if (Math.hypot(wdx, wdz) < 28 || t.stateTimer <= 0) this.enterState(t, 'hold', 3.2 + this.rnd() * 2.4);
          break;
        }
        case 'evade': {
          // 倒车脱离并转向（车体后撤，炮塔继续保持瞄准）
          const away = new V3(t.rig.pos.x - this.playerPos.x, 0, t.rig.pos.z - this.playerPos.z);
          if (away.lengthSq() < 1) away.set(-dx, 0, -dz);
          away.normalize().multiplyScalar(120).add(t.rig.pos);
          this.driveTo(t, away, -0.8, dt);
          if (t.stateTimer <= 0) {
            t.flankSign = (t.flankSign === 1 ? -1 : 1) as 1 | -1;
            this.enterState(t, 'flank', 6);
          }
          break;
        }
        case 'suppressed': {
          // APS 拦截后：紧急倒车 + 切换侧翼
          const away = new V3(t.rig.pos.x - this.playerPos.x, 0, t.rig.pos.z - this.playerPos.z).normalize().multiplyScalar(110).add(t.rig.pos);
          this.driveTo(t, away, -0.9, dt);
          if (t.stateTimer <= 0) this.enterState(t, 'flank', 6.5);
          break;
        }
        default:
          break;
      }

      // 开火判定（先同步一次世界矩阵，getMuzzle 直接读缓存矩阵）
      t.rig.syncWorld();
      // v13 LOD：按相机距离切档（430–620 m 出生即为 LOD2 远模，逼近到 320 m / 100 m 依次升档）
      t.rig.updateLod(cameraPos, this.lodEnabled, this.lodZoom);
      this.fireWithCheck(t, target, playerVel);
      void cameraPos;
    }
  }

  private resolveImpact(s: EnemyShell, playerTank: TankRig): void {
    const p = new V3().fromArray(s.impact);
    const px = playerTank.root.position.x;
    const pz = playerTank.root.position.z;
    const horiz = Math.hypot(p.x - px, p.z - pz);
    this.effects.explosion(p, 0.95);
    sound.play('explosion', { gain: 1.0, rate: 1.0, distance: p.distanceTo(this.camApprox()) });
    let dmg = 0;
    if (horiz < 4.2) dmg = 26;
    else if (horiz < 10) dmg = (10 - horiz) * 2.1;
    if (dmg > 0.2) {
      const center = new V3(px, 1.5, pz);
      this.effects.sparkBurst(center, 0xffb060, horiz < 4.2 ? 18 : 8);
      sound.play('metalHit', { gain: 1.0, distance: p.distanceTo(this.camApprox()) });
      this.callbacks.onPlayerDamage(dmg, p, s.impact, 'shell');
    }
    // 友军装甲群落点伤害（经黑板桥接；敌方炮弹同样会威胁友军）
    const friendly = friendlyDamageTarget();
    if (friendly) friendly.damageAt({ x: p.x, y: p.y, z: p.z }, 10, dmg);
  }

  /** v11 光影：统一开关全部敌坦网格的阴影投射 / 接收（v13：只作用于 L0 网格，LOD1/2 永不进阴影通道） */
  setUnitShadows(on: boolean): void {
    this.unitShadows = on;
    for (const t of this.tanks) t.rig.setLodShadows(on);
  }

  /** v13：敌坦 LOD 状态统计（探针 / 调试面板） */
  lodDebug(): { levels: number[]; tris: number } {
    const levels: number[] = [];
    let tris = 0;
    for (const t of this.tanks) {
      const d = t.rig.lodDebug();
      levels.push(d.level);
      tris += d.tris[d.level];
    }
    return { levels, tris: Math.round(tris) };
  }

  /** v15：车体碰撞数据源 —— 仅存活坦克；被击毁的残骸不再参与碰撞（避免看不见的墙） */
  getCollisionUnits(): Array<{ id: number; rig: TankRig; radius: number; alive: boolean }> {
    const out: Array<{ id: number; rig: TankRig; radius: number; alive: boolean }> = [];
    for (const t of this.tanks) {
      if (t.state === 'dead') continue;
      out.push({ id: t.id, rig: t.rig, radius: 3.55, alive: true });
    }
    return out;
  }

  /** 鼠标指向拾取：存活敌坦的瞄准包围球（地面中心 x,z、球心高度 y、半径 r）与当前速度（供弹道提前量） */
  getAimTargets(): Array<{ id: number; x: number; z: number; y: number; r: number; vx: number; vz: number }> {
    const out: Array<{ id: number; x: number; z: number; y: number; r: number; vx: number; vz: number }> = [];
    for (const t of this.tanks) {
      if (t.state === 'dead') continue;
      out.push({
        id: t.id,
        x: t.rig.pos.x,
        z: t.rig.pos.z,
        y: groundAt(t.rig.pos.x, t.rig.pos.z) + 1.45,
        r: 5.6,
        vx: Math.sin(t.rig.yaw) * t.rig.speed,
        vz: Math.cos(t.rig.yaw) * t.rig.speed,
      });
    }
    return out;
  }

  /** 履带痕迹数据源：供主程序绘制两侧履带轨迹（id = enemy-<id>） */
  getTrackUnits(): Array<{ id: string; root: THREE.Object3D; speed: number; yawRate: number; alive: boolean; kind: 'enemy' | 'friendly' }> {
    return this.tanks.map((t) => ({
      id: `enemy-${t.id}`,
      root: t.rig.root,
      speed: t.rig.speed,
      yawRate: t.rig.yawRate,
      alive: t.state !== 'dead',
      kind: 'enemy',
    }));
  }

  debug(): {
    alive: number;
    total: number;
    totalShots: number;
    kills: number;
    shells: number;
    tactic: TacticKind;
    lastFire: { ownerId: number; muzzle: number[]; muzzleDir: number[]; dir: number[]; elevationDeg?: number; tof: number; apex: number; impact: number[] } | null;
    list: Array<{ id: number; name: string; state: string; tactic: TacticKind; group: number; role: RoleKind; hp: number; pos: number[]; dist: number; cooldown: number; shotsFired: number; intercepted: number; stateTimer: number; immoT: number; gunJamT: number; burnT: number; slowT: number; reloadMul: number }>;
    threats: Array<{ shellId: number; ownerId: number; progress: number; remaining: number; pos: number[]; distToPlayer: number }>;
  } {
    const list = this.tanks.map((t) => ({
      id: t.id,
      name: t.name,
      state: t.state,
      tactic: t.tactic,
      group: t.group,
      role: t.role,
      hp: Math.round(t.hp),
      pos: [Number(t.rig.pos.x.toFixed(1)), Number(groundAt(t.rig.pos.x, t.rig.pos.z).toFixed(2)), Number(t.rig.pos.z.toFixed(1))],
      dist: Number(Math.hypot(t.rig.pos.x - this.playerPos.x, t.rig.pos.z - this.playerPos.z).toFixed(1)),
      cooldown: Number(t.cooldown.toFixed(2)),
      shotsFired: t.shotsFired,
      intercepted: t.intercepted,
      stateTimer: Number(t.stateTimer.toFixed(2)),
      immoT: Number(t.immoT.toFixed(1)),
      gunJamT: Number(t.gunJamT.toFixed(1)),
      burnT: Number(t.burnT.toFixed(1)),
      slowT: Number(t.slowT.toFixed(1)),
      reloadMul: t.reloadMulT > 0 ? t.reloadMul : 1,
    }));
    return {
      alive: this.tanks.filter((t) => t.state !== 'dead').length,
      total: this.tanks.length,
      totalShots: this.totalShots,
      kills: this.totalKills,
      shells: this.shells.length,
      tactic: this.director.tactic,
      lastFire: this.lastFireInfo,
      list,
      threats: this.getThreats().map((s) => ({
        shellId: s.shellId,
        ownerId: s.ownerId,
        progress: Number((s.elapsed / s.tof).toFixed(3)),
        remaining: Number(s.remaining.toFixed(2)),
        pos: s.pos.toArray().map((v) => Number(v.toFixed(1))),
        distToPlayer: Number(s.distToPlayer.toFixed(1)),
      })),
    };
  }
}