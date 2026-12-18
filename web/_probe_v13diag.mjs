// v13 诊断：友军 10 车为何只有第 0 辆切到 LOD1（检查 lod 绑定 / 位置 / 相机距离）
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v13diag.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  await page.evaluate(() => { const A = window.__ARK9__; A.preset('low'); A.freezeSim(true); A.resetCamera(); });
  await sleep(600);
  R.steps.initial = await page.evaluate(() => {
    const A = window.__ARK9__;
    const api = A.friendlyApi();
    const cam = A.state().camera;
    const units = (api.units || []).map((u, i) => {
      const root = u.rig.root;
      const d = u.rig.lodDebug();
      const names = [];
      root.traverse((o) => { if (o.name && /^LOD/.test(o.name)) names.push(o.name + ':' + (o.visible ? 'v' : 'h')); });
      const rp = [root.position.x, root.position.y, root.position.z];
      return {
        i, level: d.level, hasLod: d.hasLod, tris: d.tris,
        pos: [+u.rig.pos.x.toFixed(1), +u.rig.pos.z.toFixed(1)],
        rootPos: rp.map((v) => +v.toFixed(1)),
        dist: +Math.hypot(rp[0] - cam[0], rp[1] - cam[1], rp[2] - cam[2]).toFixed(1),
        lodNames: names.slice(0, 8),
        lod1Found: !!root.getObjectByName('LOD1_ARK9_ROOT'),
        rootName: root.name,
      };
    });
    return { cam, units };
  });
  await page.evaluate(() => { window.__ARK9__.orbit(180, 78, 60); });
  await sleep(1200);
  R.steps.afterOrbit = await page.evaluate(() => {
    const A = window.__ARK9__;
    const cam = A.state().camera;
    const api = A.friendlyApi();
    const d0 = A.lod().friendly;
    const units = (api.units || []).map((u, i) => {
      const d = u.rig.lodDebug();
      const rp = [u.rig.root.position.x, u.rig.root.position.y, u.rig.root.position.z];
      return { i, level: d.level, hasLod: d.hasLod, rootPos: rp.map((v) => +v.toFixed(1)), dist: +Math.hypot(rp[0] - cam[0], rp[1] - cam[1], rp[2] - cam[2]).toFixed(1) };
    });
    return { cam, friendly: d0, units };
  });
  flush();
} catch (e) {
  R.errors.push('FATAL: ' + String((e && e.stack) || e).slice(0, 800));
}
R.done = true;
flush();
await browser.close().catch(() => {});