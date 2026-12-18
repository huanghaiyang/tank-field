// v12f：验证「瞄具以准星为放大中心」——按住右键 4× 放大时，鼠标准星下的敌坦必须仍停在准星处（不飞出屏幕）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v12f.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n, timeout = 240000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const f = await frames(); if (f >= f0 + n) return f - f0; await sleep(250); }
  throw new Error('waitFrames timeout');
}
async function snap(name) {
  const t = Date.now();
  await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 });
  R.shots.push({ name, ms: Date.now() - t });
  flush();
}
const setLow = () => page.evaluate(() => window.__ARK9__.preset('low'));
const setHigh = () => page.evaluate(() => window.__ARK9__.preset('high'));

try {
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  R.bootMs = Date.now() - t0;
  await setLow();
  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(true); A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);

  R.steps.orbit = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.stepSim(1 / 60, 12, { throttle: 0 });
    const s = A.state();
    const e = A.enemyTanks().list.filter((t) => t.state !== 'dead').sort((a, b) => a.dist - b.dist)[0];
    const azDeg = (Math.atan2(e.pos[0] - s.target[0], e.pos[2] - s.target[2]) * 180) / Math.PI;
    const r = A.orbit(azDeg + 180, 83, 12);
    return { enemyAzDeg: +azDeg.toFixed(2), orbit: r, cam: A.state().camera };
  });
  await waitFrames(1);
  const projEnemy = () => page.evaluate(() => {
    const A = window.__ARK9__;
    const e = A.enemyTanks().list.filter((t) => t.state !== 'dead').sort((a, b) => a.dist - b.dist)[0];
    const V3 = A.camera.position.constructor;
    A.camera.updateMatrixWorld(true);
    const v = new V3(e.pos[0], e.pos[1] + 1.3, e.pos[2]).project(A.camera);
    return { id: e.id, name: e.name, ndc: [+v.x.toFixed(4), +v.y.toFixed(4)], px: [Math.round((v.x * 0.5 + 0.5) * window.innerWidth), Math.round((-v.y * 0.5 + 0.5) * window.innerHeight)], dist: e.dist, pos: e.pos };
  });
  const camInfo = () => page.evaluate(() => {
    const A = window.__ARK9__;
    const T = A.state().target; const c = A.camera.position;
    const dx = c.x - T[0], dy = c.y - T[1], dz = c.z - T[2];
    return { azDeg: +(Math.atan2(dx, dz) * 180 / Math.PI).toFixed(3), polarDeg: +(Math.acos(dy / Math.hypot(dx, dy, dz)) * 180 / Math.PI).toFixed(3), dist: +Math.hypot(dx, dy, dz).toFixed(3), cam: [+c.x.toFixed(2), +c.y.toFixed(2), +c.z.toFixed(2)] };
  });
  const trace = [];
  let hitInfo = null;
  for (let k = 0; k < 24; k++) {
    const p = await projEnemy();
    await page.mouse.move(p.px[0], p.px[1]);
    await waitFrames(1);
    const r = await page.evaluate(() => {
      const A = window.__ARK9__;
      A.stepSim(1 / 60, 6);
      const s = A.state();
      return { canHit: s.canHit, predKind: A.indicator() ? A.indicator().predKind : null, picked: A.aim() ? A.aim().picked : null };
    });
    trace.push({ k, px: p.px, ...r });
    if (r.canHit && r.canHit.kind === 'tank') { hitInfo = { k, ...r }; break; }
  }
  R.steps.canHitLoop = { trace, hit: hitInfo };
  flush();

  if (hitInfo) {
    const pf = await projEnemy();
    await page.mouse.move(pf.px[0], pf.px[1]);
    await waitFrames(2);
    R.steps.before = { proj: await projEnemy(), cam: await camInfo() };
    flush();

    // 按住右键 → 4× 放大（以准星为放大中心）
    await page.mouse.down({ button: 'right' });
    await waitFrames(10);
    await page.mouse.move(pf.px[0], pf.px[1]);
    await waitFrames(3);
    R.steps.scoped = {
      proj: await projEnemy(),
      cam: await camInfo(),
      info: await page.evaluate((cursorPx) => {
        const A = window.__ARK9__;
        const s = A.state();
        const ret = document.getElementById('cursor-reticle');
        const rr = ret.getBoundingClientRect();
        return { fov: +s.fov.toFixed(2), scopeK: +s.scopeK.toFixed(3), scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), canHit: s.canHit, reticleHit: ret.classList.contains('hit'), mag: document.getElementById('scope-mag')?.textContent, readout: document.getElementById('scope-readout')?.textContent, retPos: [Math.round(rr.left + rr.width / 2), Math.round(rr.top + rr.height / 2)], cursorPos: cursorPx, scope: A.scope() };
      }, pf.px),
    };
    flush();
    await setHigh();
    await waitFrames(1);
    await snap('v12_02_scope_4x.png');
    await setLow();
    await waitFrames(1);

    // 松开右键 → 回落并回到原机位
    await page.mouse.up({ button: 'right' });
    await waitFrames(12);
    R.steps.released = {
      proj: await projEnemy(),
      cam: await camInfo(),
      info: await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { fov: +s.fov.toFixed(2), scopeK: +s.scopeK.toFixed(3), scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), readout: document.getElementById('scope-readout')?.textContent }; }),
    };
  }
  R.elapsedMs = Date.now() - t0;
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1500));
}
flush();
console.log(JSON.stringify({ errors: R.errors.slice(0, 6), bootMs: R.bootMs, shots: R.shots, elapsedMs: R.elapsedMs, steps: Object.keys(R.steps) }).slice(0, 1500));
await browser.close();