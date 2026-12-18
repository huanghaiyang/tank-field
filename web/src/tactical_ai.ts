// ---------------------------------------------------------------------------
// 轻量级战术 AI 模块（纯 TypeScript，无外部依赖、不依赖 three）
//   · 双方共享黑板（blackboard）：敌我单位位置 / 速度 / 血量快照在两个类之间解耦传递
//   · 编队（FormationLayout）：楔形 / 横队 / 钳形两翼 / 包围环槽位计算
//   · 角色（RoleKind）：领队 / 左翼 / 右翼 / 侧包抄 / 压制 / 跃进 / 后卫 / 侦察
//   · 战术（TacticKind）：advance / pincer / encircle / hold / overwatch / bound /
//     flank / retreat / regroup
//   · 寻路避障（WaypointPlanner）：侧向偏移、友军分离、障碍绕行、卡死检测脱困
//   · 地形与障碍评估：反斜面选点、视线遮挡回调（由接入方注入具体采样实现）
// ---------------------------------------------------------------------------

export type Vec2 = [number, number];
export type Side = 'enemy' | 'friendly';

export type RoleKind =
  | 'leader'
  | 'wingL'
  | 'wingR'
  | 'flanker'
  | 'suppressor'
  | 'bounder'
  | 'rearGuard'
  | 'scout';

export type TacticKind =
  | 'advance'
  | 'pincer'
  | 'encircle'
  | 'hold'
  | 'overwatch'
  | 'bound'
  | 'flank'
  | 'retreat'
  | 'regroup';

/** 黑板上的单位快照（位置 / 速度 / 血量 / 存活） */
export interface Contact {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** 血量比例 0..1 */
  hpFrac: number;
  alive: boolean;
}

/** 接入方向战术模块的单位最小抽象 */
export interface UnitLike {
  id: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  hpFrac: number;
  alive: boolean;
  group: number;
  role: RoleKind;
  tactic: TacticKind;
}

// ---------------------------------------------------------------------------
// 数学工具（纯 2D，x-z 平面）
// ---------------------------------------------------------------------------

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function dist2(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return dx * dx + dz * dz;
}

export function dist(ax: number, az: number, bx: number, bz: number): number {
  return Math.sqrt(dist2(ax, az, bx, bz));
}

export function shortestAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** 方向角 → 单位向量 */
export function angleVec(ang: number): Vec2 {
  return [Math.sin(ang), Math.cos(ang)];
}

/** 单位向量 → 方向角 */
export function vecAngle(x: number, z: number): number {
  return Math.atan2(x, z);
}

/** 向量旋转 90° 侧向：side=+1 左，-1 右（俯视 x-z 平面） */
export function lateral(x: number, z: number, side: number): Vec2 {
  return [z * side, -x * side];
}

// ---------------------------------------------------------------------------
// 双方共享黑板：EnemyTanks / FriendlyTanks 各自上报本侧快照，互取对方接触目标
// ---------------------------------------------------------------------------

const board: Record<Side, Contact[]> = { enemy: [], friendly: [] };

/** 上报本侧单位快照（每帧由所属类调用，传入存活 + 战损单位） */
export function reportContacts(side: Side, contacts: Contact[]): void {
  board[side] = contacts;
}

/** 取对方侧接触目标 */
export function opposingContacts(side: Side): Contact[] {
  return side === 'enemy' ? board.friendly : board.enemy;
}

/** 取本侧黑板快照 */
export function ownContacts(side: Side): Contact[] {
  return board[side];
}

/** 友军伤害桥接接口（由 FriendlyTanks 实现并绑定；敌方炮弹落点结算时回调） */
export interface FriendlyDamageTarget {
  damageAt(pos: { x: number; y: number; z: number }, radius: number, dmg: number): {
    hit: boolean;
    killed: boolean;
    dmg: number;
  };
}

let friendlyRef: FriendlyDamageTarget | null = null;

export function bindFriendlyTanks(inst: FriendlyDamageTarget | null): void {
  friendlyRef = inst;
}

