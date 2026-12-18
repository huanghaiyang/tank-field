// APS 拦截可靠性多轮试验：每轮 reset + forceEnemyFire，统计首发拦截弹 closest / 命中情况
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
page.setDefaultTimeout(300000);
await page.goto('http://127.0.0.1:4173/index.html?level=desert', { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 1, null, { timeout: 300000 });
await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(true); });
const res = await page.evaluate(() => {
  const A = window.__ARK9__;
  const trials = [];
  for (let n = 0; n < 10; n++) {
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.forceEnemyFire();
    const api = A.apsApi();
    let minC = 1e9, minAge = 0, endT = 0, ints0 = null, firstMissAt = null, firstMissClosest = null, firstTargetGone = false, shots = 0, fired = 0;
    let L0 = 0, I0 = 0, M0 = 0, trackLaunch = false, plannedT = 0;
    for (let k = 0; k < 420; k++) {
      A.stepSim(1 / 60, 1);
      const a = A.aps(), et = A.enemyTanks(), rd = A.radar();
      if (a.launched > 0 && !trackLaunch) {
        trackLaunch = true;
        const it = api.interceptors[0];
        plannedT = it ? +it.plannedT.toFixed(3) : 0;
        ints0 = { pos: a.interceptors[0]?.pos, speed: a.interceptors[0]?.speed, t: +(k / 60).toFixed(2) };
      }
      if (trackLaunch && api.interceptors[0]) {
        const it = api.interceptors[0];
        if (it.closest < minC) { minC = it.closest; minAge = it.age; }
        endT = it.age;
        if (shots === 0) shots = 1;
      }
      if (trackLaunch && !api.interceptors[0] && shots === 1) {
        shots = 2; firstMissAt = { t: +(k / 60).toFixed(2), age: +endT.toFixed(3), L: a.launched, I: a.intercepted, M: a.misses, threats: et.threats.map((x) => x.shellId) };
        firstMissClosest = +minC.toFixed(2);
      }
      if (a.intercepted > I0) { I0 = a.intercepted; }
      if (a.misses > M0) M0 = a.misses;
      if (a.launched > L0) L0 = a.launched;
    }
    const a = A.aps();
    trials.push({ n, launched: a.launched, intercepted: a.intercepted, misses: a.misses, plannedT, ints0, minClosest: +minC.toFixed(2), minAge: +minAge.toFixed(3), endAge: +endT.toFixed(3), firstEnd: firstMissAt, last: a.last ? { shellId: a.last.shellId, flight: a.last.flight, dist: a.last.dist } : null, lastMiss: a.lastMiss });
  }
  return trials;
});
for (const t of res) console.log(JSON.stringify(t));
await browser.close();
