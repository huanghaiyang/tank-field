// ---------------------------------------------------------------------------
// v12：命中三维剖面 —— 装甲分区 / 内部模块 / 穿深解算（纯函数 + 数据，不依赖渲染器）
// 车体局部坐标系（与 ark9.glb / TankRig 一致）：+Z 车头，+X 车体左侧，+Y 向上，y = 0 为履带触地面；单位 m
// ---------------------------------------------------------------------------
import * as THREE from 'three';

export type Vec = [number, number, number];

export interface Box {
  min: Vec;
  max: Vec;
}

export type HitZoneId =
  | 'turret_front' | 'turret_side' | 'turret_rear' | 'turret_top'
  | 'hull_front' | 'hull_side' | 'hull_rear' | 'hull_top' | 'track';

export interface ArmorZone {
  label: string;
  /** 法向等效 RHA（mm） */
  armorMm: number;
  en: string;
}

/** 各部位法向装甲厚度（等效 RHA，mm）—— 由命中面（射线进入包围盒的面）决定 */
export const ARMOR_ZONES: Record<HitZoneId, ArmorZone> = {
  turret_front: { label: '炮塔正面', armorMm: 620, en: 'TURRET FRONT' },
  turret_side: { label: '炮塔侧面', armorMm: 130, en: 'TURRET SIDE' },
  turret_rear: { label: '炮塔尾舱', armorMm: 90, en: 'TURRET REAR' },
  turret_top: { label: '炮塔顶甲', armorMm: 55, en: 'TURRET ROOF' },
  hull_front: { label: '车体首上', armorMm: 480, en: 'HULL GLACIS' },
  hull_side: { label: '车体侧面', armorMm: 110, en: 'HULL SIDE' },
  hull_rear: { label: '动力舱后部', armorMm: 70, en: 'ENGINE DECK' },
  hull_top: { label: '车体顶甲', armorMm: 45, en: 'HULL ROOF' },
  track: { label: '履带 / 负重轮', armorMm: 40, en: 'RUNNING GEAR' },
};

/** 炮口垂直穿深（mm RHA @ 260 m/s）与速度指数：v(x) = 260·e^(−0.00018x) 由同一二次阻力弹道得到 */
export const PEN_BASE_MM = 760;
export const PEN_REF_SPEED = 260;
export const PEN_VEL_EXP = 1.2;

/** 内部模块（车体局部坐标下的若干 AABB） */
export interface ModuleDef {
  id: string;
  name: string;
  /** 击穿该模块后的战术效果描述 */
  effect: string;
  /** 剖面内渲染颜色 */
  color: number;
  boxes: Box[];
  /** 该模块在命中后施加给敌坦的时序惩罚（秒）；0 = 无 */
  effectKind: 'ammo' | 'autoloader' | 'breech' | 'engine' | 'fuel' | 'crew' | 'driver' | 'track';
  /** 仅用于走行部（履带）命中：不单独渲染内部盒体 */
  noVisual?: boolean;
}

/** 走行部（履带）命中：不经过内部模块路径，命中履带区且击穿即触发 */
export const TRACK_MODULE: ModuleDef = {
  id: 'track', name: '履带行走机构', effect: '履带断裂 · 瘫痪 6 s', color: 0x4d5359, effectKind: 'track', boxes: [], noVisual: true,
};

export const TANK_MODULES: ModuleDef[] = [
  // 炮塔尾舱左右弹仓（z −1.55…−0.55，y 2.12…2.9）：殉爆
  {
    id: 'ammo', name: '尾舱弹药架', effect: '弹药殉爆 · 立即摧毁', color: 0xe0a43a, effectKind: 'ammo',
    boxes: [
      { min: [-1.05, 2.12, -1.55], max: [-0.35, 2.9, -0.55] },
      { min: [0.35, 2.12, -1.55], max: [1.05, 2.9, -0.55] },
    ],
  },
  // 炮塔吊篮内的自动装弹机转盘（炮塔座圈下方 → 车体中上部）
  {
    id: 'autoloader', name: '自动装弹机转盘', effect: '供弹链中断 · 装填 ×2.2（12 s）', color: 0xa8b8c6, effectKind: 'autoloader',
    boxes: [{ min: [-0.95, 0.44, -0.85], max: [0.95, 1.08, 1.25] }],
  },
  // 炮闩 / 炮尾（炮塔前部中央）
  {
    id: 'breech', name: '炮闩 / 炮尾', effect: '炮闩卡死 · 8 s 无法开火', color: 0xc2c8d2, effectKind: 'breech',
    boxes: [{ min: [-0.42, 1.95, 0.5], max: [0.42, 2.62, 1.7] }],
  },
  // 燃气轮机动力包（车体后部）
  {
    id: 'engine', name: '燃气轮机动力包', effect: '动力击毁 · 失去机动 8 s', color: 0x6f7782, effectKind: 'engine',
    boxes: [{ min: [-1.45, 0.62, -3.55], max: [1.45, 1.86, -1.95] }],
  },
  // 两侧油箱（动力舱前隔板）
  {
    id: 'fuel', name: '燃油箱', effect: '油箱起火 · 持续损伤 6 s', color: 0x8d5a3a, effectKind: 'fuel',
    boxes: [
      { min: [-1.76, 0.5, -1.9], max: [-1.22, 1.35, -0.6] },
      { min: [1.22, 0.5, -1.9], max: [1.76, 1.35, -0.6] },
    ],
  },
  // 车体中部乘员舱（车长 / 炮手）
  {
    id: 'crew', name: '乘员舱', effect: '乘员伤亡 · 装填 ×1.6（10 s）', color: 0x7f8f5c, effectKind: 'crew',
    boxes: [{ min: [-0.75, 1.1, -1.25], max: [0.75, 1.86, 0.3] }],
  },
  // 驾驶舱（首上装甲后）
  {
    id: 'driver', name: '驾驶舱', effect: '驾驶员伤亡 · 机动 −40%（8 s）', color: 0x8b93a0, effectKind: 'driver',
    boxes: [{ min: [-0.55, 1.0, 1.55], max: [0.55, 1.76, 2.8] }],
  },
];

