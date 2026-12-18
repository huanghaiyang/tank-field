// v15 视觉与交互探针：Echo 贴地扫掠 / APS 甜甜圈 / 履带压痕 / 沙丘远景 / 准心命中一致性 / 菜单光标
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.2';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15b.log';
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
async function waitFrames(n, timeout = 300000) {
  const f0 = await frames(); const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if ((await frames()) >= f0 + n) return; await sleep(200); }
  throw new Error('waitFrames timeout');
}
async function snap(name) { const t = Date.now(); await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 }); R.shots.push({ name, ms: Date.now() - t }); flush(); }
const ev = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(2);

  // ① 沙丘远景（无山体）+ 沙尘天气
  await ev(() => window.__ARK9__.orbit(180, 74, 120));
  await waitFrames(2);
  await snap('v15_dunes_far.png');

  // ② 履带压痕：驾驶 8 s 后俯视
  await ev(() => { const A = window.__ARK9__; A.freezeSim(false); for (let i = 0; i < 160; i++) A.stepSim(0.05, 1, { throttle: 0.9, steer: 0.12 }); A.freezeSim(true); });
  await ev(() => window.__ARK9__.orbit(200, 52, 34));
  await waitFrames(2);
  await snap('v15_tracks_depression.png');
  R.steps.tracks = await ev(() => window.__ARK9__.trackMarks());

  // ③ Echo：放飞无人机 → 巡航 → 触发扫描 → 立刻截图（贴地环带）
  await ev(() => { const A = window.__ARK9__; A.launchDrone(); A.droneTick(14); });
  await waitFrames(1);
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); A.orbit(165, 62, 70); A.requestEcho(); A.droneTick(0.5); });
  await waitFrames(1);
  await snap('v15_echo_surface.png');
  R.steps.echo = await ev(() => ({ info: window.__ARK9__.echo(), drones: window.__ARK9__.drones() }));
  await ev(() => window.__ARK9__.droneTick(1.4));
  await waitFrames(1);
  await snap('v15_echo_surface_late.png');

  // ④ APS 甜甜圈（空心环状粒子）
  await ev(() => {
    const A = window.__ARK9__;
    A.resetCamera(); A.orbit(180, 70, 26);
    const pos = A.tank.pos.clone(); pos.y += 3.2; pos.z += 8;
    const axis = A.camera.position.clone(); axis.set(0.1, 0.25, 1).normalize();
    A.effects.apsDonut(pos, axis);
    A.fxStep(0.05, 3);
  });
  await waitFrames(1);
  await snap('v15_aps_donut.png');
  R.steps.donut = await ev(() => window.__ARK9__.fxDebug());

  // ⑤ 准心命中一致性：瞄准最近敌坦 → canHit 应为 tank
  R.steps.aim = await ev(() => {
    const A = window.__ARK9__;
    const e = (A.enemyTanks()?.list ?? []).filter((t) => t.state !== 'dead');
    if (!e.length) return { none: true };
    const p = A.tank.pos;
    e.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    const t = e[0];
    A.aimAt(t.x, t.z);
    for (let i = 0; i < 60; i++) A.stepSim(0.05, 1);
    return { target: { id: t.id, x: t.x, z: t.z, dist: Math.hypot(t.x - p.x, t.z - p.z) }, canHit: A.canHit(), aim: A.aim(), pred: A.prediction() };
  });
  await waitFrames(1);
  await snap('v15_aim_lock.png');

  // ⑥ 菜单光标（等过渡结束）
  await ev(() => document.querySelector('[data-action="quality"]')?.click());
  await sleep(1200);
  R.steps.menu = await ev(() => ({
    open: !document.getElementById('quality-panel').classList.contains('hidden'),
    body: document.body.classList.contains('ui-cursor'),
    cursor: getComputedStyle(document.body).cursor,
    reticle: getComputedStyle(document.getElementById('cursor-reticle')).opacity,
    scope: getComputedStyle(document.getElementById('scope-overlay')).display,
  }));
  await snap('v15_menu_cursor2.png');
  await ev(() => document.querySelector('[data-action="quality"]')?.click());
  await sleep(400);
  R.steps.menuClosed = await ev(() => ({ body: document.body.classList.contains('ui-cursor'), cursor: getComputedStyle(document.body).cursor }));

  // ⑦ 高画质阴影节流验证
  await ev(() => { window.__ARK9__.preset('high'); });
  await waitFrames(3);
  R.steps.shadowHigh = await ev(() => window.__ARK9__.shadowState());
  await ev(() => window.__ARK9__.orbit(150, 68, 45));
  await waitFrames(2);
  await snap('v15_shadows_high.png');
  R.steps.perfHigh = await ev(() => window.__ARK9__.perf());
  flush();
  R.ok = true;
} catch (e) {
  R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 1200);
  try { await snap('v15b_fail.png'); } catch { /* ignore */ }
} finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, fatal: R.fatal ?? null, errors: R.errors.slice(0, 6) }, null, 1));