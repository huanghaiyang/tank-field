import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * 体积雾 / 大气散射后期通道（v11：真实光影解算的一部分）
 * ---------------------------------------------------------------------------
 *  - 读取场景颜色 + 深度缓冲（EffectComposer 的 RenderTarget 带 DepthTexture），逐像素反投影世界坐标；
 *  - 对视线 [0, D] 解析积分指数高度雾 σ(h) = σ0·exp(−max(0, h−h0)/H)：
 *      τ = σ0·e^{−(ro.y−h0)/H} · (1 − e^{−rd.y·D/H}) / (rd.y/H)   （rd.y→0 时退化为 σ0·D·e^{−…}）
 *  - 单次散射：使用 Henyey–Greenstein 相函数 P(cosθ)（g=0.72，前向散射强 → 太阳方向雾更亮）
 *      颜色 = 场景色·e^{−τ} + 雾环境色·(1−e^{−τ}) + 太阳色·P(cosθ)·uSunStrength·(1−e^{−τ})
 *  - 远景（天空像素 depth=1）不叠加（天空着色器自带地平线沙尘衰减）；
 *  - 质量档（quality）：0=关闭；1=仅高度雾（无太阳散射）；2=高度雾 + 太阳相函数散射。
 */

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uDensity;      // σ0 (1/m)
uniform float uHeightBase;   // h0 (m)
uniform float uHeightFalloff;// 1/H (1/m)
uniform float uSunStrength;
uniform float uMaxDist;
uniform float uTime;
uniform float uDustDensity;  // 近地沙尘附加浓度 σ_d (1/m)
uniform float uDustHeight;   // 沙尘层厚度 H_d (m)
uniform float uRayStrength; // 太阳体积光束强度系数
uniform float uFarDensity;   // v15：远场大气透视（与高度无关的距离消光 1/m）
uniform float uSkyDist;      // 天空像素的等效光学路径（m）
varying vec2 vUv;

