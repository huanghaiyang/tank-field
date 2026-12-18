// 快速校验：APS 真实拦截弹确定性步进（低画质、无截图）
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
page.setDefaultTimeout(300000);
const errs = [];
page.on('pageerror', (e) => errs.push(String(e.message || e)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const t0 = Date.now();
await page.goto('http://127.0.0.1:4173/index.html?level=desert', { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 1, null, { timeout: 300000 });
console.log('boot', Date.now() - t0);
await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(true); });
await page.waitForTimeout(500);
const res = await page.evaluate(() => {
  const A = window.__ARK9__;
  A.setLevel('desert', { silent: true, reset: true, persist: false });
  A.fxClear();
  const tanks = A.enemyTanks().list.map((t) => ({ id: t.id, dist: t.dist, state: t.state }));
  A.forceEnemyFire();
  const baseL = A.aps().launched, baseI = A.aps().intercepted;
  const log = [];
  const launch0 = A.enemyTanks().threats;
  let launchAt = null, midAt = null, intAt = null, end = null;
  for (let k = 0; k < 900; k++) {
    A.stepSim(1 / 60, 1);
    const a = A.aps(), rd = A.radar(), et = A.enemyTanks();
    const nearest = et.threats.length ? Math.min(...et.threats.map((x) => x.distToPlayer)) : null;
    if (k % 6 === 0) log.push({ t: +(k / 60).toFixed(2), rate: +rd.rate.toFixed(2), th: +a.threatLevel.toFixed(2), nearest: nearest == null ? null : +nearest.toFixed(1), ints: a.interceptors.map((i) => `${i.age.toFixed(2)}s@${i.pos.map((v) => v.toFixed(0)).join(',')} v${i.speed} c${i.closest}`), L: a.launched, I: a.intercepted, M: a.misses });
    if (!launchAt && a.launched > baseL) launchAt = { k, t: +(k / 60).toFixed(3), tubes: a.tubes, ints: a.interceptors, lastSolve: a.lastSolve, nearest };
    if (launchAt && !midAt && a.interceptors.length && a.interceptors[0].age >= 0.09) midAt = { k, ints: a.interceptors, nearest, lastSolve: a.lastSolve, radar: rd.rate };
    if (launchAt && !intAt && a.intercepted > baseI) { intAt = { k, t: +(k / 60).toFixed(3), last: a.last, launched: a.launched, misses: a.misses, radar: rd.rate, tubes: a.tubes, shellsLeft: et.shells, threats: et.threats.length, enemies: et.list.map((t) => `${t.id}:${t.state}`) }; }
    if (intAt && k > intAt.k + 30) { end = { launched: a.launched, intercepted: a.intercepted, misses: a.misses, tubes: a.tubes, charge: a.charge, radarRate: +rd.rate.toFixed(2), threat: a.threatLevel }; break; }
  }
  return { tanks, launch0, baseL, baseI, launchAt, midAt, intAt, end, log: log.slice(0, 60) };
});
console.log(JSON.stringify(res, null, 1).slice(0, 14000));
console.log('errors', errs.slice(0, 5));
await browser.close();