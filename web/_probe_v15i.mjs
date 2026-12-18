// v15i：扫描后期缓冲，定位泛光黑屏是否为 NaN/Inf 扩散
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15i.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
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
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.preset('low'); A.resetCamera(); });
  await waitFrames(3);
  R.steps.low = await ev(() => ({ q: window.__ARK9__.qualityState(), rt1: window.__ARK9__.scanRT(1), rt2: window.__ARK9__.scanRT(2) }));
  flush();
  await ev(() => window.__ARK9__.qualityPatch({ bloom: true }));
  await waitFrames(3);
  R.steps.bloom = await ev(() => ({ rt1: window.__ARK9__.scanRT(1), rt2: window.__ARK9__.scanRT(2) }));
  flush();
  await page.screenshot({ path: `${OUT}/v15i_bloom_scan.png` });
  // 关掉所有后期，仅留 RenderPass + OutputPass，再扫一次纯净场景缓冲
  await ev(() => window.__ARK9__.qualityPatch({ bloom: false, volFog: 0, heat: false, aa: 0 }));
  await waitFrames(3);
  R.steps.plain = await ev(() => ({ rt1: window.__ARK9__.scanRT(1), rt2: window.__ARK9__.scanRT(2) }));
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 700); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 5) }, null, 1));