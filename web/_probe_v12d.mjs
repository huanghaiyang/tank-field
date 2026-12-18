// v12d：可命中红准星 + 右键 4× 瞄具（敌坦在镜内）· 高画质截图；友军冲锋队形俯拍重拍
// 依赖 __ARK9__.orbit(azDeg, polarDeg, dist) 调试钩子把轨道相机转到敌坦方向
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v12d.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], warns: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => {
  if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 400));
  else if (m.type() === 'warning' && R.warns.length < 20) R.warns.push(m.text().slice(0, 200));
});
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 400)));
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

  // ---- 1. 相机转到最近存活敌坦方位（orbit 钩子）----
  R.steps.orbit = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.stepSim(1 / 60, 12, { throttle: 0 });
    const s = A.state();
    const e = A.enemyTanks().list.filter((t) => t.state !== 'dead').sort((a, b) => a.dist - b.dist)[0];
    const azDeg = (Math.atan2(e.pos[0] - s.target[0], e.pos[2] - s.target[2]) * 180) / Math.PI;
    const r = A.orbit(azDeg, 83, 12);
    return { azDeg: +azDeg.toFixed(2), orbit: r, enemy: { id: e.id, name: e.name, pos: e.pos, dist: e.dist, state: e.state } };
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
  const p0 = await projEnemy();
  R.steps.proj0 = p0;

  // ---- 2. 鼠标放到敌坦投影点 → 帧内重解瞄准 → 步进 0.1 s 跟随 → canHit = 敌坦 ----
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
      const ret = document.getElementById('cursor-reticle');
      const ind = A.indicator();
      const aim = A.aim();
      return { canHit: s.canHit, reticleHit: ret.classList.contains('hit'), predKind: ind ? ind.predKind : null, predRange: ind ? +ind.predRange.toFixed(1) : null, yawDeg: aim && aim.yawDeg != null ? +aim.yawDeg.toFixed(2) : null, elevDeg: aim && aim.elevDeg != null ? +aim.elevDeg.toFixed(2) : null, picked: aim && aim.picked != null ? aim.picked : null, focused: aim && aim.focused != null ? aim.focused : null, tYaw: s.turretYaw != null ? +s.turretYaw.toFixed(3) : null, elev: s.elev != null ? +s.elev.toFixed(3) : null };
    });
    trace.push({ k, px: p.px, ...r });
    if (r.canHit && r.canHit.kind === 'tank') { hitInfo = { k, ...r }; break; }
  }
  R.steps.canHitLoop = { trace, hit: hitInfo };
  flush();

  // ---- 3. 命中态 DOM 读数 + 高画质截图 ----
  const pf = await projEnemy();
  await page.mouse.move(pf.px[0], pf.px[1]);
  await waitFrames(2);
  R.steps.canHitFinal = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const rr = ret.getBoundingClientRect();
    const st = A.state();
    const ind = A.indicator();
    return {
      canHit: st.canHit, reticleClass: ret.className, hitTagDisplay: getComputedStyle(ret.querySelector('.hit-tag')).display, hitTagText: ret.querySelector('.hit-tag')?.textContent,
      strokes: Array.from(ret.querySelectorAll('svg *')).slice(0, 8).map((el) => getComputedStyle(el).stroke),
      svgFilter: getComputedStyle(ret.querySelector('svg')).filter,
      readout: document.getElementById('aim-readout')?.textContent, valCanHit: document.getElementById('val-canhit')?.textContent, cursor: getComputedStyle(document.body).cursor, retRadius: Math.round(rr.width / 2), retPos: [Math.round(rr.left + rr.width / 2), Math.round(rr.top + rr.height / 2)],
      indicator: ind ? { predKind: ind.predKind, predRange: +ind.predRange.toFixed(1), predTof: +ind.predTof.toFixed(2) } : null,
    };
  });
  await setHigh();
  await waitFrames(1);
  await snap('v12_03_reticle_red_canhit.png');
  await setLow();
  await waitFrames(1);

  // ---- 4. 右键按住 → 4× 瞄具（重新把鼠标放到放大后的敌坦上）----
  await page.mouse.down({ button: 'right' });
  await waitFrames(6);
  const ps = await projEnemy();
  await page.mouse.move(ps.px[0], ps.px[1]);
  await waitFrames(3);
  R.steps.scope = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const s = A.state();
    const rr = ret.getBoundingClientRect();
    return { scope: A.scope(), fov: s.fov, scopeK: s.scopeK, scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), canHit: s.canHit, reticleHit: ret.classList.contains('hit'), mag: document.getElementById('scope-mag')?.textContent, readout: document.getElementById('scope-readout')?.textContent, overlay: getComputedStyle(document.getElementById('scope-overlay')).display, retPos: [Math.round(rr.left + rr.width / 2), Math.round(rr.top + rr.height / 2)], cam: s.camera };
  });
  R.steps.scope.proj = ps;
  flush();
  await setHigh();
  await waitFrames(1);
  await snap('v12_02_scope_4x.png');
  await setLow();
  await waitFrames(1);
  await page.mouse.up({ button: 'right' });
  await waitFrames(5);
  R.steps.scopeUp = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), fov: s.fov, scopeK: s.scopeK, readout: document.getElementById('scope-readout')?.textContent }; });
  await page.evaluate(() => window.__ARK9__.setScope(false));
  await waitFrames(1);
  R.steps.scopeReset = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { fov: s.fov, readout: document.getElementById('scope-readout')?.textContent }; });
  flush();

  // ---- 5. 友军冲锋队形俯拍（12 s 冲锋后，机位在队列后方 74 m / 高 16 m）----
  R.steps.charge = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setScope(false);
    A.freeCam(true);
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.stepSim(1 / 60, 720);
    A.fxStep(1 / 60, 720);
    const f = A.friendly();
    const a = f.anchor, d = f.dir;
    const rx = d[1], rz = -d[0];
    const cx = a[0] - d[0] * 74 + rx * 16, cz = a[1] - d[1] * 74 + rz * 16;
    const tx = a[0] - d[0] * 14, tz = a[1] - d[1] * 14;
    let gmax = -1e9;
    for (let ix = -2; ix <= 2; ix++) for (let iz = -2; iz <= 2; iz++) gmax = Math.max(gmax, A.groundY(cx + ix * 6, cz + iz * 6));
    const cy = gmax + 16;
    A.setView(cx, cy, cz, tx, A.groundY(tx, tz) + 1.2, tz);
    return { anchor: a, dir: d, cam: [Math.round(cx), +(cy.toFixed(1)), Math.round(cz)], tgt: [Math.round(tx), +(A.groundY(tx, tz) + 1.2).toFixed(1), Math.round(tz)], advance: f.advance, charging: f.charging, shots: f.shots, hits: f.hits, friends: f.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed })) };
  });
  await setHigh();
  await waitFrames(2);
  await snap('v12_07_friendly_charge.png');
  await setLow();
  R.elapsedMs = Date.now() - t0;
  R.finalErrors = R.errors.length;
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1800));
}
flush();
console.log(JSON.stringify({ errors: R.errors.slice(0, 6), bootMs: R.bootMs, shots: R.shots, elapsedMs: R.elapsedMs, steps: Object.keys(R.steps) }).slice(0, 2500));
await browser.close();