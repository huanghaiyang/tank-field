import * as THREE from 'three';
import { groundAt } from './terrain';
import { quickImpact, type ImpactResult } from './api';
import { isOccludedFrom, type ObstacleKind } from './obstacles';

/**
 * 弹道落点预测（与开火求解完全相同的本地 240 Hz 半隐式欧拉 + 二次阻力模型）。
 * 落点碰撞面 = 当前关卡地形高度场 **与场景遮挡体取最早命中**（晶柱 / 残骸 / 岩石 / 台地 / 环轨 / 敌坦）。
 */
export interface BallisticPrediction {
  impact: THREE.Vector3;
  range: number;
  tof: number;
  apex: number;
  /** 命中表面类型：terrain = 地形；其余为遮挡体 */
  kind: 'terrain' | ObstacleKind;
}

export const PREVIEW_MUZZLE_VELOCITY = 260;
export const PREVIEW_GRAVITY = 9.81;
export const PREVIEW_DRAG = 0.00018;

const _predImpact = new THREE.Vector3();
const _discEuler = new THREE.Euler();
export function predictImpact(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  v0 = PREVIEW_MUZZLE_VELOCITY,
  g = PREVIEW_GRAVITY,
  drag = PREVIEW_DRAG
): BallisticPrediction | null {
  const r: ImpactResult = quickImpact(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, v0, g, drag);
  if (!(r.tof > 0) || !Number.isFinite(r.y)) return null;
  _predImpact.set(r.x, r.y, r.z);
  return {
    impact: _predImpact.clone(),
    range: r.range,
    tof: r.tof,
    apex: r.apex,
    kind: r.kind,
  };
}

/**
 * 纯弹道高度采样（不做地形碰撞）：给定炮口、水平射向 (dirX,dirZ)、仰角 elev，
 * 返回弹丸飞过水平距离 dh 时所在的世界高度 y（与 predictImpact 完全相同的 240 Hz 欧拉 + 二次阻力模型）。
 * 供“鼠标指哪打哪”反解仰角使用：地形起伏只会让弹丸提前撞地（由落点指示器如实显示），不改变解算单调性。
 */
export function trajectoryHeightAt(
  origin: THREE.Vector3,
  dirX: number,
  dirZ: number,
  elev: number,
  dh: number,
  v0 = PREVIEW_MUZZLE_VELOCITY,
  g = PREVIEW_GRAVITY,
  drag = PREVIEW_DRAG
): number {
  if (dh <= 0.25) return origin.y;
  const ce = Math.cos(elev);
  let px = origin.x, py = origin.y, pz = origin.z;
  let vx = dirX * ce * v0, vy = Math.sin(elev) * v0, vz = dirZ * ce * v0;
  const ox = px, oz = pz;
  const h = 1 / 240;
  let t = 0;
  let prevD = 0;
  while (t < 30) {
    const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const d = -drag * sp * h;
    vx += d * vx;
    vy += -g * h + d * vy;
    vz += d * vz;
    const nx = px + vx * h;
    const ny = py + vy * h;
    const nz = pz + vz * h;
    const ddx = nx - ox;
    const ddz = nz - oz;
    const dist = Math.sqrt(ddx * ddx + ddz * ddz);
    if (dist >= dh) {
      const f = (dh - prevD) / Math.max(1e-6, dist - prevD);
      return py + (ny - py) * f;
    }
    px = nx; py = ny; pz = nz;
    prevD = dist;
    t += h;
  }
  return -1e9;
}

/** 零分配弹道落点范围（兼容保留）：与 predictImpact 相同物理模型，返回水平射程（无落点时 0） */
export function predictImpactRange(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  v0 = PREVIEW_MUZZLE_VELOCITY,
  g = PREVIEW_GRAVITY,
  drag = PREVIEW_DRAG
): number {
  const p = predictImpact(origin, dir, v0, g, drag);
  return p ? p.range : 0;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function dashedCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  segments: number,
  fillRatio: number,
  lineWidth: number,
  color: string
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2 * fillRatio) / segments;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();
  }
}

