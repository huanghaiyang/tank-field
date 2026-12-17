import * as THREE from 'three';
import { sound } from './audio';
import type { Effects } from './effects';
import type { EnemyTanks, IncomingThreat } from './enemy_tanks';

/** 主动防御系统（APS）：探测来袭炮弹 → 进入拦截窗口 → 电磁脉冲破片拦截（空中爆闪 + 音效 + 敌坦压制）。 */

export class ApsSystem {
  enabled = true;
  ready = true;
  cooldown = 0;
  cooldownTime = 1.7;
  charge = 1;
  intercepted = 0;
  lastIntercept: { pos: number[]; at: number } | null = null;
  lastInterceptPos: THREE.Vector3 | null = null;
  /** 拦截窗口：来袭炮弹距玩家车体 ≤ interceptRange 米（或剩余飞行 < 0.16 s）时触发 */
  interceptRange = 42;
  /** 雷达预警距离：进入该范围的来袭炮弹才纳入待拦截队列 */
  engageRange = 100;
  private pending: IncomingThreat | null = null;
  private reaction = 0;
  private effects: Effects;
  private enemyTanks: EnemyTanks;
  private getPlayerPos: () => THREE.Vector3;

  constructor(effects: Effects, enemyTanks: EnemyTanks, getPlayerPos: () => THREE.Vector3) {
    this.effects = effects;
    this.enemyTanks = enemyTanks;
    this.getPlayerPos = getPlayerPos;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (!this.enabled) {
      this.pending = null;
      this.reaction = 0;
    }
    return this.enabled;
  }

  update(dt: number, threats: IncomingThreat[]): boolean {
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
    }
    this.charge = 1 - Math.min(1, this.cooldown / this.cooldownTime);
    this.ready = this.enabled && this.cooldown <= 0;
    if (!this.enabled) return false;

    const player = this.getPlayerPos();
    let best: IncomingThreat | null = null;
    let bestD = Infinity;
    for (const th of threats) {
      if (th.remaining <= 0.015) continue;
      if (th.distToPlayer > this.engageRange) continue;
      if (th.distToPlayer < bestD) {
        bestD = th.distToPlayer;
        best = th;
      }
    }
    if (this.cooldown > 0 || !best) {
      this.pending = null;
      this.reaction = Math.max(0, this.reaction - dt * 2);
      return false;
    }

    // 触发条件：炮弹进入 42 m 拦截窗口，或即将落地（高速/低帧率兜底）
    const inWindow = best.distToPlayer <= this.interceptRange || best.remaining <= 0.17;
    if (!inWindow) {
      this.pending = null;
      return false;
    }
    if (!this.pending || this.pending.shellId !== best.shellId) {
      this.pending = best;
      this.reaction = 0; // 拦截弹已预装填：进入窗口立即起爆
    }
    this.reaction -= dt;
    if (this.reaction > 0) return false;

    // 起爆位置：取当前弹体位置（若已极度接近地面则稍向前推，保持在车体前方空中）
    const burstPos = best.pos.clone();
    const groundY = burstPos.y;
    if (groundY < 3.2) burstPos.y = 3.2;
    const dx = burstPos.x - player.x;
    const dz = burstPos.z - player.z;
    const hd = Math.hypot(dx, dz);
    if (hd > 36) {
      // 保证爆点处于车体 36 m 内的空中
      const k = 36 / hd;
      burstPos.x = player.x + dx * k;
      burstPos.z = player.z + dz * k;
      burstPos.y = Math.max(burstPos.y, 3.4);
    }
    this.effects.airBurst(burstPos);
    this.effects.cancelShot(best.shotId);
    this.enemyTanks.notifyIntercepted(best.shellId);
    sound.play('aps', { gain: 1.15, rate: 1.0 + Math.random() * 0.06 });
    this.effects.shake = Math.max(this.effects.shake, 0.22);
    this.intercepted++;
    this.cooldown = this.cooldownTime;
    this.ready = false;
    this.charge = 0;
    this.pending = null;
    this.reaction = 0;
    this.lastInterceptPos = burstPos;
    this.lastIntercept = { pos: burstPos.toArray(), at: performance.now() };
    return true;
  }

  debugState(): {
    enabled: boolean;
    ready: boolean;
    cooldown: number;
    charge: number;
    intercepted: number;
    range: number;
    engageRange: number;
    last: { pos: number[]; at: number } | null;
  } {
    return {
      enabled: this.enabled,
      ready: this.ready,
      cooldown: Number(this.cooldown.toFixed(2)),
      charge: Number(this.charge.toFixed(2)),
      intercepted: this.intercepted,
      range: this.interceptRange,
      engageRange: this.engageRange,
      last: this.lastIntercept,
    };
  }
}