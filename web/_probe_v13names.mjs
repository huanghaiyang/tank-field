// v13：读取 three 运行时（GLTFLoader 清洗后）的真实网格节点名，用于修正 LOD1 保留名单
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v13names.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => R.errors.push(String((e && e.message) || e).slice(0, 300)));
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  await page.evaluate(() => window.__ARK9__.freezeSim(true));
  R.names = await page.evaluate(() => {
    const A = window.__ARK9__;
    const scene = A.scene;
    const root = scene.getObjectByName('ARK9_ROOT');
    if (!root) return { err: 'no ARK9_ROOT' };
    const triOf = (g) => (g.index ? g.index.count : (g.getAttribute('position')?.count || 0)) / 3;
    const out = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      // 仅第一辆（模板/玩家）里的
      let p = o; let top = o;
      while (p.parent && p.parent !== root) p = p.parent;
      top = p;
      out.push({ top: top.name, name: o.name, tris: Math.round(triOf(o.geometry)), mat: (Array.isArray(o.material) ? o.material[0] : o.material)?.name });
    });
    const tracks = [];
    for (const c of root.parent.children) {
      if (c.name && c.name.startsWith('ARK9_TRACK')) { tracks.push(c.name); if (tracks.length > 3) break; }
    }
    const parentKids = root.parent.children.filter((c) => !/^(ARK9_TRACK|ARK9_ROOT)/.test(c.name || '')).map((c) => c.name + ':' + c.type);
    // 按 top 聚合
    const byTop = new Map();
    for (const r of out) {
      const cur = byTop.get(r.top) || { tris: 0, meshes: 0, sample: [] };
      cur.tris += r.tris; cur.meshes++;
      if (cur.sample.length < 4) cur.sample.push(r.name + '(' + r.tris + ')');
      byTop.set(r.top, cur);
    }
    return {
      n: out.length,
      tracksSample: tracks,
      parentKids,
      groups: [...byTop.entries()].map(([k, v]) => ({ top: k, tris: v.tris, meshes: v.meshes, sample: v.sample })).sort((a, b) => b.tris - a.tris).slice(0, 70),
      meshNames: out.filter((r) => /^(ARK9_|RIG_)/.test(r.name)).map((r) => `${r.name}|${r.tris}|${r.top}`),
    };
  });
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 800));
}
fs.writeFileSync(LOG, JSON.stringify(R, null, 1));
console.log('done', R.errors.length);
await browser.close();