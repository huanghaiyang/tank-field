// v13c：同一默认车后视角下 LOD 开/关 的整帧三角形与 draw call 对比（low 直出快路径 + high 完整后期链路）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v13perf.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
const frames = () => page.evaluate(() => window.__ARK9__.perf().frames);
async function waitFrames(n, timeout = 240000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const f = await frames(); if (f >= f0 + n) return f - f0; await sleep(250); }
  throw new Error('waitFrames timeout');
}
const read = () => page.evaluate(() => {
  const A = window.__ARK9__;
  const L = A.lod(); const p = A.perf();
  return { calls: p.calls, triangles: p.triangles, visibleMeshes: p.visibleMeshes, frameMs: p.frameMs, fps: p.fps, friendly: L.friendly.levels, enemies: L.enemies.levels, friendlyTris: L.tris.friendly, enemyTris: L.tris.enemies };
});

try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await waitFrames(1);
  // 1) low + LOD 开（默认车后视角）
  await page.evaluate(() => window.__ARK9__.stepSim(0.001, 1));
  await waitFrames(2);
  R.steps.lowLodOn = await read();
  // 2) low + LOD 关
  await page.evaluate(() => { const A = window.__ARK9__; A.setQuality({ lod: false }); A.stepSim(0.001, 1); });
  await waitFrames(2);
  R.steps.lowLodOff = await read();
  // 3) 恢复 LOD 开
  await page.evaluate(() => { const A = window.__ARK9__; A.setQuality({ lod: true }); A.stepSim(0.001, 1); });
  await waitFrames(2);
  R.steps.lowLodOnAgain = await read();
  // 4) high 预设（体积雾 + Bloom + 热浪 + FXAA → 走 EffectComposer 完整链路）+ LOD 开
  await page.evaluate(() => { const A = window.__ARK9__; A.preset('high'); A.stepSim(0.001, 1); });
  await waitFrames(2);
  R.steps.highLodOn = await read();
  R.steps.highQuality = await page.evaluate(() => { const q = window.__ARK9__.quality(); return { preset: q.preset, volFog: q.volumetricEnabled, bloom: q.bloomEnabled, heat: q.heatEnabled, fxaa: q.fxaaEnabled, msaa: q.msaa, shadows: q.shadowEnabled, dpr: q.pixelRatio }; });
  await page.evaluate(() => { const A = window.__ARK9__; A.setQuality({ lod: false }); A.stepSim(0.001, 1); });
  await waitFrames(2);
  R.steps.highLodOff = await read();
  flush();
} catch (e) {
  R.errors.push('FATAL: ' + String((e && e.stack) || e).slice(0, 800));
}
R.done = true;
flush();
await browser.close().catch(() => {});