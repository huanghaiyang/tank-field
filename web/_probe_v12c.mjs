// v12c 验收/重拍（低画质跑交互、仅截图瞬间切高画质）：模板友军、静止震动归零、hull_top→驾驶舱、
// 友军实弹命中（stepSim+fxStep 联动）、可命中红准星（相机转向敌坦 + 鼠标拾取 + 炮塔跟随）、
// 右键 4× 瞄具（敌坦在镜内）、冲锋队形构图、地图 ×5 俯瞰
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v12c.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], warns: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => {
  if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 400));
  else if (m.type() === 'warning' && R.warns.length < 20) R.warns.push(m.text().slice(0, 200));
});
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 400)));

const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n, timeout = 240000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await frames();
    if (f >= f0 + n) return f - f0;
    await sleep(250);
  }
  throw new Error('waitFrames timeout');
}
async function snap(name) {
  const t = Date.now();
  await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 });
  R.shots.push({ name, ms: Date.now() - t });
  flush();
}
const setLow = () => page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); });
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
    const geos = new Set();
    let meshCount = 0;
    A.scene.traverse((m) => { if (m.isMesh) { meshCount++; geos.add(m.geometry.uuid); } });
    const p = A.perf();
    return {
      friendly: { count: fr.count, alive: fr.alive, charging: fr.charging, anchor: fr.anchor },
      enemies: et.total,
      sceneMeshes: meshCount, sceneUniqueGeoms: geos.size,
      perf: { calls: p.calls, triangles: p.triangles, meshes: p.meshes, geometries: p.geometries },
      hitcamDom: !!document.getElementById('hitcam-panel'), scopeDom: !!document.getElementById('scope-overlay'),
    };
  });
  flush();
  await snap('v12_00_boot_formation.png');

  // ======================= B. 静止震动归零 + hull_top → 驾驶舱 =======================
  await setLow();
  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(true); A.freeCam(true); });
  await waitFrames(1);
  R.steps.rideRest = await page.evaluate(async () => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.stepSim(1 / 60, 420, { throttle: 1, boost: true });
    const fast = { kmh: +(Math.abs(A.state().speed) * 3.6).toFixed(1), uiShake: A.state().uiShake };
    A.stepSim(1 / 60, 600, { throttle: 0 });
    A.freeCam(false); A.resetCamera();
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    await raf(); await raf();
    const samples = [];
    for (let i = 0; i < 4; i++) { await raf(); await raf(); const s = A.state(); samples.push({ cam: s.camera.map((v) => +v.toFixed(4)), uiShake: s.uiShake, kmh: +(Math.abs(s.speed) * 3.6).toFixed(2), css: getComputedStyle(document.documentElement).getPropertyValue('--ui-shake').trim() }); }
    const res = { fast, samples, api: A.uiShake() };
    A.freeCam(true);
    return res;
  });
  flush();
  R.steps.hullTop = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.hideHitcam();
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    const rep = A.hitZone('hull_top', 0);
    const out = rep ? { zone: rep.zone, zoneLabel: rep.zoneLabel, moduleName: rep.moduleName, moduleKind: rep.moduleKind, moduleEffect: rep.moduleEffect, penetrated: rep.penetrated, depthM: rep.depthM, dmg: rep.dmg, hpBefore: rep.hpBefore, hpAfter: rep.hpAfter } : null;
    const after = A.enemyTanks().list[0];
    const panel = { result: document.getElementById('hc-result').textContent, zone: document.getElementById('hc-zone').textContent, mod: document.getElementById('hc-mod').textContent, hp: document.getElementById('hc-hp').textContent };
    A.hideHitcam();
    return { rep: out, after: { hp: after.hp, state: after.state, slowT: after.slowT }, panel };
  });
  flush();

  // ======================= C. 友军实弹（stepSim + fxStep 联动）：72 s 交战 =======================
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
        marks.push({ t: (i + 1) * 0.5, advance: f.advance, charging: f.charging, alive: f.alive, shots: f.shots, hits: f.hits, enemyAlive: e.alive, kills: e.kills, enemyHp: e.list.map((x) => x.hp) });
      }
    }
    const ms = performance.now() - t0;
    const f = A.friendly(), e = A.enemyTanks(), s = A.state();
    return {
      stepMs: Math.round(ms), marks,
      final: { advance: f.advance, charging: f.charging, alive: f.alive, shots: f.shots, hits: f.hits },
      friends: f.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed, dist: u.dist, cooldown: u.cooldown, shots: u.shots, hits: u.hits })),
      enemies: e.list.map((t) => ({ id: t.id, name: t.name, dist: t.dist, state: t.state, hp: t.hp, immoT: t.immoT, gunJamT: t.gunJamT, burnT: t.burnT, slowT: t.slowT, reloadMul: t.reloadMul })),
      enemyStats: { alive: e.alive, total: e.total, totalShots: e.totalShots, kills: e.kills },
      playerArmor: s.armor,
    };
  });
  flush();
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(2);
  R.steps.hud = await page.evaluate(() => {
    const A = window.__ARK9__;
    return {
      ally: document.getElementById('val-ally')?.textContent, etank: document.getElementById('val-etank')?.textContent, kills: document.getElementById('val-kills')?.textContent,
      mmFriendlies: A.minimap()?.friendlies?.length, legendAlly: !!document.querySelector('.lg.ally'),
    };
  });
  await snap('v12_08_hud_minimap_friendlies.png');

  // 友军冲锋队形（重新部署 → 12 s 冲锋）· 高画质俯拍
  R.steps.charge = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(true);
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.stepSim(1 / 60, 720);
    A.fxStep(1 / 60, 720);
    const f = A.friendly();
    const a = f.anchor, d = f.dir;
    // 横向右向量 (d[1], -d[0])
    const rx = d[1], rz = -d[0];
    const cx = a[0] - d[0] * 40 + rx * 14, cz = a[1] - d[1] * 40 + rz * 14;
    const tx = a[0] + d[0] * 8, tz = a[1] + d[1] * 8;
    let gmax = -1e9;
    for (let ix = -2; ix <= 2; ix++) for (let iz = -2; iz <= 2; iz++) gmax = Math.max(gmax, A.groundY(cx + ix * 6, cz + iz * 6));
    const cy = Math.max(gmax, A.groundY(cx, cz)) + 15;
    A.setView(cx, cy, cz, tx, A.groundY(tx, tz) + 1.4, tz);
    return { anchor: a, dir: d, cam: [Math.round(cx), Math.round(cy), Math.round(cz)], camGround: +A.groundY(cx, cz).toFixed(1), tgt: [Math.round(tx), +(A.groundY(tx, tz) + 1.4).toFixed(1), Math.round(tz)], advance: f.advance, charging: f.charging, shots: f.shots, hits: f.hits, friends: f.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed })) };
  });
  await setHigh();
  await waitFrames(2);
  await snap('v12_07_friendly_charge.png');
  await setLow();
  await waitFrames(1);

  // ======================= D. 可命中红准星 + 4× 瞄具（低画质交互 · 高画质截图） =======================
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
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
  await page.mouse.move(720, 520);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(770, 520, { steps: 5 });
  await page.mouse.up({ button: 'left' });
  await waitFrames(2);
  const a1 = await azInfo();
  const perPx = (a1.azNow - a0.azNow) / 50;
  let remaining = a1.delta;
  R.steps.camRotate = { a0, a1, perPx: +perPx.toFixed(6) };
  for (let k = 0; k < 4 && Math.abs(remaining) > 0.03; k++) {
    const dx = Math.max(-260, Math.min(260, Math.round(-remaining / perPx)));
    if (dx === 0) break;
    const cx = Math.round(720 - dx / 2);
    await page.mouse.move(cx, 520);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(cx + dx, 520, { steps: 10 });
    await page.mouse.up({ button: 'left' });
    await waitFrames(2);
    const a2 = await azInfo();
    remaining = a2.delta;
    R.steps.camRotate[`iter${k}`] = { dx, az: a2.azNow, delta: a2.delta };
  }
  flush();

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
  for (let k = 0; k < 20; k++) {
    const p = await projEnemy();
    await page.mouse.move(p.px[0], p.px[1]);
    await waitFrames(1);
    const r = await page.evaluate(() => {
      const A = window.__ARK9__;
      A.stepSim(1 / 60, 6);
      const s = A.state();
      const ret = document.getElementById('cursor-reticle');
      const ind = A.indicator();
      return { canHit: s.canHit, reticleHit: ret.classList.contains('hit'), aim: A.aim(), predKind: ind ? ind.predKind : null, predRange: ind ? +ind.predRange.toFixed(1) : null, turretYaw: s.turretYaw, elev: s.elev };
    });
    aimTrace.push({ k, px: p.px, canHit: r.canHit, reticleHit: r.reticleHit, predKind: r.predKind, predRange: r.predRange, yawDeg: r.aim ? +r.aim.yawDeg.toFixed(2) : null, elevDeg: r.aim ? +r.aim.elevDeg.toFixed(2) : null, picked: r.aim && r.aim.info ? r.aim.info.picked : (r.aim ? r.aim.picked : null), turretYaw: r.turretYaw != null ? +r.turretYaw.toFixed(3) : null, elevAct: r.elev != null ? +r.elev.toFixed(3) : null, reticleClass: r.reticleHit ? 'hit' : '' });
    if (r.canHit && r.canHit.kind === 'tank') { hit = { k, canHit: r.canHit, predKind: r.predKind, predRange: r.predRange, yawDeg: r.aim ? +r.aim.yawDeg.toFixed(2) : null, elevDeg: r.aim ? +r.aim.elevDeg.toFixed(2) : null }; break; }
  }
  R.steps.canHitLoop = { aimTrace, hit };
  flush();
  // 命中态（鼠标再对准一次）
  const pFinal = await projEnemy();
  await page.mouse.move(pFinal.px[0], pFinal.px[1]);
  await waitFrames(2);
  R.steps.canHitFinal = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const rr = ret.getBoundingClientRect();
    const st = A.state();
    const ind = A.indicator();
    return {
      canHit: st.canHit, reticleClass: ret.className, hitTagDisplay: getComputedStyle(ret.querySelector('.hit-tag')).display, hitTagText: ret.querySelector('.hit-tag')?.textContent,
      strokes: Array.from(ret.querySelectorAll('svg *')).slice(0, 8).map((el) => getComputedStyle(el).stroke),
      reticleFilter: getComputedStyle(ret.querySelector('svg')).filter,
      readout: document.getElementById('aim-readout')?.textContent, valCanHit: document.getElementById('val-canhit')?.textContent, cursor: getComputedStyle(document.body).cursor, retRadius: Math.round(rr.width / 2),
      indicator: ind ? { predKind: ind.predKind, predRange: +ind.predRange.toFixed(1), predTof: +ind.predTof.toFixed(2) } : null,
      aim: A.aim() ? { yawDeg: +A.aim().yawDeg.toFixed(2), elevDeg: +A.aim().elevDeg.toFixed(2) } : null,
    };
  });
  await setHigh();
  await waitFrames(1);
  await snap('v12_03_reticle_red_canhit.png');
  await setLow();
  await waitFrames(1);

  // 右键按住 → 4× 瞄具（镜内红准星 + 敌坦）
  await page.mouse.down({ button: 'right' });
  await waitFrames(6);
  const pScope = await projEnemy();
  await page.mouse.move(pScope.px[0], pScope.px[1]);
  await waitFrames(3);
  R.steps.scope = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const s = A.state();
    const rr = ret.getBoundingClientRect();
    return { scope: A.scope(), fov: s.fov, scopeK: s.scopeK, scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), canHit: s.canHit, reticleHit: ret.classList.contains('hit'), mag: document.getElementById('scope-mag')?.textContent, readout: document.getElementById('scope-readout')?.textContent, overlay: getComputedStyle(document.getElementById('scope-overlay')).display, retPos: [Math.round(rr.left + rr.width / 2), Math.round(rr.top + rr.height / 2)] };
  });
  R.steps.scope.proj = pScope;
  flush();
  await setHigh();
  await waitFrames(1);
  await snap('v12_02_scope_4x.png');
  await setLow();
  await waitFrames(1);
  await page.mouse.up({ button: 'right' });
  await waitFrames(4);
  R.steps.scopeUp = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { scopeHeld: s.scopeHeld, bodyScope: document.body.classList.contains('scope-on'), fov: s.fov, scopeK: s.scopeK, readout: document.getElementById('scope-readout')?.textContent }; });
  await page.evaluate(() => window.__ARK9__.setScope(false));
  await waitFrames(2);
  R.steps.scopeReset = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { fov: s.fov, readout: document.getElementById('scope-readout')?.textContent }; });
  flush();

  // ======================= E. 地图 ×5 俯瞰（高画质） =======================
  await page.evaluate(() => { const A = window.__ARK9__; A.hideHitcam(); A.setLevel('desert', { silent: true, reset: true, persist: false }); A.freezeSim(true); A.freeCam(true); A.setView(210, 300, -330, 40, 0, 330); });
  await setHigh();
  await waitFrames(2);
  R.perfHigh = await page.evaluate(() => { const p = window.__ARK9__.perf(); const lv = window.__ARK9__.level(); return { preset: window.__ARK9__.quality().preset, calls: p.calls, triangles: p.triangles, meshes: p.meshes, geometries: p.geometries, terrain: lv.desert ? lv.desert.terrain : null, samples: [window.__ARK9__.groundY(0, 0), window.__ARK9__.groundY(0, 640), window.__ARK9__.groundY(0, 1300), window.__ARK9__.groundY(1250, 300), window.__ARK9__.groundY(-1250, 300), window.__ARK9__.groundY(0, -1250)].map((v) => +v.toFixed(1)) }; });
  await snap('v12_09_map5_overview.png');
  await setLow();
  await waitFrames(2);
  R.perfLow = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { preset: window.__ARK9__.quality().preset, calls: p.calls, triangles: p.triangles, meshes: p.meshes, geometries: p.geometries, programs: p.programs, textures: p.textures, autoAdjust: p.autoAdjust }; });
  R.elapsedMs = Date.now() - t0;
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1800));
}
flush();
console.log(JSON.stringify({ errors: R.errors.slice(0, 8), bootMs: R.bootMs, shots: R.shots, elapsedMs: R.elapsedMs, steps: Object.keys(R.steps) }).slice(0, 3000));
await browser.close();