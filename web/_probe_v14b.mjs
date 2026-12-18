// v14b 复核：音效字节数 / 炮长镜实时随动（解冻模拟，炮塔与相机一起跟随鼠标）/ 行进+旋转后居中 / 友军炮火实际命中与撤退 / 战场履带全景 / 信标近景淡出
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?autostart=1&level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v14b.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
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
  flush();

  // ---- 音效 assetInfo bytes 修复确认 ----
  await page.mouse.click(720, 16);
  await sleep(400);
  R.steps.audioBytes = await ev(() => {
    const a = window.__ARK9__.soundAssets();
    const bad = Object.entries(a).filter(([, v]) => !v.loaded || v.bytes <= 0 || v.duration <= 0 || v.peak <= 0).map(([k]) => k);
    return { count: Object.keys(a).length, bad, bytes: Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.bytes])), totalBytes: Object.values(a).reduce((s, v) => s + v.bytes, 0) };
  });
  flush();

  // ---- 1. 炮长镜：解冻模拟，真实鼠标移动 → 炮塔/火炮/相机一起随动 ----
  await ev(() => { window.__ARK9__.setHover(720, 405); });
  await waitFrames(1);
  await page.mouse.move(720, 405);
  await page.mouse.down({ button: 'right' });
  await waitFrames(3);
  const s0 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, aim: A.state().aim }; });
  await page.mouse.move(846, 357, { steps: 5 });
  await waitFrames(4);
  const s1 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, aim: A.state().aim, turret: A.state().turretYaw, elev: A.state().elev }; });
  await page.mouse.move(652, 448, { steps: 5 });
  await waitFrames(4);
  const s2 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, aim: A.state().aim, turret: A.state().turretYaw, elev: A.state().elev }; });
  R.steps.scopeLive = { s0, s1, s2 };
  await snap('v14_scope_live_follow.png');
  await page.mouse.up({ button: 'right' });
  await waitFrames(8);
  R.steps.scopeExitLive = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, center: A.centering() }; });

  // ---- 2. 走车 + 转向 + 旋转视角后坦克仍水平正中 ----
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.restartMatch(); A.stepSim(0.05, 90, { throttle: 1, steer: 0.5, boost: true }); });
  await waitFrames(3);
  R.steps.centerAfterDrive = await ev(() => { const A = window.__ARK9__; return { center: A.centering(), pos: A.state().pos, yaw: A.state().yaw, speed: A.state().speed }; });
  await ev(() => window.__ARK9__.orbit(65, 76, 16));
  await waitFrames(2);
  R.steps.centerAfterDriveOrbit = await ev(() => window.__ARK9__.centering());
  await snap('v14_center_drive.png');
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); });
  await waitFrames(1);
  flush();

  // ---- 8. 友军炮火实际命中 + 敌坦撤退 + 战场履带全景 ----
  R.steps.aiLive = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true); A.restartMatch();
    const enemyTactics = new Set(); const allyTactics = new Set(); const enemyStates = new Set(); const roles = new Set();
    let retreatTacticSamples = []; let overwatch = 0; let bound = 0; let pincer = 0; let encircle = 0; let retreat = 0;
    let prevHp = null; let dmgEvents = 0;
    for (let k = 0; k < 150; k++) {
      A.stepSim(0.1, 12);
      const e = A.enemyTanks(); const f = A.friendly();
      enemyTactics.add(e.tactic); allyTactics.add(f.tactic);
      if (e.tactic === 'pincer' || f.tactic === 'pincer') pincer++;
      if (e.tactic === 'encircle' || f.tactic === 'encircle') encircle++;
      if (e.tactic === 'overwatch' || f.tactic === 'overwatch') overwatch++;
      if (e.tactic === 'bound' || f.tactic === 'bound') bound++;
      if (e.tactic === 'retreat' || f.tactic === 'retreat' || e.tactic === 'regroup' || f.tactic === 'regroup') retreat++;
      for (const t of e.list) {
        enemyStates.add(t.state); enemyTactics.add(t.tactic); roles.add(t.role);
        if (t.tactic === 'retreat' && retreatTacticSamples.length < 5) retreatTacticSamples.push({ t: +(k * 1.2).toFixed(1), id: t.id, hp: t.hp, state: t.state, role: t.role });
      }
      for (const u of f.list) { allyTactics.add(u.tactic); roles.add(u.role); }
      const hpSum = e.list.reduce((s, x) => s + x.hp, 0);
      if (prevHp !== null && hpSum < prevHp) dmgEvents++;
      prevHp = hpSum;
    }
    const e = A.enemyTanks(); const f = A.friendly();
    return {
      enemyTactics: [...enemyTactics], allyTactics: [...allyTactics], enemyStates: [...enemyStates], roles: [...roles],
      counts: { pincer, encircle, overwatch, bound, retreat },
      allyShots: f.shots, allyHits: f.hits, enemyKillsByAlly: e.kills, enemyAlive: e.alive,
      enemyHp: e.list.map((x) => ({ id: x.id, hp: x.hp, state: x.state, tactic: x.tactic, role: x.role, pos: [x.pos[0], x.pos[2]] })),
      ally: f.list.map((x) => ({ id: x.id, alive: x.alive, hpFrac: x.hpFrac, tactic: x.tactic, role: x.role, pos: [x.x, x.z] })),
      dmgEvents, retreatTacticSamples,
      trackUnits: A.trackMarks().unitCount, trackEmitted: A.trackMarks().emitted,
    };
  });
  // 俯视战场：展示敌我双方履带痕迹
  await ev(() => {
    const A = window.__ARK9__; const f = A.friendly().list; const e = A.enemyTanks().list.filter((x) => x.state !== 'dead');
    const pts = [...f.map((x) => [x.x, x.z]), ...e.map((x) => [x.pos[0], x.pos[2]])];
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const gy = A.groundY(cx, cz);
    A.freeCam(true);
    A.setView(cx, gy + 210, cz - 90, cx, 0, cz + 20);
  });
  await waitFrames(2);
  await snap('v14_tracks_battlefield.png');
  await ev(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  flush();

  // ---- 10. 占点近景（光柱近距离淡出） + 胜利画面 ----
  R.steps.objectiveMid = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true); A.restartMatch();
    A.stepSim(0.05, 200, { throttle: 1, boost: true });
    A.stepSim(0.05, 40);
    A.setCapProgress(48);
    A.stepSim(0.05, 20);
    return { obj: A.objective(), pos: A.state().pos };
  });
  await waitFrames(2);
  await snap('v14_objective_zone.png');
  R.steps.objectiveWin = await ev(() => {
    const A = window.__ARK9__; let guard = 0; let last = A.objective();
    A.setCapProgress(97);
    while (last.match === 'playing' && guard++ < 200) { A.stepSim(0.05, 4); last = A.objective(); }
    return { guard, obj: last, title: document.getElementById('match-title').textContent };
  });
  await waitFrames(2);
  await snap('v14_victory2.png');
  R.done = true;
  flush();
  console.log('PROBE_V14B_DONE');
} catch (e) {
  R.fatal = String((e && e.stack) || e).slice(0, 1200);
  flush();
  console.error('PROBE_V14B_FATAL', e);
} finally {
  await browser.close().catch(() => {});
}