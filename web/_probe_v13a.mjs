// v13a：验证 LOD 模板 / 远处切换 + 右键炮长镜（相机移到炮塔顶、视线沿炮管、倍率 2–12× 可调、镜内冻结瞄准、退出复位）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v13a.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); else if (m.type() === 'warning' && /LOD|ARK9/.test(m.text())) R.errors.push('warn: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n, timeout = 240000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const f = await frames(); if (f >= f0 + n) return f - f0; await sleep(250); }
  throw new Error('waitFrames timeout');
}
async function snap(name) {
  const t = Date.now();
  await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 });
  R.shots.push({ name, ms: Date.now() - t });
  flush();
}

try {
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  R.bootMs = Date.now() - t0;
  R.lodStats = await page.evaluate(() => window.__ARK9_LOD_STATS__ ?? null);
  flush();

  // 首屏关键样式：检查 critical-css 在 head 内联 + 背景已为深色
  R.criticalCss = await page.evaluate(() => {
    const el = document.getElementById('critical-css');
    const cs = getComputedStyle(document.body);
    return { present: !!el, textLen: el ? el.textContent.length : 0, bodyBg: cs.backgroundColor, loadingZ: getComputedStyle(document.getElementById('loading')).zIndex };
  });

  await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.freeCam(false); A.resetCamera(); });
  await waitFrames(1);

  // ---------- LOD ----------
  // 注意：freezeSim(true) 时帧循环跳过世界更新（friendlyTanks / enemyTanks 的 updateLod 在其中），
  // 因此每次移动相机后用 stepSim(1e-3, 1) 推进 1 个极短模拟步，触发三组 updateLod（确定性、位置几乎不变）
  const lodAt = async (dist, polar = 78) => {
    await page.evaluate(({ d, p }) => { window.__ARK9__.orbit(180, p, d); }, { d: dist, p: polar });
    await page.evaluate(() => window.__ARK9__.stepSim(0.001, 1));
    await waitFrames(1);
    return page.evaluate(() => { const A = window.__ARK9__; const L = A.lod(); const p = A.perf(); let dl = null; try { dl = A.level().desert.lod; } catch (e) { dl = String(e); } return { player: L.player, friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers, tris: L.tris, calls: p.calls, trisTotal: p.tris, desertLod: dl }; });
  };
  R.steps.lodNear60 = await lodAt(60);
  await snap('v13_lod_near60.png');
  R.steps.lodMid140 = await lodAt(140);
  await snap('v13_lod_mid140.png');
  // OrbitControls 的 maxDistance = 170 m，orbit(…, 420) 会被钳到 170 m；真实 420 m 远距用 freeCam + setView 把相机放到编队正后方 420 m
  R.steps.lodFar420 = await page.evaluate(() => {
    const A = window.__ARK9__;
    const gy = A.groundY(0, -380);
    A.freeCam(true);
    A.setView(0, gy + 22, -380, 0, 3, 40);
    A.stepSim(0.001, 1);
    return { camY: +(gy + 22).toFixed(1), groundY: +gy.toFixed(1) };
  });
  R.steps.lodFar420.camY = R.steps.lodFar420.camY;
  await waitFrames(1);
  Object.assign(R.steps.lodFar420, await page.evaluate(() => { const A = window.__ARK9__; const L = A.lod(); const p = A.perf(); let dl = null; try { dl = A.level().desert.lod; } catch (e) { dl = String(e); } return { player: L.player, friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers, tris: L.tris, calls: p.calls, trisTotal: p.tris, desertLod: dl, cam: A.state().camera.map((v) => +v.toFixed(1)) }; }));
  await snap('v13_lod_far420.png');
  await page.evaluate(() => { const A = window.__ARK9__; A.freeCam(false); A.resetCamera(); });
  // 同一默认车后视角：关 LOD（全部 L0）对比 开 LOD（10 辆友军全部 LOD1）
  await page.evaluate(() => window.__ARK9__.setQuality({ lod: false }));
  await page.evaluate(() => window.__ARK9__.stepSim(0.001, 1));
  await waitFrames(1);
  R.steps.lodOffNear = await page.evaluate(() => { const A = window.__ARK9__; const L = A.lod(); const p = A.perf(); return { enabled: L.enabled, friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers, calls: p.calls, trisTotal: p.tris }; });
  await page.evaluate(() => window.__ARK9__.setQuality({ lod: true }));
  await page.evaluate(() => window.__ARK9__.resetCamera());
  await page.evaluate(() => window.__ARK9__.stepSim(0.001, 1));
  await waitFrames(1);
  R.steps.lodOnNear = await page.evaluate(() => { const A = window.__ARK9__; const L = A.lod(); const p = A.perf(); let dl = null; try { dl = A.level().desert.lod; } catch (e) { dl = String(e); } return { enabled: L.enabled, player: L.player, friendly: L.friendly, enemies: L.enemies, soldiers: L.soldiers, calls: p.calls, trisTotal: p.tris, desertLod: dl }; });
  // 画质面板（LOD 项）截图
  await page.evaluate(() => window.__ARK9__.openQuality(true));
  await waitFrames(1);
  await snap('v13_quality_panel_lod.png');
  R.steps.qualityPanel = await page.evaluate(() => { const cb = document.getElementById('q-lod'); const cs = cb ? getComputedStyle(cb) : null; return { open: window.__ARK9__.quality().panelOpen, qlodExists: !!cb, qlodChecked: cb ? cb.checked : null, qlodVisible: cs ? cs.visibility !== 'hidden' && cs.display !== 'none' : false, qlodLabel: cb && cb.closest('label') ? cb.closest('label').textContent.trim().slice(0, 40) : null }; });
  await page.evaluate(() => window.__ARK9__.openQuality(false));
  flush();

  // ---------- 炮长镜 ----------
  await page.evaluate(() => { window.__ARK9__.setHover(760, 330); });
  await waitFrames(2);
  R.steps.before = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { fov: s.fov, cam: s.camera.map((v) => +v.toFixed(3)), target: s.target.map((v) => +v.toFixed(3)), aim: s.aim ? { yawDeg: s.aim.yawDeg, elevDeg: s.aim.elevDeg } : null, scope: A.scope() }; });
  await snap('v13_scope_0_before.png');

  // 进入炮长镜（×4 默认）
  R.steps.enter4 = await page.evaluate(() => { const A = window.__ARK9__; A.setScope(true); return A.scope(); });
  await waitFrames(1);
  R.steps.enter4AfterFrame = await page.evaluate(() => { const A = window.__ARK9__; return { scope: A.scope(), fov: A.state().fov, mag: document.getElementById('scope-mag').textContent, readout: document.getElementById('scope-readout').textContent }; });
  await snap('v13_scope_1_x4.png');

  // 镜内鼠标移动 → 炮管角度不变
  R.steps.frozen = await page.evaluate(async () => {
    const A = window.__ARK9__;
    const a0 = A.state().aim;
    A.setHover(360, 600);
    return { before: a0 ? { yawDeg: a0.yawDeg, elevDeg: a0.elevDeg } : null };
  });
  await waitFrames(1);
  R.steps.frozenAfter = await page.evaluate(() => { const A = window.__ARK9__; const a = A.state().aim; return { after: a ? { yawDeg: a.yawDeg, elevDeg: a.elevDeg } : null, s: A.scope().k, cam: A.scope().camPos, alignDeg: A.scope().alignDeg }; });
  flush();

  // 滚轮调倍率（Playwright 真实滚轮事件）
  await page.mouse.move(720, 405);
  await page.mouse.wheel(0, -120);
  await sleep(100);
  R.steps.wheelUp1 = await page.evaluate(() => window.__ARK9__.scope().zoomTarget);
  await page.mouse.wheel(0, -120);
  await sleep(100);
  await page.mouse.wheel(0, -120);
  await sleep(100);
  R.steps.wheelUp3 = await page.evaluate(() => window.__ARK9__.scope().zoomTarget);
  await waitFrames(1);
  R.steps.at10 = await page.evaluate(() => { const A = window.__ARK9__; return { scope: A.scope(), mag: document.getElementById('scope-mag').textContent, readout: document.getElementById('scope-readout').textContent }; });
  await snap('v13_scope_2_x10.png');

  // 上限 12×：继续滚 → 12，不越界
  await page.mouse.wheel(0, -120);
  await sleep(80);
  await page.mouse.wheel(0, -120);
  await sleep(80);
  await waitFrames(1);
  R.steps.at12 = await page.evaluate(() => { const A = window.__ARK9__; return { scope: A.scope(), mag: document.getElementById('scope-mag').textContent }; });
  await snap('v13_scope_3_x12.png');
  // 下限 2×
  R.steps.clampMin = await page.evaluate(() => { const A = window.__ARK9__; A.setScopeZoom(1); return A.scope().zoomTarget; });
  R.steps.clampMax = await page.evaluate(() => { const A = window.__ARK9__; A.setScopeZoom(99); return A.scope().zoomTarget; });
  R.steps.fovFor = await page.evaluate(() => { const A = window.__ARK9__; const s = A.scope(); return { z2: s.zoomFor(2), z4: s.zoomFor(4), z8: s.zoomFor(8), z12: s.zoomFor(12) }; });

  // 退出 → 复位到入镜前轨道位姿
  R.steps.exit = await page.evaluate(() => { const A = window.__ARK9__; A.setScope(false); return { scope: A.scope(), fov: A.state().fov, cam: A.state().camera.map((v) => +v.toFixed(3)), target: A.state().target.map((v) => +v.toFixed(3)) }; });
  await waitFrames(2);
  R.steps.exitAfter = await page.evaluate(() => { const A = window.__ARK9__; const s = A.state(); return { fov: s.fov, cam: s.camera.map((v) => +v.toFixed(3)), target: s.target.map((v) => +v.toFixed(3)), scope: A.scope(), mag: document.getElementById('scope-mag').textContent }; });
  // 退出后鼠标移动 → 恢复瞄准解算（炮管角度应重新随光标变化）
  await page.evaluate(() => window.__ARK9__.setHover(900, 360));
  await waitFrames(2);
  R.steps.reaim = await page.evaluate(() => { const A = window.__ARK9__; const a = A.state().aim; return { aim: a ? { yawDeg: a.yawDeg, elevDeg: a.elevDeg } : null, viewDragging: A.state().viewDragging }; });
  await snap('v13_scope_4_exit.png');

  // 性能采样（low 预设）
  R.perfLow = await page.evaluate(() => { const A = window.__ARK9__; return { perf: A.perf(), calls: A.perf().calls, tris: A.perf().tris }; });
  flush();
} catch (e) {
  R.errors.push('FATAL: ' + String((e && e.stack) || e).slice(0, 800));
}
R.done = true;
flush();
await browser.close().catch(() => {});