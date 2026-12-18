// ---------------------------------------------------------------------------
// v13：ARK-9 坦克 LOD（细节层级）模板构建器
//   在正式装配 TankRig 之前，从原始 GLB 场景（L0，约 36 万三角形）一次性派生两档简化几何：
//   · LOD1「中模」（≈110 m 以内车体 / 约 6–9 万三角形）：
//       保留主装甲外壳 + 炮塔主体 + 侧裙板 + 炮管/制退器 + 雷达罩 + RCWS，
//       并按 L0 实测轮位程序化补上简化负重轮圆柱、主动轮/诱导轮、托带轮与履带带面，
//       中距剪影完整；剔除 148 节履带链节、内部件与小型细节（舱盖/灯组/栅格/天线等）。
//   · LOD2「远模」（> 500 m / 约 2,000–5,000 三角形可辨识坦克）：
//       首上/首下车体棱柱、侧裙分板、双履带带面、负重轮/主动轮/诱导轮圆柱、楔形炮塔、
//       RCWS/舱盖小体块、12 边炮管 + 炮口制退器；尺寸全部由 L0 实测包围盒驱动，剪影比例一致；
//       复用原 PBR 材质，UV 按米制重排，贴图密度与 L0 接近。
//   几何全部输出在各自控制节点（ARK9_ROOT / RIG_Turret_Yaw / RIG_Gun_Pitch）的局部坐标系，
//   因此 LOD1/LOD2 挂到这些节点下即可随炮塔旋转 / 火炮俯仰同步运动。
//   全部实例共享同一批 BufferGeometry 与材质，TankRig(preMerged) 克隆子树时零额外几何内存。
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type TankLodLevel = 0 | 1 | 2;

export interface TankLodPart {
  matName: string;
  geometry: THREE.BufferGeometry;
}

export interface TankLodPartSet {
  hull: TankLodPart[];
  turret: TankLodPart[];
  gun: TankLodPart[];
}

export interface TankLodStats {
  l0Tris: number;
  l1Tris: number;
  l2Tris: number;
  l1Meshes: number;
  l2Meshes: number;
  /** LOD1 各类目保留的源网格数 / 剔除数 */
  l1Kept: { hull: number; turret: number; gun: number };
  l1Dropped: { hull: number; turret: number; gun: number };
  /** 诊断：L0 三组网格的前若干节点名（排查命名不匹配用） */
  l0Sample: { hull: string[]; turret: string[]; gun: string[] };
}

export interface TankLodTemplate {
  l1: TankLodPartSet;
  l2: TankLodPartSet;
  /** 基础材质（L0 GLB 经 applyArk9Materials 替换后的原始 PBR 材质：友军/敌军通过 mapLodMaterial 换成各自涂装克隆） */
  materials: Map<string, THREE.Material>;
  stats: TankLodStats;
}

/** LOD1 车体保留名单：主装甲壳体 + 首下犁 + 侧裙/侧甲（另以盒体近似）以外的大件 */
const KEEP_HULL = new Set<string>([
  'ARK9_HULL_DeckDetails',
  'ARK9_HULL_EngineDeck',
  'ARK9_HULL_FenderTiles',
  'ARK9_HULL_FrontPlow',
  'ARK9_HULL_Glacis',
  'ARK9_HULL_SideDetails',
  'ARK9_HULL_TurretRing',
]);
/** LOD1 炮塔保留名单 */
const KEEP_TURRET = new Set<string>([
  'ARK9_TURRET_Bustle',
  'ARK9_TURRET_Core',
  'ARK9_TURRET_GunSocket',
  'ARK9_TURRET_SideArmor_L',
  'ARK9_TURRET_SideArmor_R',
  'ARK9_TURRET_RoofArmor',
  'ARK9_RCWS_YawBody',
  'ARK9_RCWS_Gun',
  'ARK9_MAST_Head',
]);

/**
 * 取网格所属的 glTF 节点名：
 * GLTFLoader 会把「多 primitive 网格」拆成 Group（name = 节点名，userData.name = 原始节点名）+ 若干子 Mesh，
 * 子 Mesh 的 name 来自 meshDef.name（如 `eng_frame`、`eng_frame_1`…），与节点名无关；
 * 因此这里自网格向上找最近的带 userData.name 的祖先（单 primitive 节点即网格自身 userData.name = 节点名）。
 */
