/**
 * 场景遮挡体（碰撞体）系统 —— 纯前端、无任何外部依赖。
 *
 * 解决的问题：此前的鼠标瞄准拾取与弹道预测只看「地形高度场」，导致光标指向棱镜晶柱 / 货运残骸 /
 * 岩石 / 台地 / 敌坦时瞄准点落到它们身后的沙地上，落点指示器也会「穿透」这些遮挡物。
 * 现在为沙漠关卡的所有实体道具建立解析碰撞体（与道具几何实测尺寸一致），并提供统一查询：
 *   - rayObstacles()   鼠标瞄准射线拾取（解析求交 + 2D DDA 网格加速）
 *   - pointInAny()     弹道每步点包含测试（静态网格 + 动态球体）
 *   - segmentHit()     弹道线段入体二分求精确落点
 *   - isOccludedFrom() 视线遮挡判定（相机 → 落点，供指示器 / 调试状态使用）
 *
 * 坐标约定与游戏一致：+Y 向上；yaw 绕 Y 轴，本地 → 世界：x' = x·cos + z·sin，z' = −x·sin + z·cos。
 */
import { groundAt } from './terrain';

export type ObstacleKind = 'shard' | 'wreck' | 'rock' | 'mesa' | 'ring' | 'tank';

export interface ColliderBase {
  kind: ObstacleKind;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}
/** 球链：沿一条脊线排列的一组球（用于带倾斜的锥形棱镜晶柱） */
export interface ChainCollider extends ColliderBase {
  type: 'chain';
  /** n×4：x, y, z, r */
  pts: Float32Array;
  n: number;
}
/** 偏航角 OBB（货运舱残骸） */
export interface BoxCollider extends ColliderBase {
  type: 'box';
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  cos: number;
  sin: number;
}
/** 偏航角椭球（岩石实例） */
export interface EllipsoidCollider extends ColliderBase {
  type: 'ellipsoid';
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
  cos: number;
  sin: number;
}
/** 竖直圆柱（远景平顶台地） */
export interface CylinderCollider extends ColliderBase {
  type: 'cylinder';
  cx: number;
  cz: number;
  y0: number;
  y1: number;
  r: number;
}
/** 竖直圆环（断裂环轨） */
export interface TorusCollider extends ColliderBase {
  type: 'torus';
  cx: number;
  cy: number;
  cz: number;
  R: number;
  tube: number;
  cos: number;
  sin: number;
}
export type Collider = ChainCollider | BoxCollider | EllipsoidCollider | CylinderCollider | TorusCollider;

export interface SphereCollider {
  cx: number;
  cy: number;
  cz: number;
  r: number;
  kind: ObstacleKind;
}

export interface RayHit {
  t: number;
  x: number;
  y: number;
  z: number;
  kind: ObstacleKind;
}

// ---------------------------------------------------------------------------
// 构造器
// ---------------------------------------------------------------------------
function base(kind: ObstacleKind, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): ColliderBase {
  return { kind, minX, minY, minZ, maxX, maxY, maxZ };
}

/** 球链：pts 为 [x,y,z,r, x,y,z,r, ...] */
export function makeChain(kind: ObstacleKind, pts: ArrayLike<number>): ChainCollider {
  const n = Math.floor(pts.length / 4);
  const arr = new Float32Array(pts);
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = arr[i * 4], y = arr[i * 4 + 1], z = arr[i * 4 + 2], r = arr[i * 4 + 3];
    if (x - r < minX) minX = x - r;
    if (x + r > maxX) maxX = x + r;
    if (y - r < minY) minY = y - r;
    if (y + r > maxY) maxY = y + r;
    if (z - r < minZ) minZ = z - r;
    if (z + r > maxZ) maxZ = z + r;
  }
  return { type: 'chain', ...base(kind, minX, minY, minZ, maxX, maxY, maxZ), pts: arr, n };
}

export function makeBox(kind: ObstacleKind, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number): BoxCollider {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const ex = Math.abs(cos) * hx + Math.abs(sin) * hz;
  const ez = Math.abs(sin) * hx + Math.abs(cos) * hz;
  return { type: 'box', ...base(kind, cx - ex, cy - hy, cz - ez, cx + ex, cy + hy, cz + ez), cx, cy, cz, hx, hy, hz, cos, sin };
}

