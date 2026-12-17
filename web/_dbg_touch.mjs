// 调试：移动端轻点为何没开火 —— 记录 pointer 事件流
import { chromium } from 'playwright-core';
const URL = 'http://127.0.0.1:4188/toy/ark9-prism/index.html';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ARGS });
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => window.__ARK9__ && window.__ARK9__.perf().frames > 4, null, { timeout: 240000 });
await page.evaluate(() => {
  window.__pe = [];
  for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'pointermove', 'touchstart', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click']) {
    window.addEventListener(t, (e) => {
      if (t === 'pointermove' && window.__pe.length > 60) return;
      window.__pe.push({ t, pt: e.pointerType || '', id: e.pointerId ?? -1, x: Math.round(e.clientX || 0), y: Math.round(e.clientY || 0), tgt: (e.target && (e.target.id || e.target.className || e.target.tagName)) + '' });
    }, true);
  }
  window.__pe.push({ t: 'elementAt', tgt: (document.elementFromPoint(560, 150)?.id || document.elementFromPoint(560, 150)?.className || '?') + '' });
});
const cdp = await ctx.newCDPSession(page);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 560, y: 150, id: 2 }] });
await sleep(120);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(1800);
const r = await page.evaluate(() => ({ pe: window.__pe, st: (() => { const s = window.__ARK9__.state(); return { ammo: s.ammo, shots: s.shots, lastShot: s.lastShot, viewDragging: s.viewDragging, pointerInside: s.pointerInside, toast: document.getElementById('toast')?.textContent }; })() }));
console.log(JSON.stringify(r, null, 1));
await browser.close();