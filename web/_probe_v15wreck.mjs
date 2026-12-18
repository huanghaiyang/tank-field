// 追加项验证：被击毁敌坦移出碰撞体（终版构建）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15wreck.log';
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
  await ev(() => { const A = window.__ARK9__; A.preset('high'); A.resetCamera(); A.stepSim(3); });
  await waitFrames(3);
  R.data.before = await ev(() => window.__ARK9__.collisions());
  R.data.kill = await ev(() => {
    const A = window.__ARK9__;
    const d = A.enemyTanks();
    const alive = (d.list || []).filter((t) => t.state !== 'destroyed' && t.state !== 'dead' && t.hp > 0);
    if (!alive.length) return { error: 'no alive', states: (d.list || []).map((t) => t.state) };
    const t = alive[0];
    const [x, y, z] = t.pos;
    const r = A.enemyTanksApi().damageAt({ x, y, z }, 6, 400);
    return { id: t.id, hpBefore: t.hp, r };
  });
  await ev(() => window.__ARK9__.stepSim(1.5));
  await waitFrames(3);
  R.data.after = await ev(() => window.__ARK9__.collisions());
  R.data.afterStates = await ev(() => (window.__ARK9__.enemyTanks().list || []).map((t) => ({ id: t.id, state: t.state, hp: t.hp, pos: t.pos.map((v) => Math.round(v)) })));
  await shot('v15_final2_wreck_high.png');
  R.ok = true;
} catch (e) { R.ok = false; R.fatal = String(e && e.stack || e).slice(0, 600); }
finally { flush(); await browser.close(); }
console.log(JSON.stringify({ ok: R.ok, before: R.data.before, kill: R.data.kill, after: R.data.after, shots: R.shots, errors: R.errors.slice(0, 3) }, null, 1));