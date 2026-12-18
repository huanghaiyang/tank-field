// dump ARK9_ROOT 全子树：node / mesh / prims / tris（用于按 three 侧真实命名设定 LOD1 保留名单）
import { readFileSync } from 'node:fs';
const buf = readFileSync(new URL('./public/models/ark9.glb', import.meta.url));
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const nodes = gltf.nodes, meshes = gltf.meshes, acc = gltf.accessors;
const tris = (mi) => meshes[mi].primitives.reduce((a, p) => a + (p.indices !== undefined ? acc[p.indices].count : acc[p.attributes.POSITION].count) / 3, 0);
const r = nodes.findIndex((n) => n.name === 'ARK9_ROOT');
const walk = (i, d) => {
  const n = nodes[i];
  if (n.mesh !== undefined) {
    const m = meshes[n.mesh];
    const t = Math.round(tris(n.mesh));
    if (t >= 400) console.log(`${'  '.repeat(d)}${n.name} | mesh=${m.name} prims=${m.primitives.length} tris=${t}`);
  } else if (d > 0) {
    console.log(`${'  '.repeat(d)}[${n.name}]`);
  }
  for (const c of n.children || []) walk(c, d + 1);
};
walk(r, 0);