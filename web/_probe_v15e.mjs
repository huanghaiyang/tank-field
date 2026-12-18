// v15e：高画质黑屏定位（相机/渲染目标/后期开关）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.1';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15e.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') R.errors.push(m.type() + ': ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 200000) { if ((await frames()) >= f0 + n) return; await sleep(200); } }
const ev = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(2);
  R.steps.low = await ev(() => ({ cam: window.__ARK9__.camera.position.toArray().map((v) => +v.toFixed(2)), fov: window.__ARK9__.camera.fov, perf: window.__ARK9__.perf() }));
  await page.screenshot({ path: `${OUT}/v15e_low.png` });
  await ev(() => window.__ARK9__.preset('high'));
  await waitFrames(4);
  R.steps.high = await ev(() => {
    const A = window.__ARK9__;
    const c = document.querySelector('canvas');
    return {
      cam: A.camera.position.toArray().map((v) => +v.toFixed(2)),
      fov: A.camera.fov, near: A.camera.near, far: A.camera.far,
      canvas: [c.width, c.height],
      perf: A.perf(), vol: A.volFog(), shadows: A.shadowState(), light: A.lightingInfo(),
    };
  });
  await page.screenshot({ path: `${OUT}/v15e_high.png` });
  await ev(() => window.__ARK9__.preset('low'));
  await waitFrames(3);
  await page.screenshot({ path: `${OUT}/v15e_low_again.png` });
  R.steps.backLow = await ev(() => window.__ARK9__.perf());
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 800); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 8) }, null, 1));