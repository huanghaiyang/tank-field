/**
 * 本地火控 / 弹道求解器 —— 纯前端单机实现（无后端、无网络请求）。
 *
 * 物理模型：半隐式欧拉 240 Hz + 重力 9.81 m/s² + 二次空气阻力（drag 1.8e-4）。
 * 落点碰撞面（按先后取最早命中）：
 *   1) 当前关卡地形高度场（试炼场 y=0；沙漠关卡 = desertHeight 沙丘 + 河床）
 *   2) 场景遮挡体（棱镜晶柱 / 货运残骸 / 岩石 / 台地 / 环轨 / 敌坦包围球，见 obstacles.ts）
 * 开火时的可视弹丸、HUD 火控读数与落点指示器全部由同一个求解器驱动，物理完全一致。
 */
import { groundAt } from './terrain';
import { pointInAny, segmentHit, type ObstacleKind } from './obstacles';

export type Vec3 = [number, number, number];

export const PREVIEW_MUZZLE_VELOCITY = 260;
export const PREVIEW_GRAVITY = 9.81;
export const PREVIEW_DRAG = 0.00018;

export interface FireRequest {
  origin: Vec3;
  dir: Vec3;
  muzzle_velocity?: number;
  power?: number;
  gravity?: number;
  drag?: number;
  /** 保留字段（兼容旧调用）：落点碰撞面始终取「当前关卡地形 + 遮挡体」，此字段不再影响结果 */
  terrain?: 'desert' | 'flat';
}

export interface FireSolution {
  ok: boolean;
  shot_id: number;
  /** 解算时刻（unix 秒）；敌军弹丸自建解算对象时可省略 */
  at?: number;
  solver: string;
  muzzle_velocity: number;
  power: number;
  gravity: number;
  drag: number;
  dir: Vec3;
  time_of_flight: number;
  range: number;
  apex: number;
  steps: number;
  impact: Vec3;
  /** 弹丸最终命中的表面类型：terrain = 地形；其余为遮挡体类型（敌军自建解算对象时可省略） */
  hit_kind?: 'terrain' | ObstacleKind;
  samples: Vec3[];
}

export interface ShotSummary {
  id: number;
  at: number;
  range: number;
  tof: number;
  apex: number;
  speed: number;
  impact: Vec3;
  hit_kind?: 'terrain' | ObstacleKind;
}

/** 轻量弹道结果（不记录采样点，供落点指示器 / 提前量迭代高频调用） */
export interface ImpactResult {
  x: number;
  y: number;
  z: number;
  range: number;
  tof: number;
  apex: number;
  steps: number;
  kind: 'terrain' | ObstacleKind;
}

let shotSeq = 0;

/**
 * 240 Hz 半隐式欧拉弹道积分核心（零 THREE 依赖、不分配采样数组）。
 * 返回的命中点已用线性插值 / 二分精化到表面（地形与遮挡体取沿弹道更早到达者）。
 */
