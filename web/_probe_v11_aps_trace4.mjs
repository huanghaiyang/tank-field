// 诊断：APS 首发为何姗姗来迟 —— 逐帧记录威胁距离 / 解算结果与原因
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
  const api = A.apsApi();
  const rows = [];
  for (let k = 0; k < 300; k++) {
    A.stepSim(1 / 60, 1);
    const a = A.aps(), et = A.enemyTanks(), rd = A.radar();
    const ls = api.lastSolve;
    const th = et.threats.map((x) => `#${x.shellId} d${x.distToPlayer.toFixed(0)} rem${x.remaining.toFixed(2)} y${x.pos[1].toFixed(1)}`);
    const ints = a.interceptors.map((i) => `age${i.age.toFixed(2)} sp${i.speed} pos[${i.pos.map((v) => v.toFixed(0)).join(',')}] c${i.closest}`).join(' | ');
    rows.push(`k${k} t${(k / 60).toFixed(2)} rate${rd.rate.toFixed(2)} th${a.threatLevel.toFixed(2)} L${a.launched} I${a.intercepted} M${a.misses} | ${th.join(' ; ')} | solve:${ls ? `${ls.ok ? 'OK' : 'NO'} t${ls.t} dist${ls.dist} why:${ls.reason || '-'} pt[${ls.point.map((v) => v.toFixed(0)).join(',')}]` : 'null'} | ${ints}`);
    
    if (a.misses > 0 || a.launched > 1) { /* keep */ }
  }
  return rows;
});
const keep = res.filter((r) => { const m = r.match(/L(\d+) I(\d+) M(\d+)/); return m && (+m[1] > 0 || +m[2] > 0 || +m[3] > 0 || /#\d/.test(r)); }); console.log(res.slice(-26).join('\n'));
await browser.close();

