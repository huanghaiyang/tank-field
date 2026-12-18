// v11 炮口激波近景补充截图（精确 fxStep 时间点：t=0.00625 s 激波球 R≈2.7 m / t≈0.029 s 前缘 R≈8.6 m）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const R = { errors: [] };
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 810 } })).newPage();
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => R.errors.push(String(e && e.message || e)));
const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 240000) { if ((await frames()) >= f0 + n) return; await new Promise((r) => setTimeout(r, 300)); } }
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 }); };
try {
  await page.goto('http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(true); A.freeCam(true); });
  await waitFrames(1);

  // A) t = 0.00625 s：激波球刚冲出制退器
  R.a = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.fxClear(); A.fire(); A.fxStep(1 / 480, 3);
    const b = A.brake(); const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 5.6 + f[0] * 3.2, c[1] + 2.0, c[2] + l[2] * 5.6 + f[2] * 3.2, c[0] + f[0] * 1.2, c[1] + 0.15, c[2] + f[2] * 1.2);
    const d = A.fxDebug();
    return { blasts: d.blasts, lastBlast: d.lastBlast, shockRings: d.shockRings, cones: d.cones, particles: d.particles, stats: d.stats };
  });
  await waitFrames(1);
  await shot('v11_04_muzzle_blast_closeup.png');

  // B) t = 0.029 s：前缘 R ≈ 8.6 m，从 14 m 外侧看激波球 + 制退器侧喷流
  R.b = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.fxClear(); A.fire(); A.fxStep(1 / 480, 14);
    const b = A.brake(); const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 10.5 + f[0] * 6.5, c[1] + 3.6, c[2] + l[2] * 10.5 + f[2] * 6.5, c[0] + f[0] * 2.0, c[1] + 0.2, c[2] + f[2] * 2.0);
    const d = A.fxDebug();
    return { blasts: d.blasts, lastBlast: d.lastBlast, shockRings: d.shockRings, cones: d.cones, particles: d.particles, stats: d.stats };
  });
  await waitFrames(1);
  await shot('v11_04b_muzzle_blast_mid.png');
} catch (e) { R.errors.push(String(e && e.stack || e).slice(0, 1200)); }
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v11_closeup.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify(R).slice(0, 1500));
await browser.close();