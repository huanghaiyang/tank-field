import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import { TankRig, type DriveInput } from './tank';
import { Effects } from './effects';
import { Indicators, type BallisticPrediction } from './indicators';
import { applyArk9Materials } from './materials';
import { sound } from './audio';
import { HeatHazePass } from './heatHaze';
import { EnemySoldiers, type Soldier } from './enemy_soldier';
import { EnemyTanks } from './enemy_tanks';
import { ApsSystem } from './aps';
import {
  apiFire,
  apiHealth,
  apiShots,
  apiSpec,
  localFallbackFire,
  type FireSolution,
  type HealthInfo,
  type ShotSummary,
  type Vec3,
  type VehicleSpec,
} from './api';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('scene');
const baseUrl = import.meta.env.BASE_URL || '/';
const urlParams = new URLSearchParams(window.location.search);
const fxTimeScale = Math.max(0.08, Math.min(1, Number.parseFloat(urlParams.get('fxscale') || '1') || 1));
let aimOverride = false;
// 鼠标直接操炮映射：光标横向 ±85% 屏幅 → 炮塔 ±135°；纵向 ±80% 屏幅 → 仰角 +22°…−8°
const MOUSE_YAW_LIMIT = (135 * Math.PI) / 180;
const MOUSE_ELEV_UP = (22 * Math.PI) / 180;
const MOUSE_ELEV_DOWN = (8 * Math.PI) / 180;
// 默认视角：位于车体后方（左侧 2.6 m、高 3.6 m、后 11.5 m）—— 进入场景即从车后向前看
const CAM_BEHIND_OFFSET = new THREE.Vector3(2.6, 3.6, -11.5);
const CAM_TARGET_Y = 1.35;

const loadFill = $('load-fill');
const loadText = $('load-text');
const loadingEl = $('loading');
function setLoad(pct: number, text: string): void {
  loadFill.style.width = `${Math.min(100, pct)}%`;
  loadText.textContent = text;
}

// ---------------------------------------------------------------------------
// 场景 / 渲染器
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080c12);
scene.fog = new THREE.Fog(0x0e141b, 130, 2300);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 8000);
camera.position.copy(CAM_BEHIND_OFFSET);

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, CAM_TARGET_Y, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.minDistance = 4.5;
controls.maxDistance = 170;
controls.minPolarAngle = Math.PI * 0.10;
controls.maxPolarAngle = Math.PI * 0.49;
// 以坦克（controls.target 始终跟随车体）为中心的轨道旋转：右键 / 左键拖动均为旋转，禁用平移舞台
controls.enablePan = false;
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.update();

