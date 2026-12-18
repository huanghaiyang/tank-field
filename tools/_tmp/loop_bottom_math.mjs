// 验收用：按探针实测的轮位/压缩量复算下支履带解析链（8 段切线 + 7 段轮底弧）长度，用于拆分 loopLen 增量来源
const R_W = 0.31, R_I = 0.345, R_S = 0.385;
const idler = { z: 2.95 - 0.16, y: 0.56, r: R_I };
const sprocket = { z: -2.95, y: 0.56, r: R_S };
const WHEEL_Z = [2.16, 1.44, 0.72, 0.0, -0.72, -1.44, -2.16];
const COMPS = [0.16, -0.16, -0.1575, -0.1473, -0.1393, -0.1332, -0.1286];
const ARM = 0.33, Y0 = 0.36;
const wheels = WHEEL_Z.map((lz, i) => {
  const c = COMPS[i];
  const a = -Math.asin(Math.max(-0.985, Math.min(0.985, c / ARM)));
  return { z: lz - ARM + ARM * Math.cos(a), y: Y0 - ARM * Math.sin(a), r: R_W };
});
const cs = [idler, ...wheels, sprocket];

function lowerTangent(A, B) {
  // 外下公切线：单位法向 n 使两圆同侧相切，切线点 = C + r*n，n 指向履带外侧（下方）
  // 条件：n · (B - A) = rA - rB （A 圆 rA，B 圆 rB，取下方切点）
  const dz = B.z - A.z, dy = B.y - A.y;
  const d = Math.hypot(dz, dy);
  const sin = (A.r - B.r) / d;
  // n = (cos/sin 组合)，n 与 (dz,dy)/d 夹角满足点积 = sin
  const ux = dz / d, uy = dy / d;
  const c = Math.sqrt(Math.max(0, 1 - sin * sin));
  // 取朝下（y 分量小）的那个解
  const n1 = { z: sin * ux + c * -uy * 0 + c * ux * 0, y: 0 };
  // 直接写两解：n = sin*u ± c*perp(u)，perp(u) = (-uy, ux) 或 (uy, -ux)
  const sols = [
    { z: sin * ux - c * uy, y: sin * uy + c * ux },
    { z: sin * ux + c * uy, y: sin * uy - c * ux },
  ];
  let best = null;
  for (const n of sols) { if (!best || n.y < best.y) best = n; }
  return {
    a: { z: A.z + A.r * best.z, y: A.y + A.r * best.y, ang: Math.atan2(best.y, best.z) },
    b: { z: B.z + B.r * best.z, y: B.y + B.r * best.y, ang: Math.atan2(best.y, best.z) },
    n: best,
  };
}

let total = 0;
const rows = [];
let prevB = null;
for (let g = 0; g < 8; g++) {
  const t = lowerTangent(cs[g], cs[g + 1]);
  const len = Math.hypot(t.b.z - t.a.z, t.b.y - t.a.y);
  total += len;
  rows.push(`tan ${g}: len=${len.toFixed(3)}  A=(${t.a.z.toFixed(2)},${t.a.y.toFixed(2)}) B=(${t.b.z.toFixed(2)},${t.b.y.toFixed(2)})`);
  // 若上一段弧的终点角度与本次切线起点角度不同，说明法向解不一致 → 记录
  if (g < 7) {
    const c = g + 1;
    const C = cs[c];
    // 下一段切线（g+1）在轮 c 上的切点角度 = 下一段 t.a.ang
    const tn = lowerTangent(cs[g + 1], cs[g + 2]);
    let sw = t.b.ang - tn.a.ang;
    while (sw > Math.PI) sw -= 2 * Math.PI;
    while (sw < -Math.PI) sw += 2 * Math.PI;
    const arc = Math.abs(sw) * C.r;
    total += arc;
    rows.push(`arc ${c}: sw=${(sw * 180 / Math.PI).toFixed(1)}deg len=${arc.toFixed(3)}`);
  }
}
rows.push(`TOTAL bottom = ${total.toFixed(3)}`);
console.log(rows.join('\n'));