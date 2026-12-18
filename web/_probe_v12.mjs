// v12 验收探针：boost 50 km/h / 震动 + UI 抖动 / 右键 4× 瞄具 + 中键左键旋转 / 可命中准心变红 /
// 命中三维剖面（9 部位） / 沙漠地图 ×5 / 10 车友军集群冲锋 / 6 辆敌坦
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

try {
  // ======================= 0. 启动（默认高画质 · 沙漠关卡 · 默认车后视角） =======================
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  R.bootMs = Date.now() - t0;
  await waitFrames(1);
  R.steps.boot = await page.evaluate(() => {
    const A = window.__ARK9__;
    const et = A.enemyTanks(), fr = A.friendly(), lv = A.level(), st = A.state();
    const d = lv.desert || {};
    return {
      title: document.title,
      level: lv.current, theme: lv.theme,
      quality: A.quality().preset,
      enemies: { total: et.total, list: et.list.map((t) => ({ id: t.id, name: t.name, state: t.state, dist: t.dist })) },
      friendly: { count: fr.count, alive: fr.alive, charging: fr.charging, advance: fr.advance, anchor: fr.anchor, dir: fr.dir, list: fr.list.map((u) => ({ id: u.id, name: u.name, x: u.x, z: u.z, speed: u.speed })) },
      desert: { terrain: d.terrain, obstacles: d.obstacles, sandDetail: d.sandDetail },
      state: { boost: st.boost, boostK: st.boostK, fov: st.fov, scopeK: st.scopeK, canHit: st.canHit, uiShake: st.uiShake, hitcamActive: st.hitcamActive, camera: st.camera, target: st.target },
      hud: { ally: document.getElementById('val-ally')?.textContent, etank: document.getElementById('val-etank')?.textContent, boost: document.getElementById('val-boost')?.textContent, kmh: document.querySelector('.speed-row .kv b')?.textContent, brand: document.querySelector('.brand p')?.textContent?.slice(0, 80), title: document.title },
      scopeDom: !!document.getElementById('scope-overlay'), hitcamDom: !!document.getElementById('hitcam-panel'),
      sphereSeg: A.scene.getObjectByName('terrain')?.geometry?.index ? 'indexed' : 'non-indexed',
    };
  });
  await snap('v12_00_boot_formation.png');

  // 之后：低画质 + 冻结模拟（相机/震动/UI 仍按真实帧推进）
  await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(true); });
  await waitFrames(1);

  // ======================= 1. Shift boost：巡航 6.2 m/s → 加力 13.889 m/s (50 km/h) → 松开回落 =======================
  R.steps.boost = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    const st = () => {
      const s = A.state();
      return { kmh: +(Math.abs(s.speed) * 3.6).toFixed(2), boost: s.boost, boostK: +s.boostK.toFixed(3), z: +s.pos[2].toFixed(1), hudBoost: document.getElementById('val-boost')?.textContent };
    };
    const out = { trace: [] };
    A.stepSim(1 / 60, 240, { throttle: 1 });
    out.cruise4s = st();
    A.stepSim(1 / 60, 30, { throttle: 1, boost: true });
    out.t05 = st();
    A.stepSim(1 / 60, 60, { throttle: 1, boost: true });
    out.t15 = st();
    A.stepSim(1 / 60, 90, { throttle: 1, boost: true });
    out.t30 = st();
    for (let i = 0; i < 10; i++) { A.stepSim(1 / 60, 30, { throttle: 1, boost: true }); out.trace.push({ t: +(3 + (i + 1) * 0.5).toFixed(1), ...st() }); }
    out.top = st();
    // 持续 20 s 验证不会超过 50 km/h
    A.stepSim(1 / 60, 600, { throttle: 1, boost: true });
    out.top20s = st();
    A.stepSim(1 / 60, 240, { throttle: 1 });
    out.afterRelease4s = st();
    // 加力 + 右转 3 s
    const yaw0 = A.state().yaw;
    A.stepSim(1 / 60, 180, { throttle: 1, steer: 1, boost: true });
    const s2 = A.state();
    out.boostTurn3s = { yawDelta: +(s2.yaw - yaw0).toFixed(3), kmh: +(Math.abs(s2.speed) * 3.6).toFixed(2), boost: s2.boost };
    // 加力 + 倒车（boost 仅在 throttle>0.05 生效：倒车不得加力）
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.stepSim(1 / 60, 240, { throttle: -1, boost: true });
    out.reverseBoost = { kmh: +(Math.abs(A.state().speed) * 3.6).toFixed(2), boost: A.state().boost, boostK: +A.state().boostK.toFixed(3) };
    // 复原：加速到顶速用于 HUD 截图与震动测试
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.stepSim(1 / 60, 840, { throttle: 1, boost: true });
    out.forShot = st();
    return out;
  });
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
  R.steps.boostShotHud = await page.evaluate(() => {
    const A = window.__ARK9__;
    const row = document.querySelector('.speed-row');
    return { rowClass: row?.className, hudBoost: document.getElementById('val-boost')?.textContent, kmh: row?.querySelector('.kv b')?.textContent, hotEls: document.querySelectorAll('.speed-row.boost, .kv b.hot').length, uiShake: A.uiShake(), state: { kmh: +(Math.abs(A.state().speed) * 3.6).toFixed(1), boost: A.state().boost } };
  });
  await snap('v12_01_boost_50kmh_hud.png');

  // ======================= 2. 行驶震动 + UI 抖动（真实帧采样 · 50 km/h） =======================
  R.steps.rideFast = await page.evaluate(async () => {
    const A = window.__ARK9__;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const samples = [];
    for (let i = 0; i < 7; i++) {
      await raf(); await raf();
      const s = A.state();
      samples.push({ cam: s.camera.map((v) => +v.toFixed(4)), uiShake: s.uiShake, kmh: +(Math.abs(s.speed) * 3.6).toFixed(1), boost: s.boost });
    }
    const topbar = getComputedStyle(document.querySelector('.topbar'));
    const panel = getComputedStyle(document.querySelector('.panel'));
    return {
      samples,
      cssVar: getComputedStyle(document.documentElement).getPropertyValue('--ui-shake').trim(),
      api: A.uiShake(),
      topbarAnim: `${topbar.animationName} ${topbar.animationDuration}`,
      panelAnim: `${panel.animationName} ${panel.animationDuration}`,
    };
  });
  // 静止对照：停车 4 s → 震动归零
  R.steps.rideStop = await page.evaluate(async () => {
    const A = window.__ARK9__;
    A.stepSim(1 / 60, 240, { throttle: 0 });
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const samples = [];
    for (let i = 0; i < 4; i++) { await raf(); await raf(); const s = A.state(); samples.push({ cam: s.camera.map((v) => +v.toFixed(4)), uiShake: s.uiShake, kmh: +(Math.abs(s.speed) * 3.6).toFixed(2) }); }
    return { samples, cssVar: getComputedStyle(document.documentElement).getPropertyValue('--ui-shake').trim(), api: A.uiShake() };
  });

  // ======================= 3. 可命中 → 准心变红（把鼠标移到最近敌坦的屏幕投影点） =======================
  R.steps.canHit = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(false); A.resetCamera();
    A.stepSim(1 / 60, 30, { throttle: 0 });
    const e = A.enemyTanks().list.filter((t) => t.state !== 'dead').sort((a, b) => a.dist - b.dist)[0];
    const V3 = A.camera.position.constructor;
    A.camera.updateMatrixWorld(true);
    const wp = e.pos || [e.x, 1.2, e.z];
    const v = new V3(wp[0], wp[1] + 1.2, wp[2]).project(A.camera);
    return { enemy: { id: e.id, name: e.name, pos: wp, dist: e.dist }, ndc: [+v.x.toFixed(4), +v.y.toFixed(4)], px: [Math.round((v.x * 0.5 + 0.5) * window.innerWidth), Math.round((-v.y * 0.5 + 0.5) * window.innerHeight)] };
  });
  await waitFrames(1);
  await page.mouse.move(R.steps.canHit.px[0], R.steps.canHit.px[1]);
  await waitFrames(4);
  R.steps.canHitAfter = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ret = document.getElementById('cursor-reticle');
    const r = ret.getBoundingClientRect();
    const st = A.state();
    return {
      canHit: st.canHit, reticleClass: ret.className, reticleHit: ret.classList.contains('hit'), retRect: [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], retW: Math.round(r.width), retH: Math.round(r.height),
      hitTagDisplay: getComputedStyle(ret.querySelector('.hit-tag')).display, hitTagText: ret.querySelector('.hit-tag')?.textContent,
      stroke: getComputedStyle(ret.querySelector('svg path, svg circle, svg line') || ret).stroke,
      readout: document.getElementById('aim-readout')?.textContent?.slice(0, 80), valCanHit: document.getElementById('val-canhit')?.textContent,
      cursorStyle: getComputedStyle(document.body).cursor,
      aim: A.aim ? A.aim() : null, indicator: A.indicator ? A.indicator() : null,
    };
  });
  await snap('v12_03_reticle_red_canhit.png');

  // ======================= 4. 右键按住 4× 瞄具 / 中键·左键拖动旋转 =======================
  const azOf = () => page.evaluate(() => {
    const s = window.__ARK9__.state();
    const dx = s.camera[0] - s.target[0], dz = s.camera[2] - s.target[2];
    return { az: +Math.atan2(dx, dz).toFixed(4), dist: +Math.hypot(dx, dz).toFixed(2), fov: +s.fov.toFixed(2), scopeHeld: s.scopeHeld, scopeK: +s.scopeK.toFixed(3), bodyScope: document.body.classList.contains('scope-on'), mag: document.getElementById('scope-mag')?.textContent, readout: document.getElementById('scope-readout')?.textContent?.slice(0, 40), overlayDisplay: getComputedStyle(document.getElementById('scope-overlay')).display, reticleHit: document.getElementById('cursor-reticle').classList.contains('hit') };
  });
  await page.evaluate(() => { window.__ARK9__.freeCam(false); window.__ARK9__.resetCamera(); });
  await waitFrames(1);
  const m0 = await azOf();
  await page.mouse.move(900, 405);
  await page.mouse.down({ button: 'right' });
  await waitFrames(3);
  const mScope = await azOf();
  // 按住右键时继续移动鼠标：不得旋转视野（OrbitControls 未绑定右键），炮管/准心仍跟随鼠标
  await page.mouse.move(940, 380, { steps: 4 });
  await waitFrames(2);
  const mScopeMove = await azOf();
  await page.evaluate(() => { window.__ARK9__.setScope(true); });
  await waitFrames(1);
  const mScopeSnap = await azOf();
  await snap('v12_02_scope_4x.png');
  await page.mouse.up({ button: 'right' });
  await waitFrames(1);
  const mScopeUp = await azOf();
  // 指数回落需要多帧；测试“松开即回落”的中间态 + 直接复位后的终态
  await page.evaluate(() => { window.__ARK9__.setScope(false); });
  await waitFrames(1);
  const mScopeOff = await azOf();
  // 中键拖动 → 旋转
  await page.mouse.move(700, 400);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(860, 420, { steps: 8 });
  await waitFrames(3);
  const mMidDrag = await azOf();
  await page.mouse.up({ button: 'middle' });
  await waitFrames(1);
  // 左键拖动 → 旋转
  await page.mouse.move(700, 400);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(860, 420, { steps: 8 });
  await waitFrames(3);
  const mLeftDrag = await azOf();
  await page.mouse.up({ button: 'left' });
  await waitFrames(1);
  // 滚轮缩放
  await page.mouse.wheel(0, -400);
  await waitFrames(3);
  const mWheel = await azOf();
  R.steps.mouseButtons = { m0, mScope, mScopeMove, mScopeSnap, mScopeUp, mScopeOff, mMidDrag, mLeftDrag, mWheel };

  // ======================= 5. 命中三维剖面（9 部位走真实解算+破坏流程） =======================
  R.steps.hitZones = await page.evaluate(() => {
    const A = window.__ARK9__;
    const zones = ['turret_rear', 'hull_side', 'turret_side', 'turret_front', 'turret_top', 'hull_front', 'hull_top', 'hull_rear', 'track'];
    const out = [];
    for (const z of zones) {
      A.hideHitcam();
      A.setLevel('desert', { silent: true, reset: true, persist: false });
      A.freezeSim(true);
      const before = A.enemyTanks().list[0];
      const rep = A.hitZone(z, 0);
      const after = A.enemyTanks().list[0];
      out.push({
        zone: z,
        report: rep ? { zone: rep.zone, zoneLabel: rep.zoneLabel, armorMm: rep.armorMm, obliquityDeg: rep.obliquityDeg, effectiveMm: rep.effectiveMm, speed: rep.speed, penMm: rep.penMm, residualMm: rep.residualMm, penetrated: rep.penetrated, depthM: rep.depthM, moduleId: rep.moduleId, moduleName: rep.moduleName, moduleEffect: rep.moduleEffect, moduleKind: rep.moduleKind, kill: rep.kill, dmg: rep.dmg, hpBefore: rep.hpBefore, hpAfter: rep.hpAfter } : null,
        before: { hp: before.hp, state: before.state }, after: { hp: after.hp, state: after.state, immoT: after.immoT, gunJamT: after.gunJamT, burnT: after.burnT, reloadMul: after.reloadMul },
        hitcam: A.hitcam(),
        panel: { hidden: document.getElementById('hitcam-panel').classList.contains('hidden'), result: document.getElementById('hc-result').textContent, enemy: document.getElementById('hc-enemy').textContent, zoneText: document.getElementById('hc-zone').textContent, armor: document.getElementById('hc-armor').textContent, obl: document.getElementById('hc-obl').textContent, eff: document.getElementById('hc-eff').textContent, speed: document.getElementById('hc-speed').textContent, pen: document.getElementById('hc-pen').textContent, res: document.getElementById('hc-res').textContent, depth: document.getElementById('hc-depth').textContent, mod: document.getElementById('hc-mod').textContent, hp: document.getElementById('hc-hp').textContent, resultClass: document.getElementById('hc-result').className },
      });
    }
    return out;
  });
  // 剖面截图 1：turret_rear → 尾舱弹药架殉爆（击毁）
  await page.evaluate(() => { const A = window.__ARK9__; A.hideHitcam(); A.setLevel('desert', { silent: true, reset: true, persist: false }); A.freezeSim(true); A.hitZone('turret_rear', 0); });
  await waitFrames(1);
  R.steps.hitcamShot1 = await page.evaluate(() => { const A = window.__ARK9__; return { hitcam: A.hitcam(), panelHidden: document.getElementById('hitcam-panel').classList.contains('hidden'), rect: (() => { const r = document.getElementById('hitcam-panel').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })() }; });
  await snap('v12_04_hitcam_turret_rear_ammo.png');
  // 剖面截图 2：hull_side → 乘员舱
  await page.evaluate(() => { const A = window.__ARK9__; A.hideHitcam(); A.setLevel('desert', { silent: true, reset: true, persist: false }); A.freezeSim(true); A.hitZone('hull_side', 0); });
  await waitFrames(1);
  await snap('v12_05_hitcam_hull_side_crew.png');
  // 剖面截图 3：turret_front → 620 mm 炮塔正面（大倾角/过穿对照）
  await page.evaluate(() => { const A = window.__ARK9__; A.hideHitcam(); A.setLevel('desert', { silent: true, reset: true, persist: false }); A.freezeSim(true); A.hitZone('turret_front', 0); });
  await waitFrames(1);
  R.steps.hitcamShot3 = await page.evaluate(() => { const A = window.__ARK9__; return { report3: A.hitReport() ? A.hitReport().zone + '/' + A.hitReport().penetrated + '/' + A.hitReport().moduleKind : null, result: document.getElementById('hc-result').textContent, mod: document.getElementById('hc-mod').textContent, closeVisible: !!document.getElementById('hitcam-close') }; });
  await snap('v12_06_hitcam_turret_front.png');
  // 关闭按钮
  R.steps.hitcamClose = await page.evaluate(() => { const A = window.__ARK9__; A.hideHitcam(); return { active: A.hitcam().active, hidden: document.getElementById('hitcam-panel').classList.contains('hidden') }; });
  await waitFrames(1);
  R.steps.hitcamClose.afterFrame = await page.evaluate(() => ({ hidden: document.getElementById('hitcam-panel').classList.contains('hidden'), canvasDisplay: getComputedStyle(document.getElementById('hitcam-canvas')).display }));

  // ======================= 6. 友军 10 车集团冲锋 + 6 辆敌坦 + 交战 =======================
  R.steps.friendlyCharge = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    A.freeCam(true);
    const f0 = A.friendly();
    const e0 = A.enemyTanks();
    const t0 = performance.now();
    // 12 s 冲锋
    for (let i = 0; i < 24; i++) A.stepSim(1 / 60, 30);
    const f12 = A.friendly();
    const e12 = A.enemyTanks();
    const ms12 = performance.now() - t0;
    return {
      t0: { anchor: f0.anchor, dir: f0.dir, friends: f0.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed })), enemies: e0.list.map((t) => ({ id: t.id, name: t.name, x: t.pos[0], z: t.pos[2], state: t.state, hp: t.hp })) },
      t12: { anchor: f12.anchor, dir: f12.dir, advance: f12.advance, charging: f12.charging, alive: f12.alive, shots: f12.shots, hits: f12.hits, friends: f12.list.map((u) => ({ id: u.id, x: u.x, z: u.z, yaw: u.yaw, speed: u.speed, targetId: u.targetId, dist: u.dist, cooldown: u.cooldown, shots: u.shots, hits: u.hits })) },
      enemies12: e12.list.map((t) => ({ id: t.id, name: t.name, x: t.pos[0], z: t.pos[2], dist: t.dist, state: t.state, hp: t.hp, immoT: t.immoT, gunJamT: t.gunJamT })),
      stepMs12s: Math.round(ms12),
    };
  });
  // 冲锋队形截图：跟拍友军楔形队列
  await page.evaluate(() => {
    const A = window.__ARK9__;
    const f = A.friendly();
    const a = f.anchor, d = f.dir;
    const lx = -d[1], lz = d[0]; // dir=(fx,fz) → 左 = (fz,-fx)?? 取 (dz,-dx) 以便按“右”取反；截图用对称机位
    const cx = a.x - d[0] * 46 + lz * 14, cz = a.z - d[1] * 46 + lx * 14;
    A.setView(cx, 13.5, cz, a.x + d[0] * 14, 1.2, a.z + d[1] * 14);
  });
  await waitFrames(1);
  await snap('v12_07_friendly_charge.png');
  // 续战 60 s：统计友军开火/命中/敌坦损失 & 敌我存活
  R.steps.friendlyBattle = await page.evaluate(() => {
    const A = window.__ARK9__;
    const t0 = performance.now();
    for (let i = 0; i < 120; i++) A.stepSim(1 / 60, 30);
    const ms = performance.now() - t0;
    const f = A.friendly(), e = A.enemyTanks(), s = A.state();
    return {
      simT: 72, stepMs: Math.round(ms), advance: f.advance, charging: f.charging, alive: f.alive, shots: f.shots, hits: f.hits,
      friends: f.list.map((u) => ({ id: u.id, x: u.x, z: u.z, speed: u.speed, dist: u.dist, cooldown: u.cooldown, shots: u.shots, hits: u.hits })),
      enemies: e.list.map((t) => ({ id: t.id, name: t.name, dist: t.dist, state: t.state, hp: t.hp, immoT: t.immoT, gunJamT: t.gunJamT, reloadMul: t.reloadMul })),
      player: { armor: s.armor, pos: s.pos.map((v) => +v.toFixed(1)) },
      fx: (() => { const d = A.fxDebug(); return { shots: d.shots, particles: d.particles }; })(),
    };
  });
  // 回到默认车后视角：HUD 战况条（敌坦存活 / 友军 10 / 击杀）+ 小地图友军标记
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(2);
  R.steps.hudAfterBattle = await page.evaluate(() => {
    const A = window.__ARK9__;
    return {
      ally: document.getElementById('val-ally')?.textContent, etank: document.getElementById('val-etank')?.textContent, kills: document.getElementById('val-kills')?.textContent,
      mm: A.minimap(), mmFriendlies: A.minimap()?.friendlies?.length, legendAlly: !!document.querySelector('.lg.ally'),
      state: { kmh: +(Math.abs(A.state().speed) * 3.6).toFixed(1), canHit: A.state().canHit },
    };
  });
  await snap('v12_08_hud_minimap_friendlies.png');

  // ======================= 7. 地图 ×5 俯瞰 =======================
  await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freezeSim(true); A.freeCam(true);
    A.setView(170, 330, -430, 30, 0, 260);
  });
  await waitFrames(1);
  await snap('v12_09_map5_overview.png');
  R.steps.mapX5 = await page.evaluate(() => {
    const A = window.__ARK9__;
    const lv = A.level(); const d = lv.desert || {};
    const g = (x, z) => +A.groundY(x, z).toFixed(1);
    return { terrain: d.terrain, themeFog: lv.theme ? lv.theme.fog : null, obstacles: d.obstacles, sandDetail: d.sandDetail, samples: { d0: g(0, 0), dNeedle: g(0, 640), dFar: g(0, 1300), dX: g(1250, 300), dNegX: g(-1250, 300), dBack: g(0, -1250) } };
  });

  R.perf = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { fps: p.fps, frameMs: p.frameMs, calls: p.calls, triangles: p.triangles, programs: p.programs, meshes: p.meshes, visibleMeshes: p.visibleMeshes, geometries: p.geometries, textures: p.textures, autoAdjust: p.autoAdjust }; });
  R.elapsedMs = Date.now() - t0;
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1800));
}
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v12.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ errors: R.errors.slice(0, 8), bootMs: R.bootMs, shots: R.shots, elapsedMs: R.elapsedMs, steps: Object.keys(R.steps) }).slice(0, 3000));
await browser.close();