// 天空穹顶（黄昏冷色渐变 + 地平线暖光）
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    topColor: { value: new THREE.Color(0x04070d) },
    horizonColor: { value: new THREE.Color(0x3b2c25) },
    sunColor: { value: new THREE.Color(0xffb070) },
    sunDir: { value: new THREE.Vector3(0.42, 0.16, 0.89).normalize() },
  },
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vDir = normalize(wp.xyz - cameraPosition);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: `
    uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 sunColor; uniform vec3 sunDir;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y * 1.35 + 0.08, 0.0, 1.0);
      vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
      float s = max(dot(d, normalize(sunDir)), 0.0);
      col += sunColor * (pow(s, 26.0) * 0.6 + pow(s, 3.0) * 0.10);
      gl_FragColor = vec4(col, 1.0);
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(3500, 32, 16), skyMat);
sky.frustumCulled = false;
scene.add(sky);

// 环境反射（用于金属 PBR）
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.035);
scene.environment = envRT.texture;
scene.environmentIntensity = 0.5;
pmrem.dispose();

// 灯光
const hemi = new THREE.HemisphereLight(0x9db9de, 0x2a2520, 0.42);
scene.add(hemi);
const sunOffset = new THREE.Vector3(17, 25, 11);
const sun = new THREE.DirectionalLight(0xfff0da, 1.9);
sun.position.copy(sunOffset);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -15;
sun.shadow.camera.right = 15;
sun.shadow.camera.top = 15;
sun.shadow.camera.bottom = -15;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 80;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
scene.add(sun);
scene.add(sun.target);
const fill = new THREE.DirectionalLight(0x7ea5d8, 0.5);
fill.position.set(-14, 9, -16);
scene.add(fill);
const rimLight = new THREE.DirectionalLight(0xff9a58, 0.35);
rimLight.position.set(-6, 4, 20);
scene.add(rimLight);

// 地面（程序化混凝土 / 沥青板 + 网格线）
function makeGroundTexture(): THREE.CanvasTexture {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2a2f35';
  ctx.fillRect(0, 0, size, size);
  let seed = 987654321;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 90; i++) {
    const x = rnd() * size, y = rnd() * size, r = 40 + rnd() * 180;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const bright = rnd() > 0.5;
    g.addColorStop(0, bright ? 'rgba(120,130,140,0.13)' : 'rgba(5,8,12,0.20)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * size, y = rnd() * size;
    const v = 35 + Math.floor(rnd() * 55);
    ctx.fillStyle = `rgba(${v},${v + 4},${v + 8},${0.10 + rnd() * 0.16})`;
    ctx.fillRect(x, y, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  ctx.strokeStyle = 'rgba(8, 11, 15, 0.55)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 128, 0); ctx.lineTo(i * 128, size); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * 128); ctx.lineTo(size, i * 128); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(150, 180, 205, 0.12)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 128 + 3, 0); ctx.lineTo(i * 128 + 3, size); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * 128 + 3); ctx.lineTo(size, i * 128 + 3); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(6, 8, 11, 0.35)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 26; i++) {
    let x = rnd() * size, y = rnd() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    let a = rnd() * Math.PI * 2;
    for (let k = 0; k < 6; k++) {
      a += (rnd() - 0.5) * 0.9;
      x += Math.cos(a) * (14 + rnd() * 26);
      y += Math.sin(a) * (14 + rnd() * 26);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(64, 64);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

const GROUND_SIZE = 3200;
const groundTex = makeGroundTexture();
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
  new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.93, metalness: 0.04, color: 0xdfe6ee, envMapIntensity: 0.4 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const farGround = new THREE.Mesh(
  new THREE.PlaneGeometry(12000, 12000),
  new THREE.MeshStandardMaterial({ color: 0x0d1116, roughness: 1.0, metalness: 0.0 })
);
farGround.rotation.x = -Math.PI / 2;
farGround.position.y = -0.08;
scene.add(farGround);

// 原点试验场标线（停机环 + 方位刻度）
function addGroundRing(inner: number, outer: number, color: number, opacity: number, thetaStart = 0, thetaLength = Math.PI * 2): void {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, Math.max(8, Math.ceil((thetaLength / (Math.PI * 2)) * 128)), 1, thetaStart, thetaLength),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.015;
  scene.add(m);
}
addGroundRing(8.6, 8.78, 0x6fd8ff, 0.34);
addGroundRing(11.8, 11.92, 0xff8a3c, 0.42);
addGroundRing(14.2, 14.26, 0xbfd3e6, 0.22);
for (let i = 0; i < 72; i++) {
  const a = (i / 72) * Math.PI * 2;
  const major = i % 6 === 0;
  const r0 = major ? 12.8 : 13.4;
  const m = new THREE.Mesh(
    new THREE.RingGeometry(r0, 14.2, 2, 1, a, major ? 0.022 : 0.010),
    new THREE.MeshBasicMaterial({ color: major ? 0xffd3b8 : 0x9db6cc, transparent: true, opacity: major ? 0.55 : 0.32, depthWrite: false, side: THREE.DoubleSide })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.016;
  scene.add(m);
}

// 后期：泛光 + 尾部热浪折射 + 色调映射
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.3, 0.5, 0.92);
composer.addPass(bloom);
const heatPass = new HeatHazePass();
composer.addPass(heatPass);
composer.addPass(new OutputPass());

function onResize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloom.setSize(w, h);
  heatPass.setSize(w, h);
}
window.addEventListener('resize', onResize);

// ---------------------------------------------------------------------------
// 运行时状态（tank / effects 在模型加载后赋值）
// ---------------------------------------------------------------------------
let tank: TankRig | null = null;
let indicators: Indicators | null = null;
let lastPrediction: BallisticPrediction | null = null;
const effects = new Effects(scene);
let backendOnline = false;
let healthInfo: HealthInfo | null = null;
let specInfo: VehicleSpec | null = null;

// 战场系统
let soldiers: EnemySoldiers | null = null;
let enemyTanks: EnemyTanks | null = null;
let aps: ApsSystem | null = null;
let baseTankScene: THREE.Object3D | null = null;

const keys = new Set<string>();
const hold = { forward: false, back: false, left: false, right: false };
const pointerNdc = new THREE.Vector2(0, 0);
let pointerInside = false;
let pointerClient = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
let dragDownPos = { x: 0, y: 0, t: 0 };
let pointerDragging = false;
let pointerMoved = false;
let viewDragging = false;
let freeCamera = false; // 调试/截图用：冻结跟随相机，由 setView 直接控制
let simFrozen = false; // 调试/截图用：冻结模拟步进，仅渲染当前画面

let ammo = 24;
let reloading = false;
let fireCooldown = 0;
let lastShotView: (FireSolution & { backend: boolean }) | null = null;
let localShots: ShotSummary[] = [];
let shakeAmt = 0;
let dustAcc = 0;
let heatAcc = 0;
let hudAcc = 0;
const prevTankPos = new THREE.Vector3();
const tmpVec = new THREE.Vector3();
const tmpVec2 = new THREE.Vector3();
let toastTimer = 0;

// 玩家装甲 / 主动防御 / RCWS 自动索敌状态
let playerArmor = 100;
let armorLastHitAt = -100;
let disabledTimer = 0;
let invulnerableUntil = 0;
let gameTime = 0;
let rcwsAutoEnabled = true;
let rcwsTargetSoldier: Soldier | null = null;
let rcwsTargetId: number | null = null;
let rcwsCooldown = 0;
let rcwsBurstLeft = 0;
let rcwsBurstTimer = 0;
interface PendingHit {
  targetId: number;
  dmg: number;
  delay: number;
  kind: 'rcws' | 'mg';
}
const pendingHits: PendingHit[] = [];

const reticleEl = $('cursor-reticle');
const aimReadout = $('aim-readout');

function showToast(msg: string, ms = 1500): void {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

function setClass(el: HTMLElement, cls: 'ok' | 'warn' | 'bad' | 'none'): void {
  el.classList.remove('ok', 'warn', 'bad');
  if (cls !== 'none') el.classList.add(cls);
}

function setBackendPill(): void {
  const pill = $('backend-pill');
  const txt = $('val-backend');
  if (backendOnline) {
    pill.classList.remove('bad');
    pill.classList.add('ok');
    txt.textContent = `Rust 火控在线 · v${healthInfo?.version ?? '1.0.0'}`;
  } else {
    pill.classList.remove('ok');
    pill.classList.add('bad');
    txt.textContent = '后端离线 · 本地弹道回退';
  }
}

async function initBackend(): Promise<void> {
  try {
    healthInfo = await apiHealth();
    backendOnline = true;
  } catch {
    backendOnline = false;
  }
  setBackendPill();
  if (backendOnline) {
    try {
      specInfo = await apiSpec();
    } catch {
      specInfo = null;
    }
    void refreshShotList();
  }
}

function renderShotList(shots: ShotSummary[]): void {
  const el = $('shot-list');
  el.innerHTML = '';
  if (!shots.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '尚未开火 — 按 空格 或点击场景发射主炮';
    el.appendChild(li);
    return;
  }
  for (const s of shots.slice(0, 6)) {
    const li = document.createElement('li');
    const id = document.createElement('b');
    id.textContent = `#${s.id}`;
    const rng = document.createElement('span');
    rng.className = 'rng';
    rng.textContent = `${s.range.toFixed(0)} m`;
    const tof = document.createElement('span');
    tof.textContent = `TOF ${s.tof.toFixed(2)}s`;
    li.append(id, rng, tof);
    el.appendChild(li);
  }
}

