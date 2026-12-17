// Toy 上架前探针：在 /toy/ark9-prism/ 子路径下验证（1）桌面加载/贴图/减面步兵（2）触屏瞄准/开火/双指视角（3）竖屏提示
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4188/toy/ark9-prism/index.html';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const RESULT = { desktop: {}, mobile: {}, errors: [] };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function attach(page, tag) {
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' || t === 'warning') RESULT.errors.push({ tag, kind: 'console.' + t, text: m.text().slice(0, 400) });
  });
  page.on('pageerror', (e) => RESULT.errors.push({ tag, kind: 'pageerror', text: String(e && e.message || e).slice(0, 400) }));
  page.on('requestfailed', (r) => RESULT.errors.push({ tag, kind: 'requestfailed', text: r.url() + ' ' + (r.failure()?.errorText || '') }));
  page.on('response', (r) => { if (r.status() >= 400) RESULT.errors.push({ tag, kind: 'http' + r.status(), text: r.url() }); });
}

async function waitBoot(page, timeout = 240000) {
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf().frames > 4, null, { timeout });
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });

// ============================ 1. 桌面：1440x810 ============================
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
  const page = await ctx.newPage();
  attach(page, 'desktop');
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await waitBoot(page);
  RESULT.desktop.bootMs = Date.now() - t0;
  await sleep(1200);
  const st = await page.evaluate(() => {
    const A = window.__ARK9__;
    return { state: A.state(), perf: A.perf(), renderInfo: A.renderInfo(), soldiers: A.soldiers(), obstacles: A.obstacles(), textures: A.perf().textures, geometries: A.perf().geometries };
  });
  RESULT.desktop.state = {
    level: st.state.level, desertReady: st.state.desertReady, solverMode: st.state.solverMode, quality: st.state.quality,
    ammo: st.state.ammo, turretYaw: st.state.turretYaw, elev: st.state.elev, indicator: st.state.indicator, aim: st.state.aim,
  };
  RESULT.desktop.perf = st.perf;
  RESULT.desktop.renderInfo = st.renderInfo;
  RESULT.desktop.obstacles = st.obstacles;
  RESULT.desktop.soldiers = { alive: st.soldiers?.alive, total: st.soldiers?.total, list: st.soldiers?.list?.slice(0, 3) };
  await page.screenshot({ path: OUT + '/toy_01_desktop_desert.png' });

  // 减面后步兵近景：冻结模拟，把相机放到第一名存活步兵侧前方
  const s0 = st.soldiers?.list?.find((x) => x.hp > 0) || st.soldiers?.list?.[0];
  if (s0) {
    await page.evaluate(([x, y, z]) => {
      const A = window.__ARK9__;
      A.freezeSim(true); A.freeCam(true);
      A.setView(x + 2.3, y + 1.45, z + 2.3, x, y + 1.0, z);
    }, s0.pos);
    await sleep(3500);
    await page.screenshot({ path: OUT + '/toy_02_soldier_closeup.png' });
    RESULT.desktop.soldierCloseup = { soldier: s0 };
    await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.freezeSim(false); });
  }
  await ctx.close();
} catch (e) { RESULT.errors.push({ tag: 'desktop', kind: 'fatal', text: String(e && e.stack || e).slice(0, 800) }); }

