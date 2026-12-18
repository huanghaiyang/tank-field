import * as THREE from 'three';
import { groundAt, hasRelief } from './terrain';

/**
 * 小地图 / 战术态势屏（v11）
 * ---------------------------------------------------------------------------
 *  - 车头朝上（heading-up）旋转地图：坦克居中，前方恒朝上；北向标记 N 沿外圈旋转；
 *  - 地形：按 groundAt() 对坦克周围 15×15 网格（36 m 步长）采样高程，分带着色绘制沙丘起伏（仅起伏关卡）；
 *  - 障碍物：来自关卡 colliders（晶柱/残骸/岩台/巨环等）以灰蓝轮廓点云显示；
 *  - 态势记忆（战争迷雾）：敌方单位并非一直可见，只在其被以下任一传感器“点亮”后 12 s 内显示（7 s 后渐隐）：
 *        · 雷达扫描：雷达阵面旋转臂（转速随威胁联动）扫过目标方位 ±7° 且距离 ≤ RADAR_RANGE 时点亮（红色）；
 *        · 无人机 Echo：脉冲半径内全部点亮并刷新（琥珀色，最近一次来源为 ECHO）；
 *        · 近距目视：距车 ≤ 24 m 恒定可见；
 *  - 显示：玩家箭头、友方无人机（青色菱形）、APS 拦截弹（青色小点）、来袭敌弹（红色三角）、Echo 扩散环；
 *  - 所有绘制在 2D Canvas 上完成（440×440 物理像素，CSS 200×200），节流至 ~20 Hz。
 */

export interface MinimapFrame {
  time: number;
  tankX: number;
  tankZ: number;
  tankYaw: number;
  /** 雷达阵面当前世界方位角（rad，atan2(x,z) 约定） */
  radarWorldYaw: number;
  radarRate: number;
  soldiers: Array<{ id: number; x: number; z: number; alive: boolean }>;
  tanks: Array<{ id: number; x: number; z: number; alive: boolean }>;
  /** v12：友军装甲群（青绿方块，恒显示，不受战争迷雾限制） */
  friendlies: Array<{ id: number; x: number; z: number; alive: boolean }>;
  drones: Array<{ pod: number; x: number; z: number; state: string }>;
  interceptors: Array<{ x: number; z: number }>;
  threats: Array<{ x: number; z: number }>;
  colliders: Array<{ kind: string; x: number; z: number; r: number }>;
  echo: { x: number; z: number; radius: number } | null;
  level: string;
  relief: boolean;
}

interface Contact {
  key: string;
  kind: 'soldier' | 'tank';
  id: number;
  x: number;
  z: number;
  seenT: number;
  src: 'radar' | 'echo' | 'visual';
}

const SIZE = 200; // CSS px
const PIX = 440; // backing px
const RANGE_M = 230;
const RADAR_RANGE = 215;
const VISUAL_RANGE = 24;
const CONTACT_HOLD = 12;
const CONTACT_FADE = 5; // 7 s 全亮 → 12 s 消失
const DRAW_INTERVAL = 0.05;

