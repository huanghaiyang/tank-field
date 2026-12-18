// Echo 贴地扫描带（终版构建）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15echo.log';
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
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.resetCamera(); A.launchDrone(); A.stepSim(2.6); });
  await waitFrames(2);
  await ev(() => { const A = window.__ARK9__; A.requestEcho(); A.stepSim(0.22); });
  await waitFrames(2);
  await shot('v15_final2_echo_high.png');
  R.data.echo1 = await ev(() => window.__ARK9__.dronesApi ? window.__ARK9__.dronesApi().debug ? window.__ARK9__.dronesApi().debug() : null : null);
  await ev(() => window.__ARK9__.stepSim(0.55));
  await waitFrames(2);
  await shot('v15_final2_echo_late_high.png');
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 500); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, shots: R.shots, echo: R.data.echo1, errors: R.errors.slice(0, 3) }, null, 1));