export function makeEllipsoid(kind: ObstacleKind, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, yaw: number): EllipsoidCollider {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const ex = Math.abs(cos) * rx + Math.abs(sin) * rz;
  const ez = Math.abs(sin) * rx + Math.abs(cos) * rz;
  return { type: 'ellipsoid', ...base(kind, cx - ex, cy - ry, cz - ez, cx + ex, cy + ry, cz + ez), cx, cy, cz, rx, ry, rz, cos, sin };
}

export function makeCylinder(kind: ObstacleKind, cx: number, cz: number, y0: number, y1: number, r: number): CylinderCollider {
  return { type: 'cylinder', ...base(kind, cx - r, y0, cz - r, cx + r, y1, cz + r), cx, cz, y0, y1, r };
}

export function makeTorus(kind: ObstacleKind, cx: number, cy: number, cz: number, R: number, tube: number, yaw: number): TorusCollider {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const ex = Math.abs(cos) * (R + tube) + Math.abs(sin) * tube;
  const ez = Math.abs(sin) * (R + tube) + Math.abs(cos) * tube;
  return { type: 'torus', ...base(kind, cx - ex, cy - R - tube, cz - ez, cx + ex, cy + R + tube, cz + ez), cx, cy, cz, R, tube, cos, sin };
}

// ---------------------------------------------------------------------------
// 存储：静态碰撞体（空间哈希网格）+ 动态球体（敌坦等）
// ---------------------------------------------------------------------------
const CELL = 40;
let colliders: Collider[] = [];
let grid: Map<number, Collider[]> = new Map();
let dynamicSpheres: SphereCollider[] = [];
/** 含「可翻越岩石（kind=rock）」的网格单元：履带/车轮支撑查询可快速跳过无岩石的单元 */
let rockCells: Set<number> = new Set();

function cellKey(ix: number, iz: number): number {
  return ix * 8192 + iz;
}

/** 设置当前关卡的静态遮挡体（切换关卡时调用；试炼场传空数组） */
export function setStaticColliders(list: Collider[]): void {
  colliders = list;
  grid = new Map();
  rockCells = new Set();
  for (const c of colliders) {
    const ix0 = Math.floor(c.minX / CELL), ix1 = Math.floor(c.maxX / CELL);
    const iz0 = Math.floor(c.minZ / CELL), iz1 = Math.floor(c.maxZ / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = cellKey(ix, iz);
        let bucket = grid.get(k);
        if (!bucket) {
          bucket = [];
          grid.set(k, bucket);
        }
        bucket.push(c);
        if (c.kind === 'rock') rockCells.add(k);
      }
    }
  }
}

/** 每帧更新动态遮挡球（敌军坦克等）；传空数组清除 */
export function setDynamicSpheres(list: Array<{ x: number; z: number; y: number; r: number }>): void {
  dynamicSpheres.length = 0;
  for (const s of list) {
    dynamicSpheres.push({ cx: s.x, cy: s.y, cz: s.z, r: s.r, kind: 'tank' });
  }
}

export function clearObstacles(): void {
  setStaticColliders([]);
  dynamicSpheres.length = 0;
}

export function obstacleStats(): { staticCount: number; cells: number; dynamic: number } {
  return { staticCount: colliders.length, cells: grid.size, dynamic: dynamicSpheres.length };
}

// ---------------------------------------------------------------------------
// 单碰撞体：射线求交
// ---------------------------------------------------------------------------
function raySphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cy: number, cz: number, r: number): number {
  const mx = ox - cx, my = oy - cy, mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - r * r;
  if (c > 0 && b > 0) return -1; // 球在射线后方
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const t1 = -b - s;
  if (t1 > 0) return t1;
  const t2 = -b + s;
  return t2 > 0 ? t2 : -1;
}