export function friendlyDamageTarget(): FriendlyDamageTarget | null {
  return friendlyRef;
}

// ---------------------------------------------------------------------------
// 编队槽位计算
// ---------------------------------------------------------------------------

export class FormationLayout {
  /** 楔形槽位（领队居中靠前，两翼与后梯队跟进）；[横向偏移 +左, 纵深偏移 +后] */
  static wedgeSlots(count: number): Array<Vec2> {
    const base: Array<Vec2> = [
      [0, 0], [-8, 5], [8, 5], [-16, 10], [16, 10], [-24, 15], [24, 15], [-8, 22], [8, 22], [0, 28],
    ];
    const out: Array<Vec2> = [];
    for (let i = 0; i < count; i++) out.push(base[i % base.length]);
    return out;
  }

  /** 横队：沿垂直于前进方向的横线展开，spacing 为车间距 m */
  static lineFront(count: number, index: number, spacing: number): Vec2 {
    const center = (count - 1) / 2;
    return [(index - center) * spacing, 0];
  }

  /** 钳形攻势：按编号分配左翼 / 右翼与对应 group */
  static pincerWing(index: number, total: number): { group: number; role: RoleKind; side: -1 | 1 } {
    const half = Math.max(1, Math.ceil(total / 2));
    if (index < half) return { group: 0, role: index === 0 ? 'leader' : 'wingL', side: -1 };
    return { group: 1, role: index === half ? 'leader' : 'wingR', side: 1 };
  }

  /**
   * 包围环：槽位方位角（相对目标）+ 环半径（ringMin..ringMax，随收缩推进）。
   * @param shrink 0..1 收缩进度，1 = 抵近内环
   */
  static encircleSlot(
    index: number,
    total: number,
    ringMin: number,
    ringMax: number,
    shrink: number,
  ): { angle: number; radius: number } {
    const angle = (index / Math.max(1, total)) * Math.PI * 2 + Math.PI / total;
    const radius = lerp(ringMax, ringMin, clamp(shrink, 0, 1));
    return { angle, radius };
  }
}

// ---------------------------------------------------------------------------
// 路点规划器：侧向偏移 / 友军分离 / 障碍绕行 / 卡死脱困
// ---------------------------------------------------------------------------

export interface PlanAllies {
  x: number;
  z: number;
  speed: number;
}

export interface PlanInput {
  /** 单位编号（卡死记录分桶用） */
  id: number;
  x: number;
  z: number;
  yaw: number;
  /** 目标路点（世界 x-z） */
  target: Vec2;
  allies: PlanAllies[];
  /** 友军分离半径 m（默认 12） */
  separationRadius?: number;
  /** 障碍 / 遮挡判定回调：段 a→b 是否被阻挡 */
  blocked?: (ax: number, az: number, bx: number, bz: number) => boolean;
  /** 卡死时绕行方向（+1 左 / -1 右），缺省按编号奇偶 */
  detourSide?: number;
}

export interface PlanOutput {
  waypoint: Vec2;
  /** 分离 steering 侧向偏置 -1..1 */
  steerBias: number;
  /** 本帧是否判定卡死 */
  stuck: boolean;
  /** 建议速度比例 0..1 */
  speedRatio: number;
}

interface StuckState {
  t: number;
  lastX: number;
  lastZ: number;
  detour: Vec2 | null;
  detourT: number;
}

export class WaypointPlanner {
  private stuck = new Map<number, StuckState>();

  /** 清除某单位的卡死记录（重生 / 重部署时调用） */
  reset(id: number): void {
    this.stuck.delete(id);
  }

