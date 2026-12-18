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
import { Indicators, predictImpact, trajectoryHeightAt, type BallisticPrediction } from './indicators';
import { applyArk9Materials } from './materials';
import { sound } from './audio';
import { HeatHazePass } from './heatHaze';
import { EnemySoldiers, type Soldier } from './enemy_soldier';
import { EnemyTanks } from './enemy_tanks';
import { ApsSystem } from './aps';
import { DroneSquad } from './drone';
import { TrackMarks } from './trackmarks';
import { DesertLevel, DESERT_THEME, DESERT_FLAT, desertHeight } from './desert';
import { setGroundProvider, groundAt, rayGroundT, hasRelief } from './terrain';
import { solveFire, type FireRequest, type FireSolution, type ShotSummary, type Vec3 } from './api';
import {
  rayObstacles,
  setStaticColliders,
  setDynamicSpheres,
  clearObstacles,
  obstacleStats,
  pointInAny,
  type ObstacleKind,
} from './obstacles';

// 弹道落点表面（HUD 文案）
const HIT_KIND_LABEL: Record<string, string> = {
  terrain: '地形',
  shard: '棱镜晶柱',
  wreck: '货运残骸',
  rock: '岩石',
  mesa: '台地',
  ring: '环轨',
  tank: '敌坦',
};

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('scene');
const baseUrl = import.meta.env.BASE_URL || '/';
const urlParams = new URLSearchParams(window.location.search);
const fxTimeScale = Math.max(0.08, Math.min(1, Number.parseFloat(urlParams.get('fxscale') || '1') || 1));
let aimOverride = false;
// 鼠标指哪打哪：光标射线优先拾取敌军（敌坦/步兵），否则取射线与地面交点作为期望落点，
// 再反解炮塔方位（限位 ±135°）与火炮仰角（−8°…+22°，240 Hz 弹道模型二分），使弹着点尽量落在鼠标所指位置
const MOUSE_YAW_LIMIT = (135 * Math.PI) / 180;
const MOUSE_ELEV_UP = (22 * Math.PI) / 180;
const MOUSE_ELEV_DOWN = (8 * Math.PI) / 180;
const AIM_MAX_RANGE = 3100;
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
// 后期管线用离屏 RenderTarget，画布 MSAA 无效；关闭画布 antialias 省显存/带宽（高画质可用超采样 DPR 补偿）
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const MAX_ANISO = Math.min(16, renderer.capabilities.getMaxAnisotropy());

// ---------------------------------------------------------------------------
// 画质分级设置（全部手动；**不存在任何自动降低画质的逻辑**）
// ---------------------------------------------------------------------------
type QualityPresetName = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
type ShadowQuality = 0 | 1024 | 2048 | 4096;
interface QualitySettings {
  preset: QualityPresetName;
  dpr: number; // 固定渲染像素比 0.6–2.0
  shadows: ShadowQuality; // 0 = 关闭
  bloom: boolean;
  heat: boolean;
  fxDensity: number; // 0.25–1.5
  anisotropy: 1 | 2 | 4 | 8 | 16;
}
const QUALITY_STORAGE_KEY = 'ark9_quality_v2';
const nativeDpr = Math.min(window.devicePixelRatio || 1, 2);
const QUALITY_PRESETS: Record<Exclude<QualityPresetName, 'custom'>, QualitySettings> = {
  low: { preset: 'low', dpr: 0.75, shadows: 0, bloom: false, heat: false, fxDensity: 0.5, anisotropy: 2 },
  medium: { preset: 'medium', dpr: 1.0, shadows: 1024, bloom: true, heat: true, fxDensity: 0.75, anisotropy: 4 },
  high: { preset: 'high', dpr: Math.min(nativeDpr, 1.5), shadows: 2048, bloom: true, heat: true, fxDensity: 1.0, anisotropy: 8 },
  ultra: { preset: 'ultra', dpr: 2.0, shadows: 4096, bloom: true, heat: true, fxDensity: 1.5, anisotropy: 16 },
};
const SHADOW_VALUES: ShadowQuality[] = [0, 1024, 2048, 4096];
const ANISO_VALUES: Array<1 | 2 | 4 | 8 | 16> = [1, 2, 4, 8, 16];

function sanitizeQuality(raw: unknown): QualitySettings {
  const base = { ...QUALITY_PRESETS.high };
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const dprNum = Number(r.dpr);
  const dpr = Number.isFinite(dprNum) ? Math.round(Math.min(2, Math.max(0.6, dprNum)) * 100) / 100 : base.dpr;
  const shNum = Number(r.shadows);
  const shadows = (SHADOW_VALUES as number[]).includes(shNum) ? (shNum as ShadowQuality) : base.shadows;
  const fxNum = Number(r.fxDensity);
  const fxDensity = Number.isFinite(fxNum) ? Math.round(Math.min(1.5, Math.max(0.25, fxNum)) * 100) / 100 : base.fxDensity;
  const anNum = Number(r.anisotropy);
  // 取不超过 GPU 上限的最大可选档位；记录用户原始选择档位（若 GPU 上限较低，实际生效值在 applyAnisotropy 中钳制）
  const aniso = (ANISO_VALUES as number[]).includes(anNum) ? (anNum as 1 | 2 | 4 | 8 | 16) : base.anisotropy;
  const presetName = r.preset;
  const preset: QualityPresetName =
    presetName === 'low' || presetName === 'medium' || presetName === 'high' || presetName === 'ultra' || presetName === 'custom'
      ? presetName
      : 'custom';
  return {
    preset,
    dpr,
    shadows,
    bloom: typeof r.bloom === 'boolean' ? r.bloom : base.bloom,
    heat: typeof r.heat === 'boolean' ? r.heat : base.heat,
    fxDensity,
    anisotropy: aniso,
  };
}
function loadQuality(): QualitySettings {
  try {
    const raw = window.localStorage.getItem(QUALITY_STORAGE_KEY);
    if (raw) return sanitizeQuality(JSON.parse(raw));
  } catch { /* localStorage 不可用时使用默认「高」 */ }
  return { ...QUALITY_PRESETS.high };
}
let quality: QualitySettings = loadQuality();
let curDpr = quality.dpr; // 唯一像素比来源：仅由画质菜单手动修改，帧率再低也不自动调整
renderer.setPixelRatio(curDpr);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;
renderer.outputColorSpace = THREE.SRGBColorSpace;
// 手动 reset：渲染统计累计整帧（主场景 + 阴影 + 泛光/热浪/输出后期）
renderer.info.autoReset = false;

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
// 触屏（B 站 Toy / 移动端）：单指拖动用于「指哪打哪」移动准星瞄准（不转视角、不锁炮管；enablePan=false 使单指 PAN 为空操作）；
// 双指捏合缩放 + 旋转视角（DOLLY_ROTATE），与鼠标右键拖视角等价。
controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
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
    hazeColor: { value: new THREE.Color(0x000000) },
    hazeStrength: { value: 0.0 },
    sunDisc: { value: 0.0 },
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
    uniform vec3 hazeColor; uniform float hazeStrength; uniform float sunDisc;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y * 1.35 + 0.08, 0.0, 1.0);
      vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
      float s = max(dot(d, normalize(sunDir)), 0.0);
      col += sunColor * (pow(s, 26.0) * 0.6 + pow(s, 3.0) * 0.10);
      // 沙漠主题：低空橙色 → 高空钢蓝的渐变、收紧的太阳圆盘与光晕、贴地沙尘霾（试炼场 sunDisc=0 / hazeStrength=0，不改变原画面）
      float ds = clamp(sunDisc, 0.0, 1.0);
      float hd = clamp(d.y * 2.4 + 0.02, 0.0, 1.0);
      vec3 dcol = mix(horizonColor, topColor, pow(hd, 0.72));
      col = mix(col, dcol, ds);
      col += sunColor * (smoothstep(0.99962, 0.99988, s) * 2.6 + pow(s, 900.0) * 0.8 + pow(s, 7.0) * 0.22) * sunDisc;
      float hv = exp(-max(d.y, 0.0) * 5.4);
      col = mix(col, hazeColor, clamp(hv * hazeStrength, 0.0, 1.0));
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
sun.castShadow = quality.shadows > 0;
// 只让玩家坦克投射阴影（合并后约 200 个网格）；阴影贴图尺寸由画质菜单手动设定（默认「高」2048，低端可关或 1024，极致 4096）
sun.shadow.mapSize.set(quality.shadows > 0 ? quality.shadows : 1024, quality.shadows > 0 ? quality.shadows : 1024);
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
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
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

