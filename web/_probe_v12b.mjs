// v12b 验收/重拍：模板化友军启动、静止震动归零、hull_top→驾驶舱、友军实弹命中（fxStep 联动）、
// 可命中红准星（相机转向敌坦 + 鼠标拾取 + 炮塔跟随）、右键瞄具（敌坦在镜内）、友军冲锋构图、地图 ×5 俯瞰
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], warns: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(420000);
page.on('console', (m) => {
  if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 400));
  else if (m.type() === 'warning' && R.warns.length < 20) R.warns.push(m.text().slice(0, 200));
});
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 400)));

const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n, timeout = 400000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await frames();
    if (f >= f0 + n) return f - f0;
    await sleep(300);
  }
  return -1;
}
async function snap(name) {
  const t = Date.now();
  await page.screenshot({ path: `${OUT}/${name}`, timeout: 420000 });
  R.shots.push({ name, ms: Date.now() - t });
}
const setLow = () => page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(true); });
const setHigh = () => page.evaluate(() => { const A = window.__ARK9__; A.preset('high'); });

try {
  // ======================= A. 启动（高画质 · 沙漠 · 模板化友军） =======================
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  R.bootMs = Date.now() - t0;
  await waitFrames(1);
  R.steps.boot = await page.evaluate(() => {
    const A = window.__ARK9__;
    const fr = A.friendly(), et = A.enemyTanks();
    // 统计场景中全部网格的去重 geometry 数（模板克隆共享几何 → 10 辆友军不再各自持有一份合并几何）
    const geos = new Set();
    let meshCount = 0, friendlyMeshCount = 0;
    A.scene.traverse((m) => { if (m.isMesh) { meshCount++; geos.add(m.geometry.uuid); } });
    // 友军 rig.root 没有命名 → 用 friendly.debug 的坐标定位最近的场景根（rig.root 带 10 个子对象），仅作参考
    const p = A.perf();
    return {
      friendly: { count: fr.count, alive: fr.alive, charging: fr.charging, anchor: fr.anchor },
      enemies: et.total,
      sceneMeshes: meshCount, sceneUniqueGeoms: geos.size, friendlyMeshCount,
      perf: { calls: p.calls, triangles: p.triangles, meshes: p.meshes, geometries: p.geometries },
    };
  });
  await snap('v12_00_boot_formation.png');

  // ======================= B. 静止震动归零 + hull_top 模块 =======================
  await setLow();
  await waitFrames(1);
  R.steps.rideRest = await page.evaluate(async () => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.stepSim(1 / 60, 420, { throttle: 1, boost: true }); // 先到 50 km/h
    const fast = { kmh: +(Math.abs(A.state().speed) * 3.6).toFixed(1), uiShake: A.state().uiShake };
    A.stepSim(1 / 60, 600, { throttle: 0 }); // 滑行制动到静止（减速度 2.4 m/s² → 5.8 s）
    A.freeCam(false); A.resetCamera();
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    await raf(); await raf();
    const samples = [];
    for (let i = 0; i < 4; i++) { await raf(); await raf(); const s = A.state(); samples.push({ cam: s.camera.map((v) => +v.toFixed(4)), uiShake: s.uiShake, kmh: +(Math.abs(s.speed) * 3.6).toFixed(2) }); }
    const res = { fast, samples, cssVar: getComputedStyle(document.documentElement).getPropertyValue('--ui-shake').trim(), api: A.uiShake() };
    A.freeCam(true);
    return res;
  });
  R.steps.hullTop = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.hideHitcam();
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    const rep = A.hitZone('hull_top', 0);
    const out = rep ? { zone: rep.zone, zoneLabel: rep.zoneLabel, moduleName: rep.moduleName, moduleKind: rep.moduleKind, moduleEffect: rep.moduleEffect, penetrated: rep.penetrated, depthM: rep.depthM, dmg: rep.dmg, hpAfter: rep.hpAfter } : null;
    const after = A.enemyTanks().list[0];
    const slowT = A.enemyTanksApi() ? A.enemyTanksApi().debug().list[0] : null;
    A.hideHitcam();
    return { rep: out, after: { hp: after.hp, state: after.state }, slow: slowT ? { slowT: slowT.slowT ?? null } : null };
  });

  // ======================= C. 友军实弹（fxStep 联动）：72 s 交战 =======================
  R.steps.friendlyBattle = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    const t0 = performance.now();
    const marks = [];
    for (let i = 0; i < 144; i++) {
      A.stepSim(1 / 60, 30);
      A.fxStep(1 / 60, 30);
      if ((i + 1) % 12 === 0) {
        const f = A.friendly(), e = A.enemyTanks();
        marks.push({ t: (i + 1) * 0.5, advance: f.advance, charging: f.charging, alive: f.alive, shots: f.shots, hits: f.hits, enemyHp: e.list.map((x) => x.hp), enemyAlive: e.alive, kills: e.kills ?? null });
      }
    }
    const ms = performance.now() - t0;
    const f = A.friendly(), e = A.enemyTanks(), s = A.state();
    return {
      stepMs: Math.round(ms), marks,
      final: { advance: f.advance, charging: f.charging, alive: f.alive, shots: f.shots, hits: f.hits },
      friends: f.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed, dist: u.dist, cooldown: u.cooldown, shots: u.shots, hits: u.hits })),
      enemies: e.list.map((t) => ({ id: t.id, name: t.name, dist: t.dist, state: t.state, hp: t.hp, immoT: t.immoT, gunJamT: t.gunJamT, burnT: t.burnT, reloadMul: t.reloadMul })),
      enemyStats: { alive: e.alive, total: e.total, totalShots: e.totalShots, kills: e.kills },
      playerArmor: s.armor,
      fx: (() => { const d = A.fxDebug(); return { shots: d.shots, stats: { shotsSpawned: d.stats?.shotsSpawned } }; })(),
    };
  });
  // HUD + 小地图（友军交火/击杀后的战况条）
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(2);
  R.steps.hud = await page.evaluate(() => {
    const A = window.__ARK9__;
    return {
      ally: document.getElementById('val-ally')?.textContent, etank: document.getElementById('val-etank')?.textContent, kills: document.getElementById('val-kills')?.textContent,
      mmFriendlies: A.minimap()?.friendlies?.length, contacts: A.minimap()?.contacts, legendAlly: !!document.querySelector('.lg.ally'),
    };
  });
  await snap('v12_08_hud_minimap_friendlies.png');

  // 友军冲锋队形（重新部署 → 12 s 冲锋 → 贴地机位俯瞰楔形队列）· 高画质
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(true); A.setLevel('desert', { silent: true, reset: true, persist: false }); A.freezeSim(true); A.stepSim(1 / 60, 720); A.fxStep(1 / 60, 720); });
  await setHigh();
  R.steps.chargeCam = await page.evaluate(() => {
    const A = window.__ARK9__;
    const f = A.friendly();
    const a = f.anchor, d = f.dir;
    const lx = d[1], lz = -d[0]; // 右侧横向
    const cx = a[0] - d[0] * 46 + lz * 12, cz = a[1] - d[1] * 46 + lx * 12;
    const tx = a[0] + d[0] * 20, tz = a[1] + d[1] * 20;
    A.freeCam(true);
    A.setView(cx, A.groundY(cx, cz) + 12.5, cz, tx, A.groundY(tx, tz) + 1.6, tz);
    return { anchor: a, dir: d, cam: [cx, A.groundY(cx, cz) + 12.5, cz], tgt: [tx, A.groundY(tx, tz) + 1.6, tz], advance: f.advance, shots: f.shots, hits: f.hits, friends: f.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed })) };
  });
  await waitFrames(2);
  await snap('v12_07_friendly_charge.png');

  // ======================= D. 可命中 → 准心变红 → 右键 4× 瞄具（真实鼠标事件 · 高画质） =======================
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
  // 先把相机转到最近敌坦方向（左键横向拖动 → 量出每像素转角 → 一次补偿到位）
  const azInfo = () => page.evaluate(() => {
    const A = window.__ARK9__;
    const s = A.state();
    const e = A.enemyTanks().list.filter((t) => t.state !== 'dead').sort((a, b) => a.dist - b.dist)[0];
    const azNow = Math.atan2(s.camera[0] - s.target[0], s.camera[2] - s.target[2]);
    const azWant = Math.atan2(e.pos[0] - s.target[0], e.pos[2] - s.target[2]);
    let d = azWant - azNow;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return { azNow: +azNow.toFixed(4), azWant: +azWant.toFixed(4), delta: +d.toFixed(4), enemy: { id: e.id, name: e.name, pos: e.pos, dist: e.dist, state: e.state } };
  });
  const a0 = await azInfo();
  await page.mouse.move(720, 500);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(770, 500, { steps: 5 });
  await page.mouse.up({ button: 'left' });
  await waitFrames(2);
  const a1 = await azInfo();
  const perPx = (a1.azNow - a0.azNow) / 50;
  let remaining = a1.delta;
  R.steps.camRotate = { a0, a1, perPx: +perPx.toFixed(6) };
  for (let k = 0; k < 4 && Math.abs(remaining) > 0.03; k++) {
    const dx = Math.max(-280, Math.min(280, Math.round(-remaining / perPx)));
    if (dx === 0) break;
    const cx = 720 - dx / 2;
    await page.mouse.move(cx, 500);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(cx + dx, 500, { steps: 12 });
    await page.mouse.up({ button: 'left' });
    await waitFrames(2);
    const a2 = await azInfo();
    remaining = a2.delta;
    R.steps.camRotate[`iter${k}`] = { dx, after: a2.azNow, delta: a2.delta };
  }
  await waitFrames(1);

  // 迭代：把鼠标放到敌坦屏幕投影点 → 帧内重解瞄准 → 步进 0.1 s 跟随 → 直到 canHit = 敌坦
  const projEnemy = () => page.evaluate(() => {
    const A = window.__ARK9__;
    const e = A.enemyTanks().list.filter((t) => t.state !== 'dead').sort((a, b) => a.dist - b.dist)[0];
    const V3 = A.camera.position.constructor;
    A.camera.updateMatrixWorld(true);
    const v = new V3(e.pos[0], e.pos[1] + 1.3, e.pos[2]).project(A.camera);
    return { id: e.id, name: e.name, ndc: [+v.x.toFixed(4), +v.y.toFixed(4)], px: [Math.round((v.x * 0.5 + 0.5) * window.innerWidth), Math.round((-v.y * 0.5 + 0.5) * window.innerHeight)], x: e.pos[0], z: e.pos[2], dist: e.dist };
  });
  const aimTrace = [];
  let hit = null;
  for (let k = 0; k < 16; k++) {
    const p = await projEnemy();
    await page.mouse.move(p.px[0], p.px[1]);
    await waitFrames(1);
    const r = await page.evaluate(() => {
      const A = window.__ARK9__;
      A.stepSim(1 / 60, 6);
      const s = A.state();
      const ret = document.getElementById('cursor-reticle');
      return { canHit: s.canHit, reticleHit: ret.classList.contains('hit'), aim: A.aim(), ind: A.indicator() ? { predKind: A.indicator().predKind, predRange: A.indicator().predRange } : null, turretYaw: s.turretYaw, elev: s.elev, hitTag: getComputedStyle(ret.querySelector('.hit-tag')).display };
    });
    aimTrace.push({ k, px: p.px, ...r });
    if (r.canHit.kind === 'tank') { hit = { k, ...r }; break; }
  }
  R.steps.canHitLoop = { aimTrace: aimTrace.map((t) => ({ k: t.k, px: t.px, canHit: t.canHit, reticleHit: t.reticleHit, predKind: t.ind?.predKind, predRange: t.ind ? +t.ind.predRange.toFixed(1) : null, yawDeg: t.aim ? +t.aim.yawDeg.toFixed(2) : null, elevDeg: t.aim ? +t.aim.elevDeg.toFixed(2) : null, picked: t.aim?.picked ?? null, turretYaw: t.turretYaw != null ? +t.turretYaw.toFixed(3) : null, elevAct: t.elev != null ? +t.elev.toFixed(3) : null })), hit };
  // 命中态：把鼠标再对准一次（敌坦可能在步进中移动了几米）
  const pFinal = await projEnemy();
  await page.mouse.move(pFinal.px[0], pFinal.px[1]);
  await waitFrames(2);
  R.steps.canHitFinal = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const rr = ret.getBoundingClientRect();
    const st = A.state();
    return {
      canHit: st.canHit, reticleClass: ret.className, reticleHit: ret.classList.contains('hit'), radiusPx: Math.round(rr.width / 2), cursor: getComputedStyle(document.body).cursor,
      hitTagDisplay: getComputedStyle(ret.querySelector('.hit-tag')).display, hitTagText: ret.querySelector('.hit-tag')?.textContent,
      reticleStroke: getComputedStyle(ret).getPropertyValue('--ret-color').trim() || null,
      paths: Array.from(ret.querySelectorAll('svg *')).slice(0, 6).map((el) => getComputedStyle(el).stroke),
      readout: document.getElementById('aim-readout')?.textContent, valCanHit: document.getElementById('val-canhit')?.textContent,
      indicator: A.indicator() ? { predKind: A.indicator().predKind, predRange: +A.indicator().predRange.toFixed(1), predTof: +A.indicator().predTof.toFixed(2) } : null, aim: A.aim(),
    };
  });
  await waitFrames(1);
  await snap('v12_03_reticle_red_canhit.png');

  // 右键按住 → 4× 瞄具（镜内仍是红准星 + 敌坦）
  await page.mouse.down({ button: 'right' });
  await waitFrames(4);
  R.steps.scopeBefore = await page.evaluate(() => ({ scope: window.__ARK9__.scope(), state: (() => { const s = window.__ARK9__.state(); return { fov: s.fov, scopeHeld: s.scopeHeld, scopeK: s.scopeK, canHit: s.canHit }; })() }));
  const pScope = await projEnemy();
  await page.mouse.move(pScope.px[0], pScope.px[1]);
  await waitFrames(2);
  R.steps.scopeAfter = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const s = A.state();
    return { px: null, scope: A.scope(), fov: s.fov, scopeK: s.scopeK, canHit: s.canHit, reticleHit: ret.classList.contains('hit'), mag: document.getElementById('scope-mag')?.textContent, readout: document.getElementById('scope-readout')?.textContent, overlay: getComputedStyle(document.getElementById('scope-overlay')).display, eye: A.enemyTanks().list[0].dist };
  });
  R.steps.scopeAfter.proj = pScope;
  await waitFrames(1);
  await snap('v12_02_scope_4x.png');
  await page.mouse.up({ button: 'right' });
  await waitFrames(1);
  R.steps.scopeUp = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), fov: s.fov, scopeK: s.scopeK, readout: document.getElementById('scope-readout')?.textContent }; });
  await page.evaluate(() => window.__ARK9__.setScope(false));
  await waitFrames(2);
  R.steps.scopeReset = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { fov: s.fov, readout: document.getElementById('scope-readout')?.textContent }; });

  // ======================= E. 地图 ×5 俯瞰（高画质） =======================
  await page.evaluate(() => { const A = window.__ARK9__; A.hideHitcam(); A.setLevel('desert', { silent: true, reset: true, persist: false }); A.freezeSim(true); A.freeCam(true); A.setView(210, 300, -330, 40, 0, 330); });
  await waitFrames(2);
  await snap('v12_09_map5_overview.png');

  // ======================= F. 高/低画质性能计数 =======================
  R.perfHigh = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { quality: window.__ARK9__.quality().preset, calls: p.calls, triangles: p.triangles, meshes: p.meshes, geometries: p.geometries }; });
  await setLow();
  await waitFrames(2);
  R.perfLow = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { quality: window.__ARK9__.quality().preset, calls: p.calls, triangles: p.triangles, meshes: p.meshes, geometries: p.geometries, programs: p.programs, textures: p.textures, autoAdjust: p.autoAdjust }; });
  R.elapsedMs = Date.now() - t0;
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1800));
}
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v12b.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ errors: R.errors.slice(0, 8), bootMs: R.bootMs, shots: R.shots, elapsedMs: R.elapsedMs, steps: Object.keys(R.steps) }).slice(0, 3000));
await browser.close();