  plan(dt: number, inp: PlanInput): PlanOutput {
    const sepR = inp.separationRadius ?? 12;
    const [tx, tz] = inp.target;

    // ---- 友军分离：靠近的友军产生排斥向量，避免扎堆 / 重叠 ----
    let pushX = 0;
    let pushZ = 0;
    let steerBias = 0;
    for (const a of inp.allies) {
      const d2 = dist2(inp.x, inp.z, a.x, a.z);
      if (d2 > sepR * sepR || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const w = (1 - d / sepR) * 1.6;
      pushX += ((inp.x - a.x) / d) * w;
      pushZ += ((inp.z - a.z) / d) * w;
      const fx = Math.sin(inp.yaw);
      const fz = Math.cos(inp.yaw);
      const lx = fz, lz = -fx;
      steerBias += (lx * (inp.x - a.x) + lz * (inp.z - a.z)) / d;
    }

    // ---- 目标方向 + 分离叠加 ----
    let dx = tx - inp.x + pushX;
    let dz = tz - inp.z + pushZ;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;

    // ---- 障碍 / 遮挡：直线被挡 → 切侧向绕行路点 ----
    let blocked = false;
    if (inp.blocked) blocked = inp.blocked(inp.x, inp.z, tx, tz);
    if (blocked) {
      const side = inp.detourSide ?? 1;
      const lat = lateral(dx, dz, side);
      dx = dx * 0.35 + lat[0] * 0.9;
      dz = dz * 0.35 + lat[1] * 0.9;
      const nl = Math.hypot(dx, dz) || 1;
      dx /= nl;
      dz /= nl;
    }

    // ---- 卡死检测：位移持续不足则进入脱困绕行 ----
    const prev = this.stuck.get(inp.id);
    let stuck = false;
    let detour: Vec2 | null = null;

    if (prev) {
      prev.t += dt;
      const moved = dist(prev.lastX, prev.lastZ, inp.x, inp.z);
      if (prev.detourT > 0) {
        prev.detourT -= dt;
        detour = prev.detour;
        stuck = true;
        if (prev.detourT <= 0) {
          prev.detour = null;
          prev.t = 0;
          prev.lastX = inp.x;
          prev.lastZ = inp.z;
        }
      } else if (prev.t > 1.1 && moved < 1.0) {
        // 行进中几乎未位移 → 卡死：向侧方甩一个脱困路点
        const side = inp.detourSide ?? 1;
        const lat = lateral(dx, dz, side);
        detour = [inp.x + lat[0] * 18, inp.z + lat[1] * 18];
        prev.detour = detour;
        prev.detourT = 2.6;
        stuck = true;
      } else if (prev.t > 1.1) {
        prev.t = 0;
        prev.lastX = inp.x;
        prev.lastZ = inp.z;
      }
    } else {
      this.stuck.set(inp.id, { t: 0, lastX: inp.x, lastZ: inp.z, detour: null, detourT: 0 });
    }

    let waypoint: Vec2;
    if (detour) {
      waypoint = detour;
    } else {
      const reach = Math.hypot(tx - inp.x, tz - inp.z);
      waypoint = reach < 8 ? [inp.x, inp.z] : [tx, tz];
    }

    const targetDist = Math.hypot(waypoint[0] - inp.x, waypoint[1] - inp.z);
    const speedRatio = targetDist < 10 ? 0.4 : 1;

    return { waypoint, steerBias: clamp(steerBias, -1, 1), stuck, speedRatio };
  }
}

// ---------------------------------------------------------------------------
// 战术指挥：本侧战术选择 / 角色分配 / 威胁选目标 / 撤退重整 / 交替掩护轮换
// ---------------------------------------------------------------------------

export interface DirectorConfig {
  side: Side;
  /** 距锚点 ≤ 此距离进入交火（overwatch / bound） */
  engageDist: number;
  /** 距锚点 ≤ 此距离进入钳形攻势 */
  pincerDist: number;
  /** 距锚点 ≤ 此距离进入包围 */
  encircleDist: number;
  /** 血量比例低于此值触发撤退 */
  retreatHp: number;
  /** 撤退后重整归队秒数 */
  regroupTime: number;
  /** 交替掩护轮换秒数 */
  overwatchSwap: number;
  /** 包围内环半径 m */
  ringMin: number;
  /** 包围外环半径 m */
  ringMax: number;
}

export const DEFAULT_DIRECTOR_CONFIG: DirectorConfig = {
  side: 'enemy',
  engageDist: 300,
  pincerDist: 420,
  encircleDist: 240,
  retreatHp: 0.3,
  regroupTime: 9,
  overwatchSwap: 7,
  ringMin: 140,
  ringMax: 220,
};

export class TacticalDirector {
  private cfg: DirectorConfig;
  /** 本侧当前战术（高层） */
  tactic: TacticKind = 'advance';
  private phaseT = 0;
  private swapT = 0;
  private suppressorGroup = 0;
  private retreatUnits = new Map<number, number>();