/** 橙色地面落点标记（弹道落点指示器） */
function makeImpactTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S);
  const cx = S / 2;
  const cy = S / 2;
  ctx.clearRect(0, 0, S, S);
  // 外虚线环
  dashedCircle(ctx, cx, cy, 226, 36, 0.55, 7, 'rgba(255, 150, 64, 0.95)');
  // 中环
  dashedCircle(ctx, cx, cy, 168, 12, 0.72, 5, 'rgba(255, 178, 96, 0.85)');
  // 内实心细环
  ctx.strokeStyle = 'rgba(255, 205, 140, 0.9)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 92, 0, Math.PI * 2);
  ctx.stroke();
  // 四向定位括号
  ctx.strokeStyle = 'rgba(255, 160, 70, 0.95)';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const r0 = 238;
    const r1 = 196;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a - 0.12) * r1, cy + Math.sin(a - 0.12) * r1);
    ctx.stroke();
  }
  // 中央十字
  ctx.strokeStyle = 'rgba(255, 225, 180, 1)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * 16, cy + dy * 16);
    ctx.lineTo(cx + dx * 58, cy + dy * 58);
    ctx.stroke();
  }
  // 中心点
  ctx.fillStyle = 'rgba(255, 236, 205, 1)';
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fill();
  // 柔和光晕
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 110);
  g.addColorStop(0, 'rgba(255, 150, 60, 0.30)');
  g.addColorStop(1, 'rgba(255, 150, 60, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, 110, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 橙色落点图钉（billboard：菱形括号 + 内虚线圈 + 中心点，掠射角下也清晰可见） */
function makeImpactPinTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S);
  const cx = S / 2;
  const cy = S / 2;
  ctx.clearRect(0, 0, S, S);
  // 菱形四个顶点 + 顶点处 L 形括号
  const R = 104;
  const pts: Array<[number, number]> = [
    [cx, cy - R],
    [cx + R, cy],
    [cx, cy + R],
    [cx - R, cy],
  ];
  ctx.strokeStyle = 'rgba(255, 160, 72, 0.96)';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < 4; i++) {
    const p0 = pts[i];
    const pPrev = pts[(i + 3) % 4];
    const pNext = pts[(i + 1) % 4];
    const l = 0.34;
    ctx.beginPath();
    ctx.moveTo(p0[0] + (pPrev[0] - p0[0]) * l, p0[1] + (pPrev[1] - p0[1]) * l);
    ctx.lineTo(p0[0], p0[1]);
    ctx.lineTo(p0[0] + (pNext[0] - p0[0]) * l, p0[1] + (pNext[1] - p0[1]) * l);
    ctx.stroke();
  }
  // 内虚线圈
  dashedCircle(ctx, cx, cy, 46, 10, 0.52, 5, 'rgba(255, 205, 140, 0.9)');
  // 中心点 + 十字
  ctx.strokeStyle = 'rgba(255, 236, 208, 1)';
  ctx.lineWidth = 5;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * 10, cy + dy * 10);
    ctx.lineTo(cx + dx * 28, cy + dy * 28);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 240, 215, 1)';
  ctx.beginPath();
  ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 场景指示器：仅保留预测弹药落点标记（贴地落点环 + 脉冲环 + 悬浮图钉 + 标线）
 *  —— 全部启用深度测试（depthTest: true）：被沙丘脊 / 棱镜晶柱 / 残骸 / 岩石 / 台地遮挡的部分逐像素隐藏，不再穿透遮挡物。 */
export class Indicators {
  private scene: THREE.Scene;
  private impactTex: THREE.CanvasTexture;

