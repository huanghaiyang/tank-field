// 检查 ark9.glb：ARK9_ROOT 直接子节点的 node.name / mesh.name / primitives 数（定位 three 侧名字与保留名单不一致的原因）
import { readFileSync } from 'node:fs';
const buf = readFileSync(new URL('./public/models/ark9.glb', import.meta.url));
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const nodes = gltf.nodes;
const meshes = gltf.meshes;
const acc = gltf.accessors;
const idxOf = (name) => nodes.findIndex((n) => n.name === name);
const tris = (mi) => meshes[mi].primitives.reduce((a, p) => a + (p.indices !== undefined ? acc[p.indices].count : acc[p.attributes.POSITION].count) / 3, 0);
for (const rootName of ['ARK9_ROOT', 'RIG_Turret_Yaw', 'RIG_Gun_Pitch']) {
  const r = idxOf(rootName);
  console.log(`\n== ${rootName} (idx ${r}) children:`);
  for (const c of nodes[r].children || []) {
    const n = nodes[c];
    const m = n.mesh !== undefined ? meshes[n.mesh] : null;
    console.log(`  node="${n.name}" mesh="${m ? m.name : '-'}" prims=${m ? m.primitives.length : 0} tris=${m ? Math.round(tris(n.mesh)) : 0} kids=${(n.children || []).length}`);
  }
}
console.log('\n== search names containing EngineDeck / Glacis / Bustle / MuzzleBrake / Barrel_G3:');
nodes.forEach((n, i) => {
  if (/EngineDeck|Glacis|Bustle|MuzzleBrake|Barrel_G3|FenderTiles/.test(n.name || '')) console.log(`  node[${i}] "${n.name}" mesh=${n.mesh !== undefined ? JSON.stringify(meshes[n.mesh].name) : '-'} prims=${n.mesh !== undefined ? meshes[n.mesh].primitives.length : 0}`);
});