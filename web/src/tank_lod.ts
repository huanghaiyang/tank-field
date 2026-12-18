// ---------------------------------------------------------------------------
// v13：ARK-9 坦克 LOD（细节层级）模板构建器
//   在正式装配 TankRig 之前，从原始 GLB 场景（L0，约 36 万三角形）一次性派生两档简化几何：
//   · LOD1「中模」（≈100–320 m / 车体约 4.5–6 万三角形）：
//       保留主装甲外壳 + 炮塔主体 + 侧裙板 + 炮管/制退器 + 雷达罩 + RCWS，
//       剔除：148 节履带链节 → 2 条低模履带盒；14 组独立悬挂/负重轮/主动轮/诱导轮/托带轮 → 2 块侧裙盒；
//       内部件（ARK9_INT_*）与小型细节（舱盖/灯组/栅格/天线等）全部剔除。
//   · LOD2「远模」（> 320 m / 约 130 三角形）：车体盒 + 侧裙盒 ×2 + 履带盒 ×2 + 炮塔盒 + 炮管八棱柱
//       —— 尺寸全部由 L0 实测包围盒驱动，保证剪影比例一致；UV 按米制重排，PBR 贴图密度与 L0 接近。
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

function boxPart(bb: THREE.Box3, matName: string, tileMeters = 2.2): TankLodPart {
  const size = bb.getSize(new THREE.Vector3());
  const c = bb.getCenter(new THREE.Vector3());
  const g = new THREE.BoxGeometry(size.x, size.y, size.z);
  retileBoxUV(g, size, tileMeters);
  g.translate(c.x, c.y, c.z);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return { matName, geometry: g };
}

function cylPart(bb: THREE.Box3, matName: string, radialSeg = 8): TankLodPart {
  const size = bb.getSize(new THREE.Vector3());
  const c = bb.getCenter(new THREE.Vector3());
  const len = size.z;
  const r = Math.max(0.06, Math.min(size.x, size.y) * 0.5);
  const g = new THREE.CylinderGeometry(r, r, len, radialSeg, 1, false);
  g.rotateX(Math.PI / 2);
  g.translate(c.x, c.y, c.z);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return { matName, geometry: g };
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

  // ---- 3) 履带盒 / 侧裙盒：由 L0 实测包围盒生成（车体局部系）----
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

  const l1: TankLodPartSet = {
    hull: [
      ...hull1.parts,
      boxPart(beltBox.L, rubberMat, 1.6),
      boxPart(beltBox.R, rubberMat, 1.6),
      boxPart(skirtL, skirtMat, 2.2),
      boxPart(skirtR, skirtMat, 2.2),
    ],
    turret: turret1.parts,
    gun: gun1.parts,
  };

  // ---- 4) LOD2：包围盒驱动的盒体/棱柱（远模）----
  const hullBox = hull1.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1.3, 0.2, -3.5), new THREE.Vector3(1.3, 1.65, 3.6)) : hull1.box;
  const turretBox = turret1.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1.1, 1.5, -2.3), new THREE.Vector3(1.1, 2.1, 1.9)) : turret1.box;
  const gunBox = gun1.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.17, 1.7, 1.5), new THREE.Vector3(0.17, 2.05, 7.8)) : gun1.box;
  // 炮塔盒：剔除 RCWS / 雷达罩造成的上凸尖角（取主体 bbox 的 80 分位近似：用 Core/Bustle/SideArmor 的均值高度）
  const turretBody = turretBox.clone();
  turretBody.max.y = Math.min(turretBox.max.y, turretBox.min.y + (turretBox.max.y - turretBox.min.y) * 0.82);

  const l2: TankLodPartSet = {
    hull: [
      boxPart(hullBox, majority(hull1.matVotes, 'M_ARK9_Armor_TitaniumGrey'), 2.4),
      boxPart(skirtL, skirtMat, 2.4),
      boxPart(skirtR, skirtMat, 2.4),
      boxPart(beltBox.L, rubberMat, 1.8),
      boxPart(beltBox.R, rubberMat, 1.8),
    ],
    turret: [boxPart(turretBody, majority(turret1.matVotes, 'M_ARK9_Armor_CeramicWhite'), 2.4)],
    gun: [cylPart(gunBox, majority(gun1.matVotes, 'M_ARK9_Metal_Gunmetal'), 8)],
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