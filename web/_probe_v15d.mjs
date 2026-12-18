// v15d：沙面参数判别 / 甜甜圈单帧 / 残骸碰撞（真实击杀）/ 准心命中一致性（真实鼠标路径）/ 菜单即时让位
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.2';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15d.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 240)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 240)));
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 300000) { if ((await frames()) >= f0 + n) return; await sleep(200); } throw new Error('waitFrames'); }
async function snap(name) { const t = Date.now(); await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 }); R.shots.push({ name, ms: Date.now() - t }); flush(); }
const ev = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.freezeSim(true); A.resetCamera(); A.orbit(230, 40, 18); });
  await waitFrames(2);

  // ---- 沙面参数判别：默认 / 只关解析风纹 / 只关细节法线 / 都关 ----
  R.steps.sandDefault = await ev(() => window.__ARK9__.sandLook());
  await snap('v15_sand_a_default.png');
  await ev(() => window.__ARK9__.sandLook({ ripple: 0 }));
  await waitFrames(2);
  await snap('v15_sand_b_noripple.png');
  await ev(() => window.__ARK9__.sandLook({ ripple: 1, pert: 0 }));
  await waitFrames(2);
  await snap('v15_sand_c_nopert.png');
  await ev(() => window.__ARK9__.sandLook({ ripple: 1, pert: 0.055, baseNormal: 0 }));
  await waitFrames(2);
  await snap('v15_sand_d_nobasenormal.png');
  R.steps.sandAfter = await ev(() => window.__ARK9__.sandLook({ ripple: 1, pert: 0.055, baseNormal: 1 }));

  // ---- APS 甜甜圈单帧 ----
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); A.orbit(180, 66, 30); A.fxClear(); A.fxPause(false); });
  await waitFrames(1);
  const donut = await ev(() => {
    const A = window.__ARK9__;
    const pos = A.tank.pos.clone(); pos.y += 3.4; pos.z += 9;
    const axis = A.camera.position.clone(); axis.set(0.12, 0.22, 1).normalize();
    A.effects.apsDonut(pos, axis);
    A.fxStep(0.05, 4);
    A.fxPause(true);
    return A.fxDebug();
  });
  R.steps.donut = { rings: donut.particleRings, particles: donut.particles };
  await waitFrames(1);
  await snap('v15_aps_donut_frozen.png');
  await ev(() => window.__ARK9__.fxPause(false));

  // ---- 准心命中一致性：真实鼠标路径瞄准最近步兵 ----
  R.steps.aimSoldier = await ev(() => {
    const A = window.__ARK9__;
    const s = (A.soldiers()?.list ?? []).filter((u) => u.state !== 'dead');
    if (!s.length) return { none: true };
    const p = A.tank.pos;
    s.sort((a, b) => Math.hypot(a.pos[0] - p.x, a.pos[2] - p.z) - Math.hypot(b.pos[0] - p.x, b.pos[2] - p.z));
    const u = s[0];
    const v = A.camera.position.clone();
    v.set(u.pos[0], (u.pos[1] ?? 0) + 1.1, u.pos[2]);
    v.project(A.camera);
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    return { target: { id: u.id, dist: Math.hypot(u.pos[0] - p.x, u.pos[2] - p.z) }, screen: [Math.round(x), Math.round(y)], onScreen: x > 0 && x < innerWidth && y > 0 && y < innerHeight };
  });
  if (R.steps.aimSoldier.onScreen) {
    await ev(({ x, y }) => { const A = window.__ARK9__; A.freezeSim(false); A.setHover(x, y); }, { x: R.steps.aimSoldier.screen[0], y: R.steps.aimSoldier.screen[1] });
    await waitFrames(3);
    R.steps.aimSoldier.after = await ev(() => ({ canHit: window.__ARK9__.canHit(), aim: window.__ARK9__.aim(), pred: window.__ARK9__.prediction() }));
    await snap('v15_aim_soldier.png');
  }

  // ---- 残骸碰撞：用真实伤害接口击毁两辆敌坦 ----
  R.steps.kill = await ev(() => {
    const A = window.__ARK9__;
    const before = A.collisions();
    const list = (A.enemyTanks()?.list ?? []).filter((t) => t.state !== 'dead').slice(0, 2);
    const results = [];
    for (const t of list) {
      let last = null;
      for (let k = 0; k < 8; k++) {
        const pos = A.tank.pos.clone(); pos.set(t.pos[0], t.pos[1], t.pos[2]);
        last = A.enemyTanksApi().damageAt(pos, 4.5, 400);
        if (last?.killed) break;
      }
      results.push({ id: t.id, killed: !!last?.killed, dmg: last?.dmg ?? 0 });
    }
    // 推进一帧逻辑，让 destroy 生效
    for (let i = 0; i < 4; i++) A.stepSim(0.05, 1);
    const after = A.collisions();
    return { before, after, results };
  });
  await waitFrames(1);
  await snap('v15_wreck_no_collision.png');

  // ---- 菜单即时让位 ----
  await ev(() => document.querySelector('[data-action="quality"]')?.click());
  await sleep(120);
  R.steps.menuImmediate = await ev(() => ({
    open: !document.getElementById('quality-panel').classList.contains('hidden'),
    body: document.body.classList.contains('ui-cursor'),
    cursor: getComputedStyle(document.body).cursor,
    controlsEnabled: window.__ARK9__.controls.enabled,
  }));
  flush();
  R.ok = true;
} catch (e) {
  R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 1000);
  try { await snap('v15d_fail.png'); } catch { /* ignore */ }
} finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, fatal: R.fatal ?? null, errors: R.errors.slice(0, 5) }, null, 1));