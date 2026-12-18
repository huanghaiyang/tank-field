// v14d 终版复核：新镜位炮长镜随动截图、AI 实战（友军截断+HitContext+步进推进特效）命中/击毁/撤退、行进居中、占点胜利
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v14d.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const R = { errors: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n, timeout = 300000) {
  const f0 = await frames(); const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const f = await frames(); if (f >= f0 + n) return f - f0; await sleep(200); }
  throw new Error('waitFrames timeout');
}
async function snap(name) { await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 }); R.shots.push(name); flush(); }
const ev = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(false); A.resetCamera(); });
  await waitFrames(1);

  // 1. 炮长镜（新镜位：炮盾上方）真实鼠标随动
  await ev(() => { window.__ARK9__.setHover(720, 405); });
  await waitFrames(1);
  await page.mouse.move(720, 405);
  await page.mouse.down({ button: 'right' });
  await waitFrames(3);
  const s0 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov }; });
  await page.mouse.move(846, 357, { steps: 5 });
  await waitFrames(8);
  const s1 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, turret: A.state().turretYaw, elev: A.state().elev }; });
  await page.mouse.move(652, 454, { steps: 5 });
  await waitFrames(8);
  const s2 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, turret: A.state().turretYaw, elev: A.state().elev }; });
  R.steps.scopeFinal = { s0, s1, s2 };
  await snap('v14_scope_final.png');
  await page.mouse.up({ button: 'right' });
  await waitFrames(6);

  // 2. 水平居中：行驶+转向
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.restartMatch(); A.stepSim(0.05, 90, { throttle: 1, steer: 0.45, boost: true }); });
  await waitFrames(3);
  R.steps.centerDrive = await ev(() => { const A = window.__ARK9__; return { center: A.centering(), speed: A.state().speed, pos: A.state().pos }; });
  flush();

  // 3. AI 实战 156s：命中/击毁/战术（含撤退、重整）
  R.steps.ai = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true); A.restartMatch();
    const enemyTactics = new Set(), allyTactics = new Set(), enemyStates = new Set(), roles = new Set();
    let dmgEvents = 0, prevHp = null, pincer = 0, encircle = 0, overwatch = 0, retreat = 0, hold = 0, bound = 0;
    const retreatEvents = [], timeline = [];
    for (let k = 0; k < 130; k++) {
      A.stepSim(0.1, 12);
      const e = A.enemyTanks(); const f = A.friendly();
      enemyTactics.add(e.tactic); allyTactics.add(f.tactic);
      for (const t of [e.tactic, f.tactic]) {
        if (t === 'pincer') pincer++; if (t === 'encircle') encircle++; if (t === 'overwatch') overwatch++;
        if (t === 'retreat' || t === 'regroup') retreat++; if (t === 'hold') hold++; if (t === 'bound') bound++;
      }
      for (const t of e.list) {
        enemyStates.add(t.state); enemyTactics.add(t.tactic); roles.add(t.role);
        if ((t.tactic === 'retreat' || t.tactic === 'regroup') && retreatEvents.length < 24) retreatEvents.push({ t: +(k * 1.2).toFixed(1), who: 'E' + t.id, hp: t.hp, state: t.state, tactic: t.tactic });
      }
      for (const u of f.list) { allyTactics.add(u.tactic); roles.add(u.role); if ((u.tactic === 'retreat' || u.tactic === 'regroup') && retreatEvents.length < 24) retreatEvents.push({ t: +(k * 1.2).toFixed(1), who: 'F' + u.id, hpFrac: u.hpFrac, tactic: u.tactic }); }
      const hpSum = e.list.reduce((s, x) => s + x.hp, 0);
      if (prevHp !== null && hpSum < prevHp) dmgEvents++;
      prevHp = hpSum;
      if (k % 10 === 0) timeline.push({ t: +(k * 1.2).toFixed(0), eT: e.tactic, fT: f.tactic, aliveE: e.alive, hpE: e.list.map((x) => x.hp).join('/'), shotsF: f.shots, hitsF: f.hits, kills: e.kills });
    }
    const e = A.enemyTanks(), f = A.friendly();
    return {
      enemyTactics: [...enemyTactics], allyTactics: [...allyTactics], enemyStates: [...enemyStates], roles: [...roles],
      counts: { pincer, encircle, overwatch, retreat, hold, bound }, dmgEvents,
      allyShots: f.shots, allyHits: f.hits, hitRate: f.shots ? +(f.hits / f.shots).toFixed(3) : 0,
      enemyAlive: e.alive, killsByEnemy: e.kills,
      enemyHp: e.list.map((x) => ({ id: x.id, hp: x.hp, state: x.state, tactic: x.tactic, role: x.role })),
      ally: f.list.map((x) => ({ id: x.id, alive: x.alive, hpFrac: +x.hpFrac.toFixed(2), tactic: x.tactic, role: x.role })),
      retreatEvents, timeline,
      shotLog: f.shotLog.slice(-8),
      trackUnits: A.trackMarks().unitCount, trackKinds: [...new Set(A.trackMarks().units.map((u) => u.kind))],
    };
  });
  flush();
  await ev(() => {
    const A = window.__ARK9__; const f = A.friendly().list.filter((x) => x.alive); const e = A.enemyTanks().list.filter((x) => x.state !== 'dead');
    const pts = [...f.map((x) => [x.x, x.z]), ...e.map((x) => [x.pos[0], x.pos[2]])];
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    A.freeCam(true); A.setView(cx, A.groundY(cx, cz) + 190, cz - 80, cx, 0, cz + 30);
  });
  await waitFrames(2);
  await snap('v14_battle_ai_final.png');
  await ev(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);

  // 4. 占点胜利
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.restartMatch(); A.stepSim(0.05, 200, { throttle: 1, boost: true }); A.stepSim(0.05, 40); A.setCapProgress(50); A.stepSim(0.05, 10); });
  await waitFrames(2);
  R.steps.objMid = await ev(() => { const A = window.__ARK9__; return { obj: A.objective(), pos: A.state().pos }; });
  R.steps.objWin = await ev(() => {
    const A = window.__ARK9__; let guard = 0, last = A.objective(); A.setCapProgress(98);
    while (last.match === 'playing' && guard++ < 200) { A.stepSim(0.05, 4); last = A.objective(); }
    return { guard, obj: last, title: document.getElementById('match-title').textContent };
  });
  await waitFrames(2);
  await snap('v14_victory_final.png');
  R.done = true; flush(); console.log('PROBE_V14D_DONE');
} catch (e) {
  R.fatal = String((e && e.stack) || e).slice(0, 1200); flush(); console.error('PROBE_V14D_FATAL', e);
} finally { await browser.close().catch(() => {}); }