/** 车体外形包围盒（射线入射判定用） */
export const TANK_BOXES: { id: 'hull' | 'turret' | 'track'; box: Box }[] = [
  { id: 'hull', box: { min: [-1.95, 0.28, -3.85], max: [1.95, 1.98, 3.85] } },
  { id: 'turret', box: { min: [-1.55, 1.95, -1.85], max: [1.55, 3.32, 2.25] } },
  { id: 'track', box: { min: [-1.22, 0.02, -3.35], max: [-0.6, 0.8, 3.35] } },
  { id: 'track', box: { min: [0.6, 0.02, -3.35], max: [1.22, 0.8, 3.35] } },
];

export interface HitReport {
  tankId: number;
  tankName: string;
  zone: HitZoneId;
  zoneLabel: string;
  zoneEn: string;
  /** 法向装甲厚度 mm RHA */
  armorMm: number;
  /** 入射角（相对命中面法线，deg） */
  obliquityDeg: number;
  /** 等效装甲 = armor / max(0.28, cosθ) */
  effectiveMm: number;
  /** 弹着速度 m/s（由弹道末端采样差分） */
  speed: number;
  /** 该速度下的垂直穿深 mm */
  penMm: number;
  /** 剩余穿深 mm（> 0 即击穿） */
  residualMm: number;
  penetrated: boolean;
  /** 侵入车体内部的深度 m（未击穿 = 嵌入装甲深度） */
  depthM: number;
  rangeM: number;
  /** 命中面外法线（车体局部） */
  localNormal: Vec;
  /** 入射点（车体局部，位于命中面上） */
  entryLocal: Vec;
  /** 入射方向（车体局部，单位矢量，指向车体内部） */
  dirLocal: Vec;
  /** 弹道终点（局部） */
  stopLocal: Vec;
  /** 命中的内部模块（未击穿 / 过穿为 null） */
  moduleId: string | null;
  moduleName: string;
  moduleEffect: string;
  moduleKind: ModuleDef['effectKind'] | null;
  kill: boolean;
  dmg: number;
  hpBefore: number;
  hpAfter: number;
}

