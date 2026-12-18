// 诊断：直接打印 getThreats() 的 pos/vel/remaining 并用同一公式在 Node 中复算 solveIntercept
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
page.setDefaultTimeout(300000);
await page.goto('http://127.0.0.1:4173/index.html?level=desert', { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 1, null, { timeout: 300000 });
await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(true); });
await page.waitForTimeout(400);
const res = await page.evaluate(() => {
  const A = window.__ARK9__;
  A.setLevel('desert', { silent: true, reset: true, persist: false });
  A.forceEnemyFire();
  A.stepSim(1 / 60, 44);
  const api = A.apsApi();
  const ths = A.enemyTanksApi().getThreats().map((t) => ({ id: t.shellId, pos: t.pos.toArray(), vel: [t.vel.x, t.vel.y, t.vel.z], rem: t.remaining, dist: t.distToPlayer, speed: t.vel.length() }));
  return { ths, lastSolve: api.lastSolve };
});
console.log(JSON.stringify(res, null, 1));
// Node 复算
const G = 9.81, K = 4.3e-4;
for (const th of res.ths) {
  for (const p0 of [[1.5, 5.0, 0.0], [-1.5, 5.0, 0.0]]) {
    const tMax = Math.min(4.2, th.rem - 0.008);
    const gap = (T) => Math.log(1 + K * 185 * T) / K - Math.hypot(th.pos[0] + th.vel[0] * T - p0[0], th.pos[1] + th.vel[1] * T + 0.5 * G * T * T - p0[1], th.pos[2] + th.vel[2] * T - p0[2]);
    let lo = 0, hi = tMax;
    if (gap(tMax) < 0) { console.log('shell', th.id, 'no root, gap(tMax)=', gap(tMax).toFixed(2)); continue; }
    for (let i = 0; i < 30; i++) { const m = 0.5 * (lo + hi); if (gap(m) >= 0) hi = m; else lo = m; }
    const T = hi;
    const pt = [th.pos[0] + th.vel[0] * T, th.pos[1] + th.vel[1] * T - 0.5 * G * T * T, th.pos[2] + th.vel[2] * T];
    console.log('shell', th.id, 'p0', p0.join(','), 'T', T.toFixed(3), 'pt', pt.map((v) => v.toFixed(1)).join(','), 'dist', Math.hypot(pt[0] - p0[0], pt[2] - p0[2]).toFixed(1));
  }
}
await browser.close();