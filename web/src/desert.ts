import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeBox, makeChain, makeCylinder, makeEllipsoid, makeTorus, type Collider } from './obstacles';

/**
 * 沙漠关卡「赤漠棱镜」（Scarlet Dunes: Prism Rift）
 * 依据立绘 renders/desert_concept/desert_01…03 构建：
 *  - 中央干涸砾石河床通道（车辙 PBR 贴图，车辙处无碰撞、平坦可行驶）
 *  - 左侧棱镜坠落区：Blender 生成的黑曜晶柱（PrismObsidian 外壳 + PrismEmber 发光内核），裂缝透出琥珀光
 *  - 右侧残骸带：Blender 生成的锈蚀货运舱（钢板智能 UV + 锈钢/脱漆 PBR 贴图）
 *  - 远景：Blender 生成的平顶砂岩台地、断裂环轨、翻滚沙暴墙（GLSL 噪声双层幕）、风沙粒子
 *  - 地形：全域解析高度场（多尺度风成沙丘 + 干河床浅谷下切 + 外圈大沙丘），战斗区内约 ±4 m 缓起伏沙丘；
 *          玩家/敌坦/步兵/弹道/指示器/道具全部通过 desertHeight 贴合地形（见 terrain.ts 的 groundAt）
 *  - 遮挡体：构建道具时按 GLB 实测尺寸同步生成解析碰撞体（晶柱球链 / 残骸 OBB / 岩石椭球 / 台地与环轨），
 *          供鼠标瞄准拾取与弹道落点求解共用（见 obstacles.ts），指示器不再穿透遮挡物
 */

export interface DesertTheme {
  fog: { color: number; near: number; far: number };
  bg: number;
  sky: { top: number; horizon: number; sun: number; haze: number; hazeStrength: number; sunDisc: number };
  hemi: { sky: number; ground: number; intensity: number };
  sun: { color: number; intensity: number; offset: [number, number, number]; shadowExtent: number; shadowFar: number };
  fill: { color: number; intensity: number; pos: [number, number, number] };
  rim: { color: number; intensity: number; pos: [number, number, number] };
  exposure: number;
  bloom: { strength: number; radius: number; threshold: number };
  envIntensity: number;
}

/** v12：沙漠战场面积 ×5 —— 线性尺度 ×√5（≈2.2361），地形 / 河道 / 道具 / 沙暴幕 / 雾距 / 活动边界全部按同比例外扩 */
export const MAP_SCALE = Math.sqrt(5);
export const MAP_AREA_RATIO = 5;

export const DESERT_THEME: DesertTheme = {
  // v12：战场面积 ×5（线性 ×√5）→ 雾的可视纵深同步外扩（near/far × MAP_SCALE），沙暴幕 / 远景台地一起外推
  fog: { color: 0xca9058, near: 240 * MAP_SCALE, far: 2600 * MAP_SCALE },
  bg: 0xca9058,
  sky: { top: 0x1b4a80, horizon: 0xe9a05e, sun: 0xffb266, haze: 0xcc8448, hazeStrength: 0.26, sunDisc: 1.0 },
  hemi: { sky: 0x8fbcd8, ground: 0xa8744a, intensity: 0.92 },
  sun: { color: 0xffae64, intensity: 5.6, offset: [-52, 34, 72], shadowExtent: 108, shadowFar: 380 },
  fill: { color: 0x7aa8cf, intensity: 0.95, pos: [-14, 9, -16] },
  rim: { color: 0xff8f4e, intensity: 0.62, pos: [-30, 12, 42] },
  exposure: 1.0,
  bloom: { strength: 0.36, radius: 0.55, threshold: 0.94 },
  envIntensity: 0.44,
};

// 战斗区范围（玩家、敌坦、步兵均在此范围内活动；区内为缓起伏沙丘，区外过渡为大沙丘）
// v12：由 1240 × 1280 m 扩大到 2773 × 2862 m（面积 5×）
export const DESERT_FLAT = { xMax: 620 * MAP_SCALE, zMin: -600 * MAP_SCALE, zMax: 680 * MAP_SCALE };
export function desertClampTank(pos: THREE.Vector3): void {
  const x = Math.max(-(DESERT_FLAT.xMax - 18), Math.min(DESERT_FLAT.xMax - 18, pos.x));
  const z = Math.max(DESERT_FLAT.zMin + 18, Math.min(DESERT_FLAT.zMax - 18, pos.z));
  if (x !== pos.x) pos.x = x;
  if (z !== pos.z) pos.z = z;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * 干涸砾石河床（窄干河谷/冲沟）中心线：整体偏到战斗走廊 +X 侧（车后视角屏幕左侧），
 * 让主战场（x≈0 一带，玩家出生点与炮术通视区）保持为纯细沙面，仅远处可见一条蜿蜒的窄砾石带。
 */
export function riverCenter(z: number): number {
  return 24.0 + 6.5 * Math.sin(z * 0.0075 + 0.25) + 2.8 * Math.sin(z * 0.018 + 0.1);
}
/** 河床半宽（窄干河谷：宽 6–11 m；v5 的 36 m 宽砾石走廊会吞掉近景沙面，已废弃） */
export function riverHalfWidth(z: number): number {
  return 4.1 + 1.05 * Math.sin(z * 0.011 + 1.1) + 0.55 * Math.sin(z * 0.031);
}

/**
 * 战斗区内风成沙丘高度场（多尺度叠加，解析函数、处处连续可导）：
 *   d1 主沙丘（波长 ≈ 350 m，脊线横亘行进方向，域扭曲呈新月形脊）
 *   d2 次级斜向沙丘（波长 ≈ 180 m，与主脊斜交 35°）
 *   d3 中尺度沙垄（≈ 75 m） / d4 细起伏（≈ 35 m）
 * 窄干河谷两侧 24→210 m 内沙丘振幅由 50% 渐增至 100%（战斗走廊内亦有 3–5 m 起伏，坡度均值 ≈3.2°、p95 ≈6.5°、
 * 最大 ≈11°），河床中心沿 riverCenter(z) 下切 0.80 m 形成浅沟（横断面 12→16 m 羽化）。
 * 注意：本地火控弹道求解器（api.ts / obstacles.ts）直接调用本文件的 desertHeight 作为落点碰撞面，前端单一数据源。
 */
export function desertInnerHeight(x: number, z: number): number {
  const rc = riverCenter(z);
  const rhw = riverHalfWidth(z);
  const rx = Math.abs(x - rc);
  const w1 = Math.sin(x * 0.0052 + z * 0.0041 + 0.7) * 1.45 + Math.sin(z * 0.0093 - x * 0.0021 + 2.0) * 0.55;
  const a1 = x * 0.0168 + z * 0.0058 + w1;
  const d1 = Math.pow(0.5 + 0.5 * Math.sin(a1), 1.55) - 0.5;
  const w2 = Math.sin(z * 0.0105 - x * 0.0047 + 0.4) * 0.9;
  const a2 = x * 0.03 - z * 0.02 + w2 + 1.85;
  const d2 = Math.pow(0.5 + 0.5 * Math.sin(a2), 1.42) - 0.5;
  const a3 = x * 0.066 + z * 0.052 + Math.sin(x * 0.019 - z * 0.027 + 0.6) * 1.0;
  const d3 = Math.sin(a3);
  const a4 = x * 0.155 + z * 0.115 + Math.sin(z * 0.045 + x * 0.032) * 2.0;
  const d4 = Math.sin(a4);
  const away = smoothstep(24, 210, rx);
  const amp = 0.50 + 0.50 * away;
  let h = (d1 * 8.2 + d2 * 3.4 + d3 * 0.85 + d4 * 0.22) * amp;
  h -= 0.80 * (1 - smoothstep(rhw - 3.5, rhw + 11, rx));
  return h;
}

/** 全域沙丘地形高度：以战场盆地中心为原点，240 m 内保持平坦可机动，240→880 m 过渡为 10–60 m 风成沙丘（无岩山） */
export function desertHeight(x: number, z: number): number {
  const h = desertInnerHeight(x, z);
  // v15：旧版按矩形边界外 6→1700 m 才起沙丘，导致可视范围内始终是一张平板；
  // 改为以盆地中心的径向过渡，240 m 之外就开始出现真实沙丘轮廓，880 m 外为纯沙丘海。
  const r = Math.hypot(x, z * 0.94);
  if (r <= 240) return h;
  const t = smoothstep(240, 880, r);
  const warp = Math.sin(x * 0.004 + z * 0.003) * 46 + Math.sin(x * 0.011 - z * 0.006) * 19;
  const ridge = Math.sin((x * 0.9 + z * 0.42 + warp) * 0.0125);
  const dune = Math.pow(0.5 + 0.5 * ridge, 1.7);
  const big = 0.5 + 0.5 * Math.sin(x * 0.0035 - z * 0.0028 + 0.7);
  const swell = 0.5 + 0.5 * Math.sin(x * 0.0072 + z * 0.0081 + 2.1);
  return h * (1 - t) + t * (dune * 34 + big * 20 + swell * 8 + 2);
}

interface TexSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  orm: THREE.Texture;
  aoMap: THREE.Texture;
}

interface Placement {
  name: string;
  x: number;
  z: number;
  s: number;
  yaw: number;
  rx?: number;
  rz?: number;
  y?: number;
}

function makeGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,190,110,1)');
  g.addColorStop(0.32, 'rgba(255,120,40,0.55)');
  g.addColorStop(0.68, 'rgba(220,80,20,0.16)');
  g.addColorStop(1, 'rgba(180,60,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePuffTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.42)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

const STORM_VERT = `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const STORM_FRAG = `
  uniform float uTime;
  uniform float uLayer;
  uniform float uOpacity;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform vec3 uGlow;
  varying vec2 vUv;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return v;
  }
  void main() {
    vec2 uv = vUv;
    float t = uTime * uLayer;
    float x = uv.x * 14.0;
    // 翻滚尘团（沿圆周滚动 + 垂直翻卷）
    vec2 q = vec2(x * 0.55 + t * 0.032, uv.y * 2.0 + t * 0.022);
    float base = fbm(q);
    float detail = fbm(q * 3.0 + vec2(base * 1.6, -t * 0.06));
    float billow = fbm(vec2(x * 0.42 - t * 0.020, uv.y * 3.4 + 11.0));
    float dust = fbm(vec2(x * 1.7 + t * 0.11, uv.y * 6.0 - t * 0.46));
    float h = uv.y;
    // 尘墙顶轮廓：圆拱状云头此起彼伏（低频大拱 + 中频起伏）
    float top = 0.48 + 0.40 * billow + 0.12 * base + 0.05 * (detail - 0.5);
    float body = 1.0 - smoothstep(top - 0.20, top, h);
    float baseFade = smoothstep(0.0, 0.09, h);
    // 颜色：暗部尘体（深褐）→ 受光尘脊（琥珀）→ 顶部被夕阳照亮的金边
    float lit = clamp(base * 0.68 + detail * 0.42 + billow * 0.24, 0.0, 1.0);
    vec3 cDark = uColB * 0.72;
    vec3 cMid = mix(uColB, uColA, clamp(0.10 + 0.42 * billow, 0.0, 1.0));
    vec3 c = mix(cDark, cMid, smoothstep(0.16, 0.78, lit));
    c = mix(c, uColA, smoothstep(0.68, 0.98, lit) * 0.52);
    c += uGlow * (0.14 + 0.46 * detail) * (1.0 - h * 0.55) * 0.20;
    float rimLight = smoothstep(top - 0.13, top - 0.02, h) * (1.0 - smoothstep(top - 0.03, top + 0.02, h));
    c += uGlow * rimLight * 0.36;
    // 内部浓淡：尘团缝隙处透出较亮的背景天光，形成翻滚体积感
    float gap = smoothstep(0.34, 0.72, billow) * (0.55 + 0.45 * detail);
    c = mix(c, mix(uColA, uGlow, 0.25) * 1.05, gap * 0.26);
    // alpha：主体厚实，顶部碎裂成絮状，内部随噪声时浓时淡
    float alpha = body * baseFade * uOpacity * (0.80 + 0.12 * base + 0.08 * dust);
    alpha *= mix(1.0, 0.66, smoothstep(0.40, 1.0, h));
    alpha *= 1.0 - smoothstep(top - 0.11, top, h) * (0.38 + 0.34 * detail);
    gl_FragColor = vec4(c, clamp(alpha, 0.0, 1.0));
  }`;

export class DesertLevel {
  readonly group = new THREE.Group();
  ready = false;
  loadError: string | null = null;
  /** 道具遮挡体（供 obstacles.ts 做鼠标拾取 / 弹道碰撞 / 指示器遮挡判定） */
  readonly colliders: Collider[] = [];

  private textures: THREE.Texture[] = [];
  private emberMat!: THREE.MeshStandardMaterial;
  private emberDebrisMat!: THREE.MeshStandardMaterial;
  private glowSprites: Array<{ sprite: THREE.Sprite; base: number; phase: number }> = [];
  private stormMats: THREE.ShaderMaterial[] = [];
  private stormBase: number[] = [];
  private windLayers: Array<{ points: THREE.Points; pos: Float32Array; speed: number; size: number }> = [];
  /** v15 黄沙天气：0.2（晴朗薄沙）…1（强沙暴），由慢周期 + 阵风叠加驱动沙暴幕/风沙速度/能见度 */
  weatherIntensity = 0.55;
  windGust = 1;
  /** v15 贴地飞沙（saltation）：流体（无散度旋度场）平流 + 跃移弹跳，独立于点云背景风沙 */
  private saltation: THREE.Points | null = null;
  private saltPos: Float32Array = new Float32Array(0);
  private saltVel: Float32Array = new Float32Array(0);
  private saltHops = 0;
  private ringEmberMats: THREE.MeshStandardMaterial[] = [];
  private updateT = 0;
  private terrainStats = { verts: 0, tris: 0, minY: 0, maxY: 0, stepX: 0 };
  // ---- v13 场景道具 LOD ----
  /** InstancedMesh 近/远双模：l0 = 原几何、l1 = 聚类简化几何；按相机距离（nearDist，含 12% 迟滞）重分配实例矩阵 */
  private instLod: Array<{ name: string; l0: THREE.InstancedMesh; l1: THREE.InstancedMesh; mats: THREE.Matrix4[]; nearDist: number; n0: number; n1: number }> = [];
  /** 克隆体（残骸等）LOD1：l0 网格集 ↔ 简化克隆 l1（同一世界变换，按 dist 切换 visible） */
  private cloneLod: Array<{ name: string; anchor: THREE.Object3D; l0: THREE.Object3D[]; l1: THREE.Object3D; dist: number; isL1: boolean }> = [];
  private lodTimer = 0;
  private lodCam = new THREE.Vector3(1e9, 0, 0);
  /** LOD 统计（验收/调试） */
  readonly lodStats = { instNear: 0, instFar: 0, cloneL0: 0, cloneL1: 0, simplified: {} as Record<string, { l0: number; l1: number }> };

  constructor() {
    this.group.name = 'DesertLevel_ARS_RIFT';
    this.group.visible = false;
  }

  dispose(): void {
    // 关卡资源随页面生命周期存在，无需主动释放
  }

  async load(baseUrl: string, renderer: THREE.WebGLRenderer): Promise<void> {
    try {
      await this.build(baseUrl, renderer);
      this.ready = true;
    } catch (err) {
      this.loadError = (err as Error)?.message ?? String(err);
      throw err;
    }
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  private async build(baseUrl: string, renderer: THREE.WebGLRenderer): Promise<void> {
    const base = `${baseUrl}levels/desert/`.replace(/([^:]\/)\/+/g, '$1');
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const texLoader = new THREE.TextureLoader();
    const gltfLoader = new GLTFLoader();

    const loadTex = async (file: string, srgb: boolean): Promise<THREE.Texture> => {
      const t = await texLoader.loadAsync(`${base}${file}`);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      this.textures.push(t);
      return t;
    };
    const loadSet = async (key: string): Promise<TexSet> => {
      const [map, normalMap, orm] = await Promise.all([
        loadTex(`tex_${key}_basecolor.jpg`, true),
        loadTex(`tex_${key}_normal.jpg`, false),
        loadTex(`tex_${key}_orm.jpg`, false),
      ]);
      const aoMap = orm.clone();
      aoMap.channel = 0;
      aoMap.needsUpdate = true;
      return { map, normalMap, orm, aoMap };
    };

    const [sandSet, gravelSet, sandstoneSet, rustSet, rocksGltf, shardsGltf, wreckGltf, bushGltf, ringGltf] = await Promise.all([
      loadSet('sand'),
      loadSet('gravel'),
      loadSet('sandstone'),
      loadSet('rust'),
      gltfLoader.loadAsync(`${base}desert_rocks.glb`),
      gltfLoader.loadAsync(`${base}prism_shards.glb`),
      gltfLoader.loadAsync(`${base}cargo_wreck.glb`),
      gltfLoader.loadAsync(`${base}desert_bushes.glb`),
      gltfLoader.loadAsync(`${base}prism_ring.glb`),
    ]);

    // ---------------- 材质 ----------------
    const pbrStd = (
      set: TexSet,
      opts: Omit<THREE.MeshStandardMaterialParameters, 'normalScale'> & { normalScale?: number } = {}
    ): THREE.MeshStandardMaterial => {
      const { normalScale = 1.0, ...rest } = opts;
      const mat = new THREE.MeshStandardMaterial({
        map: set.map,
        normalMap: set.normalMap,
        roughnessMap: set.orm,
        metalnessMap: set.orm,
        aoMap: set.aoMap,
        roughness: 1.0,
        metalness: 1.0,
        aoMapIntensity: 0.9,
        ...rest,
      });
      mat.normalScale.set(normalScale, normalScale);
      return mat;
    };

    const sandMat = new THREE.MeshStandardMaterial({
      map: sandSet.map,
      // v15：去掉贴图自带法线（其纹理内部含 ~0.3 m 的高频波纹，正是“密集波纹地毯”的根源）；
      // 中近景细节改由解析风纹 + 2.4 m 细节法线层（uSandPert）承担，远处自然平滑。
      normalMap: null,
      roughnessMap: sandSet.orm,
      metalnessMap: sandSet.orm,
      aoMap: sandSet.aoMap,
      roughness: 1.0,
      metalness: 1.0,
      aoMapIntensity: 0.85,
      vertexColors: true,
      color: 0xe6c8a4,
      envMapIntensity: 0.35,
    });
    sandMat.normalScale.set(1.0, 1.0);
    // ---- 细沙着色器 v3（世界空间程序化 + 贴图混合）----
    // 问题背景：v6 近景“斑驳/粗砂”实为 36 m 宽砾石河床贴图在掠射角下的三重线性糊化（mip 最低级），
    // 已将河床收窄为 6–11 m 的干河谷；同时掠射角下贴图 normal 会被 mip 抹平成一片平整色块，
    // 因此沙面改由「解析式风纹」承担中近景细节：在着色器里按世界坐标解析求波脊高度与梯度，
    // 用 fwidth 做逐像素抗锯齿衰减（近处锐利、远处自然淡出），不依赖贴图 mip / 各向异性过滤：
    //   A 层 λ≈0.36 m 主风纹（迎风缓/背风陡，pow 1.35 非对称）+ 三重正弦域扭曲（脊线蜿蜒断续）
    //   B 层 λ≈1.32 m 次级风纹（斜交 22°），中距离可见，补足贴图 mip 糊化后的中景
    // 两层同时驱动：法线扰动（世界→视空间）、明暗着色（脊线风选细石英偏亮金、谷底细尘偏暗）、粗糙度微粒。
    // 另有贴图细节层（1.45 m 平铺细法线，uSandPert）+ 宏观色差 tint + 粗糙度波动。
    const sandUniforms = {
      uSandDetail: { value: sandSet.normalMap as THREE.Texture },
      uSandPert: { value: 0.10 },        // v15：细节法线扰动（细砂颗粒），配合 1.1 m 平铺
      uSandDetailScale: { value: 0.85 }, // 细节层世界频率（1/m，0.85 → 1.18 m 平铺，颗粒感而非波纹）
      uSandRipple: { value: 1.0 },       // 解析风纹总强度倍率（0 关闭）
    };
    (sandMat as unknown as { userData: Record<string, unknown> }).userData.sandUniforms = sandUniforms;
    sandMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSandDetail = sandUniforms.uSandDetail;
      shader.uniforms.uSandPert = sandUniforms.uSandPert;
      shader.uniforms.uSandDetailScale = sandUniforms.uSandDetailScale;
      shader.uniforms.uSandRipple = sandUniforms.uSandRipple;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSandWPos;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n  vSandWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vSandWPos;
uniform sampler2D uSandDetail;
uniform float uSandPert;
uniform float uSandDetailScale;
uniform float uSandRipple;
vec4 gSandA; // x=高度0..1  y=dH/dd  z=dH/dq  w=抗锯齿衰减
vec4 gSandB;

// 单层解析风纹：xz 世界坐标，dir 风向单位向量，k=2π/λ，seed 相位种子，f0/f1=衰减起止（米/像素）
vec4 sandWave(vec2 xz, vec2 dir, float k, float seed, float f0, float f1) {
  float d = dot(xz, dir);
  float q = dot(xz, vec2(-dir.y, dir.x));
  float a1 = q * 0.83 + seed;
  float a2 = d * 0.31 + q * 0.42 + seed * 2.1;
  float a3 = q * 2.55 + d * 0.75 + seed * 3.7;
  float W = sin(a1) * 1.35 + sin(a2) * 1.9 + sin(a3) * 0.42;
  float dWq = cos(a1) * 1.1205 + cos(a2) * 0.798 + cos(a3) * 1.071;
  float dWd = cos(a2) * 0.589 + cos(a3) * 0.315;
  float ph = k * d + W;
  float s = 0.5 + 0.5 * sin(ph);
  float h = pow(s, 1.35);
  float dh = 1.35 * pow(max(s, 0.0001), 0.35) * 0.5 * cos(ph);
  float att = 1.0 - smoothstep(f0, f1, fwidth(d));
  return vec4(h, dh * (k + dWd), dh * dWq, att);
}

// 细砂颗粒噪声（值噪声，两级）：0.3 m 砂粒 + 1.1 m 斑驳，远处按 fwidth 自动收敛避免闪烁
float sandHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float sandNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(sandHash(i), sandHash(i + vec2(1.0, 0.0)), u.x),
             mix(sandHash(i + vec2(0.0, 1.0)), sandHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
  {
    vec3 swp = vSandWPos;
    // ---- 解析风纹 ----
    // v15：风纹尺度写实化 —— 旧版 λ0.36 m / 1.32 m 在 2048² 沙面上过度密集（远看像细网格/噪点）；
    // 真实沙漠风纹主波长 2–8 m、脊高 3–8 cm，因此改为 A 层 λ≈2.6 m、B 层 λ≈7.4 m，并把坡度扰动调柔。
    gSandA = sandWave(swp.xz, vec2(0.978, 0.208), 2.42, 0.0, 0.05, 0.14);   // λ≈2.6 m 主风纹
    gSandB = sandWave(swp.xz, vec2(0.927, -0.375), 0.85, 2.3, 0.12, 0.34);  // λ≈7.4 m 次级沙垄，斜交 21.6°
    float rA = (gSandA.x - 0.5) * gSandA.w;
    float rB = (gSandB.x - 0.5) * gSandB.w;
    // 风纹明暗：脊线（风选细石英砂）偏亮暖金，谷底偏暗；谷底再略带红褐细尘
    diffuseColor.rgb *= 1.0 + rA * uSandRipple * 0.030 + rB * uSandRipple * 0.022;
    float trough = clamp(-(rA * 0.8 + rB) * 1.1, 0.0, 1.0);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.958, 0.936, 0.912), trough);
    // ---- v15 细砂颗粒 / 砾石斑点（近景质感的关键：没有颗粒的沙面必然像塑料）----
    {
      float gAtt = 1.0 - smoothstep(0.35, 1.15, fwidth(swp.x * 3.1));
      float n1 = sandNoise(swp.xz * 3.1);              // ≈0.32 m 砂粒
      float n2 = sandNoise(swp.xz * 0.78 + 17.0);      // ≈1.28 m 斑驳
      float n3 = sandNoise(swp.xz * 9.4 + 43.0);       // ≈0.11 m 细颗粒
      diffuseColor.rgb *= 1.0 + ((n1 - 0.5) * 0.085 + (n3 - 0.5) * 0.05) * gAtt + (n2 - 0.5) * 0.07;
      float grav = smoothstep(0.70, 0.90, sandNoise(swp.xz * 5.2 + 61.0)) * gAtt;
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.78, 0.714, 0.636), grav * 0.6);
    }
    // ---- 宏观色差（波长 20–130 m，打破平铺重复）----
    float m1 = sin(swp.x * 0.023 + sin(swp.z * 0.011) * 1.6 + 0.4) * (0.5 + 0.5 * cos(swp.z * 0.017 - swp.x * 0.006 + 1.2));
    float m2 = sin(swp.x * 0.083 - swp.z * 0.061 + 2.1) * 0.5 + 0.5;
    vec3 tint = mix(vec3(0.940, 0.900, 0.860), vec3(1.040, 1.008, 0.958), smoothstep(-0.55, 0.7, m1));
    tint *= mix(0.970, 1.028, m2);
    diffuseColor.rgb *= tint;
  }`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
  {
    float sr = sin(vSandWPos.x * 0.083 - vSandWPos.z * 0.061 + 2.1) * 0.5 + 0.5;
    // 风纹脊线细石英略光滑（微闪），谷底略粗糙；整体钳制在 0.84–1.0 保持哑光沙面
    float rip = (gSandA.x - 0.5) * gSandA.w * 0.7 + (gSandB.x - 0.5) * gSandB.w * 0.5;
    roughnessFactor = clamp(roughnessFactor + (sr - 0.5) * 0.045 - rip * 0.07 * uSandRipple, 0.84, 1.0);
  }`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
  {
    vec3 swp2 = vSandWPos;
    // 贴图细节层（1.45 m 平铺，旋转 16°）
    vec2 duv = vec2(swp2.x * 0.66 + swp2.z * 0.19, -swp2.x * 0.19 + swp2.z * 0.66) * uSandDetailScale;
    vec2 dn = texture2D(uSandDetail, duv).xy * 2.0 - 1.0;
    vec3 pert = vec3(dn.x * 0.66 - dn.y * 0.19, 0.0, dn.x * 0.19 + dn.y * 0.66) * uSandPert;
    // 解析风纹 A 层（λ≈2.6 m）与 B 层（λ≈7.4 m）的坡度 → 世界空间法线扰动：n = normalize(-dh/dx, 1, -dh/dz)
    vec2 dA = vec2(0.978, 0.208);
    float gAx = (gSandA.y * dA.x - gSandA.z * dA.y) * 0.013 * gSandA.w;
    float gAz = (gSandA.y * dA.y + gSandA.z * dA.x) * 0.013 * gSandA.w;
    vec2 dB = vec2(0.927, -0.375);
    float gBx = (gSandB.y * dB.x - gSandB.z * dB.y) * 0.016 * gSandB.w;
    float gBz = (gSandB.y * dB.y + gSandB.z * dB.x) * 0.016 * gSandB.w;
    pert.x -= (gAx + gBx) * uSandRipple;
    pert.z -= (gAz + gBz) * uSandRipple;
    vec3 snW = normalize((vec4(normal, 0.0) * viewMatrix).xyz + pert);
    normal = normalize((viewMatrix * vec4(snW, 0.0)).xyz);
  }`
        );
    };
    sandMat.customProgramCacheKey = () => 'ark9-sand-finesand-v5';

    const gravelMat = pbrStd(gravelSet, {
      normalScale: 1.25,
      vertexColors: true,
      transparent: true,
      opacity: 0.88, // 略透出底层沙色，让干河谷与周围细沙自然融合（不再是深灰“公路”）
      color: 0xead2b4, // 暖沙色调淡灰色砾石，与金色沙面同色系
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      envMapIntensity: 0.3,
    });

    const sandstoneRockMat = pbrStd(sandstoneSet, { normalScale: 1.1, color: 0xeedcc4, envMapIntensity: 0.24 });
    const mesaMats: Record<string, THREE.MeshStandardMaterial> = {
      MesaSandstone_Light: pbrStd(sandstoneSet, { normalScale: 1.1, color: 0xdcae80, envMapIntensity: 0.18 }),
      MesaSandstone_Mid: pbrStd(sandstoneSet, { normalScale: 1.1, color: 0xb9845a, envMapIntensity: 0.18 }),
      MesaSandstone_Rust: pbrStd(sandstoneSet, { normalScale: 1.1, color: 0x8c5c3f, envMapIntensity: 0.18 }),
    };

    const rustStd = (color: number, env: number, normalScale: number): THREE.MeshStandardMaterial =>
      pbrStd(rustSet, { color, envMapIntensity: env, normalScale });
    const wreckMats: Record<string, THREE.Material> = {
      WreckPaint: rustStd(0xe6dac4, 0.62, 0.95),
      WreckMetal: rustStd(0xb29c86, 0.9, 0.95),
      WreckStripe: rustStd(0xea7628, 0.66, 0.85),
      WreckDark: rustStd(0x7a7068, 0.55, 0.95),
    };

    const obsidianMat = new THREE.MeshPhysicalMaterial({
      name: 'PrismObsidian_PBR',
      color: 0x070a12,
      metalness: 0.34,
      roughness: 0.3,
      clearcoat: 0.5,
      clearcoatRoughness: 0.28,
      envMapIntensity: 1.25,
      flatShading: true,
    });
    this.emberMat = new THREE.MeshStandardMaterial({
      name: 'PrismEmber_PBR',
      color: 0x2a0d02,
      emissive: new THREE.Color(0xff520c),
      emissiveIntensity: 1.35,
      roughness: 0.35,
      metalness: 0.0,
      envMapIntensity: 0.4,
      flatShading: true,
    });
    this.emberDebrisMat = this.emberMat.clone();
    this.emberDebrisMat.emissiveIntensity = 1.0;

    const replaceByMap = (root: THREE.Object3D, map: Record<string, THREE.Material>): void => {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const apply = (m: THREE.Material): THREE.Material => {
          const nm = m?.name ?? '';
          const repl = map[nm];
          if (repl) return repl;
          if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            const std = m as THREE.MeshStandardMaterial;
            if (nm === 'RiftRingMetal') {
              std.metalness = 0.78;
              std.roughness = 0.52;
              std.envMapIntensity = 0.9;
            } else if (nm === 'RiftRingAccent') {
              std.roughness = 0.68;
              std.envMapIntensity = 0.6;
            } else if (nm === 'RiftRingEmber') {
              std.emissive = new THREE.Color(0xff520c);
              std.emissiveIntensity = 1.6;
              std.fog = false;
              this.ringEmberMats.push(std);
            } else if (nm === 'DeadBushWood') {
              std.color = new THREE.Color(0x6e543c);
              std.roughness = 0.96;
              std.envMapIntensity = 0.15;
            }
          }
          return m;
        };
        if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(apply);
        else if (mesh.material) mesh.material = apply(mesh.material);
      });
    };

    // ---------------- 地形（自适应网格：核心战斗区 6 m 高密，远景逐级放粗，总跨度 3600 m）----------------
    // 旧网格 24 m/格无法解析 35–180 m 波长的沙丘；改为非均匀坐标轴的规则网格：
    //   v12（地图 ×5）：X：0–260 m 步长 8 → 260–620 步长 12 → 620–1200 步长 20 → 1200–2000 步长 34 → 2000–4200 步长 80
    //                  Z：-4200→-1400 步长 90 → -1400→-640 步长 20 → -640→760 步长 8（出生点与主战区）→ 760→1500 步长 10 → 1500→2600 步长 28 → 2600→4200 步长 70
    //   顶点数 289×380 ≈ 11 万（v11 为 181×256 ≈ 4.6 万），三角形约 21.9 万，仍为单次静态网格、不参与每帧更新
    const xs: number[] = [];
    {
      const half: number[] = [];
      let x = 0;
      const pushTo = (to: number, step: number): void => {
        while (x < to - 1e-6) { x = Math.min(to, x + step); half.push(x); }
      };
      pushTo(260, 8); pushTo(620, 12); pushTo(1200, 20); pushTo(2000, 34); pushTo(4200, 80);
      for (let i = half.length - 1; i >= 0; i--) xs.push(-half[i]);
      xs.push(0);
      for (const v of half) xs.push(v);
    }
    const zs: number[] = [];
    {
      let z = -4200;
      zs.push(z);
      const pushTo = (to: number, step: number): void => {
        while (z < to - 1e-6) { z = Math.min(to, z + step); zs.push(z); }
      };
      pushTo(-1400, 90); pushTo(-640, 20); pushTo(760, 8); pushTo(1500, 10); pushTo(2600, 28); pushTo(4200, 70);
    }
    const TNX = xs.length, TNZ = zs.length;
    const terrainGeo = new THREE.BufferGeometry();
    {
      const vcount = TNX * TNZ;
      const positions = new Float32Array(vcount * 3);
      const uvs = new Float32Array(vcount * 2);
      const colors = new Float32Array(vcount * 3);
      let vi = 0;
      for (let iz = 0; iz < TNZ; iz++) {
        const z = zs[iz];
        for (let ix = 0; ix < TNX; ix++) {
          const x = xs[ix];
          const h = desertHeight(x, z);
          // 坡度（数值梯度，4 m 基线）
          const gx = (desertHeight(x + 2, z) - desertHeight(x - 2, z)) * 0.25;
          const gz = (desertHeight(x, z + 2) - desertHeight(x, z - 2)) * 0.25;
          const steep = smoothstep(0.035, 0.16, Math.hypot(gx, gz));
          positions[vi * 3] = x;
          positions[vi * 3 + 1] = h;
          positions[vi * 3 + 2] = z;
          // 世界空间 UV：6 m 平铺一次（2048² 贴图 → 每纹素约 3 mm）
          uvs[vi * 2] = x / 6.0;
          uvs[vi * 2 + 1] = z / 6.0;
          // 顶点色：沙脊偏亮偏金，洼地偏深赭；较陡的沙丘背风/迎风面偏红褐；大尺度色斑
          const n1 = Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.009 - 0.4);
          const n2 = Math.sin(x * 0.031 - z * 0.024 + 2.2);
          const crest = smoothstep(0.3, 3.4, h);
          const r = 0.965 + n1 * 0.05 + n2 * 0.028 + crest * 0.085 - steep * 0.02;
          const g = 0.955 + n1 * 0.045 + n2 * 0.026 + crest * 0.055 - steep * 0.06;
          const b = 0.935 + n1 * 0.04 + n2 * 0.02 + crest * 0.012 - steep * 0.08;
          colors[vi * 3] = r;
          colors[vi * 3 + 1] = g;
          colors[vi * 3 + 2] = b;
          vi++;
        }
      }
      const indices = new Uint32Array((TNX - 1) * (TNZ - 1) * 6);
      let ii = 0;
      for (let iz = 0; iz < TNZ - 1; iz++) {
        for (let ix = 0; ix < TNX - 1; ix++) {
          const a = iz * TNX + ix, b = a + 1, c = a + TNX, d = c + 1;
          indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
          indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
        }
      }
      terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      terrainGeo.setIndex(new THREE.BufferAttribute(indices, 1));
      terrainGeo.computeVertexNormals();
      terrainGeo.computeBoundingSphere();
      terrainGeo.computeBoundingBox();
      let minY = Infinity, maxY = -Infinity;
      for (let i = 1; i < positions.length; i += 3) {
        if (positions[i] < minY) minY = positions[i];
        if (positions[i] > maxY) maxY = positions[i];
      }
      this.terrainStats = { verts: vcount, tris: indices.length / 3, minY, maxY, stepX: 8 };
    }
    const terrain = new THREE.Mesh(terrainGeo, sandMat);
    terrain.receiveShadow = true;
    // 注意：地形不投射阴影（仅接收车体/道具投影）。若地形投射，108 m 阴影相机 2048² 贴图（≈10.5 cm/纹素）
    // 在 13.7° 低太阳角下会对沙丘自身产生严重 shadow acne（近景出现 10 cm 级斑驳网格）；沙丘明暗由 N·L 法线着色承担。
    terrain.castShadow = false;
    terrain.name = 'DesertTerrain';
    this.group.add(terrain);

    const farPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(24000, 24000),
      new THREE.MeshStandardMaterial({ color: 0xc58f5a, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.2 })
    );
    farPlane.rotation.x = -Math.PI / 2;
    farPlane.position.y = -7.6; // 必须低于沙丘地形最低点（约 −6.5 m），否则平地会从洼地中穿出
    farPlane.name = 'DesertFarGround';
    this.group.add(farPlane);

    // 干涸砾石河床通道（窄干河谷，RGBA 顶点色做边缘羽化；含两道车辙；贴合沙丘起伏 + 浅谷下切）
    {
      // v12：河床随地图 ×5 延长（z = −715 … +1767，步长仍 2 m）
      const z0 = -320 * MAP_SCALE, z1 = 790 * MAP_SCALE, dz = 2.0;
      const steps = Math.round((z1 - z0) / dz);
      const colsT = [-1, -0.95, -0.88, -0.8, -0.71, -0.61, -0.5, -0.38, -0.25, -0.12, 0, 0.12, 0.25, 0.38, 0.5, 0.61, 0.71, 0.8, 0.88, 0.95, 1];
      const nCols = colsT.length;
      const pos: number[] = [];
      const uv: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const z = z0 + i * dz;
        const cx = riverCenter(z);
        const hw = riverHalfWidth(z);
        for (let j = 0; j < nCols; j++) {
          const t = colsT[j];
          const vx = cx + t * hw;
          // 贴合地形高度 + 微小抬升（略高于沙面，避免与地形三角面穿插闪烁）
          const edgeLift = 0.085 + 0.012 * Math.sin(z * 0.05 + t * 3.0);
          pos.push(vx, desertHeight(vx, z) + edgeLift, z);
          uv.push(0.5 + t * 0.46, z / 24.0);
          const a = 1 - smoothstep(0.60, 1.0, Math.abs(t));
          const shade = 0.94 + 0.06 * Math.sin(z * 0.04 + t * 5.0);
          col.push(shade, shade, shade, a);
        }
      }
      for (let i = 0; i < steps; i++) {
        for (let j = 0; j < nCols - 1; j++) {
          const a = i * nCols + j, b = a + 1, c = a + nCols, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
      g.setIndex(idx);
      g.computeVertexNormals();
      const river = new THREE.Mesh(g, gravelMat);
      river.receiveShadow = true;
      river.renderOrder = 1;
      river.name = 'GravelRiverbed';
      this.group.add(river);
    }

    // ---------------- 道具：棱镜晶柱 ----------------
    const shardNames: Record<string, string> = { A: 'PrismShard_A', B: 'PrismShard_B', C: 'PrismShard_C' };
    const shardTop: Record<string, number> = { A: 18.4, B: 11.9, C: 7.1 };
    // 注意：车后视角看向 +Z 时，屏幕左侧为 +X（因此棱镜区放 +X，残骸带放 −X）
    // v12：坐标先按 v11 原尺度书写，再统一 × MAP_SCALE 外扩；并追加 6 根外圈晶柱，让 5× 战场的大纵深里仍有棱镜地貌
    const shardPlacements: Placement[] = ([
      { name: 'A', x: 33, z: 88, s: 1.38, yaw: 0.5, rx: -0.05, rz: 0.07 },
      { name: 'B', x: 45, z: 112, s: 1.45, yaw: 2.1, rx: 0.07, rz: -0.09 },
      { name: 'A', x: 60, z: 146, s: 1.08, yaw: 1.7, rx: 0.04, rz: 0.09 },
      { name: 'B', x: 82, z: 184, s: 1.55, yaw: 0.3, rx: -0.08, rz: -0.05 },
      { name: 'C', x: 28, z: 70, s: 1.2, yaw: 2.4, rx: 0.06, rz: -0.1 },
      { name: 'C', x: 41, z: 124, s: 1.05, yaw: 1.2, rx: -0.09, rz: 0.07 },
      { name: 'C', x: 70, z: 160, s: 1.35, yaw: 2.9, rx: 0.05, rz: 0.1 },
      { name: 'C', x: 96, z: 128, s: 1.6, yaw: 0.9, rx: 0.1, rz: 0.12 },
      { name: 'A', x: 54, z: 200, s: 0.86, yaw: 0.9, rx: -0.06, rz: 0.04 },
      { name: 'B', x: 108, z: 204, s: 1.15, yaw: 1.5, rx: 0.06, rz: -0.06 },
      { name: 'C', x: 24, z: 102, s: 0.9, yaw: 0.2, rx: 0.08, rz: 0.05 },
      { name: 'B', x: 36, z: 166, s: 0.95, yaw: 2.6, rx: -0.04, rz: 0.1 },
      // —— 追加：外圈棱镜坠落带（原尺度坐标）——
      { name: 'A', x: 132, z: 262, s: 1.5, yaw: 1.1, rx: -0.06, rz: 0.08 },
      { name: 'B', x: 158, z: 318, s: 1.3, yaw: 2.5, rx: 0.05, rz: -0.07 },
      { name: 'C', x: 118, z: 352, s: 1.15, yaw: 0.6, rx: 0.07, rz: 0.06 },
      { name: 'A', x: 176, z: 226, s: 1.02, yaw: 2.0, rx: -0.04, rz: -0.09 },
      { name: 'C', x: 148, z: 416, s: 1.3, yaw: 1.4, rx: 0.09, rz: 0.04 },
      { name: 'B', x: 196, z: 372, s: 0.92, yaw: 0.15, rx: -0.07, rz: 0.05 },
    ] as Placement[]).map((p) => ({ ...p, x: p.x * MAP_SCALE, z: p.z * MAP_SCALE }));
    const shardMatMap: Record<string, THREE.Material> = { PrismObsidian: obsidianMat, PrismEmber: this.emberMat };
    // 晶柱实测外形（prism_shards.glb）：高 H，底半径 r0 → 顶半径 r1；碰撞体用沿晶柱脊线的球链近似（12 球，随倾角旋转）
    const SHARD_SHAPE: Record<string, { h: number; r0: number; r1: number }> = {
      A: { h: 18.38, r0: 2.32, r1: 1.05 },
      B: { h: 11.90, r0: 2.95, r1: 1.42 },
      C: { h: 7.14, r0: 1.76, r1: 1.02 },
    };
    const CHAIN_N = 12;
    const _eu = new THREE.Euler();
    const _sv = new THREE.Vector3();
    for (const p of shardPlacements) {
      const src = shardsGltf.scene.getObjectByName(shardNames[p.name]);
      if (!src) continue;
      const obj = src.clone(true);
      replaceByMap(obj, shardMatMap);
      obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const isEmber = (mesh.material as THREE.Material)?.name === 'PrismEmber_PBR';
        mesh.castShadow = !isEmber;
        mesh.receiveShadow = false;
      });
      const baseY = desertHeight(p.x, p.z) + (p.y ?? -0.35 * p.s);
      obj.position.set(p.x, baseY, p.z);
      obj.scale.setScalar(p.s);
      obj.rotation.order = 'YXZ';
      obj.rotation.set(p.rx ?? 0, p.yaw, p.rz ?? 0);
      this.group.add(obj);
      // —— 遮挡体：晶柱脊线球链（随 rx/rz 倾斜 + yaw 旋转 + 缩放） ——
      const sh = SHARD_SHAPE[p.name];
      _eu.set(p.rx ?? 0, p.yaw, p.rz ?? 0, 'YXZ');
      const pts: number[] = [];
      for (let k = 0; k < CHAIN_N; k++) {
        const f = 0.03 + 0.94 * (k / (CHAIN_N - 1));
        const rr = (sh.r0 + (sh.r1 - sh.r0) * f) * 1.06 * p.s;
        _sv.set(0, f * sh.h, 0).applyEuler(_eu).multiplyScalar(p.s);
        pts.push(p.x + _sv.x, baseY + _sv.y, p.z + _sv.z, rr);
      }
      this.colliders.push(makeChain('shard', pts));
    }

    // 棱镜碎屑（黑曜 + 发光两种实例化网格）
    {
      const rng = mulberry(0x9e3779b1);
      const debrisMatrices: THREE.Matrix4[] = [];
      const clusters = ([
        [34, 92], [46, 114], [62, 148], [82, 184], [28, 72], [70, 160], [96, 130],
        [132, 262], [158, 318], [118, 352], [176, 226], [148, 416], [196, 372],
      ] as Array<[number, number]>).map(([x, z]) => [x * MAP_SCALE, z * MAP_SCALE] as [number, number]);
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const eu = new THREE.Euler();
      const v = new THREE.Vector3();
      const sc = new THREE.Vector3();
      for (let i = 0; i < 72; i++) {
        const c = clusters[i % clusters.length];
        const a = rng() * Math.PI * 2;
        const r = 2 + rng() * 11;
        const s = 0.25 + rng() * rng() * 1.15;
        const vx = c[0] + Math.cos(a) * r;
        const vz = c[1] + Math.sin(a) * r;
        v.set(vx, desertHeight(vx, vz) + s * 0.32 - 0.06, vz);
        eu.set(rng() * 0.8, rng() * Math.PI * 2, rng() * 0.8);
        q.setFromEuler(eu);
        sc.set(s * (0.7 + rng() * 0.6), s * (0.8 + rng() * 1.2), s * (0.7 + rng() * 0.6));
        debrisMatrices.push(m4.compose(v, q, sc).clone());
      }
      const obsGeom = new THREE.DodecahedronGeometry(0.85, 0);
      const obsDebris = new THREE.InstancedMesh(obsGeom, obsidianMat, debrisMatrices.length);
      debrisMatrices.forEach((mat, i) => obsDebris.setMatrixAt(i, mat));
      obsDebris.instanceMatrix.needsUpdate = true;
      obsDebris.name = 'PrismDebrisObsidian';
      this.group.add(obsDebris);

      const emberGeom = new THREE.OctahedronGeometry(0.42, 0);
      const emberN = 30;
      const emberDebris = new THREE.InstancedMesh(emberGeom, this.emberDebrisMat, emberN);
      for (let i = 0; i < emberN; i++) {
        const c = clusters[i % clusters.length];
        const a = rng() * Math.PI * 2;
        const r = 1.5 + rng() * 8;
        const s = 0.35 + rng() * 0.8;
        const vx = c[0] + Math.cos(a) * r;
        const vz = c[1] + Math.sin(a) * r;
        v.set(vx, desertHeight(vx, vz) + s * 0.28, vz);
        eu.set(rng() * 0.6, rng() * 6.28, rng() * 0.6);
        q.setFromEuler(eu);
        sc.set(s, s * (1 + rng()), s);
        emberDebris.setMatrixAt(i, m4.compose(v, q, sc));
      }
      emberDebris.instanceMatrix.needsUpdate = true;
      emberDebris.name = 'PrismDebrisEmber';
      this.group.add(emberDebris);
    }

    // 棱镜地面光晕（加法混合 Sprite，配合 Bloom 形成琥珀透光氛围）
    {
      const glowTex = makeGlowTexture();
      const glows: Array<{ x: number; y: number; z: number; sx: number; sy: number; op: number }> = ([
        { x: 36, y: 3.0, z: 94, sx: 17, sy: 10, op: 0.17 },
        { x: 50, y: 2.2, z: 124, sx: 13, sy: 7, op: 0.12 },
        { x: 78, y: 2.8, z: 172, sx: 20, sy: 11, op: 0.14 },
        { x: 30, y: 1.5, z: 76, sx: 8, sy: 4.5, op: 0.14 },
        { x: 134, y: 2.8, z: 264, sx: 18, sy: 10, op: 0.14 },
        { x: 160, y: 2.6, z: 322, sx: 16, sy: 9, op: 0.12 },
        { x: 120, y: 2.0, z: 356, sx: 12, sy: 7, op: 0.12 },
      ] as Array<{ x: number; y: number; z: number; sx: number; sy: number; op: number }>).map((g) => ({ ...g, x: g.x * MAP_SCALE, z: g.z * MAP_SCALE }));
      glows.forEach((g, i) => {
        const mat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff8a3a,
          transparent: true,
          opacity: g.op,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        });
        const sp = new THREE.Sprite(mat);
        sp.position.set(g.x, desertHeight(g.x, g.z) + g.y, g.z);
        sp.scale.set(g.sx, g.sy, 1);
        sp.renderOrder = 3;
        sp.name = `PrismGlow_${i}`;
        this.group.add(sp);
        this.glowSprites.push({ sprite: sp, base: g.op, phase: i * 1.7 });
      });
    }

    // ---------------- 道具：货运舱残骸 ----------------
    const wreckNames: Record<string, string> = { A: 'CargoWreck_A', B: 'CargoWreck_B' };
    const wreckPlacements: Placement[] = ([
      { name: 'A', x: -36, z: 118, s: 1.5, yaw: 0.48, rx: 0.12, rz: 0.08, y: -0.5 },
      { name: 'B', x: -58, z: 152, s: 1.7, yaw: -0.95, rx: -0.10, rz: 0.22, y: -0.45 },
      { name: 'A', x: -92, z: 206, s: 1.85, yaw: -2.3, rx: 0.16, rz: 0.14, y: -1.0 },
      { name: 'B', x: -40, z: 78, s: 1.2, yaw: 1.15, rx: -0.12, rz: 0.24, y: -0.35 },
      { name: 'B', x: -118, z: 158, s: 1.35, yaw: 2.8, rx: 0.08, rz: -0.16, y: -0.55 },
      { name: 'A', x: -76, z: 104, s: 1.15, yaw: 1.9, rx: -0.10, rz: -0.12, y: -0.5 },
      // —— 追加：外圈残骸带（原尺度坐标）——
      { name: 'A', x: -148, z: 292, s: 1.6, yaw: 0.9, rx: 0.1, rz: -0.14, y: -0.6 },
      { name: 'B', x: -184, z: 218, s: 1.4, yaw: -1.7, rx: -0.08, rz: 0.16, y: -0.4 },
      { name: 'A', x: -126, z: 376, s: 1.75, yaw: 2.4, rx: 0.14, rz: 0.1, y: -0.8 },
    ] as Placement[]).map((p) => ({ ...p, x: p.x * MAP_SCALE, z: p.z * MAP_SCALE }));
    // 残骸实测外形（cargo_wreck.glb）：本地中心 / 半尺寸
    const WRECK_SHAPE: Record<string, { cx: number; cy: number; cz: number; hx: number; hy: number; hz: number }> = {
      A: { cx: 1.02, cy: 2.47, cz: 0.87, hx: 6.9, hy: 2.62, hz: 3.12 },
      B: { cx: 0.80, cy: 2.06, cz: 0.46, hx: 4.72, hy: 2.18, hz: 3.18 },
    };
    for (const p of wreckPlacements) {
      const src = wreckGltf.scene.getObjectByName(wreckNames[p.name]);
      if (!src) continue;
      const obj = src.clone(true);
      replaceByMap(obj, wreckMats);
      obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      });
      const wBaseY = desertHeight(p.x, p.z) + (p.y ?? -0.3);
      obj.position.set(p.x, wBaseY, p.z);
      obj.scale.setScalar(p.s);
      obj.rotation.order = 'YXZ';
      obj.rotation.set(p.rx ?? 0, p.yaw, p.rz ?? 0);
      this.group.add(obj);
      // v13 LOD：残骸（单件 ~2964 三角形）>520 m 切换为顶点聚类简化克隆（≥670 三角形）
      this.addCloneLod('wreck', obj, WRECK_LOD_CELL, WRECK_LOD_DIST);
      // —— 遮挡体：偏航 OBB（忽略 ≤0.24 rad 的横滚/俯仰，hy 已补偿） ——
      const ws = WRECK_SHAPE[p.name];
      const wc = Math.cos(p.yaw), ws_ = Math.sin(p.yaw);
      const wcx = p.x + (ws.cx * wc + ws.cz * ws_) * p.s;
      const wcz = p.z + (-ws.cx * ws_ + ws.cz * wc) * p.s;
      const wcy = wBaseY + ws.cy * p.s;
      this.colliders.push(makeBox('wreck', wcx, wcy, wcz, ws.hx * p.s, ws.hy * p.s, ws.hz * p.s, p.yaw));
    }

    // ---------------- 道具：岩石 / 枯灌木（近景实例化）----------------
    // v15：删除远景平顶台地/山体（Mesa_A/B/C）—— 沙漠不再有凸起的岩石山，远景完全交给地形高度场里的
    // 大尺度风成沙丘（见 desertHeight 的 30–60 m 外圈沙丘）。这样既不遮挡视线，也消除「远山无碰撞」的问题。

    // 岩石 InstancedMesh（三种几何）
    const rockGeos: THREE.BufferGeometry[] = [];
    for (const nm of ['Rock_A', 'Rock_B', 'Rock_C']) {
      const node = rocksGltf.scene.getObjectByName(nm);
      let geo: THREE.BufferGeometry | null = null;
      node?.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!geo && mesh.isMesh) geo = mesh.geometry;
      });
      if (geo) rockGeos.push(geo);
    }
    // 岩石实测外形（desert_rocks.glb）：本地中心 / 半尺寸（碰撞体为内接椭球，0.94 收缩补偿椭球与棱角的差异）
    const ROCK_SHAPE: Array<{ cx: number; cy: number; cz: number; rx: number; ry: number; rz: number }> = [
      { cx: 0.17, cy: 0.70, cz: 0.01, rx: 1.40, ry: 0.72, rz: 0.93 },
      { cx: 0.08, cy: 0.56, cz: -0.115, rx: 1.16, ry: 0.58, rz: 1.45 },
      { cx: 0.245, cy: 0.96, cz: 0.045, rx: 2.47, ry: 0.96, rz: 1.77 },
    ];
    {
      const rng = mulberry(0x51ed270b);
      const lists: THREE.Matrix4[][] = [[], [], []];
      const pebbles: THREE.Matrix4[] = [];
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const eu = new THREE.Euler();
      const v = new THREE.Vector3();
      const s3 = new THREE.Vector3();
      let tries = 0;
      // v12：面积 ×5 → 岩石 130→230（分布范围按 MAP_SCALE 外扩）
      while (lists[0].length + lists[1].length + lists[2].length < 230 && tries++ < 1800) {
        const z = (-260 + rng() * 960) * MAP_SCALE;
        const x = (rng() > 0.5 ? 1 : -1) * (26 + Math.pow(rng(), 1.35) * 430) * MAP_SCALE;
        const cx = riverCenter(z);
        const hw = riverHalfWidth(z) + 8;
        if (Math.abs(x - cx) < hw) continue;
        if (Math.hypot(x, z) < 16 * MAP_SCALE) continue;
        // 避开晶柱区（屏幕左，+X）与残骸带（屏幕右，−X）—— 分区矩形按 MAP_SCALE 外扩
        if (x > 20 * MAP_SCALE && x < 140 * MAP_SCALE && z > 52 * MAP_SCALE && z < 222 * MAP_SCALE) continue;
        if (x < -22 * MAP_SCALE && x > -140 * MAP_SCALE && z > 58 * MAP_SCALE && z < 226 * MAP_SCALE) continue;
        // 外圈晶柱 / 残骸 / 台地避开（追加道具的原尺度包围盒）
        if (x > 110 * MAP_SCALE && x < 205 * MAP_SCALE && z > 215 * MAP_SCALE && z < 430 * MAP_SCALE) continue;
        if (x < -115 * MAP_SCALE && x > -195 * MAP_SCALE && z > 205 * MAP_SCALE && z < 390 * MAP_SCALE) continue;
        const h = desertHeight(x, z);
        // 大岩石分布更远
        const farBias = Math.abs(x) > 120 * MAP_SCALE ? 1 : 0.65;
        const s = (0.35 + Math.pow(rng(), 2.1) * 2.6) * farBias;
        const kind = rng() < 0.42 ? 0 : rng() < 0.6 ? 1 : 2;
        v.set(x, h - 0.08 * s, z);
        eu.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
        q.setFromEuler(eu);
        s3.set(s * (0.85 + rng() * 0.35), s * (0.8 + rng() * 0.4), s * (0.85 + rng() * 0.35));
        lists[kind].push(m4.compose(v, q, s3).clone());
        // —— 遮挡体：偏航椭球（与实例同一位置 / 偏航 / 三轴缩放） ——
        const rs = ROCK_SHAPE[kind];
        const rc = Math.cos(eu.y), rs_ = Math.sin(eu.y);
        const rcx = x + (rs.cx * rc + rs.cz * rs_) * s3.x;
        const rcz = z + (-rs.cx * rs_ + rs.cz * rc) * s3.z;
        this.colliders.push(
          makeEllipsoid('rock', rcx, v.y + rs.cy * s3.y, rcz, rs.rx * s3.x * 0.94, rs.ry * s3.y * 0.96, rs.rz * s3.z * 0.94, eu.y)
        );
      }
      // 近景碎石（v12：240→420，范围 × MAP_SCALE）
      for (let i = 0; i < 420; i++) {
        const z = (-40 + rng() * 620) * MAP_SCALE;
        const x = (rng() > 0.5 ? 1 : -1) * (8 + Math.pow(rng(), 1.2) * 200) * MAP_SCALE;
        const s = 0.06 + Math.pow(rng(), 2.0) * 0.34;
        v.set(x, desertHeight(x, z) + s * 0.12, z);
        eu.set(rng() * 0.5, rng() * 6.28, rng() * 0.5);
        q.setFromEuler(eu);
        s3.set(s * (0.8 + rng() * 0.7), s * (0.55 + rng() * 0.5), s * (0.8 + rng() * 0.7));
        pebbles.push(m4.compose(v, q, s3).clone());
      }
      // v13 LOD：岩石近/远双模（<300 m 原始 320 三角形几何；远处用顶点聚类简化几何 ≥270 三角形），按相机距离在 update() 中节流重分配
      lists.forEach((mats, i) => {
        if (!rockGeos[i] || mats.length === 0) return;
        const farGeo = clusterSimplify(rockGeos[i], ROCK_LOD_CELL);
        this.lodStats.simplified[`rock_${i}`] = { l0: triCount(rockGeos[i]), l1: triCount(farGeo) };
        this.addInstLod(`DesertRocks_${i}`, rockGeos[i], farGeo, sandstoneRockMat, mats, ROCK_LOD_DIST, false, true);
      });
      if (rockGeos[0] && pebbles.length) {
        // 碎石（高 6–40 cm）：全程用简化几何（320 三角形 → ≥165），屏幕占比下不可分辨
        const pebGeo = clusterSimplify(rockGeos[0], PEBBLE_LOD_CELL);
        this.lodStats.simplified.pebble = { l0: triCount(rockGeos[0]), l1: triCount(pebGeo) };
        const inst = new THREE.InstancedMesh(pebGeo, sandstoneRockMat, pebbles.length);
        pebbles.forEach((m, k) => inst.setMatrixAt(k, m));
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = true;
        inst.name = 'DesertPebbles';
        inst.frustumCulled = false;
        this.group.add(inst);
      }
    }

    // 枯灌木 InstancedMesh
    const bushGeos: THREE.BufferGeometry[] = [];
    let bushMat: THREE.Material | null = null;
    for (const nm of ['Bush_A', 'Bush_B', 'Bush_C']) {
      const node = bushGltf.scene.getObjectByName(nm);
      let geo: THREE.BufferGeometry | null = null;
      node?.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          if (!geo) geo = mesh.geometry;
          if (!bushMat && mesh.material) bushMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        }
      });
      if (geo) bushGeos.push(geo);
    }
    if (bushMat) {
      replaceByMap(bushGltf.scene, { DeadBushWood: (bushMat as THREE.MeshStandardMaterial) });
    }
    {
      const rng = mulberry(0xbada55);
      const lists: THREE.Matrix4[][] = [[], [], []];
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const v = new THREE.Vector3();
      const s3 = new THREE.Vector3();
      let tries = 0, count = 0;
      // v12：枯灌木 150→260，范围 × MAP_SCALE
      while (count < 260 && tries++ < 2200) {
        const z = (-280 + rng() * 1000) * MAP_SCALE;
        const x = (rng() > 0.5 ? 1 : -1) * (20 + Math.pow(rng(), 1.25) * 460) * MAP_SCALE;
        const cx = riverCenter(z);
        if (Math.abs(x - cx) < riverHalfWidth(z) - 4) continue;
        if (Math.hypot(x, z) < 15 * MAP_SCALE) continue;
        if (x > 20 * MAP_SCALE && x < 140 * MAP_SCALE && z > 52 * MAP_SCALE && z < 222 * MAP_SCALE) continue;
        if (x < -22 * MAP_SCALE && x > -140 * MAP_SCALE && z > 58 * MAP_SCALE && z < 226 * MAP_SCALE) continue;
        const s = 0.65 + Math.pow(rng(), 1.6) * 1.25;
        const h = desertHeight(x, z);
        v.set(x, h - 0.04, z);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI * 2);
        s3.set(s, s * (0.8 + rng() * 0.5), s);
        lists[count % 3].push(m4.compose(v, q, s3).clone());
        count++;
      }
      // v13 LOD：枯灌木近/远双模（<170 m 原始 ~1850 三角形；远处用顶点聚类简化几何 ≥470 三角形）
      lists.forEach((mats, i) => {
        if (!bushGeos[i] || !bushMat || mats.length === 0) return;
        const farGeo = clusterSimplify(bushGeos[i], BUSH_LOD_CELL);
        this.lodStats.simplified[`bush_${i}`] = { l0: triCount(bushGeos[i]), l1: triCount(farGeo) };
        this.addInstLod(`DesertBushes_${i}`, bushGeos[i], farGeo, bushMat, mats, BUSH_LOD_DIST, false, false);
      });
    }

    // ---------------- 远景：断裂环轨 ----------------
    {
      const src = ringGltf.scene.getObjectByName('RiftRing');
      if (src) {
        const ring = src.clone(true);
        replaceByMap(ring, {});
        // v12：环轨随地图外推（位置 × MAP_SCALE、尺度同比放大以保持同一视张角）
        const RING_X = -150 * MAP_SCALE, RING_Z = 1140 * MAP_SCALE, RING_S = 1.45 * MAP_SCALE;
        const ringY = desertHeight(RING_X, RING_Z) + 6;
        ring.position.set(RING_X, ringY, RING_Z);
        ring.scale.setScalar(RING_S);
        ring.rotation.y = 0.2;
        ring.name = 'RiftRingWreck';
        this.group.add(ring);
        // —— 遮挡体：竖直圆环（R=124 主半径 / tube=18 管半径，本地单位；随放置缩放 RING_S 与偏航 0.2） ——
        const rc = Math.cos(0.2), rs_ = Math.sin(0.2);
        const rcx = RING_X + (-11.7 * rc + 0.8 * rs_) * RING_S;
        const rcz = RING_Z + (11.7 * rs_ + 0.8 * rc) * RING_S;
        this.colliders.push(makeTorus('ring', rcx, ringY + 56.8 * RING_S, rcz, 124 * RING_S, 18 * RING_S, 0.2));
      }
    }

    // ---------------- 沙暴幕（双层 GLSL 翻滚噪声圆柱弧）----------------
    {
      const mkWall = (radius: number, height: number, y: number, thetaStart: number, thetaLen: number, opacity: number, layer: number, colA: number, colB: number, glow: number): void => {
        const geo = new THREE.CylinderGeometry(radius, radius, height, 96, 10, true, thetaStart, thetaLen);
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uLayer: { value: layer },
            uOpacity: { value: opacity },
            uColA: { value: new THREE.Color(colA) },
            uColB: { value: new THREE.Color(colB) },
            uGlow: { value: new THREE.Color(glow) },
          },
          vertexShader: STORM_VERT,
          fragmentShader: STORM_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(0, y, 0);
        mesh.renderOrder = 2;
        mesh.frustumCulled = false;
        mesh.name = `SandstormWall_${layer}`;
        this.stormMats.push(mat);
        this.stormBase.push(opacity);
        this.group.add(mesh);
      };
      // v12：沙暴幕半径 / 高度 / 抬升按 MAP_SCALE 外推（与雾距同比例，保持地平线沙暴墙的画面占比）
      mkWall(1560 * MAP_SCALE, 420 * MAP_SCALE, 112 * MAP_SCALE, -1.55, 3.1, 0.98, 1.0, 0xdd8f44, 0x3f2414, 0xff9440);
      mkWall(1120 * MAP_SCALE, 260 * MAP_SCALE, 62 * MAP_SCALE, -1.15, 2.3, 0.95, 1.65, 0xc47c38, 0x33200f, 0xff8434);
    }

    // ---------------- 风沙粒子（随相机循环包裹）----------------
    {
      const puff = makePuffTexture();
      const rng = mulberry(0x5a4d5a);
      const mkWind = (count: number, box: [number, number, number], size: number, opacity: number, color: number, speedMul: number): void => {
        const pos = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          pos[i * 3] = (rng() - 0.5) * box[0];
          pos[i * 3 + 1] = rng() * box[1];
          pos[i * 3 + 2] = (rng() - 0.5) * box[2];
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const mat = new THREE.PointsMaterial({
          map: puff,
          size,
          sizeAttenuation: true,
          transparent: true,
          opacity,
          depthWrite: false,
          color,
          blending: THREE.NormalBlending,
          fog: true,
        });
        const pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false;
        pts.renderOrder = 4;
        pts.name = `WindSand_${this.windLayers.length}`;
        pts.userData.box = box;
        this.group.add(pts);
        this.windLayers.push({ points: pts, pos, speed: speedMul, size });
      };
      mkWind(1150, [150, 34, 150], 0.34, 0.55, 0xf6d2a0, 1.0);
      mkWind(320, [170, 26, 170], 2.1, 0.11, 0xe8b27a, 0.75);
      mkWind(220, [120, 20, 120], 5.2, 0.06, 0xdca26a, 0.55);
    }

    // ---------------- v15：贴地飞沙（saltation）流体层 ----------------
    {
      const N = 1500;
      const geo = new THREE.BufferGeometry();
      const arr = new Float32Array(N * 3);
      const vel = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const x = (Math.random() - 0.5) * 180;
        const z = (Math.random() - 0.5) * 180;
        arr[i * 3] = x;
        arr[i * 3 + 1] = desertHeight(x, z) + Math.random() * 1.4;
        arr[i * 3 + 2] = z;
        vel[i * 3] = 3 + Math.random() * 5;
        vel[i * 3 + 1] = Math.random() * 1.6;
        vel[i * 3 + 2] = -2 - Math.random() * 4;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      // 沙粒贴图：64px 径向亮核（比纯方块点更像细沙），一次性生成
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g2 = cv.getContext('2d')!;
      const grd = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,238,205,1)');
      grd.addColorStop(0.45, 'rgba(238,200,148,0.7)');
      grd.addColorStop(1, 'rgba(210,160,110,0)');
      g2.fillStyle = grd;
      g2.fillRect(0, 0, 64, 64);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.PointsMaterial({
        size: 0.16,
        map: tex,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        sizeAttenuation: true,
        blending: THREE.NormalBlending,
        fog: true,
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = 5;
      pts.name = 'SandSaltation';
      this.group.add(pts);
      this.saltation = pts;
      this.saltPos = arr;
      this.saltVel = vel;
    }

    // v13 LOD：按默认相机位（车后视角附近）初始化一次道具近/远分档（首帧渲染前即生效）
    this.updatePropLod(new THREE.Vector3(0, 18, -22), true);
  }

  // ---------------------------------------------------------------------------
  // v13 场景道具 LOD
  // ---------------------------------------------------------------------------
  private simplifiedCache = new Map<string, THREE.BufferGeometry>();

  /** 创建一对近/远 InstancedMesh（l0 = 原几何；l1 = 简化几何），初始 count=0，由 updatePropLod 布置实例 */
  private addInstLod(name: string, geoFull: THREE.BufferGeometry, geoFar: THREE.BufferGeometry, mat: THREE.Material | null, mats: THREE.Matrix4[], nearDist: number, castShadow: boolean, receiveShadow: boolean): void {
    if (!mat) return;
    const l0 = new THREE.InstancedMesh(geoFull, mat, mats.length);
    const l1 = new THREE.InstancedMesh(geoFar, mat, mats.length);
    for (const m of [l0, l1]) {
      m.count = 0;
      m.visible = false;
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    l0.name = `${name}_LOD0`;
    l1.name = `${name}_LOD1`;
    this.instLod.push({ name, l0, l1, mats, nearDist, n0: 0, n1: 0 });
  }

  /** 为克隆体（残骸等）追加一个简化几何克隆作为 LOD1（同世界变换，默认隐藏），并登记距离切换 */
  private addCloneLod(name: string, obj: THREE.Object3D, cell: number, dist: number): void {
    const l0: THREE.Object3D[] = [];
    let tris0 = 0;
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      l0.push(o);
      tris0 += triCount(mesh.geometry as THREE.BufferGeometry);
    });
    const l1 = obj.clone(true);
    l1.name = `${obj.name || name}_LOD1`;
    let tris1 = 0;
    l1.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.geometry as THREE.BufferGeometry;
      const key = `${src.uuid}|${cell}`;
      let g = this.simplifiedCache.get(key);
      if (!g) {
        g = clusterSimplify(src, cell);
        this.simplifiedCache.set(key, g);
      }
      mesh.geometry = g;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      tris1 += triCount(g);
    });
    l1.visible = false;
    this.group.add(l1);
    this.cloneLod.push({ name, anchor: obj, l0, l1, dist, isL1: false });
    const s = this.lodStats.simplified[name] ?? { l0: 0, l1: 0 };
    this.lodStats.simplified[name] = { l0: s.l0 + tris0, l1: s.l1 + tris1 };
  }

  /** 按相机位置重分配道具 LOD（节流调用）：InstancedMesh 近/远矩阵分桶 + 克隆体 LOD0/LOD1 可见性切换 */
  private updatePropLod(cam: THREE.Vector3, force = false): void {
    const cx = cam.x, cz = cam.z;
    let near = 0, far = 0, c0 = 0, c1 = 0;
    for (const e of this.instLod) {
      const lim2 = e.nearDist * e.nearDist;
      let n0 = 0, n1 = 0;
      for (let i = 0; i < e.mats.length; i++) {
        const el = e.mats[i].elements;
        const dx = el[12] - cx, dz = el[14] - cz;
        if (dx * dx + dz * dz < lim2) e.l0.setMatrixAt(n0++, e.mats[i]);
        else e.l1.setMatrixAt(n1++, e.mats[i]);
      }
      e.l0.count = n0;
      e.l1.count = n1;
      e.l0.instanceMatrix.needsUpdate = true;
      e.l1.instanceMatrix.needsUpdate = true;
      e.l0.visible = n0 > 0;
      e.l1.visible = n1 > 0;
      e.n0 = n0;
      e.n1 = n1;
      near += n0;
      far += n1;
    }
    for (const c of this.cloneLod) {
      const p = c.anchor.position;
      const d = Math.hypot(p.x - cx, p.z - cz);
      // 12% 迟滞：进入 LOD1 需 d > dist·1.12，回到 LOD0 需 d < dist·0.88
      const wantL1 = force ? d > c.dist : c.isL1 ? d > c.dist * 0.88 : d > c.dist * 1.12;
      if (wantL1 !== c.isL1) {
        c.isL1 = wantL1;
        for (const o of c.l0) o.visible = !wantL1;
        c.l1.visible = wantL1;
      }
      if (c.isL1) c1++;
      else c0++;
    }
    this.lodStats.instNear = near;
    this.lodStats.instFar = far;
    this.lodStats.cloneL0 = c0;
    this.lodStats.cloneL1 = c1;
  }

  /** 每帧更新：沙暴幕滚动、风沙粒子包裹相机、棱镜脉动（使用真实时间，不受模拟冻结影响） */
  update(dt: number, camera: THREE.Camera): void {
    if (!this.group.visible) return;
    // v13 道具 LOD：相机移动 > 2 m 且距上次重分档 > 0.3 s 时，按新相机位置重分配近/远实例与残骸 LOD（节流，开销 ≈ 数百次矩阵拷贝）
    this.lodTimer += dt;
    if (this.lodTimer > 0.3 && this.lodCam.distanceToSquared(camera.position) > 4) {
      this.lodTimer = 0;
      this.lodCam.copy(camera.position);
      this.updatePropLod(camera.position);
    }
    const step = Math.min(0.1, Math.max(0, dt));
    this.updateT += step;
    const t = this.updateT;
    for (const m of this.stormMats) m.uniforms.uTime.value = t;
    // 棱镜发光微弱脉动
    const pulse = 1.0 + Math.sin(t * 1.7) * 0.12 + Math.sin(t * 4.3) * 0.04;
    this.emberMat.emissiveIntensity = 1.35 * pulse;
    this.emberDebrisMat.emissiveIntensity = 1.0 * pulse;
    for (const r of this.ringEmberMats) r.emissiveIntensity = 1.6 + Math.sin(t * 2.6) * 0.35;
    for (const g of this.glowSprites) {
      (g.sprite.material as THREE.SpriteMaterial).opacity = g.base * (0.86 + 0.14 * Math.sin(t * 1.9 + g.phase));
    }
    // ---- v15 黄沙天气系统：慢周期沙暴强度 + 阵风（驱动沙幕不透明度 / 风沙速度 / 贴地飞沙 / 能见度）----
    const slow = 0.5 + 0.5 * Math.sin(t * 0.029 + 0.8);
    const medium = 0.5 + 0.5 * Math.sin(t * 0.113 + 2.3);
    this.weatherIntensity = Math.max(0.22, Math.min(1, 0.34 + 0.46 * slow + 0.2 * medium));
    this.windGust = 0.65 + 0.75 * (0.5 + 0.5 * Math.sin(t * 0.37 + 1.1)) * (0.6 + 0.4 * Math.sin(t * 0.071));
    const wi = this.weatherIntensity;
    for (let i = 0; i < this.stormMats.length; i++) {
      const base = this.stormBase[i] ?? 1;
      this.stormMats[i].uniforms.uOpacity.value = base * (0.42 + 0.78 * wi);
    }
    // 风沙：统一风向（侧风 +X，迎面吹向镜头 −Z），叠加无散度旋度场（流体感），在相机周围盒子内循环
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const windScale = (0.55 + 0.75 * wi) * this.windGust;
    const wx = 9.6 * windScale, wy = 0.55 * windScale, wz = -13.5 * windScale;
    // 旋度场 ψ(x,z)=A·sin(kx x+ωt)·sin(kz z−ωt)；u=∂ψ/∂z，w=−∂ψ/∂x（∂u/∂x+∂w/∂z≡0 → 不可压流体）
    const curlA = 2.6 * windScale;
    const kx = 0.045, kz = 0.058, om = 0.55;
    const csT = Math.cos(om * t), snT = Math.sin(om * t);
    for (const layer of this.windLayers) {
      const p = layer.pos;
      const n = p.length / 3;
      const sp = layer.speed * (0.55 + 0.6 * wi);
      // 盒子尺寸按层记录在 points.userData 中
      const box = (layer.points.userData.box as [number, number, number]) || [150, 34, 150];
      const hx = box[0] * 0.5, hz = box[2] * 0.5;
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        const px = p[ix], pz = p[ix + 2];
        // 旋度项（按粒子所在位置采样，产生绕流/涡街）
        const uCurl = curlA * Math.sin(kx * px + om * t) * Math.cos(kz * pz - om * t);
        const wCurl = -curlA * Math.cos(kx * px + om * t) * Math.sin(kz * pz - om * t);
        void csT;
        void snT;
        p[ix] += (wx * sp + uCurl * 0.22) * step + Math.sin(t * 1.3 + i) * step * 0.7;
        p[ix + 1] += (wy * sp + Math.sin(t * 2.1 + i * 0.7) * 0.3) * step;
        p[ix + 2] += (wz * sp + wCurl * 0.22) * step;
        // 相对相机包裹
        const dx = p[ix] - cx;
        if (dx > hx) p[ix] -= box[0]; else if (dx < -hx) p[ix] += box[0];
        const dz = p[ix + 2] - cz;
        if (dz > hz) p[ix + 2] -= box[2]; else if (dz < -hz) p[ix + 2] += box[2];
        const dy = p[ix + 1] - (cy - 6);
        if (dy > box[1]) p[ix + 1] -= box[1]; else if (dy < 0) p[ix + 1] += box[1];
      }
      (layer.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    // ---- v15 贴地飞沙：流体平流 + 跃移（saltation）弹跳 ----
    if (this.saltation) {
      const p = this.saltPos;
      const v = this.saltVel;
      const n = p.length / 3;
      const hopBoost = 0.8 + 1.5 * wi;
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        const x = p[ix], y = p[ix + 1], z = p[ix + 2];
        const gy = desertHeight(x, z);
        // 空中：重力 + 旋度场横向输运
        if (y > gy + 0.02) {
          v[ix + 1] -= 9.81 * step;
          const uCurl = curlA * Math.sin(kx * x + om * t) * Math.cos(kz * z - om * t);
          const wCurl = -curlA * Math.cos(kx * x + om * t) * Math.sin(kz * z - om * t);
          v[ix] += (uCurl * 0.9 + wx * 0.55) * step;
          v[ix + 2] += (wCurl * 0.9 + wz * 0.55) * step;
        } else {
          // 落地：按风速与沙面剪切重新跃移（弹起速度 ∝ 风速）
          v[ix + 1] = (0.7 + Math.random() * 1.7) * hopBoost;
          v[ix] = wx * 0.55 + (Math.random() - 0.5) * 1.2;
          v[ix + 2] = wz * 0.55 + (Math.random() - 0.5) * 1.2;
          this.saltHops++;
        }
        p[ix] = x + v[ix] * step;
        p[ix + 1] = y + v[ix + 1] * step;
        p[ix + 2] = z + v[ix + 2] * step;
        // 相机周围 220 m 包裹（贴地重生成，保证始终围绕玩家）
        if (Math.hypot(p[ix] - cx, p[ix + 2] - cz) > 110) {
          const ang = Math.random() * Math.PI * 2;
          const r = 70 + Math.random() * 38;
          const nx = cx + Math.cos(ang) * r;
          const nz = cz + Math.sin(ang) * r;
          p[ix] = nx;
          p[ix + 1] = desertHeight(nx, nz) + Math.random() * 0.6;
          p[ix + 2] = nz;
          v[ix] = wx * 0.5;
          v[ix + 1] = Math.random() * 1.2;
          v[ix + 2] = wz * 0.5;
        }
      }
      (this.saltation.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  debugInfo(): Record<string, unknown> {
    return {
      ready: this.ready,
      error: this.loadError,
      visible: this.group.visible,
      children: this.group.children.length,
      textures: this.textures.length,
      windLayers: this.windLayers.length,
      stormLayers: this.stormMats.length,
      terrain: {
        ...this.terrainStats,
        minY: Number(this.terrainStats.minY.toFixed(1)),
        maxY: Number(this.terrainStats.maxY.toFixed(1)),
        h00: Number(desertHeight(0, 0).toFixed(2)),
        hFront200: Number(desertHeight(0, 200).toFixed(2)),
        hRightDune: Number(desertHeight(260, 160).toFixed(2)),
        hLeftDune: Number(desertHeight(-260, 160).toFixed(2)),
        hOuter: Number(desertHeight(0, 1100).toFixed(1)),
      },
      sandDetail: 'finesand-v5 (2048² base + 1.45 m detail normal + analytic wind ripples λ2.6/7.4 m + macro tint)',
      // v15 天气与贴地飞沙遥测
      weather: {
        intensity: Number(this.weatherIntensity.toFixed(3)),
        gust: Number(this.windGust.toFixed(3)),
        saltation: this.saltation ? this.saltPos.length / 3 : 0,
        hops: this.saltHops,
        stormLayers: this.stormMats.length,
      },
      // v13 场景道具 LOD 状态：实例近/远分档数量、克隆体分档、各简化几何三角形数
      lod: {
        instNear: this.lodStats.instNear,
        instFar: this.lodStats.instFar,
        cloneL0: this.lodStats.cloneL0,
        cloneL1: this.lodStats.cloneL1,
        simplified: this.lodStats.simplified,
        instGroups: this.instLod.map((e) => ({ name: e.name, nearDist: e.nearDist, n0: e.n0, n1: e.n1 })),
      },
      obstacles: this.colliders.reduce<Record<string, number>>((acc, c) => {
        acc[c.kind] = (acc[c.kind] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }
}

// ---- v13 场景道具 LOD 参数 ----
// 阈值整体拉远约 1.6–2 倍；聚类体素收紧，避免 LOD1 被压到过低三角形（实测：岩石 ≥270、碎石 ≥165、
// 枯灌木 ≥470、残骸 ≥670 三角形；残骸源模仅 2,964 三角形，LOD1 不可能高于源模）。
const ROCK_LOD_DIST = 300; // 岩石：< 300 m 用原始几何（原 170 m）
const ROCK_LOD_CELL = 0.25; // 岩石（本地约 2.8×1.5×1.8 m）顶点聚类体素（原 0.4）
const PEBBLE_LOD_CELL = 0.4; // 碎石全程简化（高 6–40 cm 实例缩放后；原 0.9）
const BUSH_LOD_DIST = 170; // 枯灌木：< 170 m 用原始几何（原 95 m）
const BUSH_LOD_CELL = 0.03; // 枯灌木顶点聚类体素（原 0.15）
const WRECK_LOD_DIST = 520; // 货舱残骸：> 520 m 切 LOD1（原 300 m）
const WRECK_LOD_CELL = 0.18; // 残骸（本地约 14×5×6 m）顶点聚类体素（原 0.5）

function triCount(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  if (idx) return Math.floor(idx.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

/**
 * v13 LOD：顶点聚类（vertex clustering）几何简化 —— 顶点按 cell 尺寸量化到体素格，同格顶点合并为格内平均点，
 * 重建索引并丢弃退化三角形 / 重复面；仅处理 position + uv（法线重算为平滑法线）。build 时一次性生成并缓存。
 */
function clusterSimplify(geo: THREE.BufferGeometry, cell: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return geo;
  const srcTris = triCount(geo);
  if (srcTris < 72) return geo; // 已是低模，不再简化
  const idx = geo.getIndex();
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const inv = 1 / cell;
  const map = new Map<string, number>();
  const cellOf = new Int32Array(pos.count);
  const px: number[] = [], py: number[] = [], pz: number[] = [];
  const ux: number[] = [], uy: number[] = [];
  const cnt: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;
    let c = map.get(key);
    if (c === undefined) {
      c = cnt.length;
      map.set(key, c);
      px.push(0); py.push(0); pz.push(0); ux.push(0); uy.push(0); cnt.push(0);
    }
    cellOf[i] = c;
    px[c] += x; py[c] += y; pz[c] += z; cnt[c]++;
    if (uv) { ux[c] += uv.getX(i); uy[c] += uv.getY(i); }
  }
  const vCount = cnt.length;
  const outPos = new Float32Array(vCount * 3);
  const outUv = uv ? new Float32Array(vCount * 2) : null;
  for (let c = 0; c < vCount; c++) {
    const n = cnt[c] || 1;
    outPos[c * 3] = px[c] / n;
    outPos[c * 3 + 1] = py[c] / n;
    outPos[c * 3 + 2] = pz[c] / n;
    if (outUv) {
      outUv[c * 2] = ux[c] / n;
      outUv[c * 2 + 1] = uy[c] / n;
    }
  }
  const outIdx: number[] = [];
  const seen = new Set<number>();
  for (let t = 0; t < srcTris; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const A = cellOf[a], B = cellOf[b], C = cellOf[c];
    if (A === B || B === C || A === C) continue; // 坍缩为退化的三角形
    const lo = Math.min(A, B, C), hi = Math.max(A, B, C), mid = A + B + C - lo - hi;
    const fkey = (lo * 65536 + mid) * 65536 + hi; // 顶点数 < 65536 时唯一
    if (seen.has(fkey)) continue;
    seen.add(fkey);
    outIdx.push(A, B, C);
  }
  if (outIdx.length < 12) return geo;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  if (outUv) out.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  out.setIndex(outIdx);
  out.computeVertexNormals();
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}