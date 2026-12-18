// 纯函数校验 solveIntercept（页面内）
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
page.setDefaultTimeout(300000);
await page.goto('http://127.0.0.1:4173/index.html?level=desert', { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 1, null, { timeout: 300000 });
const r = await page.evaluate(() => {
  const A = window.__ARK9__;
  const out = {};
  out.a = A.solveInterceptTest([1.5, 5, 0], 185, [53.8, 3.71, 100.36], [-115.52, 1.69, -224.57], 1.2308);
  out.b = A.solveInterceptTest([1.5, 5, 0], 185, [38.4, 3.6, 70.4], [-115.52, 1.69, -224.57], 1.08);
  out.c = A.solveInterceptTest([-1.6, 5, 0], 185, [38.4, 3.6, 70.4], [-115.52, 1.69, -224.57], 1.08);
  out.d = A.solveInterceptTest([1.5, 5, 0], 185, [3, 3.5, 5], [-115.52, 1.69, -224.57], 0.25);
  out.e = A.solveInterceptTest([1.5, 5, 0], 185, [-100, 3.3, 122], [160, 0.66, -199], 0.495);
  return out;
});
for (const [k, v] of Object.entries(r)) console.log(k, JSON.stringify({ ok: v.ok, t: +v.t.toFixed(3), point: v.point.map((x) => +x.toFixed(1)), dir: v.dir.map((x) => +x.toFixed(3)), reason: v.reason }));
await browser.close();