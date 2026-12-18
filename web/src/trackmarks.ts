import * as THREE from 'three';
import { groundAt } from './terrain';

/**
 * 履带轨迹（v10）：左右两条贴地压痕带
 * ---------------------------------------------------------------------------
 *  - 每条履带各维护一条环形采样带（MAX_POINTS=420，采样间距 0.32 m，单侧可保留 ~134 m 轨迹）；
 *  - 采样点由「履带接地中心世界坐标 + 车体航向」决定：左右边缘各偏 ±HALF_W，四角高度取 terrain.groundAt + 0.03 m，
 *    轨迹随沙丘起伏贴合地形；
 *  - 纹理为程序化 Canvas 生成的履带花纹（人字纹 + 履齿缺口），沿行驶距离平铺（每 0.5 m 一个循环）；
 *  - 顶点色 RGBA：越老越淡（保持 30 s 后 15 s 线性淡出至透明），环形覆盖旧点；
 *  - 车体瞬移（切关卡/复位）距离 > 6 m 或调用 reset() 时清空，避免拉出跨地图的长条。
 */

const MAX_POINTS = 420;
const HALF_W = 0.30;
const SAMPLE_DIST = 0.32;
const TILE_LEN = 0.5;
const HOLD_T = 30;
const FADE_T = 15;
const MAX_AGE = HOLD_T + FADE_T;
const JUMP_DIST = 6;
const Y_OFFSET = 0.045;
const BASE_R = 0.24, BASE_G = 0.17, BASE_B = 0.11;
const BASE_A_EDGE = 0.62;

function makeTreadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  // 两条履带胶片带（中间略浅的接地面）
  const grad = g.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, 'rgba(48,33,19,0)');
  grad.addColorStop(0.12, 'rgba(40,27,15,0.72)');
  grad.addColorStop(0.5, 'rgba(30,20,11,0.62)');
  grad.addColorStop(0.88, 'rgba(40,27,15,0.72)');
  grad.addColorStop(1, 'rgba(48,33,19,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // 人字纹履齿：每 32 px 一组 V 形深压痕 + 侧向履齿槽
  g.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const y0 = i * 32 + 6;
    const yApex = y0 + 20;
    g.strokeStyle = 'rgba(18,11,6,0.95)';
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(14, y0);
    g.lineTo(64, yApex);
    g.lineTo(114, y0);
    g.stroke();
    // 齿间高光磨损（被压实的沙面略亮）
    g.strokeStyle = 'rgba(226,198,156,0.34)';
    g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(16, y0 - 5.4);
    g.lineTo(64, yApex - 6.4);
    g.lineTo(112, y0 - 5.4);
    g.stroke();
  }
  // 两侧履带边缘齿槽（横向短齿）
  g.fillStyle = 'rgba(24,16,9,0.85)';
  for (let i = 0; i < 8; i++) {
    const y = i * 16 + 4;
    g.fillRect(6, y, 14, 6);
    g.fillRect(108, y, 14, 6);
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
  count: number;
  head: number;
  last: THREE.Vector3 | null;
  dist: number;
  geom: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  indexAttr: THREE.BufferAttribute;
}

const _c = new THREE.Vector3();
const _f = new THREE.Vector3();