/** 线段/AABB：射线进入盒子的 t、进入面轴（0=X,1=Y,2=Z）与外法线符号（±1） */
export function rayBox(o: THREE.Vector3, d: THREE.Vector3, b: Box): { t: number; axis: 0 | 1 | 2; sign: number } | null {
  let tmin = -Infinity;
  let tmax = Infinity;
  let axis: 0 | 1 | 2 = 0;
  let sign = 1;
  const oo = [o.x, o.y, o.z];
  const dd = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    const oi = oo[i];
    const di = dd[i];
    const a = b.min[i];
    const c = b.max[i];
    if (Math.abs(di) < 1e-9) {
      if (oi < a || oi > c) return null;
      continue;
    }
    let t1 = (a - oi) / di;
    let t2 = (c - oi) / di;
    if (t1 > t2) {
      const tt = t1;
      t1 = t2;
      t2 = tt;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i as 0 | 1 | 2;
      sign = oi > (a + c) * 0.5 ? 1 : -1;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (tmax < 0 || tmin <= 0) return null;
  return { t: tmin, axis, sign };
}

function pointInBox(p: THREE.Vector3, b: Box, pad = 0): boolean {
  return (
    p.x >= b.min[0] - pad && p.x <= b.max[0] + pad &&
    p.y >= b.min[1] - pad && p.y <= b.max[1] + pad &&
    p.z >= b.min[2] - pad && p.z <= b.max[2] + pad
  );
}

export interface TankIntersection {
  t: number;
  boxId: 'hull' | 'turret' | 'track';
  axis: 0 | 1 | 2;
  sign: number;
  point: THREE.Vector3;
  zone: HitZoneId;
}

const AXIS_NAMES: Array<[number, number, number]> = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

function zoneFromFace(boxId: 'hull' | 'turret' | 'track', axis: 0 | 1 | 2, sign: number): HitZoneId {
  if (boxId === 'track') return 'track';
  if (axis === 1) return sign > 0 ? (boxId === 'turret' ? 'turret_top' : 'hull_top') : (boxId === 'turret' ? 'turret_top' : 'hull_top');
  if (axis === 2) {
    if (boxId === 'turret') return sign > 0 ? 'turret_front' : 'turret_rear';
    return sign > 0 ? 'hull_front' : 'hull_rear';
  }
  return boxId === 'turret' ? 'turret_side' : 'hull_side';
}

/** 射线 × 整车外形（车体局部系）：返回最近入射面 */
export function intersectTank(o: THREE.Vector3, d: THREE.Vector3): TankIntersection | null {
  let best: TankIntersection | null = null;
  for (const tb of TANK_BOXES) {
    const r = rayBox(o, d, tb.box);
    if (!r) continue;
    if (best && r.t >= best.t) continue;
    best = {
      t: r.t,
      boxId: tb.id,
      axis: r.axis,
      sign: r.sign,
      point: new THREE.Vector3().copy(o).addScaledVector(d, r.t),
      zone: zoneFromFace(tb.id, r.axis, r.sign),
    };
  }
  return best;
}

/** 速度 → 垂直穿深（mm）：pen = 760·(v/260)^1.2 */
export function penetrationMm(speed: number): number {
  const k = Math.min(1.05, Math.max(0.3, speed / PEN_REF_SPEED));
  return PEN_BASE_MM * Math.pow(k, PEN_VEL_EXP);
}

/**
 * 沿侵入路径追踪内部模块：从入射点向内的采样线上第一个进入的模块盒（0.04 m 步长）。
 * 返回 null 表示路径未触及任何关键模块。
 */
export function traceModule(entry: THREE.Vector3, dir: THREE.Vector3, depthM: number): { def: ModuleDef; at: THREE.Vector3 } | null {
  const step = 0.04;
  const p = new THREE.Vector3();
  for (let s = 0.02; s <= depthM + 1e-6; s += step) {
    p.copy(entry).addScaledVector(dir, s);
    for (const m of TANK_MODULES) {
      for (const b of m.boxes) {
        if (pointInBox(p, b)) return { def: m, at: p.clone() };
      }
    }
  }
  return null;
}

/**
 * 纯几何命中解算：入射点（局部）+ 入射方向（局部）+ 弹着速度 + 射程 → HitReport。
 * 规则：
 *   等效装甲 = 法向厚度 / max(0.28, cosθ)，θ = 入射方向与命中面法线夹角（大倾角 → 跳弹）
 *   击穿 ⇔ 垂直穿深 > 等效装甲；残余穿深决定侵入深度（0.25 m + residual/1000 × 2.4 m）
 *   击穿后沿路径取第一个内部模块施加对应效果：弹药架 → 殉爆（立即摧毁）；其余 → 时序惩罚
 */
export function analyzeHit(params: {
  tankId: number;
  tankName: string;
  zone: HitZoneId;
  normal: Vec; // 命中面外法线（局部）
  entry: Vec; // 入射点（局部）
  dir: Vec; // 入射方向（局部，单位矢量，指向内部）
  speed: number;
  rangeM: number;
  hp: number;
  maxDmg: number;
}): HitReport {
  const zone = ARMOR_ZONES[params.zone];
  const n = new THREE.Vector3(params.normal[0], params.normal[1], params.normal[2]).normalize();
  const d = new THREE.Vector3(params.dir[0], params.dir[1], params.dir[2]).normalize();
  const entry = new THREE.Vector3(params.entry[0], params.entry[1], params.entry[2]);
  const cosOb = Math.min(1, Math.max(0, -d.dot(n))); // 入射方向朝内 → 与法线点积为负
  const obliquityDeg = (Math.acos(Math.min(1, Math.max(0, cosOb))) * 180) / Math.PI;
  const effectiveMm = zone.armorMm / Math.max(0.28, cosOb);
  const penMm = penetrationMm(params.speed);
  const residualMm = penMm - effectiveMm;
  const penetrated = residualMm > 0;
  const depthM = penetrated ? Math.min(3.6, 0.25 + (residualMm / 1000) * 2.4) : 0.12;
  const stop = entry.clone().addScaledVector(d, depthM);
  let mod: { def: ModuleDef; at: THREE.Vector3 } | null = null;
  if (penetrated) {
    if (params.zone === 'track') {
      mod = { def: TRACK_MODULE, at: entry.clone() };
    } else {
      mod = traceModule(entry, d, depthM);
      // 顶部入射但路径恰好从模块间缝隙穿过：按「破片 / 崩落」处理为无模块过穿
    }
  }

  let kill = false;
  let dmg: number;
  let moduleName = '—';
  let moduleEffect = '过穿 · 未伤及关键模块（−35%）';
  let moduleId: string | null = null;
  let moduleKind: ModuleDef['effectKind'] | null = null;
  if (!penetrated) {
    dmg = Math.round(params.maxDmg * 0.2);
    moduleEffect = cosOb < 0.3 ? '大倾角跳弹 · 未击穿（−15%）' : '未击穿 · 嵌入装甲（−20%）';
    if (cosOb < 0.3) dmg = Math.round(params.maxDmg * 0.15);
  } else if (mod) {
    moduleId = mod.def.id;
    moduleName = mod.def.name;
    moduleEffect = mod.def.effect;
    moduleKind = mod.def.effectKind;
    dmg = Math.round(params.maxDmg);
    if (mod.def.effectKind === 'ammo') kill = true;
  } else {
    dmg = Math.round(params.maxDmg * 0.65);
  }
  const hpAfter = kill ? 0 : Math.max(0, params.hp - dmg);
  if (hpAfter <= 0) kill = true;
  return {
    tankId: params.tankId,
    tankName: params.tankName,
    zone: params.zone,
    zoneLabel: zone.label,
    zoneEn: zone.en,
    armorMm: zone.armorMm,
    obliquityDeg: Number(obliquityDeg.toFixed(1)),
    effectiveMm: Math.round(effectiveMm),
    speed: Number(params.speed.toFixed(1)),
    penMm: Math.round(penMm),
    residualMm: Math.round(residualMm),
    penetrated,
    depthM: Number(depthM.toFixed(2)),
    rangeM: Number(params.rangeM.toFixed(1)),
    localNormal: [n.x, n.y, n.z],
    entryLocal: [entry.x, entry.y, entry.z],
    dirLocal: [d.x, d.y, d.z],
    stopLocal: [stop.x, stop.y, stop.z],
    moduleId,
    moduleName,
    moduleEffect,
    moduleKind,
    kill,
    dmg,
    hpBefore: Math.round(params.hp),
    hpAfter: Math.round(hpAfter),
  };
}

/**
 * 剖面可见性：返回至少有一部分落在保留半空间内的模块 id（AABB × 半空间重叠判定）。
 * side = 1：保留 x ≤ offset（入射侧为 +X，裁掉靠近镜头的 +X 半侧）；
 * side = -1：保留 x ≥ -offset。
 */
export function sectionVisibleModules(modules: ModuleDef[], side: 1 | -1, offset: number): string[] {
  const out: string[] = [];
  for (const m of modules) {
    let kept = false;
    for (const b of m.boxes) {
      if (side === 1) {
        if (b.min[0] <= offset) { kept = true; break; }
      } else if (b.max[0] >= -offset) {
        kept = true; break;
      }
    }
    if (kept) out.push(m.id);
  }
  return out;
}

/** 调试/探针：各部位的合成入射（局部入射点 + 外法线），沿外法线垂直入射 */
export const ZONE_TEST_LOCAL: Record<HitZoneId, { entry: Vec; normal: Vec }> = {
  turret_front: { entry: [0.3, 2.45, 2.25], normal: [0, 0, 1] },
  turret_side: { entry: [1.55, 2.5, 0.6], normal: [1, 0, 0] },
  turret_rear: { entry: [0.7, 2.45, -1.85], normal: [0, 0, -1] },
  turret_top: { entry: [0.2, 3.32, 0.9], normal: [0, 1, 0] },
  hull_front: { entry: [0.0, 1.3, 3.85], normal: [0, 0, 1] },
  hull_side: { entry: [1.95, 1.3, -0.3], normal: [1, 0, 0] },
  hull_rear: { entry: [0.0, 1.25, -3.85], normal: [0, 0, -1] },
  // 车体顶甲：炮塔遮蔽圈之外露出的顶甲在车体前部（z 2.25–3.85）与动力舱后甲板；取前部顶甲入射 → 沿路径命中驾驶舱
  hull_top: { entry: [0.0, 1.98, 2.55], normal: [0, 1, 0] },
  track: { entry: [1.22, 0.42, 0.4], normal: [1, 0, 0] },
};

export { AXIS_NAMES };