// ============================ 2. 移动端横屏：844x390 @2x 触屏 ============================
try {
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  });
  const page = await ctx.newPage();
  attach(page, 'mobile');
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await waitBoot(page);
  RESULT.mobile.bootMs = Date.now() - t0;
  await sleep(800);
  const cdp = await ctx.newCDPSession(page);
  const S = () => page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { turretYaw: s.turretYaw, elev: s.elev, yaw: s.yaw, ammo: s.ammo, viewDragging: s.viewDragging, pointerInside: s.pointerInside, camera: s.camera, target: s.target, aim: s.aim, indicator: s.indicator, shots: s.shots, lastShot: s.lastShot }; });
  const dist = (s) => Math.hypot(s.camera[0] - s.target[0], s.camera[1] - s.target[1], s.camera[2] - s.target[2]);
  const s0 = await S();
  RESULT.mobile.before = { turretYaw: s0.turretYaw, elev: s0.elev, ammo: s0.ammo, camDist: dist(s0), pointerInside: s0.pointerInside };
  RESULT.mobile.portraitTipLandscape = await page.evaluate(() => getComputedStyle(document.getElementById('rotate-tip')).display);
  RESULT.mobile.layout = await page.evaluate(() => ({
    inner: [window.innerWidth, window.innerHeight], dpr: window.devicePixelRatio,
    telemetry: getComputedStyle(document.querySelector('.telemetry')).display,
    dpadRect: (() => { const r = document.querySelector('.dpad').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; })(),
    barRect: (() => { const r = document.querySelector('.action-bar').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; })(),
    coarse: matchMedia('(pointer: coarse)').matches,
  }));
  await page.screenshot({ path: OUT + '/toy_03_mobile_landscape_before.png' });

  // 2a. 单指按下 + 拖动（画面右侧空白区）：准星跟随、炮塔解算，且视角不旋转（viewDragging=false，相机方位不变）
  const camBefore = s0.camera.slice();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 470, y: 200, id: 1 }] });
  await sleep(2600);
  const s1 = await S();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 590, y: 155, id: 1 }] });
  await sleep(3000);
  const s2 = await S();
  RESULT.mobile.drag = {
    afterDown: { turretYaw: s1.turretYaw, elev: s1.elev, viewDragging: s1.viewDragging, pointerInside: s1.pointerInside, aimKind: s1.aim?.kind, aimYaw: s1.aim?.yaw, aimElev: s1.aim?.elev, pred: s1.indicator ? { impactVisible: s1.indicator.impactVisible, predRange: s1.indicator.predRange } : null },
    afterMove: { turretYaw: s2.turretYaw, elev: s2.elev, viewDragging: s2.viewDragging, aimKind: s2.aim?.kind, aimYaw: s2.aim?.yaw, aimElev: s2.aim?.elev, predRange: s2.indicator?.predRange },
    turretYawDelta: Number((s2.turretYaw - s0.turretYaw).toFixed(2)),
    camMoved: Number(Math.hypot(s2.camera[0] - camBefore[0], s2.camera[1] - camBefore[1], s2.camera[2] - camBefore[2]).toFixed(3)),
    camDistDelta: Number((dist(s2) - dist(s0)).toFixed(3)),
  };
  await page.screenshot({ path: OUT + '/toy_04_mobile_landscape_aim.png' });
  // 松手（拖过 120px → 不应开火），触屏抬起后准星/指示器保留
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(1200);
  const s3 = await S();
  RESULT.mobile.afterDragRelease = { ammo: s3.ammo, shots: s3.shots, pointerInside: s3.pointerInside, viewDragging: s3.viewDragging, predRange: s3.indicator?.predRange };

  // 2b. 轻点：应开火 1 发（touchStart/touchEnd 连续派发；SwiftShader 单帧 ~600ms，不能留间隔）
  const tapX = 560, tapY = 150;
  await page.touchscreen.tap(tapX, tapY);
  await sleep(2500);
  const s4 = await S();
  RESULT.mobile.tapFire = { ammoBefore: s3.ammo, ammoAfter: s4.ammo, shotsBefore: s3.shots, shotsAfter: s4.shots, lastShot: s4.lastShot ? { range: s4.lastShot.range, hit_kind: s4.lastShot.hit_kind, solver: s4.lastShot.solver } : null };

  // 2c. 双指捏合（放大间距 → 缩放视角）：相机距离变化，不触发开火，不移动准星
  const d0 = dist(await S());
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: 180, id: 3 }, { x: 420, y: 180, id: 4 }] });
  await sleep(300);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 240, y: 180, id: 3 }, { x: 480, y: 180, id: 4 }] });
  await sleep(300);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 180, y: 180, id: 3 }, { x: 540, y: 180, id: 4 }] });
  await sleep(1200);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(1500);
  const s5 = await S();
  RESULT.mobile.pinch = { camDistBefore: Number(d0.toFixed(2)), camDistAfter: Number(dist(s5).toFixed(2)), ammoUnchanged: s5.ammo === s4.ammo };

  // 2d. 竖屏提示
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(1500);
  RESULT.mobile.portrait = await page.evaluate(() => ({
    tip: getComputedStyle(document.getElementById('rotate-tip')).display,
    inner: [window.innerWidth, window.innerHeight],
    dpadRect: (() => { const r = document.querySelector('.dpad').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; })(),
    barRect: (() => { const r = document.querySelector('.action-bar').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; })(),
  }));
  await page.screenshot({ path: OUT + '/toy_05_mobile_portrait.png' });
  await ctx.close();
} catch (e) { RESULT.errors.push({ tag: 'mobile', kind: 'fatal', text: String(e && e.stack || e).slice(0, 800) }); }

await browser.close();
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_toy.log', JSON.stringify(RESULT, null, 2));
console.log(JSON.stringify(RESULT, null, 2));