export class TrackMarks {
  private scene: THREE.Scene;
  private tex: THREE.CanvasTexture;
  private mat: THREE.MeshBasicMaterial;
  private strips: SideStrip[] = [];
  private time = 0;
  private emiss: [number, number] | null = null;
  /** 统计（验收用） */
  stats = { emitted: 0, resets: 0 };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.tex = makeTreadTexture();
    this.mat = new THREE.MeshBasicMaterial({
      name: 'FX_TrackMarks',
      map: this.tex,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      fog: true,
      toneMapped: true,
    });
    // 左右履带中心（车体局部 x）：与 tank.ts 的 TRACK_X=0.9 保持一致
    for (const [key, lx] of [['L', -0.9], ['R', 0.9]] as Array<['L' | 'R', number]>) {
      const pos = new Float32Array(MAX_POINTS * 2 * 3);
      const col = new Float32Array(MAX_POINTS * 2 * 4);
      const uv = new Float32Array(MAX_POINTS * 2 * 2);
      const birth = new Float32Array(MAX_POINTS);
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
      mesh.name = `FX_TrackMarks_${key}`;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      this.strips.push({
        key, lx, pos, col, uv, birth, count: 0, head: 0, last: null, dist: 0, geom, mesh, indexAttr,
      });
    }
  }

  /** 清空全部轨迹（切关卡 / 重开战斗） */
  reset(): void {
    for (const s of this.strips) {
      s.count = 0;
      s.head = 0;
      s.last = null;
      s.dist = 0;
      s.geom.setDrawRange(0, 0);
      s.indexAttr.needsUpdate = true;
    }
    this.emiss = null;
    this.stats.resets++;
  }

  /** 每帧调用：root = 坦克根节点（已同步世界矩阵），speed m/s，yawRate rad/s */
  update(dt: number, root: THREE.Object3D, speed: number, yawRate: number): void {
    this.time += dt;
    const moving = Math.abs(speed) > 0.22 || Math.abs(yawRate) > 0.1;
    root.getWorldDirection(_f);
    _f.y = 0;
    if (_f.lengthSq() < 1e-6) _f.set(0, 0, 1);
    _f.normalize();
    const rx = _f.z, rz = -_f.x; // 航向右法线（车体右侧）
    for (const s of this.strips) {
      // 履带接地中心
      _c.set(s.lx, 0.02, 0);
      root.localToWorld(_c);
      if (moving) {
        if (!s.last) {
          this.emit(s, _c.x, _c.z, rx, rz);
        } else {
          const dx = _c.x - s.last.x;
          const dz = _c.z - s.last.z;
          const d = Math.hypot(dx, dz);
          if (d > JUMP_DIST) {
            // 瞬移（切关卡 / 复位传送）：断开旧链，从当前位置重新起链
            s.count = 0;
            s.head = 0;
            s.dist = 0;
            s.geom.setDrawRange(0, 0);
            this.emit(s, _c.x, _c.z, rx, rz);
          } else if (d >= SAMPLE_DIST) {
            // 低帧率（单帧位移 > 采样间距）时沿本帧位移线段等距补点，轨迹密度与 60 fps 一致；
            // 侧向法线取本段切线方向，弯道处压痕带沿弧线连续转向。emit() 会把 s.last 推进到最后一个补点。
            const invD = 1 / d;
            const tx = dx * invD;
            const tz = dz * invD;
            const nrx = tz;
            const nrz = -tx;
            // 线段起点必须缓存：emit() 会把 s.last 推进到刚发出的补点
            const sx = s.last.x;
            const sz = s.last.z;
            let along = SAMPLE_DIST;
            let guard = 0;
            while (along <= d + 1e-6 && guard < 64) {
              const f = along * invD;
              this.emit(s, sx + dx * f, sz + dz * f, nrx, nrz);
              along += SAMPLE_DIST;
              guard++;
            }
          }
        }
      } else {
        s.last = null;
      }
    }
    // 顶点色 alpha：随 age 淡出
    const now = this.time;
    for (const s of this.strips) {
      if (s.count === 0) continue;
      const { col, birth, count, head } = s;
      for (let k = 0; k < count; k++) {
        const idx = (head - count + k + MAX_POINTS) % MAX_POINTS;
        const age = now - birth[idx];
        let f = age < HOLD_T ? 1 : 1 - (age - HOLD_T) / FADE_T;
        if (f < 0) f = 0;
        const b = idx * 8;
        col[b + 3] = BASE_A_EDGE * f;
        col[b + 7] = BASE_A_EDGE * f;
      }
      (s.geom.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private emit(s: SideStrip, cx: number, cz: number, rx: number, rz: number): void {
    const i = s.head;
    s.head = (s.head + 1) % MAX_POINTS;
    if (s.count < MAX_POINTS) s.count++;
    const ax = cx - rx * HALF_W, az = cz - rz * HALF_W; // 左边缘（车体左侧）
    const bx = cx + rx * HALF_W, bz = cz + rz * HALF_W; // 右边缘
    const ay = groundAt(ax, az) + Y_OFFSET;
    const by = groundAt(bx, bz) + Y_OFFSET;
    const v = i * 6;
    s.pos[v] = ax; s.pos[v + 1] = ay; s.pos[v + 2] = az;
    s.pos[v + 3] = bx; s.pos[v + 4] = by; s.pos[v + 5] = bz;
    // 距上一采样点的距离用于 UV 平铺（每次采样间距恒为 SAMPLE_DIST，纹理沿行驶方向等比例铺设）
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
    s.col[cb] = BASE_R; s.col[cb + 1] = BASE_G; s.col[cb + 2] = BASE_B; s.col[cb + 3] = BASE_A_EDGE;
    s.col[cb + 4] = BASE_R; s.col[cb + 5] = BASE_G; s.col[cb + 6] = BASE_B; s.col[cb + 7] = BASE_A_EDGE;
    s.birth[i] = this.time;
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
    if (!this.emiss) this.emiss = [Number(cx.toFixed(2)), Number(cz.toFixed(2))];
  }

  /** 验收/调试状态 */
  debugState(): {
    emitted: number; resets: number; time: number;
    sides: Array<{ key: string; points: number; indices: number; last: [number, number, number] | null; lastAge: number }>;
  } {
    return {
      emitted: this.stats.emitted,
      resets: this.stats.resets,
      time: Number(this.time.toFixed(2)),
      sides: this.strips.map((s) => ({
        key: s.key,
        points: s.count,
        indices: s.geom.drawRange.count,
        last: s.last ? [Number(s.last.x.toFixed(2)), Number(s.last.y.toFixed(2)), Number(s.last.z.toFixed(2))] : null,
        lastAge: s.count > 0 ? Number((this.time - s.birth[(s.head - 1 + MAX_POINTS) % MAX_POINTS]).toFixed(3)) : -1,
      })),
    };
  }
}