async function refreshShotList(): Promise<void> {
  if (!backendOnline) {
    renderShotList(localShots);
    return;
  }
  try {
    const shots = await apiShots();
    renderShotList(shots);
  } catch {
    renderShotList(localShots);
  }
}

function updateHud(): void {
  if (!tank) return;
  const kmh = Math.abs(tank.speed) * 3.6;
  $('val-speed').textContent = kmh.toFixed(1);
  const motion = tank.speed > 0.15 ? '前进' : tank.speed < -0.15 ? '后退' : Math.abs(tank.yawRate) > 0.05 ? (tank.yawRate > 0 ? '原地左转' : '原地右转') : '驻车';
  $('val-motion').textContent = disabledTimer > 0 ? '瘫痪' : motion;
  let deg = ((tank.yaw * 180) / Math.PI) % 360;
  if (deg < 0) deg += 360;
  $('val-heading').textContent = `${deg.toFixed(0).padStart(3, '0')}°`;
  const ty = (tank.turretYawAngle * 180) / Math.PI;
  $('val-turret').textContent = `${ty >= 0 ? '+' : ''}${ty.toFixed(1)}°`;
  const el = (tank.elev * 180) / Math.PI;
  $('val-elev').textContent = `${el >= 0 ? '+' : ''}${el.toFixed(1)}°`;
  $('val-pred').textContent = lastPrediction ? `${lastPrediction.range.toFixed(0)} m · ${lastPrediction.tof.toFixed(2)} s` : '—';
  $('val-odo').textContent = `${tank.odometer.toFixed(1)} m`;
  $('val-pose').textContent = tank.deployTarget > 0.5 ? (tank.deploy > 0.95 ? '战斗姿态 · 展开' : '展开中…') : tank.deploy < 0.05 ? '行军姿态' : '收起中…';
  $('val-ammo').textContent = reloading ? '装填中…' : `${ammo} / 24`;

  // 战场态势条
  const armorEl = $('val-armor');
  armorEl.textContent = `${Math.max(0, Math.round(playerArmor))}%`;
  setClass(armorEl, playerArmor > 60 ? 'ok' : playerArmor > 30 ? 'warn' : 'bad');

  const apsEl = $('val-aps');
  if (aps) {
    if (!aps.enabled) {
      apsEl.textContent = '关闭';
      setClass(apsEl, 'bad');
    } else if (aps.ready) {
      apsEl.textContent = '待命';
      setClass(apsEl, 'ok');
    } else {
      apsEl.textContent = `充能 ${Math.round(aps.charge * 100)}%`;
      setClass(apsEl, 'warn');
    }
  }
  const rcwsEl = $('val-rcws');
  if (!rcwsAutoEnabled) {
    rcwsEl.textContent = '关';
    setClass(rcwsEl, 'warn');
  } else if (rcwsTargetId !== null) {
    rcwsEl.textContent = `锁定 #${rcwsTargetId}`;
    setClass(rcwsEl, 'ok');
  } else {
    rcwsEl.textContent = '搜索';
    setClass(rcwsEl, 'ok');
  }
  const infEl = $('val-inf');
  if (soldiers) {
    const d = soldiers.debug(tank.root.position);
    infEl.textContent = `${d.alive}/${d.total} · 第${d.wave}波`;
    setClass(infEl, d.alive > 0 ? 'warn' : 'ok');
  }
  const etEl = $('val-etank');
  if (enemyTanks) {
    const d = enemyTanks.debug();
    etEl.textContent = `${d.alive}/${d.total} · 射${d.totalShots}`;
    setClass(etEl, d.alive > 0 ? 'warn' : 'ok');
  }
  $('val-aps-kills').textContent = `${aps?.intercepted ?? 0}`;

  // 开关按钮状态
  const btnAps = $('btn-aps');
  const btnAuto = $('btn-auto');
  const btnSound = $('btn-sound');
  if (aps) {
    btnAps.classList.toggle('on', aps.enabled);
    btnAps.classList.toggle('off', !aps.enabled);
    $('lbl-aps').textContent = aps.enabled ? 'F · 开' : 'F · 关';
  }
  btnAuto.classList.toggle('on', rcwsAutoEnabled);
  btnAuto.classList.toggle('off', !rcwsAutoEnabled);
  $('lbl-auto').textContent = rcwsAutoEnabled ? 'T · 开' : 'T · 关';
  btnSound.classList.toggle('on', !sound.muted);
  btnSound.classList.toggle('off', sound.muted);
  $('lbl-sound').textContent = sound.muted ? 'M · 静音' : 'M · 开';

  if (lastShotView) {
    $('val-solver').textContent = lastShotView.backend ? `Rust · ${lastShotView.solver}` : `TS 回退 · ${lastShotView.solver}`;
    $('val-range').textContent = `${lastShotView.range.toFixed(1)} m`;
    $('val-tof').textContent = `${lastShotView.time_of_flight.toFixed(3)} s`;
    $('val-apex').textContent = `${Math.max(0, lastShotView.apex).toFixed(1)} m`;
    const im = lastShotView.impact;
    $('val-impact').textContent = `${im[0].toFixed(1)}, ${im[2].toFixed(1)}`;
  }
  void specInfo;
  void healthInfo;
}

// ---------------------------------------------------------------------------
// 战斗结算
// ---------------------------------------------------------------------------
function damagePlayer(dmg: number, from: THREE.Vector3, impactPos?: Vec3): void {
  if (!tank) return;
  if (gameTime < invulnerableUntil) return;
  if (disabledTimer > 0) return;
  playerArmor = Math.max(0, playerArmor - dmg);
  armorLastHitAt = gameTime;
  if (playerArmor <= 0) {
    disabledTimer = 2.6;
    showToast('装甲崩溃 · 车辆瘫痪 — 应急修复中…', 2400);
    sound.play('alarm', { gain: 0.8 });
  } else if (dmg >= 5) {
    showToast(`敌弹命中 · 装甲 −${dmg.toFixed(0)}%`, 1000);
  }
  void from;
  void impactPos;
  updateHud();
}

