// ARK-9 预览站点 · 交付级截图采集（1600×900，无头 Edge + SwiftShader）
// A 段：全景 → 行驶+右转（差速、履带扬尘、轮系）
// B 段：刷新复位 → 战斗姿态展开 → 主炮瞄准/发射（弹道曳光 → 落点爆炸 → 烟尘）
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const shotDir = resolve(here, '../../_shots');
mkdirSync(shotDir, { recursive: true });
const URL = (process.env.ARK9_URL || 'http://127.0.0.1:8787/') + '?fxscale=0.3';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(resolve(here, '../../_chrome_profile_pw'), {
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  viewport: { width: 1600, height: 900 },
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
const state = () => page.evaluate(() => window.__ARK9__.state());
const fx = () => page.evaluate(() => window.__ARK9__.fx());
const shot = async (name) => {
  await page.screenshot({ path: resolve(shotDir, name) });
  console.log('SHOT', name);
};
async function waitFor(fn, timeout = 30000, iv = 120) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) return null;
    await sleep(iv);
  }
}
async function loadFresh() {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__ARK9__, null, { timeout: 120000 });
  await sleep(1500);
}

// ---------- A 段：全景 + 行驶转向 ----------
await loadFresh();
await shot('01_overview.png');

await page.keyboard.down('w');
await page.keyboard.down('d');
await sleep(2600);
await shot('02_drive_turn.png');
const sDrv = await state();
await page.keyboard.up('d');
await page.keyboard.up('w');
console.log('DRIVE', JSON.stringify({ speedKmh: (sDrv.speed * 3.6).toFixed(1), yaw: sDrv.yaw.toFixed(3), pos: sDrv.pos.map((v) => +v.toFixed(1)), odo: sDrv.odo.toFixed(1) }));
await sleep(400);

// ---------- B 段：复位后战斗姿态 + 主炮发射 ----------
await loadFresh();
await page.keyboard.press('x');
const depOk = await waitFor(async () => (await state()).deploy > 0.985, 15000, 200);
await page.evaluate(() => window.__ARK9__.aimAt(-160, -230));
const want = Math.atan2(-160, -230);
const aimOk = await waitFor(async () => {
  const s = await state();
  const d = Math.atan2(Math.sin(s.turretYaw - want), Math.cos(s.turretYaw - want));
  return Math.abs(d) < 0.05 && s.elev > 0.008;
}, 18000, 150);
await sleep(500);
const sAim = await state();
console.log('DEPLOY_AIM', JSON.stringify({ depOk, aimOk, want: want.toFixed(3), ty: sAim.turretYaw.toFixed(3), el: sAim.elev.toFixed(4) }));
await shot('03_combat_stance.png');

await page.keyboard.press('Space');
const mid = await waitFor(async () => {
  const f = await fx();
  return f && f.progress > 0.28 && f.progress < 0.97 ? f : null;
}, 9000, 60);
console.log('MID', JSON.stringify(mid));
await shot('04_fire_trajectory.png');
const boom = await waitFor(async () => {
  const f = await fx();
  return f && f.exploded ? f : null;
}, 12000, 80);
console.log('BOOM', JSON.stringify(boom));
await sleep(350);
await shot('05_impact_explosion.png');
await sleep(1100);
await shot('06_impact_smoke.png');
const after = await state();
console.log('SHOT_INFO', JSON.stringify({ ammo: after.ammo, solver: after.lastShot?.solver, backend: after.lastShot?.backend, range: after.lastShot?.range, tof: after.lastShot?.time_of_flight, apex: after.lastShot?.apex, impact: after.lastShot?.impact }));
console.log('ERRORS', errs.length, JSON.stringify(errs.slice(0, 5)));
await ctx.close();