function gltfNodeName(o: THREE.Object3D): string {
  let p: THREE.Object3D | null = o;
  while (p) {
    const ud = p.userData as { name?: unknown } | undefined;
    if (ud && typeof ud.name === 'string' && ud.name.length > 0) return ud.name;
    p = p.parent;
  }
  // 没有 userData.name（非 glTF 节点生成的对象）时退回对象名
  return o.name;
}
/** LOD1 火炮保留名单（炮盾 / 身管 / 制退器 / 抽气装置） */
const KEEP_GUN = new Set<string>([
  'ARK9_GUN_Mantlet_G2',
  'ARK9_GUN_Barrel_G3',
  'ARK9_GUN_MuzzleBrake_G6',
  'ARK9_GUN_Evacuator_G4',
]);

const _inv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();
const _box = new THREE.Box3();
const _corner = new THREE.Vector3();

function trisOf(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  if (idx) return idx.count / 3;
  const pos = geo.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

/** 转非索引 + 仅保留 position/normal/uv + 应用相对矩阵（输出位于部件局部系） */
function toPartGeometry(src: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
  }
  g.morphAttributes = {};
  g.clearGroups();
  g.applyMatrix4(matrix);
  return g;
}

/** 用网格在 part-local 系的相对矩阵把其包围盒并入 box（8 角点变换） */
function expandBoxByMesh(box: THREE.Box3, geo: THREE.BufferGeometry, rel: THREE.Matrix4): void {
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return;
  for (let i = 0; i < 8; i++) {
    _corner.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(rel);
    box.expandByPoint(_corner);
  }
}

function mergeParts(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (list.length === 0) return null;
  const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
  if (!merged) return null;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 同挂载节点（hull / turret / gun）下按材质名合并几何：同一材质的多个部件并入一个 BufferGeometry，
 * 尽量少出网格以压低多车同屏 draw call；不删三角形、不改材质分组、不动炮塔/火炮挂点。
 * 合并前统一转非索引，避免索引/非索引几何混用导致 mergeGeometries 失败。
 */
function coalesceParts(parts: TankLodPart[], minTris = 0): TankLodPart[] {
  const byMat = new Map<string, THREE.BufferGeometry[]>();
  for (const p of parts) {
    const arr = byMat.get(p.matName);
    if (arr) arr.push(p.geometry);
    else byMat.set(p.matName, [p.geometry]);
  }
  const out: TankLodPart[] = [];
  for (const [matName, list] of byMat) {
    const norm = list.map((g) => (g.index ? g.toNonIndexed() : g));
    const merged = mergeParts(norm);
    if (!merged) continue;
    // 按合并后的材质总量判定：不足 minTris 的微型材质整体丢弃（远距不可见），避免单部件误杀
    if (trisOf(merged) < minTris) continue;
    out.push({ matName, geometry: merged });
  }
  return out;
}

/** 按米制重排 BoxGeometry 的 UV（每 tileMeters 米重复一次贴图），避免远模贴图被拉伸成一大块 */
function retileBoxUV(g: THREE.BoxGeometry, size: THREE.Vector3, tileMeters: number): void {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const k = 1 / tileMeters;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    let su: number;
    let sv: number;
    if (nx > 0.5) {
      su = size.z;
      sv = size.y;
    } else if (ny > 0.5) {
      su = size.x;
      sv = size.z;
    } else {
      su = size.x;
      sv = size.y;
    }
    uv.setXY(i, uv.getX(i) * su * k, uv.getY(i) * sv * k);
  }
}

/** 按米制重排圆柱 UV：侧面 u 绕周长、v 沿柱长；端盖按径向平面展开 */
function retileCylUV(g: THREE.CylinderGeometry, circumference: number, length: number, tileMeters: number): void {
  const uv = g.getAttribute('uv');
  if (!uv) return;
  const k = 1 / tileMeters;
  for (let i = 0; i < uv.count; i++) {
    const v = uv.getY(i);
    uv.setXY(i, uv.getX(i) * circumference * k, v * length * k);
  }
}

