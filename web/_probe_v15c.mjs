// v15c：沙丘外观复核 / 准心命中一致性 / 高画质阴影节流 / 残骸碰撞
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.2';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15c.log';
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
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(2);

  // 沙丘远景（盆地外 240–880 m）
  for (const [name, az, dist] of [['v15_dunes_v2_near.png', 180, 90], ['v15_dunes_v2_mid.png', 210, 260], ['v15_dunes_v2_far.png', 160, 520]]) {
    await ev(({ az, dist }) => window.__ARK9__.orbit(az, 76, dist), { az, dist });
    await waitFrames(2);
    await snap(name);
  }

  // 沙面质感近景
  await ev(() => window.__ARK9__.orbit(230, 40, 16));
  await waitFrames(2);
  await snap('v15_sand_closeup.png');

  // 准心命中一致性：正确读取 debug list 的 pos[]
  R.steps.aim = await ev(() => {
    const A = window.__ARK9__;
    const e = (A.enemyTanks()?.list ?? []).filter((t) => t.state !== 'dead');
    if (!e.length) return { none: true };
    const p = A.tank.pos;
    e.sort((a, b) => Math.hypot(a.pos[0] - p.x, a.pos[2] - p.z) - Math.hypot(b.pos[0] - p.x, b.pos[2] - p.z));
    const t = e[0];
    A.aimAt(t.pos[0], t.pos[2]);
    for (let i = 0; i < 80; i++) A.stepSim(0.05, 1);
    const before = A.canHit();
    // 抬头打偏 3°：应变为不可命中（防空转）
    const aimNow = A.aim();
    return { target: { id: t.id, x: t.pos[0], z: t.pos[2], dist: Math.hypot(t.pos[0] - p.x, t.pos[2] - p.z) }, canHit: before, aim: aimNow, pred: A.prediction() };
  });
  await waitFrames(1);
  await snap('v15_aim_lock_v2.png');

  // 高画质阴影节流
  await ev(() => window.__ARK9__.preset('high'));
  await waitFrames(4);
  R.steps.shadowHigh = await ev(() => window.__ARK9__.shadowState());
  await ev(() => window.__ARK9__.orbit(150, 68, 40));
  await waitFrames(2);
  await snap('v15_shadows_high.png');
  R.steps.perfHigh = await ev(() => window.__ARK9__.perf());

  // 残骸碰撞：击毁一辆后立刻检查碰撞单位数量
  R.steps.killTest = await ev(() => {
    const A = window.__ARK9__;
    const before = A.collisions();
    const target = (A.enemyTanks()?.list ?? []).find((t) => t.state !== 'dead');
    let rep = null;
    for (let k = 0; k < 40 && target; k++) {
      rep = A.hitZone('ammo', target.id) ?? A.hitZone('engine', target.id) ?? A.hitZone('turret', target.id);
      const now = (A.enemyTanks()?.list ?? []).find((t) => t.id === target.id);
      if (!now || now.state === 'dead') break;
    }
    const after = A.collisions();
    return { before, after, targetId: target?.id ?? null, lastRep: rep ? { zone: rep.zone, penetrated: rep.penetrated ?? null } : null };
  });

  // 菜单光标（复核）
  await ev(() => document.querySelector('[data-action="quality"]')?.click());
  await sleep(1000);
  R.steps.menu = await ev(() => ({
    open: !document.getElementById('quality-panel').classList.contains('hidden'),
    body: document.body.classList.contains('ui-cursor'),
    cursor: getComputedStyle(document.body).cursor,
    reticle: getComputedStyle(document.getElementById('cursor-reticle')).opacity,
    scope: getComputedStyle(document.getElementById('scope-overlay')).display,
    controlsEnabled: window.__ARK9__.controls.enabled,
  }));
  await snap('v15_menu_cursor3.png');
  flush();
  R.ok = true;
} catch (e) {
  R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 1000);
  try { await snap('v15c_fail.png'); } catch { /* ignore */ }
} finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, fatal: R.fatal ?? null, errors: R.errors.slice(0, 5) }, null, 1));