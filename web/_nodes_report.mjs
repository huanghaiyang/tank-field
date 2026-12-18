// 一次性离线勘察：打印 ark9.glb 节点树（ARK9_ROOT 下按层级聚合三角形），用于 LOD1 过滤规则设计
import { readFileSync } from 'node:fs';

const buf = readFileSync(new URL('./public/models/ark9.glb', import.meta.url));
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const nodes = gltf.nodes;
const meshes = gltf.meshes;
const accessors = gltf.accessors;

function meshTris(mi) {
  let t = 0;
  for (const p of meshes[mi].primitives) {
    const idx = p.indices !== undefined ? accessors[p.indices].count : accessors[p.attributes.POSITION].count;
    t += idx / 3;
  }
  return t;
}
function meshBBox(mi) {
  const p = meshes[mi].primitives[0];
  const a = accessors[p.attributes.POSITION];
  return { min: a.min, max: a.max };
}

const childrenOf = new Map();
nodes.forEach((n, i) => {
  for (const c of n.children || []) childrenOf.set(c, i);
});
const parentOf = (i) => childrenOf.get(i) ?? -1;

function subtreeTris(i) {
  let t = nodes[i].mesh !== undefined ? meshTris(nodes[i].mesh) : 0;
  for (const c of nodes[i].children || []) t += subtreeTris(c);
  return t;
}
function ownTris(i) { return nodes[i].mesh !== undefined ? meshTris(nodes[i].mesh) : 0; }
function dump(i, depth, maxDepth, minTris = 0) {
  const t = subtreeTris(i);
  if (t < minTris) return;
  const n = nodes[i];
  console.log(`${'  '.repeat(depth)}${n.name || '(unnamed)'} sub=${t} own=${ownTris(i)}${n.translation ? ' t=' + n.translation.map((v) => v.toFixed(2)).join(',') : ''}${n.rotation ? ' r=' + n.rotation.map((v) => v.toFixed(4)).join(',') : ''}${n.scale ? ' s=' + n.scale.map((v) => v.toFixed(3)).join(',') : ''}`);
  if (depth < maxDepth) for (const c of n.children || []) dump(c, depth + 1, maxDepth, minTris);
}

const rootIdx = nodes.findIndex((n) => n.name === 'ARK9_ROOT');
console.log('scene roots:', gltf.scenes[0].nodes.length, 'ARK9_ROOT idx', rootIdx);
console.log('--- ARK9_ROOT children (depth 2) ---');
for (const c of nodes[rootIdx].children || []) dump(c, 1, 2);
console.log('--- nodes whose name matches RIG_/WHEEL/TRACK/ROLLER/IDLER/SPROCKET/AXLE ---');
nodes.forEach((n, i) => {
  if (/^(RIG_Susp|ARK9_WHEEL|ARK9_AXLE|ARK9_Roller|RIG_Roller|ARK9_SPROCKET|RIG_Sprocket|ARK9_IDLER|RIG_Idler|RIG_Turret|RIG_Gun|RIG_RCWS|RIG_Mast|RIG_Bustle|RIG_Drone|RIG_Skirt|ARK9_ANTENNA|ARK9_DRONE|ARK9_SMOKE|ARK9_APS)/.test(n.name || '')) {
    console.log(n.name, 'sub=', subtreeTris(i), 'own=', ownTris(i), 'parent=', nodes[parentOf(i)]?.name ?? '-', n.translation ? 't=' + n.translation.map((v) => v.toFixed(2)).join(',') : '');
  }
});
console.log('--- ARK9_ROOT descendants with own>0 sorted by tris desc (name | sub | own | bbox min->max) ---');
const own = [];
(function walk(i) {
  if (ownTris(i) > 0) own.push(i);
  for (const c of nodes[i].children || []) walk(c);
})(rootIdx);
own.sort((a, b) => ownTris(b) - ownTris(a));
for (const i of own.slice(0, 90)) {
  const bb = meshBBox(nodes[i].mesh);
  console.log(`${nodes[i].name} | sub=${subtreeTris(i)} | own=${ownTris(i)} | ${bb.min.map((v) => v.toFixed(2)).join(',')} -> ${bb.max.map((v) => v.toFixed(2)).join(',')}`);
}
console.log('total own meshes in ARK9_ROOT:', own.length);