import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BloomPass } from './bloom';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import './style.css';
import { TankRig, type DriveInput } from './tank';
import type { TankLodTemplate } from './tank_lod';
import { Effects, blastSeries } from './effects';
import { predictImpact, trajectoryHeightAt, type BallisticPrediction } from './indicators';
import { applyArk9Materials } from './materials';
import { sound } from './audio';
import { HeatHazePass } from './heatHaze';
import { VolumetricFogPass } from './volumetric';
import { EnemySoldiers, type Soldier } from './enemy_soldier';
import { EnemyTanks, type HitContext } from './enemy_tanks';
import type { HitReport, HitZoneId } from './armor';
import { HitCam } from './hitcam';
import { FriendlyTanks } from './friendly_tanks';
import { ApsSystem, solveIntercept } from './aps';
import { DroneSquad, type EchoInfo } from './drone';
import { TrackMarks } from './trackmarks';
import { Minimap, type MinimapFrame } from './minimap';
import { DesertLevel, DESERT_THEME, DESERT_FLAT, desertHeight, riverCenter, riverHalfWidth } from './desert';
import { setGroundProvider, groundAt, rayGroundT, hasRelief, setSurfaceProvider, type SurfaceKind } from './terrain';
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
// 默认视角（v14）：位于车体正后方（水平偏移严格为 0，保证坦克主体始终落在屏幕水平正中间）
const CAM_BEHIND_OFFSET = new THREE.Vector3(0, 3.8, -11.5);
const CAM_TARGET_Y = 1.35;
// v13：鼠标手势 —— 右键按住 = 炮长镜（相机切到炮塔上方瞄准位，沿炮管直线前方放大视野，滚轮 2–12× 调倍率）；
// 左键 / 中键按住拖动 = 绕车旋转视角；未开镜时滚轮 = 轨道拉近/推远
const BASE_FOV = 42;
const SCOPE_ZOOMS = [2, 3, 4, 6, 8, 10, 12] as const;
const SCOPE_ZOOM_DEFAULT = 4;
const SCOPE_ZOOM_MIN = 2;
const SCOPE_ZOOM_MAX = 12;
const BOOST_KMH = 50;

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
/** v11 画质细分：阴影滤波 / 光照与 IBL 档 / 体积雾档 / 抗锯齿档（阴影贴图尺寸见 shadows，贴图过滤见 anisotropy） */
type ShadowFilterName = 'pcf' | 'soft' | 'vsm';
type LightingTier = 0 | 1 | 2;
type VolumetricTier = 0 | 1 | 2;
type AntiAliasTier = 0 | 1 | 2 | 3;
interface QualitySettings {
  preset: QualityPresetName;
  dpr: number; // 固定渲染像素比 0.6–2.0
  shadows: ShadowQuality; // 0 = 关闭
  shadowFilter: ShadowFilterName; // PCF / PCFSoft / VSM
  lighting: LightingTier; // 0 基础直射光 / 1 标准（Room IBL + 补光）/ 2 电影级（天空穹顶实时 IBL + 补光 + 轮廓光 + 敌军单位投影）
  volFog: VolumetricTier; // 0 关 / 1 指数高度雾 / 2 高度雾 + Henyey–Greenstein 太阳散射
  aa: AntiAliasTier; // 0 关 / 1 FXAA / 2 MSAA 4× / 3 MSAA 4× + FXAA
  bloom: boolean;
  heat: boolean;
  fxDensity: number; // 0.25–1.5
  anisotropy: 1 | 2 | 4 | 8 | 16; // 贴图各向异性过滤（PBR 贴图采样质量）
  /** v13：LOD 细节层级（远距友军/敌军坦克、步兵自动切换低模；玩家车恒为 L0 原模） */
  lod: boolean;
}
const QUALITY_STORAGE_KEY = 'ark9_quality_v3';
const nativeDpr = Math.min(window.devicePixelRatio || 1, 2);
const QUALITY_PRESETS: Record<Exclude<QualityPresetName, 'custom'>, QualitySettings> = {
  low: { preset: 'low', dpr: 0.75, shadows: 0, shadowFilter: 'pcf', lighting: 0, volFog: 0, aa: 0, bloom: false, heat: false, fxDensity: 0.5, anisotropy: 2, lod: true },
  medium: { preset: 'medium', dpr: 1.0, shadows: 1024, shadowFilter: 'pcf', lighting: 1, volFog: 1, aa: 1, bloom: true, heat: true, fxDensity: 0.75, anisotropy: 4, lod: true },
  high: { preset: 'high', dpr: Math.min(nativeDpr, 1.5), shadows: 2048, shadowFilter: 'soft', lighting: 2, volFog: 2, aa: 1, bloom: true, heat: true, fxDensity: 1.0, anisotropy: 8, lod: true },
  ultra: { preset: 'ultra', dpr: 2.0, shadows: 4096, shadowFilter: 'soft', lighting: 2, volFog: 2, aa: 3, bloom: true, heat: true, fxDensity: 1.5, anisotropy: 16, lod: false },
};
const SHADOW_VALUES: ShadowQuality[] = [0, 1024, 2048, 4096];
const SHADOW_FILTER_VALUES: ShadowFilterName[] = ['pcf', 'soft', 'vsm'];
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
  const sf = r.shadowFilter as ShadowFilterName;
  const lt = Number(r.lighting);
  const vt = Number(r.volFog);
  const at = Number(r.aa);
  return {
    preset,
    dpr,
    shadows,
    shadowFilter: SHADOW_FILTER_VALUES.includes(sf) ? sf : base.shadowFilter,
    lighting: lt === 0 || lt === 1 || lt === 2 ? lt : base.lighting,
    volFog: vt === 0 || vt === 1 || vt === 2 ? vt : base.volFog,
    aa: at === 0 || at === 1 || at === 2 || at === 3 ? at : base.aa,
    bloom: typeof r.bloom === 'boolean' ? r.bloom : base.bloom,
    heat: typeof r.heat === 'boolean' ? r.heat : base.heat,
    fxDensity,
    anisotropy: aniso,
    lod: typeof r.lod === 'boolean' ? r.lod : base.lod,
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
// v15：阴影图改为手动节流刷新（见 frame() 末尾），由画质「阴影」开关决定是否渲染
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.type = THREE.PCFShadowMap; // r187：PCF（柔化程度由画质「阴影滤波」档控制 sun.shadow.radius）
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;
renderer.outputColorSpace = THREE.SRGBColorSpace;
// 手动 reset：渲染统计累计整帧（主场景 + 阴影 + 泛光/热浪/输出后期）
renderer.info.autoReset = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080c12);
scene.fog = new THREE.Fog(0x0e141b, 130, 2300);

const camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.1, 18000);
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
// v12：右键不再交给 OrbitControls —— 右键改为「按住 = 4× 瞄具放大」；左键 / 中键（滚轮键）按住拖动均绕车旋转视角
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE } as typeof controls.mouseButtons;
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
const sky = new THREE.Mesh(new THREE.SphereGeometry(8600, 32, 16), skyMat);
sky.frustumCulled = false;
scene.add(sky);

// 环境反射 IBL（用于金属 PBR）：
//  · v11「标准」光照档 = RoomEnvironment 棚拍环境；
//  · v11「电影级」沙漠关卡 = 由天空穹顶着色器（天空渐变 + 太阳圆盘 + 沙尘霾）实时烘焙的 PMREM 环境贴图（真实天空反射）
const pmrem = new THREE.PMREMGenerator(renderer);
const roomEnvRT = pmrem.fromScene(new RoomEnvironment(), 0.035);
const roomEnvTex = roomEnvRT.texture;
scene.environment = roomEnvTex;
scene.environmentIntensity = 0.5;
// 仅含天空穹顶的烘焙场景（与主天空共享同一套 uniform → 主题切换后重新烘焙即同步）
const envSkyScene = new THREE.Scene();
const envSkyMat = skyMat;
const envSkyClone = new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), envSkyMat);
envSkyClone.frustumCulled = false;
envSkyScene.add(envSkyClone);
let skyEnvRT: THREE.WebGLRenderTarget | null = null;
let skyEnvTex: THREE.Texture | null = null;
let skyEnvBakes = 0;
/** 由当前天空穹顶烘焙 PMREM 环境贴图（主题/关卡切换时调用） */
function bakeSkyEnv(): void {
  try {
    const rt = pmrem.fromScene(envSkyScene, 0.02, 0.1, 400);
    const prev = skyEnvRT;
    skyEnvRT = rt;
    skyEnvTex = rt.texture;
    skyEnvBakes++;
    if (prev) prev.dispose();
  } catch (err) {
    console.warn('[ARK9] 天空 IBL 烘焙失败，回退 RoomEnvironment：', err);
  }
}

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

// 后期管线（v11）：RenderPass → 体积雾（读取场景深度） → 泛光 → 尾部热浪折射 → 色调映射/输出 → FXAA
// 自定义离屏 RenderTarget：HalfFloat HDR + 场景深度贴图（供体积雾反投影世界坐标）；MSAA 采样数由画质「抗锯齿」档手动设定
function makeSceneTarget(w: number, h: number, samples: number): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: THREE.HalfFloatType, depthBuffer: true, samples });
  rt.texture.name = 'ARK9.sceneColor';
  const depth = new THREE.DepthTexture(Math.max(1, w), Math.max(1, h), THREE.UnsignedIntType);
  depth.name = 'ARK9.sceneDepth';
  rt.depthTexture = depth;
  return rt;
}
const sceneTarget = makeSceneTarget(Math.round(window.innerWidth * curDpr), Math.round(window.innerHeight * curDpr), quality.aa >= 2 ? 4 : 0);
const composer = new EffectComposer(renderer, sceneTarget);
// 注意：EffectComposer 以自定义 RT 构造时内部像素比记为 1，先按 CSS 尺寸 setSize 再设像素比才能得到正确的渲染分辨率
composer.setSize(window.innerWidth, window.innerHeight);
composer.setPixelRatio(curDpr);
composer.addPass(new RenderPass(scene, camera));
const volPass = new VolumetricFogPass();
volPass.enabled = quality.volFog > 0;
volPass.quality = quality.volFog;
composer.addPass(volPass);
const bloom = new BloomPass(window.innerWidth, window.innerHeight, 0.3, 0.5, 0.92);
composer.addPass(bloom);
const heatPass = new HeatHazePass();
composer.addPass(heatPass);
composer.addPass(new OutputPass());
const fxaaPass = new FXAAPass();
fxaaPass.enabled = quality.aa === 1 || quality.aa === 3;
composer.addPass(fxaaPass);

// v15 调试：把离屏 HDR 缓冲缩到 128×72 采样，统计 NaN/Inf 像素与亮度分布
// （泛光对 Inf/NaN 极度敏感：一个 NaN 像素经 5 级模糊会扩散整屏，是“整屏黑”的常见元凶）
const scanQuad = new FullScreenQuad(
  new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D tDiffuse; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        float bad = (any(isnan(c)) || any(isinf(c))) ? 0.5 : 0.0;
        float l = clamp(dot(c.rgb, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
        gl_FragColor = vec4(bad, l, clamp(max(max(c.r, c.g), c.b), 0.0, 1.0), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  }),
);
let scanTarget: THREE.WebGLRenderTarget | null = null;

function scanRenderTarget(which: 1 | 2, w = 128, h = 72): { mean: number; bad: number; max: number; count: number } {
  const rt = which === 2 ? composer.renderTarget2 : composer.renderTarget1;
  if (!scanTarget) scanTarget = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
  scanTarget.setSize(w, h);
  (scanQuad.material as THREE.ShaderMaterial).uniforms.tDiffuse.value = rt.texture;
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(scanTarget);
  scanQuad.render(renderer);
  const buf = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(scanTarget, 0, 0, w, h, buf);
  renderer.setRenderTarget(prev);
  let sum = 0;
  let bad = 0;
  let max = 0;
  const n = w * h;
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i] > 120) bad++;
    const l = (buf[i + 1] + buf[i + 2]) / 2;
    sum += l;
    if (l > max) max = l;
  }
  return { mean: +(sum / n).toFixed(2), bad: +(bad / n).toFixed(3), max, count: n };
}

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
/** 体积雾（指数高度雾 + 单次散射）每主题参数；密度单位 1/m，falloff 为 1/标尺高 */
interface VolParams { density: number; heightBase: number; falloff: number; sunStrength: number; }
interface ThemeSnapshot {
  fogColor: number; fogNear: number; fogFar: number; bg: number;
  skyTop: number; skyHorizon: number; skySun: number; skyHaze: number; skyHazeStrength: number; skySunDisc: number; skySunDir: [number, number, number];
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  sunColor: number; sunIntensity: number; sunOffset: [number, number, number]; shadowExtent: number; shadowFar: number;
  fillColor: number; fillIntensity: number; fillPos: [number, number, number];
  rimColor: number; rimIntensity: number; rimPos: [number, number, number];
  exposure: number; bloomStrength: number; bloomRadius: number; bloomThreshold: number; envIntensity: number;
  /** 「电影级」光照档是否用天空穹顶烘焙的 IBL（户外沙漠 = 是；室内试炼场 = 用 RoomEnvironment） */
  useSkyEnv: boolean;
  vol: VolParams;
}
const TRIAL_THEME: ThemeSnapshot = {
  fogColor: 0x0e141b, fogNear: 130, fogFar: 2300, bg: 0x080c12,
  skyTop: 0x04070d, skyHorizon: 0x3b2c25, skySun: 0xffb070, skyHaze: 0x000000, skyHazeStrength: 0, skySunDisc: 0, skySunDir: [0.42, 0.16, 0.89],
  hemiSky: 0x9db9de, hemiGround: 0x2a2520, hemiIntensity: 0.42,
  sunColor: 0xfff0da, sunIntensity: 1.9, sunOffset: [17, 25, 11], shadowExtent: 15, shadowFar: 80,
  fillColor: 0x7ea5d8, fillIntensity: 0.5, fillPos: [-14, 9, -16],
  rimColor: 0xff9a58, rimIntensity: 0.35, rimPos: [-6, 4, 20],
  exposure: 0.94, bloomStrength: 0.3, bloomRadius: 0.5, bloomThreshold: 0.92, envIntensity: 0.5,
  useSkyEnv: false,
  vol: { density: 0.0009, heightBase: 0.0, falloff: 0.022, sunStrength: 0.22 },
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
    useSkyEnv: true,
    // 沙漠低角度夕阳 + 沙尘：标尺高 ~26 m 的指数高度雾，前向 HG 散射让逆光方向的沙尘霾明显提亮
    vol: { density: 0.0026, heightBase: 0.0, falloff: 0.038, sunStrength: 0.85 },
  };
}
const DESERT_SNAPSHOT = makeDesertSnapshot();
let currentTheme: ThemeSnapshot = TRIAL_THEME;
let currentVol: VolParams = TRIAL_THEME.vol;
const volSunColor = new THREE.Color(0xffb070);
const volFogColor = new THREE.Color(0x0e141b);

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
  // v11：记录当前主题 → 重新烘焙天空 IBL（若该主题使用）→ 按画质「光照」档应用环境反射/补光/轮廓光/单位投影
  currentTheme = t;
  currentVol = t.vol;
  volSunColor.setHex(t.skySun);
  volFogColor.setHex(t.fogColor);
  if (t.useSkyEnv) bakeSkyEnv();
  applyLighting(quality.lighting);
}

