// v15 终版验收：同一终版构建出图 + 关键指标取证
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15_final.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], data: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 200)));
const ev = (fn, arg) => page.evaluate(fn, arg);
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 150000) { if ((await frames()) >= f0 + n) return; await sleep(60); } }
async function shot(n) { await page.screenshot({ path: `${OUT}/${n}` }); R.shots.push(n); flush(); }
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });

  // 静态取证：UI 去重 / 指示器移除 / LOD / 音频
  R.data.ui = await ev(() => ({
    hint: document.querySelector('#hint-bar') ? document.querySelector('#hint-bar').children.length : -1,
    actions: document.querySelectorAll('[data-action]').length,
    signalButtons: document.querySelectorAll('[data-action="signal-left"],[data-action="signal-right"]').length,
  }));
  R.data.indicator = await ev(() => window.__ARK9__.indicator());
  R.data.lod = await ev(() => window.__ARK9__.lod());
  R.data.audio = await ev(() => window.__ARK9__.audioInfo());
  R.data.aps = await ev(() => window.__ARK9__.apsApi().debugState());

  // 1) high 默认（行驶一段，履带痕可见）
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.resetCamera(); A.stepSim(4); });
  await waitFrames(3);
  await shot('v15_final2_default_high.png');
  R.data.tracks = await ev(() => window.__ARK9__.trackMarks());

  // 2) 战斗：开炮 + 推进
  await ev(() => { const A = window.__ARK9__; A.fire(); A.stepSim(0.5); });
  await waitFrames(2);
  await shot('v15_final2_battle_high.png');
  R.data.fx = await ev(() => window.__ARK9__.fxDebug());

  // 3) Echo 贴地扫描
  await ev(() => { const A = window.__ARK9__; A.requestEcho(); A.stepSim(0.7); });
  await waitFrames(2);
  await shot('v15_final2_echo_high.png');

  // 4) 炮长镜
  await ev(() => { const A = window.__ARK9__; A.setScope(true); A.setScopeZoom(6); A.stepSim(0.1); });
  await waitFrames(3);
  await shot('v15_final2_scope_high.png');
  R.data.scope = await ev(() => window.__ARK9__.scope());
  await ev(() => window.__ARK9__.setScope(false));

  // 5) 沙面近景（低机位）
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.orbit(206, 82, 12); });
  await waitFrames(3);
  await shot('v15_final2_sand_high.png');

  // 6) 残骸碰撞：击毁一辆后再看碰撞体
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); A.freezeSim(false); });
  R.data.collBefore = await ev(() => window.__ARK9__.collisions());
  R.data.kill = await ev(() => {
    const A = window.__ARK9__; const e = A.enemyTanks();
    const alive = e.units ? e.units.filter((u) => u.alive !== false) : e;
    const t = (alive && alive[0]) || null;
    if (!t) return { error: 'no target' };
    const p = t.pos || t.position || t.rig?.pos;
    const r = A.enemyTanksApi().damageAt({ x: p.x, y: p.y, z: p.z }, 6, 400);
    return { id: t.id, r };
  });
  await waitFrames(2);
  R.data.collAfter = await ev(() => window.__ARK9__.collisions());
  await shot('v15_final2_wreck_high.png');

  // 7) 质量面板 + 光标
  await page.mouse.move(700, 420);
  await page.keyboard.press('p');
  await sleep(500);
  R.data.panel = await ev(() => ({
    body: document.body.classList.contains('ui-cursor'),
    cursor: getComputedStyle(document.body).cursor,
    open: !!document.querySelector('#quality-panel') && getComputedStyle(document.querySelector('#quality-panel')).display !== 'none',
    reticle: getComputedStyle(document.getElementById('cursor-reticle')).opacity,
  }));
  await shot('v15_final2_menu_high.png');
  await page.keyboard.press('p');
  await sleep(200);

  // 8) ultra
  await ev(() => { const A = window.__ARK9__; A.preset('ultra'); A.resetCamera(); A.freezeSim(true); });
  await waitFrames(3);
  await shot('v15_final2_ultra.png');
  R.data.perfUltra = await ev(() => window.__ARK9__.perf());
  R.data.quality = await ev(() => window.__ARK9__.qualityState());
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 600); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, shots: R.shots, ui: R.data.ui, panel: R.data.panel, lodTemplate: R.data.lod && R.data.lod.template, coll: [R.data.collBefore, R.data.collAfter], kill: R.data.kill, errors: R.errors.slice(0, 3) }, null, 1));