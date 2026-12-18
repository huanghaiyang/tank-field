// v11 重拍 2：关卡面板（CSS 修复后）、无人机巡航（默认车后视角）、炮口激波侧视近/中景、APS 拦截空爆远景
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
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

  // ---------- 1. 关卡选择面板（缩略图 width:100% 修复后） ----------
  R.level = await page.evaluate(async () => {
    const A = window.__ARK9__;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const src of ['./levels/desert/thumb_desert.jpg', './levels/desert/thumb_trial.jpg']) {
      await new Promise((res) => { const im = new Image(); im.onload = () => { if (im.decode) im.decode().then(() => res(1), () => res(1)); else res(1); }; im.onerror = () => res(0); im.src = src; });
    }
    A.openLevel(true);
    await wait(700);
    const th = [...document.querySelectorAll('.level-thumb')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
    return { open: !document.getElementById('level-panel').classList.contains('hidden'), thumbs: th };
  });
  await waitFrames(2);
  await shot('v11_02_level_panel.png');
  await page.evaluate(() => window.__ARK9__.openLevel(false));

  // ---------- 2. 无人机巡航：默认车后视角（HUD「巡航 1 · 脉冲 1」+ 小地图青色菱形） ----------
  R.droneCruise = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.launchDrone();
    let guard = 0;
    while (A.drones().drones[0] && A.drones().drones[0].state !== 'cruise' && guard++ < 1600) A.droneTick(1 / 120);
    A.droneTick(6.5);
    const st = A.drones(); const d = st.drones[0];
    A.freeCam(false); A.resetCamera();
    return { state: d.state, cruising: st.cruising, active: st.active, podsFree: st.podsFree, h: +d.height.toFixed(2), r: +d.orbitR.toFixed(1), bank: +d.bank.toFixed(2), pos: d.pos.map((n) => +n.toFixed(1)), echoes: st.echoes };
  });
  await waitFrames(3);
  await shot('v11_12_drone_cruise_around_tank.png');

  // ---------- 3. 炮口激波侧视近景：t = 0.00625 s（前缘 R≈2.88 m），相机在炮口左侧 13 m、离地 +1.7 m ----------
  R.muzzleSideA = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freeCam(true);
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear(); A.fire(); A.fxStep(1 / 480, 3);
    const b = A.brake(); const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 13 + f[0] * -1.0, c[1] + 1.7, c[2] + l[2] * 13 + f[2] * -1.0, c[0] + f[0] * 1.4, c[1] - 0.1, c[2] + f[2] * 1.4);
    const d = A.fxDebug();
    return { blasts: d.blasts, lastBlast: d.lastBlast, particles: d.particles, cones: d.cones };
  });
  await waitFrames(1);
  await shot('v11_04_muzzle_blast_closeup.png');

  // ---------- 4. 炮口激波侧视中景：t = 0.050 s（前缘 R≈17.9 m；闪光已灭、硝烟与激波环展开），相机在左侧 28 m、+5 m ----------
  R.muzzleSideB = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear(); A.fire(); A.fxStep(1 / 480, 24);
    const b = A.brake(); const c = b.center, f = b.forward, l = b.left;
    A.setView(c[0] + l[0] * 28 - f[0] * 2.0, c[1] + 5.0, c[2] + l[2] * 28 - f[2] * 2.0, c[0] + f[0] * 2.0, c[1] + 0.4, c[2] + f[2] * 2.0);
    const d = A.fxDebug();
    return { blasts: d.blasts, lastBlast: d.lastBlast, particles: d.particles, cones: d.cones, shockRings: d.shockRings, series: A.blastSeries(1.35e6, [0.03, 0.05, 0.06]) };
  });
  await waitFrames(1);
  await shot('v11_04b_muzzle_blast_mid.png');

  // ---------- 5. APS 拦截空爆远景：hit 后 fxStep 0.079 s，机位距爆心 33 m ----------
  R.intercept = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setLevel('desert', { silent: true, reset: true, persist: false });
    A.freeCam(true);
    A.fxClear();
    A.forceEnemyFire();
    let hit = false, li = null, killedAt = -1;
    for (let k = 0; k < 1200; k++) {
      A.stepSim(1 / 240, 2);
      const a = A.aps();
      if (a.intercepted > 0) { hit = true; li = a.last; killedAt = k; break; }
    }
    const a0 = A.aps();
    if (hit) A.fxStep(1 / 480, 38); // 0.0792 s
    const a = A.aps();
    const tp = A.tank.root.position;
    const out = { hit, k: killedAt, intercepted: a.intercepted, launched: a.launched, misses: a.misses, last: li, lastMiss: a.lastMiss, radar: { rate: +A.radar().rate.toFixed(2), threat: +A.tank.radarThreat.toFixed(3) } };
    if (hit && li) {
      const bp = li.pos;
      const dx = bp[0] - tp.x, dz = bp[2] - tp.z, dl = Math.hypot(dx, dz) || 1;
      const ux = dx / dl, uz = dz / dl;
      A.setView(bp[0] - ux * 18 - uz * 22, bp[1] + 12.0, bp[2] - uz * 18 + ux * 22, bp[0], bp[1], bp[2]);
      const fx = A.fxDebug();
      out.fx = { debris: fx.debris, blasts: fx.blasts, particles: fx.particles, shockRings: fx.shockRings, lastBlast: fx.lastBlast };
      out.cam = { burst: bp.map((n) => +n.toFixed(1)), dist: +Math.hypot(18, 12, 22).toFixed(1) };
    }
    return out;
  });
  await waitFrames(2);
  await shot('v11_08_aps_intercept_burst.png');
} catch (e) { R.errors.push(String(e && e.stack || e).slice(0, 1500)); }
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v11_retake2.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify(R).slice(0, 1600));
await browser.close();