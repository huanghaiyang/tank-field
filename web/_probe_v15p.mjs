// v15p：终版验收 —— 实测数据 + 高清终版截图（high / ultra）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15p.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], data: {}, shots: {} };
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
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 150000) { if ((await frames()) >= f0 + n) return; await sleep(60); } }
async function shot(name) { await page.screenshot({ path: `${OUT}/${name}` }); R.shots[name] = 1; flush(); }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.resetCamera(); });
  await waitFrames(4);
  await shot('v15_final_high_default.png');

  // ---- 静态实测数据 ----
  R.data.quality = await ev(() => window.__ARK9__.qualityState());
  R.data.perf = await ev(() => window.__ARK9__.perf());
  R.data.lod = await ev(() => ({ stats: window.__ARK9_LOD_STATS__ ?? null, tmpl: window.__ARK9__.lod ? window.__ARK9__.lod() : null }));
  R.data.audio = await ev(() => window.__ARK9__.audioInfo());
  R.data.aps = await ev(() => (window.__ARK9__.aps ? window.__ARK9__.aps() : null));
  R.data.volFar = await ev(() => window.__ARK9__.volFar());
  R.data.sandLook = await ev(() => window.__ARK9__.sandLook());
  R.data.weather = await ev(() => window.__ARK9__.weather ? window.__ARK9__.weather() : (window.__ARK9__.fxDebug ? window.__ARK9__.fxDebug() : null));
  R.data.trackMarks = await ev(() => window.__ARK9__.trackMarks());
  R.data.signal = await ev(() => window.__ARK9__.signal());
  R.data.indicator = await ev(() => window.__ARK9__.indicator());
  R.data.hint = await ev(() => ({ children: document.getElementById('hint-bar')?.children.length, signalButtons: document.querySelectorAll('[data-action="signal-left"],[data-action="signal-right"]').length, actions: Array.from(document.querySelectorAll('[data-action]')).map((e) => e.dataset.action) }));
  flush();

  // ---- Echo：贴地扫描带 ----
  await ev(() => { const A = window.__ARK9__; A.requestEcho(); });
  await waitFrames(4);
  R.data.echo = await ev(() => window.__ARK9__.drones ? window.__ARK9__.drones().echoes ?? window.__ARK9__.drones() : null);
  await shot('v15_final_echo_high.png');

  // ---- 交战：敌坦开火 / 命中 ----
  await ev(() => window.__ARK9__.stepSim(4));
  await waitFrames(3);
  await shot('v15_final_battle_high.png');
  R.data.enemies = await ev(() => window.__ARK9__.enemyTanks().summary ?? window.__ARK9__.enemyTanks().list.map((t) => ({ id: t.id, state: t.state, tactic: t.tactic })));

  // ---- 击毁后残骸碰撞：注意 damageAt 需要 {x,y,z} 对象 ----
  const before = await ev(() => window.__ARK9__.collisions());
  const target = await ev(() => { const t = window.__ARK9__.enemyTanks().list.find((x) => x.state !== 'dead'); return t ? { x: t.pos[0], y: t.pos[1], z: t.pos[2], id: t.id } : null; });
  let kill = null;
  if (target) kill = await ev((p) => window.__ARK9__.enemyTanksApi().damageAt(p, 6, 400), target);
  await waitFrames(6);
  const after = await ev(() => window.__ARK9__.collisions());
  R.data.wreck = { before, after, kill: kill ? { hit: kill.hit, killed: kill.killed, dmg: kill.dmg } : null };

  // ---- 炮长镜 ×6 ----
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.setScope(true); A.setScopeZoom(6); });
  await waitFrames(3);
  await shot('v15_final_scope_high.png');
  R.data.scope = await ev(() => window.__ARK9__.scope());
  await ev(() => { const A = window.__ARK9__; A.setScope(false); A.freezeSim(false); A.resetCamera(); });
  await waitFrames(2);

  // ---- 菜单光标 ----
  const menuSel = await ev(() => { const el = Array.from(document.querySelectorAll('[data-action]')).find((e) => /menu|pause/i.test(e.dataset.action || '') || /菜单/.test(e.textContent || '')); return el ? (el.id || el.dataset.action) : null; });
  R.data.menuSel = menuSel;
  if (menuSel) {
    await ev((sel) => { const el = document.getElementById(sel) || document.querySelector(`[data-action="${sel}"]`); el && el.click(); }, menuSel);
    await sleep(300);
    R.data.menuCursor = await ev(() => ({ cls: document.body.classList.contains('ui-cursor'), cursor: getComputedStyle(document.body).cursor, reticle: getComputedStyle(document.getElementById('cursor-reticle')).opacity }));
    await shot('v15_final_menu_high.png');
    await ev((sel) => { const el = document.getElementById(sel) || document.querySelector(`[data-action="${sel}"]`); el && el.click(); }, menuSel);
    await sleep(200);
  }

  // ---- ultra ----
  await ev(() => { const A = window.__ARK9__; A.preset('ultra'); A.resetCamera(); });
  await waitFrames(4);
  await shot('v15_final_ultra.png');
  R.data.ultraPerf = await ev(() => window.__ARK9__.perf());
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 800); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, errors: R.errors.slice(0, 5), shots: Object.keys(R.shots) }, null, 1));