// 原点试验场标线（停机环 + 方位刻度）：烘焙到 1 张 1024 画布贴图的单个平面（75 draw call → 1）
function makeGroundMarksTexture(): THREE.CanvasTexture {
  const size = 1024;
  const span = 30; // 覆盖 -15…+15 m
  const px = size / span;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  const circle = (r: number, widthM: number, color: string): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, widthM * px);
    ctx.beginPath();
    ctx.arc(0, 0, r * px, 0, Math.PI * 2);
    ctx.stroke();
  };
  circle(8.69, 0.18, 'rgba(111,216,255,0.34)');
  circle(11.86, 0.12, 'rgba(255,138,60,0.42)');
  circle(14.23, 0.06, 'rgba(191,211,230,0.22)');
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const major = i % 6 === 0;
    const r0 = major ? 12.8 : 13.4;
    ctx.strokeStyle = major ? 'rgba(255,211,184,0.55)' : 'rgba(157,182,204,0.32)';
    ctx.lineWidth = (14.2 - r0) * px;
    ctx.beginPath();
    ctx.arc(0, 0, ((r0 + 14.2) / 2) * px, a, a + (major ? 0.022 : 0.010));
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}
const groundMarks = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.MeshBasicMaterial({ map: makeGroundMarksTexture(), transparent: true, depthWrite: false })
);
groundMarks.rotation.x = -Math.PI / 2;
groundMarks.position.y = 0.015;
scene.add(groundMarks);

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
  renderer.setPixelRatio(curDpr);
  renderer.setSize(w, h);
  composer.setPixelRatio(curDpr);
  composer.setSize(w, h);
}
window.addEventListener('resize', onResize);

// ---------------------------------------------------------------------------
// 关卡主题（试炼场 = 原视觉；赤漠棱镜 = 沙漠光照 / 天空 / 雾 / 泛光 / 阴影范围）
// ---------------------------------------------------------------------------
interface ThemeSnapshot {
  fogColor: number; fogNear: number; fogFar: number; bg: number;
  skyTop: number; skyHorizon: number; skySun: number; skyHaze: number; skyHazeStrength: number; skySunDisc: number; skySunDir: [number, number, number];
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  sunColor: number; sunIntensity: number; sunOffset: [number, number, number]; shadowExtent: number; shadowFar: number;
  fillColor: number; fillIntensity: number; fillPos: [number, number, number];
  rimColor: number; rimIntensity: number; rimPos: [number, number, number];
  exposure: number; bloomStrength: number; bloomRadius: number; bloomThreshold: number; envIntensity: number;
}
const TRIAL_THEME: ThemeSnapshot = {
  fogColor: 0x0e141b, fogNear: 130, fogFar: 2300, bg: 0x080c12,
  skyTop: 0x04070d, skyHorizon: 0x3b2c25, skySun: 0xffb070, skyHaze: 0x000000, skyHazeStrength: 0, skySunDisc: 0, skySunDir: [0.42, 0.16, 0.89],
  hemiSky: 0x9db9de, hemiGround: 0x2a2520, hemiIntensity: 0.42,
  sunColor: 0xfff0da, sunIntensity: 1.9, sunOffset: [17, 25, 11], shadowExtent: 15, shadowFar: 80,
  fillColor: 0x7ea5d8, fillIntensity: 0.5, fillPos: [-14, 9, -16],
  rimColor: 0xff9a58, rimIntensity: 0.35, rimPos: [-6, 4, 20],
  exposure: 0.94, bloomStrength: 0.3, bloomRadius: 0.5, bloomThreshold: 0.92, envIntensity: 0.5,
};
function makeDesertSnapshot(): ThemeSnapshot {
  const d = DESERT_THEME;
  const [ox, oy, oz] = d.sun.offset;
  const L = Math.hypot(ox, oy, oz) || 1;
  return {
    fogColor: d.fog.color, fogNear: d.fog.near, fogFar: d.fog.far, bg: d.bg,
    skyTop: d.sky.top, skyHorizon: d.sky.horizon, skySun: d.sky.sun, skyHaze: d.sky.haze,
    skyHazeStrength: d.sky.hazeStrength, skySunDisc: d.sky.sunDisc, skySunDir: [ox / L, oy / L, oz / L],
    hemiSky: d.hemi.sky, hemiGround: d.hemi.ground, hemiIntensity: d.hemi.intensity,
    sunColor: d.sun.color, sunIntensity: d.sun.intensity, sunOffset: d.sun.offset, shadowExtent: d.sun.shadowExtent, shadowFar: d.sun.shadowFar,
    fillColor: d.fill.color, fillIntensity: d.fill.intensity, fillPos: d.fill.pos,
    rimColor: d.rim.color, rimIntensity: d.rim.intensity, rimPos: d.rim.pos,
    exposure: d.exposure, bloomStrength: d.bloom.strength, bloomRadius: d.bloom.radius, bloomThreshold: d.bloom.threshold, envIntensity: d.envIntensity,
  };
}
const DESERT_SNAPSHOT = makeDesertSnapshot();

function applyTheme(t: ThemeSnapshot): void {
  scene.fog = new THREE.Fog(t.fogColor, t.fogNear, t.fogFar);
  scene.background = new THREE.Color(t.bg);
  skyMat.uniforms.topColor.value.setHex(t.skyTop);
  skyMat.uniforms.horizonColor.value.setHex(t.skyHorizon);
  skyMat.uniforms.sunColor.value.setHex(t.skySun);
  skyMat.uniforms.hazeColor.value.setHex(t.skyHaze);
  skyMat.uniforms.hazeStrength.value = t.skyHazeStrength;
  skyMat.uniforms.sunDisc.value = t.skySunDisc;
  skyMat.uniforms.sunDir.value.set(t.skySunDir[0], t.skySunDir[1], t.skySunDir[2]).normalize();
  hemi.color.setHex(t.hemiSky);
  hemi.groundColor.setHex(t.hemiGround);
  hemi.intensity = t.hemiIntensity;
  sun.color.setHex(t.sunColor);
  sun.intensity = t.sunIntensity;
  sunOffset.set(t.sunOffset[0], t.sunOffset[1], t.sunOffset[2]);
  const cam = sun.shadow.camera;
  cam.left = -t.shadowExtent; cam.right = t.shadowExtent; cam.top = t.shadowExtent; cam.bottom = -t.shadowExtent;
  cam.near = 1; cam.far = t.shadowFar;
  cam.updateProjectionMatrix();
  const bigShadow = t.shadowExtent > 30;
  sun.shadow.bias = bigShadow ? -0.0007 : -0.0005;
  sun.shadow.normalBias = bigShadow ? 0.04 : 0.03;
  fill.color.setHex(t.fillColor);
  fill.intensity = t.fillIntensity;
  fill.position.set(t.fillPos[0], t.fillPos[1], t.fillPos[2]);
  rimLight.color.setHex(t.rimColor);
  rimLight.intensity = t.rimIntensity;
  rimLight.position.set(t.rimPos[0], t.rimPos[1], t.rimPos[2]);
  renderer.toneMappingExposure = t.exposure;
  bloom.strength = t.bloomStrength;
  bloom.radius = t.bloomRadius;
  bloom.threshold = t.bloomThreshold;
  scene.environmentIntensity = t.envIntensity;
}

// 沙漠关卡（加载完成前保持隐藏）
const desertLevel = new DesertLevel();
scene.add(desertLevel.group);

// ---------------------------------------------------------------------------
// 运行时状态（tank / effects 在模型加载后赋值）
// ---------------------------------------------------------------------------
let tank: TankRig | null = null;
let indicators: Indicators | null = null;
let lastPrediction: BallisticPrediction | null = null;
const effects = new Effects(scene);

// ---------------------------------------------------------------------------
// 画质系统运行时：所有画质项都由用户手动设定（或手动选择预设），没有任何按帧率自动降档的逻辑
// ---------------------------------------------------------------------------
const QUALITY_LABEL: Record<QualityPresetName, string> = { low: '低', medium: '中', high: '高', ultra: '极致', custom: '自定义' };
let appliedAniso = -1;
const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const;

function applyPixelRatio(pr: number): void {
  const next = Math.round(Math.max(0.6, Math.min(2.0, pr)) * 100) / 100;
  curDpr = next;
  renderer.setPixelRatio(next);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setPixelRatio(next);
  composer.setSize(window.innerWidth, window.innerHeight);
}

function applyShadowQuality(level: number): void {
  const on = level > 0;
  const size = Math.round(level > 0 ? level : 1024);
  const toggleChanged = sun.castShadow !== on;
  const sizeChanged = sun.shadow.mapSize.x !== size;
  if (toggleChanged) {
    sun.castShadow = on;
    // 平行光阴影数量变化会切换着色器变体：仅用户手动切换阴影开关时重标材质（一次性，不自动发生）
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if (m) m.needsUpdate = true;
    });
  }
  if (sizeChanged) sun.shadow.mapSize.set(size, size);
  if (toggleChanged || sizeChanged) sun.shadow.dispose();
  renderer.shadowMap.needsUpdate = true;
}

function applyAnisotropy(level: number, force = false): void {
  const eff = Math.max(1, Math.min(level, MAX_ANISO));
  if (!force && eff === appliedAniso) return;
  const seen = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const rec = mat as unknown as Record<string, unknown>;
      for (const slot of TEX_SLOTS) {
        const t = rec[slot] as THREE.Texture | undefined;
        if (t && t.isTexture) seen.add(t);
      }
    }
  });
  for (const t of seen) {
    if (t.anisotropy !== eff) {
      t.anisotropy = eff;
      t.needsUpdate = true;
    }
  }
  appliedAniso = eff;
}