function boxGeo(center: THREE.Vector3, size: THREE.Vector3, tileMeters: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(size.x, size.y, size.z);
  retileBoxUV(g, size, tileMeters);
  g.translate(center.x, center.y, center.z);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** 轴向 X（车侧横向）的圆柱：负重轮 / 主动轮 / 诱导轮 / 托带轮 */
function cylXGeo(center: THREE.Vector3, radius: number, width: number, radialSeg: number, tileMeters: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, width, radialSeg, 1, false);
  g.rotateZ(Math.PI / 2);
  retileCylUV(g, radius * 2 * Math.PI, width, tileMeters);
  g.translate(center.x, center.y, center.z);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** 轴向 Y（竖直）的圆柱：RCWS 基座等 */
function cylYGeo(center: THREE.Vector3, radius: number, height: number, radialSeg: number, tileMeters: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, height, radialSeg, 1, false);
  retileCylUV(g, radius * 2 * Math.PI, height, tileMeters);
  g.translate(center.x, center.y, center.z);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** 轴向 Z（炮身指向）的圆柱：炮管 / 抽气装置 / 炮口制退器 */
function cylZGeo(center: THREE.Vector3, radius: number, length: number, radialSeg: number, tileMeters: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, length, radialSeg, 1, false);
  g.rotateX(Math.PI / 2);
  retileCylUV(g, radius * 2 * Math.PI, length, tileMeters);
  g.translate(center.x, center.y, center.z);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** 沿 X 方向挤出的 YZ 剖面棱柱（首上斜装甲 / 楔形炮塔主体）；UV 按 yz 平面米制展开 */
function prismYZGeo(profile: ReadonlyArray<readonly [number, number]>, xMin: number, xMax: number, tileMeters: number): THREE.BufferGeometry {
  const n = profile.length;
  const pos = new Float32Array(n * 2 * 3);
  for (let s = 0; s < 2; s++) {
    const x = s === 0 ? xMin : xMax;
    for (let i = 0; i < n; i++) {
      pos[(s * n + i) * 3] = x;
      pos[(s * n + i) * 3 + 1] = profile[i][0];
      pos[(s * n + i) * 3 + 2] = profile[i][1];
    }
  }
  const idx: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    idx.push(0, i, i + 1); // 左盖
    idx.push(n, n + i + 1, n + i); // 右盖
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, j, n + j); // 侧面三角形 1
    idx.push(i, n + j, n + i); // 侧面三角形 2
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  const uv = new Float32Array(n * 2 * 2);
  const k = 1 / tileMeters;
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i < n; i++) {
      uv[(s * n + i) * 2] = profile[i][1] * k;
      uv[(s * n + i) * 2 + 1] = profile[i][0] * k;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

interface RawMesh {
  node: THREE.Object3D;
  mesh: THREE.Mesh;
  /** 所属 glTF 节点名（多 primitive 网格取其 Group 父节点的原始节点名，用于保留名单匹配） */
  baseName: string;
  /** 网格在控制节点局部系下的相对矩阵 */
  rel: THREE.Matrix4;
  matName: string;
}

function meshMaterialName(mesh: THREE.Mesh): string {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return mat?.name ?? '';
}

/** 收集 root 下、排除 exclude 子树、且仅取名字命中 keep 集合（或 prefix 模式）的网格 */
function gatherMeshes(root: THREE.Object3D, exclude: THREE.Object3D | null, inv: THREE.Matrix4, mode: 'keep' | 'all' | 'prefix', names: Set<string> | string): RawMesh[] {
  const out: RawMesh[] = [];
  const visit = (o: THREE.Object3D): void => {
    if (o === exclude) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const nm = o.name;
      const base = gltfNodeName(o);
      const hit = mode === 'all' ? true : mode === 'keep' ? names instanceof Set && names.has(base) : typeof names === 'string' && nm.startsWith(names);
      if (hit) {
        _rel.multiplyMatrices(inv, o.matrixWorld);
        out.push({ node: o, mesh, baseName: base, rel: _rel.clone(), matName: meshMaterialName(mesh) });
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return out;
}

/** 轮系规格：由 L0 实测包围盒换算（车体局部系） */
interface WheelSpec {
  center: THREE.Vector3;
  radius: number;
  width: number;
  kind: 'road' | 'sprocket' | 'idler' | 'roller';
  side: 'L' | 'R';
}

/** 轮系节点名匹配：ARK9_WHEEL_L_01 / ARK9_SPROCKET_R_01 / ARK9_IDLER_L / ARK9_ROLLER_R_01 */
const WHEEL_RE = /^ARK9_(WHEEL|SPROCKET|IDLER|ROLLER)_([LR])(_\d+)?$/;

/**
 * 从原始 GLB 场景（applyArk9Materials 之后、进入 TankRig 之前）构建 LOD 模板。
 * 注意：调用会执行 root.updateMatrixWorld(true)（只读，不改动节点层级）。
 */
export function buildTankLodTemplate(rawScene: THREE.Object3D): TankLodTemplate {
  rawScene.updateMatrixWorld(true);
  const hullNode = rawScene.getObjectByName('ARK9_ROOT');
  const turretNode = rawScene.getObjectByName('RIG_Turret_Yaw');
  const gunNode = rawScene.getObjectByName('RIG_Gun_Pitch');
  if (!hullNode || !turretNode || !gunNode) throw new Error('[tank_lod] GLB 缺少 ARK9_ROOT / RIG_Turret_Yaw / RIG_Gun_Pitch');

  const hullInv = new THREE.Matrix4().copy(hullNode.matrixWorld).invert();
  const turretInv = new THREE.Matrix4().copy(turretNode.matrixWorld).invert();
  const gunInv = new THREE.Matrix4().copy(gunNode.matrixWorld).invert();

  // L0 统计（全部网格三角形）
  let l0Tris = 0;
  rawScene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) l0Tris += trisOf(mesh.geometry);
  });

  // ---- 1) L0 全量网格清单（按控制节点归属分三组）----
  const hullAll = gatherMeshes(hullNode, turretNode, hullInv, 'all', '');
  const turretAll = gatherMeshes(turretNode, gunNode, turretInv, 'all', '');
  const gunAll = gatherMeshes(gunNode, null, gunInv, 'all', '');

  const materials = new Map<string, THREE.Material>();
  const noteMat = (mesh: THREE.Mesh): void => {
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (mat && mat.name && !materials.has(mat.name)) materials.set(mat.name, mat);
  };
  // 收集全部 L0 网格的材质（LOD1/2 程序化件按名称回查，保证 pick 不脱靶）
  rawScene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) noteMat(mesh);
  });

  // ---- 2) LOD1：按保留名单抽取 → 部件局部系合并 ----
  const buildL1 = (all: RawMesh[], keep: Set<string>): { parts: TankLodPart[]; kept: number; dropped: number; box: THREE.Box3; matVotes: Map<string, number> } => {
    const byMat = new Map<string, THREE.BufferGeometry[]>();
    const box = new THREE.Box3();
    const matVotes = new Map<string, number>();
    let kept = 0;
    let dropped = 0;
    for (const r of all) {
      if (!keep.has(r.baseName)) {
        dropped++;
        continue;
      }
      kept++;
      noteMat(r.mesh);
      expandBoxByMesh(box, r.mesh.geometry, r.rel);
      const g = toPartGeometry(r.mesh.geometry, r.rel);
      const arr = byMat.get(r.matName);
      const votes = (matVotes.get(r.matName) ?? 0) + g.getAttribute('position').count;
      matVotes.set(r.matName, votes);
      if (arr) arr.push(g);
      else byMat.set(r.matName, [g]);
    }
    const parts: TankLodPart[] = [];
    for (const [matName, list] of byMat) {
      const merged = mergeParts(list);
      if (merged) parts.push({ matName, geometry: merged });
    }
    return { parts, kept, dropped, box, matVotes };
  };

  const hull1 = buildL1(hullAll, KEEP_HULL);
  const turret1 = buildL1(turretAll, KEEP_TURRET);
  const gun1 = buildL1(gunAll, KEEP_GUN);

  // ---- 3) 轮系 / 履带带面 / 侧裙：由 L0 实测包围盒生成（车体局部系）----
  // 轮系：同一 glTF 节点的多 primitive 子网格先按节点名合并包围盒，每侧每轮只出一个圆柱
  const wheelBoxes = new Map<string, THREE.Box3>();
  for (const r of hullAll) {
    const m = WHEEL_RE.exec(r.baseName);
    if (!m) continue;
    let bb = wheelBoxes.get(r.baseName);
    if (!bb) {
      bb = new THREE.Box3();
      wheelBoxes.set(r.baseName, bb);
    }
    expandBoxByMesh(bb, r.mesh.geometry, r.rel);
  }
  const wheels: WheelSpec[] = [...wheelBoxes.entries()].map(([name, bb]) => {
    const m = WHEEL_RE.exec(name);
    const center = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const kind = m && m[1] === 'WHEEL' ? 'road' : m && m[1] === 'SPROCKET' ? 'sprocket' : m && m[1] === 'IDLER' ? 'idler' : 'roller';
    return {
      center,
      radius: Math.max(0.08, (size.y + size.z) * 0.25),
      width: Math.max(0.12, size.x),
      kind,
      side: (m ? m[2] : 'L') as 'L' | 'R',
    };
  });

  // 履带链节为 rawScene 根级节点（名前缀 ARK9_TRACK_{L,R}_NN）
  const beltBox = { L: new THREE.Box3(), R: new THREE.Box3() };
  const skirtMeshes: RawMesh[] = [];
  rawScene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const nm = gltfNodeName(o); // 节点名（不受多 primitive 网格子 Mesh 名影响）
    if (nm.startsWith('ARK9_TRACK_L_') || nm.startsWith('ARK9_TRACK_R_')) {
      _rel.multiplyMatrices(hullInv, o.matrixWorld);
      expandBoxByMesh(nm.startsWith('ARK9_TRACK_L_') ? beltBox.L : beltBox.R, mesh.geometry, _rel);
    }
  });
  for (const r of hullAll) {
    if (r.baseName.startsWith('ARK9_SKIRT_') || r.baseName.startsWith('ARK9_ARMOR_')) skirtMeshes.push(r);
  }
  const skirtAll = new THREE.Box3();
  const skirtVotes = new Map<string, number>();
  for (const r of skirtMeshes) {
    noteMat(r.mesh);
    expandBoxByMesh(skirtAll, r.mesh.geometry, r.rel);
    const cnt = r.mesh.geometry.getAttribute('position').count;
    skirtVotes.set(r.matName, (skirtVotes.get(r.matName) ?? 0) + cnt);
  }
  const majority = (votes: Map<string, number>, fallback: string): string => {
    let best = fallback;
    let bv = -1;
    for (const [k, v] of votes) {
      if (v > bv) {
        bv = v;
        best = k;
      }
    }
    return best;
  };
  let beltValid = beltBox.L.isEmpty() === false && beltBox.R.isEmpty() === false;
  if (!beltValid) {
    // 兜底（不依赖节点命名）：用侧裙盒下方区域构造履带盒
    const mid = skirtAll.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1.8, 0.56, -3.4), new THREE.Vector3(1.8, 1.13, 3.44)) : skirtAll;
    beltBox.L.min.set(mid.min.x + 0.02, 0.02, mid.min.z);
    beltBox.L.max.set(-0.55, 0.62, mid.max.z);
    beltBox.R.min.set(0.55, 0.02, mid.min.z);
    beltBox.R.max.set(mid.max.x - 0.02, 0.62, mid.max.z);
  }
  const rubberMat = materials.has('M_ARK9_Rubber_Track') ? 'M_ARK9_Rubber_Track' : majority(hull1.matVotes, 'M_ARK9_Metal_Structure');
  const skirtMat = majority(skirtVotes, majority(hull1.matVotes, 'M_ARK9_Armor_TitaniumGrey'));
  const armorMat = majority(hull1.matVotes, 'M_ARK9_Armor_TitaniumGrey');
  const turretMat = majority(turret1.matVotes, 'M_ARK9_Armor_CeramicWhite');
  const gunMat = majority(gun1.matVotes, 'M_ARK9_Metal_Gunmetal');

  const skirtL = new THREE.Box3();
  const skirtR = new THREE.Box3();
  if (!skirtAll.isEmpty()) {
    const midX = (skirtAll.min.x + skirtAll.max.x) * 0.5;
    skirtL.min.set(skirtAll.min.x, skirtAll.min.y, skirtAll.min.z);
    skirtL.max.set(midX - 0.002, skirtAll.max.y, skirtAll.max.z);
    skirtR.min.set(midX + 0.002, skirtAll.min.y, skirtAll.min.z);
    skirtR.max.set(skirtAll.max.x, skirtAll.max.y, skirtAll.max.z);
  } else {
    const mid = beltBox.L.clone().union(beltBox.R);
    skirtL.min.set(mid.min.x - 0.3, 0.56, mid.min.z);
    skirtL.max.set(mid.min.x + 0.12, 1.13, mid.max.z);
    skirtR.min.set(mid.max.x - 0.12, 0.56, mid.min.z);
    skirtR.max.set(mid.max.x + 0.3, 1.13, mid.max.z);
  }

  /** 履带带面：上支/下支两块薄板（橡胶材质），轮系圆柱从带面内外露出 */
  function trackBandParts(side: 'L' | 'R'): TankLodPart[] {
    const bb = side === 'L' ? beltBox.L : beltBox.R;
    const parts: TankLodPart[] = [];
    if (bb.isEmpty()) return parts;
    const c = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const slabH = size.y * 0.38;
    const topC = new THREE.Vector3(c.x, bb.max.y - slabH * 0.5, c.z);
    const botC = new THREE.Vector3(c.x, bb.min.y + slabH * 0.5, c.z);
    parts.push({ matName: rubberMat, geometry: boxGeo(topC, new THREE.Vector3(size.x, slabH, size.z), 1.6) });
    parts.push({ matName: rubberMat, geometry: boxGeo(botC, new THREE.Vector3(size.x, slabH, size.z), 1.6) });
    return parts;
  }

  /** 轮系圆柱（radialSeg 按档位细化）：负重轮/主动轮/诱导轮/托带轮 */
  function wheelParts(roadSeg: number, driveSeg: number, rollerSeg: number): TankLodPart[] {
    const parts: TankLodPart[] = [];
    for (const w of wheels) {
      const seg = w.kind === 'road' ? roadSeg : w.kind === 'roller' ? rollerSeg : driveSeg;
      const mat = w.kind === 'roller' ? armorMat : rubberMat;
      parts.push({ matName: mat, geometry: cylXGeo(w.center, w.radius, w.width, seg, 1.4) });
    }
    return parts;
  }

  const l1: TankLodPartSet = {
    hull: coalesceParts([...hull1.parts, ...trackBandParts('L'), ...trackBandParts('R'), ...wheelParts(12, 14, 8)], 150),
    turret: coalesceParts(turret1.parts, 150),
    gun: coalesceParts(gun1.parts, 150),
  };

  // ---- 4) LOD2：包围盒驱动的可辨识远模（车体 / 炮塔 / 火炮局部系）----
  const hullBox = hull1.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1.3, 0.2, -3.5), new THREE.Vector3(1.3, 1.65, 3.6)) : hull1.box;
  const turretBox = turret1.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1.1, 1.5, -2.3), new THREE.Vector3(1.1, 2.1, 1.9)) : turret1.box;
  const gunBox = gun1.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.17, 1.7, 1.5), new THREE.Vector3(0.17, 2.05, 7.8)) : gun1.box;

  const l2Hull: TankLodPart[] = [];
  {
    const hc = hullBox.getCenter(new THREE.Vector3());
    const hs = hullBox.getSize(new THREE.Vector3());
    // 下车体盒
    const lowerC = new THREE.Vector3(hc.x, hullBox.min.y + hs.y * 0.30, hc.z);
    l2Hull.push({ matName: armorMat, geometry: boxGeo(lowerC, new THREE.Vector3(hs.x, hs.y * 0.6, hs.z * 0.86), 2.4) });
    // 首上斜装甲（YZ 剖面棱柱）
    const yTop = hullBox.min.y + hs.y * 0.62;
    const yBot = hullBox.min.y + hs.y * 0.14;
    const zRear = hullBox.min.z + hs.z * 0.10;
    const zFrontTop = hullBox.max.z - hs.z * 0.12;
    const zFront = hullBox.max.z;
    l2Hull.push({
      matName: armorMat,
      geometry: prismYZGeo(
        [
          [yTop, zRear],
          [yTop - 0.1, zFrontTop],
          [yBot + 0.06, zFront],
          [yBot, zRear],
        ],
        -hs.x * 0.46,
        hs.x * 0.46,
        2.4,
      ),
    });
    // 首下/前鼻盒
    const noseC = new THREE.Vector3(hc.x, hullBox.min.y + hs.y * 0.18, hullBox.max.z - hs.z * 0.08);
    l2Hull.push({ matName: armorMat, geometry: boxGeo(noseC, new THREE.Vector3(hs.x * 0.85, hs.y * 0.3, hs.z * 0.18), 2.4) });
    // 侧裙分板（每侧 3 块）
    const skirtBoxes = [skirtL, skirtR];
    for (const sb of skirtBoxes) {
      if (sb.isEmpty()) continue;
      const sc = sb.getCenter(new THREE.Vector3());
      const ss = sb.getSize(new THREE.Vector3());
      const panelZ = ss.z / 3;
      for (let i = 0; i < 3; i++) {
        const pc = new THREE.Vector3(sc.x, sc.y, sb.min.z + panelZ * (i + 0.5));
        l2Hull.push({ matName: skirtMat, geometry: boxGeo(pc, new THREE.Vector3(ss.x, ss.y, panelZ * 0.92), 2.2) });
      }
    }
    // 侧甲外挂板（每侧 2 块）
    const armorX = skirtR.isEmpty() ? 1.6 : skirtR.max.x + 0.18;
    for (const sx of [-1, 1]) {
      const ac = new THREE.Vector3(sx * armorX, hullBox.min.y + hs.y * 0.45, hc.z);
      l2Hull.push({ matName: armorMat, geometry: boxGeo(ac, new THREE.Vector3(0.36, hs.y * 0.55, hs.z * 0.55), 2.2) });
    }
    // 双履带带面 + 轮系圆柱
    l2Hull.push(...trackBandParts('L'), ...trackBandParts('R'), ...wheelParts(18, 18, 12));
  }

  const l2Turret: TankLodPart[] = [];
  {
    const tc = turretBox.getCenter(new THREE.Vector3());
    const ts = turretBox.getSize(new THREE.Vector3());
    const y0 = turretBox.min.y;
    const zRear = turretBox.min.z;
    const zFront = turretBox.max.z;
    // 楔形炮塔主体（前斜脸颊 + 尾舱）
    l2Turret.push({
      matName: turretMat,
      geometry: prismYZGeo(
        [
          [y0 + ts.y * 0.55, zRear],
          [y0 + ts.y * 0.45, zFront - ts.z * 0.18],
          [y0 + ts.y * 0.08, zFront],
          [y0, zRear],
        ],
        -ts.x * 0.46,
        ts.x * 0.46,
        2.4,
      ),
    });
    // 两侧脸颊块
    for (const sx of [-1, 1]) {
      const cc = new THREE.Vector3(sx * ts.x * 0.36, tc.y + ts.y * 0.1, zFront - ts.z * 0.22);
      l2Turret.push({ matName: turretMat, geometry: boxGeo(cc, new THREE.Vector3(ts.x * 0.2, ts.y * 0.42, ts.z * 0.34), 2.2) });
    }
    // 尾舱块
    const bustleC = new THREE.Vector3(tc.x, tc.y + ts.y * 0.05, zRear + ts.z * 0.15);
    l2Turret.push({ matName: turretMat, geometry: boxGeo(bustleC, new THREE.Vector3(ts.x * 0.86, ts.y * 0.5, ts.z * 0.3), 2.2) });
    // 顶装甲盒
    const roofC = new THREE.Vector3(tc.x, y0 + ts.y * 0.48, tc.z);
    l2Turret.push({ matName: turretMat, geometry: boxGeo(roofC, new THREE.Vector3(ts.x * 0.7, ts.y * 0.12, ts.z * 0.7), 2.2) });
    // RCWS 基座 + 本体 + 机枪管
    const rcwsBase = new THREE.Vector3(tc.x + ts.x * 0.12, y0 + ts.y * 0.56, tc.z - ts.z * 0.1);
    l2Turret.push({ matName: armorMat, geometry: cylYGeo(rcwsBase, 0.14, 0.16, 10, 1.6) });
    const rcwsBody = new THREE.Vector3(rcwsBase.x, rcwsBase.y + 0.1, rcwsBase.z + 0.04);
    l2Turret.push({ matName: turretMat, geometry: boxGeo(rcwsBody, new THREE.Vector3(0.4, 0.16, 0.34), 1.8) });
    const rcwsGun = new THREE.Vector3(rcwsBody.x, rcwsBody.y + 0.02, rcwsBody.z + 0.42);
    l2Turret.push({ matName: gunMat, geometry: cylZGeo(rcwsGun, 0.05, 0.7, 8, 1.4) });
    // 舱盖小体块
    const hatchC = new THREE.Vector3(tc.x - ts.x * 0.2, y0 + ts.y * 0.55, tc.z + ts.z * 0.08);
    l2Turret.push({ matName: turretMat, geometry: boxGeo(hatchC, new THREE.Vector3(0.34, 0.08, 0.28), 1.8) });
  }

  const l2Gun: TankLodPart[] = [];
  {
    const gc = gunBox.getCenter(new THREE.Vector3());
    const gs = gunBox.getSize(new THREE.Vector3());
    const zMin = gunBox.min.z;
    const zMax = gunBox.max.z;
    // 炮盾块
    const mantletC = new THREE.Vector3(gc.x, gc.y, zMin + gs.z * 0.12);
    l2Gun.push({ matName: gunMat, geometry: boxGeo(mantletC, new THREE.Vector3(0.34, 0.34, gs.z * 0.22), 1.8) });
    // 12 边炮管
    const barrelR = Math.max(0.06, Math.min(gs.x, gs.y) * 0.35);
    const barrelC = new THREE.Vector3(gc.x, gc.y, (zMin + zMax) * 0.5 + gs.z * 0.05);
    l2Gun.push({ matName: gunMat, geometry: cylZGeo(barrelC, barrelR, gs.z * 0.78, 12, 1.6) });
    // 抽气装置
    const evacC = new THREE.Vector3(gc.x, gc.y, zMin + gs.z * 0.35);
    l2Gun.push({ matName: gunMat, geometry: cylZGeo(evacC, barrelR * 1.35, gs.z * 0.1, 10, 1.6) });
    // 炮口制退器
    const brakeC = new THREE.Vector3(gc.x, gc.y, zMax - gs.z * 0.05);
    l2Gun.push({ matName: gunMat, geometry: cylZGeo(brakeC, barrelR * 1.5, gs.z * 0.1, 10, 1.6) });
    l2Gun.push({ matName: gunMat, geometry: boxGeo(brakeC, new THREE.Vector3(barrelR * 2.6, barrelR * 1.1, gs.z * 0.1), 1.6) });
  }

  const l2: TankLodPartSet = {
    hull: coalesceParts(l2Hull),
    turret: coalesceParts(l2Turret),
    gun: coalesceParts(l2Gun),
  };

  // ---- 5) 统计 ----
  const sumTris = (set: TankLodPartSet): number => [...set.hull, ...set.turret, ...set.gun].reduce((a, p) => a + trisOf(p.geometry), 0);
  const sumMeshes = (set: TankLodPartSet): number => set.hull.length + set.turret.length + set.gun.length;
  const stats: TankLodStats = {
    l0Tris: Math.round(l0Tris),
    l1Tris: Math.round(sumTris(l1)),
    l2Tris: Math.round(sumTris(l2)),
    l1Meshes: sumMeshes(l1),
    l2Meshes: sumMeshes(l2),
    l1Kept: { hull: hull1.kept, turret: turret1.kept, gun: gun1.kept },
    l1Dropped: { hull: hull1.dropped, turret: turret1.dropped, gun: gun1.dropped },
    l0Sample: {
      hull: hullAll.slice(0, 12).map((r) => `${r.baseName}|${r.node.name}`),
      turret: turretAll.slice(0, 6).map((r) => `${r.baseName}|${r.node.name}`),
      gun: gunAll.slice(0, 6).map((r) => `${r.baseName}|${r.node.name}`),
    },
  };
  return { l1, l2, materials, stats };
}
