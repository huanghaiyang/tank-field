// v11 重拍脚本：修正全量探针里因相机落入激波球内/时序串扰导致的过曝或错位截图
//  · v11_02_level_panel.png    —— 预解码两张缩略图后再开面板
//  · v11_04 / v11_04b          —— 主炮炮口激波近景（t=0.00625 s / t=0.029 s）
//  · v11_06 / v11_06b          —— APS 发射器近景（发射瞬间 t≈0.004 s 激波 R≈1.9 m，机位 4.3 m；0.3 s 后空管+碎屑烟）
//  · v11_07_aps_interceptor_flight.png —— 全新一轮拦截：拦截弹 age≈0.085 s 飞行中（相机跟在其侧后 3.4 m）
//  · v11_08_aps_intercept_burst.png    —— 同一轮拦截空爆后 0.021 s（激波前缘 R≈7.3 m，机位 22 m）
//  · v11_09 / v11_10           —— 舱盖开启 62% / 活塞弹射出管 0.04 s（换到背光侧，避开太阳镜面反光）
//  · v11_12_drone_cruise_around_tank.png —— 无人机巡航：相机同时框住坦克与空中的无人机
//  · v11_14_signal_left_lamp.png       —— 左转向灯点亮（机位拉远到 4.5 m）
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const R = { errors: [] };
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 810 } })).newPage();
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => R.errors.push(String(e && e.message || e)));
const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n) { const f0 = await frames(); const t0 = Date.now(); while (Date.now() - t0 < 240000) { if ((await frames()) >= f0 + n) return; await new Promise((r) => setTimeout(r, 300)); } }
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 }); console.log('shot ' + name + ' @ ' + new Date().toTimeString().slice(0, 8)); };

