// v15h：在 low 预设上逐项开启后期，判断泛光/体积雾/热浪单独是否会黑屏（真实 GPU）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15h.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], shots: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 240)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 240)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 120000) { if ((await frames()) >= f0 + n) return; await sleep(80); } }
let idx = 0;
async function shot(tag) { const name = `v15h_${String(++idx).padStart(2, '0')}_${tag}.png`; await page.screenshot({ path: `${OUT}/${name}` }); R.shots[name] = await ev(() => window.__ARK9__.qualityState()); flush(); }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.preset('low'); A.resetCamera(); });
  await waitFrames(2);
  await shot('low_base');
  await ev(() => window.__ARK9__.qualityPatch({ bloom: true }));
  await waitFrames(2);
  await shot('low_bloom');
  await ev(() => window.__ARK9__.qualityPatch({ bloom: false, volFog: 2 }));
  await waitFrames(2);
  await shot('low_vol');
  await ev(() => window.__ARK9__.qualityPatch({ volFog: 0, heat: true }));
  await waitFrames(2);
  await shot('low_heat');
  await ev(() => window.__ARK9__.qualityPatch({ heat: false, shadows: 2048 }));
  await waitFrames(2);
  await shot('low_shadow');
  await ev(() => { const A = window.__ARK9__; A.qualityPatch({ shadows: 0 }); A.preset('high'); A.qualityPatch({ bloom: false }); });
  await waitFrames(2);
  await shot('high_nobloom');
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 700); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 5) }, null, 1));