/**
 * 活动关卡的地面高度场（试炼场恒 0；沙漠关卡 = desertHeight）与地形射线求交。
 * 独立模块、不依赖 three，避免 tank / indicators / api / enemy_* 与 desert 之间循环引用。
 */
export type GroundFn = (x: number, z: number) => number;

const FLAT: GroundFn = () => 0;
let active: GroundFn = FLAT;

/** 切换活动地面高度提供者：传 null 表示平坦地面（试炼场） */
export function setGroundProvider(fn: GroundFn | null): void {
  active = fn ?? FLAT;
}

/** 当前地面高度 */
export function groundAt(x: number, z: number): number {
  return active(x, z);
}

/** 当前关卡是否存在地形起伏（平坦试炼场返回 false，可走快速分支） */
export function hasRelief(): boolean {
  return active !== FLAT;
}

/**
 * 地表材质分类（v11：供履带轨迹 / 扬尘 / 小地图 / 无人机 Echo 按场景自适应；新场景只需注册自己的 SurfaceFn）
 *  - sand     松软细沙（压痕深、边缘发散、留痕久）
 *  - gravel   砾石/干河床（压痕中等、颗粒碎屑）
 *  - hardpack 硬质土/夯土（压痕浅）
 *  - rock     岩面（仅浅色擦痕）
 *  - concrete 混凝土/沥青（轮胎/履带橡胶印，清晰、留痕久）
 */
export type SurfaceKind = 'sand' | 'gravel' | 'hardpack' | 'rock' | 'concrete';
export type SurfaceFn = (x: number, z: number) => SurfaceKind;
const FLAT_SURFACE: SurfaceFn = () => 'concrete';
let activeSurface: SurfaceFn = FLAT_SURFACE;
let surfaceTag = 0;

/** 切换地表材质提供者：传 null 表示默认（平坦试炼场 = concrete）；tag 用于缓存失效 */
export function setSurfaceProvider(fn: SurfaceFn | null, tag = 0): void {
  activeSurface = fn ?? FLAT_SURFACE;
  surfaceTag = fn ? tag : 0;
}

export function surfaceAt(x: number, z: number): SurfaceKind {
  return activeSurface(x, z);
}

/** 当前场景标识（0 = 默认/试炼场，其余由场景注册；轨迹/粒子系统据此切换外观档案） */
export function currentSurfaceTag(): number {
  return surfaceTag;
}

/**
 * 射线与地形求交：返回沿射线的距离 t（未命中返回 -1）。
 * 平坦关卡直接解析求交；沙漠关卡采用自适应步长行进 + 14 次二分精化，精度 < 1 mm。
 */
export function rayGroundT(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist = 3200
): number {
  if (active === FLAT) {
    if (dy >= -1e-5) return -1;
    const t = oy / -dy;
    return t > 0 && t <= maxDist ? t : -1;
  }
  const g0 = active(ox, oz);
  if (oy <= g0) return 0;
  if (dy > 0 && oy > 90) return -1;
  let t = 0;
  let prevT = 0;
  for (let i = 0; i < 420 && t < maxDist; i++) {
    const step = Math.max(0.8, t * 0.0135);
    t = Math.min(maxDist, t + step);
    const px = ox + dx * t;
    const py = oy + dy * t;
    const pz = oz + dz * t;
    if (py <= active(px, pz)) {
      let a = prevT;
      let b = t;
      for (let k = 0; k < 14; k++) {
        const m = (a + b) * 0.5;
        const fy = oy + dy * m - active(ox + dx * m, oz + dz * m);
        if (fy > 0) a = m;
        else b = m;
      }
      return (a + b) * 0.5;
    }
    // 射线向上且已高于任何沙丘（外圈大沙丘最高约 70 m）
    if (dy > 0 && py > 84) return -1;
    prevT = t;
  }
  return -1;
}