function applyPendingHit(h: PendingHit): void {
  if (!soldiers) return;
  const s = soldiers.getById(h.targetId);
  if (!s || !s.alive) return;
  const chest = soldiers.getChestWorld(s);
  const killed = soldiers.damage(s, h.dmg, h.kind);
  effects.sparkBurst(chest, 0xff9050, 4);
  if (killed) {
    showToast(h.kind === 'rcws' ? '30mm 遥控武器站 · 击毙步兵' : '机枪点射 · 击毙步兵', 800);
  }
}

function fireRcwsRound(): void {
  if (!tank || !soldiers) return;
  const m = tank.getRcwsMuzzle();
  const target = rcwsTargetId !== null ? soldiers.getById(rcwsTargetId) : null;
  const camPos = camera.position;
  sound.play('mg', {
    gain: 0.42,
    rate: 0.94 + Math.random() * 0.12,
    distance: m.origin.distanceTo(camPos),
  });
  if (target && target.alive) {
    const chest = soldiers.getChestWorld(target);
    const dist = chest.distanceTo(m.origin);
    const dir = chest.clone().sub(m.origin).normalize();
    const spread = 0.004 + dist * 0.000012;
    dir.x += (Math.random() - 0.5) * spread * 2;
    dir.y += (Math.random() - 0.5) * spread * 1.6;
    dir.z += (Math.random() - 0.5) * spread * 2;
    dir.normalize();
    effects.spawnMgTracer(m.origin.clone().addScaledVector(dir, 0.4), dir, {
      color: 0xffd28a,
      speed: 260,
      life: dist / 260 + 0.1,
      scale: 0.72,
      flash: true,
    });
    const prob = Math.min(0.86, Math.max(0.42, 0.84 - dist / 1100));
    if (Math.random() < prob) {
      pendingHits.push({ targetId: target.id, dmg: 1, delay: dist / 260, kind: 'rcws' });
    }
    return;
  }
  // 无自动目标：沿枪口方向直线射击，并对小锥角内的步兵判定命中
  const dir = m.dir.clone();
  const spread = 0.012;
  dir.x += (Math.random() - 0.5) * spread;
  dir.y += (Math.random() - 0.5) * spread;
  dir.z += (Math.random() - 0.5) * spread;
  dir.normalize();
  effects.spawnMgTracer(m.origin.clone().addScaledVector(dir, 0.4), dir, {
    color: 0xffcf80,
    speed: 260,
    life: 1.6,
    scale: 0.72,
    flash: true,
  });
  const hit = soldiers.mgConeHit(m.origin, dir, 520);
  if (hit) {
    const dist = soldiers.getChestWorld(hit).distanceTo(m.origin);
    if (Math.random() < 0.5) pendingHits.push({ targetId: hit.id, dmg: 1, delay: dist / 260, kind: 'mg' });
  }
}

function updateWeapons(dtSim: number): void {
  if (!tank || !soldiers) return;
  rcwsCooldown = Math.max(0, rcwsCooldown - dtSim);
  if (rcwsBurstLeft > 0) {
    rcwsBurstTimer -= dtSim;
    let guard = 0;
    while (rcwsBurstLeft > 0 && rcwsBurstTimer <= 0 && guard < 20) {
      guard++;
      rcwsBurstLeft--;
      rcwsBurstTimer += 0.075;
      fireRcwsRound();
    }
  }
  if (rcwsAutoEnabled && rcwsTargetId !== null && rcwsCooldown <= 0 && rcwsBurstLeft <= 0 && disabledTimer <= 0) {
    rcwsBurstLeft = 4;
    rcwsBurstTimer = 0;
    rcwsCooldown = 1.15 + Math.random() * 0.3;
  }
  for (let i = pendingHits.length - 1; i >= 0; i--) {
    const h = pendingHits[i];
    h.delay -= dtSim;
    if (h.delay <= 0) {
      pendingHits.splice(i, 1);
      applyPendingHit(h);
    }
  }
}

// ---------------------------------------------------------------------------
// 开火 / 装填 / 姿态 / 开关
// ---------------------------------------------------------------------------
async function fireMain(): Promise<void> {
  if (!tank) return;
  if (disabledTimer > 0) {
    showToast('车辆瘫痪中…');
    return;
  }
  if (reloading) {
    showToast('主炮装填中…');
    return;
  }
  if (fireCooldown > 0) return;
  if (ammo <= 0) {
    showToast('弹药耗尽 — 按 G 装填');
    return;
  }
  ammo -= 1;
  fireCooldown = 0.75;
  const m = tank.getMuzzle();
  const origin: Vec3 = [m.origin.x, m.origin.y, m.origin.z];
  const dir: Vec3 = [m.dir.x, m.dir.y, m.dir.z];
  effects.muzzleFlash(m.origin, m.dir);
  sound.play('cannon', { gain: 1.1, rate: 0.97 + Math.random() * 0.06 });
  tank.triggerRecoil();
  updateHud();

  let sol: FireSolution;
  let usedBackend = true;
  try {
    sol = await apiFire({ origin, dir, muzzle_velocity: 260 });
    backendOnline = true;
  } catch {
    sol = localFallbackFire({ origin, dir, muzzle_velocity: 260 });
    usedBackend = false;
    backendOnline = false;
    setBackendPill();
  }
  sol.fallback = !usedBackend;
  effects.spawnShot(sol, {
    kind: 'player',
    autoExplode: true,
    onImpact: (impact) => {
      const camPos = camera.position;
      sound.play('explosion', { gain: 0.9, distance: impact.distanceTo(camPos) });
      const hitInfo = enemyTanks?.damageAt(impact, 13.5, 72) ?? { hit: false, killed: false, dmg: 0 };
      if (hitInfo.hit) {
        showToast(hitInfo.killed ? '主炮命中 · 敌坦击毁！' : `主炮命中敌坦 −${hitInfo.dmg}`, 1400);
      }
      const infKilled = soldiers?.damageAt(impact, 16) ?? 0;
      if (infKilled > 0) showToast(`主炮覆盖 · 歼灭步兵 ×${infKilled}`, 1400);
    },
  });
  lastShotView = { ...sol, backend: usedBackend };
  localShots.unshift({
    id: sol.shot_id,
    at: Date.now() / 1000,
    range: sol.range,
    tof: sol.time_of_flight,
    apex: sol.apex,
    speed: sol.muzzle_velocity,
    impact: sol.impact,
  });
  localShots = localShots.slice(0, 12);
  renderShotList(localShots);
  if (backendOnline) void refreshShotList();
  updateHud();
}

