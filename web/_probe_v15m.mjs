// v15m：沙面/光照调优后的画面对比（high 全景 + 近景沙面 + ultra）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15m.log';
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
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 150000) { if ((await frames()) >= f0 + n) return; await sleep(80); } }
let i = 0;
async function shot(tag) {
  const name = `v15m_${String(++i).padStart(2, '0')}_${tag}.png`;
  await page.screenshot({ path: `${OUT}/${name}` });
  R.steps[name] = { perf: await ev(() => window.__ARK9__.perf()), sand: await ev(() => window.__ARK9__.sandLook()) };
  flush();
}
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.preset('high'); A.resetCamera(); });
  await waitFrames(4);
  await shot('high_default');
  await ev(() => window.__ARK9__.orbit(206, 80, 16));
  await waitFrames(3);
  await shot('sand_near');
  await ev(() => window.__ARK9__.orbit(180, 88, 9));
  await waitFrames(3);
  await shot('sand_ground');
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); A.preset('ultra'); });
  await waitFrames(4);
  await shot('ultra_default');
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 700); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 6) }, null, 1));