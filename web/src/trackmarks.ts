import * as THREE from 'three';
import { groundAt, surfaceAt, type SurfaceKind } from './terrain';

/**
 * 履带轨迹（v14：玩家 + 全部敌军 / 友军坦克多车轨迹）
 * ---------------------------------------------------------------------------
 *  - 每辆车维护独立的两条环形采样带（MAX_POINTS=420，采样间距 0.32 m，单侧可保留 ~134 m 轨迹）；
 *  - 采样点由「履带接地中心世界坐标 + 车体航向」决定：左右各偏 ±TRACK_X，四角高度取 terrain.groundAt + Y_OFFSET，
 *    轨迹随沙丘起伏贴合地形（左右边缘分别取地面高度 → 压痕带随横向坡面倾斜）；
 *  - v11 地表自适应：每个采样点查询 terrain.surfaceAt(x,z) 得到地表类型（sand/gravel/hardpack/rock/concrete），
 *    按 SURFACE_PROFILES 决定压痕半宽、颜色、不透明度、Y 抬升与留痕时长；
 *  - v14 多单位：TrackMarks.updateUnit(id, root, speed, yawRate, kind) 为任意坦克根节点生成轨迹，
 *    玩家用 update(dt, root, speed, yawRate)（同时推进全局时间）；敌军 / 友军按 getTrackUnits() 逐车喂入；
 *    单位瞬移（切关卡 / 复位 / 重生）距离 > 6 m 自动断链重起，死亡或静止后旧轨迹随时间自然淡出。
 */

const MAX_POINTS = 420;
const SAMPLE_DIST = 0.32;
const TILE_LEN = 0.5;
const MAX_AGE_CAP = 70;
const JUMP_DIST = 6;
const TRACK_X = 0.9;

export type TrackProfile = 'sand' | 'concrete';
export type TrackUnitKind = 'player' | 'enemy' | 'friendly';

export interface SurfaceProfile {
  halfW: number;
  yOffset: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  hold: number;
  fade: number;
  /** 0..1 纹理对比度衰减（rock 仅淡擦痕） */
  contrast: number;
}

export const SURFACE_PROFILES: Record<SurfaceKind, SurfaceProfile> = {
  sand: { halfW: 0.30, yOffset: 0.045, r: 0.24, g: 0.17, b: 0.11, alpha: 0.62, hold: 30, fade: 15, contrast: 1.0 },
  gravel: { halfW: 0.27, yOffset: 0.04, r: 0.33, g: 0.29, b: 0.24, alpha: 0.50, hold: 26, fade: 14, contrast: 0.9 },
  hardpack: { halfW: 0.26, yOffset: 0.035, r: 0.27, g: 0.22, b: 0.16, alpha: 0.44, hold: 24, fade: 12, contrast: 0.85 },
  rock: { halfW: 0.22, yOffset: 0.03, r: 0.42, g: 0.40, b: 0.38, alpha: 0.28, hold: 16, fade: 8, contrast: 0.5 },
  concrete: { halfW: 0.29, yOffset: 0.035, r: 0.075, g: 0.08, b: 0.09, alpha: 0.68, hold: 40, fade: 20, contrast: 1.0 },
};

/**
 * v15：由履带压痕贴图的亮度梯度生成法线贴图（Sobel）—— 让压痕在低角度阳光下产生真实凹陷明暗，
 * 配合 MeshStandardMaterial 的 PBR 光照（旧版是 MeshBasicMaterial，纯贴图、没有光照响应，看起来像贴在地上的纸）。
 */
function normalFromCanvas(src: HTMLCanvasElement, strength: number): THREE.CanvasTexture {
  const w = src.width, h = src.height;
  const sctx = src.getContext('2d')!;
  const sd = sctx.getImageData(0, 0, w, h).data;
  const dst = document.createElement('canvas');
  dst.width = w;
  dst.height = h;
  const dctx = dst.getContext('2d')!;
  const out = dctx.createImageData(w, h);
  const lum = (x: number, y: number): number => {
    const ix = ((y + h) % h) * w + ((x + w) % w);
    const a = sd[ix * 4 + 3] / 255;
    return (0.299 * sd[ix * 4] + 0.587 * sd[ix * 4 + 1] + 0.114 * sd[ix * 4 + 2]) / 255 * a;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (lum(x + 1, y) - lum(x - 1, y)) * strength;
      const dy = (lum(x, y + 1) - lum(x, y - 1)) * strength;
      // 法线 = normalize(-dx, -dy, 1)，编码到 0..1
      const nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      const o = (y * w + x) * 4;
      out.data[o] = Math.round((nx / len * 0.5 + 0.5) * 255);
      out.data[o + 1] = Math.round((ny / len * 0.5 + 0.5) * 255);
      out.data[o + 2] = Math.round((nz / len * 0.5 + 0.5) * 255);
      out.data[o + 3] = 255;
    }
  }
  dctx.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(dst);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const PROFILE_BY_TRACK: Record<TrackProfile, SurfaceProfile> = {
  sand: SURFACE_PROFILES.sand,
  concrete: SURFACE_PROFILES.concrete,
};

