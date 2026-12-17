import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 静态网格合并工具：
 *  - 收集指定子树内、排除动态刚体子树之外的所有 Mesh；
 *  - 按材质（material）分组，把几何体变换到目标父节点局部坐标系后合并为 1 个 Mesh / 材质；
 *  - 显著减少 draw call（敌方坦 1000+ → ~20，玩家坦履带 592 → 8 个 InstancedMesh）。
 */

export function collectMeshesExcluding(root: THREE.Object3D, exclude: Set<THREE.Object3D>): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D): void => {
    if (exclude.has(o)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      out.push(mesh);
      return;
    }
    for (const c of o.children) walk(c);
  };
  for (const c of root.children) walk(c);
  return out;
}

export interface MergeOptions {
  castShadow: boolean;
  receiveShadow: boolean;
}

export function mergeMeshesByMaterial(
  meshes: THREE.Mesh[],
  targetParent: THREE.Object3D,
  opts: MergeOptions
): THREE.Mesh[] {
  if (meshes.length === 0) return [];
  targetParent.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(targetParent.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const seen = new Set<THREE.Mesh>();

  for (const m of meshes) {
    if (seen.has(m)) continue;
    seen.add(m);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    if (!mat || !m.geometry) continue;
    m.updateWorldMatrix(true, false);
    rel.multiplyMatrices(inv, m.matrixWorld);
    const g = m.geometry.clone();
    g.applyMatrix4(rel);
    // 统一属性集合，保证可合并
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    g.morphAttributes = {};
    g.clearGroups();
    let list = byMat.get(mat);
    if (!list) {
      list = [];
      byMat.set(mat, list);
    }
    list.push(g);
  }

  const merged: THREE.Mesh[] = [];
  for (const [mat, geos] of byMat) {
    let allIndexed = true;
    for (const g of geos) if (!g.index) { allIndexed = false; break; }
    let work = geos;
    if (!allIndexed) work = geos.map((g) => (g.index ? g.toNonIndexed() : g));
    let out = mergeGeometries(work, false);
    if (!out) {
      // 兜底：转非索引后重试
      const flat = work.map((g) => (g.index ? g.toNonIndexed() : g));
      out = mergeGeometries(flat, false);
    }
    for (const g of geos) g.dispose();
    if (!out) continue;
    out.computeBoundingSphere();
    out.computeBoundingBox();
    const mesh = new THREE.Mesh(out, mat);
    const std = mat as THREE.MeshStandardMaterial;
    mesh.castShadow = opts.castShadow && !std.transparent;
    mesh.receiveShadow = opts.receiveShadow;
    mesh.name = `MERGED_${mat.name || 'mat'}`;
    targetParent.add(mesh);
    merged.push(mesh);
  }

  // 移除被合并的原网格（保留动态节点与空分组）
  for (const m of seen) m.removeFromParent();
  return merged;
}