function angDiff(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private contacts = new Map<string, Contact>();
  private prevSweep: number | null = null;
  private sweepTicks = 0;
  private drawAcc = 1;
  private reliefAcc = 1;
  private reliefDirty = true;
  private lastReliefX = 1e9;
  private lastReliefZ = 1e9;
  private echoRings: Array<{ x: number; z: number; radius: number; t0: number }> = [];
  private time = 0;
  stats = { revealed: 0, radarReveals: 0, echoReveals: 0, sweeps: 0, frames: 0 };
  private lastFrame: MinimapFrame | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = PIX;
    this.canvas.height = PIX;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('minimap 2d context unavailable');
    this.ctx = ctx;
  }

  reset(): void {
    this.contacts.clear();
    this.prevSweep = null;
    this.echoRings.length = 0;
    this.reliefDirty = true;
    this.lastReliefX = 1e9;
  }

  /** 无人机 Echo 扫描完成：半径内敌方单位被点亮（来源 echo），并叠加扩散环 */
  pingEcho(cx: number, cz: number, radius: number, units: Array<{ kind: string; id: number; x: number; z: number }>): number {
    let n = 0;
    for (const u of units) {
      if (u.kind !== 'soldier' && u.kind !== 'tank') continue;
      const key = `${u.kind}:${u.id}`;
      this.contacts.set(key, { key, kind: u.kind, id: u.id, x: u.x, z: u.z, seenT: this.time, src: 'echo' });
      n++;
      this.stats.echoReveals++;
    }
    this.echoRings.push({ x: cx, z: cz, radius, t0: this.time });
    if (this.echoRings.length > 6) this.echoRings.shift();
    return n;
  }

  /** 每帧调用（内部按 20 Hz 节流重绘） */
  update(dt: number, f: MinimapFrame): void {
    this.time = f.time;
    this.lastFrame = f;
    this.drawAcc += dt;
    this.reliefAcc += dt;
    if (this.drawAcc < DRAW_INTERVAL) return;
    this.drawAcc = 0;
    // —— 传感器点亮：雷达扫描臂（可能一帧扫过多个扇区，按扫过弧段判定） ——
    const sweep = f.radarWorldYaw;
    if (this.prevSweep === null) {
      this.prevSweep = sweep;
    }
    let dSweep = angDiff(sweep - this.prevSweep);
    if (Math.abs(dSweep) > Math.PI) {
      // 转速极快 / 跳变：按整圈处理
      dSweep = dSweep > 0 ? Math.PI * 2 : -Math.PI * 2;
    }
    if (Math.abs(dSweep) > 1e-4) {
      this.sweepTicks++;
      this.stats.sweeps++;
      const scan = (arr: Array<{ id: number; x: number; z: number; alive: boolean }>, kind: 'soldier' | 'tank') => {
        for (const e of arr) {
          if (!e.alive) continue;
          const dx = e.x - f.tankX;
          const dz = e.z - f.tankZ;
          const dist = Math.hypot(dx, dz);
          if (dist > RADAR_RANGE) continue;
          const brg = Math.atan2(dx, dz);
          // 归一化到 [0, 2π) 比较扫过弧
          const a0 = ((this.prevSweep! % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          const a1 = (((this.prevSweep! + dSweep) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          const b = ((brg % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          let hit = false;
          const pad = 0.11;
          if (dSweep > 0) {
            if (a1 >= a0) hit = (b + pad >= a0 && b - pad <= a1);
            else hit = (b >= a0 - pad || b <= a1 + pad);
          } else {
            if (a1 <= a0) hit = (b - pad <= a0 && b + pad >= a1);
            else hit = (b <= a0 + pad || b >= a1 - pad);
          }
          if (hit) {
            const key = `${kind}:${e.id}`;
            const prev = this.contacts.get(key);
            const newly = !prev || this.time - prev.seenT > CONTACT_HOLD;
            this.contacts.set(key, { key, kind, id: e.id, x: e.x, z: e.z, seenT: this.time, src: 'radar' });
            if (newly) {
              this.stats.revealed++;
              this.stats.radarReveals++;
            }
          }
        }
      };
      scan(f.soldiers, 'soldier');
      scan(f.tanks, 'tank');
      this.prevSweep = sweep;
    }
    // 近距目视 & 位置刷新（已点亮目标持续跟踪真实位置；消失/被毁则移除）
    const live = new Set<string>();
    const refresh = (arr: Array<{ id: number; x: number; z: number; alive: boolean }>, kind: 'soldier' | 'tank') => {
      for (const e of arr) {
        const key = `${kind}:${e.id}`;
        if (!e.alive) {
          this.contacts.delete(key);
          continue;
        }
        live.add(key);
        const dist = Math.hypot(e.x - f.tankX, e.z - f.tankZ);
        const c = this.contacts.get(key);
        if (dist <= VISUAL_RANGE) {
          this.contacts.set(key, { key, kind, id: e.id, x: e.x, z: e.z, seenT: Math.max(c?.seenT ?? 0, this.time), src: 'visual' });
        } else if (c) {
          c.x = e.x;
          c.z = e.z;
        }
      }
    };
    refresh(f.soldiers, 'soldier');
    refresh(f.tanks, 'tank');
    for (const k of [...this.contacts.keys()]) {
      if (this.time - this.contacts.get(k)!.seenT > CONTACT_HOLD) this.contacts.delete(k);
    }
    // Echo 环老化
    this.echoRings = this.echoRings.filter((r) => this.time - r.t0 < 2.2);
    this.draw(f);
    this.stats.frames++;
  }

  private draw(f: MinimapFrame): void {
    const ctx = this.ctx;
    const cx = PIX / 2;
    const cy = PIX / 2;
    const R = PIX / 2 - 10;
    const k = R / RANGE_M; // px per meter
    const yaw = f.tankYaw;
    // 世界增量 → 屏幕增量（车头朝上）
    const toScreen = (dx: number, dz: number): [number, number] => {
      const sx = -dx * Math.cos(yaw) + dz * Math.sin(yaw);
      const sy = -(dx * Math.sin(yaw) + dz * Math.cos(yaw));
      return [cx + sx * k, cy + sy * k];
    };
    ctx.save();
    ctx.clearRect(0, 0, PIX, PIX);
    // 裁剪圆
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    // 背景
    const bg = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
    bg.addColorStop(0, 'rgba(10, 26, 34, 0.92)');
    bg.addColorStop(0.7, 'rgba(6, 16, 24, 0.94)');
    bg.addColorStop(1, 'rgba(3, 9, 14, 0.96)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, PIX, PIX);

    // —— 地形起伏（仅起伏关卡，36 m 网格 15×15）——
    if (f.relief) {
      if (this.reliefDirty || this.reliefAcc > 0.5) {
        this.reliefAcc = 0;
        this.reliefDirty = false;
        this.lastReliefX = f.tankX;
        this.lastReliefZ = f.tankZ;
      }
      const cell = 32;
      const n = 7;
      const gx0 = Math.round(f.tankX / cell) * cell;
      const gz0 = Math.round(f.tankZ / cell) * cell;
      let hmin = Infinity, hmax = -Infinity;
      const hs: number[][] = [];
      for (let iz = -n; iz <= n; iz++) {
        const row: number[] = [];
        for (let ix = -n; ix <= n; ix++) {
          const h = groundAt(gx0 + ix * cell, gz0 + iz * cell);
          row.push(h);
          if (h < hmin) hmin = h;
          if (h > hmax) hmax = h;
        }
        hs.push(row);
      }
      const span = Math.max(1, hmax - hmin);
      for (let iz = -n; iz < n; iz++) {
        for (let ix = -n; ix < n; ix++) {
          const h = (hs[iz + n][ix + n] + hs[iz + n + 1][ix + n] + hs[iz + n][ix + n + 1] + hs[iz + n + 1][ix + n + 1]) * 0.25;
          const t = (h - hmin) / span;
          // 低处深蓝黑 → 高处暖沙色带
          const r = Math.round(8 + t * 54);
          const g = Math.round(20 + t * 46);
          const b = Math.round(30 + t * 22);
          const [x0, y0] = toScreen(gx0 + ix * cell - f.tankX - cell * 0.5, gz0 + iz * cell - f.tankZ - cell * 0.5);
          const [x1, y1] = toScreen(gx0 + (ix + 1) * cell - f.tankX - cell * 0.5, gz0 + (iz + 1) * cell - f.tankZ - cell * 0.5);
          ctx.fillStyle = `rgba(${r},${g},${b},${0.34 + t * 0.26})`;
          const px = Math.min(x0, x1) - 1;
          const py = Math.min(y0, y1) - 1;
          ctx.fillRect(px, py, Math.abs(x1 - x0) + 2, Math.abs(y1 - y0) + 2);
        }
      }
    }

    // —— 障碍物 ——
    ctx.fillStyle = 'rgba(130, 176, 196, 0.30)';
    for (const c of f.colliders) {
      const dx = c.x - f.tankX;
      const dz = c.z - f.tankZ;
      if (Math.hypot(dx, dz) > RANGE_M + c.r) continue;
      const [x, y] = toScreen(dx, dz);
      const rr = Math.max(1.5, Math.min(14, c.r * k));
      if (c.kind === 'ring') {
        ctx.strokeStyle = 'rgba(150, 190, 210, 0.34)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.stroke();
      } else if (c.kind === 'mesa' || c.kind === 'shard') {
        ctx.beginPath();
        ctx.moveTo(x, y - rr);
        ctx.lineTo(x + rr * 0.86, y + rr * 0.5);
        ctx.lineTo(x - rr * 0.86, y + rr * 0.5);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // —— 距离环 ——
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(96, 190, 220, 0.20)';
    for (const rr of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R);
    ctx.lineTo(cx, cy + R);
    ctx.stroke();

    // —— 雷达扫描扇区（世界方位角 → canvas 角度 = −π/2 − (θ − yaw)）——
    const sweepAng = -Math.PI / 2 - (f.radarWorldYaw - yaw);
    const wedge = 0.85;
    for (let i = 0; i < 7; i++) {
      const a0 = sweepAng - wedge * ((i + 1) / 7);
      const a1 = sweepAng - wedge * (i / 7);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a0, a1);
      ctx.closePath();
      ctx.fillStyle = `rgba(84, 222, 255, ${0.035 + 0.075 * (i / 7)})`;
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(130, 238, 255, 0.72)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAng) * R, cy + Math.sin(sweepAng) * R);
    ctx.stroke();

    // —— Echo 扩散环 ——
    for (const e of this.echoRings) {
      const age = this.time - e.t0;
      const u = Math.max(0, Math.min(1, age / 2.2));
      const [x, y] = toScreen(e.x - f.tankX, e.z - f.tankZ);
      ctx.strokeStyle = `rgba(120, 226, 255, ${0.55 * (1 - u)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(2, e.radius * (1 - Math.pow(1 - u, 2)) * k), 0, Math.PI * 2);
      ctx.stroke();
    }

    // —— 接触目标（雷达红 / Echo 琥珀）——
    for (const c of this.contacts.values()) {
      const age = this.time - c.seenT;
      const a = age < CONTACT_HOLD - CONTACT_FADE ? 1 : Math.max(0, 1 - (age - (CONTACT_HOLD - CONTACT_FADE)) / CONTACT_FADE);
      const [x, y] = toScreen(c.x - f.tankX, c.z - f.tankZ);
      const fresh = Math.max(0, 1 - age / 1.6);
      const col = c.src === 'echo' ? '255, 176, 64' : '255, 84, 72';
      if (c.kind === 'tank') {
        ctx.fillStyle = `rgba(${col}, ${a})`;
        ctx.strokeStyle = `rgba(${col}, ${a * 0.9})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.rect(x - 7, y - 7, 14, 14);
        ctx.fill();
        ctx.stroke();
        if (fresh > 0) {
          ctx.strokeStyle = `rgba(${col}, ${fresh * 0.8})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 10 + (1 - fresh) * 16, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = `rgba(${col}, ${a})`;
        ctx.beginPath();
        ctx.arc(x, y, 4.6, 0, Math.PI * 2);
        ctx.fill();
        if (fresh > 0) {
          ctx.strokeStyle = `rgba(${col}, ${fresh * 0.7})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(x, y, 6 + (1 - fresh) * 9, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // —— 来袭敌弹（红色三角）——
    for (const th of f.threats) {
      const dx = th.x - f.tankX;
      const dz = th.z - f.tankZ;
      const dist = Math.hypot(dx, dz);
      if (dist > RANGE_M) continue;
      const [x, y] = toScreen(dx, dz);
      ctx.fillStyle = 'rgba(255, 70, 60, 0.95)';
      ctx.beginPath();
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x + 6, y + 5);
      ctx.lineTo(x - 6, y + 5);
      ctx.closePath();
      ctx.fill();
    }
    // —— APS 拦截弹（青色小点 + 尾迹）——
    for (const it of f.interceptors) {
      const [x, y] = toScreen(it.x - f.tankX, it.z - f.tankZ);
      ctx.fillStyle = 'rgba(140, 236, 255, 0.95)';
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // —— 友方无人机（青色菱形）——
    for (const d of f.drones) {
      if (d.state === 'cap') continue;
      const [x, y] = toScreen(d.x - f.tankX, d.z - f.tankZ);
      ctx.fillStyle = d.state === 'down' ? 'rgba(255, 130, 60, 0.9)' : 'rgba(92, 240, 255, 0.95)';
      ctx.beginPath();
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x + 6.5, y);
      ctx.lineTo(x, y + 8);
      ctx.lineTo(x - 6.5, y);
      ctx.closePath();
      ctx.fill();
    }

    // —— 友军装甲群（青绿方块）——
    for (const fr of f.friendlies) {
      if (!fr.alive) continue;
      const dx = fr.x - f.tankX;
      const dz = fr.z - f.tankZ;
      if (Math.hypot(dx, dz) > RANGE_M + 6) continue;
      const [x, y] = toScreen(dx, dz);
      ctx.fillStyle = 'rgba(88, 242, 200, 0.92)';
      ctx.strokeStyle = 'rgba(4, 26, 20, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(x - 5.5, y - 5.5, 11, 11);
      ctx.fill();
      ctx.stroke();
    }

    // —— 玩家箭头（居中，恒朝上）——
    ctx.fillStyle = 'rgba(255, 196, 92, 0.98)';
    ctx.strokeStyle = 'rgba(20, 14, 4, 0.9)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 18);
    ctx.lineTo(cx + 11, cy + 12);
    ctx.lineTo(cx, cy + 5);
    ctx.lineTo(cx - 11, cy + 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 视界扇形（车头方向 60°）
    ctx.fillStyle = 'rgba(255, 200, 110, 0.07)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R * 0.55, -Math.PI / 2 - Math.PI / 6, -Math.PI / 2 + Math.PI / 6);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // —— 外圈刻度 + 北向标记 ——
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 214, 244, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, R + 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(110, 214, 244, 0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const r0 = R + 2;
      const r1 = R + (i % 6 === 0 ? 11 : 6);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
    // 北向：世界 −Z 方位角 θ=π（atan2(x,z) 约定：x=0,z=−1 → atan2(0,−1)=π）
    const northAng = -Math.PI / 2 - (Math.PI - yaw);
    const nx = cx + Math.cos(northAng) * (R - 15);
    const ny = cy + Math.sin(northAng) * (R - 15);
    ctx.fillStyle = 'rgba(255, 236, 170, 0.95)';
    ctx.font = 'bold 26px "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    ctx.restore();
    void SIZE;
  }

  /** 调试/验收状态 */
  debugState(): {
    contacts: number;
    contactList: Array<{ key: string; src: string; age: number; x: number; z: number }>;
    sweeps: number;
    radarReveals: number;
    echoReveals: number;
    frames: number;
    echoRings: number;
    hasFrame: boolean;
    friendlies: number;
  } {
    return {
      contacts: this.contacts.size,
      contactList: [...this.contacts.values()].map((c) => ({ key: c.key, src: c.src, age: Number((this.time - c.seenT).toFixed(2)), x: Number(c.x.toFixed(1)), z: Number(c.z.toFixed(1)) })),
      sweeps: this.stats.sweeps,
      radarReveals: this.stats.radarReveals,
      echoReveals: this.stats.echoReveals,
      frames: this.stats.frames,
      echoRings: this.echoRings.length,
      hasFrame: this.lastFrame !== null,
      friendlies: this.lastFrame ? this.lastFrame.friendlies.length : 0,
    };
  }
}