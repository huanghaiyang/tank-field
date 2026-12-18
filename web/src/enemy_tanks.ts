import * as THREE from 'three';
import { TankRig, type DriveInput } from './tank';
import { sound } from './audio';
import type { Effects } from './effects';
import type { FireSolution, Vec3 } from './api';
import { groundAt } from './terrain';
import { analyzeHit, intersectTank, ZONE_TEST_LOCAL, ARMOR_ZONES, type HitReport, type HitZoneId } from './armor';
import type { TankLodTemplate } from './tank_lod';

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

  constructor(scene: THREE.Scene, sourceTank: THREE.Object3D, effects: Effects, callbacks: EnemyTanksCallbacks, lodTemplate: TankLodTemplate | null = null) {
    this.scene = scene;
    this.source = sourceTank;
    this.effects = effects;
    this.callbacks = callbacks;
    this.lodTemplate = lodTemplate;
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

  /** 敌坦向玩家开火（带提前量 + 抛物线补偿的 240Hz 弹道） */
  private fireAtPlayer(t: EnemyTank, playerVel: THREE.Vector3): void {
    const rig = t.rig;
    const muzzle = rig.getMuzzle();
    const ox = muzzle.origin.x, oy = muzzle.origin.y, oz = muzzle.origin.z;
    const lead = this.rnd() * 0.7 + 0.35; // 提前量系数 0.35–1.0（不完全预测，给玩家机动空间）
    // 提前量迭代（3 次）：解算器直接瞄准玩家脚下地面（弹着点，贴合地形高度），命中/溅射结算以弹着点水平距为准
    const targetPt = new THREE.Vector3(this.playerPos.x, groundAt(this.playerPos.x, this.playerPos.z) + 0.05, this.playerPos.z);
    let tt = Math.max(0.2, Math.hypot(targetPt.x - ox, targetPt.z - oz) / SHELL_V);
    let solved = solveAimDir(muzzle.origin, targetPt);
    // 玩家静止时无需提前量迭代（直接省去 3 次弹道解算）
    if (playerVel.x * playerVel.x + playerVel.z * playerVel.z > 0.01) {
      for (let k = 0; k < 3; k++) {
        const lx = this.playerPos.x + playerVel.x * tt * lead;
        const lz = this.playerPos.z + playerVel.z * tt * lead;
        targetPt.set(lx, groundAt(lx, lz) + 0.05, lz);
        solved = solveAimDir(muzzle.origin, targetPt);
        tt = Math.min(6, Math.max(0.2, solved.tof));
      }
    }
    const dir = solved.dir.clone();
    // 随机散布：约 ±0.4–0.6°（远距离有概率打偏，给主动防御留出反应窗口）
    dir.x += (this.rnd() - 0.5) * 0.016;
    dir.y += (this.rnd() - 0.5) * 0.010;
    dir.z += (this.rnd() - 0.5) * 0.016;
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
    t.cooldown = (4.0 + this.rnd() * 2.4) * (t.reloadMulT > 0 ? t.reloadMul : 1);
  }

  private camApprox(): THREE.Vector3 {
    // 声音距离衰减的近似听者位置（玩家车体后方 10 m）；真实听者由音量距离决定，此处足够
    return this.tmpC.copy(this.playerPos).add(new V3(0, 3, -10));
  }

  private fireWithCheck(t: EnemyTank, playerVel: THREE.Vector3): void {
    if (t.cooldown > 0 || t.state === 'dead' || t.state === 'suppressed' || t.gunJamT > 0) return;
    const dx = this.playerPos.x - t.rig.pos.x;
    const dz = this.playerPos.z - t.rig.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 45 || dist > 720) return;
    const m = t.rig.getMuzzle();
    const want = new V3(dx, this.playerPos.y + 1.35 - m.origin.y, dz).normalize();
    const ang = Math.acos(clamp(m.dir.dot(want), -1, 1));
    if (ang > 0.055) return;
    this.fireAtPlayer(t, playerVel);
  }

  /** 主炮落点范围伤害（玩家/友军开火 → 命中敌坦）。
   * v12：直接命中（水平距 < 5.2 m）且传入 HitContext（炮口起点 / 弹道末端方向 / 弹着速度）时，
   * 用「车体局部系射线 × 整车包围盒」反算命中面 → 装甲分区 / 入射角 / 等效装甲 / 穿深 / 侵入路径 / 内部模块。 */
  damageAt(pos: V3, radius: number, maxDmg: number, ctx?: HitContext): { hit: boolean; killed: boolean; dmg: number; report?: HitReport } {
    const result: { hit: boolean; killed: boolean; dmg: number; report?: HitReport } = { hit: false, killed: false, dmg: 0 };
    for (const t of this.tanks) {
      if (t.state === 'dead') continue;
      const d = Math.hypot(t.rig.pos.x - pos.x, t.rig.pos.z - pos.z);
      if (d < 5.2 && ctx) {
        const rep = this.resolveDirectHit(t, ctx, maxDmg);
        if (rep) {
          result.hit = true;
          result.dmg = Math.max(result.dmg, rep.dmg);
          result.report = rep;
          this.applyHitReport(t, rep, new V3(pos.x, pos.y, pos.z));
          if ((t.state as EnemyTankState) === 'dead' || t.hp <= 0) result.killed = true;
          continue;
        }
      }
      let dmg = 0;
      if (d < 5.2) dmg = maxDmg;
      else if (d < radius) dmg = maxDmg * 0.42 * (1 - d / radius) + 12;
      if (dmg <= 0) continue;
      result.hit = true;
      result.dmg = Math.max(result.dmg, Math.round(dmg));
      this.applyDamage(t, dmg, new V3(t.rig.pos.x, 1.5, t.rig.pos.z));
      if (t.hp <= 0) result.killed = true;
    }
    return result;
  }

  /** 直接命中：世界系炮口/方向 → 敌坦局部系 → 与车体/炮塔/履带包围盒求最近入射面 → analyzeHit（纯几何 + 穿深模型） */
  private resolveDirectHit(t: EnemyTank, ctx: HitContext, maxDmg: number): HitReport | null {
    t.rig.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(t.rig.root.matrixWorld).invert();
    const oL = new V3().fromArray(ctx.origin).applyMatrix4(inv);
    const dL = new V3().fromArray(ctx.dir).transformDirection(inv).normalize();
    const hit = intersectTank(oL, dL);
    if (!hit) return null;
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

    // 2) 敌坦 AI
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

      // 炮塔瞄准：预判玩家运动（按当前距离估算飞行时间）+ 车身稳定
      const tofEst = dist / SHELL_V;
      const ax = this.playerPos.x + playerVel.x * tofEst * 0.75;
      const az = this.playerPos.z + playerVel.z * tofEst * 0.75;
      t.rig.aimPoint.set(ax, groundAt(ax, az) + 1.15, az);
      t.rig.mouseAimEnabled = false;

      switch (t.state) {
        case 'advance': {
          this.driveTo(t, t.waypoint, 0.72, dt);
          if (dist <= 345 || t.stateTimer <= 0) this.enterState(t, 'hold', 3.6 + this.rnd() * 2.8);
          break;
        }
        case 'hold': {
          // 停车射击；若玩家拉远 >420m 则继续推进
          t.rig.update(dt, { throttle: 0, steer: 0, manualTurret: 0, manualElev: 0 });
          if (dist > 430) this.enterState(t, 'advance', 6);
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
      this.fireWithCheck(t, playerVel);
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

  debug(): {
    alive: number;
    total: number;
    totalShots: number;
    kills: number;
    shells: number;
    lastFire: { ownerId: number; muzzle: number[]; muzzleDir: number[]; dir: number[]; elevationDeg?: number; tof: number; apex: number; impact: number[] } | null;
    list: Array<{ id: number; name: string; state: string; hp: number; pos: number[]; dist: number; cooldown: number; shotsFired: number; intercepted: number; stateTimer: number; immoT: number; gunJamT: number; burnT: number; slowT: number; reloadMul: number }>;
    threats: Array<{ shellId: number; ownerId: number; progress: number; remaining: number; pos: number[]; distToPlayer: number }>;
  } {
    const list = this.tanks.map((t) => ({
      id: t.id,
      name: t.name,
      state: t.state,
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