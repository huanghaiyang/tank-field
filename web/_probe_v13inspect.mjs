// v13 勘察：LOD 生效情况 + 场景三角形/网格分布清单 + 管线基线（供后续优化对比）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v13inspect.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('console', (m) => { if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n, timeout = 280000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const f = await frames(); if (f >= f0 + n) return Date.now() - t0; await sleep(300); }
  throw new Error('waitFrames timeout');
}

try {
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  R.bootMs = Date.now() - t0;
  await page.evaluate(() => window.__ARK9__.preset('low'));
  await page.evaluate(() => { const A = window.__ARK9__; A.freezeSim(true); A.freeCam(false); A.resetCamera(); A.stepSim(1 / 60, 12, { throttle: 0 }); });
  await waitFrames(1);
  R.stats = await page.evaluate(() => window.__ARK9_LOD_STATS__ || null);
  R.lodOn = await page.evaluate(() => window.__ARK9__.lod());
  R.perfOn = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { calls: p.calls, triangles: p.triangles, meshes: p.meshes, visibleMeshes: p.visibleMeshes, programs: p.programs }; });
  flush();

  // 场景清单：按顶层祖先聚合三角形数（仅可见网格）
  R.inventory = await page.evaluate(() => {
    const A = window.__ARK9__;
    const scene = A.scene;
    const root = scene;
    const agg = new Map();
    const triOf = (g) => (g.index ? g.index.count : g.getAttribute('position')?.count || 0) / 3;
    const topName = (o) => {
      let p = o;
      while (p.parent && p.parent !== root) p = p.parent;
      return p.name || p.type;
    };
    scene.updateMatrixWorld(true);
    let total = 0;
    scene.traverseVisible((o) => {
      const m = o;
      if (!m.isMesh) return;
      const inst = m.isInstancedMesh ? m.count : 1;
      const t = triOf(m.geometry) * inst;
      const key = topName(m) + (m.isInstancedMesh ? '[inst]' : '');
      const cur = agg.get(key) || { tris: 0, meshes: 0, cast: 0, inst: 0 };
      cur.tris += t; cur.meshes++; if (m.castShadow) cur.cast++; if (m.isInstancedMesh) cur.inst += m.count;
      agg.set(key, cur);
      total += t;
    });
    const rows = [...agg.entries()].map(([k, v]) => ({ name: k, tris: Math.round(v.tris), meshes: v.meshes, cast: v.cast, inst: v.inst })).sort((a, b) => b.tris - a.tris);
    return { totalVisibleTris: Math.round(total), rows: rows.slice(0, 60) };
  });
  flush();

  // 关闭 LOD 对比（同一机位 / 同一模拟时刻）
  await page.evaluate(() => { window.__ARK9__.setQuality({ lod: false }); window.__ARK9__.stepSim(1 / 60, 4, { throttle: 0 }); });
  await waitFrames(1);
  R.perfLodOff = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { calls: p.calls, triangles: p.triangles, meshes: p.meshes, visibleMeshes: p.visibleMeshes, programs: p.programs }; });
  R.lodOffState = await page.evaluate(() => { const L = window.__ARK9__.lod(); return { enabled: L.enabled, friendly: L.friendly?.levels, enemies: L.enemies?.levels, soldiers: L.soldiers, tris: L.tris }; });
  await page.evaluate(() => { window.__ARK9__.setQuality({ lod: true }); window.__ARK9__.stepSim(1 / 60, 4, { throttle: 0 }); });
  await waitFrames(1);
  R.lodOnState = await page.evaluate(() => { const L = window.__ARK9__.lod(); return { enabled: L.enabled, friendly: L.friendly?.levels, enemies: L.enemies?.levels, soldiers: L.soldiers, tris: L.tris }; });

  // high 预设一帧统计（仅取 renderInfo，不做交互）
  await page.evaluate(() => window.__ARK9__.preset('high'));
  R.waitHighMs = await waitFrames(1);
  R.perfHigh = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { calls: p.calls, triangles: p.triangles, meshes: p.meshes, visibleMeshes: p.visibleMeshes, programs: p.programs, frameMs: p.frameMs }; });
  R.lodHighState = await page.evaluate(() => { const L = window.__ARK9__.lod(); return { friendly: L.friendly?.levels, enemies: L.enemies?.levels, tris: L.tris }; });
  R.elapsedMs = Date.now() - t0;
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1500));
}
flush();
console.log(JSON.stringify({ errors: R.errors.slice(0, 5), bootMs: R.bootMs, elapsedMs: R.elapsedMs, stats: R.stats, perfOn: R.perfOn, perfLodOff: R.perfLodOff, perfHigh: R.perfHigh }).slice(0, 2000));
await browser.close();