// v15q：履带痕高光修正验证 + 质量面板光标 + 沙面近景 + 甜甜圈（若可触发）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15q.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], data: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 200)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 150000) { if ((await frames()) >= f0 + n) return; await sleep(60); } }
async function shot(n) { await page.screenshot({ path: `${OUT}/${n}` }); R.shots.push(n); flush(); }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.resetCamera(); });
  await waitFrames(3);
  await ev(() => window.__ARK9__.stepSim(3));
  await waitFrames(2);
  await shot('v15_final_tracks_high.png');

  // 沙面近景（低机位）
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.orbit(206, 82, 12); });
  await waitFrames(3);
  await shot('v15_final_sand_high.png');
  await ev(() => window.__ARK9__.resetCamera());

  // 质量面板 + 菜单光标（键盘 P 打开）
  await page.mouse.move(700, 400);
  await page.keyboard.press('p');
  await sleep(400);
  R.data.panel = await ev(() => ({
    body: document.body.classList.contains('ui-cursor'),
    cursor: getComputedStyle(document.body).cursor,
    panelOpen: !!document.querySelector('#quality-panel') && getComputedStyle(document.querySelector('#quality-panel')).display !== 'none',
    reticle: getComputedStyle(document.getElementById('cursor-reticle')).opacity,
  }));
  await shot('v15_final_menu_high.png');
  await page.keyboard.press('p');
  await sleep(200);

  // APS 拦截甜甜圈：直接驱动 APS 更新，制造一次来袭弹
  const apsKeys = await ev(() => { const a = window.__ARK9__.apsApi(); return a ? Object.getOwnPropertyNames(Object.getPrototypeOf(a)) : []; });
  R.data.apsMethods = apsKeys;
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 600); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, data: R.data, shots: R.shots, errors: R.errors.slice(0, 4) }, null, 1));