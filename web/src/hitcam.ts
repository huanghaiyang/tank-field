// ---------------------------------------------------------------------------
// v13：命中三维剖面（HIT X-RAY）—— 整车纵向剖切
//   · 单一竖直 X 法向剖切平面：沿车体中心线附近（x = ±0.55 m）切开，移除靠近镜头的一半外壳
//   · 外壳与内部模块共用同一 clippingPlane；剖面盖板 / 1 m 网格参考 / 地面基线 / 1 m 比例尺
//   · 相机正对剖面，整车（履带 → 炮塔顶、车尾 → 车头）完整入画；弹道从车外入射点画到侵入终点
//   · 任意命中部位 / 任意入射方位均显示整车剖面 + 内部模块 + 弹道，不再只剩尾段
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TANK_MODULES, sectionVisibleModules, type HitReport } from './armor';

export const HITCAM_W = 304;
export const HITCAM_H = 170;

/** 剖切平面相对中心线的横向偏移（m）：靠近入射侧，保留另一侧油箱 / 弹药架的合理余量 */
const SECTION_OFFSET = 0.55;
/** 整车外形包络（局部系，m），用于相机取景与参考线尺寸 */
const EXTENT = { minY: 0.0, maxY: 3.32, halfZ: 3.85 };

/** 生成 1 m 比例尺标签纹理（画布精灵） */
function makeScaleLabel(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 48;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillStyle = '#e8eef2';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('1 m', cv.width / 2, cv.height / 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class HitCam {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private pivot = new THREE.Group();
  private content = new THREE.Group();
  private plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), SECTION_OFFSET);
  private shellMat: THREE.MeshStandardMaterial;
  private moduleMats = new Map<string, THREE.MeshStandardMaterial>();
  private rayMat: THREE.MeshBasicMaterial;
  private rayMesh: THREE.Mesh;
  private entryDot: THREE.Mesh;
  private stopDot: THREE.Mesh;
  private stopMat: THREE.MeshBasicMaterial;
  private sectionPanel: THREE.Mesh;
  private scaleBar: THREE.Group;
  private cutSide: 1 | -1 = 1;
  private cameraPosVec = new THREE.Vector3();
  private visibleModules: string[] = [];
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

    this.camera = new THREE.PerspectiveCamera(30, HITCAM_W / HITCAM_H, 0.1, 60);
    this.camera.position.set(0, 0.15, 9.4);
    this.camera.lookAt(0, 0.05, 0);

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

    // 外形壳：单一切片材质（DoubleSide，剖面内侧可见），与模块共用同一剖切平面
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
      mesh.frustumCulled = false; // 剖切会改变包围盒，禁用视锥剔除以避免裁到一半时整体消失
    });
    this.content.add(model);

    // 内部模块（盒体 + 轮廓线），材质同样挂接剖切平面
    for (const m of TANK_MODULES) {
      if (m.noVisual || m.boxes.length === 0) continue;
      const mat = new THREE.MeshStandardMaterial({
        color: m.color,
        metalness: 0.5,
        roughness: 0.46,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
        clippingPlanes: [this.plane],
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
          new THREE.LineBasicMaterial({
            color: 0x0b1116,
            transparent: true,
            opacity: 0.6,
            clippingPlanes: [this.plane],
          })
        );
        edge.position.copy(mesh.position);
        this.content.add(edge);
      }
    }

    // 弹道线 / 入射点 / 终点（不挂剖切平面，保证车外段到侵入终点完整可见）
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

    // 半透明剖面盖板（落在剖切平面上），附 1 m 网格参考
    const panelH = EXTENT.maxY - EXTENT.minY + 0.2;
    const panelGeo = new THREE.PlaneGeometry(EXTENT.halfZ * 2 + 0.4, panelH);
    panelGeo.rotateY(Math.PI / 2);
    this.sectionPanel = new THREE.Mesh(
      panelGeo,
      new THREE.MeshStandardMaterial({
        color: 0x6f8798,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.sectionPanel.position.set(0, (EXTENT.minY + EXTENT.maxY) / 2, 0);
    this.content.add(this.sectionPanel);

    const gridPos: number[] = [];
    const zSpan = EXTENT.halfZ + 0.2;
    const yTop = EXTENT.maxY;
    for (let z = -Math.floor(zSpan); z <= Math.floor(zSpan); z += 1) {
      gridPos.push(0, 0, z, 0, yTop, z);
    }
    for (let y = 1; y <= Math.floor(yTop); y += 1) {
      gridPos.push(0, y, -zSpan, 0, y, zSpan);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPos, 3));
    const grid = new THREE.LineSegments(
      gridGeo,
      new THREE.LineBasicMaterial({ color: 0x9fb6c4, transparent: true, opacity: 0.25 })
    );
    this.sectionPanel.add(grid);

    // 地面基线（履带触地高度，沿车长方向）
    const groundGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.01, -EXTENT.halfZ - 0.2),
      new THREE.Vector3(0, 0.01, EXTENT.halfZ + 0.2),
    ]);
    const groundLine = new THREE.Line(
      groundGeo,
      new THREE.LineBasicMaterial({ color: 0x888f96, transparent: true, opacity: 0.7 })
    );
    this.content.add(groundLine);

    // 1 m 比例尺（靠近镜头一侧地面）
    this.scaleBar = new THREE.Group();
    const barMat = new THREE.MeshBasicMaterial({ color: 0xe8eef2 });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 1.0), barMat);
    this.scaleBar.add(bar);
    for (const tz of [-0.5, 0.5]) {
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.03), barMat);
      tick.position.set(0, 0.02, tz);
      this.scaleBar.add(tick);
    }
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: makeScaleLabel(), transparent: true, depthTest: false })
    );
    sprite.scale.set(0.5, 0.22, 1);
    sprite.position.set(0, 0.32, 0);
    this.scaleBar.add(sprite);
    this.content.add(this.scaleBar);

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

    const entry = new THREE.Vector3(rep.entryLocal[0], rep.entryLocal[1], rep.entryLocal[2]);
    const dir = new THREE.Vector3(rep.dirLocal[0], rep.dirLocal[1], rep.dirLocal[2]).normalize();
    const stop = new THREE.Vector3(rep.stopLocal[0], rep.stopLocal[1], rep.stopLocal[2]);

    // 剖切侧：取入射点 x 侧；正中入射（首上 / 尾舱 / 顶甲）退回入射方向 x 分量
    let sx = entry.x;
    if (Math.abs(sx) < 0.05) sx = dir.x;
    this.cutSide = sx >= 0 ? 1 : -1;
    const side = this.cutSide;

    // 竖直 X 法向平面：保留半空间 side·x ≤ offset；靠近镜头（入射侧）的一半被裁掉
    this.plane.setFromNormalAndCoplanarPoint(
      new THREE.Vector3(-side, 0, 0),
      new THREE.Vector3(side * SECTION_OFFSET, 0, 0)
    );
    this.sectionPanel.position.x = side * SECTION_OFFSET;
    this.scaleBar.position.x = side * 1.35;

    // 相机正对剖面：车长（Z）水平、车高（Y）竖直；按包络取景，保证履带—炮塔完整入画、不裁头尾
    const aspect = HITCAM_W / HITCAM_H;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfH = (EXTENT.maxY - EXTENT.minY) / 2 + 0.22;
    const halfW = EXTENT.halfZ + 0.35;
    const dist = Math.max(halfH / tanHalf, halfW / (tanHalf * aspect)) + 0.6;
    this.camera.position.set(side * dist, 0.15, 0);
    this.camera.lookAt(0, 0.05, 0);
    this.cameraPosVec.copy(this.camera.position);

    // 弹道：车外 2.4 m → 侵入终点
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

    this.visibleModules = sectionVisibleModules(TANK_MODULES, side, SECTION_OFFSET);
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

  debug(): {
    active: boolean;
    age: number;
    report: HitReport | null;
    cutPlane: { normal: [number, number, number]; constant: number; side: 1 | -1; offset: number };
    cameraPos: [number, number, number];
    visibleModules: string[];
  } {
    return {
      active: this.active,
      age: Number(this.age.toFixed(2)),
      report: this.report,
      cutPlane: {
        normal: [this.plane.normal.x, this.plane.normal.y, this.plane.normal.z],
        constant: Number(this.plane.constant.toFixed(4)),
        side: this.cutSide,
        offset: SECTION_OFFSET,
      },
      cameraPos: [this.cameraPosVec.x, this.cameraPosVec.y, this.cameraPosVec.z],
      visibleModules: [...this.visibleModules],
    };
  }
}
