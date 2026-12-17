import * as THREE from 'three';
import type { FireSolution } from './api';

type V3 = THREE.Vector3;
const V3 = THREE.Vector3;

function makeRadialTexture(stops: Array<[number, string]>, size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRingTexture(size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.22, size / 2, size / 2, size * 0.48);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.72, 'rgba(190,240,255,0.15)');
  g.addColorStop(0.86, 'rgba(230,250,255,0.95)');
  g.addColorStop(1, 'rgba(140,220,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePuffTexture(base: [number, number, number], size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 26; i++) {
    const r = size * (0.10 + 0.16 * rnd());
    const x = size * (0.25 + 0.5 * rnd());
    const y = size * (0.25 + 0.5 * rnd());
    const a = 0.05 + 0.10 * rnd();
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const k = 0.75 + 0.5 * rnd();
    g.addColorStop(0, `rgba(${Math.round(base[0] * k)},${Math.round(base[1] * k)},${Math.round(base[2] * k)},${a})`);
    g.addColorStop(1, `rgba(${base[0]},${base[1]},${base[2]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface FxParticle {
  sprite: THREE.Sprite;
  vel: V3;
  age: number;
  life: number;
  size0: number;
  size1: number;
  op0: number;
  op1: number;
  grav: number;
  drag: number;
  spin: number;
}

interface FxRing {
  obj: THREE.Object3D;
  isSprite: boolean;
  age: number;
  life: number;
  from: number;
  to: number;
  mat: THREE.MeshBasicMaterial | THREE.SpriteMaterial;
}

interface FxCone {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  mat: THREE.MeshBasicMaterial;
}

interface LightSlot {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

export interface ShotOptions {
  /** player = 橙金弹道；enemy = 赤红弹道 */
  kind?: 'player' | 'enemy';
  /** 到达落点时是否自动触发爆炸特效（敌方炮弹由 AI 模块自行处理） */
  autoExplode?: boolean;
  /** 玩家/敌方炮弹落地回调（命中判定） */
  onImpact?: (impact: V3) => void;
}

interface ActiveShot {
  id: number;
  kind: 'player' | 'enemy';
  samples: V3[];
  tof: number;
  elapsed: number;
  progress: number;
  impact: V3;
  head: THREE.Sprite;
  light: LightSlot;
  trail: THREE.Line;
  trailMat: THREE.LineBasicMaterial;
  trailGeom: THREE.BufferGeometry;
  total: number;
  exploded: boolean;
  finished: boolean;
  fadeAfter: number;
  autoExplode: boolean;
  onImpact?: (impact: V3) => void;
}

interface MgTracer {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: V3;
  age: number;
  life: number;
}

// 固定 3 盏点光源（原 10 盏会让所有 PBR 材质片元多跑 10 次点光源循环；3 盏足够覆盖炮口/爆炸/APS 重叠）
const LIGHT_POOL_SIZE = 3;
const UP_Y = new V3(0, 1, 0);

export class Effects {
  private scene: THREE.Scene;
  private glowTex: THREE.CanvasTexture;
  private flashTex: THREE.CanvasTexture;
  private smokeTex: THREE.CanvasTexture;
  private dustTex: THREE.CanvasTexture;
  private fireTex: THREE.CanvasTexture;
  private ringTex: THREE.CanvasTexture;
  private particles: FxParticle[] = [];
  private rings: FxRing[] = [];
  private cones: FxCone[] = [];
  // 对象池：避免每次开火/爆炸/机枪射击时反复 new SpriteMaterial / Mesh / Geometry 造成 GC 卡顿
  private spritePool: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; key: string }> = [];
  private ringMeshPool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private conePool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private unitRingGeo = new THREE.RingGeometry(0.78, 1.0, 56);
  private unitConeGeo: THREE.ConeGeometry;
  private shotPos = new V3();
  /** 固定点光源池：场景中常驻，仅调强度/位置/颜色，开火不再增删灯光（避免着色器重编译卡顿） */
  private lightPool: LightSlot[] = [];
  private shots: ActiveShot[] = [];
  private mgTracers: MgTracer[] = [];
  private nextShotId = 1;
  shake = 0;
  /** 粒子密度倍率（画质菜单手动设定，0.25–1.5；仅缩放粒子数量，不改变单粒子质量/时长） */
  density = 1;
  /** 外部只读计数（调试/验收） */
  stats = { lightsCreated: 0, shotsSpawned: 0, bursts: 0 };
  /** 按密度缩放粒子数量（至少 1 个） */
  private dn(n: number): number {
    return Math.max(1, Math.round(n * Math.max(0.25, Math.min(1.5, this.density))));
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.glowTex = makeRadialTexture([
      [0.0, 'rgba(255,250,235,1)'],
      [0.22, 'rgba(255,196,110,0.95)'],
      [0.55, 'rgba(255,110,30,0.45)'],
      [1.0, 'rgba(255,70,10,0)'],
    ]);
    this.flashTex = makeRadialTexture([
      [0.0, 'rgba(255,255,250,1)'],
      [0.3, 'rgba(255,230,170,0.9)'],
      [0.7, 'rgba(255,150,60,0.35)'],
      [1.0, 'rgba(255,120,40,0)'],
    ]);
    this.fireTex = makeRadialTexture([
      [0.0, 'rgba(255,236,170,0.95)'],
      [0.35, 'rgba(255,140,40,0.8)'],
      [0.75, 'rgba(190,50,10,0.35)'],
      [1.0, 'rgba(60,20,5,0)'],
    ]);
    this.smokeTex = makePuffTexture([176, 176, 176]);
    this.dustTex = makePuffTexture([150, 126, 96]);
    this.ringTex = makeRingTexture();
    this.unitConeGeo = new THREE.ConeGeometry(0.55, 3.2, 18, 1, true);
    this.unitConeGeo.translate(0, 1.6, 0);

    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      const light = new THREE.PointLight(0xffa54a, 0, 40, 1.6);
      light.position.set(0, -50, 0);
      this.scene.add(light);
      this.lightPool.push({ light, age: 1, life: 0, peak: 0 });
      this.stats.lightsCreated++;
    }
  }

  /** 从精灵池取一个 Sprite/SpriteMaterial（同纹理+混合模式复用，只重置颜色/透明度/旋转） */
  private acquireSprite(
    tex: THREE.Texture,
    opt?: { color?: number; blending?: THREE.Blending; opacity?: number; rot?: number; depthTest?: boolean }
  ): { sprite: THREE.Sprite; mat: THREE.SpriteMaterial } {
    const blending = opt?.blending ?? THREE.NormalBlending;
    const depthTest = opt?.depthTest !== false;
    const key = `${tex.uuid}|${blending}|${depthTest ? 1 : 0}`;
    let entry: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; key: string } | undefined;
    for (let i = this.spritePool.length - 1; i >= 0; i--) {
      if (this.spritePool[i].key === key) {
        entry = this.spritePool.splice(i, 1)[0];
        break;
      }
    }
    if (!entry) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        blending,
        depthTest,
        fog: blending === THREE.AdditiveBlending ? false : true,
      });
      mat.userData.poolKey = key;
      entry = { sprite: new THREE.Sprite(mat), mat, key };
    }
    const { sprite, mat } = entry;
    mat.color.setHex(opt?.color ?? 0xffffff);
    mat.opacity = opt?.opacity ?? 1;
    mat.rotation = opt?.rot ?? 0;
    sprite.visible = true;
    return { sprite, mat };
  }

  private releaseSprite(sprite: THREE.Sprite): void {
    const mat = sprite.material as THREE.SpriteMaterial;
    this.scene.remove(sprite);
    if (this.spritePool.length < 700 && mat.userData.poolKey) {
      this.spritePool.push({ sprite, mat, key: mat.userData.poolKey as string });
    } else {
      mat.dispose();
    }
  }

  private acquireCone(pos: V3, dir: V3): FxCone {
    let entry = this.conePool.pop();
    if (!entry) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd28a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      entry = { mesh: new THREE.Mesh(this.unitConeGeo, mat), mat };
    }
    entry.mat.opacity = 0.9;
    entry.mesh.position.copy(pos);
    entry.mesh.quaternion.setFromUnitVectors(UP_Y, dir);
    entry.mesh.scale.set(1, 1, 1);
    this.scene.add(entry.mesh);
    const c: FxCone = { mesh: entry.mesh, age: 0, life: 0.11, mat: entry.mat };
    this.cones.push(c);
    return c;
  }

  private releaseCone(c: FxCone): void {
    this.scene.remove(c.mesh);
    if (this.conePool.length < 32) this.conePool.push({ mesh: c.mesh, mat: c.mat });
    else c.mat.dispose();
  }

  private acquireRingMesh(pos: V3, life: number, from: number, to: number): FxRing {
    let entry = this.ringMeshPool.pop();
    if (!entry) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffcf9a,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const mesh = new THREE.Mesh(this.unitRingGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      entry = { mesh, mat };
    }
    entry.mesh.position.set(pos.x, pos.y + 0.12, pos.z);
    entry.mesh.scale.setScalar(from);
    entry.mat.opacity = 0.85;
    this.scene.add(entry.mesh);
    const r: FxRing = { obj: entry.mesh, isSprite: false, age: 0, life, from, to, mat: entry.mat };
    this.rings.push(r);
    return r;
  }

  private releaseRing(r: FxRing): void {
    this.scene.remove(r.obj);
    if (r.isSprite) {
      this.releaseSprite(r.obj as THREE.Sprite);
    } else {
      if (this.ringMeshPool.length < 32) this.ringMeshPool.push({ mesh: r.obj as THREE.Mesh, mat: r.mat as THREE.MeshBasicMaterial });
      else (r.mat as THREE.MeshBasicMaterial).dispose();
    }
  }

  private addSprite(
    tex: THREE.Texture,
    pos: V3,
    size0: number,
    size1: number,
    op0: number,
    op1: number,
    life: number,
    vel: V3,
    opt?: { color?: number; blending?: THREE.Blending; grav?: number; drag?: number; spin?: number; rot?: number }
  ): FxParticle {
    const { sprite } = this.acquireSprite(tex, {
      color: opt?.color,
      blending: opt?.blending,
      opacity: op0,
      rot: opt?.rot ?? Math.random() * Math.PI * 2,
    });
    sprite.position.copy(pos);
    sprite.scale.setScalar(size0);
    this.scene.add(sprite);
    const p: FxParticle = {
      sprite,
      vel: vel.clone(),
      age: 0,
      life,
      size0,
      size1,
      op0,
      op1,
      grav: opt?.grav ?? 0,
      drag: opt?.drag ?? 0,
      spin: opt?.spin ?? 0,
    };
    this.particles.push(p);
    return p;
  }

  /** 从常驻光池取一个槽位（不会向场景增删灯光） */
  private acquireLight(pos: V3, color: number, intensity: number, distance: number, life: number): LightSlot {
    let best: LightSlot | null = null;
    let bestRemain = Infinity;
    let free: LightSlot | null = null;
    for (const slot of this.lightPool) {
      const remain = slot.life - slot.age;
      if (slot.life <= 0 || remain <= 0) {
        if (!free) free = slot;
      } else if (remain < bestRemain) {
        bestRemain = remain;
        best = slot;
      }
    }
    const slot = free ?? best ?? this.lightPool[0];
    slot.light.position.copy(pos);
    slot.light.color.setHex(color);
    slot.light.distance = distance;
    slot.light.intensity = intensity;
    slot.age = 0;
    slot.life = life;
    slot.peak = intensity;
    return slot;
  }

  private releaseLight(slot: LightSlot): void {
    slot.life = 0;
    slot.age = 0;
    slot.peak = 0;
    slot.light.intensity = 0;
  }

  /** 炮口焰 + 冲击波 + 硝烟 */
  muzzleFlash(pos: V3, dir: V3): void {
    const d = dir.clone().normalize();
    const p1 = this.addSprite(this.flashTex, pos.clone().addScaledVector(d, 0.5), 2.2, 4.6, 1.0, 0.0, 0.10, d.clone().multiplyScalar(6), {
      color: 0xfff0c8,
      blending: THREE.AdditiveBlending,
      rot: 0,
    });
    p1.sprite.material.rotation = 0;
    this.addSprite(this.glowTex, pos.clone().addScaledVector(d, 1.1), 1.4, 3.4, 0.95, 0.0, 0.14, d.clone().multiplyScalar(12), {
      color: 0xffb060,
      blending: THREE.AdditiveBlending,
    });

    // 拉长的焰锥（沿炮管方向，复用池化锥体）
    this.acquireCone(pos, d);

    // 炮口前向硝烟
    const smokeN = this.dn(7);
    for (let i = 0; i < smokeN; i++) {
      const spread = new V3((Math.random() - 0.5) * 1.2, (Math.random() - 0.2) * 0.8, (Math.random() - 0.5) * 1.2);
      const vel = d.clone().multiplyScalar(4.5 + Math.random() * 7).add(spread);
      this.addSprite(this.smokeTex, pos.clone().addScaledVector(d, 0.6 + Math.random() * 1.2), 1.0, 4.2 + Math.random() * 2.5,
        0.5, 0.0, 1.0 + Math.random() * 0.9, vel, { color: 0x9a9892, grav: -0.5, drag: 1.9, spin: 0.5 });
    }
    this.acquireLight(pos.clone().addScaledVector(d, 0.8), 0xffa54a, 900, 38, 0.10);
    this.shake = Math.max(this.shake, 0.42);
  }

  /** 按本地火控求解器返回的弹道采样点生成曳光弹 + 弹道轨迹（固定点光源池，不再动态增删灯） */
  spawnShot(sol: FireSolution, opts: ShotOptions = {}): number {
    const kind = opts.kind ?? 'player';
    const samples = sol.samples.map((s) => new THREE.Vector3(s[0], s[1], s[2]));
    if (samples.length < 2) return 0;
    const positions = new Float32Array(samples.length * 3);
    samples.forEach((p, i) => {
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
    });
    const trailGeom = new THREE.BufferGeometry();
    trailGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    trailGeom.setDrawRange(0, 0);
    const trailColor = kind === 'enemy' ? 0xff4b2e : 0xffa24a;
    const trailMat = new THREE.LineBasicMaterial({
      color: trailColor,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const trail = new THREE.Line(trailGeom, trailMat);
    trail.frustumCulled = false;
    this.scene.add(trail);

    const { sprite: head } = this.acquireSprite(this.glowTex, {
      color: kind === 'enemy' ? 0xffb0a0 : 0xffd9a0,
      blending: THREE.AdditiveBlending,
      opacity: 1,
      rot: 0,
    });
    head.scale.setScalar(kind === 'enemy' ? 2.0 : 2.4);
    head.position.copy(samples[0]);
    this.scene.add(head);

    const tof = Math.max(0.05, sol.time_of_flight);
    const light = this.acquireLight(samples[0], kind === 'enemy' ? 0xff7040 : 0xffb366, kind === 'enemy' ? 180 : 240, 46, tof + 6);

    const impact = samples[samples.length - 1].clone();
    const id = this.nextShotId++;
    this.stats.shotsSpawned++;
    this.shots.push({
      id,
      kind,
      samples,
      tof,
      elapsed: 0,
      progress: 0,
      impact,
      head,
      light,
      trail,
      trailMat,
      trailGeom,
      total: samples.length,
      exploded: false,
      finished: false,
      fadeAfter: 0,
      autoExplode: opts.autoExplode ?? kind === 'player',
      onImpact: opts.onImpact,
    });
    this.shake = Math.max(this.shake, kind === 'enemy' ? 0.12 : 0.28);
    return id;
  }

  /** 取消一枚在飞炮弹（APS 拦截：移除弹体与轨迹，不触发落点爆炸） */
  cancelShot(id: number): boolean {
    const idx = this.shots.findIndex((s) => s.id === id && !s.finished);
    if (idx < 0) return false;
    const s = this.shots[idx];
    this.releaseSprite(s.head);
    this.releaseLight(s.light);
    this.scene.remove(s.trail);
    s.trailGeom.dispose();
    s.trailMat.dispose();
    this.shots.splice(idx, 1);
    return true;
  }

  /** 30mm 遥控武器站 / 步枪曳光（可选颜色/速度/尺寸） */
  spawnMgTracer(origin: V3, dir: V3, opts?: { color?: number; speed?: number; life?: number; scale?: number; flash?: boolean }): void {
    const d = dir.clone().normalize();
    const { sprite: sp, mat } = this.acquireSprite(this.glowTex, {
      color: opts?.color ?? 0xffcf80,
      blending: THREE.AdditiveBlending,
      opacity: 1,
      rot: 0,
    });
    sp.scale.setScalar(opts?.scale ?? 0.85);
    sp.position.copy(origin).addScaledVector(d, 1.2);
    this.scene.add(sp);
    const jitter = new V3((Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 2.2);
    this.mgTracers.push({
      sprite: sp,
      mat,
      vel: d.multiplyScalar(opts?.speed ?? 210).add(jitter),
      age: 0,
      life: opts?.life ?? 0.75 + Math.random() * 0.35,
    });
    if (opts?.flash !== false) {
      this.addSprite(this.flashTex, origin, 0.5, 1.2, 0.9, 0.0, 0.06, new V3(0, 0, 0), {
        color: 0xffe0a8,
        blending: THREE.AdditiveBlending,
      });
      this.shake = Math.max(this.shake, 0.05);
    }
  }

  /** 主动防御拦截：冷白电磁脉冲闪光 + 冲击环 + 破片火花 + 硝烟 */
  airBurst(pos: V3): void {
    const base = pos.clone();
    this.stats.bursts++;
    this.addSprite(this.flashTex, base, 2.2, 10.5, 1.0, 0.0, 0.16, new V3(0, 0.4, 0), {
      color: 0xcfefff,
      blending: THREE.AdditiveBlending,
      rot: 0,
    });
    this.addSprite(this.glowTex, base, 1.6, 6.5, 0.9, 0.0, 0.24, new V3(0, 0, 0), {
      color: 0x7fd8ff,
      blending: THREE.AdditiveBlending,
    });
    // 冲击环 billboard（池化 Sprite）
    const { sprite: ring, mat: ringMat } = this.acquireSprite(this.ringTex, {
      color: 0xbfeaff,
      blending: THREE.AdditiveBlending,
      opacity: 0.95,
      rot: 0,
    });
    ring.position.copy(base);
    ring.scale.setScalar(2.0);
    this.scene.add(ring);
    this.rings.push({ obj: ring, isSprite: true, age: 0, life: 0.4, from: 2.0, to: 13.5, mat: ringMat });
    // 破片火花
    const sparkN = this.dn(20);
    for (let i = 0; i < sparkN; i++) {
      const dir = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      const sp = 14 + Math.random() * 26;
      this.addSprite(this.glowTex, base, 0.55, 0.12, 1.0, 0.0, 0.28 + Math.random() * 0.32, dir.multiplyScalar(sp), {
        color: i % 3 === 0 ? 0x9fe4ff : 0xffd08a,
        blending: THREE.AdditiveBlending,
        drag: 2.4,
        grav: 3.5,
      });
    }
    // 硝烟
    const smokeN = this.dn(4);
    for (let i = 0; i < smokeN; i++) {
      const off = new V3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.6);
      this.addSprite(this.smokeTex, base.clone().add(off), 1.1, 4.8, 0.42, 0.0, 0.7 + Math.random() * 0.5, off.clone().multiplyScalar(0.9), {
        color: 0x8e9aa4,
        drag: 1.4,
        spin: 0.4,
      });
    }
    this.acquireLight(base, 0x8fe0ff, 700, 52, 0.24);
    this.shake = Math.max(this.shake, 0.16);
  }

  /** 金属命中火花（炮弹命中坦克装甲 / 机枪命中） */
  sparkBurst(pos: V3, color = 0xffc070, count = 10): void {
    const n = this.dn(count);
    for (let i = 0; i < n; i++) {
      const dir = new V3(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize();
      this.addSprite(this.glowTex, pos, 0.45, 0.1, 1.0, 0.0, 0.2 + Math.random() * 0.25, dir.multiplyScalar(5 + Math.random() * 12), {
        color,
        blending: THREE.AdditiveBlending,
        drag: 2.0,
        grav: 6,
      });
    }
  }

  /** 炮弹落点爆炸：闪光 + 火球 + 烟尘 + 冲击波环 + 泥土 + 地面光照 */
  explosion(pos: V3, scale = 1.0): void {
    const base = new V3(pos.x, Math.max(pos.y, 0.05), pos.z);
    // 闪光
    this.addSprite(this.flashTex, base.clone().add(new V3(0, 1.2, 0)), 5 * scale, 22 * scale, 1.0, 0.0, 0.22, new V3(0, 2, 0), {
      color: 0xfff2d0,
      blending: THREE.AdditiveBlending,
    });
    // 火球
    const fireN = this.dn(5);
    for (let i = 0; i < fireN; i++) {
      const off = new V3((Math.random() - 0.5) * 3.2, 0.8 + Math.random() * 2.4, (Math.random() - 0.5) * 3.2).multiplyScalar(scale);
      const vel = new V3((Math.random() - 0.5) * 3.5, 2.4 + Math.random() * 3.2, (Math.random() - 0.5) * 3.5);
      this.addSprite(this.fireTex, base.clone().add(off), 3.2 * scale, 10.5 * scale, 0.95, 0.0, 0.42 + Math.random() * 0.22, vel, {
        color: 0xff9a4a,
        blending: THREE.AdditiveBlending,
        drag: 1.6,
      });
    }
    // 黑烟
    const smokeN = this.dn(9);
    for (let i = 0; i < smokeN; i++) {
      const off = new V3((Math.random() - 0.5) * 5.0, 0.8 + Math.random() * 2.2, (Math.random() - 0.5) * 5.0).multiplyScalar(scale);
      const vel = new V3((Math.random() - 0.5) * 2.6, 2.2 + Math.random() * 2.8, (Math.random() - 0.5) * 2.6);
      this.addSprite(this.smokeTex, base.clone().add(off), 3.6 * scale, 13 * scale, 0.62, 0.0, 2.2 + Math.random() * 1.6, vel, {
        color: 0x4b4a47,
        grav: -0.35,
        drag: 1.1,
        spin: 0.35,
      });
    }
    // 尘土
    const dustN = this.dn(7);
    for (let i = 0; i < dustN; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 1.2 + Math.random() * 1.8;
      const off = new V3(Math.cos(a) * r, 0.3, Math.sin(a) * r).multiplyScalar(scale);
      const vel = new V3(Math.cos(a) * (2.4 + Math.random() * 2.6), 0.8 + Math.random() * 1.4, Math.sin(a) * (2.4 + Math.random() * 2.6));
      this.addSprite(this.dustTex, base.clone().add(off), 2.6 * scale, 10 * scale, 0.55, 0.0, 1.8 + Math.random() * 1.0, vel, {
        color: 0xb59a78,
        drag: 1.5,
        spin: 0.3,
      });
    }
    // 冲击波环（共享单位环几何 + 池化 Mesh）
    this.acquireRingMesh(base, 0.65, 2.0 * scale, 24 * scale);

    // 地面泥土颗粒（用已预热的精灵粒子实现，避免运行时首次编译 PointsMaterial 造成卡顿）
    const clods = this.dn(26);
    for (let i = 0; i < clods; i++) {
      const p0 = new V3(
        base.x + (Math.random() - 0.5) * 1.4 * scale,
        base.y + 0.25,
        base.z + (Math.random() - 0.5) * 1.4 * scale
      );
      const a = Math.random() * Math.PI * 2;
      const sp = (2.5 + Math.random() * 8.5) * scale;
      const vel = new V3(Math.cos(a) * sp, (3.5 + Math.random() * 9.5) * scale, Math.sin(a) * sp);
      this.addSprite(this.dustTex, p0, 0.42 * scale, 0.12 * scale, 0.95, 0.0, 0.75 + Math.random() * 0.55, vel, {
        color: 0x6b5a45,
        grav: 14,
        drag: 0.35,
        spin: 1.8,
      });
    }

    this.acquireLight(base.clone().add(new V3(0, 3, 0)), 0xff8a3c, 1400 * scale, 80 * scale, 0.45);
    this.shake = Math.max(this.shake, 0.55 * scale);
  }

  /** 履带扬尘 */
  dust(pos: V3, vel: V3, scale = 1.0): void {
    this.addSprite(this.dustTex, pos, 0.9 * scale, 3.4 * scale, 0.28, 0.0, 1.3 + Math.random() * 0.8, vel, {
      color: 0xb39a7a,
      drag: 1.2,
      spin: 0.25,
    });
  }

  /** 尾部散热气流：从发动机甲板升起的热空气羽流粒子 */
  heatPuff(pos: V3, vel: V3, scale = 1.0): void {
    this.addSprite(this.dustTex, pos, 0.75 * scale, 2.9 * scale, 0.16, 0.0, 0.85 + Math.random() * 0.5, vel, {
      color: 0xe6c3a8,
      drag: 0.7,
      spin: 0.6 + Math.random() * 0.5,
    });
  }

  /** 预热：在远处生成每种特效对象，让 renderer.compileAsync 预先编译全部着色器 */
  warmup(): void {
    const p = new V3(0, 500, 0);
    const d = new V3(0, 0, 1);
    this.muzzleFlash(p, d);
    const sol: FireSolution = {
      ok: true, shot_id: 0, solver: 'warmup', muzzle_velocity: 260, power: 1, gravity: 9.81, drag: 0.00018,
      dir: [0, 0, 1], time_of_flight: 1, range: 100, apex: 1, steps: 1, impact: [0, 0, 100],
      samples: [[0, 500, 0], [0, 500, 50], [0, 500, 100]],
    };
    this.spawnShot(sol, { kind: 'player', autoExplode: false });
    this.spawnShot(sol, { kind: 'enemy', autoExplode: false });
    this.spawnMgTracer(p, d);
    this.spawnMgTracer(p, d, { color: 0xff7a4a, speed: 320, scale: 0.55, flash: false });
    this.explosion(new V3(0, 0.5, 300), 1.0);
    this.airBurst(new V3(0, 8, 0));
    this.sparkBurst(new V3(0, 8, 0));
    this.dust(new V3(0, 0.2, 0), new V3(0, 1, 0), 1);
    this.heatPuff(new V3(0, 2, 0), new V3(0, 1, 0), 1);
  }

  /** 清空所有在途特效（对象回收到池中，保留常驻点光源池与已编译材质） */
  clearAll(): void {
    for (const p of this.particles) this.releaseSprite(p.sprite);
    this.particles.length = 0;
    for (const r of this.rings) {
      if (r.isSprite) this.releaseSprite(r.obj as THREE.Sprite);
      else {
        this.scene.remove(r.obj);
        if (this.ringMeshPool.length < 32) this.ringMeshPool.push({ mesh: r.obj as THREE.Mesh, mat: r.mat as THREE.MeshBasicMaterial });
        else (r.mat as THREE.MeshBasicMaterial).dispose();
      }
    }
    this.rings.length = 0;
    for (const c of this.cones) this.releaseCone(c);
    this.cones.length = 0;
    for (const s of this.shots) {
      this.releaseSprite(s.head);
      this.scene.remove(s.trail);
      s.trailGeom.dispose();
      s.trailMat.dispose();
      this.releaseLight(s.light);
    }
    this.shots.length = 0;
    for (const m of this.mgTracers) this.releaseSprite(m.sprite);
    this.mgTracers.length = 0;
    for (const slot of this.lightPool) this.releaseLight(slot);
    this.shake = 0;
  }

  /** 主循环更新；返回当前相机震动强度（随后由主程序衰减） */
  update(dt: number): number {
    // 粒子
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      const t = Math.min(1, p.age / p.life);
      if (p.age >= p.life) {
        this.releaseSprite(p.sprite);
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.grav * dt;
      if (p.drag > 0) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.sprite.position.addScaledVector(p.vel, dt);
      const e = 1 - Math.pow(1 - t, 2);
      const s = p.size0 + (p.size1 - p.size0) * e;
      p.sprite.scale.setScalar(s);
      p.sprite.material.opacity = p.op0 + (p.op1 - p.op0) * t;
      p.sprite.material.rotation += p.spin * dt;
    }
    // 冲击波环（地面 Mesh / 空中 Sprite 共用）
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      const t = Math.min(1, r.age / r.life);
      if (r.age >= r.life) {
        this.releaseRing(r);
        this.rings.splice(i, 1);
        continue;
      }
      const s = r.from + (r.to - r.from) * (1 - Math.pow(1 - t, 2.2));
      r.obj.scale.setScalar(s);
      r.mat.opacity = 0.85 * (1 - t) * (1 - t);
    }
    // 焰锥
    for (let i = this.cones.length - 1; i >= 0; i--) {
      const c = this.cones[i];
      c.age += dt;
      const t = Math.min(1, c.age / c.life);
      if (c.age >= c.life) {
        this.releaseCone(c);
        this.cones.splice(i, 1);
        continue;
      }
      c.mat.opacity = 0.9 * (1 - t);
      const s = 0.7 + 0.9 * (1 - Math.pow(1 - t, 2));
      c.mesh.scale.set(s, s * 1.4, s);
    }
    // 常驻点光源池
    for (const slot of this.lightPool) {
      if (slot.life <= 0) {
        slot.light.intensity = 0;
        continue;
      }
      slot.age += dt;
      const t = Math.min(1, slot.age / slot.life);
      if (slot.age >= slot.life) {
        slot.life = 0;
        slot.light.intensity = 0;
        continue;
      }
      slot.light.intensity = slot.peak * (1 - t) * (1 - t);
    }
    // 炮弹
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.elapsed += dt;
      if (!s.finished) {
        const prog = Math.min(1, s.elapsed / s.tof);
        s.progress = prog;
        const fi = prog * (s.total - 1);
        const i0 = Math.floor(fi);
        const i1 = Math.min(s.total - 1, i0 + 1);
        const f = fi - i0;
        const pos = this.shotPos.copy(s.samples[i0]).lerp(s.samples[i1], f);
        s.head.position.copy(pos);
        s.light.light.position.copy(pos);
        // 飞行过程中维持弹体灯光强度（life 留有余量，避免被池衰减系统熄灭）
        s.light.age = Math.min(s.light.age, s.light.life * 0.25);
        s.light.light.intensity = s.kind === 'enemy' ? 180 : 240;
        const cnt = Math.min(s.total, i0 + 2);
        s.trailGeom.setDrawRange(0, cnt);
        // 距离越远曳光略放大保证可见
        const dist = pos.distanceTo(s.samples[0]);
        s.head.scale.setScalar(Math.min(9, (s.kind === 'enemy' ? 1.9 : 2.2) + dist * 0.003));
        if (prog >= 1) {
          s.finished = true;
          s.fadeAfter = 1.8;
          if (!s.exploded) {
            s.exploded = true;
            if (s.autoExplode) this.explosion(s.impact, 1.0);
            s.onImpact?.(s.impact.clone());
          }
          this.releaseSprite(s.head);
          this.releaseLight(s.light);
        }
      } else {
        s.fadeAfter -= dt;
        s.trailMat.opacity = Math.max(0, 0.85 * Math.min(1, s.fadeAfter / 0.9));
        if (s.fadeAfter <= 0) {
          this.scene.remove(s.trail);
          s.trailGeom.dispose();
          s.trailMat.dispose();
          this.shots.splice(i, 1);
        }
      }
    }
    // 机枪/步枪曳光
    for (let i = this.mgTracers.length - 1; i >= 0; i--) {
      const m = this.mgTracers[i];
      m.age += dt;
      if (m.age >= m.life) {
        this.releaseSprite(m.sprite);
        this.mgTracers.splice(i, 1);
        continue;
      }
      m.sprite.position.addScaledVector(m.vel, dt);
      const t = m.age / m.life;
      m.mat.opacity = 1 - t * t;
    }
    return this.shake;
  }
}