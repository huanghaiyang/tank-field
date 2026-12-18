// 统计沙漠道具 GLB 每个网格节点的三角形数（读 GLB JSON chunk）
import fs from 'node:fs';
const dir = 'D:/sgames/blender-work/scifi_tank_ARK9/web/public/levels/desert/';
for (const f of ['desert_rocks.glb', 'desert_bushes.glb', 'prism_shards.glb', 'cargo_wreck.glb', 'prism_ring.glb']) {
  const buf = fs.readFileSync(dir + f);
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
  const acc = json.accessors || [];
  const nodes = json.nodes || [];
  const out = [];
  let total = 0;
  nodes.forEach((n) => {
    if (n.mesh === undefined) return;
    const m = json.meshes[n.mesh];
    let t = 0;
    for (const p of m.primitives) {
      const cnt = p.indices !== undefined ? acc[p.indices].count / 3 : acc[p.attributes.POSITION].count / 3;
      t += cnt;
    }
    total += t;
    out.push(`${n.name}:${Math.round(t)}`);
  });
  console.log(`${f}  total=${Math.round(total)}  ${out.join(' ')}`);
}