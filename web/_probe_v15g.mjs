// v15g：真实 GPU 无头验证（不走 SwiftShader），确认 high 泛光是否只有软渲染才会黑屏
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.1';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15g.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 300)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 240000) { if ((await frames()) >= f0 + n) return; await sleep(120); } }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  R.gpu = await ev(() => { const c = document.createElement('canvas'); const gl = c.getContext('webgl2'); const d = gl && gl.getExtension('WEBGL_debug_renderer_info'); return gl ? { vendor: gl.getParameter(gl.VENDOR), renderer: gl.getParameter(gl.RENDERER), unmasked: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : null, maxSamples: gl.getParameter(gl.MAX_SAMPLES) } : null; });
  flush();
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.preset('high'); A.resetCamera(); });
  await waitFrames(4);
  const t0 = Date.now();
  await page.screenshot({ path: `${OUT}/v15g_high_gpu.png` });
  R.steps.high = { ms: Date.now() - t0, perf: await ev(() => window.__ARK9__.perf()), vol: await ev(() => window.__ARK9__.volFog()) };
  flush();
  await ev(() => { const A = window.__ARK9__; A.preset('ultra'); });
  await waitFrames(3);
  await page.screenshot({ path: `${OUT}/v15g_ultra_gpu.png` });
  R.steps.ultra = await ev(() => window.__ARK9__.qualityState());
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 800); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, gpu: R.gpu || null, errors: R.errors.slice(0, 6) }, null, 1));