function makeTreadTexture(kind: TrackProfile): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  if (kind === 'sand') {
    // —— 沙漠：深棕压痕带 + 压实亮边 + 人字履齿 ——
    const grad = g.createLinearGradient(0, 0, 128, 0);
    grad.addColorStop(0, 'rgba(48,33,19,0)');
    grad.addColorStop(0.12, 'rgba(52,36,20,0.72)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.58)');
    grad.addColorStop(0.88, 'rgba(52,36,20,0.72)');
    grad.addColorStop(1, 'rgba(48,33,19,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    g.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const y0 = i * 32 + 6;
      const yApex = y0 + 20;
      g.strokeStyle = 'rgba(0,0,0,0.92)';
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(14, y0);
      g.lineTo(64, yApex);
      g.lineTo(114, y0);
      g.stroke();
      // 齿间高光磨损（被压实的沙面略亮）
      g.strokeStyle = 'rgba(255,232,196,0.40)';
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(16, y0 - 5.4);
      g.lineTo(64, yApex - 6.4);
      g.lineTo(112, y0 - 5.4);
      g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.82)';
    for (let i = 0; i < 8; i++) {
      const y = i * 16 + 4;
      g.fillRect(6, y, 14, 6);
      g.fillRect(108, y, 14, 6);
    }
    // v15：凹陷感 —— 横断面明暗：两侧被挤出的沙脊（亮）+ 中央深槽（暗），配合法线贴图在低太阳角下形成真实压痕
    const groove = g.createLinearGradient(0, 0, 128, 0);
    groove.addColorStop(0.0, 'rgba(255,236,200,0)');
    groove.addColorStop(0.1, 'rgba(182,150,110,0.34)');
    groove.addColorStop(0.2, 'rgba(120,88,54,0.28)');
    groove.addColorStop(0.34, 'rgba(16,10,4,0.8)');
    groove.addColorStop(0.5, 'rgba(26,16,8,0.74)');
    groove.addColorStop(0.66, 'rgba(16,10,4,0.8)');
    groove.addColorStop(0.8, 'rgba(120,88,54,0.24)');
    groove.addColorStop(0.9, 'rgba(176,144,106,0.3)');
    groove.addColorStop(1.0, 'rgba(255,236,200,0)');
    g.fillStyle = groove;
    g.fillRect(0, 0, 128, 128);
  } else {
    // —— 试炼场混凝土：黑灰橡胶擦痕带 + 清晰人字胎纹 + 两侧边缘拖痕 ——
    const grad = g.createLinearGradient(0, 0, 128, 0);
    grad.addColorStop(0, 'rgba(20,22,26,0)');
    grad.addColorStop(0.1, 'rgba(20,22,26,0.8)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.72)');
    grad.addColorStop(0.9, 'rgba(20,22,26,0.8)');
    grad.addColorStop(1, 'rgba(20,22,26,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    g.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const y0 = i * 32 + 8;
      const yApex = y0 + 18;
      g.strokeStyle = 'rgba(0,0,0,0.85)';
      g.lineWidth = 9;
      g.beginPath();
      g.moveTo(12, yApex);
      g.lineTo(64, y0);
      g.lineTo(116, yApex);
      g.stroke();
      g.strokeStyle = 'rgba(190,196,204,0.22)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(12, yApex + 6);
      g.lineTo(64, y0 + 6);
      g.lineTo(116, yApex + 6);
      g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.6)';
    for (let i = 0; i < 16; i++) {
      const y = i * 8 + 2;
      g.fillRect(2, y, 6, 3);
      g.fillRect(120, y, 6, 3);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

interface SideStrip {
  key: 'L' | 'R';
  lx: number;
  pos: Float32Array;
  col: Float32Array;
  uv: Float32Array;
  birth: Float32Array;
  a0: Float32Array;
  hold: Float32Array;
  fade: Float32Array;
  count: number;
  head: number;
  last: THREE.Vector3 | null;
  dist: number;
  geom: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  indexAttr: THREE.BufferAttribute;
}

interface UnitTracks {
  id: string;
  kind: TrackUnitKind;
  strips: SideStrip[];
  emitted: number;
  surfaces: Record<string, number>;
  lastEmitAt: number;
}

const _c = new THREE.Vector3();
const _f = new THREE.Vector3();

export class TrackMarks {
  private scene: THREE.Scene;
  private tex: Record<TrackProfile, THREE.CanvasTexture>;
  private normalTex: Record<TrackProfile, THREE.CanvasTexture>;
  private mat: THREE.MeshLambertMaterial;
  private units = new Map<string, UnitTracks>();
  private time = 0;
  private profile: TrackProfile = 'sand';
  /** 统计（验收用；emitted 为全部车辆合计） */
  stats = { emitted: 0, resets: 0 };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.tex = { sand: makeTreadTexture('sand'), concrete: makeTreadTexture('concrete') };
    this.normalTex = {
      sand: normalFromCanvas(this.tex.sand.image as HTMLCanvasElement, 3.4),
      concrete: normalFromCanvas(this.tex.concrete.image as HTMLCanvasElement, 2.2),
    };
    // v15：Lambert 受光材质（只有漫反射、没有镜面项）——Standard 在掠射角下 Fresnel 会把贴地条带打成
    // 一条条刺眼白线（低角度俯视时尤其明显），Lambert 既保留太阳/阴影响应又不会反光。
    this.mat = new THREE.MeshLambertMaterial({
      name: 'FX_TrackMarks',
      map: this.tex.sand,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      fog: true,
    });
    // 玩家车辆条带在构造时即创建（保持 v13 调试/探针的网格命名 FX_TrackMarks_L/R 与初始状态）
    this.ensureUnit('player', 'player');
  }

  private ensureUnit(id: string, kind: TrackUnitKind): UnitTracks {
    let u = this.units.get(id);
    if (u) return u;
    const strips: SideStrip[] = [];
    // 左右履带中心（车体局部 x）：与 tank.ts 的 TRACK_X=0.9 保持一致
    for (const [key, lx] of [['L', -TRACK_X], ['R', TRACK_X]] as Array<['L' | 'R', number]>) {
      const pos = new Float32Array(MAX_POINTS * 2 * 3);
      const col = new Float32Array(MAX_POINTS * 2 * 4);
      const uv = new Float32Array(MAX_POINTS * 2 * 2);
      const birth = new Float32Array(MAX_POINTS);
      const a0 = new Float32Array(MAX_POINTS);
      const hold = new Float32Array(MAX_POINTS);
      const fade = new Float32Array(MAX_POINTS);
      const idx = new Uint32Array((MAX_POINTS - 1) * 6);
      const geom = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(pos, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const colAttr = new THREE.BufferAttribute(col, 4);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      const uvAttr = new THREE.BufferAttribute(uv, 2);
      uvAttr.setUsage(THREE.DynamicDrawUsage);
      const indexAttr = new THREE.BufferAttribute(idx, 1);
      indexAttr.setUsage(THREE.DynamicDrawUsage);
      geom.setAttribute('position', posAttr);
      geom.setAttribute('color', colAttr);
      geom.setAttribute('uv', uvAttr);
      geom.setIndex(indexAttr);
      geom.setDrawRange(0, 0);
      geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const mesh = new THREE.Mesh(geom, this.mat);
      mesh.name = id === 'player' ? `FX_TrackMarks_${key}` : `FX_TrackMarks_${id}_${key}`;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      strips.push({ key, lx, pos, col, uv, birth, a0, hold, fade, count: 0, head: 0, last: null, dist: 0, geom, mesh, indexAttr });
    }
    u = { id, kind, strips, emitted: 0, surfaces: {}, lastEmitAt: this.time };
    this.units.set(id, u);
    return u;
  }

  /**
   * 切换场景压痕档案（切关卡时调用）：'sand' 沙漠深棕压痕 / 'concrete' 试炼场黑灰胶印；
   * 同时清空旧轨迹（避免跨场景残留），后续新点按地形 surfaceAt() 自适应。
   */
  setProfile(kind: TrackProfile): void {
    this.profile = kind;
    this.mat.map = this.tex[kind];
    this.mat.needsUpdate = true;
    this.reset();
  }

  getProfile(): TrackProfile {
    return this.profile;
  }

  /** 清空全部车辆轨迹（切关卡 / 重开战斗） */
  reset(): void {
    for (const u of this.units.values()) {
      for (const s of u.strips) {
        s.count = 0;
        s.head = 0;
        s.last = null;
        s.dist = 0;
        s.geom.setDrawRange(0, 0);
        s.indexAttr.needsUpdate = true;
      }
      u.emitted = 0;
      u.surfaces = {};
    }
    this.stats.resets++;
  }

  /** 玩家坦克每帧调用（同时推进全局轨迹时钟并刷新全部车辆淡出）：root = 坦克根节点，speed m/s，yawRate rad/s */
  update(dt: number, root: THREE.Object3D, speed: number, yawRate: number): void {
    this.time += dt;
    this.updateUnitInternal('player', 'player', root, speed, yawRate);
    this.fadeAll();
  }

  /**
   * v14：任意车辆（敌军 / 友军 / 玩家）履带轨迹。
   * 每帧在 update(dt, playerRoot, ...) 之后对每辆存活敌我坦克调用；不推进全局时间（由 update 统一推进）。
   */
  updateUnit(id: string, root: THREE.Object3D, speed: number, yawRate: number, kind: TrackUnitKind = 'enemy'): void {
    this.updateUnitInternal(id, kind, root, speed, yawRate);
  }

  private updateUnitInternal(id: string, kind: TrackUnitKind, root: THREE.Object3D, speed: number, yawRate: number): void {
    const u = this.ensureUnit(id, kind);
    root.updateWorldMatrix(true, false);
    const moving = Math.abs(speed) > 0.22 || Math.abs(yawRate) > 0.1;
    root.getWorldDirection(_f);
    _f.y = 0;
    if (_f.lengthSq() < 1e-6) _f.set(0, 0, 1);
    _f.normalize();
    const rx = -_f.z, rz = _f.x; // 航向右法线（车体右侧；与 v13 符号保持一致：-0.9→左，+0.9→右）
    for (const s of u.strips) {
      // 履带接地中心
      _c.set(s.lx, 0.02, 0);
      root.localToWorld(_c);
      if (moving) {
        if (!s.last) {
          this.emit(u, s, _c.x, _c.z, rx, rz);
        } else {
          const dx = _c.x - s.last.x;
          const dz = _c.z - s.last.z;
          const d = Math.hypot(dx, dz);
          if (d > JUMP_DIST) {
            // 瞬移（切关卡 / 复位传送 / 重生）：断开旧链，从当前位置重新起链
            s.count = 0;
            s.head = 0;
            s.dist = 0;
            s.geom.setDrawRange(0, 0);
            this.emit(u, s, _c.x, _c.z, rx, rz);
          } else if (d >= SAMPLE_DIST) {
            // 低帧率时沿本帧位移线段等距补点，侧向法线取本段切线方向
            const invD = 1 / d;
            const tx = dx * invD;
            const tz = dz * invD;
            const nrx = -tz;
            const nrz = tx;
            const sx = s.last.x;
            const sz = s.last.z;
            let along = SAMPLE_DIST;
            let guard = 0;
            while (along <= d + 1e-6 && guard < 64) {
              const f = along * invD;
              this.emit(u, s, sx + dx * f, sz + dz * f, nrx, nrz);
              along += SAMPLE_DIST;
              guard++;
            }
          }
        }
      } else {
        s.last = null;
      }
    }
  }

  /** 顶点色 alpha：按各点自身档案（hold/fade）随 age 淡出（含已停止/已被击毁单位的旧轨迹） */
  private fadeAll(): void {
    const now = this.time;
    for (const u of this.units.values()) {
      for (const s of u.strips) {
        if (s.count === 0) continue;
        const { col, birth, a0, hold, fade, count, head } = s;
        for (let k = 0; k < count; k++) {
          const idx = (head - count + k + MAX_POINTS) % MAX_POINTS;
          const age = now - birth[idx];
          let f = age < hold[idx] ? 1 : 1 - (age - hold[idx]) / Math.max(0.5, fade[idx]);
          if (f < 0) f = 0;
          const b = idx * 8;
          col[b + 3] = a0[idx] * f;
          col[b + 7] = a0[idx] * f;
        }
        (s.geom.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
      }
    }
  }

  private emit(u: UnitTracks, s: SideStrip, cx: number, cz: number, rx: number, rz: number): void {
    const i = s.head;
    s.head = (s.head + 1) % MAX_POINTS;
    if (s.count < MAX_POINTS) s.count++;
    // 地表自适应档案：地形 surfaceAt() 决定压痕宽度/颜色/不透明度/留痕时长
    const surf = surfaceAt(cx, cz);
    const prof = SURFACE_PROFILES[surf] ?? PROFILE_BY_TRACK[this.profile];
    const hw = prof.halfW;
    const ax = cx - rx * hw, az = cz - rz * hw; // 左边缘（车体左侧）
    const bx = cx + rx * hw, bz = cz + rz * hw; // 右边缘
    const ay = groundAt(ax, az) + prof.yOffset;
    const by = groundAt(bx, bz) + prof.yOffset;
    const v = i * 6;
    s.pos[v] = ax; s.pos[v + 1] = ay; s.pos[v + 2] = az;
    s.pos[v + 3] = bx; s.pos[v + 4] = by; s.pos[v + 5] = bz;
    if (s.last) s.dist += Math.hypot(cx - s.last.x, cz - s.last.z);
    else s.dist = 0;
    const cy = groundAt(cx, cz);
    if (s.last) s.last.set(cx, cy, cz);
    else s.last = new THREE.Vector3(cx, cy, cz);
    const uvi = i * 4;
    const vv = s.dist / TILE_LEN;
    s.uv[uvi] = 0; s.uv[uvi + 1] = vv;
    s.uv[uvi + 2] = 1; s.uv[uvi + 3] = vv;
    const cb = i * 8;
    s.col[cb] = prof.r; s.col[cb + 1] = prof.g; s.col[cb + 2] = prof.b; s.col[cb + 3] = prof.alpha;
    s.col[cb + 4] = prof.r; s.col[cb + 5] = prof.g; s.col[cb + 6] = prof.b; s.col[cb + 7] = prof.alpha;
    s.birth[i] = this.time;
    s.a0[i] = prof.alpha;
    s.hold[i] = prof.hold;
    s.fade[i] = prof.fade;
    u.surfaces[surf] = (u.surfaces[surf] ?? 0) + 1;
    u.emitted++;
    u.lastEmitAt = this.time;
    // 重建索引：按时间顺序连接相邻采样点
    const idx = s.indexAttr.array as Uint32Array;
    let n = 0;
    const cnt = s.count;
    const o = (s.head - cnt + MAX_POINTS) % MAX_POINTS; // 最老点
    for (let k = 0; k < cnt - 1; k++) {
      const a = (o + k) % MAX_POINTS;
      const b = (o + k + 1) % MAX_POINTS;
      const a0 = a * 2, a1 = a * 2 + 1, b0 = b * 2, b1 = b * 2 + 1;
      idx[n++] = a0; idx[n++] = a1; idx[n++] = b0;
      idx[n++] = a1; idx[n++] = b1; idx[n++] = b0;
    }
    s.indexAttr.needsUpdate = true;
    for (const name of ['position', 'uv'] as const) {
      (s.geom.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
    s.geom.setDrawRange(0, n);
    this.stats.emitted++;
    void MAX_AGE_CAP;
  }

  /** 验收/调试状态（顶层 sides/emitted 保持玩家车 v13 语义，units 给出全部车辆明细） */
  debugState(): {
    emitted: number; resets: number; time: number; profile: string;
    surfaces: Record<string, number>;
    sides: Array<{ key: string; points: number; indices: number; last: [number, number, number] | null; lastAge: number }>;
    unitCount: number;
    units: Array<{ id: string; kind: string; emitted: number; points: number; indices: number; surfaces: Record<string, number> }>;
  } {
    const sideInfo = (u: UnitTracks) => u.strips.map((s) => ({
      key: s.key,
      points: s.count,
      indices: s.geom.drawRange.count,
      last: s.last ? [Number(s.last.x.toFixed(2)), Number(s.last.y.toFixed(2)), Number(s.last.z.toFixed(2))] as [number, number, number] : null,
      lastAge: s.count > 0 ? Number((this.time - s.birth[(s.head - 1 + MAX_POINTS) % MAX_POINTS]).toFixed(3)) : -1,
    }));
    const player = this.units.get('player');
    const units = Array.from(this.units.values()).map((u) => ({
      id: u.id,
      kind: u.kind,
      emitted: u.emitted,
      points: u.strips.reduce((a, s) => a + s.count, 0),
      indices: u.strips.reduce((a, s) => a + s.geom.drawRange.count, 0),
      surfaces: { ...u.surfaces },
    }));
    return {
      emitted: this.stats.emitted,
      resets: this.stats.resets,
      time: Number(this.time.toFixed(2)),
      profile: this.profile,
      surfaces: player ? { ...player.surfaces } : {},
      sides: player ? sideInfo(player) : [],
      unitCount: units.length,
      units,
    };
  }
}