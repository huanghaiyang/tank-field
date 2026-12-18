// ---------------------------------------------------------------------------
// v12：命中三维剖面（HIT X-RAY）—— 独立的小型 WebGL 画布，与主场景分开渲染，不影响主渲染统计/后期
//   · 克隆敌坦外形 → 单一剖切材质（局部裁剪平面 clippingPlanes = [plane]，正对射手一侧被裁掉）
//   · 内部模块（弹药架 / 自动装弹机 / 炮闩 / 动力包 / 油箱 / 乘员舱 / 驾驶舱）以实体盒体渲染
//   · 弹道线：从入射点外侧 2.4 m 沿入射方向画到「侵入终点」（击穿 = 内部深度，未击穿 = 嵌入装甲 0.12 m）
//   · 命中模块高亮为赤红发光；相机对准命中外法线，坦克绕质心旋转到正对镜头
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TANK_MODULES, type HitReport } from './armor';

export const HITCAM_W = 304;
export const HITCAM_H = 170;

export class HitCam {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private pivot = new THREE.Group();
  private content = new THREE.Group();
  private plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e6);
  private shellMat: THREE.MeshStandardMaterial;
  private moduleMats = new Map<string, THREE.MeshStandardMaterial>();
  private rayMat: THREE.MeshBasicMaterial;
  private rayMesh: THREE.Mesh;
  private entryDot: THREE.Mesh;
  private stopDot: THREE.Mesh;
  private stopMat: THREE.MeshBasicMaterial;
  private active = false;
  private age = 0;
  private acc = 0;
  /** 自动收起时间（秒）；探针可设 autoHide=false 保持画面 */
  holdSec = 9;
  autoHide = true;
  report: HitReport | null = null;

  constructor(canvas: HTMLCanvasElement, source: THREE.Object3D) {
    this.canvas = canvas;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.setSize(HITCAM_W, HITCAM_H, false);
    r.localClippingEnabled = true;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.02;
    this.renderer = r;

    this.camera = new THREE.PerspectiveCamera(28, HITCAM_W / HITCAM_H, 0.1, 60);
    this.camera.position.set(0, 1.35, 9.4);
    this.camera.lookAt(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(r);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.85;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x3a2a1e, 0.85);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff2dc, 2.5);
    key.position.set(4.5, 7, 9);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6fd6ff, 1.5);
    rim.position.set(-6, 3, -5);
    this.scene.add(rim);

    // 外形壳：单一切片材质（DoubleSide，剖面内侧可见）
    this.shellMat = new THREE.MeshStandardMaterial({
      color: 0x8794a4,
      metalness: 0.72,
      roughness: 0.44,
      side: THREE.DoubleSide,
      clippingPlanes: [this.plane],
    });
    const model = source.clone(true);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = this.shellMat;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false; // 剖切会改变包围盒，禁用视锥剔除以避免裁切平面切到一半时整体消失
    });
    this.content.add(model);

    // 内部模块
    for (const m of TANK_MODULES) {
      if (m.noVisual || m.boxes.length === 0) continue;
      const mat = new THREE.MeshStandardMaterial({
        color: m.color,
        metalness: 0.5,
        roughness: 0.46,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });
      this.moduleMats.set(m.id, mat);
      for (const b of m.boxes) {
        const w = b.max[0] - b.min[0];
        const h = b.max[1] - b.min[1];
        const d = b.max[2] - b.min[2];
        const geo = new THREE.BoxGeometry(w, h, d);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set((b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5);
        this.content.add(mesh);
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color: 0x0b1116, transparent: true, opacity: 0.6 })
        );
        edge.position.copy(mesh.position);
        this.content.add(edge);
      }
    }

    // 弹道线 / 入射点 / 终点
    this.rayMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    this.rayMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 8, 1, true), this.rayMat);
    this.rayMesh.renderOrder = 5;
    this.content.add(this.rayMesh);

    this.entryDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, depthTest: false, transparent: true, opacity: 1 })
    );
    this.entryDot.renderOrder = 6;
    this.content.add(this.entryDot);

    this.stopMat = new THREE.MeshBasicMaterial({ color: 0xff5648, depthTest: false, transparent: true, opacity: 1 });
    this.stopDot = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 10), this.stopMat);
    this.stopDot.renderOrder = 6;
    this.content.add(this.stopDot);

    // 车体局部系 y=0 为触地面，质心在 y≈1.65 → 让质心落在旋转中心
    this.content.position.set(0, -1.65, 0);
    this.pivot.add(this.content);
    this.scene.add(this.pivot);
  }

  get isActive(): boolean {
    return this.active;
  }

  show(rep: HitReport): void {
    this.report = rep;
    this.active = true;
    this.age = 0;
    this.acc = 0;
    const nOut = new THREE.Vector3(rep.localNormal[0], rep.localNormal[1], rep.localNormal[2]).normalize();
    const nIn = nOut.clone().negate();
    const entry = new THREE.Vector3(rep.entryLocal[0], rep.entryLocal[1], rep.entryLocal[2]);
    // 裁剪：保留切平面靠车体内侧的一半（nIn 指向内部 → 外侧壳被裁掉，露出剖面）
    this.plane.setFromNormalAndCoplanarPoint(nIn, entry.clone().addScaledVector(nIn, 0.02));
    this.pivot.quaternion.setFromUnitVectors(nOut, new THREE.Vector3(0, 0, 1));

    const dir = new THREE.Vector3(rep.dirLocal[0], rep.dirLocal[1], rep.dirLocal[2]).normalize();
    const stop = new THREE.Vector3(rep.stopLocal[0], rep.stopLocal[1], rep.stopLocal[2]);
    const from = entry.clone().addScaledVector(dir, -2.4);
    const to = stop.clone().addScaledVector(dir, 0.02);
    const len = Math.max(0.05, from.distanceTo(to));
    this.rayMesh.position.copy(from).add(to).multiplyScalar(0.5);
    this.rayMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.rayMesh.scale.set(1, len, 1);
    this.entryDot.position.copy(entry);
    this.stopDot.position.copy(to);
    const penCol = rep.penetrated ? 0xffb347 : 0x9fd8ff;
    this.rayMat.color.setHex(penCol);
    this.stopMat.color.setHex(rep.penetrated ? 0xff5648 : 0xbfe9ff);

    for (const [id, mat] of this.moduleMats) {
      const hit = id === rep.moduleId;
      if (hit) {
        mat.emissive.setHex(0xff3a1e);
        mat.emissiveIntensity = 1.5;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
      const def = TANK_MODULES.find((m) => m.id === id);
      mat.color.setHex(hit ? 0xffc27a : (def ? def.color : 0x888888));
    }
    this.renderNow();
  }

  hide(): void {
    this.active = false;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.age += dt;
    if (this.autoHide && this.age > this.holdSec) {
      this.hide();
      return;
    }
    this.acc += dt;
    if (this.acc >= 1 / 24) {
      this.acc = 0;
      this.renderNow();
    }
  }

  private renderNow(): void {
    this.scene.updateMatrixWorld(true);
    this.renderer.render(this.scene, this.camera);
  }

  debug(): { active: boolean; age: number; report: HitReport | null } {
    return { active: this.active, age: Number(this.age.toFixed(2)), report: this.report };
  }
}