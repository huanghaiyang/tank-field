// v14c 复核：友军弹道下坠修正后实际命中/击毁、敌方撤退、战场履带全景、行进中居中、占点近景
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v14c.log';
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
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); A.restartMatch(); });
  await waitFrames(1);

  // 行进 + 转向后水平居中（含行车颠簸）
  await ev(() => { const A = window.__ARK9__; A.stepSim(0.05, 90, { throttle: 1, steer: 0.45, boost: true }); });
  await waitFrames(3);
  R.steps.centerDrive = await ev(() => { const A = window.__ARK9__; return { center: A.centering(), speed: A.state().speed, pos: A.state().pos }; });
  flush();

  // AI 实战：友军弹道修正后命中/击毁/撤退
  R.steps.ai = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true); A.restartMatch();
    const enemyTactics = new Set(), allyTactics = new Set(), enemyStates = new Set(), roles = new Set();
    let retreatEvents = [], dmgEvents = 0, prevHp = null, pincer = 0, encircle = 0, overwatch = 0, retreat = 0, hold = 0;
    const timeline = [];
    for (let k = 0; k < 130; k++) {
      A.stepSim(0.1, 12);
      const e = A.enemyTanks(); const f = A.friendly();
      enemyTactics.add(e.tactic); allyTactics.add(f.tactic);
      if (e.tactic === 'pincer' || f.tactic === 'pincer') pincer++;
      if (e.tactic === 'encircle' || f.tactic === 'encircle') encircle++;
      if (e.tactic === 'overwatch' || f.tactic === 'overwatch') overwatch++;
      if (e.tactic === 'retreat' || f.tactic === 'retreat' || e.tactic === 'regroup' || f.tactic === 'regroup') retreat++;
      if (e.tactic === 'hold' || f.tactic === 'hold') hold++;
      for (const t of e.list) {
        enemyStates.add(t.state); enemyTactics.add(t.tactic); roles.add(t.role);
        if ((t.tactic === 'retreat' || t.state === 'evade' || t.state === 'suppressed' || t.hp < 70) && retreatEvents.length < 12) retreatEvents.push({ t: +(k * 1.2).toFixed(1), id: t.id, hp: t.hp, state: t.state, tactic: t.tactic, role: t.role });
      }
      for (const u of f.list) { allyTactics.add(u.tactic); roles.add(u.role); if (u.tactic === 'retreat' && retreatEvents.length < 12) retreatEvents.push({ t: +(k * 1.2).toFixed(1), who: 'F' + u.id, hpFrac: u.hpFrac, tactic: u.tactic }); }
      const hpSum = e.list.reduce((s, x) => s + x.hp, 0);
      if (prevHp !== null && hpSum < prevHp) dmgEvents++;
      prevHp = hpSum;
      if (k % 10 === 0) timeline.push({ t: +(k * 1.2).toFixed(0), eT: e.tactic, fT: f.tactic, aliveE: e.alive, hpE: e.list.map((x) => x.hp).join('/'), shotsF: f.shots, hitsF: f.hits, kills: e.kills });
    }
    const e = A.enemyTanks(), f = A.friendly();
    return {
      enemyTactics: [...enemyTactics], allyTactics: [...allyTactics], enemyStates: [...enemyStates], roles: [...roles],
      counts: { pincer, encircle, overwatch, retreat, hold }, dmgEvents,
      allyShots: f.shots, allyHits: f.hits, hitRate: f.shots ? +(f.hits / f.shots).toFixed(3) : 0,
      enemyAlive: e.alive, killsByEnemy: e.kills,
      enemyHp: e.list.map((x) => ({ id: x.id, hp: x.hp, state: x.state, tactic: x.tactic, role: x.role })),
      ally: f.list.map((x) => ({ id: x.id, alive: x.alive, hpFrac: x.hpFrac, tactic: x.tactic, role: x.role })),
      retreatEvents, timeline,
      trackUnits: A.trackMarks().unitCount, trackEmitted: A.trackMarks().emitted,
      trackKinds: [...new Set(A.trackMarks().units.map((u) => u.kind))],
    };
  });
  flush();
  await ev(() => {
    const A = window.__ARK9__; const f = A.friendly().list.filter((x) => x.alive); const e = A.enemyTanks().list.filter((x) => x.state !== 'dead');
    const pts = [...f.map((x) => [x.x, x.z]), ...e.map((x) => [x.pos[0], x.pos[2]])];
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const gy = A.groundY(cx, cz);
    A.freeCam(true); A.setView(cx, gy + 190, cz - 80, cx, 0, cz + 30);
  });
  await waitFrames(2);
  await snap('v14_tracks_battlefield.png');
  await ev(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);

  // 占点近景（光柱淡出）+ 胜利
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.restartMatch(); A.stepSim(0.05, 200, { throttle: 1, boost: true }); A.stepSim(0.05, 40); A.setCapProgress(50); A.stepSim(0.05, 10); });
  await waitFrames(2);
  R.steps.objMid = await ev(() => { const A = window.__ARK9__; return { obj: A.objective(), pos: A.state().pos }; });
  await snap('v14_objective_zone.png');
  R.steps.objWin = await ev(() => {
    const A = window.__ARK9__; let guard = 0, last = A.objective(); A.setCapProgress(98);
    while (last.match === 'playing' && guard++ < 200) { A.stepSim(0.05, 4); last = A.objective(); }
    return { guard, obj: last, title: document.getElementById('match-title').textContent };
  });
  await waitFrames(2);
  await snap('v14_victory2.png');
  R.done = true; flush(); console.log('PROBE_V14C_DONE');
} catch (e) {
  R.fatal = String((e && e.stack) || e).slice(0, 1200); flush(); console.error('PROBE_V14C_FATAL', e);
} finally { await browser.close().catch(() => {}); }