// 诊断：敌弹弹道参数（muzzle/impact/tof/samples）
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
  const et0 = A.enemyTanks();
  const api = A.apsApi();
  const out = { lastFire: et0.lastFire, threats0: et0.threats };
  // 读取真实敌弹对象
  const ec = A.enemyTanksApi();
  A.stepSim(1 / 60, 40);
  const et = A.enemyTanks();
  out.at40 = et.threats;
  if (ec) {
    out.shells = ec.shells.map((s) => ({ id: s.shellId, tof: +s.tof.toFixed(3), elapsed: +s.elapsed.toFixed(3), n: s.samples.length, head: s.samples.slice(0, 2), mid: s.samples[Math.floor(s.samples.length / 2)], tail: s.samples.slice(-2), impact: s.impact }));
  }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
