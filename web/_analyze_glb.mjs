// 一次性分析 ark9.glb：节点层级三角形统计（找出 LOD 主要削减对象）
import fs from 'node:fs';

const buf = fs.readFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/public/models/ark9.glb');
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;
const bin = buf.slice(binStart);

const nodes = json.nodes || [];
const meshes = json.meshes || [];
const accessors = json.accessors || [];

function meshTris(mi) {
  let tris = 0, verts = 0;
  for (const p of meshes[mi].primitives || []) {
    const idx = p.indices != null ? accessors[p.indices].count : accessors[p.attributes.POSITION].count;
    tris += idx / 3;
    verts += accessors[p.attributes.POSITION].count;
  }
  return { tris, verts };
}
const childOf = new Array(nodes.length).fill(-1);
nodes.forEach((n, i) => (n.children || []).forEach((c) => (childOf[c] = i)));
const rootIdx = nodes.findIndex((_, i) => childOf[i] === -1 && (nodes[i].children || []).length > 0);
const sceneRoots = json.scenes[json.scene || 0].nodes;

// per-node own tris
const own = nodes.map((n) => (n.mesh != null ? meshTris(n.mesh) : { tris: 0, verts: 0 }));
// subtree sum
const sum = nodes.map(() => ({ tris: 0, verts: 0 }));
function post(i) {
  let t = own[i].tris, v = own[i].verts;
  for (const c of nodes[i].children || []) { const r = post(c); t += r.tris; v += r.verts; }
  sum[i] = { tris: t, verts: v };
  return sum[i];
}
sceneRoots.forEach(post);
const total = sum.reduce((a, i) => a + (sceneRoots.includes(i) ? sum[i] : { tris: 0 }).tris, 0);
console.log('scene roots', sceneRoots.length, 'nodes', nodes.length, 'meshes', meshes.length, 'totalTris', Math.round(total));
console.log('--- top-level / named group subtrees ---');
const named = nodes.map((n, i) => ({ i, name: n.name || '', sum: sum[i], own: own[i], depth: (() => { let d = 0, p = i; while (childOf[p] >= 0) { p = childOf[p]; d++; } return d; })() }));
for (const nm of sceneRoots) console.log('ROOT', nodes[nm].name, sum[nm]);
const interesting = named.filter((n) => n.sum.tris > total * 0.01).sort((a, b) => b.sum.tris - a.sum.tris).slice(0, 40);
for (const n of interesting) console.log(`${String(Math.round(n.sum.tris)).padStart(8)}  own ${String(Math.round(n.own.tris)).padStart(7)}  d${n.depth}  [${n.i}] ${n.name}`);
// prefix stats
const pref = new Map();
for (const n of named) {
  if (!n.name) continue;
  const key = n.name.replace(/[_\d]+$/g, '').replace(/__+$/, '');
  const p = pref.get(key) || { tris: 0, mesh: 0, nodes: 0, names: n.name };
  p.tris += n.own.tris; p.mesh += n.own.tris > 0 ? 1 : 0; p.nodes++;
  pref.set(key, p);
}
console.log('--- prefix own-tris (all nodes, own mesh tris only) ---');
for (const [k, v] of [...pref.entries()].sort((a, b) => b[1].tris - a[1].tris).slice(0, 45)) console.log(String(Math.round(v.tris)).padStart(8), 'meshes', String(v.mesh).padStart(4), 'nodes', String(v.nodes).padStart(4), k);
// mesh count under each of ARK9_ROOT / RIG_Turret_Yaw / RIG_Gun_Pitch / RIG_Gun_Recoil
for (const nm of ['ARK9_ROOT', 'RIG_Turret_Yaw', 'RIG_Gun_Pitch', 'RIG_Gun_Recoil']) {
  const idx = nodes.findIndex((n) => n.name === nm);
  console.log(nm, idx >= 0 ? `tris ${Math.round(sum[idx].tris)} verts ${sum[idx].verts}` : 'MISSING');
}
// distribution of own-mesh sizes (to choose LOD1 cull threshold)
const meshNodes = named.filter((n) => n.own.tris > 0).map((n) => n.own.tris).sort((a, b) => a - b);
const q = (p) => meshNodes[Math.floor((meshNodes.length - 1) * p)];
console.log('mesh node tris: n', meshNodes.length, 'p10', q(0.1), 'p25', q(0.25), 'p50', q(0.5), 'p75', q(0.75), 'p90', q(0.9), 'p99', q(0.99), 'max', meshNodes[meshNodes.length - 1]);
// count of meshes with <= 200 tris & their sum
const small = meshNodes.filter((t) => t <= 200);
console.log('meshes <=200 tris:', small.length, 'sumTris', Math.round(small.reduce((a, b) => a + b, 0)));
const small2 = meshNodes.filter((t) => t <= 64);
console.log('meshes <=64 tris:', small2.length, 'sumTris', Math.round(small2.reduce((a, b) => a + b, 0)));
// material names
console.log('materials', (json.materials || []).map((m) => m.name).join(', '));