// 沙漠关卡（加载完成前保持隐藏）
const desertLevel = new DesertLevel();
scene.add(desertLevel.group);

// ---------------------------------------------------------------------------
// v14：坦克世界式占点目标 —— 「棱镜信标」占领圈（敌我坦克进入圈内争夺控制权）
// ---------------------------------------------------------------------------
const CAP_Z = 150;
const CAP_R = 26;
const CAP_RATE = 3.4; // 单人占领 100% 所需约 29.4 s
type CapState = 'neutral' | 'capturing' | 'contested' | 'enemy' | 'secured';
let capProgress = 0;
let capState: CapState = 'neutral';
let capAllyIn = 0;
let capEnemyIn = 0;
let matchState: 'playing' | 'victory' | 'defeat' = 'playing';
let playerDisabledCount = 0;
const capGroup = new THREE.Group();
capGroup.name = 'CAP_PrismBeacon';
const capRingMat = new THREE.MeshBasicMaterial({ color: 0x5fe0ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const capRing = new THREE.Mesh(new THREE.RingGeometry(CAP_R - 0.9, CAP_R, 96), capRingMat);
capRing.rotation.x = -Math.PI / 2;
capRing.renderOrder = 3;
const capPulseMat = new THREE.MeshBasicMaterial({ color: 0x5fe0ff, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
const capPulse = new THREE.Mesh(new THREE.RingGeometry(CAP_R * 0.72 - 0.35, CAP_R * 0.72, 72), capPulseMat);
capPulse.rotation.x = -Math.PI / 2;
capPulse.renderOrder = 3;
const capBeamMat = new THREE.MeshBasicMaterial({ color: 0x5fe0ff, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const capBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 52, 16, 1, true), capBeamMat);
capBeam.renderOrder = 4;
const capDome = new THREE.Mesh(
  new THREE.SphereGeometry(0.9, 16, 12),
  new THREE.MeshBasicMaterial({ color: 0x9ff2ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
);
capGroup.add(capRing, capPulse, capBeam, capDome);
scene.add(capGroup);
function placeObjectiveVisual(): void {
  const gy = groundAt(0, CAP_Z);
  capGroup.position.set(0, gy, CAP_Z);
  capRing.position.y = 0.14;
  capPulse.position.y = 0.16;
  capBeam.position.y = 26;
  capDome.position.y = 1.2;
  capGroup.visible = true;
}

// ---------------------------------------------------------------------------
// 运行时状态（tank / effects 在模型加载后赋值）
// ---------------------------------------------------------------------------
let tank: TankRig | null = null;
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

/** v11 阴影滤波算法（PCF 锐利 / PCF 柔化大半径 / VSM 方差阴影）——切换会改变阴影着色器变体，需一次性重标材质
 *  注：three r186 起移除 PCFSoftShadowMap，统一由 PCFShadowMap + shadow.radius/blurSamples 控制软硬，故 'soft' 档 = PCF + 半径 3.2 滤波 */
function applyShadowFilter(name: ShadowFilterName): void {
  const type = name === 'vsm' ? THREE.VSMShadowMap : THREE.PCFShadowMap;
  const changed = renderer.shadowMap.type !== type;
  renderer.shadowMap.type = type;
  sun.shadow.radius = name === 'pcf' ? 1.0 : 3.2;
  sun.shadow.blurSamples = name === 'vsm' ? 10 : 8;
  sun.shadow.bias = name === 'vsm' ? -0.0004 : currentTheme.shadowExtent > 30 ? -0.0007 : -0.0005;
  sun.shadow.normalBias = name === 'vsm' ? 0.02 : currentTheme.shadowExtent > 30 ? 0.04 : 0.03;
  if (!changed) { renderer.shadowMap.needsUpdate = true; return; }
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (m) m.needsUpdate = true;
  });
  renderer.shadowMap.needsUpdate = true;
}

/** v11 光照档：① 环境反射（无 / Room 棚拍 / 天空穹顶实时 PMREM）+ 补光 / 轮廓光；②「电影级」额外开启敌军单位阴影投射 */
function applyLighting(level: LightingTier): void {
  const t = currentTheme;
  const useSky = level >= 2 && t.useSkyEnv && !!skyEnvTex;
  if (level <= 0) {
    scene.environment = null;
    scene.environmentIntensity = 0;
    fill.visible = false;
    rimLight.visible = false;
  } else if (level === 1) {
    scene.environment = roomEnvTex;
    scene.environmentIntensity = t.envIntensity;
    fill.visible = true;
    fill.intensity = t.fillIntensity;
    rimLight.visible = false;
  } else {
    scene.environment = useSky ? skyEnvTex : roomEnvTex;
    scene.environmentIntensity = t.envIntensity * (useSky ? 1.6 : 1.0);
    fill.visible = true;
    fill.intensity = t.fillIntensity;
    rimLight.visible = true;
    rimLight.intensity = t.rimIntensity;
  }
  const unitShadows = level >= 2;
  try {
    enemyTanks?.setUnitShadows(unitShadows);
    soldiers?.setUnitShadows(unitShadows);
  } catch { /* 启动早期单位尚未创建：创建后会按当前档位再应用 */ }
}

/** v11 体积雾档：0 关 / 1 指数高度雾 / 2 高度雾 + HG 太阳散射 */
function applyVolumetric(level: VolumetricTier): void {
  volPass.quality = level;
  volPass.enabled = level > 0;
}

let composerMsaa = quality.aa >= 2 ? 4 : 0;
/** v11 抗锯齿档：FXAA（后期）与 MSAA 4×（离屏 HDR RT 多重采样，切换时重建缓冲）可独立/叠加 */
function applyAntiAliasing(level: AntiAliasTier): void {
  fxaaPass.enabled = level === 1 || level === 3;
  const msaa = level >= 2 ? 4 : 0;
  if (msaa !== composerMsaa) {
    composerMsaa = msaa;
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      rt.samples = msaa;
      rt.dispose();
    }
  }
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
  $<HTMLSelectElement>('q-shadow-filter').value = quality.shadowFilter;
  $<HTMLSelectElement>('q-lighting').value = String(quality.lighting);
  $<HTMLSelectElement>('q-volfog').value = String(quality.volFog);
  $<HTMLSelectElement>('q-aa').value = String(quality.aa);
  const anSel = $<HTMLSelectElement>('q-aniso');
  anSel.querySelectorAll<HTMLOptionElement>('option').forEach((opt) => { opt.disabled = Number(opt.value) > MAX_ANISO; });
  const effAniso = Math.max(1, Math.min(quality.anisotropy, MAX_ANISO));
  anSel.value = String(effAniso);
  const fxInput = $<HTMLInputElement>('q-fx');
  fxInput.value = String(quality.fxDensity);
  $('q-fx-val').textContent = `${quality.fxDensity.toFixed(2)}×`;
  $<HTMLInputElement>('q-bloom').checked = quality.bloom;
  $<HTMLInputElement>('q-heat').checked = quality.heat;
  const qLodEl = $<HTMLInputElement>('q-lod');
  if (qLodEl) qLodEl.checked = quality.lod;
  const effShadow = quality.shadows > 0 ? `${quality.shadows} · ${{ pcf: 'PCF', soft: 'PCF柔化', vsm: 'VSM' }[quality.shadowFilter]}` : '关闭';
  const lightLabel = ['基础', '标准 IBL', '电影级'][quality.lighting];
  const volLabel = ['关闭', '高度雾', '高度雾 + 太阳散射'][quality.volFog];
  const aaLabels = ['关闭', 'FXAA', 'MSAA 4×', 'MSAA 4× + FXAA'];
  $('q-status').textContent = `当前：${QUALITY_LABEL[quality.preset]} · 渲染 ${curDpr.toFixed(2)}×（${rw}×${rh}）· 阴影 ${effShadow} · 光照 ${lightLabel} · 体积雾 ${volLabel} · 抗锯齿 ${aaLabels[quality.aa]} · 贴图过滤 ${effAniso}×（GPU 上限 ${MAX_ANISO}×）· LOD ${quality.lod ? '开' : '关'} · 泛光 ${quality.bloom ? '开' : '关'} · 热浪 ${quality.heat ? '开' : '关'} · 粒子 ${quality.fxDensity.toFixed(2)}× ｜ 全部手动设定，不会自动降低画质`;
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
  applyShadowFilter(quality.shadowFilter);
  applyAnisotropy(quality.anisotropy);
  bloom.enabled = quality.bloom;
  heatPass.enabled = quality.heat;
  effects.density = quality.fxDensity;
  applyLighting(quality.lighting);
  applyVolumetric(quality.volFog);
  applyAntiAliasing(quality.aa);
  applyLodSetting(quality.lod);
  if (persist) persistQuality();
  updateQualityPanel();
}

/** v13：LOD 总开关（画质菜单手动；关闭时全部单位强制回到 L0 原模） */
function applyLodSetting(on: boolean): void {
  try {
    if (soldiers) soldiers.lodEnabled = on;
    enemyTanks?.setLodEnabled(on);
  } catch { /* 启动早期单位尚未创建：创建后会按当前设置再应用 */ }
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
const qShadowFilterEl = $<HTMLSelectElement>('q-shadow-filter');
qShadowFilterEl.addEventListener('change', () => { patchQuality({ shadowFilter: qShadowFilterEl.value as ShadowFilterName }); qShadowFilterEl.blur(); });
const qLightingEl = $<HTMLSelectElement>('q-lighting');
qLightingEl.addEventListener('change', () => { patchQuality({ lighting: Number(qLightingEl.value) as LightingTier }); qLightingEl.blur(); });
const qVolFogEl = $<HTMLSelectElement>('q-volfog');
qVolFogEl.addEventListener('change', () => { patchQuality({ volFog: Number(qVolFogEl.value) as VolumetricTier }); qVolFogEl.blur(); });
const qAaEl = $<HTMLSelectElement>('q-aa');
qAaEl.addEventListener('change', () => { patchQuality({ aa: Number(qAaEl.value) as AntiAliasTier }); qAaEl.blur(); });
const qAnisoEl = $<HTMLSelectElement>('q-aniso');
qAnisoEl.addEventListener('change', () => { patchQuality({ anisotropy: Number(qAnisoEl.value) as QualitySettings['anisotropy'] }); qAnisoEl.blur(); });
const qFxEl = $<HTMLInputElement>('q-fx');
qFxEl.addEventListener('input', () => { $('q-fx-val').textContent = `${Number(qFxEl.value).toFixed(2)}×`; });
qFxEl.addEventListener('change', () => { patchQuality({ fxDensity: Number(qFxEl.value) }); qFxEl.blur(); });
const qBloomEl = $<HTMLInputElement>('q-bloom');
qBloomEl.addEventListener('change', () => { patchQuality({ bloom: qBloomEl.checked }); qBloomEl.blur(); });
const qHeatEl = $<HTMLInputElement>('q-heat');
qHeatEl.addEventListener('change', () => { patchQuality({ heat: qHeatEl.checked }); qHeatEl.blur(); });
const qLodCheck = $<HTMLInputElement>('q-lod');
qLodCheck?.addEventListener('change', () => { patchQuality({ lod: qLodCheck.checked }); qLodCheck.blur(); });
$('q-reset').addEventListener('click', (e) => { (e.currentTarget as HTMLElement).blur(); selectQualityPreset('high'); });
$('q-apply-close').addEventListener('click', () => toggleQualityPanel(false));
$('quality-close').addEventListener('click', () => toggleQualityPanel(false));
$('quality-chip').addEventListener('click', () => toggleQualityPanel());

// 战场系统（v11：先声明再应用画质 —— 光照档会据此开关敌军单位的阴影投射）
let soldiers: EnemySoldiers | null = null;
let enemyTanks: EnemyTanks | null = null;
/** v12：友军装甲群（10 辆，集团冲锋） */
let friendlyTanks: FriendlyTanks | null = null;
let aps: ApsSystem | null = null;
let drones: DroneSquad | null = null;
let trackMarks: TrackMarks | null = null;
let minimap: Minimap | null = null;
let baseTankScene: THREE.Object3D | null = null;
/** v13：坦克 LOD 模板（LOD1 中模 / LOD2 远模，boot 时由原始 GLB 场景一次性派生） */
let tankLod: TankLodTemplate | null = null;

// 启动即按已保存画质应用（此时场景尚无模型贴图；boot 加载完成后会再次强制刷新各向异性）
setQuality(quality, false);

// ---------------------------------------------------------------------------
// v11 小地图（战术态势屏）、地表分类（履带轨迹）、太阳阴影纹素对齐
// ---------------------------------------------------------------------------
const minimapCanvas = $<HTMLCanvasElement>('minimap');
if (minimapCanvas) {
  try { minimap = new Minimap(minimapCanvas); } catch (err) { console.warn('[ARK9] 小地图初始化失败：', err); minimap = null; }
}
/** 沙漠地表分类（与 DesertLevel 的沙面 / 砾石河床 / 陡坡岩面一致）：驱动履带压痕的半宽 / 颜色 / 对比度按材质切换 */
function desertSurfaceAt(x: number, z: number): SurfaceKind {
  const e = 1.4;
  const hx = (desertHeight(x + e, z) - desertHeight(x - e, z)) / (2 * e);
  const hz = (desertHeight(x, z + e) - desertHeight(x, z - e)) / (2 * e);
  const slope = Math.hypot(hx, hz);
  if (slope > 0.42) return 'rock';
  if (Math.abs(x - riverCenter(z)) < riverHalfWidth(z) + 1.5) return 'gravel';
  return 'sand';
}
/** 沙漠静态遮挡体（供小地图绘制）：由 colliders 包围盒换算为 中心 + 半径 */
let desertMmColliders: Array<{ kind: string; x: number; z: number; r: number }> = [];

// —— 太阳阴影：随车移动并按光源空间纹素对齐（消除阴影边缘随车移动的闪烁 / swimming）——
const shadowBasis = { x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3() };
const shadowSnap = new THREE.Vector3();
const SHADOW_UP = new THREE.Vector3(0, 1, 0);
function updateSunShadow(center: THREE.Vector3): void {
  const cam = sun.shadow.camera;
  const ext = cam.right;
  const size = sun.castShadow ? sun.shadow.mapSize.x : 0;
  if (sun.castShadow && size > 0 && ext > 0) {
    // three.js DirectionalLightShadow 相机基向量：z = normalize(eye − target)，x = normalize(up × z)，y = z × x
    shadowBasis.z.copy(sunOffset).normalize();
    shadowBasis.x.crossVectors(SHADOW_UP, shadowBasis.z);
    if (shadowBasis.x.lengthSq() < 1e-8) shadowBasis.x.set(1, 0, 0);
    shadowBasis.x.normalize();
    shadowBasis.y.crossVectors(shadowBasis.z, shadowBasis.x).normalize();
    const texel = (2 * ext) / size;
    const lx = Math.round(center.dot(shadowBasis.x) / texel) * texel;
    const ly = Math.round(center.dot(shadowBasis.y) / texel) * texel;
    const lz = center.dot(shadowBasis.z);
    shadowSnap.set(0, 0, 0).addScaledVector(shadowBasis.x, lx).addScaledVector(shadowBasis.y, ly).addScaledVector(shadowBasis.z, lz);
    sun.target.position.copy(shadowSnap);
    sun.position.copy(shadowSnap).add(sunOffset);
  } else {
    sun.target.position.copy(center);
    sun.position.copy(center).add(sunOffset);
  }
  sun.target.updateMatrixWorld();
}

// 小地图 20 Hz 帧构建（复用数组，避免每帧分配）
let mmAcc = 0;
let mmStatusAcc = 0;
const mmSoldiers: MinimapFrame['soldiers'] = [];
const mmTanks: MinimapFrame['tanks'] = [];
const mmDrones: MinimapFrame['drones'] = [];
const mmInterceptors: MinimapFrame['interceptors'] = [];
const mmThreats: MinimapFrame['threats'] = [];
const _f = new THREE.Vector3();
function updateAllTrackMarks(dt: number): void {
  if (!trackMarks || !tank) return;
  // v14：玩家 + 全部敌军 / 友军坦克的履带痕迹（每辆车独立环形采样带，死亡车辆旧痕自然淡出）
  trackMarks.update(dt, tank.root, tank.speed, tank.yawRate);
  if (enemyTanks) {
    for (const u of enemyTanks.getTrackUnits()) {
      if (u.alive) trackMarks.updateUnit(u.id, u.root, u.speed, u.yawRate, u.kind);
    }
  }
  if (friendlyTanks) {
    for (const u of friendlyTanks.getTrackUnits()) {
      if (u.alive) trackMarks.updateUnit(u.id, u.root, u.speed, u.yawRate, u.kind);
    }
  }
}

function updateMinimap(dtMm: number): void {
  if (!minimap || !tank) return;
  mmAcc += dtMm;
  if (mmAcc < 0.05) return;
  const step = mmAcc;
  mmAcc = 0;
  const tk = tank;
  const rd = tk.getRadarDebug();
  mmSoldiers.length = 0;
  if (soldiers) {
    const sl = soldiers.debug(tk.root.position).list;
    for (const s of sl) mmSoldiers.push({ id: s.id, x: s.pos[0], z: s.pos[2], alive: s.state !== 'dead' });
  }
  mmTanks.length = 0;
  if (enemyTanks) {
    const tl = enemyTanks.debug().list;
    for (const t of tl) mmTanks.push({ id: t.id, x: t.pos[0], z: t.pos[2], alive: t.state !== 'dead' });
  }
  mmDrones.length = 0;
  let le: EchoInfo | null = null;
  let dronesDbg: ReturnType<DroneSquad['debugState']> | null = null;
  if (drones) {
    const dd = drones.debugState();
    dronesDbg = dd;
    for (const d of dd.drones) mmDrones.push({ pod: d.pod, x: d.pos[0], z: d.pos[2], state: d.state });
    le = dd.lastEcho;
  }
  mmInterceptors.length = 0;
  if (aps) {
    const ad = aps.debugState();
    for (const it of ad.interceptors) mmInterceptors.push({ x: it.pos[0], z: it.pos[2] });
  }
  mmThreats.length = 0;
  if (enemyTanks) {
    for (const th of enemyTanks.getThreats()) mmThreats.push({ x: th.pos.x, z: th.pos.z });
  }
  const hideEnemies = currentLevel !== 'desert';
  // v12：友军装甲群（青绿方块，恒显示）
  const mmFriendlies: MinimapFrame['friendlies'] = [];
  if (friendlyTanks) {
    for (const f of friendlyTanks.debug().list) mmFriendlies.push({ id: f.id, x: f.x, z: f.z, alive: f.alive });
  }
  const frame: MinimapFrame = {
    time: gameTime,
    tankX: tk.root.position.x,
    tankZ: tk.root.position.z,
    tankYaw: tk.yaw,
    // 雷达阵面世界方位角：车体航向 + 炮塔方位 + 阵面自转角（three.js 绕 Y 旋转 = 方位角 atan2(x,z) 递增）
    radarWorldYaw: tk.yaw + tk.turretYawAngle + rd.angle,
    radarRate: rd.rate,
    soldiers: hideEnemies ? [] : mmSoldiers,
    tanks: hideEnemies ? [] : mmTanks,
    friendlies: mmFriendlies,
    drones: mmDrones,
    interceptors: mmInterceptors,
    threats: mmThreats,
    colliders: currentLevel === 'desert' ? desertMmColliders : [],
    echo: le ? { x: le.center[0], z: le.center[1], radius: le.radius } : null,
    level: currentLevel,
    relief: currentLevel === 'desert',
  };
  minimap.update(step, frame);
  // 小地图底部读数（4 Hz）
  mmStatusAcc += step;
  if (mmStatusAcc >= 0.25) {
    mmStatusAcc = 0;
    const st = $('mm-status');
    if (st) {
      const threat = aps ? aps.threatLevel : 0;
      const scanned = le ? `${le.objects.total} 物体 / ${le.units.length} 敌军` : '待命';
      st.textContent = `无人机 巡航 ${dronesDbg?.cruising ?? 0} · Echo 脉冲 ${dronesDbg?.echoes ?? 0} · 最近扫描 ${scanned} · 雷达 ${rd.rate.toFixed(1)} rad/s · 威胁 ${Math.round(threat * 100)}%`;
    }
  }
}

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
let preGameGate = false; // v14：开局选关遮罩显示中（模拟冻结、输入屏蔽，直到玩家点选关卡）
let aimDirty = true; // 鼠标/视角变化时置真，立即重解瞄准
let aimAccum = 0; // 瞄准解算节流（静止时 30 Hz）
// v14 炮长镜鼠标随动瞄准：累计指针位移（px），在帧内按当前视场角换算成炮塔方位 / 火炮仰角增量
let scopeAimDx = 0;
let scopeAimDy = 0;
let scopeAimLastX = NaN;
let scopeAimLastY = NaN;
const SCOPE_MOUSE_GAIN = 1.0; // 1 px 位移 = 1 px 对应的视场角（×4 时约 0.013°/px，×12 时约 0.0044°/px）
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
/** v15：阴影图 30 Hz 节流计数器（0 的帧刷新阴影） */
let shadowTick = 1;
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

// ---------------------------------------------------------------------------
// v12：右键瞄具 / 行驶震动 / 可命中判定 / 命中三维剖面（HIT X-RAY）状态
// ---------------------------------------------------------------------------
const scopeOverlayEl = $('scope-overlay');
const scopeReadoutEl = $('scope-readout');
const scopeMagEl = $('scope-mag');
let scopeHeld = false; // 右键按住 = 炮长镜（炮管直线前方视野）
let scopeK = 0; // 炮长镜过渡系数 0…1（相机位姿 + FOV 平滑）
let scopeZoom = SCOPE_ZOOM_DEFAULT; // 目标倍率（滚轮调节，2–12×）
let scopeActive = false; // 上一帧是否处于炮长镜 / 过渡中（决定 OrbitControls 是否接管相机）
let hitCam: HitCam | null = null;
let lastHitReport: HitReport | null = null;
/** 最近一次主炮发射的炮口世界坐标与飞行中弹丸的末端方向（命中剖面用：入射起点 / 入射方向 / 弹着速度） */
let lastShotCtx: { origin: THREE.Vector3; dir: THREE.Vector3; speed: number; t: number } | null = null;
/** 准心可命中判定（每帧写入） */
let canHitKind: '' | 'tank' | 'soldier' = '';
let canHitWho = '';
let uiShakeApplied = -1;
const uiShakeEl = document.documentElement;
const speedRowEl = document.querySelector<HTMLElement>('.speed-row');

function setScopeHeld(on: boolean): void {
  if (scopeHeld === on) return;
  scopeHeld = on;
  document.body.classList.toggle('scope-on', on);
  if (on) {
    // 记录进入炮长镜前的轨道相机位姿（之后随车平移同步），松开右键时据此平滑回位
    if (tank && !freeCamera) {
      scopeOrbitPos.copy(camera.position);
      scopeOrbitTarget.copy(controls.target);
      scopeOrbitQuat.copy(camera.quaternion);
    }
    // v14：镜内鼠标随动瞄准 —— 以当前炮管实际指向为起点，避免入镜瞬间炮口跳动
    if (tank) {
      tank.mouseAimEnabled = true;
      tank.mouseAimYaw = tank.turretYawAngle;
      tank.mouseAimElev = tank.elev;
      aimOverride = false;
    }
    scopeAimDx = 0;
    scopeAimDy = 0;
    scopeAimLastX = NaN;
    scopeAimLastY = NaN;
    showToast(`炮长镜 ×${scopeZoom.toFixed(0)} · 移动鼠标随动瞄准（滚轮 2–12× 调倍率 · 松开右键退出）`, 1800);
  } else {
    // 退出镜：以当前鼠标位置重新解算瞄准，回到指哪打哪
    aimDirty = true;
    aimAccum = 1;
    scopeAimDx = 0;
    scopeAimDy = 0;
  }
  // 炮长镜期间禁用 OrbitControls（避免它按轨道模型改写相机位姿 / 拦截滚轮）
  try { controls.enabled = !on; } catch { /* ignore */ }
}

/** 设置炮长镜倍率（2–12×，0.5 步进；倍率在镜内即时生效，平滑过渡） */
function setScopeZoom(z: number): void {
  if (!Number.isFinite(z)) return;
  const nz = Math.max(SCOPE_ZOOM_MIN, Math.min(SCOPE_ZOOM_MAX, Math.round(z * 2) / 2));
  if (nz === scopeZoom) return;
  scopeZoom = nz;
  scopeReadoutCache = '';
}

/** 滚轮在档位表 2/3/4/6/8/10/12× 间步进 */
function stepScopeZoom(dir: number): void {
  let i = SCOPE_ZOOMS.findIndex((z) => z >= scopeZoom - 0.01);
  if (i < 0) i = SCOPE_ZOOMS.length - 1;
  if (dir > 0) i = Math.min(SCOPE_ZOOMS.length - 1, i + (SCOPE_ZOOMS[i] > scopeZoom + 0.01 ? 0 : 1));
  else i = Math.max(0, i - (SCOPE_ZOOMS[i] < scopeZoom - 0.01 ? 0 : 1));
  setScopeZoom(SCOPE_ZOOMS[i]);
}

/** 填充命中剖面面板并通知 HitCam 渲染（独立小画布） */
function showHitReport(rep: HitReport): void {
  lastHitReport = rep;
  const panel = $('hitcam-panel');
  const res = $('hc-result');
  res.textContent = rep.kill ? (rep.moduleKind === 'ammo' ? '殉爆摧毁' : '击毁') : rep.penetrated ? '击穿' : rep.obliquityDeg > 60 ? '跳弹' : '未击穿';
  res.className = rep.kill ? 'kill' : rep.penetrated ? '' : 'nopen';
  $('hc-enemy').textContent = `${rep.tankName} · ${rep.rangeM.toFixed(0)} m`;
  $('hc-zone').textContent = rep.zoneLabel;
  $('hc-armor').textContent = `${rep.armorMm} mm`;
  $('hc-obl').textContent = `${rep.obliquityDeg.toFixed(1)}°`;
  const eff = $('hc-eff');
  eff.textContent = `${rep.effectiveMm} mm`;
  eff.className = rep.penetrated ? 'pen' : 'nopen';
  $('hc-speed').textContent = `${rep.speed.toFixed(0)} m/s`;
  const pen = $('hc-pen');
  pen.textContent = `${rep.penMm} mm`;
  pen.className = rep.penetrated ? 'pen' : 'nopen';
  const rsv = $('hc-res');
  rsv.textContent = rep.penetrated ? `+${rep.residualMm} mm` : `${rep.residualMm} mm`;
  rsv.className = rep.penetrated ? 'pen' : 'nopen';
  $('hc-depth').textContent = rep.penetrated ? `${rep.depthM.toFixed(2)} m` : `嵌入 ${(rep.depthM * 100).toFixed(0)} cm`;
  const mod = $('hc-mod');
  mod.textContent = rep.moduleId ? `${rep.moduleName} — ${rep.moduleEffect}` : rep.moduleEffect;
  mod.className = rep.kill ? 'destroy' : '';
  $('hc-hp').textContent = `${rep.hpBefore} → ${rep.hpAfter}`;
  $('hc-hp-fill').style.width = `${Math.max(0, Math.min(100, rep.hpAfter))}%`;
  panel.classList.remove('hidden');
  hitCam?.show(rep);
}

function hideHitcam(): void {
  $('hitcam-panel').classList.add('hidden');
  hitCam?.hide();
}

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
  const capEl = $('val-cap');
  if (capEl) {
    capEl.textContent = `${Math.round(capProgress)}% · ${CAP_LABEL[capState]}`;
    setClass(capEl, capState === 'secured' || capState === 'capturing' ? 'ok' : capState === 'enemy' ? 'bad' : capState === 'contested' ? 'warn' : 'none');
  }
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
  // v12：引擎加力 / 瞄具 / 友军集群 / 可命中判定
  const boostEl = $('val-boost');
  if (boostEl) {
    boostEl.textContent = tank.boost ? `加力 ${Math.round(Math.max(0, tank.boostK) * 100)}%` : tank.boostK > 0.08 ? '泄压回落' : '待命';
    setClass(boostEl, tank.boost ? 'warn' : 'none');
    boostEl.classList.toggle('hot', tank.boost);
  }
  speedRowEl?.classList.toggle('boost', tank.boost);
  const scopeEl = $('val-scope');
  if (scopeEl) {
    scopeEl.textContent = scopeHeld ? `×${scopeZoom.toFixed(0)} 炮长镜` : '×1.0 环视';
    setClass(scopeEl, scopeHeld ? 'warn' : 'none');
  }
  const allyEl = $('val-ally');
  if (allyEl && friendlyTanks) {
    const fd = friendlyTanks.debug();
    allyEl.textContent = `${fd.alive}/${fd.count} ${fd.charging ? '冲锋' : '交火'}`;
    allyEl.classList.toggle('ally', true);
    allyEl.classList.toggle('hot', fd.charging);
  }
  const canHitEl = $('val-canhit');
  if (canHitEl) {
    canHitEl.textContent = canHitKind ? `可命中 · ${canHitWho}` : '—';
    setClass(canHitEl, canHitKind ? 'bad' : 'none');
  }
  // v11：转向灯 / 无人机 Echo / 雷达威胁读数
  const sigEl = $('val-signal');
  if (sigEl) {
    const sg = tank.getSignalDebug();
    sigEl.textContent = sg.mode === 'off' ? '—' : sg.mode === 'left' ? '◀ 左闪' : '右闪 ▶';
    setClass(sigEl, sg.mode === 'off' ? 'none' : 'warn');
  }
  const echoEl = $('val-echo');
  if (echoEl && drones) {
    const dd = drones.debugState();
    echoEl.textContent = dd.cruising > 0 ? `巡航 ${dd.cruising} · 脉冲 ${dd.echoes}` : '无巡航机';
    setClass(echoEl, dd.cruising > 0 ? 'ok' : 'none');
  }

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
    playerDisabledCount++;
    if (playerDisabledCount >= 3) {
      showToast('装甲第三次崩溃 · 防线失守', 2600);
      finishMatch(false, `玩家坦克三度瘫痪 · 棱镜信标防线失守（击毁敌坦 ${enemyTanks?.debug().kills ?? 0}）`);
    } else {
      showToast(`装甲崩溃 · 车辆瘫痪 — 应急修复中…（${playerDisabledCount}/3）`, 2400);
      sound.play('alarm', { gain: 0.8 });
    }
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

  // v12：主炮入射上下文（命中三维剖面用）—— 炮口起点 + 弹道末端方向（采样末段差分）+ 弹着速度（v = v0·e^(−drag·s)，s 为弧长）
  const smp = solLocal.samples;
  let shellDir: Vec3 = dir;
  if (smp.length >= 2) {
    const a = smp[smp.length - 2];
    const b = smp[smp.length - 1];
    const dl = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (dl > 1e-6) shellDir = [(b[0] - a[0]) / dl, (b[1] - a[1]) / dl, (b[2] - a[2]) / dl];
  }
  let arc = 0;
  for (let i = 1; i < smp.length; i++) {
    arc += Math.hypot(smp[i][0] - smp[i - 1][0], smp[i][1] - smp[i - 1][1], smp[i][2] - smp[i - 1][2]);
  }
  const shellSpeed = solLocal.muzzle_velocity * Math.exp(-solLocal.drag * arc);
  const shotCtx: HitContext = { origin: [origin[0], origin[1], origin[2]], dir: shellDir, speed: shellSpeed };
  lastShotCtx = { origin: new THREE.Vector3(origin[0], origin[1], origin[2]), dir: new THREE.Vector3(shellDir[0], shellDir[1], shellDir[2]), speed: shellSpeed, t: performance.now() };

  effects.spawnShot(solLocal, {
    kind: 'player',
    autoExplode: true,
    onImpact: (impact) => {
      const camPos = camera.position;
      sound.play('explosion', { gain: 0.9, distance: impact.distanceTo(camPos) });
      const hitInfo = enemyTanks?.damageAt(impact, 13.5, 72, shotCtx) ?? { hit: false, killed: false, dmg: 0 };
      if (hitInfo.report) {
        const rp = hitInfo.report;
        showHitReport(rp);
        showToast(
          `${rp.tankName} ${rp.zoneLabel} · ${rp.kill ? (rp.moduleKind === 'ammo' ? '殉爆击毁' : '击毁') : rp.penetrated ? '击穿' : '未击穿'} · 穿深 ${rp.penMm} / 等效 ${rp.effectiveMm} mm`,
          1800
        );
      } else if (hitInfo.hit) {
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
  showToast(`无人机 D${String(pod + 1).padStart(2, '0')} 舱盖开启 → 气压弹射 → 展开机翼 · 待命 ${drones.podsFree()}/6`, 1500);
  updateHud();
}

/** v15：转向灯已改为全自动（TankRig.updateSignalAuto 按转向角点亮），这里不再提供手动切换入口 */

/** v11：手动触发一次无人机 Echo 扫描（需要至少一架巡航中的无人机） */
function manualEcho(): void {
  if (!drones) return;
  const pod = drones.requestEcho();
  if (pod < 0) {
    showToast('Echo 扫描不可用 · 需要至少一架巡航中的无人机（B 放飞）', 1400);
    return;
  }
  showToast(`无人机 D${String(pod + 1).padStart(2, '0')} · Echo 脉冲扫描地形 / 物体 / 敌军`, 1300);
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

/** v14：坦克主体水平居中约束 —— 轨道目标 X/Z 严格锁定车体中心，任何阻尼/平移残差同步补偿到相机，确保车体投影恒在屏幕水平中点 */
function enforceTankHorizontalCenter(): void {
  if (!tank) return;
  const ex = tank.root.position.x - controls.target.x;
  const ez = tank.root.position.z - controls.target.z;
  if (ex * ex + ez * ez > 1e-12) {
    controls.target.x += ex;
    controls.target.z += ez;
    camera.position.x += ex;
    camera.position.z += ez;
  }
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
  if (preGameGate) return; // 开局选关遮罩未关闭时不允许再叠一层关卡面板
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

// ---- v14：进入游戏前的选关遮罩 ----
const startScreenEl = $('start-screen');
function updateStartScreen(): void {
  const cur = $('start-current');
  if (cur) cur.textContent = `上次选择：${LEVEL_META[currentLevel].name}`;
  document.querySelectorAll<HTMLButtonElement>('.start-card').forEach((card) => {
    const id = card.dataset.startLevel as LevelId;
    card.disabled = id === 'desert' && !desertAvailable;
    card.classList.toggle('picked', id === currentLevel);
  });
}
/** 玩家在开局选关界面点选关卡：切换/重置战场并进入游戏 */
function enterGameFromStart(id: LevelId): void {
  if (id === 'desert' && !desertAvailable) return;
  currentLevel = id;
  try { window.localStorage.setItem(LEVEL_STORAGE_KEY, id); } catch { /* ignore */ }
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('level', id);
    window.history.replaceState(null, '', u.toString());
  } catch { /* ignore */ }
  applyLevelEnvironment(id);
  if (tank) resetBattleForLevel();
  updateLevelUI();
  startScreenEl.classList.add('hidden');
  preGameGate = false;
  aimDirty = true;
  aimAccum = 1;
  showToast(`已进入 ${LEVEL_META[id].name} · ${LEVEL_META[id].en}`, 1900);
  sound.play('ui', { gain: 0.7 });
  updateHud();
}
function applyLevelEnvironment(id: LevelId): void {
  const desert = id === 'desert' && desertAvailable;
  ground.visible = !desert;
  farGround.visible = !desert;
  groundMarks.visible = !desert;
  desertLevel.setVisible(desert);
  // 地面高度场切换：沙漠 = desertHeight（沙丘 + 河床浅谷）；试炼场 = 平面 0
  setGroundProvider(desert ? desertHeight : null);
  // v11 地表分类：沙漠 = 沙面 / 砾石河床 / 陡坡岩面（履带压痕按地表切换半宽 / 颜色 / 对比度）；试炼场 = 混凝土
  setSurfaceProvider(desert ? desertSurfaceAt : null, desert ? 1 : 0);
  trackMarks?.setProfile(desert ? 'sand' : 'concrete');
  // 遮挡体切换：沙漠 = 道具碰撞体（晶柱 / 残骸 / 岩石 / 台地 / 环轨）；试炼场 = 无障碍
  if (desert) setStaticColliders(desertLevel.colliders);
  else clearObstacles();
  applyTheme(desert ? DESERT_SNAPSHOT : TRIAL_THEME);
  sound.setEnvironment(desert ? 'desert' : 'trial');
  minimap?.reset();
  if (tank) {
    tank.bounds = desert
      ? { xMin: -(DESERT_FLAT.xMax - 18), xMax: DESERT_FLAT.xMax - 18, zMin: DESERT_FLAT.zMin + 18, zMax: DESERT_FLAT.zMax - 18 }
      : null;
  }
  placeObjectiveVisual();
  updateLevelUI();
}

// ---- v14：棱镜信标占点 / 战局结算 ----
const CAP_LABEL: Record<CapState, string> = { neutral: '待占领', capturing: '占领中', contested: '争夺中', enemy: '敌军占领', secured: '已占领' };
function resetObjective(): void {
  capProgress = 0;
  capState = 'neutral';
  capAllyIn = 0;
  capEnemyIn = 0;
  matchState = 'playing';
  playerDisabledCount = 0;
  $('match-overlay').classList.add('hidden');
  $('match-overlay').classList.remove('defeat');
  updateCapVisual(0);
}
function finishMatch(win: boolean, sub: string): void {
  if (matchState !== 'playing') return;
  matchState = win ? 'victory' : 'defeat';
  const ov = $('match-overlay');
  ov.classList.remove('hidden');
  ov.classList.toggle('defeat', !win);
  $('match-kicker').textContent = win ? 'TACTICAL OBJECTIVE COMPLETE' : 'ARMOR BATTALION LOST';
  $('match-title').textContent = win ? '战术胜利' : '战局失利';
  $('match-sub').textContent = sub;
  sound.play(win ? 'ui' : 'alarm', { gain: 0.9 });
  updateHud();
}
function updateCapVisual(t: number): void {
  let col = 0x5fe0ff;
  if (capState === 'capturing' || capState === 'secured') col = 0x58f2a8;
  else if (capState === 'contested') col = 0xffb347;
  else if (capState === 'enemy') col = 0xff5648;
  capRingMat.color.setHex(col);
  capPulseMat.color.setHex(col);
  capBeamMat.color.setHex(col);
  const pulseK = 0.72 + 0.28 * Math.sin(t * 2.4);
  capPulse.scale.setScalar(pulseK);
  capPulseMat.opacity = 0.22 + 0.26 * pulseK;
  // 相机贴近/进入信标圈时淡出光柱与光核，避免近距离遮挡坦克视野（保留地面占领环）
  const camD = Math.hypot(camera.position.x, camera.position.z - CAP_Z);
  const beamFade = Math.max(0, Math.min(1, (camD - 16) / 26));
  capBeamMat.opacity = (0.12 + 0.12 * Math.sin(t * 1.7) + (matchState === 'playing' ? 0.04 : 0.12)) * beamFade;
  capBeam.visible = beamFade > 0.02;
  capDome.visible = beamFade > 0.02;
  capDome.scale.setScalar(0.82 + 0.22 * Math.sin(t * 3.1));
  capDome.rotation.y = t * 0.9;
  capGroup.visible = !preGameGate && matchState !== 'defeat';
}
function updateObjective(dt: number): void {
  if (!tank) return;
  const tx = tank.root.position.x, tz = tank.root.position.z;
  let ally = Math.hypot(tx, tz - CAP_Z) < CAP_R ? 1 : 0;
  let enemy = 0;
  if (friendlyTanks) {
    for (const f of friendlyTanks.debug().list) {
      if (f.alive && Math.hypot(f.x, f.z - CAP_Z) < CAP_R) ally++;
    }
  }
  if (enemyTanks) {
    for (const e of enemyTanks.debug().list) {
      if (e.state !== 'dead' && Math.hypot(e.pos[0], e.pos[2] - CAP_Z) < CAP_R) enemy++;
    }
  }
  capAllyIn = ally;
  capEnemyIn = enemy;
  if (matchState !== 'playing' || dt <= 0) return;
  if (ally > 0 && enemy === 0) {
    capState = 'capturing';
    capProgress = Math.min(100, capProgress + CAP_RATE * dt * (1 + 0.2 * Math.min(3, ally - 1)));
  } else if (enemy > 0 && ally === 0) {
    capState = 'enemy';
    capProgress = Math.max(0, capProgress - CAP_RATE * 0.8 * dt * (1 + 0.15 * Math.min(3, enemy - 1)));
  } else if (ally > 0 && enemy > 0) {
    capState = 'contested';
  } else {
    capState = 'neutral';
  }
  if (capProgress >= 100) {
    capState = 'secured';
    finishMatch(true, `棱镜信标已占领 · 友军装甲群控制战场（击毁敌坦 ${enemyTanks?.debug().kills ?? 0}）`);
    return;
  }
  if (enemyTanks) {
    const alive = enemyTanks.debug().alive;
    if (alive === 0) finishMatch(true, `敌军装甲集群全歼 · 棱镜信标战线肃清（击毁敌坦 ${enemyTanks.debug().kills}）`);
  }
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
  // v12：地图 ×5 后默认瞄准点外推到 480 m
  tank.aimPoint.set(0, groundAt(0, 480) + 1.1, 480);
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
  aps?.reset();
  drones?.reset();
  trackMarks?.reset();
  minimap?.reset();
  tank.setSignal('off');
  enemyTanks?.deploy(tank.pos, tank.yaw);
  friendlyTanks?.deploy(tank.pos, tank.yaw);
  hideHitcam();
  lastHitReport = null;
  lastShotCtx = null;
  setScopeHeld(false);
  placeObjectiveVisual();
  resetObjective();
  soldiers?.spawnWave(tank.pos, tank.yaw);
  // v11：新部署的敌坦 / 步兵沿用当前「光照」档的阴影设置
  if (quality.lighting >= 2) {
    enemyTanks?.setUnitShadows(true);
    soldiers?.setUnitShadows(true);
  }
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
document.querySelectorAll<HTMLButtonElement>('.start-card').forEach((card) => {
  card.addEventListener('click', () => {
    const id = card.dataset.startLevel as LevelId;
    card.blur();
    if (preGameGate) enterGameFromStart(id);
  });
});
$('match-restart')?.addEventListener('click', () => {
  resetBattleForLevel();
  showToast('重新部署完成 · 棱镜信标待占领', 1400);
});
$('match-levels')?.addEventListener('click', () => {
  $('match-overlay').classList.add('hidden');
  toggleLevelPanel(true);
});

// ---------------------------------------------------------------------------
// 输入
// ---------------------------------------------------------------------------
const DRIVE_CODES = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'KeyZ', 'KeyC',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
  'ShiftLeft', 'ShiftRight', // v12：引擎加力（不滚动页面）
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
  if (e.code === 'Escape' && preGameGate) return;
  if (preGameGate) return; // v14：开局选关未完成前屏蔽全部战斗热键
  if (matchState !== 'playing') {
    if (e.code === 'Enter') resetBattleForLevel();
    return; // 战局结算遮罩显示期间冻结战斗输入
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
  // v15：转向灯全自动（随转向角点亮），不再保留 J/K 手动键
  else if (e.code === 'KeyN') manualEcho();
  else if (e.code === 'KeyH') $('hint-bar').classList.toggle('hidden');
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  hold.forward = hold.back = hold.left = hold.right = false;
  document.querySelectorAll('.pad.active').forEach((b) => b.classList.remove('active'));
  // v12：失焦时释放右键瞄具与拖动状态，避免「卡在瞄具里」
  setScopeHeld(false);
  viewDragging = false;
  pointerDragging = false;
  reticleEl.classList.remove('locked');
  aimReadout.classList.remove('locked');
});

// 指针：鼠标位置直接控炮；左/右键拖动都交给 OrbitControls 绕坦克旋转视角（禁平移）；左键轻点开火
// 触屏（pointerType === 'touch'）：单指拖动/点按移动准星并实时解算炮塔+仰角+弹道（不锁炮管、不转视角），轻点开火；
// 双指手势交给 OrbitControls（DOLLY_ROTATE 缩放+旋转视角），多指期间取消开火并忽略第二根手指的移动。
const activeTouches = new Set<number>();
let primaryTouchId = -1;
let touchUsed = false;

/**
 * v15：模态面板检测 —— 开局选关 / 关卡面板 / 画质面板 / 命中剖面 / 战局结算 任一打开时，
 * 画布不再接收瞄准、开火、滚轮与视角拖动，系统光标恢复显示，避免「菜单里点一下顺手开了一炮」的冲突。
 */
function uiBlocking(): boolean {
  const ids = ['start-screen', 'quality-panel', 'level-panel', 'hitcam-panel', 'match-overlay'];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el || el.classList.contains('hidden')) continue;
    const cs = getComputedStyle(el);
    if (cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || '1') > 0.01) return true;
  }
  return false;
}

let uiCursorOn = false;
function syncUiCursor(): void {
  const on = uiBlocking();
  if (on === uiCursorOn) return;
  uiCursorOn = on;
  document.body.classList.toggle('ui-cursor', on);
  if (on) {
    keys.clear();
    hold.forward = hold.back = hold.left = hold.right = false;
    setScopeHeld(false);
    viewDragging = false;
    pointerDragging = false;
    reticleEl.classList.remove('locked');
    aimReadout.classList.remove('locked');
  }
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// v13：炮长镜内滚轮 = 调倍率（2/3/4/6/8/10/12×）；未开镜时滚轮 = OrbitControls 轨道缩放
canvas.addEventListener('wheel', (e) => {
  if (uiBlocking()) return;
  if (scopeHeld) {
    e.preventDefault();
    e.stopPropagation();
    stepScopeZoom(e.deltaY < 0 ? 1 : -1);
    return;
  }
  aimDirty = true;
}, { passive: false });
canvas.addEventListener('pointermove', (e) => {
  if (uiBlocking()) return;
  if (e.pointerType === 'touch') {
    touchUsed = true;
    // 双指捏合/旋转期间不改准星；只跟随主手指
    if (activeTouches.size > 1 || e.pointerId !== primaryTouchId) return;
  }
  if (e.pointerType !== 'touch' && scopeHeld) {
    // v14：炮长镜内不再冻结瞄准 —— 累计鼠标位移，帧内换算为炮塔/火炮随动角
    if (Number.isFinite(scopeAimLastX)) {
      scopeAimDx += e.clientX - scopeAimLastX;
      scopeAimDy += e.clientY - scopeAimLastY;
    }
    scopeAimLastX = e.clientX;
    scopeAimLastY = e.clientY;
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
  if (uiBlocking()) return;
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
  if (e.button === 2) {
    // v14：右键按住 = 炮长镜（相机切到炮塔顶瞄准位，沿炮管前方放大视野；镜内移动鼠标随动瞄准；滚轮 2–12× 调倍率）
    scopeAimLastX = e.clientX;
    scopeAimLastY = e.clientY;
    setScopeHeld(true);
    return;
  }
  // 炮长镜 / 过渡期间不进入「拖动旋转视角」状态（OrbitControls 已禁用，炮管保持镜前指向）
  viewDragging = (e.button === 0 || e.button === 1) && !(scopeHeld || scopeActive);
  if (viewDragging) {
    reticleEl.classList.add('locked');
    aimReadout.classList.add('locked');
  }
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
  if (e.button === 2) {
    setScopeHeld(false);
    aimDirty = true;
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
  setScopeHeld(false);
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
    else if (act === 'echo') manualEcho();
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
    // v15：点击按钮后立刻切换光标让位状态（不等下一帧，低帧率下也即时生效）
    syncUiCursor();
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
let retX = NaN, retY = NaN, retShow: boolean | null = null, retLocked: boolean | null = null, retText = '', retHit: '' | 'tank' | 'soldier' | null = null;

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
  // 准心可命中状态（v12）：可命中 → 准心赤红 + 提示
  if (canHitKind !== retHit) {
    retHit = canHitKind;
    reticleEl.classList.toggle('hit', canHitKind !== '');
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
      // v12：可命中判定（落点与目标提前量位置误差在容差内）→ 尾缀 + 准心变红
      if (canHitKind) tail = ` · 可命中 ${canHitWho}`;
      // v15：锁定了敌坦却不可命中 → 明确给出原因，避免玩家只看到「未命中」而不知道为什么（⑲）
      else if (lastAimInfo.picked === 'tank' || lastAimInfo.picked === 'soldier') {
        const predRange = lastPrediction ? lastPrediction.range : Infinity;
        const want = lastAimInfo.wantRange;
        if (Number.isFinite(predRange) && predRange < want - 6) tail += ' · 弹道被地形/残骸截断';
        else if (lastAimInfo.clamped) tail += ' · 超出俯仰/方位限位';
        else tail += ' · 需重新解算（移动目标提前量）';
      }
      if (scopeHeld) tail += ` · 炮长镜 ×${scopeZoom.toFixed(0)} · 鼠标随动`;
      text = `炮塔 ${yawDeg >= 0 ? '+' : ''}${yawDeg.toFixed(0)}° · 仰角 ${elevDeg >= 0 ? '+' : ''}${elevDeg.toFixed(1)}°${tail}`;
    }
    if (text !== retText) {
      retText = text;
      aimReadout.textContent = text;
    }
  }
}

// ---------------------------------------------------------------------------
// v12：行驶震动（相机 + UI）/ 右键瞄具 FOV / 可命中判定
// ---------------------------------------------------------------------------
const RIDE_VMAX = BOOST_KMH / 3.6;

/** 行驶震动：相机位置/滚转按 |speed| 平方增长叠加多频正弦（50 km/h 时振幅 ≈ 5 cm、滚转 ≈ 0.14°）；返回 0…1 强度 */
function applyRideVibration(): number {
  const zero = (): number => {
    if (uiShakeApplied !== 0) {
      uiShakeApplied = 0;
      uiShakeEl.style.setProperty('--ui-shake', '0');
    }
    return 0;
  };
  if (!tank || freeCamera) return zero();
  const v = Math.min(1, Math.abs(tank.speed) / RIDE_VMAX);
  if (v < 0.012) return zero();
  // 震动相位用墙钟时间（不依赖模拟步进）：模拟冻结时行驶中的车体抖动仍持续，也便于探针跨帧采样
  const t = performance.now() / 1000;
  // 炮长镜内相机固定在炮塔上，震动幅度衰减为 30%（保持可用性，仍可感知车速）
  const amp = (0.004 + 0.05 * v * v + 0.008 * v) * (1 - 0.7 * scopeK);
  // v14：取消水平位移震动（仅保留纵向颠簸 / 前后俯冲 / 轻微横滚），保证行驶中坦克主体投影仍严格落在屏幕水平中线
  const oy = (Math.sin(t * 53.0 + 0.4) * 0.85 + Math.sin(t * 89.7 + 2.0) * 0.4) * amp;
  const oz = Math.sin(t * 47.5 + 2.1) * amp * 0.35;
  camera.position.y += oy;
  // 前后俯冲沿相机光轴（translateZ）而非世界 Z：车体转向后沿世界 Z 平移会让相机偏离「相机—车体」连线，实测带来约 2.7px 横向偏移
  camera.translateZ(oz);
  camera.rotation.z += Math.sin(t * 41.0 + 0.7) * amp * 0.05;
  // UI 抖动强度：起步即 0.1 级、22 km/h 约 0.4 级、50 km/h 满 1.0 级（CSS 每级 ≈ 1 px 位移 / 0.05° 旋转）
  const q = Math.round(Math.min(1, v * 0.8 + v * v * 0.25) * 100) / 100;
  if (q !== uiShakeApplied) {
    uiShakeApplied = q;
    uiShakeEl.style.setProperty('--ui-shake', String(q));
  }
  return v;
}

let scopeReadoutCache = '';
// ---- v13 右键「炮长镜」：相机从车后轨道视角平滑移到炮塔顶部瞄准位，视线严格沿炮管当前世界指向（炮口轴线）----
// 倍率 2–12×（默认 4×，滚轮在 2/3/4/6/8/10/12× 档位间切换）：FOV = 2·atan(tan(BASE_FOV/2) / zoom)，
// 即只放大「炮管直线前方」的视野；开镜瞬间冻结鼠标瞄准输入（solveMouseAim），镜内炮管保持进入前的指向，松开右键平滑回轨道位姿。
let scopeFovNow = BASE_FOV; // 当前有效垂直视场（未开镜 42°；4× 时 10.98°），供 HUD 读数与调试钩子
let scopeZoomNow = 1; // 当前平滑后的倍率（1 → scopeZoom）
const scopeOrbitPos = new THREE.Vector3(); // 进入炮长镜前的轨道相机位置（随车平移同步）
const scopeOrbitTarget = new THREE.Vector3();
const scopeOrbitQuat = new THREE.Quaternion();
const scopeSightPos = new THREE.Vector3(); // 炮长镜位（炮塔顶部）
const scopeSightQuat = new THREE.Quaternion();
const scopeLookM = new THREE.Matrix4();
const scopeDir = new THREE.Vector3();
const scopeHoriz = new THREE.Vector3();
const scopeTarget = new THREE.Vector3();
// v14：炮长镜位从「炮塔后上方」前移到炮塔前缘/炮盾上方 —— 原先在炮塔后上方俯视 -8° 时视线正好穿过炮塔前甲与炮管，镜内被车体遮挡；
// 前移到炮盾上方后视线完全越过车体，准星视野干净，同时仍随炮塔回转中心 / 炮管指向同步运动。
const SCOPE_SIGHT_FWD = 2.35; // 炮长镜位：沿炮塔水平前向位于炮盾上方（m）
const SCOPE_SIGHT_UP = 1.0; // 炮长镜位：炮塔回转中心上方（m）

/** 炮长镜位姿：位置 = 炮塔中心 + 水平前向·SIGHT_FWD + 上·SIGHT_UP；朝向 = 炮管当前世界指向（lookAt 炮口前方 1 km 处） */
function computeGunSightPose(t: TankRig): void {
  const muzzle = t.getMuzzle();
  scopeDir.copy(muzzle.dir).normalize();
  scopeHoriz.set(scopeDir.x, 0, scopeDir.z);
  const hl = scopeHoriz.length();
  if (hl > 1e-5) scopeHoriz.multiplyScalar(1 / hl);
  else scopeHoriz.set(Math.sin(t.yaw), 0, Math.cos(t.yaw)); // 极端垂直时退化用车体前向
  t.getTurretWorldPos(scopeSightPos);
  scopeSightPos.addScaledVector(scopeHoriz, SCOPE_SIGHT_FWD);
  scopeSightPos.y += SCOPE_SIGHT_UP;
  if (hasRelief()) {
    const gy = groundAt(scopeSightPos.x, scopeSightPos.z);
    if (scopeSightPos.y < gy + 0.5) scopeSightPos.y = gy + 0.5;
  }
  scopeTarget.copy(scopeSightPos).addScaledVector(scopeDir, 1000);
  // Matrix4.lookAt(eye, target, up)：+Z 由 target 指向 eye，即相机 −Z 视线指向 target
  scopeLookM.lookAt(scopeSightPos, scopeTarget, camera.up);
  scopeSightQuat.setFromRotationMatrix(scopeLookM);
}

/** 炮长镜过渡（约 0.25 s）：相机位姿 slerp + FOV 平滑；退出时精确回位到 scopeOrbitPos / Target / Quat 并清空 viewOffset */
function applyScopeFov(dt: number): void {
  const want = scopeHeld && !freeCamera && !!tank ? 1 : 0;
  const k = 1 - Math.exp(-dt * 13);
  scopeK += (want - scopeK) * k;
  if (Math.abs(scopeK - want) < 0.0015) scopeK = want;
  const s = scopeK * scopeK * (3 - 2 * scopeK);
  const active = want === 1 || scopeK > 0.0008;
  controls.enabled = !active && !uiBlocking();
  if (!active) {
    if (scopeActive) {
      scopeActive = false;
      scopeZoomNow = 1;
      scopeFovNow = BASE_FOV;
      camera.clearViewOffset();
      camera.position.copy(scopeOrbitPos);
      camera.quaternion.copy(scopeOrbitQuat);
      controls.target.copy(scopeOrbitTarget);
      camera.fov = BASE_FOV;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      scopeReadoutCache = '';
      if (scopeReadoutEl) scopeReadoutEl.textContent = '';
      aimDirty = true;
    }
    return;
  }
  scopeActive = true;
  scopeZoomNow = 1 + (scopeZoom - 1) * s;
  scopeFovNow = (Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) / scopeZoomNow) * 360) / Math.PI;
  if (tank) {
    computeGunSightPose(tank);
    camera.position.lerpVectors(scopeOrbitPos, scopeSightPos, s);
    camera.quaternion.copy(scopeOrbitQuat).slerp(scopeSightQuat, s);
    camera.fov = scopeFovNow;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  }
  if (scopeMagEl) {
    const txt = `×${scopeZoomNow.toFixed(1)}`;
    if (scopeMagEl.textContent !== txt) scopeMagEl.textContent = txt;
  }
  if (scopeReadoutEl) {
    const txt = `炮长镜 · 鼠标随动瞄准 · 视场 ${scopeFovNow.toFixed(1)}° · 放大 ×${scopeZoomNow.toFixed(1)} · 滚轮 2–12× 调倍率`;
    if (txt !== scopeReadoutCache) {
      scopeReadoutCache = txt;
      scopeReadoutEl.textContent = txt;
    }
  }
}

/** v13：炮长镜放大时的 LOD 距离增益（1–4×）：镜内倍率 2–12× → 增益 1.0–4.0，远处目标在镜内保持更高档位模型；未开镜 = 1 */
function lodZoomBoost(): number {
  if (!scopeActive || scopeK < 0.05) return 1;
  const g = Math.min(4, Math.max(1, scopeZoomNow * 0.5));
  return 1 + (g - 1) * scopeK;
}

let canHitAcc = 1;
/**
 * v15 可命中判定（20 Hz，真弹道解算）：
 * 旧版用「落点与目标的水平距离 ≤3.8 m」判定，落点在目标身后/地形提前着地时会误报「未命中」；
 * 现在改为沿真实炮口方向、按同一个 240 Hz 二次阻力弹道模型求**弹丸到达目标水平距离时的高度**，
 * 与目标车体包络（中心 ±1.95 m）比较；同时用 lastPrediction 的射程判断是否被地形/遮挡体提前拦截。
 */
// ---------------------------------------------------------------------------
// v15：敌我车体碰撞 —— 圆盘刚体分离
//   · 玩家车体对敌/友坦克都是一堵墙，AI 车体也会被顶开（各自按质量比分配位移）
//   · 被击毁的残骸不参与（见 EnemyTanks.getCollisionUnits），不会再出现“看不见的墙”
//   · 相对速度超过阈值时补一次金属撞击与火花，并把玩家速度扣掉
// ---------------------------------------------------------------------------
let contactThudAt = 0;

function resolveTankContacts(): void {
  if (!tank || simFrozen) return;
  const units: Array<{ rig: typeof tank; radius: number; mass: number }> = [];
  if (enemyTanks) for (const e of enemyTanks.getCollisionUnits()) units.push({ rig: e.rig, radius: e.radius, mass: 1.0 });
  if (friendlyTanks) for (const f of friendlyTanks.getCollisionUnits()) units.push({ rig: f.rig, radius: f.radius, mass: 1.0 });
  if (units.length === 0) return;
  const playerR = 3.5;
  const p = tank.pos;
  for (const u of units) {
    const q = u.rig.pos;
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const d = Math.hypot(dx, dz);
    const minD = playerR + u.radius;
    if (d >= minD || d < 1e-3) continue;
    const nx = dx / d;
    const nz = dz / d;
    const overlap = minD - d;
    // 玩家每帧的子步已经把车推进去了，这里把重叠按 0.62 / 0.38 分摊推回
    const pPush = overlap * 0.62;
    p.x -= nx * pPush;
    p.z -= nz * pPush;
    q.x += nx * overlap * 0.38;
    q.z += nz * overlap * 0.38;
    // 顶开后的高度由 TankRig 的地形跟随在下一子步自动校正
    u.rig.speed *= 0.42;
    const relSpeed = Math.abs(tank.speed) + Math.abs(u.rig.speed);
    if (relSpeed > 3.2) {
      tank.speed *= 0.35;
      if (gameTime - contactThudAt > 0.35) {
        contactThudAt = gameTime;
        const cp = new THREE.Vector3((p.x + q.x) * 0.5, p.y + 1.4, (p.z + q.z) * 0.5);
        effects.sparkBurst(cp, 0xffd090, 10);
        sound.play('metalHit', { gain: 1.0, distance: cp.distanceTo(camera.position) });
      }
    }
  }
}

function updateCanHit(dt: number): void {
  if (!tank || viewDragging || reloading || disabledTimer > 0) {
    canHitKind = '';
    canHitWho = '';
    return;
  }
  canHitAcc += dt;
  if (canHitAcc < 0.05) return;
  canHitAcc = 0;
  canHitKind = '';
  canHitWho = '';

  const mz = tank.getMuzzle();
  const o = mz.origin;
  const dir = mz.dir;
  const hl = Math.hypot(dir.x, dir.z);
  if (hl < 1e-4) return;
  const dx = dir.x / hl;
  const dz = dir.z / hl;
  const elev = Math.asin(Math.max(-1, Math.min(1, dir.y)));
  const cosE = Math.max(0.2, Math.cos(elev));
  const predRange = lastPrediction ? lastPrediction.range : Infinity;

  // ---- 敌坦：3 次迭代求「弹丸到达时的目标位置」 ----
  if (enemyTanks) {
    const targets = enemyTanks.getAimTargets();
    let bestId = -1;
    let bestErr = Infinity;
    let bestTankId = -1;
    for (const tg of targets) {
      let px = tg.x;
      let pz = tg.z;
      let distH = Math.hypot(px - o.x, pz - o.z);
      for (let it = 0; it < 3; it++) {
        const tof = distH / Math.max(60, 260 * cosE) * 1.06; // 二次阻力的平均速度略低于初速
        px = tg.x + tg.vx * tof;
        pz = tg.z + tg.vz * tof;
        distH = Math.hypot(px - o.x, pz - o.z);
      }
      if (distH < 8 || distH > 900) continue;
      // 被地形/岩石/残骸提前挡住 → 不算可命中
      if (Number.isFinite(predRange) && predRange < distH - 2.5) continue;
      const shellY = trajectoryHeightAt(o, dx, dz, elev, distH);
      if (!Number.isFinite(shellY)) continue;
      const targetY = groundAt(px, pz) + 1.32;
      const err = Math.abs(shellY - targetY);
      // 车体包络：中心 1.32 m，上下各 1.95 m（含炮塔）；取最小误差者
      if (err < 1.95 && err < bestErr) {
        bestErr = err;
        bestId = tg.id;
      }
    }
    if (bestId >= 0 && bestErr < 1.95) {
      canHitKind = 'tank';
      canHitWho = `敌坦 ${String.fromCharCode(945 + bestId)}`;
      void bestTankId;
      return;
    }
  }

  // ---- 步兵：目标中心 0.9 m，包络 ±0.78 m ----
  if (soldiers) {
    for (const tg of soldiers.getAimTargets()) {
      const distH = Math.hypot(tg.x - o.x, tg.z - o.z);
      if (distH < 6 || distH > 700) continue;
      if (Number.isFinite(predRange) && predRange < distH - 1.5) continue;
      const shellY = trajectoryHeightAt(o, dx, dz, elev, distH);
      if (!Number.isFinite(shellY)) continue;
      if (Math.abs(shellY - (groundAt(tg.x, tg.z) + 0.9)) <= 0.78) {
        canHitKind = 'soldier';
        canHitWho = '步兵';
        return;
      }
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
  // v15：模态面板打开时让位鼠标（系统光标恢复、画布输入停止、轨道控制禁用）
  syncUiCursor();
  const rawDt = Math.min(0.4, clock.getDelta());
  const dt = Math.min(0.05, rawDt);
  const steps = Math.max(1, Math.min(8, Math.ceil(rawDt / 0.05)));
  const dtSim = (simFrozen || preGameGate) ? 0 : dt * steps;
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
      if (scopeHeld && !freeCamera) {
        // v14：炮长镜放大后鼠标仍实时控炮 —— 指针位移按当前视场角（FOV/屏幕高）换算为炮塔方位与火炮仰角增量；
        // 相机每帧沿炮管世界指向重算，因此准星（屏幕中心分划）与鼠标一起指哪打哪，不再冻结炮管
        if (scopeAimDx !== 0 || scopeAimDy !== 0) {
          const sens = ((scopeFovNow * Math.PI) / 180 / Math.max(1, window.innerHeight)) * SCOPE_MOUSE_GAIN;
          tank.mouseAimEnabled = true;
          tank.mouseAimYaw = Math.max(-MOUSE_YAW_LIMIT, Math.min(MOUSE_YAW_LIMIT, tank.mouseAimYaw - scopeAimDx * sens));
          tank.mouseAimElev = Math.max(-MOUSE_ELEV_DOWN, Math.min(MOUSE_ELEV_UP, tank.mouseAimElev - scopeAimDy * sens));
          scopeAimDx = 0;
          scopeAimDy = 0;
          aimDirty = true;
        }
        lastAimInfo = {
          picked: null,
          hitKind: null,
          targetX: lastAimInfo.targetX,
          targetZ: lastAimInfo.targetZ,
          targetY: lastAimInfo.targetY,
          yawDeg: (tank.mouseAimYaw * 180) / Math.PI,
          elevDeg: (tank.mouseAimElev * 180) / Math.PI,
          wantRange: lastAimInfo.wantRange,
          clamped: Math.abs(tank.mouseAimYaw) >= MOUSE_YAW_LIMIT - 1e-3,
        };
      } else if (!scopeActive) {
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
          // 尚未移动鼠标：默认瞄准正前方 480 m 地面（v12：地图 ×5 后远距离演示弹道）
          const fx = Math.sin(tank.yaw + tank.turretYawAngle);
          const fz = Math.cos(tank.yaw + tank.turretYawAngle);
          const ax = tank.root.position.x + fx * 480;
          const az = tank.root.position.z + fz * 480;
          tank.aimPoint.set(ax, groundAt(ax, az) + 1.1, az);
        }
      }
    }

    const locked = disabledTimer > 0;
    const rawThrottle = (keys.has('KeyW') || keys.has('ArrowUp') || hold.forward ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') || hold.back ? 1 : 0);
    const rawSteer = (keys.has('KeyD') || keys.has('ArrowRight') || hold.right ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') || hold.left ? 1 : 0);
    // v12：Shift 引擎加力（最高 50 km/h = 13.89 m/s；松开回落至 22.3 km/h 巡航）
    const input: DriveInput = {
      throttle: locked ? 0 : rawThrottle,
      steer: locked ? 0 : rawSteer,
      manualTurret: (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0),
      manualElev: (keys.has('KeyZ') ? 1 : 0) - (keys.has('KeyC') ? 1 : 0),
      boost: !locked && (keys.has('ShiftLeft') || keys.has('ShiftRight')),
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
      // v13：炮长镜放大中把 LOD 距离增益同步给友军 / 敌坦（镜内远处目标保持更高精度模型）
      const lodBoost = lodZoomBoost();
      if (enemyTanks) enemyTanks.lodZoom = lodBoost;
      // v11：敌坦对空射击的射手列表（仅当有无人机升空时构建）
      let aaShooters: Array<{ id: number; x: number; y: number; z: number }> | null = null;
      if (drones && enemyTanks && drones.podsFree() < drones.podCount()) {
        const tl = enemyTanks.debug().list;
        aaShooters = [];
        for (const t of tl) if (t.state !== 'dead') aaShooters.push({ id: t.id, x: t.pos[0], y: t.pos[1], z: t.pos[2] });
      }
      for (let s = 0; s < wSteps; s++) {
        if (soldiers) soldiers.update(wdt, tank, camera);
        if (enemyTanks) enemyTanks.update(wdt, tank, camera.position);
        // v12：友军装甲群（10 辆楔形队形集团冲锋 + 独立索敌开火）
        if (friendlyTanks) friendlyTanks.update(wdt, tank, camera.position, quality.lod, lodBoost);
        if (aps && enemyTanks) {
          const got = aps.update(wdt, enemyTanks.getThreats());
          if (got) {
            showToast('主动防御 APS · 拦截成功', 1200);
          }
        }
        if (drones && aaShooters && aaShooters.length > 0) drones.enemyAA(wdt, aaShooters);
      }
      // v15：敌我车体碰撞（玩家 vs 存活敌/友坦克）
      resolveTankContacts();
      tank.syncWorld();
    } else {
      tank.syncWorld();
    }
    updateWeapons(dtSim);
    // v10/v11/v14：履带轨迹（玩家 + 全部敌我坦克双履带贴地压痕带，按地表分类切换档案）与「蜂群」无人机编队
    if (!simFrozen) {
      updateAllTrackMarks(dtSim);
      drones?.update(dtSim);
    }
    // v11：小地图 / 战术态势屏（20 Hz 内部节流；模拟冻结时按真实帧间隔推进，便于截图）
    updateMinimap(simFrozen ? Math.min(0.05, rawDt) : dtSim);
    // v14：棱镜信标占点判定（敌我进入占领圈实时争夺）+ 圈体脉动
    updateObjective(preGameGate ? 0 : dtSim);
    updateCapVisual(performance.now() / 1000);

    // 跟随：相机与轨道目标随车体平移（保持用户视角方向/距离）；炮长镜期间改为平移「进入镜前」保存的轨道位姿，
    // 退出时相机精确回到随车平移后的轨道位，不会跳回旧位置
    tmpVec.copy(tank.root.position).sub(prevTankPos);
    if (!freeCamera && tmpVec.lengthSq() > 1e-10) {
      if (scopeHeld || scopeActive) {
        scopeOrbitPos.add(tmpVec);
        scopeOrbitTarget.add(tmpVec);
      } else {
        camera.position.add(tmpVec);
        controls.target.add(tmpVec);
      }
    }
    prevTankPos.copy(tank.root.position);
    // 阴影与灯光焦点跟随（v11：按光源空间纹素对齐，消除阴影边缘移动闪烁）
    updateSunShadow(tank.root.position);

    // 引擎 / 履带音效随速度变化（v12：boost 触发涡轮升频/升压）
    sound.updateEngine(tank.speed, input.steer, input.throttle, input.boost === true);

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

  if (!freeCamera && !scopeHeld && !scopeActive) {
    controls.update();
    enforceTankHorizontalCenter();
    clampCameraAboveTerrain();
  }
  // v13：右键炮长镜（相机从轨道位姿 → 炮塔顶部瞄准位，视线沿炮管直线前方；FOV 随倍率 2–12× 平滑）
  applyScopeFov(dt);
  // v12：行驶震动（相机多频正弦位移 + 微滚转；UI 抖动由 :root --ui-shake 驱动 CSS 动画。炮长镜内振幅衰减 70%）
  applyRideVibration();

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

  // v15：去掉浮空的落点指示器（3D 落点环/图钉/标线已移除）——只保留鼠标瞄准指示器与 2D 弹道读数；
  // lastPrediction 仍然按同一套 240 Hz 弹道模型解算，供 HUD 落点坐标与「可命中」判定使用。
  if (tank) {
    const mz = tank.getMuzzle();
    lastPrediction = predictImpact(mz.origin, mz.dir);
  }
  // v12：可命中判定（准心变红）→ 准星 DOM
  updateCanHit(dt);
  updateReticleDom();
  // v12：命中三维剖面（独立小画布，≤ 24 Hz 重绘；到期自动收起面板）
  if (hitCam) {
    hitCam.update(dt);
    if (!hitCam.isActive) {
      const hp = $('hitcam-panel');
      if (!hp.classList.contains('hidden')) hp.classList.add('hidden');
    }
  }

  // HUD 节流刷新（~12 Hz）
  hudAcc += dt;
  if (hudAcc > 0.085) {
    hudAcc = 0;
    updateHud();
  }

  // 统计整帧（主场景 + 阴影 + 体积雾 + 泛光 + 热浪 + 输出 + FXAA）的 draw call / 三角形数
  // v11：体积雾每帧同步相机矩阵 / 太阳 / 雾参数（解析高度雾积分 + HG 相函数单次散射）
  if (volPass.enabled) {
    camera.updateMatrixWorld();
    tmpVec.copy(sunOffset).normalize();
    volPass.sync(camera, tmpVec, volSunColor, volFogColor, currentVol);
  }
  // v13-② 渲染管线快路径：当体积雾 / 泛光 / 热浪 / FXAA 全部关闭且多重采样 = 0 时，后期链只剩 RenderPass + OutputPass 两次全屏 RT 往返。
  // 此时直接渲染到默认帧缓冲：three 在 renderTarget=null 时按 renderer.toneMapping(ACESFilmic) + outputColorSpace(sRGB) 输出，与 OutputPass 等价，
  // 省去 2 次全屏 blit + RT 切换（低配画质档收益最明显）；只要任一后期效果开启则仍走 EffectComposer 完整链路。
  renderer.info.reset();
  // v15：阴影图节流 —— 太阳阴影相机按纹素对齐并跟随车体，静态阴影本身不会漂移；
  // 车体/单位的动态阴影以 30 Hz（奇数帧跳过）刷新即可，省掉一半阴影 pass 的 draw call，
  // 画面几乎无差别（阴影只滞后 1 帧 ≈16 ms），属于纯性能收益，不改变画质设定。
  if (renderer.shadowMap.autoUpdate === false) {
    shadowTick = (shadowTick + 1) & 1;
    renderer.shadowMap.needsUpdate = shadowTick === 0;
  }
  if (!volPass.enabled && !bloom.enabled && !heatPass.enabled && !fxaaPass.enabled && composerMsaa === 0) {
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  } else {
    composer.render();
  }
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
    // v15：彻底废弃 LOD1/LOD2 低模 —— 敌我坦克全距离复用这份原始高精度车体（L0），
  // 只按距离做「实时解算」：远距关阴影/软体天线，超远关履带链节逐帧运动学，几何本身永不替换。
  tankLod = null;
  (window as any).__ARK9_LOD_STATS__ = { discarded: true, l0Only: true, note: 'v15: low-poly LOD removed; high-poly L0 at all distances' };
    // v12：命中三维剖面（独立小 WebGLRenderer，克隆玩家车体模板 + 内部模块 + 剖切平面）
    hitCam = new HitCam($<HTMLCanvasElement>('hitcam-canvas'), baseTankScene);
    $('hitcam-close').addEventListener('click', () => hideHitcam());

    setLoad(74, '装配 69 组可动部件：履带 / 轮系 / 炮塔 / 火炮 / 悬挂 / 软体天线…');
    const nodes = new Map<string, THREE.Object3D>();
    gltf.scene.traverse((o) => {
      if (o.name) nodes.set(o.name, o);
    });
    tank = new TankRig(nodes);
    scene.add(tank.root);
    tank.syncWorld();
    // v15：不再创建 3D 落点指示器（用户判定其无用且浮空）
    // v10：履带轨迹带 + 「蜂群」无人机编队（复用 GLB 弹射管内折叠无人机节点的 PBR 材质）
    trackMarks = new TrackMarks(scene);
    drones = new DroneSquad(scene, tank, effects);
    // v11：无人机 Echo 扫描的数据源（步兵 / 敌坦 / 静态遮挡体）与扫描完成回调（点亮小地图接触 + 提示）
    drones.contactProvider = () => {
      const out = {
        soldiers: [] as Array<{ id: number; x: number; y: number; z: number }>,
        tanks: [] as Array<{ id: number; x: number; y: number; z: number }>,
        colliders: [] as Array<{ kind: string; x: number; z: number; r: number }>,
      };
      if (soldiers && tank) {
        for (const s of soldiers.debug(tank.root.position).list) {
          if (s.state !== 'dead') out.soldiers.push({ id: s.id, x: s.pos[0], y: s.pos[1], z: s.pos[2] });
        }
      }
      if (enemyTanks) {
        for (const t of enemyTanks.debug().list) {
          if (t.state !== 'dead') out.tanks.push({ id: t.id, x: t.pos[0], y: t.pos[1], z: t.pos[2] });
        }
      }
      if (currentLevel === 'desert' && desertAvailable) out.colliders = desertMmColliders;
      return out;
    };
    drones.onEcho = (info: EchoInfo) => {
      const revealed = minimap ? minimap.pingEcho(info.center[0], info.center[1], info.radius, info.units) : info.units.length;
      if (revealed > 0) showToast(`Echo 扫描 · 发现 ${revealed} 个敌军单位（地形 ${info.terrain.min.toFixed(0)}~${info.terrain.max.toFixed(0)} m）`, 1300);
    };
    prevTankPos.copy(tank.root.position);

    // 默认车后视角
    camera.position.copy(CAM_BEHIND_OFFSET);
    controls.target.set(0, CAM_TARGET_Y, 0);
    controls.update();

    setLoad(82, '加载写实敌军步兵（Mixamo 高模 ×9 · 6 段动作剪辑）…');
    const soldierUrl = `${baseUrl}models/enemy_soldier.glb`.replace(/([^:]\/)\/+/g, '$1');
    const soldierGltf = await loader.loadAsync(soldierUrl);
    // v13：步兵 LOD1 低模（Blender 减面 8,500 三角形、无动画、同骨架；加载失败则保持仅 LOD0）
    let soldierLodGltf: GLTF | null = null;
    try {
      const lodUrl = `${baseUrl}models/enemy_soldier_lod1.glb`.replace(/([^:]\/)\/+/g, '$1');
      soldierLodGltf = await loader.loadAsync(lodUrl);
    } catch (err) {
      console.warn('[ARK9] 步兵 LOD1 低模加载失败，将只用高模：', err);
    }

    setLoad(88, '加载沙漠关卡「赤漠棱镜」：Blender 素材 + PBR 贴图 + 沙暴幕…');
    try {
      await desertLevel.load(baseUrl, renderer);
      desertAvailable = true;
      // 小地图遮挡体轮廓：由各碰撞体包围盒换算为 中心 + 半径
      desertMmColliders = desertLevel.colliders.map((c) => ({
        kind: c.kind,
        x: (c.minX + c.maxX) * 0.5,
        z: (c.minZ + c.maxZ) * 0.5,
        r: Math.max(c.maxX - c.minX, c.maxZ - c.minZ) * 0.5,
      }));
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

    setLoad(92, '部署敌军：三三制步兵 ×9 / 敌坦 ×6 / 友军集群 ×10 / 主动防御系统…');
    enemyTanks = new EnemyTanks(scene, baseTankScene!, effects, {
      onPlayerDamage: (dmg, from, impact) => damagePlayer(dmg, from, impact),
    }, tankLod);
    enemyTanks.deploy(tank.pos, tank.yaw);
    // v12：友军装甲群 —— 10 辆 ARK-9 青白涂装，楔形队形朝敌坦群质心集团冲锋（独立索敌 + 本地火控开火）
    friendlyTanks = new FriendlyTanks(scene, baseTankScene!, effects, enemyTanks, {}, tankLod);
    friendlyTanks.deploy(tank.pos, tank.yaw);
    soldiers = new EnemySoldiers(scene, soldierGltf, effects, {
      onPlayerDamage: (dmg) => damagePlayer(dmg, tank!.root.position),
    });
    if (soldierLodGltf) soldiers.setLodModel(soldierLodGltf);
    soldiers.lodEnabled = quality.lod;
    soldiers.spawnWave(tank.pos, tank.yaw);
    // v11：主动防御（真实拦截弹 + 联动炮塔两侧发射器 + 来袭弹越近雷达越快）
    aps = new ApsSystem(effects, enemyTanks, () => tank!.root.position, tank, scene);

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

    setLoad(100, '就绪 · 请选择初始战场');
    await new Promise((r) => setTimeout(r, 120));
    loadingEl.classList.add('hidden');
    clock.start();
    started = true;
    // v14：进入游戏前先弹出选关界面（?autostart=1 供自动化探针直接进入）
    preGameGate = urlParams.get('autostart') !== '1';
    updateStartScreen();
    startScreenEl.classList.toggle('hidden', !preGameGate);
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
      // ---- v11 调试接口：小地图 / 转向灯 / Echo / 舱盖 / 体积雾 / 光照 ----
      dronesApi: () => drones,
      apsApi: () => aps,
      blastSeries: (E: number, times: number[]) => blastSeries(E, times),
      // 拦截解算纯函数（探针校验用）：给定炮口/来袭弹位置速度与剩余飞行时间，返回交汇时间/方向/交汇点
      solveInterceptTest: (p0: number[], v0: number, tp: number[], tv: number[], remaining: number) => {
        const s = solveIntercept(new THREE.Vector3(p0[0], p0[1], p0[2]), v0, new THREE.Vector3(tp[0], tp[1], tp[2]), new THREE.Vector3(tv[0], tv[1], tv[2]), remaining);
        return { ok: s.ok, t: s.t, dir: s.dir.toArray(), point: s.point.toArray(), reason: s.reason ?? null };
      },
      minimap: () => minimap?.debugState() ?? null,
      signal: (mode?: 'left' | 'right' | 'off') => {
        if (!tank) return null;
        if (mode) tank.setSignal(mode);
        return tank.getSignalDebug();
      },
      echo: () => drones?.debugState().lastEcho ?? null,
      requestEcho: (pod?: number) => drones?.requestEcho(pod) ?? -1,
      droneCaps: () => (tank ? Array.from({ length: tank.droneCapCount() }, (_, i) => Number(tank!.getDroneCapOpen(i).toFixed(3))) : []),
      volFog: () => ({
        enabled: volPass.enabled,
        quality: volPass.quality,
        params: { ...currentVol },
        uniformDensity: Number(volPass.material.uniforms.uDensity.value.toFixed(5)),
        sunStrength: Number(volPass.material.uniforms.uSunStrength.value.toFixed(3)),
      }),
      lightingInfo: () => ({
        tier: quality.lighting,
        envSource: scene.environment === null ? 'none' : scene.environment === skyEnvTex ? 'sky' : 'room',
        envIntensity: Number(scene.environmentIntensity.toFixed(3)),
        fillVisible: fill.visible,
        rimVisible: rimLight.visible,
        skyEnvBakes,
        skyEnvReady: !!skyEnvTex,
        enemyTankShadows: enemyTanks ? enemyTanks.unitShadows : null,
        soldierShadows: soldiers ? soldiers.unitShadows : null,
      }),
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
      /** v15：冻结/恢复特效时间（截图与观测单帧粒子形态用） */
      fxPause: (p: boolean) => { effects.paused = !!p; return effects.paused; },
      // 验收探针用：在 freezeSim(true) 状态下按精确时间步推进特效系统（激波前缘 Sedov–Taylor 解算 / 碎屑 / 烟团），不推进战斗模拟
      fxStep: (dt: number, n = 1) => {
        if (!(dt > 0) || !(n > 0)) return;
        const c = Math.min(600, Math.floor(n));
        for (let i = 0; i < c; i++) effects.update(dt);
      },
      podsVisible: () => (tank ? Array.from({ length: tank.dronePodCount() }, (_, i) => tank!.getDronePodObject(i)?.visible ?? null) : null),
      resetCamera,
      toggleAps,
      toggleRcwsAuto,
      toggleSound,
      mgBurst,
      indicator: () => null,
      // ---- v15 调试/验收接口 ----
      audioInfo: () => sound.spatialInfo(),
      volFar: () => ({
        farDensity: Number(volPass.material.uniforms.uFarDensity.value.toFixed(6)),
        skyDist: volPass.material.uniforms.uSkyDist.value,
        maxDist: volPass.material.uniforms.uMaxDist.value,
      }),
      /** v15：沙面着色器调参（探针用）—— ripple=解析风纹强度 / pert=细节法线强度 / detail=细节频率 / baseNormal=基础法线贴图强度 */
      sandLook: (o?: { ripple?: number; pert?: number; detail?: number; baseNormal?: number }) => {
        let mat: THREE.MeshStandardMaterial | null = null;
        desertLevel.group.traverse((obj) => {
          const m = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
          if (m && (m as unknown as { userData?: { sandUniforms?: unknown } }).userData?.sandUniforms) mat = m;
        });
        if (!mat) return null;
        const u = (mat as unknown as { userData: { sandUniforms: Record<string, { value: number }> } }).userData.sandUniforms;
        if (o) {
          if (typeof o.ripple === 'number') u.uSandRipple.value = o.ripple;
          if (typeof o.pert === 'number') u.uSandPert.value = o.pert;
          if (typeof o.detail === 'number') u.uSandDetailScale.value = o.detail;
          if (typeof o.baseNormal === 'number') (mat as THREE.MeshStandardMaterial).normalScale.set(o.baseNormal, o.baseNormal);
        }
        return {
          ripple: u.uSandRipple.value,
          pert: u.uSandPert.value,
          detail: u.uSandDetailScale.value,
          baseNormal: (mat as THREE.MeshStandardMaterial).normalScale.x,
          hasBaseNormalMap: !!(mat as THREE.MeshStandardMaterial).normalMap,
          cacheKey: (mat as THREE.Material).customProgramCacheKey(),
        };
      },
      collisions: () => ({
        enemies: enemyTanks ? enemyTanks.getCollisionUnits().length : 0,
        friendlies: friendlyTanks ? friendlyTanks.getCollisionUnits().length : 0,
        deadEnemies: (enemyTanks?.debug().list ?? []).filter((t) => t.state === 'dead').length,
      }),
      shadowState: () => ({
        autoUpdate: renderer.shadowMap.autoUpdate,
        needsUpdate: renderer.shadowMap.needsUpdate,
        tick: shadowTick,
        mapSize: sun.castShadow ? sun.shadow.mapSize.x : 0,
      }),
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
      enemyTanksApi: () => enemyTanks,
      // ---- v12 调试/验收接口 ----
      friendly: () => friendlyTanks?.debug() ?? null,
      friendlyApi: () => friendlyTanks,
      // ---- v13 调试：LOD 状态（模板统计 / 友军与敌坦各车当前档位 / 步兵低模与高模数） ----
      lod: () => {
        const f = friendlyTanks?.lodDebug() ?? null;
        const e = enemyTanks?.lodDebug() ?? null;
        const sol = soldiers && tank ? soldiers.debug(tank.root.position) : null;
        return {
          enabled: quality.lod,
          template: tankLod?.stats ?? null,
          player: tank?.lodDebug() ?? null,
          friendly: f,
          enemies: e,
          soldiers: sol ? { low: sol.lodLow, high: sol.lodHigh, lowTris: soldiers?.lod1Tris ?? 0 } : null,
          tris: {
            friendly: f?.tris ?? 0,
            enemies: e?.tris ?? 0,
            player: tank ? tank.lodDebug().tris[0] : 0,
          },
        };
      },
      /** 命中三维剖面：当前状态（active / age / 最近报告） */
      hitcam: () => hitCam?.debug() ?? null,
      hitReport: () => lastHitReport,
      /** 按部位合成一次敌坦命中并弹出剖面（探针/演示用；走与实战完全相同的解算 + 破坏流程） */
      hitZone: (zone: HitZoneId, tankId?: number) => {
        const rep = enemyTanks?.debugZoneHit(zone, tankId) ?? null;
        if (rep) showHitReport(rep);
        return rep;
      },
      hideHitcam: () => hideHitcam(),
      // v13：程序化按住/松开右键（炮长镜）
      setScope: (on: boolean) => {
        setScopeHeld(!!on);
        scopeK = on ? 1 : 0;
        applyScopeFov(1e-4);
      },
      /** v13：设置炮长镜倍率（2–12×，0.5 步进） */
      setScopeZoom: (z: number) => {
        setScopeZoom(z);
        return scopeZoom;
      },
      /** v13：滚轮步进倍率（+1 上档 / −1 下档） */
      stepScopeZoom: (dir: number) => {
        stepScopeZoom(dir > 0 ? 1 : -1);
        return scopeZoom;
      },
      setHover: (x: number, y: number) => {
        pointerInside = true;
        pointerClient.x = x;
        pointerClient.y = y;
        pointerNdc.x = (x / window.innerWidth) * 2 - 1;
        pointerNdc.y = -(y / window.innerHeight) * 2 + 1;
        aimDirty = true;
        updateReticleDom();
      },
      canHit: () => ({ kind: canHitKind, who: canHitWho }),
      uiShake: () => ({ css: uiShakeEl.style.getPropertyValue('--ui-shake'), applied: uiShakeApplied }),
      scope: () => {
        const md = tank ? tank.getMuzzle().dir : { x: 0, y: 0, z: 0 };
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        // alignDeg：相机视线与炮管世界指向的夹角（炮长镜完全进入时应 ≈ 0°）
        const dot = Math.max(-1, Math.min(1, fwd.x * md.x + fwd.y * md.y + fwd.z * md.z));
        return {
          mode: 'gunner-forward',
          held: scopeHeld,
          active: scopeActive,
          k: Number(scopeK.toFixed(3)),
          fov: Number(scopeFovNow.toFixed(2)),
          baseFov: BASE_FOV,
          zoom: Number(scopeZoomNow.toFixed(2)),
          zoomTarget: scopeZoom,
          zoomLevels: [...SCOPE_ZOOMS],
          minZoom: SCOPE_ZOOM_MIN,
          maxZoom: SCOPE_ZOOM_MAX,
          zoomFor: (z: number) => Number(((Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) / z) * 360) / Math.PI).toFixed(2)),
          alignDeg: Number(((Math.acos(dot) * 180) / Math.PI).toFixed(3)),
          camPos: [Number(camera.position.x.toFixed(3)), Number(camera.position.y.toFixed(3)), Number(camera.position.z.toFixed(3))],
          turretPos: tank ? (() => { const v = new THREE.Vector3(); tank.getTurretWorldPos(v); return [Number(v.x.toFixed(3)), Number(v.y.toFixed(3)), Number(v.z.toFixed(3))]; })() : null,
          sightPos: [Number(scopeSightPos.x.toFixed(3)), Number(scopeSightPos.y.toFixed(3)), Number(scopeSightPos.z.toFixed(3))],
          viewOffset: camera.view ? { x: camera.view.offsetX, y: camera.view.offsetY } : null,
          bodyClass: document.body.classList.contains('scope-on'),
          mouseFollow: true,
          aimYawDeg: tank ? Number(((tank.mouseAimYaw * 180) / Math.PI).toFixed(2)) : 0,
          aimElevDeg: tank ? Number(((tank.mouseAimElev * 180) / Math.PI).toFixed(2)) : 0,
          turretYawDeg: tank ? Number(((tank.turretYawAngle * 180) / Math.PI).toFixed(2)) : 0,
          elevDeg: tank ? Number(((tank.elev * 180) / Math.PI).toFixed(2)) : 0,
        };
      },
      // v14：炮长镜鼠标随动调试（等价于在镜内移动指针 dx/dy 像素）
      scopeMove: (dx: number, dy: number) => {
        if (scopeHeld) {
          scopeAimDx += dx;
          scopeAimDy += dy;
          aimDirty = true;
        }
        return { dx: scopeAimDx, dy: scopeAimDy, aimYaw: tank?.mouseAimYaw ?? 0, aimElev: tank?.mouseAimElev ?? 0 };
      },
      // v14：坦克主体屏幕水平居中实测（NDC x 为 0 即水平正中）
      centering: () => {
        if (!tank) return null;
        camera.updateMatrixWorld(true);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
        const c = tank.root.position.clone();
        c.y += 1.6;
        c.project(camera);
        return {
          ndcX: Number(c.x.toFixed(4)),
          ndcY: Number(c.y.toFixed(4)),
          screenX: Number(((c.x * 0.5 + 0.5) * window.innerWidth).toFixed(2)),
          screenCenterX: window.innerWidth / 2,
          targetErr: [Number((tank.root.position.x - controls.target.x).toFixed(4)), Number((tank.root.position.z - controls.target.z).toFixed(4))],
          cameraOffsetX: Number((camera.position.x - controls.target.x).toFixed(3)),
        };
      },
      aps: () => aps?.debugState() ?? null,
      forceEnemyFire: () => enemyTanks?.forceFire(),
      // 验收探针用：在 freezeSim(true) 状态下以固定步长确定性推进战斗模拟（车体/步兵/敌坦/APS/无人机/武器/履带），不触发渲染
      stepSim: (dt: number, n = 1, inp?: { throttle?: number; steer?: number; manualTurret?: number; manualElev?: number; boost?: boolean }) => {
        if (!tank || !(dt > 0) || !(n > 0)) return 0;
        const input: DriveInput = { throttle: inp?.throttle ?? 0, steer: inp?.steer ?? 0, manualTurret: inp?.manualTurret ?? 0, manualElev: inp?.manualElev ?? 0, boost: inp?.boost === true };
        const cnt = Math.min(4000, Math.floor(n));
        for (let k = 0; k < cnt; k++) {
          const steps = Math.max(1, Math.min(8, Math.ceil(dt / 0.05)));
          const dtSim = dt / steps;
          for (let s = 0; s < steps; s++) tank.update(dtSim, input);
          resolveTankContacts();
          tank.syncWorld();
          const wSteps = Math.min(steps, 2);
          const wdt = dtSim / wSteps;
          let aaShooters: Array<{ id: number; x: number; y: number; z: number }> | null = null;
          if (drones && enemyTanks && drones.podsFree() < drones.podCount()) {
            const tl = enemyTanks.debug().list;
            aaShooters = [];
            for (const t of tl) if (t.state !== 'dead') aaShooters.push({ id: t.id, x: t.pos[0], y: t.pos[1], z: t.pos[2] });
          }
          const lodBoostSim = lodZoomBoost();
          if (enemyTanks) enemyTanks.lodZoom = lodBoostSim;
          for (let s = 0; s < wSteps; s++) {
            if (soldiers) soldiers.update(wdt, tank, camera);
            if (enemyTanks) enemyTanks.update(wdt, tank, camera.position);
            if (friendlyTanks) friendlyTanks.update(wdt, tank, camera.position, quality.lod, lodBoostSim);
            if (aps && enemyTanks) {
              if (aps.update(wdt, enemyTanks.getThreats())) showToast('主动防御 APS · 拦截成功', 1200);
            }
            if (drones && aaShooters && aaShooters.length > 0) drones.enemyAA(wdt, aaShooters);
          }
          updateWeapons(dtSim);
          // v14：确定性步进也推进炮弹/爆炸特效时钟 —— 否则友军炮弹（与玩家共用的 solveFire + effects.spawnShot 命中结算）永远停在飞行中不触发落点伤害
          effects.update(dtSim);
          updateAllTrackMarks(dtSim);
          drones?.update(dtSim);
          updateObjective(dtSim);
          // 小地图的传感器记忆（雷达扫掠点亮 / Echo 点亮 / 接触衰减）也属于战斗模拟：随确定性步进一起推进
          gameTime += dtSim;
          updateMinimap(dtSim);
        }
        return cnt;
      },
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
        msaa: composerMsaa,
        fxaaEnabled: fxaaPass.enabled,
        volumetricEnabled: volPass.enabled,
        volumetricTier: volPass.quality,
        envSource: scene.environment === null ? 'none' : scene.environment === skyEnvTex ? 'sky' : 'room',
        skyEnvReady: !!skyEnvTex,
        autoAdjust: false,
        panelOpen: isQualityPanelOpen(),
      }),
      preset: (name: Exclude<QualityPresetName, 'custom'>) => selectQualityPreset(name),
      /** v15：逐项画质调试（探针用于二分定位渲染问题） */
      qualityPatch: (p: Partial<QualitySettings>) => { patchQuality(p); return { ...quality }; },
      qualityState: () => ({ ...quality }),
      /** v15 调试：扫描后期缓冲里的 NaN/Inf 与亮度（which: 1/2 对应 composer 双缓冲） */
      scanRT: (which: 1 | 2) => scanRenderTarget(which),
      /** v15 调试：临时摘掉 composer 双缓冲的深度贴图，用来验证「深度贴图 + 泛光叠加」是否互相干扰 */
      rtDetachDepth: () => {
        for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
          rt.depthTexture = null;
          rt.dispose();
        }
        return true;
      },
      rtInfo: () => [composer.renderTarget1, composer.renderTarget2].map((rt) => ({
        w: rt.width,
        h: rt.height,
        type: rt.texture.type,
        format: rt.texture.format,
        colorSpace: rt.texture.colorSpace,
        samples: rt.samples,
        hasDepthTex: !!rt.depthTexture,
        depthBuffer: rt.depthBuffer,
      })),
      setQuality: (patch: Partial<QualitySettings>) => patchQuality(patch),
      openQuality: (on: boolean) => toggleQualityPanel(on),
      // 关卡调试接口
      level: () => ({
        current: currentLevel,
        meta: LEVEL_META[currentLevel],
        available: { desert: desertAvailable, trial: true },
        panelOpen: isLevelPanelOpen(),
        startScreenOpen: preGameGate,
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
      // v14：开局选关调试接口
      startScreen: () => ({
        open: preGameGate,
        selected: currentLevel,
        cards: Array.from(document.querySelectorAll<HTMLButtonElement>('.start-card')).map((c) => ({ id: c.dataset.startLevel, disabled: c.disabled, picked: c.classList.contains('picked') })),
      }),
      enterLevel: (id: string) => { if (preGameGate) enterGameFromStart(id as LevelId); return !preGameGate; },
      // v14：棱镜信标占点 / 战局结算调试接口
      objective: () => ({
        progress: Number(capProgress.toFixed(2)),
        state: capState,
        label: CAP_LABEL[capState],
        match: matchState,
        zone: { x: 0, z: CAP_Z, r: CAP_R },
        allyIn: capAllyIn,
        enemyIn: capEnemyIn,
        disabledCount: playerDisabledCount,
        overlayVisible: !$('match-overlay').classList.contains('hidden'),
      }),
      restartMatch: () => { resetBattleForLevel(); return matchState; },
      setCapProgress: (v: number) => { capProgress = Math.max(0, Math.min(100, v)); updateHud(); return capProgress; },
      sound: () => sound.debugState(),
      soundAssets: () => sound.assetInfo(),
      playSound: (name: string, opts: { gain?: number; rate?: number; pan?: number; distance?: number } = {}) => {
        sound.play(name as Parameters<typeof sound.play>[0], opts);
        return sound.debugState();
      },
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
      // v12 调试/截图：把轨道相机绕车体目标转到指定方位角（度，az=atan2(dx,dz)）并可设极角/距离；保持 OrbitControls 正常接管
      orbit: (azDeg: number, polarDeg?: number, dist?: number) => {
        const off = new THREE.Vector3().subVectors(camera.position, controls.target);
        const sph = new THREE.Spherical().setFromVector3(off);
        sph.theta = (azDeg * Math.PI) / 180;
        if (polarDeg !== undefined) sph.phi = (polarDeg * Math.PI) / 180;
        if (dist !== undefined) sph.radius = dist;
        off.setFromSpherical(sph);
        camera.position.copy(controls.target).add(off);
        camera.lookAt(controls.target);
        controls.update();
        return { az: azDeg, polar: Number(sph.phi.toFixed(4)), radius: Number(sph.radius.toFixed(2)) };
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
        boost: tank?.boost ?? false,
        boostK: Number((tank?.boostK ?? 0).toFixed(3)),
        fov: Number(scopeFovNow.toFixed(2)), // 有效视场（未放大时 = BASE_FOV；右键 4× 时 10.98°）
        scopeHeld,
        scopeK: Number(scopeK.toFixed(3)),
        canHit: { kind: canHitKind, who: canHitWho },
        uiShake: Number(uiShakeApplied.toFixed(2)),
        hitcamActive: hitCam?.isActive ?? false,
        hitReport: lastHitReport,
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
        indicator: null,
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
        startScreenOpen: preGameGate,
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