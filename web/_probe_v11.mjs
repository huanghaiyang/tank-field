// v11 验收探针（确定性版）：冻结算术 + stepSim/fxStep 精确推进
// 覆盖：APS 真实拦截弹（空管/碎屑/弹道解算/雷达-威胁联动）/ 无人机舱盖+物理弹射 / Sedov–Taylor 炮口激波 /
// 天空 IBL + 体积雾 + 纹素对齐阴影 / 画质细分 / 小地图+雷达+Echo / 科幻 UI / 转向灯 / 履带多地表档案
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], warns: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => {
  if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 400));
  else if (m.type() === 'warning' && R.warns.length < 30) R.warns.push(m.text().slice(0, 200));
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
  return -1;
}
const shot = async (name) => { const t = Date.now(); await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 }); R.shotMs = (R.shotMs || 0) + (Date.now() - t); };
const mark = (k) => { R.steps[k] = R.steps[k] || { _at: Date.now() }; return (o) => Object.assign(R.steps[k], o); };

try {
  // ======================= 0. 启动（默认高画质 · 沙漠关卡） =======================
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  R.bootMs = Date.now() - t0;
  await waitFrames(1);
  R.steps.boot = await page.evaluate(() => {
    const A = window.__ARK9__;
    const q = A.quality();
    return {
      quality: { preset: q.preset, dpr: q.dpr, shadows: q.shadows, shadowFilter: q.shadowFilter, lighting: q.lighting, volFog: q.volFog, aa: q.aa, msaa: q.msaa, fxaaEnabled: q.fxaaEnabled, volumetricEnabled: q.volumetricEnabled, envSource: q.envSource, skyEnvReady: q.skyEnvReady, autoAdjust: q.autoAdjust },
      lighting: A.lightingInfo(), volFog: A.volFog(), level: A.level().current, viewport: [window.innerWidth, window.innerHeight],
      radar: A.radar(), signal: A.signal(), minimap: A.minimap(), caps: A.droneCaps(), aps: { launched: A.aps().launched, intercepted: A.aps().intercepted, tubes: A.aps().tubes.length, range: A.aps().range, engageRange: A.aps().engageRange },
      enemy: A.enemyTanks().list.map((t) => ({ id: t.id, name: t.name, state: t.state, dist: t.dist })), soldiers: A.soldiers()?.alive,
    };
  });
  await shot('v11_00_boot_hud.png');

  await page.evaluate(() => window.__ARK9__.openQuality(true));
  await waitFrames(1);
  await shot('v11_01_quality_panel.png');
  await page.evaluate(() => window.__ARK9__.openQuality(false));
  await page.evaluate(() => window.__ARK9__.openLevel(true));
  await waitFrames(1);
  await shot('v11_02_level_panel.png');
  await page.evaluate(() => window.__ARK9__.openLevel(false));

  // 之后全部在冻结模拟下由 stepSim/fxStep 精确推进
  await page.evaluate(() => { window.__ARK9__.freezeSim(true); window.__ARK9__.freeCam(true); });
  await waitFrames(1);

  // ======================= 1. 激波纯函数采样（Sedov–Taylor，强激波→弱激波过渡） =======================
  R.steps.blastSeries = await page.evaluate(() => {
    const A = window.__ARK9__;
    const ser = (E, times) => A.blastSeries(E, times).map((s) => ({ t: s.t, R: +s.R.toFixed(3), v: +s.speed.toFixed(1), M: +s.mach.toFixed(2), dP_kPa: +(s.dP / 1000).toFixed(2), strong: s.strong }));
    return { muzzle: ser(1.35e6, [0.0002, 0.0005, 0.001, 0.0014, 0.002, 0.005, 0.01, 0.02, 0.05]), aps: ser(1.6e5, [0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02]) };
  });

  // ======================= 2a. 主炮开火：默认车后视角（激波 + 制退器喷流 + 硝烟） =======================
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);
  R.steps.fireGameplay = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.fxClear();
    A.fire();
    const d0 = A.fxDebug();
    A.fxStep(1 / 240, 4); // t = 0.0167 s
    const d = A.fxDebug();
    return { blastsAtSpawn: d0.blasts, blasts: d.blasts, shockRings: d.shockRings, cones: d.cones, particles: d.particles, shots: d.shots, lastBlast: d.lastBlast, stats: d.stats };
  });
  await shot('v11_03_muzzle_gameplay_cam.png');

  // ======================= 2b. 主炮开火近景（重置战斗后重开一炮，炮口侧前上方 6 m） =======================
  R.steps.fireCloseup = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(true);
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.fxClear();
    A.fire();
    A.fxStep(1 / 480, 3); // t = 0.00625 s → 炮口 Sedov–Taylor 前缘 R ≈ 2.7 m（相机在 6.1 m 外侧，激波球不罩住镜头）
    const b = A.brake();
    const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 5.6 + f[0] * 3.2, c[1] + 2.0, c[2] + l[2] * 5.6 + f[2] * 3.2, c[0] + f[0] * 1.2, c[1] + 0.15, c[2] + f[2] * 1.2);
    const d = A.fxDebug();
    return { brake: { center: c, forward: f, left: l, caliber: b.caliber }, blasts: d.blasts, shockRings: d.shockRings, cones: d.cones, particles: d.particles, lastBlast: d.lastBlast, stats: d.stats };
  });
  await waitFrames(1);
  R.steps.fireCloseup.fxAtRender = await page.evaluate(() => { const d = window.__ARK9__.fxDebug(); return { blasts: d.blasts, lastBlast: d.lastBlast, particles: d.particles }; });
  await shot('v11_04_muzzle_blast_closeup.png');

  // ======================= 3. 主动防御：确定性步进（60 Hz）逐发拦截 =======================
  R.steps.aps = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(true);
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.fxClear();
    A.forceEnemyFire();
    const baseL = A.aps().launched, baseI = A.aps().intercepted;
    const out = { base: { launched: baseL, intercepted: baseI }, timeline: [], launch: null, mid: null, intercept: null, post: null };
    let launchStep = -1, midStep = -1, intStep = -1;
    for (let k = 0; k < 900; k++) {
      A.stepSim(1 / 60, 1);
      const a = A.aps(), rd = A.radar(), et = A.enemyTanks();
      if (k % 6 === 0 || out.launch === null || (out.intercept === null && a.interceptors.length > 0)) {
        if (out.timeline.length < 90) out.timeline.push({ t: +(k / 60).toFixed(2), rate: +rd.rate.toFixed(2), threat: +a.threatLevel.toFixed(2), nearest: et.threats.length ? Math.min(...et.threats.map((x) => x.distToPlayer)) : null, ints: a.interceptors.length, launched: a.launched, intercepted: a.intercepted });
      }
      if (!out.launch && a.launched > baseL) {
        launchStep = k;
        out.launch = {
          step: k, t: +(k / 60).toFixed(3), launched: a.launched, intercepted: a.intercepted, misses: a.misses, threat: +a.threatLevel.toFixed(3),
          radar: { angle: +rd.angle.toFixed(3), rate: +rd.rate.toFixed(2), threat: +A.tank.radarThreat.toFixed(3) },
          interceptor: a.interceptors.map((it) => ({ age: it.age, pos: it.pos, speed: it.speed, target: it.target })),
          tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD(PENDING)'}${t.roundVisible ? 'v' : 'x'}:${t.reload}`),
          threats: et.threats,
        };
        // 发射瞬间：让特效推进 0.03 s（闪光/碎屑/激波前缘），相机贴到发射的那一侧发射器
        A.fxStep(1 / 240, 7);
        const side = a.tubes.find((t) => !t.loaded)?.side || 'L';
        const o = A.scene.getObjectByName(`RIG_APS_Launcher_${side}`);
        let pose = null;
        if (o) {
          o.updateWorldMatrix(true, false);
          const e = o.matrixWorld.elements;
          const p = [e[12], e[13], e[14]], f = [e[8], e[9], e[10]];
          pose = { side, p: p.map((v) => +v.toFixed(2)), f: f.map((v) => +v.toFixed(3)) };
          // 相机在发射器外侧前上方 1.55 m，回望发射管（可见：已空的管口 + 另一发仍在管内的拦截弹 + 出管尾焰/碎屑）
          A.setView(p[0] - f[0] * 1.15 + f[2] * 1.05, p[1] + 0.42, p[2] - f[2] * 1.15 - f[0] * 1.05, p[0] + f[0] * 0.42, p[1] + 0.06, p[2] + f[2] * 0.42);
        }
        const fx = A.fxDebug();
        out.launch.launcher = pose;
        out.launch.fx = { apsLaunches: fx.stats.apsLaunches, debrisSpawned: fx.stats.debrisSpawned, debris: fx.debris, blasts: fx.blasts, blastFrontsSpawned: fx.stats.blastFrontsSpawned, particles: fx.particles };
      } else if (out.launch && !out.mid && a.interceptors.length > 0 && a.interceptors[0].age >= 0.09) {
        midStep = k;
        const it = a.interceptors[0];
        const itR = A.apsApi().interceptors[0];
        out.mid = {
          step: k, t: +(k / 60).toFixed(3), age: it.age, pos: it.pos, speed: it.speed, closest: it.closest, target: it.target, plannedT: itR ? +itR.plannedT.toFixed(3) : null,
          threat: +a.threatLevel.toFixed(3), radar: { angle: +rd.angle.toFixed(3), rate: +rd.rate.toFixed(2) },
          threatShell: et.threats[0] ?? null, lastSolve: a.lastSolve,
        };
        // 相机跟随拦截弹：位于其侧后上方 2.2 m 朝速度方向看
        const v = itR.vel, p = itR.pos, L = v.length() || 1, dx = v.x / L, dy = v.y / L, dz = v.z / L;
        A.setView(p.x - dx * 2.0 + dz * 1.5, p.y + 0.6 - dy * 0.5, p.z - dz * 2.0 - dx * 1.5, p.x + dx * 2.2, p.y + dy * 2.2, p.z + dz * 2.2);
      } else if (out.launch && out.mid && !out.intercept && a.intercepted > baseI) {
        intStep = k;
        const li = a.last;
        const fx = A.fxDebug();
        out.intercept = {
          step: k, t: +(k / 60).toFixed(3), intercepted: a.intercepted, launched: a.launched, misses: a.misses, lastIntercept: li, threat: +a.threatLevel.toFixed(3),
          radar: { angle: +rd.angle.toFixed(3), rate: +rd.rate.toFixed(2), threat: +A.tank.radarThreat.toFixed(3) },
          tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}${t.roundVisible ? 'v' : 'x'}:${t.reload}`),
          fx: { apsLaunches: fx.stats.apsLaunches, debrisSpawned: fx.stats.debrisSpawned, blastFrontsSpawned: fx.stats.blastFrontsSpawned },
          threatsLeft: et.threats.length, culled: et.shells,
        };
        // 拦截点空爆：推进特效 0.05 s（破片飞散 + 空爆闪光 + 拦截弹激波前缘），相机俯瞰
        A.fxStep(1 / 240, 12);
        const p = li ? li.pos : [0, 3, 0];
        A.setView(p[0] + 6.5, p[1] + 4.6, p[2] + 6.5, p[0], p[1] + 0.4, p[2]);
        const fx2 = A.fxDebug();
        out.intercept.fxAfter = { debris: fx2.debris, blasts: fx2.blasts, particles: fx2.particles, lastBlast: fx2.lastBlast };
        break;
      }
    }
    out.steps = { launchStep, midStep, intStep };
    return out;
  });
  await waitFrames(1);
  R.steps.apsRender = await page.evaluate(() => { const A = window.__ARK9__; const a = A.aps(); const d = A.fxDebug(); return { intercepted: a.intercepted, launched: a.launched, tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}${t.roundVisible ? 'v' : 'x'}`), lastIntercept: a.last, fx: { apsLaunches: d.stats.apsLaunches, debrisSpawned: d.stats.debrisSpawned, debrisNow: d.debris, blastsNow: d.blasts } }; });
  await shot('v11_08_aps_intercept_burst.png');

  // 发射器近景：回到发射瞬间重放（重置战斗 → forceEnemyFire → 步进到 launch → fxStep 0.03 → 截图）
  R.steps.apsLaunchShot = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.fxClear();
    A.forceEnemyFire();
    const baseL = A.aps().launched;
    let info = null;
    for (let k = 0; k < 600; k++) {
      A.stepSim(1 / 60, 1);
      const a = A.aps();
      if (a.launched > baseL) {
        const side = a.tubes.find((t) => !t.loaded)?.side || 'L';
        const o = A.scene.getObjectByName(`RIG_APS_Launcher_${side}`);
        o.updateWorldMatrix(true, false);
        const e = o.matrixWorld.elements;
        const p = [e[12], e[13], e[14]], f = [e[8], e[9], e[10]];
        A.fxStep(1 / 240, 7);
        A.setView(p[0] - f[0] * 1.05 + f[2] * 1.15, p[1] + 0.4, p[2] - f[2] * 1.05 - f[0] * 1.15, p[0] + f[0] * 0.42, p[1] + 0.06, p[2] + f[2] * 0.42);
        const fx = A.fxDebug();
        info = { step: k, t: +(k / 60).toFixed(3), side, launcherPos: p.map((v) => +v.toFixed(2)), launcherFwd: f.map((v) => +v.toFixed(3)), tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}${t.roundVisible ? 'v' : 'x'}:${t.reload}`), interceptor: a.interceptors.map((it) => ({ age: it.age, pos: it.pos, speed: it.speed })), fx: { apsLaunches: fx.stats.apsLaunches, debrisSpawned: fx.stats.debrisSpawned, debrisNow: fx.debris, blastsNow: fx.blasts, particles: fx.particles }, radar: { rate: +A.radar().rate.toFixed(2), threat: +A.tank.radarThreat.toFixed(3) } };
        break;
      }
    }
    return info;
  });
  await waitFrames(1);
  await shot('v11_06_aps_launcher_closeup.png');

  // 拦截弹飞行中段截图：再次重放，步进到 age ≥ 0.09 s
  R.steps.apsMidShot = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.fxClear();
    A.forceEnemyFire();
    const baseL = A.aps().launched;
    let info = null;
    let sawLaunch = false;
    for (let k = 0; k < 900; k++) {
      A.stepSim(1 / 60, 1);
      const a = A.aps();
      if (!sawLaunch && a.launched > baseL) {
        sawLaunch = true;
        // 发射瞬间的碎屑/闪光已由 apsLaunchFx 创建 → 推进 0.05 s 让碎屑飞出炮口
        A.fxStep(1 / 240, 12);
      }
      if (sawLaunch && a.interceptors.length > 0 && a.interceptors[0].age >= 0.085) {
        const it = a.interceptors[0];
        const itR = A.apsApi().interceptors[0];
        if (!itR) continue;
        const v = itR.vel, p = itR.pos, L = v.length() || 1, dx = v.x / L, dy = v.y / L, dz = v.z / L;
        // 相机在拦截弹左后上方 2.4 m，朝其前方看
        A.setView(p.x - dx * 2.3 - dz * 1.1, p.y + 0.55 - dy * 0.6, p.z - dz * 2.3 + dx * 1.1, p.x + dx * 3.0, p.y + dy * 3.0, p.z + dz * 3.0);
        info = { step: k, age: it.age, pos: it.pos, speed: it.speed, closest: it.closest, target: it.target, plannedT: +itR.plannedT.toFixed(3), radar: { rate: +A.radar().rate.toFixed(2), threat: +A.tank.radarThreat.toFixed(3) }, threat: a.threatLevel, threatShells: A.enemyTanks().threats };
        break;
      }
      if (a.intercepted > 0 || a.interceptors.length === 0 && sawLaunch) { info = { step: k, ended: true, intercepted: a.intercepted, launched: a.launched, misses: a.misses }; break; }
    }
    return info;
  });
  await waitFrames(1);
  await shot('v11_07_aps_interceptor_flight.png');

  // HUD 战况条：拦截后回到默认车后视角
  R.steps.apsHud = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(false);
    A.resetCamera();
    const a = A.aps();
    return { intercepted: a.intercepted, launched: a.launched, misses: a.misses, charge: a.charge, tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}${t.roundVisible ? 'v' : 'x'}`), lastIntercept: a.last, lastSolve: a.lastSolve };
  });
  await waitFrames(2);
  await shot('v11_05_aps_hud.png');

  // ======================= 4. 无人机：舱盖开合 → 活塞弹射（物理加减速） → 展翼 → 倾转 → 巡航 → Echo → 被击落 =======================
  R.steps.drone = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(true);
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.fxClear();
    const before = { pods: A.podsVisible(), caps: A.droneCaps() };
    A.launchDrone();
    const seq = [];
    let capMax = 0, sawHiddenPod = false, t = 0, prevState = '', kAtEject = -1;
    const dt = 1 / 120;
    for (let k = 0; k < 1200; k++) {
      A.droneTick(dt);
      t += dt;
      const st = A.drones();
      const d = st.drones[0];
      if (!d) break;
      const caps = A.droneCaps();
      capMax = Math.max(capMax, ...caps);
      const pods = A.podsVisible();
      if (pods.some((v, i) => v === false && i === d.pod)) sawHiddenPod = true;
      if (d.state !== prevState) {
        if (d.state === 'eject') kAtEject = seq.length;
        seq.push({ t: +t.toFixed(3), state: d.state, h: +d.height.toFixed(3), vy: +d.vy.toFixed(2), thrust: d.thrust, wing: +d.wingOpen.toFixed(2), tilt: +d.tilt.toFixed(2), cap: +d.capOpen.toFixed(2) });
        prevState = d.state;
      } else if (d.state === 'eject' && k % 3 === 0) {
        seq.push({ t: +t.toFixed(3), state: 'eject*', h: +d.height.toFixed(3), vy: +d.vy.toFixed(2), thrust: d.thrust, wing: +d.wingOpen.toFixed(2), tilt: +d.tilt.toFixed(2), cap: +d.capOpen.toFixed(2) });
      }
      if (d.state === 'cruise' && t > 1.0) break;
    }
    const st = A.drones();
    return { before, capMax: +capMax.toFixed(3), sawHiddenPod, after: { active: st.active, podsFree: st.podsFree, cruising: st.cruising }, seq: seq.slice(0, 60), end: st.drones[0], kAtEject };
  });

  // 分阶段截图（独立重放，保证每张图处于精确阶段）
  R.steps.droneCap = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.launchDrone();
    let guard = 0;
    while (A.drones().drones[0].state === 'cap' && A.droneCaps()[0] < 0.62 && guard++ < 100) A.droneTick(1 / 120);
    const d = A.drones().drones[0];
    const p = d.pos;
    A.setView(p[0] + 1.9, p[1] + 0.85, p[2] - 2.1, p[0], p[1] + 0.06, p[2]);
    return { state: d.state, cap: d.capOpen, caps: A.droneCaps(), pods: A.podsVisible() };
  });
  await waitFrames(1);
  await shot('v11_09_drone_cap_opening.png');

  R.steps.droneEject = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.launchDrone();
    let guard = 0;
    while (A.drones().drones[0].state === 'cap' && guard++ < 200) A.droneTick(1 / 240);
    // 弹射自由段：推进到出管后 ~0.035 s（活塞推杆高速上行中）
    for (let i = 0; i < 8; i++) A.droneTick(1 / 240);
    const d = A.drones().drones[0];
    const p = d.pos;
    A.setView(p[0] + 2.1, p[1] + 0.35, p[2] - 1.9, p[0], p[1] - 0.25, p[2]);
    return { state: d.state, t: d.t, h: d.height, vy: d.vy, thrust: d.thrust, cap: d.capOpen, caps: A.droneCaps(), pods: A.podsVisible() };
  });
  await waitFrames(1);
  await shot('v11_10_drone_piston_eject.png');

  R.steps.droneApex = await page.evaluate(() => {
    const A = window.__ARK9__;
    let guard = 0;
    let d = A.drones().drones[0];
    while (d.state === 'eject' && guard++ < 1200) { A.droneTick(1 / 120); d = A.drones().drones[0]; }
    // 顶点刚进入 unfold：推进 0.22 s 让机翼展开约一半
    for (let i = 0; i < 26; i++) A.droneTick(1 / 120);
    d = A.drones().drones[0];
    const p = d.pos;
    A.setView(p[0] + 2.2, p[1] + 0.45, p[2] - 2.2, p[0], p[1], p[2]);
    return { state: d.state, t: d.t, wing: d.wingOpen, h: d.height, vy: d.vy, vExit: d.vExit, apexH: d.apexH, apexT: d.apexT, cap: d.capOpen, caps: A.droneCaps() };
  });
  await waitFrames(1);
  await shot('v11_11_drone_apex_unfold.png');

  R.steps.droneCruise = await page.evaluate(() => {
    const A = window.__ARK9__;
    let guard = 0;
    while (A.drones().drones[0].state !== 'cruise' && guard++ < 1200) A.droneTick(1 / 120);
    A.droneTick(6.5);
    const st = A.drones();
    const d = st.drones[0];
    A.freeCam(false);
    A.resetCamera();
    return { state: d.state, cruising: st.cruising, active: st.active, podsFree: st.podsFree, h: d.height, r: d.orbitR, bank: d.bank, tilt: d.tilt, wing: d.wingOpen, cap: d.capOpen, caps: A.droneCaps(), pos: d.pos, echoes: st.echoes };
  });
  await waitFrames(2);
  await shot('v11_12_drone_cruise_around_tank.png');

  // Echo 扫描：世界扩散环 + 小地图点亮
  R.steps.echoShot = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(true);
    // 让 3×3 步兵从 210–360 m 推进到交战距离（~30–45 s 确定性模拟）：雷达扫掠点亮 + Echo 点亮才有实际目标
    let simT = 0, near = null;
    for (let i = 0; i < 170; i++) {
      A.stepSim(1 / 60, 30);
      simT += 0.5;
      const d = A.drones().drones[0];
      if (!d) break;
      const sl = A.soldiers().list.filter((s) => s.state !== 'dead');
      const cand = sl.map((s) => ({ id: s.id, dist: +s.dist.toFixed(1), dDrone: +Math.hypot(s.pos[0] - d.pos[0], s.pos[2] - d.pos[2]).toFixed(1) })).sort((a, b) => a.dDrone - b.dDrone)[0];
      if (cand && cand.dDrone <= 98) { near = { ...cand, simT }; break; }
    }
    const pod = A.requestEcho();
    A.droneTick(0.42); // 环半径 ~0.42/1.6 → 扩散中
    const e = A.echo();
    const d = A.drones().drones[0];
    const tp = A.tank.root.position;
    A.setView(tp.x + 9, tp.y + 16.5, tp.z - 25, tp.x, tp.y + 1.5, tp.z);
    return { pod, simT, near, echo: e ? { center: e.center, radius: e.radius, terrain: e.terrain, objects: e.objects, units: e.units.length, unitList: e.units.slice(0, 9), at: e.at } : null, drones: { cruising: A.drones().cruising, echoes: A.drones().echoes, h: d.height, r: d.orbitR }, mm: A.minimap() };
  });
  await waitFrames(2);
  await shot('v11_13_echo_scan_desert.png');

  // 被击落：damageDrone(999) → down → 自由下坠 3.2 s → 触地；其余弹射管仍可用，不允许复飞
  R.steps.droneDown = await page.evaluate(() => {
    const A = window.__ARK9__;
    const api = A.dronesApi();
    const before = A.drones();
    // 先再放飞一架（pod 1）作为对照：pod0 被击落后 pod1 应保持巡航
    A.launchDrone();
    let g = 0;
    while (A.drones().drones[1] && A.drones().drones[1].state !== 'cruise' && g++ < 1200) A.droneTick(1 / 120);
    A.droneTick(1.0);
    const two = A.drones().drones.map((d) => ({ pod: d.pod, state: d.state, h: d.height }));
    const d0 = A.drones().drones.find((d) => d.pod === 0);
    const hitPos = d0 ? d0.pos : null;
    api.damageDrone(0, 999);
    const afterHit = A.drones();
    // 逐帧记录下坠轨迹（每 0.1 s）
    const fall = [];
    for (let k = 0; k < 40; k++) {
      A.droneTick(0.1);
      const dd = A.drones().drones.find((d) => d.pod === 0);
      if (k % 3 === 0) fall.push(dd ? { t: +((k + 1) * 0.1).toFixed(1), state: dd.state, y: +dd.pos[1].toFixed(2), vy: dd.vy, hp: dd.hp } : { t: +((k + 1) * 0.1).toFixed(1), state: 'gone' });
    }
    const afterFall = A.drones();
    return {
      before: { active: before.active, cruising: before.cruising, podsFree: before.podsFree },
      two, hitPos,
      afterHit: { downed: afterHit.downed, active: afterHit.active, podsFree: afterHit.podsFree, states: afterHit.drones.map((d) => `${d.pod}:${d.state}`) },
      fall,
      afterFall: { downed: afterFall.downed, active: afterFall.active, cruising: afterFall.cruising, podsFree: afterFall.podsFree, states: afterFall.drones.map((d) => `${d.pod}:${d.state}:hp${d.hp}`), pods: A.podsVisible() },
    };
  });

  // ======================= 5. 转向灯（左前翼子板琥珀灯点亮） =======================
  R.steps.signalShot = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.signal('left');
    let g = 0;
    while (!A.tank.getSignalDebug().lit && g++ < 80) A.stepSim(1 / 60, 1);
    const sg = A.tank.getSignalDebug();
    const tp = A.tank.root.position, yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = Math.cos(yaw), lz = -Math.sin(yaw);
    // 左前转向灯（车体局部 (1.03, 1.515, 3.2)）→ 世界坐标
    const L = [tp.x + lx * 1.03 + fx * 3.2, tp.y + 1.515, tp.z + lz * 1.03 + fz * 3.2];
    A.setView(L[0] + lx * 0.95 + fx * 1.35, L[1] + 0.42, L[2] + lz * 0.95 + fz * 1.35, L[0] + fx * 0.15, L[1] - 0.08, L[2] + fz * 0.15);
    return { signal: sg, lampWorld: L.map((v) => +v.toFixed(2)) };
  });
  await waitFrames(1);
  R.steps.signalRender = await page.evaluate(() => {
    const A = window.__ARK9__;
    // 统计点亮的灯罩材质数（FX_SignalLamp 颜色非熄灭色）
    let lit = 0, total = 0;
    A.scene.traverse((o) => {
      if (o.isMesh && o.material && o.material.name === 'FX_SignalLamp') { total++; if (o.material.color.getHex() !== 0x3a2410) lit++; }
    });
    return { ...A.signal(), litMeshes: lit, totalLamps: total, hudSignal: document.getElementById('val-signal')?.textContent };
  });
  await shot('v11_14_signal_left_lamp.png');
  R.steps.signalModes = await page.evaluate(() => {
    const A = window.__ARK9__;
    const a = A.signal('left'); // 同向再按 → 关闭
    const b = A.signal('right');
    let g = 0;
    while (!A.tank.getSignalDebug().lit && g++ < 80) A.stepSim(1 / 60, 1);
    const r = { sameAgain: a.mode, right: b.mode, rightLit: A.tank.getSignalDebug().lit };
    const c = A.signal('right');
    r.off = c.mode;
    r.offLit = A.tank.getSignalDebug().lit;
    return r;
  });

  // ======================= 6. 履带轨迹：沙漠（sand 档案） =======================
  R.steps.trackSand = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.stepSim(1 / 60, 100, { throttle: 1, steer: 0 });
    A.stepSim(1 / 60, 150, { throttle: 1, steer: 1 });
    A.stepSim(1 / 60, 60, { throttle: 1, steer: 0 });
    const tm = A.trackMarks();
    const st = A.state();
    const p = A.tank.root.position, yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    A.setView(p.x - fx * 11 + rx * 4.2, p.y + 5.0, p.z - fz * 11 + rz * 4.2, p.x - fx * 5.5, p.y + 0.1, p.z - fz * 5.5);
    return { tm, level: A.level().current, speed: st.speed, yaw: +st.yaw.toFixed(3), pos: p.toArray().map((v) => +v.toFixed(2)) };
  });
  await waitFrames(1);
  await shot('v11_15_track_sand_curve.png');

  // ======================= 7. 切到试炼场（混凝土档案）：履带档案 / 地表分类 / 光照回退 / 体积雾参数 / 小地图清空 =======================
  R.steps.switchTrial = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('trial', { silent: true, reset: true, persist: false });
    return { level: A.level().current, theme: A.level().theme, lighting: A.lightingInfo(), volFog: A.volFog(), mm: A.minimap(), drones: { active: A.drones().active, podsFree: A.drones().podsFree }, aps: { launched: A.aps().launched, intercepted: A.aps().intercepted, tubes: A.aps().tubes.map((t) => t.loaded) }, signal: A.signal(), caps: A.droneCaps() };
  });
  await waitFrames(1);
  R.steps.trackTrial = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.stepSim(1 / 60, 100, { throttle: 1, steer: 0 });
    A.stepSim(1 / 60, 120, { throttle: 1, steer: -1 });
    A.stepSim(1 / 60, 50, { throttle: 1, steer: 0 });
    const tm = A.trackMarks();
    const p = A.tank.root.position, yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    A.setView(p.x - fx * 10 + rx * 4.0, p.y + 4.6, p.z - fz * 10 + rz * 4.0, p.x - fx * 5.0, p.y + 0.1, p.z - fz * 5.0);
    return { tm, level: A.level().current, mm: A.minimap() };
  });
  await waitFrames(1);
  await shot('v11_16_track_trial_concrete.png');

  // ======================= 8. 画质细分实测（沙漠 · 固定机位） =======================
  await page.evaluate(() => { const A = window.__ARK9__; A.setLevel('desert', { silent: true, reset: true, persist: false }); A.fxClear(); });
  await waitFrames(1);
  const setFixedView = () => page.evaluate(() => {
    const A = window.__ARK9__;
    const p = A.tank.root.position, yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    A.setView(p.x - fx * 15 + fz * 3.5, p.y + 5.5, p.z - fz * 15 - fx * 3.5, p.x + fx * 26, p.y + 2.6, p.z + fz * 26);
  });
  R.steps.qualitySteps = [];
  const qCase = async (label, patch, file) => {
    const snap = await page.evaluate((pt) => {
      const A = window.__ARK9__;
      if (pt && pt.presetOnly) A.preset(pt.presetOnly);
      else A.setQuality(pt);
      const q = A.quality(), li = A.lightingInfo(), vf = A.volFog();
      return { preset: q.preset, dpr: q.dpr, shadows: q.shadows, shadowMapSize: q.shadowMapSize, shadowFilter: q.shadowFilter, lighting: q.lighting, volFog: q.volFog, volumetricTier: vf.quality, volumetricEnabled: vf.enabled, uniformDensity: vf.uniformDensity, aa: q.aa, msaa: q.msaa, fxaaEnabled: q.fxaaEnabled, envSource: li.envSource, envIntensity: li.envIntensity, fill: li.fillVisible, rim: li.rimVisible, unitShadows: li.enemyTankShadows, aniso: q.effectiveAnisotropy, bloom: q.bloomEnabled, heat: q.heatEnabled, fx: q.fxDensityApplied, resolution: q.resolution };
    }, patch);
    await setFixedView();
    await waitFrames(2);
    if (file) await shot(file);
    R.steps.qualitySteps.push({ label, ...snap });
    return snap;
  };
  await qCase('高（默认）2048 soft + 天空IBL + 体积雾2 + FXAA', { preset: 'high', dpr: 1, shadows: 2048, shadowFilter: 'soft', lighting: 2, volFog: 2, aa: 1, bloom: true, heat: true, fxDensity: 1, anisotropy: 8 }, 'v11_17_q_high_volfog.png');
  await qCase('体积雾 关', { preset: 'custom', volFog: 0 }, 'v11_18_q_volfog_off.png');
  await qCase('体积雾 1（仅高度雾）', { preset: 'custom', volFog: 1 }, null);
  await qCase('光照 0（无 IBL/补光/轮廓光/单位投影）', { preset: 'custom', volFog: 2, lighting: 0 }, 'v11_19_q_lighting0.png');
  await qCase('光照 1（Room IBL + 补光）', { preset: 'custom', lighting: 1 }, null);
  await qCase('光照 2（天空 IBL + 轮廓光 + 单位投影）', { preset: 'custom', lighting: 2 }, null);
  await qCase('阴影 VSM 方差阴影', { preset: 'custom', shadowFilter: 'vsm' }, 'v11_20_q_shadow_vsm.png');
  await qCase('阴影 PCF 锐利 + 4096', { preset: 'custom', shadowFilter: 'pcf', shadows: 4096 }, null);
  await qCase('抗锯齿 MSAA 4× + FXAA', { preset: 'custom', shadowFilter: 'soft', shadows: 2048, aa: 3 }, 'v11_21_q_msaa4.png');
  await qCase('抗锯齿 MSAA 4×（无 FXAA）', { preset: 'custom', aa: 2 }, null);
  await qCase('抗锯齿 关', { preset: 'custom', aa: 0 }, null);
  await qCase('贴图各向异性 16× + AA 3', { preset: 'custom', aa: 3, anisotropy: 16 }, null);
  await qCase('低预设（阴影关 + 低DPR + 无泛光/热浪 + 各向异性 2 + 粒子 0.5）', { presetOnly: 'low' }, 'v11_22_q_low_preset.png');
  R.steps.errorsAfterQuality = R.errors.slice();

  // 恢复默认 high
  R.steps.restore = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.preset('high');
    A.freeCam(false);
    return { quality: A.quality().preset, lighting: A.lightingInfo(), volFog: A.volFog() };
  });
  await waitFrames(2);
  R.perf = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { fps: p.fps, frameMs: p.frameMs, dpr: p.dpr, calls: p.calls, triangles: p.triangles, programs: p.programs, meshes: p.meshes, visibleMeshes: p.visibleMeshes, skinned: p.skinned, geometries: p.geometries, textures: p.textures, autoAdjust: p.autoAdjust }; });
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1800));
}
R.elapsedMs = Date.now() - (R._t0 || Date.now());
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v11.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ errors: R.errors.slice(0, 6), bootMs: R.bootMs, shotMs: R.shotMs, steps: Object.keys(R.steps) }));
await browser.close();