function updateQualityPanel(): void {
  const panel = $('quality-panel');
  if (!panel) return;
  panel.querySelectorAll<HTMLButtonElement>('.q-preset').forEach((b) => b.classList.toggle('active', b.dataset.preset === quality.preset));
  const dprInput = $<HTMLInputElement>('q-dpr');
  dprInput.value = String(quality.dpr);
  $('q-dpr-val').textContent = `${quality.dpr.toFixed(2)}×`;
  const rw = Math.round(window.innerWidth * curDpr);
  const rh = Math.round(window.innerHeight * curDpr);
  $('q-dpr-note').textContent = `固定渲染 ${rw}×${rh}（窗口 ${window.innerWidth}×${window.innerHeight} × ${curDpr.toFixed(2)}）· 不随帧率自动变化`;
  $<HTMLSelectElement>('q-shadows').value = String(quality.shadows);
  const anSel = $<HTMLSelectElement>('q-aniso');
  anSel.querySelectorAll<HTMLOptionElement>('option').forEach((opt) => { opt.disabled = Number(opt.value) > MAX_ANISO; });
  const effAniso = Math.max(1, Math.min(quality.anisotropy, MAX_ANISO));
  anSel.value = String(effAniso);
  const fxInput = $<HTMLInputElement>('q-fx');
  fxInput.value = String(quality.fxDensity);
  $('q-fx-val').textContent = `${quality.fxDensity.toFixed(2)}×`;
  $<HTMLInputElement>('q-bloom').checked = quality.bloom;
  $<HTMLInputElement>('q-heat').checked = quality.heat;
  const effShadow = quality.shadows > 0 ? String(Math.min(quality.shadows, Math.round(quality.shadows))) : '关闭';
  $('q-status').textContent = `当前：${QUALITY_LABEL[quality.preset]} · 渲染 ${curDpr.toFixed(2)}×（${rw}×${rh}）· 阴影 ${effShadow} · 泛光 ${quality.bloom ? '开' : '关'} · 热浪 ${quality.heat ? '开' : '关'} · 粒子 ${quality.fxDensity.toFixed(2)}× · 各向异性 ${effAniso}×（GPU 上限 ${MAX_ANISO}×）｜ 全部手动设定，不会自动降低画质`;
  $('quality-chip-text').textContent = `画质 · ${QUALITY_LABEL[quality.preset]}`;
  $('quality-chip').classList.toggle('custom', quality.preset === 'custom');
  const lbl = $('lbl-quality');
  if (lbl) lbl.textContent = `P · ${QUALITY_LABEL[quality.preset]}`;
}

function persistQuality(): void {
  try { window.localStorage.setItem(QUALITY_STORAGE_KEY, JSON.stringify(quality)); } catch { /* ignore */ }
}

function setQuality(next: QualitySettings, persist = true): void {
  quality = sanitizeQuality(next);
  applyPixelRatio(quality.dpr);
  applyShadowQuality(quality.shadows);
  applyAnisotropy(quality.anisotropy);
  bloom.enabled = quality.bloom;
  heatPass.enabled = quality.heat;
  effects.density = quality.fxDensity;
  if (persist) persistQuality();
  updateQualityPanel();
}

function patchQuality(patch: Partial<QualitySettings>): void {
  setQuality({ ...quality, ...patch, preset: patch.preset ?? 'custom' });
}

function selectQualityPreset(name: Exclude<QualityPresetName, 'custom'>): void {
  setQuality({ ...QUALITY_PRESETS[name], preset: name });
  showToast(`画质预设 · ${QUALITY_LABEL[name]}（已手动锁定，不会自动降画质）`, 1400);
}

function isQualityPanelOpen(): boolean {
  return !$('quality-panel').classList.contains('hidden');
}

function toggleQualityPanel(force?: boolean): void {
  const panel = $('quality-panel');
  const shouldOpen = force ?? panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !shouldOpen);
  if (shouldOpen) updateQualityPanel();
  else (document.activeElement as HTMLElement | null)?.blur?.();
}

document.querySelectorAll<HTMLButtonElement>('.q-preset').forEach((btn) => {
  btn.addEventListener('click', () => {
    const name = btn.dataset.preset as Exclude<QualityPresetName, 'custom'>;
    btn.blur();
    selectQualityPreset(name);
  });
});
const qDprEl = $<HTMLInputElement>('q-dpr');
qDprEl.addEventListener('input', () => { $('q-dpr-val').textContent = `${Number(qDprEl.value).toFixed(2)}×`; });
qDprEl.addEventListener('change', () => { patchQuality({ dpr: Number(qDprEl.value) }); qDprEl.blur(); });
const qShadowsEl = $<HTMLSelectElement>('q-shadows');
qShadowsEl.addEventListener('change', () => { patchQuality({ shadows: Number(qShadowsEl.value) as ShadowQuality }); qShadowsEl.blur(); });
const qAnisoEl = $<HTMLSelectElement>('q-aniso');
qAnisoEl.addEventListener('change', () => { patchQuality({ anisotropy: Number(qAnisoEl.value) as QualitySettings['anisotropy'] }); qAnisoEl.blur(); });
const qFxEl = $<HTMLInputElement>('q-fx');
qFxEl.addEventListener('input', () => { $('q-fx-val').textContent = `${Number(qFxEl.value).toFixed(2)}×`; });
qFxEl.addEventListener('change', () => { patchQuality({ fxDensity: Number(qFxEl.value) }); qFxEl.blur(); });
const qBloomEl = $<HTMLInputElement>('q-bloom');
qBloomEl.addEventListener('change', () => { patchQuality({ bloom: qBloomEl.checked }); qBloomEl.blur(); });
const qHeatEl = $<HTMLInputElement>('q-heat');
qHeatEl.addEventListener('change', () => { patchQuality({ heat: qHeatEl.checked }); qHeatEl.blur(); });
$('q-reset').addEventListener('click', (e) => { (e.currentTarget as HTMLElement).blur(); selectQualityPreset('high'); });
$('q-apply-close').addEventListener('click', () => toggleQualityPanel(false));
$('quality-close').addEventListener('click', () => toggleQualityPanel(false));
$('quality-chip').addEventListener('click', () => toggleQualityPanel());

// 启动即按已保存画质应用（此时场景尚无模型贴图；boot 加载完成后会再次强制刷新各向异性）
setQuality(quality, false);

// 战场系统
let soldiers: EnemySoldiers | null = null;
let enemyTanks: EnemyTanks | null = null;
let aps: ApsSystem | null = null;
let drones: DroneSquad | null = null;
let trackMarks: TrackMarks | null = null;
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
let aimDirty = true; // 鼠标/视角变化时置真，立即重解瞄准
let aimAccum = 0; // 瞄准解算节流（静止时 30 Hz）
let fireSeq = 0;

let ammo = 24;
let reloading = false;
let fireCooldown = 0;
let lastShotView: FireSolution | null = null;
let localShots: ShotSummary[] = [];
let shakeAmt = 0;
let dustAcc = 0;
let heatAcc = 0;
let hudAcc = 0;
const prevTankPos = new THREE.Vector3();
const tmpVec = new THREE.Vector3();
const tmpVec2 = new THREE.Vector3();

