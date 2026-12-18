// v10 补拍：主炮炮弹 3D 模型近景 + 飞行中景（炮弹飞行灯光/光晕头调低后的终版画面）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.08';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 300)));
async function waitFrames(n, timeout = 90000) {
  const f0 = await page.evaluate(() => window.__ARK9__.perf().frames);
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await page.evaluate(() => window.__ARK9__.perf().frames);
    if (f >= f0 + n) return f - f0;
    await sleep(200);
  }
  return -1;
}
try {
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 3, null, { timeout: 240000 });
  R.bootMs = Date.now() - t0;
  await sleep(800);
  await page.addStyleTag({ content: '#ui,#cursor-reticle,#aim-readout{display:none!important}' });
  await page.evaluate(() => window.__ARK9__.freeCam(true));
  await page.evaluate(() => window.__ARK9__.fire());
  await waitFrames(2);
  R.close = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const d = A.fxDebug();
    const s = d.lastShell;
    if (s) {
      const [x, y, z] = s.pos; const [dx, , dz] = s.dir;
      const rx = dz, rz = -dx;
      const camX = x + rx * 1.9 - dx * 1.45, camZ = z + rz * 1.9 - dz * 1.45;
      const camY = Math.max(y + 0.42, A.groundY(camX, camZ) + 0.6);
      A.setView(camX, camY, camZ, x + dx * 0.12, y, z + dz * 0.12);
    }
    return { shells: d.shells, lastShell: s };
  });
  await waitFrames(2);
  await page.screenshot({ path: `${OUT}/v10_03_shell_model.png` });
  await waitFrames(1);
  R.far = await page.evaluate(() => {
    const A = window.__ARK9__;
    const d = A.fxDebug();
    const s = d.lastShell;
    if (s) {
      const [x, y, z] = s.pos; const [dx, , dz] = s.dir;
      const rx = dz, rz = -dx;
      const camX = x + rx * 6.0 - dx * 5.0, camZ = z + rz * 6.0 - dz * 5.0;
      const camY = Math.max(y + 2.0, A.groundY(camX, camZ) + 0.8);
      A.setView(camX, camY, camZ, x, y, z);
    }
    return { kind: s?.kind ?? null, pos: s?.pos ?? null, shots: d.shots, shells: d.shells };
  });
  await waitFrames(2);
  await page.screenshot({ path: `${OUT}/v10_03b_shell_in_flight.png` });
} catch (e) {
  R.errors.push('fatal: ' + String(e && e.stack || e).slice(0, 1200));
}
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v10_shell.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify(R));
await browser.close();