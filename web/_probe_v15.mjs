// v15 验收探针：22 项（+1 追加）逐项实测，单实例 SwiftShader Edge，low 预设，截图落盘 renders/web_preview
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4173/index.html';
const URL = `${BASE}?autostart=1&level=desert&fxscale=0.12`;
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v15.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], netErrors: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
page.on('response', (res) => { if (res.status() >= 400) R.netErrors.push(`${res.status()} ${res.url()}`); });
const frames = () => page.evaluate(() => window.__ARK9__?.perf?.().frames ?? 0);
async function waitFrames(n, timeout = 300000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await frames();
    if (f >= f0 + n) return f - f0;
    await sleep(200);
  }
  throw new Error('waitFrames timeout');
}
async function snap(name) {
  const t = Date.now();
  await page.screenshot({ path: `${OUT}/${name}`, timeout: 300000 });
  R.shots.push({ name, ms: Date.now() - t });
  flush();
}
const ev = (fn, arg) => page.evaluate(fn, arg);

try {
  // ===== 启动 =====
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 480000 });
  R.bootMs = Date.now() - t0;
  await ev(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(2);
  flush();

  // ① LOD：低模已丢弃
  R.steps.lod = await ev(() => {
    const A = window.__ARK9__;
    const L = A.lod();
    return { stats: window.__ARK9_LOD_STATS__ ?? null, enabled: L.enabled, template: L.template, player: L.player, soldiers: L.soldiers };
  });
  // ② 音频
  R.steps.audio = await ev(() => window.__ARK9__.audioInfo());
  // ③ 车体碰撞（存活单位才计入；残骸不计）
  R.steps.collision = await ev(() => window.__ARK9__.collisions());
  // ④ 阴影节流
  R.steps.shadow = await ev(() => window.__ARK9__.shadowState());
  // ⑤ 沙尘天气
  R.steps.desert = await ev(() => {
    const d = window.__ARK9__.level();
    return d?.desert?.weather ?? d?.weather ?? null;
  });
  // ⑥ 粒子环 / ⑩ APS 甜甜圈
  await ev(() => { const A = window.__ARK9__; A.fxClear(); A.apsApi()?.debugState?.(); });
  R.steps.fxBefore = await ev(() => window.__ARK9__.fxDebug());
  R.steps.apsDonut = await ev(() => {
    const A = window.__ARK9__;
    const pos = A.camera.position.clone();
    pos.set(A.tank.pos.x, A.tank.pos.y + 2.4, A.tank.pos.z);
    const axis = A.camera.position.clone();
    axis.set(0.35, 0.18, 0.92).normalize();
    // 与 APS onIntercept 相同入口：空心粒子甜甜圈（无中心亮核）
    A.effects.apsDonut(pos, axis);
    A.fxStep(0.05, 5);
    return A.fxDebug();
  });
  // ⑰ 远场体积雾
  R.steps.volFar = await ev(() => window.__ARK9__.volFar());
  // ⑧ Echo + ⑫ 自动转向灯 + ⑲ 可命中
  await ev(() => { const A = window.__ARK9__; A.resetCamera(); A.setHover(720, 405); });
  await waitFrames(2);
  R.steps.echoReady = await ev(() => ({ drone: !!window.__ARK9__.dronesApi(), echo: window.__ARK9__.echo() }));

  // ⑪ 炮长镜：镜外不涂黑
  await ev(() => { window.__ARK9__.setScope(true); window.__ARK9__.setScopeZoom(6); });
  await waitFrames(2);
  R.steps.scope = await ev(() => {
    const A = window.__ARK9__;
    const mask = document.querySelector('.scope-mask');
    const cs = mask ? getComputedStyle(mask) : null;
    return {
      state: A.scope(),
      maskBg: cs ? cs.backgroundImage.slice(0, 220) : null,
      ringW: document.querySelector('.scope-ring') ? getComputedStyle(document.querySelector('.scope-ring')).width : null,
      bodyScope: document.body.classList.contains('scope-on'),
    };
  });
  await snap('v15_scope_full.png');
  await ev(() => window.__ARK9__.setScope(false));
  await waitFrames(1);

  // ⑬ UI 去重 + ⑫ 转向灯按钮移除
  R.steps.ui = await ev(() => ({
    hintChildren: document.querySelectorAll('#hint-bar > span').length,
    hintText: (document.getElementById('hint-bar')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    signalButtons: document.querySelectorAll('[data-action="sig-left"],[data-action="sig-right"]').length,
    actionButtons: document.querySelectorAll('.action-bar [data-action]').length,
  }));
  await snap('v15_hud_final.png');

  // ⑭ 菜单鼠标让位
  R.steps.menuCursor = await ev(() => {
    const A = window.__ARK9__;
    A.toggleQualityPanel ? A.toggleQualityPanel(true) : document.querySelector('[data-action="quality"]')?.click();
    return null;
  });
  await waitFrames(2);
  R.steps.menuCursor = await ev(() => {
    const p = document.getElementById('quality-panel');
    return {
      panelOpen: p ? !p.classList.contains('hidden') : false,
      bodyClass: document.body.classList.contains('ui-cursor'),
      cursor: getComputedStyle(document.body).cursor,
      reticleOpacity: getComputedStyle(document.getElementById('cursor-reticle')).opacity,
    };
  });
  await snap('v15_menu_cursor.png');
  await ev(() => document.querySelector('[data-action="quality"]')?.click());
  await waitFrames(2);
  R.steps.menuCursorClosed = await ev(() => ({ bodyClass: document.body.classList.contains('ui-cursor'), cursor: getComputedStyle(document.body).cursor }));

  // ⑮ 沙丘与风纹 / ⑳ 履带压痕（debug 串 + 地形统计）
  R.steps.terrain = await ev(() => {
    const d = window.__ARK9__.level();
    const info = d?.desert ?? d;
    return { sandDetail: info?.sandDetail ?? null, weather: info?.weather ?? null, mesas: info?.mesas ?? 'n/a', colliders: info?.obstacles ?? null };
  });
  // ⑨ APS 弹舱绑定 / 模型节点
  R.steps.aps = await ev(() => {
    const A = window.__ARK9__;
    const api = A.apsApi();
    const dbg = api?.debugState ? api.debugState() : null;
    return { hasApi: !!api, dbg };
  });
  // ③ AI：让模拟跑 12 s，看敌坦是否真的开火
  await ev(() => { window.__ARK9__.freezeSim(false); });
  const enemyBefore = await ev(() => window.__ARK9__.enemyTanks());
  await ev(() => { const A = window.__ARK9__; for (let i = 0; i < 240; i++) A.stepSim(0.05, 1); });
  await waitFrames(1);
  const enemyAfter = await ev(() => window.__ARK9__.enemyTanks());
  R.steps.aiCombat = {
    before: { alive: enemyBefore?.alive, shots: enemyBefore?.totalShots, states: enemyBefore?.list?.map((t) => t.state) },
    after: { alive: enemyAfter?.alive, shots: enemyAfter?.totalShots, states: enemyAfter?.list?.map((t) => t.state), tactics: enemyAfter?.list?.map((t) => t.tactic) },
  };
  await snap('v15_battle_ai.png');

  // ㉑ 追加：击毁敌坦后碰撞体移除
  R.steps.deadCollider = await ev(() => {
    const A = window.__ARK9__;
    const api = A.enemyTanksApi();
    const before = A.collisions();
    let killed = 0;
    for (let i = 0; i < 4; i++) {
      const rep = A.hitZone('turret', undefined);
      if (rep) killed++;
    }
    // 直接以高伤害命中所有存活敌坦，确保至少有一辆阵亡
    const list = A.enemyTanks()?.list ?? [];
    for (const t of list.slice(0, 6)) {
      for (let k = 0; k < 12; k++) A.hitZone('turret', t.id);
    }
    const after = A.collisions();
    return { before, after, killed, apiHas: !!api, dead: after.deadEnemies };
  });
  await waitFrames(1);
  R.steps.fxAfter = await ev(() => window.__ARK9__.fxDebug());
  R.steps.perf = await ev(() => window.__ARK9__.perf());

  flush();
  R.ok = true;
} catch (e) {
  R.ok = false;
  R.fatal = String((e && e.stack) || e).slice(0, 1200);
  try { await snap('v15_probe_fail.png'); } catch { /* ignore */ }
} finally {
  flush();
  await browser.close();
}
console.log(JSON.stringify({ ok: R.ok, fatal: R.fatal ?? null, errors: R.errors.slice(0, 6), steps: Object.keys(R.steps) }, null, 1));