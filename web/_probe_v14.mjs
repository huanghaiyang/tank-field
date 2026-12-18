// v14 综合验收：10 项需求逐项实测（单实例 SwiftShader Edge；输入 ?autostart=1 跳过开局选关；末尾新开一页验证开局选关）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4173/index.html';
const URL = `${BASE}?autostart=1&level=desert&fxscale=0.12`;
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v14.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], netErrors: [], audioResponses: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
page.on('response', (res) => {
  const u = res.url();
  if (u.includes('/audio/')) R.audioResponses.push({ file: u.split('/audio/')[1], status: res.status(), ct: res.headers()['content-type'] || '' });
  if (res.status() >= 400) R.netErrors.push(`${res.status()} ${u}`);
});
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n, timeout = 300000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await frames();
    if (f >= f0 + n) return f - f0;
    await sleep(200);
  }
  throw new Error('waitFrames timeout');
}
async function snap(name) {
  const t = Date.now();
  await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 });
  R.shots.push({ name, ms: Date.now() - t });
  flush();
}
const ev = (fn, arg) => page.evaluate(fn, arg);

try {
  // ============ 0. 启动 ============
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  R.bootMs = Date.now() - t0;
  R.lodStats = await ev(() => window.__ARK9_LOD_STATS__ ?? null);
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
  flush();

  // ============ 2. 坦克水平居中 ============
  R.steps.centerDefault = await ev(() => window.__ARK9__.centering());
  await ev(() => window.__ARK9__.orbit(35, 78, 14));
  await waitFrames(1);
  R.steps.centerOrbit35 = await ev(() => window.__ARK9__.centering());
  await ev(() => window.__ARK9__.orbit(180, 78, 11.5));
  await waitFrames(1);
  R.steps.centerOrbit180 = await ev(() => window.__ARK9__.centering());
  await ev(() => window.__ARK9__.resetCamera());
  await waitFrames(1);

  // ============ 3. LOD（距离 + 面数） ============
  const lodAt = async (dist, polar = 78) => {
    await ev(({ d, p }) => window.__ARK9__.orbit(180, p, d), { d: dist, p: polar });
    await ev(() => window.__ARK9__.stepSim(0.001, 1));
    await waitFrames(1);
    return ev(() => {
      const A = window.__ARK9__; const L = A.lod(); const p = A.perf();
      return { player: L.player, friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers, tris: L.tris, calls: p.calls, trisTotal: p.tris, levels: { friendly: L.friendly?.levels, enemies: L.enemies?.levels } };
    });
  };
  R.steps.lod60 = await lodAt(60);
  await snap('v14_lod_near60.png');
  R.steps.lod140 = await lodAt(140);
  await snap('v14_lod_mid140.png');
  R.steps.lod240 = await lodAt(240);
  R.steps.lodFar420 = await ev(() => {
    const A = window.__ARK9__;
    const gy = A.groundY(0, -380);
    A.freeCam(true);
    A.setView(0, gy + 22, -380, 0, 3, 40);
    A.stepSim(0.001, 1);
    return { camY: +(gy + 22).toFixed(1) };
  });
  await waitFrames(1);
  Object.assign(R.steps.lodFar420, await ev(() => {
    const A = window.__ARK9__; const L = A.lod(); const p = A.perf();
    return { player: L.player, friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers, tris: L.tris, calls: p.calls, trisTotal: p.tris, levels: { friendly: L.friendly?.levels, enemies: L.enemies?.levels } };
  }));
  await snap('v14_lod_far420.png');
  await ev(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
  flush();

  // ============ 4. 敌我履带痕迹 ============
  R.steps.tracks = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    A.restartMatch();
    A.stepSim(0.05, 160, { throttle: 1, boost: true }); // 玩家前行 ~8s，友军/敌军同时推进
    A.stepSim(0.05, 120); // 松开油门滑行，让各车留下更长轨迹
    const tm = A.trackMarks();
    const en = tm.units.filter((u) => u.kind === 'enemy');
    const fr = tm.units.filter((u) => u.kind === 'friendly');
    return {
      unitCount: tm.unitCount, totalEmitted: tm.emitted, profile: tm.profile,
      player: tm.units.find((u) => u.id === 'player'),
      enemyUnits: en.length, enemyEmitted: en.reduce((a, u) => a + u.emitted, 0), enemyWithTracks: en.filter((u) => u.emitted > 0).length,
      friendlyUnits: fr.length, friendlyEmitted: fr.reduce((a, u) => a + u.emitted, 0), friendlyWithTracks: fr.filter((u) => u.emitted > 0).length,
      sampleEnemy: en.slice(0, 3), sampleFriendly: fr.slice(0, 3),
    };
  });
  await ev(() => { const A = window.__ARK9__; A.orbit(180, 58, 52); });
  await waitFrames(2);
  await snap('v14_trackmarks_all.png');
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); A.restartMatch(); });
  await waitFrames(1);
  flush();

  // ============ 1. 炮长镜倍率 + 鼠标随动 ============
  await ev(() => { window.__ARK9__.setHover(720, 405); });
  await waitFrames(2);
  R.steps.scopeBefore = await ev(() => { const A = window.__ARK9__; const s = A.state(); return { fov: s.fov, aim: s.aim, scope: A.scope(), center: A.centering() }; });
  await page.mouse.move(720, 405);
  await page.mouse.down({ button: 'right' });
  await waitFrames(2);
  R.steps.scopeHeld = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, mag: document.getElementById('scope-mag').textContent, readout: document.getElementById('scope-readout').textContent, aim: A.state().aim }; });
  await snap('v14_scope_enter.png');
  // 镜内鼠标右移 110px、上移 36px（真实 pointer 事件）
  await page.mouse.move(830, 369, { steps: 6 });
  await waitFrames(2);
  R.steps.scopeAfterMove1 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, aim: A.state().aim, turret: A.state().turretYaw, elev: A.state().elev, reticle: document.getElementById('cursor-reticle').style.transform, readout: document.getElementById('aim-readout').textContent }; });
  // 滚轮调倍率至 8×（两档）
  await page.mouse.wheel(0, -120);
  await sleep(150);
  await page.mouse.wheel(0, -120);
  await waitFrames(2);
  R.steps.scopeZoom8 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, mag: document.getElementById('scope-mag').textContent }; });
  await page.mouse.move(700, 430, { steps: 5 });
  await waitFrames(2);
  R.steps.scopeAfterMove2 = await ev(() => { const A = window.__ARK9__; return { scope: A.scope(), aim: A.state().aim, turret: A.state().turretYaw, elev: A.state().elev }; });
  await snap('v14_scope_follow.png');
  await page.mouse.up({ button: 'right' });
  await waitFrames(3);
  R.steps.scopeExit = await ev(() => { const A = window.__ARK9__; const s = A.state(); return { scope: A.scope(), fov: s.fov, center: A.centering(), cam: s.camera.map((v) => +v.toFixed(2)) }; });
  flush();

  // ============ 9. 视效：开火炮口 / 爆炸 ============
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.restartMatch(); });
  await waitFrames(1);
  R.steps.vfx = await ev(() => {
    const A = window.__ARK9__;
    const before = A.fxDebug();
    A.fire();
    A.fxStep(0.018, 2);
    const afterMuzzle = A.fxDebug();
    A.fxStep(0.5, 10);
    const afterFly = A.fxDebug();
    return { before, afterMuzzle, afterFly, fx: A.fx() };
  });
  await waitFrames(1);
  await snap('v14_vfx_muzzle.png');
  await ev(() => { window.__ARK9__.fxStep(1.4, 12); });
  await waitFrames(1);
  await snap('v14_vfx_explosion.png');
  flush();

  // ============ 6. 命中剖面（多部位）+ 每次命中必有穿深报告 ============
  const hitZones = ['hull_front', 'turret_rear', 'hull_side', 'turret_top', 'track'];
  R.steps.hitZones = [];
  for (let i = 0; i < hitZones.length; i++) {
    const z = hitZones[i];
    const r = await ev(({ zone, id }) => {
      const A = window.__ARK9__;
      A.hideHitcam();
      const rep = A.hitZone(zone, id);
      return { rep, cam: A.hitcam() };
    }, { zone: z, id: i });
    await waitFrames(1);
    R.steps.hitZones.push({ zone: z, ...r });
    await snap(`v14_hitcam_${z}.png`);
  }
  await ev(() => window.__ARK9__.hideHitcam());
  R.steps.damageAlwaysReport = await ev(() => {
    const A = window.__ARK9__;
    A.restartMatch();
    const api = A.enemyTanksApi();
    const e0 = A.enemyTanks().list.find((e) => e.state !== 'dead');
    const px = e0.pos[0], pz = e0.pos[2];
    const out = [];
    // 1) 落点偏离车体中心（擦边/移动后）——射线未必穿车体，仍必须有 report
    out.push(api.damageAt({ x: px + 4.2, y: 1.6, z: pz + 3.9 }, 13.5, 72, { origin: [px - 120, 12, pz - 90], dir: [1, 0, 0.75], speed: 230 }));
    const e1 = A.enemyTanks().list.find((e) => e.state !== 'dead');
    // 2) 溅射范围（8m）——同样必须有 report
    out.push(api.damageAt({ x: e1.pos[0] + 8, y: 1.2, z: e1.pos[2] + 2 }, 13.5, 60, { origin: [e1.pos[0] - 80, 8, e1.pos[2] - 70], dir: [1, 0, 0.8], speed: 220 }));
    // 3) 纯溅射无 ctx
    const e2 = A.enemyTanks().list.find((e) => e.state !== 'dead');
    out.push(api.damageAt({ x: e2.pos[0] + 6, y: 1.2, z: e2.pos[2] + 3 }, 13.5, 50));
    return out.map((r) => ({ hit: r.hit, killed: r.killed, dmg: r.dmg, hasReport: !!r.report, zone: r.report?.zone, zoneLabel: r.report?.zoneLabel, pen: r.report?.penMm, eff: r.report?.effectiveMm, penetrated: r.report?.penetrated, module: r.report?.moduleName }));
  });
  flush();

  // ============ 7. 音效：真实素材加载 + 逐个播放 ============
  await ev(() => { window.__ARK9__.restartMatch(); });
  await page.mouse.click(720, 16); // 顶栏空白点击，触发 unlockAudio（不动画面）
  await sleep(500);
  R.steps.audio = await ev(async () => {
    const A = window.__ARK9__;
    const names = ['cannon', 'explosion', 'mg', 'aps', 'enemyCannon', 'rifle', 'metalHit', 'reload', 'deploy', 'droneLaunch', 'droneFly', 'apsLaunch', 'echo', 'blinker', 'droneDown', 'ui', 'alarm'];
    const played = [];
    for (const n of names) {
      A.playSound(n, { gain: 0.35, distance: 80 });
      played.push(n);
      await new Promise((r) => setTimeout(r, 90));
    }
    await new Promise((r) => setTimeout(r, 1400));
    const assets = A.soundAssets();
    const dbg = A.sound();
    return {
      unlocked: dbg.unlocked, state: dbg.state, plays: dbg.plays, last: dbg.last, environment: dbg.environment,
      assetCount: Object.keys(assets).length,
      allLoaded: Object.values(assets).every((a) => a.loaded && a.duration > 0 && a.bytes > 0 && a.peak > 0),
      missingOrBad: Object.entries(assets).filter(([, a]) => !a.loaded || !(a.duration > 0) || !(a.peak > 0)).map(([k]) => k),
      assets: Object.fromEntries(Object.entries(assets).map(([k, a]) => [k, { file: a.file, bytes: a.bytes, loaded: a.loaded, duration: +a.duration.toFixed(2), peak: +a.peak.toFixed(3), license: a.license, source: a.sourcePage, kind: a.kind }])),
      played,
    };
  });
  flush();

  // ============ 8. 敌我战术 AI ============
  R.steps.ai = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    A.restartMatch();
    const enemyTactics = new Set(); const enemyStates = new Set(); const enemyRoles = new Set();
    const allyTactics = new Set(); const allyRoles = new Set();
    let groups = new Set(); let maxAllyEmitted = 0; let retreatSeen = false; let pincerSeen = false; let encircleSeen = false; let overwatchSeen = false; let boundSeen = false;
    const samples = [];
    for (let k = 0; k < 140; k++) {
      A.stepSim(0.1, 12); // 1.2s / 次，共 168s 战斗
      const e = A.enemyTanks(); const f = A.friendly();
      enemyTactics.add(e.tactic); allyTactics.add(f.tactic);
      for (const t of e.list) {
        enemyStates.add(t.state); enemyTactics.add(t.tactic); enemyRoles.add(t.role); groups.add('E' + t.group);
        if (t.tactic === 'retreat' || t.state === 'evade' || t.state === 'suppressed') retreatSeen = true;
      }
      for (const u of f.list) {
        allyTactics.add(u.tactic); allyRoles.add(u.role); groups.add('F' + u.group);
        if (u.tactic === 'retreat' || u.tactic === 'regroup') retreatSeen = true;
      }
      for (const t of ['pincer']) if (e.tactic === t || f.tactic === t) pincerSeen = true;
      if (e.tactic === 'encircle' || f.tactic === 'encircle') encircleSeen = true;
      if (e.tactic === 'overwatch' || f.tactic === 'overwatch') overwatchSeen = true;
      if (e.tactic === 'bound' || f.tactic === 'bound') boundSeen = true;
      if (k % 20 === 0) {
        const tm = A.trackMarks();
        maxAllyEmitted = Math.max(maxAllyEmitted, tm.emitted);
        samples.push({ t: +(k * 1.2).toFixed(1), enemyTactic: e.tactic, allyTactic: f.tactic, aliveE: e.alive, aliveF: f.alive, enemyPos: e.list.filter((x) => x.state !== 'dead').map((x) => [x.pos[0], x.pos[2], x.tactic, x.role, x.group]), allyPos: f.list.filter((x) => x.alive).map((x) => [x.x, x.z, x.tactic, x.role, x.group]) });
      }
    }
    const e = A.enemyTanks(); const f = A.friendly();
    // 横向展开度（垂直于双方连线方向的标准差）：越大越不是一条直线推进
    const spread = (pts) => {
      if (pts.length < 2) return 0;
      const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
      const mz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      let sx = 0, sz = 0; for (const p of pts) { sx += (p[0] - mx) ** 2; sz += (p[1] - mz) ** 2; }
      const dx = sx ** 0.5, dz = sz ** 0.5;
      return Number(Math.max(dx, dz).toFixed(1));
    };
    return {
      enemyTactics: [...enemyTactics], enemyStates: [...enemyStates], enemyRoles: [...enemyRoles],
      allyTactics: [...allyTactics], allyRoles: [...allyRoles], groups: [...groups],
      pincerSeen, encircleSeen, overwatchSeen, boundSeen, retreatSeen,
      finalEnemy: e.list.map((x) => ({ id: x.id, state: x.state, tactic: x.tactic, role: x.role, group: x.group, hp: x.hp, pos: [x.pos[0], x.pos[2]] })),
      finalAlly: f.list.map((x) => ({ id: x.id, alive: x.alive, tactic: x.tactic, role: x.role, group: x.group, hpFrac: x.hpFrac, pos: [x.x, x.z] })),
      spreadEnemy: spread(e.list.filter((x) => x.state !== 'dead').map((x) => [x.pos[0], x.pos[2]])),
      spreadAlly: spread(f.list.filter((x) => x.alive).map((x) => [x.x, x.z])),
      maxEmitted: maxAllyEmitted, trackUnits: A.trackMarks().unitCount, kills: e.kills, allyHits: f.hits, allyShots: f.shots,
      samples,
    };
  });
  await ev(() => { const A = window.__ARK9__; A.freeCam(true); const gy = A.groundY(0, 80); A.setView(0, gy + 180, 20, 0, 0, 190); });
  await waitFrames(2);
  await snap('v14_battle_ai.png');
  await ev(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  flush();

  // ============ 10. 坦克世界式占点 / 战局结算 ============
  R.steps.objective = await ev(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    A.restartMatch();
    const o0 = A.objective();
    A.freezeSim(false);
    A.freezeSim(true);
    // 直接推进玩家沿 +Z 进入 150m 信标圈，同时友军推进
    A.stepSim(0.05, 200, { throttle: 1, boost: true });
    A.stepSim(0.05, 80);
    const mid = A.objective();
    return { initial: o0, inZone: mid, playerPos: A.state().pos, center: A.centering() };
  });
  // 进入圈后推进占点至 100%
  R.steps.objectiveVictory = await ev(() => {
    const A = window.__ARK9__;
    let last = A.objective();
    let guard = 0;
    // 保证占有进度可到 100：先回 6%，再用 stepSim 推动 real updateObjective
    A.setCapProgress(96);
    while (last.match === 'playing' && guard++ < 200) {
      A.stepSim(0.05, 4);
      last = A.objective();
    }
    return { guard, objective: last, title: document.getElementById('match-title').textContent, sub: document.getElementById('match-sub').textContent, overlayVisible: !document.getElementById('match-overlay').classList.contains('hidden') };
  });
  await waitFrames(1);
  await snap('v14_victory.png');
  await page.click('#match-restart');
  await waitFrames(1);
  R.steps.objectiveRestart = await ev(() => ({ objective: window.__ARK9__.objective(), overlayHidden: document.getElementById('match-overlay').classList.contains('hidden') }));

  // ============ 性能（low / 默认车后视角） ============
  await ev(() => { const A = window.__ARK9__; A.freezeSim(true); A.restartMatch(); A.preset('low'); A.resetCamera(); A.stepSim(0.001, 1); });
  await waitFrames(2);
  R.steps.perfLow = await ev(() => { const A = window.__ARK9__; const p = A.perf(); const L = A.lod(); return { calls: p.calls, tris: p.tris, calls2: p.calls, fps: p.fps, lod: { friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers }, center: A.centering() }; });
  flush();

  // ============ 5. 开局选关（新开一页，不带 autostart） ============
  const p2 = await ctx.newPage();
  p2.setDefaultTimeout(300000);
  p2.on('console', (m) => { if (m.type() === 'error') R.errors.push('p2 console.error: ' + m.text().slice(0, 300)); });
  p2.on('pageerror', (e) => R.errors.push('p2 pageerror: ' + String((e && e.message) || e).slice(0, 300)));
  await p2.goto(`${BASE}?level=desert`, { waitUntil: 'load', timeout: 120000 });
  await p2.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  await p2.waitForTimeout(800);
  R.steps.startScreen = await p2.evaluate(() => {
    const A = window.__ARK9__;
    const el = document.getElementById('start-screen');
    const cs = getComputedStyle(el);
    const cards = Array.from(document.querySelectorAll('.start-card')).map((c) => { const r = c.getBoundingClientRect(); return { id: c.dataset.startLevel, disabled: c.disabled, w: Math.round(r.width), h: Math.round(r.height) }; });
    return { screen: A.startScreen(), visible: cs.display !== 'none', z: cs.zIndex, cards, overlayText: document.getElementById('start-current').textContent, level: A.level().current, perf: A.perf().frames };
  });
  await p2.screenshot({ path: `${OUT}/v14_start_select.png`, timeout: 300000 });
  R.shots.push({ name: 'v14_start_select.png' });
  flush();
  await p2.click('.start-card[data-start-level="trial"]');
  await p2.waitForFunction(() => window.__ARK9__.startScreen().open === false, null, { timeout: 30000 });
  await p2.waitForTimeout(600);
  R.steps.startChosenTrial = await p2.evaluate(() => {
    const A = window.__ARK9__;
    return { screen: A.startScreen(), level: A.level().current, overlayHidden: document.getElementById('start-screen').classList.contains('hidden'), center: A.centering(), state: { fov: A.state().fov, level: A.state().level } };
  });
  await p2.screenshot({ path: `${OUT}/v14_start_trial.png`, timeout: 300000 });
  R.shots.push({ name: 'v14_start_trial.png' });
  flush();

  R.done = true;
  flush();
  console.log('PROBE_V14_DONE');
} catch (e) {
  R.fatal = String((e && e.stack) || e).slice(0, 1200);
  flush();
  console.error('PROBE_V14_FATAL', e);
} finally {
  await browser.close().catch(() => {});
}