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