export function integrateShot(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  speed: number,
  g: number,
  drag: number,
  samples?: Vec3[] | null
): ImpactResult {
  const dt = 1 / 240;
  const recordEvery = 8; // 每 1/30 s 记录一个采样点
  let px = ox, py = oy, pz = oz;
  let vx = dx * speed, vy = dy * speed, vz = dz * speed;
  let t = 0;
  let step = 0;
  let apex = py;
  if (samples) samples.push([px, py, pz]);
  let pg = groundAt(px, pz);
  let hitKind: 'terrain' | ObstacleKind = 'terrain';
  let ix = px, iy = py, iz = pz;
  let tof = 0;
  let hit = false;

  while (t < 30) {
    const vm = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx += -drag * vm * vx * dt;
    vy += (-g - drag * vm * vy) * dt;
    vz += -drag * vm * vz * dt;
    const cx = px, cy = py, cz = pz; // 上一步位置
    px += vx * dt;
    py += vy * dt;
    pz += vz * dt;
    t += dt;
    step += 1;
    if (py > apex) apex = py;

    // 1) 地形：高度场跨越检测 + 线性插值到表面
    const ng = groundAt(px, pz);
    let fTerrain = -1;
    if (py <= ng && cy >= pg) {
      const denom = cy - pg - (py - ng);
      fTerrain = denom > 1e-9 ? Math.min(1, Math.max(0, (cy - pg) / denom)) : 0;
    }

    // 2) 遮挡体：线段入体检测（步进末段二分求进入比例）
    let fObs = -1;
    let obsKind: ObstacleKind | null = null;
    const seg = segmentHit(cx, cy, cz, px, py, pz);
    if (seg) {
      fObs = seg.f;
      obsKind = seg.kind;
    }

    if (fTerrain >= 0 || fObs >= 0) {
      if (fObs >= 0 && (fTerrain < 0 || fObs <= fTerrain)) {
        // 遮挡体更早被命中
        const f = fObs;
        ix = cx + (px - cx) * f;
        iy = cy + (py - cy) * f;
        iz = cz + (pz - cz) * f;
        tof = t - dt + dt * f;
        hitKind = obsKind as ObstacleKind;
      } else {
        ix = cx + (px - cx) * fTerrain;
        iy = pg + (ng - pg) * fTerrain;
        iz = cz + (pz - cz) * fTerrain;
        tof = t - dt + dt * fTerrain;
        hitKind = 'terrain';
      }
      if (samples) samples.push([ix, iy, iz]);
      hit = true;
      break;
    }
    pg = ng;
    if (samples && step % recordEvery === 0) samples.push([px, py, pz]);
    if (samples && samples.length > 1200) break;
  }

  if (!hit) {
    ix = px; iy = py; iz = pz;
    tof = t;
    if (samples) samples.push([ix, iy, iz]);
  }
  const range = Math.hypot(ix - ox, iz - oz);
  return { x: ix, y: iy, z: iz, range, tof, apex, steps: step, kind: hitKind };
}

/** 轻量查询：给定炮口与单位射向，返回弹道落点（地形 + 遮挡体，取最早命中）。 */
export function quickImpact(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  v0 = PREVIEW_MUZZLE_VELOCITY,
  g = PREVIEW_GRAVITY,
  drag = PREVIEW_DRAG
): ImpactResult {
  const dl = Math.hypot(dx, dy, dz) || 1;
  return integrateShot(ox, oy, oz, dx / dl, dy / dl, dz / dl, v0, g, drag, null);
}

/** 主炮开火 / 火控面板使用的完整解算（记录每 1/30 s 采样点，供曳光弹与弹道轨迹渲染）。 */
export function solveFire(req: FireRequest): FireSolution {
  const dl = Math.hypot(req.dir[0], req.dir[1], req.dir[2]) || 1;
  const dir: Vec3 = [req.dir[0] / dl, req.dir[1] / dl, req.dir[2] / dl];
  const power = req.power ?? 1;
  const speed = Math.min(5000, Math.max(10, (req.muzzle_velocity ?? PREVIEW_MUZZLE_VELOCITY) * power));
  const g = Math.min(50, Math.max(0, req.gravity ?? PREVIEW_GRAVITY));
  const drag = Math.min(2, Math.max(0, req.drag ?? PREVIEW_DRAG));
  const samples: Vec3[] = [];
  const r = integrateShot(req.origin[0], req.origin[1], req.origin[2], dir[0], dir[1], dir[2], speed, g, drag, samples);
  shotSeq = (shotSeq + 1) % 100000;
  return {
    ok: true,
    shot_id: shotSeq,
    at: Date.now() / 1000,
    solver: 'local-euler-240Hz',
    muzzle_velocity: speed,
    power,
    gravity: g,
    drag,
    dir,
    time_of_flight: r.tof,
    range: r.range,
    apex: r.apex,
    steps: r.steps,
    impact: [r.x, r.y, r.z],
    hit_kind: r.kind,
    samples,
  };
}

/** 供调试钩子使用：判断某点是否在遮挡体内（返回类型名或 null） */
export function blockerAt(x: number, y: number, z: number): ObstacleKind | null {
  return pointInAny(x, y, z);
}