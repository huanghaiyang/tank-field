// 悬挂 / 自适应履带 验收探针：数值 + 截图（无头 Edge + SwiftShader）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String(e && e.message || e).slice(0, 300)));

async function waitFrames(n, timeout = 60000) {
  const f0 = await page.evaluate(() => window.__ARK9__.perf().frames);
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await page.evaluate(() => window.__ARK9__.perf().frames);
    if (f >= f0 + n) return f - f0;
    await sleep(250);
  }
  return -1;
}
async function shot(name) {
  await waitFrames(2, 90000);
  await page.screenshot({ path: `${OUT}/${name}` });
}

try {
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 3, null, { timeout: 240000 });
  R.bootMs = Date.now() - t0;
  await sleep(1500);
  await shot('susp_01_boot_rear.png');

  // ---- A. 启动状态（沙漠出生点，自然沙丘起伏）----
  R.steps.boot = await page.evaluate(() => {
    const A = window.__ARK9__;
    const s = A.suspension();
    return {
      pos: A.tank.pos.toArray().map((v) => +v.toFixed(3)),
      ground: +A.groundY(A.tank.pos.x, A.tank.pos.z).toFixed(3),
      pitchDeg: s.pitchDeg, rollDeg: s.rollDeg,
      contactCount: s.contactCount, compMin: s.compMin, compMax: s.compMax,
      idlerDz: s.idlerDz, loopLen: s.loopLen, loopN: s.loopN, links: s.links,
      comps: s.wheels.map((w) => w.comp),
      perf: (() => { const p = A.perf(); return { calls: p.calls, tris: p.triangles, fps: p.fps }; })(),
    };
  });

  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(true); A.freeCam(true); });
  // 之后所有证据截图隐藏 HUD，只看车体/轮系/履带
  await page.addStyleTag({ content: '#ui,#cursor-reticle,#aim-readout{display:none!important}' });

  // ---- B. 试炼场（纯平地面）基准：车轮应回到静平衡、履带平直、张紧器稳定 ----
  R.steps.trial = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('trial', { silent: true, reset: true, persist: false });
    const t = A.tank;
    t.snapToTerrain();
    for (let i = 0; i < 120; i++) t.update(1 / 60, { throttle: 0, steer: 0, manualTurret: 0, manualElev: 0 });
    t.syncWorld();
    const s = t.getSuspensionDebug();
    // 履带底支（x<0 侧）链节点：位置 y 分布
    const flatY = A.suspension().wheels.map((w) => w.comp);
    return {
      pos: t.pos.toArray().map((v) => +v.toFixed(4)), pitchDeg: s.pitchDeg, rollDeg: s.rollDeg,
      contactCount: s.contactCount, comps: flatY, compMin: s.compMin, compMax: s.compMax,
      idlerDz: s.idlerDz, loopLen: s.loopLen, loopN: s.loopN,
    };
  });
  // 试炼场侧视近景（静平衡基准）
  await page.evaluate(() => {
    const A = window.__ARK9__; const p = A.tank.pos;
    A.setView(p.x + 7.4, p.y + 0.85, p.z + 0.3, p.x, p.y + 0.5, p.z);
  });
  await shot('susp_02_trial_flat_side.png');

  // 试炼场：行驶中截图（履带运动）
  R.steps.trialDrive = await page.evaluate(() => {
    const A = window.__ARK9__;
    const t = A.tank;
    for (let i = 0; i < 90; i++) t.update(1 / 60, { throttle: 0.8, steer: 0, manualTurret: 0, manualElev: 0 });
    t.syncWorld();
    const s = t.getSuspensionDebug();
    const q = t.getSuspensionDebug().linkSampleL.slice(0, 3);
    return { pos: t.pos.toArray().map((v) => +v.toFixed(3)), speed: +t.speed.toFixed(2), idlerDz: s.idlerDz, loopLen: s.loopLen, compMin: s.compMin, compMax: s.compMax, linkSample: q };
  });
  await page.evaluate(() => {
    const A = window.__ARK9__; const p = A.tank.pos; const t = A.tank;
    A.setView(p.x + 7.4, p.y + 0.85, p.z + 0.3, p.x, p.y + 0.5, p.z);
    t.speed = 0; t.yawRate = 0;
  });
  await shot('susp_03_trial_drive_side.png');

  // ---- C. 沙漠：找一处有坡度的沙丘侧面 + 无遮挡，停上去看悬挂贴合 ----
  R.steps.dune = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    const t = A.tank;
    // 在出生点附近扫描一个坡度 0.10~0.22 rad、无遮挡的点
    let best = null;
    for (let z = 10; z <= 90; z += 2) {
      for (let x = -60; x <= 60; x += 2) {
        const g0 = A.groundY(x, z);
        const gx = A.groundY(x + 1.5, z) - A.groundY(x - 1.5, z);
        const gz = A.groundY(x, z + 1.5) - A.groundY(x, z - 1.5);
        const sx = gx / 3, sz = gz / 3;
        const slope = Math.hypot(sx, sz);
        if (slope < 0.11 || slope > 0.2) continue;
        if (Math.abs(sx) > 0.02 && Math.abs(sz) > 0.02) continue; // 要求近似单向坡
        let ok = true;
        for (let k = -4; k <= 4; k += 2) {
          if (A.blockerAt(x + k * 0.2, g0 + 0.5, z + k) !== null) { ok = false; break; }
        }
        if (!ok) continue;
        best = { x, z, slope: +slope.toFixed(3), sx: +sx.toFixed(3), sz: +sz.toFixed(3) };
        break;
      }
      if (best) break;
    }
    if (!best) best = { x: 0, z: 0, slope: 0, sx: 0, sz: 0 };
    t.pos.set(best.x, 0, best.z);
    t.yaw = 0; t.speed = 0; t.yawRate = 0;
    t.snapToTerrain();
    for (let i = 0; i < 180; i++) t.update(1 / 60, { throttle: 0, steer: 0, manualTurret: 0, manualElev: 0 });
    t.syncWorld();
    const s = t.getSuspensionDebug();
    return {
      spot: best, pos: t.pos.toArray().map((v) => +v.toFixed(3)), pitchDeg: s.pitchDeg, rollDeg: s.rollDeg,
      contactCount: s.contactCount, comps: s.wheels.map((w) => w.comp), compMin: s.compMin, compMax: s.compMax,
      idlerDz: s.idlerDz, loopLen: s.loopLen,
      supports: s.wheels.map((w) => w.support),
    };
  });
  await page.evaluate(() => {
    const A = window.__ARK9__; const p = A.tank.pos;
    A.setView(p.x + 7.4, p.y + 0.8, p.z + 0.4, p.x, p.y + 0.42, p.z);
  });
  await shot('susp_04_dune_slope_side.png');
  // 侧坡的另一视角（车后 3/4）：直接看到左右履带落在不同高度的沙坡上（车体侧倾）
  await page.evaluate(() => {
    const A = window.__ARK9__; const p = A.tank.pos;
    A.setView(p.x + 1.8, p.y + 1.3, p.z - 7.2, p.x, p.y + 0.5, p.z);
  });
  await shot('susp_04b_dune_slope_rear.png');

  // ---- D. 沙漠坡度行驶（动态）：沿坡行驶 2.5 s，记录悬挂随地形起伏 ----
  R.steps.duneDrive = await page.evaluate(() => {
    const A = window.__ARK9__;
    const t = A.tank;
    const log = [];
    for (let i = 0; i < 150; i++) {
      t.update(1 / 60, { throttle: 0.55, steer: 0, manualTurret: 0, manualElev: 0 });
      if (i % 15 === 0) {
        const s = t.getSuspensionDebug();
        log.push({ i, y: s.heaveY, pitchDeg: s.pitchDeg, rollDeg: s.rollDeg, compMin: s.compMin, compMax: s.compMax, contact: s.contactCount, idlerDz: s.idlerDz[0] });
      }
    }
    t.syncWorld();
    t.speed = 0; t.yawRate = 0;
    return { log, pos: t.pos.toArray().map((v) => +v.toFixed(2)), idlerDz: t.getSuspensionDebug().idlerDz, loopLen: t.getSuspensionDebug().loopLen };
  });
  await page.evaluate(() => {
    const A = window.__ARK9__; const p = A.tank.pos;
    A.setView(p.x + 7.8, p.y + 0.85, p.z - 1.0, p.x, p.y + 0.42, p.z);
  });
  await shot('susp_05_dune_drive_side.png');

  // ---- E. 翻越矮岩：找最近的可翻越矮岩，从 6.5 m 外开上去，记录逐轮压缩 ----
  const rocks = await page.evaluate(() => window.__ARK9__.climbRocks());
  R.rocks = rocks.slice(0, 8);
  const rock = rocks.find((r) => r.rise >= 0.52 && r.rise <= 0.78) || rocks[0];
  R.steps.rockPick = rock || null;
  if (rock) {
    R.steps.rockClimb = await page.evaluate((rk) => {
      const A = window.__ARK9__;
      const t = A.tank;
      // 让左列负重轮（x_local = −0.9）正好压在岩石中心线上：坦克中心放在 rk.x + 0.9
      const xTrack = rk.x + 0.9;
      t.pos.set(xTrack, 0, rk.z - 7.4);
      t.yaw = 0; t.speed = 0; t.yawRate = 0;
      t.turretYawAngle = 0; t.turretYawTarget = 0;
      t.snapToTerrain();
      const log = [];
      let stopAt = -1;
      let peak = 0;
      for (let i = 0; i < 600; i++) {
        t.update(1 / 60, { throttle: 0.34, steer: 0, manualTurret: 0, manualElev: 0 });
        const s = t.getSuspensionDebug();
        const front = s.wheels.filter((w) => w.idx <= 2);
        const fMax = Math.max(...front.map((w) => w.comp));
        if (s.compMax > peak) peak = s.compMax;
        if (i % 12 === 0) log.push({ i, relZ: +(t.pos.z - rk.z).toFixed(2), y: +t.pos.y.toFixed(2), pitchDeg: s.pitchDeg, rollDeg: s.rollDeg, compMax: s.compMax, compMin: s.compMin, contact: s.contactCount });
        // 前 1~2 号轮爬到岩顶（压缩量峰值附近）→ 停车拍照
        if (fMax > 0.075 && t.pos.z - rk.z > -3.0) { stopAt = i; break; }
      }
      t.syncWorld();
      const s = t.getSuspensionDebug();
      const res = {
        stopAt, trackX: +xTrack.toFixed(2), relZ: +(t.pos.z - rk.z).toFixed(2), y: +t.pos.y.toFixed(2),
        pitchDeg: s.pitchDeg, rollDeg: s.rollDeg, compMax: s.compMax, compMin: s.compMin, contact: s.contactCount, peak: +peak.toFixed(3),
        comps: s.wheels.map((w) => w.comp), supports: s.wheels.map((w) => w.support), idlerDz: s.idlerDz, loopLen: s.loopLen, loopParts: s.loopPartsL,
        log: log.slice(-16),
      };
      t.speed = 0; t.yawRate = 0;
      return res;
    }, rock);
    await page.evaluate(() => {
      const A = window.__ARK9__; const p = A.tank.pos; const g = A.groundY(p.x, p.z);
      A.setView(p.x - 8.0, g + 0.95, p.z + 0.4, p.x, g + 0.55, p.z + 0.6);
    });
    await shot('susp_06_rock_climb_side.png');
    // 近景：爬岩侧前部负重轮 + 履带包覆岩石
    await page.evaluate(() => {
      const A = window.__ARK9__; const p = A.tank.pos; const g = A.groundY(p.x, p.z);
      A.setView(p.x - 4.0, g + 0.8, p.z + 4.6, p.x - 0.9, g + 0.55, p.z + 2.4);
    });
    await shot('susp_07_rock_climb_closeup.png');
    // 继续往前开过岩石（完整越障）：再跑 5 s 看能否通过
    R.steps.rockCross = await page.evaluate((rk) => {
      const A = window.__ARK9__;
      const t = A.tank;
      const log = [];
      for (let i = 0; i < 300; i++) {
        t.update(1 / 60, { throttle: 0.5, steer: 0, manualTurret: 0, manualElev: 0 });
        if (i % 30 === 0) { const s = t.getSuspensionDebug(); log.push({ i, relZ: +(t.pos.z - rk.z).toFixed(2), y: +t.pos.y.toFixed(2), pitchDeg: s.pitchDeg, compMax: s.compMax, compMin: s.compMin, contact: s.contactCount }); }
      }
      t.syncWorld();
      const s = t.getSuspensionDebug();
      const out = { relZ: +(t.pos.z - rk.z).toFixed(2), passed: t.pos.z - rk.z > 4.5, compMax: s.compMax, compMin: s.compMin, contact: s.contactCount, idlerDz: s.idlerDz, loopLen: s.loopLen, log };
      t.speed = 0; t.yawRate = 0;
      return out;
    }, rock);
    await page.evaluate(() => {
      const A = window.__ARK9__; const p = A.tank.pos; const g = A.groundY(p.x, p.z);
      A.setView(p.x - 8.2, g + 0.95, p.z + 0.6, p.x, g + 0.45, p.z);
    });
    await shot('susp_08_after_rock_cross.png');
  }

  // ---- F. 不可翻越障碍阻挡（残骸 / 晶柱）----
  R.steps.blocked = await page.evaluate(() => {
    const A = window.__ARK9__;
    const t = A.tank;
    // 棱镜晶柱 A 位于 (33, 88)
    const cx = 33, cz = 88;
    t.pos.set(cx, 0, cz - 16);
    t.yaw = 0; t.speed = 0; t.yawRate = 0;
    t.snapToTerrain();
    const log = [];
    for (let i = 0; i < 420; i++) {
      t.update(1 / 60, { throttle: 1, steer: 0, manualTurret: 0, manualElev: 0 });
      if (i % 30 === 0) log.push({ i, z: +t.pos.z.toFixed(2), speed: +t.speed.toFixed(2) });
    }
    t.syncWorld();
    const out = { finalZ: +t.pos.z.toFixed(2), crystalZ: cz, stoppedBefore: t.pos.z < cz - 2, speed: +t.speed.toFixed(2), log };
    t.speed = 0; t.yawRate = 0;
    return out;
  });
  await page.evaluate(() => {
    const A = window.__ARK9__; const p = A.tank.pos;
    A.setView(p.x - 9.5, p.y + 2.6, p.z - 2.0, p.x, p.y + 1.6, p.z + 4);
  });
  await shot('susp_09_blocked_by_shard.png');

  R.perfUpdate = await page.evaluate(() => {
    const A = window.__ARK9__; const t = A.tank;
    const n = 240; const t0 = performance.now();
    for (let i = 0; i < n; i++) t.update(1 / 60, { throttle: 0.6, steer: 0.3, manualTurret: 0, manualElev: 0 });
    const ms = (performance.now() - t0) / n;
    t.speed = 0; t.yawRate = 0;
    const s = t.getSuspensionDebug();
    return { avgMsPerUpdate: +ms.toFixed(3), n, loopLen: s.loopLen, idlerDz: s.idlerDz };
  });
  R.perfAfter = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { fps: p.fps, calls: p.calls, tris: p.triangles }; });
} catch (e) {
  R.errors.push('fatal: ' + String(e && e.stack || e).slice(0, 1200));
}
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_susp.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ errors: R.errors, bootMs: R.bootMs }));
await browser.close();