import * as THREE from 'three';
import { groundAt } from './terrain';

/** 弹道落点预测（与 Rust /api/fire 相同的 240 Hz 半隐式欧拉 + 二次阻力模型；落点碰撞面 = 当前关卡地形高度场） */
export interface BallisticPrediction {
  impact: THREE.Vector3;
  range: number;
  tof: number;
  apex: number;
}

export const PREVIEW_MUZZLE_VELOCITY = 260;
export const PREVIEW_GRAVITY = 9.81;
export const PREVIEW_DRAG = 0.00018;

export function predictImpact(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  v0 = PREVIEW_MUZZLE_VELOCITY,
  g = PREVIEW_GRAVITY,
  drag = PREVIEW_DRAG
): BallisticPrediction | null {
  let dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const k = v0 / dl;
  let px = origin.x, py = origin.y, pz = origin.z;
  let vx = dir.x * k, vy = dir.y * k, vz = dir.z * k;
  const ox = px, oz = pz;
  const h = 1 / 240;
  let t = 0;
  let apex = py;
  let pg = groundAt(px, pz);
  let step = 0;
  while (t < 40) {
    const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const d = -drag * sp * h;
    vx += d * vx;
    vy += -g * h + d * vy;
    vz += d * vz;
    const nx = px + vx * h;
    const ny = py + vy * h;
    const nz = pz + vz * h;
    // 地形高度每 2 步采样一次（240 Hz → 120 Hz 碰撞检测，插值回推落点；480 Hz 下误差 < 1e-3 m）
    let ng = pg;
    if ((step & 1) === 0) ng = groundAt(nx, nz);
    if (ny <= ng && py >= pg) {
      const denom = py - pg - (ny - ng);
      const f = denom > 1e-9 ? Math.min(1, Math.max(0, (py - pg) / denom)) : 0;
      const ix = px + (nx - px) * f;
      const iz = pz + (nz - pz) * f;
      const iy = pg + (ng - pg) * f;
      return {
        impact: new THREE.Vector3(ix, iy, iz),
        range: Math.hypot(ix - ox, iz - oz),
        tof: t + h * f,
        apex,
      };
    }
    px = nx; py = ny; pz = nz;
    if ((step & 1) === 0) pg = ng;
    step++;
    t += h;
    if (ny > apex) apex = ny;
    if (py < -80) break;
  }
  return null;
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

/** 场景指示器：仅保留预测弹药落点标记（橙色落点环 + 脉冲环 + 悬浮图钉 + 标线） */
export class Indicators {
  private scene: THREE.Scene;
  private impactTex: THREE.CanvasTexture;

  private impactGroup: THREE.Group;
  private impactMesh: THREE.Mesh;
  private impactMat: THREE.MeshBasicMaterial;
  private impactPulse: THREE.Mesh;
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

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.impactTex = makeImpactTexture();

    // ---- 落点指示器：贴地双层环 + 脉冲扩散环 ----
    this.impactGroup = new THREE.Group();
    this.impactGroup.visible = false;
    scene.add(this.impactGroup);

    this.impactMat = new THREE.MeshBasicMaterial({
      map: this.impactTex,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    this.impactMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.impactMat);
    this.impactMesh.rotation.x = -Math.PI / 2;
    this.impactMesh.position.y = 0;
    this.impactMesh.renderOrder = 20;
    this.impactGroup.add(this.impactMesh);

    this.impactPulseMat = new THREE.MeshBasicMaterial({
      color: 0xffa24a,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    const ringGeo = new THREE.RingGeometry(0.93, 1.0, 72);
    this.impactPulse = new THREE.Mesh(ringGeo, this.impactPulseMat);
    this.impactPulse.rotation.x = -Math.PI / 2;
    this.impactPulse.position.y = 0.02;
    this.impactPulse.renderOrder = 19;
    this.impactGroup.add(this.impactPulse);

    // ---- 落点悬浮图钉 + 竖直标线：低掠射角 / 远距离仍可辨识落点 ----
    this.pinTex = makeImpactPinTexture();
    this.pinMat = new THREE.SpriteMaterial({
      map: this.pinTex,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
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
      depthTest: false,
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

  /** 每帧更新：muzzle 为炮口世界位姿，camera 用于保持落点标记屏幕尺寸适中 */
  update(dt: number, muzzle: { origin: THREE.Vector3; dir: THREE.Vector3 }, camera: THREE.Camera): BallisticPrediction | null {
    this.time += dt;
    const { origin, dir } = muzzle;

    // 弹药落点预测
    const pred = predictImpact(origin, dir);
    this.lastPred = pred;
    if (!pred) {
      this.impactGroup.visible = false;
      this.pinSprite.visible = false;
      this.stemLine.visible = false;
      return null;
    }
    this.impactGroup.visible = true;
    // 远距离时按比例抬高，避免地面深度精度不足导致标记被地表遮挡/闪烁
    const lift = 0.06 + pred.range * 0.0012;
    this.impactGroup.position.set(pred.impact.x, pred.impact.y + lift, pred.impact.z);
    const radius = 4.2 + pred.range * 0.011;
    const pulse = 1 + 0.045 * Math.sin(this.time * 5.5);
    this.impactMesh.scale.setScalar(radius * pulse);
    this.impactMesh.rotation.z = this.time * 0.22;
    // 扩散脉冲环：半径由 0.55R 扩至 1.45R 并淡出
    const ph = (this.time * 0.85) % 1;
    const pr = radius * (0.55 + ph * 0.95);
    this.impactPulse.scale.setScalar(pr);
    this.impactPulseMat.opacity = 0.55 * (1 - ph) * (1 - ph);

    // 悬浮图钉：位于落点正上方，恒定屏幕尺寸，随落点收缩脉冲
    const stemH = 5.2 + pred.range * 0.004;
    const pinPos = this.pinPos.set(pred.impact.x, pred.impact.y + lift + stemH, pred.impact.z);
    const pinCamDist = camera.position.distanceTo(pinPos);
    this.pinSprite.position.copy(pinPos);
    this.pinSprite.scale.setScalar(Math.max(1.4, pinCamDist * 0.046) * (1 + 0.05 * Math.sin(this.time * 5.5)));
    this.pinMat.opacity = 0.86 + 0.12 * Math.sin(this.time * 5.5);
    this.pinSprite.visible = true;
    const stemArr = this.stemGeom.getAttribute('position') as THREE.BufferAttribute;
    stemArr.setXYZ(0, pred.impact.x, pred.impact.y + lift + 0.25, pred.impact.z);
    stemArr.setXYZ(1, pinPos.x, pinPos.y, pinPos.z);
    stemArr.needsUpdate = true;
    this.stemLine.visible = true;
    return pred;
  }

  get debugState(): { impactVisible: boolean; predRange: number | null; predTof: number | null } {
    return {
      impactVisible: this.impactGroup.visible && this.pinSprite.visible,
      predRange: this.lastPred ? this.lastPred.range : null,
      predTof: this.lastPred ? this.lastPred.tof : null,
    };
  }
}