  private impactGroup: THREE.Group;
  private impactMesh: THREE.Mesh;
  private impactGeom: THREE.PlaneGeometry;
  private impactMat: THREE.MeshBasicMaterial;
  private impactPulse: THREE.Mesh;
  private pulseGeom: THREE.RingGeometry;
  private impactPulseMat: THREE.MeshBasicMaterial;
  private pinTex: THREE.CanvasTexture;
  private pinSprite: THREE.Sprite;
  private pinMat: THREE.SpriteMaterial;
  private stemLine: THREE.Line;
  private stemGeom: THREE.BufferGeometry;
  private stemMat: THREE.LineBasicMaterial;

  private time = 0;
  private pinPos = new THREE.Vector3();
  lastPred: BallisticPrediction | null = null;
  /** 落点是否被地形 / 遮挡体挡住（CPU 侧视线判定，仅用于调试状态；渲染隐藏由 GPU 深度测试完成） */
  occluded = false;
  /** 上一次贴地重建的落点 / 半径 / 表面类型（用于判断是否需要重算顶点高度） */
  private discX = NaN;
  private discY = NaN;
  private discZ = NaN;
  private discR = -1;
  private discKind = '';

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.impactTex = makeImpactTexture();
    this.impactTex.center.set(0.5, 0.5);

    // ---- 落点指示器：贴地双层环 + 脉冲扩散环 ----
    this.impactGroup = new THREE.Group();
    this.impactGroup.visible = false;
    scene.add(this.impactGroup);