function mgBurst(): void {
  if (!tank || disabledTimer > 0) return;
  rcwsBurstLeft = Math.max(rcwsBurstLeft, 12);
  rcwsBurstTimer = 0;
  showToast(rcwsTargetId !== null ? `30mm 点射 · 锁定步兵 #${rcwsTargetId}` : '30mm 遥控武器站 · 点射', 900);
}

function reload(): void {
  if (reloading) return;
  if (ammo >= 24) {
    showToast('弹药已满');
    return;
  }
  reloading = true;
  showToast('主炮装填中…', 1500);
  sound.play('reload', { gain: 0.9 });
  updateHud();
  window.setTimeout(() => {
    reloading = false;
    ammo = 24;
    showToast('装填完成 · 24 发就绪');
    updateHud();
  }, 1600);
}

function toggleDeploy(): void {
  if (!tank) return;
  tank.toggleDeploy();
  sound.play('deploy', { gain: 0.8 });
  showToast(tank.deployTarget > 0.5 ? '战斗姿态 · 展开桅杆 / 尾舱盖 / 侧裙' : '战斗姿态 · 收起');
  updateHud();
}

function toggleAps(): void {
  if (!aps) return;
  const on = aps.toggle();
  sound.play('ui', { gain: 0.7 });
  showToast(on ? '主动防御 APS · 开启' : '主动防御 APS · 关闭', 1100);
  updateHud();
}

function toggleRcwsAuto(): void {
  rcwsAutoEnabled = !rcwsAutoEnabled;
  sound.play('ui', { gain: 0.7 });
  if (!rcwsAutoEnabled) {
    rcwsBurstLeft = 0;
    rcwsTargetId = null;
    rcwsTargetSoldier = null;
    if (tank) {
      tank.rcwsHasTarget = false;
      tank.rcwsTarget = null;
    }
  }
  showToast(rcwsAutoEnabled ? '30mm 自动索敌 · 开启（仅对步兵有效）' : '30mm 自动索敌 · 关闭', 1300);
  updateHud();
}

function toggleSound(): void {
  sound.unlock();
  const muted = sound.toggleMute();
  if (!muted) sound.play('ui', { gain: 0.8 });
  showToast(muted ? '音效 · 静音' : '音效 · 开启', 900);
  updateHud();
}

function resetCamera(): void {
  if (!tank) return;
  const base = tank.root.position;
  tmpVec.copy(CAM_BEHIND_OFFSET).applyAxisAngle(new THREE.Vector3(0, 1, 0), tank.yaw);
  camera.position.set(base.x + tmpVec.x, CAM_BEHIND_OFFSET.y, base.z + tmpVec.z);
  controls.target.set(base.x, CAM_TARGET_Y, base.z);
  controls.update();
  showToast('视角已复位（车后视角）');
}

// ---------------------------------------------------------------------------
// 输入
// ---------------------------------------------------------------------------
const DRIVE_CODES = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'KeyZ', 'KeyC',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
]);

const unlockAudio = (): void => sound.unlock();
window.addEventListener('pointerdown', unlockAudio, { capture: true });
window.addEventListener('keydown', unlockAudio, { capture: true });

window.addEventListener('keydown', (e) => {
  if (DRIVE_CODES.has(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Space') void fireMain();
  else if (e.code === 'KeyX') toggleDeploy();
  else if (e.code === 'KeyG') reload();
  else if (e.code === 'KeyR') resetCamera();
  else if (e.code === 'KeyV') mgBurst();
  else if (e.code === 'KeyF') toggleAps();
  else if (e.code === 'KeyT') toggleRcwsAuto();
  else if (e.code === 'KeyM') toggleSound();
  else if (e.code === 'KeyH') $('hint-bar').classList.toggle('hidden');
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  hold.forward = hold.back = hold.left = hold.right = false;
  document.querySelectorAll('.pad.active').forEach((b) => b.classList.remove('active'));
});

// 指针：鼠标位置直接控炮；左/右键拖动都交给 OrbitControls 绕坦克旋转视角（禁平移）；左键轻点开火
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointermove', (e) => {
  pointerInside = true;
  pointerClient.x = e.clientX;
  pointerClient.y = e.clientY;
  pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  aimOverride = false;
  if (pointerDragging && Math.hypot(e.clientX - dragDownPos.x, e.clientY - dragDownPos.y) > 6) pointerMoved = true;
});
canvas.addEventListener('pointerleave', () => {
  pointerInside = false;
});
canvas.addEventListener('pointerdown', (e) => {
  viewDragging = true;
  reticleEl.classList.add('locked');
  aimReadout.classList.add('locked');
  if (e.button !== 0) return;
  pointerDragging = true;
  pointerMoved = false;
  dragDownPos = { x: e.clientX, y: e.clientY, t: performance.now() };
});
window.addEventListener('pointerup', (e) => {
  viewDragging = false;
  reticleEl.classList.remove('locked');
  aimReadout.classList.remove('locked');
  if (e.button !== 0 || !pointerDragging) return;
  pointerDragging = false;
  const dt = performance.now() - dragDownPos.t;
  if (!pointerMoved && dt < 380) void fireMain();
});
canvas.addEventListener('pointercancel', () => {
  viewDragging = false;
  pointerDragging = false;
  reticleEl.classList.remove('locked');
  aimReadout.classList.remove('locked');
});