// ---- “鼠标指哪打哪”瞄准解算 ----
const aimRaycaster = new THREE.Raycaster();
const aimHit = new THREE.Vector3();
const aimPivot = new THREE.Vector3();
const aimOrigin = new THREE.Vector3();
const aimDir = new THREE.Vector3();
interface AimInfo {
  picked: 'tank' | 'soldier' | 'obstacle' | 'ground' | 'sky' | null;
  /** 瞄准点所在表面：terrain = 地形；其余为遮挡体类型（晶柱 / 残骸 / 岩石 / 台地 / 环轨 / 敌坦） */
  hitKind: ObstacleKind | 'terrain' | null;
  targetX: number;
  targetZ: number;
  targetY: number;
  yawDeg: number;
  elevDeg: number;
  wantRange: number;
  clamped: boolean;
}
let lastAimInfo: AimInfo = { picked: null, hitKind: null, targetX: 0, targetZ: 0, targetY: 0, yawDeg: 0, elevDeg: 0, wantRange: 0, clamped: false };
function wrapPi(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
/** 射线与球求交，返回最近正根；无交返回 −1 */
function raySphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cy: number, cz: number, r: number): number {
  const mx = ox - cx;
  const my = oy - cy;
  const mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const t1 = -b - s;
  if (t1 > 0) return t1;
  const t2 = -b + s;
  return t2 > 0 ? t2 : -1;
}
/** 鼠标位置 → 拾取目标（敌坦/步兵 > 遮挡体表面 > 地形，取沿光标射线最近者）→ 炮塔方位 + 弹道仰角（限位内精确命中） */
function solveMouseAim(t: TankRig): { yaw: number; elev: number; info: Omit<AimInfo, 'yawDeg' | 'elevDeg'> } {
  aimRaycaster.setFromCamera(pointerNdc, camera);
  const ray = aimRaycaster.ray;
  const ox = ray.origin.x;
  const oy = ray.origin.y;
  const oz = ray.origin.z;
  const rdx = ray.direction.x;
  const rdy = ray.direction.y;
  const rdz = ray.direction.z;
  const maxT = AIM_MAX_RANGE + 200;
  // 光标射线与地形的交点（沙漠关卡沿沙丘高度场行进求交；试炼场为平面 y=0）；未命中返回 -1
  const groundT = rayGroundT(ox, oy, oz, rdx, rdy, rdz, maxT);
  // 光标射线与场景遮挡体（棱镜晶柱 / 残骸 / 岩石 / 台地 / 环轨 / 敌坦包围球）的最近交点；无命中返回 null
  const obsHit = rayObstacles(ox, oy, oz, rdx, rdy, rdz, maxT);
  // 所有「实体表面」中沿射线最近的距离（地形 vs 遮挡体）：敌军包围球必须在该表面之前（+容差）才有效
  const surfT = Math.min(groundT >= 0 ? groundT : Infinity, obsHit ? obsHit.t : Infinity);

  // 1) 候选：地形交点
  let bestT = Infinity;
  let picked: AimInfo['picked'] = null;
  let hitKind: ObstacleKind | 'terrain' | null = null;
  let tx = 0;
  let tz = 0;
  let ty = 0;
  let hasSurfaceY = false;
  let bestVx = 0;
  let bestVz = 0;
  if (groundT >= 0) {
    bestT = groundT;
    picked = 'ground';
    hitKind = 'terrain';
    tx = ox + rdx * groundT;
    tz = oz + rdz * groundT;
    ty = oy + rdy * groundT;
  }
  // 2) 候选：光标指向敌军单位时直接锁定其包围球（敌坦 / 步兵）
  let targetT = Infinity;
  let targetPicked: AimInfo['picked'] = null;
  let targetX = 0, targetZ = 0, targetVx = 0, targetVz = 0;
  const testTargets = (list: Array<{ x: number; z: number; y: number; r: number; vx?: number; vz?: number }>, kind: 'tank' | 'soldier'): void => {
    for (const e of list) {
      const th = raySphere(ox, oy, oz, rdx, rdy, rdz, e.x, e.y, e.z, e.r);
      if (th > 0 && th < targetT && th <= surfT + 0.5) {
        targetT = th;
        targetPicked = kind;
        targetX = e.x;
        targetZ = e.z;
        targetVx = e.vx ?? 0;
        targetVz = e.vz ?? 0;
      }
    }
  };
  if (enemyTanks) testTargets(enemyTanks.getAimTargets(), 'tank');
  if (soldiers) testTargets(soldiers.getAimTargets(), 'soldier');
  const pickedTank = targetPicked === 'tank';
  if (targetPicked) {
    picked = targetPicked;
    tx = targetX;
    tz = targetZ;
    bestVx = targetVx;
    bestVz = targetVz;
    hasSurfaceY = false; // 敌军目标仍以其脚下地形高度为期望弹着高度（由 solveFor 内取 groundAt）
  } else if (obsHit && obsHit.t <= bestT) {
    // 3) 候选：遮挡体表面（瞄准点落在晶柱 / 残骸 / 岩石 / 台地 / 环轨的真实表面上，不再穿透到其后沙地）
    picked = 'obstacle';
    hitKind = obsHit.kind;
    bestT = obsHit.t;
    tx = obsHit.x;
    tz = obsHit.z;
    ty = obsHit.y;
    hasSurfaceY = true;
  } else if (!picked) {
    // 4) 光标指向天空 / 地平线以上：沿水平投影取最大射程点
    let hx = rdx;
    let hz = rdz;
    const hl = Math.hypot(hx, hz);
    if (hl < 1e-4) {
      const f = t.yaw + t.turretYawAngle;
      hx = Math.sin(f);
      hz = Math.cos(f);
    } else {
      hx /= hl;
      hz /= hl;
    }
    tx = t.root.position.x + hx * AIM_MAX_RANGE;
    tz = t.root.position.z + hz * AIM_MAX_RANGE;
    picked = 'sky';
  }

  // 5) 以实际炮口为起点：反解 炮塔方位（限位 ±135°）+ 弹道仰角（限位 −8°…+22°），
  //    使弹道精确经过鼠标所指的目标点（地形点 / 遮挡体表面点，含沙丘高度起伏）
  const muzzle = t.getMuzzle();
  aimOrigin.copy(muzzle.origin);
  t.getTurretWorldPos(aimPivot);
  const eLo = -MOUSE_ELEV_DOWN;
  const eHi = MOUSE_ELEV_UP;
  const solveFor = (px: number, pz: number, py?: number) => {
    const ddx = px - aimPivot.x;
    const ddz = pz - aimPivot.z;
    let dist = Math.hypot(ddx, ddz);
    if (dist < 1) dist = 1;
    if (dist > AIM_MAX_RANGE) dist = AIM_MAX_RANGE;
    const desiredWorldYaw = Math.atan2(ddx, ddz);
    const relRaw = wrapPi(desiredWorldYaw - t.yaw);
    const yawClamped = Math.abs(relRaw) > MOUSE_YAW_LIMIT + 1e-4;
    const relYaw = Math.max(-MOUSE_YAW_LIMIT, Math.min(MOUSE_YAW_LIMIT, relRaw));
    const worldYaw = t.yaw + relYaw;
    const dirX = Math.sin(worldYaw);
    const dirZ = Math.cos(worldYaw);
    // 方位限位后，落点投影到限位边界方向上的同距离点
    const targetX = aimPivot.x + dirX * dist;
    const targetZ = aimPivot.z + dirZ * dist;
    // 沿实际射向、从炮口到目标点的水平距离与目标高度（遮挡体表面点用其真实高度，否则取该处地形高度）
    const dh = Math.max(1, (targetX - aimOrigin.x) * dirX + (targetZ - aimOrigin.z) * dirZ);
    const tyy = py !== undefined ? py : groundAt(aimOrigin.x + dirX * dh, aimOrigin.z + dirZ * dh);
    const wantRange = dh;
    // 仰角反解：同一 240 Hz 欧拉 + 阻力弹道模型下，弹丸飞过水平距离 dh 时的高度随仰角单调递增（低伸段）
    const hLo = trajectoryHeightAt(aimOrigin, dirX, dirZ, eLo, dh) - tyy;
    const hHi = trajectoryHeightAt(aimOrigin, dirX, dirZ, eHi, dh) - tyy;
    let elev: number;
    let elevClamped = false;
    if (hLo >= 0) {
      elev = eLo;
      elevClamped = true;
    } else if (hHi <= 0) {
      elev = eHi;
      elevClamped = true;
    } else {
      let a = eLo;
      let b = eHi;
      for (let i = 0; i < 16; i++) {
        const m = (a + b) * 0.5;
        if (trajectoryHeightAt(aimOrigin, dirX, dirZ, m, dh) - tyy < 0) a = m;
        else b = m;
      }
      elev = (a + b) * 0.5;
    }
    return {
      yaw: relYaw,
      elev,
      targetX,
      targetZ,
      targetY: tyy,
      wantRange,
      dirX,
      dirZ,
      clamped: yawClamped || elevClamped,
    };
  };
  let sol = solveFor(tx, tz, hasSurfaceY ? ty : undefined);

  // 6) 移动敌坦提前量：按当前解算飞行时间迭代 2 次，把落点前移到弹着时刻的敌坦位置
  if (pickedTank && (bestVx !== 0 || bestVz !== 0)) {
    for (let it = 0; it < 2; it++) {
      const ce = Math.cos(sol.elev);
      aimDir.set(sol.dirX * ce, Math.sin(sol.elev), sol.dirZ * ce);
      const probe = predictImpact(aimOrigin, aimDir);
      const tof = probe ? probe.tof : 0;
      sol = solveFor(tx + bestVx * tof, tz + bestVz * tof);
    }
  }
  return {
    yaw: sol.yaw,
    elev: sol.elev,
    info: {
      picked,
      hitKind,
      targetX: sol.targetX,
      targetZ: sol.targetZ,
      targetY: sol.targetY,
      wantRange: sol.wantRange,
      clamped: sol.clamped,
    },
  };
}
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
  if (drones) {
    const lblDrone = $('lbl-drone');
    if (lblDrone) lblDrone.textContent = `B · ${drones.podsFree()}/6`;
  }

  if (lastShotView) {
    $('val-solver').textContent = `本地 · ${lastShotView.solver}`;
    $('val-range').textContent = `${lastShotView.range.toFixed(1)} m`;
    $('val-tof').textContent = `${lastShotView.time_of_flight.toFixed(3)} s`;
    $('val-apex').textContent = `${Math.max(0, lastShotView.apex).toFixed(1)} m`;
    const im = lastShotView.impact;
    $('val-impact').textContent = `${im[0].toFixed(1)}, ${im[2].toFixed(1)}`;
    const hitEl = $('val-hit');
    if (hitEl) hitEl.textContent = lastShotView.hit_kind ? (HIT_KIND_LABEL[lastShotView.hit_kind] ?? lastShotView.hit_kind) : '—';
  }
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
// 主炮开火：**同步出膛**（纯前端本地火控，零网络请求）。同一调用栈内完成 炮口闪光 / 音效 / 后坐 / 弹道解算 /
// 弹丸发射 / HUD 更新；求解器同时考虑地形与场景遮挡体（晶柱 / 残骸 / 岩石 / 台地 / 环轨 / 敌坦）。
function fireMain(): void {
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
  const req: FireRequest = { origin, dir, muzzle_velocity: 260 };

  // 0 帧延迟：同一调用栈内完成 炮口闪光 / 音效 / 后坐 / 弹道解算 / 弹丸发射 / HUD 更新
  // v10：炮口激波（马赫盘/激波锥）+ 浓烟 + 制退器左右侧向喷流/后向泄流（BrakeInfo 由火炮实时位姿给出）
  effects.muzzleFlash(m.origin, m.dir, tank.getBrakeInfo());
  sound.play('cannon', { gain: 1.1, rate: 0.97 + Math.random() * 0.06 });
  tank.triggerRecoil();

  const solLocal = solveFire(req);

  effects.spawnShot(solLocal, {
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
  lastShotView = solLocal;
  localShots.unshift({
    id: solLocal.shot_id,
    at: Date.now() / 1000,
    range: solLocal.range,
    tof: solLocal.time_of_flight,
    apex: solLocal.apex,
    speed: solLocal.muzzle_velocity,
    impact: solLocal.impact,
    hit_kind: solLocal.hit_kind,
  });
  localShots = localShots.slice(0, 12);
  renderShotList(localShots);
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

/** v10：放飞一架「蜂群」折叠翼无人机（占用一个空闲弹射管：垂直弹射 → 展开机翼 → 倾转前飞 → 绕车盘旋） */
function launchDrone(): void {
  if (!tank || !drones) return;
  if (disabledTimer > 0) {
    showToast('车辆瘫痪中…');
    return;
  }
  const pod = drones.launch();
  if (pod < 0) {
    showToast('无人机全部在空中 · 等待返航复位', 1200);
    return;
  }
  sound.play('droneLaunch', { gain: 0.95 });
  showToast(`无人机 D${String(pod + 1).padStart(2, '0')} 气压弹射 · 展开机翼放飞 · 待命 ${drones.podsFree()}/6`, 1500);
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

function resetCamera(quiet = false): void {
  if (!tank) return;
  const base = tank.root.position;
  tmpVec.copy(CAM_BEHIND_OFFSET).applyAxisAngle(new THREE.Vector3(0, 1, 0), tank.yaw);
  camera.position.set(base.x + tmpVec.x, base.y + CAM_BEHIND_OFFSET.y, base.z + tmpVec.z);
  controls.target.set(base.x, base.y + CAM_TARGET_Y, base.z);
  controls.update();
  clampCameraAboveTerrain();
  aimDirty = true;
  if (!quiet) showToast('视角已复位（车后视角）');
}

/** 相机贴地保护：镜头不得沉入沙丘表面（低洼处 / 大俯仰角时保持离地 ≥ 1.15 m） */
function clampCameraAboveTerrain(): void {
  if (!hasRelief()) return;
  const gy = groundAt(camera.position.x, camera.position.z);
  if (camera.position.y < gy + 1.15) camera.position.y = gy + 1.15;
}

// ---------------------------------------------------------------------------
// 关卡选择：赤漠棱镜（默认）/ 试炼场
// ---------------------------------------------------------------------------
type LevelId = 'desert' | 'trial';
const LEVEL_STORAGE_KEY = 'ark9_level_v1';
const LEVEL_META: Record<LevelId, { name: string; short: string; en: string }> = {
  desert: { name: '赤漠棱镜', short: '赤漠', en: 'SCARLET DUNES · PRISM RIFT' },
  trial: { name: '试炼场', short: '试炼', en: 'TRIAL RANGE' },
};
function resolveInitialLevel(): LevelId {
  const q = (urlParams.get('level') || '').toLowerCase();
  if (q === 'trial' || q === 'desert') return q;
  try {
    const saved = window.localStorage.getItem(LEVEL_STORAGE_KEY);
    if (saved === 'trial' || saved === 'desert') return saved;
  } catch { /* ignore */ }
  return 'desert';
}
let currentLevel: LevelId = resolveInitialLevel();
let desertAvailable = false;
const levelToggleT = { last: 0 };

function isLevelPanelOpen(): boolean {
  return !$('level-panel').classList.contains('hidden');
}
function updateLevelUI(): void {
  const meta = LEVEL_META[currentLevel];
  const chip = $('level-chip-text');
  if (chip) chip.textContent = `关卡 · ${meta.name}`;
  const lbl = $('lbl-level');
  if (lbl) lbl.textContent = `L · ${meta.short}`;
  const chipBtn = $('level-chip');
  if (chipBtn) chipBtn.title = `选择关卡 (L) · 当前：${meta.name}`;
  document.querySelectorAll<HTMLButtonElement>('.level-card').forEach((card) => {
    const id = card.dataset.level as LevelId;
    card.classList.toggle('active', id === currentLevel);
    if (id === 'desert') card.disabled = !desertAvailable;
  });
}
function toggleLevelPanel(force?: boolean): void {
  const panel = $('level-panel');
  const shouldOpen = force ?? panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !shouldOpen);
  if (shouldOpen) {
    if (isQualityPanelOpen()) toggleQualityPanel(false);
    updateLevelUI();
  } else {
    (document.activeElement as HTMLElement | null)?.blur?.();
  }
}
function applyLevelEnvironment(id: LevelId): void {
  const desert = id === 'desert' && desertAvailable;
  ground.visible = !desert;
  farGround.visible = !desert;
  groundMarks.visible = !desert;
  desertLevel.setVisible(desert);
  // 地面高度场切换：沙漠 = desertHeight（沙丘 + 河床浅谷）；试炼场 = 平面 0
  setGroundProvider(desert ? desertHeight : null);
  // 遮挡体切换：沙漠 = 道具碰撞体（晶柱 / 残骸 / 岩石 / 台地 / 环轨）；试炼场 = 无障碍
  if (desert) setStaticColliders(desertLevel.colliders);
  else clearObstacles();
  applyTheme(desert ? DESERT_SNAPSHOT : TRIAL_THEME);
  sound.setEnvironment(desert ? 'desert' : 'trial');
  if (tank) {
    tank.bounds = desert
      ? { xMin: -(DESERT_FLAT.xMax - 18), xMax: DESERT_FLAT.xMax - 18, zMin: DESERT_FLAT.zMin + 18, zMax: DESERT_FLAT.zMax - 18 }
      : null;
  }
  updateLevelUI();
}
function resetBattleForLevel(): void {
  if (!tank) return;
  keys.clear();
  hold.forward = hold.back = hold.left = hold.right = false;
  document.querySelectorAll('.pad.active').forEach((b) => b.classList.remove('active'));
  // 车体 / 炮塔复位
  tank.pos.set(0, 0, 0);
  tank.yaw = 0; tank.speed = 0; tank.yawRate = 0; tank.odometer = 0;
  tank.turretYawAngle = 0; tank.turretYawTarget = 0;
  tank.elev = 0; tank.elevTarget = 0;
  tank.mouseAimEnabled = false; tank.mouseAimYaw = 0; tank.mouseAimElev = 0;
  tank.root.position.set(0, 0, 0);
  tank.root.rotation.set(0, 0, 0);
  tank.rcwsHasTarget = false; tank.rcwsTarget = null;
  // 立即贴合当前关卡地形（沙漠出生点沙丘高度），清除俯仰/侧倾
  tank.snapToTerrain();
  tank.syncWorld();
  tank.aimPoint.set(0, groundAt(0, 320) + 1.1, 320);
  prevTankPos.copy(tank.root.position);
  // 战斗状态复位
  ammo = 24; reloading = false; fireCooldown = 0;
  playerArmor = 100; disabledTimer = 0; invulnerableUntil = 0;
  rcwsBurstLeft = 0; rcwsCooldown = 0; rcwsBurstTimer = 0;
  rcwsTargetId = null; rcwsTargetSoldier = null;
  pendingHits.length = 0;
  aimOverride = false; aimDirty = true;
  lastPrediction = null; lastShotView = null;
  localShots = [];
  renderShotList(localShots);
  effects.clearAll();
  drones?.reset();
  trackMarks?.reset();
  enemyTanks?.deploy(tank.pos, tank.yaw);
  soldiers?.spawnWave(tank.pos, tank.yaw);
  resetCamera(true);
  updateHud();
}
function switchLevel(id: LevelId, opts: { silent?: boolean; reset?: boolean; persist?: boolean } = {}): void {
  if (id === 'desert' && !desertAvailable) {
    showToast('沙漠关卡不可用（素材加载失败）', 1600);
    return;
  }
  const changed = id !== currentLevel;
  currentLevel = id;
  if (opts.persist !== false) {
    try { window.localStorage.setItem(LEVEL_STORAGE_KEY, id); } catch { /* ignore */ }
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('level', id);
      window.history.replaceState(null, '', u.toString());
    } catch { /* ignore */ }
  }
  applyLevelEnvironment(id);
  if (opts.reset !== false && tank) resetBattleForLevel();
  updateLevelUI();
  if (!opts.silent) {
    const m = LEVEL_META[id];
    showToast(id === 'desert' ? `关卡 · ${m.name}（${m.en}）` : `关卡 · ${m.name}（${m.en}）`, 1700);
  }
  if (changed) sound.play('ui', { gain: 0.7 });
}
($('level-chip') as HTMLButtonElement | null)?.addEventListener('click', (e) => {
  (e.currentTarget as HTMLElement).blur();
  toggleLevelPanel();
});
($('level-close') as HTMLButtonElement | null)?.addEventListener('click', () => toggleLevelPanel(false));
document.querySelectorAll<HTMLButtonElement>('.level-card').forEach((card) => {
  card.addEventListener('click', () => {
    const id = card.dataset.level as LevelId;
    card.blur();
    const now = performance.now();
    if (now - levelToggleT.last < 350) return;
    levelToggleT.last = now;
    if (id === currentLevel) {
      toggleLevelPanel(false);
      return;
    }
    switchLevel(id, { reset: true });
    toggleLevelPanel(false);
  });
});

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
  // 画质面板内输入控件（滑块/下拉框）保留原生键盘行为，避免方向键/空格误触发驾驶或开火
  const tgt = e.target as HTMLElement | null;
  if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA')) {
    if (e.code === 'Escape') tgt.blur();
    return;
  }
  if (DRIVE_CODES.has(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Escape' && isLevelPanelOpen()) { toggleLevelPanel(false); return; }
  if (e.code === 'Escape' && isQualityPanelOpen()) { toggleQualityPanel(false); return; }
  if (e.code === 'Space') void fireMain();
  else if (e.code === 'KeyP') toggleQualityPanel();
  else if (e.code === 'KeyL') toggleLevelPanel();
  else if (e.code === 'KeyX') toggleDeploy();
  else if (e.code === 'KeyG') reload();
  else if (e.code === 'KeyR') resetCamera();
  else if (e.code === 'KeyV') mgBurst();
  else if (e.code === 'KeyF') toggleAps();
  else if (e.code === 'KeyT') toggleRcwsAuto();
  else if (e.code === 'KeyM') toggleSound();
  else if (e.code === 'KeyB') launchDrone();
  else if (e.code === 'KeyH') $('hint-bar').classList.toggle('hidden');
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  hold.forward = hold.back = hold.left = hold.right = false;
  document.querySelectorAll('.pad.active').forEach((b) => b.classList.remove('active'));
});

// 指针：鼠标位置直接控炮；左/右键拖动都交给 OrbitControls 绕坦克旋转视角（禁平移）；左键轻点开火
// 触屏（pointerType === 'touch'）：单指拖动/点按移动准星并实时解算炮塔+仰角+弹道（不锁炮管、不转视角），轻点开火；
// 双指手势交给 OrbitControls（DOLLY_ROTATE 缩放+旋转视角），多指期间取消开火并忽略第二根手指的移动。
const activeTouches = new Set<number>();
let primaryTouchId = -1;
let touchUsed = false;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', () => { aimDirty = true; }, { passive: true });
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') {
    touchUsed = true;
    // 双指捏合/旋转期间不改准星；只跟随主手指
    if (activeTouches.size > 1 || e.pointerId !== primaryTouchId) return;
  }
  pointerInside = true;
  pointerClient.x = e.clientX;
  pointerClient.y = e.clientY;
  pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  aimOverride = false;
  aimDirty = true;
  if (pointerDragging && Math.hypot(e.clientX - dragDownPos.x, e.clientY - dragDownPos.y) > 6) pointerMoved = true;
});
canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'touch') return; // 触屏抬起后保留准星与瞄准点（无 hover 概念）
  pointerInside = false;
});
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    if (!touchUsed) {
      touchUsed = true;
      showToast('单指拖动移动准星瞄准 · 轻点开火 · 双指缩放/旋转视角', 3600);
    }
    activeTouches.add(e.pointerId);
    if (primaryTouchId < 0) primaryTouchId = e.pointerId;
    if (e.pointerId === primaryTouchId && activeTouches.size === 1) {
      // 主手指按下：准星立即移到手指处并重解弹道（不进入 viewDragging —— 炮管不锁定）
      pointerInside = true;
      pointerClient.x = e.clientX;
      pointerClient.y = e.clientY;
      pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
      aimOverride = false;
      aimDirty = true;
      pointerDragging = true;
      pointerMoved = false;
      dragDownPos = { x: e.clientX, y: e.clientY, t: performance.now() };
    } else {
      // 第二根手指落下：进入双指视角手势，取消本次轻点开火
      pointerMoved = true;
      pointerDragging = false;
    }
    return;
  }
  viewDragging = true;
  reticleEl.classList.add('locked');
  aimReadout.classList.add('locked');
  if (e.button !== 0) return;
  pointerDragging = true;
  pointerMoved = false;
  dragDownPos = { x: e.clientX, y: e.clientY, t: performance.now() };
});
window.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch') {
    activeTouches.delete(e.pointerId);
    const wasPrimary = e.pointerId === primaryTouchId;
    if (activeTouches.size === 0) primaryTouchId = -1;
    if (!wasPrimary || !pointerDragging) return;
    pointerDragging = false;
    aimDirty = true;
    const dt = performance.now() - dragDownPos.t;
    // 触屏轻点开火：阈值放宽到 550ms（低帧率机型上 pointerdown→pointerup 的墙钟时间会被长帧拉长）
    if (!pointerMoved && dt < 550) void fireMain();
    return;
  }
  viewDragging = false;
  aimDirty = true;
  reticleEl.classList.remove('locked');
  aimReadout.classList.remove('locked');
  if (e.button !== 0 || !pointerDragging) return;
  pointerDragging = false;
  const dt = performance.now() - dragDownPos.t;
  if (!pointerMoved && dt < 380) void fireMain();
});
canvas.addEventListener('pointercancel', (e) => {
  if (e.pointerType === 'touch') {
    activeTouches.delete(e.pointerId);
    if (activeTouches.size === 0) primaryTouchId = -1;
    pointerDragging = false;
    return;
  }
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
    else if (act === 'drone') launchDrone();
    else if (act === 'deploy') toggleDeploy();
    else if (act === 'reload') reload();
    else if (act === 'aps') toggleAps();
    else if (act === 'auto') toggleRcwsAuto();
    else if (act === 'sound') toggleSound();
    else if (act === 'quality') toggleQualityPanel();
    else if (act === 'level') toggleLevelPanel();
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

// 性能统计（帧间隔真实墙钟计时，不受 dt 上限影响）——仅用于显示/调试，**不参与任何画质自动调整**
let perfFrames = 0;
let perfWallAcc = 0; // 秒
let perfEmaMs = 16.7;
let perfFps = 0;
let lastFrameStamp = 0;

// 准星 DOM 写入缓存：位置/文案无变化时不触碰样式与布局
let retX = NaN, retY = NaN, retShow: boolean | null = null, retLocked: boolean | null = null, retText = '';

function updateReticleDom(): void {
  const show = pointerInside;
  if (show !== retShow) {
    retShow = show;
    reticleEl.classList.toggle('visible', show);
    aimReadout.classList.toggle('visible', show);
  }
  if (pointerClient.x !== retX || pointerClient.y !== retY) {
    retX = pointerClient.x;
    retY = pointerClient.y;
    const tf = `translate3d(${retX}px, ${retY}px, 0)`;
    reticleEl.style.transform = tf;
    aimReadout.style.transform = tf;
  }
  if (viewDragging !== retLocked) {
    retLocked = viewDragging;
    reticleEl.classList.toggle('locked', viewDragging);
    aimReadout.classList.toggle('locked', viewDragging);
  }
  if (tank) {
    let text: string;
    if (viewDragging) {
      text = '视角旋转中 · 炮管锁定';
    } else {
      const yawDeg = (tank.mouseAimYaw * 180) / Math.PI;
      const elevDeg = (tank.mouseAimElev * 180) / Math.PI;
      let tail = lastPrediction ? ` · 落点 ${lastPrediction.range.toFixed(0)} m` : '';
      if (lastAimInfo.picked === 'tank') tail = ' · 锁定 敌坦';
      else if (lastAimInfo.picked === 'soldier') tail = ' · 锁定 步兵';
      else if (lastAimInfo.picked === 'obstacle' && lastAimInfo.hitKind) tail = ` · 遮挡 ${HIT_KIND_LABEL[lastAimInfo.hitKind] ?? lastAimInfo.hitKind}`;
      if (lastAimInfo.clamped) tail += ' · 限位';
      text = `炮塔 ${yawDeg >= 0 ? '+' : ''}${yawDeg.toFixed(0)}° · 仰角 ${elevDeg >= 0 ? '+' : ''}${elevDeg.toFixed(1)}°${tail}`;
    }
    if (text !== retText) {
      retText = text;
      aimReadout.textContent = text;
    }
  }
}

function frame(): void {
  requestAnimationFrame(frame);
  if (!started) return;
  const nowStamp = performance.now();
  const wallMs = lastFrameStamp > 0 ? Math.min(2000, nowStamp - lastFrameStamp) : 0;
  lastFrameStamp = nowStamp;
  if (wallMs > 0) {
    perfEmaMs = perfEmaMs * 0.88 + wallMs * 0.12;
    perfFps = 1000 / Math.max(1e-3, perfEmaMs);
    perfFrames++;
    perfWallAcc += wallMs / 1000;
    // 注意：此处不做也不允许做任何自动画质/分辨率降档——画质只由用户在画质菜单手动设定
  }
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
    // 动态遮挡体：敌军坦克包围球（鼠标拾取 / 弹道落点 / 指示器 / 开火共用同一组碰撞体）
    if (enemyTanks) setDynamicSpheres(enemyTanks.getAimTargets());
    else setDynamicSpheres([]);

    // 鼠标指哪打哪：光标射线拾取敌军或地面落点 → 炮塔方位（±135°）+ 仰角（+22°…−8°）按 240 Hz 弹道自动反解，
// 落点指示器按实际炮口位姿实时显示弹着点；拖动旋转视角时冻结瞄准，不改变炮口指向
    if (!aimOverride) {
      aimAccum += rawDt;
      if (pointerInside && !viewDragging) {
        // 鼠标移动/滚轮时立即重解；静止时降到 30 Hz（原每帧 60–240 Hz 全量二分）
        if (aimDirty || aimAccum >= 1 / 30) {
          aimDirty = false;
          aimAccum = 0;
          const solved = solveMouseAim(tank);
          tank.mouseAimEnabled = true;
          tank.mouseAimYaw = solved.yaw;
          tank.mouseAimElev = solved.elev;
          lastAimInfo = {
            ...solved.info,
            yawDeg: (solved.yaw * 180) / Math.PI,
            elevDeg: (solved.elev * 180) / Math.PI,
          };
        }
      } else if (!tank.mouseAimEnabled) {
        // 尚未移动鼠标：默认瞄准正前方 320 m 地面（远距离演示弹道）
        const fx = Math.sin(tank.yaw + tank.turretYawAngle);
        const fz = Math.cos(tank.yaw + tank.turretYawAngle);
        const ax = tank.root.position.x + fx * 320;
        const az = tank.root.position.z + fz * 320;
        tank.aimPoint.set(ax, groundAt(ax, az) + 1.1, az);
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

    if (!simFrozen) {
      // 玩家单车物理：20 Hz 子步（最多 8 步），随后同步一次世界矩阵供炮口/指示器/武器使用
      for (let s = 0; s < steps; s++) tank.update(dt, input);
      tank.syncWorld();
      // 步兵 / 敌坦 / APS：低帧率时最多拆成 2 个子步，不再随玩家子步数（最多 8）成倍重复执行；
      // 步兵传入 camera 以启用视锥显隐（画外步兵跳过骨骼动画与持枪姿态更新，AI 照常推进）
      const wSteps = Math.min(steps, 2);
      const wdt = dtSim / wSteps;
      for (let s = 0; s < wSteps; s++) {
        if (soldiers) soldiers.update(wdt, tank, camera);
        if (enemyTanks) enemyTanks.update(wdt, tank, camera.position);
        if (aps && enemyTanks) {
          const got = aps.update(wdt, enemyTanks.getThreats());
          if (got) {
            showToast('主动防御 APS · 拦截成功', 1200);
          }
        }
      }
    } else {
      tank.syncWorld();
    }
    updateWeapons(dtSim);
    // v10：履带轨迹（双履带贴地压痕带，随行驶距离铺设）与「蜂群」无人机编队（弹射 → 展翼 → 倾转 → 绕飞）
    if (!simFrozen) {
      trackMarks?.update(dtSim, tank.root, tank.speed, tank.yawRate);
      drones?.update(dtSim);
    }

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
      dustAcc += dtSim * (6 + motionAmt * 15) * quality.fxDensity;
      while (dustAcc >= 1) {
        dustAcc -= 1;
        const sideSign = Math.random() > 0.5 ? 1 : -1;
        const world = tank.root.localToWorld(tmpVec.set(sideSign * (0.85 + Math.random() * 0.15), 0.14, -3.0 - Math.random() * 0.8));
        const velW = tmpVec2.set(sideSign * 0.4, 0.9 + Math.random() * 0.8, -1.2 - Math.random() * 1.4).applyQuaternion(tank.root.quaternion);
        effects.dust(world, velW, 0.75 + Math.random() * 0.7);
      }
    } else {
      dustAcc = 0;
    }

    // 尾部散热：空气热浪粒子 + 屏幕空间折射扰动（可在画质菜单手动关闭）
    if (quality.heat) {
      const heatIntensity = 0.58 + Math.min(0.42, Math.abs(tank.speed) / 6.2 * 0.3 + Math.abs(input.throttle) * 0.12);
      const exhaustWorld = tank.root.localToWorld(tmpVec2.set(0, 1.9, -3.2));
      heatPass.updateSource(exhaustWorld, camera, tank.time, heatIntensity);
      heatAcc += dtSim * (12 + heatIntensity * 20) * quality.fxDensity;
      let heatGuard = 0;
      while (heatAcc >= 1 && heatGuard < 18) {
        heatGuard++;
        heatAcc -= 1;
        const sideSign = Math.random() > 0.5 ? 1 : -1;
        const p = tank.root.localToWorld(tmpVec.set(sideSign * (0.3 + Math.random() * 0.55), 1.58 + Math.random() * 0.1, -2.7 - Math.random() * 0.55));
        const vw = tmpVec2.set((Math.random() - 0.5) * 0.4 + sideSign * 0.12, 1.3 + Math.random() * 1.1, -0.8 - Math.random() * 0.7).applyQuaternion(tank.root.quaternion);
        effects.heatPuff(p, vw, 0.7 + Math.random() * 0.55);
      }
    } else {
      heatAcc = 0;
    }
  }

  if (!freeCamera) {
    controls.update();
    clampCameraAboveTerrain();
  }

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

  // 沙漠关卡环境动画：沙暴幕滚动 / 风沙粒子 / 棱镜脉动 / 风声（使用真实帧间隔，模拟冻结时仍保持氛围流动）
  if (desertLevel.ready) desertLevel.update(rawDt, camera);
  sound.updateEnv(rawDt);

  // 指示器：仅保留弹道落点指示器（橙色落点环 + 脉冲环 + 图钉 + 标线，由实际炮口位姿按 240 Hz 弹道实时预测）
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

  // 统计整帧（主场景 + 阴影 + 泛光 + 热浪 + 输出）的 draw call / 三角形数
  renderer.info.reset();
  composer.render();
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
async function boot(): Promise<void> {
  try {
    setLoad(8, '正在初始化 WebGL 渲染器与后期管线…');
    await new Promise((r) => setTimeout(r, 30));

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
    tank.syncWorld();
    indicators = new Indicators(scene);
    // v10：履带轨迹带 + 「蜂群」无人机编队（复用 GLB 弹射管内折叠无人机节点的 PBR 材质）
    trackMarks = new TrackMarks(scene);
    drones = new DroneSquad(scene, tank, effects);
    prevTankPos.copy(tank.root.position);

    // 默认车后视角
    camera.position.copy(CAM_BEHIND_OFFSET);
    controls.target.set(0, CAM_TARGET_Y, 0);
    controls.update();

    setLoad(82, '加载写实敌军步兵（Mixamo 高模 ×9 · 6 段动作剪辑）…');
    const soldierUrl = `${baseUrl}models/enemy_soldier.glb`.replace(/([^:]\/)\/+/g, '$1');
    const soldierGltf = await loader.loadAsync(soldierUrl);

    setLoad(88, '加载沙漠关卡「赤漠棱镜」：Blender 素材 + PBR 贴图 + 沙暴幕…');
    try {
      await desertLevel.load(baseUrl, renderer);
      desertAvailable = true;
    } catch (err) {
      console.warn('[ARK9] 沙漠关卡加载失败，将回退至试炼场：', err);
      desertAvailable = false;
    }
    // 依据 URL / localStorage 决定初始关卡；若沙漠不可用则回退试炼场（不写入 localStorage）
    if (currentLevel === 'desert' && !desertAvailable) currentLevel = 'trial';
    applyLevelEnvironment(currentLevel);
    // 出生即贴合地形（沙漠出生点位于沙丘脊侧），相机同步对齐车体高度
    tank.snapToTerrain();
    tank.syncWorld();
    prevTankPos.copy(tank.root.position);
    resetCamera(true);

    setLoad(92, '部署敌军：三三制步兵 ×9 / 敌坦 ×2 / 主动防御系统…');
    enemyTanks = new EnemyTanks(scene, baseTankScene!, effects, {
      onPlayerDamage: (dmg, from, impact) => damagePlayer(dmg, from, impact),
    });
    enemyTanks.deploy(tank.pos, tank.yaw);
    soldiers = new EnemySoldiers(scene, soldierGltf, effects, {
      onPlayerDamage: (dmg) => damagePlayer(dmg, tank!.root.position),
    });
    soldiers.spawnWave(tank.pos, tank.yaw);
    aps = new ApsSystem(effects, enemyTanks, () => tank!.root.position);

    // 模型 / 步兵 / 沙漠贴图全部入场后，按当前（已保存/默认）画质强制刷新各向异性、阴影、泛光、热浪与粒子密度，再预热着色器
    appliedAniso = -1;
    setQuality(quality, false);

    // 预热：先生成一套特效对象并让渲染器预编译全部着色器（含固定点光源池 + 沙漠关卡材质），开火/切关卡不再重编译
    setLoad(95, '预热特效池与着色器缓存…');
    effects.warmup();
    const keepLevelVisible = desertAvailable ? currentLevel === 'desert' : false;
    if (desertLevel.ready) desertLevel.setVisible(true);
    try {
      await renderer.compileAsync(scene, camera);
    } catch {
      renderer.compile(scene, camera);
    }
    if (desertLevel.ready) desertLevel.setVisible(keepLevelVisible);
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
      // ---- v10 调试接口：无人机 / 履带轨迹 / 雷达 / 制退器 / 特效池状态 ----
      launchDrone,
      // 无头探针用：在 freezeSim(true) 状态下以 0.05 s 子步手动推进无人机状态机（逐阶段截图 / 精确取样）
      droneTick: (dt: number) => {
        if (!drones || !(dt > 0)) return;
        const n = Math.max(1, Math.min(800, Math.ceil(dt / 0.05)));
        const h = dt / n;
        for (let i = 0; i < n; i++) drones.update(h);
      },
      drones: () => drones?.debugState() ?? null,
      trackMarks: () => trackMarks?.debugState() ?? null,
      radar: () => tank?.getRadarDebug() ?? null,
      brake: () => {
        if (!tank) return null;
        const b = tank.getBrakeInfo();
        return {
          center: b.center.toArray().map((v) => Number(v.toFixed(3))),
          left: b.left.toArray().map((v) => Number(v.toFixed(3))),
          right: b.right.toArray().map((v) => Number(v.toFixed(3))),
          back: b.back.toArray().map((v) => Number(v.toFixed(3))),
          forward: b.forward.toArray().map((v) => Number(v.toFixed(3))),
          caliber: b.caliber,
        };
      },
      fxDebug: () => effects.debugState(),
      fxClear: () => effects.clearAll(),
      podsVisible: () => (tank ? Array.from({ length: tank.dronePodCount() }, (_, i) => tank!.getDronePodObject(i)?.visible ?? null) : null),
      resetCamera,
      toggleAps,
      toggleRcwsAuto,
      toggleSound,
      mgBurst,
      indicator: () => indicators?.debugState ?? null,
      aim: () => lastAimInfo,
      prediction: () =>
        lastPrediction
          ? {
              range: lastPrediction.range,
              tof: lastPrediction.tof,
              apex: lastPrediction.apex,
              kind: lastPrediction.kind,
              impact: lastPrediction.impact.toArray(),
            }
          : null,
      releaseManual: () => tank?.releaseManualMode(),
      aimAt: (x: number, z: number) => {
        if (tank) {
          tank.mouseAimEnabled = false;
          tank.aimPoint.set(x, groundAt(x, z) + 1.2, z);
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
      suspension: () => tank?.getSuspensionDebug() ?? null,
      heat: () => ({
        enabled: quality.heat,
        strength: Number((quality.heat ? heatPass.strength : 0).toFixed(3)),
        hotspot: [Number((heatPass.uniforms.uSource.value as THREE.Vector2).x.toFixed(3)), Number((heatPass.uniforms.uSource.value as THREE.Vector2).y.toFixed(3))],
        radius: [(heatPass.uniforms.uRadius.value as THREE.Vector2).x, (heatPass.uniforms.uRadius.value as THREE.Vector2).y],
      }),
      // 画质调试接口：读取当前画质（含生效值）、切换预设或手动修改单项，打开/关闭画质面板
      quality: () => ({
        ...quality,
        effectiveAnisotropy: Math.max(1, Math.min(quality.anisotropy, MAX_ANISO)),
        maxAnisotropy: MAX_ANISO,
        pixelRatio: curDpr,
        resolution: [Math.round(window.innerWidth * curDpr), Math.round(window.innerHeight * curDpr)],
        shadowEnabled: sun.castShadow,
        shadowMapSize: sun.castShadow ? sun.shadow.mapSize.x : 0,
        bloomEnabled: bloom.enabled,
        heatEnabled: heatPass.enabled,
        fxDensityApplied: effects.density,
        autoAdjust: false,
        panelOpen: isQualityPanelOpen(),
      }),
      preset: (name: Exclude<QualityPresetName, 'custom'>) => selectQualityPreset(name),
      setQuality: (patch: Partial<QualitySettings>) => patchQuality(patch),
      openQuality: (on: boolean) => toggleQualityPanel(on),
      // 关卡调试接口
      level: () => ({
        current: currentLevel,
        meta: LEVEL_META[currentLevel],
        available: { desert: desertAvailable, trial: true },
        panelOpen: isLevelPanelOpen(),
        desert: desertLevel.debugInfo(),
        theme: {
          exposure: Number(renderer.toneMappingExposure.toFixed(3)),
          sunOffset: sunOffset.toArray().map((v) => Number(v.toFixed(2))),
          shadowExtent: sun.shadow.camera.right,
          shadowFar: sun.shadow.camera.far,
          fog: scene.fog instanceof THREE.Fog ? [scene.fog.near, scene.fog.far] : null,
          bloom: { strength: Number(bloom.strength.toFixed(2)), radius: Number(bloom.radius.toFixed(2)), threshold: Number(bloom.threshold.toFixed(2)) },
          groundVisible: ground.visible,
          desertVisible: desertLevel.group.visible,
        },
      }),
      setLevel: (id: string, opts: { silent?: boolean; reset?: boolean; persist?: boolean } = {}) => switchLevel(id as LevelId, opts),
      openLevel: (on: boolean) => toggleLevelPanel(on),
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
        camera.updateMatrixWorld(true);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      },
      groundY: (x: number, z: number) => groundAt(x, z),
      // 可翻越矮岩清单（自动化探针：验证负重轮/履带翻越障碍；按离出生点距离排序）
      climbRocks: () => {
        if (currentLevel !== 'desert' || !desertAvailable) return [];
        const out: Array<{ x: number; z: number; top: number; ground: number; rise: number; rx: number; rz: number }> = [];
        for (const c of desertLevel.colliders) {
          if (c.kind !== 'rock' || c.type !== 'ellipsoid') continue;
          const g = groundAt(c.cx, c.cz);
          const rise = c.maxY - g;
          if (rise >= 0.3 && rise <= 0.9) {
            out.push({
              x: Number(c.cx.toFixed(2)),
              z: Number(c.cz.toFixed(2)),
              top: Number(c.maxY.toFixed(2)),
              ground: Number(g.toFixed(2)),
              rise: Number(rise.toFixed(2)),
              rx: Number(c.rx.toFixed(2)),
              rz: Number(c.rz.toFixed(2)),
            });
          }
        }
        out.sort((a, b) => a.x * a.x + a.z * a.z - (b.x * b.x + b.z * b.z));
        return out.slice(0, 24);
      },
      // 遮挡体调试接口：静态碰撞体数量 / 网格单元数 / 动态球数；某点是否位于遮挡体内；视线遮挡判定
      obstacles: () => obstacleStats(),
      blockerAt: (x: number, y: number, z: number) => pointInAny(x, y, z),
      // 世界坐标 → 归一化设备坐标（自动化探针把鼠标移到场景中指定物体的屏幕位置）；先强制刷新相机矩阵，避免读出上一帧位姿
      project: (x: number, y: number, z: number): [number, number, number] => {
        camera.updateMatrixWorld(true);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
        const v = new THREE.Vector3(x, y, z).project(camera);
        return [v.x, v.y, v.z];
      },
      programKeys: () => (renderer.info.programs || []).map((p: { name?: string; cacheKey?: string }) => (p.name || '?') + '#' + String(p.cacheKey || '').length + ':' + String(p.cacheKey || '').slice(0, 140)),
      renderInfo: () => ({
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        programs: renderer.info.programs?.length ?? 0,
      }),
      // 性能面板/自动化探针：帧率（真实墙钟 EMA）、DPR、整帧 draw call / 三角形数、常驻显存对象计数
      perf: () => {
        let meshes = 0;
        let visibleMeshes = 0;
        let skinned = 0;
        scene.traverseVisible((o) => {
          const me = o as THREE.Mesh;
          if (me.isMesh) {
            visibleMeshes++;
            if ((me as THREE.SkinnedMesh).isSkinnedMesh) skinned++;
          }
        });
        scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
        return {
          fps: Number(perfFps.toFixed(2)),
          frameMs: Number(perfEmaMs.toFixed(1)),
          dpr: Number(curDpr.toFixed(2)),
          quality: quality.preset,
          autoAdjust: false,
          shadowEnabled: sun.castShadow,
          shadowMapSize: sun.castShadow ? sun.shadow.mapSize.x : 0,
          bloomEnabled: bloom.enabled,
          heatEnabled: heatPass.enabled,
          fxDensity: effects.density,
          frames: perfFrames,
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          programs: renderer.info.programs?.length ?? 0,
          meshes,
          visibleMeshes,
          skinned,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
        };
      },
      state: () => ({
        speed: tank?.speed,
        yaw: tank?.yaw,
        yawRate: tank?.yawRate,
        pos: tank ? tank.root.position.toArray() : [0, 0, 0],
        ground: tank ? Number(groundAt(tank.root.position.x, tank.root.position.z).toFixed(2)) : 0,
        tilt: tank ? [Number((tank.tiltPitch * 180 / Math.PI).toFixed(2)), Number((tank.tiltRoll * 180 / Math.PI).toFixed(2))] : [0, 0],
        odo: tank?.odometer,
        turretYaw: tank?.turretYawAngle,
        elev: tank?.elev,
        deploy: tank?.deploy,
        ammo,
        lastShot: lastShotView,
        solverMode: 'local-frontend',
        camera: camera.position.toArray(),
        target: controls.target.toArray(),
        indicator: indicators?.debugState ?? null,
        aim: lastAimInfo,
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
        dpr: curDpr,
        fps: Number(perfFps.toFixed(1)),
        frameMs: Number(perfEmaMs.toFixed(1)),
        quality: quality.preset,
        qualityPanelOpen: isQualityPanelOpen(),
        level: currentLevel,
        desertReady: desertAvailable,
        levelPanelOpen: isLevelPanelOpen(),
      }),
      stats,
    };
  } catch (err) {
    console.error(err);
    loadingEl.classList.add('error');
    $('load-text').textContent = `加载失败：${(err as Error)?.message ?? err}（请确认通过 Vite 开发服务器或静态托管访问本站）`;
  }
}

frame();
void boot();