/**
 * v15：自绘泛光（替换 three 的 UnrealBloomPass）
 *
 * 替换原因：UnrealBloomPass 的最后一步是「把泛光图以 AdditiveBlending 直接叠回读缓冲」——
 * 在 HalfFloat HDR 主缓冲上这一步在 ANGLE/D3D11 与 SwiftShader 下都会退化：泛光写入变成了
 * 直接覆盖，整屏只剩泛光层（实测整屏亮度从 59 掉到 9.3，等于黑屏）。本实现全程不做混合：
 * 亮部提取 → 两级高斯模糊 → base + bloom 在着色器里相加后 NoBlending 写入写缓冲，物理上不可能丢底图。
 *
 * 管线：BrightPass(1/2 分辨率) → BlurH/V(1/2) → BlurH/V(1/4) → Combine(base + 1/2 级 + 1/4 级)
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  // NaN/Inf 保护：任何一个非有限值都会经模糊扩散成整屏垃圾
  if (any(isnan(c)) || any(isinf(c))) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float l = max(max(c.r, c.g), c.b);
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft * 0.25 / max(uKnee, 1e-4);
  float w = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * w, 1.0);
}`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tDiffuse, vUv).rgb * 0.2270270270;
  vec2 d1 = uDir * 1.3846153846;
  vec2 d2 = uDir * 3.2307692308;
  s += (texture2D(tDiffuse, vUv + d1).rgb + texture2D(tDiffuse, vUv - d1).rgb) * 0.3162162162;
  s += (texture2D(tDiffuse, vUv + d2).rgb + texture2D(tDiffuse, vUv - d2).rgb) * 0.0702702703;
  gl_FragColor = vec4(s, 1.0);
}`;

const COMBINE_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tBloomNear;
uniform sampler2D tBloomFar;
uniform float uStrength;
uniform float uFarWeight;
varying vec2 vUv;
void main() {
  vec3 base = texture2D(tDiffuse, vUv).rgb;
  vec3 near = texture2D(tBloomNear, vUv).rgb;
  vec3 far = texture2D(tBloomFar, vUv).rgb;
  // 极端 HDR（太阳盘/镜面高光）会把 base + bloom 抬到 Inf，经色调映射后整块变黑；
  // 这里对两级泛光做上限压缩，保证叠加后仍是有限值。
  near = clamp(near, 0.0, 24.0);
  far = clamp(far, 0.0, 24.0);
  vec3 bloom = near + far * uFarWeight;
  vec3 col = base + bloom * uStrength;
  if (any(isnan(col)) || any(isinf(col))) col = min(base, vec3(16.0));
  gl_FragColor = vec4(col, 1.0);
}`;

function makeRT(w: number, h: number): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  rt.texture.minFilter = THREE.LinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  rt.texture.wrapS = THREE.ClampToEdgeWrapping;
  rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  rt.texture.generateMipmaps = false;
  return rt;
}

export class BloomPass extends Pass {
  strength = 0.3;
  radius = 0.5;
  threshold = 0.92;

  private brightMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private combineMat: THREE.ShaderMaterial;
  private quad = new FullScreenQuad();
  private rtBright: THREE.WebGLRenderTarget;
  private rtHalfA: THREE.WebGLRenderTarget;
  private rtHalfB: THREE.WebGLRenderTarget;
  private rtQuarterA: THREE.WebGLRenderTarget;
  private rtQuarterB: THREE.WebGLRenderTarget;
  private width: number;
  private height: number;

  constructor(width: number, height: number, strength = 0.3, radius = 0.5, threshold = 0.92) {
    super();
    this.strength = strength;
    this.radius = radius;
    this.threshold = threshold;
    this.width = Math.max(2, width);
    this.height = Math.max(2, height);
    this.rtBright = makeRT(this.width * 0.5, this.height * 0.5);
    this.rtHalfA = makeRT(this.width * 0.5, this.height * 0.5);
    this.rtHalfB = makeRT(this.width * 0.5, this.height * 0.5);
    this.rtQuarterA = makeRT(this.width * 0.25, this.height * 0.25);
    this.rtQuarterB = makeRT(this.width * 0.25, this.height * 0.25);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uThreshold: { value: threshold }, uKnee: { value: 0.28 } },
      vertexShader: VERT,
      fragmentShader: BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
      vertexShader: VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.combineMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tBloomNear: { value: this.rtHalfA.texture },
        tBloomFar: { value: this.rtQuarterB.texture },
        uStrength: { value: strength },
        uFarWeight: { value: 0.9 },
      },
      vertexShader: VERT,
      fragmentShader: COMBINE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(width: number, height: number): void {
    this.width = Math.max(2, width);
    this.height = Math.max(2, height);
    const hw = this.width * 0.5;
    const hh = this.height * 0.5;
    this.rtBright.setSize(Math.max(1, Math.round(hw)), Math.max(1, Math.round(hh)));
    this.rtHalfA.setSize(Math.max(1, Math.round(hw)), Math.max(1, Math.round(hh)));
    this.rtHalfB.setSize(Math.max(1, Math.round(hw)), Math.max(1, Math.round(hh)));
    this.rtQuarterA.setSize(Math.max(1, Math.round(this.width * 0.25)), Math.max(1, Math.round(this.height * 0.25)));
    this.rtQuarterB.setSize(Math.max(1, Math.round(this.width * 0.25)), Math.max(1, Math.round(this.height * 0.25)));
  }

  private blit(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.clear(true, false, false);
    this.quad.render(renderer);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const oldAutoClear = renderer.autoClear;
    const oldClearColor = renderer.getClearColor(new THREE.Color());
    const oldClearAlpha = renderer.getClearAlpha();
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);

    // 1. 亮部提取（1/2）
    this.brightMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.brightMat.uniforms.uThreshold.value = this.threshold;
    this.blit(renderer, this.brightMat, this.rtBright);

    // 2. 1/2 分辨率横竖两遍高斯
    const hw = this.rtBright.width;
    const hh = this.rtBright.height;
    this.blurMat.uniforms.tDiffuse.value = this.rtBright.texture;
    this.blurMat.uniforms.uDir.value.set((1 / hw) * (0.75 + this.radius * 1.5), 0);
    this.blit(renderer, this.blurMat, this.rtHalfA);
    this.blurMat.uniforms.tDiffuse.value = this.rtHalfA.texture;
    this.blurMat.uniforms.uDir.value.set(0, (1 / hh) * (0.75 + this.radius * 1.5));
    this.blit(renderer, this.blurMat, this.rtHalfB);
    // 3. 下垂到 1/4 再横竖两遍，得到柔和的远层
    this.blurMat.uniforms.tDiffuse.value = this.rtHalfB.texture;
    this.blurMat.uniforms.uDir.value.set((1 / this.rtQuarterA.width) * 1.6, 0);
    this.blit(renderer, this.blurMat, this.rtQuarterA);
    this.blurMat.uniforms.tDiffuse.value = this.rtQuarterA.texture;
    this.blurMat.uniforms.uDir.value.set(0, (1 / this.rtQuarterB.height) * 1.6);
    this.blit(renderer, this.blurMat, this.rtQuarterB);

    // 4. base + 两级泛光，NoBlending 写进写缓冲
    this.combineMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.combineMat.uniforms.uStrength.value = this.strength;
    this.quad.material = this.combineMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);

    renderer.setClearColor(oldClearColor, oldClearAlpha);
    renderer.autoClear = oldAutoClear;
  }

  dispose(): void {
    this.rtBright.dispose();
    this.rtHalfA.dispose();
    this.rtHalfB.dispose();
    this.rtQuarterA.dispose();
    this.rtQuarterB.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.combineMat.dispose();
    this.quad.dispose();
  }
}