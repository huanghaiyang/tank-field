// Echo 探针基准：推进战斗模拟 N 秒，观察步兵距离 / RCWS 击杀 / Echo 命中单位
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
page.setDefaultTimeout(300000);
await page.goto('http://127.0.0.1:4173/index.html?level=desert', { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 1, null, { timeout: 300000 });
await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(true); });
const out = await page.evaluate(() => {
  const A = window.__ARK9__;
  A.setLevel('desert', { silent: true, reset: true, persist: false });
  A.launchDrone();
  let g = 0;
  while (A.drones().drones[0] && A.drones().drones[0].state !== 'cruise' && g++ < 1200) A.droneTick(1 / 120);
  A.droneTick(6.5);
  const t0 = performance.now();
  const rows = [];
  const snap = (label) => {
    const st = A.state?.() ?? {};
    const d = A.drones().drones[0];
    const e = A.echo();
    const mm = A.minimap();
    const sol = A.soldiers();
    rows.push({ label, ms: Math.round(performance.now() - t0), drone: d ? { pos: d.pos.map((v) => +v.toFixed(1)), state: d.state } : null, echo: e ? { units: e.units.length, list: e.units.slice(0, 12), radius: e.radius, objects: e.objects.total } : null, mm: { contacts: mm.contacts, list: mm.contactList, radarReveals: mm.radarReveals, echoReveals: mm.echoReveals, sweeps: mm.sweeps }, soldiers: sol && sol.list ? sol.list.map((s) => `${s.id}:${s.state}:${Math.round(s.dist)}`) : sol });
  };
  snap('t0');
  let total = 0;
  for (const chunk of [600, 300, 300, 300, 300, 300]) {
    A.stepSim(1 / 60, chunk);
    total += chunk;
    snap('t=' + (total / 60).toFixed(0));
  }
  return rows;
});
for (const r of out) console.log(JSON.stringify(r));
await browser.close();