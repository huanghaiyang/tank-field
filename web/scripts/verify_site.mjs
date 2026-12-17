// ARK-9 预览站点自动化验收：无头 Edge + playwright-core（不下载浏览器）
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const shotDir = resolve(here, '../../_shots');
mkdirSync(shotDir, { recursive: true });

const URL = process.env.ARK9_URL || 'http://127.0.0.1:8787/';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(resolve(here, '../../_chrome_profile_pw'), {
  executablePath: EDGE,
  headless: true,
  viewport: { width: 1600, height: 900 },
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--disable-extensions',
  ],
});
const browser = ctx;
const page = ctx.pages()[0] ?? await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));

const state = () => page.evaluate(() => window.__ARK9__.state());
const shot = async (name) => { await page.screenshot({ path: resolve(shotDir, name) }); console.log('SHOT', name); };
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };

console.log('GOTO', URL);
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => !!window.__ARK9__, null, { timeout: 120000 });
await sleep(1200);

const stats = await page.evaluate(() => window.__ARK9__.stats);
console.log('STATS', JSON.stringify({ meshes: stats.meshes, pbr: stats.pbr, special: stats.special, missing: stats.missing }));
const s0 = await state();
console.log('S0', JSON.stringify(s0));
await shot('site_initial.png');

// 1) 前进
await page.keyboard.down('w');
await sleep(1300);
const sFwdMid = await state();
await shot('site_drive.png');
await page.keyboard.up('w');
console.log('FWD', JSON.stringify({ speed: sFwdMid.speed, pos: sFwdMid.pos, odo: sFwdMid.odo }));
await sleep(300);

// 2) 右转（前进中）
await page.keyboard.down('w');
await page.keyboard.down('d');
await sleep(1100);
const sTurn = await state();
await page.keyboard.up('d');
await page.keyboard.up('w');
console.log('TURN', JSON.stringify({ yaw: sTurn.yaw, yaw0: s0.yaw, pos: sTurn.pos }));
await sleep(300);

// 3) 原地左转 + 倒车
await page.keyboard.down('a');
await sleep(900);
await page.keyboard.up('a');
const sPivot = await state();
console.log('PIVOT', JSON.stringify({ yaw: sPivot.yaw, yawRate: sPivot.yawRate }));
await hold('s', 1300);
const sRev = await state();
console.log('REV', JSON.stringify({ speed: sRev.speed, pos: sRev.pos }));
await shot('site_reverse.png');

// 4) 炮塔手动旋转 + 俯仰
await hold('e', 700);
const sTur1 = await state();
await hold('q', 400);
const sTur2 = await state();
await hold('z', 500);
const sEl1 = await state();
await hold('c', 300);
const sEl2 = await state();
console.log('TURRET', JSON.stringify({ e: sTur1.turretYaw, q: sTur2.turretYaw, z: sEl1.elev, c: sEl2.elev }));

// 5) 战斗姿态展开
await page.keyboard.press('x');
await sleep(1900);
const sDep = await state();
console.log('DEPLOY', JSON.stringify({ deploy: sDep.deploy }));
await shot('site_deploy.png');

// 6) 鼠标拖动旋转视角 + 滚轮
const cam0 = (await state()).camera;
await page.mouse.move(800, 520);
await page.mouse.down();
await page.mouse.move(560, 470, { steps: 12 });
await page.mouse.up();
await sleep(400);
await page.mouse.wheel(0, -400);
await sleep(500);
const cam1 = (await state()).camera;
console.log('ORBIT', JSON.stringify({ cam0, cam1 }));
await shot('site_orbit.png');
// 恢复全景视角并瞄准远处地面（背景左前方）再开火
await page.keyboard.press('r');
await sleep(600);
await page.evaluate(() => window.__ARK9__.aimAt(-200, -180));
await sleep(1400);
const before = await state();
console.log('AIM', JSON.stringify({ turretYaw: before.turretYaw, elev: before.elev }));
await page.keyboard.press('Space');
await sleep(260);
await shot('site_fire_flash.png');
await sleep(700);
await shot('site_fire_trail.png');
await sleep(1300);
const after = await state();
console.log('FIRE', JSON.stringify({ ammoBefore: before.ammo, ammoAfter: after.ammo, backendOnline: after.backendOnline, lastShot: after.lastShot }, null, 0));
await shot('site_fire_impact.png');

// 8) 机枪点射
await page.keyboard.press('v');
await sleep(450);
await shot('site_mg.png');

// 9) 装填
await page.keyboard.press('g');
await sleep(2100);
const sReload = await state();
console.log('RELOAD', JSON.stringify({ ammo: sReload.ammo }));

// 10) 屏幕按钮：开火按钮
await page.click('[data-action="fire"]');
await sleep(1500);
const sBtn = await state();
console.log('BTN_FIRE', JSON.stringify({ ammo: sBtn.ammo, shots: sBtn.shots }));
// 方向按钮按住
const box = await page.locator('[data-hold="forward"]').boundingBox();
if (box) {
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(900);
  const sHold = await state();
  await page.mouse.up();
  console.log('BTN_HOLD', JSON.stringify({ speed: sHold.speed }));
}

console.log('ERRORS', errors.length, JSON.stringify(errors.slice(0, 10)));
await browser.close();