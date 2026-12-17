import * as THREE from 'three';

/** 弹道落点预测（与 Rust /api/fire 相同的 240 Hz 半隐式欧拉 + 二次阻力模型） */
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
  const v = dir.clone().normalize().multiplyScalar(v0);
  const p = origin.clone();
  const h = 1 / 240;
  const maxT = 40;
  let t = 0;
  let apex = p.y;
  while (t < maxT) {
    const sp = v.length();
    // 二次阻力加速度 a = -drag·|v|·v，叠加 -g（与 server/src/main.rs 一致）
    v.x += -drag * sp * v.x * h;
    v.y += (-g - drag * sp * v.y) * h;
    v.z += -drag * sp * v.z * h;
    const nx = p.x + v.x * h;
    const ny = p.y + v.y * h;
    const nz = p.z + v.z * h;
    if (ny <= 0 && p.y > 0) {
      const f = p.y / (p.y - ny);
      const ix = p.x + (nx - p.x) * f;
      const iz = p.z + (nz - p.z) * f;
      return {
        impact: new THREE.Vector3(ix, 0, iz),
        range: Math.hypot(ix - origin.x, iz - origin.z),
        tof: t + h * f,
        apex,
      };
    }
    p.set(nx, ny, nz);
    t += h;
    if (ny > apex) apex = ny;
    if (p.y < -80) break;
  }
  return null;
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

/** 青色 3D 瞄准准星（炮口指向指示器） */
function makeReticleTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S);
  const cx = S / 2;
  const cy = S / 2;
  ctx.clearRect(0, 0, S, S);
  // 外圈：4 段弧 + 4 个缺口
  dashedCircle(ctx, cx, cy, 86, 4, 0.62, 5, 'rgba(95, 227, 255, 0.95)');
  // 内细圈
  dashedCircle(ctx, cx, cy, 54, 12, 0.4, 2.5, 'rgba(95, 227, 255, 0.55)');
  // 十字刻度（带中心留空）
  ctx.strokeStyle = 'rgba(160, 240, 255, 0.95)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const ticks: Array<[number, number, number, number]> = [
    [cx, cy - 110, cx, cy - 60],
    [cx, cy + 60, cx, cy + 110],
    [cx - 110, cy, cx - 60, cy],
    [cx + 60, cy, cx + 110, cy],
  ];
  for (const [x0, y0, x1, y1] of ticks) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  // 中心点
  ctx.fillStyle = 'rgba(210, 250, 255, 1)';
  ctx.beginPath();
  ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
  ctx.fill();
  // 四角菱形标记
  ctx.strokeStyle = 'rgba(95, 227, 255, 0.7)';
  ctx.lineWidth = 3;
  for (const a of [45, 135, 225, 315]) {
    const rad = (a * Math.PI) / 180;
    const px = cx + Math.cos(rad) * 104;
    const py = cy + Math.sin(rad) * 104;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rad + Math.PI / 4);
    ctx.strokeRect(-6, -6, 12, 12);
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 橙色地面落点标记（弹药落点指示器） */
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

/** 场景指示器：炮口瞄准准星（青色）+ 预测弹药落点标记（橙色） */
export class Indicators {
  private scene: THREE.Scene;
  private reticleTex: THREE.CanvasTexture;
  private impactTex: THREE.CanvasTexture;

  private aimSprite: THREE.Sprite;
  private aimMat: THREE.SpriteMaterial;
  private aimLine: THREE.Line;
  private aimLineGeom: THREE.BufferGeometry;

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
  lastPred: BallisticPrediction | null = null;
  private lastAimPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.reticleTex = makeReticleTexture();
    this.impactTex = makeImpactTexture();

    // ---- 瞄准指示器：炮口指向准星 + 青色指向线 ----
    this.aimMat = new THREE.SpriteMaterial({
      map: this.reticleTex,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      sizeAttenuation: true,
    });
    this.aimSprite = new THREE.Sprite(this.aimMat);
    this.aimSprite.renderOrder = 40;
    this.aimSprite.frustumCulled = false;
    scene.add(this.aimSprite);

    this.aimLineGeom = new THREE.BufferGeometry();
    this.aimLineGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
    this.aimLineGeom.setDrawRange(0, 2);
    this.aimLine = new THREE.Line(
      this.aimLineGeom,
      new THREE.LineBasicMaterial({
        color: 0x58e3ff,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    this.aimLine.frustumCulled = false;
    scene.add(this.aimLine);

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

  /** 每帧更新：muzzle 为炮口世界位姿，camera 用于保持准星屏幕尺寸恒定 */
  update(dt: number, muzzle: { origin: THREE.Vector3; dir: THREE.Vector3 }, camera: THREE.Camera): BallisticPrediction | null {
    this.time += dt;
    const { origin, dir } = muzzle;

    // 准星位置：沿炮口轴线前进 480 m；若炮口向下指向地面则停在轴线与地面的交点处
    let aimDist = 480;
    if (dir.y < -1e-4) {
      const tg = origin.y / -dir.y;
      if (tg > 6 && tg < aimDist) aimDist = tg;
    }
    this.lastAimPos.copy(origin).addScaledVector(dir, aimDist);
    if (dir.y < -1e-4 && aimDist < 480) this.lastAimPos.y = Math.max(this.lastAimPos.y, 0.25);
    this.aimSprite.position.copy(this.lastAimPos);
    const camDist = camera.position.distanceTo(this.lastAimPos);
    this.aimSprite.scale.setScalar(Math.max(2.5, camDist * 0.058));
    this.aimMat.opacity = 0.82 + 0.14 * Math.sin(this.time * 4.2);
    this.aimSprite.visible = true;

    const arr = this.aimLineGeom.getAttribute('position') as THREE.BufferAttribute;
    arr.setXYZ(0, origin.x, origin.y, origin.z);
    arr.setXYZ(1, this.lastAimPos.x, this.lastAimPos.y, this.lastAimPos.z);
    arr.needsUpdate = true;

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
    this.impactGroup.position.set(pred.impact.x, lift, pred.impact.z);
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
    const pinPos = new THREE.Vector3(pred.impact.x, lift + stemH, pred.impact.z);
    const pinCamDist = camera.position.distanceTo(pinPos);
    this.pinSprite.position.copy(pinPos);
    this.pinSprite.scale.setScalar(Math.max(1.4, pinCamDist * 0.046) * (1 + 0.05 * Math.sin(this.time * 5.5)));
    this.pinMat.opacity = 0.86 + 0.12 * Math.sin(this.time * 5.5);
    this.pinSprite.visible = true;
    const stemArr = this.stemGeom.getAttribute('position') as THREE.BufferAttribute;
    stemArr.setXYZ(0, pred.impact.x, lift + 0.25, pred.impact.z);
    stemArr.setXYZ(1, pinPos.x, pinPos.y, pinPos.z);
    stemArr.needsUpdate = true;
    this.stemLine.visible = true;
    return pred;
  }

  get debugState(): { aimVisible: boolean; impactVisible: boolean; predRange: number | null; predTof: number | null } {
    return {
      aimVisible: this.aimSprite.visible,
      impactVisible: this.impactGroup.visible && this.pinSprite.visible,
      predRange: this.lastPred ? this.lastPred.range : null,
      predTof: this.lastPred ? this.lastPred.tof : null,
    };
  }
}