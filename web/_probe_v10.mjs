// v10 验收探针：主炮炮弹建模 / 炮口激波与烟雾 / 制退器喷流 / 雷达常转 / 无人机放飞全流程 / 履带轨迹 / 机枪子弹建模
// 无头 Edge + SwiftShader；fxscale=0.08 让爆炸特效按 0.08× 慢放，便于逐帧截图与取样
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.08';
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

async function waitFrames(n, timeout = 90000) {
  const f0 = await page.evaluate(() => window.__ARK9__.perf().frames);
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await page.evaluate(() => window.__ARK9__.perf().frames);
    if (f >= f0 + n) return f - f0;
    await sleep(200);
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
  await sleep(1200);
  // 带 HUD 首屏（可见新增「无人机」按钮）
  await page.screenshot({ path: `${OUT}/v10_00_boot_hud.png` });

  // ---- A. 雷达常转（行军姿态 1.15 rad/s → 战斗姿态 2.1 rad/s）----
  const r0 = await page.evaluate(() => ({ radar: window.__ARK9__.radar(), t: performance.now(), frames: window.__ARK9__.perf().frames }));
  await waitFrames(3);
  const r1 = await page.evaluate(() => ({ radar: window.__ARK9__.radar(), t: performance.now(), frames: window.__ARK9__.perf().frames }));
  await page.evaluate(() => window.__ARK9__.deploy());
  await waitFrames(5);
  const r2 = await page.evaluate(() => ({ radar: window.__ARK9__.radar(), deploy: window.__ARK9__.tank.deploy }));
  await page.evaluate(() => window.__ARK9__.deploy());
  await waitFrames(3);
  R.steps.radar = {
    hasNode: r0.radar.hasNode, angle0: +r0.radar.angle.toFixed(3), angle1: +r1.radar.angle.toFixed(3),
    rateIdle: +r0.radar.rate.toFixed(2), deltaIdle: +((r1.radar.angle - r0.radar.angle + Math.PI * 4) % (Math.PI * 2)).toFixed(3),
    framesIdle: r1.frames - r0.frames,
    rateCombat: +r2.radar.rate.toFixed(2), deployDuringCombat: +r2.deploy.toFixed(2),
  };

  // 隐藏 HUD，后续均为无 UI 证据截图
  await page.addStyleTag({ content: '#ui,#cursor-reticle,#aim-readout{display:none!important}' });
  await page.evaluate(() => window.__ARK9__.freeCam(true));

  // ---- B. 主炮开火：炮弹模型 + 炮口激波/烟雾 + 制退器侧向喷流 ----
  const fire0 = await page.evaluate(() => {
    const A = window.__ARK9__;
    const before = JSON.parse(JSON.stringify(A.fxDebug().stats));
    A.fire();
    const after = JSON.parse(JSON.stringify(A.fxDebug().stats));
    return { beforeStats: before, afterStats: after, brake: A.brake(), pods: A.podsVisible() };
  });
  await waitFrames(1);
  const f1 = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const d = A.fxDebug();
    const b = A.brake();
    const c = b.center, f = b.forward, l = b.left;
    // 机位 A：炮口左前上方（距炮口约 7.6 m），可见激波环、激波锥、制退器侧向喷流与硝烟起点
    A.setView(c[0] + l[0] * 6.8 + f[0] * 3.4, c[1] + 2.0, c[2] + l[2] * 6.8 + f[2] * 3.4, c[0] + f[0] * 1.6, c[1] + 0.15, c[2] + f[2] * 1.6);
    return { fx: d, brake: b };
  });
  await shot('v10_01_muzzle_shock_brake.png');

  await page.evaluate(() => window.__ARK9__.freezeSim(false));
  await waitFrames(1);
  const f2 = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const d = A.fxDebug();
    const b = A.brake();
    const c = b.center, f = b.forward, l = b.left;
    // 机位 B：更远更高（距炮口约 11.7 m），看硝烟 + 制退器烟柱整体形态
    A.setView(c[0] + l[0] * 10.5 + f[0] * 5.0, c[1] + 3.1, c[2] + l[2] * 10.5 + f[2] * 5.0, c[0] + f[0] * 3.0, c[1] + 0.5, c[2] + f[2] * 3.0);
    return { fx: d };
  });
  await shot('v10_02_muzzle_smoke_brake.png');
  R.steps.fire = {
    brake: fire0.brake,
    statsBefore: fire0.beforeStats, statsAfterFire: fire0.afterStats,
    frame1: { shots: f1.fx.shots, shells: f1.fx.shells, shockRings: f1.fx.shockRings, cones: f1.fx.cones, particles: f1.fx.particles, stats: f1.fx.stats },
    frame2: { shots: f2.fx.shots, shells: f2.fx.shells, shockRings: f2.fx.shockRings, cones: f2.fx.cones, particles: f2.fx.particles },
  };

  // ---- B2. 玩家视角（默认车后镜头）下的开火瞬间 ----
  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(false); A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
  await page.evaluate(() => window.__ARK9__.freezeSim(true));
  await page.screenshot({ path: `${OUT}/v10_01b_muzzle_gameplay_cam.png` });
  R.steps.fireGameplayCam = await page.evaluate(() => {
    const A = window.__ARK9__;
    const d = A.fxDebug();
    return { shots: d.shots, shells: d.shells, shockRings: d.shockRings, cones: d.cones, particles: d.particles };
  });
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(true); A.freezeSim(false); });

  // ---- C. 炮弹模型近景（冻结在飞行中段，相机贴近玩家炮弹弹体）----
  await waitFrames(1);
  R.steps.shell = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const d = A.fxDebug();
    const s = d.lastShell;
    if (s) {
      const [x, y, z] = s.pos; const [dx, dy, dz] = s.dir;
      // 相机：弹体右后上方 2.1 m（沿飞行方向后退 1.45 m；从背光侧取景，金属弹体不被橙色谱照冲淡）
      const rx = dz, rz = -dx;
      const camX = x + rx * 1.9 - dx * 1.45, camZ = z + rz * 1.9 - dz * 1.45;
      const camY = Math.max(y + 0.42, A.groundY(camX, camZ) + 0.6);
      A.setView(camX, camY, camZ, x + dx * 0.12, y, z + dz * 0.12);
    }
    return { shells: d.shells, lastShell: s, stats: d.stats };
  });
  await shot('v10_03_shell_model.png');
  R.steps.shellFar = await page.evaluate(() => {
    const A = window.__ARK9__;
    const d = A.fxDebug();
    const s = d.lastShell;
    if (s) {
      const [x, y, z] = s.pos; const [dx, dy, dz] = s.dir;
      const rx = -dz, rz = dx;
      const camX = x + rx * 7.5 - dx * 6.5, camZ = z + rz * 7.5 - dz * 6.5;
      const camY = Math.max(y + 2.4, A.groundY(camX, camZ) + 0.8);
      A.setView(camX, camY, camZ, x, y, z);
    }
    return { kind: d.lastShell?.kind ?? null, shots: d.shots, shells: d.shells };
  });
  await shot('v10_03b_shell_in_flight.png');

  // ---- D. 机枪子弹模型（30mm 遥控武器站点射）----
  await page.evaluate(() => window.__ARK9__.freezeSim(false));
  await page.evaluate(() => window.__ARK9__.mgBurst());
  await waitFrames(1);
  R.steps.mg = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const d = A.fxDebug();
    const posList = [];
    A.scene.traverse((o) => {
      if (o.name === 'FX_Bullet' && o.visible && o.parent) posList.push(o.position.toArray().map((v) => +v.toFixed(2)));
    });
    const tp = A.tank.root.position;
    // 取离坦克最近的一发（刚刚从遥控武器站枪口射出的玩家子弹）
    let bi = 0, bd = Infinity;
    for (let i = 0; i < posList.length; i++) {
      const p = posList[i];
      const dd = (p[0] - tp.x) ** 2 + (p[2] - tp.z) ** 2;
      if (dd < bd) { bd = dd; bi = i; }
    }
    let chosen = null;
    if (posList.length > 0) {
      const b = posList[bi];
      chosen = b;
      const camX = b[0] + 1.15, camZ = b[2] - 0.95;
      const camY = Math.max(b[1] + 0.4, A.groundY(camX, camZ) + 0.9);
      A.setView(camX, camY, camZ, b[0], b[1], b[2]);
    }
    return { fx: { mgTracers: d.mgTracers, bullets: d.bullets, stats: d.stats }, bulletCount: posList.length, chosen, firstBullets: posList.slice(0, 4) };
  });
  await shot('v10_04_mg_bullet_model.png');

  // ---- E. 无人机：状态机全程时间线（冻结模拟，0.05 s 子步精确取样）----
  R.steps.droneTimeline = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const podsBefore = A.podsVisible();
    A.launchDrone();
    const afterLaunch = A.drones();
    const podsAfterLaunch = A.podsVisible();
    const samples = [];
    let prev = null;
    for (let k = 1; k <= 900; k++) {
      A.droneTick(0.05);
      const st = A.drones();
      const d = st.drones[0];
      if (!d) { samples.push({ t: +(k * 0.05).toFixed(2), state: 'gone', active: st.active, podsFree: st.podsFree }); if (st.active === 0 && k > 40) break; continue; }
      if (!prev || prev.state !== d.state || k % 8 === 0 || d.state === 'retire' && k % 4 === 0) {
        samples.push({ t: +(k * 0.05).toFixed(2), state: d.state, h: d.height, wing: d.wingOpen, tilt: d.tilt, rpm: d.rotorSpeed, r: d.orbitR, pos: d.pos, bank: d.bank });
      }
      prev = d;
    }
    return { podsBefore, afterLaunch: { active: afterLaunch.active, podsFree: afterLaunch.podsFree, first: afterLaunch.drones[0] }, podsAfterLaunch, samples, end: A.drones(), podsEnd: A.podsVisible() };
  });

  // ---- F. 无人机：分阶段截图（第二次放飞，冻结状态下逐段 tick）----
  R.steps.droneShots = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.fxClear(); // 清掉前面开火/爆炸残留特效，保证无人机截图背景干净
    A.launchDrone();
    A.droneTick(0.3);
    let st = A.drones().drones.find((d) => d.state === 'eject') || A.drones().drones[A.drones().drones.length - 1];
    let p = st.pos;
    A.setView(p[0] + 1.9, p[1] + 0.55, p[2] - 2.5, p[0], p[1] + 0.1, p[2]);
    return { stage: 'eject', state: st.state, h: st.height, wing: st.wingOpen, tilt: st.tilt, rpm: st.rotorSpeed };
  });
  await shot('v10_05_drone_eject.png');
  R.steps.droneShotsUnfold = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.droneTick(0.32); // eject → unfold
    A.droneTick(0.24); // 展开中（wingOpen ≈ 0.5）
    const all = A.drones().drones;
    const st = all[all.length - 1];
    const p = st.pos;
    A.setView(p[0] + 2.0, p[1] + 0.5, p[2] - 2.6, p[0], p[1] + 0.05, p[2]);
    return { state: st.state, t: st.t, wing: st.wingOpen, tilt: st.tilt, rpm: st.rotorSpeed, h: st.height };
  });
  await shot('v10_06_drone_unfold.png');
  R.steps.droneShotsTrans = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.droneTick(0.26); // unfold → transition
    A.droneTick(0.40); // 倾转中段
    const all = A.drones().drones;
    const st = all[all.length - 1];
    const p = st.pos;
    A.setView(p[0] + 3.0, p[1] + 0.9, p[2] - 2.9, p[0], p[1], p[2]);
    return { state: st.state, t: st.t, wing: st.wingOpen, tilt: st.tilt, rpm: st.rotorSpeed, h: st.height };
  });
  await shot('v10_07_drone_transition.png');
  R.steps.droneShotsCruise = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.droneTick(0.35); // transition → cruise
    A.droneTick(2.2); // 绕飞到斜后上方
    const all = A.drones().drones;
    const st = all[all.length - 1];
    const tp = A.tank.root.position;
    const p = st.pos;
    // 车后上方远景：同时看到坦克与空中的无人机
    A.setView(tp.x + 12, tp.y + 11.5, tp.z - 21, (tp.x + p[0]) / 2, tp.y + 4.8, (tp.z + p[2]) / 2);
    return { state: st.state, t: st.t, wing: st.wingOpen, tilt: st.tilt, rpm: st.rotorSpeed, r: st.orbitR, h: st.height, bank: st.bank, pos: st.pos, tankPos: tp.toArray() };
  });
  await shot('v10_08_drone_cruise.png');
  // 无人机近景（巡航姿态：展开机翼 + 倾转短舱 + 压坡度）；机位高度做地形抬升保护，避免钻进沙丘
  R.steps.droneShotsCruiseClose = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.droneTick(1.1);
    const all = A.drones().drones;
    const st = all[all.length - 1];
    const p = st.pos;
    const tp = A.tank.root.position;
    const vx = p[0] - tp.x, vz = p[2] - tp.z;
    const len = Math.hypot(vx, vz) || 1;
    const nx = vx / len, nz = vz / len;
    const camX = p[0] - nz * 1.9 - nx * 1.15;
    const camZ = p[2] + nx * 1.9 - nz * 1.15;
    const camY = Math.max(p[1] + 0.8, A.groundY(camX, camZ) + 1.3);
    A.setView(camX, camY, camZ, p[0], p[1], p[2]);
    return { state: st.state, t: st.t, bank: st.bank, r: st.orbitR, h: st.height, pos: st.pos, cam: [camX, camY, camZ], groundAtCam: A.groundY(camX, camZ) };
  });
  await shot('v10_08b_drone_cruise_closeup.png');

  // ---- G. 履带轨迹：解冻后用真实键盘输入行驶（W 直行 → W+D 右转），随后冻结清特效并俯拍 ----
  await page.evaluate(() => window.__ARK9__.freezeSim(false));
  await page.keyboard.down('KeyW');
  await waitFrames(5);
  R.steps.trackMid = await page.evaluate(() => ({ tm: window.__ARK9__.trackMarks(), pos: window.__ARK9__.tank.root.position.toArray().map((v) => +v.toFixed(2)), speed: +window.__ARK9__.tank.speed.toFixed(2) }));
  await page.keyboard.down('KeyD');
  await waitFrames(4);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyW');
  R.steps.trackEnd = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    A.fxClear(); // 清掉行驶途中敌方炮弹落点爆炸的闪光/烟尘，保证轨迹俯拍清晰
    const tm = A.trackMarks();
    const p = A.tank.root.position;
    const yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw); // 车头前进方向
    const rx = -fz, rz = fx; // 驾驶员右侧
    // 车后上方俯拍：从右后上方看向车后 5 m 处的转弯轨迹 + 坦克
    const camX = p.x - fx * 11 + rx * 4.5, camZ = p.z - fz * 11 + rz * 4.5;
    const camY = p.y + 4.2;
    A.setView(camX, camY, camZ, p.x - fx * 5.0, p.y + 0.2, p.z - fz * 5.0);
    return { tm, pos: p.toArray().map((v) => +v.toFixed(2)), yaw: +yaw.toFixed(3) };
  });
  await shot('v10_09_track_marks.png');
  // 轨迹近景：贴着地面从侧后方看车后 4.5 m 处的压痕花纹
  await page.evaluate(() => {
    const A = window.__ARK9__;
    const p = A.tank.root.position;
    const yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -fz, rz = fx;
    const qx = p.x - fx * 4.6, qz = p.z - fz * 4.6; // 注视点：车后 4.6 m 的履带压痕
    const camX = qx + rx * 2.3 - fx * 1.7, camZ = qz + rz * 2.3 - fz * 1.7;
    const camY = A.groundY(camX, camZ) + 1.05;
    A.setView(camX, camY, camZ, qx, A.groundY(qx, qz) + 0.02, qz);
  });
  await shot('v10_09b_track_marks_closeup.png');

  // ---- H. 复位检查：切关卡 → 轨迹清空 / 无人机复位 / 弹射管全部可见 ----
  R.steps.resetCheck = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(false);
    A.setLevel('trial', { silent: true, reset: true, persist: false });
    A.freezeSim(true);
    return { tm: A.trackMarks(), drones: A.drones(), pods: A.podsVisible() };
  });
  await page.evaluate(() => window.__ARK9__.freezeSim(false));
  await waitFrames(2);
  R.perf = await page.evaluate(() => { const p = window.__ARK9__.perf(); const i = window.__ARK9__.renderInfo(); return { fps: p.fps, calls: p.calls, tris: p.triangles, programs: p.programs, meshes: p.meshes, visibleMeshes: p.visibleMeshes, infoCalls: i.calls }; });
} catch (e) {
  R.errors.push('fatal: ' + String(e && e.stack || e).slice(0, 1500));
}
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v10.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ errors: R.errors.slice(0, 4), bootMs: R.bootMs, steps: Object.keys(R.steps) }));
await browser.close();