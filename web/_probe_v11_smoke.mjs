// v11 冒烟探针：验证 v11 全部新模块在真实浏览器里启动 / 运行无异常，输出关键状态
// 用法：node _probe_v11_smoke.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.2';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], warns: [], steps: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error') R.errors.push('console.error: ' + m.text().slice(0, 400));
  else if (m.type() === 'warning' && R.warns.length < 20) R.warns.push(m.text().slice(0, 200));
});
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 400)));

async function frames() { return page.evaluate(() => window.__ARK9__.perf().frames); }
async function waitFrames(n, timeout = 120000) {
  const f0 = await frames();
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = await frames();
    if (f >= f0 + n) return f - f0;
    await sleep(250);
  }
  return -1;
}

try {
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 300000 });
  R.bootMs = Date.now() - t0;
  await waitFrames(2);
  R.steps.boot = await page.evaluate(() => {
    const A = window.__ARK9__;
    const q = A.quality();
    const i = A.renderInfo();
    return {
      fps: +A.perf().fps.toFixed(2), calls: A.perf().calls, tris: A.perf().triangles,
      quality: { preset: q.preset, dpr: q.dpr, shadows: q.shadows, shadowFilter: q.shadowFilter, lighting: q.lighting, volFog: q.volFog, aa: q.aa, msaa: q.msaa, fxaaEnabled: q.fxaaEnabled, volumetricEnabled: q.volumetricEnabled, envSource: q.envSource, skyEnvReady: q.skyEnvReady },
      lighting: A.lightingInfo(),
      volFog: A.volFog(),
      radar: A.radar(),
      signal: A.signal(),
      minimap: A.minimap(),
      droneCaps: A.droneCaps(),
      level: A.state().level,
    };
  });
  await page.screenshot({ path: `${OUT}/v11_smoke_boot_hud.png` });

  // 打开画质面板截图
  await page.evaluate(() => window.__ARK9__.openQuality(true));
  await sleep(300);
  await page.screenshot({ path: `${OUT}/v11_smoke_quality_panel.png` });
  await page.evaluate(() => window.__ARK9__.openQuality(false));

  // 切到 low 档跑功能测试（SwiftShader 太慢，high 档体积雾 + FXAA 每帧数秒）
  await page.evaluate(() => {
    const A = window.__ARK9__;
    A.setQuality({ preset: 'low', dpr: 0.75, shadows: 0, shadowFilter: 'pcf', lighting: 0, volFog: 0, aa: 0, bloom: false, heat: false, fxDensity: 0.5, anisotropy: 2 });
  });
  await waitFrames(2);
  R.steps.lowQuality = await page.evaluate(() => {
    const A = window.__ARK9__;
    const q = A.quality();
    return { preset: q.preset, dpr: q.dpr, volumetricEnabled: q.volumetricEnabled, env: A.lightingInfo().envSource, fxaa: q.fxaaEnabled, msaa: q.msaa, fps: +A.perf().fps.toFixed(2) };
  });

  // 1) 转向灯
  await page.keyboard.press('KeyJ');
  await waitFrames(2);
  const s1 = await page.evaluate(() => window.__ARK9__.signal());
  await waitFrames(3);
  const s2 = await page.evaluate(() => window.__ARK9__.signal());
  await page.keyboard.press('KeyJ');
  const s3 = await page.evaluate(() => window.__ARK9__.signal());
  R.steps.signal = { on: s1, later: s2, off: s3 };

  // 2) 无人机：舱盖 → 弹射 → 展翼 → 倾转 → 巡航（冻结模拟精确步进）
  R.steps.drone = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    A.launchDrone();
    const seq = [];
    let capOpenMax = 0;
    let sawEjectApex = 0;
    for (let k = 0; k < 400; k++) {
      A.droneTick(0.05);
      const st = A.drones();
      const d = st.drones[0];
      const caps = A.droneCaps();
      capOpenMax = Math.max(capOpenMax, ...caps);
      if (!d) break;
      if (k % 4 === 0 || (seq.length && seq[seq.length - 1].state !== d.state)) {
        seq.push({ t: +(k * 0.05).toFixed(2), state: d.state, h: +d.height.toFixed(2), vy: +d.vy.toFixed(2), wing: +d.wingOpen.toFixed(2), tilt: +d.tilt.toFixed(2), cap: +d.capOpen.toFixed(2) });
      }
      if (d.state === 'cruise' && k > 60) break;
    }
    const st = A.drones();
    return { seq: seq.slice(0, 26), capOpenMax: +capOpenMax.toFixed(3), end: { active: st.active, cruising: st.cruising, state: st.drones[0]?.state, h: st.drones[0]?.height, vExit: st.drones[0]?.vExit, apexH: st.drones[0]?.apexH, apexT: st.drones[0]?.apexT, bank: st.drones[0]?.bank, orbitR: st.drones[0]?.orbitR } };
  });

  // 3) Echo 扫描 + 小地图
  R.steps.echo = await page.evaluate(() => {
    const A = window.__ARK9__;
    const pod = A.requestEcho();
    const e = A.echo();
    const mm = A.minimap();
    return { pod, echo: e ? { center: e.center, radius: e.radius, terrain: e.terrain, objects: e.objects, units: e.units.length, at: e.at } : null, mm: mm ? { frames: mm.frames, contacts: mm.contacts, echoRings: mm.echoRings, echoReveals: mm.echoReveals, sweeps: mm.sweeps } : null };
  });

  // 3b) 把坦克挪到步兵小队附近（冻结模拟下直接改位姿 → syncWorld），验证小地图雷达扫描点亮 + Echo 点亮敌军
  R.steps.near = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.freezeSim(true);
    const list = A.soldiers().list;
    const alive = list.filter((s) => s.state !== 'dead');
    const s0 = alive[0];
    // 站到该步兵西南 38 m 处，车头朝向他
    const tx = s0.pos[0] - 27, tz = s0.pos[2] - 27;
    const gy = A.groundY(tx, tz);
    A.tank.root.position.set(tx, gy, tz);
    A.tank.pos.set(tx, gy, tz);
    A.tank.yaw = Math.atan2(s0.pos[0] - tx, s0.pos[2] - tz);
    A.tank.syncWorld();
    return { soldier: s0, tank: [tx, +gy.toFixed(2), tz] };
  });
  await sleep(2500);
  R.steps.minimapNear = await page.evaluate(() => {
    const A = window.__ARK9__;
    const mm = A.minimap();
    return { frames: mm.frames, contacts: mm.contacts, radarReveals: mm.radarReveals, echoReveals: mm.echoReveals, contactList: mm.contactList.slice(0, 12), sweeps: mm.sweeps };
  });
  R.steps.echoNear = await page.evaluate(() => {
    const A = window.__ARK9__;
    // 冻结状态下推进无人机（巡航绕飞到新坦克位置附近），再手动触发 Echo 扫描
    let pod = -1;
    for (let i = 0; i < 40; i++) {
      A.droneTick(0.25);
      const d = A.drones().drones[0];
      if (d && d.state === 'cruise' && Math.hypot(d.pos[0] - A.tank.pos.x, d.pos[2] - A.tank.pos.z) < 30) break;
    }
    pod = A.requestEcho();
    const e = A.echo();
    const mm = A.minimap();
    return { pod, echo: e ? { center: e.center, radius: e.radius, terrain: e.terrain, objects: e.objects, units: e.units.length, unitList: e.units.slice(0, 10) } : null, mm: { contacts: mm.contacts, echoReveals: mm.echoReveals, echoRings: mm.echoRings, contactList: mm.contactList.slice(0, 14) } };
  });
  await sleep(2500);
  R.steps.minimapAfter = await page.evaluate(() => {
    const A = window.__ARK9__;
    const mm = A.minimap();
    return { frames: mm.frames, contacts: mm.contacts, radarReveals: mm.radarReveals, echoReveals: mm.echoReveals, contactList: mm.contactList.slice(0, 14), sweeps: mm.sweeps };
  });
  await page.screenshot({ path: `${OUT}/v11_smoke_minimap.png` });

  // 4) APS：敌坦开火 → 拦截弹发射 → 拦截
  await page.evaluate(() => window.__ARK9__.freezeSim(false));
  await waitFrames(2);
  R.steps.apsStart = await page.evaluate(() => {
    const A = window.__ARK9__;
    A.forceEnemyFire();
    return { aps: A.aps(), radar: A.radar(), shells: A.enemyTanks().shells };
  });
  // 逐帧轮询 APS 状态（最多 40 帧），记录拦截弹飞行 / 装填 / 拦截成功
  const apsTimeline = [];
  for (let i = 0; i < 40; i++) {
    await waitFrames(1);
    const st = await page.evaluate(() => {
      const A = window.__ARK9__;
      const a = A.aps();
      return { launched: a.launched, intercepted: a.intercepted, misses: a.misses, cooldown: a.cooldown, threat: a.threatLevel, interceptorCount: a.interceptors.length, radar: { rate: +A.radar().rate.toFixed(2), threat: +A.tank.radarThreat?.toFixed?.(2) }, tubes: a.tubes.map((t) => (t.loaded ? 1 : 0) + (t.roundVisible ? 1 : 0)) };
    });
    apsTimeline.push(st);
    if (st.intercepted > 0 && st.interceptorCount === 0) break;
  }
  R.steps.apsAfter = await page.evaluate(() => {
    const A = window.__ARK9__;
    return { aps: A.aps(), radar: A.radar(), fx: (() => { const s = A.fxDebug().stats; return { apsLaunches: s.apsLaunches, debrisSpawned: s.debrisSpawned, blastFrontsSpawned: s.blastFrontsSpawned }; })() };
  });
  R.steps.apsTimeline = apsTimeline.filter((_, i) => i % 2 === 0 || i === apsTimeline.length - 1).slice(0, 22);
  await page.evaluate(() => { window.__ARK9__.freezeSim(true); });
  await page.screenshot({ path: `${OUT}/v11_smoke_aps.png` });
  await page.evaluate(() => { window.__ARK9__.freezeSim(false); });

  // 5) 质检测试后切回 high 并卸载 low 覆盖（不落盘到用户配置也不影响）
  await waitFrames(1);
  R.perf = await page.evaluate(() => { const p = window.__ARK9__.perf(); return { fps: +p.fps.toFixed(2), calls: p.calls, tris: p.triangles }; });
} catch (e) {
  R.errors.push('fatal: ' + String((e && e.stack) || e).slice(0, 1500));
}
fs.writeFileSync('D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v11_smoke.log', JSON.stringify(R, null, 1));
console.log(JSON.stringify({ errors: R.errors.slice(0, 6), bootMs: R.bootMs, steps: Object.keys(R.steps) }));
await browser.close();