function rayCollider(c: Collider, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number {
  switch (c.type) {
    case 'chain': {
      let best = -1;
      const pts = c.pts;
      for (let i = 0; i < c.n; i++) {
        const t = raySphere(ox, oy, oz, dx, dy, dz, pts[i * 4], pts[i * 4 + 1], pts[i * 4 + 2], pts[i * 4 + 3]);
        if (t > 0 && t < maxT && (best < 0 || t < best)) best = t;
      }
      return best;
    }
    case 'box': {
      // 变换到 OBB 本地系（仅偏航旋转）
      const rx = ox - c.cx, rz = oz - c.cz;
      const lox = rx * c.cos - rz * c.sin;
      const loz = rx * c.sin + rz * c.cos;
      const loy = oy - c.cy;
      const ldx = dx * c.cos - dz * c.sin;
      const ldz = dx * c.sin + dz * c.cos;
      const ldy = dy;
      let tmin = 0, tmax = maxT;
      // X
      if (Math.abs(ldx) < 1e-8) {
        if (Math.abs(lox) > c.hx) return -1;
      } else {
        let t1 = (-c.hx - lox) / ldx, t2 = (c.hx - lox) / ldx;
        if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
      // Y
      if (Math.abs(ldy) < 1e-8) {
        if (Math.abs(loy) > c.hy) return -1;
      } else {
        let t1 = (-c.hy - loy) / ldy, t2 = (c.hy - loy) / ldy;
        if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
      // Z
      if (Math.abs(ldz) < 1e-8) {
        if (Math.abs(loz) > c.hz) return -1;
      } else {
        let t1 = (-c.hz - loz) / ldz, t2 = (c.hz - loz) / ldz;
        if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
      return tmin > 0 ? tmin : (tmax > 0 ? 0.0001 : -1);
    }
    case 'ellipsoid': {
      const rx = ox - c.cx, rz = oz - c.cz;
      const lox = (rx * c.cos - rz * c.sin) / c.rx;
      const loz = (rx * c.sin + rz * c.cos) / c.rz;
      const loy = (oy - c.cy) / c.ry;
      const ldx = (dx * c.cos - dz * c.sin) / c.rx;
      const ldz = (dx * c.sin + dz * c.cos) / c.rz;
      const ldy = dy / c.ry;
      const a = ldx * ldx + ldy * ldy + ldz * ldz;
      const b = lox * ldx + loy * ldy + loz * ldz;
      const cc = lox * lox + loy * loy + loz * loz - 1;
      if (cc > 0 && b > 0) return -1;
      const disc = b * b - a * cc;
      if (disc < 0) return -1;
      const s = Math.sqrt(disc);
      const t1 = (-b - s) / a;
      if (t1 > 0) return t1 < maxT ? t1 : -1;
      const t2 = (-b + s) / a;
      return t2 > 0 && t2 < maxT ? t2 : -1;
    }
    case 'cylinder': {
      const mx = ox - c.cx, mz = oz - c.cz;
      let best = -1;
      const a = dx * dx + dz * dz;
      if (a > 1e-12) {
        const b = mx * dx + mz * dz;
        const cc = mx * mx + mz * mz - c.r * c.r;
        const disc = b * b - a * cc;
        if (disc >= 0) {
          const s = Math.sqrt(disc);
          for (const t of [(-b - s) / a, (-b + s) / a]) {
            if (t > 0 && t < maxT) {
              const y = oy + dy * t;
              if (y >= c.y0 && y <= c.y1) {
                best = t;
                break;
              }
            }
          }
        }
      }
      // 顶盖
      if (Math.abs(dy) > 1e-9) {
        const t = (c.y1 - oy) / dy;
        if (t > 0 && t < maxT && (best < 0 || t < best)) {
          const hx = mx + dx * t, hz = mz + dz * t;
          if (hx * hx + hz * hz <= c.r * c.r) best = t;
        }
      }
      return best;
    }
    case 'torus': {
      // 环面位于本地 XY 平面（厚度沿本地 Z）；求射线与该中平面的交点，再判是否落在圆环带内
      const rx = ox - c.cx, ry = oy - c.cy, rz = oz - c.cz;
      const lox = rx * c.cos - rz * c.sin, loz = rx * c.sin + rz * c.cos, loy = ry;
      const ldx = dx * c.cos - dz * c.sin, ldz = dx * c.sin + dz * c.cos, ldy = dy;
      if (Math.abs(ldz) < 1e-6) return -1;
      const t = -loz / ldz;
      if (t <= 0 || t >= maxT) return -1;
      const px = lox + ldx * t, py = loy + ldy * t;
      const q = Math.hypot(px, py);
      return Math.abs(q - c.R) <= c.tube ? t : -1;
    }
  }
}

// ---------------------------------------------------------------------------
// 单碰撞体：点包含测试
// ---------------------------------------------------------------------------
function pointInSphere(x: number, y: number, z: number, cx: number, cy: number, cz: number, r: number): boolean {
  const dx = x - cx, dy = y - cy, dz = z - cz;
  return dx * dx + dy * dy + dz * dz <= r * r;
}

function pointInCollider(c: Collider, x: number, y: number, z: number): boolean {
  if (x < c.minX || x > c.maxX || y < c.minY || y > c.maxY || z < c.minZ || z > c.maxZ) return false;
  switch (c.type) {
    case 'chain': {
      const pts = c.pts;
      for (let i = 0; i < c.n; i++) {
        if (pointInSphere(x, y, z, pts[i * 4], pts[i * 4 + 1], pts[i * 4 + 2], pts[i * 4 + 3])) return true;
      }
      return false;
    }
    case 'box': {
      const rx = x - c.cx, rz = z - c.cz;
      const lx = rx * c.cos - rz * c.sin;
      const lz = rx * c.sin + rz * c.cos;
      return Math.abs(lx) <= c.hx && Math.abs(y - c.cy) <= c.hy && Math.abs(lz) <= c.hz;
    }
    case 'ellipsoid': {
      const rx = x - c.cx, rz = z - c.cz;
      const lx = (rx * c.cos - rz * c.sin) / c.rx;
      const lz = (rx * c.sin + rz * c.cos) / c.rz;
      const ly = (y - c.cy) / c.ry;
      return lx * lx + ly * ly + lz * lz <= 1;
    }
    case 'cylinder': {
      if (y < c.y0 || y > c.y1) return false;
      const dx = x - c.cx, dz = z - c.cz;
      return dx * dx + dz * dz <= c.r * c.r;
    }
    case 'torus': {
      const rx = x - c.cx, ry = y - c.cy, rz = z - c.cz;
      const lx = rx * c.cos - rz * c.sin;
      const lz = rx * c.sin + rz * c.cos;
      const q = Math.hypot(lx, ry) - c.R;
      return q * q + lz * lz <= c.tube * c.tube;
    }
  }
}

// ---------------------------------------------------------------------------
// 公共查询
// ---------------------------------------------------------------------------

/** 点是否位于任意遮挡体内；返回遮挡体类型或 null */
export function pointInAny(x: number, y: number, z: number): ObstacleKind | null {
  for (let i = 0; i < dynamicSpheres.length; i++) {
    const s = dynamicSpheres[i];
    if (pointInSphere(x, y, z, s.cx, s.cy, s.cz, s.r)) return s.kind;
  }
  if (!colliders.length) return null;
  const bucket = grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!bucket) return null;
  for (let i = 0; i < bucket.length; i++) {
    if (pointInCollider(bucket[i], x, y, z)) return bucket[i].kind;
  }
  return null;
}

/**
 * 鼠标瞄准射线 vs 全部遮挡体：返回最近命中点（沿射线 t），无命中返回 null。
 * 动态球体（敌坦）直接测试；静态碰撞体沿 XZ 网格做 2D DDA 步进。
 */
export function rayObstacles(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): RayHit | null {
  let best = maxT;
  let kind: ObstacleKind | null = null;
  for (let i = 0; i < dynamicSpheres.length; i++) {
    const s = dynamicSpheres[i];
    const t = raySphere(ox, oy, oz, dx, dy, dz, s.cx, s.cy, s.cz, s.r);
    if (t > 0 && t < best) {
      best = t;
      kind = s.kind;
    }
  }
  if (colliders.length) {
    let ix = Math.floor(ox / CELL);
    let iz = Math.floor(oz / CELL);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const adx = Math.abs(dx), adz = Math.abs(dz);
    const tDeltaX = stepX !== 0 ? CELL / adx : Infinity;
    const tDeltaZ = stepZ !== 0 ? CELL / adz : Infinity;
    let tMaxX = stepX !== 0 ? (stepX > 0 ? (ix + 1) * CELL - ox : ox - ix * CELL) / adx : Infinity;
    let tMaxZ = stepZ !== 0 ? (stepZ > 0 ? (iz + 1) * CELL - oz : oz - iz * CELL) / adz : Infinity;
    let tCur = 0;
    let guard = 0;
    while (tCur <= best && guard++ < 600) {
      const bucket = grid.get(cellKey(ix, iz));
      if (bucket) {
        for (let i = 0; i < bucket.length; i++) {
          const c = bucket[i];
          const t = rayCollider(c, ox, oy, oz, dx, dy, dz, best);
          if (t > 0 && t < best) {
            best = t;
            kind = c.kind;
          }
        }
      }
      if (tMaxX < tMaxZ) {
        tCur = tMaxX;
        tMaxX += tDeltaX;
        ix += stepX;
      } else if (tMaxZ < Infinity) {
        tCur = tMaxZ;
        tMaxZ += tDeltaZ;
        iz += stepZ;
      } else {
        break;
      }
    }
  }
  if (kind === null) return null;
  return { t: best, x: ox + dx * best, y: oy + dy * best, z: oz + dz * best, kind };
}

export interface SegmentHit {
  f: number;
  kind: ObstacleKind;
}

/**
 * 线段 (p → q) 是否进入遮挡体：返回进入比例 f∈[0,1] 及遮挡体类型；未进入返回 null。
 * 用于弹道 240 Hz 步进检测：起点已在体内（如贴墙发射）时不触发，避免误判。
 */
export function segmentHit(px: number, py: number, pz: number, qx: number, qy: number, qz: number): SegmentHit | null {
  const k = pointInAny(qx, qy, qz);
  if (k === null) return null;
  if (pointInAny(px, py, pz) !== null) return null;
  let lo = 0, hi = 1;
  for (let i = 0; i < 9; i++) {
    const m = (lo + hi) * 0.5;
    if (pointInAny(px + (qx - px) * m, py + (qy - py) * m, pz + (qz - pz) * m) !== null) hi = m;
    else lo = m;
  }
  return { f: (lo + hi) * 0.5, kind: k };
}

/**
 * 视线遮挡判定：从 a（相机）到 b（落点）之间是否被地形或遮挡体挡住。
 * 仅用于指示器可见性调试状态与 HUD，不参与渲染（渲染由 GPU 深度测试逐像素处理）。
 */
export function isOccludedFrom(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1.5) return false;
  const steps = Math.min(360, Math.max(8, Math.ceil(len / 1.4)));
  const end = steps - 2; // 落点附近留出余量，避免把落点自身的遮挡体算进去
  for (let i = 2; i < end; i++) {
    const f = i / steps;
    const x = ax + dx * f, y = ay + dy * f, z = az + dz * f;
    if (y < groundAt(x, z)) return true;
    if (pointInAny(x, y, z) !== null) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 履带 / 悬挂支撑查询： (x,z) 处障碍体顶面高度的垂直探测
// ---------------------------------------------------------------------------
export interface TopHit {
  y: number;
  kind: ObstacleKind;
}

/**
 * 从 (x, fromY, z) 垂直向下探测障碍体顶面（取最高命中面）。
 * 忽略悬空的环轨（ring）与动态球（敌坦）；圆柱（台地）没有底面，按水平包含判定。
 * 起点位于高障碍体内部时（如残骸 / 高岩），射线从内部穿出仍会命中 → 返回低于 fromY 的表面。
 */
export function obstacleTopAt(x: number, z: number, fromY: number, groundY: number): TopHit | null {
  if (!colliders.length) return null;
  const bucket = grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!bucket) return null;
  const maxT = fromY - groundY + 0.6;
  let bestY = -Infinity;
  let kind: ObstacleKind | null = null;
  for (let i = 0; i < bucket.length; i++) {
    const c = bucket[i];
    if (c.kind === 'ring' || c.kind === 'tank') continue;
    if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
    if (c.type === 'cylinder') {
      const dx = x - c.cx, dz = z - c.cz;
      if (dx * dx + dz * dz <= c.r * c.r && c.y1 > groundY) {
        const y = Math.min(fromY, c.y1);
        if (y > bestY) {
          bestY = y;
          kind = c.kind;
        }
      }
      continue;
    }
    const t = rayCollider(c, x, fromY, z, 0, -1, 0, maxT);
    if (t > 0 && t <= maxT) {
      const y = fromY - t;
      if (y > bestY) {
        bestY = y;
        kind = c.kind;
      }
    }
  }
  return kind ? { y: bestY, kind } : null;
}

/**
 * 可翻越岩石的顶面高度：仅统计 kind=rock 且顶面高出地面不超过 maxRise 的碰撞体。
 * 没有命中返回 -Infinity。供负重轮 / 履带贴地支撑使用（无岩石单元走 O(1) 快速分支）。
 */
export function climbableTopAt(x: number, z: number, fromY: number, groundY: number, maxRise: number): number {
  if (rockCells.size === 0) return -Infinity;
  const key = cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
  if (!rockCells.has(key)) return -Infinity;
  const bucket = grid.get(key);
  if (!bucket) return -Infinity;
  const maxT = Math.max(0.01, fromY - groundY);
  let best = -Infinity;
  for (let i = 0; i < bucket.length; i++) {
    const c = bucket[i];
    if (c.kind !== 'rock') continue;
    if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
    const t = rayCollider(c, x, fromY, z, 0, -1, 0, maxT);
    if (t > 0 && t <= maxT) {
      const y = fromY - t;
      if (y - groundY <= maxRise && y > best) best = y;
    }
  }
  return best;
}