    this.impactMat = new THREE.MeshBasicMaterial({
      map: this.impactTex,
      transparent: true,
      opacity: 0.95,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    // 细分平面：顶点 Y 每帧按沙面高度重建（贴合沙丘起伏，斜坡上不会被沙体切穿）
    this.impactGeom = new THREE.PlaneGeometry(2, 2, 20, 20);
    this.impactGeom.rotateX(-Math.PI / 2);
    this.impactMesh = new THREE.Mesh(this.impactGeom, this.impactMat);
    this.impactMesh.position.y = 0;
    this.impactMesh.renderOrder = 20;
    this.impactMesh.frustumCulled = false;
    this.impactGroup.add(this.impactMesh);

    this.impactPulseMat = new THREE.MeshBasicMaterial({
      color: 0xffa24a,
      transparent: true,
      opacity: 0.5,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    this.pulseGeom = new THREE.RingGeometry(0.93, 1.0, 72);
    this.pulseGeom.rotateX(-Math.PI / 2);
    this.impactPulse = new THREE.Mesh(this.pulseGeom, this.impactPulseMat);
    this.impactPulse.position.y = 0;
    this.impactPulse.renderOrder = 19;
    this.impactPulse.frustumCulled = false;
    this.impactGroup.add(this.impactPulse);

    // ---- 落点悬浮图钉 + 竖直标线：低掠射角 / 远距离仍可辨识落点 ----
    // 注意：depthTest 必须为 true —— 图钉与标线同样受场景深度遮挡，被棱镜 / 残骸 / 沙丘脊挡住时不可见
    this.pinTex = makeImpactPinTexture();
    this.pinMat = new THREE.SpriteMaterial({
      map: this.pinTex,
      transparent: true,
      opacity: 0.95,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      sizeAttenuation: true,
    });
    this.pinSprite = new THREE.Sprite(this.pinMat);
    this.pinSprite.renderOrder = 35;
    this.pinSprite.frustumCulled = false;
    this.pinSprite.visible = false;
    scene.add(this.pinSprite);

    this.stemGeom = new THREE.BufferGeometry();
    this.stemGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
    this.stemGeom.setDrawRange(0, 2);
    this.stemMat = new THREE.LineBasicMaterial({
      color: 0xff9a4a,
      transparent: true,
      opacity: 0.55,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.stemLine = new THREE.Line(this.stemGeom, this.stemMat);
    this.stemLine.renderOrder = 34;
    this.stemLine.frustumCulled = false;
    this.stemLine.visible = false;
    scene.add(this.stemLine);
  }

  /** 落点环顶点重建（局部坐标）：命中地形时顶点 Y = 世界沙面高度（组原点 y=0，无旋转 → 局部即世界）；
   *  命中遮挡体时组被摆到命中点并旋转为「贴着表面、法线朝向射手」的竖直面，局部 XZ 即切平面，局部 Y(=法线) 只做微小抬升防 Z-fighting。 */
  private rebuildDisc(impact: THREE.Vector3, radius: number, kind: string): void {
    const onTerrain = kind === 'terrain';
    const lift = 0.07 + radius * 0.012; // 远距离按比例抬高：避免深度精度不足产生闪烁
    const pos = this.impactGeom.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const n = pos.count;
    for (let i = 0; i < n; i++) {
      const ux = arr[i * 3];
      const uz = arr[i * 3 + 2];
      arr[i * 3 + 1] = onTerrain ? groundAt(impact.x + ux * radius, impact.z + uz * radius) + lift : lift;
    }
    pos.needsUpdate = true;
  }

  /** 每帧更新：muzzle 为炮口世界位姿，camera 用于保持落点标记屏幕尺寸适中 */
  update(dt: number, muzzle: { origin: THREE.Vector3; dir: THREE.Vector3 }, camera: THREE.Camera): BallisticPrediction | null {
    this.time += dt;
    const { origin, dir } = muzzle;

    // 弹药落点预测（地形 + 遮挡体取最早命中）
    const pred = predictImpact(origin, dir);
    this.lastPred = pred;
    if (!pred) {
      this.impactGroup.visible = false;
      this.pinSprite.visible = false;
      this.stemLine.visible = false;
      this.occluded = false;
      return null;
    }
    const impact = pred.impact;
    const onTerrain = pred.kind === 'terrain';

    // 落点是否被地形 / 遮挡体挡住（调试状态用）
    const cam = camera.position;
    this.occluded = isOccludedFrom(cam.x, cam.y, cam.z, impact.x, impact.y, impact.z);

    this.impactGroup.visible = true;
    // 地形：贴地大环；遮挡体（晶柱/残骸/岩石/台地/环轨/敌坦）：较小的贴面环，沿表面法线朝向射手
    const radius = onTerrain ? 4.2 + pred.range * 0.011 : 2.4 + pred.range * 0.007;
    const pulse = 1 + 0.045 * Math.sin(this.time * 5.5);
    const lift = 0.07 + radius * 0.012;
    // 遮挡体表面法线近似 = 弹道水平来向的反方向（指向射手一侧）；竖直面法线 = +Z 经 Ry(yaw) 旋转后得到
    const hl = Math.hypot(dir.x, dir.z) || 1;
    const nx = -dir.x / hl;
    const nz = -dir.z / hl;
    // 贴地顶点重建：落点移动 > 4 cm / 半径变化 > 2% / 表面类型变化 时重算
    const moved = Math.abs(impact.x - this.discX) + Math.abs(impact.y - this.discY) + Math.abs(impact.z - this.discZ) > 0.04;
    if (moved || Math.abs(radius - this.discR) > radius * 0.02 || pred.kind !== this.discKind) {
      this.discX = impact.x;
      this.discY = impact.y;
      this.discZ = impact.z;
      this.discR = radius;
      this.discKind = pred.kind;
      this.rebuildDisc(impact, radius, pred.kind);
    }
    if (onTerrain) {
      // 组原点固定在世界 XZ（顶点 Y 为世界高度）；XZ 脉冲缩放围绕落点中心
      this.impactGroup.position.set(impact.x, 0, impact.z);
      this.impactGroup.quaternion.identity();
    } else {
      // 顶点为局部坐标：组原点 = 命中点，绕 X 立起 π/2 再绕 Y 转到法线方向（局部 +Y → 水平法线 (nx,0,nz)）
      this.impactGroup.position.set(impact.x, impact.y, impact.z);
      this.impactGroup.quaternion.setFromEuler(_discEuler.set(Math.PI / 2, Math.atan2(nx, nz), 0, 'YXZ'));
    }
    this.impactMesh.scale.set(pulse, 1, pulse);
    this.impactTex.rotation = this.time * 0.22;

    // 扩散脉冲环：半径由 0.55R 扩至 1.45R 并淡出；地形命中时顶点逐帧贴合沙面，遮挡体命中时在切平面内扩散
    const ph = (this.time * 0.85) % 1;
    const pr = radius * (0.55 + ph * 0.95);
    const ppos = this.pulseGeom.getAttribute('position') as THREE.BufferAttribute;
    const parr = ppos.array as Float32Array;
    const pn = ppos.count;
    if (onTerrain) {
      this.impactPulse.position.y = 0;
      for (let i = 0; i < pn; i++) {
        const ux = parr[i * 3];
        const uz = parr[i * 3 + 2];
        parr[i * 3 + 1] = groundAt(impact.x + ux * pr, impact.z + uz * pr) + lift + 0.03 * (1 - ph);
      }
    } else {
      // 遮挡体命中：局部平面内扩散，沿法线抬升 lift 防穿插
      this.impactPulse.position.y = 0;
      for (let i = 0; i < pn; i++) parr[i * 3 + 1] = lift + 0.02;
    }
    ppos.needsUpdate = true;
    this.impactPulse.scale.set(pr, 1, pr);
    this.impactPulseMat.opacity = 0.55 * (1 - ph) * (1 - ph);

    // 悬浮图钉：地形落点在图钉位于落点正上方；遮挡体落点则沿表面法线向射手一侧浮出，避免埋进晶柱/残骸内部
    const stemH = 5.2 + pred.range * 0.004;
    let stemX: number, stemY: number, stemZ: number;
    if (onTerrain) {
      stemX = impact.x;
      stemY = impact.y + lift + 0.25;
      stemZ = impact.z;
      this.pinPos.set(impact.x, impact.y + lift + stemH, impact.z);
    } else {
      const out = 1.0 + radius * 0.3;
      stemX = impact.x + nx * 0.06;
      stemY = impact.y;
      stemZ = impact.z + nz * 0.06;
      this.pinPos.set(impact.x + nx * out, impact.y + stemH * 0.5, impact.z + nz * out);
    }
    const pinPos = this.pinPos;
    const pinCamDist = cam.distanceTo(pinPos);
    this.pinSprite.position.copy(pinPos);
    this.pinSprite.scale.setScalar(Math.max(1.4, pinCamDist * 0.046) * (1 + 0.05 * Math.sin(this.time * 5.5)));
    this.pinMat.opacity = 0.86 + 0.12 * Math.sin(this.time * 5.5);
    this.pinSprite.visible = true;
    const stemArr = this.stemGeom.getAttribute('position') as THREE.BufferAttribute;
    stemArr.setXYZ(0, stemX, stemY, stemZ);
    stemArr.setXYZ(1, pinPos.x, pinPos.y, pinPos.z);
    stemArr.needsUpdate = true;
    this.stemLine.visible = true;
    return pred;
  }

  get debugState(): {
    impactVisible: boolean;
    predRange: number | null;
    predTof: number | null;
    predKind: string | null;
    occluded: boolean;
    pinDepthTest: boolean;
    stemDepthTest: boolean;
  } {
    return {
      impactVisible: this.impactGroup.visible && this.pinSprite.visible && !this.occluded,
      predRange: this.lastPred ? this.lastPred.range : null,
      predTof: this.lastPred ? this.lastPred.tof : null,
      predKind: this.lastPred ? this.lastPred.kind : null,
      occluded: this.occluded,
      pinDepthTest: this.pinMat.depthTest,
      stemDepthTest: this.stemMat.depthTest,
    };
  }
}