float hgPhase(float cosT, float g) {
  float g2 = g * g;
  float denom = pow(max(1e-4, 1.0 + g2 - 2.0 * g * cosT), 1.5);
  return (1.0 - g2) / (4.0 * 3.14159265 * denom);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec4 scene = texture2D(tDiffuse, vUv);
  float depth = texture2D(tDepth, vUv).x;
  float cosTSky = 0.0;
  if (depth >= 0.99995) {
    // v15：天空/远场不再直接放行 —— 用无穷远方向做一次大气透视，让地平线与远山（现在是沙丘）一起被沙尘吞掉
    // 但必须按仰角加权：旧版对整片天空用等效路径 9000 m，透射率只剩 7% → 天顶也被涂成一整面橘色墙，
    // 天空渐变、太阳晕、云感全部消失。现在仰角越高沙尘越薄（天顶仍能看到钢蓝渐变），只有贴地平线才被吞掉。
    vec4 ndcS = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec4 wsS = uInvViewProj * ndcS;
    vec3 rdS = normalize(wsS.xyz / wsS.w - uCameraPos);
    cosTSky = dot(rdS, normalize(uSunDir));
    float upS = clamp(rdS.y, 0.0, 1.0);
    float horizonW = exp(-upS * 4.6);                  // 1=贴地平线，0.01=天顶
    float tauS = (uFarDensity * uSkyDist * 1.35 + uDensity * 220.0) * mix(0.06, 1.0, horizonW);
    float trS = exp(-clamp(tauS, 0.0, 6.0));
    float scS = 1.0 - trS;
    float phS = hgPhase(cosTSky, 0.72) * 0.85 + 0.008;
    vec3 skyCol = scene.rgb * trS + uFogColor * scS * 1.06 + uSunColor * uSunStrength * phS * scS * 1.35;
    gl_FragColor = vec4(skyCol, scene.a);
    return;
  }
  // 反投影到世界坐标
  vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 world = uInvViewProj * ndc;
  world /= world.w;
  vec3 ray = world.xyz - uCameraPos;
  float D = min(length(ray), uMaxDist);
  vec3 rd = normalize(ray);

  // 指数高度雾解析积分
  float base = uDensity * exp(-clamp((uCameraPos.y - uHeightBase) * uHeightFalloff, -6.0, 12.0));
  float b = rd.y * uHeightFalloff;
  float tau;
  if (abs(b) < 1e-4) {
    tau = base * D;
  } else {
    tau = base * (1.0 - exp(-clamp(b * D, -30.0, 30.0))) / b;
  }

  // 近地沙尘层：贴地最浓，按 exp(-h/H_d) 高度衰减；视线水平时整层近似等厚
  float hDust = max(world.y - uHeightBase, 0.0);
  float dustSigma = uDustDensity * exp(-hDust / max(0.5, uDustHeight));
  float bD = rd.y / max(0.5, uDustHeight);
  float tauDust;
  if (abs(bD) < 1e-4) {
    tauDust = dustSigma * D;
  } else {
    tauDust = dustSigma * (1.0 - exp(-clamp(bD * D, -30.0, 30.0))) / bD;
  }

  tau = clamp(tau + tauDust + uFarDensity * D, 0.0, 8.0);
  float trans = exp(-tau);
  float scat = 1.0 - trans;

  float cosT = dot(rd, normalize(uSunDir));
  float phase = hgPhase(cosT, 0.72);
  float forward = smoothstep(-0.2, 0.85, cosT);
  // 两层散射：近场环境雾色 + 远场太阳前向散射（HG 相函数）
  vec3 ambientScat = uFogColor * scat;
  vec3 sunScat = uSunColor * uSunStrength * (phase * 0.85 + 0.10 * 0.0796) * mix(0.35, 1.0, forward);
  // 太阳体积光束近似：视线贴近太阳方向时叠加一层柔和光柱（仅 tier 2：uSunStrength > 0 时生效）
  float shaft = pow(max(cosT, 0.0), 18.0) * uRayStrength;
  sunScat += uSunColor * shaft * scat;

  vec3 col = scene.rgb * trans + ambientScat + sunScat;
  // 抖动去色带
  col += (hash12(vUv * 1024.0 + fract(uTime) * 7.0) - 0.5) * 0.004 * scat;
  gl_FragColor = vec4(col, scene.a);
}
`;

export class VolumetricFogPass extends Pass {
  material: THREE.ShaderMaterial;
  private fsQuad: FullScreenQuad;
  /** 0 关闭 / 1 仅高度雾 / 2 高度雾 + 太阳散射 */
  quality = 2;
  constructor() {
    super();
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        uInvViewProj: { value: new THREE.Matrix4() },
        uCameraPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.6).normalize() },
        uSunColor: { value: new THREE.Color(1.0, 0.82, 0.6) },
        uFogColor: { value: new THREE.Color(0.62, 0.52, 0.42) },
        uDensity: { value: 0.0035 },
        uHeightBase: { value: 0.0 },
        uHeightFalloff: { value: 0.026 },
        uSunStrength: { value: 0.55 },
        uMaxDist: { value: 5200 },
        uTime: { value: 0 },
        uDustDensity: { value: 0.0022 },
        uDustHeight: { value: 6.0 },
        uRayStrength: { value: 0.5 },
        uFarDensity: { value: 0.00028 },
        uSkyDist: { value: 9000 },
      },
      vertexShader,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  /** 每帧由主程序写入相机矩阵 / 太阳 / 雾参数 */
  sync(camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3, sunColor: THREE.Color, fogColor: THREE.Color, opts: { density: number; heightBase: number; falloff: number; sunStrength: number }): void {
    const u = this.material.uniforms;
    (u.uInvViewProj.value as THREE.Matrix4).multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    (u.uCameraPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    (u.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
    (u.uSunColor.value as THREE.Color).copy(sunColor);
    (u.uFogColor.value as THREE.Color).copy(fogColor);
    u.uDensity.value = opts.density;
    u.uHeightBase.value = opts.heightBase;
    u.uHeightFalloff.value = opts.falloff;
    u.uSunStrength.value = this.quality >= 2 ? opts.sunStrength : 0;
    // 近地沙尘层：随基础密度派生，厚度固定；tier 1 仅保留高度雾+沙尘，tier 2 才叠加太阳光束
    u.uDustDensity.value = opts.density * 0.62;
    u.uDustHeight.value = 6.0;
    u.uRayStrength.value = this.quality >= 2 ? 0.5 : 0;
    // v15：远场大气透视随基础雾密度同步（沙暴天更浑浊），路径上限拉到 5.2 km，远场不再“清晰见底”
    u.uFarDensity.value = Math.max(0.00012, opts.density * 0.085);
    u.uSkyDist.value = 9000;
    u.uMaxDist.value = 5200;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    if (this.quality <= 0) {
      // 关闭：直接拷贝（仍需输出到 writeBuffer）
      const mat = this.material;
      mat.uniforms.tDiffuse.value = readBuffer.texture;
      this.material.uniforms.uDensity.value = 0;
      this.material.uniforms.uDustDensity.value = 0;
      mat.uniforms.tDepth.value = readBuffer.depthTexture;
      this.material.uniforms.uTime.value = performance.now() * 0.001;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.fsQuad.render(renderer);
      return;
    }
    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = readBuffer.depthTexture;
    u.uTime.value = performance.now() * 0.001;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}