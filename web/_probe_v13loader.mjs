// v13b：首屏关键样式内联验证 —— 拦截并中止外部 JS/CSS（模拟冷启动资源尚未到达），在只有 HTML 的状态下截图：
//   有内联 <style id="critical-css"> → 深色载入界面已完整成型；移除内联样式 → 浏览器默认白底无样式的裸 DOM。
//   随后解除拦截并重新加载，确认正常启动完成。
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = 'http://127.0.0.1:4173/index.html?level=desert&fxscale=0.12';
const OUT = 'D:/sgames/blender-work/scifi_tank_ARK9/renders/web_preview';
const LOG = 'D:/sgames/blender-work/scifi_tank_ARK9/web/_probe_v13loader.log';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required'];
const R = { errors: [], steps: {}, shots: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = () => fs.writeFileSync(LOG, JSON.stringify(R, null, 1));

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => R.errors.push('pageerror: ' + String((e && e.message) || e).slice(0, 300)));

try {
  const t0 = Date.now();
  // 1) 外部 JS/CSS 全部中止：页面上只剩 HTML（含内联 critical-css）
  await page.route('**/*.{js,css}', (route) => route.abort());
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await sleep(600);
  R.steps.beforeExternal = await page.evaluate(() => {
    const g = (sel, props) => { const el = document.querySelector(sel); if (!el) return null; const cs = getComputedStyle(el); const o = {}; for (const p of props) o[p] = cs[p]; return o; };
    return {
      htmlLen: document.documentElement.outerHTML.length,
      styleSheets: document.styleSheets.length, // 仅内联 <style>（外部 CSS 未到达）
      externalCssLoaded: [...document.styleSheets].some((s) => s.href),
      scriptsExecuted: typeof window.__ARK9__ !== 'undefined',
      body: g('body', ['backgroundColor', 'color', 'cursor', 'overflow']),
      loading: g('#loading', ['display', 'position', 'zIndex', 'opacity', 'backgroundImage']),
      box: g('.load-box', ['borderTopColor', 'clipPath', 'width', 'backgroundImage']),
      title: g('.load-box h1', ['fontSize', 'color', 'fontWeight']),
      text: g('#load-text', ['color', 'fontFamily']),
      fill: g('#load-fill', ['backgroundImage', 'height']),
      loadingRect: (() => { const r = document.getElementById('loading').getBoundingClientRect(); return [r.width, r.height]; })(),
      boxRect: (() => { const r = document.querySelector('.load-box').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.left), Math.round(r.top)]; })(),
    };
  });
  await page.screenshot({ path: `${OUT}/v13_loading_critical.png`, timeout: 60000 });
  R.shots.push('v13_loading_critical.png');

  // 2) 对照组：临时移除内联关键样式（外部 CSS 仍被中止）→ 白屏 / 无样式裸 DOM
  await page.evaluate(() => { const el = document.getElementById('critical-css'); if (el) el.remove(); });
  await sleep(200);
  R.steps.withoutCritical = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    const l = getComputedStyle(document.getElementById('loading'));
    return { bodyBg: cs.backgroundColor, bodyColor: cs.color, loadingDisplay: l.display, loadingPosition: l.position, styleSheets: document.styleSheets.length };
  });
  await page.screenshot({ path: `${OUT}/v13_loading_nocss.png`, timeout: 60000 });
  R.shots.push('v13_loading_nocss.png');
  flush();

  // 3) 解除拦截并重新加载 → 正常启动完成（外部 CSS 到达、载入层淡出、HUD 可见）
  await page.unroute('**/*.{js,css}');
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf && window.__ARK9__.perf().frames > 2, null, { timeout: 420000 });
  R.bootMs = Date.now() - t0;
  R.steps.afterBoot = await page.evaluate(() => ({
    loadingClass: document.getElementById('loading').className,
    loadingOpacity: getComputedStyle(document.getElementById('loading')).opacity,
    externalCss: [...document.styleSheets].some((s) => /assets\/index-.*\.css/.test(s.href || '')),
    uiVisible: getComputedStyle(document.getElementById('ui')).visibility,
    frames: window.__ARK9__.perf().frames,
  }));
  flush();
} catch (e) {
  R.errors.push('FATAL: ' + String((e && e.stack) || e).slice(0, 800));
}
R.done = true;
flush();
await browser.close().catch(() => {});