  constructor(cfg: Partial<DirectorConfig>) {
    this.cfg = { ...DEFAULT_DIRECTOR_CONFIG, ...cfg };
  }

  /** 重置（重部署 / 重生时） */
  reset(): void {
    this.tactic = 'advance';
    this.phaseT = 0;
    this.swapT = 0;
    this.suppressorGroup = 0;
    this.retreatUnits.clear();
  }

  /**
   * 每帧驱动：根据敌我距离与存活态势选择本侧战术，并为各单位分配 group/role/tactic。
   * @param units   本侧单位（就地写回 group/role/tactic）
   * @param contacts 对方接触目标（已合并玩家等关键目标）
   * @param anchor  本侧编队锚点（世界 x-z）
   */
  update(dt: number, units: UnitLike[], contacts: Contact[], anchor: Vec2): void {
    this.phaseT += dt;
    this.swapT += dt;

    const alive = units.filter((u) => u.alive);
    const hostiles = contacts.filter((c) => c.alive);

    // 最近敌距（相对锚点）
    let nearest = Infinity;
    for (const c of hostiles) nearest = Math.min(nearest, dist(anchor[0], anchor[1], c.x, c.z));

    if (hostiles.length === 0) {
      this.tactic = 'advance';
    } else if (nearest > this.cfg.pincerDist) {
      this.tactic = 'advance';
    } else if (nearest > this.cfg.encircleDist) {
      this.tactic = 'pincer';
    } else {
      // 近距离：包围收缩 与 交替掩护 交替轮换
      if (this.swapT >= this.cfg.overwatchSwap) {
        this.swapT = 0;
        this.suppressorGroup = this.suppressorGroup === 0 ? 1 : 0;
      }
      this.tactic = Math.floor(this.phaseT / this.cfg.overwatchSwap) % 2 === 0 ? 'encircle' : 'overwatch';
    }

    const total = Math.max(1, alive.length);
    alive.forEach((u, i) => {
      // 撤退 / 重整优先级最高：低血量或模块受损单位脱离接触
      const retreatT = this.retreatUnits.get(u.id);
      if (retreatT !== undefined) {
        if (retreatT > this.cfg.regroupTime) {
          this.retreatUnits.delete(u.id);
          u.tactic = 'regroup';
        } else {
          this.retreatUnits.set(u.id, retreatT + dt);
          u.tactic = 'retreat';
        }
        return;
      }
      if (u.hpFrac < this.cfg.retreatHp) {
        this.retreatUnits.set(u.id, 0);
        u.tactic = 'retreat';
        return;
      }

      switch (this.tactic) {
        case 'pincer': {
          const wing = FormationLayout.pincerWing(i, total);
          u.group = wing.group;
          u.role = wing.role;
          u.tactic = 'pincer';
          break;
        }
        case 'encircle': {
          u.group = 0;
          u.role = i === 0 ? 'leader' : 'flanker';
          u.tactic = 'encircle';
          break;
        }
        case 'overwatch':
        case 'hold': {
          u.group = i % 2;
          u.role = u.group === this.suppressorGroup ? 'suppressor' : 'bounder';
          u.tactic = u.role === 'suppressor' ? 'overwatch' : 'bound';
          break;
        }
        default: {
          u.group = 0;
          u.role = i === 0 ? 'leader' : i < 3 ? 'wingL' : 'wingR';
          u.tactic = 'advance';
        }
      }
    });
  }

