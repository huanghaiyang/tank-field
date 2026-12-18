import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/** 尾部散热空气热浪：屏幕空间折射扰动 ShaderPass（插在 Bloom 与 OutputPass 之间） */

export const HeatHazeShader = {
  name: 'HeatHazeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uSource: { value: new THREE.Vector2(0.5, 0.5) },
    uStrength: { value: 0 },
    uAspect: { value: 16 / 9 },
    uRadius: { value: new THREE.Vector2(0.11, 0.2) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uSource;
    uniform float uStrength;
    uniform float uAspect;
    uniform vec2 uRadius;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    void main() {
      vec2 delta = vUv - uSource;
      // 热羽流：源点上方略偏宽，向上升腾
      vec2 q = vec2(delta.x / uRadius.x, (delta.y - 0.055) / uRadius.y);
      float d = length(q);
      float mask = smoothstep(1.0, 0.08, d);
      // 主要影响源点上方（屏幕 y 向上为正）
      mask *= smoothstep(-0.35, 0.2, delta.y);
      // 屏幕四边衰减：避免扰动覆盖 HUD / UI 区域
      vec2 edge = smoothstep(0.0, 0.08, vUv) * smoothstep(1.0, 0.92, vUv);
      mask *= edge.x * edge.y;
      mask *= uStrength;
      if (mask > 0.002) {
        // 三 Octave 值噪声 + 上升平流，气流更自然；横向摆动含低频分量
        vec2 flowUv = vec2(vUv.x * 26.0 * uAspect, vUv.y * 18.0 - uTime * 2.9);
        float n1 = noise(flowUv);
        float n2 = noise(flowUv * 1.65 + vec2(4.2, -uTime * 3.3));
        float n3 = noise(flowUv * 2.7 + vec2(-uTime * 1.1, 8.7));
        vec2 wobble = vec2(
          sin(uTime * 11.0 + vUv.y * 44.0) * 0.18,
          sin(uTime * 7.3 + vUv.x * 30.0) * 0.10
        );
        vec2 offset = (vec2(n1 - 0.5, (n2 - 0.5) * 0.55 + (n3 - 0.5) * 0.25) + wobble) * 0.015 * mask;
        // 热空气略向上抬升采样位置
        offset.y += 0.004 * mask * n2;
        vec3 col = texture2D(tDiffuse, vUv + offset).rgb;
        // 轻微色散：红/蓝通道沿扰动方向错开（强度下调，减少画面撕裂感）
        vec2 disp = offset * 1.5;
        float r = texture2D(tDiffuse, vUv + disp).r;
        float b = texture2D(tDiffuse, vUv - disp).b;
        col = mix(col, vec3(r, col.g, b), 0.3 * mask);
        // 热源底部微暖色透亮
        col += vec3(1.0, 0.42, 0.14) * 0.045 * mask * (0.45 + 0.55 * n1);
        gl_FragColor = vec4(col, 1.0);
      } else {
        gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb, 1.0);
      }
    }`,
};

export class HeatHazePass extends ShaderPass {
  private tmp = new THREE.Vector3();
  /** 当前可见强度（0..1），供调试 */
  strength = 0;

  constructor() {
    super(HeatHazeShader);
  }

  /**
   * 每帧调用：把世界坐标热源投影到屏幕，并更新扰动强度。
   * @param worldSource 尾部排气口世界坐标
   * @param camera 当前相机
   * @param time 全局时间
   * @param baseIntensity 引擎负荷（0.55 怠速 … 1.0 全速）
   */
  updateSource(worldSource: THREE.Vector3, camera: THREE.PerspectiveCamera, time: number, baseIntensity: number): void {
    const u = this.uniforms;
    this.tmp.copy(worldSource).applyMatrix4(camera.matrixWorldInverse);
    const inFront = this.tmp.z < -0.5;
    this.tmp.applyMatrix4(camera.projectionMatrix);
    const sx = this.tmp.x * 0.5 + 0.5;
    const sy = this.tmp.y * 0.5 + 0.5;
    const dist = worldSource.distanceTo(camera.position);
    const onScreen = sx > -0.25 && sx < 1.25 && sy > -0.35 && sy < 1.3;
    const distFactor = THREE.MathUtils.clamp(1.25 - dist / 70, 0.12, 1.0) * THREE.MathUtils.clamp((26 - dist) / 16, 0.25, 1.0);
    const s = inFront && onScreen ? baseIntensity * distFactor : 0;
    this.strength = s;
    (u.uSource.value as THREE.Vector2).set(sx, sy);
    u.uTime.value = time;
    u.uStrength.value = s;
    u.uAspect.value = camera.aspect;
    const r = (u.uRadius.value as THREE.Vector2);
    // 距离越远，羽流占屏越小；近距离保持合适比例
    const k = THREE.MathUtils.clamp(13 / Math.max(4, dist), 0.35, 1.9);
    r.set(0.095 * k, 0.19 * k);
  }
}