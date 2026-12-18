// v15f：高画质黑屏二分（vol / bloom / heat / shadows / lighting / aa）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.1';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15f.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 200000) { if ((await frames()) >= f0 + n) return; await sleep(150); } }
const ev = (fn, arg) => page.evaluate(fn, arg);
async function shot(name) { await page.screenshot({ path: `${OUT}/${name}` }); R.steps[name] = await ev(() => window.__ARK9__.qualityState()); flush(); }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(2);
  await ev(() => window.__ARK9__.preset('high'));
  await waitFrames(3);
  await shot('v15f_high_all.png');
  await ev(() => window.__ARK9__.qualityPatch({ volFog: 0 }));
  await waitFrames(3);
  await shot('v15f_no_vol.png');
  await ev(() => window.__ARK9__.qualityPatch({ volFog: 2, bloom: false }));
  await waitFrames(3);
  await shot('v15f_no_bloom.png');
  await ev(() => window.__ARK9__.qualityPatch({ bloom: true, heat: false }));
  await waitFrames(3);
  await shot('v15f_no_heat.png');
  await ev(() => window.__ARK9__.qualityPatch({ heat: true, shadows: 0 }));
  await waitFrames(3);
  await shot('v15f_no_shadow.png');
  await ev(() => window.__ARK9__.qualityPatch({ shadows: 1024, lighting: 0 }));
  await waitFrames(3);
  await shot('v15f_no_lighting.png');
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 800); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 6) }, null, 1));