  /** 标记某单位进入撤退（外部因模块受损 / 被压制调用） */
  markRetreat(id: number): void {
    if (!this.retreatUnits.has(id)) this.retreatUnits.set(id, 0);
  }

  /** 撤退计时（由 update 推进；查询单位是否仍在撤退） */
  isRetreating(id: number): boolean {
    return this.retreatUnits.has(id);
  }

  /**
   * 威胁评估选目标：综合距离、暴露朝向、目标血量；优先近、弱、侧后之敌。
   * @returns 最优接触目标；无可用目标返回 null
   */
  pickTarget(unit: UnitLike, contacts: Contact[], allies: UnitLike[]): Contact | null {
    let best: Contact | null = null;
    let bestScore = -Infinity;
    const alive = contacts.filter((c) => c.alive);
    if (alive.length === 0) return null;

    for (const c of alive) {
      const d = dist(unit.x, unit.z, c.x, c.z);
      if (d > 820) continue;
      // 距离权重：越近越高
      let score = 120 / (d + 25);
      // 目标血量低 → 优先补刀
      score += (1 - c.hpFrac) * 22;
      // 暴露度：目标朝向本单位（背对本单位得分更高）——用速度方向近似
      const cAng = Math.atan2(c.vx, c.vz);
      const toUnit = Math.atan2(unit.x - c.x, unit.z - c.z);
      const facingErr = Math.abs(shortestAngle(cAng - toUnit));
      if (facingErr > Math.PI * 0.6) score += 10; // 侧后暴露
      // 友军已集火该目标 → 小幅加分（配合友军各车）
      for (const a of allies) {
        if (!a.alive) continue;
        if (Math.hypot(a.x - c.x, a.z - c.z) < 60) score += 3;
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /**
   * 撤退路点：脱离接触方向后撤，优先选反斜面（相对接触点更低的遮蔽地形），
   * 再向己方集结点靠拢。groundAt 缺省时纯按水平距离脱离。
   */
  retreatWaypoint(
    unit: UnitLike,
    contact: Contact | null,
    rally: Vec2,
    groundAt?: (x: number, z: number) => number,
  ): Vec2 {
    let awayX: number;
    let awayZ: number;
    if (contact) {
      awayX = unit.x - contact.x;
      awayZ = unit.z - contact.z;
      const l = Math.hypot(awayX, awayZ) || 1;
      awayX /= l;
      awayZ /= l;
    } else {
      awayX = -Math.sin(unit.yaw);
      awayZ = -Math.cos(unit.yaw);
    }

    // 反斜面采样：脱离方向 ±35° 取 3 个候选，选接触点后方地势更低者
    let best: Vec2 = [unit.x + awayX * 130, unit.z + awayZ * 130];
    if (groundAt && contact) {
      const contactGround = groundAt(contact.x, contact.z);
      let bestRelief = Infinity;
      for (const k of [-0.6, 0, 0.6]) {
        const ang = Math.atan2(awayX, awayZ) + k;
        const v = angleVec(ang);
        const px = unit.x + v[0] * 120;
        const pz = unit.z + v[1] * 120;
        const relief = groundAt(px, pz) - contactGround;
        if (relief < bestRelief) {
          bestRelief = relief;
          best = [px, pz];
        }
      }
    }
    // 靠向集结点 60%
    best = [lerp(best[0], rally[0], 0.55), lerp(best[1], rally[1], 0.55)];
    return best;
  }

  /** 交替掩护：指定 group 本阶段角色 */
  overwatchRole(group: number): 'suppressor' | 'bounder' {
    return group === this.suppressorGroup ? 'suppressor' : 'bounder';
  }

  /** 包围环路点：围绕目标按槽位角度 + 收缩半径给出世界坐标 */
  encircleWaypoint(index: number, total: number, target: Vec2, shrink: number): Vec2 {
    const slot = FormationLayout.encircleSlot(index, total, this.cfg.ringMin, this.cfg.ringMax, shrink);
    return [target[0] + Math.sin(slot.angle) * slot.radius, target[1] + Math.cos(slot.angle) * slot.radius];
  }
}