// 触屏/鼠标按钮：方向键（按住）
document.querySelectorAll<HTMLButtonElement>('[data-hold]').forEach((btn) => {
  const dir = btn.dataset.hold as keyof typeof hold;
  const on = (e: PointerEvent) => {
    e.preventDefault();
    hold[dir] = true;
    btn.classList.add('active');
    try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  const off = () => {
    hold[dir] = false;
    btn.classList.remove('active');
  };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('lostpointercapture', off);
});

// 动作按钮
let lastResetAt = 0;
document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const act = btn.dataset.action;
    if (act === 'fire') void fireMain();
    else if (act === 'mg') mgBurst();
    else if (act === 'deploy') toggleDeploy();
    else if (act === 'reload') reload();
    else if (act === 'aps') toggleAps();
    else if (act === 'auto') toggleRcwsAuto();
    else if (act === 'sound') toggleSound();
    else if (act === 'reset') {
      const now = performance.now();
      if (now - lastResetAt > 400) {
        lastResetAt = now;
        resetCamera();
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 主循环
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let started = false;

function updateReticleDom(): void {
  const show = pointerInside;
  reticleEl.classList.toggle('visible', show);
  aimReadout.classList.toggle('visible', show);
  reticleEl.style.transform = `translate3d(${pointerClient.x}px, ${pointerClient.y}px, 0)`;
  aimReadout.style.transform = `translate3d(${pointerClient.x}px, ${pointerClient.y}px, 0)`;
  if (tank) {
    if (viewDragging) {
      aimReadout.textContent = '视角旋转中 · 炮管锁定';
    } else {
      const yawDeg = (tank.mouseAimYaw * 180) / Math.PI;
      const elevDeg = (tank.mouseAimElev * 180) / Math.PI;
      aimReadout.textContent = `炮塔 ${yawDeg >= 0 ? '+' : ''}${yawDeg.toFixed(0)}° · 仰角 ${elevDeg >= 0 ? '+' : ''}${elevDeg.toFixed(1)}°`;
    }
  }
}

function frame(): void {
  requestAnimationFrame(frame);
  if (!started) return;
  const rawDt = Math.min(0.4, clock.getDelta());
  const dt = Math.min(0.05, rawDt);
  const steps = Math.max(1, Math.min(8, Math.ceil(rawDt / 0.05)));
  const dtSim = simFrozen ? 0 : dt * steps;
  gameTime += dtSim;

  if (fireCooldown > 0) fireCooldown = Math.max(0, fireCooldown - dtSim);

  // 装甲应急修复 / 无敌时间
  if (disabledTimer > 0) {
    disabledTimer -= dtSim;
    if (disabledTimer <= 0) {
      disabledTimer = 0;
      playerArmor = 100;
      invulnerableUntil = gameTime + 1.6;
      showToast('应急修复完成 · 装甲恢复 100%', 1600);
    }
  } else if (playerArmor > 0 && playerArmor < 100 && gameTime - armorLastHitAt > 8) {
    playerArmor = Math.min(100, playerArmor + dtSim * 1.2);
  }

  if (tank) {
    // 鼠标直接操炮（水平 → 炮塔方位，垂直 → 火炮仰角并限制在 −8°…+22°；拖动旋转视角时不改变炮口指向）
    if (!aimOverride) {
      if (pointerInside && !viewDragging) {
        const nx = Math.max(-1, Math.min(1, pointerNdc.x / 0.85));
        const nyUp = Math.max(0, Math.min(1, pointerNdc.y / 0.8));
        const nyDn = Math.max(-1, Math.min(0, pointerNdc.y / 0.8));
        tank.mouseAimEnabled = true;
        // 鼠标右移 (nx > 0) → 炮塔转向车体右侧（rotation.y 负方向，驾驶员视角顺时针）
        tank.mouseAimYaw = -nx * MOUSE_YAW_LIMIT;
        tank.mouseAimElev = nyUp * MOUSE_ELEV_UP + nyDn * MOUSE_ELEV_DOWN;
      } else if (!tank.mouseAimEnabled) {
        // 尚未移动鼠标：默认瞄准正前方 320 m 地面（远距离演示弹道）
        const fx = Math.sin(tank.yaw + tank.turretYawAngle);
        const fz = Math.cos(tank.yaw + tank.turretYawAngle);
        tank.aimPoint.set(tank.root.position.x + fx * 320, 0, tank.root.position.z + fz * 320);
      }
    }

    const locked = disabledTimer > 0;
    const rawThrottle = (keys.has('KeyW') || keys.has('ArrowUp') || hold.forward ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') || hold.back ? 1 : 0);
    const rawSteer = (keys.has('KeyD') || keys.has('ArrowRight') || hold.right ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') || hold.left ? 1 : 0);
    const input: DriveInput = {
      throttle: locked ? 0 : rawThrottle,
      steer: locked ? 0 : rawSteer,
      manualTurret: (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0),
      manualElev: (keys.has('KeyZ') ? 1 : 0) - (keys.has('KeyC') ? 1 : 0),
    };
    if (input.manualTurret !== 0 || input.manualElev !== 0) aimOverride = false;

    // RCWS 自动索敌（仅步兵）：帧首选目标并写入炮塔控制器，再进子步物理
    if (soldiers) {
      rcwsTargetSoldier = rcwsAutoEnabled ? soldiers.pickRcwsTarget(tank.root.position, 520) : (soldiers.pickRcwsTarget(tank.root.position, -1), null);
      rcwsTargetId = rcwsAutoEnabled && rcwsTargetSoldier ? rcwsTargetSoldier.id : null;
      if (rcwsTargetSoldier) {
        tank.rcwsHasTarget = true;
        tank.rcwsTarget = soldiers.getChestWorld(rcwsTargetSoldier);
      } else {
        tank.rcwsHasTarget = false;
        tank.rcwsTarget = null;
      }
    }

    // 低帧率时子步进，保证模拟速度仍接近实时
    if (!simFrozen) for (let s = 0; s < steps; s++) {
      tank.update(dt, input);
      if (soldiers) soldiers.update(dt, tank, camera.position);
      if (enemyTanks) enemyTanks.update(dt, tank, camera.position);
      if (aps && enemyTanks) {
        const got = aps.update(dt, enemyTanks.getThreats());
        if (got) {
          showToast('主动防御 APS · 拦截成功', 1200);
        }
      }
    }
    updateWeapons(dtSim);

    // 跟随：相机与轨道目标随车体平移（保持用户视角方向/距离）
    tmpVec.copy(tank.root.position).sub(prevTankPos);
    if (!freeCamera && tmpVec.lengthSq() > 1e-10) {
      camera.position.add(tmpVec);
      controls.target.add(tmpVec);
    }
    prevTankPos.copy(tank.root.position);
    // 阴影与灯光焦点跟随
    sun.position.copy(tank.root.position).add(sunOffset);
    sun.target.position.copy(tank.root.position);
    sun.target.updateMatrixWorld();

    // 引擎 / 履带音效随速度变化
    sound.updateEngine(tank.speed, input.steer, input.throttle);

    // 履带扬尘
    const motionAmt = Math.min(1, Math.abs(tank.speed) / 3.6) + Math.abs(tank.yawRate) / 1.4;
    if (motionAmt > 0.12) {
      dustAcc += dtSim * (6 + motionAmt * 15);
      while (dustAcc >= 1) {
        dustAcc -= 1;
        const sideSign = Math.random() > 0.5 ? 1 : -1;
        const local = new THREE.Vector3(sideSign * (0.85 + Math.random() * 0.15), 0.14, -3.0 - Math.random() * 0.8);
        const world = tank.root.localToWorld(local.clone());
        const velLocal = new THREE.Vector3(sideSign * 0.4, 0.9 + Math.random() * 0.8, -1.2 - Math.random() * 1.4);
        const velW = velLocal.applyQuaternion(tank.root.quaternion);
        effects.dust(world, velW, 0.75 + Math.random() * 0.7);
      }
    } else {
      dustAcc = 0;
    }

    // 尾部散热：空气热浪粒子 + 屏幕空间折射扰动
    const heatIntensity = 0.58 + Math.min(0.42, Math.abs(tank.speed) / 6.2 * 0.3 + Math.abs(input.throttle) * 0.12);
    const exhaustWorld = tank.root.localToWorld(tmpVec2.set(0, 1.9, -3.2));
    heatPass.updateSource(exhaustWorld, camera, tank.time, heatIntensity);
    heatAcc += dtSim * (12 + heatIntensity * 20);
    let heatGuard = 0;
    while (heatAcc >= 1 && heatGuard < 12) {
      heatGuard++;
      heatAcc -= 1;
      const sideSign = Math.random() > 0.5 ? 1 : -1;
      const p = tank.root.localToWorld(new THREE.Vector3(sideSign * (0.3 + Math.random() * 0.55), 1.58 + Math.random() * 0.1, -2.7 - Math.random() * 0.55));
      const vl = new THREE.Vector3((Math.random() - 0.5) * 0.4 + sideSign * 0.12, 1.3 + Math.random() * 1.1, -0.8 - Math.random() * 0.7);
      const vw = vl.applyQuaternion(tank.root.quaternion);
      effects.heatPuff(p, vw, 0.7 + Math.random() * 0.55);
    }
  }

  if (!freeCamera) controls.update();

  // 特效更新 + 相机震动
  const fxShake = effects.update(dtSim * fxTimeScale);
  shakeAmt = Math.max(shakeAmt, fxShake);
  effects.shake = 0;
  if (freeCamera) {
    shakeAmt = 0;
  } else if (shakeAmt > 0.001) {
    camera.position.x += (Math.random() - 0.5) * shakeAmt * 0.22;
    camera.position.y += (Math.random() - 0.5) * shakeAmt * 0.16;
    camera.position.z += (Math.random() - 0.5) * shakeAmt * 0.22;
    shakeAmt = Math.max(0, shakeAmt - dt * 1.5);
  }

  sky.position.copy(camera.position);

  // 指示器：炮口瞄准准星 + 预测弹药落点（与 Rust 弹道同模型）
  if (tank && indicators) {
    lastPrediction = indicators.update(dt, tank.getMuzzle(), camera);
  }
  updateReticleDom();

  // HUD 节流刷新（~12 Hz）
  hudAcc += dt;
  if (hudAcc > 0.085) {
    hudAcc = 0;
    updateHud();
  }

  composer.render();
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
async function boot(): Promise<void> {
  try {
    setLoad(8, '正在初始化 WebGL 渲染器与后期管线…');
    await new Promise((r) => setTimeout(r, 30));
    void initBackend();

    setLoad(14, '加载 GLB 模型（ark9.glb）…');
    const loader = new GLTFLoader();
    const url = `${baseUrl}models/ark9.glb`.replace(/([^:]\/)\/+/g, '$1');
    const gltf = await new Promise<GLTF>((resolve, reject) => {
      loader.load(
        url,
        resolve,
        (ev) => {
          if (ev.total) {
            setLoad(14 + (ev.loaded / ev.total) * 36, `加载 GLB 模型… ${(ev.loaded / 1048576).toFixed(1)} / ${(ev.total / 1048576).toFixed(1)} MB`);
          }
        },
        (err) => reject(err)
      );
    });

    setLoad(52, '加载 8 套 PBR 贴图（BaseColor / Normal / ORM）…');
    const stats = await applyArk9Materials(gltf.scene, baseUrl, renderer);
    (window as any).__ARK9_STATS__ = stats;
    // 在玩家炮塔绑定（TankRig 会重挂 ARK9_ROOT/履带节点）之前克隆一份完整车体作为敌坦模板
    baseTankScene = gltf.scene.clone(true);

    setLoad(74, '装配 69 组可动部件：履带 / 轮系 / 炮塔 / 火炮 / 悬挂 / 软体天线…');
    const nodes = new Map<string, THREE.Object3D>();
    gltf.scene.traverse((o) => {
      if (o.name) nodes.set(o.name, o);
    });
    tank = new TankRig(nodes);
    scene.add(tank.root);
    indicators = new Indicators(scene);
    prevTankPos.copy(tank.root.position);

    // 默认车后视角
    camera.position.copy(CAM_BEHIND_OFFSET);
    controls.target.set(0, CAM_TARGET_Y, 0);
    controls.update();

    setLoad(82, '加载写实敌军步兵（Mixamo 高模 ×9 · 6 段动作剪辑）…');
    const soldierUrl = `${baseUrl}models/enemy_soldier.glb`.replace(/([^:]\/)\/+/g, '$1');
    const soldierGltf = await loader.loadAsync(soldierUrl);

    setLoad(90, '部署敌军：三三制步兵 ×9 / 敌坦 ×2 / 主动防御系统…');
    enemyTanks = new EnemyTanks(scene, baseTankScene!, effects, {
      onPlayerDamage: (dmg, from, impact) => damagePlayer(dmg, from, impact),
    });
    enemyTanks.deploy(tank.pos, tank.yaw);
    soldiers = new EnemySoldiers(scene, soldierGltf, effects, {
      onPlayerDamage: (dmg) => damagePlayer(dmg, tank!.root.position),
    });
    soldiers.spawnWave(tank.pos, tank.yaw);
    aps = new ApsSystem(effects, enemyTanks, () => tank!.root.position);

    // 预热：先生成一套特效对象并让渲染器预编译全部着色器（含固定点光源池），开火时不再重编译
    setLoad(95, '预热特效池与着色器缓存…');
    effects.warmup();
    try {
      await renderer.compileAsync(scene, camera);
    } catch {
      renderer.compile(scene, camera);
    }
    effects.clearAll();

    setLoad(100, '就绪');
    await new Promise((r) => setTimeout(r, 120));
    loadingEl.classList.add('hidden');
    clock.start();
    started = true;
    updateHud();

    // 自动化测试/调试钩子（不参与正常交互）
    (window as any).__ARK9__ = {
      tank,
      effects,
      camera,
      controls,
      scene,
      fire: fireMain,
      deploy: toggleDeploy,
      reload,
      resetCamera,
      toggleAps,
      toggleRcwsAuto,
      toggleSound,
      mgBurst,
      indicator: () => indicators?.debugState ?? null,
      prediction: () =>
        lastPrediction
          ? {
              range: lastPrediction.range,
              tof: lastPrediction.tof,
              apex: lastPrediction.apex,
              impact: lastPrediction.impact.toArray(),
            }
          : null,
      releaseManual: () => tank?.releaseManualMode(),
      aimAt: (x: number, z: number) => {
        if (tank) {
          tank.mouseAimEnabled = false;
          tank.aimPoint.set(x, 0, z);
          aimOverride = true;
        }
      },
      fx: () => {
        const list = (effects as unknown as { shots: Array<{ id: number; kind: string; progress: number; exploded: boolean; finished: boolean; elapsed: number; tof: number }> }).shots || [];
        const last = list[list.length - 1];
        return last ? { id: last.id, kind: last.kind, progress: last.progress, exploded: last.exploded, finished: last.finished, elapsed: last.elapsed, tof: last.tof } : null;
      },
      soldiers: () => (soldiers && tank ? soldiers.debug(tank.root.position) : null),
      soldiersApi: () => soldiers,
      enemyTanks: () => enemyTanks?.debug() ?? null,
      aps: () => aps?.debugState() ?? null,
      forceEnemyFire: () => enemyTanks?.forceFire(),
      killAllInfantry: () => soldiers?.forceKillAll('debug'),
      antenna: () => tank?.getAntennaDebug() ?? null,
      heat: () => ({
        strength: Number(heatPass.strength.toFixed(3)),
        hotspot: [Number((heatPass.uniforms.uSource.value as THREE.Vector2).x.toFixed(3)), Number((heatPass.uniforms.uSource.value as THREE.Vector2).y.toFixed(3))],
        radius: [(heatPass.uniforms.uRadius.value as THREE.Vector2).x, (heatPass.uniforms.uRadius.value as THREE.Vector2).y],
      }),
      sound: () => sound.debugState(),
      programs: () => renderer.info.programs?.length ?? 0,
      freeCam: (on: boolean) => {
        freeCamera = !!on;
      },
      freezeSim: (on: boolean) => {
        simFrozen = !!on;
      },
      setView: (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => {
        camera.position.set(px, py, pz);
        camera.lookAt(tx, ty, tz);
        controls.target.set(tx, ty, tz);
      },
      programKeys: () => (renderer.info.programs || []).map((p: { name?: string; cacheKey?: string }) => (p.name || '?') + '#' + String(p.cacheKey || '').length + ':' + String(p.cacheKey || '').slice(0, 140)),
      renderInfo: () => ({
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        programs: renderer.info.programs?.length ?? 0,
      }),
      state: () => ({
        speed: tank?.speed,
        yaw: tank?.yaw,
        yawRate: tank?.yawRate,
        pos: tank ? tank.root.position.toArray() : [0, 0, 0],
        odo: tank?.odometer,
        turretYaw: tank?.turretYawAngle,
        elev: tank?.elev,
        deploy: tank?.deploy,
        ammo,
        lastShot: lastShotView,
        backendOnline,
        camera: camera.position.toArray(),
        target: controls.target.toArray(),
        indicator: indicators?.debugState ?? null,
        shots: localShots.length,
        armor: Number(playerArmor.toFixed(1)),
        rcwsAuto: rcwsAutoEnabled,
        rcwsTargetId,
        aps: aps?.debugState() ?? null,
        heat: Number(heatPass.strength.toFixed(3)),
        sound: sound.debugState(),
        programs: renderer.info.programs?.length ?? 0,
        viewDragging,
        pointerInside,
      }),
      stats,
    };
  } catch (err) {
    console.error(err);
    loadingEl.classList.add('error');
    $('load-text').textContent = `加载失败：${(err as Error)?.message ?? err}（请确认通过 Rust 服务或 Vite 访问本站）`;
  }
}

frame();
void boot();