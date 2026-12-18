// v14e 终检：行进+转向后坦克水平居中
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v14e.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n, timeout = 300000) {
  const f0 = await frames(); const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const f = await frames(); if (f >= f0 + n) return f - f0; await sleep(200); }
  throw new Error('waitFrames timeout');
}
const ev = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.restartMatch(); A.stepSim(0.05, 90, { throttle: 1, steer: 0.45, boost: true }); });
  await waitFrames(3);
  R.steps.centerDrive1 = await ev(() => window.__ARK9__.centering());
  await ev(() => { window.__ARK9__.stepSim(0.05, 60, { throttle: 1, steer: -0.6, boost: true }); });
  await waitFrames(3);
  R.steps.centerDrive2 = await ev(() => window.__ARK9__.centering());
  await ev(() => { const A = window.__ARK9__; A.orbit(70, 74, 15); });
  await waitFrames(2);
  R.steps.centerOrbit = await ev(() => window.__ARK9__.centering());
  R.done = true; flush(); console.log('PROBE_V14E_DONE');
} catch (e) { R.fatal = String((e && e.stack) || e).slice(0, 1200); flush(); }
finally { await browser.close().catch(() => {}); }