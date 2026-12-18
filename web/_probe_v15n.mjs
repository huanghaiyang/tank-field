// v15n：准心一致性（鼠标压在敌坦上是否判「可命中」）+ 残骸碰撞 + UI 光标 + 自动转向灯
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.1';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15n.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], aim: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 240)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 240)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 150000) { if ((await frames()) >= f0 + n) return; await sleep(80); } }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(4);

  // ---- ⑲ 准心一致性：把鼠标移到每辆敌坦的车体中心，读 aim/canHit ----
  const tanks = await ev(() => window.__ARK9__.enemyTanks().list.map((t) => ({ id: t.id, pos: t.pos, state: t.state })));
  for (const t of tanks.slice(0, 6)) {
    const ndc = await ev((p) => window.__ARK9__.project(p[0], p[1] + 1.5, p[2]), t.pos);
    const sx = { x: ((ndc[0] + 1) / 2) * 1440, y: ((1 - ndc[1]) / 2) * 810, onScreen: Math.abs(ndc[0]) <= 1 && Math.abs(ndc[1]) <= 1 && ndc[2] > -1 && ndc[2] < 1 };
    if (!sx.onScreen) { R.aim.push({ id: t.id, onScreen: false, screen: sx }); continue; }
    await ev((p) => window.__ARK9__.setHover(p[0], p[1]), [sx.x, sx.y]);
    await waitFrames(3);
    R.aim.push({
      id: t.id,
      onScreen: true,
      screen: [Math.round(sx.x), Math.round(sx.y)],
      picked: (await ev(() => window.__ARK9__.aim())).picked,
      canHit: await ev(() => window.__ARK9__.canHit()),
      pred: await ev(() => { const p = window.__ARK9__.prediction(); return p ? p.range : null; }),
    });
  }
  flush();

  // ---- 追加项：击毁一辆敌坦后碰撞体数量应减少 ----
  const before = await ev(() => window.__ARK9__.collisions());
  const victim = tanks.find((t) => t.state !== 'dead');
  if (victim) {
    await ev((p) => window.__ARK9__.enemyTanksApi().damageAt(p, 4.5, 400), victim.pos);
    await waitFrames(4);
  }
  const after = await ev(() => window.__ARK9__.collisions());
  R.steps.wreck = { before, after };

  // ---- ⑭ 菜单光标 ----
  await ev(() => window.__ARK9__.freezeSim(false));
  await page.mouse.click(700, 700);
  await ev(() => { document.querySelector<HTMLElement>('[data-action="menu"]')?.click(); });
  await sleep(260);
  R.steps.menuCursor = await ev(() => ({
    bodyClass: document.body.classList.contains('ui-cursor'),
    cursor: getComputedStyle(document.body).cursor,
    reticle: getComputedStyle(document.getElementById('cursor-reticle')).opacity,
  }));
  await page.screenshot({ path: `${OUT}/v15n_menu_cursor.png` });
  await ev(() => { document.querySelector<HTMLElement>('[data-action="menu"]')?.click(); });

  // ---- ⑫ 自动转向灯：左打满应亮左灯 ----
  await waitFrames(2);
  await ev(() => { const A = window.__ARK9__; A.freezeSim(false); });
  await page.keyboard.down('a');
  await waitFrames(6);
  R.steps.signalLeft = await ev(() => window.__ARK9__.telemetry ? window.__ARK9__.telemetry() : null);
  await page.keyboard.up('a');
  await waitFrames(2);
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 800); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 5), aim: R.aim }, null, 1));