try {
  await page.goto('http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(true); A.freeCam(true); });
  await waitFrames(1);

  // ---------- 1. 关卡选择面板（先预解码缩略图） ----------
  R.level = await page.evaluate(async () => {
    const A = window.__ARK9__;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const pre = [];
    for (const src of ['./levels/desert/thumb_desert.jpg', './levels/desert/thumb_trial.jpg']) {
      pre.push(await new Promise((res) => { const im = new Image(); im.onload = () => { if (im.decode) im.decode().then(() => res({ src, ok: true }), () => res({ src, ok: true })); else res({ src, ok: true }); }; im.onerror = () => res({ src, ok: false }); im.src = src; }));
    }
    A.openLevel(true);
    await wait(600);
    const imgs = [...document.querySelectorAll('.level-thumb')].map((e) => getComputedStyle(e).backgroundImage);
    const open = !document.getElementById('level-panel').classList.contains('hidden');
    return { pre, open, imgs };
  });
  await waitFrames(2);
  await shot('v11_02_level_panel.png');
  await page.evaluate(() => window.__ARK9__.openLevel(false));

  // ---------- 2. 主炮炮口激波近景 A：t = 0.00625 s（前缘 R≈2.7 m，机位 6.8 m） ----------
  R.muzzleA = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear(); A.fire(); A.fxStep(1 / 480, 3);
    const b = A.brake(); const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 5.6 + f[0] * 3.2, c[1] + 2.0, c[2] + l[2] * 5.6 + f[2] * 3.2, c[0] + f[0] * 1.2, c[1] + 0.15, c[2] + f[2] * 1.2);
    const d = A.fxDebug();
    return { blasts: d.blasts, lastBlast: d.lastBlast, shockRings: d.shockRings, cones: d.cones, particles: d.particles, stats: d.stats };
  });
  await waitFrames(1);
  await shot('v11_04_muzzle_blast_closeup.png');

  // ---------- 3. 主炮炮口激波近景 B：t = 0.029 s（前缘 R≈8.8 m，机位 12.8 m） ----------
  R.muzzleB = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear(); A.fire(); A.fxStep(1 / 480, 14);
    const b = A.brake(); const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 10.5 + f[0] * 6.5, c[1] + 3.6, c[2] + l[2] * 10.5 + f[2] * 6.5, c[0] + f[0] * 2.0, c[1] + 0.2, c[2] + f[2] * 2.0);
    const d = A.fxDebug();
    return { blasts: d.blasts, lastBlast: d.lastBlast, shockRings: d.shockRings, cones: d.cones, particles: d.particles, stats: d.stats };
  });
  await waitFrames(1);
  await shot('v11_04b_muzzle_blast_mid.png');

  // ---------- 4. APS 发射器近景（发射瞬间 t≈0.0042 s，机位 4.3 m 位于激波球外） ----------
  R.apsLaunch = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear();
    A.forceEnemyFire();
    const series = A.blastSeries(1.6e5, [0.002, 0.00417, 0.006, 0.01, 0.02, 0.03]);
    let info = null;
    for (let k = 0; k < 720; k++) {
      A.stepSim(1 / 60, 1);
      const a = A.aps();
      if (a.launched > 0) {
        const side = a.tubes.find((t) => !t.loaded)?.side || 'L';
        const o = A.scene.getObjectByName(`RIG_APS_Launcher_${side}`);
        o.updateWorldMatrix(true, false);
        const e = o.matrixWorld.elements;
        const p = [e[12], e[13], e[14]], f = [e[8], e[9], e[10]];
        A.fxStep(1 / 480, 2);
        A.setView(p[0] - f[0] * 3.2 + f[2] * 2.6, p[1] + 1.25, p[2] - f[2] * 3.2 - f[0] * 2.6, p[0] + f[0] * 0.6, p[1] + 0.02, p[2] + f[2] * 0.6);
        const fx = A.fxDebug();
        info = { step: k, side, series, launcherPos: p.map((v) => +v.toFixed(2)), launcherFwd: f.map((v) => +v.toFixed(3)), tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}:${t.roundVisible ? 'v' : 'x'}`), interceptor: a.interceptors.map((it) => ({ age: +it.age.toFixed(3), pos: it.pos, speed: it.speed })), fx: { debris: fx.debris, blasts: fx.blasts, particles: fx.particles, lastBlast: fx.lastBlast } };
        break;
      }
    }
    return info;
  });
  await waitFrames(1);
  await shot('v11_06_aps_launcher_closeup.png');

  // ---------- 5. 同一轮 0.3 s 后：空管（R 管 RELOAD）+ 碎屑 + 余烟近景 ----------
  R.apsEmpty = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.fxStep(1 / 480, 144); // +0.30 s
    const a = A.aps();
    const side = a.tubes.find((t) => !t.loaded)?.side || 'L';
    const o = A.scene.getObjectByName(`RIG_APS_Launcher_${side}`);
    o.updateWorldMatrix(true, false);
    const e = o.matrixWorld.elements;
    const p = [e[12], e[13], e[14]], f = [e[8], e[9], e[10]];
    A.setView(p[0] - f[0] * 2.4 + f[2] * 1.9, p[1] + 0.9, p[2] - f[2] * 2.4 - f[0] * 1.9, p[0] + f[0] * 0.3, p[1] + 0.05, p[2] + f[2] * 0.3);
    const fx = A.fxDebug();
    return { age: a.interceptors[0] ? +a.interceptors[0].age.toFixed(3) : null, tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}:${t.roundVisible ? 'v' : 'x'}:${t.reload}`), fx: { debris: fx.debris, blasts: fx.blasts, particles: fx.particles, shockRings: fx.shockRings } };
  });
  await waitFrames(1);
  await shot('v11_06b_aps_launcher_after_shot.png');

  // ---------- 6. 拦截弹飞行中（全新一轮：reset → forceEnemyFire → 1/120 s 步进到 age ≥ 0.085） ----------
  R.interceptor = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear();
    A.forceEnemyFire();
    const rd0 = A.radar();
    let info = null;
    for (let k = 0; k < 900; k++) {
      A.stepSim(1 / 240, 2); // 1/120 s
      const a = A.aps();
      const rd = A.radar();
      if (a.interceptors.length > 0 && a.interceptors[0].age >= 0.085) {
        const it = a.interceptors[0];
        const itR = A.apsApi().interceptors[0];
        const v = itR.vel, p = itR.pos, L = v.length() || 1, dx = v.x / L, dy = v.y / L, dz = v.z / L;
        // 相机：拦截弹左后上方 3.4 m（−v̂·3.2 + 侧向 1.2 + 上 0.5），朝速度前方看
        A.setView(p.x - dx * 3.2 + dz * 1.2, p.y + 0.55 - dy * 3.2, p.z - dz * 3.2 - dx * 1.2, p.x + dx * 6.0, p.y + dy * 6.0, p.z + dz * 6.0);
        info = { k, simT: +(k / 120).toFixed(3), age: +it.age.toFixed(3), pos: p.toArray().map((n) => +n.toFixed(2)), vel: v.toArray().map((n) => +n.toFixed(1)), speed: +it.speed.toFixed(1), plannedT: +itR.plannedT.toFixed(3), closest: it.closest, radar: { rate0: +rd0.rate.toFixed(2), rate: +rd.rate.toFixed(2), angle: +rd.angle.toFixed(2) }, threat: +A.tank.radarThreat.toFixed(3), threatShells: A.enemyTanks().threats, tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}:${t.roundVisible ? 'v' : 'x'}`), lastSolve: a.lastSolve };
        const fx = A.fxDebug();
        info.fx = { debris: fx.debris, blasts: fx.blasts, particles: fx.particles };
        break;
      }
      if (a.launched === 0 && a.interceptors.length === 0 && k > 600) break;
    }
    return info;
  });
  await waitFrames(1);
  await shot('v11_07_aps_interceptor_flight.png');

  // ---------- 7. 同一轮拦截空爆：步进到 intercepted=1 → fxStep 0.0208 s → 机位 22 m ----------
  R.intercept = await page.evaluate(() => {
    const A = window.__ARK9__;
    const a0 = A.aps();
    const baseI = a0.intercepted;
    let li = null, hit = false;
    for (let k = 0; k < 600; k++) {
      A.stepSim(1 / 240, 2);
      const a = A.aps();
      if (a.intercepted > baseI) { li = a.last; hit = true; A.fxStep(1 / 480, 10); break; }
      if (a.interceptors.length === 0) break;
    }
    const a = A.aps();
    const tp = A.tank.root.position;
    const out = { hit, intercepted: a.intercepted, launched: a.launched, misses: a.misses, last: li, lastMiss: a.lastMiss, tubes: a.tubes.map((t) => `${t.side}${t.idx}:${t.loaded ? 'L' : 'RELOAD'}:${t.roundVisible ? 'v' : 'x'}`), radar: { rate: +A.radar().rate.toFixed(2), threat: +A.tank.radarThreat.toFixed(3) }, series: A.blastSeries(1.6e5, [0.005, 0.01, 0.012, 0.02, 0.021]) };
    if (hit && li) {
      const bp = li.pos;
      const dx = bp[0] - tp.x, dz = bp[2] - tp.z, dl = Math.hypot(dx, dz) || 1;
      const ux = dx / dl, uz = dz / dl; // 车→爆心 水平单位向量；侧向 = (−uz, 0, ux)
      A.setView(bp[0] - ux * 14 - uz * 15, bp[1] + 8.5, bp[2] - uz * 14 + ux * 15, bp[0], bp[1], bp[2]);
      const fx = A.fxDebug();
      out.fx = { debris: fx.debris, blasts: fx.blasts, particles: fx.particles, shockRings: fx.shockRings, lastBlast: fx.lastBlast, stats: { apsLaunches: fx.stats.apsLaunches, debrisSpawned: fx.stats.debrisSpawned, blastFrontsSpawned: fx.stats.blastFrontsSpawned } };
      out.cam = { burst: bp, dist: +Math.hypot(14, 8.5, 15).toFixed(1) };
    }
    return out;
  });
  await waitFrames(2);
  await shot('v11_08_aps_intercept_burst.png');

  // ---------- 8. 无人机舱盖开启 62%（从背光侧拍：右后上方 4.3 m） ----------
  R.droneCap = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.launchDrone();
    let guard = 0;
    while (A.drones().drones[0].state === 'cap' && A.droneCaps()[0] < 0.62 && guard++ < 200) A.droneTick(1 / 120);
    const d = A.drones().drones[0];
    const p = d.pos;
    A.setView(p[0] - 2.7, p[1] + 1.55, p[2] - 2.7, p[0] + 0.15, p[1] + 0.25, p[2] + 0.15);
    return { state: d.state, cap: +d.capOpen.toFixed(3), caps: A.droneCaps(), pods: A.podsVisible(), pos: p };
  });
  await waitFrames(1);
  await shot('v11_09_drone_cap_opening.png');

  // ---------- 9. 活塞弹射出管 0.04 s（右后上方 4.0 m） ----------
  R.droneEject = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.launchDrone();
    let guard = 0;
    while (A.drones().drones[0].state === 'cap' && guard++ < 400) A.droneTick(1 / 240);
    for (let i = 0; i < 10; i++) A.droneTick(1 / 240);
    const d = A.drones().drones[0];
    const p = d.pos;
    A.setView(p[0] - 2.6, p[1] + 0.9, p[2] - 2.7, p[0] + 0.05, p[1] - 0.25, p[2] + 0.05);
    return { state: d.state, t: +d.t.toFixed(3), h: +d.height.toFixed(3), vy: d.vy, thrust: d.thrust, cap: +d.capOpen.toFixed(3), pos: p };
  });
  await waitFrames(1);
  await shot('v11_10_drone_piston_eject.png');

  // ---------- 10. 无人机巡航：相机同时框住坦克与空中的无人机 ----------
  R.droneCruise = await page.evaluate(() => {
    const A = window.__ARK9__;
    let guard = 0;
    while (A.drones().drones[0] && A.drones().drones[0].state !== 'cruise' && guard++ < 1600) A.droneTick(1 / 120);
    A.droneTick(3.2);
    const st = A.drones();
    const d = st.drones[0];
    const tp = A.tank.root.position;
    const dp = d.pos;
    const mx = (tp.x + dp[0]) / 2, mz = (tp.z + dp[2]) / 2, my = tp.y + 3.5;
    let dx = dp[0] - tp.x, dz = dp[2] - tp.z; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    A.setView(mx - dx * 5 - dz * 17, my + 7.5, mz - dz * 5 + dx * 17, mx, my, mz);
    A.freeCam(true);
    return { state: d.state, cruising: st.cruising, wing: +d.wingOpen.toFixed(2), h: +d.height.toFixed(2), r: +d.orbitR.toFixed(1), bank: +d.bank.toFixed(2), tank: [tp.x, tp.y, tp.z].map((n) => +n.toFixed(1)), drone: dp.map((n) => +n.toFixed(1)) };
  });
  await waitFrames(1);
  await shot('v11_12_drone_cruise_around_tank.png');

  // ---------- 11. 左转向灯点亮（机位 4.5 m） ----------
  R.signal = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.signal('left');
    let g = 0;
    while (!A.tank.getSignalDebug().lit && g++ < 80) A.stepSim(1 / 60, 1);
    const sg = A.tank.getSignalDebug();
    const tp = A.tank.root.position, yaw = A.tank.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = Math.cos(yaw), lz = -Math.sin(yaw);
    const L = [tp.x + lx * 1.03 + fx * 3.2, tp.y + 1.515, tp.z + lz * 1.03 + fz * 3.2];
    A.setView(L[0] + lx * 2.2 + fx * 3.4, L[1] + 1.25, L[2] + lz * 2.2 + fz * 3.4, L[0] + fx * 0.1, L[1] - 0.05, L[2] + fz * 0.1);
    return { signal: sg, lampWorld: L.map((v) => +v.toFixed(2)) };
  });
  await waitFrames(1);
  R.signalRender = await page.evaluate(() => {
    const A = window.__ARK9__;
    let lit = 0, total = 0;
    A.scene.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'FX_SignalLamp') { total++; if (o.material.color.getHex() !== 0x3a2410) lit++; } });
    return { ...A.signal(), litMeshes: lit, totalLamps: total, hudSignal: document.getElementById('val-signal')?.textContent };
  });
  await shot('v11_14_signal_left_lamp.png');
} catch (e) { R.errors.push(String(e && e.stack || e).slice(0, 1500)); }
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v11_retake.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify(R).slice(0, 2000));
await browser.close();